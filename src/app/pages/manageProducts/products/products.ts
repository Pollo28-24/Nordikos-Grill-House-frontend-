import {
  Component,
  ChangeDetectionStrategy,
  OnInit,
  inject,
  signal,
  computed,
  ElementRef,
  ViewChild,
  WritableSignal,
} from '@angular/core';
import { CurrencyPipe } from '@angular/common';
import { Router } from '@angular/router';
import { Dialog } from '@angular/cdk/dialog';
import { LucideAngularModule } from 'lucide-angular';

import { ProductsService } from '@core/services/products.service';
import { CategoriesService } from '@core/services/categories.service';
import { UserFeedbackService } from '@core/services/user-feedback.service';
import { Navbar } from '@shared/components/navbar/navbar';
import { ProductGroupCard } from './components/product-group-card/product-group-card';
import { ProductFormModal } from '../product-form-modal/product-form-modal';

@Component({
  selector: 'app-products',
  standalone: true,
  imports: [Navbar, LucideAngularModule, ProductGroupCard],
  templateUrl: './products.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Products implements OnInit {
  private productsService = inject(ProductsService);
  private categoriesService = inject(CategoriesService);
  private userFeedback = inject(UserFeedbackService);
  private router = inject(Router);
  private dialog = inject(Dialog);

  ngOnInit() {
    this.productsService.reload();
  }

  @ViewChild('categoryScroller', { static: true })
  private categoryScroller!: ElementRef<HTMLDivElement>;

  // --------------------------
  // STATE (Signal First)
  // --------------------------

  selectedCategoryId = signal<string | null>(null);
  searchQuery = signal<string>('');
  statusFilter = signal<'all' | 'unavailable' | 'hidden_web' | 'hidden_pos' | 'discounted'>('all');

  // Visibility cache (reactive) to persist state across re-computations
  private visibilityCache = signal<Record<string, boolean>>({});

  // Category editing state
  editingCategoryId = signal<string | null>(null);
  editingCategoryName = signal('');
  togglingProductId = signal<string | number | null>(null);

  // Local overrides for category names (for optimistic updates or UI state)
  categoryNameOverrides = signal<Record<string, string>>({});

  categories = this.categoriesService.categories;
  products = this.productsService.products;

  // --------------------------
  // DERIVED STATE
  // --------------------------

  readonly kpiSummary = computed(() => {
    const all = this.products();
    let available = 0;
    let unavailable = 0;
    let hiddenWeb = 0;
    for (const p of all) {
      if (p.disponible === false) unavailable++;
      else available++;
      if ((p.visible_menu_web ?? p.visible) === false) hiddenWeb++;
    }
    return {
      total: all.length,
      available,
      unavailable,
      hiddenWeb,
    };
  });

  groupedProducts = computed(() => {
    const selectedId = this.selectedCategoryId();
    const categories = this.categories();
    const products = this.products();
    const overrides = this.categoryNameOverrides();
    const visibility = this.visibilityCache();
    const query = this.normalizeText(this.searchQuery());
    const status = this.statusFilter();

    if (!categories.length) return [];

    let activeProducts = products;
    if (query) {
      activeProducts = activeProducts.filter(
        (p) =>
          this.normalizeText(p.nombre).includes(query) ||
          this.normalizeText(p.sku || '').includes(query)
      );
    }

    if (status === 'unavailable') {
      activeProducts = activeProducts.filter((p) => p.disponible === false);
    } else if (status === 'hidden_web') {
      activeProducts = activeProducts.filter((p) => (p.visible_menu_web ?? p.visible) === false);
    } else if (status === 'hidden_pos') {
      activeProducts = activeProducts.filter((p) => p.visible_pos === false);
    } else if (status === 'discounted') {
      activeProducts = activeProducts.filter((p) => Number(p.descuento || 0) > 0);
    }

    if (selectedId) {
      const category = categories.find((c) => c.id === selectedId);
      return [
        {
          categoryId: selectedId,
          categoryName: category?.nombre ?? 'Categoría',
          displayName: overrides[selectedId] || (category?.nombre ?? 'Categoría'),
          categoryDescription: category?.descripcion,
          products: activeProducts.filter((p) => p.categoria_id === selectedId),
          isVisible: true, // Always visible when selected
        },
      ];
    }

    const mapped = categories.map((category) => ({
      categoryId: category.id,
      categoryName: category.nombre,
      displayName: overrides[category.id] || category.nombre,
      categoryDescription: category?.descripcion,
      products: activeProducts.filter((p) => p.categoria_id === category.id),
      isVisible: visibility[category.id] ?? true,
    }));

    return query || status !== 'all' ? mapped.filter((g) => g.products.length > 0) : mapped;
  });

  productsCount = computed(() =>
    this.groupedProducts().reduce((acc, group) => acc + group.products.length, 0)
  );

  isEmpty = computed(() =>
    this.groupedProducts().every((group) => group.products.length === 0)
  );

  // --------------------------
  // ACTIONS
  // --------------------------

  normalizeText(text: string): string {
    return (text || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
  }

  onSearchQueryInput(event: Event) {
    const input = event.target as HTMLInputElement;
    this.searchQuery.set(input.value || '');
  }

  clearSearchQuery() {
    this.searchQuery.set('');
  }

  resetAllFilters() {
    this.searchQuery.set('');
    this.statusFilter.set('all');
    this.selectedCategoryId.set(null);
  }

  filterProductsByCategory(id: string | null) {
    this.selectedCategoryId.set(id);
  }

  showAllCategories() {
    this.selectedCategoryId.set(null);

    this.categoryScroller.nativeElement.scrollTo({
      left: 0,
      behavior: 'smooth',
    });
  }

  editProduct(id: string) {
    this.dialog.open(ProductFormModal, {
      data: { productId: id },
      panelClass: ['bg-transparent', 'w-full', 'h-full', 'max-w-none', 'md:w-[90vw]', 'md:h-auto', 'md:max-w-[1000px]'],
      backdropClass: 'custom-modal-backdrop',
      disableClose: true
    });
  }

  addProductToCategory(categoryId: string | null) {
    this.dialog.open(ProductFormModal, {
      data: { categoria_id: categoryId },
      panelClass: ['bg-transparent', 'w-full', 'h-full', 'max-w-none', 'md:w-[90vw]', 'md:h-auto', 'md:max-w-[1000px]'],
      backdropClass: 'custom-modal-backdrop',
      disableClose: true
    });
  }

  toggleVisibility(categoryId: string) {
    this.visibilityCache.update(cache => ({
      ...cache,
      [categoryId]: !(cache[categoryId] ?? true)
    }));
  }

  async toggleProductAvailability(product: any) {
    const id = Number(product.id);
    if (!Number.isFinite(id)) {
      this.userFeedback.showError('ID de producto inválido para cambio rápido.');
      return;
    }
    const nextDisponible = product.disponible === false;
    this.togglingProductId.set(product.id);
    try {
      const { error } = await this.productsService.toggleItemAvailability86('producto', id, nextDisponible);
      if (error) {
        this.userFeedback.showError(error.message || 'No se pudo actualizar la disponibilidad.');
        return;
      }
      this.userFeedback.showSuccess(
        nextDisponible
          ? `"${product.nombre}" disponible nuevamente.`
          : `"${product.nombre}" marcado como agotado (86).`
      );
    } finally {
      this.togglingProductId.set(null);
    }
  }

  deleteProduct(product: any) {
    this.userFeedback.confirmAndExecute({
      title: 'Eliminar producto',
      message: `¿Eliminar "${product.nombre}"?`,
      confirmText: 'Sí, eliminar',
      isDanger: true,
      action: () => this.productsService.delete(product.id),
      successMsg: 'Producto eliminado',
      errorMsg: 'Error al eliminar',
    });
  }

  // --------------------------
  // CATEGORY EDITING
  // --------------------------

  startEditingCategory(categoryId: string, currentName: string) {
    this.editingCategoryId.set(categoryId);
    // Use override if exists, otherwise original
    this.editingCategoryName.set(this.categoryNameOverrides()[categoryId] || currentName);
  }

  cancelEditingCategory() {
    this.editingCategoryId.set(null);
    this.editingCategoryName.set('');
  }

  onEditingCategoryNameInput(value: string) {
    this.editingCategoryName.set(value);
  }

  async saveCategoryName(categoryId: string, originalName: string) {
    const newName = this.editingCategoryName().trim();
    
    if (!newName || newName === originalName) {
      this.cancelEditingCategory();
      return;
    }

    // Optimistic update
    this.categoryNameOverrides.update(overrides => ({
      ...overrides,
      [categoryId]: newName
    }));
    
    this.cancelEditingCategory();

    const updated = await this.categoriesService.updateCategory(categoryId, { nombre: newName });
    
    if (updated) {
      this.userFeedback.showSuccess('Categoría actualizada');
      // Clear override since the source signal will update
      this.categoryNameOverrides.update(overrides => {
        const { [categoryId]: removed, ...rest } = overrides;
        return rest;
      });
    } else {
      this.userFeedback.showError('Error al actualizar categoría');
      // Revert override
      this.categoryNameOverrides.update(overrides => {
        const { [categoryId]: removed, ...rest } = overrides;
        return rest;
      });
    }
  }
}
