import { Injectable, inject } from '@angular/core';
import { SupabaseService } from '@shared/data-access/supabase.service';
import type { Json } from '@core/models/database.types';
import { unwrapOrderRpcResult } from '@core/utils/order-error.utils';

export type CatalogItem86Entity = 'producto' | 'variante' | 'modificador';

export interface CatalogItemAvailabilityResponse {
  status?: string;
  error_code?: string;
  message?: string;
  entidad?: CatalogItem86Entity;
  id?: number;
  nombre?: string;
  disponible?: boolean;
}

export const PUBLIC_PRODUCT_COLS =
  'id, categoria_id, nombre, descripcion, precio, price_type, descuento, embalaje, disponible, visible, visible_menu_web, tiempo_preparacion_min, orden, created_at, updated_at';
export const STAFF_PRODUCT_COLS = `${PUBLIC_PRODUCT_COLS}, visible_pos, estacion_cocina_id`;
export const PUBLIC_VARIANT_COLS =
  'id, producto_id, nombre, precio, descuento, embalaje, disponible, created_at, updated_at';
export const PUBLIC_MODIFIER_COLS =
  'id, categoria_id, nombre, precio, descuento, visible, disponible, cantidad_maxima, created_at, updated_at';

export interface AdminCatalogCostEntry {
  id: number | string;
  costo: number | null;
  sku: string | null;
}

export interface AdminCatalogCostsPayload {
  productos: AdminCatalogCostEntry[];
  variantes: AdminCatalogCostEntry[];
  modificadores: AdminCatalogCostEntry[];
}

export function indexCatalogCosts(
  entries: readonly AdminCatalogCostEntry[] | null | undefined
): Map<string, { costo: number | null; sku: string | null }> {
  const map = new Map<string, { costo: number | null; sku: string | null }>();
  for (const entry of entries ?? []) {
    map.set(String(entry.id), {
      costo: entry.costo ?? null,
      sku: entry.sku ?? null,
    });
  }
  return map;
}

@Injectable({ providedIn: 'root' })
export class ProductsApi {
  private readonly supabase = inject(SupabaseService).client;

  async getAll() {
    return this.supabase
      .from('productos')
      .select(`
        ${PUBLIC_PRODUCT_COLS},
        producto_variantes(${PUBLIC_VARIANT_COLS}),
        producto_fotos(*),
        producto_modificadores(
          modificador_id,
          modificadores(${PUBLIC_MODIFIER_COLS}, modificador_categorias(*))
        )
      `)
      .order('orden', { ascending: true })
      .order('nombre', { ascending: true });
  }

  async getAllForStaff() {
    return this.supabase
      .from('productos')
      .select(`
        ${STAFF_PRODUCT_COLS},
        producto_variantes(${PUBLIC_VARIANT_COLS}),
        producto_fotos(*),
        producto_modificadores(
          modificador_id,
          modificadores(${PUBLIC_MODIFIER_COLS}, modificador_categorias(*))
        )
      `)
      .order('orden', { ascending: true })
      .order('nombre', { ascending: true });
  }

  async getAdminCatalogCosts() {
    return this.supabase.rpc('admin_obtener_costos_catalogo_v1');
  }

  async getAllAdmin() {
    const [catalogRes, costsRes] = await Promise.all([
      this.getAllForStaff(),
      this.getAdminCatalogCosts(),
    ]);
    if (catalogRes.error) return catalogRes;
    if (costsRes.error) return { data: null, error: costsRes.error };

    const costs = (costsRes.data ?? {}) as Partial<AdminCatalogCostsPayload>;
    const enriched = this.mergeRowsWithCosts(catalogRes.data ?? [], costs);
    return { data: enriched, error: null };
  }

  async getById(id: string | number) {
    return this.supabase
      .from('productos')
      .select(`${PUBLIC_PRODUCT_COLS}, producto_variantes(${PUBLIC_VARIANT_COLS}), producto_fotos(*)`)
      .eq('id', this.parsedId(id))
      .single();
  }

