import {
  Component,
  inject,
  viewChild,
  ElementRef,
  AfterViewInit,
  OnDestroy,
  PLATFORM_ID,
  effect
} from '@angular/core';
import { CommonModule, isPlatformBrowser } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { LucideAngularModule } from 'lucide-angular';
import { CurrencyMxnPipe } from '@shared/pipes/currency-mxn.pipe';
import { CustomizationStore } from '../../store/customization.store';

@Component({
  selector: 'app-section-carousel',
  standalone: true,
  imports: [CommonModule, FormsModule, LucideAngularModule, CurrencyMxnPipe],
  template: `
    <div
      #pagesContainer
      (scroll)="onContainerScroll()"
      (touchstart)="onTouchStart($event)"
      (touchend)="onTouchEnd($event)"
      class="flex-1 min-h-0 w-full h-full flex overflow-x-auto overflow-y-hidden snap-x snap-mandatory scrollbar-none overscroll-contain bg-[#16110e]"
      style="scroll-snap-type: x mandatory; -webkit-overflow-scrolling: touch; scrollbar-width: none; touch-action: pan-y pan-x;"
    >
      @for (sec of store.sections(); track sec.id; let idx = $index) {
        <div
          class="section-panel w-full h-full shrink-0 snap-start overflow-y-auto p-4 sm:p-5 space-y-3.5 menu-scrollbar overscroll-contain flex flex-col"
          style="scroll-snap-align: start; scroll-snap-stop: always; min-width: 100%; width: 100%; touch-action: pan-y;"
          [attr.data-section-index]="idx"
        >
          <div class="space-y-3.5 pb-4 flex-1">
            <!-- Encabezado de la Sección -->
            <div class="flex items-start justify-between gap-3 pb-2.5 border-b border-white/10">
              <div class="min-w-0">
                <h4 class="text-sm sm:text-base font-bold text-[#f5ede0] tracking-tight flex items-center gap-1.5">
                  <span class="truncate">{{ sec.title }}</span>
                  @if (sec.isRequired && !sec.isComplete) {
                    <span class="text-[#ffb300] font-black">*</span>
                  }
                </h4>
                <p class="text-xs text-[#b8aa99] mt-0.5 leading-snug">
                  @if (sec.type === 'variants') {
                    Elige el tamaño o presentación que prefieras.
                  } @else if (sec.type === 'modifier-category') {
                    @if (sec.data?.category?.tipo_seleccion === 'RADIO') {
                      {{ sec.isRequired ? 'Obligatorio · Elige 1 opción' : 'Opcional · Elige 1 opción' }}
                    } @else if (sec.data?.category?.tipo_seleccion === 'STEPPER') {
                      Elige tus porciones (máx. {{ sec.data?.category?.max_selections || 99 }} en total)
                    } @else {
                      Elige hasta {{ sec.data?.category?.max_selections || 99 }} opciones@if ((sec.data?.category?.min_selections || 0) > 0) { · mín. {{ sec.data?.category?.min_selections }} }
                    }
                    @if (sec.selectionCount > 0) {
                      <span class="text-[#ffb300] font-semibold tabular-nums"> · Elegidas: {{ sec.selectionCount }}</span>
                    }
                  } @else {
                    Indícanos cómo quieres tu platillo para cocina.
                  }
                </p>
              </div>

              <div class="shrink-0">
                @if (sec.isRequired && sec.isComplete) {
                  <span class="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-emerald-500/15 text-emerald-300 border border-emerald-400/30">
                    <lucide-icon name="check" class="w-3 h-3"></lucide-icon>
                    Listo
                  </span>
                } @else if (sec.isRequired) {
                  <span class="px-2.5 py-1 rounded-full text-[11px] font-bold bg-amber-500/15 text-[#ffb300] border border-[#ffb300]/35">
                    Obligatorio
                  </span>
                } @else {
                  <span class="px-2.5 py-1 rounded-full text-[11px] font-semibold text-[#c9bcae] bg-[#1f1813] border border-white/10">
                    Opcional
                  </span>
                }
              </div>
            </div>

            <!-- SECCIÓN 1: VARIANTES -->
            @if (sec.type === 'variants') {
              <div class="grid gap-2.5">
                @for (v of store.product()?.variants; track v.id) {
                  <button
                    type="button"
                    [disabled]="v.disponible === false"
                    (click)="v.disponible !== false && store.selectVariant(v)"
                    class="w-full min-h-[58px] px-4 py-3 rounded-2xl border text-left transition-[background-color,border-color,transform] duration-150 flex items-center justify-between gap-3 touch-manipulation select-none active:scale-[0.99] disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
                    [ngClass]="v.disponible !== false && store.selectedVariant()?.id === v.id
                      ? 'border-[#ffb300]/75 bg-[#2b1d12]'
                      : 'border-white/10 bg-[#1f1813] hover:border-white/25 hover:bg-[#292019]'"
                  >
                    <div class="flex items-center gap-3 min-w-0">
                      <span
                        class="w-5 h-5 rounded-full border-2 flex items-center justify-center transition-colors shrink-0"
                        [ngClass]="v.disponible !== false && store.selectedVariant()?.id === v.id
                          ? 'border-[#ffb300] bg-[#ffb300]'
                          : 'border-[#6d5c4c]'"
                      >
                        @if (v.disponible !== false && store.selectedVariant()?.id === v.id) {
                          <span class="w-2 h-2 rounded-full bg-[#14100c]"></span>
                        }
                      </span>

                      <span class="font-bold text-sm text-[#f5ede0] leading-snug truncate">
                        {{ v.nombre }}
                      </span>
                    </div>

                    <div class="flex items-baseline gap-1.5 shrink-0 tabular-nums">
                      @if (v.disponible === false) {
                        <span class="text-[11px] font-bold text-[#ffb300] bg-amber-500/15 border border-[#ffb300]/30 px-2.5 py-0.5 rounded-full">
                          Agotado
                        </span>
                      } @else if (v.descuento && v.descuento > 0) {
                        <del class="text-[11px] text-[#9c8e7c] font-medium">
                          {{ v.precio | currencyMxn }}
                        </del>
                        <span class="font-extrabold text-sm text-emerald-400">
                          {{ Math.max(0, v.precio - v.descuento) | currencyMxn }}
                        </span>
                      } @else {
                        <span class="font-extrabold text-sm text-[#ffb300]">
                          {{ v.precio | currencyMxn }}
                        </span>
                      }
                    </div>
                  </button>
                }
              </div>
            }

            <!-- SECCIÓN 2: CATEGORÍAS DE MODIFICADORES -->
            @if (sec.type === 'modifier-category' && sec.data) {
              <div class="grid gap-2.5">
                @for (mod of sec.data.items; track mod.id) {
                  <!-- A. TIPO RADIO (Selección Exclusiva) -->
                  @if (sec.data.category.tipo_seleccion === 'RADIO') {
                    <button
                      type="button"
                      [disabled]="mod.disponible === false"
                      (click)="mod.disponible !== false && store.selectRadioModifier(sec.data.category, mod)"
                      class="w-full min-h-[54px] px-3.5 py-2.5 rounded-2xl border text-left transition-[background-color,border-color,transform] duration-150 flex items-center justify-between gap-3 touch-manipulation select-none active:scale-[0.99] disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
                      [ngClass]="mod.disponible !== false && store.isModifierSelected(sec.data.category.id, mod.id)
                        ? 'border-[#ffb300]/75 bg-[#2b1d12]'
                        : 'border-white/10 bg-[#1f1813] hover:border-white/25 hover:bg-[#292019]'"
                    >
                      <div class="flex items-center gap-3 min-w-0">
                        <span
                          class="w-5 h-5 rounded-full border-2 flex items-center justify-center transition-colors shrink-0"
                          [ngClass]="store.isModifierSelected(sec.data.category.id, mod.id)
                            ? 'border-[#ffb300] bg-[#ffb300]'
                            : 'border-[#6d5c4c]'"
                        >
                          @if (store.isModifierSelected(sec.data.category.id, mod.id)) {
                            <span class="w-2 h-2 rounded-full bg-[#14100c]"></span>
                          }
                        </span>
                        <span class="text-sm font-semibold text-[#f5ede0] truncate">
                          {{ mod.nombre }}
                        </span>
                      </div>

                      <div class="shrink-0 text-right tabular-nums">
                        @if (mod.disponible === false) {
                          <span class="text-[11px] font-bold text-[#ffb300] bg-amber-500/15 border border-[#ffb300]/30 px-2 py-0.5 rounded-full">
                            Agotado
                          </span>
                        } @else if (mod.precio > 0) {
                          <span class="text-xs sm:text-sm font-extrabold text-[#ffb300]">
                            +{{ mod.precio | currencyMxn }}
                          </span>
                        } @else {
                          <span class="text-xs font-medium text-[#b8aa99]">
                            Incluido
                          </span>
                        }
                      </div>
                    </button>
                  }

                  <!-- B. TIPO CHECKBOX (Opciones Binarias) -->
                  @if (sec.data.category.tipo_seleccion === 'CHECKBOX') {
                    <button
                      type="button"
                      [disabled]="mod.disponible === false"
                      (click)="mod.disponible !== false && store.toggleCheckboxModifier(sec.data.category, mod)"
                      class="w-full min-h-[54px] px-3.5 py-2.5 rounded-2xl border text-left transition-[background-color,border-color,transform] duration-150 flex items-center justify-between gap-3 touch-manipulation select-none active:scale-[0.99] disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
                      [ngClass]="mod.disponible !== false && store.isModifierSelected(sec.data.category.id, mod.id)
                        ? 'border-[#ffb300]/75 bg-[#2b1d12]'
                        : 'border-white/10 bg-[#1f1813] hover:border-white/25 hover:bg-[#292019]'"
                    >
                      <div class="flex items-center gap-3 min-w-0">
                        <span
                          class="w-5 h-5 rounded-lg border-2 flex items-center justify-center transition-colors shrink-0"
                          [ngClass]="store.isModifierSelected(sec.data.category.id, mod.id)
                            ? 'border-[#ffb300] bg-[#ffb300] text-[#14100c]'
                            : 'border-[#6d5c4c]'"
                        >
                          @if (store.isModifierSelected(sec.data.category.id, mod.id)) {
                            <lucide-icon name="check" class="w-3.5 h-3.5 stroke-[3]"></lucide-icon>
                          }
                        </span>
                        <span class="text-sm font-semibold text-[#f5ede0] truncate">
                          {{ mod.nombre }}
                        </span>
                      </div>

                      <div class="shrink-0 text-right tabular-nums">
                        @if (mod.disponible === false) {
                          <span class="text-[11px] font-bold text-[#ffb300] bg-amber-500/15 border border-[#ffb300]/30 px-2 py-0.5 rounded-full">
                            Agotado
                          </span>
                        } @else if (mod.precio > 0) {
                          <span class="text-xs sm:text-sm font-extrabold text-[#ffb300]">
                            +{{ mod.precio | currencyMxn }}
                          </span>
                        } @else {
                          <span class="text-xs font-medium text-[#b8aa99]">
                            Sin costo
                          </span>
                        }
                      </div>
                    </button>
                  }

                  <!-- C. TIPO STEPPER (Cantidad Progresiva) -->
                  @if (sec.data.category.tipo_seleccion === 'STEPPER') {
                    <div
                      class="w-full min-h-[58px] px-3.5 py-2.5 rounded-2xl border transition-[background-color,border-color] duration-150 flex items-center justify-between gap-3"
                      [class.opacity-45]="mod.disponible === false"
                      [ngClass]="mod.disponible !== false && store.getModifierQuantity(sec.data.category.id, mod.id) > 0
                        ? 'border-[#ffb300]/75 bg-[#2b1d12]'
                        : 'border-white/10 bg-[#1f1813]'"
                    >
                      <div class="flex flex-col min-w-0">
                        <div class="flex items-center gap-2 flex-wrap">
                          <span class="text-sm font-semibold text-[#f5ede0] truncate">
                            {{ mod.nombre }}
                          </span>
                          @if ((mod.cantidad_maxima || 1) === 1) {
                            <span class="text-[11px] font-medium text-[#b8aa99]">
                              (máx. 1)
                            </span>
                          }
                        </div>
                        @if (mod.disponible === false) {
                          <span class="text-[11px] font-bold text-[#ffb300] mt-0.5">
                            Agotado
                          </span>
                        } @else {
                          <span class="text-xs font-extrabold text-[#ffb300] tabular-nums mt-0.5">
                            +{{ mod.precio | currencyMxn }} c/u
                          </span>
                        }
                      </div>

                      @if (mod.disponible !== false) {
                        <div class="flex items-center bg-[#120e0b] rounded-xl p-1 gap-1 border border-[#ffe8cc]/22 shrink-0">
                          <button
                            type="button"
                            (click)="store.updateStepperModifier(sec.data.category, mod, -1)"
                            [disabled]="store.getModifierQuantity(sec.data.category.id, mod.id) <= 0"
                            class="w-11 h-11 lg:w-10 lg:h-10 flex items-center justify-center rounded-lg bg-[#241c16] text-[#f7f0e6] hover:bg-[#2e241c] active:scale-[0.94] transition-[background-color,transform] duration-150 disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#ffb300]"
                            aria-label="Restar extra"
                          >
                            <lucide-icon name="minus" class="h-4 w-4" [strokeWidth]="2"></lucide-icon>
                          </button>

                          <span class="w-8 text-center font-extrabold text-[#f7f0e6] text-sm tabular-nums select-none">
                            {{ store.getModifierQuantity(sec.data.category.id, mod.id) }}
                          </span>

                          <button
                            type="button"
                            (click)="store.updateStepperModifier(sec.data.category, mod, 1)"
                            [disabled]="isStepperPlusDisabled(sec.data.category, mod)"
                            class="w-11 h-11 lg:w-10 lg:h-10 flex items-center justify-center rounded-lg bg-[#241c16] text-[#ffb300] hover:bg-[#ffb300]/20 active:scale-[0.94] transition-[background-color,transform] duration-150 disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#ffb300]"
                            [title]="isStepperPlusDisabled(sec.data.category, mod) ? 'Límite alcanzado' : 'Añadir extra'"
                            aria-label="Añadir extra"
                          >
                            <lucide-icon name="plus" class="h-4 w-4" [strokeWidth]="2"></lucide-icon>
                          </button>
                        </div>
                      }
                    </div>
                  }
                }
              </div>
            }

            <!-- SECCIÓN 3: NOTAS E INSTRUCCIONES ESPECIALES -->
            @if (sec.type === 'notes') {
              <div class="space-y-4">
                <div class="space-y-2.5">
                  <span class="text-xs font-bold text-[#c9bcae] block">
                    Toca para agregar rápido
                  </span>
                  <div class="flex flex-wrap gap-2">
                    @for (chip of store.quickChips; track chip) {
                      <button
                        type="button"
                        (click)="store.addNoteChip(chip)"
                        class="min-h-[40px] px-3.5 rounded-full text-xs font-semibold bg-[#241c16] text-[#f7f0e6] border border-[#ffe8cc]/18 hover:bg-[#2e241c] hover:text-[#ffb300] hover:border-[#ffb300]/50 active:scale-[0.96] transition-[background-color,border-color,color,transform] duration-150 cursor-pointer touch-manipulation"
                      >
                        + {{ chip }}
                      </button>
                    }
                  </div>
                </div>

                <div class="space-y-1.5">
                  <div class="flex items-center justify-between gap-2">
                    <label for="modal-note-input" class="text-[13px] sm:text-sm font-medium text-[#d1c4b4] flex items-center gap-1.5">
                      <lucide-icon name="message-square" class="w-4 h-4 text-[#ffb300]" [strokeWidth]="2"></lucide-icon>
                      <span>Instrucciones adicionales para cocina</span>
                    </label>
                    <span class="text-xs text-[#a99b8b] tabular-nums">
                      {{ (store.notes() || '').length }}/250
                    </span>
                  </div>
                  <textarea
                    id="modal-note-input"
                    maxlength="250"
                    [ngModel]="store.notes()"
                    (ngModelChange)="store.setNotes($event)"
                    placeholder="Ej. sin picante, poca sal, salsa aparte"
                    class="menu-input px-3.5 py-2.5 text-base resize-none scroll-mb-24"
                    rows="3"
                  ></textarea>
                </div>
              </div>
            }

            <!-- Guía amigable al siguiente paso (evita depender solo del swipe horizontal) -->
            @if (idx < store.sections().length - 1) {
              @let nextSec = store.sections()[idx + 1];
              <div class="pt-2">
                <button
                  type="button"
                  (click)="goToNextSection(idx)"
                  class="w-full min-h-[44px] px-4 rounded-xl bg-[#241b16] hover:bg-[#2f231c] border border-white/12 hover:border-[#ffb300]/40 text-xs sm:text-sm font-bold text-[#f5ede0] flex items-center justify-between gap-2 transition-[background-color,border-color,transform] duration-150 active:scale-[0.98] cursor-pointer touch-manipulation"
                >
                  <span>Siguiente: {{ nextSec.title }}</span>
                  <lucide-icon name="chevron-right" class="w-4 h-4 text-[#ffb300] shrink-0"></lucide-icon>
                </button>
              </div>
            }
          </div>
        </div>
      }
    </div>
  `,
  styles: [`
    :host {
      display: flex;
      flex-direction: column;
      flex: 1;
      min-height: 0;
      overflow: hidden;
      width: 100%;
      height: 100%;
    }
    .scrollbar-none::-webkit-scrollbar {
      display: none;
    }
    .scrollbar-none {
      -ms-overflow-style: none;
      scrollbar-width: none;
    }
  `]
})
export class SectionCarouselComponent implements AfterViewInit, OnDestroy {
  readonly store = inject(CustomizationStore);
  private platformId = inject(PLATFORM_ID);
  private isBrowser = isPlatformBrowser(this.platformId);
  protected readonly Math = Math;

