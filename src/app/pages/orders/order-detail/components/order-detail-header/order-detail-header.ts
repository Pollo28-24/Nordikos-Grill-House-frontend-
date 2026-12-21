import { ChangeDetectionStrategy, Component, input, output, signal } from '@angular/core';
import { CommonModule, NgClass } from '@angular/common';
import { LucideAngularModule } from 'lucide-angular';
import { OrderPolicy } from '@core/domain/order/order.policy';
import { UserRole } from '@core/domain/order/order.types';
import { formatDeliveryStateLabel } from '@core/models/growth.model';

@Component({
  selector: 'app-order-detail-header',
  standalone: true,
  imports: [CommonModule, NgClass, LucideAngularModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="flex flex-col gap-4 mb-5">
      <!-- Fila 1: Botón Regresar, Título y Estados -->
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3.5">
        <div class="flex items-center gap-3 min-w-0">
          <button
            type="button"
            (click)="goBack.emit()"
            class="ops-btn-secondary w-11 px-0 shrink-0"
            title="Volver"
            aria-label="Volver"
          >
            <lucide-icon name="chevron-left" class="w-5 h-5" />
          </button>
          <div class="flex items-baseline gap-2 flex-wrap min-w-0">
            <h1 class="text-xl sm:text-2xl font-bold tracking-tight text-zinc-100 leading-tight ops-tabular">
              Orden #{{ order()?.numero_orden || orderId() }}
            </h1>
            @if (order()?.numero_orden && orderId() && ('' + order()?.numero_orden !== orderId())) {
              <span class="text-xs font-mono font-medium text-zinc-400 bg-[#131316] px-2 py-0.5 rounded-md border border-white/10 ops-tabular">
                Ref. #{{ orderId() }}
              </span>
            }
          </div>
        </div>

        <!-- Fila de Estados Unificados -->
        @if (order()) {
          <div class="flex flex-wrap items-center gap-2 self-start sm:self-center">
            <div
              class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold uppercase tracking-wider border"
              [ngClass]="{
                'bg-zinc-500/12 text-zinc-300 border-zinc-500/25': order()?.estado_pedido === 'pendiente',
                'bg-sky-500/12 text-sky-300 border-sky-500/25': order()?.estado_pedido === 'confirmado',
                'bg-emerald-500/12 text-emerald-300 border-emerald-500/25': order()?.estado_pedido === 'entregado',
                'bg-red-500/12 text-red-300 border-red-500/25': order()?.estado_pedido === 'cancelado'
              }"
            >
              <span class="w-2 h-2 rounded-full"
                [ngClass]="{
                  'bg-zinc-400': order()?.estado_pedido === 'pendiente',
                  'bg-sky-400': order()?.estado_pedido === 'confirmado',
                  'bg-emerald-400': order()?.estado_pedido === 'entregado',
                  'bg-red-400': order()?.estado_pedido === 'cancelado'
                }"></span>
              <span>{{ order()?.estado_pedido }}</span>
            </div>

            <div
              class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold uppercase tracking-wider border"
              [ngClass]="{
                'bg-rose-500/12 text-rose-300 border-rose-500/25': order()?.estado_pago === 'pendiente',
                'bg-amber-500/12 text-amber-300 border-amber-500/25': order()?.estado_pago === 'parcial',
                'bg-emerald-500/12 text-emerald-300 border-emerald-500/25': order()?.estado_pago === 'pagado',
                'bg-red-500/12 text-red-300 border-red-500/25': order()?.estado_pago === 'fallido',
                'bg-purple-500/12 text-purple-300 border-purple-500/25': order()?.estado_pago === 'reembolsado'
              }"
            >
              <span class="w-2 h-2 rounded-full"
                [ngClass]="{
                  'bg-rose-400': order()?.estado_pago === 'pendiente',
                  'bg-amber-400': order()?.estado_pago === 'parcial',
                  'bg-emerald-400': order()?.estado_pago === 'pagado',
                  'bg-red-400': order()?.estado_pago === 'fallido',
                  'bg-purple-400': order()?.estado_pago === 'reembolsado'
                }"></span>
              <span>{{ order()?.metodo_pago_id === 6 && order()?.estado_pago === 'pendiente' ? 'Transferencia · por confirmar' : ('Pago: ' + order()?.estado_pago) }}</span>
            </div>

            @if (order()?.tipo_servicio_id === 3 && order()?.estado_entrega && order()?.estado_entrega !== 'no_aplica') {
              <div class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold uppercase tracking-wider border bg-amber-500/12 text-amber-300 border-amber-500/25">
                <lucide-icon name="bike" class="w-3.5 h-3.5" />
                <span>{{ formatDeliveryLabel(order()?.estado_entrega) }}</span>
              </div>
            }

            @if (order()?.estado_pago === 'pagado' && (order()?.estado_pedido === 'pendiente' || order()?.estado_pedido === 'confirmado')) {
              <div
                class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold uppercase tracking-wider border bg-emerald-500/15 text-emerald-200 border-emerald-400/35"
                data-testid="detail-badge-pagada-falta-entregar"
              >
                <lucide-icon name="check-circle-2" class="w-3.5 h-3.5 text-emerald-300" />
                <span>Pagada · Falta entregar</span>
              </div>
            }
          </div>
        }
      </div>

      <!-- Fila 2: Botones de Comprobantes y Opciones -->
      @if (order()) {
        <div class="flex items-center justify-between flex-wrap gap-2.5">
          <div class="grid grid-cols-3 sm:flex sm:flex-wrap sm:items-center gap-2 flex-1 sm:flex-initial">
            <button
              type="button"
              (click)="openTicket.emit('kitchen')"
              class="min-h-[44px] px-3.5 rounded-xl bg-orange-500/12 hover:bg-orange-500/20 text-orange-300 border border-orange-500/25 transition-colors active:scale-95 flex items-center justify-center gap-2 text-xs font-bold uppercase tracking-wider cursor-pointer select-none"
              title="Ticket Cocina"
            >
              <lucide-icon name="chef-hat" class="w-4 h-4 shrink-0" />
              <span>Cocina</span>
            </button>

            <button
              type="button"
              (click)="openTicket.emit('account')"
              class="min-h-[44px] px-3.5 rounded-xl bg-amber-500/12 hover:bg-amber-500/20 text-[#FFB300] border border-amber-500/25 transition-colors active:scale-95 flex items-center justify-center gap-2 text-xs font-bold uppercase tracking-wider cursor-pointer select-none"
              title="Ticket Cuenta"
            >
              <lucide-icon name="printer" class="w-4 h-4 shrink-0" />
              <span>Cuenta</span>
            </button>

            <button
              type="button"
              (click)="shareTicketPDF.emit()"
              class="min-h-[44px] px-3.5 rounded-xl bg-sky-500/12 hover:bg-sky-500/20 text-sky-300 border border-sky-500/25 transition-colors active:scale-95 flex items-center justify-center gap-2 text-xs font-bold uppercase tracking-wider cursor-pointer select-none"
              title="Compartir comprobante PDF"
            >
              <lucide-icon name="file-text" class="w-4 h-4 shrink-0" />
              <span>PDF</span>
            </button>
          </div>

          <div class="relative ml-auto">
            <button
              type="button"
              (click)="toggleMenu()"
              class="ops-btn-secondary w-11 px-0"
              title="Más opciones de orden"
              aria-label="Más opciones de orden"
              [attr.aria-expanded]="showMenu()"
            >
              <lucide-icon name="more-vertical" class="w-5 h-5" />
            </button>

            @if (showMenu()) {
              <div class="fixed inset-0 z-40" (click)="showMenu.set(false)"></div>
              <div
                class="absolute right-0 top-12 z-50 w-56 rounded-xl bg-[#1B1B20] border border-white/14 shadow-[0_18px_48px_rgba(0,0,0,0.65)] p-1.5 space-y-0.5"
              >
                @if (canCancelOrder()) {
                  <button
                    type="button"
                    (click)="triggerCancelOrder()"
                    class="w-full min-h-[44px] px-3 rounded-lg hover:bg-red-500/12 text-red-300 text-xs font-bold flex items-center gap-2.5 transition-colors cursor-pointer select-none"
                  >
                    <lucide-icon name="ban" class="w-4 h-4" />
                    <span>Cancelar orden</span>
                  </button>
                }

                <button
                  type="button"
                  (click)="showMenu.set(false); openTicket.emit('account')"
                  class="w-full min-h-[44px] px-3 rounded-lg hover:bg-white/8 text-zinc-200 text-xs font-bold flex items-center gap-2.5 transition-colors cursor-pointer select-none"
                >
                  <lucide-icon name="printer" class="w-4 h-4 text-zinc-400" />
                  <span>Reimprimir cuenta</span>
                </button>

                <button
                  type="button"
                  (click)="showMenu.set(false); openTicket.emit('kitchen')"
                  class="w-full min-h-[44px] px-3 rounded-lg hover:bg-white/8 text-zinc-200 text-xs font-bold flex items-center gap-2.5 transition-colors cursor-pointer select-none"
                >
                  <lucide-icon name="chef-hat" class="w-4 h-4 text-zinc-400" />
                  <span>Reimprimir cocina</span>
                </button>
              </div>
            }
          </div>
        </div>
      }
    </div>
  `,
})
export class OrderDetailHeader {
  order = input<any>();
  orderId = input.required<string | null>();
  role = input<UserRole>('mesero');

  goBack = output<void>();
  openTicket = output<'kitchen' | 'account'>();
  shareTicketPDF = output<void>();
  cancelOrder = output<void>();

  showMenu = signal(false);

  toggleMenu() {
    this.showMenu.update((v) => !v);
  }

  triggerCancelOrder() {
    this.showMenu.set(false);
    this.cancelOrder.emit();
  }

  canCancelOrder(): boolean {
    const o = this.order();
    if (!o) return false;
    return OrderPolicy.canCancelOrder(o, this.role());
  }

  formatDeliveryLabel(state: string | null | undefined): string {
    return formatDeliveryStateLabel(state);
  }
}
