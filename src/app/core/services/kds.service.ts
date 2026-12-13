import {
  DestroyRef,
  Injectable,
  PLATFORM_ID,
  computed,
  inject,
  signal,
} from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { KdsApi } from '@core/api/kds.api';
import { LoggerService } from '@core/services/logger.service';
import { ToastService } from '@core/services/toast.service';
import {
  KdsCardGroup,
  KdsEstadoCocina,
  KdsQueueItem,
  KdsSenalRow,
  KdsSlaStatus,
  KdsStation,
} from '@core/models/kds.model';
import { isBrowserOffline } from '@core/services/pos-offline-cache.service';

export const KDS_REALTIME_DEBOUNCE_MS = 250;

@Injectable({ providedIn: 'root' })
export class KdsService {
  private readonly api = inject(KdsApi);
  private readonly logger = inject(LoggerService);
  private readonly toastService = inject(ToastService);
  private readonly platformId = inject(PLATFORM_ID);
  private readonly destroyRef = inject(DestroyRef);

  readonly items = signal<KdsQueueItem[]>([]);
  readonly stations = signal<KdsStation[]>([]);
  readonly selectedStationCode = signal<string | null>(null);
  readonly includeServed = signal<boolean>(false);
  readonly soundEnabled = signal<boolean>(true);
  readonly loading = signal<boolean>(false);
  readonly refreshing = signal<boolean>(false);
  readonly error = signal<string | null>(null);
  readonly busyKeys = signal<Record<string, boolean>>({});
  readonly nowMs = signal<number>(Date.now());

  private realtimeChannel: any = null;
  private realtimeDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  private clockTimer: ReturnType<typeof setInterval> | null = null;
  private knownPendingIds = new Set<number>();
  private hasInitialLoad = false;

  private posNotifyChannel: any = null;
  private posNotifyDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  private notifiedReadyRounds = new Set<string>();

  constructor() {
    if (isPlatformBrowser(this.platformId)) {
      this.clockTimer = setInterval(() => {
        this.nowMs.set(Date.now());
      }, 30000);
    }

    this.destroyRef.onDestroy(() => {
      if (this.clockTimer !== null) {
        clearInterval(this.clockTimer);
        this.clockTimer = null;
      }
      this.unsubscribeRealtime();
      this.stopPosReadyNotifications();
    });
  }

  readonly groupedCards = computed<KdsCardGroup[]>(() => {
    const rawItems = this.items();
    const now = this.nowMs();
    const map = new Map<string, KdsQueueItem[]>();

    for (const item of rawItems) {
      const code = item.estacion_codigo || 'cocina';
      const key = `${item.order_id}:${item.ronda}:${code}`;
      const list = map.get(key) ?? [];
      list.push(item);
      map.set(key, list);
    }

    const cards: KdsCardGroup[] = [];
    for (const [key, groupItems] of map.entries()) {
      const first = groupItems[0];
      const createdMs = new Date(first.fecha_creacion).getTime();
      const elapsedMinutes = Number.isFinite(createdMs)
        ? Math.max(0, Math.floor((now - createdMs) / 60000))
        : 0;

      const prepTimes = groupItems
        .map((i) => i.tiempo_preparacion_min)
        .filter((v): v is number => typeof v === 'number' && v > 0);
      const slaMinutes = prepTimes.length > 0 ? Math.max(...prepTimes) : null;
      const slaStatus = this.computeSlaStatus(elapsedMinutes, slaMinutes);

      const mesaEtiqueta = first.mesa_numero
        ? `Mesa ${first.mesa_numero}${first.zona_nombre ? ' · ' + first.zona_nombre : ''}`
        : first.numero_mesa
          ? `Mesa ${first.numero_mesa}`
          : first.tipo_servicio_nombre || 'En mesa';

      const hasPending = groupItems.some((i) => i.estado_cocina === 'pendiente');
      const hasInPrep = groupItems.some((i) => i.estado_cocina === 'en_preparacion');
      const allReady = groupItems.every((i) => i.estado_cocina === 'listo');
      const allServed = groupItems.every((i) => i.estado_cocina === 'servido');

      cards.push({
        key,
        order_id: first.order_id,
        numero_orden: first.numero_orden,
        ronda: first.ronda,
        adicional: Boolean(first.adicional || first.ronda > 1),
        estacion_cocina_id: first.estacion_cocina_id,
        estacion_codigo: first.estacion_codigo || 'cocina',
        estacion_nombre: first.estacion_nombre || 'Cocina y Guarniciones',
        estacion_color: first.estacion_color || '#D97706',
        tipo_servicio_nombre: first.tipo_servicio_nombre || 'En mesa',
        mesa_etiqueta: mesaEtiqueta,
        nota_general: first.nota_general,
        fecha_creacion: first.fecha_creacion,
        elapsedMinutes,
        slaMinutes,
        slaStatus,
        items: groupItems,
        hasPending,
        hasInPrep,
        allReady,
        allServed,
      });
    }

    return cards;
  });

