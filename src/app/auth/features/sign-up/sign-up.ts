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
      class="min-h-screen flex items-center justify-center
             bg-linear-to-br from-zinc-950 via-zinc-900 to-black
             text-zinc-100 px-3 sm:px-4 py-8"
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
        <div class="text-center mb-6">
          <img
            loading="lazy"
            src="assets/logo/logo 2 nordicos.jpg"
            class="w-20 h-20 mx-auto mb-3 rounded-full object-cover"
            alt="Nórdicos Grill House"
          />
          <h1 class="text-3xl font-bold tracking-wide">Crear Cuenta</h1>
          <p class="text-sm text-zinc-400 mt-1">Guarda tus datos y sigue tus pedidos en línea</p>
        </div>

        <!-- Nombre -->
        <div class="mb-4">
          <label class="text-sm block mb-1">Nombre completo</label>
          <div
            class="flex items-center gap-3
                   bg-zinc-800/70
                   border border-transparent
                   focus-within:border-amber-500
                   px-4 py-3 rounded-2xl transition"
          >
            <lucide-icon name="user" class="w-5 h-5 text-zinc-400" />
            <input
              formControlName="name"
              autocomplete="name"
              class="w-full bg-transparent outline-none text-sm"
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
          <label class="text-sm block mb-1">Teléfono / WhatsApp</label>
          <div
            class="flex items-center gap-3
                   bg-zinc-800/70
                   border border-transparent
                   focus-within:border-amber-500
                   px-4 py-3 rounded-2xl transition"
          >
            <lucide-icon name="phone" class="w-5 h-5 text-zinc-400" />
            <input
              type="tel"
              formControlName="telefono"
              autocomplete="tel"
              class="w-full bg-transparent outline-none text-sm"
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
          <label class="text-sm block mb-1">Correo</label>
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
        <div class="mb-4">
          <label class="text-sm block mb-1">Contraseña</label>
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
              autocomplete="new-password"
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
          @if (password?.touched && (password?.errors?.['minlength'] || password?.errors?.['pattern'])) {
            <p class="text-xs text-red-400 mt-1">
              Mínimo 8 caracteres con mayúsculas, minúsculas y al menos un número.
            </p>
          }
          <ul class="text-[11px] space-y-1 bg-zinc-900/70 border border-zinc-800 rounded-xl p-2.5 text-zinc-400 mt-2">
            <li [class.text-emerald-400]="policy().hasMinLength">• Al menos 8 caracteres</li>
            <li [class.text-emerald-400]="policy().hasUpperAndLower">• Mayúsculas y minúsculas</li>
            <li [class.text-emerald-400]="policy().hasDigit">• Al menos un número</li>
          </ul>
        </div>

        <!-- Confirm Password -->
        <div class="mb-5">
          <label class="text-sm block mb-1">Confirmar contraseña</label>
          <div
            class="flex items-center gap-3
                   bg-zinc-800/70
                   border border-transparent
                   focus-within:border-amber-500
                   px-4 py-3 rounded-2xl transition"
          >
            <lucide-icon name="lock" class="w-5 h-5 text-zinc-400" />
            <input
              [type]="showConfirmPassword() ? 'text' : 'password'"
              formControlName="confirmPassword"
              autocomplete="new-password"
              class="w-full bg-transparent outline-none text-sm"
              placeholder="••••••••"
            />
            <button
              type="button"
              (click)="toggleConfirmPassword()"
              class="text-zinc-400 hover:text-amber-400 transition"
            >
              <lucide-icon
                [name]="showConfirmPassword() ? 'eye-off' : 'eye'"
                class="w-5 h-5"
              />
            </button>
          </div>
          @if (form.errors?.['passwordMismatch'] && confirmPassword?.touched) {
            <p class="text-xs text-red-400 mt-1">
              Las contraseñas no coinciden
            </p>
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
          class="w-full bg-amber-500 hover:bg-amber-400
                 disabled:bg-zinc-700 disabled:text-zinc-400
                 text-zinc-900 font-bold py-3
                 rounded-2xl transition cursor-pointer"
        >
          {{ loading() ? 'Creando cuenta...' : 'Registrar' }}
        </button>

        <p class="text-sm text-center text-zinc-400 mt-5">
          ¿Ya tienes cuenta?
          <a
            routerLink="/auth/log-in"
            queryParamsHandling="preserve"
            class="text-amber-400 hover:text-amber-300 font-semibold ml-1 inline-block py-1"
          >
            Inicia sesión
          </a>
        </p>

        <p class="text-xs text-center text-zinc-500 mt-3">
          <a routerLink="/menu" class="hover:text-zinc-300 transition">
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