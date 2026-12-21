import {
  Component,
  computed,
  input,
  output,
  inject,
  signal,
  OnInit,
  OnDestroy,
  HostListener,
  ElementRef,
  ViewChild,
  PLATFORM_ID
} from '@angular/core';
import { CommonModule, isPlatformBrowser } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { LucideAngularModule } from 'lucide-angular';
import { CartItem, PUBLIC_CART_MAX_ITEM_QTY, PUBLIC_CART_MAX_NOTE_LEN } from '@core/services/public-cart.service';
import { CurrencyMxnPipe } from '@shared/pipes/currency-mxn.pipe';
import { ClientOrdersService } from '@core/services/client-orders.service';
import { AuthService } from '@auth/data-access/auth.services';
import { CustomerAccountService } from '@core/services/customer-account.service';
import { OverlayLockService } from '@core/services/overlay-lock.service';
import { ConfirmService } from '@core/services/confirm.service';
import { Product } from '@core/models/product.model';
import { formatCartDeliveryFeeShort } from '@core/utils/delivery-fee.utils';

@Component({
  selector: 'app-public-cart',
  standalone: true,
  imports: [CommonModule, FormsModule, LucideAngularModule, CurrencyMxnPipe],
  templateUrl: './public-cart.html',
  styles: [`
    .cart-backdrop {
      background-color: rgba(0, 0, 0, 0.72);
      backdrop-filter: blur(6px);
      -webkit-backdrop-filter: blur(6px);
    }
  `]
})
export class PublicCart implements OnInit, OnDestroy {
  private readonly platformId = inject(PLATFORM_ID);
  readonly clientOrdersService = inject(ClientOrdersService);
  private readonly authService = inject(AuthService);
  private readonly customerAccountService = inject(CustomerAccountService);
  private readonly overlayLock = inject(OverlayLockService);
  private readonly confirmService = inject(ConfirmService);

  @ViewChild('drawerPanel') drawerPanel?: ElementRef<HTMLElement>;

  readonly maxQty = PUBLIC_CART_MAX_ITEM_QTY;
  readonly maxNoteLen = PUBLIC_CART_MAX_NOTE_LEN;

  readonly displayedOrdersCount = computed(() =>
    this.authService.isCustomer()
      ? this.customerAccountService.ordersCount()
      : this.clientOrdersService.ordersCount()
  );
  readonly hasDisplayedOrders = computed(() => this.displayedOrdersCount() > 0);
  readonly totalUnits = computed(() =>
    this.items().reduce((acc, item) => acc + (Number(item.cantidad) || 0), 0)
  );

  mode = input<'drawer' | 'sidebar'>('drawer');
  items = input<CartItem[]>([]);
  total = input<number>(0);
  suggestions = input<Product[]>([]);
  deliveryNotice = input<string>(formatCartDeliveryFeeShort(null));
  checkoutDisabled = input<boolean>(false);
  checkoutDisabledReason = input<string | null>(null);

  readonly expandedNotes = signal<Record<string, boolean>>({});

  close = output<void>();
  quantityChange = output<{ id: string; delta: number }>();
  remove = output<string>();
  clear = output<void>();
  checkout = output<void>();
  notaChange = output<{ id: string; nota: string }>();
  viewOrders = output<void>();
  addSuggestion = output<Product>();

  private previousFocus: HTMLElement | null = null;

  ngOnInit(): void {
    if (this.mode() === 'drawer') {
      this.overlayLock.lock();
      if (isPlatformBrowser(this.platformId)) {
        this.previousFocus = document.activeElement as HTMLElement | null;
        setTimeout(() => this.drawerPanel?.nativeElement?.focus(), 20);
      }
    }
  }

  ngOnDestroy(): void {
    if (this.mode() === 'drawer') {
      this.overlayLock.unlock();
      if (this.previousFocus && typeof this.previousFocus.focus === 'function') {
        const prev = this.previousFocus;
        setTimeout(() => prev.focus(), 0);
      }
    }
  }

  @HostListener('document:keydown.escape')
  onEsc(): void {
    if (this.mode() === 'drawer' && !this.confirmService.state()) {
      this.close.emit();
    }
  }

  onKeydown(event: KeyboardEvent): void {
    if (this.mode() !== 'drawer' || event.key !== 'Tab') return;
    const panel = this.drawerPanel?.nativeElement;
    if (!panel) return;
    const focusables = Array.from(
      panel.querySelectorAll<HTMLElement>(
        'button:not([disabled]), [href], input:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
      )
    );
    if (focusables.length === 0) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (event.shiftKey && (document.activeElement === first || document.activeElement === panel)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  requestClear(): void {
    this.confirmService.open({
      title: '¿Vaciar tu carrito?',
      message: 'Se quitarán todos los productos que agregaste a tu pedido.',
      confirmText: 'Vaciar',
      cancelText: 'Cancelar',
      isDanger: true,
      onConfirm: () => this.clear.emit()
    });
  }

  onNoteInput(itemId: string, value: string): void {
    const clean = (value ?? '').slice(0, this.maxNoteLen);
    this.notaChange.emit({ id: itemId, nota: clean });
  }

  isNoteExpanded(itemId: string): boolean {
    return Boolean(this.expandedNotes()[itemId]);
  }

  toggleNote(itemId: string): void {
    this.expandedNotes.update(prev => ({ ...prev, [itemId]: !prev[itemId] }));
  }

  autoResize(event: Event): void {
    const el = event.target as HTMLTextAreaElement;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 112)}px`;
  }

  getLineSubtotal(item: CartItem): number {
    const unit = Number(item.precio_total_unitario ?? item.precio_unitario ?? item.precio ?? 0);
    return unit * Number(item.cantidad || 1);
  }

  getUnitPrice(item: CartItem): number {
    return Number(item.precio_total_unitario ?? item.precio_unitario ?? item.precio ?? 0);
  }

  getSuggestionImage(product: Product): string {
    const first = product.images?.find(img => typeof img?.url === 'string' && img.url.trim().length > 0)?.url;
    return (first || product.imagen_url || '').trim();
  }

  getSuggestionPrice(product: Product): number {
    return Math.max(0, Number(product.precio || 0) - Number(product.descuento || 0));
  }
}
