import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { CommonModule, DecimalPipe } from '@angular/common';
import type { OrderFinancialResumen } from '@core/models/cash-register.model';

@Component({
  selector: 'app-order-detail-totals',
  standalone: true,
  imports: [CommonModule, DecimalPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="p-5 sm:p-6 rounded-2xl bg-[#1A1A1A] border border-white/10 space-y-3.5 shadow-lg animate-in fade-in slide-in-from-top-3 duration-300">
      
      <!-- Subtotal Consumo -->
      <div class="flex items-center justify-between">
        <span class="text-[10px] sm:text-xs font-bold text-zinc-400 uppercase tracking-wider">Consumo</span>
        <span class="text-sm sm:text-base font-bold text-zinc-200 tabular-nums">\${{ subtotalDisplay() | number:'1.2-2' }}</span>
      </div>

      <!-- Descuentos aplicados -->
      @if (descuentosDisplay() > 0) {
        <div class="flex items-center justify-between">
          <span class="text-[10px] sm:text-xs font-bold text-amber-300 uppercase tracking-wider">Descuentos / Cortesías</span>
          <span class="text-sm sm:text-base font-bold text-amber-300 tabular-nums">-\${{ descuentosDisplay() | number:'1.2-2' }}</span>
        </div>
      }

      <!-- Propina -->
      <div class="flex items-center justify-between">
        <span class="text-[10px] sm:text-xs font-bold text-zinc-400 uppercase tracking-wider">Propina</span>
        <span class="text-sm sm:text-base font-bold text-zinc-200 tabular-nums">\${{ propinaDisplay() | number:'1.2-2' }}</span>
      </div>
      
      <!-- Divisor -->
      <div class="border-t border-white/10 pt-2"></div>
      
      <!-- Total Económico (Punto Focal) -->
      <div class="flex items-center justify-between">
        <div class="flex flex-col">
          <span class="text-xs sm:text-sm font-black uppercase tracking-wider text-zinc-200">Total Orden</span>
          <span class="text-[10px] sm:text-xs font-semibold text-zinc-500 mt-0.5">IVA Incluido</span>
        </div>
        <span class="text-3xl sm:text-4xl font-black text-[#FFB300] tabular-nums tracking-tight drop-shadow-sm">\${{ totalDisplay() | number:'1.2-2' }}</span>
      </div>

      <!-- Abonos Parciales / Saldo Pendiente -->
      @if (pagadoDisplay() > 0 || order()?.estado_pago === 'parcial') {
        <div class="border-t border-white/10 pt-3 space-y-2 text-xs">
          <div class="flex items-center justify-between">
            <span class="font-bold text-emerald-400 uppercase tracking-wider">Total Cobrado</span>
            <span class="text-sm font-black text-emerald-400 tabular-nums">\${{ pagadoDisplay() | number:'1.2-2' }}</span>
          </div>
          @if (saldoPendienteDisplay() > 0) {
            <div class="flex items-center justify-between bg-amber-500/10 border border-amber-500/25 rounded-xl px-3 py-2">
              <span class="font-black text-amber-300 uppercase tracking-wider">Saldo Pendiente</span>
              <span class="text-base font-black text-amber-300 tabular-nums">\${{ saldoPendienteDisplay() | number:'1.2-2' }}</span>
            </div>
          }
        </div>
      }
    </div>
  `,
})
export class OrderDetailTotals {
  order = input.required<any>();
  financialResumen = input<OrderFinancialResumen | null>(null);

  readonly subtotalDisplay = computed(() => {
    const r = this.financialResumen();
    if (r) return Number(r.subtotal || 0);
    const o = this.order();
    if (o?.subtotal !== undefined && o?.subtotal !== null) return Number(o.subtotal);
    return Math.max(0, Number(o?.total || 0) - Number(o?.propina || 0));
  });

  readonly descuentosDisplay = computed(() => {
    const r = this.financialResumen();
    if (r) return Number(r.total_descuentos || 0);
    return Number(this.order()?.total_descuentos || 0);
  });

  readonly propinaDisplay = computed(() => {
    const r = this.financialResumen();
    if (r) return Number(r.propina || 0);
    return Number(this.order()?.propina || 0);
  });

  readonly totalDisplay = computed(() => {
    const r = this.financialResumen();
    if (r) return Number(r.total || 0);
    return Number(this.order()?.total || 0);
  });

  readonly pagadoDisplay = computed(() => {
    const r = this.financialResumen();
    if (r) return Number(r.total_pagado || 0);
    return Number(this.order()?.total_pagado || 0);
  });

  readonly saldoPendienteDisplay = computed(() => {
    const r = this.financialResumen();
    if (r) return Number(r.saldo_pendiente || 0);
    const neto = Math.max(0, this.subtotalDisplay() - this.descuentosDisplay());
    return Math.max(0, neto - this.pagadoDisplay());
  });
}
