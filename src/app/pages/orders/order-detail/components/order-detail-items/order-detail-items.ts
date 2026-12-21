import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { CommonModule, DecimalPipe } from '@angular/common';
import { LucideAngularModule } from 'lucide-angular';
import { OrderPolicy } from '@core/domain/order/order.policy';
import { SyncStatus, UserRole } from '@core/domain/order/order.types';

@Component({
  selector: 'app-order-detail-items',
  standalone: true,
  imports: [CommonModule, DecimalPipe, LucideAngularModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="space-y-3">
      <div class="flex items-center justify-between gap-2 px-1">
        <h3 class="text-xs font-semibold text-zinc-400 uppercase tracking-wider">Productos en la orden</h3>
        <span class="text-xs font-semibold text-zinc-400 ops-tabular">
          {{ activeUnitsCount() }} {{ activeUnitsCount() === 1 ? 'unidad activa' : 'unidades activas' }}
        </span>
      </div>

      <div class="rounded-2xl ops-surface overflow-hidden">
        <div class="divide-y divide-white/8">
          @for (item of items(); track item.id) {
            <div
              class="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              [class.opacity-45]="item.estado === 'cancelado'"
            >
              <div class="flex-grow min-w-0 pr-2">
                <div class="flex items-center gap-2 sm:gap-2.5 flex-wrap">
                  <span class="w-7 h-7 rounded-lg bg-[#1B1B20] text-zinc-100 border border-white/10 flex items-center justify-center text-xs font-bold ops-tabular shrink-0">
                    {{ item.cantidad }}
                  </span>

                  <span
                    class="font-semibold text-sm sm:text-base truncate"
                    [class.text-zinc-100]="item.estado !== 'cancelado'"
                    [class.text-zinc-500]="item.estado === 'cancelado'"
                    [class.line-through]="item.estado === 'cancelado'"
                  >
                    {{ item.nombre_producto }}
                  </span>

                  @if (item.ronda && item.ronda > 1) {
                    <span class="text-[11px] font-semibold text-amber-300 bg-amber-500/12 px-2 py-0.5 rounded-md border border-amber-500/25 ops-tabular shrink-0">
                      Ronda {{ item.ronda }}
                    </span>
                  }

                  @if (item.estado !== 'cancelado' && item.estado_cocina) {
                    <span
                      class="text-[11px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded-md border shrink-0"
                      [class]="kitchenStateBadgeClass(item.estado_cocina)"
                    >
                      {{ formatKitchenState(item.estado_cocina) }}
                    </span>
                  }

                  @if (item.estado === 'cancelado') {
                    <span class="text-[11px] font-semibold uppercase tracking-wider text-red-300 bg-red-500/12 px-2 py-0.5 rounded-md border border-red-500/25 shrink-0">
                      Cancelado {{ (item.motivo_cancelacion || item.motivo_ajuste) ? '(' + (item.motivo_cancelacion || item.motivo_ajuste) + ')' : '' }}
                    </span>
                  }

                  @if (getItemSyncStatus(item.id); as status) {
                    @if (status === 'SYNCING') {
                      <span class="inline-flex items-center gap-1 text-[10px] font-bold uppercase text-amber-300 bg-amber-500/12 px-1.5 py-0.5 rounded border border-amber-500/25" title="Sincronizando con servidor...">
                        <lucide-icon name="loader-2" class="w-3 h-3 animate-spin" />
                        <span>Sincronizando</span>
                      </span>
                    } @else if (status === 'RETRYING') {
                      <span class="inline-flex items-center gap-1 text-[10px] font-bold uppercase text-orange-300 bg-orange-500/12 px-1.5 py-0.5 rounded border border-orange-500/25" title="Reintentando por intermitencia de red...">
                        <lucide-icon name="loader-2" class="w-3 h-3 animate-spin" />
                        <span>Reintentando</span>
                      </span>
                    } @else if (status === 'FAILED') {
                      <span class="inline-flex items-center gap-1 text-[10px] font-bold uppercase text-red-300 bg-red-500/12 px-1.5 py-0.5 rounded border border-red-500/25" title="Error de red al sincronizar">
                        <lucide-icon name="alert-circle" class="w-3 h-3" />
                        <span>Error</span>
                      </span>
                    } @else if (status === 'CONFLICT') {
                      <span class="inline-flex items-center gap-1 text-[10px] font-bold uppercase text-purple-300 bg-purple-500/12 px-1.5 py-0.5 rounded border border-purple-500/25" title="Conflicto de concurrencia">
                        <lucide-icon name="alert-circle" class="w-3 h-3" />
                        <span>Conflicto</span>
                      </span>
                    }
                  }
                </div>

                @if (item.nota) {
                  <p class="text-xs text-amber-300 italic ml-9 sm:ml-10 mt-1 break-words" [class.line-through]="item.estado === 'cancelado'">
                    "{{ item.nota }}"
                  </p>
                }

                @if (item.modificadores?.length > 0) {
                  <div class="ml-9 sm:ml-10 mt-2 flex flex-wrap gap-1.5">
                    @for (m of item.modificadores; track m.id) {
                      <span
                        class="text-[11px] font-medium px-2 py-0.5 rounded border inline-flex items-center gap-1 ops-tabular"
                        [class]="item.estado !== 'cancelado'
                          ? 'text-emerald-300 bg-emerald-500/12 border-emerald-500/25'
                          : 'text-zinc-500 border-zinc-800 line-through'"
                      >
                        <span>+ {{ m.nombre_modificador }}</span>
                        @if (m.precio_unitario > 0) {
                          <span>(+\${{ (m.precio_unitario * (m.cantidad || 1)) | number:'1.2-2' }})</span>
                        }
                      </span>
                    }
                  </div>
                }
              </div>

              <div class="flex items-center justify-between sm:justify-end gap-3 sm:gap-4 shrink-0 pt-2 sm:pt-0 border-t sm:border-t-0 border-white/8">
                <div class="text-left sm:text-right">
                  <span
                    class="text-sm sm:text-base font-bold ops-tabular"
                    [class.text-zinc-100]="item.estado !== 'cancelado'"
                    [class.text-zinc-500]="item.estado === 'cancelado'"
                    [class.line-through]="item.estado === 'cancelado'"
                  >
                    \${{ (item.total ?? (item.precio_unitario * item.cantidad)) | number:'1.2-2' }}
                  </span>
                  <p class="text-xs text-zinc-400 mt-0.5 ops-tabular">\${{ item.precio_unitario | number:'1.2-2' }} c/u</p>
                </div>

                @if (canAdjustItem(item)) {
                  <div class="flex items-center gap-1.5 bg-[#0B0B0D] p-1 rounded-xl border border-white/10">
                    <button
                      type="button"
                      (click)="decrementItem.emit(item)"
                      class="w-11 h-11 rounded-lg bg-[#1B1B20] hover:bg-[#222228] text-zinc-200 border border-white/8 flex items-center justify-center transition active:scale-95 cursor-pointer"
                      [title]="item.cantidad > 1 ? 'Restar una unidad' : 'Quitar de la comanda'"
                      [attr.aria-label]="item.cantidad > 1 ? 'Restar una unidad' : 'Quitar de la comanda'"
                    >
                      <lucide-icon [name]="item.cantidad > 1 ? 'minus' : 'trash-2'" class="w-4 h-4" [class.text-red-400]="item.cantidad === 1" />
                    </button>

                    <span class="w-8 text-center font-bold text-sm text-zinc-100 ops-tabular select-none">
                      {{ item.cantidad }}
                    </span>

                    <button
                      type="button"
                      (click)="incrementItem.emit(item)"
                      class="w-11 h-11 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/25 flex items-center justify-center transition active:scale-95 cursor-pointer"
                      title="Sumar una unidad más"
                      aria-label="Sumar una unidad más"
                    >
                      <lucide-icon name="plus" class="w-4 h-4" />
                    </button>

                    @if (item.cantidad > 1) {
                      <div class="w-px h-5 bg-white/10 mx-0.5"></div>
                      <button
                        type="button"
                        (click)="cancelItem.emit(item)"
                        class="w-11 h-11 rounded-lg bg-red-500/12 hover:bg-red-500/20 text-red-300 border border-red-500/25 flex items-center justify-center transition active:scale-95 cursor-pointer"
                        title="Anular toda la línea de producto"
                        aria-label="Anular toda la línea de producto"
                      >
                        <lucide-icon name="trash-2" class="w-4 h-4" />
                      </button>
                    }
                  </div>
                }
              </div>

            </div>
          }

          @if (canAddMoreProducts()) {
            <button
              type="button"
              (click)="addProducts.emit()"
              class="w-full min-h-[48px] px-4 bg-[#0B0B0D]/60 hover:bg-[#FFB300]/10 border-t border-dashed border-white/12 hover:border-[#FFB300]/40 transition-colors flex items-center justify-center gap-2 text-[#FFB300] text-xs font-bold uppercase tracking-wider cursor-pointer select-none"
            >
              <lucide-icon name="plus" class="w-4 h-4" />
              <span>Agregar más productos</span>
            </button>
          }
        </div>
      </div>
    </div>
  `,
})
export class OrderDetailItems {
  order = input.required<any>();
  items = input.required<any[]>();
  syncStatusMap = input<Record<number, SyncStatus>>({});
  role = input<UserRole>('mesero');

  addProducts = output<void>();
  incrementItem = output<any>();
  decrementItem = output<any>();
  cancelItem = output<any>();

  readonly activeUnitsCount = computed(() =>
    (this.items() || [])
      .filter((i) => i?.estado !== 'cancelado')
      .reduce((acc, i) => acc + Number(i?.cantidad || 0), 0)
  );

  canAdjustItem(item: any): boolean {
    const o = this.order();
    if (!o) return false;
    return OrderPolicy.canAdjustItem(o, item, this.role());
  }

  canAddMoreProducts(): boolean {
    const o = this.order();
    if (!o) return false;
    return OrderPolicy.canModifyItems(o, this.role());
  }

  getItemSyncStatus(itemId: number): SyncStatus | null {
    const map = this.syncStatusMap();
    return map ? map[itemId] || null : null;
  }

  formatKitchenState(state: string): string {
    switch (state) {
      case 'pendiente':
        return 'En cola';
      case 'en_preparacion':
        return 'Preparando';
      case 'listo':
        return 'Listo';
      case 'servido':
        return 'Servido';
      default:
        return state;
    }
  }

  kitchenStateBadgeClass(state: string): string {
    switch (state) {
      case 'en_preparacion':
        return 'bg-orange-500/12 text-orange-300 border-orange-500/25';
      case 'listo':
        return 'bg-emerald-500/12 text-emerald-300 border-emerald-500/25';
      case 'servido':
        return 'bg-sky-500/12 text-sky-300 border-sky-500/25';
      default:
        return 'bg-[#1B1B20] text-zinc-300 border-white/10';
    }
  }
}
