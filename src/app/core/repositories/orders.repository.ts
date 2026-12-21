import { Injectable, inject } from '@angular/core';
import { OrdersApi } from '@core/api/orders.api';
import { SupabaseService } from '@shared/data-access/supabase.service';
import { LoggerService } from '@core/services/logger.service';
import {
  isBrowserOffline,
  isNetworkFailure,
  PosOfflineCacheService,
} from '@core/services/pos-offline-cache.service';
import {
  ItemAdjustmentReason,
  OrderItemSnapshot,
  OrderSnapshot,
  ServiceTypeCode,
  SyncStatus,
} from '@core/domain/order/order.types';
import { OrderAggregate } from '@core/domain/order/order.aggregate';

export interface RepositoryExecutionResult<T = unknown> {
  success: boolean;
  data?: T;
  error?: string;
  syncStatus: SyncStatus;
}

@Injectable({ providedIn: 'root' })
export class OrdersRepository {
  private readonly api = inject(OrdersApi);
  private readonly supabase = inject(SupabaseService).client;
  private readonly logger = inject(LoggerService);
  private readonly offlineCache = inject(PosOfflineCacheService, { optional: true });

  /**
   * Obtiene la orden por ID y la mapea a un OrderAggregate de dominio puro (con respaldo offline).
   */
  async getOrderAggregate(orderId: number | string): Promise<{ aggregate: OrderAggregate | null; error?: string }> {
    const cacheKey = `orders:detail:${orderId}`;
    try {
      const { order, orderError, items, itemsError } = await this.api.getOrderById(orderId);

      if (orderError) {
        if (isNetworkFailure(orderError)) {
          const offlineFallback = await this.tryLoadOrderFromCache(orderId);
          if (offlineFallback) return { aggregate: offlineFallback };
        }
        this.logger.error('Error al obtener orden de Supabase', orderError, 'OrdersRepository');
        return { aggregate: null, error: orderError.message };
      }

      if (!order) {
        return { aggregate: null, error: 'Orden no encontrada' };
      }

      if (itemsError) {
        this.logger.error('Error al obtener items de orden', itemsError, 'OrdersRepository');
        return { aggregate: null, error: itemsError.message };
      }

      const resolvedItems = items || [];
      void this.offlineCache?.saveSnapshot(cacheKey, { order, items: resolvedItems });

      const snapshot = this.mapToSnapshot(order, resolvedItems);
      const aggregate = OrderAggregate.create(snapshot);
      return { aggregate };
    } catch (err: any) {
      if (isNetworkFailure(err)) {
        const offlineFallback = await this.tryLoadOrderFromCache(orderId);
        if (offlineFallback) return { aggregate: offlineFallback };
      }
      this.logger.error('Excepción al cargar orden', err, 'OrdersRepository');
      return { aggregate: null, error: err?.message || 'Error inesperado de repositorio' };
    }
  }

  private async tryLoadOrderFromCache(orderId: number | string): Promise<OrderAggregate | null> {
    const cachedDetail = await this.offlineCache?.getSnapshot<{ order: any; items: any[] }>(
      `orders:detail:${orderId}`
    );
    if (cachedDetail?.data?.order) {
      const snapshot = this.mapToSnapshot(cachedDetail.data.order, cachedDetail.data.items ?? []);
      return OrderAggregate.create(snapshot);
    }

    const cachedList = await this.offlineCache?.getSnapshot<any[]>('orders:list:latest');
    const summaryMatch = cachedList?.data?.find((o) => String(o?.id) === String(orderId));
    if (summaryMatch) {
      const snapshot = this.mapToSnapshot(
        {
          ...summaryMatch,
          clientes: { nombre: summaryMatch.cliente_nombre, telefono: summaryMatch.cliente_telefono },
          tipos_servicio: { nombre: summaryMatch.tipo_servicio_nombre },
        },
        []
      );
      return OrderAggregate.create(snapshot);
    }

    return null;
  }

  /**
   * Persiste el ajuste de cantidad de un ítem mediante RPC atómica en servidor.
   */
  async persistItemQuantityAdjustment(
    orderId: number,
    itemId: number,
    newQuantity: number,
    _newLineTotal: number,
    newOrderTotal: number,
    reason: ItemAdjustmentReason,
    commandId: string
  ): Promise<RepositoryExecutionResult<{ newQuantity: number; newOrderTotal: number }>> {
    return this.executeWithRetry(async () => {
      const { data, error } = await this.api.rpcAdjustOrderItemQuantityV1({
        p_order_id: orderId,
        p_item_id: itemId,
        p_nueva_cantidad: newQuantity,
        p_motivo: reason,
      });
      if (error) throw error;

      const res = data as {
        status?: string;
        message?: string;
        new_quantity?: number;
        new_order_total?: number;
      } | null;
      if (!res || res.status !== 'success') {
        throw new Error(res?.message || 'Error al ajustar cantidad en servidor');
      }

      const authoritativeTotal = Number(res.new_order_total ?? newOrderTotal);
      const authoritativeQty = Number(res.new_quantity ?? newQuantity);
      this.logger.info('Ajuste de ítem persistido con éxito', { orderId, itemId, newQuantity: authoritativeQty, reason, commandId }, 'OrdersRepository');
      return { newQuantity: authoritativeQty, newOrderTotal: authoritativeTotal };
    }, commandId);
  }

