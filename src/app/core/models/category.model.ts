export interface KitchenStation {
  id: number;
  sucursal_id: number;
  codigo: string;
  nombre: string;
  color_hex: string;
  imprime_comanda: boolean;
  orden_visual: number;
  activa: boolean;
}

export interface Category {
  id: string;
  nombre: string;
  descripcion?: string;
  visible?: boolean;
  orden?: number;
  estacion_cocina_default_id?: number | null;
  created_at: string;
  updated_at: string;
  products_count?: number;
}

export type CategoryWithCount = Category & {
  productos?: { count: number }[];
};
