import { Component, input, output, ChangeDetectionStrategy } from '@angular/core';
import { CommonModule, DecimalPipe, DatePipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { LucideAngularModule } from 'lucide-angular';

@Component({
  selector: 'app-sales-transactions',
  standalone: true,
  imports: [CommonModule, DecimalPipe, DatePipe, RouterLink, LucideAngularModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [`
    :host { display: block; }
  `],
  template: `
    <section class="ops-surface rounded-2xl overflow-hidden">
      
      <!-- Header de la tabla -->
      <div class="p-4 sm:p-5 border-b border-white/8 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-[#131316]">
        <h3 class="text-xs font-bold text-zinc-300 uppercase tracking-wider ops-tabular">
          Historial de Transacciones ({{ orders().length }})
        </h3>
        
        <div class="flex items-center bg-[#0B0B0D] p-1 rounded-xl border border-white/10 w-full sm:w-auto overflow-x-auto scrollbar-hide gap-1">
          <button 
            type="button"
            (click)="serviceTypeChange.emit('all')" 
            class="flex-1 sm:flex-initial min-h-[40px] px-3.5 rounded-lg text-xs font-bold uppercase tracking-wider transition-colors cursor-pointer shrink-0" 
            [class]="selectedServiceType() === 'all' ? 'bg-[#FFB300] text-[#09090B]' : 'text-zinc-300 hover:text-white'"
          >Todos</button>
          <button 
            type="button"
            (click)="serviceTypeChange.emit('mesa')" 
            class="flex-1 sm:flex-initial min-h-[40px] px-3.5 rounded-lg text-xs font-bold uppercase tracking-wider transition-colors cursor-pointer shrink-0" 
            [class]="selectedServiceType() === 'mesa' ? 'bg-[#FFB300] text-[#09090B]' : 'text-zinc-300 hover:text-white'"
          >Mesa</button>
          <button 
            type="button"
            (click)="serviceTypeChange.emit('llevar')" 
            class="flex-1 sm:flex-initial min-h-[40px] px-3.5 rounded-lg text-xs font-bold uppercase tracking-wider transition-colors cursor-pointer shrink-0" 
            [class]="selectedServiceType() === 'llevar' ? 'bg-[#FFB300] text-[#09090B]' : 'text-zinc-300 hover:text-white'"
          >Llevar</button>
          <button 
            type="button"
            (click)="serviceTypeChange.emit('delivery')" 
            class="flex-1 sm:flex-initial min-h-[40px] px-3.5 rounded-lg text-xs font-bold uppercase tracking-wider transition-colors cursor-pointer shrink-0" 
            [class]="selectedServiceType() === 'delivery' ? 'bg-[#FFB300] text-[#09090B]' : 'text-zinc-300 hover:text-white'"
          >Delivery</button>
        </div>
      </div>

      @if (orders().length === 0) {
        <div class="px-6 py-14 text-center text-zinc-400">
          <lucide-icon name="inbox" class="w-10 h-10 mx-auto mb-3 text-zinc-600"></lucide-icon>
          <p class="text-xs font-bold text-zinc-300 uppercase tracking-wider">No se encontraron transacciones</p>
          <p class="text-xs text-zinc-500 mt-1">Asegúrate de que existan órdenes registradas en este periodo.</p>
        </div>
      } @else {
        <!-- Vista Móvil (Tarjetas sin scroll horizontal) -->
        <div class="md:hidden divide-y divide-white/8">
          @for (order of orders(); track order.id) {
            <a
              [routerLink]="['/orders', order.id]"
              class="block p-4 space-y-2 hover:bg-white/[0.03] transition-colors"
              [class.opacity-50]="order.estado_pedido === 'cancelado'"
            >
              <div class="flex items-start justify-between gap-2">
                <div class="flex items-center gap-1.5 flex-wrap min-w-0">
                  <span class="px-2 py-0.5 rounded bg-[#0B0B0D] border border-white/10 text-zinc-200 ops-tabular text-xs font-bold">
                    #{{ order.numero_orden || order.id }}
                  </span>
                  <span class="px-2 py-0.5 rounded text-[10px] font-bold uppercase border"
                    [class]="serviceClass(order.tipo_servicio_nombre)"
                  >
                    {{ order.tipo_servicio_nombre }}
                  </span>
                  @if (order.numero_mesa) {
                    <span class="px-2 py-0.5 rounded bg-amber-500/12 border border-amber-500/25 text-amber-300 text-[10px] font-bold">
                      Mesa {{ order.numero_mesa }}
                    </span>
                  }
                  <span class="px-2 py-0.5 rounded text-[10px] font-bold uppercase border"
                    [class]="paymentBadgeClass(order.estado_pago)"
                  >
                    {{ order.estado_pago }}
                  </span>
                  @if (order.estado_pedido === 'cancelado') {
                    <span class="px-2 py-0.5 rounded text-[10px] font-bold bg-rose-500/15 text-rose-300 border border-rose-500/30 uppercase">
                      Cancelada
                    </span>
                  }
                </div>

                <span class="text-base font-bold text-[#FFB300] ops-tabular shrink-0" [class.line-through]="order.estado_pedido === 'cancelado'">
                  &#36;{{ order.total | number:'1.2-2' }}
                </span>
              </div>

              <div class="flex items-center justify-between gap-2 text-xs">
                <span class="font-semibold text-zinc-200 truncate">{{ order.cliente_nombre || 'Consumidor Final' }}</span>
                <span class="text-[11px] text-zinc-400 ops-tabular shrink-0">{{ order.fecha_creacion | date:'dd/MMM, hh:mm a' }}</span>
              </div>

              @if (order.nota_general || order.propina > 0 || order.total_descuentos > 0) {
                <div class="flex flex-wrap items-center gap-2 text-[11px] text-zinc-400 ops-tabular">
                  @if (order.propina > 0) {
                    <span class="text-emerald-400">Propina: +&#36;{{ order.propina | number:'1.2-2' }}</span>
                  }
                  @if (order.total_descuentos > 0) {
                    <span class="text-amber-300">Desc: -&#36;{{ order.total_descuentos | number:'1.2-2' }}</span>
                  }
                  @if (order.nota_general) {
                    <span class="truncate">{{ order.nota_general }}</span>
                  }
                </div>
              }
            </a>
          }
        </div>

        <!-- Vista Desktop (Tabla completa) -->
        <div class="hidden md:block overflow-x-auto w-full">
          <table class="w-full text-left text-xs whitespace-nowrap border-collapse">
            <thead class="bg-[#0B0B0D]/70 text-zinc-400 border-b border-white/8 font-bold uppercase tracking-wider">
              <tr>
                <th class="px-5 py-3.5 text-[10px] tracking-widest">Orden</th>
                <th class="px-5 py-3.5 text-[10px] tracking-widest">Fecha y Hora</th>
                <th class="px-5 py-3.5 text-[10px] tracking-widest">Servicio / Mesa</th>
                <th class="px-5 py-3.5 text-[10px] tracking-widest">Cliente / Nota</th>
                <th class="px-5 py-3.5 text-[10px] tracking-widest">Estado Pago</th>
                <th class="px-5 py-3.5 text-[10px] tracking-widest text-right">Total</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-white/8">
              @for (order of orders(); track order.id) {
                <tr class="hover:bg-white/[0.03] transition-colors" [class.opacity-50]="order.estado_pedido === 'cancelado'">
                  <td class="px-5 py-3.5">
                    <div class="flex items-center gap-2">
                      <a
                        [routerLink]="['/orders', order.id]"
                        class="inline-flex items-center justify-center px-2.5 py-1 rounded bg-[#0B0B0D] border border-white/12 hover:border-[#FFB300]/50 text-zinc-200 ops-tabular text-xs font-bold"
                      >
                        #{{ order.numero_orden || order.id }}
                      </a>
                      @if (order.estado_pedido === 'cancelado') {
                        <span class="px-2 py-0.5 rounded text-[10px] font-bold bg-rose-500/15 text-rose-300 border border-rose-500/30 uppercase">
                          Cancelada
                        </span>
                      }
                    </div>
                  </td>
                  <td class="px-5 py-3.5 text-zinc-300 font-medium ops-tabular">
                    {{ order.fecha_creacion | date:'dd/MMM, hh:mm a' }}
                  </td>
                  <td class="px-5 py-3.5">
                    <div class="flex items-center gap-1.5">
                      <span class="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider border"
                        [class]="serviceClass(order.tipo_servicio_nombre)"
                      >
                        @if (order.tipo_servicio_nombre.toLowerCase().includes('mesa')) {
                          <lucide-icon name="utensils" class="w-3 h-3"></lucide-icon>
                        } @else if (order.tipo_servicio_nombre.toLowerCase().includes('llevar')) {
                          <lucide-icon name="shopping-bag" class="w-3 h-3"></lucide-icon>
                        } @else if (order.tipo_servicio_nombre.toLowerCase().includes('delivery')) {
                          <lucide-icon name="bike" class="w-3 h-3"></lucide-icon>
                        }
                        {{ order.tipo_servicio_nombre }}
                      </span>
                      @if (order.numero_mesa) {
                        <span class="px-2 py-0.5 rounded bg-amber-500/12 border border-amber-500/25 text-amber-300 text-[10px] font-bold">
                          Mesa {{ order.numero_mesa }}
                        </span>
                      }
                    </div>
                  </td>
                  <td class="px-5 py-3.5">
                    <div class="flex flex-col max-w-[220px]">
                      <span class="text-xs text-white font-semibold truncate">{{ order.cliente_nombre || 'Consumidor Final' }}</span>
                      @if (order.nota_general) {
                        <span class="text-[11px] text-zinc-400 truncate mt-0.5">{{ order.nota_general }}</span>
                      }
                    </div>
                  </td>
                  <td class="px-5 py-3.5 ops-tabular">
                    <span class="px-2.5 py-0.5 rounded-md text-[10px] font-bold uppercase border"
                      [class]="paymentBadgeClass(order.estado_pago)"
                    >
                      {{ order.estado_pago }}
                    </span>
                    @if (order.estado_pago === 'parcial' && order.total_pagado > 0) {
                      <span class="text-[11px] text-zinc-400 block mt-0.5">
                        Abono: &#36;{{ order.total_pagado | number:'1.2-2' }}
                      </span>
                    }
                  </td>
                  <td class="px-5 py-3.5 text-right ops-tabular">
                    <span class="font-bold text-white text-sm block" [class.line-through]="order.estado_pedido === 'cancelado'">
                      &#36;{{ order.total | number:'1.2-2' }}
                    </span>
                    @if (order.propina > 0 || order.total_descuentos > 0) {
                      <span class="text-[10px] text-zinc-400 block">
                        @if (order.propina > 0) { +&#36;{{ order.propina | number:'1.0-0' }} prop }
                        @if (order.total_descuentos > 0) { -&#36;{{ order.total_descuentos | number:'1.0-0' }} desc }
                      </span>
                    }
                  </td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      }
    </section>
  `
})
export class SalesTransactions {
  orders = input.required<any[]>();
  selectedServiceType = input.required<'all' | 'mesa' | 'llevar' | 'delivery'>();
  serviceTypeChange = output<'all' | 'mesa' | 'llevar' | 'delivery'>();

  serviceClass(name: string): string {
    const lower = (name || '').toLowerCase();
    if (lower.includes('mesa')) return 'bg-orange-500/12 text-orange-300 border-orange-500/25';
    if (lower.includes('llevar')) return 'bg-purple-500/12 text-purple-300 border-purple-500/25';
    if (lower.includes('delivery')) return 'bg-cyan-500/12 text-cyan-300 border-cyan-500/25';
    return 'bg-white/8 text-zinc-300 border-white/12';
  }

  paymentBadgeClass(estadoPago: string): string {
    switch (estadoPago) {
      case 'pagado':
        return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30';
      case 'parcial':
        return 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30';
      case 'reembolsado':
      case 'fallido':
        return 'bg-rose-500/15 text-rose-300 border-rose-500/30';
      default:
        return 'bg-amber-500/15 text-amber-300 border-amber-500/30';
    }
  }
}
