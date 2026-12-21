import { Component, computed, input, output } from '@angular/core';
import { CommonModule } from '@angular/common';
import { LucideAngularModule } from 'lucide-angular';
import { CurrencyMxnPipe } from '@shared/pipes/currency-mxn.pipe';
import { ServiceCode } from '../../public-checkout';
import { ClientSubmittedOrder, OrderRequestLocation } from '@core/models/order.model';
import { getGoogleMapsUrl } from '@core/utils/order-location.utils';
import type { PublicPaymentConfig } from '@core/services/store-config.service';
import { formatClabeBlocks, stripClabeSpaces } from '@core/utils/clabe.utils';
import { toReadableSentence, toReadableTitleCase } from '@core/utils/text-format.utils';

@Component({
  selector: 'app-checkout-success-step',
  standalone: true,
  imports: [CommonModule, LucideAngularModule, CurrencyMxnPipe],
  template: `
    <div class="pt-4 pb-2 space-y-4 menu-step-enter">
      <div class="text-center space-y-1.5">
        <div class="w-14 h-14 bg-emerald-500/15 border border-emerald-400/40 text-emerald-300 rounded-full flex items-center justify-center mx-auto">
          <lucide-icon name="check-circle-2" class="h-7 w-7" [strokeWidth]="2"></lucide-icon>
        </div>
        <h3 class="font-serif text-xl sm:text-2xl font-bold text-[#f7f0e6]">
          ¡Pedido recibido!
        </h3>
        <p class="text-sm text-[#d1c4b4] max-w-sm mx-auto leading-relaxed">
          {{ etaLabel() || 'Tu pedido fue enviado al restaurante.' }}
        </p>
      </div>

      <!-- Tarjeta de transferencia (solo pedidos por transferencia) -->
      @if (isTransferOrder() && paymentConfig()?.transferencia_activa) {
        <div class="bg-[#231912] border border-[#ffb300]/45 rounded-2xl p-4 space-y-3 text-left">
          <div class="flex items-center justify-between gap-2 pb-2 border-b border-[#ffe8cc]/12">
            <h4 class="text-sm font-bold text-[#ffb300] flex items-center gap-2">
              <lucide-icon name="smartphone" class="w-4 h-4 shrink-0" [strokeWidth]="2"></lucide-icon>
              <span>Datos para tu transferencia</span>
            </h4>
            <span class="px-2 py-0.5 rounded-full bg-amber-500/15 border border-amber-400/35 text-[11px] font-bold text-amber-300 shrink-0">
              Pago por confirmar
            </span>
          </div>

          <div class="space-y-2.5 text-xs">
            <div class="flex items-center justify-between gap-2">
              <div class="min-w-0">
                <span class="block text-[11px] text-[#a99b8b]">Beneficiario</span>
                <span class="text-sm font-semibold text-[#f7f0e6] break-words">{{ paymentConfig()?.transferencia_beneficiario }}</span>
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

            <div class="flex items-center justify-between gap-2">
              <div class="min-w-0">
                <span class="block text-[11px] text-[#a99b8b]">CLABE interbancaria</span>
                <span class="text-sm font-mono font-bold text-[#ffb300] tabular-nums tracking-wide break-all">{{ formattedClabe() }}</span>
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

            <div>
              <span class="block text-[11px] text-[#a99b8b]">Institución</span>
              <span class="text-sm font-semibold text-[#f7f0e6]">{{ paymentConfig()?.transferencia_institucion }}</span>
            </div>

            <div class="flex items-center justify-between gap-2">
              <div class="min-w-0">
                <span class="block text-[11px] text-[#a99b8b]">Monto exacto</span>
                <span class="text-base font-extrabold text-[#ffb300] tabular-nums">{{ total() | currencyMxn }}</span>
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

            <div class="flex items-center justify-between gap-2">
              <div class="min-w-0">
                <span class="block text-[11px] text-[#a99b8b]">Concepto</span>
                <span class="text-sm font-mono font-bold text-[#f7f0e6] tabular-nums">{{ requestCode() }}</span>
              </div>
              <button
                type="button"
                (click)="emitCopy(requestCode(), 'Folio copiado')"
                class="menu-btn-secondary !min-h-[44px] px-3 text-xs shrink-0"
              >
                <lucide-icon name="copy" class="w-4 h-4 text-[#ffb300]" [strokeWidth]="2"></lucide-icon>
                <span>Copiar</span>
              </button>
            </div>
          </div>

          <p class="text-xs text-amber-200 font-medium pt-1">
            Tu pago se confirma cuando recibamos tu comprobante.
          </p>
        </div>
      }

      <div class="bg-[#1c1612] border border-[#ffe8cc]/18 rounded-2xl p-4 space-y-3.5 text-left">
        <div class="flex items-center justify-between gap-2 pb-3 border-b border-[#ffe8cc]/12">
          <div class="min-w-0">
            <span class="block text-xs font-semibold text-[#d1c4b4]">Folio</span>
            <span class="text-xl font-black text-[#ffb300] font-mono tracking-wider tabular-nums">
              #{{ requestCode() }}
            </span>
          </div>

          <div
            class="flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold border shrink-0"
            [ngClass]="{
              'bg-amber-500/15 text-[#ffb300] border-[#ffb300]/35': serviceCode() === 'mesa',
              'bg-sky-500/15 text-sky-300 border-sky-400/35': serviceCode() === 'llevar',
              'bg-emerald-500/15 text-emerald-300 border-emerald-400/35': serviceCode() === 'delivery'
            }"
          >
            @if (serviceCode() === 'mesa') {
              <lucide-icon name="utensils" class="w-4 h-4"></lucide-icon>
              <span>En mesa</span>
            } @else if (serviceCode() === 'delivery') {
              <lucide-icon name="bike" class="w-4 h-4"></lucide-icon>
              <span>A domicilio</span>
            } @else {
              <lucide-icon name="shopping-bag" class="w-4 h-4"></lucide-icon>
              <span>Para llevar</span>
            }
          </div>
        </div>

        @if (order(); as ord) {
          <div class="text-xs space-y-2 text-[#d1c4b4] bg-[#14100c] p-3 rounded-xl border border-[#ffe8cc]/12">
            <p class="flex items-center gap-2">
              <lucide-icon name="user" class="w-4 h-4 text-[#ffb300] shrink-0"></lucide-icon>
              <span><strong class="text-[#f7f0e6]">Cliente:</strong> {{ formatTitle(ord.cliente.nombre) }} ({{ ord.cliente.telefono }})</span>
            </p>
            @if (ord.metodo_pago) {
              <p class="flex items-center gap-2">
                <lucide-icon name="credit-card" class="w-4 h-4 text-[#ffb300] shrink-0"></lucide-icon>
                <span><strong class="text-[#f7f0e6]">Pago:</strong> {{ getPaymentMethodLabel(ord.metodo_pago) }}</span>
              </p>
            }
            @if (ord.service_code === 'delivery' && ord.cliente.direccion) {
              <p class="flex items-start gap-2">
                <lucide-icon name="map-pin" class="w-4 h-4 text-[#ffb300] shrink-0 mt-0.5"></lucide-icon>
                <span><strong class="text-[#f7f0e6]">Dirección:</strong> {{ formatTitle(ord.cliente.direccion) }}</span>
              </p>
              @if (ord.cliente.referencias) {
                <p class="flex items-start gap-2">
                  <lucide-icon name="info" class="w-4 h-4 text-[#ffb300] shrink-0 mt-0.5"></lucide-icon>
                  <span><strong class="text-[#f7f0e6]">Referencias:</strong> {{ formatSentence(ord.cliente.referencias) }}</span>
                </p>
              }
              @if (getMapsUrl(ord.location, ord.cliente.direccion); as mapsUrl) {
                <a [href]="mapsUrl" target="_blank" rel="noopener" class="inline-flex items-center gap-1.5 text-xs font-bold text-sky-300 hover:underline pt-0.5">
                  <lucide-icon name="external-link" class="w-4 h-4"></lucide-icon>
                  <span>Ver ubicación en Google Maps</span>
                </a>
              }
            }
          </div>

          <div>
            <h4 class="text-xs font-bold text-[#d1c4b4] mb-2 tabular-nums">
              Productos ({{ totalUnits() }})
            </h4>
            <div class="divide-y divide-[#ffe8cc]/10 max-h-44 overflow-y-auto pr-1 menu-scrollbar">
              @for (item of ord.items; track item.id) {
                <div class="py-2 flex items-start justify-between gap-2 text-xs">
                  <div class="grow min-w-0">
                    <p class="font-bold text-[#f7f0e6]">
                      {{ item.cantidad }}x {{ item.nombre }}
                      @if (item.variante) {
                        <span class="text-[#ffb300] font-semibold">({{ item.variante.nombre }})</span>
                      }
                    </p>
                    @if (item.nota) {
                      <p class="text-xs text-[#d1c4b4] italic mt-0.5">Nota: "{{ item.nota }}"</p>
                    }
                  </div>
                  <span class="font-bold text-[#f7f0e6] shrink-0 tabular-nums">
                    {{ (item.precio * item.cantidad) | currencyMxn }}
                  </span>
                </div>
              }
            </div>
          </div>
        }

        <div class="pt-3 border-t border-[#ffe8cc]/12 space-y-1.5">
          @if (serviceCode() === 'delivery' && !shippingPending() && order(); as ord) {
            <div class="flex items-center justify-between text-xs text-[#d1c4b4] tabular-nums">
              <span>Envío a domicilio</span>
              <span [class]="(ord.costo_envio ?? 0) === 0 ? 'text-emerald-300 font-semibold' : 'text-[#f7f0e6] font-semibold'">
                {{ (ord.costo_envio ?? 0) === 0 ? 'Gratis' : ((ord.costo_envio ?? 0) | currencyMxn) }}
              </span>
            </div>
          }
          <div class="flex items-baseline justify-between gap-2">
            <div>
              <span class="text-xs font-bold text-[#d1c4b4] block">Total</span>
              @if (shippingPending()) {
                <span class="text-xs text-amber-300 font-semibold">+ envío por confirmar por WhatsApp</span>
              }
            </div>
            <span class="text-xl font-extrabold text-[#ffb300] tabular-nums">
              {{ total() | currencyMxn }}
            </span>
          </div>
        </div>
      </div>

      <!-- Jerarquía de botones diferenciada según método de pago -->
      <div class="space-y-2.5">
        @if (isTransferOrder()) {
          <a
            [href]="transferReceiptWhatsappUrl() || whatsappUrl()"
            target="_blank"
            rel="noopener"
            class="w-full menu-btn-primary menu-cta-main text-sm"
          >
            <lucide-icon name="message-circle" class="h-5 w-5 shrink-0" [strokeWidth]="2"></lucide-icon>
            <span>Enviar comprobante por WhatsApp</span>
          </a>

          <button
            type="button"
            (click)="viewHistory.emit()"
            class="w-full menu-btn-secondary text-sm"
          >
            Ver mis pedidos
          </button>

          <button
            type="button"
            (click)="close.emit()"
            class="w-full menu-btn-tertiary text-xs"
          >
            Volver al menú
          </button>
        } @else {
          <button
            type="button"
            (click)="viewHistory.emit()"
            class="w-full menu-btn-primary menu-cta-main text-sm"
          >
            Ver mis pedidos
          </button>

          <a
            [href]="whatsappUrl()"
            target="_blank"
            rel="noopener"
            class="w-full menu-btn-secondary text-sm"
          >
            <lucide-icon name="message-circle" class="h-5 w-5 text-emerald-300 shrink-0" [strokeWidth]="2"></lucide-icon>
            <span>Enviar resumen por WhatsApp</span>
          </a>

          <button
            type="button"
            (click)="close.emit()"
            class="w-full menu-btn-tertiary text-xs"
          >
            Volver al menú
          </button>
        }
      </div>
    </div>
  `
})
export class CheckoutSuccessStepComponent {
  requestCode = input.required<string>();
  serviceCode = input.required<ServiceCode>();
  order = input<ClientSubmittedOrder | null>(null);
  total = input.required<number>();
  shippingPending = input<boolean>(false);
  deliveryMessage = input<string>('');
  etaLabel = input<string>('');
  whatsappUrl = input.required<string>();
  transferReceiptWhatsappUrl = input<string>('');
  paymentConfig = input<PublicPaymentConfig | null>(null);
  ordersCount = input<number>(0);

