import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  input,
  output,
  signal,
} from '@angular/core';
import { CommonModule, DatePipe, DecimalPipe } from '@angular/common';
import { LucideAngularModule } from 'lucide-angular';
import { MesaConCuentas, MesaOrdenActiva } from '@core/models/table.model';

@Component({
  selector: 'app-occupied-table-modal',
  standalone: true,
  imports: [CommonModule, DatePipe, DecimalPipe, LucideAngularModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (table(); as mesa) {
      <div
        class="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-0 sm:p-4 animate-in fade-in duration-150"
        (click)="closeModal.emit()"
      >
        <div
          class="w-full sm:max-w-xl max-h-[90vh] flex flex-col rounded-t-2xl sm:rounded-2xl bg-[#161618] border border-white/10 shadow-2xl overflow-hidden"
          role="dialog"
          aria-modal="true"
          [attr.aria-label]="'Cuentas activas en ' + (mesa.nombre || 'Mesa ' + mesa.numero)"
          (click)="$event.stopPropagation()"
        >
          <!-- Header -->
          <div class="px-5 py-4 border-b border-white/10 bg-[#1C1C20] flex items-center justify-between gap-3">
            <div class="flex items-center gap-3 min-w-0">
              <div class="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center shrink-0">
                <lucide-icon name="armchair" class="w-5 h-5 text-[#FFB300]" />
              </div>
              <div class="min-w-0">
                <div class="flex items-center gap-2 flex-wrap">
                  <h2 class="text-base sm:text-lg font-black text-white truncate">
                    {{ mesa.nombre || 'Mesa ' + mesa.numero }}
                  </h2>
                  <span class="px-2 py-0.5 rounded-md bg-white/5 border border-white/10 text-[10px] font-bold uppercase tracking-wider text-zinc-300">
                    {{ mesa.numero }} · {{ mesa.zona_nombre || 'Salón' }}
                  </span>
                </div>
                <p class="text-xs text-zinc-400 mt-0.5 tabular-nums">
                  {{ mesa.cuentas_activas.length }}
                  {{ mesa.cuentas_activas.length === 1 ? 'cuenta activa' : 'cuentas activas' }}
                  · Total mesa:
                  <span class="font-bold text-[#FFB300]">\${{ mesa.total_acumulado | number:'1.2-2' }}</span>
                </p>
              </div>
            </div>

            <button
              type="button"
              (click)="closeModal.emit()"
              class="w-9 h-9 rounded-xl bg-white/5 hover:bg-white/10 text-zinc-400 hover:text-white border border-white/10 flex items-center justify-center cursor-pointer transition shrink-0"
              title="Cerrar"
              aria-label="Cerrar modal de mesa"
            >
              <lucide-icon name="x" class="w-4 h-4" />
            </button>
          </div>

          <!-- Lista de Cuentas Activas -->
          <div class="flex-1 overflow-y-auto p-4 sm:p-5 space-y-3">
            @if (mesa.cuentas_activas.length === 0) {
              <div class="p-6 rounded-xl bg-[#1C1C20] border border-white/10 text-center space-y-2">
                <p class="text-sm font-bold text-zinc-200">
                  La mesa figura ocupada pero no muestra órdenes pendientes en este momento.
                </p>
                <p class="text-xs text-zinc-400">
                  Podés abrir una nueva cuenta separada o actualizar el tablero.
                </p>
              </div>
            } @else {
              @if (mesa.cuentas_activas.length > 1) {
                <p class="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
                  Selecciona una cuenta activa para operar:
                </p>
              }

              <div class="space-y-2.5">
                @for (cuenta of mesa.cuentas_activas; track cuenta.id) {
                  <button
                    type="button"
                    (click)="selectOrder(cuenta.id)"
                    class="w-full text-left p-3.5 rounded-xl border transition-all cursor-pointer"
                    [class]="selectedOrderId() === cuenta.id
                      ? 'bg-[#22201A] border-[#FFB300]/60 shadow-lg shadow-amber-500/5'
                      : 'bg-[#1C1C20] border-white/10 hover:border-white/25'"
                  >
                    <div class="flex items-start justify-between gap-2">
                      <div class="min-w-0">
                        <div class="flex items-center gap-2 flex-wrap">
                          <span class="text-sm font-black text-white">
                            Orden #{{ cuenta.numero_orden || cuenta.id }}
                          </span>
                          <span class="text-[11px] text-zinc-400 font-medium">
                            {{ cuenta.cliente_nombre }}
                          </span>
                          @if (cuenta.numero_comensales) {
                            <span class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-white/5 text-[10px] font-bold text-zinc-300">
                              <lucide-icon name="users" class="w-3 h-3" />
                              {{ cuenta.numero_comensales }}
                            </span>
                          }
                        </div>
                        <p class="text-[11px] text-zinc-500 mt-0.5">
                          Abierta {{ cuenta.fecha_creacion | date:'hh:mm a' }}
                          @if (cuenta.nota_general) {
                            · <span class="italic text-zinc-400">"{{ cuenta.nota_general }}"</span>
                          }
                        </p>
                      </div>

                      <div class="text-right shrink-0">
                        <span class="text-sm sm:text-base font-black text-[#FFB300] tabular-nums block">
                          \${{ cuenta.total | number:'1.2-2' }}
                        </span>
                        <span class="text-[10px] text-zinc-400 font-semibold uppercase">
                          {{ cuenta.estado_pedido }}
                        </span>
                      </div>
                    </div>

                    <div class="flex items-center gap-1.5 flex-wrap mt-2.5">
                      <span
                        class="px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider border"
                        [ngClass]="{
                          'bg-rose-500/15 text-rose-300 border-rose-500/25': cuenta.estado_pago === 'pendiente',
                          'bg-amber-500/15 text-amber-300 border-amber-500/25': cuenta.estado_pago === 'parcial',
                          'bg-emerald-500/15 text-emerald-300 border-emerald-500/25': cuenta.estado_pago === 'pagado'
                        }"
                      >
                        Pago: {{ cuenta.estado_pago }}
                      </span>

                      @if (cuenta.pagada_falta_entregar) {
                        <span
                          class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-500/20 border border-emerald-400/40 text-emerald-200 text-[10px] font-extrabold uppercase tracking-wider"
                          data-testid="badge-pagada-falta-entregar"
                        >
                          <lucide-icon name="check-circle-2" class="w-3 h-3 text-emerald-300" />
                          Pagada · Falta entregar
                        </span>
                      }
                    </div>
                  </button>
                }
              </div>
            }

            <!-- 3 Acciones sobre la cuenta seleccionada -->
            @if (selectedOrder(); as activeAccount) {
              <div class="pt-3 border-t border-white/10 space-y-2.5">
                <p class="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
                  Acciones sobre Orden #{{ activeAccount.numero_orden || activeAccount.id }}
                </p>
                <div class="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <button
                    type="button"
                    (click)="viewOrder.emit(activeAccount.id)"
                    class="h-11 px-3 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-zinc-100 text-xs font-bold flex items-center justify-center gap-2 cursor-pointer transition active:scale-95"
                  >
                    <lucide-icon name="eye" class="w-4 h-4 text-cyan-400" />
                    <span>Ver cuenta actual</span>
                  </button>

                  <button
                    type="button"
                    (click)="addProductsToOrder.emit(activeAccount.id)"
                    class="h-11 px-3 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/35 text-[#FFB300] text-xs font-extrabold flex items-center justify-center gap-2 cursor-pointer transition active:scale-95"
                  >
                    <lucide-icon name="plus-circle" class="w-4 h-4" />
                    <span>Agregar productos</span>
                  </button>

                  <button
                    type="button"
                    [disabled]="activeAccount.estado_pago === 'pagado' || activeAccount.estado_pago === 'reembolsado'"
                    (click)="requestBill.emit(activeAccount.id)"
                    class="h-11 px-3 rounded-xl text-xs font-extrabold flex items-center justify-center gap-2 transition active:scale-95"
                    [class]="activeAccount.estado_pago === 'pagado' || activeAccount.estado_pago === 'reembolsado'
                      ? 'bg-emerald-500/10 border border-emerald-500/20 text-emerald-300/70 cursor-not-allowed'
                      : 'bg-emerald-500 hover:bg-emerald-400 text-zinc-950 cursor-pointer'"
                  >
                    <lucide-icon name="credit-card" class="w-4 h-4" />
                    <span>{{ activeAccount.estado_pago === 'pagado' ? 'Cuenta pagada' : 'Pedir cuenta' }}</span>
                  </button>
                </div>
              </div>
            }
          </div>

          <!-- Footer: 4ta acción Abrir cuenta separada -->
          <div class="px-5 py-3.5 border-t border-white/10 bg-[#1C1C20] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <span class="text-[11px] text-zinc-400">
              ¿Mesa compartida o comensal adicional?
            </span>
            <button
              type="button"
              (click)="openSeparateAccount.emit(mesa)"
              class="h-10 px-4 rounded-xl bg-[#FFB300] hover:bg-[#FFB300]/90 text-zinc-950 font-black text-xs uppercase tracking-wider flex items-center justify-center gap-2 cursor-pointer transition active:scale-95 shrink-0"
            >
              <lucide-icon name="plus" class="w-4 h-4" />
              <span>Abrir cuenta separada</span>
            </button>
          </div>
        </div>
      </div>
    }
  `,
})
export class OccupiedTableModal {
  readonly table = input<MesaConCuentas | null>(null);

  readonly closeModal = output<void>();
  readonly viewOrder = output<number>();
  readonly addProductsToOrder = output<number>();
  readonly requestBill = output<number>();
  readonly openSeparateAccount = output<MesaConCuentas>();

  readonly selectedOrderId = signal<number | null>(null);

  readonly selectedOrder = computed<MesaOrdenActiva | null>(() => {
    const mesa = this.table();
    if (!mesa || mesa.cuentas_activas.length === 0) return null;
    const chosenId = this.selectedOrderId();
    return (
      mesa.cuentas_activas.find((c) => c.id === chosenId) ??
      mesa.cuentas_activas.find((c) => c.id === mesa.orden_actual_id) ??
      mesa.cuentas_activas[0]
    );
  });

  constructor() {
    effect(() => {
      const mesa = this.table();
      if (!mesa) {
        this.selectedOrderId.set(null);
        return;
      }
      const current = this.selectedOrderId();
      const stillExists = current !== null && mesa.cuentas_activas.some((c) => c.id === current);
      if (!stillExists) {
        const defaultId =
          mesa.orden_actual_id && mesa.cuentas_activas.some((c) => c.id === mesa.orden_actual_id)
            ? mesa.orden_actual_id
            : (mesa.cuentas_activas[0]?.id ?? null);
        this.selectedOrderId.set(defaultId);
      }
    });
  }

  selectOrder(orderId: number): void {
    this.selectedOrderId.set(orderId);
  }
}
