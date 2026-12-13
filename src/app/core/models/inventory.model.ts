export type UnidadMedida = 'g' | 'kg' | 'ml' | 'l' | 'pza' | 'porcion';
export type EstadoStock = 'disponible' | 'bajo_minimo' | 'agotado';
export type TipoMovimientoInventario =
  | 'entrada_compra'
  | 'salida_venta'
  | 'reversa_cancelacion'
  | 'merma_operativa'
  | 'ajuste_conteo'
  | 'produccion_subproducto';

export interface MarginMetrics {
  readonly precioNeto: number;
  readonly utilidad: number;
  readonly margenPct: number | null;
  readonly status: 'healthy' | 'warn' | 'low' | 'none';
}

export function computeMarginMetrics(
  precio: number,
  descuento: number,
  costo: number
): MarginMetrics {
  const safePrecio = Number.isFinite(Number(precio)) ? Math.max(0, Number(precio)) : 0;
  const safeDescuento = Number.isFinite(Number(descuento)) ? Math.max(0, Number(descuento)) : 0;
  const safeCosto = Number.isFinite(Number(costo)) ? Math.max(0, Number(costo)) : 0;
  const precioNeto = Math.max(0, safePrecio - safeDescuento);
  const utilidad = precioNeto - safeCosto;

  if (precioNeto <= 0) {
    return { precioNeto, utilidad, margenPct: null, status: 'none' };
  }

  const margenPct = Math.round((utilidad / precioNeto) * 1000) / 10;
  const status: MarginMetrics['status'] =
    margenPct >= 60 ? 'healthy' : margenPct >= 35 ? 'warn' : 'low';

  return { precioNeto, utilidad, margenPct, status };
}

export interface CategoriaInsumo {
  readonly id: number;
  readonly sucursal_id: number;
  readonly nombre: string;
  readonly orden: number;
}

export interface Proveedor {
  readonly id: number;
  readonly sucursal_id: number;
  readonly nombre: string;
  readonly razon_social: string | null;
  readonly rfc: string | null;
  readonly contacto_nombre: string | null;
  readonly telefono: string | null;
  readonly email: string | null;
  readonly dias_credito: number;
  readonly notas: string | null;
  readonly activo: boolean;
}

export interface ProveedorInput {
  readonly id?: number;
  readonly nombre: string;
  readonly contacto_nombre?: string | null;
  readonly telefono?: string | null;
  readonly email?: string | null;
  readonly rfc?: string | null;
  readonly dias_credito?: number;
  readonly notas?: string | null;
  readonly activo: boolean;
}

export interface Insumo {
  readonly id: number;
  readonly sucursal_id: number;
  readonly categoria_id: number | null;
  readonly proveedor_preferido_id: number | null;
  readonly nombre: string;
  readonly sku: string | null;
  readonly unidad_medida: UnidadMedida;
  readonly stock_actual: number;
  readonly stock_minimo: number;
  readonly stock_optimo: number | null;
  readonly costo_promedio_ponderado: number;
  readonly ultimo_costo_compra: number;
  readonly merma_estandar_pct: number;
  readonly estado_stock: EstadoStock;
  readonly activo: boolean;
  readonly categorias_insumos?: { id: number; nombre: string } | null;
  readonly proveedores?: { id: number; nombre: string } | null;
}

export interface InsumoInput {
  readonly id?: number;
  readonly categoria_id: number | null;
  readonly proveedor_preferido_id: number | null;
  readonly nombre: string;
  readonly sku?: string | null;
  readonly unidad_medida: UnidadMedida;
  readonly stock_actual: number;
  readonly stock_minimo: number;
  readonly stock_optimo?: number | null;
  readonly costo_promedio_ponderado: number;
  readonly merma_estandar_pct: number;
  readonly activo: boolean;
}

export interface InsumoMermaOption {
  readonly id: number;
  readonly nombre: string;
  readonly unidad_medida: UnidadMedida;
  readonly stock_actual: number;
  readonly stock_minimo: number;
  readonly estado_stock: EstadoStock;
  readonly merma_estandar_pct: number;
}

export interface Subproducto {
  readonly id: number;
  readonly sucursal_id: number;
  readonly nombre: string;
  readonly unidad_medida: UnidadMedida;
  readonly rendimiento_lote: number;
  readonly stock_actual: number;
  readonly stock_minimo: number;
  readonly costo_unitario: number;
  readonly activo: boolean;
}

