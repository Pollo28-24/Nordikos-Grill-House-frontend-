import { Injectable, inject } from '@angular/core';
import { SupabaseService } from '@shared/data-access/supabase.service';
import { Category } from '@core/models/category.model';

export const CATEGORY_COLS =
  'id, nombre, descripcion, orden, visible, estacion_cocina_default_id, created_at, updated_at';

@Injectable({ providedIn: 'root' })
export class CategoriesApi {
  private readonly supabase = inject(SupabaseService).client;

  /** Consulta pública sin embeds a `productos` (F0-M3b restringe SELECT tabla a anon). */
  async getAll() {
    return this.supabase
      .from('categorias')
      .select(CATEGORY_COLS)
      .order('orden', { ascending: true })
      .order('nombre', { ascending: true });
  }

  /** Consulta administrativa con conteo de productos (usa productos(id) compatible con SELECT por columna). */
  async getAllAdmin() {
    return this.supabase
      .from('categorias')
      .select(`${CATEGORY_COLS}, productos(id)`)
      .order('orden', { ascending: true })
      .order('nombre', { ascending: true });
  }

  async getKitchenStations() {
    return this.supabase
      .from('estaciones_cocina')
      .select('id, sucursal_id, codigo, nombre, color_hex, imprime_comanda, orden_visual, activa')
      .eq('sucursal_id', 1)
      .eq('activa', true)
      .order('orden_visual', { ascending: true })
      .order('id', { ascending: true });
  }

  async create(nombre: string, descripcion: string, estacion_cocina_default_id: number | null = null) {
    return this.supabase
      .from('categorias')
      .insert({
        nombre,
        descripcion,
        ...(estacion_cocina_default_id !== null ? { estacion_cocina_default_id } : {}),
      })
      .select(CATEGORY_COLS)
      .single();
  }

  async update(id: string | number, updates: Partial<Category>) {
    return this.supabase
      .from('categorias')
      .update({ ...updates, updated_at: new Date().toISOString() })
      .eq('id', this.parsedId(id))
      .select(CATEGORY_COLS)
      .single();
  }

  async upsertOrder(categories: Partial<Category>[]) {
    // Usamos actualizaciones concurrentes en lugar de upsert para no requerir todas las columnas NOT NULL
    const promises = categories.map(c => 
      this.supabase.from('categorias').update({ orden: c.orden, updated_at: c.updated_at }).eq('id', c.id)
    );
    for (let i = 0; i < promises.length; i += 10) {
      await Promise.all(promises.slice(i, i + 10));
    }
  }

  async delete(id: string | number) {
    return this.supabase
      .from('categorias')
      .delete()
      .eq('id', this.parsedId(id));
  }

  private parsedId(id: string | number) {
    return !isNaN(Number(id)) ? Number(id) : id;
  }
}
