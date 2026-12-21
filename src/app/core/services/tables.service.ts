import {
  Injectable,
  inject,
  signal,
  computed,
  PLATFORM_ID,
  DestroyRef,
} from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { TablesApi } from '@core/api/tables.api';
import { LoggerService } from '@core/services/logger.service';
import {
  isBrowserOffline,
  isNetworkFailure,
  PosOfflineCacheService,
} from '@core/services/pos-offline-cache.service';
import {
  ConfiguracionOperativa,
  ConfiguracionOperativaPayload,
  MesaAdminPayload,
  MesaConCuentas,
  MesaEstado,
  MesaOperativa,
  MesaOrdenActiva,
  MesaQrAdminItem,
  ZonaAdminPayload,
  ZonaMesa,
} from '@core/models/table.model';
import { translateOrderCreateError } from '@core/utils/order-error.utils';

export const TABLES_REALTIME_DEBOUNCE_MS = 300;
const TABLES_BOARD_CACHE_KEY = 'tables:board:v1';

interface TablesBoardSnapshot {
  zones: ZonaMesa[];
  tables: MesaOperativa[];
  activeOrders: MesaOrdenActiva[];
}

@Injectable({ providedIn: 'root' })
export class TablesService {
  private readonly api = inject(TablesApi);
  private readonly logger = inject(LoggerService);
  private readonly offlineCache = inject(PosOfflineCacheService, { optional: true });
  private readonly platformId = inject(PLATFORM_ID);
  private readonly destroyRef = inject(DestroyRef);

  readonly zones = signal<ZonaMesa[]>([]);
  readonly tables = signal<MesaOperativa[]>([]);
  readonly activeOrders = signal<MesaOrdenActiva[]>([]);

  readonly loading = signal(false);
  readonly refreshing = signal(false);
  readonly updatingTableId = signal<number | null>(null);
  readonly savingAdmin = signal(false);
  readonly qrTables = signal<MesaQrAdminItem[]>([]);
  readonly qrLoading = signal(false);
  readonly rotatingTableId = signal<number | null>(null);
  readonly operationalConfig = signal<ConfiguracionOperativa | null>(null);
  readonly savingOperationalConfig = signal(false);
  readonly error = signal<string | null>(null);
  readonly offlineNotice = signal<string | null>(null);

  readonly selectedZoneId = signal<number | null>(null);
  readonly selectedStatusFilter = signal<'all' | MesaEstado>('all');
  readonly showInactiveTables = signal(false);

  private realtimeChannel: any = null;
  private realtimeDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly onBrowserOnline = () => {
    void this.loadBoard();
  };

  constructor() {
    if (isPlatformBrowser(this.platformId)) {
      window.addEventListener('online', this.onBrowserOnline);
    }
    this.destroyRef.onDestroy(() => {
      if (isPlatformBrowser(this.platformId)) {
        window.removeEventListener('online', this.onBrowserOnline);
      }
      this.unsubscribeRealtime();
    });
  }

  readonly activeZones = computed(() => this.zones().filter((z) => z.activa));

  readonly zoneNameById = computed(() => {
    const map = new Map<number, string>();
    for (const z of this.zones()) {
      map.set(z.id, z.nombre);
    }
    return map;
  });

  readonly tablesWithOrders = computed<MesaConCuentas[]>(() => {
    const zoneMap = this.zoneNameById();
    const ordersByMesa = new Map<number, MesaOrdenActiva[]>();

    for (const ord of this.activeOrders()) {
      if (!ord.mesa_id) continue;
      const list = ordersByMesa.get(ord.mesa_id) ?? [];
      list.push(ord);
      ordersByMesa.set(ord.mesa_id, list);
    }

    return this.tables().map((mesa) => {
      const cuentas = ordersByMesa.get(mesa.id) ?? [];
      const totalAcumulado = cuentas.reduce((acc, c) => acc + Number(c.total || 0), 0);
      const tienePagadaSinEntregar = cuentas.some((c) => c.pagada_falta_entregar);
      return {
        ...mesa,
        zona_nombre: zoneMap.get(mesa.zona_id) ?? mesa.zona_nombre ?? 'Salón',
        cuentas_activas: cuentas,
        total_acumulado: totalAcumulado,
        tiene_pagada_sin_entregar: tienePagadaSinEntregar,
      };
    });
  });

