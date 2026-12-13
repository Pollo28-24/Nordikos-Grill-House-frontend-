import { Injectable, inject } from '@angular/core';
import { SupabaseService } from '@shared/data-access/supabase.service';
import { unwrapOrderRpcResult } from '@core/utils/order-error.utils';
import {
  InsumoInput,
  InsumoMermaOption,
  ItemCompraInsumo,
  ItemConteoFisico,
  ItemRecetaInput,
  MarginsReportResponse,
  ProveedorInput,
  SubproductoInput,
} from '@core/models/inventory.model';

export function isMissingInventorySchemaError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: string; message?: string; details?: string };
  const code = String(e.code ?? '');
  const msg = `${e.message ?? ''} ${e.details ?? ''}`.toLowerCase();
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    code === 'PGRST202' ||
    code === '42883' ||
    msg.includes('does not exist') ||
    msg.includes('could not find the function') ||
    msg.includes('could not find the table')
  );
}

@Injectable({ providedIn: 'root' })
export class InventoryApi {
  private readonly supabase = inject(SupabaseService).client;

  getCategories() {
    return this.supabase
      .from('categorias_insumos')
      .select('id, sucursal_id, nombre, orden')
      .eq('sucursal_id', 1)
      .order('orden', { ascending: true })
      .order('id', { ascending: true });
  }

  getSuppliers() {
    return this.supabase
      .from('proveedores')
      .select('id, sucursal_id, nombre, razon_social, rfc, contacto_nombre, telefono, email, dias_credito, notas, activo')
      .eq('sucursal_id', 1)
      .order('nombre', { ascending: true });
  }

  saveSupplier(input: ProveedorInput) {
    const payload = {
      sucursal_id: 1,
      nombre: input.nombre.trim(),
      contacto_nombre: input.contacto_nombre?.trim() || null,
      telefono: input.telefono?.trim() || null,
      email: input.email?.trim() || null,
      rfc: input.rfc?.trim() || null,
      dias_credito: Math.max(0, Math.trunc(input.dias_credito ?? 0)),
      notas: input.notas?.trim() || null,
      activo: Boolean(input.activo),
    };

    if (input.id) {
      return this.supabase
        .from('proveedores')
        .update(payload)
        .eq('id', input.id)
        .select('id')
        .single();
    }

    return this.supabase
      .from('proveedores')
      .insert(payload)
      .select('id')
      .single();
  }

  deleteSupplier(id: number) {
    return this.supabase.from('proveedores').delete().eq('id', id);
  }

  getInsumos() {
    return this.supabase
      .from('insumos')
      .select(`
        id, sucursal_id, categoria_id, proveedor_preferido_id, nombre, sku,
        unidad_medida, stock_actual, stock_minimo, stock_optimo,
        costo_promedio_ponderado, ultimo_costo_compra, merma_estandar_pct,
        estado_stock, activo,
        categorias_insumos (id, nombre),
        proveedores (id, nombre)
      `)
      .eq('sucursal_id', 1)
      .order('nombre', { ascending: true });
  }

  saveInsumo(input: InsumoInput) {
    const stockActual = Number(input.stock_actual || 0);
    const stockMinimo = Math.max(0, Number(input.stock_minimo || 0));
    const estadoStock =
      stockActual <= 0 ? 'agotado' : stockActual <= stockMinimo ? 'bajo_minimo' : 'disponible';

    const payload = {
      sucursal_id: 1,
      categoria_id: input.categoria_id ?? null,
      proveedor_preferido_id: input.proveedor_preferido_id ?? null,
      nombre: input.nombre.trim(),
      sku: input.sku?.trim() || null,
      unidad_medida: input.unidad_medida,
      stock_actual: stockActual,
      stock_minimo: stockMinimo,
      stock_optimo: input.stock_optimo != null ? Math.max(0, Number(input.stock_optimo)) : null,
      costo_promedio_ponderado: Math.max(0, Number(input.costo_promedio_ponderado || 0)),
      merma_estandar_pct: Math.min(99.99, Math.max(0, Number(input.merma_estandar_pct || 0))),
      estado_stock: estadoStock,
      activo: Boolean(input.activo),
    };

    if (input.id) {
      return this.supabase
        .from('insumos')
        .update(payload)
        .eq('id', input.id)
        .select('id')
        .single();
    }

    return this.supabase
      .from('insumos')
      .insert(payload)
      .select('id')
      .single();
  }

