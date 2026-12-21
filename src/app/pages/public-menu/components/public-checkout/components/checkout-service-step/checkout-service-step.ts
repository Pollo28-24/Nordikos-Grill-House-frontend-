import { Component, input, output } from '@angular/core';
import { CommonModule } from '@angular/common';
import { LucideAngularModule } from 'lucide-angular';
import { QrTableSessionContext } from '@core/services/qr-table-session.service';
import { formatServiceDisplayName } from '@core/utils/text-format.utils';

@Component({
  selector: 'app-checkout-service-step',
  standalone: true,
  imports: [CommonModule, LucideAngularModule],
  template: `
    <div class="space-y-4 menu-step-enter">
      @if (qrTable(); as qr) {
        <div
          class="p-3.5 rounded-2xl bg-[#231912] border border-[#ffb300]/45 flex flex-col gap-2.5"
          data-testid="checkout-service-qr-banner"
        >
          <div class="text-xs text-[#f7f0e6]">
            <p class="font-bold text-[#ffb300]">
              Pedido vinculado por QR a Mesa {{ qr.numero }}@if (qr.unida_a_mesa_id && qr.mesa_principal_numero) { · Unida a Mesa {{ qr.mesa_principal_numero }} }{{ qr.zona_nombre ? ' (' + qr.zona_nombre + ')' : '' }}
            </p>
            <p class="text-[#d1c4b4] mt-0.5">
              Para ordenar en otro canal, libera primero el vínculo de tu mesa.
            </p>
          </div>
          <button
            type="button"
            (click)="exitQrMode.emit()"
            data-testid="checkout-exit-qr-btn"
            class="menu-btn-secondary px-3.5 text-xs self-start"
          >
            Cambiar a Para llevar / A domicilio
          </button>
        </div>
      }

      @if (orderingBlockedReason(); as blocked) {
        <div role="alert" class="p-3.5 rounded-2xl bg-amber-500/14 border border-amber-400/40 flex items-start gap-2.5 text-xs text-amber-100">
          <lucide-icon name="clock" class="w-4 h-4 text-[#ffb300] shrink-0 mt-0.5" [strokeWidth]="2"></lucide-icon>
          <span>{{ blocked }}</span>
        </div>
      }

      <div role="radiogroup" aria-label="Método de entrega" class="space-y-2.5">
        @for (st of serviceTypes(); track st.id) {
          @let icon = getServiceIcon(st.nombre);
          @let disabled = isOptionDisabled(st.nombre);
          @let selected = selectedServiceId() === st.id;
          <button
            type="button"
            role="radio"
            [attr.aria-checked]="selected"
            [disabled]="disabled"
            (click)="selectService.emit(st)"
            class="w-full p-3.5 rounded-2xl border text-left transition-[background-color,border-color,transform] duration-150 flex items-center gap-3 active:scale-[0.99] cursor-pointer select-none disabled:opacity-45 disabled:cursor-not-allowed min-h-[72px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ffb300]"
            [ngClass]="selected
              ? 'border-[#ffb300] bg-[#2a1d13]'
              : 'border-[#ffe8cc]/18 bg-[#1c1612] hover:border-[#ffb300]/50 hover:bg-[#241c16]'"
          >
            <div
              class="w-11 h-11 rounded-xl flex items-center justify-center shrink-0 transition-colors duration-150"
              [ngClass]="selected
                ? 'bg-gradient-to-br from-[#ff7a14] to-[#ffb300] text-[#14100c]'
                : 'bg-[#241c16] text-[#ffb300] border border-[#ffe8cc]/16'"
            >
              <lucide-icon [name]="icon" class="w-5 h-5" [strokeWidth]="2"></lucide-icon>
            </div>

            <div class="min-w-0 flex-1">
              <h4 class="font-bold text-sm text-[#f7f0e6]">{{ formatServiceName(st.nombre) }}</h4>
              <p class="text-xs text-[#d1c4b4] mt-0.5 leading-snug">
                {{ getServiceMeta(icon) }}
              </p>
              @if (disabled && getDisabledReason(icon); as reason) {
                <p class="text-xs text-amber-300 font-medium mt-0.5">{{ reason }}</p>
              }
            </div>

            <span
              class="w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 transition-colors duration-150"
              [ngClass]="selected ? 'border-[#ffb300] bg-[#ffb300]' : 'border-[#a99b8b]'"
              aria-hidden="true"
            >
              @if (selected) {
                <span class="w-2 h-2 rounded-full bg-[#14100c]"></span>
              }
            </span>
          </button>
        }
      </div>
    </div>
  `
})
export class CheckoutServiceStepComponent {
  serviceTypes = input.required<{ id: number; nombre: string }[]>();
  selectedServiceId = input<number | null>(null);
  qrTable = input<QrTableSessionContext | null>(null);
  orderingBlockedReason = input<string | null>(null);
  deliveryMeta = input<string>('Envío según zona de cobertura.');
  deliveryEtaLabel = input<string>('~25–45 min');
  pickupEtaMinutes = input<number>(25);

  selectService = output<{ id: number; nombre: string }>();
  exitQrMode = output<void>();

  formatServiceName(name: string): string {
    return formatServiceDisplayName(name);
  }

  getServiceIcon(name: string): string {
    const n = name.toLowerCase();
    if (n.includes('mesa') || n.includes('comedor')) return 'utensils';
    if (n.includes('domicilio') || n.includes('delivery')) return 'bike';
    return 'shopping-bag';
  }

  getServiceMeta(icon: string): string {
    if (icon === 'utensils') return 'Requiere número de mesa o código QR.';
    if (icon === 'bike') return `${this.deliveryEtaLabel()} · ${this.deliveryMeta()}`;
    return `Listo para recoger en ~${this.pickupEtaMinutes()} min.`;
  }

  isOptionDisabled(name: string): boolean {
    const icon = this.getServiceIcon(name);
    if (this.qrTable() && icon !== 'utensils') return true;
    if (!this.qrTable() && this.orderingBlockedReason()) return true;
    return false;
  }

  getDisabledReason(icon: string): string | null {
    if (this.qrTable() && icon !== 'utensils') {
      return 'Libera tu mesa QR para elegir este canal.';
    }
    if (!this.qrTable() && this.orderingBlockedReason()) {
      return this.orderingBlockedReason();
    }
    return null;
  }
}
