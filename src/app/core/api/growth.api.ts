import { Injectable, inject } from '@angular/core';
import { SupabaseService } from '@shared/data-access/supabase.service';
import type {
  CouponDiscountType,
  CouponRecord,
  CouponValidationResult,
  CourierLocation,
  CourierProfile,
  CursorOrdersPage,
  CustomerAddress,
  DeliveryOrderRow,
  DeliveryQuote,
  DeliveryZone,
  LoyaltyBenefitType,
  LoyaltyCustomerSummary,
  LoyaltyProgram,
  LoyaltyReward,
  OrderReview,
  StoreCoordinates,
} from '@core/models/growth.model';

@Injectable({ providedIn: 'root' })
export class GrowthApi {
  private readonly supabase = inject(SupabaseService).client as any;

  async getStoreCoordinates(): Promise<{ data: StoreCoordinates | null; error: unknown }> {
    const res = await this.supabase
      .from('configuracion_operativa')
      .select('latitud_local, longitud_local, coordenadas_actualizadas_en')
      .eq('sucursal_id', 1)
      .maybeSingle();
    return { data: res.data ?? null, error: res.error ?? null };
  }

  async updateStoreCoordinates(latitud: number, longitud: number) {
    return this.supabase.rpc('actualizar_coordenadas_local_v1', {
      p_latitud: latitud,
      p_longitud: longitud,
    });
  }

  async getPublicDeliveryConfig() {
    return this.supabase.rpc('get_public_delivery_config');
  }

  async updateDeliveryConfig(params: {
    modo: 'por_zonas' | 'sin_limite_tarifa_fija';
    tarifaFija?: number | null;
    pedidoMinimoFijo?: number | null;
    envioGratisDesdeFijo?: number | null;
    notaEnvio?: string | null;
    avisarDistanciaMayorKm?: number | null;
    tiempoDomicilioMin?: number | null;
    tiempoDomicilioMax?: number | null;
    tiempoEstimadoLlevarMin?: number | null;
  }) {
    return this.supabase.rpc('admin_actualizar_config_domicilio_v1', {
      p_modo_cobertura_envio: params.modo,
      p_tarifa_envio_fija: params.tarifaFija ?? null,
      p_pedido_minimo_envio_fijo: params.pedidoMinimoFijo ?? null,
      p_envio_gratis_desde_fijo: params.envioGratisDesdeFijo ?? null,
      p_nota_envio: params.notaEnvio ?? null,
      p_avisar_distancia_mayor_km: params.avisarDistanciaMayorKm ?? null,
      p_tiempo_domicilio_min: params.tiempoDomicilioMin ?? null,
      p_tiempo_domicilio_max: params.tiempoDomicilioMax ?? null,
      p_tiempo_estimado_llevar_min: params.tiempoEstimadoLlevarMin ?? null,
    });
  }

  async getAdminPaymentConfig() {
    return this.supabase.rpc('admin_obtener_config_pago_v1');
  }

  async updatePaymentConfig(params: {
    transferenciaActiva: boolean;
    beneficiario: string | null;
    clabe: string | null;
    institucion: string | null;
    instrucciones?: string | null;
  }) {
    return this.supabase.rpc('admin_actualizar_config_pago_v1', {
      p_transferencia_activa: params.transferenciaActiva,
      p_beneficiario: params.beneficiario,
      p_clabe: params.clabe,
      p_institucion: params.institucion,
      p_instrucciones: params.instrucciones ?? null,
    });
  }

  async updateSchedule(horarios: Record<string, { abierto: boolean; apertura: string; cierre: string }>, zonaHoraria = 'America/Mexico_City') {
    return this.supabase.rpc('admin_actualizar_horarios_v1', {
      p_horarios_json: horarios,
      p_zona_horaria: zonaHoraria,
    });
  }

