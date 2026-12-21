import { Injectable, inject, signal, computed, PLATFORM_ID, resource, DestroyRef } from '@angular/core';
import { toObservable } from '@angular/core/rxjs-interop';
import { isPlatformBrowser } from '@angular/common';
import { map } from 'rxjs/operators';
import { from, Observable } from 'rxjs';

import { SupabaseService } from '@shared/data-access/supabase.service';
import { SupabaseStorageService } from '@core/services/supabase-storage.service';
import { AuthService } from '@auth/data-access/auth.services';
import { Product, CreateProductDto, UpdateProductDto, ModifierCategory, ModifierSelectionType } from '@core/models/product.model';
import { ProductsApi, type CatalogItem86Entity } from '@core/api/products.api';
import { LoggerService } from '@core/services/logger.service';
import { isNetworkFailure, PosOfflineCacheService } from '@core/services/pos-offline-cache.service';

export const CATEGORY_CANONICAL_RULES: Record<string, {
  tipo_seleccion: ModifierSelectionType;
  min_selections: number;
  max_selections: number;
  obligatorio: boolean;
  orden_visual: number;
}> = {
  'termino': { tipo_seleccion: 'RADIO', min_selections: 1, max_selections: 1, obligatorio: true, orden_visual: 1 },
  'coccion': { tipo_seleccion: 'RADIO', min_selections: 1, max_selections: 1, obligatorio: true, orden_visual: 1 },
  'proteina': { tipo_seleccion: 'RADIO', min_selections: 1, max_selections: 1, obligatorio: true, orden_visual: 2 },
  'quesos': { tipo_seleccion: 'CHECKBOX', min_selections: 0, max_selections: 5, obligatorio: false, orden_visual: 3 },
  'salsas': { tipo_seleccion: 'CHECKBOX', min_selections: 0, max_selections: 4, obligatorio: false, orden_visual: 4 },
  'aderezos': { tipo_seleccion: 'CHECKBOX', min_selections: 0, max_selections: 4, obligatorio: false, orden_visual: 4 },
  'extras': { tipo_seleccion: 'STEPPER', min_selections: 0, max_selections: 99, obligatorio: false, orden_visual: 5 },
  'agregados': { tipo_seleccion: 'STEPPER', min_selections: 0, max_selections: 99, obligatorio: false, orden_visual: 5 },
  'sin_ingredientes': { tipo_seleccion: 'CHECKBOX', min_selections: 0, max_selections: 99, obligatorio: false, orden_visual: 6 },
};

export function mapModifierCategory(rawCat: any, fallbackIndex: number = 0): ModifierCategory {
  if (!rawCat) {
    return {
      id: 0,
      nombre: 'Extras',
      visible: true,
      tipo_seleccion: 'CHECKBOX',
      min_selections: 0,
      max_selections: 99,
      obligatorio: false,
      orden_visual: fallbackIndex + 1
    };
  }

  // 1. Si la base de datos ya tiene columnas de reglas en el futuro, tienen prioridad absoluta
  if (rawCat.tipo_seleccion) {
    return {
      id: rawCat.id,
      nombre: rawCat.nombre,
      descripcion: rawCat.descripcion,
      visible: rawCat.visible !== false,
      tipo_seleccion: rawCat.tipo_seleccion,
      min_selections: Number(rawCat.min_selections ?? 0),
      max_selections: Number(rawCat.max_selections ?? 99),
      obligatorio: Boolean(rawCat.obligatorio),
      orden_visual: Number(rawCat.orden_visual ?? (fallbackIndex + 1)),
      created_at: rawCat.created_at,
      updated_at: rawCat.updated_at
    };
  }

  // 2. Normalización de clave canónica centralizada
  const canonicalKey = String(rawCat.nombre || '').toLowerCase().trim().replace(/[\s_-]+/g, '_');
  const matchedRule = Object.entries(CATEGORY_CANONICAL_RULES).find(([key]) => canonicalKey.includes(key))?.[1];

  if (matchedRule) {
    return {
      id: rawCat.id,
      nombre: rawCat.nombre,
      descripcion: rawCat.descripcion,
      visible: rawCat.visible !== false,
      tipo_seleccion: matchedRule.tipo_seleccion,
      min_selections: matchedRule.min_selections,
      max_selections: matchedRule.max_selections,
      obligatorio: matchedRule.obligatorio,
      orden_visual: matchedRule.orden_visual,
      created_at: rawCat.created_at,
      updated_at: rawCat.updated_at
    };
  }

  // 3. Fallback determinista seguro sin undefineds en el dominio
  return {
    id: rawCat.id,
    nombre: rawCat.nombre,
    descripcion: rawCat.descripcion,
    visible: rawCat.visible !== false,
    tipo_seleccion: 'CHECKBOX',
    min_selections: 0,
    max_selections: 99,
    obligatorio: false,
    orden_visual: fallbackIndex + 10,
    created_at: rawCat.created_at,
    updated_at: rawCat.updated_at
  };
}