  deleteInsumo(id: number) {
    return this.supabase.from('insumos').delete().eq('id', id);
  }

  getSubproductos() {
    return this.supabase
      .from('subproductos')
      .select('id, sucursal_id, nombre, unidad_medida, rendimiento_lote, stock_actual, stock_minimo, costo_unitario, activo')
      .eq('sucursal_id', 1)
      .order('nombre', { ascending: true });
  }

  saveSubproducto(input: SubproductoInput) {
    const payload = {
      sucursal_id: 1,
      nombre: input.nombre.trim(),
      unidad_medida: input.unidad_medida,
      rendimiento_lote: Math.max(0.0001, Number(input.rendimiento_lote || 1)),
      stock_minimo: Math.max(0, Number(input.stock_minimo || 0)),
      activo: Boolean(input.activo),
    };

    if (input.id) {
      return this.supabase
        .from('subproductos')
        .update(payload)
        .eq('id', input.id)
        .select('id')
        .single();
    }

    return this.supabase
      .from('subproductos')
      .insert(payload)
      .select('id')
      .single();
  }

  getRecetas() {
    return this.supabase
      .from('recetas')
      .select(`
        id, sucursal_id, producto_id, variante_id, modificador_id, subproducto_id,
        cantidad_rendimiento, costo_calculado, notas_preparacion, activo,
        items_receta (
          id, receta_id, insumo_id, subproducto_componente_id, cantidad_neta, merma_aplicada_pct,
          insumos (id, nombre, unidad_medida, costo_promedio_ponderado, merma_estandar_pct),
          subproductos (id, nombre, unidad_medida, costo_unitario)
        )
      `)
      .eq('sucursal_id', 1)
      .order('id', { ascending: false });
  }

  async saveReceta(
    payload: {
      producto_id?: number | null;
      variante_id?: number | null;
      modificador_id?: number | null;
      subproducto_id?: number | null;
      cantidad_rendimiento: number;
      notas_preparacion?: string | null;
      activo: boolean;
    },
    items: ItemRecetaInput[]
  ) {
    const res = await this.supabase.rpc('guardar_receta_v1', {
      p_payload: payload as any,
      p_items: items as any,
    });
    return unwrapOrderRpcResult<{
      status: string;
      receta_id?: number;
      costo_calculado?: number;
      message?: string;
    }>(res as any, 'No se pudo guardar la receta.');
  }

  getCompras() {
    return this.supabase
      .from('compras_insumos')
      .select(`
        id, sucursal_id, proveedor_id, folio_factura, fecha_compra, estado,
        subtotal, impuestos, total, notas, confirmado_en,
        proveedores (id, nombre),
        items_compra_insumo (
          id, compra_id, insumo_id, cantidad, costo_unitario, total_linea,
          insumos (id, nombre, unidad_medida)
        )
      `)
      .eq('sucursal_id', 1)
      .order('fecha_compra', { ascending: false })
      .order('id', { ascending: false })
      .limit(50);
  }

  async createDraftCompra(
    header: {
      proveedor_id: number;
      folio_factura?: string | null;
      impuestos?: number;
      notas?: string | null;
    },
    items: ItemCompraInsumo[]
  ) {
    const subtotal = items.reduce(
      (acc, it) => acc + Number(it.cantidad || 0) * Number(it.costo_unitario || 0),
      0
    );
    const impuestos = Math.max(0, Number(header.impuestos || 0));

    const { data: compra, error } = await this.supabase
      .from('compras_insumos')
      .insert({
        sucursal_id: 1,
        proveedor_id: header.proveedor_id,
        folio_factura: header.folio_factura?.trim() || null,
        estado: 'borrador',
        subtotal: Math.round(subtotal * 100) / 100,
        impuestos: Math.round(impuestos * 100) / 100,
        total: Math.round((subtotal + impuestos) * 100) / 100,
        notas: header.notas?.trim() || null,
      })
      .select('id')
      .single();

    if (error || !compra) {
      return { data: null, error };
    }

    const linesPayload = items.map((it) => ({
      compra_id: compra.id,
      insumo_id: it.insumo_id,
      cantidad: Number(it.cantidad),
      costo_unitario: Number(it.costo_unitario),
    }));

    const { error: itemsErr } = await this.supabase
      .from('items_compra_insumo')
      .insert(linesPayload);

    if (itemsErr) {
      return { data: null, error: itemsErr };
    }

    return { data: compra, error: null };
  }

