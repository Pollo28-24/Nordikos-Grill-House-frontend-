import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { CommonModule } from '@angular/common';

export type OrderQuickKpiFilter = 'all' | 'pending' | 'unpaid' | 'delivered';

@Component({
  selector: 'app-order-kpi-bar',
  standalone: true,
  imports: [CommonModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="grid grid-cols-3 gap-2.5 sm:gap-3 mb-4 sm:mb-5">
      <button
        type="button"
        (click)="selectQuickFilter.emit('pending')"
        class="p-3 sm:p-4 rounded-xl bg-[#16161D] border text-left flex flex-col justify-between gap-1 min-w-0 min-h-[76px] transition-all active:scale-[0.98] cursor-pointer hover:border-white/24"
        [class.ops-section-accent]="activeQuickFilter() === 'pending'"
        [class.border-white/12]="activeQuickFilter() !== 'pending'"
        [attr.aria-pressed]="activeQuickFilter() === 'pending'"
      >
        <span class="text-[11px] sm:text-xs font-semibold text-zinc-300 uppercase tracking-wider truncate">
          Por entregar
        </span>
        <span class="text-xl sm:text-2xl font-extrabold text-sky-400 ops-tabular leading-none mt-0.5">
          {{ pendingCount() }}
        </span>
        @if (activeQuickFilter() === 'pending') {
          <span class="text-[10px] font-semibold text-[#FFB300] truncate leading-tight">
            Filtrando · Ver todas
          </span>
        } @else if (pendingCount() > 0) {
          <span class="text-[10px] text-zinc-500 truncate leading-tight">
            Toca para filtrar
          </span>
        }
      </button>

      <button
        type="button"
        (click)="selectQuickFilter.emit('unpaid')"
        class="p-3 sm:p-4 rounded-xl bg-[#16161D] border text-left flex flex-col justify-between gap-1 min-w-0 min-h-[76px] transition-all active:scale-[0.98] cursor-pointer hover:border-white/24"
        [class.ops-section-accent]="activeQuickFilter() === 'unpaid'"
        [class.border-white/12]="activeQuickFilter() !== 'unpaid'"
        [attr.aria-pressed]="activeQuickFilter() === 'unpaid'"
      >
        <span class="text-[11px] sm:text-xs font-semibold text-zinc-300 uppercase tracking-wider truncate">
          Por cobrar
        </span>
        <span
          class="text-xl sm:text-2xl font-extrabold ops-tabular leading-none mt-0.5"
          [class.text-rose-400]="unpaidCount() > 0"
          [class.text-zinc-500]="unpaidCount() === 0"
        >
          {{ unpaidCount() }}
        </span>
        @if (activeQuickFilter() === 'unpaid') {
          <span class="text-[10px] font-semibold text-[#FFB300] truncate leading-tight">
            Filtrando · Ver todas
          </span>
        } @else if (unpaidCount() > 0) {
          <span class="text-[10px] text-zinc-500 truncate leading-tight">
            Toca para filtrar
          </span>
        }
      </button>

      <button
        type="button"
        (click)="selectQuickFilter.emit('delivered')"
        class="p-3 sm:p-4 rounded-xl bg-[#16161D] border text-left flex flex-col justify-between gap-1 min-w-0 min-h-[76px] transition-all active:scale-[0.98] cursor-pointer hover:border-white/24"
        [class.ops-section-accent]="activeQuickFilter() === 'delivered'"
        [class.border-white/12]="activeQuickFilter() !== 'delivered'"
        [attr.aria-pressed]="activeQuickFilter() === 'delivered'"
      >
        <span class="text-[11px] sm:text-xs font-semibold text-zinc-300 uppercase tracking-wider truncate">
          Entregadas
        </span>
        <span class="text-xl sm:text-2xl font-extrabold text-emerald-400 ops-tabular leading-none mt-0.5">
          {{ deliveredCount() }}
        </span>
        @if (activeQuickFilter() === 'delivered') {
          <span class="text-[10px] font-semibold text-[#FFB300] truncate leading-tight">
            Filtrando · Ver todas
          </span>
        } @else if (deliveredCount() > 0) {
          <span class="text-[10px] text-zinc-500 truncate leading-tight">
            Toca para filtrar
          </span>
        }
      </button>
    </div>
  `
})
export class OrderKpiBar {
  pendingCount = input.required<number>();
  unpaidCount = input.required<number>();
  deliveredCount = input.required<number>();
  activeQuickFilter = input<OrderQuickKpiFilter>('all');

  selectQuickFilter = output<'pending' | 'unpaid' | 'delivered'>();
}