@Injectable({ providedIn: 'root' })
export class ProductsService { // ACTÚA COMO STATE / FACADE
  private readonly api = inject(ProductsApi);
  private readonly authService = inject(AuthService);
  private readonly supabaseStorage = inject(SupabaseStorageService);
  private readonly supabase = inject(SupabaseService).client; // Temporalmente para subida de fotos raw
  private readonly platformId = inject(PLATFORM_ID);
  private readonly destroyRef = inject(DestroyRef);
  private readonly logger = inject(LoggerService);
  private readonly offlineCache = inject(PosOfflineCacheService, { optional: true });

  constructor() {
    if (isPlatformBrowser(this.platformId)) {
      const onOnline = () => this.reload();
      window.addEventListener('online', onOnline);
      this.destroyRef.onDestroy(() => window.removeEventListener('online', onOnline));
    }
  }

  private isManagerUser(): boolean {
    return typeof this.authService?.isAdminOrManager === 'function'
      ? this.authService.isAdminOrManager() === true
      : false;
  }

  private isActiveStaffUser(): boolean {
    return typeof this.authService?.isActiveStaff === 'function'
      ? this.authService.isActiveStaff() === true
      : false;
  }

  private resolveAuthScopeKey(): string {
    const isAuth =
      typeof this.authService?.isAuthenticated === 'function'
        ? this.authService.isAuthenticated() === true
        : false;
    if (!isAuth) return 'anon';
    const userId =
      typeof this.authService?.user === 'function'
        ? this.authService.user()?.id ?? 'authenticated'
        : 'authenticated';
    if (this.isManagerUser()) return `user:${userId}:manager`;
    if (this.isActiveStaffUser()) return `user:${userId}:staff`;
    return `user:${userId}:public`;
  }

  // -----------------------------
  // DATA RESOURCE (Angular 19/20+)
  // -----------------------------
  private productsResource = resource({
    params: () => this.resolveAuthScopeKey(),
    loader: async ({ params: authScopeKey }) => {
      if (!isPlatformBrowser(this.platformId)) return [];

      const cacheKey = `products:${authScopeKey}`;
      try {
        const isManager = authScopeKey.endsWith(':manager') || this.isManagerUser();
        const isStaff = !isManager && (authScopeKey.endsWith(':staff') || this.isActiveStaffUser());

        const { data, error } = isManager && typeof this.api.getAllAdmin === 'function'
          ? await this.api.getAllAdmin()
          : isStaff && typeof this.api.getAllForStaff === 'function'
            ? await this.api.getAllForStaff()
            : await this.api.getAll();

        if (error) throw error;

        const mapped = (data || []).map((row: unknown) => this.mapProductRow(row)) as Product[];
        void this.offlineCache?.saveSnapshot(cacheKey, mapped);
        return mapped;
      } catch (err) {
        if (isNetworkFailure(err)) {
          const cached = await this.offlineCache?.getSnapshot<Product[]>(cacheKey);
          if (cached) {
            return cached.data;
          }
        }
        throw err;
      }
    }
  });

  // -----------------------------
  // STATE (Signal First)
  // -----------------------------
  private _loading = signal(false);
  private _error = signal<string | null>(null);