  async getByIdForStaff(id: string | number) {
    return this.supabase
      .from('productos')
      .select(`${STAFF_PRODUCT_COLS}, producto_variantes(${PUBLIC_VARIANT_COLS}), producto_fotos(*)`)
      .eq('id', this.parsedId(id))
      .single();
  }

  async getByIdAdmin(id: string | number) {
    const [productRes, costsRes] = await Promise.all([
      this.getByIdForStaff(id),
      this.getAdminCatalogCosts(),
    ]);
    if (productRes.error || !productRes.data) return productRes;
    if (costsRes.error) return { data: null, error: costsRes.error };

    const costs = (costsRes.data ?? {}) as Partial<AdminCatalogCostsPayload>;
    const [enriched] = this.mergeRowsWithCosts([productRes.data], costs);
    return { data: enriched, error: null };
  }

  async createAdminProduct(p_producto: Record<string, any>, p_variantes: any[] = []) {
    const { data, error } = await this.supabase.rpc('admin_crear_producto_v1', {
      p_producto: p_producto as Json,
      p_variantes: p_variantes as Json,
    });
    if (error) throw error;
    const result = data as { status?: string; message?: string; producto?: any; variantes?: any[] } | null;
    if (!result || result.status !== 'success' || !result.producto) {
      throw new Error(result?.message || 'No se pudo crear el producto.');
    }
    return { producto: result.producto, variantes: result.variantes ?? [] };
  }

  async updateAdminProduct(
    p_producto_id: number,
    p_producto: Record<string, any>,
    p_variantes: any[] | null = null
  ) {
    const { data, error } = await this.supabase.rpc('admin_actualizar_producto_v1', {
      p_producto_id,
      p_producto: p_producto as Json,
      p_variantes: p_variantes as Json | null,
    });
    if (error) throw error;
    const result = data as { status?: string; message?: string; producto?: any; variantes?: any[] } | null;
    if (!result || result.status !== 'success' || !result.producto) {
      throw new Error(result?.message || 'No se pudo actualizar el producto.');
    }
    return { producto: result.producto, variantes: result.variantes ?? [] };
  }

  private mergeRowsWithCosts(rows: any[], costs: Partial<AdminCatalogCostsPayload>): any[] {
    const prodMap = indexCatalogCosts(costs.productos);
    const varMap = indexCatalogCosts(costs.variantes);
    const modMap = indexCatalogCosts(costs.modificadores);

    return rows.map((row: any) => {
      const prodCost = prodMap.get(String(row.id));
      const variants = Array.isArray(row.producto_variantes)
        ? row.producto_variantes.map((v: any) => {
            const vCost = varMap.get(String(v.id));
            return {
              ...v,
              costo: vCost?.costo ?? null,
              sku: vCost?.sku ?? null,
            };
          })
        : row.producto_variantes;

      const productMods = Array.isArray(row.producto_modificadores)
        ? row.producto_modificadores.map((pm: any) => {
            if (!pm?.modificadores) return pm;
            const mCost = modMap.get(String(pm.modificadores.id));
            return {
              ...pm,
              modificadores: {
                ...pm.modificadores,
                costo: mCost?.costo ?? null,
                sku: mCost?.sku ?? null,
              },
            };
          })
        : row.producto_modificadores;

      return {
        ...row,
        costo: prodCost?.costo ?? null,
        sku: prodCost?.sku ?? null,
        producto_variantes: variants,
        producto_modificadores: productMods,
      };
    });
  }

  /** Helper para desenvolver promesas de Supabase y lanzar excepciones si hay error */
  private async unwrap<T = any>(query: PromiseLike<{ data: T | null; error: any }>): Promise<T | null> {
    const { data, error } = await query;
    if (error) throw error;
    return data;
  }

