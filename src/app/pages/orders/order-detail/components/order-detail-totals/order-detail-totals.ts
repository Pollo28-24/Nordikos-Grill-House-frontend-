import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { CommonModule, DecimalPipe } from '@angular/common';
import type { OrderFinancialResumen } from '@core/models/cash-register.model';

@Component({
  selector: 'app-order-detail-totals',
  standalone: true,
  imports: [CommonModule, DecimalPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="p-4 sm:p-6 rounded-2xl ops-surface ops-section-accent space-y-3">
      <div class="flex items-center justify-between">
        <span class="text-xs font-semibold text-zinc-400 uppercase tracking-wider">Consumo</span>
        <span class="text-sm sm:text-base font-bold text-zinc-100 ops-tabular">\${{ subtotalDisplay() | number:'1.2-2' }}</span>
      </div>

      @if (descuentosDisplay() > 0) {
        <div class="flex items-center justify-between">
          <span class="text-xs font-semibold text-amber-300 uppercase tracking-wider">Descuentos / Cortesías</span>
          <span class="text-sm sm:text-base font-bold text-amber-300 ops-tabular">-\${{ descuentosDisplay() | number:'1.2-2' }}</span>
        </div>

        <div class="flex items-center justify-between">
          <span class="text-xs font-semibold text-zinc-400 uppercase tracking-wider">Neto consumo</span>
          <span class="text-sm sm:text-base font-bold text-zinc-100 ops-tabular">\${{ netoConsumoDisplay() | number:'1.2-2' }}</span>
        </div>
      }

      <div class="flex items-center justify-between">
        <span class="text-xs font-semibold text-zinc-400 uppercase tracking-wider">Propina</span>
        <span class="text-sm sm:text-base font-bold text-zinc-100 ops-tabular">\${{ propinaDisplay() | number:'1.2-2' }}</span>
      </div>

      <div class="border-t border-white/8 pt-2"></div>

      <div class="flex items-center justify-between">
        <div class="flex flex-col">
          <span class="text-xs sm:text-sm font-bold uppercase tracking-wider text-zinc-100">Total orden</span>
          <span class="text-xs text-zinc-400 mt-0.5">IVA incluido</span>
        </div>
        <span class="text-2xl sm:text-3xl font-bold text-[#FFB300] ops-tabular tracking-tight">\${{ totalDisplay() | number:'1.2-2' }}</span>
      </div>

      @if (pagadoDisplay() > 0 || order()?.estado_pago === 'parcial') {
        <div class="border-t border-white/8 pt-3 space-y-2 text-xs">
          <div class="flex items-center justify-between">
            <span class="font-bold text-emerald-400 uppercase tracking-wider">Total cobrado</span>
            <span class="text-sm font-bold text-emerald-400 ops-tabular">\${{ pagadoDisplay() | number:'1.2-2' }}</span>
          </div>
          @if (saldoPendienteDisplay() > 0) {
            <div class="flex items-center justify-between bg-amber-500/12 border border-amber-500/25 rounded-xl px-3 py-2">
              <span class="font-bold text-amber-300 uppercase tracking-wider">Saldo pendiente</span>
              <span class="text-base font-bold text-amber-300 ops-tabular">\${{ saldoPendienteDisplay() | number:'1.2-2' }}</span>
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

  readonly netoConsumoDisplay = computed(() => {
    const r = this.financialResumen();
    if (r && r.neto_consumo !== undefined) return Number(r.neto_consumo || 0);
    return Math.max(0, this.subtotalDisplay() - this.descuentosDisplay());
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
