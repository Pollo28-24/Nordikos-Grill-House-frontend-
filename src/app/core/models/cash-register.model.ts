export type CajaTurnoEstado =
  | 'abierto'
  | 'cerrado_ok'
  | 'cerrado_sobrante'
  | 'cerrado_faltante'
  | 'anulado';

export type MovimientoCajaTipo = 'ingreso' | 'egreso';
export type PagoTipoTransaccion = 'cobro' | 'reembolso';
export type PagoEstado = 'aprobado' | 'anulado';
export type DescuentoTipo = 'porcentaje' | 'monto_fijo' | 'cortesia';
export type DescuentoEstado = 'activo' | 'anulado';

export interface CajaOperativa {
  id: number;
  nombre: string;
  codigo: string;
  activo: boolean;
  turno_abierto_id: number | null;
  usuario_abierto_id: string | null;
  usuario_abierto_nombre: string | null;
}

export interface TurnoCatalogo {
  id: number;
  nombre: string;
}

export interface TurnoCajaActual {
  id: number;
  caja_id: number;
  caja_nombre: string;
  caja_codigo: string;
  turno_catalogo_id: number | null;
  turno_nombre: string | null;
  usuario_apertura_id: string;
  usuario_apertura_nombre: string;
  abierto_en: string;
  estado: CajaTurnoEstado;
  monto_apertura: number;
  pagos_count?: number;
  movimientos_count?: number;
}

export interface CategoriaMovimientoCaja {
  id: number;
  nombre: string;
  tipo: MovimientoCajaTipo;
  requiere_autorizacion_gerente: boolean;
}

export interface MovimientoCajaItem {
  id: number;
  turno_caja_id: number;
  categoria_id: number;
  categoria_nombre: string;
  tipo: MovimientoCajaTipo;
  monto: number;
  descripcion: string;
  autorizado_por: string | null;
  created_at: string;
}

export interface SupervisorAutorizador {
  usuario_id: string;
  nombre_completo: string;
  rol: 'admin' | 'gerente';
  tiene_pin: boolean;
}

export interface SupervisorPinStatus {
  tiene_pin: boolean;
  bloqueado_hasta: string | null;
  updated_at: string | null;
}

export interface SupervisorAuthorizationPayload {
  supervisor_id?: string | null;
  pin?: string | null;
  motivo: string;
}

export interface DenominacionConteo {
  valor: number;
  etiqueta: string;
  tipo: 'billete' | 'moneda';
  cantidad: number;
}

export interface ArqueoCajaCorte {
  id: number;
  caja_id: number;
  caja_nombre: string;
  caja_codigo: string;
  turno_catalogo_id: number | null;
  turno_nombre: string | null;
  usuario_apertura_id: string;
  usuario_apertura_nombre: string;
  usuario_cierre_id: string | null;
  usuario_cierre_nombre: string | null;
  abierto_en: string;
  cerrado_en: string | null;
  estado: CajaTurnoEstado;
  monto_apertura: number;
  total_ventas_efectivo: number;
  total_ventas_tarjeta: number;
  total_ventas_transferencia: number;
  total_reembolsos_efectivo: number;
  total_ingresos_manuales: number;
  total_egresos_manuales: number;
  total_propinas: number;
  efectivo_esperado: number;
  efectivo_contado: number | null;
  tarjeta_contada: number | null;
  transferencia_contada: number | null;
  diferencia_efectivo: number | null;
  desglose_denominaciones: Record<string, number> | null;
  observaciones_cierre: string | null;
}

export interface PagoLineaRequest {
  metodo_pago_id: number;
  monto: number;
  propina?: number;
  monto_recibido?: number | null;
  numero_comensal?: number | null;
  referencia_externa?: string | null;
}

export interface PagoPedidoItem {
  id: number;
  turno_caja_id: number | null;
  metodo_pago_id: number;
  metodo_nombre: string;
  tipo_transaccion: PagoTipoTransaccion;
  numero_comensal: number | null;
  monto: number;
  propina: number;
  monto_recibido: number | null;
  cambio_entregado: number;
  referencia_externa: string | null;
  estado: PagoEstado;
  motivo_anulacion: string | null;
  registrado_por_nombre: string | null;
  created_at: string;
}

export interface DescuentoPedidoItem {
  id: number;
  tipo: DescuentoTipo;
  etiqueta: string;
  motivo: string;
  porcentaje: number | null;
  monto: number;
  estado: DescuentoEstado;
  aplicado_por_nombre: string | null;
  autorizado_por_nombre: string | null;
  created_at: string;
}

export interface OrderFinancialResumen {
  order_id: number;
  turno_caja_id: number | null;
  subtotal: number;
  total_descuentos: number;
  neto_consumo: number;
  total_pagado: number;
  saldo_pendiente: number;
  propina: number;
  total: number;
  estado_pago: string;
}

export interface OrderFinancialDetail {
  resumen: OrderFinancialResumen;
  pagos: PagoPedidoItem[];
  descuentos: DescuentoPedidoItem[];
}

export interface VentasResumenKpis {
  total_ingresos_cobrados: number;
  ingreso_neto_sin_propina: number;
  total_propinas: number;
  total_descuentos: number;
  ordenes_pagadas: number;
  ordenes_parciales: number;
  ordenes_pendientes_cobro: number;
  monto_por_cobrar: number;
  ordenes_canceladas: number;
  ordenes_reembolsadas: number;
  ticket_promedio: number;
}

export interface VentasResumenServicio {
  tipo_servicio: string;
  ordenes_count: number;
  total: number;
}

export interface VentasResumenMetodoPago {
  metodo_pago_id: number;
  metodo_nombre: string;
  monto_neto: number;
  propinas: number;
  cobros_count: number;
}

export interface VentasResumenArqueos {
  turnos_abiertos: number;
  turnos_cerrados: number;
  diferencia_acumulada: number;
  faltantes_count: number;
  sobrantes_count: number;
}

export interface VentasResumenResponse {
  kpis: VentasResumenKpis;
  desglose_servicio: VentasResumenServicio[];
  desglose_metodos_pago: VentasResumenMetodoPago[];
  resumen_arqueos: VentasResumenArqueos;
}

export interface RegisterPaymentRpcResponse {
  status: string;
  order_id: number;
  turno_caja_id: number;
  estado_pago: string;
  metodo_pago_id: number;
  subtotal: number;
  total_descuentos: number;
  total_pagado: number;
  saldo_pendiente: number;
  propina: number;
  total: number;
  cambio_total: number;
  pagos_ids: number[];
}

export const MXN_DENOMINACIONES: readonly Omit<DenominacionConteo, 'cantidad'>[] = [
  { valor: 1000, etiqueta: '$1,000', tipo: 'billete' },
  { valor: 500, etiqueta: '$500', tipo: 'billete' },
  { valor: 200, etiqueta: '$200', tipo: 'billete' },
  { valor: 100, etiqueta: '$100', tipo: 'billete' },
  { valor: 50, etiqueta: '$50', tipo: 'billete' },
  { valor: 20, etiqueta: '$20', tipo: 'billete' },
  { valor: 10, etiqueta: '$10', tipo: 'moneda' },
  { valor: 5, etiqueta: '$5', tipo: 'moneda' },
  { valor: 2, etiqueta: '$2', tipo: 'moneda' },
  { valor: 1, etiqueta: '$1', tipo: 'moneda' },
  { valor: 0.5, etiqueta: '$0.50', tipo: 'moneda' },
];
