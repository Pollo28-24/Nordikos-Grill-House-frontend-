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
import { isPlatformBrowser } from '@angular/common';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { LucideAngularModule } from 'lucide-angular';
import { AuthService } from '@auth/data-access/auth.services';
import {
  PASSWORD_POLICY_REGEX,
  evaluatePasswordPolicy,
  mapPasswordUpdateError,
  passwordsMatchValidator,
} from '@auth/utils/password-policy';
import { ToastService } from '@core/services/toast.service';
import {
  TurnstileStatus,
  TurnstileWidgetComponent,
} from '@shared/components/turnstile-widget/turnstile-widget';

type RecoveryStep = 'request' | 'verify' | 'reset';

@Component({
  selector: 'app-forgot-password',
  standalone: true,
  imports: [ReactiveFormsModule, LucideAngularModule, RouterLink, TurnstileWidgetComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div
      class="min-h-[100dvh] flex items-center justify-center bg-[var(--color-ops-bg)] text-[var(--color-ops-text)] px-4 py-8 pt-[calc(2rem+env(safe-area-inset-top))] pb-[calc(2rem+env(safe-area-inset-bottom))]"
    >
      <div
        class="w-full max-w-md bg-[var(--color-ops-surface)] border border-white/14 p-6 sm:p-8 rounded-2xl shadow-[0_24px_64px_rgba(0,0,0,0.6)] space-y-5"
      >
        <div class="text-center space-y-2">
          <div class="w-12 h-12 rounded-xl bg-amber-500/12 border border-amber-500/25 text-[#FFB300] mx-auto flex items-center justify-center">
            <lucide-icon name="key-round" class="w-6 h-6"></lucide-icon>
          </div>
          <h1 class="text-2xl font-bold tracking-tight text-zinc-100">Recuperar contraseña</h1>
          <p class="text-sm text-zinc-400">
            @switch (step()) {
              @case ('request') {
                Ingresa tu correo electrónico y te enviaremos un código OTP de 6 dígitos.
              }
              @case ('verify') {
                Ingresa el código de 6 dígitos enviado a <span class="text-zinc-200 font-medium">{{ requestForm.controls.email.value }}</span>.
              }
              @case ('reset') {
                Define tu nueva contraseña; al guardarla iniciarás sesión automáticamente.
              }
            }
          </p>
        </div>

        <!-- Step indicator (3 steps) -->
        <div class="grid grid-cols-3 gap-2 text-xs font-semibold">
          <div
            class="px-2.5 py-2 rounded-xl border text-center transition-colors"
            [class]="
              step() === 'request'
                ? 'bg-[#FFB300] text-[#09090B] border-[#FFB300]'
                : 'bg-emerald-500/12 text-emerald-300 border-emerald-500/25'
            "
          >
            1. Correo
          </div>
          <div
            class="px-2.5 py-2 rounded-xl border text-center transition-colors"
            [class]="
              step() === 'verify'
                ? 'bg-[#FFB300] text-[#09090B] border-[#FFB300]'
                : step() === 'reset'
                  ? 'bg-emerald-500/12 text-emerald-300 border-emerald-500/25'
                  : 'bg-[#0B0B0D] text-zinc-500 border-white/8'
            "
          >
            2. Código OTP
          </div>
          <div
            class="px-2.5 py-2 rounded-xl border text-center transition-colors"
            [class]="
              step() === 'reset'
                ? 'bg-[#FFB300] text-[#09090B] border-[#FFB300]'
                : 'bg-[#0B0B0D] text-zinc-500 border-white/8'
            "
          >
            3. Nueva clave
          </div>
        </div>

        @if (errorMessage()) {
          <div class="rounded-xl bg-red-500/12 border border-red-500/30 px-4 py-3 text-xs text-red-300">
            {{ errorMessage() }}
          </div>
        }

        <!-- PASO 1: Solicitud con Turnstile -->
        @if (step() === 'request') {
          <form [formGroup]="requestForm" (ngSubmit)="sendRecoveryCode()" class="space-y-4">
            <div>
              <label for="rec-email" class="block text-xs font-semibold text-zinc-300 mb-1.5">
                Correo electrónico
              </label>
              <div class="ops-input-shell">
                <lucide-icon name="mail" class="w-4 h-4 text-zinc-400 shrink-0"></lucide-icon>
                <input
                  id="rec-email"
                  type="email"
                  formControlName="email"
                  autocomplete="email"
                  autocapitalize="none"
                  autocorrect="off"
                  placeholder="correo@ejemplo.com"
                  class="w-full bg-transparent outline-none text-base sm:text-sm text-zinc-100 placeholder:text-zinc-500"
                />
              </div>
              @if (requestForm.controls.email.touched && requestForm.controls.email.invalid) {
                <p class="text-xs text-red-400 mt-1">Ingresa un correo electrónico válido.</p>
              }
            </div>

            <app-turnstile-widget
              theme="dark"
              (tokenChange)="captchaToken.set($event)"
              (statusChange)="captchaStatus.set($event)"
            ></app-turnstile-widget>

            <button
              type="submit"
              [disabled]="requestForm.invalid || loading()"
              class="ops-btn-primary w-full text-sm"
            >
              @if (loading()) {
                <lucide-icon name="loader-2" class="w-4 h-4 animate-spin"></lucide-icon>
                <span>Enviando código...</span>
              } @else {
                <lucide-icon name="send" class="w-4 h-4"></lucide-icon>
                <span>Enviar código de recuperación</span>
              }
            </button>
          </form>
        }

        <!-- PASO 2: Código OTP -->
        @if (step() === 'verify') {
          <form [formGroup]="verifyForm" (ngSubmit)="verifyRecoveryCode()" class="space-y-4">
            <div>
              <label for="rec-code" class="block text-xs font-semibold text-zinc-300 mb-1.5">
                Código de 6 dígitos
              </label>
              <div class="ops-input-shell">
                <lucide-icon name="shield-check" class="w-4 h-4 text-zinc-400 shrink-0"></lucide-icon>
                <input
                  id="rec-code"
                  type="text"
                  inputmode="numeric"
                  autocomplete="one-time-code"
                  maxlength="6"
                  formControlName="code"
                  (input)="normalizeCodeInput()"
                  placeholder="000000"
                  class="w-full bg-transparent outline-none text-center text-xl font-mono ops-tabular tracking-[0.45em] text-zinc-100 placeholder:text-zinc-600"
                />
              </div>
              @if (verifyForm.controls.code.touched && verifyForm.controls.code.invalid) {
                <p class="text-xs text-red-400 mt-1">Ingresa el código numérico de 6 dígitos.</p>
              }
            </div>

            <button
              type="submit"
              [disabled]="verifyForm.invalid || loading()"
              class="ops-btn-primary w-full text-sm"
            >
              @if (loading()) {
                <lucide-icon name="loader-2" class="w-4 h-4 animate-spin"></lucide-icon>
                <span>Validando código...</span>
              } @else {
                <lucide-icon name="check" class="w-4 h-4"></lucide-icon>
                <span>Validar código</span>
              }
            </button>

            <div class="flex items-center justify-between gap-3 text-xs pt-1">
              <button
                type="button"
                (click)="backToRequest()"
                class="min-h-[36px] text-zinc-400 hover:text-zinc-100 underline cursor-pointer"
              >
                Cambiar correo
              </button>
              <button
                type="button"
                (click)="backToRequest(true)"
                [disabled]="cooldownSeconds() > 0"
                class="min-h-[36px] text-[#FFB300] hover:text-[#FFC233] disabled:text-zinc-500 font-semibold cursor-pointer ops-tabular"
              >
                {{ cooldownSeconds() > 0 ? 'Reenviar en ' + cooldownSeconds() + 's' : 'Reenviar código' }}
              </button>
            </div>
          </form>
        }

        <!-- PASO 3: Nueva contraseña -->
        @if (step() === 'reset') {
          <form [formGroup]="resetForm" (ngSubmit)="saveNewPassword()" class="space-y-4">
            <div>
              <label for="rec-new-pass" class="block text-xs font-semibold text-zinc-300 mb-1.5">
                Nueva contraseña
              </label>
              <div class="ops-input-shell">
                <lucide-icon name="lock" class="w-4 h-4 text-zinc-400 shrink-0"></lucide-icon>
                <input
                  id="rec-new-pass"
                  [type]="showPassword() ? 'text' : 'password'"
                  formControlName="newPassword"
                  autocomplete="new-password"
                  placeholder="Mínimo 8 caracteres"
                  class="w-full bg-transparent outline-none text-base sm:text-sm text-zinc-100 placeholder:text-zinc-500"
                />
                <button
                  type="button"
                  (click)="showPassword.set(!showPassword())"
                  [attr.aria-label]="showPassword() ? 'Ocultar contraseña' : 'Ver contraseña'"
                  class="min-w-[40px] min-h-[40px] -mr-2 inline-flex items-center justify-center rounded-lg text-zinc-400 hover:text-zinc-100 cursor-pointer"
                >
                  <lucide-icon [name]="showPassword() ? 'eye-off' : 'eye'" class="w-4 h-4"></lucide-icon>
                </button>
              </div>
            </div>

            <ul class="text-xs space-y-1 bg-[#0B0B0D] border border-white/8 rounded-xl p-3 text-zinc-400">
              <li [class.text-emerald-400]="policy().hasMinLength">• Al menos 8 caracteres</li>
              <li [class.text-emerald-400]="policy().hasUpperAndLower">• Mayúsculas y minúsculas</li>
              <li [class.text-emerald-400]="policy().hasDigit">• Al menos un número</li>
            </ul>

            <p class="text-xs text-emerald-300 bg-emerald-500/10 border border-emerald-500/25 rounded-xl px-3 py-2">
              Al actualizar tu contraseña entrarás directo a tu cuenta sin volver a iniciar sesión.
            </p>

            <div>
              <label for="rec-confirm-pass" class="block text-xs font-semibold text-zinc-300 mb-1.5">
                Confirmar nueva contraseña
              </label>
              <div class="ops-input-shell">
                <lucide-icon name="shield" class="w-4 h-4 text-zinc-400 shrink-0"></lucide-icon>
                <input
                  id="rec-confirm-pass"
                  [type]="showConfirm() ? 'text' : 'password'"
                  formControlName="confirmPassword"
                  autocomplete="new-password"
                  placeholder="Repite la contraseña"
                  class="w-full bg-transparent outline-none text-base sm:text-sm text-zinc-100 placeholder:text-zinc-500"
                />
                <button
                  type="button"
                  (click)="showConfirm.set(!showConfirm())"
                  [attr.aria-label]="showConfirm() ? 'Ocultar confirmación' : 'Ver confirmación'"
                  class="min-w-[40px] min-h-[40px] -mr-2 inline-flex items-center justify-center rounded-lg text-zinc-400 hover:text-zinc-100 cursor-pointer"
                >
                  <lucide-icon [name]="showConfirm() ? 'eye-off' : 'eye'" class="w-4 h-4"></lucide-icon>
                </button>
              </div>
              @if (resetForm.hasError('passwordMismatch') && resetForm.controls.confirmPassword.touched) {
                <p class="text-xs text-red-400 mt-1">Las contraseñas no coinciden.</p>
              }
            </div>

            <button
              type="submit"
              [disabled]="resetForm.invalid || loading()"
              class="ops-btn-primary w-full text-sm"
            >
              @if (loading()) {
                <lucide-icon name="loader-2" class="w-4 h-4 animate-spin"></lucide-icon>
                <span>Guardando...</span>
              } @else {
                <lucide-icon name="check" class="w-4 h-4"></lucide-icon>
                <span>Actualizar contraseña</span>
              }
            </button>
          </form>
        }

        <div class="flex items-center justify-between text-xs text-zinc-400 pt-3 border-t border-white/8">
          <a routerLink="/auth/log-in" class="min-h-[36px] inline-flex items-center hover:text-[#FFB300] transition-colors">
            Volver a Iniciar Sesión
          </a>
          <a routerLink="/menu" class="min-h-[36px] inline-flex items-center hover:text-[#FFB300] transition-colors">
            Menú público
          </a>
        </div>
      </div>
    </div>
  `,
})
export default class ForgotPasswordComponent {
  private readonly fb = inject(FormBuilder);
  private readonly authService = inject(AuthService);
  private readonly toastService = inject(ToastService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly destroyRef = inject(DestroyRef);
  private readonly platformId = inject(PLATFORM_ID);

  private readonly turnstileWidget = viewChild(TurnstileWidgetComponent);

  readonly step = signal<RecoveryStep>('request');
  readonly loading = signal(false);
  readonly errorMessage = signal<string | null>(null);
  readonly captchaToken = signal<string | null>(null);
  readonly captchaStatus = signal<TurnstileStatus>('loading');
  readonly cooldownSeconds = signal(0);
  readonly showPassword = signal(false);
  readonly showConfirm = signal(false);
  private readonly passwordDraft = signal('');
  private timerId: ReturnType<typeof setInterval> | null = null;

  readonly requestForm = this.fb.nonNullable.group({
    email: ['', [Validators.required, Validators.email, Validators.maxLength(120)]],
  });

  readonly verifyForm = this.fb.nonNullable.group({
    code: ['', [Validators.required, Validators.pattern(/^\d{6}$/)]],
  });

  readonly resetForm = this.fb.nonNullable.group(
    {
      newPassword: ['', [Validators.required, Validators.pattern(PASSWORD_POLICY_REGEX)]],
      confirmPassword: ['', [Validators.required]],
    },
    { validators: [passwordsMatchValidator] }
  );

  readonly policy = computed(() => evaluatePasswordPolicy(this.passwordDraft()));

  constructor() {
    this.resetForm.controls.newPassword.valueChanges
      .pipe(takeUntilDestroyed())
      .subscribe((v) => this.passwordDraft.set(v));

    const queryStep = this.route.snapshot.queryParamMap.get('step');
    const queryEmail = this.route.snapshot.queryParamMap.get('email')?.trim() ?? '';
    if (queryEmail) {
      this.requestForm.controls.email.setValue(queryEmail);
    }

    if (queryStep === 'reset' || this.authService.passwordRecoveryMode()) {
      this.step.set('reset');
    }

    this.destroyRef.onDestroy(() => {
      if (this.timerId) {
        clearInterval(this.timerId);
        this.timerId = null;
      }
    });
  }

  normalizeCodeInput(): void {
    const digits = (this.verifyForm.controls.code.value || '').replace(/\D/g, '').slice(0, 6);
    if (digits !== this.verifyForm.controls.code.value) {
      this.verifyForm.controls.code.setValue(digits, { emitEvent: false });
    }
  }

  async sendRecoveryCode(): Promise<void> {
    if (this.requestForm.invalid) {
      this.requestForm.markAllAsTouched();
      return;
    }

    const token = this.captchaToken();
    if (!token && this.captchaStatus() !== 'error') {
      this.toastService.show('Completa la verificación de seguridad primero.', 'warning');
      return;
    }

    this.loading.set(true);
    this.errorMessage.set(null);

    try {
      const email = this.requestForm.controls.email.value.trim();
      const { error } = await this.authService.requestPasswordRecovery(email, token ?? undefined);
      this.turnstileWidget()?.reset();
      this.captchaToken.set(null);

      if (error) {
        const lower = error.message?.toLowerCase() ?? '';
        if (lower.includes('rate limit') || (error as { status?: number }).status === 429) {
          this.errorMessage.set('Demasiados intentos. Espera un momento antes de volver a solicitar el código.');
          this.toastService.show('Demasiados intentos. Espera unos minutos.', 'error');
          return;
        }
        if (lower.includes('captcha')) {
          this.errorMessage.set('La verificación de seguridad falló. Intenta nuevamente.');
          this.toastService.show('Verificación de seguridad inválida.', 'error');
          return;
        }
      }

      // Respuesta neutra anti-enumeración
      this.toastService.show(
        'Si el correo está registrado, enviamos un código de 6 dígitos.',
        'success'
      );
      this.startCooldown(60);
      this.step.set('verify');
    } finally {
      this.loading.set(false);
    }
  }

  async verifyRecoveryCode(): Promise<void> {
    this.normalizeCodeInput();
    if (this.verifyForm.invalid) {
      this.verifyForm.markAllAsTouched();
      return;
    }

    this.loading.set(true);
    this.errorMessage.set(null);
    try {
      const email = this.requestForm.controls.email.value.trim();
      const code = this.verifyForm.controls.code.value.trim();
      const { error } = await this.authService.verifyEmailOtp({
        email,
        token: code,
        type: 'recovery',
      });

      if (error) {
        const msg = 'Código de recuperación inválido o expirado.';
        this.errorMessage.set(msg);
        this.toastService.show(msg, 'error');
        return;
      }

      this.toastService.show('Código confirmado. Ahora crea tu nueva contraseña.', 'success');
      this.step.set('reset');
    } finally {
      this.loading.set(false);
    }
  }

  async saveNewPassword(): Promise<void> {
    if (this.resetForm.invalid) {
      this.resetForm.markAllAsTouched();
      return;
    }

    this.loading.set(true);
    this.errorMessage.set(null);
    try {
      const { newPassword } = this.resetForm.getRawValue();
      const { error } = await this.authService.updateAuthenticatedPassword(newPassword);
      if (error) {
        const friendly = mapPasswordUpdateError(error);
        this.errorMessage.set(friendly);
        this.toastService.show(friendly, 'error');
        return;
      }

      this.toastService.show(
        '¡Contraseña actualizada! Ya ingresaste con tu nueva clave.',
        'success'
      );
      if (this.authService.isCustomer()) {
        await this.router.navigateByUrl('/mi-cuenta');
      } else if (this.authService.isActiveStaff()) {
        await this.router.navigateByUrl(
          this.authService.mustChangePassword() ? '/auth/change-password' : '/home'
        );
      } else {
        await this.router.navigateByUrl('/auth/log-in');
      }
    } finally {
      this.loading.set(false);
    }
  }

  backToRequest(keepEmail = false): void {
    this.errorMessage.set(null);
    this.verifyForm.reset();
    if (!keepEmail) {
      this.requestForm.controls.email.enable();
    }
    this.step.set('request');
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