  async confirmCompra(compraId: number) {
    const res = await this.supabase.rpc('confirmar_compra_insumos_v1', {
      p_compra_id: compraId,
    });
    return unwrapOrderRpcResult<{
      status: string;
      compra_id?: number;
      insumos_actualizados?: number;
      recetas_recalculadas?: number;
      message?: string;
    }>(res as any, 'No se pudo confirmar la compra.');
  }

  getKardex(limit = 80) {
    return this.supabase
      .from('movimientos_inventario')
      .select(`
        id, insumo_id, subproducto_id, tipo_movimiento, cantidad,
        stock_anterior, stock_posterior, costo_unitario,
        referencia_tabla, referencia_id, motivo, created_at,
        insumos (id, nombre, unidad_medida)
      `)
      .eq('sucursal_id', 1)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(limit);
  }

  async getInsumosParaMerma() {
    const res = await this.supabase.rpc('obtener_insumos_merma_v1');
    return unwrapOrderRpcResult<{
      status: string;
      insumos?: InsumoMermaOption[];
      message?: string;
    }>(res as any, 'No se pudieron obtener los insumos para merma.');
  }

  async registerKitchenWaste(insumoId: number, cantidad: number, motivo: string) {
    const res = await this.supabase.rpc('registrar_merma_cocina_v1', {
      p_insumo_id: insumoId,
      p_cantidad: cantidad,
      p_motivo: motivo,
    });
    return unwrapOrderRpcResult<{
      status: string;
      insumo_id?: number;
      stock_actual?: number;
      estado_stock?: string;
      message?: string;
    }>(res as any, 'No se pudo registrar la merma.');
  }

  getConteos() {
    return this.supabase
      .from('conteos_fisicos')
      .select(`
        id, fecha_conteo, estado, notas, cerrado_en,
        items_conteo_fisico (
          id, conteo_id, insumo_id, cantidad_sistema, cantidad_contada,
          costo_unitario, diferencia, impacto_monetario,
          insumos (id, nombre, unidad_medida)
        )
      `)
      .eq('sucursal_id', 1)
      .order('fecha_conteo', { ascending: false })
      .order('id', { ascending: false })
      .limit(30);
  }

  async createOpenConteo(notas: string | null, items: ItemConteoFisico[]) {
    const { data: conteo, error } = await this.supabase
      .from('conteos_fisicos')
      .insert({
        sucursal_id: 1,
        estado: 'abierto',
        notas: notas?.trim() || null,
      })
      .select('id')
      .single();

    if (error || !conteo) {
      return { data: null, error };
    }

    const lines = items.map((it) => ({
      conteo_id: conteo.id,
      insumo_id: it.insumo_id,
      cantidad_contada: Math.max(0, Number(it.cantidad_contada)),
    }));

    const { error: itemsErr } = await this.supabase
      .from('items_conteo_fisico')
      .insert(lines);

    if (itemsErr) {
      return { data: null, error: itemsErr };
    }

    return { data: conteo, error: null };
  }

  async closeConteo(conteoId: number) {
    const res = await this.supabase.rpc('cerrar_conteo_fisico_v1', {
      p_conteo_id: conteoId,
    });
    return unwrapOrderRpcResult<{
      status: string;
      conteo_id?: number;
      ajustes_aplicados?: number;
      message?: string;
    }>(res as any, 'No se pudo cerrar el conteo físico.');
  }

  async getProductMargins(fechaInicio: string | null, fechaFin: string | null) {
    const res = await this.supabase.rpc('obtener_margenes_productos_v1', {
      p_fecha_inicio: fechaInicio,
      p_fecha_fin: fechaFin,
    });
    return unwrapOrderRpcResult<MarginsReportResponse & { message?: string }>(
      res as any,
      'No se pudieron obtener márgenes por producto.'
    );
  }
}