  readonly filteredTables = computed<MesaConCuentas[]>(() => {
    const zoneId = this.selectedZoneId();
    const status = this.selectedStatusFilter();
    const includeInactive = this.showInactiveTables();
    return this.tablesWithOrders().filter((mesa) => {
      if (!includeInactive && !mesa.activa) return false;
      if (zoneId !== null && mesa.zona_id !== zoneId) return false;
      if (status !== 'all' && mesa.estado !== status) return false;
      return true;
    });
  });

  readonly summary = computed(() => {
    const all = this.tablesWithOrders().filter((m) => m.activa);
    return {
      total: all.length,
      disponible: all.filter((m) => m.estado === 'disponible').length,
      ocupada: all.filter((m) => m.estado === 'ocupada').length,
      reservada: all.filter((m) => m.estado === 'reservada').length,
      limpieza: all.filter((m) => m.estado === 'limpieza').length,
      fuera_servicio: all.filter((m) => m.estado === 'fuera_servicio').length,
      pagada_falta_entregar: all.filter((m) => m.tiene_pagada_sin_entregar).length,
      inactivas: this.tablesWithOrders().filter((m) => !m.activa).length,
    };
  });

  async setShowInactiveTables(show: boolean): Promise<void> {
    this.showInactiveTables.set(show);
    await this.loadBoard();
  }

  async loadBoard(): Promise<void> {
    const isInitial = this.tables().length === 0;
    if (isInitial) {
      this.loading.set(true);
    } else {
      this.refreshing.set(true);
    }
    this.error.set(null);
    this.offlineNotice.set(null);

    const includeInactive = this.showInactiveTables();

    if (isPlatformBrowser(this.platformId) && isBrowserOffline()) {
      const restored = await this.restoreBoardFromCache();
      if (!restored) {
        this.error.set('Sin conexión a internet y no hay un respaldo local del tablero de mesas.');
      }
      this.loading.set(false);
      this.refreshing.set(false);
      return;
    }

    try {
      const [zonesRes, tablesRes, ordersRes] = await Promise.all([
        includeInactive ? this.api.getZones(true) : this.api.getZones(),
        includeInactive ? this.api.getTables(true) : this.api.getTables(),
        this.api.getActiveTableOrders(),
      ]);

      if (zonesRes.error) throw zonesRes.error;
      if (tablesRes.error) throw tablesRes.error;
      if (ordersRes.error) throw ordersRes.error;

      const zones = (zonesRes.data as ZonaMesa[]) ?? [];
      const tables = (tablesRes.data as MesaOperativa[]) ?? [];
      const activeOrders = this.mapActiveOrders(ordersRes.data ?? []);

      this.zones.set(zones);
      this.tables.set(tables);
      this.activeOrders.set(activeOrders);

      await this.offlineCache?.saveSnapshot<TablesBoardSnapshot>(TABLES_BOARD_CACHE_KEY, {
        zones,
        tables,
        activeOrders,
      });
    } catch (err: unknown) {
      if (isNetworkFailure(err)) {
        const restored = await this.restoreBoardFromCache();
        if (restored) {
          return;
        }
      }
      const msg = err instanceof Error ? err.message : 'Error cargando el tablero de mesas';
      this.logger.error('Error al cargar tablero de mesas', err, 'TablesService');
      this.error.set(msg);
    } finally {
      this.loading.set(false);
      this.refreshing.set(false);
    }
  }

