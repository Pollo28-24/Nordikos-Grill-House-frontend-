import { Injectable, inject } from '@angular/core';
import { SupabaseService } from '@shared/data-access/supabase.service';
import { unwrapOrderRpcResult } from '@core/utils/order-error.utils';

@Injectable({ providedIn: 'root' })
export class OrdersApi {
  private readonly supabase = inject(SupabaseService).client;

  getOrdersQuery(dateFilter?: { start: string; end: string }, limit: number = 200) {
    let query = this.supabase
      .from('orders')
      .select(`
        id, numero_orden, nota_general, fecha_creacion, fecha_cierre,
        subtotal, total_descuentos, total_pagado, turno_caja_id, total, propina,
        estado_pedido, estado_pago, metodo_pago_id, tipo_servicio_id, turno_id,
        mesa_id, numero_mesa, numero_comensales,
        direccion_entrega, referencias, latitude, longitude, accuracy,
        clientes (id, nombre, telefono, email, direccion), tipos_servicio (nombre)
      `)
      .order('fecha_creacion', { ascending: false });

    if (dateFilter) {
      query = query.gte('fecha_creacion', dateFilter.start).lte('fecha_creacion', dateFilter.end);
    } else {
      query = query.limit(limit);
    }
    return query;
  }

  getOrderListItem(orderId: number) {
    return this.supabase
      .from('orders')
      .select(`
        id, numero_orden, nota_general, fecha_creacion, fecha_cierre,
        subtotal, total_descuentos, total_pagado, turno_caja_id, total, propina,
        estado_pedido, estado_pago, metodo_pago_id, tipo_servicio_id, turno_id,
        mesa_id, numero_mesa, numero_comensales,
        clientes (id, nombre, telefono, email, direccion), tipos_servicio (nombre),
        order_items (
          id, cantidad, precio_unitario, nombre_producto, nota, producto_id,
          order_item_modificadores (id, nombre_modificador, cantidad, precio_unitario)
        )
      `)
      .eq('id', orderId)
      .maybeSingle();
  }

  rpcCreateOrderV1(payload: any) { 
    return this.supabase.rpc('orders_create_v1', payload); 
  }

  rpcAddItemsToOrderV1(payload: {
    p_order_id: number;
    p_items: any[];
    p_nota_general: string | null;
    p_propina: number | null;
  }) {
    return this.supabase.rpc('agregar_items_orden_v1', payload);
  }

  rpcAdjustOrderItemQuantityV1(payload: {
    p_order_id: number;
    p_item_id: number;
    p_nueva_cantidad: number;
    p_motivo?: string | null;
  }) {
    return this.supabase.rpc('ajustar_cantidad_item_orden_v1', payload);
  }

  rpcCancelOrderItemV1(payload: {
    p_order_id: number;
    p_item_id: number;
    p_motivo?: string | null;
  }) {
    return this.supabase.rpc('cancelar_item_orden_v1', payload);
  }

  async updateOrderStatus(orderId: number, status: string, _closeDate: string | null = null) {
    const res = await this.supabase.rpc('actualizar_estado_pedido_v1', {
      p_order_id: orderId,
      p_estado_pedido: status,
    });
    return unwrapOrderRpcResult(res as any, 'No se pudo actualizar el estado de la orden.');
  }

  async updatePaymentStatus(orderId: number, status: string) {
    const res = await this.supabase.rpc('actualizar_estado_pago_orden_v1', {
      p_order_id: orderId,
      p_estado_pago: status,
      p_metodo_pago_id: null,
      p_propina: null,
    });
    return unwrapOrderRpcResult(res as any, 'No se pudo actualizar el estado de pago.');
  }

  async registerPayment(orderId: number, paymentMethodId: number, propina: number) {
    const res = await this.supabase.rpc('actualizar_estado_pago_orden_v1', {
      p_order_id: orderId,
      p_estado_pago: 'pagado',
      p_metodo_pago_id: paymentMethodId,
      p_propina: propina,
    });
    return unwrapOrderRpcResult<{ order_id?: number; total?: number } & Record<string, any>>(
      res as any,
      'No se pudo registrar el cobro.'
    );
  }

  async bulkUpdateOrderStatus(ids: number[], status: string, _closeDate: string | null = null) {
    const res = await this.supabase.rpc('actualizar_estado_pedido_masivo_v1', {
      p_order_ids: ids,
      p_estado_pedido: status,
    });
    return unwrapOrderRpcResult(res as any, 'No se pudo actualizar el estado de las órdenes.');
  }

  async bulkUpdatePaymentStatus(
    ids: number[],
    status: string,
    turnoCajaId: number | null = null
  ) {
    if (status === 'pagado') {
      const res = await this.supabase.rpc('cobrar_ordenes_masivo_v1', {
        p_order_ids: ids,
        p_turno_caja_id: turnoCajaId ?? undefined,
      });
      return unwrapOrderRpcResult(
        res as any,
        'No se pudo registrar el cobro masivo de las órdenes.'
      );
    }
    const res = await this.supabase.rpc('actualizar_estado_pago_masivo_v1', {
      p_order_ids: ids,
      p_estado_pago: status,
    });
    return unwrapOrderRpcResult(res as any, 'No se pudo actualizar el pago de las órdenes.');
  }

