import { Component, inject, signal, PLATFORM_ID, viewChild } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import {
  FormBuilder,
  FormControl,
  ReactiveFormsModule,
  Validators,
} from '@angular/forms';
import { ActivatedRoute, RouterLink, Router } from '@angular/router';
import { LucideAngularModule } from 'lucide-angular';
import { AuthService } from '../../data-access/auth.services';
import { ToastService } from '../../../core/services/toast.service';
import {
  TurnstileStatus,
  TurnstileWidgetComponent,
} from '@shared/components/turnstile-widget/turnstile-widget';

interface LogInForm {
  email: FormControl<string | null>;
  password: FormControl<string | null>;
  challengeAnswer: FormControl<string | null>;
}

@Component({
  selector: 'app-log-in',
  standalone: true,
  imports: [ReactiveFormsModule, LucideAngularModule, RouterLink, TurnstileWidgetComponent],
  template: `
    <div
      class="min-h-screen flex items-center justify-center
             bg-linear-to-br from-zinc-950 via-zinc-900 to-black
             text-zinc-100 px-3 sm:px-4 py-6"
    >
      <form
        [formGroup]="form"
        (ngSubmit)="submit()"
        class="w-full max-w-md
               bg-[#121212]/80 backdrop-blur-xl
               border border-white/5
               p-6 sm:p-8 rounded-3xl
               shadow-[0_20px_60px_rgba(0,0,0,0.6)]"
      >
        <!-- Header -->
        <div class="text-center mb-8">
          <img
            loading="lazy"
            src="assets/logo/logo 2 nordicos.jpg"
            alt="logo"
            class="w-20 h-20 mx-auto mb-3 rounded-full object-cover"
          />
          <h1 class="text-3xl font-bold tracking-wide">Iniciar Sesión</h1>
          <p class="text-sm text-zinc-400 mt-1">Nórdicos Grill House</p>
        </div>

        <!-- Email -->
        <div class="mb-5">
          <label class="block text-sm mb-1 text-zinc-300"> Correo </label>

          <div
            class="flex items-center gap-3
                   bg-zinc-800/70
                   border border-transparent
                   focus-within:border-amber-500
                   px-4 py-3 rounded-2xl transition"
          >
            <lucide-icon name="mail" class="w-5 h-5 text-zinc-400" />
            <input
              type="email"
              formControlName="email"
              autocomplete="email"
              class="w-full bg-transparent outline-none text-sm"
              placeholder="correo@nordikos.com"
            />
          </div>

          @if (email?.touched && email?.errors?.['required']) {
            <p class="text-xs text-red-400 mt-1">El correo es obligatorio</p>
          }
          @if (email?.touched && email?.errors?.['pattern']) {
            <p class="text-xs text-red-400 mt-1">Formato de correo inválido</p>
          }
        </div>

        <!-- Password -->
        <div class="mb-6">
          <label class="block text-sm mb-1 text-zinc-300"> Contraseña </label>

          <div
            class="flex items-center gap-3
                   bg-zinc-800/70
                   border border-transparent
                   focus-within:border-amber-500
                   px-4 py-3 rounded-2xl transition"
          >
            <lucide-icon name="lock" class="w-5 h-5 text-zinc-400" />

            <input
              [type]="showPassword() ? 'text' : 'password'"
              formControlName="password"
              autocomplete="current-password"
              class="w-full bg-transparent outline-none text-sm"
              placeholder="••••••••"
            />

            <button
              type="button"
              (click)="togglePassword()"
              class="text-zinc-400 hover:text-amber-400 transition"
            >
              <lucide-icon
                [name]="showPassword() ? 'eye-off' : 'eye'"
                class="w-5 h-5"
              />
            </button>
          </div>

          @if (password?.touched && password?.errors?.['required']) {
            <p class="text-xs text-red-400 mt-1">
              La contraseña es obligatoria
            </p>
          }

          @if (password?.touched && password?.errors?.['minlength']) {
            <p class="text-xs text-red-400 mt-1">Mínimo 6 caracteres</p>
          }

          <div class="flex justify-end mt-2">
            <a
              routerLink="/auth/forgot-password"
              queryParamsHandling="preserve"
              class="text-xs text-amber-400 hover:text-amber-300 font-medium transition py-1"
            >
              ¿Olvidaste tu contraseña?
            </a>
          </div>
        </div>

        @if (locked()) {
          <div
            class="mb-4 rounded-2xl border border-red-500/30 bg-red-500/10 px-4 py-3"
          >
            <p class="text-sm text-red-400">
              Demasiados intentos. Espera {{ remainingLockSeconds() }}s para
              volver a intentar.
            </p>
          </div>
        }

        @if (challenge()) {
          <div class="mb-5">
            <label class="block text-sm mb-1 text-zinc-300">
              Verificación
            </label>
            <div
              class="flex items-center gap-3
                     bg-zinc-800/70
                     border border-transparent
                     focus-within:border-amber-500
                     px-4 py-3 rounded-2xl transition"
            >
              <lucide-icon name="check" class="w-5 h-5 text-zinc-400" />
              <input
                formControlName="challengeAnswer"
                class="w-full bg-transparent outline-none text-sm"
                [placeholder]="
                  'Resuelve: ' + challenge()!.a + ' + ' + challenge()!.b
                "
              />
            </div>
            @if (form.get('challengeAnswer')?.touched && !challengeSolved()) {
              <p class="text-xs text-red-400 mt-1">Respuesta incorrecta</p>
            }
          </div>
        }

        <!-- Turnstile -->
        <div class="mb-5">
          <app-turnstile-widget
            theme="dark"
            (tokenChange)="captchaToken.set($event)"
            (statusChange)="captchaStatus.set($event)"
          ></app-turnstile-widget>
        </div>

        <!-- Submit -->
        <button
          type="submit"
          [disabled]="
            form.invalid ||
            loading() ||
            locked() ||
            (challenge() && !challengeSolved())
          "
          class="w-full
                 bg-amber-500 hover:bg-amber-400
                 disabled:bg-zinc-700 disabled:text-zinc-400
                 text-zinc-900 font-bold py-3
                 rounded-2xl
                 transition-all duration-200 cursor-pointer"
        >
          {{ loading() ? 'Ingresando...' : 'Ingresar' }}
        </button>

        @if (needsEmailVerification()) {
          <div class="mt-4 rounded-2xl border border-amber-500/30 bg-amber-500/10 p-3 text-center space-y-2">
            <p class="text-xs text-amber-200">
              Tu correo aún no ha sido confirmado con el código de 6 dígitos.
            </p>
            <button
              type="button"
              (click)="goToVerifyOtp()"
              class="text-xs font-bold text-amber-400 hover:text-amber-300 underline cursor-pointer"
            >
              Ingresar código de verificación ahora
            </button>
          </div>
        }

        <!-- Register -->
        <p class="text-sm text-center text-zinc-400 mt-6">
          ¿No tienes cuenta?
          <a
            routerLink="/auth/sign-up"
            queryParamsHandling="preserve"
            class="text-amber-400 hover:text-amber-300 font-semibold ml-1 inline-block py-1"
          >
            Regístrate
          </a>
        </p>

        <p class="text-xs text-center text-zinc-500 mt-3">
          <a routerLink="/menu" class="hover:text-zinc-300 transition">
            ← Volver al menú público (pedir sin cuenta)
          </a>
        </p>
      </form>
    </div>
  `,
})
export default class LogIn {
  private fb = inject(FormBuilder);
  private authService = inject(AuthService);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private toastService = inject(ToastService);
  private platformId = inject(PLATFORM_ID);