  async listDeliveryZones(): Promise<{ data: DeliveryZone[]; error: unknown }> {
    const res = await this.supabase
      .from('zonas_entrega')
      .select(
        'id, sucursal_id, nombre, radio_min_km, radio_max_km, costo_envio, pedido_minimo, envio_gratis_desde, tiempo_estimado_min, orden, activa'
      )
      .order('orden', { ascending: true })
      .order('radio_min_km', { ascending: true });
    return { data: (res.data ?? []) as DeliveryZone[], error: res.error ?? null };
  }

  async manageDeliveryZone(params: {
    accion: 'crear' | 'actualizar' | 'toggle';
    zonaId?: number | null;
    nombre?: string | null;
    radioMinKm?: number | null;
    radioMaxKm?: number | null;
    costoEnvio?: number | null;
    pedidoMinimo?: number;
    envioGratisDesde?: number | null;
    tiempoEstimadoMin?: number;
    orden?: number;
    activa?: boolean;
  }) {
    return this.supabase.rpc('admin_gestionar_zona_entrega_v1', {
      p_accion: params.accion,
      p_zona_id: params.zonaId ?? null,
      p_nombre: params.nombre ?? null,
      p_radio_min_km: params.radioMinKm ?? null,
      p_radio_max_km: params.radioMaxKm ?? null,
      p_costo_envio: params.costoEnvio ?? null,
      p_pedido_minimo: params.pedidoMinimo ?? 0,
      p_envio_gratis_desde: params.envioGratisDesde ?? null,
      p_tiempo_estimado_min: params.tiempoEstimadoMin ?? 30,
      p_orden: params.orden ?? 0,
      p_activa: params.activa ?? true,
    });
  }

  async quoteDelivery(latitud: number, longitud: number, subtotal: number) {
    return this.supabase.rpc('cotizar_envio_entrega_v1', {
      p_latitud: latitud,
      p_longitud: longitud,
      p_subtotal: subtotal,
    }) as Promise<{ data: DeliveryQuote | null; error: unknown }>;
  }

  async listCoupons(): Promise<{ data: CouponRecord[]; error: unknown }> {
    const res = await this.supabase
      .from('cupones')
      .select(
        'id, codigo, nombre, descripcion, tipo_descuento, valor, descuento_maximo, monto_minimo_compra, tipo_servicio_id, usos_maximos_globales, usos_maximos_por_cliente, solo_primera_compra, usos_actuales, valido_desde, valido_hasta, activo'
      )
      .order('id', { ascending: false });
    return { data: (res.data ?? []) as CouponRecord[], error: res.error ?? null };
  }

  async manageCoupon(params: {
    accion: 'crear' | 'toggle';
    cuponId?: number | null;
    codigo?: string | null;
    nombre?: string | null;
    descripcion?: string | null;
    tipoDescuento?: CouponDiscountType | null;
    valor?: number | null;
    descuentoMaximo?: number | null;
    montoMinimoCompra?: number;
    tipoServicioId?: number | null;
    usosMaximosGlobales?: number | null;
    usosMaximosPorCliente?: number;
    soloPrimeraCompra?: boolean;
    validoHasta?: string | null;
    activo?: boolean;
  }) {
    return this.supabase.rpc('admin_gestionar_cupon_v1', {
      p_accion: params.accion,
      p_cupon_id: params.cuponId ?? null,
      p_codigo: params.codigo ?? null,
      p_nombre: params.nombre ?? null,
      p_descripcion: params.descripcion ?? null,
      p_tipo_descuento: params.tipoDescuento ?? null,
      p_valor: params.valor ?? null,
      p_descuento_maximo: params.descuentoMaximo ?? null,
      p_monto_minimo_compra: params.montoMinimoCompra ?? 0,
      p_tipo_servicio_id: params.tipoServicioId ?? null,
      p_usos_maximos_globales: params.usosMaximosGlobales ?? null,
      p_usos_maximos_por_cliente: params.usosMaximosPorCliente ?? 1,
      p_solo_primera_compra: params.soloPrimeraCompra ?? false,
      p_valido_hasta: params.validoHasta ?? null,
      p_activo: params.activo ?? true,
    });
  }

