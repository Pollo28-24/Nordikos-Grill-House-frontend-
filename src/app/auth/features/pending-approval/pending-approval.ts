import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { AuthService } from '@auth/data-access/auth.services';
import { ToastService } from '@core/services/toast.service';

@Component({
  selector: 'app-pending-approval',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="min-h-screen bg-zinc-950 text-zinc-100 flex items-center justify-center p-4">
      <div class="w-full max-w-md rounded-2xl bg-zinc-900 border border-zinc-800 p-6 sm:p-8 shadow-2xl space-y-5 text-center">
        <div class="w-12 h-12 rounded-full bg-amber-500/15 border border-amber-500/30 text-amber-400 mx-auto flex items-center justify-center text-xl font-bold">
          !
        </div>

        <div class="space-y-2">
          <h1 class="text-xl font-bold text-white">Cuenta pendiente de aprobación</h1>
          <p class="text-sm text-zinc-400">
            Tu cuenta fue registrada correctamente, pero un administrador de Nórdicos Grill House debe activarla y asignarte un rol operativo antes de acceder al sistema.
          </p>
        </div>

        <div class="flex flex-col sm:flex-row gap-3 pt-2">
          <button
            type="button"
            (click)="checkStatus()"
            [disabled]="checking()"
            class="flex-1 px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-zinc-950 font-semibold text-sm transition cursor-pointer"
          >
            {{ checking() ? 'Verificando...' : 'Verificar estado' }}
          </button>

          <button
            type="button"
            (click)="signOut()"
            class="flex-1 px-4 py-2.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-200 font-medium text-sm transition cursor-pointer"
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