export interface SubproductoInput {
  readonly id?: number;
  readonly nombre: string;
  readonly unidad_medida: UnidadMedida;
  readonly rendimiento_lote: number;
  readonly stock_minimo: number;
  readonly activo: boolean;
}

export interface ItemReceta {
  readonly id: number;
  readonly receta_id: number;
  readonly insumo_id: number | null;
  readonly subproducto_componente_id: number | null;
  readonly cantidad_neta: number;
  readonly merma_aplicada_pct: number | null;
  readonly insumos?: {
    id: number;
    nombre: string;
    unidad_medida: UnidadMedida;
    costo_promedio_ponderado: number;
    merma_estandar_pct: number;
  } | null;
  readonly subproductos?: {
    id: number;
    nombre: string;
    unidad_medida: UnidadMedida;
    costo_unitario: number;
  } | null;
}

export interface ItemRecetaInput {
  readonly insumo_id?: number | null;
  readonly subproducto_componente_id?: number | null;
  readonly cantidad_neta: number;
  readonly merma_aplicada_pct?: number | null;
}

export interface Receta {
  readonly id: number;
  readonly sucursal_id: number;
  readonly producto_id: number | null;
  readonly variante_id: number | null;
  readonly modificador_id: number | null;
  readonly subproducto_id: number | null;
  readonly cantidad_rendimiento: number;
  readonly costo_calculado: number;
  readonly notas_preparacion: string | null;
  readonly activo: boolean;
  readonly items_receta?: ItemReceta[];
}

export interface ItemCompraInsumo {
  readonly id?: number;
  readonly compra_id?: number;
  readonly insumo_id: number;
  readonly cantidad: number;
  readonly costo_unitario: number;
  readonly total_linea?: number;
  readonly insumos?: { id: number; nombre: string; unidad_medida: UnidadMedida } | null;
}

export interface CompraInsumo {
  readonly id: number;
  readonly sucursal_id: number;
  readonly proveedor_id: number;
  readonly folio_factura: string | null;
  readonly fecha_compra: string;
  readonly estado: 'borrador' | 'confirmada' | 'anulada';
  readonly subtotal: number;
  readonly impuestos: number;
  readonly total: number;
  readonly notas: string | null;
  readonly confirmado_en: string | null;
  readonly proveedores?: { id: number; nombre: string } | null;
  readonly items_compra_insumo?: ItemCompraInsumo[];
}

export interface MovimientoInventario {
  readonly id: number;
  readonly insumo_id: number | null;
  readonly subproducto_id: number | null;
  readonly tipo_movimiento: TipoMovimientoInventario;
  readonly cantidad: number;
  readonly stock_anterior: number;
  readonly stock_posterior: number;
  readonly costo_unitario: number;
  readonly referencia_tabla: string | null;
  readonly referencia_id: number | null;
  readonly motivo: string | null;
  readonly created_at: string;
  readonly insumos?: { id: number; nombre: string; unidad_medida: UnidadMedida } | null;
}

export interface ItemConteoFisico {
  readonly id?: number;
  readonly conteo_id?: number;
  readonly insumo_id: number;
  readonly cantidad_sistema?: number;
  readonly cantidad_contada: number;
  readonly costo_unitario?: number;
  readonly diferencia?: number;
  readonly impacto_monetario?: number;
  readonly insumos?: { id: number; nombre: string; unidad_medida: UnidadMedida } | null;
}

export interface ConteoFisico {
  readonly id: number;
  readonly fecha_conteo: string;
  readonly estado: 'abierto' | 'cerrado' | 'anulado';
  readonly notas: string | null;
  readonly cerrado_en: string | null;
  readonly items_conteo_fisico?: ItemConteoFisico[];
}

export interface MarginSummaryResumen {
  readonly fecha_inicio: string;
  readonly fecha_fin: string;
  readonly ingreso_neto: number;
  readonly costo_ventas: number;
  readonly utilidad_bruta: number;
  readonly margen_bruto_pct: number;
}

export interface ProductMarginRow {
  readonly producto_id: number | null;
  readonly variante_id: number | null;
  readonly nombre_producto: string;
  readonly unidades_vendidas: number;
  readonly ingreso_neto: number;
  readonly costo_ventas: number;
  readonly utilidad_bruta: number;
  readonly margen_bruto_pct: number;
}

export interface MarginsReportResponse {
  readonly status: string;
  readonly resumen: MarginSummaryResumen;
  readonly productos: ProductMarginRow[];
}
