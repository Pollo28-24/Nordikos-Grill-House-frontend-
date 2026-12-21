import { Component, computed, input, output, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule, ReactiveFormsModule, FormGroup } from '@angular/forms';
import { LucideAngularModule } from 'lucide-angular';
import { CurrencyMxnPipe } from '@shared/pipes/currency-mxn.pipe';
import type { CouponValidationResult } from '@core/models/growth.model';
import type { PublicPaymentConfig } from '@core/services/store-config.service';
import { formatClabeBlocks, stripClabeSpaces } from '@core/utils/clabe.utils';
import type { ServiceCode } from '../../public-checkout';

@Component({
  selector: 'app-checkout-payment-step',
  standalone: true,
  imports: [CommonModule, FormsModule, ReactiveFormsModule, LucideAngularModule, CurrencyMxnPipe],
  template: `
    <div [formGroup]="form()" class="space-y-5 menu-step-enter">
      <!-- 1. Métodos de pago PRIMERO -->
      <div class="space-y-2.5">
        <span class="block text-sm font-semibold text-[#f7f0e6]">
          ¿Cómo deseas pagar?
        </span>

        <div role="radiogroup" aria-label="Método de pago" class="space-y-2.5">
          <!-- Efectivo -->
          <div
            class="border rounded-2xl transition-[background-color,border-color] duration-150 overflow-hidden"
            [ngClass]="selectedMethod() === 'efectivo'
              ? 'border-[#ffb300] bg-[#2a1d13]'
              : 'border-[#ffe8cc]/18 bg-[#1c1612] hover:border-[#ffb300]/45'"
          >
            <button
              type="button"
              role="radio"
              [attr.aria-checked]="selectedMethod() === 'efectivo'"
              (click)="selectPaymentMethod('efectivo')"
              class="w-full flex items-center justify-between gap-3 p-3.5 text-left cursor-pointer min-h-[60px] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#ffb300]"
            >
              <div class="flex items-center gap-3 min-w-0">
                <span
                  class="w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 transition-colors duration-150"
                  [ngClass]="selectedMethod() === 'efectivo' ? 'border-[#ffb300] bg-[#ffb300]' : 'border-[#a99b8b]'"
                  aria-hidden="true"
                >
                  @if (selectedMethod() === 'efectivo') {
                    <span class="w-2 h-2 rounded-full bg-[#14100c]"></span>
                  }
                </span>
                <div class="min-w-0">
                  <h4 class="text-sm font-bold text-[#f7f0e6]">Efectivo</h4>
                  <p class="text-xs text-[#d1c4b4]">{{ cashDescription() }}</p>
                </div>
              </div>
              <lucide-icon name="banknote" class="w-5 h-5 text-[#ffb300] shrink-0" [strokeWidth]="2"></lucide-icon>
            </button>

            <!-- Opcional: ¿Con cuánto pagas? -->
            @if (selectedMethod() === 'efectivo') {
              <div class="px-3.5 pb-3.5 pt-2 border-t border-[#ffe8cc]/12 space-y-2.5 bg-[#1a130e]">
                <div class="flex items-center justify-between gap-2">
                  <label for="checkout-cash-pay-input" class="text-xs font-medium text-[#d1c4b4]">
                    ¿Con cuánto pagas? <span class="text-[#a99b8b]">(opcional)</span>
                  </label>
                  @if (cashPayAmount() != null) {
                    <button
                      type="button"
                      (click)="setCashAmount(null)"
                      class="text-xs text-[#ffb300] hover:underline cursor-pointer"
                    >
                      Limpiar
                    </button>
                  }
                </div>

                <div class="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    (click)="setCashAmount(total())"
                    class="min-h-[36px] px-3 rounded-xl border text-xs font-semibold cursor-pointer tabular-nums"
                    [ngClass]="isExactCashSelected()
                      ? 'bg-[#ffb300]/18 border-[#ffb300] text-[#ffb300]'
                      : 'bg-[#241c16] border-[#ffe8cc]/18 text-[#f7f0e6] hover:border-[#ffb300]/45'"
                  >
                    Exacto
                  </button>
                  @for (preset of cashPresets; track preset) {
                    @if (preset >= total()) {
                      <button
                        type="button"
                        (click)="setCashAmount(preset)"
                        class="min-h-[36px] px-3 rounded-xl border text-xs font-semibold cursor-pointer tabular-nums"
                        [ngClass]="cashPayAmount() === preset
                          ? 'bg-[#ffb300]/18 border-[#ffb300] text-[#ffb300]'
                          : 'bg-[#241c16] border-[#ffe8cc]/18 text-[#f7f0e6] hover:border-[#ffb300]/45'"
                      >
                        \${{ preset | number:'1.0-0' }}
                      </button>
                    }
                  }
                </div>

                <input
                  id="checkout-cash-pay-input"
                  type="number"
                  inputmode="decimal"
                  step="0.01"
                  [min]="total()"
                  [ngModel]="cashPayAmount()"
                  [ngModelOptions]="{ standalone: true }"
                  (ngModelChange)="onCashInputChange($event)"
                  placeholder="Otro monto"
                  class="menu-input px-3.5 text-base sm:text-sm tabular-nums"
                />

                @if (cashFeedback(); as fb) {
                  <p
                    class="text-xs font-semibold tabular-nums"
                    [ngClass]="fb.tone === 'error' ? 'text-red-300' : 'text-emerald-300'"
                    [attr.role]="fb.tone === 'error' ? 'alert' : 'status'"
                  >
                    {{ fb.text }}
                  </p>
                }
              </div>
            }
          </div>

          <!-- Tarjeta -->
          <button
            type="button"
            role="radio"
            [attr.aria-checked]="selectedMethod() === 'tarjeta'"
            (click)="selectPaymentMethod('tarjeta')"
            class="w-full flex items-center justify-between gap-3 p-3.5 border rounded-2xl text-left cursor-pointer transition-[background-color,border-color] duration-150 min-h-[60px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ffb300]"
            [ngClass]="selectedMethod() === 'tarjeta'
              ? 'border-[#ffb300] bg-[#2a1d13]'
              : 'border-[#ffe8cc]/18 bg-[#1c1612] hover:border-[#ffb300]/45'"
          >
            <div class="flex items-center gap-3 min-w-0">
              <span
                class="w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 transition-colors duration-150"
                [ngClass]="selectedMethod() === 'tarjeta' ? 'border-[#ffb300] bg-[#ffb300]' : 'border-[#a99b8b]'"
                aria-hidden="true"
              >
                @if (selectedMethod() === 'tarjeta') {
                  <span class="w-2 h-2 rounded-full bg-[#14100c]"></span>
                }
              </span>
              <div class="min-w-0">
                <h4 class="text-sm font-bold text-[#f7f0e6]">Tarjeta (terminal física)</h4>
                <p class="text-xs text-[#d1c4b4]">{{ cardDescription() }}</p>
              </div>
            </div>
            <lucide-icon name="credit-card" class="w-5 h-5 text-[#ffb300] shrink-0" [strokeWidth]="2"></lucide-icon>
          </button>

          <!-- Transferencia bancaria (oculta si transferencia_activa = false) -->
          @if (isTransferActive()) {
            <div
              class="border rounded-2xl transition-[background-color,border-color] duration-150 overflow-hidden"
              [ngClass]="selectedMethod() === 'transferencia'
                ? 'border-[#ffb300] bg-[#2a1d13]'
                : 'border-[#ffe8cc]/18 bg-[#1c1612] hover:border-[#ffb300]/45'"
            >
              <button
                type="button"
                role="radio"
                [attr.aria-checked]="selectedMethod() === 'transferencia'"
                (click)="selectPaymentMethod('transferencia')"
                class="w-full flex items-center justify-between gap-3 p-3.5 text-left cursor-pointer min-h-[60px] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#ffb300]"
              >
                <div class="flex items-center gap-3 min-w-0">
                  <span
                    class="w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 transition-colors duration-150"
                    [ngClass]="selectedMethod() === 'transferencia' ? 'border-[#ffb300] bg-[#ffb300]' : 'border-[#a99b8b]'"
                    aria-hidden="true"
                  >
                    @if (selectedMethod() === 'transferencia') {
                      <span class="w-2 h-2 rounded-full bg-[#14100c]"></span>
                    }
                  </span>
                  <div class="min-w-0">
                    <h4 class="text-sm font-bold text-[#f7f0e6]">Transferencia bancaria</h4>
                    <p class="text-xs text-[#d1c4b4]">Te mostramos los datos SPEI aquí mismo</p>
                  </div>
                </div>
                <lucide-icon name="smartphone" class="w-5 h-5 text-[#ffb300] shrink-0" [strokeWidth]="2"></lucide-icon>
              </button>

              @if (selectedMethod() === 'transferencia') {
                <div class="px-3.5 pb-4 pt-3 border-t border-[#ffe8cc]/12 space-y-3 bg-[#16110e]">
                  <!-- Beneficiario -->
                  <div class="flex items-center justify-between gap-2 pb-2.5 border-b border-[#ffe8cc]/10">
                    <div class="min-w-0">
                      <span class="block text-[11px] text-[#a99b8b]">Beneficiario</span>
                      <span class="text-sm font-semibold text-[#f7f0e6] break-words">
                        {{ paymentConfig()?.transferencia_beneficiario }}
                      </span>
                    </div>
                    <button
                      type="button"
                      (click)="emitCopy(paymentConfig()?.transferencia_beneficiario || '', 'Beneficiario copiado')"
                      class="menu-btn-secondary !min-h-[44px] px-3 text-xs shrink-0"
                    >
                      <lucide-icon name="copy" class="w-4 h-4 text-[#ffb300]" [strokeWidth]="2"></lucide-icon>
                      <span>Copiar</span>
                    </button>
                  </div>

                  <!-- CLABE en bloques de 4 -->
                  <div class="flex items-center justify-between gap-2 pb-2.5 border-b border-[#ffe8cc]/10">
                    <div class="min-w-0">
                      <span class="block text-[11px] text-[#a99b8b]">CLABE interbancaria</span>
                      <span class="text-sm font-mono font-bold text-[#ffb300] tabular-nums tracking-wide break-all">
                        {{ formattedClabe() }}
                      </span>
                    </div>
                    <button
                      type="button"
                      (click)="emitCopy(rawClabe(), 'CLABE copiada')"
                      class="menu-btn-secondary !min-h-[44px] px-3 text-xs shrink-0"
                    >
                      <lucide-icon name="copy" class="w-4 h-4 text-[#ffb300]" [strokeWidth]="2"></lucide-icon>
                      <span>Copiar</span>
                    </button>
                  </div>

                  <!-- Institución -->
                  <div class="pb-2.5 border-b border-[#ffe8cc]/10">
                    <span class="block text-[11px] text-[#a99b8b]">Institución</span>
                    <span class="text-sm font-semibold text-[#f7f0e6]">
                      {{ paymentConfig()?.transferencia_institucion }}
                    </span>
                  </div>

                  <!-- Monto exacto -->
                  <div class="flex items-center justify-between gap-2">
                    <div class="min-w-0">
                      <span class="block text-[11px] text-[#a99b8b]">Monto exacto a transferir</span>
                      <span class="text-base font-extrabold text-[#ffb300] tabular-nums">
                        {{ total() | currencyMxn }}
                      </span>
                    </div>
                    <button
                      type="button"
                      (click)="emitCopy(total().toFixed(2), 'Monto copiado')"
                      class="menu-btn-secondary !min-h-[44px] px-3 text-xs shrink-0"
                    >
                      <lucide-icon name="copy" class="w-4 h-4 text-[#ffb300]" [strokeWidth]="2"></lucide-icon>
                      <span>Copiar</span>
                    </button>
                  </div>

                  <!-- Cómo transferir (colapsable, abierto por defecto) -->
                  <div class="rounded-xl bg-[#1c1612] border border-[#ffe8cc]/14 overflow-hidden">
                    <button
                      type="button"
                      (click)="howToTransferOpen.set(!howToTransferOpen())"
                      [attr.aria-expanded]="howToTransferOpen()"
                      class="w-full min-h-[44px] px-3.5 flex items-center justify-between gap-2 text-xs font-bold text-[#f7f0e6] cursor-pointer"
                    >
                      <span>Cómo transferir</span>
                      <lucide-icon
                        [name]="howToTransferOpen() ? 'chevron-up' : 'chevron-down'"
                        class="w-4 h-4 text-[#d1c4b4]"
                        [strokeWidth]="2"
                      ></lucide-icon>
                    </button>
                    @if (howToTransferOpen()) {
                      <ol class="px-3.5 pb-3.5 space-y-1.5 text-xs text-[#d1c4b4] list-decimal list-inside leading-relaxed border-t border-[#ffe8cc]/10 pt-2.5">
                        <li>En tu banca en línea o app, elige transferir a una cuenta nueva (SPEI).</li>
                        <li>Selecciona "{{ paymentConfig()?.transferencia_institucion }}" como institución receptora.</li>
                        <li>Captura el beneficiario y la CLABE.</li>
                        <li>Ingresa el monto exacto y, en concepto, escribe tu folio (te lo damos al enviar el pedido).</li>
                        <li>Envíanos tu comprobante por WhatsApp para confirmar tu pago.</li>
                      </ol>
                    }
                  </div>

                  @if (paymentConfig()?.transferencia_instrucciones) {
                    <p class="text-xs text-[#d1c4b4] leading-relaxed">
                      {{ paymentConfig()?.transferencia_instrucciones }}
                    </p>
                  }

                  <p class="text-xs text-amber-200 font-medium flex items-start gap-2 rounded-xl bg-amber-500/12 border border-amber-400/30 px-3 py-2.5">
                    <lucide-icon name="info" class="w-4 h-4 text-[#ffb300] shrink-0 mt-0.5" [strokeWidth]="2"></lucide-icon>
                    <span>Tu pago se confirma cuando recibamos tu comprobante.</span>
                  </p>
                </div>
              }
            </div>
          }
        </div>
      </div>

      <!-- 2. Cupón colapsable (debajo de métodos de pago) -->
      <div class="space-y-2">
        @if (couponResult()?.valido) {
          <div class="flex items-center justify-between bg-emerald-500/14 border border-emerald-400/35 rounded-xl px-3.5 py-2.5 text-xs gap-2">
            <div class="text-emerald-200 font-bold tabular-nums min-w-0 truncate">
              Cupón {{ couponResult()?.codigo }} aplicado (-{{ couponResult()?.descuento_total || 0 | currencyMxn }})
            </div>
            <button
              type="button"
              (click)="clearCoupon.emit()"
              class="menu-btn-tertiary !min-h-[36px] px-2.5 text-xs text-red-300 shrink-0"
            >
              Quitar
            </button>
          </div>
        } @else if (couponExpanded()) {
          <div class="space-y-2">
            <div class="flex items-center justify-between gap-2">
              <label for="checkout-coupon-input" class="text-xs font-semibold text-[#f7f0e6] flex items-center gap-1.5">
                <lucide-icon name="tag" class="w-4 h-4 text-[#ffb300]" [strokeWidth]="2"></lucide-icon>
                <span>Cupón promocional</span>
              </label>
              <button
                type="button"
                (click)="couponExpanded.set(false)"
                class="text-xs text-[#a99b8b] hover:text-[#f7f0e6] cursor-pointer"
              >
                Ocultar
              </button>
            </div>
            <div class="flex items-center gap-2">
              <input
                id="checkout-coupon-input"
                type="text"
                [ngModel]="couponDraft()"
                [ngModelOptions]="{ standalone: true }"
                (ngModelChange)="onCouponDraftChange($event)"
                placeholder="Código de cupón"
                class="menu-input flex-1 min-w-0 px-3.5 text-base sm:text-sm uppercase"
              />
              <button
                type="button"
                (click)="onApplyCoupon()"
                [disabled]="couponBusy() || !couponDraft().trim()"
                class="menu-btn-secondary px-4 text-xs shrink-0"
              >
                {{ couponBusy() ? 'Validando' : 'Aplicar' }}
              </button>
            </div>
            @if (couponResult() && !couponResult()?.valido && couponResult()?.message) {
              <p class="text-xs text-red-300 font-medium flex items-center gap-1.5" role="alert">
                <lucide-icon name="alert-circle" class="w-4 h-4 shrink-0"></lucide-icon>
                <span>{{ couponResult()?.message }}</span>
              </p>
            }
          </div>
        } @else {
          <button
            type="button"
            (click)="couponExpanded.set(true)"
            class="inline-flex items-center gap-1.5 text-xs font-semibold text-[#ffb300] hover:underline py-1 cursor-pointer"
          >
            <lucide-icon name="tag" class="w-4 h-4" [strokeWidth]="2"></lucide-icon>
            <span>¿Tienes un cupón?</span>
          </button>
        }
      </div>

      <!-- 3. Resumen final compacto (sin texto explicativo de envío) -->
      <div class="bg-[#1c1612] border border-[#ffe8cc]/20 p-4 rounded-2xl space-y-3">
        <div class="flex items-start justify-between gap-2 pb-2.5 border-b border-[#ffe8cc]/12">
          <div>
            <span class="text-xs font-semibold uppercase tracking-wider text-[#d1c4b4]">Resumen del pedido</span>
            <p class="text-2xl font-extrabold text-[#ffb300] mt-0.5 tabular-nums tracking-tight">
              {{ total() | currencyMxn }}
            </p>
            @if (shippingPending()) {
              <p class="text-xs text-amber-300 font-semibold mt-0.5">
                + Envío por confirmar por WhatsApp
              </p>
            }
          </div>
          <div class="w-10 h-10 rounded-xl bg-[#ff7a14]/18 border border-[#ffb300]/35 flex items-center justify-center text-[#ffb300] shrink-0">
            <lucide-icon name="receipt" class="w-5 h-5" [strokeWidth]="2"></lucide-icon>
          </div>
        </div>

        <div class="text-xs text-[#d1c4b4] space-y-1.5">
          <div class="flex justify-between gap-2 tabular-nums">
            <span>Subtotal de productos</span>
            <span class="font-semibold text-[#f7f0e6]">{{ subtotal() | currencyMxn }}</span>
          </div>
          @if (shippingPending()) {
            <div class="flex justify-between gap-2">
              <span>Envío a domicilio</span>
              <span class="font-semibold text-amber-300">Por confirmar</span>
            </div>
          } @else if (shippingFee() > 0) {
            <div class="flex justify-between gap-2 tabular-nums">
              <span>Envío a domicilio</span>
              <span class="font-semibold text-[#f7f0e6]">{{ shippingFee() | currencyMxn }}</span>
            </div>
          } @else if (isDelivery()) {
            <div class="flex justify-between gap-2 text-emerald-300 font-semibold">
              <span>Envío a domicilio</span>
              <span>Gratis</span>
            </div>
          }
          @if (couponResult(); as c) {
            @if (c.valido) {
              <div class="flex justify-between gap-2 text-emerald-300 font-semibold tabular-nums">
                <span>Cupón {{ c.codigo }}</span>
                <span>-{{ c.descuento_total || 0 | currencyMxn }}</span>
              </div>
            }
          }
        </div>

        <div class="pt-2.5 border-t border-[#ffe8cc]/12 text-xs text-[#d1c4b4] space-y-1">
          <p><strong class="text-[#f7f0e6]">Entrega:</strong> {{ serviceSummary() }}</p>
          @if (contactSummary()) {
            <p><strong class="text-[#f7f0e6]">Contacto:</strong> {{ contactSummary() }}</p>
          }
        </div>
      </div>

      <!-- 4. Tiempo estimado unificado (oculto en mesa si etaMessage es vacío) -->
      @if (etaMessage()) {
        <div class="p-3.5 bg-[#1c1612] border border-[#ffe8cc]/16 rounded-xl flex items-start gap-2.5 text-xs text-[#d1c4b4]">
          <lucide-icon name="clock" class="w-4 h-4 text-[#ffb300] shrink-0 mt-0.5" [strokeWidth]="2"></lucide-icon>
          <span>{{ etaMessage() }}</span>
        </div>
      }
    </div>
  `
})
export class CheckoutPaymentStepComponent {
  form = input.required<FormGroup>();
  serviceCode = input<ServiceCode>('delivery');
  subtotal = input<number>(0);
  total = input.required<number>();
  shippingFee = input<number>(0);
  shippingPending = input<boolean>(false);
  isDelivery = input<boolean>(false);
  deliveryMessage = input<string>('');
  serviceSummary = input<string>('');
  contactSummary = input<string>('');
  etaMessage = input<string>('');
  couponResult = input<CouponValidationResult | null>(null);
  couponBusy = input<boolean>(false);
  paymentConfig = input<PublicPaymentConfig | null>(null);
  cashPayAmount = input<number | null>(null);

