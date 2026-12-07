import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  PLATFORM_ID,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { CommonModule, isPlatformBrowser } from '@angular/common';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { LucideAngularModule } from 'lucide-angular';
import { AuthService, USER_ROLE_LABELS } from '@auth/data-access/auth.services';
import {
  PASSWORD_POLICY_REGEX,
  evaluatePasswordPolicy,
  mapPasswordUpdateError,
  passwordsMatchValidator,
} from '@auth/utils/password-policy';
import { ToastService } from '@core/services/toast.service';
import { Navbar } from '@shared/components/navbar/navbar';
import {
  TurnstileStatus,
  TurnstileWidgetComponent,
} from '@shared/components/turnstile-widget/turnstile-widget';

@Component({
  selector: 'app-staff-profile',
  standalone: true,
  imports: [
    CommonModule,
    ReactiveFormsModule,
    LucideAngularModule,
    RouterLink,
    Navbar,
    TurnstileWidgetComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="min-h-screen bg-zinc-950 text-zinc-100">
      <app-navbar />

      <main class="max-w-4xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
        <!-- Header -->
        <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div class="flex items-center gap-3">
            <div class="w-11 h-11 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-400 flex items-center justify-center shrink-0">
              <lucide-icon name="user" class="w-5 h-5"></lucide-icon>
            </div>
            <div>
              <h1 class="text-2xl font-bold text-white tracking-tight">Mi Perfil y Seguridad</h1>
              <p class="text-sm text-zinc-400">
                Consulta tus datos de acceso interno y actualiza tu contraseña personal.
              </p>
            </div>
          </div>

          <a
            routerLink="/home"
            class="px-3.5 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-300 text-sm font-medium transition inline-flex items-center gap-2 self-start sm:self-auto"
          >
            <lucide-icon name="arrow-left" class="w-4 h-4"></lucide-icon>
            <span>Volver al inicio</span>
          </a>
        </div>

        <div class="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <!-- Información de cuenta -->
          <section class="lg:col-span-5 bg-zinc-900/70 border border-zinc-800 rounded-2xl p-5 sm:p-6 space-y-5">
            <div class="flex items-center gap-3.5">
              <div class="w-12 h-12 rounded-2xl bg-amber-500 text-zinc-950 font-black text-base flex items-center justify-center shrink-0">
                {{ initials() }}
              </div>
              <div class="min-w-0">
                <h2 class="text-lg font-bold text-white truncate">{{ displayName() }}</h2>
                <div class="flex flex-wrap items-center gap-2 mt-1">
                  <span class="px-2.5 py-0.5 rounded-full bg-amber-500/15 border border-amber-500/30 text-amber-300 text-xs font-semibold">
                    {{ roleLabel() }}
                  </span>
                  <span class="px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-[11px] font-medium">
                    Acceso activo
                  </span>
                </div>
              </div>
            </div>

            <div class="space-y-3 pt-2 border-t border-zinc-800">
              <div class="flex items-start gap-3">
                <lucide-icon name="mail" class="w-4 h-4 text-zinc-400 mt-0.5 shrink-0"></lucide-icon>
                <div class="min-w-0">
                  <p class="text-[11px] uppercase tracking-wider text-zinc-500 font-semibold">Correo de acceso</p>
                  <p class="text-sm text-zinc-200 break-all">{{ displayEmail() || 'No disponible' }}</p>
                </div>
              </div>

              <div class="flex items-start gap-3">
                <lucide-icon name="phone" class="w-4 h-4 text-zinc-400 mt-0.5 shrink-0"></lucide-icon>
                <div class="min-w-0">
                  <p class="text-[11px] uppercase tracking-wider text-zinc-500 font-semibold">Teléfono</p>
                  <p class="text-sm text-zinc-200">{{ displayPhone() }}</p>
                </div>
              </div>
            </div>

            <div class="rounded-xl bg-zinc-950/70 border border-zinc-800 p-3.5 text-xs text-zinc-400 flex items-start gap-2.5">
              <lucide-icon name="info" class="w-4 h-4 text-amber-400 shrink-0 mt-0.5"></lucide-icon>
              <p class="leading-relaxed">
                Tu rol y nombre de personal son administrados por gerencia. Si olvidaste tu clave antes de entrar al sistema, usa <strong class="text-zinc-200">Recuperar contraseña</strong> con código OTP desde la pantalla de inicio de sesión.
              </p>
            </div>
          </section>

          <!-- Formulario de cambio de contraseña -->
          <section class="lg:col-span-7 bg-zinc-900/70 border border-zinc-800 rounded-2xl p-5 sm:p-6 space-y-5">
            <div class="flex items-start gap-3">
              <div class="w-9 h-9 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-400 flex items-center justify-center shrink-0">
                <lucide-icon name="key-round" class="w-4 h-4"></lucide-icon>
              </div>
              <div>
                <h2 class="text-base font-bold text-white">Cambiar mi contraseña</h2>
                <p class="text-xs text-zinc-400 mt-0.5">
                  Confirma tu contraseña actual y define una nueva clave segura para tu cuenta.
                </p>
              </div>
            </div>

            @if (errorMessage()) {
              <div class="rounded-xl bg-red-500/10 border border-red-500/30 px-4 py-3 text-xs text-red-300">
                {{ errorMessage() }}
              </div>
            }

            <form [formGroup]="passwordForm" (ngSubmit)="submitPasswordChange()" class="space-y-4">
              <div>
                <label for="staff-current-pass" class="block text-xs font-semibold text-zinc-300 mb-1.5">
                  Contraseña actual
                </label>
                <div class="flex items-center gap-2 bg-zinc-950/80 border border-zinc-700/80 focus-within:border-amber-500 px-3.5 py-2.5 rounded-xl transition">
                  <lucide-icon name="lock" class="w-4 h-4 text-zinc-400 shrink-0"></lucide-icon>
                  <input
                    id="staff-current-pass"
                    [type]="showCurrent() ? 'text' : 'password'"
                    formControlName="currentPassword"
                    autocomplete="current-password"
                    placeholder="Ingresa tu contraseña actual"
                    [readonly]="needsReauthOtp()"
                    class="w-full bg-transparent outline-none text-sm text-zinc-100 read-only:opacity-60"
                  />
                  <button
                    type="button"
                    (click)="showCurrent.set(!showCurrent())"
                    class="text-zinc-400 hover:text-zinc-200 cursor-pointer p-1"
                  >
                    <lucide-icon [name]="showCurrent() ? 'eye-off' : 'eye'" class="w-4 h-4"></lucide-icon>
                  </button>
                </div>
                @if (passwordForm.controls.currentPassword.touched && passwordForm.controls.currentPassword.invalid) {
                  <p class="text-xs text-red-400 mt-1">Ingresa tu contraseña actual.</p>
                }
              </div>

              <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label for="staff-new-pass" class="block text-xs font-semibold text-zinc-300 mb-1.5">
                    Nueva contraseña
                  </label>
                  <div class="flex items-center gap-2 bg-zinc-950/80 border border-zinc-700/80 focus-within:border-amber-500 px-3.5 py-2.5 rounded-xl transition">
                    <lucide-icon name="lock" class="w-4 h-4 text-zinc-400 shrink-0"></lucide-icon>
                    <input
                      id="staff-new-pass"
                      [type]="showNew() ? 'text' : 'password'"
                      formControlName="newPassword"
                      autocomplete="new-password"
                      placeholder="Mínimo 8 caracteres"
                      [readonly]="needsReauthOtp()"
                      class="w-full bg-transparent outline-none text-sm text-zinc-100 read-only:opacity-60"
                    />
                    <button
                      type="button"
                      (click)="showNew.set(!showNew())"
                      class="text-zinc-400 hover:text-zinc-200 cursor-pointer p-1"
                    >
                      <lucide-icon [name]="showNew() ? 'eye-off' : 'eye'" class="w-4 h-4"></lucide-icon>
                    </button>
                  </div>
                </div>

                <div>
                  <label for="staff-confirm-pass" class="block text-xs font-semibold text-zinc-300 mb-1.5">
                    Confirmar nueva contraseña
                  </label>
                  <div class="flex items-center gap-2 bg-zinc-950/80 border border-zinc-700/80 focus-within:border-amber-500 px-3.5 py-2.5 rounded-xl transition">
                    <lucide-icon name="shield" class="w-4 h-4 text-zinc-400 shrink-0"></lucide-icon>
                    <input
                      id="staff-confirm-pass"
                      [type]="showConfirm() ? 'text' : 'password'"
                      formControlName="confirmPassword"
                      autocomplete="new-password"
                      placeholder="Repite la nueva contraseña"
                      [readonly]="needsReauthOtp()"
                      class="w-full bg-transparent outline-none text-sm text-zinc-100 read-only:opacity-60"
                    />
                    <button
                      type="button"
                      (click)="showConfirm.set(!showConfirm())"
                      class="text-zinc-400 hover:text-zinc-200 cursor-pointer p-1"
                    >
                      <lucide-icon [name]="showConfirm() ? 'eye-off' : 'eye'" class="w-4 h-4"></lucide-icon>
                    </button>
                  </div>
                  @if (passwordForm.hasError('passwordMismatch') && passwordForm.controls.confirmPassword.touched) {
                    <p class="text-xs text-red-400 mt-1">Las contraseñas no coinciden.</p>
                  }
                </div>
              </div>

              <ul class="text-xs space-y-1 bg-zinc-950/70 border border-zinc-800 rounded-xl p-3 text-zinc-400">
                <li [class.text-emerald-400]="policy().hasMinLength">• Al menos 8 caracteres</li>
                <li [class.text-emerald-400]="policy().hasUpperAndLower">• Mayúsculas y minúsculas</li>
                <li [class.text-emerald-400]="policy().hasDigit">• Al menos un número</li>
              </ul>

              @if (!needsReauthOtp()) {
                <app-turnstile-widget
                  theme="dark"
                  (tokenChange)="captchaToken.set($event)"
                  (statusChange)="captchaStatus.set($event)"
                ></app-turnstile-widget>
              } @else {
                <div class="rounded-xl bg-amber-500/10 border border-amber-500/30 p-4 space-y-3">
                  <div class="flex items-start gap-2.5">
                    <lucide-icon name="shield-check" class="w-4 h-4 text-amber-400 shrink-0 mt-0.5"></lucide-icon>
                    <p class="text-xs text-amber-200 leading-relaxed">
                      Para confirmar el cambio, ingresa el código de 6 dígitos enviado a <strong>{{ displayEmail() }}</strong>.
                    </p>
                  </div>

                  <div class="flex flex-wrap items-center gap-3">
                    <input
                      id="staff-otp-nonce"
                      type="text"
                      inputmode="numeric"
                      autocomplete="one-time-code"
                      maxlength="6"
                      [value]="otpNonce()"
                      (input)="onOtpInput($event)"
                      placeholder="000000"
                      class="w-44 px-4 py-2.5 rounded-xl bg-zinc-950 border border-amber-500/40 text-center font-mono text-base tracking-[0.35em] text-white outline-none focus:border-amber-400"
                    />

                    <button
                      type="button"
                      (click)="resendReauthCode()"
                      [disabled]="busy() || cooldownSeconds() > 0"
                      class="px-3.5 py-2 rounded-xl border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 text-xs font-semibold text-zinc-200 disabled:opacity-50 cursor-pointer"
                    >
                      {{ cooldownSeconds() > 0 ? 'Reenviar en ' + cooldownSeconds() + 's' : 'Reenviar código' }}
                    </button>

                    <button
                      type="button"
                      (click)="cancelReauthOtp()"
                      [disabled]="busy()"
                      class="px-3 py-2 text-xs text-zinc-400 hover:text-white underline cursor-pointer"
                    >
                      Cancelar
                    </button>
                  </div>
                </div>
              }

              <div class="flex justify-end pt-1">
                <button
                  type="submit"
                  [disabled]="passwordForm.invalid || busy() || (needsReauthOtp() && otpNonce().length !== 6)"
                  class="px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:bg-zinc-800 disabled:text-zinc-500 text-zinc-950 text-sm font-bold transition inline-flex items-center gap-2 cursor-pointer"
                >
                  @if (busy()) {
                    <lucide-icon name="loader-2" class="w-4 h-4 animate-spin"></lucide-icon>
                    <span>Actualizando...</span>
                  } @else {
                    <lucide-icon name="check" class="w-4 h-4"></lucide-icon>
                    <span>{{ needsReauthOtp() ? 'Confirmar y actualizar contraseña' : 'Actualizar contraseña' }}</span>
                  }
                </button>
              </div>
            </form>
          </section>
        </div>
      </main>
    </div>
  `,
})
export default class StaffProfilePage {
  private readonly fb = inject(FormBuilder);
  private readonly authService = inject(AuthService);
  private readonly toastService = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly platformId = inject(PLATFORM_ID);

  private readonly turnstileWidget = viewChild(TurnstileWidgetComponent);

  readonly busy = signal(false);
  readonly errorMessage = signal<string | null>(null);
  readonly showCurrent = signal(false);
  readonly showNew = signal(false);
  readonly showConfirm = signal(false);
  readonly captchaToken = signal<string | null>(null);
  readonly captchaStatus = signal<TurnstileStatus>('loading');
  readonly needsReauthOtp = signal(false);
  readonly otpNonce = signal('');
  readonly cooldownSeconds = signal(0);
  private readonly passwordDraft = signal('');
  private timerId: ReturnType<typeof setInterval> | null = null;

  readonly passwordForm = this.fb.nonNullable.group(
    {
      currentPassword: ['', [Validators.required]],
      newPassword: ['', [Validators.required, Validators.pattern(PASSWORD_POLICY_REGEX)]],
      confirmPassword: ['', [Validators.required]],
    },
    { validators: [passwordsMatchValidator] }
  );

  readonly displayName = computed(() => {
    return this.authService.profile()?.nombre_completo?.trim() || 'Colaborador Nórdikos';
  });

  readonly displayEmail = computed(() => {
    return this.authService.profile()?.email || this.authService.user()?.email || '';
  });

  readonly displayPhone = computed(() => {
    return this.authService.profile()?.telefono?.trim() || 'No registrado';
  });

  readonly roleLabel = computed(() => {
    const role = this.authService.profile()?.rol;
    return role ? (USER_ROLE_LABELS[role] ?? role) : 'Personal';
  });

  readonly initials = computed(() => {
    const parts = this.displayName().split(/\s+/).filter(Boolean);
    if (parts.length === 0) return 'NK';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[1][0]).toUpperCase();
  });

  readonly policy = computed(() => evaluatePasswordPolicy(this.passwordDraft()));

  constructor() {
    this.passwordForm.controls.newPassword.valueChanges
      .pipe(takeUntilDestroyed())
      .subscribe((value) => this.passwordDraft.set(value));

    this.destroyRef.onDestroy(() => {
      if (this.timerId) {
        clearInterval(this.timerId);
        this.timerId = null;
      }
    });
  }

  onOtpInput(event: Event): void {
    const input = event.target as HTMLInputElement;
    const clean = input.value.replace(/\D/g, '').slice(0, 6);
    input.value = clean;
    this.otpNonce.set(clean);
  }

  async submitPasswordChange(): Promise<void> {
    if (this.passwordForm.invalid) {
      this.passwordForm.markAllAsTouched();
      return;
    }

    const { currentPassword, newPassword } = this.passwordForm.getRawValue();
    const usingNonce = this.needsReauthOtp();

    if (usingNonce && !/^\d{6}$/.test(this.otpNonce())) {
      this.errorMessage.set('Ingresa el código de 6 dígitos enviado a tu correo.');
      return;
    }

    const token = this.captchaToken();
    if (!usingNonce && !token && this.captchaStatus() !== 'error') {
      this.toastService.show('Completa la verificación de seguridad primero.', 'warning');
      return;
    }

    this.busy.set(true);
    this.errorMessage.set(null);

    try {
      const res = await this.authService.verifyAndChangePassword({
        currentPassword,
        newPassword,
        captchaToken: token ?? undefined,
        nonce: usingNonce ? this.otpNonce() : undefined,
      });

      if (!usingNonce) {
        this.turnstileWidget()?.reset();
        this.captchaToken.set(null);
      }

      if (res.needsReauthOtp) {
        this.needsReauthOtp.set(true);
        const reauth = await this.authService.reauthenticateForSensitiveAction();
        if (reauth.error) {
          const msg = reauth.error.message || 'Se requiere código de verificación por correo.';
          this.errorMessage.set(msg);
          this.toastService.show(msg, 'error');
          return;
        }
        this.startCooldown(60);
        this.toastService.show(
          'Enviamos un código de 6 dígitos a tu correo para confirmar el cambio.',
          'success'
        );
        return;
      }

      if (res.error) {
        const msg = mapPasswordUpdateError(res.error, usingNonce);
        this.errorMessage.set(msg);
        this.toastService.show(msg, 'error');
        return;
      }

      this.passwordForm.reset();
      this.passwordDraft.set('');
      this.otpNonce.set('');
      this.needsReauthOtp.set(false);
      this.toastService.show('Contraseña actualizada correctamente.', 'success');
    } finally {
      this.busy.set(false);
    }
  }

  async resendReauthCode(): Promise<void> {
    if (this.busy() || this.cooldownSeconds() > 0) return;
    this.busy.set(true);
    this.errorMessage.set(null);
    try {
      const { error } = await this.authService.reauthenticateForSensitiveAction();
      if (error) {
        const msg = error.message || 'No se pudo reenviar el código.';
        this.errorMessage.set(msg);
        this.toastService.show(msg, 'error');
        return;
      }
      this.startCooldown(60);
      this.toastService.show('Reenviamos el código de verificación a tu correo.', 'success');
    } finally {
      this.busy.set(false);
    }
  }

  cancelReauthOtp(): void {
    this.needsReauthOtp.set(false);
    this.otpNonce.set('');
    this.errorMessage.set(null);
    this.turnstileWidget()?.reset();
    this.captchaToken.set(null);
  }

  private startCooldown(seconds: number): void {
    if (!isPlatformBrowser(this.platformId)) return;
    if (this.timerId) clearInterval(this.timerId);
    this.cooldownSeconds.set(seconds);
    this.timerId = setInterval(() => {
      const next = this.cooldownSeconds() - 1;
      this.cooldownSeconds.set(Math.max(0, next));
      if (next <= 0 && this.timerId) {
        clearInterval(this.timerId);
        this.timerId = null;
      }
    }, 1000);
  }
}