  async cancelOrder(orderId: number, motivo_cancelacion?: string, nota_general?: string | null) {
    const res = await this.supabase.rpc('cancelar_orden_v1', {
      p_order_id: orderId,
      p_motivo_cancelacion: motivo_cancelacion ?? null,
      p_nota_general: nota_general ?? null,
    });
    return unwrapOrderRpcResult(res as any, 'No se pudo cancelar la orden.');
  }

  /** Reasigna canal de servicio o mesa de una comanda de forma atómica con liberación/ocupación en BD. */
  async changeServiceOrMesa(payload: {
    p_order_id: number;
    p_tipo_servicio_id: number;
    p_mesa_id?: number | null;
    p_numero_mesa?: string | null;
    p_numero_comensales?: number | null;
    p_direccion_entrega?: string | null;
    p_referencias?: string | null;
  }) {
    const res = await this.supabase.rpc('cambiar_servicio_o_mesa_orden_v1', {
      p_order_id: payload.p_order_id,
      p_tipo_servicio_id: payload.p_tipo_servicio_id,
      p_mesa_id: payload.p_mesa_id ?? null,
      p_numero_mesa: payload.p_numero_mesa ?? null,
      p_numero_comensales: payload.p_numero_comensales ?? null,
      p_direccion_entrega: payload.p_direccion_entrega ?? null,
      p_referencias: payload.p_referencias ?? null,
    });
    return unwrapOrderRpcResult(res as any, 'No se pudo actualizar el tipo de servicio o mesa.');
  }

  /** Actualiza únicamente la nota general de la comanda (columna autorizada en ACL). */
  async updateOrderNote(orderId: number, notaGeneral: string | null) {
    return this.supabase
      .from('orders')
      .update({ nota_general: notaGeneral })
      .eq('id', orderId)
      .select('id, nota_general')
      .maybeSingle();
  }

  /** Actualiza datos de contacto del cliente vinculado a la comanda. */
  async updateClientInfo(
    clientId: number,
    payload: { nombre: string; telefono?: string | null; email?: string | null; direccion?: string | null }
  ) {
    return this.supabase
      .from('clientes')
      .update({
        nombre: payload.nombre.trim(),
        telefono: payload.telefono?.trim() || null,
        email: payload.email?.trim() || null,
        direccion: payload.direccion?.trim() || null,
      })
      .eq('id', clientId)
      .select('id, nombre, telefono, email, direccion')
      .maybeSingle();
  }

  getPaymentMethods() {
    return this.supabase.from('metodos_pago').select('id,nombre,tipo').order('id');
  }

  getServiceTypes() { 
    return this.supabase.from('tipos_servicio').select('id,nombre').order('id'); 
  }

  getClients(limit: number = 100) {
    return this.supabase.from('clientes').select('id,nombre,telefono').order('nombre').limit(limit);
  }

  async getOrderById(id: string | number) {
    const { data: order, error: orderError } = await this.supabase.from('orders')
      .select(`*, clientes (id, nombre, telefono, email, direccion), tipos_servicio (nombre), metodos_pago (nombre), turnos (nombre)`)
      .eq('id', id).maybeSingle();

    if (orderError || !order) return { order: null, orderError, items: null, itemsError: null };

    const { data: items, error: itemsError } = await this.supabase.from('order_items')
      .select(`
        id, order_id, producto_id, variante_id, estacion_cocina_id, ronda, batch_request_id,
        estado_cocina, nombre_producto, cantidad, precio_unitario, total, nota, estado,
        iniciado_en, listo_en, servido_en, cancelado_en, cancelado_por, motivo_cancelacion,
        modificadores:order_item_modificadores(
          id, order_item_id, modificador_id, nombre_modificador, cantidad, precio_unitario
        )
      `)
      .eq('order_id', id);

    return { order, orderError, items, itemsError };
  }

  getRealtimeChannel() {
    return this.supabase.channel('orders-realtime');
  }

  removeRealtimeChannel(channel: any) {
    this.supabase.removeChannel(channel);
  }

  listOrdersCursor(params: {
    cursorFecha?: string | null;
    cursorId?: number | null;
    limit?: number;
    estadoPedido?: string | null;
    tipoServicioId?: number | null;
    estadoEntrega?: string | null;
  }) {
    return (this.supabase as any).rpc('listar_ordenes_cursor_v1', {
      p_cursor_fecha: params.cursorFecha ?? null,
      p_cursor_id: params.cursorId ?? null,
      p_limit: params.limit ?? 30,
      p_estado_pedido: params.estadoPedido ?? null,
      p_tipo_servicio_id: params.tipoServicioId ?? null,
      p_estado_entrega: params.estadoEntrega ?? null,
    });
  }
}