  /**
   * Refresca mesas y cuentas activas (reutilizado por debounce Realtime).
   */
  async refetchTablesAndActiveOrders(): Promise<void> {
    if (isPlatformBrowser(this.platformId) && isBrowserOffline()) {
      return;
    }

    const includeInactive = this.showInactiveTables();
    try {
      const [tablesRes, ordersRes] = await Promise.all([
        includeInactive ? this.api.getTables(true) : this.api.getTables(),
        this.api.getActiveTableOrders(),
      ]);

      if (tablesRes.error) throw tablesRes.error;
      if (ordersRes.error) throw ordersRes.error;

      const tables = (tablesRes.data as MesaOperativa[]) ?? [];
      const activeOrders = this.mapActiveOrders(ordersRes.data ?? []);
      this.tables.set(tables);
      this.activeOrders.set(activeOrders);
      this.offlineNotice.set(null);

      await this.offlineCache?.saveSnapshot<TablesBoardSnapshot>(TABLES_BOARD_CACHE_KEY, {
        zones: this.zones(),
        tables,
        activeOrders,
      });
    } catch (err: unknown) {
      this.logger.warn('Error al refrescar mesas tras evento Realtime', err, 'TablesService');
    }
  }

  async changeManualState(mesaId: number, estado: MesaEstado): Promise<{ success: boolean; error?: string }> {
    if (isPlatformBrowser(this.platformId) && isBrowserOffline()) {
      return {
        success: false,
        error: 'Sin conexión a internet: se requiere conexión para cambiar el estado de la mesa.',
      };
    }

    this.updatingTableId.set(mesaId);
    try {
      const { error } = await this.api.setManualState(mesaId, estado);
      if (error) {
        return { success: false, error: error.message };
      }
      await this.refetchTablesAndActiveOrders();
      return { success: true };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'No se pudo actualizar la mesa.';
      return { success: false, error: msg };
    } finally {
      this.updatingTableId.set(null);
    }
  }

  async mergeTables(
    principalTableId: number,
    secondaryTableId: number
  ): Promise<{ success: boolean; alreadyMerged?: boolean; error?: string }> {
    if (isPlatformBrowser(this.platformId) && isBrowserOffline()) {
      return {
        success: false,
        error: 'Sin conexión a internet: se requiere conexión para unir mesas.',
      };
    }

    this.updatingTableId.set(secondaryTableId);
    try {
      const { data, error } = await this.api.mergeTables(principalTableId, secondaryTableId);
      if (error) {
        return { success: false, error: error.message };
      }
      await this.loadBoard();
      return { success: true, alreadyMerged: Boolean(data?.already_merged) };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'No se pudieron unir las mesas.';
      return { success: false, error: msg };
    } finally {
      this.updatingTableId.set(null);
    }
  }

  async separateTable(
    tableId: number
  ): Promise<{ success: boolean; separadas?: number; modo?: 'secundaria' | 'principal'; error?: string }> {
    if (isPlatformBrowser(this.platformId) && isBrowserOffline()) {
      return {
        success: false,
        error: 'Sin conexión a internet: se requiere conexión para separar mesas.',
      };
    }

    this.updatingTableId.set(tableId);
    try {
      const { data, error } = await this.api.separateTable(tableId);
      if (error) {
        return { success: false, error: error.message };
      }
      await this.loadBoard();
      return {
        success: true,
        separadas: data?.separadas,
        modo: data?.modo,
      };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'No se pudo separar la mesa.';
      return { success: false, error: msg };
    } finally {
      this.updatingTableId.set(null);
    }
  }

  async saveTableAdmin(
    accion: 'crear' | 'actualizar',
    mesaId: number | null,
    payload: Partial<MesaAdminPayload>
  ): Promise<{ success: boolean; mesa?: MesaOperativa; error?: string }> {
    if (isPlatformBrowser(this.platformId) && isBrowserOffline()) {
      return {
        success: false,
        error: 'Sin conexión a internet: necesitas red para crear o editar mesas.',
      };
    }

    this.savingAdmin.set(true);
    try {
      const { data, error } = await this.api.manageTableAdmin(accion, mesaId, payload);
      if (error) {
        return { success: false, error: error.message };
      }
      await this.loadBoard();
      return { success: true, mesa: data?.mesa };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'No se pudo guardar la mesa.';
      return { success: false, error: msg };
    } finally {
      this.savingAdmin.set(false);
    }
  }