  /**
   * Persiste la anulación de una línea completa mediante RPC atómica en servidor.
   */
  async persistItemCancellation(
    orderId: number,
    itemId: number,
    newOrderTotal: number,
    reason: ItemAdjustmentReason,
    commandId: string
  ): Promise<RepositoryExecutionResult<{ cancelledItemId: number; newOrderTotal: number }>> {
    return this.executeWithRetry(async () => {
      const { data, error } = await this.api.rpcCancelOrderItemV1({
        p_order_id: orderId,
        p_item_id: itemId,
        p_motivo: reason,
      });
      if (error) throw error;

      const res = data as {
        status?: string;
        message?: string;
        new_order_total?: number;
      } | null;
      if (!res || res.status !== 'success') {
        throw new Error(res?.message || 'Error al cancelar línea en servidor');
      }

      const authoritativeTotal = Number(res.new_order_total ?? newOrderTotal);
      this.logger.info('Línea de orden cancelada con éxito', { orderId, itemId, reason, commandId }, 'OrdersRepository');
      return { cancelledItemId: itemId, newOrderTotal: authoritativeTotal };
    }, commandId);
  }

  /**
   * Persiste el cambio de tipo de servicio o mesa vía RPC atómica en servidor.
   */
  async persistServiceTypeChange(
    orderId: number,
    serviceTypeId: number,
    serviceCode: ServiceTypeCode,
    numeroMesa: string | null,
    direccionEntrega: string | null,
    commandId: string,
    options?: {
      mesaId?: number | null;
      numeroComensales?: number | null;
      referencias?: string | null;
    }
  ): Promise<RepositoryExecutionResult<{ serviceCode: ServiceTypeCode; mesaId?: number | null; numeroMesa?: string | null }>> {
    const nonRetryableCodes = new Set([
      'ORDER_NOT_FOUND',
      'ORDER_CANCELLED',
      'ORDER_LOCKED_FOR_SERVICE_CHANGE',
      'TABLE_NOT_AVAILABLE',
      'INVALID_GUEST_COUNT',
      'SERVICE_TYPE_INVALID',
      '42501',
    ]);

    return this.executeWithRetry(async () => {
      const rpcPayload: {
        p_order_id: number;
        p_tipo_servicio_id: number;
        p_mesa_id?: number | null;
        p_numero_mesa?: string | null;
        p_numero_comensales?: number | null;
        p_direccion_entrega?: string | null;
        p_referencias?: string | null;
      } = {
        p_order_id: orderId,
        p_tipo_servicio_id: serviceTypeId,
        p_mesa_id: serviceCode === 'comedor' ? (options?.mesaId ?? null) : null,
        p_numero_mesa: serviceCode === 'comedor' ? numeroMesa : null,
        p_numero_comensales: serviceCode === 'comedor' ? (options?.numeroComensales ?? null) : null,
        p_direccion_entrega: serviceCode === 'domicilio' ? (direccionEntrega ?? null) : null,
      };
      if (options?.referencias !== undefined) {
        rpcPayload.p_referencias = serviceCode === 'domicilio' ? (options.referencias ?? null) : null;
      }

      const { data, error } = await this.api.changeServiceOrMesa(rpcPayload);

      if (error) {
        const err = error as Error & { error_code?: string; nonRetryable?: boolean };
        if (err.error_code && nonRetryableCodes.has(err.error_code)) {
          err.nonRetryable = true;
        }
        throw err;
      }

      const persistedMesaId =
        data && typeof data['mesa_id'] === 'number'
          ? data['mesa_id']
          : (serviceCode === 'comedor' ? (options?.mesaId ?? null) : null);
      const persistedNumeroMesa =
        data && typeof data['numero_mesa'] === 'string'
          ? data['numero_mesa']
          : (serviceCode === 'comedor' ? numeroMesa : null);

      this.logger.info(
        'Servicio/mesa actualizado vía RPC en Supabase',
        { orderId, serviceCode, mesaId: persistedMesaId, numeroMesa: persistedNumeroMesa, commandId },
        'OrdersRepository'
      );
      return {
        serviceCode,
        mesaId: persistedMesaId,
        numeroMesa: persistedNumeroMesa,
      };
    }, commandId);
  }

