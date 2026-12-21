import { Component, input, ChangeDetectionStrategy } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { LucideAngularModule } from 'lucide-angular';

export interface ServiceBreakdownDetail {
  total: number;
  count: number;
  percentage: number;
}

export interface SalesServiceBreakdown {
  mesa: ServiceBreakdownDetail;
  llevar: ServiceBreakdownDetail;
  delivery: ServiceBreakdownDetail;
}

@Component({
  selector: 'app-sales-breakdown',
  standalone: true,
  imports: [DecimalPipe, LucideAngularModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [`
    :host { display: block; }
  `],
  template: `
    <section class="ops-surface rounded-2xl p-4 sm:p-6">
      <h3 class="text-xs font-bold text-zinc-400 uppercase tracking-wider mb-5 flex items-center gap-2">
        <lucide-icon name="pie-chart" class="w-4 h-4 text-[#FFB300]"></lucide-icon>
        <span>Desglose de Ingresos por Servicio</span>
      </h3>
      
      <div class="grid grid-cols-1 md:grid-cols-3 gap-6 sm:gap-8">
        
        <!-- Mesa -->
        <div class="flex flex-col">
          <div class="flex justify-between items-end mb-2.5">
            <div class="flex items-center gap-2">
              <div class="w-8 h-8 rounded-lg bg-orange-500/12 flex items-center justify-center border border-orange-500/25">
                <lucide-icon name="utensils" class="w-4 h-4 text-orange-400"></lucide-icon>
              </div>
              <span class="text-xs font-semibold text-zinc-200">Mesas</span>
            </div>
            <span class="text-base font-bold text-white tracking-tight ops-tabular">&#36;{{ breakdown().mesa.total | number:'1.0-0' }}</span>
          </div>
          <div class="w-full h-2 bg-[#0B0B0D] rounded-full overflow-hidden border border-white/5">
            <div class="h-full bg-orange-500 rounded-full transition-all duration-300" [style.width.%]="breakdown().mesa.percentage"></div>
          </div>
          <div class="flex justify-between items-center mt-2">
            <span class="text-[11px] text-zinc-400 font-semibold uppercase tracking-wider ops-tabular">{{ breakdown().mesa.count }} órdenes</span>
            <span class="text-xs font-bold text-orange-400 ops-tabular">{{ breakdown().mesa.percentage }}%</span>
          </div>
        </div>

        <!-- Llevar -->
        <div class="flex flex-col">
          <div class="flex justify-between items-end mb-2.5">
            <div class="flex items-center gap-2">
              <div class="w-8 h-8 rounded-lg bg-purple-500/12 flex items-center justify-center border border-purple-500/25">
                <lucide-icon name="shopping-bag" class="w-4 h-4 text-purple-400"></lucide-icon>
              </div>
              <span class="text-xs font-semibold text-zinc-200">Para Llevar</span>
            </div>
            <span class="text-base font-bold text-white tracking-tight ops-tabular">&#36;{{ breakdown().llevar.total | number:'1.0-0' }}</span>
          </div>
          <div class="w-full h-2 bg-[#0B0B0D] rounded-full overflow-hidden border border-white/5">
            <div class="h-full bg-purple-500 rounded-full transition-all duration-300" [style.width.%]="breakdown().llevar.percentage"></div>
          </div>
          <div class="flex justify-between items-center mt-2">
            <span class="text-[11px] text-zinc-400 font-semibold uppercase tracking-wider ops-tabular">{{ breakdown().llevar.count }} órdenes</span>
            <span class="text-xs font-bold text-purple-400 ops-tabular">{{ breakdown().llevar.percentage }}%</span>
          </div>
        </div>

        <!-- Delivery -->
        <div class="flex flex-col">
          <div class="flex justify-between items-end mb-2.5">
            <div class="flex items-center gap-2">
              <div class="w-8 h-8 rounded-lg bg-cyan-500/12 flex items-center justify-center border border-cyan-500/25">
                <lucide-icon name="bike" class="w-4 h-4 text-cyan-400"></lucide-icon>
              </div>
              <span class="text-xs font-semibold text-zinc-200">Delivery</span>
            </div>
            <span class="text-base font-bold text-white tracking-tight ops-tabular">&#36;{{ breakdown().delivery.total | number:'1.0-0' }}</span>
          </div>
          <div class="w-full h-2 bg-[#0B0B0D] rounded-full overflow-hidden border border-white/5">
            <div class="h-full bg-cyan-500 rounded-full transition-all duration-300" [style.width.%]="breakdown().delivery.percentage"></div>
          </div>
          <div class="flex justify-between items-center mt-2">
            <span class="text-[11px] text-zinc-400 font-semibold uppercase tracking-wider ops-tabular">{{ breakdown().delivery.count }} órdenes</span>
            <span class="text-xs font-bold text-cyan-400 ops-tabular">{{ breakdown().delivery.percentage }}%</span>
          </div>
        </div>

      </div>
    </section>
  `
})
export class SalesBreakdown {
  breakdown = input.required<SalesServiceBreakdown>();
}
