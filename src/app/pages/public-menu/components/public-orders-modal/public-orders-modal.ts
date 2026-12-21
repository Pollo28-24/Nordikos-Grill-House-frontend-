import { Component, ChangeDetectionStrategy, inject, input, output, effect, DestroyRef, computed, signal, HostListener, PLATFORM_ID } from '@angular/core';
import { CommonModule, isPlatformBrowser } from '@angular/common';
import { RouterLink } from '@angular/router';
import { LucideAngularModule } from 'lucide-angular';
import { CurrencyMxnPipe } from '@shared/pipes/currency-mxn.pipe';
import { ClientOrdersService } from '@core/services/client-orders.service';
import { AuthService } from '@auth/data-access/auth.services';
import { CustomerAccountService } from '@core/services/customer-account.service';
import { ToastService } from '@core/services/toast.service';
import { ClientSubmittedOrder, OrderRequestLocation } from '@core/models/order.model';
import { getGoogleMapsUrl } from '@core/utils/order-location.utils';
import { OverlayLockService } from '@core/services/overlay-lock.service';
import { StoreConfigService } from '@core/services/store-config.service';
import { formatClabeBlocks, stripClabeSpaces } from '@core/utils/clabe.utils';

@Component({
  selector: 'app-public-orders-modal',
  standalone: true,
  imports: [CommonModule, RouterLink, LucideAngularModule, CurrencyMxnPipe],
  templateUrl: './public-orders-modal.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PublicOrdersModal {
  readonly clientOrdersService = inject(ClientOrdersService);
  private readonly platformId = inject(PLATFORM_ID);
  private readonly authService = inject(AuthService);
  private readonly customerAccountService = inject(CustomerAccountService);
  private readonly toastService = inject(ToastService);
  private overlayLock = inject(OverlayLockService);
  readonly storeConfig = inject(StoreConfigService);
  private destroyRef = inject(DestroyRef);
  private isLockedBySelf = false;

  readonly isCustomer = this.authService.isCustomer;
  readonly reorderingCode = signal<string | null>(null);
  readonly expandedTransferCodes = signal<Record<string, boolean>>({});
  readonly displayedOrders = computed<ClientSubmittedOrder[]>(() =>
    this.authService.isCustomer()
      ? this.customerAccountService.asClientSubmittedOrders()
      : this.clientOrdersService.orders()
  );
  readonly displayedOrdersCount = computed(() => this.displayedOrders().length);

  isOpen = input<boolean>(false);
  close = output<void>();

  constructor() {
    effect(() => {
      const open = this.isOpen();
      if (open && !this.isLockedBySelf) {
        this.overlayLock.lock();
        this.isLockedBySelf = true;
      } else if (!open && this.isLockedBySelf) {
        this.overlayLock.unlock();
        this.isLockedBySelf = false;
      }
    });

    this.destroyRef.onDestroy(() => {
      if (this.isLockedBySelf) {
        this.overlayLock.unlock();
        this.isLockedBySelf = false;
      }
    });
  }

  @HostListener('document:keydown.escape')
  onEsc() {
    if (this.isOpen()) {
      this.onClose();
    }
  }

  onClose() {
    this.close.emit();
  }

  getRelativeTime(isoDate: string): string {
    try {
      const created = new Date(isoDate).getTime();
      const now = new Date().getTime();
      const diffMs = now - created;
      const diffMins = Math.floor(diffMs / 60000);

      if (diffMins < 1) return 'Hace un momento';
      if (diffMins === 1) return 'Hace 1 min';
      if (diffMins < 60) return `Hace ${diffMins} min`;

      const diffHours = Math.floor(diffMins / 60);
      if (diffHours === 1) return 'Hace 1 hora';
      if (diffHours < 24) return `Hace ${diffHours} h`;

      const diffDays = Math.floor(diffHours / 24);
      return `Hace ${diffDays} d`;
    } catch {
      return '';
    }
  }

  getMapsUrl(location?: OrderRequestLocation | null, address?: string | null): string | null {
    return getGoogleMapsUrl(location, address);
  }

  getWhatsAppShareUrl(order: ClientSubmittedOrder): string {
    return this.clientOrdersService.getWhatsAppShareUrl(order, this.storeConfig.whatsappNumber());
  }

  getTransferReceiptUrl(order: ClientSubmittedOrder): string {
    return this.clientOrdersService.getTransferReceiptWhatsAppUrl(order, this.storeConfig.whatsappNumber());
  }

  isTransferPending(order: ClientSubmittedOrder): boolean {
    const method = (order.metodo_pago || '').toLowerCase();
    const isTransfer = method.includes('transferencia') || method.includes('spei') || method === 'transfer';
    return isTransfer && order.pago_estado !== 'confirmado';
  }

  isTransferExpanded(requestCode: string): boolean {
    return Boolean(this.expandedTransferCodes()[requestCode]);
  }

  toggleTransferData(requestCode: string): void {
    this.expandedTransferCodes.update(prev => ({ ...prev, [requestCode]: !prev[requestCode] }));
  }

  formattedClabe(): string {
    return formatClabeBlocks(this.storeConfig.paymentConfig()?.transferencia_clabe);
  }

  rawClabe(): string {
    return stripClabeSpaces(this.storeConfig.paymentConfig()?.transferencia_clabe);
  }

  copyValue(value: string | null | undefined, message: string): void {
    if (!isPlatformBrowser(this.platformId) || !value) return;
    navigator.clipboard?.writeText(value).then(() => {
      this.toastService.show(message, 'success');
    }).catch(() => {
      this.toastService.show('No se pudo copiar.', 'error');
    });
  }

  async reorder(requestCode: string): Promise<void> {
    if (!this.authService.isCustomer()) return;
    const match = this.customerAccountService
      .unifiedOrders()
      .find((o) => o.request_code === requestCode);
    if (!match) return;

    this.reorderingCode.set(requestCode);
    try {
      const { addedCount, skippedItems } = await this.customerAccountService.reorderToCart(match);
      if (addedCount === 0) {
        this.toastService.show(
          'Los platillos de ese pedido ya no están disponibles hoy.',
          'warning'
        );
        return;
      }
      if (skippedItems.length > 0) {
        this.toastService.show(
          `Agregamos ${addedCount} productos. No disponibles hoy: ${skippedItems.join(', ')}.`,
          'warning',
          5000
        );
      } else {
        this.toastService.show('Pedido agregado al carrito.', 'success');
      }
      this.close.emit();
    } finally {
      this.reorderingCode.set(null);
    }
  }
}
