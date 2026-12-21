import {
  ChangeDetectionStrategy,
  Component,
  HostListener,
  PLATFORM_ID,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { LucideAngularModule } from 'lucide-angular';
import { AuthService } from '@auth/data-access/auth.services';
import { CashRegisterService } from '@core/services/cash-register.service';

export interface SupervisorPinConfirmEvent {
  supervisorId: string | null;
  pin: string | null;
  motivo: string;
}

@Component({
  selector: 'app-supervisor-pin-modal',
  standalone: true,
  imports: [FormsModule, LucideAngularModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (isOpen()) {
      <div
        class="fixed inset-0 z-50 bg-black/75 flex items-end sm:items-center justify-center p-0 sm:p-4"
        role="dialog"
        aria-modal="true"
        aria-labelledby="supervisor-pin-modal-title"
        (click)="onCancel()"
      >
        <div
          (click)="$event.stopPropagation()"
          class="w-full max-w-md bg-[#131316] border-t sm:border border-white/14 rounded-t-2xl sm:rounded-2xl shadow-[0_24px_64px_rgba(0,0,0,0.75)] overflow-hidden text-zinc-100 flex flex-col max-h-[92dvh] pb-[max(0.5rem,env(safe-area-inset-bottom))]"
        >
          <!-- Header -->
          <div class="px-5 py-4 border-b border-white/8 flex items-start justify-between gap-3 shrink-0">
            <div class="flex items-start gap-3 min-w-0">
              <div
                class="w-10 h-10 rounded-xl bg-amber-500/12 border border-amber-500/25 flex items-center justify-center shrink-0"
              >
                <lucide-icon name="key-round" class="w-5 h-5 text-[#FFB300]" />
              </div>
              <div class="min-w-0">
                <h2 id="supervisor-pin-modal-title" class="text-base font-bold text-zinc-100 leading-tight">
                  {{ title() }}
                </h2>
                <p class="text-xs text-zinc-400 mt-0.5 leading-snug">{{ subtitle() }}</p>
              </div>
            </div>
            <button
              type="button"
              (click)="onCancel()"
              [disabled]="busy()"
              class="ops-btn-secondary w-11 px-0 shrink-0"
              aria-label="Cerrar autorización"
            >
              <lucide-icon name="x" class="w-4 h-4" />
            </button>
          </div>

          <div class="p-5 space-y-4 overflow-y-auto flex-1">
            @if (allowDirectSupervisor() && isSelfSupervisor()) {
              <div
                class="rounded-xl px-3.5 py-3 bg-emerald-500/10 border border-emerald-500/25 text-emerald-200 text-xs flex items-center gap-2.5"
              >
                <lucide-icon name="shield-check" class="w-4 h-4 text-emerald-400 shrink-0" />
                <span>
                  Tu sesión tiene rol <strong>{{ currentRoleLabel() }}</strong>; puedes aprobar
                  directamente sin teclear PIN, dejando constancia en bitácora con tu usuario.
                </span>
              </div>
            } @else {
              <!-- Selector de supervisor -->
              <div>
                <label for="sup-pin-authorizer" class="block text-xs font-semibold text-zinc-300 uppercase tracking-wider mb-1.5">
                  Supervisor que autoriza
                </label>
                @if (loadingAuthorizers()) {
                  <div class="text-xs text-zinc-400 py-2.5 flex items-center gap-2">
                    <lucide-icon name="loader-2" class="w-4 h-4 animate-spin text-[#FFB300]" />
                    Cargando supervisores autorizados...
                  </div>
                } @else if (authorizers().length === 0) {
                  <div
                    class="rounded-xl px-3.5 py-2.5 bg-red-500/10 border border-red-500/25 text-xs text-red-200"
                  >
                    No hay gerentes ni administradores activos disponibles para autorizar.
                  </div>
                } @else {
                  <select
                    id="sup-pin-authorizer"
                    [ngModel]="selectedSupervisorId()"
                    (ngModelChange)="selectedSupervisorId.set($event)"
                    class="w-full min-h-[44px] bg-[#0B0B0D] border border-white/14 rounded-xl px-3.5 text-base sm:text-sm text-zinc-100 focus:outline-none focus:border-[#FFB300]"
                  >
                    @for (sup of authorizers(); track sup.usuario_id) {
                      <option [value]="sup.usuario_id">
                        {{ sup.nombre_completo }} ({{ sup.rol === 'admin' ? 'Admin' : 'Gerente' }}){{
                          sup.tiene_pin ? '' : ' — Sin PIN configurado'
                        }}
                      </option>
                    }
                  </select>

                  @if (selectedSupervisor() && !selectedSupervisor()!.tiene_pin) {
                    <p class="mt-1.5 text-xs text-amber-300 flex items-center gap-1.5">
                      <lucide-icon name="alert-triangle" class="w-3.5 h-3.5 shrink-0" />
                      Este supervisor aún debe entrar a <strong>Mi Perfil → Seguridad y clave</strong> para crear su PIN POS de 4 a 6 dígitos.
                    </p>
                  }
                }
              </div>

              <!-- PIN + Teclado táctil -->
              <div>
                <div class="flex items-center justify-between mb-1.5">
                  <label for="sup-pin-input" class="text-xs font-semibold text-zinc-300 uppercase tracking-wider">
                    PIN de Autorización (4 a 6 dígitos)
                  </label>
                  <button
                    type="button"
                    (click)="showPin.set(!showPin())"
                    class="min-h-[36px] px-2.5 rounded-lg text-xs text-zinc-300 hover:text-white hover:bg-white/5 flex items-center gap-1.5 cursor-pointer"
                  >
                    <lucide-icon [name]="showPin() ? 'eye-off' : 'eye'" class="w-3.5 h-3.5" />
                    {{ showPin() ? 'Ocultar' : 'Mostrar' }}
                  </button>
                </div>

                <input
                  id="sup-pin-input"
                  [type]="showPin() ? 'text' : 'password'"
                  inputmode="numeric"
                  maxlength="6"
                  autocomplete="one-time-code"
                  [ngModel]="pin()"
                  (ngModelChange)="onPinTyped($event)"
                  placeholder="••••"
                  class="w-full min-h-[48px] bg-[#0B0B0D] border border-white/14 rounded-xl px-4 text-center text-xl font-bold tracking-[0.5em] text-[#FFB300] ops-tabular focus:outline-none focus:border-[#FFB300]"
                />

                <!-- Teclado numérico táctil POS -->
                <div class="grid grid-cols-3 gap-2 mt-3">
                  @for (digit of ['1', '2', '3', '4', '5', '6', '7', '8', '9']; track digit) {
                    <button
                      type="button"
                      (click)="appendDigit(digit)"
                      class="h-12 rounded-xl bg-[#1B1B20] hover:bg-[#232329] active:scale-[0.97] text-base font-bold text-zinc-100 ops-tabular border border-white/10 transition cursor-pointer select-none"
                    >
                      {{ digit }}
                    </button>
                  }
                  <button
                    type="button"
                    (click)="pin.set('')"
                    class="h-12 rounded-xl bg-[#0B0B0D] hover:bg-[#1B1B20] active:scale-[0.97] text-xs font-semibold text-zinc-400 hover:text-zinc-200 border border-white/10 transition cursor-pointer select-none"
                  >
                    Limpiar
                  </button>
                  <button
                    type="button"
                    (click)="appendDigit('0')"
                    class="h-12 rounded-xl bg-[#1B1B20] hover:bg-[#232329] active:scale-[0.97] text-base font-bold text-zinc-100 ops-tabular border border-white/10 transition cursor-pointer select-none"
                  >
                    0
                  </button>
                  <button
                    type="button"
                    (click)="backspacePin()"
                    class="h-12 rounded-xl bg-[#0B0B0D] hover:bg-[#1B1B20] active:scale-[0.97] text-zinc-300 border border-white/10 transition flex items-center justify-center cursor-pointer select-none"
                    aria-label="Borrar último dígito"
                  >
                    <lucide-icon name="delete" class="w-4 h-4" />
                  </button>
                </div>
              </div>
            }

            <!-- Motivo de auditoría -->
            @if (requireReason()) {
              <div>
                <label for="sup-pin-reason" class="block text-xs font-semibold text-zinc-300 uppercase tracking-wider mb-1.5">
                  {{ reasonLabel() }} <span class="text-red-400">*</span>
                </label>
                <textarea
                  id="sup-pin-reason"
                  rows="2"
                  maxlength="250"
                  [ngModel]="motivo()"
                  (ngModelChange)="motivo.set($event)"
                  [placeholder]="reasonPlaceholder()"
                  class="w-full bg-[#0B0B0D] border border-white/14 rounded-xl px-3.5 py-2.5 text-base sm:text-sm text-zinc-100 placeholder-zinc-500 focus:outline-none focus:border-[#FFB300] resize-none"
                ></textarea>
                <p class="text-xs text-zinc-400 mt-1">
                  Mínimo 5 caracteres. Se registrará en la bitácora inmutable de auditoría.
                </p>
              </div>
            }

            @if (localError() || errorMessage()) {
              <div
                role="alert"
                class="rounded-xl px-3.5 py-2.5 bg-red-500/10 border border-red-500/25 text-xs text-red-200 flex items-start gap-2"
              >
                <lucide-icon name="alert-circle" class="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                <span>{{ errorMessage() || localError() }}</span>
              </div>
            }

            <div class="grid grid-cols-2 gap-2.5 pt-2">
              <button
                type="button"
                (click)="onCancel()"
                [disabled]="busy()"
                class="ops-btn-secondary text-xs"
              >
                Cancelar
              </button>
              <button
                type="button"
                (click)="submit()"
                [disabled]="!canSubmit() || busy()"
                class="ops-btn-primary text-xs uppercase tracking-wider"
              >
                @if (busy()) {
                  <lucide-icon name="loader-2" class="w-4 h-4 animate-spin" />
                  <span>Verificando...</span>
                } @else {
                  <lucide-icon name="shield-check" class="w-4 h-4" />
                  <span>{{ confirmButtonLabel() }}</span>
                }
              </button>
            </div>
          </div>
        </div>
      </div>
    }
  `,
})
export class SupervisorPinModal {
  private readonly cashRegisterService = inject(CashRegisterService);
  private readonly authService = inject(AuthService);
  private readonly platformId = inject(PLATFORM_ID);

  readonly isOpen = input<boolean>(false);
  readonly title = input<string>('Autorización de Supervisor');
  readonly subtitle = input<string>(
    'Esta acción requiere autorización de gerencia o administración.'
  );
  readonly requireReason = input<boolean>(true);
  readonly reasonLabel = input<string>('Motivo de la operación');
  readonly reasonPlaceholder = input<string>(
    'Ej. Cortesía al cliente, retiro autorizado, devolución en efectivo...'
  );
  readonly defaultReason = input<string>('');
  readonly confirmButtonLabel = input<string>('Autorizar Operación');
  readonly busy = input<boolean>(false);
  readonly errorMessage = input<string | null>(null);
  readonly allowDirectSupervisor = input<boolean>(true);

  readonly cancelled = output<void>();
  readonly confirmed = output<SupervisorPinConfirmEvent>();

  readonly pin = signal('');
  readonly motivo = signal('');
  readonly selectedSupervisorId = signal<string>('');
  readonly loadingAuthorizers = signal(false);
  readonly showPin = signal(false);
  readonly localError = signal<string | null>(null);

  readonly authorizers = this.cashRegisterService.authorizers;

  readonly isSelfSupervisor = computed(() => {
    const rol = this.authService.profile()?.rol;
    return rol === 'admin' || rol === 'gerente';
  });

  readonly currentRoleLabel = computed(() => {
    const rol = this.authService.profile()?.rol;
    return rol === 'admin' ? 'Administrador' : 'Gerente';
  });

  readonly selectedSupervisor = computed(() => {
    const id = this.selectedSupervisorId();
    return this.authorizers().find((s) => s.usuario_id === id) ?? null;
  });

  readonly canSubmit = computed(() => {
    if (this.requireReason() && this.motivo().trim().length < 5) {
      return false;
    }
    if (this.allowDirectSupervisor() && this.isSelfSupervisor()) {
      return true;
    }
    const cleanPin = this.pin().trim();
    return Boolean(this.selectedSupervisorId()) && /^\d{4,6}$/.test(cleanPin);
  });

  constructor() {
    effect(() => {
      if (this.isOpen() && isPlatformBrowser(this.platformId)) {
        this.pin.set('');
        this.localError.set(null);
        this.motivo.set(this.defaultReason() || '');
        if (!this.isSelfSupervisor() || !this.allowDirectSupervisor()) {
          void this.fetchSupervisors();
        }
      }
    });
  }

  private async fetchSupervisors(): Promise<void> {
    this.loadingAuthorizers.set(true);
    try {
      const list = await this.cashRegisterService.loadAuthorizers(true);
      const preferred = list.find((s) => s.tiene_pin) ?? list[0] ?? null;
      if (preferred) {
        this.selectedSupervisorId.set(preferred.usuario_id);
      }
    } finally {
      this.loadingAuthorizers.set(false);
    }
  }

  onPinTyped(value: string): void {
    const digitsOnly = String(value || '').replace(/\D/g, '').slice(0, 6);
    this.pin.set(digitsOnly);
    this.localError.set(null);
  }

  appendDigit(digit: string): void {
    if (this.pin().length >= 6) return;
    this.pin.update((prev) => `${prev}${digit}`);
    this.localError.set(null);
  }

  backspacePin(): void {
    this.pin.update((prev) => prev.slice(0, -1));
    this.localError.set(null);
  }

  @HostListener('document:keydown.escape')
  onEscKey(): void {
    if (this.isOpen() && !this.busy()) {
      this.onCancel();
    }
  }

  onCancel(): void {
    if (this.busy()) return;
    this.cancelled.emit();
  }

  submit(): void {
    this.localError.set(null);
    const reason = this.motivo().trim();
    if (this.requireReason() && reason.length < 5) {
      this.localError.set('Ingresa un motivo válido de al menos 5 caracteres.');
      return;
    }

    if (this.allowDirectSupervisor() && this.isSelfSupervisor()) {
      this.confirmed.emit({
        supervisorId: this.authService.profile()?.usuario_id ?? null,
        pin: null,
        motivo: reason,
      });
      return;
    }

    const supId = this.selectedSupervisorId();
    const cleanPin = this.pin().trim();
    if (!supId) {
      this.localError.set('Selecciona un supervisor autorizador.');
      return;
    }
    if (!/^\d{4,6}$/.test(cleanPin)) {
      this.localError.set('El PIN debe tener entre 4 y 6 dígitos.');
      return;
    }

    this.confirmed.emit({
      supervisorId: supId,
      pin: cleanPin,
      motivo: reason,
    });
  }
}
