import { Component, PLATFORM_ID, computed, inject, signal, viewChild } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  FormBuilder,
  FormControl,
  ReactiveFormsModule,
  Validators,
  AbstractControl,
  ValidationErrors,
} from '@angular/forms';
import { ActivatedRoute, RouterLink, Router } from '@angular/router';
import { LucideAngularModule } from 'lucide-angular';
import { AuthService } from '../../data-access/auth.services';
import { PASSWORD_POLICY_REGEX, evaluatePasswordPolicy } from '@auth/utils/password-policy';
import { ToastService } from '@core/services/toast.service';
import {
  TurnstileStatus,
  TurnstileWidgetComponent,
} from '@shared/components/turnstile-widget/turnstile-widget';

interface SignUpForm {
  name: FormControl<string | null>;
  telefono: FormControl<string | null>;
  email: FormControl<string | null>;
  password: FormControl<string | null>;
  confirmPassword: FormControl<string | null>;
}

@Component({
  selector: 'app-sign-up',
  standalone: true,
  imports: [ReactiveFormsModule, LucideAngularModule, RouterLink, TurnstileWidgetComponent],
  template: `
    <div
      class="min-h-[100dvh] flex items-center justify-center bg-[var(--color-ops-bg)] text-[var(--color-ops-text)] px-4 py-8 pt-[calc(2rem+env(safe-area-inset-top))] pb-[calc(2rem+env(safe-area-inset-bottom))]"
    >
      <form
        [formGroup]="form"
        (ngSubmit)="submit()"
        class="w-full max-w-md bg-[var(--color-ops-surface)] border border-white/14 p-6 sm:p-8 rounded-2xl shadow-[0_24px_64px_rgba(0,0,0,0.6)]"
      >
        <div class="text-center mb-6">
          <img
            loading="lazy"
            src="assets/logo/logo 2 nordicos.jpg"
            class="w-16 h-16 mx-auto mb-3 rounded-2xl object-cover border border-white/12"
            alt="Logo Nórdicos Grill House"
          />
          <h1 class="text-2xl font-bold tracking-tight text-zinc-100">Crear cuenta</h1>
          <p class="text-sm text-zinc-400 mt-1">Guarda tus datos y sigue tus pedidos en línea</p>
        </div>

        <!-- Nombre -->
        <div class="mb-4">
          <label for="signup-name" class="text-xs font-semibold text-zinc-300 block mb-1.5">Nombre completo</label>
          <div class="ops-input-shell">
            <lucide-icon name="user" class="w-4 h-4 text-zinc-400 shrink-0" />
            <input
              id="signup-name"
              type="text"
              formControlName="name"
              autocomplete="name"
              class="w-full bg-transparent outline-none text-base sm:text-sm text-zinc-100 placeholder:text-zinc-500"
              placeholder="Tu nombre completo"
            />
          </div>
          @if (name?.touched && name?.errors?.['required']) {
            <p class="text-xs text-red-400 mt-1">El nombre es obligatorio</p>
          }
          @if (name?.touched && name?.errors?.['minlength']) {
            <p class="text-xs text-red-400 mt-1">Mínimo 2 caracteres</p>
          }
        </div>

        <!-- Teléfono / WhatsApp -->
        <div class="mb-4">
          <label for="signup-phone" class="text-xs font-semibold text-zinc-300 block mb-1.5">Teléfono / WhatsApp</label>
          <div class="ops-input-shell">
            <lucide-icon name="phone" class="w-4 h-4 text-zinc-400 shrink-0" />
            <input
              id="signup-phone"
              type="tel"
              inputmode="tel"
              formControlName="telefono"
              autocomplete="tel"
              class="w-full bg-transparent outline-none text-base sm:text-sm text-zinc-100 placeholder:text-zinc-500 ops-tabular"
              placeholder="951 123 4567"
            />
          </div>
          @if (telefono?.touched && telefono?.errors?.['required']) {
            <p class="text-xs text-red-400 mt-1">El teléfono es obligatorio</p>
          }
          @if (telefono?.touched && telefono?.errors?.['pattern']) {
            <p class="text-xs text-red-400 mt-1">Ingresa un número válido (10 dígitos o 7 a 15 dígitos)</p>
          }
        </div>

        <!-- Email -->
        <div class="mb-4">
          <label for="signup-email" class="text-xs font-semibold text-zinc-300 block mb-1.5">Correo</label>
          <div class="ops-input-shell">
            <lucide-icon name="mail" class="w-4 h-4 text-zinc-400 shrink-0" />
            <input
              id="signup-email"
              type="email"
              formControlName="email"
              autocomplete="email"
              autocapitalize="none"
              autocorrect="off"
              class="w-full bg-transparent outline-none text-base sm:text-sm text-zinc-100 placeholder:text-zinc-500"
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
        <div class="mb-4">
          <label for="signup-password" class="text-xs font-semibold text-zinc-300 block mb-1.5">Contraseña</label>
          <div class="ops-input-shell">
            <lucide-icon name="lock" class="w-4 h-4 text-zinc-400 shrink-0" />
            <input
              id="signup-password"
              [type]="showPassword() ? 'text' : 'password'"
              formControlName="password"
              autocomplete="new-password"
              class="w-full bg-transparent outline-none text-base sm:text-sm text-zinc-100 placeholder:text-zinc-500"
              placeholder="••••••••"
            />
            <button
              type="button"
              (click)="togglePassword()"
              [attr.aria-label]="showPassword() ? 'Ocultar contraseña' : 'Ver contraseña'"
              class="min-w-[40px] min-h-[40px] -mr-2 inline-flex items-center justify-center rounded-lg text-zinc-400 hover:text-zinc-100 transition-colors cursor-pointer"
            >
              <lucide-icon
                [name]="showPassword() ? 'eye-off' : 'eye'"
                class="w-4 h-4"
              />
            </button>
          </div>
          @if (password?.touched && password?.errors?.['required']) {
            <p class="text-xs text-red-400 mt-1">La contraseña es obligatoria</p>
          }
          @if (password?.touched && (password?.errors?.['minlength'] || password?.errors?.['pattern'])) {
            <p class="text-xs text-red-400 mt-1">
              Mínimo 8 caracteres con mayúsculas, minúsculas y al menos un número.
            </p>
          }
          <ul class="text-xs space-y-1 bg-[#0B0B0D] border border-white/8 rounded-xl p-2.5 text-zinc-400 mt-2">
            <li [class.text-emerald-400]="policy().hasMinLength">• Al menos 8 caracteres</li>
            <li [class.text-emerald-400]="policy().hasUpperAndLower">• Mayúsculas y minúsculas</li>
            <li [class.text-emerald-400]="policy().hasDigit">• Al menos un número</li>
          </ul>
        </div>

        <!-- Confirm Password -->
        <div class="mb-5">
          <label for="signup-confirm-password" class="text-xs font-semibold text-zinc-300 block mb-1.5">Confirmar contraseña</label>
          <div class="ops-input-shell">
            <lucide-icon name="lock" class="w-4 h-4 text-zinc-400 shrink-0" />
            <input
              id="signup-confirm-password"
              [type]="showConfirmPassword() ? 'text' : 'password'"
              formControlName="confirmPassword"
              autocomplete="new-password"
              class="w-full bg-transparent outline-none text-base sm:text-sm text-zinc-100 placeholder:text-zinc-500"
              placeholder="••••••••"
            />
            <button
              type="button"
              (click)="toggleConfirmPassword()"
              [attr.aria-label]="showConfirmPassword() ? 'Ocultar confirmación' : 'Ver confirmación'"
              class="min-w-[40px] min-h-[40px] -mr-2 inline-flex items-center justify-center rounded-lg text-zinc-400 hover:text-zinc-100 transition-colors cursor-pointer"
            >
              <lucide-icon
                [name]="showConfirmPassword() ? 'eye-off' : 'eye'"
                class="w-4 h-4"
              />
            </button>
          </div>
          @if (form.errors?.['passwordMismatch'] && confirmPassword?.touched) {
            <p class="text-xs text-red-400 mt-1">Las contraseñas no coinciden</p>
          }
        </div>

        <div class="mb-5">
          <app-turnstile-widget
            theme="dark"
            (tokenChange)="captchaToken.set($event)"
            (statusChange)="captchaStatus.set($event)"
          ></app-turnstile-widget>
        </div>

        <button
          type="submit"
          [disabled]="form.invalid || loading()"
          class="ops-btn-primary w-full text-sm"
        >
          {{ loading() ? 'Creando cuenta...' : 'Registrar' }}
        </button>

        <p class="text-sm text-center text-zinc-400 mt-5">
          ¿Ya tienes cuenta?
          <a
            routerLink="/auth/log-in"
            queryParamsHandling="preserve"
            class="text-[#FFB300] hover:text-[#FFC233] font-semibold ml-1 inline-flex items-center min-h-[36px]"
          >
            Inicia sesión
          </a>
        </p>

        <p class="text-xs text-center text-zinc-500 mt-2">
          <a routerLink="/menu" class="inline-flex items-center min-h-[36px] hover:text-zinc-300 transition-colors">
            ← Continuar viendo el menú como invitado
          </a>
        </p>
      </form>
    </div>
  `,
})
export default class SignUp {
  private fb = inject(FormBuilder);
  private authService = inject(AuthService);
  private toastService = inject(ToastService);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private platformId = inject(PLATFORM_ID);

