import { Component, computed, inject, output } from '@angular/core';
import { CommonModule } from '@angular/common';
import { LucideAngularModule } from 'lucide-angular';
import { CurrencyMxnPipe } from '@shared/pipes/currency-mxn.pipe';
import { CustomizationStore } from '../../store/customization.store';

@Component({
  selector: 'app-modal-hero-header',
  standalone: true,
  imports: [CommonModule, LucideAngularModule, CurrencyMxnPipe],
  template: `
    @if (store.product(); as p) {
      <!-- 1. Imagen de Cabecera con Botón de Cierre Ergonómico -->
      <div class="relative h-44 sm:h-52 bg-[#100c09] shrink-0 overflow-hidden">
        @if (heroImageUrl(); as imgUrl) {
          <img [src]="imgUrl" [alt]="p.nombre" class="absolute inset-0 w-full h-full object-cover blur-2xl opacity-35 scale-110 pointer-events-none" />
          <img [src]="imgUrl" [alt]="p.nombre" class="relative w-full h-full object-contain p-3 drop-shadow-[0_12px_24px_rgba(0,0,0,0.6)]" />
        } @else {
          <div class="w-full h-full flex flex-col items-center justify-center gap-1.5 bg-gradient-to-br from-[#2a2019] to-[#19130f] text-[#a99b8b]">
            <lucide-icon name="utensils" class="h-10 w-10 opacity-80" [strokeWidth]="1.75"></lucide-icon>
            <span class="text-xs font-medium opacity-85">Sin foto</span>
          </div>
        }

        <div class="absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-[#1c1612] via-[#1c1612]/45 to-transparent pointer-events-none"></div>

        <!-- Botón de Cierre Táctil >= 44px -->
        <button
          type="button"
          (click)="onClose.emit()"
          class="absolute top-3 right-3 w-11 h-11 bg-[#241c16]/90 hover:bg-[#2e241c] active:scale-[0.95] text-[#f7f0e6] border border-[#ffe8cc]/22 rounded-xl backdrop-blur-md transition-[background-color,transform] duration-150 flex items-center justify-center z-20 cursor-pointer touch-manipulation shadow-[0_6px_18px_rgba(0,0,0,0.45)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ffb300]"
          title="Cerrar ventana"
          aria-label="Cerrar ventana"
        >
          <lucide-icon name="x" class="h-5 w-5" [strokeWidth]="2"></lucide-icon>
        </button>
      </div>

      <!-- 2. Título, Resumen de Precio y Descripción -->
      <div class="px-4 sm:px-5 pt-2.5 pb-3 bg-[#1c1612] border-b border-[#ffe8cc]/16">
        <div class="flex items-start justify-between gap-3">
          <h3 class="font-serif text-lg sm:text-xl font-bold text-[#f7f0e6] leading-tight tracking-tight min-w-0">
            {{ p.nombre }}
          </h3>

          @if (!(p.variants && p.variants.length > 0)) {
            <div class="flex flex-col items-end shrink-0 leading-tight">
              @if (p.descuento && p.descuento > 0) {
                <del class="text-xs text-[#a99b8b] font-medium tabular-nums">
                  {{ p.precio! | currencyMxn }}
                </del>
                <span class="text-sm sm:text-base font-extrabold text-emerald-300 tabular-nums">
                  {{ Math.max(0, (p.precio || 0) - (p.descuento || 0)) | currencyMxn }}
                </span>
              } @else {
                <span class="text-sm sm:text-base font-extrabold text-[#ffb300] tabular-nums">
                  {{ (p.precio || 0) | currencyMxn }}
                </span>
              }
            </div>
          }
        </div>

        @if (p.descripcion) {
          <p class="text-xs sm:text-sm text-[#d1c4b4] leading-relaxed mt-1.5 max-h-16 overflow-y-auto menu-scrollbar break-words">
            {{ p.descripcion }}
          </p>
        }
      </div>
    }
  `
})
export class ModalHeroHeaderComponent {
  readonly store = inject(CustomizationStore);
  readonly onClose = output<void>();
  protected readonly Math = Math;

  protected readonly heroImageUrl = computed(() => {
    const p = this.store.product();
    return p?.images?.[0]?.url || p?.imagen_url || null;
  });
}
