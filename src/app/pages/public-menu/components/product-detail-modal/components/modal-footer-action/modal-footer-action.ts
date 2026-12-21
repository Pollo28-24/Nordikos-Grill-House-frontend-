import { Component, inject, input, output } from '@angular/core';
import { CommonModule } from '@angular/common';
import { LucideAngularModule } from 'lucide-angular';
import { CurrencyMxnPipe } from '@shared/pipes/currency-mxn.pipe';
import { CustomizationStore } from '../../store/customization.store';

@Component({
  selector: 'app-modal-footer-action',
  standalone: true,
  imports: [CommonModule, LucideAngularModule, CurrencyMxnPipe],
  template: `
    <div class="border-t border-[#ffe8cc]/16 bg-[#1c1612] shrink-0 p-3.5 sm:p-4 pb-[calc(0.875rem+env(safe-area-inset-bottom,0px))] space-y-2.5">
      <!-- Alerta clickeable que lleva directo a la sección obligatoria pendiente -->
      @if (!store.validation().isValid && store.validation().blockingMessage) {
        <button
          type="button"
          (click)="onJumpToMissing.emit()"
          class="w-full min-h-[40px] px-3 py-2 rounded-xl bg-amber-500/15 hover:bg-amber-500/22 border border-[#ffb300]/40 text-amber-100 text-xs font-semibold flex items-center justify-between gap-2 text-left transition-colors duration-150 cursor-pointer menu-step-enter"
        >
          <span class="flex items-center gap-2 min-w-0">
            <lucide-icon name="alert-circle" class="w-4 h-4 text-[#ffb300] shrink-0" [strokeWidth]="2"></lucide-icon>
            <span class="truncate">{{ store.validation().blockingMessage }}</span>
          </span>
          <span class="text-[#ffb300] font-bold whitespace-nowrap shrink-0">Ir ahora →</span>
        </button>
      }

      <!-- Fila de Acciones: Stepper de Cantidad + CTA Agregar -->
      <div class="flex items-center gap-2.5 sm:gap-3">
        <!-- Stepper de Cantidad simétrico (44px táctil / 40px desktop) -->
        <div class="flex items-center bg-[#120e0b] border border-[#ffe8cc]/22 rounded-xl p-1 gap-1 shrink-0">
          <button
            type="button"
            (click)="store.updateQuantity(-1)"
            [disabled]="store.quantity() <= 1"
            class="w-11 h-11 lg:w-10 lg:h-10 flex items-center justify-center rounded-lg bg-[#241c16] text-[#f7f0e6] hover:bg-[#2e241c] active:scale-[0.94] transition-[background-color,transform] duration-150 disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#ffb300]"
            title="Disminuir cantidad"
            aria-label="Disminuir cantidad"
          >
            <lucide-icon name="minus" class="h-4 w-4" [strokeWidth]="2"></lucide-icon>
          </button>

          <span class="w-8 text-center font-extrabold text-[#f7f0e6] text-sm tabular-nums select-none">
            {{ store.quantity() }}
          </span>

          <button
            type="button"
            (click)="store.updateQuantity(1)"
            class="w-11 h-11 lg:w-10 lg:h-10 flex items-center justify-center rounded-lg bg-[#241c16] text-[#ffb300] hover:bg-[#ffb300]/20 active:scale-[0.94] transition-[background-color,transform] duration-150 cursor-pointer touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#ffb300]"
            title="Aumentar cantidad"
            aria-label="Aumentar cantidad"
          >
            <lucide-icon name="plus" class="h-4 w-4" [strokeWidth]="2"></lucide-icon>
          </button>
        </div>

        <!-- Botón Principal de Acción -->
        <button
          type="button"
          (click)="onAddToCart.emit()"
          [disabled]="!store.validation().isValid"
          class="flex-1 menu-btn-primary menu-cta-main text-xs sm:text-sm !justify-between px-3.5 sm:px-5 min-w-0"
          [class]="isAdded() ? '!bg-emerald-500 !bg-none !text-[#14100c] !border-emerald-400' : ''"
        >
          @if (isAdded()) {
            <span class="flex items-center justify-center gap-2 w-full">
              <lucide-icon name="check-circle" class="h-4 w-4" [strokeWidth]="2"></lucide-icon>
              <span>¡Agregado al pedido!</span>
            </span>
          } @else {
            <span class="flex items-center gap-1.5 sm:gap-2 truncate">
              <lucide-icon name="shopping-bag" class="h-4 w-4 shrink-0" [strokeWidth]="2"></lucide-icon>
              <span class="truncate">Agregar al pedido</span>
            </span>
            <span class="font-black text-sm sm:text-base tabular-nums shrink-0 ml-1">
              {{ store.pricing().finalTotal | currencyMxn }}
            </span>
          }
        </button>
      </div>
    </div>
  `
})
export class ModalFooterActionComponent {
  readonly store = inject(CustomizationStore);
  readonly isAdded = input<boolean>(false);
  readonly onAddToCart = output<void>();
  readonly onJumpToMissing = output<void>();
}
