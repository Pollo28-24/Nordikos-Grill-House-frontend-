import { ChangeDetectionStrategy, Component, OnInit, PLATFORM_ID, computed, inject } from '@angular/core';
import { CommonModule, isPlatformBrowser } from '@angular/common';
import { RouterLink } from '@angular/router';
import { LucideAngularModule } from 'lucide-angular';
import { Navbar } from '@shared/components/navbar/navbar';
import { ToastService } from '@core/services/toast.service';
import { CashRegisterService } from '@core/services/cash-register.service';
import { OrdersRequestsService } from '@core/services/orders-requests.service';
import { AuthService, USER_ROLE_LABELS } from '@auth/data-access/auth.services';

@Component({
  selector: 'app-home',
  imports: [LucideAngularModule, Navbar, CommonModule, RouterLink],
  templateUrl: './home.html',
  styles: `
    :host {
      display: block;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Home implements OnInit {
  private toastService = inject(ToastService);
  private authService = inject(AuthService);
  private platformId = inject(PLATFORM_ID);
  readonly cashRegisterService = inject(CashRegisterService);
  readonly requestsService = inject(OrdersRequestsService);

  readonly isPosStaff = this.authService.isPosStaff;
  readonly isActiveStaff = this.authService.isActiveStaff;
  readonly isKitchenStaff = this.authService.isKitchenStaff;
  readonly isDeliveryStaff = this.authService.isDeliveryStaff;
  readonly isAdminOrManager = this.authService.isAdminOrManager;
  readonly activeShift = this.cashRegisterService.activeShift;
  readonly hasOpenCashShift = this.cashRegisterService.hasOpenShift;
  readonly pendingRequestsCount = this.requestsService.pendingCount;

  readonly staffName = computed(() => {
    const full = this.authService.profile()?.nombre_completo?.trim();
    if (!full) return 'Equipo Nórdicos';
    return full.split(/\s+/)[0];
  });

  readonly roleLabel = computed(() => {
    const role = this.authService.profile()?.rol;
    return role ? (USER_ROLE_LABELS[role] ?? role) : 'Personal';
  });

  menuUrl = 'https://nordikos-grill-house-frontend.vercel.app/menu';

  ngOnInit(): void {
    if (isPlatformBrowser(this.platformId) && this.isPosStaff()) {
      void this.cashRegisterService.ensureLoaded();
    }
  }

  copyLink() {
    if (!isPlatformBrowser(this.platformId)) return;
    navigator.clipboard.writeText(this.menuUrl).then(() => {
      this.toastService.show('¡Enlace copiado al portapapeles!', 'success');
    }).catch(() => {
      this.toastService.show('Error al copiar el enlace', 'error');
    });
  }

  shareWhatsApp() {
    if (!isPlatformBrowser(this.platformId)) return;
    const message = `¡Echa un vistazo al menú de Nórdicos Grill House! ${this.menuUrl}`;
    const whatsappUrl = `https://wa.me/?text=${encodeURIComponent(message)}`;
    window.open(whatsappUrl, '_blank');
  }
}