  // -----------------------------
  // PUBLIC READ-ONLY STATE
  // -----------------------------
  readonly products = computed(() => this.productsResource.value() ?? []);
  readonly loading = computed(() => this.productsResource.isLoading() || this._loading());
  readonly error = computed(() => (this.productsResource.error() as Error)?.message ?? this._error());
  readonly totalProducts = computed(() => this.products().length);

  // -----------------------------
  // OBSERVABLES FOR BACKWARD COMPATIBILITY
  // -----------------------------
  readonly products$ = toObservable(this.products);
  readonly loading$ = toObservable(this.loading);
  readonly error$ = toObservable(this.error);

  // -----------------------------
  // ACTIONS
  // -----------------------------
  reload() {
    this.productsResource.reload();
  }

  /**
   * Switch rápido "86" vía RPC segura para roles operativos (admin, gerente, cajero, mesero, cocinero).
   */
  async toggleItemAvailability86(
    entidad: CatalogItem86Entity,
    id: number,
    disponible: boolean
  ) {
    const res = await this.api.setCatalogItemAvailability(entidad, id, disponible);
    if (!res.error) {
      this.reload();
    } else {
      this.logger.error('Error en cambio rápido 86', res.error, 'ProductsService');
    }
    return res;
  }

  // -----------------------------
  // CREATE
  // -----------------------------
  async create(dto: CreateProductDto): Promise<Product | null> {
    return this.executeWithLoading(async () => {
      const user = await this.authService.getUser();
      if (!user.data.user) throw new Error('Usuario no autenticado.');

      const createdResources: {
        productId: string | number | null;
        imageUrls: string[];
      } = {
        productId: null,
        imageUrls: []
      };

      try {
        // 1. Upload images (CONCURRENTE)
        const uploadedImageUrls = await this.uploadImages(dto.images);
        createdResources.imageUrls = uploadedImageUrls;

        // 2. Insertar producto + variantes de forma atómica vía RPC admin/gerente
        const { images: _img, variants: _var, ...productToInsert } = dto;
        const variantsPayload = (dto.variants ?? []).map((v) => ({
          nombre: v.nombre,
          precio: Number(v.precio) || 0,
          costo: Number(v.costo) || 0,
          descuento: Number(v.descuento) || 0,
          sku: v.sku || '',
          embalaje: v.embalaje || '',
          disponible: v.disponible ?? true,
        }));

        const { producto: newProduct } = await this.api.createAdminProduct(productToInsert, variantsPayload);
        createdResources.productId = newProduct.id;

        // 3. Fotos del producto
        if (uploadedImageUrls.length > 0) {
          const imagesToInsert = uploadedImageUrls.map((url) => ({ producto_id: newProduct.id, url }));
          await this.api.insertFotos(imagesToInsert);
        }

        this.reload();
        return newProduct as Product;
      } catch (err) {
        this.logger.error('Error during product creation, initiating compensation rollback', err, 'ProductsService');
        await this.rollbackCreateProduct(createdResources);
        throw err;
      }
    }, null);
  }

  private async rollbackCreateProduct(created: {
    productId: string | number | null;
    imageUrls: string[];
  }) {
    if (created.productId) {
      try {
        await this.api.delete(created.productId);
      } catch (dbErr) {
        this.logger.error('Rollback failed to delete created product from DB', dbErr, 'ProductsService');
      }
    }

    if (created.imageUrls && created.imageUrls.length > 0) {
      const deletePromises = created.imageUrls.map(url => {
        const path = this.supabaseStorage.extractImagePathFromUrl(url);
        if (path) {
          return this.supabaseStorage.deleteProductImage(path).catch(stErr => {
            this.logger.warn('Rollback failed to delete image from storage', stErr, 'ProductsService');
          });
        }
        return Promise.resolve();
      });
      await Promise.allSettled(deletePromises);
    }
  }

