import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  AbstractControl,
  FormBuilder,
  ReactiveFormsModule,
  ValidationErrors,
  Validators,
} from '@angular/forms';
import { Router } from '@angular/router';
import { LucideAngularModule } from 'lucide-angular';
import { AuthService } from '@auth/data-access/auth.services';
import { ToastService } from '@core/services/toast.service';

const PASSWORD_POLICY_REGEX = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).{8,72}$/;

function passwordsMatchValidator(group: AbstractControl): ValidationErrors | null {
  const newPassword = group.get('newPassword')?.value as string | undefined;
  const confirmPassword = group.get('confirmPassword')?.value as string | undefined;
  if (!newPassword || !confirmPassword) return null;
  return newPassword === confirmPassword ? null : { passwordMismatch: true };
}

@Component({
  selector: 'app-change-password',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule, LucideAngularModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="min-h-screen bg-gradient-to-br from-zinc-950 via-zinc-900 to-black text-zinc-100 flex items-center justify-center p-4">
      <form
        [formGroup]="form"
        (ngSubmit)="submit()"
        class="w-full max-w-md bg-[#121212]/90 backdrop-blur-xl border border-white/10 p-6 sm:p-8 rounded-3xl shadow-[0_20px_60px_rgba(0,0,0,0.65)] space-y-6"
      >
        <div class="text-center space-y-2">
          <div class="w-14 h-14 rounded-2xl bg-amber-500/15 border border-amber-500/30 text-amber-400 mx-auto flex items-center justify-center">
            <lucide-icon name="key-round" class="w-7 h-7"></lucide-icon>
          </div>

          <h1 class="text-2xl font-bold tracking-tight text-white">Cambia tu contraseña inicial</h1>
          <p class="text-sm text-zinc-400">
            Hola <span class="text-zinc-200 font-medium">{{ displayName() }}</span>, por seguridad debes definir una contraseña personal nueva antes de ingresar al sistema.
          </p>
        </div>

        <div class="space-y-4">
          <div>
            <label for="new-password" class="block text-sm font-medium text-zinc-300 mb-1.5">
              Nueva contraseña
            </label>
            <div class="flex items-center gap-2 bg-zinc-800/80 border border-zinc-700 focus-within:border-amber-500 px-3.5 py-2.5 rounded-2xl transition">
              <lucide-icon name="lock" class="w-4 h-4 text-zinc-400 shrink-0"></lucide-icon>
              <input
                id="new-password"
                [type]="showPassword() ? 'text' : 'password'"
                formControlName="newPassword"
                autocomplete="new-password"
                placeholder="Mínimo 8 caracteres"
                class="w-full bg-transparent outline-none text-sm text-zinc-100 placeholder:text-zinc-500"
              />
              <button
                type="button"
                (click)="toggleShowPassword()"
                class="text-zinc-400 hover:text-zinc-200 cursor-pointer p-1"
                [attr.aria-label]="showPassword() ? 'Ocultar contraseña' : 'Ver contraseña'"
              >
                <lucide-icon [name]="showPassword() ? 'eye-off' : 'eye'" class="w-4 h-4"></lucide-icon>
              </button>
            </div>
          </div>

          <ul class="text-xs space-y-1 bg-zinc-900/70 border border-zinc-800 rounded-xl p-3 text-zinc-400">
            <li [class.text-emerald-400]="hasMinLength()">
              • Al menos 8 caracteres
            </li>
            <li [class.text-emerald-400]="hasUpperAndLower()">
              • Incluye mayúsculas y minúsculas
            </li>
            <li [class.text-emerald-400]="hasDigit()">
              • Incluye al menos un número
            </li>
          </ul>

          <div>
            <label for="confirm-password" class="block text-sm font-medium text-zinc-300 mb-1.5">
              Confirmar nueva contraseña
            </label>
            <div class="flex items-center gap-2 bg-zinc-800/80 border border-zinc-700 focus-within:border-amber-500 px-3.5 py-2.5 rounded-2xl transition">
              <lucide-icon name="shield" class="w-4 h-4 text-zinc-400 shrink-0"></lucide-icon>
              <input
                id="confirm-password"
                [type]="showConfirm() ? 'text' : 'password'"
                formControlName="confirmPassword"
                autocomplete="new-password"
                placeholder="Repite la nueva contraseña"
                class="w-full bg-transparent outline-none text-sm text-zinc-100 placeholder:text-zinc-500"
              />
              <button
                type="button"
                (click)="toggleShowConfirm()"
                class="text-zinc-400 hover:text-zinc-200 cursor-pointer p-1"
                [attr.aria-label]="showConfirm() ? 'Ocultar confirmación' : 'Ver confirmación'"
              >
                <lucide-icon [name]="showConfirm() ? 'eye-off' : 'eye'" class="w-4 h-4"></lucide-icon>
              </button>
            </div>

            @if (form.hasError('passwordMismatch') && form.get('confirmPassword')?.touched) {
              <p class="text-xs text-red-400 mt-1.5">Las contraseñas no coinciden.</p>
            }
          </div>
        </div>

        @if (errorMessage()) {
          <div class="rounded-xl bg-red-500/10 border border-red-500/30 px-3.5 py-2.5 text-xs text-red-300">
            {{ errorMessage() }}
          </div>
        }

        <div class="space-y-2.5 pt-1">
          <button
            type="submit"
            [disabled]="submitting() || form.invalid"
            class="w-full py-3 px-4 rounded-2xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 disabled:cursor-not-allowed text-zinc-950 font-semibold text-sm transition cursor-pointer flex items-center justify-center gap-2"
          >
            @if (submitting()) {
              <lucide-icon name="loader-2" class="w-4 h-4 animate-spin"></lucide-icon>
              <span>Guardando contraseña...</span>
            } @else {
              <lucide-icon name="check" class="w-4 h-4"></lucide-icon>
              <span>Guardar contraseña y continuar</span>
            }
          </button>

          <button
            type="button"
            (click)="signOut()"
            [disabled]="submitting()"
            class="w-full py-2.5 px-4 rounded-2xl bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-sm font-medium transition cursor-pointer"
          >
            Cerrar sesión
          </button>
        </div>
      </form>
    </div>
  `,
})
export default class ChangePasswordComponent {
  private readonly fb = inject(FormBuilder);
  private readonly authService = inject(AuthService);
  private readonly router = inject(Router);
  private readonly toastService = inject(ToastService);

  readonly showPassword = signal(false);
  readonly showConfirm = signal(false);
  readonly submitting = signal(false);
  readonly errorMessage = signal<string | null>(null);
  private readonly passwordDraft = signal('');

  readonly displayName = computed(() => {
    const profile = this.authService.profile();
    return profile?.nombre_completo?.trim() || profile?.email || 'compañero';
  });

  readonly hasMinLength = computed(() => this.passwordDraft().length >= 8);
  readonly hasUpperAndLower = computed(
    () => /[a-z]/.test(this.passwordDraft()) && /[A-Z]/.test(this.passwordDraft())
  );
  readonly hasDigit = computed(() => /\d/.test(this.passwordDraft()));

  readonly form = this.fb.nonNullable.group(
    {
      newPassword: ['', [Validators.required, Validators.pattern(PASSWORD_POLICY_REGEX)]],
      confirmPassword: ['', [Validators.required]],
    },
    { validators: [passwordsMatchValidator] }
  );

  constructor() {
    this.form.controls.newPassword.valueChanges
      .pipe(takeUntilDestroyed())
      .subscribe((value) => {
        this.passwordDraft.set(value);
      });
  }

  toggleShowPassword(): void {
    this.showPassword.update((visible) => !visible);
  }

  toggleShowConfirm(): void {
    this.showConfirm.update((visible) => !visible);
  }

  async submit(): Promise<void> {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }

    this.submitting.set(true);
    this.errorMessage.set(null);
    try {
      const { newPassword } = this.form.getRawValue();
      const { error } = await this.authService.updateOwnPasswordAndCompleteOnboarding(newPassword);
      if (error) {
        const lower = error.message.toLowerCase();
        const friendly = lower.includes('same password') || lower.includes('different from')
          ? 'La nueva contraseña debe ser diferente a la contraseña temporal.'
          : error.message || 'No se pudo actualizar la contraseña.';
        this.errorMessage.set(friendly);
        this.toastService.show(friendly, 'error');
        return;
      }

      this.toastService.show('Contraseña actualizada correctamente. ¡Bienvenido!', 'success');
      await this.router.navigateByUrl('/home');
    } finally {
      this.submitting.set(false);
    }
  }

  async signOut(): Promise<void> {
    await this.authService.signOut();
    await this.router.navigateByUrl('/auth/log-in');
  }
}
