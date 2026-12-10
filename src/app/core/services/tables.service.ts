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
  MesaConCuentas,
  MesaEstado,
  MesaOperativa,
  MesaOrdenActiva,
  ZonaMesa,
} from '@core/models/table.model';

export const TABLES_REALTIME_DEBOUNCE_MS = 300;

@Injectable({ providedIn: 'root' })
export class TablesService {
  private readonly api = inject(TablesApi);
  private readonly logger = inject(LoggerService);
  private readonly platformId = inject(PLATFORM_ID);
  private readonly destroyRef = inject(DestroyRef);

  readonly zones = signal<ZonaMesa[]>([]);
  readonly tables = signal<MesaOperativa[]>([]);
  readonly activeOrders = signal<MesaOrdenActiva[]>([]);

  readonly loading = signal(false);
  readonly refreshing = signal(false);
  readonly updatingTableId = signal<number | null>(null);
  readonly error = signal<string | null>(null);

  readonly selectedZoneId = signal<number | null>(null);
  readonly selectedStatusFilter = signal<'all' | MesaEstado>('all');

  private realtimeChannel: any = null;
  private realtimeDebounceTimer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    this.destroyRef.onDestroy(() => {
      this.unsubscribeRealtime();
    });
  }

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
    return this.tablesWithOrders().filter((mesa) => {
      if (zoneId !== null && mesa.zona_id !== zoneId) return false;
      if (status !== 'all' && mesa.estado !== status) return false;
      return true;
    });
  });

  readonly summary = computed(() => {
    const all = this.tablesWithOrders();
    return {
      total: all.length,
      disponible: all.filter((m) => m.estado === 'disponible').length,
      ocupada: all.filter((m) => m.estado === 'ocupada').length,
      reservada: all.filter((m) => m.estado === 'reservada').length,
      limpieza: all.filter((m) => m.estado === 'limpieza').length,
      fuera_servicio: all.filter((m) => m.estado === 'fuera_servicio').length,
      pagada_falta_entregar: all.filter((m) => m.tiene_pagada_sin_entregar).length,
    };
  });

  async loadBoard(): Promise<void> {
    const isInitial = this.tables().length === 0;
    if (isInitial) {
      this.loading.set(true);
    } else {
      this.refreshing.set(true);
    }
    this.error.set(null);

    try {
      const [zonesRes, tablesRes, ordersRes] = await Promise.all([
        this.api.getZones(),
        this.api.getTables(),
        this.api.getActiveTableOrders(),
      ]);

      if (zonesRes.error) throw zonesRes.error;
      if (tablesRes.error) throw tablesRes.error;
      if (ordersRes.error) throw ordersRes.error;

      this.zones.set((zonesRes.data as ZonaMesa[]) ?? []);
      this.tables.set((tablesRes.data as MesaOperativa[]) ?? []);
      this.activeOrders.set(this.mapActiveOrders(ordersRes.data ?? []));
    } catch (err: unknown) {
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
    try {
      const [tablesRes, ordersRes] = await Promise.all([
        this.api.getTables(),
        this.api.getActiveTableOrders(),
      ]);

      if (tablesRes.error) throw tablesRes.error;
      if (ordersRes.error) throw ordersRes.error;

      this.tables.set((tablesRes.data as MesaOperativa[]) ?? []);
      this.activeOrders.set(this.mapActiveOrders(ordersRes.data ?? []));
    } catch (err: unknown) {
      this.logger.warn('Error al refrescar mesas tras evento Realtime', err, 'TablesService');
    }
  }

  async changeManualState(mesaId: number, estado: MesaEstado): Promise<{ success: boolean; error?: string }> {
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