  // -----------------------------
  // UPDATE
  // -----------------------------
  async update(id: string, dto: UpdateProductDto): Promise<boolean> {
    return this.executeWithLoading(async () => {
      // Obtenemos producto existente (proyección pública para validar fotos y variantes)
      const { data: existingProduct, error: fetchError } = await this.api.getById(id);
      if (fetchError) throw fetchError;

      // Validar regla de conversión simple antes de mutar fotos
      if (dto.price_type === 'simple' && (existingProduct.producto_variantes?.length ?? 0) > 0) {
        const canConvert = await this.canConvertToSimple(existingProduct.id);
        if (!canConvert) {
          throw new Error(
            'Este producto tiene variantes utilizadas en pedidos anteriores. Para conservar la integridad del historial de ventas, no puede convertirse en un producto de precio simple.'
          );
        }
      }

      const deleteTasks: PromiseLike<any>[] = [];
      const insertTasks: PromiseLike<any>[] = [];

      // Lógica de Imágenes (persistidas exclusivamente en public.producto_fotos)
      if (dto.images !== undefined) {
        const currentImages = existingProduct.producto_fotos || [];
        const currentUrls = currentImages.map((img: any) => img.url);
        const newFiles = dto.images.filter((img): img is File => img instanceof File);
        const imagesToKeep = dto.images.filter((img) => !(img instanceof File) && currentUrls.includes(img.url));

        // Borrar imágenes descartadas en paralelo
        for (const existingImg of currentImages) {
          if (!imagesToKeep.some((keepImg: any) => keepImg.id === existingImg.id)) {
            deleteTasks.push(this.deleteImage(existingImg.url, existingImg.id).catch(e => console.error(e)));
          }
        }

        // Subir nuevas y registrar en DB
        const uploadedUrls = await this.uploadImages(newFiles);
        if (uploadedUrls.length > 0) {
          const newImagesForDb = uploadedUrls.map(url => ({ producto_id: existingProduct.id, url }));
          insertTasks.push(this.api.insertFotos(newImagesForDb));
        }
      }

      // Preparar variantes atómicas para la RPC administrativa (las nuevas llevan id = null)
      let variantsPayload: any[] | null = null;
      if (dto.price_type !== 'simple' && dto.variants) {
        const existingVariantIds = new Set((existingProduct.producto_variantes || []).map((v: any) => String(v.id)));
        variantsPayload = dto.variants.map(v => {
          const rawId = 'id' in v ? (v as any).id : null;
          const isExisting = rawId != null && existingVariantIds.has(String(rawId));
          return {
            id: isExisting ? Number(rawId) : null,
            nombre: v.nombre,
            precio: Number(v.precio) || 0,
            costo: Number(v.costo) || 0,
            descuento: Number(v.descuento) || 0,
            sku: v.sku || '',
            embalaje: v.embalaje || '',
            disponible: v.disponible ?? true,
          };
        });
      }

      // Update base product + variants de forma atómica (destructuración inmutable sin columnas inexistentes)
      const { stock: _s, images: _i, variants: _v, productImage: _pi, imagen_url: _iu, ...cleanDto } = dto as any;

      await Promise.all([
        ...deleteTasks,
        ...insertTasks,
        this.api.updateAdminProduct(Number(existingProduct.id), cleanDto, variantsPayload),
      ]);

      this.reload();
      return true;
    }, false);
  }

  // -----------------------------
  // OPTIMIZED REORDER (Native Upsert)
  // -----------------------------
  async updateProductsOrder(products: Product[]): Promise<void> {
    return this.executeWithLoading(async () => {
      const itemsToUpsert = products.map((p, i) => ({
        id: !isNaN(Number(p.id)) ? Number(p.id) : p.id,
        orden: i + 1,
        updated_at: new Date().toISOString()
      }));

      // Optimistic update
      this.productsResource.update(current => {
        if (!current) return current;
        const currentMapped = new Map(current.map(p => [String(p.id), p]));
        return itemsToUpsert.map(u => ({ ...currentMapped.get(String(u.id)), ...u })) as Product[];
      });

      // Un solo request masivo en lugar de iteraciones concurrentes
      try {
        await this.api.upsertOrder(itemsToUpsert);
      } catch (error) {
        this.reload(); // Rollback
        throw error;
      }
    }, undefined);
  }

