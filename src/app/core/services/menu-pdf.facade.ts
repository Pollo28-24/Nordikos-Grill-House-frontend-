import { Injectable, inject, computed } from '@angular/core';
import { resource } from '@angular/core';
import { CategoriesApi } from '../api/categories.api';
import { ProductsApi } from '../api/products.api';
import { MenuCategory, MenuProduct, MenuProductVariant } from '../models/menu-domain.model';

@Injectable({ providedIn: 'root' })
export class MenuPdfFacade {
  private readonly categoriesApi = inject(CategoriesApi);
  private readonly productsApi = inject(ProductsApi);

  // Recurso reactivo para cargar las categorías de la base de datos
  readonly categoriesResource = resource({
    loader: async () => {
      const { data, error } = await this.categoriesApi.getAll();
      if (error) {
        throw new Error(error.message || 'Error cargando categorías para el PDF.');
      }
      return (data || []).map(cat => this.mapCategory(cat));
    }
  });

  // Recurso reactivo para cargar los productos de la base de datos
  readonly productsResource = resource({
    loader: async () => {
      const { data, error } = await this.productsApi.getAll();
      if (error) {
        throw new Error(error.message || 'Error cargando productos para el PDF.');
      }
      return (data || []).map(prod => this.mapProduct(prod));
    }
  });

  // Signals públicas que exponen el estado del dominio
  readonly categories = computed(() => this.categoriesResource.value() || []);
  readonly products = computed(() => this.productsResource.value() || []);
  readonly loading = computed(() => this.categoriesResource.isLoading() || this.productsResource.isLoading());
  readonly error = computed(() => {
    const catErr = this.categoriesResource.error() as any;
    const prodErr = this.productsResource.error() as any;
    return (catErr?.message || prodErr?.message || null);
  });

  // Fuerza la recarga de los recursos
  reload() {
    this.categoriesResource.reload();
    this.productsResource.reload();
  }

  // === MAPPERS DE DTO A DOMINIO ===

  private mapCategory(dto: any): MenuCategory {
    return {
      id: String(dto.id),
      nombre: dto.nombre || '',
      descripcion: dto.descripcion || '',
      orden: Number(dto.orden || 0),
      visible: dto.visible !== false
    };
  }

  private mapProduct(dto: any): MenuProduct {
    // Supabase nos devuelve las variantes asociadas en la tabla producto_variantes
    const rawVariants = dto.producto_variantes || [];
    
    // Obtenemos la primera foto disponible si existe
    let imageUrl = dto.imagen_url || null;
    if (!imageUrl && dto.producto_fotos && dto.producto_fotos.length > 0) {
      imageUrl = dto.producto_fotos[0].url;
    }

    return {
      id: String(dto.id),
      categoriaId: String(dto.categoria_id || ''),
      nombre: dto.nombre || '',
      descripcion: dto.descripcion || '',
      precio: Number(dto.precio || 0),
      imagenUrl: imageUrl,
      destacado: dto.destacado === true,
      visible: dto.visible !== false,
      orden: Number(dto.orden || 0),
      variants: rawVariants.map((v: any) => this.mapVariant(v))
    };
  }

  private mapVariant(dto: any): MenuProductVariant {
    return {
      id: String(dto.id),
      nombre: dto.nombre || '',
      precio: Number(dto.precio || 0)
    };
  }
}
