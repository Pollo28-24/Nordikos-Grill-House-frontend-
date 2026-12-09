import {
  ChangeDetectionStrategy,
  Component,
  PLATFORM_ID,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { DecimalPipe, isPlatformBrowser } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { LucideAngularModule } from 'lucide-angular';
import { CashRegisterService } from '@core/services/cash-register.service';
import { OrdersService } from '@core/services/orders.service';
import { AuthService } from '@auth/data-access/auth.services';
import type {
  PagoLineaRequest,
  RegisterPaymentRpcResponse,
} from '@core/models/cash-register.model';
import type { PaymentMethod } from '@core/models/order.model';

type CheckoutMode = 'single' | 'mixed' | 'split';

interface MixedLineDraft {
  id: number;
  metodoPagoId: number;
  monto: number;
  propina: number;
  montoRecibido: number | null;
  referencia: string;
}

interface SplitGuestDraft {
  numeroComensal: number;
  selected: boolean;
  monto: number;
  propina: number;
  metodoPagoId: number;
  montoRecibido: number | null;
}

@Component({
  selector: 'app-payment-checkout-modal',
  standalone: true,
  imports: [DecimalPipe, FormsModule, LucideAngularModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (isOpen()) {
      <div
        class="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5"
        role="dialog"
        aria-modal="true"
        aria-labelledby="payment-checkout-title"
      >
        <div
          class="w-full max-w-2xl bg-[#181818] border border-white/10 rounded-2xl shadow-2xl overflow-hidden text-white flex flex-col max-h-[92vh]"
        >
          <!-- Header -->
          <div class="px-5 py-4 border-b border-white/10 flex items-center justify-between gap-3 shrink-0">
            <div class="flex items-center gap-3 min-w-0">
              <div
                class="w-10 h-10 rounded-xl bg-[#FFB300]/15 border border-[#FFB300]/30 flex items-center justify-center shrink-0"
              >
                <lucide-icon name="credit-card" class="w-5 h-5 text-[#FFB300]" />
              </div>
              <div class="min-w-0">
                <h2 id="payment-checkout-title" class="text-base sm:text-lg font-black text-white truncate">
                  Cobrar Orden #{{ orderNumber() || orderId() }}
                </h2>
                <p class="text-xs text-zinc-400">
                  Saldo pendiente:
                  <strong class="text-[#FFB300] font-mono">
                    \${{ saldoPendiente() | number: '1.2-2' }}
                  </strong>
                  @if (totalPagado() > 0) {
                    <span class="ml-2 text-emerald-400">
                      (Ya cobrado: \${{ totalPagado() | number: '1.2-2' }})
                    </span>
                  }
                </p>
              </div>
            </div>
            <button
              type="button"
              (click)="close()"
              [disabled]="submitting()"
              class="text-zinc-400 hover:text-white p-1.5 rounded-lg hover:bg-white/5 cursor-pointer"
              aria-label="Cerrar modal de cobro"
            >
              <lucide-icon name="x" class="w-5 h-5" />
            </button>
          </div>

          <div class="p-5 space-y-5 overflow-y-auto flex-1">
            <!-- Resumen superior -->
            <div class="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
              <div class="bg-[#121212] border border-white/10 rounded-xl p-3">
                <span class="text-zinc-500 block">Consumo</span>
                <span class="text-sm font-black font-mono text-white">
                  \${{ subtotal() | number: '1.2-2' }}
                </span>
              </div>
              <div class="bg-[#121212] border border-white/10 rounded-xl p-3">
                <span class="text-zinc-500 block">Descuentos</span>
                <span class="text-sm font-black font-mono text-amber-300">
                  -\${{ totalDescuentos() | number: '1.2-2' }}
                </span>
              </div>
              <div class="bg-[#121212] border border-white/10 rounded-xl p-3">
                <span class="text-zinc-500 block">Pagado</span>
                <span class="text-sm font-black font-mono text-emerald-400">
                  \${{ totalPagado() | number: '1.2-2' }}
                </span>
              </div>
              <div class="bg-[#1C1C20] border border-[#FFB300]/30 rounded-xl p-3">
                <span class="text-zinc-400 block">Por cobrar</span>
                <span class="text-base font-black font-mono text-[#FFB300]">
                  \${{ saldoPendiente() | number: '1.2-2' }}
                </span>
              </div>
            </div>

            <!-- Estado obligatorio de Turno de Caja (Opción A) -->
            @if (needsShiftToCharge()) {
              <div
                class="rounded-xl p-4 bg-red-500/10 border border-red-500/30 text-xs text-red-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div class="flex items-start gap-2.5">
                  <lucide-icon name="alert-triangle" class="w-5 h-5 text-red-400 shrink-0 mt-0.5" />
                  <div>
                    <p class="font-bold text-red-200">Necesitas una caja abierta para cobrar</p>
                    <p class="text-red-200/85 mt-0.5 leading-relaxed">
                      Todo cobro (Efectivo, Tarjeta o Transferencia) se registra dentro de un turno de caja abierto.
                      @if (!isSupervisor() && hasOtherOccupiedRegister()) {
                        <span class="block mt-1">
                          Con tu rol operativo necesitas tu <strong>propio turno abierto</strong>. Si
                          <code class="text-[#FFB300]">CAJA-01</code> ya está ocupada por otra persona, pide a Gerencia o Administración crearte otra caja en <em>Caja → Cajas Operativas</em>.
                        </span>
                      } @else if (!isSupervisor()) {
                        <span class="block mt-1">
                          Abre tu turno en <strong>Caja</strong> antes de registrar este cobro.
                        </span>
                      }
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  (click)="goToCashRegister()"
                  class="h-10 px-4 rounded-xl bg-[#FFB300] hover:bg-[#FFB300]/90 text-zinc-950 font-black text-xs uppercase tracking-wider shrink-0 cursor-pointer"
                >
                  Ir a Abrir Caja
                </button>
              </div>
            } @else if (showShiftSelector()) {
              <div class="bg-[#121212] border border-white/10 rounded-xl p-3.5">
                <label class="block text-xs font-bold text-zinc-300 uppercase tracking-wider mb-1.5">
                  Caja operativa destino del cobro
                </label>
                <select
                  [ngModel]="selectedShiftId()"
                  (ngModelChange)="selectedShiftId.set(+$event)"
                  class="w-full bg-[#1C1C20] border border-white/15 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-[#FFB300]"
                >
                  @for (turno of openShifts(); track turno.id) {
                    <option [value]="turno.id">
                      {{ turno.caja_codigo }} · {{ turno.caja_nombre }} ({{ turno.usuario_apertura_nombre }})
                    </option>
                  }
                </select>
              </div>
            }

            <!-- Tabs de modalidad de cobro -->
            <div class="grid grid-cols-3 gap-2 p-1 bg-[#121212] border border-white/10 rounded-xl">
              <button
                type="button"
                (click)="setMode('single')"
                class="h-10 rounded-lg text-xs font-black uppercase tracking-wider flex items-center justify-center gap-1.5 transition cursor-pointer"
                [class]="mode() === 'single'
                  ? 'bg-[#FFB300] text-zinc-950 shadow'
                  : 'text-zinc-400 hover:text-white'"
              >
                <lucide-icon name="banknote" class="w-4 h-4" />
                <span>Pago Único</span>
              </button>
              <button
                type="button"
                (click)="setMode('mixed')"
                class="h-10 rounded-lg text-xs font-black uppercase tracking-wider flex items-center justify-center gap-1.5 transition cursor-pointer"
                [class]="mode() === 'mixed'
                  ? 'bg-[#FFB300] text-zinc-950 shadow'
                  : 'text-zinc-400 hover:text-white'"
              >
                <lucide-icon name="layers" class="w-4 h-4" />
                <span>Pago Mixto</span>
              </button>
              <button
                type="button"
                (click)="setMode('split')"
                class="h-10 rounded-lg text-xs font-black uppercase tracking-wider flex items-center justify-center gap-1.5 transition cursor-pointer"
                [class]="mode() === 'split'
                  ? 'bg-[#FFB300] text-zinc-950 shadow'
                  : 'text-zinc-400 hover:text-white'"
              >
                <lucide-icon name="split" class="w-4 h-4" />
                <span>Dividir Cuenta</span>
              </button>
            </div>

            <!-- MODO 1: PAGO ÚNICO -->
            @if (mode() === 'single') {
              <div class="space-y-4">
                <div>
                  <label class="block text-xs font-bold text-zinc-300 uppercase tracking-wider mb-2">
                    Método de pago
                  </label>
                  <div class="grid grid-cols-3 gap-2.5">
                    @for (method of paymentMethods(); track method.id) {
                      <button
                        type="button"
                        (click)="selectSingleMethod(method.id)"
                        class="p-3 rounded-xl border text-xs font-bold flex flex-col items-center gap-1.5 transition cursor-pointer"
                        [class]="singleMethodId() === method.id
                          ? 'bg-[#FFB300]/15 border-[#FFB300] text-[#FFB300]'
                          : 'bg-[#121212] border-white/10 text-zinc-300 hover:border-white/25'"
                      >
                        <lucide-icon [name]="methodIcon(method)" class="w-5 h-5" />
                        <span>{{ method.nombre }}</span>
                      </button>
                    }
                  </div>
                </div>

                <div class="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <div class="flex items-center justify-between mb-1.5">
                      <label class="text-xs font-bold text-zinc-300 uppercase tracking-wider">
                        Monto a abonar
                      </label>
                      <button
                        type="button"
                        (click)="singleAmount.set(saldoPendiente())"
                        class="text-[11px] text-[#FFB300] hover:underline cursor-pointer"
                      >
                        Liquidar total
                      </button>
                    </div>
                    <input
                      type="number"
                      min="0.01"
                      step="0.01"
                      [max]="saldoPendiente()"
                      [ngModel]="singleAmount()"
                      (ngModelChange)="singleAmount.set(+$event || 0)"
                      class="w-full bg-[#121212] border border-white/15 rounded-xl px-3.5 py-2.5 text-base font-black font-mono text-white focus:outline-none focus:border-[#FFB300]"
                    />
                  </div>

                  <div>
                    <div class="flex items-center justify-between mb-1.5">
                      <label class="text-xs font-bold text-zinc-300 uppercase tracking-wider">
                        Propina
                      </label>
                      <div class="flex items-center gap-1">
                        @for (pct of [0, 10, 15, 20]; track pct) {
                          <button
                            type="button"
                            (click)="applySingleTipPct(pct)"
                            class="px-2 py-0.5 rounded-md bg-white/5 hover:bg-white/15 text-[10px] font-bold text-zinc-300 cursor-pointer"
                          >
                            {{ pct }}%
                          </button>
                        }
                      </div>
                    </div>
                    <input
                      type="number"
                      min="0"
                      step="1"
                      [ngModel]="singleTip()"
                      (ngModelChange)="singleTip.set(+$event || 0)"
                      class="w-full bg-[#121212] border border-white/15 rounded-xl px-3.5 py-2.5 text-base font-black font-mono text-white focus:outline-none focus:border-[#FFB300]"
                    />
                  </div>
                </div>

                @if (isCashMethod(singleMethodId())) {
                  <div class="bg-[#121212] border border-white/10 rounded-xl p-4 space-y-3">
                    <div class="flex items-center justify-between">
                      <label class="text-xs font-bold text-zinc-300 uppercase tracking-wider">
                        Efectivo entregado por el cliente
                      </label>
                      <span class="text-xs text-zinc-400">
                        Total a entregar:
                        <strong class="text-white font-mono">
                          \${{ singleAmount() + singleTip() | number: '1.2-2' }}
                        </strong>
                      </span>
                    </div>

                    <div class="flex flex-wrap gap-2">
                      <button
                        type="button"
                        (click)="singleReceived.set(round2(singleAmount() + singleTip()))"
                        class="px-3 py-1.5 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-xs font-bold text-emerald-300 cursor-pointer"
                      >
                        Exacto (\${{ singleAmount() + singleTip() | number: '1.2-2' }})
                      </button>
                      @for (bill of [100, 200, 500, 1000]; track bill) {
                        <button
                          type="button"
                          (click)="singleReceived.set(bill)"
                          class="px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-bold font-mono text-zinc-200 cursor-pointer"
                        >
                          \${{ bill }}
                        </button>
                      }
                    </div>

                    <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
                      <input
                        type="number"
                        min="0"
                        step="1"
                        [ngModel]="singleReceived()"
                        (ngModelChange)="singleReceived.set($event === null || $event === '' ? null : +$event)"
                        placeholder="Monto recibido..."
                        class="w-full bg-[#1C1C20] border border-white/15 rounded-xl px-3.5 py-2.5 text-base font-black font-mono text-white focus:outline-none focus:border-[#FFB300]"
                      />
                      <div
                        class="rounded-xl px-4 py-2.5 border flex items-center justify-between"
                        [class]="singleChange() >= 0
                          ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-200'
                          : 'bg-red-500/10 border-red-500/30 text-red-200'"
                      >
                        <span class="text-xs font-bold uppercase tracking-wider">Cambio</span>
                        <span class="text-lg font-black font-mono">
                          \${{ singleChange() | number: '1.2-2' }}
                        </span>
                      </div>
                    </div>
                  </div>
                } @else {
                  <div>
                    <label class="block text-xs font-bold text-zinc-400 uppercase tracking-wider mb-1.5">
                      Referencia / Folio de voucher (opcional)
                    </label>
                    <input
                      type="text"
                      maxlength="80"
                      [ngModel]="singleReference()"
                      (ngModelChange)="singleReference.set($event)"
                      placeholder="Últimos 4 dígitos o referencia SPEI"
                      class="w-full bg-[#121212] border border-white/15 rounded-xl px-3.5 py-2 text-sm text-white focus:outline-none focus:border-[#FFB300]"
                    />
                  </div>
                }
              </div>
            }

            <!-- MODO 2: PAGO MIXTO -->
            @if (mode() === 'mixed') {
              <div class="space-y-3">
                <div class="flex items-center justify-between text-xs">
                  <span class="text-zinc-400">
                    Combina múltiples métodos para esta cuenta
                  </span>
                  <button
                    type="button"
                    (click)="addMixedLine()"
                    class="px-3 py-1.5 rounded-lg bg-[#FFB300]/15 border border-[#FFB300]/30 text-[#FFB300] font-bold hover:bg-[#FFB300]/25 flex items-center gap-1 cursor-pointer"
                  >
                    <lucide-icon name="plus" class="w-3.5 h-3.5" />
                    Agregar método
                  </button>
                </div>

                @for (line of mixedLines(); track line.id; let idx = $index) {
                  <div class="bg-[#121212] border border-white/10 rounded-xl p-3.5 space-y-3">
                    <div class="flex items-center justify-between gap-2">
                      <span class="text-xs font-black text-zinc-400 uppercase">
                        Línea {{ idx + 1 }}
                      </span>
                      @if (mixedLines().length > 1) {
                        <button
                          type="button"
                          (click)="removeMixedLine(line.id)"
                          class="text-xs text-red-400 hover:text-red-300 flex items-center gap-1 cursor-pointer"
                        >
                          <lucide-icon name="trash-2" class="w-3.5 h-3.5" />
                          Quitar
                        </button>
                      }
                    </div>

                    <div class="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                      <select
                        [ngModel]="line.metodoPagoId"
                        (ngModelChange)="updateMixedLine(line.id, { metodoPagoId: +$event })"
                        class="bg-[#1C1C20] border border-white/15 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-[#FFB300]"
                      >
                        @for (m of paymentMethods(); track m.id) {
                          <option [value]="m.id">{{ m.nombre }}</option>
                        }
                      </select>

                      <div>
                        <input
                          type="number"
                          min="0.01"
                          step="0.01"
                          [ngModel]="line.monto"
                          (ngModelChange)="updateMixedLine(line.id, { monto: +$event || 0 })"
                          placeholder="Monto"
                          class="w-full bg-[#1C1C20] border border-white/15 rounded-xl px-3 py-2 text-sm font-bold font-mono text-white focus:outline-none focus:border-[#FFB300]"
                        />
                      </div>

                      <div>
                        <input
                          type="number"
                          min="0"
                          step="1"
                          [ngModel]="line.propina"
                          (ngModelChange)="updateMixedLine(line.id, { propina: +$event || 0 })"
                          placeholder="Propina ($)"
                          class="w-full bg-[#1C1C20] border border-white/15 rounded-xl px-3 py-2 text-sm font-mono text-white focus:outline-none focus:border-[#FFB300]"
                        />
                      </div>
                    </div>

                    @if (isCashMethod(line.metodoPagoId)) {
                      <div class="grid grid-cols-2 gap-2.5 items-center text-xs">
                        <input
                          type="number"
                          min="0"
                          step="1"
                          [ngModel]="line.montoRecibido"
                          (ngModelChange)="updateMixedLine(line.id, { montoRecibido: $event === '' || $event === null ? null : +$event })"
                          placeholder="Efectivo recibido (opcional)"
                          class="bg-[#1C1C20] border border-white/15 rounded-xl px-3 py-1.5 font-mono text-white"
                        />
                        <span class="text-right font-mono text-emerald-300">
                          @if (line.montoRecibido !== null) {
                            Cambio: \${{ Math.max(0, line.montoRecibido - (line.monto + line.propina)) | number: '1.2-2' }}
                          } @else {
                            Efectivo exacto
                          }
                        </span>
                      </div>
                    }
                  </div>
                }

                <div class="flex items-center justify-between bg-[#1C1C20] border border-white/10 rounded-xl px-4 py-2.5 text-xs">
                  <span class="text-zinc-400">
                    Asignado en líneas:
                    <strong class="text-white font-mono">
                      \${{ mixedAssignedTotal() | number: '1.2-2' }}
                    </strong>
                  </span>
                  <span
                    class="font-black font-mono"
                    [class]="mixedRemaining() === 0 ? 'text-emerald-400' : mixedRemaining() < 0 ? 'text-red-400' : 'text-[#FFB300]'"
                  >
                    Restante: \${{ mixedRemaining() | number: '1.2-2' }}
                  </span>
                </div>
              </div>
            }

            <!-- MODO 3: SPLIT BILL EQUITATIVO -->
            @if (mode() === 'split') {
              <div class="space-y-4">
                <div class="bg-[#121212] border border-white/10 rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <span class="text-xs font-bold text-zinc-300 uppercase tracking-wider block">
                      Número de comensales a dividir
                    </span>
                    <span class="text-[11px] text-zinc-500">
                      Puedes cobrar 1 o varios comensales ahora y dejar la orden parcial para liquidar después.
                    </span>
                  </div>
                  <div class="flex items-center gap-1.5">
                    @for (n of [2, 3, 4, 5, 6]; track n) {
                      <button
                        type="button"
                        (click)="setSplitCount(n)"
                        class="w-9 h-9 rounded-lg font-black text-xs transition cursor-pointer"
                        [class]="splitCount() === n
                          ? 'bg-[#FFB300] text-zinc-950'
                          : 'bg-[#1C1C20] text-zinc-300 border border-white/10 hover:border-white/30'"
                      >
                        {{ n }}
                      </button>
                    }
                  </div>
                </div>

                <div class="space-y-2.5">
                  @for (guest of splitGuests(); track guest.numeroComensal) {
                    <div
                      class="rounded-xl p-3 border transition"
                      [class]="guest.selected
                        ? 'bg-[#1C1C20] border-[#FFB300]/50'
                        : 'bg-[#121212] border-white/10 opacity-75'"
                    >
                      <div class="flex flex-wrap items-center justify-between gap-2 mb-2">
                        <label class="flex items-center gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            [ngModel]="guest.selected"
                            (ngModelChange)="toggleSplitGuest(guest.numeroComensal, $event)"
                            class="w-4 h-4 accent-[#FFB300]"
                          />
                          <span class="text-sm font-black text-white">
                            Comensal {{ guest.numeroComensal }}
                          </span>
                        </label>
                        <span class="text-sm font-black font-mono text-[#FFB300]">
                          \${{ guest.monto | number: '1.2-2' }}
                        </span>
                      </div>

                      @if (guest.selected) {
                        <div class="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
                          <select
                            [ngModel]="guest.metodoPagoId"
                            (ngModelChange)="updateSplitGuest(guest.numeroComensal, { metodoPagoId: +$event })"
                            class="bg-[#121212] border border-white/15 rounded-lg px-2.5 py-1.5 text-white"
                          >
                            @for (m of paymentMethods(); track m.id) {
                              <option [value]="m.id">{{ m.nombre }}</option>
                            }
                          </select>
                          <input
                            type="number"
                            min="0"
                            step="1"
                            [ngModel]="guest.propina"
                            (ngModelChange)="updateSplitGuest(guest.numeroComensal, { propina: +$event || 0 })"
                            placeholder="Propina ($)"
                            class="bg-[#121212] border border-white/15 rounded-lg px-2.5 py-1.5 font-mono text-white"
                          />
                          @if (isCashMethod(guest.metodoPagoId)) {
                            <input
                              type="number"
                              min="0"
                              step="1"
                              [ngModel]="guest.montoRecibido"
                              (ngModelChange)="updateSplitGuest(guest.numeroComensal, { montoRecibido: $event === '' || $event === null ? null : +$event })"
                              placeholder="Recibido ($)"
                              class="bg-[#121212] border border-white/15 rounded-lg px-2.5 py-1.5 font-mono text-white"
                            />
                          } @else {
                            <div class="flex items-center justify-end text-zinc-500 font-mono">
                              Pago electrónico
                            </div>
                          }
                        </div>
                      }
                    </div>
                  }
                </div>
              </div>
            }

            @if (errorText()) {
              <div
                role="alert"
                class="rounded-xl px-4 py-3 bg-red-500/10 border border-red-500/30 text-xs text-red-200 flex items-start gap-2.5"
              >
                <lucide-icon name="alert-circle" class="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                <span>{{ errorText() }}</span>
              </div>
            }
          </div>

          <!-- Footer acciones -->
          <div class="px-5 py-4 border-t border-white/10 bg-[#141416] flex flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0">
            <div class="text-xs">
              <span class="text-zinc-400">Cobro actual (+ propina):</span>
              <span class="ml-1.5 text-lg font-black font-mono text-[#FFB300]">
                \${{ batchGrandTotal() | number: '1.2-2' }}
              </span>
            </div>

            <div class="flex items-center justify-end gap-2.5">
              <button
                type="button"
                (click)="close()"
                [disabled]="submitting()"
                class="h-11 px-4 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-xs font-bold text-zinc-200 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                (click)="submit()"
                [disabled]="!canSubmit()"
                class="h-11 px-6 rounded-xl bg-[#FFB300] hover:bg-[#FFB300]/90 disabled:bg-zinc-800 disabled:text-zinc-500 text-zinc-950 font-black text-xs uppercase tracking-wider flex items-center gap-2 cursor-pointer"
              >
                @if (submitting()) {
                  <lucide-icon name="loader-2" class="w-4 h-4 animate-spin" />
                  <span>Registrando pago...</span>
                } @else {
                  <lucide-icon name="check-circle" class="w-4 h-4" />
                  <span>Confirmar Cobro</span>
                }
              </button>
            </div>
          </div>
        </div>
      </div>
    }
  `,
})
export class PaymentCheckoutModal {
  protected readonly Math = Math;
  private readonly cashRegisterService = inject(CashRegisterService);
  private readonly ordersService = inject(OrdersService);
  private readonly authService = inject(AuthService);
  private readonly router = inject(Router);
  private readonly platformId = inject(PLATFORM_ID);

  readonly isOpen = input<boolean>(false);
  readonly orderId = input.required<number>();
  readonly orderNumber = input<number | string | null>(null);
  readonly subtotal = input<number>(0);
  readonly totalDescuentos = input<number>(0);
  readonly totalPagado = input<number>(0);
  readonly existingPropina = input<number>(0);
  readonly defaultPaymentMethodId = input<number | null>(null);

  readonly cancelled = output<void>();
  readonly paymentSuccess = output<RegisterPaymentRpcResponse>();

  readonly paymentMethods = signal<PaymentMethod[]>([]);
  readonly mode = signal<CheckoutMode>('single');
  readonly selectedShiftId = signal<number | null>(null);
  readonly submitting = signal(false);
  readonly errorText = signal<string | null>(null);

  // Pago único
  readonly singleMethodId = signal<number>(4);
  readonly singleAmount = signal<number>(0);
  readonly singleTip = signal<number>(0);
  readonly singleReceived = signal<number | null>(null);
  readonly singleReference = signal<string>('');

  // Pago mixto
  readonly mixedLines = signal<MixedLineDraft[]>([]);
  private nextMixedId = 1;

  // Split equitativo
  readonly splitCount = signal<number>(2);
  readonly splitGuests = signal<SplitGuestDraft[]>([]);

  readonly openShifts = this.cashRegisterService.openShifts;
  readonly activeShift = this.cashRegisterService.activeShift;

  readonly hasOtherOccupiedRegister = computed(() => {
    const regs =
      typeof this.cashRegisterService.registers === 'function'
        ? this.cashRegisterService.registers()
        : [];
    return !this.activeShift() && regs.some((r) => Boolean(r.turno_abierto_id));
  });

  readonly isSupervisor = computed(() => {
    const rol = this.authService.profile()?.rol;
    return rol === 'admin' || rol === 'gerente';
  });

  readonly needsShiftToCharge = computed(() => {
    if (this.isSupervisor()) {
      return !this.activeShift() && this.openShifts().length === 0;
    }
    return !this.activeShift();
  });

  readonly showShiftSelector = computed(
    () => this.isSupervisor() && !this.activeShift() && this.openShifts().length > 1
  );

  readonly netoConsumo = computed(() =>
    this.round2(Math.max(0, Number(this.subtotal() || 0) - Number(this.totalDescuentos() || 0)))
  );

  readonly saldoPendiente = computed(() =>
    this.round2(Math.max(0, this.netoConsumo() - Number(this.totalPagado() || 0)))
  );

  readonly singleChange = computed(() => {
    const req = this.round2(this.singleAmount() + this.singleTip());
    const rec = this.singleReceived();
    if (rec === null) return 0;
    return this.round2(rec - req);
  });

  readonly mixedAssignedTotal = computed(() =>
    this.round2(this.mixedLines().reduce((acc, l) => acc + Number(l.monto || 0), 0))
  );

  readonly mixedRemaining = computed(() =>
    this.round2(this.saldoPendiente() - this.mixedAssignedTotal())
  );

  readonly batchLines = computed<PagoLineaRequest[]>(() => {
    if (this.mode() === 'single') {
      const mId = this.singleMethodId();
      const amount = this.round2(this.singleAmount());
      const tip = this.round2(this.singleTip());
      const isCash = this.isCashMethod(mId);
      return [
        {
          metodo_pago_id: mId,
          monto: amount,
          propina: tip,
          monto_recibido: isCash ? this.singleReceived() ?? this.round2(amount + tip) : null,
          referencia_externa: !isCash && this.singleReference().trim() ? this.singleReference().trim() : null,
        },
      ];
    }

    if (this.mode() === 'mixed') {
      return this.mixedLines().map((line) => ({
        metodo_pago_id: line.metodoPagoId,
        monto: this.round2(line.monto),
        propina: this.round2(line.propina),
        monto_recibido: this.isCashMethod(line.metodoPagoId)
          ? line.montoRecibido ?? this.round2(line.monto + line.propina)
          : null,
        referencia_externa: line.referencia.trim() || null,
      }));
    }

    return this.splitGuests()
      .filter((g) => g.selected && g.monto > 0)
      .map((g) => ({
        metodo_pago_id: g.metodoPagoId,
        monto: this.round2(g.monto),
        propina: this.round2(g.propina),
        numero_comensal: g.numeroComensal,
        monto_recibido: this.isCashMethod(g.metodoPagoId)
          ? g.montoRecibido ?? this.round2(g.monto + g.propina)
          : null,
      }));
  });

  readonly batchGrandTotal = computed(() =>
    this.round2(
      this.batchLines().reduce(
        (acc, p) => acc + Number(p.monto || 0) + Number(p.propina || 0),
        0
      )
    )
  );

  readonly canSubmit = computed(() => {
    if (this.submitting() || this.needsShiftToCharge() || this.saldoPendiente() <= 0) {
      return false;
    }
    const lines = this.batchLines();
    if (lines.length === 0) return false;

    const sumMonto = this.round2(lines.reduce((s, l) => s + l.monto, 0));
    if (sumMonto <= 0 || sumMonto - this.saldoPendiente() > 0.01) {
      return false;
    }

    for (const line of lines) {
      if (line.monto <= 0 || (line.propina ?? 0) < 0) return false;
      if (
        line.monto_recibido !== null &&
        line.monto_recibido !== undefined &&
        line.monto_recibido + 0.001 < line.monto + (line.propina ?? 0)
      ) {
        return false;
      }
    }
    return true;
  });

  constructor() {
    effect(() => {
      if (this.isOpen() && isPlatformBrowser(this.platformId)) {
        void this.initializeModal();
      }
    });
  }

  private async initializeModal(): Promise<void> {
    this.errorText.set(null);
    this.mode.set('single');

    const [methodsRes] = await Promise.all([
      this.ordersService.getPaymentMethods(),
      this.cashRegisterService.refreshActiveState(),
    ]);

    const methods = ((methodsRes.data ?? []) as PaymentMethod[]).filter(
      (m) => (m as any).activo !== false && (m as any).disponible_pos !== false
    );
    this.paymentMethods.set(methods);

    const preferredId =
      methods.find((m) => m.id === this.defaultPaymentMethodId())?.id ??
      methods[0]?.id ??
      4;

    const saldo = this.saldoPendiente();
    const initialTip = this.totalPagado() === 0 ? this.round2(this.existingPropina()) : 0;

    this.singleMethodId.set(preferredId);
    this.singleAmount.set(saldo);
    this.singleTip.set(initialTip);
    this.singleReceived.set(
      this.isCashMethod(preferredId) ? this.round2(saldo + initialTip) : null
    );
    this.singleReference.set('');

    this.resetMixedLines(preferredId, saldo);
    this.setSplitCount(2);

    this.selectedShiftId.set(this.cashRegisterService.defaultChargeShiftId());
  }

  setMode(newMode: CheckoutMode): void {
    this.mode.set(newMode);
    this.errorText.set(null);
    if (newMode === 'mixed' && this.mixedLines().length === 0) {
      this.resetMixedLines(this.singleMethodId(), this.saldoPendiente());
    }
    if (newMode === 'split' && this.splitGuests().length === 0) {
      this.setSplitCount(this.splitCount());
    }
  }

  selectSingleMethod(methodId: number): void {
    this.singleMethodId.set(methodId);
    if (this.isCashMethod(methodId)) {
      this.singleReceived.set(this.round2(this.singleAmount() + this.singleTip()));
    } else {
      this.singleReceived.set(null);
    }
  }

  applySingleTipPct(pct: number): void {
    const base = this.singleAmount();
    const tip = this.round2((base * pct) / 100);
    this.singleTip.set(tip);
    if (this.isCashMethod(this.singleMethodId())) {
      this.singleReceived.set(this.round2(base + tip));
    }
  }

  private resetMixedLines(defaultMethodId: number, saldo: number): void {
    const secondMethodId =
      this.paymentMethods().find((m) => m.id !== defaultMethodId)?.id ?? defaultMethodId;
    const half = this.round2(saldo / 2);
    const rest = this.round2(saldo - half);
    this.mixedLines.set([
      {
        id: this.nextMixedId++,
        metodoPagoId: defaultMethodId,
        monto: half,
        propina: 0,
        montoRecibido: null,
        referencia: '',
      },
      {
        id: this.nextMixedId++,
        metodoPagoId: secondMethodId,
        monto: rest,
        propina: 0,
        montoRecibido: null,
        referencia: '',
      },
    ]);
  }

  addMixedLine(): void {
    const defaultMethodId = this.paymentMethods()[0]?.id ?? 4;
    const rem = Math.max(0, this.mixedRemaining());
    this.mixedLines.update((list) => [
      ...list,
      {
        id: this.nextMixedId++,
        metodoPagoId: defaultMethodId,
        monto: rem,
        propina: 0,
        montoRecibido: null,
        referencia: '',
      },
    ]);
  }

  removeMixedLine(id: number): void {
    this.mixedLines.update((list) => list.filter((l) => l.id !== id));
  }

  updateMixedLine(id: number, patch: Partial<MixedLineDraft>): void {
    this.mixedLines.update((list) =>
      list.map((l) => (l.id === id ? { ...l, ...patch } : l))
    );
  }

  setSplitCount(n: number): void {
    this.splitCount.set(n);
    const total = this.saldoPendiente();
    const defaultMethodId = this.singleMethodId();
    const baseShare = Math.floor((total / n) * 100) / 100;
    const guests: SplitGuestDraft[] = [];
    let accumulated = 0;

    for (let i = 1; i <= n; i++) {
      const share =
        i === n ? this.round2(total - accumulated) : this.round2(baseShare);
      accumulated = this.round2(accumulated + share);
      guests.push({
        numeroComensal: i,
        selected: true,
        monto: share,
        propina: 0,
        metodoPagoId: defaultMethodId,
        montoRecibido: null,
      });
    }
    this.splitGuests.set(guests);
  }

  toggleSplitGuest(numeroComensal: number, selected: boolean): void {
    this.splitGuests.update((list) =>
      list.map((g) => (g.numeroComensal === numeroComensal ? { ...g, selected } : g))
    );
  }

  updateSplitGuest(numeroComensal: number, patch: Partial<SplitGuestDraft>): void {
    this.splitGuests.update((list) =>
      list.map((g) => (g.numeroComensal === numeroComensal ? { ...g, ...patch } : g))
    );
  }

  isCashMethod(methodId: number): boolean {
    const found = this.paymentMethods().find((m) => m.id === methodId);
    if (!found) return methodId === 4;
    return (
      found.nombre.toLowerCase().includes('efectivo') || found.tipo === 'manual'
    );
  }

  methodIcon(method: PaymentMethod): string {
    const lower = method.nombre.toLowerCase();
    if (lower.includes('efectivo') || method.tipo === 'manual') return 'banknote';
    if (lower.includes('transfer')) return 'smartphone';
    return 'credit-card';
  }

  goToCashRegister(): void {
    this.cancelled.emit();
    void this.router.navigate(['/cash-register']);
  }

  close(): void {
    if (this.submitting()) return;
    this.cancelled.emit();
  }

  async submit(): Promise<void> {
    if (!this.canSubmit()) return;
    this.errorText.set(null);
    this.submitting.set(true);

    try {
      const shiftId =
        this.activeShift()?.id ??
        this.selectedShiftId() ??
        this.cashRegisterService.defaultChargeShiftId();

      const res = await this.cashRegisterService.registerOrderPayments({
        orderId: this.orderId(),
        pagos: this.batchLines(),
        turnoCajaId: shiftId,
      });

      if (res.error || !res.data) {
        this.errorText.set(
          res.error?.message || 'No se pudo registrar el cobro en caja.'
        );
        return;
      }

      this.paymentSuccess.emit(res.data);
    } finally {
      this.submitting.set(false);
    }
  }

  round2(val: number): number {
    return Math.round((Number(val || 0) + Number.EPSILON) * 100) / 100;
  }
}
