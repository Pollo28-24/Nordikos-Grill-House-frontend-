import { Injectable, inject } from '@angular/core';
import { SupabaseService } from '@shared/data-access/supabase.service';
import type { Json } from '@core/models/database.types';
import type {
  DescuentoTipo,
  PagoLineaRequest,
  TurnoCatalogo,
} from '@core/models/cash-register.model';
import { translateOrderCreateError } from '@core/utils/order-error.utils';

export interface RpcActionResult<T = Record<string, any>> {
  data: T | null;
  error: (Error & { error_code?: string }) | null;
  errorCode: string | null;
}

@Injectable({
  providedIn: 'root',
})
export class CashRegisterApi {
  private readonly supabase = inject(SupabaseService).client;

  private unwrapRpc<T = Record<string, any>>(
    result: { data: any; error: any },
    fallbackMessage: string
  ): RpcActionResult<T> {
    if (result.error) {
      const code = (result.error?.code as string | undefined) || null;
      const err = new Error(
        translateOrderCreateError(code, result.error?.message || fallbackMessage)
      ) as Error & { error_code?: string };
      if (code) err.error_code = code;
      return { data: null, error: err, errorCode: code };
    }

    const payload = result.data as (T & {
      status?: string;
      error_code?: string;
      message?: string;
    }) | null;

    if (payload && typeof payload === 'object' && 'status' in payload && payload.status !== 'success') {
      const code = payload.error_code || null;
      const err = new Error(
        translateOrderCreateError(code, payload.message || fallbackMessage)
      ) as Error & { error_code?: string };
      if (code) err.error_code = code;
      return { data: null, error: err, errorCode: code };
    }

    return { data: (payload as T) ?? null, error: null, errorCode: null };
  }

  async getTurnosCatalog(): Promise<{ data: TurnoCatalogo[]; error: Error | null }> {
    const { data, error } = await this.supabase
      .from('turnos')
      .select('id, nombre')
      .order('id', { ascending: true });

    if (error) {
      return { data: [], error: new Error(error.message || 'No se pudo cargar el catálogo de turnos.') };
    }
    return { data: (data ?? []) as TurnoCatalogo[], error: null };
  }

  async getMyCurrentShift() {
    const res = await this.supabase.rpc('obtener_mi_turno_caja_actual_v1');
    return this.unwrapRpc(res, 'No se pudo consultar el estado de la caja actual.');
  }

  async getShiftHistory(params?: {
    fechaInicio?: string | null;
    fechaFin?: string | null;
    limit?: number;
  }) {
    const res = await this.supabase.rpc('obtener_arqueos_caja_v1', {
      p_fecha_inicio: params?.fechaInicio ?? undefined,
      p_fecha_fin: params?.fechaFin ?? undefined,
      p_limit: params?.limit ?? 50,
    });
    return this.unwrapRpc(res, 'No se pudo obtener el historial de arqueos de caja.');
  }

  async getSalesSummary(params?: {
    fechaInicio?: string | null;
    fechaFin?: string | null;
  }) {
    const res = await this.supabase.rpc('obtener_resumen_ventas_v1', {
      p_fecha_inicio: params?.fechaInicio ?? undefined,
      p_fecha_fin: params?.fechaFin ?? undefined,
    });
    return this.unwrapRpc(res, 'No se pudo obtener el resumen financiero de ventas.');
  }

  async getOrderFinancialDetail(orderId: number) {
    const res = await this.supabase.rpc('obtener_detalle_financiero_orden_v1', {
      p_order_id: orderId,
    });
    return this.unwrapRpc(res, 'No se pudo cargar el detalle financiero de la orden.');
  }

  async getAuthorizingSupervisors() {
    const res = await this.supabase.rpc('listar_supervisores_autorizadores_v1');
    return this.unwrapRpc(res, 'No se pudieron obtener los supervisores autorizadores.');
  }

  async getMyPinStatus() {
    const res = await this.supabase.rpc('estado_mi_pin_supervisor_v1');
    return this.unwrapRpc(res, 'No se pudo consultar el estado de tu PIN POS.');
  }

  async configureSupervisorPin(pin: string, targetUsuarioId?: string | null) {
    const res = await this.supabase.rpc('configurar_pin_supervisor_v1', {
      p_pin: pin,
      p_target_usuario_id: targetUsuarioId ?? undefined,
    });
    return this.unwrapRpc(res, 'No se pudo configurar el PIN de autorización POS.');
  }

  async manageRegister(payload: {
    accion: 'crear' | 'editar' | 'toggle_activo';
    cajaId?: number | null;
    nombre?: string | null;
    codigo?: string | null;
    activo?: boolean | null;
  }) {
    const res = await this.supabase.rpc('gestionar_caja_v1', {
      p_accion: payload.accion,
      p_caja_id: payload.cajaId ?? undefined,
      p_nombre: payload.nombre ?? undefined,
      p_codigo: payload.codigo ?? undefined,
      p_activo: payload.activo ?? undefined,
    });
    return this.unwrapRpc(res, 'No se pudo actualizar la configuración de la caja.');
  }