  async toggleTableActive(mesaId: number, activa: boolean): Promise<{ success: boolean; error?: string }> {
    return this.saveTableAdmin('actualizar', mesaId, { activa });
  }

  async saveZoneAdmin(
    zonaId: number | null,
    payload: Partial<ZonaAdminPayload>
  ): Promise<{ success: boolean; zona?: ZonaMesa; error?: string }> {
    if (isPlatformBrowser(this.platformId) && isBrowserOffline()) {
      return {
        success: false,
        error: 'Sin conexión a internet: necesitas red para crear o editar zonas.',
      };
    }

    this.savingAdmin.set(true);
    try {
      const res =
        zonaId === null
          ? await this.api.createZone(payload as ZonaAdminPayload)
          : await this.api.updateZone(zonaId, payload);

      if (res.error) {
        const msg = translateOrderCreateError(res.error.code, res.error.message);
        return { success: false, error: msg };
      }

      await this.loadBoard();
      return { success: true, zona: res.data as ZonaMesa };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'No se pudo guardar la zona.';
      return { success: false, error: msg };
    } finally {
      this.savingAdmin.set(false);
    }
  }

  async loadQrTables(): Promise<{ success: boolean; mesas?: MesaQrAdminItem[]; error?: string }> {
    if (isPlatformBrowser(this.platformId) && isBrowserOffline()) {
      return {
        success: false,
        error: 'Sin conexión a internet: necesitas red para consultar los códigos QR.',
      };
    }

    this.qrLoading.set(true);
    try {
      const { data, error } = await this.api.getTablesQrAdmin(null);
      if (error) {
        return { success: false, error: error.message };
      }
      const mesas = (data?.mesas as MesaQrAdminItem[]) ?? [];
      this.qrTables.set(mesas);
      return { success: true, mesas };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'No se pudieron cargar los códigos QR.';
      this.logger.error('Error al cargar QRs de mesas', err, 'TablesService');
      return { success: false, error: msg };
    } finally {
      this.qrLoading.set(false);
    }
  }

  async rotateQrToken(mesaId: number): Promise<{
    success: boolean;
    token_qr?: string;
    qr_generado_en?: string;
    error?: string;
  }> {
    if (isPlatformBrowser(this.platformId) && isBrowserOffline()) {
      return {
        success: false,
        error: 'Sin conexión a internet: no es posible rotar tokens QR offline.',
      };
    }

    this.rotatingTableId.set(mesaId);
    try {
      const { data, error } = await this.api.rotateTableQrToken(mesaId);
      if (error) {
        return { success: false, error: error.message };
      }
      const newToken = String(data?.token_qr || '');
      const generatedAt = String(data?.qr_generado_en || new Date().toISOString());

      this.qrTables.update((items) =>
        items.map((item) =>
          item.id === mesaId
            ? { ...item, token_qr: newToken || item.token_qr, qr_generado_en: generatedAt }
            : item
        )
      );
      this.tables.update((items) =>
        items.map((item) => (item.id === mesaId ? { ...item, qr_generado_en: generatedAt } : item))
      );

      return {
        success: true,
        token_qr: newToken,
        qr_generado_en: generatedAt,
      };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'No se pudo rotar el código QR.';
      return { success: false, error: msg };
    } finally {
      this.rotatingTableId.set(null);
    }
  }

  async loadOperationalConfig(): Promise<{
    success: boolean;
    config?: ConfiguracionOperativa | null;
    error?: string;
  }> {
    if (isPlatformBrowser(this.platformId) && isBrowserOffline()) {
      return {
        success: false,
        error: 'Sin conexión a internet: no se pudo cargar la configuración operativa.',
      };
    }

    try {
      const { data, error } = await this.api.getOperationalConfig();
      if (error) {
        return { success: false, error: error.message };
      }
      const cfg = (data as ConfiguracionOperativa | null) ?? null;
      this.operationalConfig.set(cfg);
      return { success: true, config: cfg };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'No se pudo obtener la configuración operativa.';
      return { success: false, error: msg };
    }
  }