  async delete(id: string): Promise<boolean> {
    return this.executeWithLoading(async () => {
      // 1. Obtener producto para leer sus fotos
      const { data: product, error: fetchError } = await this.api.getById(id);
      if (fetchError && fetchError.code !== 'PGRST116') { // Ignorar error si no existe
        throw fetchError;
      }

      // 2. Eliminar fotos de Storage
      if (product && product.producto_fotos && product.producto_fotos.length > 0) {
        const deleteImagePromises = product.producto_fotos.map((foto: any) => {
          const imagePath = this.supabaseStorage.extractImagePathFromUrl(foto.url);
          if (imagePath) {
            return this.supabaseStorage.deleteProductImage(imagePath).catch(err => {
               console.warn('Error deleting physical file from storage', err);
            });
          }
          return Promise.resolve();
        });
        await Promise.allSettled(deleteImagePromises);
      }

      // 3. Eliminar de la base de datos (CASCADE se encarga de las tablas hijas)
      const { error } = await this.api.delete(id);
      if (error) throw error;
      this.reload();
      return true;
    }, false);
  }

  async getProduct(id: string): Promise<Product | null> {
    const isNumeric = /^-?\d+$/.test(String(id));
    const parsedId = isNumeric ? Number(id) : id;
    const isManager = this.isManagerUser();
    
    const existing = this.products().find(p => p.id == parsedId);
    if (
      existing &&
      (!isManager ||
        Object.prototype.hasOwnProperty.call(existing, 'costo') ||
        Object.prototype.hasOwnProperty.call(existing, 'sku'))
    ) {
      return existing;
    }

    return this.executeWithLoading(async () => {
      const isStaff = !isManager && this.isActiveStaffUser();
      const { data, error } =
        isManager && typeof this.api.getByIdAdmin === 'function'
          ? await this.api.getByIdAdmin(parsedId)
          : isStaff && typeof this.api.getByIdForStaff === 'function'
            ? await this.api.getByIdForStaff(parsedId)
            : await this.api.getById(parsedId);
      if (error) throw error;
      return data ? this.mapProductRow(data) : null;
    }, null);
  }

  productById = (id: string | number) => computed(() => this.products().find(p => String(p.id) === String(id)));

  // ===============================
  // DOMAIN RULES
  // ===============================
  async canConvertToSimple(productId: string | number): Promise<boolean> {
    const hasUsage = await this.api.hasHistoricalVariantUsage(productId);
    return !hasUsage;
  }

  // ===============================
  // COMPATIBILITY LAYER & HELPERS
  // ===============================

  async createProduct(dto: CreateProductDto): Promise<Product> {
    const result = await this.create(dto);
    if (!result) throw new Error(this.error() || 'Error creating product');
    return result;
  }

  async updateProduct(id: string, dto: UpdateProductDto): Promise<Product> {
    const result = await this.update(id, dto);
    if (!result) throw new Error(this.error() || 'Error updating product');
    return this.products().find(p => p.id === (!isNaN(Number(id)) ? Number(id) : id))!;
  }

  deleteProduct(id: string): Observable<void> {
    return from(this.delete(id)).pipe(map(success => { if (!success) throw new Error(this.error() || 'Error'); }));
  }

  getProducts(): Observable<Product[]> { return this.products$; }

  getProductById(id: string): Observable<Product> {
    const parsedId = !isNaN(Number(id)) ? Number(id) : id;
    return this.products$.pipe(
      map(products => {
         const product = products.find(p => p.id === parsedId);
         if (!product) throw new Error('Product not found');
         return product;
      })
    );
  }

  getProductsByCategory(categoryId: string): Observable<Product[]> {
    return this.products$.pipe(map(products => products.filter(p => p.categoria_id === categoryId)));
  }

  validateCreateDto(dto: CreateProductDto): string | null {
    if (!dto.nombre || dto.nombre.trim().length < 2) {
      return 'El nombre es obligatorio y debe tener al menos 2 caracteres.';
    }
    if (dto.precio == null || isNaN(dto.precio) || dto.precio < 0 || dto.precio >= 10000000) {
      return 'El precio debe ser un número válido mayor o igual a 0 y menor a 10,000,000.';
    }
    const MAX_IMAGE_SIZE_MB = 5;
    const ALLOWED_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
    if (dto.images && dto.images.length > 0) {
      for (const file of dto.images) {
        if (!ALLOWED_MIME_TYPES.includes(file.type)) {
          return `Tipo de imagen no permitido: ${file.type}. Solo se permiten JPG, PNG, WEBP.`;
        }
        if (file.size > MAX_IMAGE_SIZE_MB * 1024 * 1024) {
          return `El tamaño de la imagen "${file.name}" excede el límite de ${MAX_IMAGE_SIZE_MB}MB.`;
        }
      }
    }
    return null;
  }