  async openShift(payload: {
    cajaId: number;
    montoApertura: number;
    turnoCatalogoId?: number | null;
  }) {
    const res = await this.supabase.rpc('abrir_turno_caja_v1', {
      p_caja_id: payload.cajaId,
      p_monto_apertura: payload.montoApertura,
      p_turno_catalogo_id: payload.turnoCatalogoId ?? undefined,
    });
    return this.unwrapRpc(res, 'No se pudo abrir el turno de caja.');
  }

  async registerCashMovement(payload: {
    turnoCajaId: number;
    categoriaId: number;
    monto: number;
    descripcion: string;
    supervisorId?: string | null;
    pin?: string | null;
  }) {
    const res = await this.supabase.rpc('registrar_movimiento_caja_v1', {
      p_turno_caja_id: payload.turnoCajaId,
      p_categoria_id: payload.categoriaId,
      p_monto: payload.monto,
      p_descripcion: payload.descripcion,
      p_supervisor_id: payload.supervisorId ?? undefined,
      p_pin: payload.pin ?? undefined,
    });
    return this.unwrapRpc(res, 'No se pudo registrar el movimiento de caja.');
  }

  async closeShiftBlind(payload: {
    turnoCajaId: number;
    efectivoContado: number;
    tarjetaContada?: number | null;
    transferenciaContada?: number | null;
    desglose?: Record<string, number> | null;
    observaciones?: string | null;
  }) {
    const res = await this.supabase.rpc('cerrar_turno_caja_v1', {
      p_turno_caja_id: payload.turnoCajaId,
      p_efectivo_contado: payload.efectivoContado,
      p_tarjeta_contada: payload.tarjetaContada ?? undefined,
      p_transferencia_contada: payload.transferenciaContada ?? undefined,
      p_desglose: (payload.desglose ?? {}) as Json,
      p_observaciones: payload.observaciones ?? undefined,
    });
    return this.unwrapRpc(res, 'No se pudo realizar el cierre ciego de caja.');
  }

  async registerOrderPayments(payload: {
    orderId: number;
    pagos: PagoLineaRequest[];
    turnoCajaId?: number | null;
  }) {
    const res = await this.supabase.rpc('registrar_pago_orden_v1', {
      p_order_id: payload.orderId,
      p_pagos: payload.pagos as unknown as Json,
      p_turno_caja_id: payload.turnoCajaId ?? undefined,
    });
    return this.unwrapRpc(res, 'No se pudo registrar el cobro de la orden.');
  }

  async bulkChargeOrders(orderIds: number[], turnoCajaId?: number | null) {
    const res = await this.supabase.rpc('cobrar_ordenes_masivo_v1', {
      p_order_ids: orderIds,
      p_turno_caja_id: turnoCajaId ?? undefined,
    });
    return this.unwrapRpc(res, 'No se pudo realizar el cobro masivo de órdenes.');
  }

  async applyOrderDiscount(payload: {
    orderId: number;
    tipo: DescuentoTipo;
    etiqueta: string;
    motivo: string;
    valor?: number | null;
    supervisorId?: string | null;
    pin?: string | null;
  }) {
    const res = await this.supabase.rpc('aplicar_descuento_orden_v1', {
      p_order_id: payload.orderId,
      p_tipo: payload.tipo,
      p_etiqueta: payload.etiqueta,
      p_motivo: payload.motivo,
      p_valor: payload.valor ?? undefined,
      p_supervisor_id: payload.supervisorId ?? undefined,
      p_pin: payload.pin ?? undefined,
    });
    return this.unwrapRpc(res, 'No se pudo aplicar el descuento o cortesía.');
  }

  async voidOrderDiscount(payload: {
    descuentoId: number;
    motivo: string;
    supervisorId?: string | null;
    pin?: string | null;
  }) {
    const res = await this.supabase.rpc('anular_descuento_orden_v1', {
      p_descuento_id: payload.descuentoId,
      p_motivo: payload.motivo,
      p_supervisor_id: payload.supervisorId ?? undefined,
      p_pin: payload.pin ?? undefined,
    });
    return this.unwrapRpc(res, 'No se pudo anular el descuento.');
  }

  async voidPayment(payload: {
    pagoId: number;
    motivo: string;
    supervisorId?: string | null;
    pin?: string | null;
    turnoCajaId?: number | null;
  }) {
    const res = await this.supabase.rpc('anular_pago_pedido_v1', {
      p_pago_id: payload.pagoId,
      p_motivo: payload.motivo,
      p_supervisor_id: payload.supervisorId ?? undefined,
      p_pin: payload.pin ?? undefined,
      p_turno_caja_id: payload.turnoCajaId ?? undefined,
    });
    return this.unwrapRpc(res, 'No se pudo anular el pago registrado.');
  }

  async cancelOrderAudited(payload: {
    orderId: number;
    motivo: string;
    reembolsarEfectivo?: boolean;
    supervisorId?: string | null;
    pin?: string | null;
    turnoCajaId?: number | null;
  }) {
    const res = await this.supabase.rpc('cancelar_orden_auditada_v1', {
      p_order_id: payload.orderId,
      p_motivo: payload.motivo,
      p_reembolsar_efectivo: payload.reembolsarEfectivo ?? false,
      p_supervisor_id: payload.supervisorId ?? undefined,
      p_pin: payload.pin ?? undefined,
      p_turno_caja_id: payload.turnoCajaId ?? undefined,
    });
    return this.unwrapRpc(res, 'No se pudo cancelar o reembolsar la orden.');
  }
}