  async updateOperationalConfig(payload: ConfiguracionOperativaPayload): Promise<{
    success: boolean;
    config?: ConfiguracionOperativa;
    error?: string;
  }> {
    if (isPlatformBrowser(this.platformId) && isBrowserOffline()) {
      return {
        success: false,
        error: 'Sin conexión a internet: necesitas red para cambiar la configuración operativa.',
      };
    }

    this.savingOperationalConfig.set(true);
    try {
      const { data, error } = await this.api.updateOperationalConfig(payload);
      if (error) {
        return { success: false, error: error.message };
      }
      const cfg = (data?.['configuracion'] as ConfiguracionOperativa | undefined) ?? null;
      if (cfg) {
        this.operationalConfig.set(cfg);
      }
      return { success: true, config: cfg ?? undefined };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'No se pudo guardar la configuración operativa.';
      return { success: false, error: msg };
    } finally {
      this.savingOperationalConfig.set(false);
    }
  }

  private async restoreBoardFromCache(): Promise<boolean> {
    const cached = await this.offlineCache?.getSnapshot<TablesBoardSnapshot>(TABLES_BOARD_CACHE_KEY);
    if (!cached?.data) {
      return false;
    }

    this.zones.set(cached.data.zones ?? []);
    this.tables.set(cached.data.tables ?? []);
    this.activeOrders.set(cached.data.activeOrders ?? []);
    this.offlineNotice.set(
      'Modo sin conexión: mostrando la última copia guardada de mesas y cuentas. Las acciones de caja o edición de salón requieren conexión.'
    );
    return true;
  }

  /**
   * Suscripción Realtime exclusiva a public.mesas con debounce ~300ms antes de refetchear cuentas activas.
   */
  subscribeRealtime(): void {
    if (!isPlatformBrowser(this.platformId) || this.realtimeChannel) {
      return;
    }

    this.realtimeChannel = this.api.createTablesRealtimeChannel(() => {
      this.scheduleRealtimeRefetch();
    });
  }

  scheduleRealtimeRefetch(): void {
    if (!isPlatformBrowser(this.platformId)) {
      return;
    }
    if (this.realtimeDebounceTimer !== null) {
      clearTimeout(this.realtimeDebounceTimer);
    }
    this.realtimeDebounceTimer = setTimeout(() => {
      this.realtimeDebounceTimer = null;
      void this.refetchTablesAndActiveOrders();
    }, TABLES_REALTIME_DEBOUNCE_MS);
  }

  unsubscribeRealtime(): void {
    if (this.realtimeDebounceTimer !== null) {
      clearTimeout(this.realtimeDebounceTimer);
      this.realtimeDebounceTimer = null;
    }
    if (this.realtimeChannel) {
      this.api.removeRealtimeChannel(this.realtimeChannel);
      this.realtimeChannel = null;
    }
  }

  private mapActiveOrders(rawRows: any[]): MesaOrdenActiva[] {
    return (rawRows ?? []).map((row: any) => {
      const estadoPedido = String(row.estado_pedido || 'confirmado');
      const estadoPago = String(row.estado_pago || 'pendiente');
      return {
        id: Number(row.id),
        numero_orden: row.numero_orden !== null && row.numero_orden !== undefined ? Number(row.numero_orden) : null,
        mesa_id: Number(row.mesa_id),
        numero_mesa: row.numero_mesa ?? null,
        numero_comensales:
          row.numero_comensales !== null && row.numero_comensales !== undefined
            ? Number(row.numero_comensales)
            : null,
        estado_pedido: estadoPedido,
        estado_pago: estadoPago,
        total: Number(row.total || 0),
        total_pagado: Number(row.total_pagado || 0),
        fecha_creacion: String(row.fecha_creacion || ''),
        nota_general: row.nota_general ?? null,
        cliente_nombre: row.clientes?.nombre || 'Consumidor Final',
        pagada_falta_entregar: estadoPago === 'pagado' && estadoPedido !== 'entregado',
      };
    });
  }
}