  readonly activeItemsCount = computed(() =>
    this.items().filter((i) => i.estado_cocina === 'pendiente' || i.estado_cocina === 'en_preparacion').length
  );

  readonly readyItemsCount = computed(() =>
    this.items().filter((i) => i.estado_cocina === 'listo').length
  );

  computeSlaStatus(elapsedMinutes: number, slaMinutes: number | null): KdsSlaStatus {
    if (slaMinutes !== null && slaMinutes > 0) {
      if (elapsedMinutes > Math.ceil(slaMinutes * 1.4)) return 'urgent';
      if (elapsedMinutes >= slaMinutes) return 'warning';
      return 'normal';
    }
    if (elapsedMinutes > 18) return 'urgent';
    if (elapsedMinutes >= 10) return 'warning';
    return 'normal';
  }

  async loadStations(): Promise<void> {
    if (isPlatformBrowser(this.platformId) && isBrowserOffline()) return;
    try {
      const { data, error } = await this.api.getStations();
      if (!error && data) {
        this.stations.set((data as KdsStation[]) ?? []);
      }
    } catch (err) {
      this.logger.warn('No se pudieron cargar estaciones en KDS', err, 'KdsService');
    }
  }

  async loadBoard(): Promise<void> {
    if (isPlatformBrowser(this.platformId) && isBrowserOffline()) {
      this.error.set('Sin conexión a internet: la pantalla KDS requiere red en vivo.');
      return;
    }

    const isInitial = !this.hasInitialLoad;
    if (isInitial) {
      this.loading.set(true);
    } else {
      this.refreshing.set(true);
    }
    this.error.set(null);

    try {
      if (this.stations().length === 0) {
        await this.loadStations();
      }

      const { data, error } = await this.api.getQueue(
        this.selectedStationCode(),
        this.includeServed()
      );
      if (error) {
        throw error;
      }

      const nextItems = ((data?.items as KdsQueueItem[]) ?? []).map((item) => ({
        ...item,
        modificadores: Array.isArray(item.modificadores) ? item.modificadores : [],
      }));

      const nextPendingIds = new Set(
        nextItems.filter((i) => i.estado_cocina === 'pendiente').map((i) => i.item_id)
      );
      if (this.hasInitialLoad && this.soundEnabled()) {
        const hasNewPending = Array.from(nextPendingIds).some((id) => !this.knownPendingIds.has(id));
        if (hasNewPending) {
          this.playNewOrderSound();
        }
      }

      this.knownPendingIds = nextPendingIds;
      this.hasInitialLoad = true;
      this.nowMs.set(Date.now());
      this.items.set(nextItems);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Error al cargar la cola de cocina.';
      this.logger.error('Error al cargar KDS', err, 'KdsService');
      this.error.set(msg);
    } finally {
      this.loading.set(false);
      this.refreshing.set(false);
    }
  }

  setStationFilter(codigo: string | null): void {
    this.selectedStationCode.set(codigo);
    void this.loadBoard();
  }

  setIncludeServed(include: boolean): void {
    this.includeServed.set(include);
    void this.loadBoard();
  }

  toggleSound(): void {
    this.soundEnabled.update((v) => !v);
  }

  async advanceItem(
    item: KdsQueueItem,
    nuevoEstado: KdsEstadoCocina,
    motivo: string | null = null
  ): Promise<{ success: boolean; orden_completa_lista?: boolean; error?: string }> {
    if (isPlatformBrowser(this.platformId) && isBrowserOffline()) {
      return { success: false, error: 'Sin conexión a internet.' };
    }

    const busyKey = `item:${item.item_id}`;
    this.setBusy(busyKey, true);
    try {
      const { data, error } = await this.api.advanceItemStatus(item.item_id, nuevoEstado, motivo);
      if (error) {
        return { success: false, error: error.message };
      }

      await this.loadBoard();
      return {
        success: true,
        orden_completa_lista: Boolean(data?.orden_completa_lista),
      };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'No se pudo actualizar el platillo.';
      return { success: false, error: msg };
    } finally {
      this.setBusy(busyKey, false);
    }
  }