  readonly pagesContainer = viewChild<ElementRef<HTMLDivElement>>('pagesContainer');
  private observer: IntersectionObserver | null = null;

  constructor() {
    effect(() => {
      const idx = this.store.activeSectionIndex();
      this.scrollToSection(idx);
    });
  }

  ngAfterViewInit(): void {
    if (!this.isBrowser) return;

    const container = this.pagesContainer()?.nativeElement;
    if (!container) return;

    this.observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            const idxAttr = entry.target.getAttribute('data-section-index');
            if (idxAttr !== null) {
              const idx = Number(idxAttr);
              if (idx !== this.store.activeSectionIndex()) {
                this.store.setActiveSectionIndex(idx);
              }
            }
          }
        }
      },
      {
        root: container,
        threshold: 0.6
      }
    );

    const panels = container.querySelectorAll('.section-panel');
    panels.forEach(panel => this.observer?.observe(panel));
  }

  private touchStartX = 0;
  private touchStartY = 0;
  private isSwiping = false;
  private isScrollingProgrammatically = false;
  private scrollTimeout: any = null;

  onTouchStart(e: TouchEvent): void {
    if (e.touches.length === 1) {
      this.touchStartX = e.touches[0].clientX;
      this.touchStartY = e.touches[0].clientY;
      this.isSwiping = true;
    }
  }

  onTouchEnd(e: TouchEvent): void {
    if (!this.isSwiping || e.changedTouches.length === 0) return;
    this.isSwiping = false;

    const deltaX = e.changedTouches[0].clientX - this.touchStartX;
    const deltaY = e.changedTouches[0].clientY - this.touchStartY;

    if (Math.abs(deltaX) > 40 && Math.abs(deltaX) > Math.abs(deltaY) * 1.1) {
      const currentIdx = this.store.activeSectionIndex();
      const maxIdx = this.store.sections().length - 1;

      if (deltaX < 0 && currentIdx < maxIdx) {
        const nextIdx = currentIdx + 1;
        this.store.setActiveSectionIndex(nextIdx);
        this.scrollToSection(nextIdx);
      } else if (deltaX > 0 && currentIdx > 0) {
        const prevIdx = currentIdx - 1;
        this.store.setActiveSectionIndex(prevIdx);
        this.scrollToSection(prevIdx);
      }
    }
  }

  onContainerScroll(): void {
    if (this.isScrollingProgrammatically) return;
    const container = this.pagesContainer()?.nativeElement;
    if (!container || !container.clientWidth) return;

    const currentLeft = container.scrollLeft;
    const width = container.clientWidth;
    const newIndex = Math.round(currentLeft / width);
    if (newIndex >= 0 && newIndex < this.store.sections().length && newIndex !== this.store.activeSectionIndex()) {
      this.store.setActiveSectionIndex(newIndex);
    }
  }

  goToNextSection(currentIdx: number): void {
    const nextIdx = currentIdx + 1;
    if (nextIdx < this.store.sections().length) {
      this.store.setActiveSectionIndex(nextIdx);
      this.scrollToSection(nextIdx);
    }
  }

  scrollToSection(index: number): void {
    const container = this.pagesContainer()?.nativeElement;
    if (!container) return;

    const targetLeft = index * container.clientWidth;
    if (Math.abs(container.scrollLeft - targetLeft) > 5) {
      this.isScrollingProgrammatically = true;
      if (this.scrollTimeout) clearTimeout(this.scrollTimeout);

      container.scrollTo({
        left: targetLeft,
        behavior: 'smooth'
      });

      this.scrollTimeout = setTimeout(() => {
        this.isScrollingProgrammatically = false;
      }, 350);
    }
  }

  isStepperPlusDisabled(cat: any, mod: any): boolean {
    if (!cat || !mod) return false;
    const currentQty = this.store.getModifierQuantity(cat.id, mod.id);
    const itemMax = Number(mod.cantidad_maxima || 1);
    if (currentQty >= itemMax) return true;
    const catMap = this.store.selectedModifiers().get(cat.id);
    let catTotal = 0;
    catMap?.forEach(item => { catTotal += item.cantidad; });
    const catMax = Number(cat.max_selections ?? 99);
    return catTotal >= catMax;
  }

  isCheckboxLimitReached(cat: any, mod: any): boolean {
    if (!cat || !mod) return false;
    if (this.store.isModifierSelected(cat.id, mod.id)) return false;
    const catMap = this.store.selectedModifiers().get(cat.id);
    const count = catMap?.size ?? 0;
    const catMax = Number(cat.max_selections ?? 99);
    return count >= catMax;
  }

  ngOnDestroy(): void {
    if (this.scrollTimeout) {
      clearTimeout(this.scrollTimeout);
      this.scrollTimeout = null;
    }
    if (this.observer) {
      this.observer.disconnect();
      this.observer = null;
    }
  }
}