  async validateCoupon(params: {
    codigo: string;
    subtotal: number;
    costoEnvio?: number;
    tipoServicioId?: number | null;
    clienteId?: number | null;
  }) {
    return this.supabase.rpc('validar_cupon_v1', {
      p_codigo: params.codigo,
      p_subtotal: params.subtotal,
      p_costo_envio: params.costoEnvio ?? 0,
      p_tipo_servicio_id: params.tipoServicioId ?? null,
      p_cliente_id: params.clienteId ?? null,
    }) as Promise<{ data: CouponValidationResult | null; error: unknown }>;
  }

  async applyCouponToOrder(orderId: number, codigo: string) {
    return this.supabase.rpc('aplicar_cupon_orden_v1', {
      p_order_id: orderId,
      p_codigo: codigo,
    });
  }

  async getLoyaltyProgram(): Promise<{ data: LoyaltyProgram | null; error: unknown }> {
    const res = await this.supabase
      .from('programas_lealtad')
      .select('id, nombre, puntos_por_unidad_monetaria, minimo_compra_para_acumular, valor_monetario_por_punto, dias_expiracion, activo')
      .eq('sucursal_id', 1)
      .maybeSingle();
    return { data: (res.data ?? null) as LoyaltyProgram | null, error: res.error ?? null };
  }

  async configureLoyaltyProgram(params: {
    nombre: string;
    puntosPorUnidadMonetaria: number;
    minimoCompraParaAcumular: number;
    valorMonetarioPorPunto: number;
    activo: boolean;
  }) {
    return this.supabase.rpc('admin_configurar_lealtad_v1', {
      p_nombre: params.nombre,
      p_puntos_por_unidad_monetaria: params.puntosPorUnidadMonetaria,
      p_minimo_compra_para_acumular: params.minimoCompraParaAcumular,
      p_valor_monetario_por_punto: params.valorMonetarioPorPunto,
      p_activo: params.activo,
    });
  }

  async listLoyaltyRewards(): Promise<{ data: LoyaltyReward[]; error: unknown }> {
    const res = await this.supabase
      .from('recompensas_lealtad')
      .select('id, nombre, descripcion, puntos_requeridos, tipo_beneficio, valor_beneficio, stock_disponible, orden, activo')
      .order('orden', { ascending: true })
      .order('id', { ascending: true });
    return { data: (res.data ?? []) as LoyaltyReward[], error: res.error ?? null };
  }

  async manageLoyaltyReward(params: {
    accion: 'crear' | 'toggle';
    recompensaId?: number | null;
    nombre?: string | null;
    descripcion?: string | null;
    puntosRequeridos?: number | null;
    tipoBeneficio?: LoyaltyBenefitType | null;
    valorBeneficio?: number | null;
    stockDisponible?: number | null;
    orden?: number;
    activo?: boolean;
  }) {
    return this.supabase.rpc('admin_gestionar_recompensa_lealtad_v1', {
      p_accion: params.accion,
      p_recompensa_id: params.recompensaId ?? null,
      p_nombre: params.nombre ?? null,
      p_descripcion: params.descripcion ?? null,
      p_puntos_requeridos: params.puntosRequeridos ?? null,
      p_tipo_beneficio: params.tipoBeneficio ?? null,
      p_valor_beneficio: params.valorBeneficio ?? null,
      p_stock_disponible: params.stockDisponible ?? null,
      p_orden: params.orden ?? 0,
      p_activo: params.activo ?? true,
    });
  }

  async adjustCustomerPoints(clienteId: number, puntos: number, descripcion: string) {
    return this.supabase.rpc('admin_ajustar_puntos_cliente_v1', {
      p_cliente_id: clienteId,
      p_puntos: puntos,
      p_descripcion: descripcion,
    });
  }

