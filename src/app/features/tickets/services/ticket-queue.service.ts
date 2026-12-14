import {
  DestroyRef,
  Injectable,
  PLATFORM_ID,
  computed,
  inject,
  signal,
} from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { SupabaseService } from '@shared/data-access/supabase.service';
import { AuthService } from '@auth/data-access/auth.services';
import { LoggerService } from '@core/services/logger.service';
import { ToastService } from '@core/services/toast.service';
import { KdsApi } from '@core/api/kds.api';
import { KdsQueueItem } from '@core/models/kds.model';
import { isBrowserOffline } from '@core/services/pos-offline-cache.service';
import { SupabaseOrderRepository } from '../infrastructure/repositories/supabase-order.repository';
import { PrintableItem, PrintableOrder } from '../domain/models/printable-order.model';
import { TicketService } from './ticket.service';
import {
  PrintStationConfig,
  PrintStationConfigInput,
  PrintStationRef,
  PrintTransport,
  QueuedTicketRow,
  TicketType,
} from '../models/print-station.model';

export const PRINT_STATION_POLL_INTERVAL_MS = 20000;
export const PRINT_STATION_REALTIME_DEBOUNCE_MS = 300;

@Injectable({
  providedIn: 'root',
})
export class TicketQueueService {
  private readonly supabase = inject(SupabaseService).client;
  private readonly authService = inject(AuthService);
  private readonly ticketService = inject(TicketService);
  private readonly orderRepository = inject(SupabaseOrderRepository);
  private readonly kdsApi = inject(KdsApi);
  private readonly logger = inject(LoggerService);
  private readonly toastService = inject(ToastService);
  private readonly platformId = inject(PLATFORM_ID);
  private readonly destroyRef = inject(DestroyRef);

  readonly profiles = signal<PrintStationConfig[]>([]);
  readonly stations = signal<PrintStationRef[]>([]);
  readonly selectedProfileId = signal<number | null>(null);
  readonly tickets = signal<QueuedTicketRow[]>([]);
  readonly pendingCount = signal<number>(0);
  readonly isRunning = signal<boolean>(false);
  readonly loading = signal<boolean>(false);
  readonly processing = signal<boolean>(false);
  readonly error = signal<string | null>(null);
  readonly lastActivityAt = signal<string | null>(null);

  readonly selectedProfile = computed<PrintStationConfig | null>(() => {
    const id = this.selectedProfileId();
    const list = this.profiles();
    if (!list.length) return null;
    return list.find((p) => p.id === id) ?? list[0];
  });

  readonly canManageProfiles = computed(() => this.authService.isAdminOrManager());
  readonly canArchivePending = computed(() => this.authService.isPosStaff());

  readonly canEnableAutoPrint = computed(() => {
    if (this.pendingCount() === 0) return true;
    return this.selectedProfile()?.auto_imprimir === true;
  });

  private realtimeChannel: any = null;
  private realtimeDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private isClaiming = false;

  constructor() {
    this.destroyRef.onDestroy(() => {
      this.stopStation();
    });
  }

  async loadAll(): Promise<void> {
    if (isPlatformBrowser(this.platformId) && isBrowserOffline()) {
      this.error.set('Sin conexión a internet.');
      return;
    }

    this.loading.set(true);
    this.error.set(null);
    try {
      await Promise.all([
        this.loadStations(),
        this.loadProfiles(),
        this.loadQueue(),
      ]);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Error al cargar la estación de impresión.';
      this.error.set(message);
      this.logger.error('Error cargando Estación Impresora', err, 'TicketQueueService');
    } finally {
      this.loading.set(false);
    }
  }

  async loadStations(): Promise<void> {
    const { data, error } = await this.kdsApi.getStations();

    if (!error && data) {
      this.stations.set(data as PrintStationRef[]);
    }
  }

