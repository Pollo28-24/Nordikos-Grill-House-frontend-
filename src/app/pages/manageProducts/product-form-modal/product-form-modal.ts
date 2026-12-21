import { AbstractControl, FormBuilder, FormGroup, ReactiveFormsModule, Validators, FormArray } from '@angular/forms';
import { Component, ChangeDetectionStrategy, inject, signal, effect, computed } from '@angular/core';
import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { LucideAngularModule } from "lucide-angular";
import { Product, ProductVariant, CreateProductDto, UpdateProductDto, ProductVariantCreateDto } from '@core/models/product.model';
import { computeMarginMetrics, MarginMetrics } from '@core/models/inventory.model';
import { ProductsService } from '@core/services/products.service';
import { CategoriesService } from '@core/services/categories.service';
import { UserFeedbackService } from '@core/services/user-feedback.service';
import { LoggerService } from '@core/services/logger.service';
import { DecimalPipe } from '@angular/common';

type PriceMode = 'simple' | 'variant';

@Component({
  selector: 'app-product-form-modal',
  standalone: true,
  imports: [ LucideAngularModule, ReactiveFormsModule, DecimalPipe], 
  templateUrl: './product-form-modal.html',
  styles: `
    :host {
      display: block;
      width: 100%;
      height: 100%;
    }
    @media (min-width: 768px) {
      :host {
        height: auto;
      }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ProductFormModal {
  private productsService = inject(ProductsService);
  private categoriesService = inject(CategoriesService, { optional: true });
  private feedback = inject(UserFeedbackService);
  private fb = inject(FormBuilder);
  private logger = inject(LoggerService);
  private dialogRef = inject(DialogRef<boolean>);
  private dialogData = inject(DIALOG_DATA, { optional: true });

  readonly kitchenStations = computed(() => this.categoriesService?.kitchenStations() ?? []);
  readonly inheritedStationName = computed(() => {
    const catId = this.product()?.categoria_id ?? this.categoriaId();
    if (!catId || !this.categoriesService) return 'Cocina y Guarniciones (por defecto)';
    const cat = this.categoriesService.categories().find((c) => String(c.id) === String(catId));
    if (!cat?.estacion_cocina_default_id) return 'Cocina y Guarniciones (por defecto)';
    const st = this.kitchenStations().find((s) => s.id === cat.estacion_cocina_default_id);
    return st ? st.nombre : 'Cocina y Guarniciones (por defecto)';
  });

  productId = signal<string | null>(this.dialogData?.productId || null);
  categoriaId = signal<string | null>(this.dialogData?.categoria_id || null);

  product = signal<Product | null>(null);
  
  expandedVariants = signal<Set<string>>(new Set());

  priceMode = signal<PriceMode>('simple');
  canConvertToSimple = signal<boolean>(true);
  selectedFile = signal<File | null>(null);
  imagePreviewUrl = signal<string | null>(null);
  isSaving = signal(false);
  imageRemoved = signal(false);

  productForm: FormGroup;

  isEditMode = signal<boolean>(false);
  private readonly formTick = signal(0);

  readonly simpleMarginMetrics = computed<MarginMetrics>(() => {
    this.formTick();
    const raw = this.productForm.getRawValue();
    return computeMarginMetrics(raw.precio, raw.descuento, raw.costo);
  });

  constructor() {
    this.productForm = this.fb.group({
      nombre: ['', [Validators.required, Validators.minLength(2)]],
      descripcion: [''],
      precio: [0, [Validators.required, Validators.min(0)]],
      descuento: [0, [Validators.min(0)]],
      costo: [0, [Validators.min(0)]],
      embalaje: [''],
      sku: [''],
      productImage: [''],
      disponible: [true],
      visible: [true],
      visible_menu_web: [true],
      visible_pos: [true],
      estacion_cocina_id: [null as number | null],
      tiempo_preparacion_min: [null as number | null, [Validators.min(1), Validators.max(240)]],
      variants: this.fb.array([]),
    });

    this.productForm.valueChanges
      .pipe(takeUntilDestroyed())
      .subscribe(() => this.formTick.update((v) => v + 1));

    effect(() => {
      const id = this.productId();
      if (id) {
        this.isEditMode.set(true);
        this.loadProduct(id);
      } else {
        this.isEditMode.set(false);
      }
    });
  }

  private createVariantFormGroup(variant?: ProductVariant | ProductVariantCreateDto): FormGroup {
    return this.fb.group({
      id: [('id' in (variant || {}) ? (variant as any).id : null) || crypto.randomUUID()],
      nombre: [variant?.nombre || '', Validators.required],
      precio: [variant?.precio || 0, [Validators.required, Validators.min(0)]],
      descuento: [variant?.descuento || 0, [Validators.min(0)]],
      costo: [variant?.costo || 0, [Validators.min(0)]],
      embalaje: [variant?.embalaje || ''],
      sku: [variant?.sku || ''],
      disponible: [variant?.disponible ?? true],
    });
  }

  async loadProduct(productId: string) {
    try {
      const product = await this.productsService.getProduct(productId);
      
      if (product) {
        this.product.set(product);
        const mainImageUrl =
          product.imagen_url ||
          (product.images && product.images.length ? product.images[0].url : '');
        this.productForm.patchValue({
          nombre: product.nombre,
          descripcion: product.descripcion || '',
          precio: product.precio ?? 0,
          descuento: product.descuento ?? 0,
          costo: product.costo ?? 0,
          embalaje: product.embalaje || '',
          sku: product.sku || '',
          productImage: mainImageUrl || '',
          disponible: product.disponible ?? true,
          visible: (product.visible_menu_web ?? product.visible) ?? true,
          visible_menu_web: (product.visible_menu_web ?? product.visible) ?? true,
          visible_pos: product.visible_pos ?? true,
          estacion_cocina_id: product.estacion_cocina_id ?? null,
          tiempo_preparacion_min: product.tiempo_preparacion_min ?? null,
        });
        if (mainImageUrl) {
          this.imagePreviewUrl.set(mainImageUrl);
        }
        this.imageRemoved.set(false);
        this.selectedFile.set(null);
        this.variants.clear();
        if (product.variants) {
          product.variants.forEach((variant) => {
            this.variants.push(this.createVariantFormGroup(variant));
          });
        }
        if (product.variants && product.variants.length > 0) {
          this.priceMode.set('variant');
          const canConvert = await this.productsService.canConvertToSimple(product.id);
          this.canConvertToSimple.set(canConvert);
        } else {
          this.priceMode.set('simple');
          this.canConvertToSimple.set(true);
        }
      } else {
        this.feedback.showError('Producto no encontrado');
      }
    } catch (error) {
      this.logger.error('Error loading product', error, 'ProductForm');
      this.feedback.showError('Error al cargar el producto');
    }
  }

  get variants() {
    return this.productForm.get('variants') as FormArray<FormGroup>;
  }

  addVariant() {
    const group = this.createVariantFormGroup();
    this.variants.push(group);
    const id = group.get('id')?.value;
    if (id) this.toggleVariant(id);
  }

  removeVariant(index: number) {
    if (this.isEditMode()) {
      this.feedback.confirmAndExecute({
        title: 'Eliminar variante',
        message: '¿Estás seguro de que deseas eliminar esta variante?',
        confirmText: 'Eliminar',
        action: () => {
          this._removeVariantAtIndex(index);
        }
      });
    } else {
      this._removeVariantAtIndex(index);
    }
  }

  private _removeVariantAtIndex(index: number) {
    const group = this.variants.at(index);
    const id = group?.get('id')?.value;

    this.variants.removeAt(index);
    
    if (id) {
      this.expandedVariants.update(set => {
        const newSet = new Set(set);
        newSet.delete(id);
        return newSet;
      });
    }
  }

  toggleVariant(id: string) {
    this.expandedVariants.update(set => {
      const newSet = new Set(set);
      if (newSet.has(id)) {
        newSet.delete(id);
      } else {
        newSet.add(id);
      }
      return newSet;
    });
  }

  isVariantExpanded(id: string): boolean {
    return this.expandedVariants().has(id);
  }

  setPriceMode(mode: PriceMode) {
    if (mode === 'variant' && this.priceMode() === 'simple') {
      const applyChangeToVariant = () => {
        this.priceMode.set('variant');
        if (this.variants.length === 0) {
          const simplePrice = Number(this.productForm.get('precio')?.value) || 0;
          const simpleCosto = Number(this.productForm.get('costo')?.value) || 0;
          const simpleDescuento = Number(this.productForm.get('descuento')?.value) || 0;
          const simpleSku = this.productForm.get('sku')?.value || '';
          const simpleEmbalaje = this.productForm.get('embalaje')?.value || '';
          this.variants.push(
            this.createVariantFormGroup({
              nombre: 'Presentación estándar',
              precio: simplePrice,
              costo: simpleCosto,
              descuento: simpleDescuento,
              sku: simpleSku,
              embalaje: simpleEmbalaje,
              disponible: true,
            })
          );
        }
      };

      if (this.isEditMode()) {
        this.feedback.confirmAndExecute({
          title: 'Cambiar a variantes',
          message: `El producto "${this.productForm.get('nombre')?.value}" tiene precio simple. ¿Deseas convertirlo a producto con variantes? Su precio actual se usará como base para la primera variante.`,
          confirmText: 'Sí, cambiar',
          action: applyChangeToVariant,
        });
        return;
      }

      applyChangeToVariant();
      return;
    }

    if (mode === 'simple' && this.priceMode() === 'variant') {
      if (this.isEditMode() && !this.canConvertToSimple()) {
        this.feedback.confirmAndExecute({
          title: 'Esquema de precios protegido',
          message: 'Este producto tiene variantes utilizadas en pedidos anteriores. Para conservar la integridad del historial de ventas, no puede convertirse en un producto de precio simple.',
          confirmText: 'Entendido',
          action: () => {},
        });
        return;
      }

      if (this.variants.length > 0) {
        this.feedback.confirmAndExecute({
          title: 'Cambiar a precio simple',
          message: 'Este producto tiene variantes configuradas pero ninguna ha sido utilizada en pedidos. Al cambiar a precio simple, las variantes actuales se descartarán. ¿Deseas continuar?',
          confirmText: 'Sí, cambiar a simple',
          isDanger: true,
          action: () => {
            const firstVariant = this.variants.at(0)?.value;
            if (firstVariant) {
              this.productForm.patchValue({
                precio: firstVariant.precio ?? 0,
                costo: firstVariant.costo ?? 0,
                descuento: firstVariant.descuento ?? 0,
                sku: firstVariant.sku ?? '',
                embalaje: firstVariant.embalaje ?? '',
              });
            }
            this.variants.clear();
            this.expandedVariants.set(new Set());
            this.priceMode.set('simple');
          },
        });
        return;
      }

      this.priceMode.set('simple');
    }
  }

  toggleField(field: 'disponible' | 'visible' | 'visible_menu_web' | 'visible_pos') {
    const currentValue = this.productForm.get(field)?.value;
    const next = !currentValue;
    this.productForm.get(field)?.patchValue(next);
    if (field === 'visible_menu_web') {
      this.productForm.get('visible')?.patchValue(next);
    } else if (field === 'visible') {
      this.productForm.get('visible_menu_web')?.patchValue(next);
    }
  }

  toggleVariantDisponible(variantControl: AbstractControl) {
    const ctrl = variantControl.get('disponible');
    if (ctrl) {
      ctrl.patchValue(!(ctrl.value ?? true));
    }
  }

  async onFileSelected(event: Event) {
    const input = event.target as HTMLInputElement;
    if (input.files && input.files.length > 0) {
      const file = input.files[0];
      this.selectedFile.set(file);

      const reader = new FileReader();
      reader.onload = (e) => {
        this.imagePreviewUrl.set(e.target?.result as string);
      };
      reader.readAsDataURL(file);

      this.productForm.get('productImage')?.setValue(file.name);
    } else {
      this.selectedFile.set(null);
      this.imagePreviewUrl.set(null);
      this.productForm.get('productImage')?.setValue('');
    }
  }

  async removeImage() {
    if (this.isEditMode() && this.imagePreviewUrl() && !this.selectedFile()) {
      this.feedback.confirmAndExecute({
        title: 'Quitar imagen',
        message: 'La imagen se quitará localmente. Haz clic en "Guardar cambios" para eliminarla definitivamente de la base de datos.',
        confirmText: 'Entendido, quitar',
        action: () => {
          this.imageRemoved.set(true);
          this.selectedFile.set(null);
          this.imagePreviewUrl.set(null);
          this.productForm.get('productImage')?.setValue('');
        }
      });
    } else {
      this.imageRemoved.set(true);
      this.selectedFile.set(null);
      this.imagePreviewUrl.set(null);
      this.productForm.get('productImage')?.setValue('');
    }
  }

  private removeEmptyVariants() {
    const variantsArray = this.variants;
    for (let i = variantsArray.length - 1; i >= 0; i--) {
      const group = variantsArray.at(i) as FormGroup;
      const nombre = group.get('nombre')?.value;
      const precio = group.get('precio')?.value;
      const descuento = group.get('descuento')?.value;
      const costo = group.get('costo')?.value;
      const embalaje = group.get('embalaje')?.value;
      const sku = group.get('sku')?.value;
      const isEmpty =
        (!nombre || nombre.toString().trim() === '') &&
        (precio == null || precio === 0) &&
        (descuento == null || descuento === 0) &&
        (costo == null || costo === 0) &&
        (!embalaje || embalaje.toString().trim() === '') &&
        (!sku || sku.toString().trim() === '');
      if (isEmpty) {
        variantsArray.removeAt(i);
      }
    }
  }

  async submitForm() {
    this.removeEmptyVariants();
    
    if (this.productForm.invalid) {
      this.logger.warn('Form is invalid. Cannot save changes.', { form: this.productForm.value }, 'ProductForm');
      this.productForm.markAllAsTouched();
      this.feedback.showError('Por favor, corrige los errores en el formulario');
      return;
    }

    this.isSaving.set(true); 
    const rawValue = this.productForm.getRawValue();

    try {
      if (this.isEditMode()) {
        const productId = this.productId();
        if (!productId) throw new Error("ID de producto no encontrado");

        const visibleWeb = rawValue.visible_menu_web ?? rawValue.visible ?? true;
        const parsedPrep =
          rawValue.tiempo_preparacion_min !== null &&
          rawValue.tiempo_preparacion_min !== '' &&
          rawValue.tiempo_preparacion_min !== undefined
            ? Number(rawValue.tiempo_preparacion_min)
            : null;
        const parsedStation =
          rawValue.estacion_cocina_id !== null &&
          rawValue.estacion_cocina_id !== '' &&
          rawValue.estacion_cocina_id !== undefined
            ? Number(rawValue.estacion_cocina_id)
            : null;

        const updatedProductData: UpdateProductDto = {
          nombre: rawValue.nombre,
          descripcion: rawValue.descripcion,
          precio: rawValue.precio,
          descuento: rawValue.descuento,
          costo: rawValue.costo,
          embalaje: rawValue.embalaje || undefined,
          sku: rawValue.sku,
          price_type: this.priceMode() === 'variant' ? 'variants' : 'simple',
          disponible: rawValue.disponible,
          visible: visibleWeb,
          visible_menu_web: visibleWeb,
          visible_pos: rawValue.visible_pos ?? true,
          estacion_cocina_id: parsedStation,
          tiempo_preparacion_min: parsedPrep,
          variants: this.priceMode() === 'variant' ? rawValue.variants.map((v: any) => ({
            id: v.id,
            nombre: v.nombre,
            precio: v.precio,
            descuento: v.descuento,
            costo: v.costo,
            embalaje: v.embalaje,
            sku: v.sku,
            disponible: v.disponible
          })) : undefined,
        };

        if (this.selectedFile()) {
          updatedProductData.images = [this.selectedFile()!];
        } else if (this.imageRemoved()) {
          updatedProductData.images = [];
        }

        await this.productsService.updateProduct(productId, updatedProductData);
        this.feedback.showSuccess('Producto actualizado exitosamente');

      } else {
        // Create Mode
        const visibleWebCreate = rawValue.visible_menu_web ?? rawValue.visible ?? true;
        const parsedPrepCreate =
          rawValue.tiempo_preparacion_min !== null &&
          rawValue.tiempo_preparacion_min !== '' &&
          rawValue.tiempo_preparacion_min !== undefined
            ? Number(rawValue.tiempo_preparacion_min)
            : null;
        const parsedStationCreate =
          rawValue.estacion_cocina_id !== null &&
          rawValue.estacion_cocina_id !== '' &&
          rawValue.estacion_cocina_id !== undefined
            ? Number(rawValue.estacion_cocina_id)
            : null;

        const dto: CreateProductDto = {
          nombre: rawValue.nombre,
          descripcion: rawValue.descripcion,
          categoria_id: this.categoriaId() ?? undefined,
          price_type: this.priceMode() === 'variant' ? 'variants' : 'simple',
          disponible: rawValue.disponible,
          visible: visibleWebCreate,
          visible_menu_web: visibleWebCreate,
          visible_pos: rawValue.visible_pos ?? true,
          estacion_cocina_id: parsedStationCreate,
          tiempo_preparacion_min: parsedPrepCreate,
        };

        if (this.priceMode() === 'simple') {
          dto.precio = rawValue.precio;
          dto.descuento = rawValue.descuento;
          dto.costo = rawValue.costo;
          dto.embalaje = rawValue.embalaje;
          dto.sku = rawValue.sku;
        } else if (this.variants.length > 0) {
          dto.variants = rawValue.variants.map((v: any) => ({
            nombre: v.nombre,
            precio: v.precio,
            descuento: v.descuento,
            costo: v.costo,
            embalaje: v.embalaje,
            sku: v.sku,
            disponible: v.disponible,
          }));
        }

        if (this.selectedFile()) {
          dto.images = [this.selectedFile()!];
        }

        const validationError = this.productsService.validateCreateDto(dto);
        if (validationError) {
          this.feedback.showError(validationError);
          this.isSaving.set(false);
          return;
        }

        await this.productsService.createProduct(dto);
        this.feedback.showSuccess('Producto creado correctamente');
      }

      this.dialogRef.close(true);

    } catch (err: any) {
      this.logger.error('Error saving product', err, 'ProductForm');
      this.feedback.showError('Error al guardar el producto');
    } finally {
      this.isSaving.set(false); 
    }
  }

  getVariantMarginMetrics(variantControl: AbstractControl): MarginMetrics {
    this.formTick();
    const val = variantControl.value || {};
    return computeMarginMetrics(val.precio, val.descuento, val.costo);
  }

  isInvalidAndTouched(control: AbstractControl | null): boolean {
    return control ? control.invalid && (control.touched || control.dirty) : false;
  }

  closeModal() {
    this.dialogRef.close();
  }
}