  // ===============================
  // PRIVATE UTILS
  // ===============================

  private async executeWithLoading<T>(operation: () => Promise<T>, fallbackValue: T): Promise<T> {
    try {
      this._loading.set(true);
      this._error.set(null);
      return await operation();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : (err as any)?.message || 'Ocurrió un error inesperado';
      this._error.set(msg);
      return fallbackValue;
    } finally {
      this._loading.set(false);
    }
  }

  private mapProductRow(row: any): Product {
    const visibleMenuWeb = row.visible_menu_web ?? row.visible ?? true;
    const product = {
      ...row,
      visible_menu_web: visibleMenuWeb !== false,
      visible: visibleMenuWeb !== false,
      visible_pos: row.visible_pos !== false,
      estacion_cocina_id: row.estacion_cocina_id ?? null,
      tiempo_preparacion_min: row.tiempo_preparacion_min ?? null,
    } as Product;
    
    if (row.producto_fotos?.length) {
      product.images = row.producto_fotos;
      if (!product.imagen_url) product.imagen_url = product.images![0].url;
    }
    
    if (row.producto_variantes?.length) {
      product.variants = row.producto_variantes;
    }
    
    if (row.producto_modificadores?.length) {
      product.modifiers = row.producto_modificadores
        .filter((pm: any) => {
          const mod = pm.modificadores;
          if (!mod) return false;
          const cat = mod.modificador_categorias;
          if (cat && cat.visible === false) return false;
          return true;
        })
        .map((pm: any, idx: number) => {
          const mod = pm.modificadores;
          const mappedCat = mod.modificador_categorias ? mapModifierCategory(mod.modificador_categorias, idx) : undefined;
          return {
            ...mod,
            id: mod.id,
            disponible: mod.disponible !== false,
            visible: mod.visible !== false,
            modificador_categorias: mappedCat
          };
        });
    }
    
    return product;
  }

  private async uploadImages(files: (File | undefined)[] | undefined): Promise<string[]> {
    if (!files || files.length === 0) return [];
    const validFiles = files.filter((f): f is File => !!f);
    const bucket = 'imagenes';

    // Subida CONCURRENTE usando Promise.all en vez de for secuencial
    const uploadPromises = validFiles.map(async (file) => {
      const ext = file.name.split('.').pop();
      const filePath = `productos/${crypto.randomUUID()}.${ext}`;
      
      const { error } = await this.supabase.storage.from(bucket).upload(filePath, file, { cacheControl: '3600', upsert: false });
      if (error) {
        console.error('Error uploading image:', error);
        return null;
      }
      
      const { data } = this.supabase.storage.from(bucket).getPublicUrl(filePath);
      return data?.publicUrl || null;
    });

    const results = await Promise.all(uploadPromises);
    return results.filter((url): url is string => url !== null);
  }

  async deleteImage(imageUrl: string, imageId?: number | string): Promise<void> {
    try {
      const imagePath = this.supabaseStorage.extractImagePathFromUrl(imageUrl);
      if (imagePath) {
        // Envolvemos el borrado de Storage en un catch para que si el archivo físico 
        // ya no existe (o falla), IGUAL podamos borrar el registro de la BD.
        await this.supabaseStorage.deleteProductImage(imagePath).catch(err => {
          console.warn('Error deleting physical file from storage (might not exist)', err);
        });
      }
      // Esta es la parte crítica: borrar de la tabla producto_fotos
      if (imageId) {
        await this.api.deleteFoto(imageId);
      } else {
        await this.api.deleteFotoByUrl(imageUrl);
      }
    } catch (error) {
      console.error('Error in deleteImage:', error);
      throw error;
    }
  }
}
