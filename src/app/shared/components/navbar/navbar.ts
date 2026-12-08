import { ChangeDetectionStrategy, Component, computed, inject, signal, PLATFORM_ID } from '@angular/core';
import { CommonModule, isPlatformBrowser } from '@angular/common';
import { NavigationEnd, Router, RouterLink, RouterLinkActive } from '@angular/router';
import { LucideAngularModule } from 'lucide-angular';
import { AuthService, USER_ROLE_LABELS } from '@auth/data-access/auth.services';
import { ToastService } from '@core/services/toast.service';
import { OrdersRequestsService } from '@core/services/orders-requests.service';
import { CashRegisterService } from '@core/services/cash-register.service';
import { filter } from 'rxjs';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';

@Component({
  selector: 'app-navbar',
  imports: [CommonModule, LucideAngularModule, RouterLink, RouterLinkActive],
  templateUrl: './navbar.html',
  styles: `
    :host {
      display: block;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Navbar {
  private authService = inject(AuthService);
  private router = inject(Router);
  private toastService = inject(ToastService);
  public requestsService = inject(OrdersRequestsService);
  public cashRegisterService = inject(CashRegisterService);
  private platformId = inject(PLATFORM_ID);

  user = this.authService.user;
  profile = this.authService.profile;
  isAuthenticated = computed(() => !!this.user());
  isActiveStaff = this.authService.isActiveStaff;
  isAdmin = this.authService.isAdmin;
  isAdminOrManager = this.authService.isAdminOrManager;
  isPosStaff = this.authService.isPosStaff;
  hasOpenCashShift = this.cashRegisterService.hasOpenShift;
  staffDisplayName = computed(() => {
    return this.profile()?.nombre_completo?.trim() || 'Mi Perfil';
  });
  staffRoleLabel = computed(() => {
    const role = this.profile()?.rol;
    return role ? (USER_ROLE_LABELS[role] ?? role) : '';
  });
  menuOpen = signal(false);

  constructor() {
    this.router.events
      .pipe(
        filter((event) => event instanceof NavigationEnd),
        takeUntilDestroyed()
      )
      .subscribe(() => {
        this.menuOpen.set(false);
      });

    if (
      isPlatformBrowser(this.platformId) &&
      this.authService.isPosStaff() &&
      !this.authService.mustChangePassword()
    ) {
      this.requestsService.loadRequests('pending');
      this.requestsService.subscribeRealtime();
      void this.cashRegisterService.ensureLoaded();
    }
  }

  toggleMenu() {
    this.menuOpen.update(v => !v);
  }

  async logOut() {
    try {
      const { error } = await this.authService.signOut();
      if (error) throw error;

      this.cashRegisterService.resetSessionState();
      this.toastService.show('Sesión cerrada correctamente', 'success');
      this.router.navigateByUrl('/auth/log-in');
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Error al cerrar sesión';
      this.toastService.show(msg, 'error');
    } finally {
      this.menuOpen.set(false);
    }
  }
}