import {
  Component,
  inject,
  signal,
  computed,
  effect,
  OnInit,
  OnDestroy,
  PLATFORM_ID
} from '@angular/core';
import { CommonModule, isPlatformBrowser } from '@angular/common';
import { Meta, Title } from '@angular/platform-browser';
import { FormsModule } from '@angular/forms';
import { LucideAngularModule } from 'lucide-angular';
import { CategoriesService } from '@core/services/categories.service';
import { ProductsService } from '@core/services/products.service';
import { PublicCartService } from '@core/services/public-cart.service';
import { StoreConfigService } from '@core/services/store-config.service';
import { PublicCart } from './components/public-cart/public-cart';
import { PublicHeader } from './components/public-header/public-header';
import { CategoryNav } from './components/category-nav/category-nav';
import { ProductCard } from './components/product-card/product-card';
import { ProductDetailModal } from './components/product-detail-modal/product-detail-modal';
import { PublicCheckout } from './components/public-checkout/public-checkout';
import { PublicOrdersModal } from './components/public-orders-modal/public-orders-modal';
import { Product, CartCustomization } from '@core/models/product.model';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { CurrencyMxnPipe } from '@shared/pipes/currency-mxn.pipe';
import { ClientOrdersService } from '@core/services/client-orders.service';
import { AuthService } from '@auth/data-access/auth.services';
import { CustomerAccountService } from '@core/services/customer-account.service';
import { QrTableSessionService } from '@core/services/qr-table-session.service';
import { ToastService } from '@core/services/toast.service';
import { MenuBackground, MENU_BACKGROUND_ENABLED } from './components/menu-background/menu-background';
import { BRAND_FULL_NAME, BRAND_NAME } from '@core/constants/brand.constants';

@Component({
  selector: 'app-public-menu',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    RouterLink,
    LucideAngularModule,
    PublicCart,
    PublicHeader,
    CategoryNav,
    ProductCard,
    ProductDetailModal,
    PublicCheckout,
    PublicOrdersModal,
    CurrencyMxnPipe,
    MenuBackground,
  ],
  templateUrl: './public-menu.html'
})
export class PublicMenu implements OnInit, OnDestroy {
  private readonly platformId = inject(PLATFORM_ID);
  protected readonly bgEnabled = MENU_BACKGROUND_ENABLED;
  protected readonly brandName = BRAND_NAME;
  protected readonly brandFullName = BRAND_FULL_NAME;
  public categoriesService = inject(CategoriesService);
  public productsService = inject(ProductsService);
  public cartService = inject(PublicCartService);
  public storeConfig = inject(StoreConfigService);
  public clientOrdersService = inject(ClientOrdersService);
  public authService = inject(AuthService);
  public customerAccountService = inject(CustomerAccountService);
  public qrSession = inject(QrTableSessionService);
  private toastService = inject(ToastService);
  private meta = inject(Meta);
  private title = inject(Title);
  private route = inject(ActivatedRoute);

  private scrollSpyObserver: IntersectionObserver | null = null;

  readonly displayedOrdersCount = computed(() =>
    this.authService.isCustomer()
      ? this.customerAccountService.ordersCount()
      : this.clientOrdersService.ordersCount()
  );
  readonly hasDisplayedOrders = computed(() => this.displayedOrdersCount() > 0);
  readonly customerDisplayName = computed(() => {
    const full =
      this.customerAccountService.customerProfile()?.nombre?.trim() ||
      this.authService.profile()?.nombre_completo?.trim() ||
      '';
    return full ? full.split(/\s+/)[0] : 'amigo';
  });

  // Categories and Products from services
  categories = this.categoriesService.visibleCategories;
  products = this.productsService.products;
  loading = computed(() => this.categoriesService.loading() || this.productsService.loading());
  error = computed(() => this.categoriesService.error() || this.productsService.error());

  // Local state
  selectedCategoryId = signal<string | null>(null);
  spyCategoryId = signal<string | null>(null);
  searchQuery = signal('');
  isCartOpen = signal(false);
  cartBumping = signal(false);
  addedProducts = signal<Record<string, boolean>>({});
  selectedProductForDetail = signal<Product | null>(null);
  isCheckoutOpen = signal(false);
  isOrdersModalOpen = signal(false);

