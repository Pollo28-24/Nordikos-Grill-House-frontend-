export type DeliveryState =
  | 'no_aplica'
  | 'pendiente_asignacion'
  | 'asignado'
  | 'en_camino'
  | 'entregado'
  | 'fallido';

export type CouponDiscountType = 'porcentaje' | 'monto_fijo' | 'envio_gratis';
export type LoyaltyBenefitType = 'descuento_fijo' | 'porcentaje' | 'envio_gratis';

export interface DeliveryZone {
  id: number;
  sucursal_id: number;
  nombre: string;
  radio_min_km: number;
  radio_max_km: number;
  costo_envio: number;
  pedido_minimo: number;
  envio_gratis_desde: number | null;
  tiempo_estimado_min: number;
  poligono_geojson?: Record<string, unknown> | null;
  orden: number;
  activa: boolean;
}

export interface StoreCoordinates {
  latitud_local: number | null;
  longitud_local: number | null;
  coordenadas_actualizadas_en: string | null;
}

export interface DeliveryQuote {
  status: 'success' | 'out_of_coverage' | 'validation_error' | 'error';
  modo_cobertura_envio?: 'por_zonas' | 'sin_limite_tarifa_fija';
  cobertura: boolean;
  error_code?: string;
  message?: string;
  zona_entrega_id?: number | null;
  zona_nombre?: string;
  distancia_km?: number | null;
  metodo_cobertura?: 'poligono' | 'radio' | 'tarifa_fija';
  en_borde_cobertura?: boolean;
  aviso_distancia_lejana?: boolean;
  avisar_distancia_mayor_km?: number | null;
  radio_max_cobertura_km?: number | null;
  distancia_borde_km?: number | null;
  costo_envio_base?: number;
  costo_envio_final?: number;
  envio_gratis?: boolean;
  envio_gratis_desde?: number | null;
  pedido_minimo?: number;
  cumple_pedido_minimo?: boolean;
  faltante_pedido_minimo?: number;
  tiempo_estimado_min?: number | null;
}

export interface CourierProfile {
  usuario_id: string;
  nombre_completo: string;
  telefono: string | null;
  entregas_activas: number;
}

export interface DeliveryOrderRow {
  id: number;
  numero_orden: number | null;
  fecha_creacion: string;
  subtotal: number;
  total_descuentos: number;
  costo_envio: number;
  propina: number;
  total: number;
  estado_pedido: string;
  estado_pago: string;
  tipo_servicio_id: number;
  repartidor_id: string | null;
  zona_entrega_id: number | null;
  estado_entrega: DeliveryState;
  direccion_entrega: string | null;
  referencias: string | null;
  instrucciones_entrega: string | null;
  motivo_fallo_entrega: string | null;
  latitude: number | null;
  longitude: number | null;
  hora_asignacion_reparto: string | null;
  hora_salida_reparto: string | null;
  hora_entrega_real: string | null;
  cliente?: {
    id: number;
    nombre: string | null;
    telefono: string | null;
  } | null;
}

export interface CourierLocation {
  id: number;
  repartidor_id: string;
  order_id: number | null;
  latitud: number;
  longitud: number;
  precision_metros: number | null;
  velocidad_kmh: number | null;
  registrado_en: string;
}

export interface CustomerAddress {
  id: number;
  cliente_id: number;
  etiqueta: string;
  direccion_texto: string;
  referencias: string | null;
  latitud: number | null;
  longitud: number | null;
  zona_entrega_id: number | null;
  es_principal: boolean;
  created_at: string;
  updated_at: string;
}

export interface CouponRecord {
  id: number;
  codigo: string;
  nombre: string;
  descripcion: string | null;
  tipo_descuento: CouponDiscountType;
  valor: number;
  descuento_maximo: number | null;
  monto_minimo_compra: number;
  tipo_servicio_id: number | null;
  usos_maximos_globales: number | null;
  usos_maximos_por_cliente: number;
  solo_primera_compra: boolean;
  usos_actuales: number;
  valido_desde: string;
  valido_hasta: string | null;
  activo: boolean;
}

export interface CouponValidationResult {
  status: 'success' | 'error';
  valido: boolean;
  error_code?: string;
  message?: string;
  cupon_id?: number;
  codigo?: string;
  nombre?: string;
  tipo_descuento?: CouponDiscountType;
  valor?: number;
  descuento_productos?: number;
  descuento_envio?: number;
  descuento_total?: number;
}

