import { Component, input, ChangeDetectionStrategy } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { LucideAngularModule } from 'lucide-angular';

@Component({
  selector: 'app-sales-kpis',
  standalone: true,
  imports: [DecimalPipe, LucideAngularModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [`
    :host { display: block;
    width: 100%;
    margin-bottom: 1.5rem; }
  `],
  template: `
    <section class="grid grid-cols-1 md:grid-cols-3 gap-4 sm:gap-5">
      <!-- Ingresos Cobrados Reales -->
      <div class="bg-[#131316] border border-white/10 rounded-2xl p-5 hover:border-white/20 transition-colors">
        <div class="flex items-start justify-between gap-3">
          <div class="min-w-0">
            <p class="text-[11px] font-bold text-zinc-400 uppercase tracking-widest">Ingresos Cobrados Reales</p>
            <h2 class="text-3xl font-bold text-[#FFB300] mt-2 tracking-tight ops-tabular">&#36;{{ totalRevenue() | number:'1.2-2' }}</h2>
            <div class="mt-2 space-y-0.5 text-[11px] ops-tabular">
              @if (netRevenueWithoutTips() !== null) {
                <p class="text-zinc-300 font-medium">Neto sin propina: &#36;{{ netRevenueWithoutTips()! | number:'1.2-2' }}</p>
              }
              @if (totalTips() > 0) {
                <p class="text-emerald-400 font-semibold">Propinas: +&#36;{{ totalTips() | number:'1.2-2' }}</p>
              }
              @if (totalDiscounts() > 0) {
                <p class="text-amber-300 font-semibold">Descuentos: -&#36;{{ totalDiscounts() | number:'1.2-2' }}</p>
              }
            </div>
          </div>
          <div class="w-11 h-11 rounded-xl bg-[#FFB300]/12 flex items-center justify-center border border-[#FFB300]/25 shrink-0">
            <lucide-icon name="dollar-sign" class="w-5 h-5 text-[#FFB300]"></lucide-icon>
          </div>
        </div>
      </div>

      <!-- Órdenes Pagadas y Por Cobrar -->
      <div class="bg-[#131316] border border-white/10 rounded-2xl p-5 hover:border-white/20 transition-colors">
        <div class="flex items-start justify-between gap-3">
          <div class="min-w-0">
            <p class="text-[11px] font-bold text-zinc-400 uppercase tracking-widest">Órdenes Pagadas</p>
            <h2 class="text-3xl font-bold text-white mt-2 tracking-tight ops-tabular">{{ totalOrdersCount() }}</h2>
            <div class="mt-2 space-y-1 text-[11px] ops-tabular">
              @if (pendingCount() > 0) {
                <p class="text-amber-300 font-semibold">
                  Por cobrar ({{ pendingCount() }}): &#36;{{ pendingAmount() | number:'1.2-2' }}
                </p>
              }
              @if (partialCount() > 0) {
                <p class="text-cyan-300 font-semibold">
                  Con abono parcial: {{ partialCount() }}
                </p>
              }
              @if (cancelledCount() > 0 || refundedCount() > 0) {
                <div class="flex flex-wrap gap-1.5 pt-0.5">
                  @if (cancelledCount() > 0) {
                    <span class="px-2 py-0.5 rounded-md bg-rose-500/15 border border-rose-500/30 text-rose-300 font-bold">
                      Canceladas: {{ cancelledCount() }}
                    </span>
                  }
                  @if (refundedCount() > 0) {
                    <span class="px-2 py-0.5 rounded-md bg-purple-500/15 border border-purple-500/30 text-purple-300 font-bold">
                      Reembolsos: {{ refundedCount() }}
                    </span>
                  }
                </div>
              }
            </div>
          </div>
          <div class="w-11 h-11 rounded-xl bg-blue-500/12 flex items-center justify-center border border-blue-500/25 shrink-0">
            <lucide-icon name="check-circle-2" class="w-5 h-5 text-blue-400"></lucide-icon>
          </div>
        </div>
      </div>

      <!-- Ticket Promedio -->
      <div class="bg-[#131316] border border-white/10 rounded-2xl p-5 hover:border-white/20 transition-colors">
        <div class="flex items-start justify-between gap-3">
          <div class="min-w-0">
            <p class="text-[11px] font-bold text-zinc-400 uppercase tracking-widest">Ticket Promedio</p>
            <h2 class="text-3xl font-bold text-white mt-2 tracking-tight ops-tabular">&#36;{{ averageTicket() | number:'1.2-2' }}</h2>
            <p class="text-[11px] text-zinc-400 mt-2">Promedio sobre órdenes pagadas</p>
          </div>
          <div class="w-11 h-11 rounded-xl bg-emerald-500/12 flex items-center justify-center border border-emerald-500/25 shrink-0">
            <lucide-icon name="receipt" class="w-5 h-5 text-emerald-400"></lucide-icon>
          </div>
        </div>
      </div>
    </section>
  `
})
export class SalesKpis {
  totalRevenue = input.required<number>();
  totalOrdersCount = input.required<number>();
  averageTicket = input.required<number>();
  pendingAmount = input<number>(0);
  pendingCount = input<number>(0);
  totalTips = input<number>(0);
  totalDiscounts = input<number>(0);
  partialCount = input<number>(0);
  netRevenueWithoutTips = input<number | null>(null);
  cancelledCount = input<number>(0);
  refundedCount = input<number>(0);
}