  private turnstileWidget = viewChild(TurnstileWidgetComponent);

  showPassword = signal(false);
  loading = signal(false);
  failedAttempts = signal(0);
  lockUntil = signal<number | null>(null);
  challenge = signal<{ a: number; b: number } | null>(null);
  captchaToken = signal<string | null>(null);
  captchaStatus = signal<TurnstileStatus>('loading');
  needsEmailVerification = signal(false);

  form = this.fb.group<LogInForm>({
    email: this.fb.control(null, [
      Validators.required,
      Validators.pattern(/^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-z]{2,}$/),
      Validators.maxLength(100),
    ]),
    password: this.fb.control(null, [
      Validators.required,
      Validators.minLength(6),
      Validators.maxLength(100),
    ]),
    challengeAnswer: this.fb.control(null),
  });

  get email() {
    return this.form.get('email');
  }

  get password() {
    return this.form.get('password');
  }

  togglePassword() {
    this.showPassword.update((v) => !v);
  }

  constructor() {
    this.restoreThrottling();
  }

  locked() {
    const until = this.lockUntil();
    return !!until && Date.now() < until;
  }

  remainingLockSeconds() {
    const until = this.lockUntil();
    if (!until) return 0;
    const ms = until - Date.now();
    return ms > 0 ? Math.ceil(ms / 1000) : 0;
  }

  challengeSolved() {
    const ch = this.challenge();
    if (!ch) return true;
    const answer = (this.form.value.challengeAnswer ?? '').trim();
    const expected = ch.a + ch.b;
    return answer === String(expected);
  }

  private registerFailedAttempt(reason = 'failed') {
    const next = this.failedAttempts() + 1;
    this.failedAttempts.set(next);
    const base = Math.min(30000, Math.pow(2, Math.min(next, 6)) * 500);
    const delay = next >= 3 ? base : 0;
    if (delay > 0) {
      this.lockUntil.set(Date.now() + delay);
    }
    if (next >= 5 && !this.challenge()) {
      const a = Math.floor(Math.random() * 9) + 1;
      const b = Math.floor(Math.random() * 9) + 1;
      this.challenge.set({ a, b });
      this.form.get('challengeAnswer')?.reset();
    }
    this.persistThrottling();
    this.logAuthEvent(false, reason);
  }

  private resetThrottling() {
    this.failedAttempts.set(0);
    this.lockUntil.set(null);
    this.challenge.set(null);
    this.form.get('challengeAnswer')?.reset();
    if (!isPlatformBrowser(this.platformId)) return;
    try {
      localStorage.removeItem('auth_throttle');
    } catch {}
  }

  private persistThrottling() {
    if (!isPlatformBrowser(this.platformId)) return;
    try {
      const payload = {
        failedAttempts: this.failedAttempts(),
        lockUntil: this.lockUntil(),
        challenge: this.challenge(),
        lastAttemptTs: Date.now(),
      };
      localStorage.setItem('auth_throttle', JSON.stringify(payload));
    } catch {}
  }

  private restoreThrottling() {
    if (!isPlatformBrowser(this.platformId)) return;
    try {
      const raw = localStorage.getItem('auth_throttle');
      if (!raw) return;
      const parsed = JSON.parse(raw);

      // TTL de 15 minutos: si la última actividad fallida fue hace más de 15m, expirar ventana
      const TTL_MS = 15 * 60 * 1000;
      if (parsed?.lastAttemptTs && Date.now() - parsed.lastAttemptTs > TTL_MS) {
        this.resetThrottling();
        return;
      }

      if (typeof parsed?.failedAttempts === 'number') {
        this.failedAttempts.set(parsed.failedAttempts);
      }
      if (typeof parsed?.lockUntil === 'number') {
        this.lockUntil.set(parsed.lockUntil);
      }
      if (
        parsed?.challenge &&
        typeof parsed.challenge.a === 'number' &&
        typeof parsed.challenge.b === 'number'
      ) {
        this.challenge.set(parsed.challenge);
      }
    } catch {}
  }

  private logAuthEvent(success: boolean, reason?: string) {
    if (!isPlatformBrowser(this.platformId)) return;
    try {
      const entry = {
        type: 'login_attempt',
        success,
        reason: reason ?? null,
        ts: new Date().toISOString(),
        ua: navigator.userAgent,
      };
      const raw = localStorage.getItem('auth_logs');
      const arr = raw ? JSON.parse(raw) : [];
      arr.push(entry);
      const limited = arr.slice(-20); // Limitar a los últimos 20 eventos para prevenir Storage Leak
      localStorage.setItem('auth_logs', JSON.stringify(limited));
    } catch {}
  }

  async submit() {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }

    if (this.locked()) {
      this.toastService.show('Demasiados intentos. Intenta más tarde', 'error');
      return;
    }

    if (this.challenge() && !this.challengeSolved()) {
      this.form.get('challengeAnswer')?.markAsTouched();
      return;
    }

    const token = this.captchaToken();
    if (!token && this.captchaStatus() !== 'error') {
      this.toastService.show('Completa la verificación de seguridad primero.', 'warning');
      return;
    }

    this.loading.set(true);
    this.needsEmailVerification.set(false);

    try {
      const { error } = await this.authService.logIn({
        email: (this.form.value.email ?? '').trim(),
        password: this.form.value.password ?? '',
        options: {
          ...(token ? { captchaToken: token } : {}),
        },
      });

      this.turnstileWidget()?.reset();
      this.captchaToken.set(null);

      if (error) {
        this.handleAuthError(error);
        return;
      }

      this.toastService.show('🔥 Bienvenido a Nórdicos Grill House', 'success');

      const rawReturn = this.route.snapshot.queryParamMap.get('returnUrl')?.trim() ?? '';
      const safeReturn = rawReturn.startsWith('/') && !rawReturn.startsWith('//') ? rawReturn : null;

      let nextRoute = this.authService.isKitchenStaff() ? '/kds' : '/home';
      if (this.authService.isCustomer()) {
        nextRoute = safeReturn === '/mi-cuenta' || safeReturn === '/menu' ? safeReturn : '/menu';
      } else if (!this.authService.isActiveStaff()) {
        nextRoute = '/auth/pending-approval';
      } else if (this.authService.mustChangePassword()) {
        nextRoute = '/auth/change-password';
      }

      this.router.navigateByUrl(nextRoute);
      this.resetThrottling();
      this.logAuthEvent(true, 'success');
    } catch (err) {
      this.turnstileWidget()?.reset();
      this.captchaToken.set(null);
      this.handleAuthError(err);
    } finally {
      this.loading.set(false);
    }
  }

  goToVerifyOtp() {
    const email = (this.form.value.email ?? '').trim();
    const returnUrl = this.route.snapshot.queryParamMap.get('returnUrl');
    void this.router.navigate(['/auth/verify-otp'], {
      queryParams: {
        ...(email ? { email } : {}),
        type: 'signup',
        ...(returnUrl ? { returnUrl } : {}),
      },
      state: { email, returnUrl },
    });
  }

  private handleAuthError(error: any) {
    this.password?.reset();

    const messageLower = String(error?.message ?? '').toLowerCase();
    const isUnconfirmed =
      messageLower.includes('email not confirmed') || error?.code === 'email_not_confirmed';

    if (isUnconfirmed) {
      this.needsEmailVerification.set(true);
      this.toastService.show(
        'Confirma tu correo con el código de 6 dígitos para poder iniciar sesión.',
        'warning'
      );
      return;
    }

    const isCaptchaError = messageLower.includes('captcha');
    if (isCaptchaError) {
      this.toastService.show(
        'Verificación de seguridad expirada o inválida. Intenta de nuevo.',
        'error'
      );
      return;
    }

    const isRateLimit =
      error?.status === 429 ||
      messageLower.includes('rate limit') ||
      messageLower.includes('too many requests');

    if (isRateLimit) {
      this.toastService.show(
        'Demasiados intentos en el servidor. Espera unos minutos antes de reintentar.',
        'error'
      );
      this.registerFailedAttempt('rate_limit_429');
    } else {
      this.toastService.show('Correo o contraseña incorrectos', 'error');
      this.registerFailedAttempt('invalid_credentials');
    }
  }
}