  applyCoupon = output<string>();
  clearCoupon = output<void>();
  cashPayAmountChange = output<number | null>();
  copyText = output<{ value: string; toastMessage: string }>();

  readonly couponDraft = signal('');
  readonly couponExpanded = signal(false);
  readonly howToTransferOpen = signal(true);
  readonly cashPresets = [200, 500, 1000];

  readonly isTransferActive = computed(() => this.paymentConfig()?.transferencia_activa === true);
  readonly rawClabe = computed(() => stripClabeSpaces(this.paymentConfig()?.transferencia_clabe));
  readonly formattedClabe = computed(() => formatClabeBlocks(this.paymentConfig()?.transferencia_clabe));

  selectedMethod(): string {
    return String(this.form().get('metodo_pago')?.value || 'efectivo').toLowerCase();
  }

  cashDescription(): string {
    const code = this.serviceCode();
    if (code === 'mesa') return 'Pagas en tu mesa';
    if (code === 'llevar') return 'Pagas al recoger';
    return 'Pagas al recibir tu pedido';
  }

  cardDescription(): string {
    const code = this.serviceCode();
    if (code === 'mesa') return 'Pagas con tarjeta en tu mesa';
    if (code === 'llevar') return 'Pagas con tarjeta al recoger';
    return 'Llevamos terminal para cobro';
  }