export interface LoyaltyProgram {
  id: number;
  nombre: string;
  puntos_por_unidad_monetaria: number;
  minimo_compra_para_acumular: number;
  valor_monetario_por_punto: number;
  dias_expiracion: number | null;
  activo: boolean;
}

export interface LoyaltyReward {
  id: number;
  nombre: string;
  descripcion: string | null;
  puntos_requeridos: number;
  tipo_beneficio: LoyaltyBenefitType;
  valor_beneficio: number;
  stock_disponible: number | null;
  orden: number;
  activo: boolean;
}

export interface LoyaltyMovement {
  id: number;
  tipo: 'ganancia' | 'canje' | 'ajuste_manual' | 'expiracion' | 'reembolso';
  puntos: number;
  saldo_resultante: number;
  descripcion: string;
  order_id: number | null;
  recompensa_id: number | null;
  created_at: string;
}

export interface LoyaltyPersonalCoupon {
  id: number;
  codigo: string;
  nombre: string;
  tipo_descuento: CouponDiscountType;
  valor: number;
  valido_hasta: string | null;
}

export interface LoyaltyCustomerSummary {
  status: 'success' | 'error';
  cliente_id?: number;
  puntos_disponibles: number;
  programa: LoyaltyProgram | null;
  movimientos: LoyaltyMovement[];
  cupones_disponibles: LoyaltyPersonalCoupon[];
}

export interface OrderReview {
  id: number;
  order_id: number;
  cliente_id: number;
  puntuacion_general: number;
  puntuacion_comida: number | null;
  puntuacion_servicio: number | null;
  puntuacion_entrega: number | null;
  comentario: string | null;
  visible_publico: boolean;
  respuesta_gerencia: string | null;
  respondido_en: string | null;
  created_at: string;
  cliente?: { nombre: string | null } | null;
}

export interface CursorOrdersPage {
  status: 'success' | 'error';
  items: Array<Record<string, unknown>>;
  has_more: boolean;
  next_cursor_fecha: string | null;
  next_cursor_id: number | null;
}

/**
 * Detecta errores benignos previos al despliegue remoto de migraciones Fase 5 (C1).
 */
export function isMissingPhase5SchemaError(err: unknown): boolean {
  const e = err as { code?: string; message?: string; details?: string; hint?: string } | null;
  if (!e) return false;
  const code = String(e.code ?? '');
  if (
    code === '42P01' ||
    code === '42883' ||
    code === '42703' ||
    code === 'PGRST202' ||
    code === 'PGRST205'
  ) {
    return true;
  }
  const msg = `${e.message ?? ''} ${e.details ?? ''} ${e.hint ?? ''}`.toLowerCase();
  return (
    msg.includes('could not find the function') ||
    msg.includes('could not find the table') ||
    msg.includes('does not exist') ||
    msg.includes('schema cache')
  );
}

/**
 * Calcula el total neto estimado del checkout público con envío y cupón validado.
 */
export function computeCheckoutFinalTotal(params: {
  subtotal: number;
  shippingFee: number;
  coupon?: CouponValidationResult | null;
}): {
  subtotal: number;
  shippingFee: number;
  productDiscount: number;
  shippingDiscount: number;
  total: number;
} {
  const subtotal = Math.max(0, Number(params.subtotal || 0));
  const shippingFee = Math.max(0, Number(params.shippingFee || 0));
  const c = params.coupon?.valido ? params.coupon : null;
  const productDiscount = c ? Math.min(subtotal, Math.max(0, Number(c.descuento_productos ?? 0))) : 0;
  const shippingDiscount = c ? Math.min(shippingFee, Math.max(0, Number(c.descuento_envio ?? 0))) : 0;
  const total = Math.max(0, subtotal - productDiscount) + Math.max(0, shippingFee - shippingDiscount);
  return {
    subtotal: Number(subtotal.toFixed(2)),
    shippingFee: Number(shippingFee.toFixed(2)),
    productDiscount: Number(productDiscount.toFixed(2)),
    shippingDiscount: Number(shippingDiscount.toFixed(2)),
    total: Number(total.toFixed(2)),
  };
}

export function formatDeliveryStateLabel(state: string | null | undefined): string {
  switch (state) {
    case 'pendiente_asignacion':
      return 'Por asignar';
    case 'asignado':
      return 'Asignado';
    case 'en_camino':
      return 'En camino';
    case 'entregado':
      return 'Entregado';
    case 'fallido':
      return 'Fallo en entrega';
    default:
      return 'Sin reparto';
  }
}