  viewHistory = output<void>();
  newOrder = output<void>();
  close = output<void>();
  copyText = output<{ value: string; toastMessage: string }>();

  readonly totalUnits = computed(() =>
    (this.order()?.items ?? []).reduce((acc, item) => acc + (Number(item.cantidad) || 0), 0)
  );

  readonly isTransferOrder = computed(() => {
    const m = (this.order()?.metodo_pago || '').toLowerCase();
    return m.includes('transferencia') || m.includes('spei') || m === 'transfer';
  });

  readonly rawClabe = computed(() => stripClabeSpaces(this.paymentConfig()?.transferencia_clabe));
  readonly formattedClabe = computed(() => formatClabeBlocks(this.paymentConfig()?.transferencia_clabe));

  getMapsUrl(location?: OrderRequestLocation | null, address?: string | null): string | null {
    return getGoogleMapsUrl(location, address);
  }

  formatTitle(val?: string | null): string {
    return toReadableTitleCase(val);
  }

  formatSentence(val?: string | null): string {
    return toReadableSentence(val);
  }

  emitCopy(value: string, toastMessage: string): void {
    if (!value) return;
    this.copyText.emit({ value, toastMessage });
  }

  getPaymentMethodLabel(method?: string | null): string {
    if (!method) return 'Efectivo';
    const p = method.toLowerCase();
    if (p.includes('efectivo') || p === 'cash') return 'Efectivo';
    if (p.includes('tarjeta') || p.includes('terminal') || p === 'card') return 'Tarjeta (terminal física)';
    if (p.includes('transferencia') || p.includes('spei') || p === 'transfer') return 'Transferencia bancaria';
    return method;
  }
}