  /**
   * Persiste la anulación de la comanda completa mediante RPC atómica con validación de rol.
   */
  async persistOrderCancellation(
    orderId: number,
    reason: string,
    commandId: string
  ): Promise<RepositoryExecutionResult<{ orderId: number }>> {
    return this.executeWithRetry(async () => {
      const { error } = await this.api.cancelOrder(orderId, reason);
      if (error) throw error;

      this.logger.info('Comanda cancelada vía RPC en Supabase', { orderId, reason, commandId }, 'OrdersRepository');
      return { orderId };
    }, commandId);
  }

  /**
   * Persiste el registro de cobro/pago de la comanda calculando total en servidor vía RPC.
   */
  async persistPaymentRegistration(
    orderId: number,
    paymentMethodId: number,
    propina: number,
    total: number,
    commandId: string
  ): Promise<RepositoryExecutionResult<{ orderId: number; total: number }>> {
    return this.executeWithRetry(async () => {
      const { data, error } = await this.api.registerPayment(orderId, paymentMethodId, propina);
      if (error) throw error;

      const authoritativeTotal = Number(data?.['total'] ?? total);
      this.logger.info('Pago de comanda registrado vía RPC', { orderId, paymentMethodId, propina, total: authoritativeTotal, commandId }, 'OrdersRepository');
      return { orderId, total: authoritativeTotal };
    }, commandId);
  }

  // ------------------------------------------------------------------------
  // Mecanismo de Reintentos con Retroceso Exponencial (Exponential Backoff)
  // ------------------------------------------------------------------------

  private async executeWithRetry<T>(
    operation: () => Promise<T>,
    commandId: string,
    maxRetries = 3
  ): Promise<RepositoryExecutionResult<T>> {
    let attempt = 0;
    const delays = [1000, 2000, 4000]; // 1s, 2s, 4s

    while (attempt <= maxRetries) {
      try {
        if (isBrowserOffline()) {
          const offlineErr: any = new Error(
            'Sin conexión a internet: esta operación requiere red para registrarse en el servidor.'
          );
          offlineErr.nonRetryable = true;
          throw offlineErr;
        }
        const data = await operation();
        return {
          success: true,
          data,
          syncStatus: 'SYNCED',
        };
      } catch (err: any) {
        attempt++;
        const isConflict = err?.code === '409' || err?.status === 409;
        if (isConflict) {
          this.logger.warn(`Conflicto de concurrencia detectado para command ${commandId}`, err, 'OrdersRepository');
          return {
            success: false,
            error: 'Conflicto de concurrencia. La orden fue modificada por otro usuario.',
            syncStatus: 'CONFLICT',
          };
        }

        if (err?.nonRetryable === true || err?.code === '42501') {
          this.logger.warn(`Operación rechazada sin reintentos para command ${commandId}`, err, 'OrdersRepository');
          return {
            success: false,
            error: err?.code === '42501'
              ? 'No tienes permisos suficientes para realizar esta operación.'
              : (err?.message || 'Operación no permitida.'),
            syncStatus: 'FAILED',
          };
        }

        if (attempt > maxRetries) {
          this.logger.error(`Operación falló definitivamente tras ${maxRetries} intentos`, err, 'OrdersRepository');
          return {
            success: false,
            error: err?.message || 'Error de persistencia remota',
            syncStatus: 'FAILED',
          };
        }

        const delay = delays[attempt - 1] || 4000;
        this.logger.warn(`Intento ${attempt} fallido. Reintentando en ${delay}ms...`, err, 'OrdersRepository');
        await new Promise((resolve) => setTimeout(resolve, delay));
      }
    }

    return {
      success: false,
      error: 'Reintentos agotados',
      syncStatus: 'FAILED',
    };
  }

  // ------------------------------------------------------------------------
  // Mapeador de Base de Datos a Snapshot de Dominio
  // ------------------------------------------------------------------------