  async loadProfiles(): Promise<void> {
    const { data, error } = await this.supabase
      .from('configuracion_impresion')
      .select(
        'id, sucursal_id, nombre_dispositivo, transporte, estacion_cocina_id, tipos_ticket, ancho_papel_mm, auto_imprimir, copias, activo, created_at, updated_at, estaciones_cocina (id, codigo, nombre, color_hex)'
      )
      .order('id', { ascending: true });

    if (error) {
      throw error;
    }

    const mapped: PrintStationConfig[] = (data ?? []).map((row: any) => {
      const stationRaw = Array.isArray(row.estaciones_cocina)
        ? row.estaciones_cocina[0]
        : row.estaciones_cocina;
      return {
        ...row,
        estaciones_cocina: stationRaw ?? null,
      };
    });

    this.profiles.set(mapped);

    const currentId = this.selectedProfileId();
    if (mapped.length > 0 && (!currentId || !mapped.some((p) => p.id === currentId))) {
      this.selectedProfileId.set(mapped[0].id);
    } else if (mapped.length === 0) {
      this.selectedProfileId.set(null);
    }
  }

  async loadQueue(): Promise<void> {
    const [{ data, error }, { count, error: countError }] = await Promise.all([
      this.supabase
        .from('tickets')
        .select(
          'id, order_id, tipo, impreso, estacion_cocina_id, ronda, estado_impresion, intentos_impresion, transporte_usado, ultimo_error, reclamado_en, reclamado_por, enviado_en, payload_resumen, created_at, impreso_en'
        )
        .neq('estado_impresion', 'archivado_historico')
        .order('created_at', { ascending: false })
        .limit(60),
      this.supabase
        .from('tickets')
        .select('id', { count: 'exact', head: true })
        .in('estado_impresion', ['pendiente', 'reclamado']),
    ]);

    if (error) {
      throw error;
    }

    const stationMap = new Map(this.stations().map((s) => [s.id, s]));
    const rows: QueuedTicketRow[] = (data ?? []).map((row: any) => {
      const station = row.estacion_cocina_id ? stationMap.get(row.estacion_cocina_id) : undefined;
      const resumen = row.payload_resumen ?? null;
      return {
        ...row,
        estacion_codigo: resumen?.estacion_codigo ?? station?.codigo ?? null,
        estacion_nombre: resumen?.estacion_nombre ?? station?.nombre ?? null,
      };
    });

    this.tickets.set(rows);
    if (!countError && typeof count === 'number') {
      this.pendingCount.set(count);
    } else {
      this.pendingCount.set(
        rows.filter((r) => r.estado_impresion === 'pendiente' || r.estado_impresion === 'reclamado').length
      );
    }
  }

  selectProfile(id: number | null): void {
    this.selectedProfileId.set(id);
  }

  async saveProfile(
    input: PrintStationConfigInput
  ): Promise<{ success: boolean; error?: string; data?: PrintStationConfig }> {
    if (!this.authService.isAdminOrManager()) {
      return { success: false, error: 'Solo administradores o gerentes pueden modificar perfiles de impresora.' };
    }

    await this.loadQueue();

    const existing = input.id ? this.profiles().find((p) => p.id === input.id) : undefined;
    const enablingAutoPrint = input.auto_imprimir && (!existing || !existing.auto_imprimir);
    if (enablingAutoPrint && this.pendingCount() > 0) {
      return {
        success: false,
        error: `Hay ${this.pendingCount()} tickets pendientes históricos. Archivalos antes de activar la auto-impresión.`,
      };
    }

    const cleanName = input.nombre_dispositivo.trim();
    if (!cleanName) {
      return { success: false, error: 'El nombre de la estación es obligatorio.' };
    }

    const tipos: TicketType[] = input.tipos_ticket.length > 0 ? [...input.tipos_ticket] : ['ticket_cocina'];
    const payload = {
      sucursal_id: 1,
      nombre_dispositivo: cleanName,
      transporte: input.transporte,
      estacion_cocina_id: input.estacion_cocina_id ?? null,
      tipos_ticket: tipos,
      ancho_papel_mm: input.ancho_papel_mm === 80 ? 80 : 58,
      auto_imprimir: input.auto_imprimir,
      copias: Math.max(1, Math.min(5, Math.trunc(input.copias || 1))),
      activo: input.activo,
    };

    try {
      const response = input.id
        ? await this.supabase
            .from('configuracion_impresion')
            .update(payload)
            .eq('id', input.id)
            .select('id')
            .single()
        : await this.supabase
            .from('configuracion_impresion')
            .insert(payload)
            .select('id')
            .single();

      if (response.error) {
        throw response.error;
      }

      await this.loadProfiles();
      if (response.data?.id) {
        this.selectedProfileId.set(response.data.id);
      }

      const saved = this.profiles().find((p) => p.id === response.data?.id);
      return { success: true, data: saved };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'No se pudo guardar el perfil de impresora.';
      this.logger.error('Error guardando configuracion_impresion', err, 'TicketQueueService');
      return { success: false, error: msg };
    }
  }