  async insert(product: any) {
    const { costo: _c, sku: _s, ...publicPayload } = product ?? {};
    const { data, error } = await this.supabase
      .from('productos')
      .insert(publicPayload)
      .select(PUBLIC_PRODUCT_COLS)
      .single();
    if (error) throw error;
    return { data, error: null };
  }

  async update(id: string | number, product: any) {
    const { costo: _c, sku: _s, ...publicPayload } = product ?? {};
    return this.unwrap(
      this.supabase.from('productos').update(publicPayload).eq('id', this.parsedId(id))
    );
  }

  async delete(id: string | number) {
    return this.supabase.from('productos').delete().eq('id', this.parsedId(id));
  }

  async upsertOrder(products: any[]) {
    const promises = products.map(p => 
      this.unwrap(
        this.supabase.from('productos').update({ orden: p.orden, updated_at: p.updated_at }).eq('id', p.id)
      )
    );
    for (let i = 0; i < promises.length; i += 10) {
      await Promise.all(promises.slice(i, i + 10));
    }
  }

  // Related tables operations (returning promises for Promise.all batching)
  insertFotos(fotos: any[]) {
    return this.unwrap(
      this.supabase.from('producto_fotos').insert(fotos)
    );
  }

  deleteFotoByUrl(url: string) {
    return this.unwrap(
      this.supabase.from('producto_fotos').delete().eq('url', url)
    );
  }

  deleteFoto(id: number | string) {
    return this.unwrap(
      this.supabase.from('producto_fotos').delete().eq('id', this.parsedId(id))
    );
  }

  insertVariantes(variantes: any[]) {
    const publicVariants = (variantes ?? []).map(({ costo: _c, sku: _s, ...rest }) => rest);
    return this.unwrap(
      this.supabase.from('producto_variantes').insert(publicVariants)
    );
  }

  updateVariante(id: string | number, variante: any) {
    // Protección defensiva: excluir id, created_at y columnas sensibles costo/sku
    const { id: _, created_at: __, costo: _c, sku: _s, ...updatePayload } = variante;
    return this.unwrap(
      this.supabase.from('producto_variantes').update(updatePayload).eq('id', this.parsedId(id))
    );
  }

  deleteVariantes(ids: string[]) {
    return this.unwrap(
      this.supabase.from('producto_variantes').delete().in('id', ids)
    );
  }

  async hasHistoricalVariantUsage(productId: string | number): Promise<boolean> {
    const parsed = Number(this.parsedId(productId));
    if (!Number.isFinite(parsed)) return false;

    const [
      { count: orderItemsCount, error: orderItemsError },
      { count: requestItemsCount, error: requestItemsError },
    ] = await Promise.all([
      this.supabase
        .from('order_items')
        .select('id', { count: 'exact', head: true })
        .eq('producto_id', parsed)
        .not('variante_id', 'is', null),
      this.supabase
        .from('order_request_items')
        .select('id', { count: 'exact', head: true })
        .eq('producto_id', parsed)
        .not('variante_id', 'is', null),
    ]);

    if (orderItemsError) throw orderItemsError;
    if (requestItemsError) throw requestItemsError;
    return ((orderItemsCount ?? 0) + (requestItemsCount ?? 0)) > 0;
  }

  async setCatalogItemAvailability(
    entidad: CatalogItem86Entity,
    id: number,
    disponible: boolean
  ) {
    const res = await this.supabase.rpc('cambiar_disponibilidad_item_catalogo_v1', {
      p_entidad: entidad,
      p_id: id,
      p_disponible: disponible,
    });
    return unwrapOrderRpcResult<CatalogItemAvailabilityResponse & Record<string, any>>(
      res as any,
      'No se pudo actualizar la disponibilidad del producto.'
    );
  }

  private parsedId(id: string | number) {
    return !isNaN(Number(id)) ? Number(id) : id;
  }
}