  private mapToSnapshot(order: any, rawItems: any[]): OrderSnapshot {
    const rawCode = (order.tipos_servicio?.nombre || '').toLowerCase();
    let serviceCode: ServiceTypeCode = 'comedor';
    if (rawCode.includes('llevar') || rawCode.includes('take')) {
      serviceCode = 'llevar';
    } else if (rawCode.includes('domicilio') || rawCode.includes('delivery')) {
      serviceCode = 'domicilio';
    }

    const items: OrderItemSnapshot[] = rawItems.map((item: any) => ({
      id: Number(item.id),
      producto_id: Number(item.producto_id || 0),
      nombre_producto: item.nombre_producto || 'Producto',
      cantidad: Number(item.cantidad || 0),
      precio_unitario: Number(item.precio_unitario || 0),
      total: Number(item.total || item.cantidad * item.precio_unitario || 0),
      nota: item.nota || null,
      estado: item.estado === 'cancelado' ? 'cancelado' : 'activo',
      motivo_ajuste: item.motivo_cancelacion || item.motivo_ajuste || null,
      motivo_cancelacion: item.motivo_cancelacion || null,
      ronda: item.ronda !== undefined && item.ronda !== null ? Number(item.ronda) : null,
      estado_cocina: item.estado_cocina || null,
      iniciado_en: item.iniciado_en || null,
      listo_en: item.listo_en || null,
      servido_en: item.servido_en || null,
      cancelado_en: item.cancelado_en || null,
      modificadores: (item.modificadores || []).map((m: any) => ({
        id: Number(m.id),
        nombre_modificador: m.nombre_modificador || m.nombre || '',
        cantidad: Number(m.cantidad || 1),
        precio_unitario: Number(m.precio_unitario || 0),
      })),
      syncStatus: 'SYNCED',
    }));

    return {
      id: Number(order.id),
      numero_orden: order.numero_orden ? Number(order.numero_orden) : undefined,
      version: 1,
      cliente_id: order.cliente_id ? Number(order.cliente_id) : null,
      cliente_nombre: order.clientes?.nombre || 'Consumidor Final',
      cliente_telefono: order.clientes?.telefono || undefined,
      cliente_email: order.clientes?.email || null,
      cliente_direccion: order.clientes?.direccion || null,
      clientes: order.clientes
        ? {
            id: order.clientes.id ? Number(order.clientes.id) : undefined,
            nombre: order.clientes.nombre ?? null,
            telefono: order.clientes.telefono ?? null,
            email: order.clientes.email ?? null,
            direccion: order.clientes.direccion ?? null,
          }
        : null,
      metodo_pago_id: Number(order.metodo_pago_id || 1),
      metodo_pago_nombre: order.metodos_pago?.nombre || undefined,
      metodos_pago: order.metodos_pago ? { nombre: order.metodos_pago.nombre ?? null } : null,
      tipo_servicio_id: Number(order.tipo_servicio_id || 1),
      tipo_servicio_codigo: serviceCode,
      tipo_servicio_nombre: order.tipos_servicio?.nombre || undefined,
      tipos_servicio: order.tipos_servicio ? { nombre: order.tipos_servicio.nombre ?? null } : null,
      mesa_id: order.mesa_id ? Number(order.mesa_id) : null,
      numero_mesa: order.numero_mesa ? String(order.numero_mesa) : null,
      numero_comensales: order.numero_comensales ? Number(order.numero_comensales) : null,
      direccion_entrega: order.direccion_entrega ? String(order.direccion_entrega) : null,
      referencias: order.referencias ? String(order.referencias) : null,
      latitude: order.latitude !== undefined && order.latitude !== null ? Number(order.latitude) : null,
      longitude: order.longitude !== undefined && order.longitude !== null ? Number(order.longitude) : null,
      accuracy: order.accuracy !== undefined && order.accuracy !== null ? Number(order.accuracy) : null,
      zona_entrega_id: order.zona_entrega_id ? Number(order.zona_entrega_id) : null,
      repartidor_id: order.repartidor_id || null,
      estado_entrega: order.estado_entrega || null,
      hora_asignacion_reparto: order.hora_asignacion_reparto || null,
      hora_salida_reparto: order.hora_salida_reparto || null,
      hora_entrega_real: order.hora_entrega_real || null,
      motivo_fallo_entrega: order.motivo_fallo_entrega || null,
      instrucciones_entrega: order.instrucciones_entrega || null,
      turno_id: order.turno_id ? Number(order.turno_id) : null,
      turno_nombre: order.turnos?.nombre || null,
      turnos: order.turnos ? { nombre: order.turnos.nombre ?? null } : null,
      estado_pedido: order.estado_pedido || 'pendiente',
      estado_pago: order.estado_pago || 'pendiente',
      items,
      subtotal:
        order.subtotal !== undefined && order.subtotal !== null
          ? Number(order.subtotal)
          : Math.max(0, Number(order.total || 0) - Number(order.propina || 0)),
      total_descuentos: Number(order.total_descuentos || 0),
      total_pagado: Number(order.total_pagado || 0),
      turno_caja_id: order.turno_caja_id ? Number(order.turno_caja_id) : null,
      propina: Number(order.propina || 0),
      total: Number(order.total || 0),
      nota_general: order.nota_general || null,
      motivo_cancelacion: order.motivo_cancelacion || null,
      fecha_creacion: order.fecha_creacion || new Date().toISOString(),
      fecha_cierre: order.fecha_cierre || null,
    };
  }
}