  async deleteProfile(id: number): Promise<{ success: boolean; error?: string }> {
    if (!this.authService.isAdminOrManager()) {
      return { success: false, error: 'Solo administradores o gerentes pueden eliminar perfiles.' };
    }

    if (this.isRunning() && this.selectedProfileId() === id) {
      this.stopStation();
    }

    try {
      const { error } = await this.supabase
        .from('configuracion_impresion')
        .delete()
        .eq('id', id);

      if (error) {
        throw error;
      }

      await this.loadProfiles();
      return { success: true };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'No se pudo eliminar el perfil.';
      this.logger.error('Error eliminando configuracion_impresion', err, 'TicketQueueService');
      return { success: false, error: msg };
    }
  }

  async archivePendingTickets(): Promise<{ success: boolean; error?: string }> {
    if (!this.authService.isPosStaff()) {
      return { success: false, error: 'Solo personal POS puede archivar tickets históricos.' };
    }

    try {
      const { error } = await this.supabase
        .from('tickets')
        .update({ estado_impresion: 'archivado_historico' })
        .in('estado_impresion', ['pendiente', 'reclamado']);

      if (error) {
        throw error;
      }

      await this.loadQueue();
      this.toastService.show('Tickets pendientes archivados correctamente.', 'success');
      return { success: true };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Error al archivar tickets pendientes.';
      this.logger.error('Error archivando tickets pendientes', err, 'TicketQueueService');
      return { success: false, error: msg };
    }
  }

  async startStation(profileId?: number): Promise<{ started: boolean; error?: string }> {
    if (!isPlatformBrowser(this.platformId)) {
      return { started: false, error: 'Disponible únicamente en navegador.' };
    }

    if (profileId !== undefined && profileId !== null) {
      this.selectedProfileId.set(profileId);
    }

    const profile = this.selectedProfile();
    if (!profile) {
      return { started: false, error: 'Seleccioná o creá un perfil de impresora antes de iniciar.' };
    }

    if (!profile.activo) {
      return { started: false, error: 'El perfil seleccionado está inactivo.' };
    }

    await this.loadQueue();
    if (this.pendingCount() > 0 && profile.auto_imprimir) {
      return {
        started: false,
        error: `Hay ${this.pendingCount()} tickets pendientes históricos. Archivalos antes de activar la estación automática.`,
      };
    }

    this.stopStation();
    this.isRunning.set(true);
    this.subscribeRealtimeTickets();
    this.pollTimer = setInterval(() => {
      if (this.isRunning()) {
        void this.claimAndProcessPending();
      }
    }, PRINT_STATION_POLL_INTERVAL_MS);

    void this.claimAndProcessPending();
    return { started: true };
  }

