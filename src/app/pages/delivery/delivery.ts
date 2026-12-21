import {
  ChangeDetectionStrategy,
  Component,
  OnInit,
  PLATFORM_ID,
  computed,
  inject,
  signal,
} from '@angular/core';
import { CommonModule, DatePipe, isPlatformBrowser } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { LucideAngularModule } from 'lucide-angular';
import { AuthService } from '@auth/data-access/auth.services';
import { GrowthService } from '@core/services/growth.service';
import { ToastService } from '@core/services/toast.service';
import { formatDeliveryStateLabel } from '@core/models/growth.model';
import { CurrencyMxnPipe } from '@shared/pipes/currency-mxn.pipe';
import { Navbar } from '@shared/components/navbar/navbar';

type DeliveryFilter = 'activas' | 'por_asignar' | 'entregadas';

@Component({
  selector: 'app-delivery-page',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, LucideAngularModule, CurrencyMxnPipe, DatePipe, Navbar],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="min-h-screen bg-[var(--color-ops-bg)] text-[var(--color-ops-text)] pb-12">
      <app-navbar />

      <main class="max-w-7xl mx-auto px-3 sm:px-6 py-4 sm:py-6 space-y-4 sm:space-y-5">
        <!-- Header -->
        <header class="ops-surface rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div class="flex items-center gap-3 min-w-0">
            <div class="w-11 h-11 rounded-xl bg-amber-500/15 border border-amber-500/35 text-[#FFB300] flex items-center justify-center shrink-0">
              <lucide-icon name="bike" class="w-5 h-5"></lucide-icon>
            </div>
            <div class="min-w-0">
              <h1 class="text-xl sm:text-2xl font-bold text-white tracking-tight">
                {{ isDeliveryStaff() ? 'Mis Entregas a Domicilio' : 'Despacho y Reparto Delivery' }}
              </h1>
              <p class="text-xs sm:text-sm text-zinc-400 mt-0.5">
                {{
                  isDeliveryStaff()
                    ? 'Ruta asignada, enlaces GPS, cobro contra entrega y cierre en tiempo real.'
                    : 'Asigna repartidores activos y monitorea tiempos de despacho en vivo.'
                }}
              </p>
            </div>
          </div>

          <div class="flex items-center gap-2 flex-wrap">
            @if (isDeliveryStaff()) {
              <button
                type="button"
                (click)="pingLocation(null)"
                [disabled]="busy()"
                class="ops-btn-primary px-4 text-xs"
              >
                <lucide-icon name="navigation" class="w-4 h-4"></lucide-icon>
                <span>Reportar mi GPS</span>
              </button>
            }

            <button
              type="button"
              (click)="reload()"
              [disabled]="growth.loading()"
              class="ops-btn-secondary px-3.5 text-xs"
            >
              <lucide-icon
                name="refresh-cw"
                class="w-4 h-4 text-[#FFB300]"
                [class.animate-spin]="growth.loading()"
              ></lucide-icon>
              <span>Actualizar</span>
            </button>
          </div>
        </header>

        @if (growth.schemaPending()) {
          <div class="rounded-2xl bg-amber-500/10 border border-amber-500/35 p-4 flex items-start gap-3 text-xs text-amber-200">
            <lucide-icon name="shield-alert" class="w-5 h-5 text-amber-400 shrink-0 mt-0.5"></lucide-icon>
            <div>
              <p class="font-bold text-amber-300">Esquema Fase 5 pendiente de promoción remota</p>
              <p class="text-amber-200/80 mt-0.5">
                Aplica las migraciones F5-M1..M3 en producción para activar el despacho y rastreo de repartidores.
              </p>
            </div>
          </div>
        }

        <!-- KPI Strip -->
        <section class="grid grid-cols-2 sm:grid-cols-4 gap-2.5 sm:gap-3">
          <div class="ops-surface rounded-xl px-3.5 py-2.5">
            <span class="text-[11px] font-semibold text-zinc-400 uppercase tracking-wider block">En curso</span>
            <span class="text-lg font-bold text-[#FFB300] ops-tabular">{{ activeCount() }}</span>
          </div>
          <div class="ops-surface rounded-xl px-3.5 py-2.5">
            <span class="text-[11px] font-semibold text-zinc-400 uppercase tracking-wider block">Por asignar</span>
            <span class="text-lg font-bold text-amber-300 ops-tabular">{{ unassignedCount() }}</span>
          </div>
          <div class="ops-surface rounded-xl px-3.5 py-2.5">
            <span class="text-[11px] font-semibold text-zinc-400 uppercase tracking-wider block">En camino</span>
            <span class="text-lg font-bold text-sky-300 ops-tabular">{{ inTransitCount() }}</span>
          </div>
          <div class="ops-surface rounded-xl px-3.5 py-2.5">
            <span class="text-[11px] font-semibold text-zinc-400 uppercase tracking-wider block">Finalizadas</span>
            <span class="text-lg font-bold text-emerald-300 ops-tabular">{{ finishedCount() }}</span>
          </div>
        </section>

        <!-- Filtros rápidos -->
        <div class="flex items-center gap-2 overflow-x-auto scrollbar-hide pb-0.5">
          <button
            type="button"
            (click)="filterMode.set('activas')"
            class="min-h-[44px] px-4 rounded-xl text-xs font-bold border transition-colors cursor-pointer shrink-0 ops-tabular"
            [class]="filterMode() === 'activas' ? 'bg-[#FFB300] text-[#09090B] border-[#FFB300]' : 'bg-[#131316] text-zinc-300 border-white/10 hover:bg-[#1B1B20]'"
          >
            En curso ({{ activeCount() }})
          </button>
          @if (isPosStaff()) {
            <button
              type="button"
              (click)="filterMode.set('por_asignar')"
              class="min-h-[44px] px-4 rounded-xl text-xs font-bold border transition-colors cursor-pointer shrink-0 ops-tabular"
              [class]="filterMode() === 'por_asignar' ? 'bg-[#FFB300] text-[#09090B] border-[#FFB300]' : 'bg-[#131316] text-zinc-300 border-white/10 hover:bg-[#1B1B20]'"
            >
              Por asignar ({{ unassignedCount() }})
            </button>
          }
          <button
            type="button"
            (click)="filterMode.set('entregadas')"
            class="min-h-[44px] px-4 rounded-xl text-xs font-bold border transition-colors cursor-pointer shrink-0 ops-tabular"
            [class]="filterMode() === 'entregadas' ? 'bg-[#FFB300] text-[#09090B] border-[#FFB300]' : 'bg-[#131316] text-zinc-300 border-white/10 hover:bg-[#1B1B20]'"
          >
            Finalizadas ({{ finishedCount() }})
          </button>
        </div>

        <!-- Lista de órdenes Delivery -->
        @if (filteredOrders().length === 0) {
          <section class="ops-surface rounded-2xl p-10 text-center space-y-2">
            <lucide-icon name="truck" class="w-9 h-9 text-zinc-600 mx-auto"></lucide-icon>
            <p class="text-sm font-semibold text-zinc-200">No hay entregas en esta vista</p>
            <p class="text-xs text-zinc-400">
              Las órdenes a domicilio confirmadas aparecerán aquí automáticamente al actualizar.
            </p>
          </section>
        } @else {
          <section class="grid grid-cols-1 lg:grid-cols-2 gap-4">
            @for (order of filteredOrders(); track order.id) {
              <article class="ops-surface rounded-2xl p-4 sm:p-5 space-y-3.5 flex flex-col justify-between">
                <div class="space-y-3.5">
                  <div class="flex items-start justify-between gap-3">
                    <div class="min-w-0">
                      <div class="flex items-center gap-2 flex-wrap">
                        <span class="text-base font-bold text-white ops-tabular">
                          Orden #{{ order.numero_orden || order.id }}
                        </span>
                        <span
                          class="px-2.5 py-0.5 rounded-full text-[11px] font-bold border"
                          [class]="stateBadgeClass(order.estado_entrega)"
                        >
                          {{ formatState(order.estado_entrega) }}
                        </span>
                        <span
                          class="px-2 py-0.5 rounded-full text-[10px] font-bold border uppercase"
                          [class]="order.estado_pago === 'pagado' ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' : 'bg-amber-500/15 text-amber-300 border-amber-500/30'"
                        >
                          {{ order.estado_pago === 'pagado' ? 'Pagado' : 'Cobrar al entregar' }}
                        </span>
                        <span class="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-white/6 border border-white/10 text-zinc-300 uppercase">
                          {{ order.estado_pedido }}
                        </span>
                      </div>
                      <p class="text-xs text-zinc-400 mt-1 ops-tabular">
                        {{ order.fecha_creacion | date:'dd/MM HH:mm' }}
                        @if (courierName(order.repartidor_id); as repName) {
                          · Repartidor: <strong class="text-zinc-200">{{ repName }}</strong>
                        }
                      </p>
                    </div>

                    <div class="text-right shrink-0">
                      <p class="text-[11px] text-zinc-400">Total</p>
                      <p class="text-xl font-bold text-[#FFB300] ops-tabular">{{ order.total | currencyMxn }}</p>
                    </div>
                  </div>

                  <!-- Desglose financiero completo -->
                  <div class="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] ops-tabular bg-[#0B0B0D] border border-white/8 rounded-xl p-2.5">
                    <div>
                      <span class="text-zinc-500 block">Subtotal</span>
                      <span class="font-semibold text-zinc-200">{{ order.subtotal | currencyMxn }}</span>
                    </div>
                    <div>
                      <span class="text-zinc-500 block">Envío</span>
                      <span class="font-semibold text-zinc-200">{{ order.costo_envio | currencyMxn }}</span>
                    </div>
                    @if (order.total_descuentos > 0) {
                      <div>
                        <span class="text-zinc-500 block">Descuento</span>
                        <span class="font-semibold text-emerald-400">-{{ order.total_descuentos | currencyMxn }}</span>
                      </div>
                    }
                    @if (order.propina > 0) {
                      <div>
                        <span class="text-zinc-500 block">Propina</span>
                        <span class="font-semibold text-[#FFB300]">+{{ order.propina | currencyMxn }}</span>
                      </div>
                    }
                  </div>

                  <!-- Dirección, cliente y mapas -->
                  <div class="rounded-xl bg-[#0B0B0D] border border-white/10 p-3.5 space-y-2.5 text-xs">
                    @if (order.cliente?.nombre || order.cliente?.telefono) {
                      <div class="flex items-center justify-between gap-2 flex-wrap text-zinc-200">
                        <span class="font-semibold text-sm">{{ order.cliente?.nombre || 'Cliente' }}</span>
                        @if (order.cliente?.telefono) {
                          <a
                            [href]="'tel:' + order.cliente?.telefono"
                            class="min-h-[36px] px-2.5 rounded-lg bg-[#FFB300]/12 border border-[#FFB300]/30 text-[#FFB300] font-semibold flex items-center gap-1.5 ops-tabular"
                          >
                            <lucide-icon name="phone" class="w-3.5 h-3.5"></lucide-icon>
                            <span>{{ order.cliente?.telefono }}</span>
                          </a>
                        }
                      </div>
                    }

                    <div class="flex items-start gap-2 text-zinc-200">
                      <lucide-icon name="map-pin" class="w-4 h-4 text-[#FFB300] shrink-0 mt-0.5"></lucide-icon>
                      <span class="leading-snug">{{ order.direccion_entrega || 'Dirección sin especificar' }}</span>
                    </div>

                    @if (order.referencias) {
                      <p class="text-zinc-400 pl-6">
                        <strong class="text-zinc-300">Referencias:</strong> {{ order.referencias }}
                      </p>
                    }
                    @if (order.instrucciones_entrega) {
                      <p class="text-amber-200/90 pl-6">
                        <strong class="text-amber-300">Instrucciones:</strong> {{ order.instrucciones_entrega }}
                      </p>
                    }

                    @if (order.latitude !== null && order.longitude !== null) {
                      <div class="pl-6 pt-0.5">
                        <a
                          [href]="mapsUrl(order.latitude, order.longitude)"
                          target="_blank"
                          rel="noopener noreferrer"
                          class="min-h-[38px] px-3 rounded-lg bg-[#1B1B20] border border-white/12 inline-flex items-center gap-1.5 text-[#FFB300] hover:border-[#FFB300]/50 font-semibold"
                        >
                          <lucide-icon name="external-link" class="w-3.5 h-3.5"></lucide-icon>
                          <span>Abrir coordenadas en Maps</span>
                        </a>
                      </div>
                    } @else if (order.direccion_entrega) {
                      <div class="pl-6 pt-0.5">
                        <a
                          [href]="mapsAddressUrl(order.direccion_entrega)"
                          target="_blank"
                          rel="noopener noreferrer"
                          class="min-h-[38px] px-3 rounded-lg bg-[#1B1B20] border border-white/12 inline-flex items-center gap-1.5 text-zinc-200 hover:border-white/25 font-semibold"
                        >
                          <lucide-icon name="external-link" class="w-3.5 h-3.5 text-[#FFB300]"></lucide-icon>
                          <span>Buscar dirección en Maps</span>
                        </a>
                      </div>
                    }
                  </div>

                  <!-- Tiempos de reparto -->
                  @if (order.hora_asignacion_reparto || order.hora_salida_reparto || order.hora_entrega_real) {
                    <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-zinc-400 ops-tabular px-1">
                      @if (order.hora_asignacion_reparto) {
                        <span>Asignado: <strong class="text-zinc-200">{{ order.hora_asignacion_reparto | date:'HH:mm' }}</strong></span>
                      }
                      @if (order.hora_salida_reparto) {
                        <span>Salió: <strong class="text-sky-300">{{ order.hora_salida_reparto | date:'HH:mm' }}</strong></span>
                      }
                      @if (order.hora_entrega_real) {
                        <span>Entregado: <strong class="text-emerald-300">{{ order.hora_entrega_real | date:'HH:mm' }}</strong></span>
                      }
                    </div>
                  }

                  @if (order.motivo_fallo_entrega) {
                    <p class="text-xs text-red-300 bg-red-500/12 border border-red-500/35 rounded-xl px-3 py-2">
                      Incidencia: {{ order.motivo_fallo_entrega }}
                    </p>
                  }
                </div>

                <div class="space-y-2.5 pt-1">
                  <!-- Controles POS para asignar repartidor -->
                  @if (isPosStaff() && order.estado_entrega !== 'entregado') {
                    <div class="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 pt-2 border-t border-white/8">
                      <select
                        [ngModel]="selectedCourierByOrder()[order.id] ?? order.repartidor_id ?? ''"
                        (ngModelChange)="setCourierSelection(order.id, $event)"
                        class="flex-1 min-h-[44px] bg-[#0B0B0D] border border-white/14 rounded-xl px-3 text-base sm:text-xs text-zinc-100 focus:outline-none focus:border-[#FFB300]"
                      >
                        <option value="">Selecciona repartidor activo...</option>
                        @for (rep of growth.couriers(); track rep.usuario_id) {
                          <option [value]="rep.usuario_id">
                            {{ rep.nombre_completo }} ({{ rep.entregas_activas }} activas)
                          </option>
                        }
                      </select>
                      <div class="flex items-center gap-2">
                        <button
                          type="button"
                          (click)="assignCourier(order.id)"
                          [disabled]="busy() || !(selectedCourierByOrder()[order.id] ?? order.repartidor_id)"
                          class="ops-btn-primary flex-1 sm:flex-initial px-4 text-xs"
                        >
                          {{ order.repartidor_id ? 'Reasignar' : 'Asignar' }}
                        </button>
                        <a
                          [routerLink]="['/orders', order.id]"
                          class="ops-btn-secondary px-3.5 text-xs"
                        >
                          Ver detalle
                        </a>
                      </div>
                    </div>
                  }

                  <!-- Controles Repartidor / POS para avanzar entrega -->
                  @if ((isDeliveryStaff() || isPosStaff()) && (order.estado_entrega === 'asignado' || order.estado_entrega === 'en_camino')) {
                    <div class="space-y-2.5 pt-2 border-t border-white/8">
                      <div class="flex flex-wrap items-center gap-2">
                        @if (order.estado_entrega === 'asignado') {
                          <button
                            type="button"
                            (click)="changeDeliveryState(order.id, 'en_camino')"
                            [disabled]="busy()"
                            class="min-h-[46px] flex-1 px-3.5 rounded-xl bg-sky-500 hover:bg-sky-400 text-[#09090B] text-xs font-bold transition-colors cursor-pointer flex items-center justify-center gap-1.5 disabled:opacity-50"
                          >
                            <lucide-icon name="send" class="w-4 h-4"></lucide-icon>
                            <span>Salir a entregar</span>
                          </button>
                        }
                        <button
                          type="button"
                          (click)="changeDeliveryState(order.id, 'entregado')"
                          [disabled]="busy()"
                          class="min-h-[46px] flex-1 px-3.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#09090B] text-xs font-bold transition-colors cursor-pointer flex items-center justify-center gap-1.5 disabled:opacity-50"
                        >
                          <lucide-icon name="check-circle" class="w-4 h-4"></lucide-icon>
                          <span>Confirmar entrega</span>
                        </button>
                        <button
                          type="button"
                          (click)="toggleFailPrompt(order.id)"
                          [disabled]="busy()"
                          class="min-h-[46px] px-3.5 rounded-xl bg-red-500/15 hover:bg-red-500/25 border border-red-500/35 text-red-300 text-xs font-bold transition-colors cursor-pointer flex items-center gap-1.5 disabled:opacity-50"
                        >
                          <lucide-icon name="ban" class="w-4 h-4"></lucide-icon>
                          <span>Fallo</span>
                        </button>
                        @if (isDeliveryStaff()) {
                          <button
                            type="button"
                            (click)="pingLocation(order.id)"
                            [disabled]="busy()"
                            class="ops-btn-secondary px-3.5 text-xs"
                          >
                            <lucide-icon name="navigation" class="w-4 h-4 text-[#FFB300]"></lucide-icon>
                            <span>GPS</span>
                          </button>
                        }
                      </div>

                      @if (failingOrderId() === order.id) {
                        <div class="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 pt-1">
                          <input
                            type="text"
                            [ngModel]="failReason()"
                            (ngModelChange)="failReason.set($event)"
                            placeholder="Motivo del fallo (ej. cliente no respondió)..."
                            class="flex-1 min-h-[44px] bg-[#0B0B0D] border border-red-500/40 rounded-xl px-3 text-base sm:text-xs text-zinc-100 focus:outline-none"
                          />
                          <button
                            type="button"
                            (click)="confirmFail(order.id)"
                            [disabled]="busy() || failReason().trim().length < 3"
                            class="ops-btn-danger px-4 text-xs"
                          >
                            Guardar fallo
                          </button>
                        </div>
                      }
                    </div>
                  }
                </div>
              </article>
            }
          </section>
        }
      </main>
    </div>
  `,
})
export class DeliveryPage implements OnInit {
  private readonly auth = inject(AuthService);
  readonly growth = inject(GrowthService);
  private readonly toast = inject(ToastService);
  private readonly platformId = inject(PLATFORM_ID);

  readonly isPosStaff = this.auth.isPosStaff;
  readonly isDeliveryStaff = this.auth.isDeliveryStaff;

  readonly filterMode = signal<DeliveryFilter>('activas');
  readonly busy = signal(false);
  readonly selectedCourierByOrder = signal<Record<number, string | undefined>>({});
  readonly failingOrderId = signal<number | null>(null);
  readonly failReason = signal('');

  readonly activeCount = computed(
    () =>
      this.growth
        .deliveryOrders()
        .filter((o) => ['pendiente_asignacion', 'asignado', 'en_camino'].includes(o.estado_entrega)).length
  );

  readonly unassignedCount = computed(
    () => this.growth.deliveryOrders().filter((o) => o.estado_entrega === 'pendiente_asignacion').length
  );

  readonly inTransitCount = computed(
    () => this.growth.deliveryOrders().filter((o) => o.estado_entrega === 'en_camino').length
  );

  readonly finishedCount = computed(
    () =>
      this.growth
        .deliveryOrders()
        .filter((o) => o.estado_entrega === 'entregado' || o.estado_entrega === 'fallido').length
  );

  readonly filteredOrders = computed(() => {
    const mode = this.filterMode();
    const list = this.growth.deliveryOrders();
    if (mode === 'por_asignar') {
      return list.filter((o) => o.estado_entrega === 'pendiente_asignacion');
    }
    if (mode === 'entregadas') {
      return list.filter((o) => o.estado_entrega === 'entregado' || o.estado_entrega === 'fallido');
    }
    return list.filter((o) => ['pendiente_asignacion', 'asignado', 'en_camino'].includes(o.estado_entrega));
  });

  ngOnInit(): void {
    if (isPlatformBrowser(this.platformId)) {
      void this.reload();
    }
  }

  async reload(): Promise<void> {
    await this.growth.loadDeliveryBoard(this.isPosStaff());
  }

  setCourierSelection(orderId: number, courierId: string): void {
    this.selectedCourierByOrder.update((prev) => ({ ...prev, [orderId]: courierId }));
  }

  async assignCourier(orderId: number): Promise<void> {
    const current = this.growth.deliveryOrders().find((o) => o.id === orderId);
    const courierId = this.selectedCourierByOrder()[orderId] ?? current?.repartidor_id;
    if (!courierId) return;

    this.busy.set(true);
    try {
      const { data, error } = await this.growth.assignCourier(orderId, courierId, this.isPosStaff());
      if (error || data?.status !== 'success') {
        this.toast.show(data?.message ?? 'No se pudo asignar el repartidor.', 'error');
        return;
      }
      this.toast.show('Repartidor asignado correctamente.', 'success');
    } finally {
      this.busy.set(false);
    }
  }

  async changeDeliveryState(orderId: number, state: 'en_camino' | 'entregado'): Promise<void> {
    this.busy.set(true);
    try {
      const { data, error } = await this.growth.updateDeliveryState(orderId, state, null, this.isPosStaff());
      if (error || data?.status !== 'success') {
        this.toast.show(data?.message ?? 'No se pudo actualizar la entrega.', 'error');
        return;
      }
      this.toast.show(
        state === 'en_camino' ? 'Orden marcada En Camino.' : 'Entrega confirmada.',
        'success'
      );
    } finally {
      this.busy.set(false);
    }
  }

  toggleFailPrompt(orderId: number): void {
    if (this.failingOrderId() === orderId) {
      this.failingOrderId.set(null);
      this.failReason.set('');
    } else {
      this.failingOrderId.set(orderId);
      this.failReason.set('');
    }
  }

  async confirmFail(orderId: number): Promise<void> {
    const reason = this.failReason().trim();
    if (reason.length < 3) return;
    this.busy.set(true);
    try {
      const { data, error } = await this.growth.updateDeliveryState(orderId, 'fallido', reason, this.isPosStaff());
      if (error || data?.status !== 'success') {
        this.toast.show(data?.message ?? 'No se pudo registrar el fallo.', 'error');
        return;
      }
      this.failingOrderId.set(null);
      this.failReason.set('');
      this.toast.show('Fallo de entrega registrado.', 'success');
    } finally {
      this.busy.set(false);
    }
  }

  async pingLocation(orderId: number | null): Promise<void> {
    this.busy.set(true);
    try {
      const res = await this.growth.reportCourierGps(orderId);
      this.toast.show(res.message, res.ok ? 'success' : 'error');
    } finally {
      this.busy.set(false);
    }
  }

  formatState(state: string): string {
    return formatDeliveryStateLabel(state);
  }

  stateBadgeClass(state: string): string {
    switch (state) {
      case 'pendiente_asignacion':
        return 'bg-amber-500/15 text-amber-300 border-amber-500/30';
      case 'asignado':
        return 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30';
      case 'en_camino':
        return 'bg-sky-500/15 text-sky-300 border-sky-500/30';
      case 'entregado':
        return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30';
      case 'fallido':
        return 'bg-red-500/15 text-red-300 border-red-500/30';
      default:
        return 'bg-zinc-800 text-zinc-400 border-zinc-700';
    }
  }

  courierName(repartidorId: string | null): string | null {
    if (!repartidorId) return null;
    const match = this.growth.couriers().find((c) => c.usuario_id === repartidorId);
    return match?.nombre_completo ?? 'Repartidor asignado';
  }

  mapsUrl(lat: number, lng: number): string {
    return `https://www.google.com/maps?q=${lat},${lng}`;
  }

  mapsAddressUrl(address: string): string {
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`;
  }
}
