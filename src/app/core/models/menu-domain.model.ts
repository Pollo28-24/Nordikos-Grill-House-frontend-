export interface MenuCategory {
  id: string;
  nombre: string;
  descripcion?: string;
  orden: number;
  visible: boolean;
}

export interface MenuProductVariant {
  id: string;
  nombre: string;
  precio: number;
}

export interface MenuProduct {
  id: string;
  categoriaId: string;
  nombre: string;
  descripcion?: string;
  precio: number;
  imagenUrl?: string;
  destacado: boolean;
  visible: boolean;
  orden: number;
  variants?: MenuProductVariant[];
}