  stopStation(): void {
    this.isRunning.set(false);
    if (this.realtimeDebounceTimer !== null) {
      clearTimeout(this.realtimeDebounceTimer);
      this.realtimeDebounceTimer = null;
    }
    if (this.pollTimer !== null) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    if (this.realtimeChannel) {
      try {
        void this.supabase.removeChannel(this.realtimeChannel);
      } catch {
        // Ignorar en teardown
      }
      this.realtimeChannel = null;
    }
  }

  async claimAndProcessPending(): Promise<void> {
    if (this.isClaiming) return;
    if (isPlatformBrowser(this.platformId) && isBrowserOffline()) return;

    const profile = this.selectedProfile();
    if (!profile) return;

    this.isClaiming = true;
    this.processing.set(true);
    this.error.set(null);

    try {
      const stationCode = this.resolveStationCode(profile);
      const tipos = profile.tipos_ticket?.length ? profile.tipos_ticket : ['ticket_cocina', 'ticket_llevar'];

      const { data, error } = await this.supabase.rpc('reclamar_tickets_impresion_v1', {
        p_estacion_codigo: stationCode,
        p_tipos: tipos,
        p_limit: 10,
        p_lease_seconds: 120,
      });

      if (error) {
        throw error;
      }

      const claimed = ((data?.tickets as QueuedTicketRow[]) ?? []);
      if (claimed.length === 0) {
        const hasLocalActive =
          this.pendingCount() > 0 ||
          this.tickets().some(
            (t) => t.estado_impresion === 'pendiente' || t.estado_impresion === 'reclamado'
          );
        if (hasLocalActive) {
          await this.loadQueue();
        }
        return;
      }

      for (const ticket of claimed) {
        try {
          await this.processSingleTicket(ticket, profile);
        } catch {
          // Error individual ya persistido con reportar_error_impresion_v1
        }
      }

      this.lastActivityAt.set(new Date().toISOString());
      await this.loadQueue();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Error procesando cola de impresión.';
      this.error.set(msg);
      this.logger.error('Error en claimAndProcessPending', err, 'TicketQueueService');
    } finally {
      this.isClaiming = false;
      this.processing.set(false);
    }
  }

  async printSingleTicketNow(
    ticket: QueuedTicketRow,
    overrideTransport?: PrintTransport
  ): Promise<{ success: boolean; error?: string }> {
    const profile = this.selectedProfile();
    const effectiveProfile: PrintStationConfig = {
      id: profile?.id ?? 0,
      sucursal_id: 1,
      nombre_dispositivo: profile?.nombre_dispositivo ?? 'Estación manual',
      transporte: overrideTransport ?? profile?.transporte ?? 'web',
      estacion_cocina_id: profile?.estacion_cocina_id ?? null,
      tipos_ticket: profile?.tipos_ticket ?? ['ticket_cocina', 'ticket_llevar', 'cuenta'],
      ancho_papel_mm: profile?.ancho_papel_mm ?? 58,
      auto_imprimir: false,
      copias: profile?.copias ?? 1,
      activo: true,
      estaciones_cocina: profile?.estaciones_cocina ?? null,
    };

    this.processing.set(true);
    try {
      await this.processSingleTicket(ticket, effectiveProfile);
      this.lastActivityAt.set(new Date().toISOString());
      await this.loadQueue();
      return { success: true };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'No se pudo imprimir el ticket.';
      await this.loadQueue();
      return { success: false, error: msg };
    } finally {
      this.processing.set(false);
    }
  }

  async requeueTicket(ticketId: number): Promise<{ success: boolean; error?: string }> {
    try {
      const { error } = await this.supabase.rpc('reencolar_ticket_impresion_v1', {
        p_ticket_id: ticketId,
      });
      if (error) {
        throw error;
      }
      await this.loadQueue();
      return { success: true };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'No se pudo reencolar el ticket.';
      this.logger.error('Error en reencolar_ticket_impresion_v1', err, 'TicketQueueService');
      return { success: false, error: msg };
    }
  }

