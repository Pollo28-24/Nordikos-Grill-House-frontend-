import { Component, inject, output, viewChild, ElementRef, effect, PLATFORM_ID } from '@angular/core';
import { CommonModule, isPlatformBrowser } from '@angular/common';
import { LucideAngularModule } from 'lucide-angular';
import { CustomizationStore } from '../../store/customization.store';

@Component({
  selector: 'app-section-tabs-nav',
  standalone: true,
  imports: [CommonModule, LucideAngularModule],
  template: `
    @if (store.sections().length > 1) {
      <nav
        #navContainer
        class="px-3 sm:px-4 py-2.5 bg-[#1c1612] border-b border-[#ffe8cc]/16 flex items-center gap-2 overflow-x-auto scrollbar-none shrink-0"
        role="tablist"
        aria-label="Pasos de personalización"
      >
        @for (sec of store.sections(); track sec.id; let idx = $index) {
          <button
            type="button"
            role="tab"
            [attr.aria-selected]="store.activeSectionIndex() === idx"
            (click)="onSelectSection.emit(idx)"
            class="min-h-[40px] px-3.5 rounded-xl text-xs font-bold whitespace-nowrap transition-[background-color,border-color,color,transform] duration-150 flex items-center gap-1.5 cursor-pointer select-none touch-manipulation active:scale-[0.97] border focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ffb300]"
            [ngClass]="store.activeSectionIndex() === idx
              ? 'bg-gradient-to-r from-[#ff6a00] to-[#ffb300] text-[#14100c] border-transparent shadow-[0_4px_14px_rgba(255,106,0,0.28)]'
              : 'bg-[#241c16] text-[#d1c4b4] border-[#ffe8cc]/16 hover:border-[#ffb300]/45 hover:text-[#f7f0e6]'"
          >
            @if (sec.isComplete) {
              <span
                class="w-4 h-4 rounded-full flex items-center justify-center shrink-0"
                [ngClass]="store.activeSectionIndex() === idx
                  ? 'bg-[#14100c]/20 text-[#14100c]'
                  : 'bg-emerald-500/20 text-emerald-300'"
              >
                <lucide-icon name="check" class="w-2.5 h-2.5 stroke-[3]"></lucide-icon>
              </span>
            } @else if (sec.isRequired) {
              <span
                class="w-2 h-2 rounded-full shrink-0"
                [ngClass]="store.activeSectionIndex() === idx ? 'bg-[#14100c]' : 'bg-[#ffb300]'"
                aria-hidden="true"
              ></span>
            }

            <span>{{ sec.title }}</span>

            @if (sec.selectionCount > 0 && sec.type === 'modifier-category') {
              <span class="text-[11px] opacity-85 tabular-nums">({{ sec.selectionCount }})</span>
            }

            @if (sec.isRequired && !sec.isComplete) {
              <span
                class="text-xs font-black leading-none"
                [ngClass]="store.activeSectionIndex() === idx ? 'text-[#14100c]' : 'text-[#ffb300]'"
                aria-label="Obligatorio"
              >*</span>
            }
          </button>
        }
      </nav>
    }
  `,
  styles: [`
    .scrollbar-none::-webkit-scrollbar {
      display: none;
    }
    .scrollbar-none {
      -ms-overflow-style: none;
      scrollbar-width: none;
    }
  `]
})
export class SectionTabsNavComponent {
  readonly store = inject(CustomizationStore);
  private platformId = inject(PLATFORM_ID);
  readonly onSelectSection = output<number>();
  readonly navContainer = viewChild<ElementRef<HTMLElement>>('navContainer');

  constructor() {
    if (isPlatformBrowser(this.platformId)) {
      effect(() => {
        const _idx = this.store.activeSectionIndex();
        setTimeout(() => {
          const container = this.navContainer()?.nativeElement;
          const activeBtn = container?.querySelector('[aria-selected="true"]');
          activeBtn?.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
        }, 50);
      });
    }
  }
}