  async redeemLoyaltyReward(recompensaId: number) {
    return this.supabase.rpc('canjear_recompensa_lealtad_v1', {
      p_recompensa_id: recompensaId,
    });
  }

  async getCustomerLoyaltySummary() {
    return this.supabase.rpc('obtener_resumen_lealtad_cliente_v1') as Promise<{
      data: LoyaltyCustomerSummary | null;
      error: unknown;
    }>;
  }

  async listActiveCouriers() {
    return this.supabase.rpc('listar_repartidores_activos_v1') as Promise<{
      data: { status: string; repartidores?: CourierProfile[] } | null;
      error: unknown;
    }>;
  }

  async listDeliveryOrders(): Promise<{ data: DeliveryOrderRow[]; error: unknown }> {
    const res = await this.supabase
      .from('orders')
      .select(`
        id, numero_orden, fecha_creacion, subtotal, total_descuentos, costo_envio, propina, total,
        estado_pedido, estado_pago, tipo_servicio_id, repartidor_id, zona_entrega_id, estado_entrega,
        direccion_entrega, referencias, instrucciones_entrega, motivo_fallo_entrega,
        latitude, longitude, hora_asignacion_reparto, hora_salida_reparto, hora_entrega_real,
        cliente:clientes (id, nombre, telefono)
      `)
      .eq('tipo_servicio_id', 3)
      .neq('estado_pedido', 'cancelado')
      .order('fecha_creacion', { ascending: false })
      .limit(100);
    return { data: (res.data ?? []) as DeliveryOrderRow[], error: res.error ?? null };
  }

  async assignCourier(orderId: number, repartidorId: string, observaciones?: string | null) {
    return this.supabase.rpc('asignar_repartidor_orden_v1', {
      p_order_id: orderId,
      p_repartidor_id: repartidorId,
      p_observaciones: observaciones ?? null,
    });
  }

  async updateDeliveryState(
    orderId: number,
    nuevoEstado: 'en_camino' | 'entregado' | 'fallido',
    motivoFallo?: string | null
  ) {
    return this.supabase.rpc('actualizar_estado_entrega_repartidor_v1', {
      p_order_id: orderId,
      p_nuevo_estado: nuevoEstado,
      p_motivo_fallo: motivoFallo ?? null,
    });
  }

  async reportCourierLocation(params: {
    latitud: number;
    longitud: number;
    orderId?: number | null;
    precision?: number | null;
    velocidad?: number | null;
  }) {
    return this.supabase.rpc('registrar_ubicacion_repartidor_v1', {
      p_latitud: params.latitud,
      p_longitud: params.longitud,
      p_order_id: params.orderId ?? null,
      p_precision: params.precision ?? null,
      p_velocidad: params.velocidad ?? null,
    });
  }

  async getLatestCourierLocationForOrder(orderId: number): Promise<{ data: CourierLocation | null; error: unknown }> {
    const res = await this.supabase
      .from('ubicaciones_repartidores')
      .select('id, repartidor_id, order_id, latitud, longitud, precision_metros, velocidad_kmh, registrado_en')
      .eq('order_id', orderId)
      .order('registrado_en', { ascending: false })
      .limit(1)
      .maybeSingle();
    return { data: (res.data ?? null) as CourierLocation | null, error: res.error ?? null };
  }

  async listCustomerAddresses(clienteId?: number | null): Promise<{ data: CustomerAddress[]; error: unknown }> {
    let q = this.supabase
      .from('direcciones_cliente')
      .select('id, cliente_id, etiqueta, direccion_texto, referencias, latitud, longitud, zona_entrega_id, es_principal, created_at, updated_at')
      .order('es_principal', { ascending: false })
      .order('id', { ascending: false });
    if (clienteId) {
      q = q.eq('cliente_id', clienteId);
    }
    const res = await q;
    return { data: (res.data ?? []) as CustomerAddress[], error: res.error ?? null };
  }