  async confirmTicketManually(
    ticketId: number,
    transporte: PrintTransport = 'web'
  ): Promise<{ success: boolean; error?: string }> {
    try {
      const { error } = await this.supabase.rpc('confirmar_ticket_impreso_v1', {
        p_ticket_ids: [ticketId],
        p_transporte: transporte,
        p_resultado: 'impreso',
      });
      if (error) {
        throw error;
      }
      await this.loadQueue();
      return { success: true };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'No se pudo confirmar la impresión del ticket.';
      this.logger.error('Error en confirmar_ticket_impreso_v1', err, 'TicketQueueService');
      return { success: false, error: msg };
    }
  }

  async confirmManualPrintForOrder(
    orderId: number,
    ticketType: 'account' | 'kitchen',
    transporte: PrintTransport,
    resultado: 'impreso' | 'enviado' = 'impreso'
  ): Promise<void> {
    if (!orderId || (isPlatformBrowser(this.platformId) && isBrowserOffline())) {
      return;
    }

    try {
      const tipos: TicketType[] =
        ticketType === 'kitchen' ? ['ticket_cocina', 'ticket_llevar'] : ['cuenta'];

      const { data, error } = await this.supabase
        .from('tickets')
        .select('id')
        .eq('order_id', orderId)
        .in('tipo', tipos)
        .in('estado_impresion', ['pendiente', 'reclamado', 'enviado', 'error']);

      if (error || !data || data.length === 0) {
        return;
      }

      const ids = data.map((row: any) => Number(row.id)).filter((id) => Number.isFinite(id));
      if (ids.length === 0) return;

      const { error: rpcError } = await this.supabase.rpc('confirmar_ticket_impreso_v1', {
        p_ticket_ids: ids,
        p_transporte: transporte,
        p_resultado: resultado,
      });

      if (rpcError) {
        this.logger.warn('No se pudo confirmar ticket manual en BD', rpcError, 'TicketQueueService');
      } else if (this.tickets().length > 0 || this.isRunning()) {
        await this.loadQueue();
      }
    } catch (err) {
      this.logger.warn('Fallo no bloqueante confirmando impresión manual', err, 'TicketQueueService');
    }
  }

  private subscribeRealtimeTickets(): void {
    if (!isPlatformBrowser(this.platformId) || typeof this.supabase.channel !== 'function') {
      return;
    }

    const channel = this.supabase
      .channel(`print-station-tickets-${Date.now()}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'tickets' },
        () => {
          if (!this.isRunning()) return;
          if (this.realtimeDebounceTimer !== null) {
            clearTimeout(this.realtimeDebounceTimer);
          }
          this.realtimeDebounceTimer = setTimeout(() => {
            this.realtimeDebounceTimer = null;
            if (this.isRunning()) {
              void this.claimAndProcessPending();
            }
          }, PRINT_STATION_REALTIME_DEBOUNCE_MS);
        }
      );

    channel.subscribe();
    this.realtimeChannel = channel;
  }

  private resolveStationCode(profile: PrintStationConfig): string | null {
    if (profile.estaciones_cocina?.codigo) {
      return profile.estaciones_cocina.codigo;
    }
    if (profile.estacion_cocina_id) {
      return this.stations().find((s) => s.id === profile.estacion_cocina_id)?.codigo ?? null;
    }
    return null;
  }

  private async processSingleTicket(
    ticket: QueuedTicketRow,
    profile: PrintStationConfig
  ): Promise<void> {
    try {
      const printableOrder = await this.buildPrintableOrderForTicket(ticket);
      const isAccount = ticket.tipo === 'cuenta';
      const stationLabel = ticket.estacion_nombre || ticket.payload_resumen?.estacion_nombre;
      const stationTitle = isAccount
        ? undefined
        : stationLabel
          ? `*** ${stationLabel.toUpperCase()} ***`
          : ticket.tipo === 'ticket_llevar'
            ? '*** PARA LLEVAR ***'
            : '*** COCINA ***';

      const roundLabel = isAccount
        ? undefined
        : ticket.payload_resumen?.adicional || ticket.ronda > 1
          ? `ADICIONAL · RONDA ${ticket.ronda}`
          : `RONDA ${ticket.ronda}`;

      const result = await this.ticketService.printPrintableOrder(printableOrder, {
        type: isAccount ? 'account' : 'kitchen',
        transport: profile.transporte,
        paperWidthMm: profile.ancho_papel_mm,
        copies: profile.copias,
        stationTitle,
        roundLabel,
      });

      const { error: confirmError } = await this.supabase.rpc('confirmar_ticket_impreso_v1', {
        p_ticket_ids: [ticket.id],
        p_transporte: result.transportUsed,
        p_resultado: result.outcome,
      });

      if (confirmError) {
        throw confirmError;
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Fallo de impresión en estación.';
      this.logger.warn(`Error imprimiendo ticket #${ticket.id}`, err, 'TicketQueueService');
      await this.supabase.rpc('reportar_error_impresion_v1', {
        p_ticket_id: ticket.id,
        p_error: msg,
        p_transporte: profile.transporte,
      });
      throw err instanceof Error ? err : new Error(msg);
    }
  }

