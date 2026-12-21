import { Component, computed, input, output } from '@angular/core';
import { CommonModule } from '@angular/common';
import { LucideAngularModule } from 'lucide-angular';
import { CurrencyMxnPipe } from '@shared/pipes/currency-mxn.pipe';
import { CartItem } from '@core/services/public-cart.service';

@Component({
  selector: 'app-checkout-summary-accordion',
  standalone: true,
  imports: [CommonModule, LucideAngularModule, CurrencyMxnPipe],
  template: `
    <div class="border-b border-[#ffe8cc]/16 bg-[#17120e] px-4 sm:px-6 py-2.5 shrink-0">
      <button
        type="button"
        (click)="toggle.emit()"
        [attr.aria-expanded]="isExpanded()"
        class="w-full min-h-[44px] lg:min-h-[40px] flex items-center justify-between gap-2 text-left text-xs font-semibold text-[#f7f0e6] cursor-pointer select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ffb300] rounded-xl"
      >
        <div class="flex items-center gap-2 min-w-0">
          <span class="bg-[#ff7a14]/18 border border-[#ffb300]/35 text-[#ffb300] font-bold px-2.5 py-0.5 rounded-full text-[11px] tabular-nums shrink-0">
            {{ totalUnits() }} {{ totalUnits() === 1 ? 'producto' : 'productos' }}
          </span>
          <span class="text-[#d1c4b4] truncate">Resumen del pedido</span>
        </div>
        <div class="flex items-center gap-2 shrink-0">
          <div class="text-right">
            <span class="flex items-baseline justify-end gap-1.5 leading-tight">
              <span class="text-xs font-medium text-[#d1c4b4]">Total</span>
              <span class="font-extrabold text-[#ffb300] text-sm tabular-nums">{{ total() | currencyMxn }}</span>
            </span>
            @if (shippingPending()) {
              <span class="text-xs text-amber-300 font-semibold block leading-tight mt-0.5">+ envío por confirmar</span>
            } @else if (shippingFee() > 0) {
              <span class="text-xs text-[#d1c4b4] font-medium block leading-tight mt-0.5 tabular-nums">Envío {{ shippingFee() | currencyMxn }}</span>
            }
          </div>
          <lucide-icon
            [name]="isExpanded() ? 'chevron-up' : 'chevron-down'"
            class="h-5 w-5 text-[#d1c4b4] shrink-0"
            [strokeWidth]="2"
          ></lucide-icon>
        </div>
      </button>

      @if (isExpanded()) {
        <div class="mt-2 pt-2.5 border-t border-[#ffe8cc]/12 space-y-2 max-h-44 overflow-y-auto pr-1 menu-scrollbar">
          @for (item of items(); track item.id) {
            <div class="flex items-start justify-between text-xs py-0.5 text-[#f7f0e6] gap-2">
              <div class="flex flex-col min-w-0">
                <span class="font-semibold truncate">
                  {{ item.cantidad }}x {{ item.nombre }}{{ item.variante ? ' (' + item.variante.nombre + ')' : '' }}
                </span>
                @if (item.modificadores && item.modificadores.length > 0) {
                  <div class="flex flex-wrap gap-1 mt-1">
                    @for (m of item.modificadores; track (m.modificador_id ?? '') + '-' + m.nombre_modificador + '-' + $index) {
                      <span class="text-[11px] font-semibold text-emerald-200 bg-emerald-500/14 border border-emerald-400/28 px-1.5 py-0.5 rounded-lg">
                        +{{ m.nombre_modificador }}@if (m.cantidad > 1) { x{{ m.cantidad }} }
                      </span>
                    }
                  </div>
                }
              </div>
              <span class="font-bold shrink-0 text-[#f7f0e6] tabular-nums">
                {{ ((item.precio_total_unitario || item.precio) * item.cantidad) | currencyMxn }}
              </span>
            </div>
          }

          @if (shippingFee() > 0 || discount() > 0 || shippingPending()) {
            <div class="pt-2 border-t border-[#ffe8cc]/12 space-y-1 text-xs tabular-nums">
              <div class="flex justify-between text-[#d1c4b4]">
                <span>Subtotal</span>
                <span>{{ subtotal() | currencyMxn }}</span>
              </div>
              @if (shippingPending()) {
                <div class="flex justify-between text-amber-300 font-medium">
                  <span>Envío</span>
                  <span>Por confirmar</span>
                </div>
              } @else if (shippingFee() > 0) {
                <div class="flex justify-between text-[#d1c4b4]">
                  <span>Envío</span>
                  <span>{{ shippingFee() | currencyMxn }}</span>
                </div>
              }
              @if (discount() > 0) {
                <div class="flex justify-between text-emerald-300 font-semibold">
                  <span>Cupón</span>
                  <span>-{{ discount() | currencyMxn }}</span>
                </div>
              }
            </div>
          }
        </div>
      }
    </div>
  `
})
export class CheckoutSummaryAccordionComponent {
  items = input.required<CartItem[]>();
  total = input.required<number>();
  subtotal = input<number>(0);
  shippingFee = input<number>(0);
  shippingPending = input<boolean>(false);
  discount = input<number>(0);
  isExpanded = input<boolean>(false);
  toggle = output<void>();

  protected readonly totalUnits = computed(() =>
    this.items().reduce((acc, item) => acc + (Number(item.cantidad) || 0), 0)
  );
}
