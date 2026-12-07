import { Component, computed, input, output, inject, OnInit, OnDestroy } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { LucideAngularModule } from 'lucide-angular';
import { CartItem } from '@core/services/public-cart.service';
import { CurrencyMxnPipe } from '@shared/pipes/currency-mxn.pipe';
import { ClientOrdersService } from '@core/services/client-orders.service';
import { AuthService } from '@auth/data-access/auth.services';
import { CustomerAccountService } from '@core/services/customer-account.service';
import { OverlayLockService } from '@core/services/overlay-lock.service';

@Component({
  selector: 'app-public-cart',
  standalone: true,
  imports: [CommonModule, FormsModule, LucideAngularModule, CurrencyMxnPipe],
  templateUrl: './public-cart.html',
  styles: [`
    .cart-backdrop {
      background-color: rgba(0, 0, 0, 0.5);
      backdrop-filter: blur(4px);
    }
  `]
})
export class PublicCart implements OnInit, OnDestroy {
  readonly clientOrdersService = inject(ClientOrdersService);
  private readonly authService = inject(AuthService);
  private readonly customerAccountService = inject(CustomerAccountService);
  private overlayLock = inject(OverlayLockService);

  readonly displayedOrdersCount = computed(() =>
    this.authService.isCustomer()
      ? this.customerAccountService.ordersCount()
      : this.clientOrdersService.ordersCount()
  );
  readonly hasDisplayedOrders = computed(() => this.displayedOrdersCount() > 0);

  items     = input<CartItem[]>([]);
  total     = input<number>(0);

  close          = output<void>();
  quantityChange = output<{ id: string; delta: number }>();
  remove         = output<string>();
  clear          = output<void>();
  checkout       = output<void>();
  notaChange     = output<{ id: string; nota: string }>();
  viewOrders     = output<void>();

  ngOnInit(): void {
    this.overlayLock.lock();
  }

  ngOnDestroy(): void {
    this.overlayLock.unlock();
  }
}
