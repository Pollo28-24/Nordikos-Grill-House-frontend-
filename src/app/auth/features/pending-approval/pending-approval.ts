import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { AuthService } from '@auth/data-access/auth.services';
import { ToastService } from '@core/services/toast.service';

@Component({
  selector: 'app-pending-approval',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="min-h-[100dvh] bg-[var(--color-ops-bg)] text-[var(--color-ops-text)] flex items-center justify-center px-4 py-8 pt-[calc(2rem+env(safe-area-inset-top))] pb-[calc(2rem+env(safe-area-inset-bottom))]">
      <div class="w-full max-w-md rounded-2xl bg-[var(--color-ops-surface)] border border-white/14 p-6 sm:p-8 shadow-[0_24px_64px_rgba(0,0,0,0.6)] space-y-5 text-center">
        <div class="w-12 h-12 rounded-xl bg-amber-500/12 border border-amber-500/25 text-[#FFB300] mx-auto flex items-center justify-center">
          <svg class="w-6 h-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <circle cx="12" cy="12" r="10"></circle>
            <polyline points="12 6 12 12 16 14"></polyline>
          </svg>
        </div>

        <div class="space-y-2">
          <h1 class="text-xl font-bold tracking-tight text-zinc-100">Cuenta pendiente de aprobación</h1>
          <p class="text-sm text-zinc-400 leading-relaxed">
            Tu cuenta fue registrada correctamente, pero un administrador de Nórdicos Grill House debe activarla y asignarte un rol operativo antes de acceder al sistema.
          </p>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
          <button
            type="button"
            (click)="checkStatus()"
            [disabled]="checking()"
            class="ops-btn-primary px-4 text-sm"
          >
            {{ checking() ? 'Verificando...' : 'Verificar estado' }}
          </button>

          <button
            type="button"
            (click)="signOut()"
            class="ops-btn-secondary px-4 text-sm"
          >
            Cerrar sesión
          </button>
        </div>
      </div>
    </div>
  `,
})
export default class PendingApprovalComponent {
  private readonly authService = inject(AuthService);
  private readonly router = inject(Router);
  private readonly toastService = inject(ToastService);

  readonly checking = signal(false);

  async checkStatus() {
    this.checking.set(true);
    try {
      await this.authService.refreshProfile();
      if (this.authService.isCustomer()) {
        this.toastService.show('Tu cuenta de cliente ya está activa.', 'success');
        await this.router.navigateByUrl('/menu');
      } else if (this.authService.isActiveStaff()) {
        this.toastService.show('¡Tu cuenta ya está activa!', 'success');
        await this.router.navigateByUrl('/home');
      } else {
        this.toastService.show('Tu cuenta aún espera aprobación del administrador.', 'warning');
      }
    } finally {
      this.checking.set(false);
    }
  }

  async signOut() {
    await this.authService.signOut();
    await this.router.navigateByUrl('/auth/log-in');
  }
}
