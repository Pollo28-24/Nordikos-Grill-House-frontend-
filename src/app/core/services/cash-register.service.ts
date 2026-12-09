import { Injectable, PLATFORM_ID, computed, inject, signal } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { CashRegisterApi, RpcActionResult } from '@core/api/cash-register.api';
import { LoggerService } from '@core/services/logger.service';
import type {
  ArqueoCajaCorte,
  CajaOperativa,
  CategoriaMovimientoCaja,
  DescuentoTipo,
  MovimientoCajaItem,
  OrderFinancialDetail,
  PagoLineaRequest,
  RegisterPaymentRpcResponse,
  SupervisorAutorizador,
  SupervisorPinStatus,
  TurnoCajaActual,
  TurnoCatalogo,
  VentasResumenResponse,
} from '@core/models/cash-register.model';

@Injectable({
  providedIn: 'root',
})
export class CashRegisterService {
  private readonly api = inject(CashRegisterApi);
  private readonly logger = inject(LoggerService);
  private readonly platformId = inject(PLATFORM_ID);

  readonly activeShift = signal<TurnoCajaActual | null>(null);
  readonly openShifts = signal<TurnoCajaActual[]>([]);
  readonly registers = signal<CajaOperativa[]>([]);
  readonly turnosCatalog = signal<TurnoCatalogo[]>([]);
  readonly movementCategories = signal<CategoriaMovimientoCaja[]>([]);
  readonly activeMovements = signal<MovimientoCajaItem[]>([]);
  readonly shiftHistory = signal<ArqueoCajaCorte[]>([]);
  readonly authorizers = signal<SupervisorAutorizador[]>([]);
  readonly pinStatus = signal<SupervisorPinStatus | null>(null);

  readonly loading = signal(false);
  readonly historyLoading = signal(false);
  readonly loaded = signal(false);
  readonly error = signal<string | null>(null);

  readonly hasOwnOpenShift = computed(() => Boolean(this.activeShift()));
  readonly hasOpenShift = computed(
    () => Boolean(this.activeShift()) || this.openShifts().length > 0
  );
  readonly defaultChargeShiftId = computed(
    () =>
      this.activeShift()?.id ??
      (this.openShifts().length === 1 ? this.openShifts()[0].id : null)
  );
  readonly activeRegisters = computed(() => this.registers().filter((r) => r.activo));
  readonly authorizersWithPin = computed(() =>
    this.authorizers().filter((a) => a.tiene_pin)
  );

  async refreshActiveState(): Promise<boolean> {
    if (!isPlatformBrowser(this.platformId)) return false;

    this.loading.set(true);
    this.error.set(null);

    try {
      const [shiftRes, catalogRes] = await Promise.all([
        this.api.getMyCurrentShift(),
        this.turnosCatalog().length === 0
          ? this.api.getTurnosCatalog()
          : Promise.resolve({ data: this.turnosCatalog(), error: null }),
      ]);

      if (shiftRes.error || !shiftRes.data) {
        const msg = shiftRes.error?.message || 'No se pudo cargar el turno de caja.';
        this.error.set(msg);
        this.logger.warn(msg, shiftRes.error, 'CashRegisterService');
        return false;
      }

      const payload = shiftRes.data as Record<string, any>;
      this.activeShift.set((payload['mi_turno'] as TurnoCajaActual | null) ?? null);
      this.openShifts.set((payload['turnos_abiertos'] as TurnoCajaActual[]) ?? []);
      this.registers.set((payload['cajas'] as CajaOperativa[]) ?? []);
      this.movementCategories.set(
        (payload['categorias_movimiento'] as CategoriaMovimientoCaja[]) ?? []
      );
      this.activeMovements.set(
        (payload['movimientos_turno'] as MovimientoCajaItem[]) ?? []
      );

      if (!catalogRes.error && catalogRes.data.length > 0) {
        this.turnosCatalog.set(catalogRes.data);
      }

      this.loaded.set(true);
      return true;
    } catch (err: any) {
      this.error.set(err?.message || 'Error al sincronizar el estado de caja.');
      this.logger.error('Error en refreshActiveState', err, 'CashRegisterService');
      return false;
    } finally {
      this.loading.set(false);
    }
  }

  async ensureLoaded(): Promise<void> {
    if (!isPlatformBrowser(this.platformId)) return;
    if (!this.loaded()) {
      await this.refreshActiveState();
    }
  }

  async loadShiftHistory(params?: {
    fechaInicio?: string | null;
    fechaFin?: string | null;
    limit?: number;
  }): Promise<RpcActionResult<{ arqueos: ArqueoCajaCorte[] }>> {
    this.historyLoading.set(true);
    try {
      const res = await this.api.getShiftHistory(params);
      if (!res.error && res.data) {
        const list = (res.data['arqueos'] as ArqueoCajaCorte[]) ?? [];
        this.shiftHistory.set(list);
      }
      return res as RpcActionResult<{ arqueos: ArqueoCajaCorte[] }>;
    } finally {
      this.historyLoading.set(false);
    }
  }

  async loadAuthorizers(force = false): Promise<SupervisorAutorizador[]> {
    if (!isPlatformBrowser(this.platformId)) return [];
    if (!force && this.authorizers().length > 0) {
      return this.authorizers();
    }
    const res = await this.api.getAuthorizingSupervisors();
    if (!res.error && res.data) {
      const list = (res.data['supervisores'] as SupervisorAutorizador[]) ?? [];
      this.authorizers.set(list);
      return list;
    }
    return this.authorizers();
  }