  private async buildPrintableOrderForTicket(ticket: QueuedTicketRow): Promise<PrintableOrder> {
    const itemIds = ticket.payload_resumen?.order_item_ids;

    if (this.authService.isPosStaff()) {
      const order = await this.orderRepository.findById(ticket.order_id, {
        itemIds: Array.isArray(itemIds) && itemIds.length > 0 ? itemIds : undefined,
      });
      if (order) {
        return order;
      }
      throw new Error(`No se encontró la orden #${ticket.order_id} para imprimir.`);
    }

    // Camino para rol cocinero: D7 RLS impide leer orders/order_items directamente.
    const stationCode = ticket.estacion_codigo ?? ticket.payload_resumen?.estacion_codigo ?? null;
    const { data, error } = await this.kdsApi.getQueue(stationCode, true);
    if (error) {
      throw error;
    }

    const queueItems = ((data?.items as KdsQueueItem[]) ?? []).filter((item) => {
      if (item.order_id !== ticket.order_id) return false;
      if (Array.isArray(itemIds) && itemIds.length > 0) {
        return itemIds.includes(item.item_id);
      }
      return item.ronda === ticket.ronda;
    });

    if (queueItems.length === 0) {
      throw new Error(`No hay ítems KDS disponibles para el ticket #${ticket.id}.`);
    }

    const resumen = ticket.payload_resumen;
    const first = queueItems[0];
    const printableItems: PrintableItem[] = queueItems.map((item) => ({
      id: item.item_id,
      orderId: item.order_id,
      nombreProducto: item.nombre_producto,
      cantidad: item.cantidad,
      precioUnitario: 0,
      total: 0,
      nota: item.nota ?? undefined,
      modificadores: (item.modificadores || []).map((m) => ({
        nombre: m.nombre,
        cantidad: m.cantidad,
        precioUnitario: 0,
      })),
    }));

    return {
      id: ticket.order_id,
      numeroOrden: resumen?.numero_orden ?? first.numero_orden ?? ticket.order_id,
      numeroMesa: resumen?.numero_mesa ?? first.numero_mesa ?? (resumen?.mesa_nombre || undefined),
      fechaCreacion: ticket.created_at,
      estadoPedido: 'pendiente',
      estadoPago: 'pendiente',
      total: 0,
      propina: 0,
      notaGeneral: resumen?.nota_general ?? first.nota_general ?? undefined,
      tipoServicio: resumen?.tipo_servicio ?? first.tipo_servicio_nombre ?? 'En mesa',
      items: printableItems,
    };
  }
}
