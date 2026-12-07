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
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { LucideAngularModule } from 'lucide-angular';
import { AuthService } from '@auth/data-access/auth.services';
import { ToastService } from '@core/services/toast.service';
import {
  TurnstileStatus,
  TurnstileWidgetComponent,
} from '@shared/components/turnstile-widget/turnstile-widget';

function sanitizeInternalReturnUrl(url: string | null | undefined, fallback: string): string {
  if (!url) return fallback;
  const trimmed = url.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) return fallback;
  return trimmed;
}

@Component({
  selector: 'app-verify-otp',
  standalone: true,
  imports: [ReactiveFormsModule, LucideAngularModule, RouterLink, TurnstileWidgetComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div
      class="min-h-screen flex items-center justify-center
             bg-linear-to-br from-zinc-950 via-zinc-900 to-black
             text-zinc-100 px-4 py-8"
    >
      <form
        [formGroup]="form"
        (ngSubmit)="submit()"
        class="w-full max-w-md
               bg-[#121212]/90 backdrop-blur-xl
               border border-white/10
               p-6 sm:p-8 rounded-3xl
               shadow-[0_20px_60px_rgba(0,0,0,0.65)] space-y-5"
      >
        <div class="text-center space-y-2">
          <div class="w-14 h-14 rounded-2xl bg-amber-500/15 border border-amber-500/30 text-amber-400 mx-auto flex items-center justify-center">
            <lucide-icon name="shield-check" class="w-7 h-7"></lucide-icon>
          </div>
          <h1 class="text-2xl font-bold tracking-tight text-white">Verifica tu correo</h1>
          <p class="text-sm text-zinc-400">
            Ingresa el código de 6 dígitos que enviamos a tu correo electrónico para activar tu cuenta de Nórdicos Grill House.
          </p>
        </div>

        <!-- Correo -->
        <div>
          <label for="otp-email" class="block text-sm font-medium text-zinc-300 mb-1">
            Correo electrónico
          </label>
          <div class="flex items-center gap-3 bg-zinc-800/70 border border-zinc-700/70 focus-within:border-amber-500 px-4 py-3 rounded-2xl transition">
            <lucide-icon name="mail" class="w-5 h-5 text-zinc-400 shrink-0"></lucide-icon>
            <input
              id="otp-email"
              type="email"
              formControlName="email"
              autocomplete="email"
              placeholder="tucorreo@ejemplo.com"
              class="w-full bg-transparent outline-none text-sm text-zinc-100"
            />
          </div>
          @if (emailCtrl.touched && emailCtrl.invalid) {
            <p class="text-xs text-red-400 mt-1">Ingresa un correo electrónico válido.</p>
          }
        </div>

        <!-- Código de 6 dígitos -->
        <div>
          <label for="otp-code" class="block text-sm font-medium text-zinc-300 mb-1">
            Código de verificación (6 dígitos)
          </label>
          <div class="flex items-center gap-3 bg-zinc-800/70 border border-zinc-700/70 focus-within:border-amber-500 px-4 py-3 rounded-2xl transition">
            <lucide-icon name="key-round" class="w-5 h-5 text-zinc-400 shrink-0"></lucide-icon>
            <input
              id="otp-code"
              type="text"
              inputmode="numeric"
              autocomplete="one-time-code"
              maxlength="6"
              formControlName="code"
              (input)="normalizeCodeInput()"
              placeholder="000000"
              class="w-full bg-transparent outline-none text-center text-xl font-mono tracking-[0.45em] text-white"
            />
          </div>
          @if (codeCtrl.touched && codeCtrl.invalid) {
            <p class="text-xs text-red-400 mt-1">Ingresa el código numérico de 6 dígitos.</p>
          }
        </div>

        @if (errorMessage()) {
          <div class="rounded-2xl bg-red-500/10 border border-red-500/30 px-4 py-3 text-xs text-red-300">
            {{ errorMessage() }}
          </div>
        }

        <button
          type="submit"
          [disabled]="form.invalid || loading()"
          class="w-full bg-amber-500 hover:bg-amber-400
                 disabled:bg-zinc-700 disabled:text-zinc-400
                 text-zinc-950 font-bold py-3 rounded-2xl
                 transition cursor-pointer flex items-center justify-center gap-2"
        >
          @if (loading()) {
            <lucide-icon name="loader-2" class="w-4 h-4 animate-spin"></lucide-icon>
            <span>Verificando código...</span>
          } @else {
            <lucide-icon name="check" class="w-4 h-4"></lucide-icon>
            <span>Confirmar cuenta</span>
          }
        </button>

        <!-- Reenvío con Turnstile -->
        <div class="pt-3 border-t border-zinc-800/80 space-y-3">
          <p class="text-xs text-zinc-400 text-center">
            ¿No recibiste el correo? Revisa spam o solicita un nuevo código.
          </p>

          @if (showResendCaptcha()) {
            <app-turnstile-widget
              theme="dark"
              (tokenChange)="resendCaptchaToken.set($event)"
              (statusChange)="resendCaptchaStatus.set($event)"
            ></app-turnstile-widget>
          }

          <button
            type="button"
            (click)="resendOtp()"
            [disabled]="resending() || cooldownSeconds() > 0 || emailCtrl.invalid"
            class="w-full py-2.5 px-4 rounded-2xl bg-zinc-800 hover:bg-zinc-700 disabled:opacity-50 text-zinc-200 text-xs font-semibold transition cursor-pointer"
          >
            @if (resending()) {
              Reenviando código...
            } @else if (cooldownSeconds() > 0) {
              Reenviar código en {{ cooldownSeconds() }}s
            } @else if (!showResendCaptcha()) {
              Solicitar nuevo código
            } @else {
              Enviar nuevo código ahora
            }
          </button>
        </div>

        <div class="flex items-center justify-between text-xs text-zinc-400 pt-1">
          <a routerLink="/auth/log-in" class="hover:text-amber-400 transition">
            Ir a Iniciar Sesión
          </a>
          <a routerLink="/menu" class="hover:text-amber-400 transition">
            Volver al menú
          </a>
        </div>
      </form>
    </div>
  `,
})
export default class VerifyOtpComponent {
  private readonly fb = inject(FormBuilder);
  private readonly authService = inject(AuthService);
  private readonly toastService = inject(ToastService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly destroyRef = inject(DestroyRef);
  private readonly platformId = inject(PLATFORM_ID);

  private readonly turnstileWidget = viewChild(TurnstileWidgetComponent);

  readonly loading = signal(false);
  readonly resending = signal(false);
  readonly errorMessage = signal<string | null>(null);
  readonly cooldownSeconds = signal(0);
  readonly showResendCaptcha = signal(false);
  readonly resendCaptchaToken = signal<string | null>(null);
  readonly resendCaptchaStatus = signal<TurnstileStatus>('loading');

  private readonly otpType = signal<'signup' | 'recovery'>('signup');
  private readonly returnUrl = signal<string>('/menu');
  private timerId: ReturnType<typeof setInterval> | null = null;

  readonly form = this.fb.nonNullable.group({
    email: ['', [Validators.required, Validators.email, Validators.maxLength(120)]],
    code: ['', [Validators.required, Validators.pattern(/^\d{6}$/)]],
  });

  readonly emailCtrl = this.form.controls.email;
  readonly codeCtrl = this.form.controls.code;
  readonly canSubmitResend = computed(() =>
    this.resendCaptchaStatus() === 'error' || Boolean(this.resendCaptchaToken())
  );

  constructor() {
    const queryEmail = this.route.snapshot.queryParamMap.get('email');
    const queryType = this.route.snapshot.queryParamMap.get('type');
    const queryReturn = this.route.snapshot.queryParamMap.get('returnUrl');
    const navState = isPlatformBrowser(this.platformId)
      ? (history.state as { email?: string; returnUrl?: string; autoSent?: boolean } | null)
      : null;

    const initialEmail = (navState?.email || queryEmail || '').trim();
    if (initialEmail) {
      this.emailCtrl.setValue(initialEmail);
    }

    if (queryType === 'recovery') {
      this.otpType.set('recovery');
    }

    this.returnUrl.set(
      sanitizeInternalReturnUrl(navState?.returnUrl || queryReturn, '/menu')
    );

    if (navState?.autoSent) {
      this.startCooldown(60);
    }

    this.destroyRef.onDestroy(() => {
      if (this.timerId) {
        clearInterval(this.timerId);
        this.timerId = null;
      }
    });
  }

  normalizeCodeInput(): void {
    const digits = (this.codeCtrl.value || '').replace(/\D/g, '').slice(0, 6);
    if (digits !== this.codeCtrl.value) {
      this.codeCtrl.setValue(digits, { emitEvent: false });
    }
  }

  async submit(): Promise<void> {
    this.normalizeCodeInput();
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }

    this.loading.set(true);
    this.errorMessage.set(null);

    try {
      const { email, code } = this.form.getRawValue();
      const { error } = await this.authService.verifyEmailOtp({
        email,
        token: code,
        type: this.otpType(),
      });

      if (error) {
        const msg = error.message?.toLowerCase().includes('expired')
          ? 'El código expiró o es incorrecto. Solicita un nuevo código.'
          : 'Código incorrecto o expirado. Verifica los 6 dígitos.';
        this.errorMessage.set(msg);
        this.toastService.show(msg, 'error');
        return;
      }

      if (this.otpType() === 'recovery') {
        this.toastService.show('Código verificado. Define tu nueva contraseña.', 'success');
        await this.router.navigate(['/auth/forgot-password'], {
          queryParams: { step: 'reset', email: email.trim() },
        });
        return;
      }

      this.toastService.show('¡Correo verificado! Tu cuenta está lista.', 'success');
      if (this.authService.isActiveStaff()) {
        const staffRoute = this.authService.mustChangePassword() ? '/auth/change-password' : '/home';
        await this.router.navigateByUrl(staffRoute);
      } else {
        await this.router.navigateByUrl(this.returnUrl());
      }
    } finally {
      this.loading.set(false);
    }
  }

  async resendOtp(): Promise<void> {
    if (this.emailCtrl.invalid) {
      this.emailCtrl.markAsTouched();
      return;
    }
    if (this.cooldownSeconds() > 0 || this.resending()) return;

    if (!this.showResendCaptcha()) {
      this.showResendCaptcha.set(true);
      return;
    }

    const token = this.resendCaptchaToken();
    if (!token && this.resendCaptchaStatus() !== 'error') {
      this.toastService.show('Completa la verificación de seguridad para reenviar.', 'warning');
      return;
    }

    this.resending.set(true);
    this.errorMessage.set(null);
    try {
      const email = this.emailCtrl.value.trim();
      const { error } =
        this.otpType() === 'recovery'
          ? await this.authService.requestPasswordRecovery(email, token ?? undefined)
          : await this.authService.resendConfirmationOtp(email, token ?? undefined);

      if (error) {
        this.errorMessage.set(error.message || 'No se pudo reenviar el código.');
        this.toastService.show(error.message || 'Error al reenviar código', 'error');
        this.turnstileWidget()?.reset();
        return;
      }

      this.toastService.show('Código reenviado. Revisa tu bandeja de entrada.', 'success');
      this.turnstileWidget()?.reset();
      this.startCooldown(60);
    } finally {
      this.resending.set(false);
    }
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