  selectPaymentMethod(method: 'efectivo' | 'tarjeta' | 'transferencia'): void {
    this.form().get('metodo_pago')?.setValue(method);
  }

  onCouponDraftChange(raw: string): void {
    this.couponDraft.set(String(raw ?? '').toUpperCase());
  }

  onApplyCoupon(): void {
    const clean = this.couponDraft().trim().toUpperCase();
    if (!clean) return;
    this.applyCoupon.emit(clean);
  }

  setCashAmount(amount: number | null): void {
    if (amount == null) {
      this.cashPayAmountChange.emit(null);
      return;
    }
    this.cashPayAmountChange.emit(Number(amount.toFixed(2)));
  }

  onCashInputChange(raw: number | string | null): void {
    if (raw === null || raw === '' || raw === undefined) {
      this.cashPayAmountChange.emit(null);
      return;
    }
    const num = Number(raw);
    if (!Number.isFinite(num) || num < 0) {
      this.cashPayAmountChange.emit(null);
      return;
    }
    this.cashPayAmountChange.emit(num);
  }

  isExactCashSelected(): boolean {
    const v = this.cashPayAmount();
    return v != null && Math.abs(v - this.total()) < 0.01;
  }

  cashFeedback(): { tone: 'ok' | 'error'; text: string } | null {
    const amt = this.cashPayAmount();
    if (amt == null) return null;
    const tot = Number(this.total() || 0);
    if (amt + 0.009 < tot) {
      return {
        tone: 'error',
        text: `Ingresa un monto igual o mayor a $${tot.toFixed(2)}.`,
      };
    }
    const change = Math.max(0, amt - tot);
    if (change < 0.01) {
      return { tone: 'ok', text: 'Pago exacto.' };
    }
    return { tone: 'ok', text: `Cambio: $${change.toFixed(2)}` };
  }

  emitCopy(value: string, toastMessage: string): void {
    if (!value) return;
    this.copyText.emit({ value, toastMessage });
  }
}
