import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  PLATFORM_ID,
  computed,
  effect,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { CommonModule, isPlatformBrowser } from '@angular/common';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { LucideAngularModule } from 'lucide-angular';
import {
  AuthService,
  MANAGER_ROLES,
  POS_ROLES,
  USER_ROLE_LABELS,
} from '@auth/data-access/auth.services';
import {
  PASSWORD_POLICY_REGEX,
  evaluatePasswordPolicy,
  mapPasswordUpdateError,
  passwordsMatchValidator,
} from '@auth/utils/password-policy';
import { CashRegisterService } from '@core/services/cash-register.service';
import { ToastService } from '@core/services/toast.service';
import { Navbar } from '@shared/components/navbar/navbar';
import {
  TurnstileStatus,
  TurnstileWidgetComponent,
} from '@shared/components/turnstile-widget/turnstile-widget';

type StaffProfileTab = 'profile' | 'security';

interface RoleCapability {
  label: string;
  description: string;
  granted: boolean;
}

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

      <main class="max-w-4xl mx-auto px-4 sm:px-6 py-5 sm:py-8 space-y-5 sm:space-y-6">
        <!-- Barra superior fija y compacta: siempre arriba, nunca debajo del perfil -->
        <div class="flex items-center justify-between gap-3">
          <a
            routerLink="/home"
            class="px-3.5 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-200 text-xs sm:text-sm font-semibold transition inline-flex items-center gap-2 shrink-0"
          >
            <lucide-icon name="arrow-left" class="w-4 h-4 text-amber-400"></lucide-icon>
            <span>Volver al inicio</span>
          </a>

          <span class="px-3 py-1.5 rounded-full bg-zinc-900/90 border border-zinc-800 text-[11px] font-medium text-zinc-400 truncate">
            Cuenta Interna · POS
          </span>
        </div>

        <!-- Hero de identidad moderno -->
        <section class="bg-linear-to-br from-zinc-900 via-zinc-900 to-zinc-950 border border-zinc-800 rounded-2xl p-5 sm:p-6 shadow-xl space-y-5">
          <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div class="flex items-center gap-4 min-w-0">
              <div class="relative shrink-0">
                <div class="w-16 h-16 rounded-2xl bg-amber-500 text-zinc-950 font-black text-xl flex items-center justify-center shadow-lg shadow-amber-500/15">
                  {{ initials() }}
                </div>
                <span
                  class="absolute -bottom-1 -right-1 w-4 h-4 rounded-full bg-emerald-500 border-2 border-zinc-900"
                  title="Cuenta activa"
                ></span>
              </div>

              <div class="min-w-0 space-y-1">
                <h1 class="text-xl sm:text-2xl font-bold text-white tracking-tight truncate">
                  {{ displayName() }}
                </h1>
                <div class="flex flex-wrap items-center gap-2">
                  <span class="px-2.5 py-0.5 rounded-full bg-amber-500/15 border border-amber-500/30 text-amber-300 text-xs font-semibold">
                    {{ roleLabel() }}
                  </span>
                  <span class="px-2.5 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-xs font-medium">
                    Acceso activo
                  </span>
                </div>
              </div>
            </div>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-4 border-t border-zinc-800/80">
            <div class="rounded-xl bg-zinc-950/60 border border-zinc-800/80 px-3.5 py-2.5 min-w-0">
              <p class="text-[10px] uppercase tracking-wider text-zinc-500 font-semibold flex items-center gap-1.5">
                <lucide-icon name="mail" class="w-3 h-3 text-zinc-400"></lucide-icon>
                <span>Correo de acceso</span>
              </p>
              <p class="text-xs sm:text-sm text-zinc-200 font-medium truncate mt-0.5">
                {{ displayEmail() || 'No disponible' }}
              </p>
            </div>

            <div class="rounded-xl bg-zinc-950/60 border border-zinc-800/80 px-3.5 py-2.5 min-w-0">
              <p class="text-[10px] uppercase tracking-wider text-zinc-500 font-semibold flex items-center gap-1.5">
                <lucide-icon name="phone" class="w-3 h-3 text-zinc-400"></lucide-icon>
                <span>Teléfono</span>
              </p>
              @if (hasPhone()) {
                <p class="text-xs sm:text-sm text-zinc-200 font-medium truncate mt-0.5">
                  {{ rawPhone() }}
                </p>
              } @else {
                <button
                  type="button"
                  (click)="activeTab.set('profile')"
                  class="text-xs text-amber-400 hover:text-amber-300 font-semibold mt-0.5 underline cursor-pointer text-left"
                >
                  Agregar teléfono ahora
                </button>
              }
            </div>

            <div class="rounded-xl bg-zinc-950/60 border border-zinc-800/80 px-3.5 py-2.5 min-w-0">
              <p class="text-[10px] uppercase tracking-wider text-zinc-500 font-semibold flex items-center gap-1.5">
                <lucide-icon name="shield-check" class="w-3 h-3 text-zinc-400"></lucide-icon>
                <span>Alcance del puesto</span>
              </p>
              <p class="text-xs sm:text-sm text-zinc-200 font-medium truncate mt-0.5">
                {{ roleSummary() }}
              </p>
            </div>
          </div>
        </section>

        <!-- Navegación por pestañas moderna (Datos personales | Seguridad) -->
        <div
          role="tablist"
          aria-label="Secciones de configuración de perfil"
          class="grid grid-cols-2 sm:inline-flex w-full sm:w-auto p-1 rounded-2xl bg-zinc-900 border border-zinc-800 gap-1"
        >
          <button
            type="button"
            role="tab"
            [attr.aria-selected]="activeTab() === 'profile'"
            (click)="activeTab.set('profile')"
            class="px-4 py-2.5 rounded-xl text-xs sm:text-sm font-semibold transition flex items-center justify-center gap-2 cursor-pointer"
            [class]="
              activeTab() === 'profile'
                ? 'bg-amber-500 text-zinc-950 shadow-sm'
                : 'text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800/60'
            "
          >
            <lucide-icon name="user" class="w-4 h-4 shrink-0"></lucide-icon>
            <span>Datos personales</span>
          </button>

          <button
            type="button"
            role="tab"
            [attr.aria-selected]="activeTab() === 'security'"
            (click)="activeTab.set('security')"
            class="px-4 py-2.5 rounded-xl text-xs sm:text-sm font-semibold transition flex items-center justify-center gap-2 cursor-pointer"
            [class]="
              activeTab() === 'security'
                ? 'bg-amber-500 text-zinc-950 shadow-sm'
                : 'text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800/60'
            "
          >
            <lucide-icon name="key-round" class="w-4 h-4 shrink-0"></lucide-icon>
            <span>Seguridad y clave</span>
          </button>
        </div>

        <!-- TAB 1: DATOS PERSONALES Y PERMISOS -->
        @if (activeTab() === 'profile') {
          <div class="space-y-6">
            <section class="bg-zinc-900/70 border border-zinc-800 rounded-2xl p-5 sm:p-7 space-y-6">
              <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pb-4 border-b border-zinc-800/80">
                <div>
                  <h2 class="text-base sm:text-lg font-bold text-white">Información personal</h2>
                  <p class="text-xs sm:text-sm text-zinc-400 mt-0.5">
                    Actualiza tu nombre visible en el sistema y tu teléfono de contacto operativo.
                  </p>
                </div>
                @if (!hasPhone()) {
                  <span class="px-2.5 py-1 rounded-full bg-amber-500/15 border border-amber-500/30 text-amber-300 text-[11px] font-semibold self-start sm:self-auto">
                    Teléfono pendiente
                  </span>
                }
              </div>

              @if (profileError()) {
                <div class="rounded-xl bg-red-500/10 border border-red-500/30 px-4 py-3 text-xs text-red-300">
                  {{ profileError() }}
                </div>
              }

              <form [formGroup]="profileForm" (ngSubmit)="submitProfileUpdate()" class="space-y-5">
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-4 sm:gap-5">
                  <div>
                    <label for="staff-prof-name" class="block text-xs font-semibold text-zinc-300 mb-1.5">
                      Nombre completo
                    </label>
                    <div class="flex items-center gap-2.5 bg-zinc-950/80 border border-zinc-700/80 focus-within:border-amber-500 px-3.5 py-3 rounded-xl transition">
                      <lucide-icon name="user" class="w-4 h-4 text-zinc-400 shrink-0"></lucide-icon>
                      <input
                        id="staff-prof-name"
                        type="text"
                        formControlName="nombre_completo"
                        autocomplete="name"
                        placeholder="Tu nombre completo"
                        class="w-full bg-transparent outline-none text-sm text-zinc-100"
                      />
                    </div>
                    @if (profileForm.controls.nombre_completo.touched && profileForm.controls.nombre_completo.invalid) {
                      <p class="text-xs text-red-400 mt-1">
                        Ingresa entre 2 y 120 caracteres.
                      </p>
                    }
                  </div>

                  <div>
                    <label for="staff-prof-phone" class="block text-xs font-semibold text-zinc-300 mb-1.5">
                      Teléfono / WhatsApp
                    </label>
                    <div class="flex items-center gap-2.5 bg-zinc-950/80 border border-zinc-700/80 focus-within:border-amber-500 px-3.5 py-3 rounded-xl transition">
                      <lucide-icon name="phone" class="w-4 h-4 text-zinc-400 shrink-0"></lucide-icon>
                      <input
                        id="staff-prof-phone"
                        type="tel"
                        formControlName="telefono"
                        autocomplete="tel"
                        placeholder="Ej. 951 123 4567"
                        class="w-full bg-transparent outline-none text-sm text-zinc-100"
                      />
                    </div>
                    @if (profileForm.controls.telefono.touched && profileForm.controls.telefono.invalid) {
                      <p class="text-xs text-red-400 mt-1">
                        Ingresa un teléfono válido (7 a 15 dígitos) o déjalo vacío.
                      </p>
                    } @else {
                      <p class="text-[11px] text-zinc-500 mt-1">
                        Opcional · Visible para coordinación del equipo en turno.
                      </p>
                    }
                  </div>
                </div>

                <!-- Campos protegidos (solo lectura con explicación clara) -->
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
                  <div class="rounded-xl bg-zinc-950/50 border border-zinc-800/80 px-3.5 py-3 space-y-1">
                    <div class="flex items-center justify-between gap-2">
                      <span class="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                        Correo de acceso
                      </span>
                      <lucide-icon name="lock" class="w-3.5 h-3.5 text-zinc-500"></lucide-icon>
                    </div>
                    <p class="text-sm text-zinc-300 break-all">{{ displayEmail() || 'No disponible' }}</p>
                    <p class="text-[11px] text-zinc-500">Vinculado a tu cuenta de autenticación.</p>
                  </div>

                  <div class="rounded-xl bg-zinc-950/50 border border-zinc-800/80 px-3.5 py-3 space-y-1">
                    <div class="flex items-center justify-between gap-2">
                      <span class="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                        Rol asignado
                      </span>
                      <lucide-icon name="shield" class="w-3.5 h-3.5 text-amber-400/70"></lucide-icon>
                    </div>
                    <p class="text-sm text-amber-300 font-semibold">{{ roleLabel() }}</p>
                    <p class="text-[11px] text-zinc-500">Solo un administrador puede modificar roles.</p>
                  </div>
                </div>

                <div class="pt-3 border-t border-zinc-800/80 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                  <p class="text-xs text-zinc-500">
                    Los cambios se reflejan al instante en tu sesión actual.
                  </p>
                  <button
                    type="submit"
                    [disabled]="profileForm.invalid || profileBusy()"
                    class="w-full sm:w-auto sm:min-w-[230px] px-6 py-3 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:bg-zinc-800 disabled:text-zinc-500 text-zinc-950 text-sm font-bold transition inline-flex items-center justify-center gap-2 cursor-pointer"
                  >
                    @if (profileBusy()) {
                      <lucide-icon name="loader-2" class="w-4 h-4 animate-spin"></lucide-icon>
                      <span>Guardando cambios...</span>
                    } @else {
                      <lucide-icon name="check" class="w-4 h-4"></lucide-icon>
                      <span>Guardar cambios</span>
                    }
                  </button>
                </div>
              </form>
            </section>

            <!-- Mapa claro de permisos por rol -->
            <section class="bg-zinc-900/50 border border-zinc-800 rounded-2xl p-5 sm:p-6 space-y-4">
              <div class="flex items-center gap-2.5">
                <lucide-icon name="shield-check" class="w-5 h-5 text-amber-400 shrink-0"></lucide-icon>
                <div>
                  <h3 class="text-sm sm:text-base font-bold text-white">Permisos de tu puesto ({{ roleLabel() }})</h3>
                  <p class="text-xs text-zinc-400">Resumen de módulos habilitados para esta cuenta.</p>
                </div>
              </div>

              <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                @for (cap of roleCapabilities(); track cap.label) {
                  <div
                    class="rounded-xl border px-3.5 py-3 flex items-start gap-3"
                    [class]="
                      cap.granted
                        ? 'bg-emerald-500/5 border-emerald-500/20'
                        : 'bg-zinc-950/40 border-zinc-800/70 opacity-60'
                    "
                  >
                    <lucide-icon
                      [name]="cap.granted ? 'check' : 'lock'"
                      class="w-4 h-4 mt-0.5 shrink-0"
                      [class]="cap.granted ? 'text-emerald-400' : 'text-zinc-500'"
                    ></lucide-icon>
                    <div class="min-w-0">
                      <p class="text-xs sm:text-sm font-semibold text-zinc-200">{{ cap.label }}</p>
                      <p class="text-[11px] text-zinc-400 mt-0.5">{{ cap.description }}</p>
                    </div>
                  </div>
                }
              </div>
            </section>
          </div>
        }

        <!-- TAB 2: SEGURIDAD Y CAMBIO DE CONTRASEÑA -->
        @if (activeTab() === 'security') {
          <section class="bg-zinc-900/70 border border-zinc-800 rounded-2xl p-5 sm:p-7 space-y-6">
            <div class="flex items-start gap-3 pb-4 border-b border-zinc-800/80">
              <div class="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-400 flex items-center justify-center shrink-0">
                <lucide-icon name="key-round" class="w-5 h-5"></lucide-icon>
              </div>
              <div>
                <h2 class="text-base sm:text-lg font-bold text-white">Cambiar mi contraseña</h2>
                <p class="text-xs sm:text-sm text-zinc-400 mt-0.5">
                  Confirma tu contraseña actual y define una nueva clave segura para proteger tu acceso al POS.
                </p>
              </div>
            </div>

            @if (errorMessage()) {
              <div class="rounded-xl bg-red-500/10 border border-red-500/30 px-4 py-3 text-xs text-red-300">
                {{ errorMessage() }}
              </div>
            }

            <form [formGroup]="passwordForm" (ngSubmit)="submitPasswordChange()" class="space-y-5">
              <div>
                <label for="staff-current-pass" class="block text-xs font-semibold text-zinc-300 mb-1.5">
                  Contraseña actual
                </label>
                <div class="flex items-center gap-2.5 bg-zinc-950/80 border border-zinc-700/80 focus-within:border-amber-500 px-3.5 py-3 rounded-xl transition">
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

              <div class="grid grid-cols-1 sm:grid-cols-2 gap-4 sm:gap-5">
                <div>
                  <label for="staff-new-pass" class="block text-xs font-semibold text-zinc-300 mb-1.5">
                    Nueva contraseña
                  </label>
                  <div class="flex items-center gap-2.5 bg-zinc-950/80 border border-zinc-700/80 focus-within:border-amber-500 px-3.5 py-3 rounded-xl transition">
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
                  <div class="flex items-center gap-2.5 bg-zinc-950/80 border border-zinc-700/80 focus-within:border-amber-500 px-3.5 py-3 rounded-xl transition">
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

              <div class="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
                <div
                  class="px-3 py-2 rounded-xl border bg-zinc-950/60 transition"
                  [class]="policy().hasMinLength ? 'border-emerald-500/30 text-emerald-300' : 'border-zinc-800 text-zinc-400'"
                >
                  • Mínimo 8 caracteres
                </div>
                <div
                  class="px-3 py-2 rounded-xl border bg-zinc-950/60 transition"
                  [class]="policy().hasUpperAndLower ? 'border-emerald-500/30 text-emerald-300' : 'border-zinc-800 text-zinc-400'"
                >
                  • Mayúsculas y minúsculas
                </div>
                <div
                  class="px-3 py-2 rounded-xl border bg-zinc-950/60 transition"
                  [class]="policy().hasDigit ? 'border-emerald-500/30 text-emerald-300' : 'border-zinc-800 text-zinc-400'"
                >
                  • Al menos un número
                </div>
              </div>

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
                      class="w-full sm:w-44 px-4 py-2.5 rounded-xl bg-zinc-950 border border-amber-500/40 text-center font-mono text-base tracking-[0.35em] text-white outline-none focus:border-amber-400"
                    />

                    <button
                      type="button"
                      (click)="resendReauthCode()"
                      [disabled]="busy() || cooldownSeconds() > 0"
                      class="px-3.5 py-2.5 rounded-xl border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 text-xs font-semibold text-zinc-200 disabled:opacity-50 cursor-pointer"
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

              <div class="pt-3 border-t border-zinc-800/80 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <p class="text-xs text-zinc-500">
                  Si olvidaste tu contraseña al entrar, usa recuperación por código OTP en el login.
                </p>

                <button
                  type="submit"
                  [disabled]="passwordForm.invalid || busy() || (needsReauthOtp() && otpNonce().length !== 6)"
                  class="w-full sm:w-auto sm:min-w-[260px] px-6 py-3 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:bg-zinc-800 disabled:text-zinc-500 text-zinc-950 text-sm font-bold transition inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  @if (busy()) {
                    <lucide-icon name="loader-2" class="w-4 h-4 animate-spin"></lucide-icon>
                    <span>Actualizando contraseña...</span>
                  } @else {
                    <lucide-icon name="check" class="w-4 h-4"></lucide-icon>
                    <span>{{ needsReauthOtp() ? 'Confirmar y actualizar contraseña' : 'Actualizar contraseña' }}</span>
                  }
                </button>
              </div>
            </form>
          </section>

          @if (isAdminOrManager()) {
            <section class="bg-zinc-900 border border-zinc-800 rounded-2xl p-6 space-y-5">
              <div class="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 class="text-base font-bold text-white flex items-center gap-2">
                    <lucide-icon name="key-round" class="w-4 h-4 text-amber-400"></lucide-icon>
                    PIN de Autorización POS
                  </h2>
                  <p class="text-xs text-zinc-400 mt-1 leading-relaxed">
                    Código numérico personal (4 a 6 dígitos) para aprobar descuentos, cortesías, retiros o cancelaciones cuando un cajero o mesero los solicita en su terminal. (Cuando tú operas desde tu cuenta de Gerente/Admin, apruebas directo indicando el motivo).
                  </p>
                </div>

                @if (pinStatus(); as status) {
                  <span
                    class="px-3 py-1 rounded-full text-xs font-bold border"
                    [class]="status.tiene_pin
                      ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                      : 'bg-amber-500/10 border-amber-500/30 text-amber-300'"
                  >
                    {{ status.tiene_pin ? 'PIN Activo' : 'Sin Configurar' }}
                  </span>
                }
              </div>

              @if (pinStatus()?.bloqueado_hasta) {
                <div class="rounded-xl px-4 py-3 bg-red-500/10 border border-red-500/30 text-xs text-red-200 flex items-center gap-2">
                  <lucide-icon name="shield-alert" class="w-4 h-4 text-red-400 shrink-0"></lucide-icon>
                  <span>
                    Tu PIN está bloqueado temporalmente por intentos fallidos hasta
                    <strong>{{ pinStatus()!.bloqueado_hasta }}</strong>. Puedes establecer uno nuevo para desbloquearlo.
                  </span>
                </div>
              }

              <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label class="block text-xs font-semibold text-zinc-300 mb-1.5">
                    Nuevo PIN POS (4 a 6 dígitos)
                  </label>
                  <input
                    [type]="showPin() ? 'text' : 'password'"
                    inputmode="numeric"
                    maxlength="6"
                    [value]="pinDraft()"
                    (input)="onPinDraftInput($event)"
                    placeholder="Ej. 4829"
                    class="w-full px-3.5 py-2.5 rounded-xl bg-zinc-950 border border-zinc-800 text-sm font-mono tracking-widest text-white focus:outline-none focus:border-amber-400"
                  />
                </div>
                <div>
                  <label class="block text-xs font-semibold text-zinc-300 mb-1.5">
                    Confirmar PIN POS
                  </label>
                  <div class="flex gap-2">
                    <input
                      [type]="showPin() ? 'text' : 'password'"
                      inputmode="numeric"
                      maxlength="6"
                      [value]="pinConfirm()"
                      (input)="onPinConfirmInput($event)"
                      placeholder="Repite el PIN"
                      class="w-full px-3.5 py-2.5 rounded-xl bg-zinc-950 border border-zinc-800 text-sm font-mono tracking-widest text-white focus:outline-none focus:border-amber-400"
                    />
                    <button
                      type="button"
                      (click)="showPin.set(!showPin())"
                      class="px-3 rounded-xl bg-zinc-950 border border-zinc-800 text-zinc-400 hover:text-white cursor-pointer"
                      aria-label="Mostrar u ocultar PIN"
                    >
                      <lucide-icon [name]="showPin() ? 'eye-off' : 'eye'" class="w-4 h-4"></lucide-icon>
                    </button>
                  </div>
                </div>
              </div>

              @if (pinError()) {
                <p class="text-xs text-red-400 font-medium">{{ pinError() }}</p>
              }

              <div class="flex justify-end">
                <button
                  type="button"
                  (click)="saveSupervisorPin()"
                  [disabled]="pinBusy() || pinDraft().length < 4 || pinDraft() !== pinConfirm()"
                  class="px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:bg-zinc-800 disabled:text-zinc-500 text-zinc-950 text-xs font-bold uppercase tracking-wider transition flex items-center gap-2 cursor-pointer"
                >
                  @if (pinBusy()) {
                    <lucide-icon name="loader-2" class="w-4 h-4 animate-spin"></lucide-icon>
                    <span>Guardando PIN...</span>
                  } @else {
                    <lucide-icon name="key-round" class="w-4 h-4"></lucide-icon>
                    <span>{{ pinStatus()?.tiene_pin ? 'Actualizar PIN POS' : 'Configurar PIN POS' }}</span>
                  }
                </button>
              </div>
            </section>
          }
        }
      </main>
    </div>
  `,
})
export default class StaffProfilePage {
  private readonly fb = inject(FormBuilder);
  private readonly authService = inject(AuthService);
  private readonly cashRegisterService = inject(CashRegisterService);
  private readonly toastService = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly platformId = inject(PLATFORM_ID);

  private readonly turnstileWidget = viewChild(TurnstileWidgetComponent);

  readonly activeTab = signal<StaffProfileTab>('profile');
  readonly profileBusy = signal(false);
  readonly profileError = signal<string | null>(null);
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
  readonly isAdminOrManager = this.authService.isAdminOrManager;
  readonly pinStatus = this.cashRegisterService.pinStatus;
  readonly pinDraft = signal('');
  readonly pinConfirm = signal('');
  readonly showPin = signal(false);
  readonly pinBusy = signal(false);
  readonly pinError = signal<string | null>(null);
  private timerId: ReturnType<typeof setInterval> | null = null;

  readonly profileForm = this.fb.nonNullable.group({
    nombre_completo: ['', [Validators.required, Validators.minLength(2), Validators.maxLength(120)]],
    telefono: ['', [Validators.pattern(/^$|^[+0-9() -]{7,20}$/), Validators.maxLength(20)]],
  });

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

  readonly rawPhone = computed(() => {
    return this.authService.profile()?.telefono?.trim() || '';
  });

  readonly hasPhone = computed(() => this.rawPhone().length > 0);

  readonly roleLabel = computed(() => {
    const role = this.authService.profile()?.rol;
    return role ? (USER_ROLE_LABELS[role] ?? role) : 'Personal';
  });

  readonly roleSummary = computed(() => {
    const role = this.authService.profile()?.rol;
    switch (role) {
      case 'admin':
        return 'Control total y administración';
      case 'gerente':
        return 'Catálogo, ventas y operación POS';
      case 'cajero':
        return 'Comandas, cobros y pedidos';
      case 'mesero':
        return 'Toma de órdenes y servicio';
      case 'cocinero':
        return 'Preparación en cocina';
      default:
        return 'Personal operativo';
    }
  });

  readonly roleCapabilities = computed<RoleCapability[]>(() => {
    const role = this.authService.profile()?.rol;
    const isPos = !!role && POS_ROLES.includes(role);
    const isMgr = !!role && MANAGER_ROLES.includes(role);
    const isAdmin = role === 'admin';

    return [
      {
        label: 'Operación de comandas y pedidos',
        description: 'Crear órdenes internas, gestionar mesas, llevar y pedidos web.',
        granted: isPos,
      },
      {
        label: 'Catálogo, productos y modificadores',
        description: 'Administrar menú, precios, disponibilidad y categorías.',
        granted: isMgr,
      },
      {
        label: 'Panel de ventas y finanzas',
        description: 'Consultar reportes, márgenes, ingresos y estadísticas.',
        granted: isMgr,
      },
      {
        label: 'Gestión de personal y roles',
        description: 'Dar de alta cuentas de equipo, asignar roles y desactivar accesos.',
        granted: isAdmin,
      },
    ];
  });

  readonly initials = computed(() => {
    const parts = this.displayName().split(/\s+/).filter(Boolean);
    if (parts.length === 0) return 'NK';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[1][0]).toUpperCase();
  });

  readonly policy = computed(() => evaluatePasswordPolicy(this.passwordDraft()));

  constructor() {
    effect(() => {
      const prof = this.authService.profile();
      if (prof && !this.profileForm.dirty) {
        this.profileForm.patchValue(
          {
            nombre_completo: prof.nombre_completo || '',
            telefono: prof.telefono || '',
          },
          { emitEvent: false }
        );
      }
      if (isPlatformBrowser(this.platformId) && (prof?.rol === 'admin' || prof?.rol === 'gerente')) {
        void this.cashRegisterService.loadMyPinStatus();
      }
    });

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

  async submitProfileUpdate(): Promise<void> {
    if (this.profileForm.invalid) {
      this.profileForm.markAllAsTouched();
      return;
    }

    const raw = this.profileForm.getRawValue();
    const trimmedPhone = raw.telefono.trim();
    if (trimmedPhone) {
      const digits = trimmedPhone.replace(/\D/g, '');
      if (digits.length < 7 || digits.length > 15) {
        this.profileError.set('El teléfono debe contener entre 7 y 15 dígitos.');
        return;
      }
    }

    this.profileBusy.set(true);
    this.profileError.set(null);
    try {
      const { error } = await this.authService.updateStaffOwnProfile({
        nombre_completo: raw.nombre_completo,
        telefono: trimmedPhone || null,
      });

      if (error) {
        const msg = error.message || 'No se pudieron guardar los cambios de tu perfil.';
        this.profileError.set(msg);
        this.toastService.show(msg, 'error');
        return;
      }

      this.profileForm.markAsPristine();
      this.toastService.show('Datos de perfil actualizados correctamente.', 'success');
    } finally {
      this.profileBusy.set(false);
    }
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

  onPinDraftInput(event: Event): void {
    const input = event.target as HTMLInputElement;
    const clean = input.value.replace(/\D/g, '').slice(0, 6);
    input.value = clean;
    this.pinDraft.set(clean);
    this.pinError.set(null);
  }

  onPinConfirmInput(event: Event): void {
    const input = event.target as HTMLInputElement;
    const clean = input.value.replace(/\D/g, '').slice(0, 6);
    input.value = clean;
    this.pinConfirm.set(clean);
    this.pinError.set(null);
  }

  async saveSupervisorPin(): Promise<void> {
    if (this.pinBusy()) return;
    const pin = this.pinDraft().trim();
    const confirm = this.pinConfirm().trim();

    if (!/^\d{4,6}$/.test(pin)) {
      this.pinError.set('El PIN debe tener entre 4 y 6 dígitos numéricos.');
      return;
    }
    if (pin !== confirm) {
      this.pinError.set('Los PIN ingresados no coinciden.');
      return;
    }

    this.pinBusy.set(true);
    this.pinError.set(null);
    try {
      const res = await this.cashRegisterService.configurePin(pin);
      if (res.error) {
        this.pinError.set(res.error.message);
        this.toastService.show(res.error.message, 'error');
        return;
      }
      this.pinDraft.set('');
      this.pinConfirm.set('');
      this.toastService.show('PIN POS configurado correctamente.', 'success');
    } finally {
      this.pinBusy.set(false);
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