  private turnstileWidget = viewChild(TurnstileWidgetComponent);

  loading = signal(false);
  showPassword = signal(false);
  showConfirmPassword = signal(false);
  captchaToken = signal<string | null>(null);
  captchaStatus = signal<TurnstileStatus>('loading');
  private readonly passwordDraft = signal('');
  readonly policy = computed(() => evaluatePasswordPolicy(this.passwordDraft()));

  form = this.fb.group<SignUpForm>(
    {
      name: this.fb.control(null, [
        Validators.required,
        Validators.minLength(2),
        Validators.maxLength(80),
      ]),
      telefono: this.fb.control(null, [
        Validators.required,
        Validators.pattern(/^[+0-9() -]{7,20}$/),
        Validators.maxLength(20),
      ]),
      email: this.fb.control(null, [
        Validators.required,
        Validators.pattern(/^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-z]{2,}$/),
        Validators.maxLength(100),
      ]),
      password: this.fb.control(null, [
        Validators.required,
        Validators.minLength(8),
        Validators.pattern(PASSWORD_POLICY_REGEX),
        Validators.maxLength(72),
      ]),
      confirmPassword: this.fb.control(null, Validators.required),
    },
    { validators: this.passwordMatchValidator },
  );

  constructor() {
    this.form.controls.password.valueChanges
      .pipe(takeUntilDestroyed())
      .subscribe((v) => this.passwordDraft.set(v ?? ''));
  }

  passwordMatchValidator(control: AbstractControl): ValidationErrors | null {
    const password = control.get('password')?.value;
    const confirmPassword = control.get('confirmPassword')?.value;
    if (!password || !confirmPassword) return null;
    return password === confirmPassword ? null : { passwordMismatch: true };
  }

  get name() {
    return this.form.get('name');
  }

  get telefono() {
    return this.form.get('telefono');
  }

  get email() {
    return this.form.get('email');
  }

  get password() {
    return this.form.get('password');
  }

  get confirmPassword() {
    return this.form.get('confirmPassword');
  }
  togglePassword() {
    this.showPassword.update((v) => !v);
  }
  toggleConfirmPassword() {
    this.showConfirmPassword.update((v) => !v);
  }
  async submit() {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }

    const token = this.captchaToken();
    if (!token && this.captchaStatus() !== 'error') {
      this.toastService.show('Completa la verificación de seguridad primero.', 'warning');
      return;
    }

    this.loading.set(true);

    try {
      const emailVal = (this.form.value.email ?? '').trim();
      const rawPhone = (this.form.value.telefono ?? '').trim();
      const digits = rawPhone.replace(/\D/g, '');
      if (digits.length < 7 || digits.length > 15) {
        this.toastService.show('El teléfono debe contener entre 7 y 15 dígitos.', 'warning');
        return;
      }

      const { data, error } = await this.authService.signUp({
        email: emailVal,
        password: this.form.value.password!,
        name: this.form.value.name ?? undefined,
        telefono: rawPhone,
        captchaToken: token ?? undefined,
      });

      this.turnstileWidget()?.reset();
      this.captchaToken.set(null);

      if (error) throw error;

      const returnUrl = isPlatformBrowser(this.platformId)
        ? this.route.snapshot.queryParamMap.get('returnUrl')
        : null;

      if (data?.session) {
        await this.authService.refreshProfile();
        this.toastService.show('¡Cuenta creada correctamente!', 'success');
        await this.router.navigateByUrl(
          returnUrl && returnUrl.startsWith('/') && !returnUrl.startsWith('//') ? returnUrl : '/menu'
        );
        return;
      }

      this.toastService.show(
        'Te enviamos un código de 6 dígitos a tu correo para activar tu cuenta.',
        'success',
      );

      await this.router.navigate(['/auth/verify-otp'], {
        queryParams: {
          email: emailVal,
          type: 'signup',
          ...(returnUrl ? { returnUrl } : {}),
        },
        state: {
          email: emailVal,
          returnUrl,
          autoSent: true,
        },
      });
    } catch (error: any) {
      this.turnstileWidget()?.reset();
      this.captchaToken.set(null);
      this.toastService.show(
        error?.message || 'Error al registrar usuario',
        'error',
      );

      this.password?.reset();
      this.confirmPassword?.reset();
    } finally {
      this.loading.set(false);
    }
  }
}