  async advanceCard(
    card: KdsCardGroup,
    nuevoEstado: KdsEstadoCocina,
    motivo: string | null = null
  ): Promise<{ success: boolean; updated_count?: number; orden_completa_lista?: boolean; error?: string }> {
    if (isPlatformBrowser(this.platformId) && isBrowserOffline()) {
      return { success: false, error: 'Sin conexión a internet.' };
    }

    const busyKey = `card:${card.key}`;
    this.setBusy(busyKey, true);
    try {
      const { data, error } = await this.api.advanceRoundStation(
        card.order_id,
        card.ronda,
        card.estacion_codigo,
        nuevoEstado,
        motivo
      );
      if (error) {
        return { success: false, error: error.message };
      }

      await this.loadBoard();
      return {
        success: true,
        updated_count: data?.updated_count,
        orden_completa_lista: Boolean(data?.orden_completa_lista),
      };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'No se pudo actualizar la tanda.';
      return { success: false, error: msg };
    } finally {
      this.setBusy(busyKey, false);
    }
  }

  subscribeRealtime(): void {
    if (!isPlatformBrowser(this.platformId) || this.realtimeChannel) return;

    this.realtimeChannel = this.api.createKdsSignalsChannel(() => {
      this.scheduleBoardRefetch();
    }, 'kds-board-senales');
  }

  unsubscribeRealtime(): void {
    if (this.realtimeDebounceTimer !== null) {
      clearTimeout(this.realtimeDebounceTimer);
      this.realtimeDebounceTimer = null;
    }
    if (this.realtimeChannel) {
      this.api.removeChannel(this.realtimeChannel);
      this.realtimeChannel = null;
    }
  }

  scheduleBoardRefetch(): void {
    if (!isPlatformBrowser(this.platformId)) return;
    if (this.realtimeDebounceTimer !== null) {
      clearTimeout(this.realtimeDebounceTimer);
    }
    this.realtimeDebounceTimer = setTimeout(() => {
      this.realtimeDebounceTimer = null;
      void this.loadBoard();
    }, KDS_REALTIME_DEBOUNCE_MS);
  }

  /**
   * Listener liviano para meseros/POS sobre `kds_senales`: avisa cuando una orden
   * completa todos sus ítems activos en estado 'listo'.
   */
  startPosReadyNotifications(): void {
    if (!isPlatformBrowser(this.platformId) || this.posNotifyChannel) return;

    this.posNotifyChannel = this.api.createKdsSignalsChannel((row: Partial<KdsSenalRow>) => {
      if (row.tipo_evento !== 'item_estado') return;
      if (this.posNotifyDebounceTimer !== null) {
        clearTimeout(this.posNotifyDebounceTimer);
      }
      this.posNotifyDebounceTimer = setTimeout(() => {
        this.posNotifyDebounceTimer = null;
        void this.checkAndNotifyReadyOrders();
      }, KDS_REALTIME_DEBOUNCE_MS);
    }, 'pos-kds-ready-notify');
  }

  stopPosReadyNotifications(): void {
    if (this.posNotifyDebounceTimer !== null) {
      clearTimeout(this.posNotifyDebounceTimer);
      this.posNotifyDebounceTimer = null;
    }
    if (this.posNotifyChannel) {
      this.api.removeChannel(this.posNotifyChannel);
      this.posNotifyChannel = null;
    }
  }

  async checkAndNotifyReadyOrders(): Promise<void> {
    if (isPlatformBrowser(this.platformId) && isBrowserOffline()) return;
    try {
      const { data, error } = await this.api.getQueue(null, false);
      if (error || !data?.items) return;

      const byOrder = new Map<number, KdsQueueItem[]>();
      for (const it of data.items) {
        const list = byOrder.get(it.order_id) ?? [];
        list.push(it);
        byOrder.set(it.order_id, list);
      }

      for (const [orderId, orderItems] of byOrder.entries()) {
        if (orderItems.length === 0) continue;
        const allReady = orderItems.every((i) => i.estado_cocina === 'listo');
        if (!allReady) continue;

        const maxRound = Math.max(...orderItems.map((i) => i.ronda));
        const notifyKey = `${orderId}:${maxRound}`;
        if (this.notifiedReadyRounds.has(notifyKey)) continue;

        this.notifiedReadyRounds.add(notifyKey);
        const orderLabel = orderItems[0].numero_orden ? `#${orderItems[0].numero_orden}` : `#${orderId}`;
        this.toastService.show(`Orden ${orderLabel} lista en cocina para servir`, 'success', 5000);
      }
    } catch {
      // Silencioso para no interrumpir operación POS
    }
  }

  private setBusy(key: string, busy: boolean): void {
    this.busyKeys.update((curr) => {
      if (busy) {
        return { ...curr, [key]: true };
      }
      const { [key]: _removed, ...rest } = curr;
      return rest;
    });
  }

  private playNewOrderSound(): void {
    if (!isPlatformBrowser(this.platformId)) return;
    try {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(660, ctx.currentTime);
      osc.frequency.setValueAtTime(880, ctx.currentTime + 0.12);
      gain.gain.setValueAtTime(0.14, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.4);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.4);
    } catch {
      // Silencioso si el navegador bloquea AudioContext sin interacción previa
    }
  }
}