  async saveCustomerAddress(payload: {
    cliente_id: number;
    etiqueta: string;
    direccion_texto: string;
    referencias?: string | null;
    latitud?: number | null;
    longitud?: number | null;
    es_principal?: boolean;
  }) {
    return this.supabase
      .from('direcciones_cliente')
      .insert({
        cliente_id: payload.cliente_id,
        etiqueta: payload.etiqueta,
        direccion_texto: payload.direccion_texto,
        referencias: payload.referencias ?? null,
        latitud: payload.latitud ?? null,
        longitud: payload.longitud ?? null,
        es_principal: Boolean(payload.es_principal),
      })
      .select('id, cliente_id, etiqueta, direccion_texto, referencias, latitud, longitud, zona_entrega_id, es_principal, created_at, updated_at')
      .single();
  }

  async setPrincipalCustomerAddress(addressId: number) {
    return this.supabase
      .from('direcciones_cliente')
      .update({ es_principal: true })
      .eq('id', addressId)
      .select('id')
      .single();
  }

  async deleteCustomerAddress(addressId: number) {
    return this.supabase.from('direcciones_cliente').delete().eq('id', addressId);
  }

  async listReviews(includeCustomerNames = true): Promise<{ data: OrderReview[]; error: unknown }> {
    const fields = includeCustomerNames
      ? 'id, order_id, cliente_id, puntuacion_general, puntuacion_comida, puntuacion_servicio, puntuacion_entrega, comentario, visible_publico, respuesta_gerencia, respondido_en, created_at, cliente:clientes(nombre)'
      : 'id, order_id, cliente_id, puntuacion_general, puntuacion_comida, puntuacion_servicio, puntuacion_entrega, comentario, visible_publico, respuesta_gerencia, respondido_en, created_at';
    const res = await this.supabase
      .from('calificaciones_pedido')
      .select(fields)
      .order('created_at', { ascending: false })
      .limit(100);
    return { data: (res.data ?? []) as OrderReview[], error: res.error ?? null };
  }

  async submitOrderReview(params: {
    orderId: number;
    puntuacionGeneral: number;
    puntuacionComida?: number | null;
    puntuacionServicio?: number | null;
    puntuacionEntrega?: number | null;
    comentario?: string | null;
  }) {
    return this.supabase.rpc('calificar_pedido_v1', {
      p_order_id: params.orderId,
      p_puntuacion_general: params.puntuacionGeneral,
      p_puntuacion_comida: params.puntuacionComida ?? null,
      p_puntuacion_servicio: params.puntuacionServicio ?? null,
      p_puntuacion_entrega: params.puntuacionEntrega ?? null,
      p_comentario: params.comentario ?? null,
    });
  }

  async replyOrderReview(calificacionId: number, respuesta: string | null, visiblePublico: boolean | null) {
    return this.supabase.rpc('responder_calificacion_v1', {
      p_calificacion_id: calificacionId,
      p_respuesta: respuesta,
      p_visible_publico: visiblePublico,
    });
  }

  async listOrdersCursor(params: {
    cursorFecha?: string | null;
    cursorId?: number | null;
    limit?: number;
    estadoPedido?: string | null;
    tipoServicioId?: number | null;
    estadoEntrega?: string | null;
  }) {
    return this.supabase.rpc('listar_ordenes_cursor_v1', {
      p_cursor_fecha: params.cursorFecha ?? null,
      p_cursor_id: params.cursorId ?? null,
      p_limit: params.limit ?? 30,
      p_estado_pedido: params.estadoPedido ?? null,
      p_tipo_servicio_id: params.tipoServicioId ?? null,
      p_estado_entrega: params.estadoEntrega ?? null,
    }) as Promise<{ data: CursorOrdersPage | null; error: unknown }>;
  }
}
