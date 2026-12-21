import { Component, ElementRef, ViewChild, computed, effect, input, output, PLATFORM_ID, inject } from '@angular/core';
import { CommonModule, isPlatformBrowser } from '@angular/common';
import { Category } from '@core/models/category.model';

@Component({
  selector: 'app-category-nav',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './category-nav.html',
  styles: [`
    .hide-scrollbar::-webkit-scrollbar { display: none; }
    .hide-scrollbar { -ms-overflow-style: none; scrollbar-width: none; }
  `]
})
export class CategoryNav {
  private readonly platformId = inject(PLATFORM_ID);
  @ViewChild('chipStrip') chipStrip?: ElementRef<HTMLElement>;

  categories = input<Category[]>([]);
  selectedCategoryId = input<string | number | null>(null);
  spyCategoryId = input<string | number | null>(null);
  dark = input<boolean>(false);

  onSelect = output<string | number | null>();

  protected activeId = computed(() => {
    const explicit = this.selectedCategoryId();
    if (explicit != null) return String(explicit);
    const spy = this.spyCategoryId();
    return spy != null ? String(spy) : null;
  });

  protected activeChipClass = computed(() =>
    this.dark()
      ? 'bg-gradient-to-r from-[#ff7a14] to-[#ffb300] text-[#14100c] border-transparent shadow-sm'
      : 'bg-orange-600 text-white border-transparent shadow-sm'
  );

  protected inactiveChipClass = computed(() =>
    this.dark()
      ? 'bg-[#241c16] text-[#f7f0e6] border-[#ffe8cc]/20 hover:border-[#ffb300]/55 hover:bg-[#2e241c]'
      : 'bg-white text-gray-800 border-[#E2D7B7]/80 hover:bg-orange-50'
  );

  constructor() {
    effect(() => {
      const id = this.activeId();
      if (!isPlatformBrowser(this.platformId)) return;
      const strip = this.chipStrip?.nativeElement;
      if (!strip) return;
      const key = id ?? 'all';
      const el = strip.querySelector<HTMLElement>(`[data-chip-id="${key}"]`);
      if (el) {
        const left = Math.max(0, el.offsetLeft - (strip.clientWidth - el.clientWidth) / 2);
        strip.scrollTo({ left, behavior: 'smooth' });
      }
    });
  }

  isSelected(catId: string | number): boolean {
    const current = this.activeId();
    return current != null && String(current) === String(catId);
  }
}