  // Ordering availability banners (personal POS autenticado no se bloquea por horario ni pausa web)
  readonly orderingBlockedReason = computed<string | null>(() => {
    if (this.authService.isActiveStaff?.()) {
      return null;
    }
    if (this.qrSession.activeTable()) {
      return this.storeConfig.isQrOrderingEnabled()
        ? null
        : (this.storeConfig.config()?.mensaje_cierre_qr || 'Los pedidos por QR están pausados temporalmente.');
    }
    if (!this.storeConfig.isWebOrderingEnabled()) {
      return 'Los pedidos en línea están pausados temporalmente. Puedes consultar el menú.';
    }
    if (!this.storeConfig.isStoreOpen()) {
      return this.storeConfig.scheduleChipLabel();
    }
    return null;
  });

  // Filtered products
  filteredProducts = computed(() => {
    let items = this.products();
    const categoryId = this.selectedCategoryId();
    const query = (this.searchQuery() || '').toLowerCase().trim();

    if (categoryId) {
      items = items.filter(p => p.categoria_id != null && String(p.categoria_id) === String(categoryId));
    }

    if (query) {
      const normalizedQuery = query.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
      items = items.filter(p => {
        const name = (p.nombre || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
        const desc = (p.descripcion || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
        return name.includes(normalizedQuery) || desc.includes(normalizedQuery);
      });
    }

    return items.filter(p => (p.visible_menu_web ?? p.visible) !== false);
  });

  // Sugerencias de bebidas o snacks no presentes aún en el carrito
  readonly cartSuggestions = computed<Product[]>(() => {
    const inCartIds = new Set(this.cartService.items().map(i => String(i.producto_id ?? i.product_id)));
    const cats = this.categories();
    const drinkOrSnackCatIds = new Set(
      cats
        .filter(c => /bebida|refresco|agua|snack|postre/i.test(c.nombre || ''))
        .map(c => String(c.id))
    );
    return this.products()
      .filter(p =>
        (p.visible_menu_web ?? p.visible) !== false &&
        p.disponible !== false &&
        p.price_type !== 'variants' &&
        (!p.variants || p.variants.length === 0) &&
        (!p.modifiers || p.modifiers.every(m => m.visible === false)) &&
        !inCartIds.has(String(p.id)) &&
        drinkOrSnackCatIds.has(String(p.categoria_id ?? ''))
      )
      .slice(0, 3);
  });

  constructor() {
    effect(() => {
      const list = this.products();
      if (list.length > 0) {
        this.cartService.syncImagesFromCatalog?.(list);
      }
    });

    effect(() => {
      // Reconfigura el scroll-spy cuando cambian las categorías o se vuelve a "Todos"
      const selected = this.selectedCategoryId();
      const loaded = !this.loading();
      const cats = this.categories();
      if (isPlatformBrowser(this.platformId) && loaded && selected === null && cats.length > 0) {
        setTimeout(() => this.setupScrollSpy(), 80);
      } else {
        this.teardownScrollSpy();
      }
    });
  }

  ngOnInit() {
    this.setMetaTags();

    this.route.queryParamMap.subscribe(params => {
      const catParam = params.get('categoria');
      this.selectedCategoryId.set(catParam ? String(catParam) : null);
      if (params.get('openCart') === '1') {
        this.isCartOpen.set(true);
      }
      const mesaToken = params.get('mesa')?.trim();
      if (mesaToken) {
        void this.qrSession.resolveToken(mesaToken);
      } else {
        this.qrSession.restoreFromSession();
      }
    });

    this.categoriesService.reload();
    this.productsService.reload();
    void this.storeConfig.load();
  }

  ngOnDestroy(): void {
    this.teardownScrollSpy();
  }

  private setupScrollSpy(): void {
    if (!isPlatformBrowser(this.platformId) || typeof IntersectionObserver === 'undefined') return;
    this.teardownScrollSpy();

    const sections = Array.from(document.querySelectorAll<HTMLElement>('[data-category-section]'));
    if (sections.length === 0) return;

    this.scrollSpyObserver = new IntersectionObserver(
      entries => {
        const visible = entries
          .filter(e => e.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible.length > 0) {
          const catId = visible[0].target.getAttribute('data-category-section');
          if (catId) {
            this.spyCategoryId.set(catId);
          }
        }
      },
      { rootMargin: '-140px 0px -65% 0px', threshold: 0 }
    );

    sections.forEach(sec => this.scrollSpyObserver?.observe(sec));
  }

  private teardownScrollSpy(): void {
    if (this.scrollSpyObserver) {
      this.scrollSpyObserver.disconnect();
      this.scrollSpyObserver = null;
    }
  }

  private setMetaTags() {
    this.title.setTitle(`Menú | ${BRAND_FULL_NAME}`);

    this.meta.addTags([
      { name: 'description', content: `Explora nuestro delicioso menú de ${BRAND_FULL_NAME}. Hamburguesas, baguettes y más en San Pablo Huixtepec, Oaxaca.` },
      { property: 'og:title', content: `${BRAND_FULL_NAME} - Menú Digital` },
      { property: 'og:description', content: 'Consulta nuestros platillos, precios y ordena en línea.' },
      { property: 'og:image', content: 'https://nordikos-grill-house-frontend.vercel.app/assets/header/header-2.jpg' },
      { property: 'og:url', content: 'https://nordikos-grill-house-frontend.vercel.app/menu' },
      { name: 'twitter:card', content: 'summary_large_image' }
    ]);
  }

  retryLoad(): void {
    this.categoriesService.reload();
    this.productsService.reload();
    void this.storeConfig.load(true);
  }

  get phoneHref(): string {
    return 'tel:' + this.storeConfig.phoneDisplay().replace(/\s+/g, '');
  }

  get directionsUrl(): string {
    const coords = this.storeConfig.localCoords();
    if (coords) {
      return `https://www.google.com/maps/dir/?api=1&destination=${coords.lat},${coords.lng}`;
    }
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(this.storeConfig.storeAddress())}`;
  }

  selectCategory(id: string | number | null) {
    this.selectedCategoryId.set(id != null ? String(id) : null);
    this.spyCategoryId.set(null);
    if (isPlatformBrowser(this.platformId)) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }

  getCategoryIcon(name: string): string {
    const n = (name || '').toLowerCase();
    if (n.includes('hamburguesa')) return 'flame';
    if (n.includes('baguet') || n.includes('grill') || n.includes('sandwich')) return 'sandwich';
    if (n.includes('bebida') || n.includes('café') || n.includes('cafe')) return 'cup-soda';
    if (n.includes('combo') || n.includes('promo')) return 'sparkles';
    if (n.includes('postre')) return 'cake-slice';
    if (n.includes('snack') || n.includes('papa') || n.includes('alita')) return 'utensils';
    return 'utensils';
  }

  getProductQuantity(productId: string | number): number {
    const targetId = String(productId);
    return this.cartService.items()
      .filter(item => {
        const prodId = String(item.producto_id ?? item.product_id ?? (item as any).product?.id ?? '');
        return prodId === targetId;
      })
      .reduce((acc, item) => acc + (Number(item.cantidad) || 0), 0);
  }

  onSearch(event: Event) {
    const target = event.target as HTMLInputElement;
    this.searchQuery.set(target.value);
  }

  getProductsByCategory(categoryId: string | number): Product[] {
    return this.filteredProducts().filter(p => p.categoria_id != null && String(p.categoria_id) === String(categoryId));
  }

  addFromCard(product: Product) {
    if (product.disponible === false) {
      this.toastService.show(`"${product.nombre}" está agotado por el momento.`, 'warning');
      return;
    }
    const hasVariants =
      product.price_type === 'variants' || Boolean(product.variants && product.variants.length > 0);
    if (hasVariants) {
      const hasAvailableVariant = Boolean(product.variants?.some(v => v.disponible !== false));
      if (!hasAvailableVariant) {
        this.toastService.show(`"${product.nombre}" no tiene presentaciones disponibles.`, 'warning');
        return;
      }
      this.openProductDetail(product);
      return;
    }
    const hasVisibleModifiers = Boolean(
      product.modifiers && product.modifiers.some(m => m.visible !== false)
    );
    if (hasVisibleModifiers) {
      this.openProductDetail(product);
      return;
    }
    this.cartService.addToCart(product);
    this.triggerCartAnimation(product.id);
    this.toastService.show('Agregado al carrito', 'success', 3000, {
      label: 'Ver carrito',
      callback: () => this.isCartOpen.set(true)
    });
  }

  incrementFromCard(product: Product): void {
    const result = this.cartService.updateSimpleProductQuantity(product.id, 1);
    if (result === 'max') {
      this.toastService.show('Máximo 25 unidades por producto.', 'warning');
    } else if (result === 'missing') {
      this.addFromCard(product);
    } else {
      this.triggerCartAnimation(product.id);
    }
  }

  decrementFromCard(product: Product): void {
    const items = this.cartService.items();
    const targetId = String(product.id);
    const match = items.find(i =>
      String(i.producto_id ?? i.product_id) === targetId &&
      !i.variante_id &&
      !i.variante &&
      (!i.modificadores || i.modificadores.length === 0)
    );
    if (!match) return;
    if (match.cantidad <= 1) {
      this.handleRemoveCartItem(match.id);
    } else {
      this.cartService.updateQuantity(match.id, -1);
    }
  }

  handleCartQuantityChange(event: { id: string; delta: number }): void {
    const existing = this.cartService.items().find(i => i.cart_item_id === event.id || i.id === event.id);
    if (!existing) return;
    if (event.delta < 0 && existing.cantidad <= 1) {
      this.handleRemoveCartItem(event.id);
      return;
    }
    const res = this.cartService.updateQuantity(event.id, event.delta);
    if (res === 'max') {
      this.toastService.show('Máximo 25 unidades por producto.', 'warning');
    }
  }

  handleRemoveCartItem(itemId: string): void {
    const snapshot = this.cartService.removeFromCart(itemId);
    if (!snapshot) return;
    this.toastService.show('Producto eliminado', 'info', 5000, {
      label: 'Deshacer',
      callback: () => this.cartService.restoreItem(snapshot.item, snapshot.index)
    });
  }

  addFromModal(customization: CartCustomization) {
    this.cartService.addCustomizedProduct(customization);
    this.triggerCartAnimation(customization.product.id);
    this.toastService.show('Agregado al carrito', 'success', 3000, {
      label: 'Ver carrito',
      callback: () => this.isCartOpen.set(true)
    });
    setTimeout(() => this.closeProductDetail(), 320);
  }

  triggerCartAnimation(productId: string | number) {
    const id = String(productId);
    this.cartBumping.set(false);
    setTimeout(() => this.cartBumping.set(true), 10);
    setTimeout(() => this.cartBumping.set(false), 400);

    this.addedProducts.update(s => ({ ...s, [id]: true }));
    setTimeout(() => {
      this.addedProducts.update(s => ({ ...s, [id]: false }));
    }, 900);
  }

  openProductDetail(product: Product) {
    this.selectedProductForDetail.set(product);
  }

  closeProductDetail() {
    this.selectedProductForDetail.set(null);
  }

  toggleCart() {
    this.isCartOpen.update(v => !v);
  }

  openUserCheckout() {
    this.openCheckout();
  }

  openCheckout() {
    this.isCartOpen.set(false);
    this.isOrdersModalOpen.set(false);
    this.isCheckoutOpen.set(true);
  }

  closeCheckout() {
    this.isCheckoutOpen.set(false);
  }

  openOrdersModal() {
    this.isCartOpen.set(false);
    this.isCheckoutOpen.set(false);
    this.isOrdersModalOpen.set(true);
  }

  closeOrdersModal() {
    this.isOrdersModalOpen.set(false);
  }

  onOrderSubmitted(_event: { request_code: string }) {
    // Reactivamos CheckoutSuccessStep: limpiamos el carrito pero NO cerramos el modal aquí
    this.cartService.clearCart();
  }
}