  async loadMyPinStatus(): Promise<RpcActionResult<SupervisorPinStatus>> {
    const res = await this.api.getMyPinStatus();
    if (!res.error && res.data) {
      this.pinStatus.set({
        tiene_pin: Boolean(res.data['tiene_pin']),
        bloqueado_hasta: (res.data['bloqueado_hasta'] as string | null) ?? null,
        updated_at: (res.data['updated_at'] as string | null) ?? null,
      });
    }
    return res as RpcActionResult<SupervisorPinStatus>;
  }

  async configurePin(
    pin: string,
    targetUsuarioId?: string | null
  ): Promise<RpcActionResult> {
    const res = await this.api.configureSupervisorPin(pin, targetUsuarioId);
    if (!res.error) {
      await Promise.all([this.loadMyPinStatus(), this.loadAuthorizers(true)]);
    }
    return res;
  }

  async manageRegister(payload: {
    accion: 'crear' | 'editar' | 'toggle_activo';
    cajaId?: number | null;
    nombre?: string | null;
    codigo?: string | null;
    activo?: boolean | null;
  }): Promise<RpcActionResult<{ caja: CajaOperativa }>> {
    const res = await this.api.manageRegister(payload);
    if (!res.error) {
      await this.refreshActiveState();
    }
    return res as RpcActionResult<{ caja: CajaOperativa }>;
  }

  async openShift(payload: {
    cajaId: number;
    montoApertura: number;
    turnoCatalogoId?: number | null;
  }): Promise<RpcActionResult<{ turno_caja: TurnoCajaActual }>> {
    const res = await this.api.openShift(payload);
    if (!res.error) {
      await this.refreshActiveState();
    }
    return res as RpcActionResult<{ turno_caja: TurnoCajaActual }>;
  }

  async registerCashMovement(payload: {
    turnoCajaId: number;
    categoriaId: number;
    monto: number;
    descripcion: string;
    supervisorId?: string | null;
    pin?: string | null;
  }): Promise<RpcActionResult<{ movimiento: MovimientoCajaItem }>> {
    const res = await this.api.registerCashMovement(payload);
    if (!res.error) {
      await this.refreshActiveState();
    }
    return res as RpcActionResult<{ movimiento: MovimientoCajaItem }>;
  }

  async closeShiftBlind(payload: {
    turnoCajaId: number;
    efectivoContado: number;
    tarjetaContada?: number | null;
    transferenciaContada?: number | null;
    desglose?: Record<string, number> | null;
    observaciones?: string | null;
  }): Promise<RpcActionResult<{ corte: ArqueoCajaCorte }>> {
    const res = await this.api.closeShiftBlind(payload);
    if (!res.error) {
      await this.refreshActiveState();
    }
    return res as RpcActionResult<{ corte: ArqueoCajaCorte }>;
  }

  async registerOrderPayments(payload: {
    orderId: number;
    pagos: PagoLineaRequest[];
    turnoCajaId?: number | null;
  }): Promise<RpcActionResult<RegisterPaymentRpcResponse>> {
    const res = await this.api.registerOrderPayments(payload);
    if (!res.error) {
      await this.refreshActiveState();
    }
    return res as RpcActionResult<RegisterPaymentRpcResponse>;
  }

  async bulkChargeOrders(
    orderIds: number[],
    turnoCajaId?: number | null
  ): Promise<RpcActionResult> {
    const res = await this.api.bulkChargeOrders(orderIds, turnoCajaId);
    if (!res.error) {
      await this.refreshActiveState();
    }
    return res;
  }

  async applyOrderDiscount(payload: {
    orderId: number;
    tipo: DescuentoTipo;
    etiqueta: string;
    motivo: string;
    valor?: number | null;
    supervisorId?: string | null;
    pin?: string | null;
  }): Promise<RpcActionResult> {
    return this.api.applyOrderDiscount(payload);
  }

  async voidOrderDiscount(payload: {
    descuentoId: number;
    motivo: string;
    supervisorId?: string | null;
    pin?: string | null;
  }): Promise<RpcActionResult> {
    return this.api.voidOrderDiscount(payload);
  }

  async voidPayment(payload: {
    pagoId: number;
    motivo: string;
    supervisorId?: string | null;
    pin?: string | null;
    turnoCajaId?: number | null;
  }): Promise<RpcActionResult> {
    const res = await this.api.voidPayment(payload);
    if (!res.error) {
      await this.refreshActiveState();
    }
    return res;
  }

  async cancelOrderAudited(payload: {
    orderId: number;
    motivo: string;
    reembolsarEfectivo?: boolean;
    supervisorId?: string | null;
    pin?: string | null;
    turnoCajaId?: number | null;
  }): Promise<RpcActionResult> {
    const res = await this.api.cancelOrderAudited(payload);
    if (!res.error) {
      await this.refreshActiveState();
    }
    return res;
  }

  async getOrderFinancialDetail(
    orderId: number
  ): Promise<RpcActionResult<OrderFinancialDetail>> {
    return this.api.getOrderFinancialDetail(orderId) as Promise<
      RpcActionResult<OrderFinancialDetail>
    >;
  }

  async getSalesSummary(params?: {
    fechaInicio?: string | null;
    fechaFin?: string | null;
  }): Promise<RpcActionResult<VentasResumenResponse>> {
    return this.api.getSalesSummary(params) as Promise<
      RpcActionResult<VentasResumenResponse>
    >;
  }

  resetSessionState(): void {
    this.activeShift.set(null);
    this.openShifts.set([]);
    this.registers.set([]);
    this.movementCategories.set([]);
    this.activeMovements.set([]);
    this.shiftHistory.set([]);
    this.authorizers.set([]);
    this.pinStatus.set(null);
    this.loaded.set(false);
    this.error.set(null);
  }
}
