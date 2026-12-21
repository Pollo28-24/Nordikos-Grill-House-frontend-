import {
  ChangeDetectionStrategy,
  Component,
  OnDestroy,
  OnInit,
  computed,
  inject,
} from '@angular/core';
import { CommonModule, DatePipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { LucideAngularModule } from 'lucide-angular';
import { Navbar } from '@shared/components/navbar/navbar';
import { KdsService } from '@core/services/kds.service';
import { ToastService } from '@core/services/toast.service';
import { AuthService } from '@auth/data-access/auth.services';
import {
  KdsCardGroup,
  KdsEstadoCocina,
  KdsQueueItem,
  KdsSlaStatus,
} from '@core/models/kds.model';

@Component({
  selector: 'app-kds-board',
  standalone: true,
  imports: [CommonModule, DatePipe, RouterLink, LucideAngularModule, Navbar],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-navbar />

    <div class="min-h-screen bg-[var(--color-ops-bg)] text-[var(--color-ops-text)] pb-12">
      <main class="max-w-7xl mx-auto px-3 sm:px-6 py-4 sm:py-5 space-y-4 sm:space-y-5">
        <!-- Header KDS -->
        <section class="ops-surface rounded-2xl p-4 sm:p-5 flex flex-col xl:flex-row xl:items-center justify-between gap-4">
          <div class="flex items-center gap-3 min-w-0">
            <div class="w-11 h-11 rounded-xl bg-amber-500/15 border border-amber-500/35 flex items-center justify-center shrink-0">
              <lucide-icon name="chef-hat" class="w-6 h-6 text-[#FFB300]" />
            </div>
            <div class="min-w-0">
              <div class="flex items-center gap-2 flex-wrap">
                <h1 class="text-xl sm:text-2xl font-bold tracking-tight text-white">
                  Pantalla de Cocina (KDS)
                </h1>
                <span class="px-2.5 py-0.5 rounded-full bg-amber-500/15 border border-amber-500/30 text-[#FFB300] text-xs font-bold ops-tabular">
                  {{ activeItemsCount() }} en cocina
                </span>
                <span class="px-2.5 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-xs font-bold ops-tabular">
                  {{ readyItemsCount() }} listos
                </span>
              </div>
              <p class="text-xs sm:text-sm text-zinc-400 mt-0.5">
                Cola en vivo por estación, rondas, servicio y control de tiempos SLA.
              </p>
            </div>
          </div>

          <div class="flex flex-wrap items-center gap-2">
            <button
              type="button"
              (click)="kdsService.toggleSound()"
              data-testid="kds-sound-toggle"
              class="min-h-[44px] px-3 rounded-xl border text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors"
              [class]="soundEnabled()
                ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-200'
                : 'bg-[#1B1B20] border-white/12 text-zinc-400 hover:text-white'"
            >
              <lucide-icon [name]="soundEnabled() ? 'volume-2' : 'volume-x'" class="w-4 h-4" />
              <span>{{ soundEnabled() ? 'Sonido ON' : 'Silencio' }}</span>
            </button>

            <button
              type="button"
              (click)="toggleIncludeServed()"
              data-testid="kds-served-toggle"
              class="min-h-[44px] px-3 rounded-xl border text-xs font-bold cursor-pointer transition-colors"
              [class]="includeServed()
                ? 'bg-zinc-200 border-zinc-200 text-[#09090B]'
                : 'bg-[#1B1B20] border-white/12 text-zinc-200 hover:bg-[#222228]'"
            >
              {{ includeServed() ? 'Ocultar servidos' : 'Ver servidos (2h)' }}
            </button>

            <a
              routerLink="/inventory"
              data-testid="kds-waste-link"
              class="ops-btn-secondary px-3 text-xs"
            >
              <lucide-icon name="alert-triangle" class="w-4 h-4 text-amber-400" />
              <span>Merma</span>
            </a>

            <a
              routerLink="/print-station"
              data-testid="kds-print-station-link"
              class="ops-btn-secondary px-3 text-xs"
            >
              <lucide-icon name="printer" class="w-4 h-4 text-[#FFB300]" />
              <span>Impresora</span>
            </a>

            <button
              type="button"
              (click)="refresh()"
              [disabled]="loading() || refreshing()"
              data-testid="kds-refresh-btn"
              class="ops-btn-secondary px-3.5 text-xs"
            >
              <lucide-icon
                name="refresh-cw"
                class="w-4 h-4 text-[#FFB300]"
                [class.animate-spin]="refreshing()"
              />
              <span>Actualizar</span>
            </button>
          </div>
        </section>

        <!-- Pestañas por estación (scroll horizontal limpio en móvil) -->
        <section class="ops-surface rounded-2xl p-2 flex items-center gap-2 overflow-x-auto scrollbar-hide">
          <button
            type="button"
            (click)="selectStation(null)"
            data-testid="kds-station-tab-all"
            class="min-h-[44px] px-4 rounded-xl text-xs sm:text-sm font-bold border transition-colors cursor-pointer shrink-0 whitespace-nowrap"
            [class]="selectedStationCode() === null
              ? 'bg-[#FFB300] border-[#FFB300] text-[#09090B]'
              : 'bg-[#1B1B20] border-white/10 text-zinc-300 hover:text-white'"
          >
            Todas las estaciones
          </button>

          @for (st of stations(); track st.id) {
            <button
              type="button"
              (click)="selectStation(st.codigo)"
              [attr.data-testid]="'kds-station-tab-' + st.codigo"
              class="min-h-[44px] px-4 rounded-xl text-xs sm:text-sm font-bold border transition-colors cursor-pointer flex items-center gap-2 shrink-0 whitespace-nowrap"
              [class]="selectedStationCode() === st.codigo
                ? 'bg-[#FFB300] border-[#FFB300] text-[#09090B]'
                : 'bg-[#1B1B20] border-white/10 text-zinc-300 hover:text-white'"
            >
              <span
                class="w-2.5 h-2.5 rounded-full shrink-0"
                [style.background-color]="st.color_hex"
              ></span>
              <span>{{ st.nombre }}</span>
            </button>
          }
        </section>

        @if (error()) {
          <div class="p-4 rounded-2xl bg-red-500/12 border border-red-500/35 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div class="flex items-center gap-2.5 text-sm text-red-200 font-medium">
              <lucide-icon name="alert-circle" class="w-5 h-5 text-red-400 shrink-0" />
              <span>{{ error() }}</span>
            </div>
            <button
              type="button"
              (click)="refresh()"
              class="min-h-[44px] px-4 rounded-xl bg-red-500/20 hover:bg-red-500/30 border border-red-500/35 text-red-100 text-xs font-bold cursor-pointer shrink-0"
            >
              Reintentar
            </button>
          </div>
        }

        @if (loading()) {
          <div class="py-20 flex flex-col items-center justify-center gap-3">
            <lucide-icon name="loader-2" class="w-10 h-10 text-[#FFB300] animate-spin" />
            <p class="text-sm text-zinc-400 font-medium">Cargando comandas en cocina...</p>
          </div>
        } @else if (cards().length === 0) {
          <div class="py-16 text-center rounded-2xl ops-surface px-4">
            <lucide-icon name="check-circle-2" class="w-12 h-12 text-emerald-400 mx-auto mb-3" />
            <p class="text-lg font-bold text-white">Sin comandas pendientes</p>
            <p class="text-xs text-zinc-400 mt-1">
              Las nuevas rondas aparecerán automáticamente aquí en tiempo real.
            </p>
          </div>
        } @else {
          <!-- Grilla de Tarjetas KDS -->
          <section class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            @for (card of cards(); track card.key) {
              <article
                class="rounded-2xl border bg-[#131316] flex flex-col justify-between overflow-hidden"
                [ngClass]="cardBorderClasses(card)"
                [attr.data-testid]="'kds-card-' + card.order_id + '-' + card.ronda + '-' + card.estacion_codigo"
              >
                <div>
                  <!-- Card Header -->
                  <div class="px-4 py-3 border-b border-white/10 bg-[#1B1B20] flex items-start justify-between gap-2">
                    <div class="space-y-1.5 min-w-0">
                      <div class="flex items-center gap-2 flex-wrap">
                        <span class="text-xl font-bold text-white tracking-tight ops-tabular">
                          {{ card.numero_orden ? 'Orden #' + card.numero_orden : 'Orden #' + card.order_id }}
                        </span>
                        <span
                          class="px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider text-white"
                          [style.background-color]="card.estacion_color"
                        >
                          {{ card.estacion_nombre }}
                        </span>
                        @if (card.tipo_servicio_nombre) {
                          <span
                            class="px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider border"
                            [class]="serviceBadgeClasses(card.tipo_servicio_nombre)"
                          >
                            {{ card.tipo_servicio_nombre }}
                          </span>
                        }
                        @if (card.adicional) {
                          <span
                            class="px-2 py-0.5 rounded-md bg-orange-500/20 border border-orange-400/50 text-orange-300 text-[10px] font-bold uppercase tracking-wider ops-tabular"
                            data-testid="kds-round-badge"
                          >
                            ADICIONAL · RONDA {{ card.ronda }}
                          </span>
                        } @else {
                          <span class="px-2 py-0.5 rounded-md bg-white/8 border border-white/12 text-zinc-300 text-[10px] font-bold uppercase tracking-wider ops-tabular">
                            Ronda {{ card.ronda }}
                          </span>
                        }
                      </div>

                      <p class="text-xs font-semibold text-zinc-300 truncate ops-tabular">
                        {{ card.mesa_etiqueta }} · {{ card.fecha_creacion | date:'HH:mm' }}
                      </p>
                    </div>

                    <!-- Badge SLA -->
                    <div
                      class="px-2.5 py-1 rounded-xl border text-xs font-bold ops-tabular shrink-0 flex items-center gap-1"
                      [ngClass]="slaBadgeClasses(card.slaStatus)"
                      data-testid="kds-sla-badge"
                    >
                      <lucide-icon name="clock" class="w-3.5 h-3.5" />
                      <span>{{ card.elapsedMinutes }} min</span>
                      @if (card.slaMinutes) {
                        <span class="opacity-70">/ {{ card.slaMinutes }}m</span>
                      }
                    </div>
                  </div>

                  @if (card.nota_general) {
                    <div class="mx-4 mt-3 px-3 py-2 rounded-xl bg-amber-500/12 border border-amber-500/30 text-xs text-amber-200 font-semibold">
                      Nota orden: "{{ card.nota_general }}"
                    </div>
                  }

                  <!-- Items de la tarjeta -->
                  <div class="p-3.5 sm:p-4 space-y-2.5">
                    @for (item of card.items; track item.item_id) {
                      <div
                        class="rounded-xl border p-3 space-y-2.5 transition-colors"
                        [ngClass]="itemRowClasses(item.estado_cocina)"
                        [attr.data-testid]="'kds-item-' + item.item_id"
                      >
                        <div class="flex items-start justify-between gap-2">
                          <div class="min-w-0 space-y-1">
                            <p class="text-base font-bold text-white leading-snug ops-tabular">
                              {{ item.cantidad }}x {{ item.nombre_producto }}
                            </p>

                            @if (item.modificadores.length > 0) {
                              <div class="flex flex-wrap gap-1">
                                @for (mod of item.modificadores; track $index) {
                                  <span class="px-2 py-0.5 rounded bg-white/10 text-[11px] font-semibold text-zinc-200">
                                    + {{ mod.cantidad > 1 ? mod.cantidad + 'x ' : '' }}{{ mod.nombre }}
                                  </span>
                                }
                              </div>
                            }

                            @if (item.nota) {
                              <p class="text-xs text-amber-300 font-semibold italic">
                                "{{ item.nota }}"
                              </p>
                            }

                            @if (item.tiempo_preparacion_min || item.iniciado_en || item.listo_en || item.servido_en) {
                              <div class="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-zinc-400 ops-tabular pt-0.5">
                                @if (item.tiempo_preparacion_min) {
                                  <span>Est. {{ item.tiempo_preparacion_min }}m</span>
                                }
                                @if (item.iniciado_en) {
                                  <span>Inic. {{ item.iniciado_en | date:'HH:mm' }}</span>
                                }
                                @if (item.listo_en) {
                                  <span class="text-emerald-300">Listo {{ item.listo_en | date:'HH:mm' }}</span>
                                }
                                @if (item.servido_en) {
                                  <span>Serv. {{ item.servido_en | date:'HH:mm' }}</span>
                                }
                              </div>
                            }
                          </div>

                          <span
                            class="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider shrink-0 border"
                            [ngClass]="itemStatusBadgeClasses(item.estado_cocina)"
                          >
                            {{ statusLabel(item.estado_cocina) }}
                          </span>
                        </div>

                        <!-- Botones táctiles >= 44px por ítem -->
                        <div class="flex flex-wrap items-center gap-2 pt-1">
                          @if (item.estado_cocina === 'pendiente') {
                            <button
                              type="button"
                              (click)="onAdvanceItem(item, 'en_preparacion')"
                              [disabled]="isBusy('item:' + item.item_id)"
                              [attr.data-testid]="'kds-start-item-' + item.item_id"
                              class="ops-btn-primary flex-1 px-3.5 text-xs"
                            >
                              Iniciar
                            </button>
                            <button
                              type="button"
                              (click)="onAdvanceItem(item, 'listo')"
                              [disabled]="isBusy('item:' + item.item_id)"
                              [attr.data-testid]="'kds-ready-item-' + item.item_id"
                              class="min-h-[44px] flex-1 px-3.5 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/40 text-emerald-200 text-xs font-bold cursor-pointer transition-colors disabled:opacity-50"
                            >
                              Listo directo
                            </button>
                          } @else if (item.estado_cocina === 'en_preparacion') {
                            <button
                              type="button"
                              (click)="onAdvanceItem(item, 'listo')"
                              [disabled]="isBusy('item:' + item.item_id)"
                              [attr.data-testid]="'kds-ready-item-' + item.item_id"
                              class="min-h-[44px] flex-1 px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#09090B] text-xs font-bold cursor-pointer transition-colors disabled:opacity-50"
                            >
                              Marcar Listo
                            </button>
                            @if (canRollback()) {
                              <button
                                type="button"
                                (click)="onAdvanceItem(item, 'pendiente', 'Corrección en cocina')"
                                [disabled]="isBusy('item:' + item.item_id)"
                                [attr.data-testid]="'kds-rollback-item-' + item.item_id"
                                class="ops-btn-secondary px-3 text-xs"
                              >
                                <lucide-icon name="undo-2" class="w-3.5 h-3.5" />
                                <span>Devolver</span>
                              </button>
                            }
                          } @else if (item.estado_cocina === 'listo') {
                            <button
                              type="button"
                              (click)="onAdvanceItem(item, 'servido')"
                              [disabled]="isBusy('item:' + item.item_id)"
                              [attr.data-testid]="'kds-serve-item-' + item.item_id"
                              class="min-h-[44px] flex-1 px-4 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-[#09090B] text-xs font-bold cursor-pointer transition-colors disabled:opacity-50"
                            >
                              Servido
                            </button>
                            @if (canRollback()) {
                              <button
                                type="button"
                                (click)="onAdvanceItem(item, 'en_preparacion', 'Revisión en cocina')"
                                [disabled]="isBusy('item:' + item.item_id)"
                                [attr.data-testid]="'kds-rollback-item-' + item.item_id"
                                class="ops-btn-secondary px-3 text-xs"
                              >
                                <lucide-icon name="undo-2" class="w-3.5 h-3.5" />
                                <span>Devolver</span>
                              </button>
                            }
                          }
                        </div>
                      </div>
                    }
                  </div>
                </div>

                <!-- Batch Footer -->
                @if (!card.allServed) {
                  <div class="px-4 py-3 border-t border-white/10 bg-[#0B0B0D]/70 flex flex-wrap items-center justify-end gap-2">
                    @if (card.hasPending) {
                      <button
                        type="button"
                        (click)="onAdvanceCard(card, 'en_preparacion')"
                        [disabled]="isBusy('card:' + card.key)"
                        class="min-h-[44px] px-3.5 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-200 text-xs font-bold cursor-pointer disabled:opacity-50"
                      >
                        Iniciar tanda
                      </button>
                    }
                    @if (card.hasPending || card.hasInPrep) {
                      <button
                        type="button"
                        (click)="onAdvanceCard(card, 'listo')"
                        [disabled]="isBusy('card:' + card.key)"
                        [attr.data-testid]="'kds-batch-ready-' + card.order_id"
                        class="min-h-[44px] flex-1 sm:flex-initial px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#09090B] text-xs font-bold cursor-pointer disabled:opacity-50"
                      >
                        Marcar ronda lista
                      </button>
                    } @else if (card.allReady) {
                      <button
                        type="button"
                        (click)="onAdvanceCard(card, 'servido')"
                        [disabled]="isBusy('card:' + card.key)"
                        class="min-h-[44px] flex-1 sm:flex-initial px-4 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-[#09090B] text-xs font-bold cursor-pointer disabled:opacity-50"
                      >
                        Marcar ronda servida
                      </button>
                    }
                  </div>
                }
              </article>
            }
          </section>
        }
      </main>
    </div>
  `,
})
export class KdsBoardPage implements OnInit, OnDestroy {
  readonly kdsService = inject(KdsService);
  private readonly toastService = inject(ToastService);
  private readonly authService = inject(AuthService);

  readonly cards = this.kdsService.groupedCards;
  readonly stations = this.kdsService.stations;
  readonly selectedStationCode = this.kdsService.selectedStationCode;
  readonly includeServed = this.kdsService.includeServed;
  readonly soundEnabled = this.kdsService.soundEnabled;
  readonly loading = this.kdsService.loading;
  readonly refreshing = this.kdsService.refreshing;
  readonly error = this.kdsService.error;
  readonly activeItemsCount = this.kdsService.activeItemsCount;
  readonly readyItemsCount = this.kdsService.readyItemsCount;

  readonly canRollback = computed(() =>
    this.authService.hasRole(['cocinero', 'gerente', 'admin'])
  );

  ngOnInit(): void {
    void this.kdsService.loadBoard();
    this.kdsService.subscribeRealtime();
  }

  ngOnDestroy(): void {
    this.kdsService.unsubscribeRealtime();
  }

  refresh(): void {
    void this.kdsService.loadBoard();
  }

  selectStation(codigo: string | null): void {
    this.kdsService.setStationFilter(codigo);
  }

  toggleIncludeServed(): void {
    this.kdsService.setIncludeServed(!this.includeServed());
  }

  isBusy(key: string): boolean {
    return Boolean(this.kdsService.busyKeys()[key]);
  }

  async onAdvanceItem(
    item: KdsQueueItem,
    nuevoEstado: KdsEstadoCocina,
    motivo: string | null = null
  ): Promise<void> {
    const res = await this.kdsService.advanceItem(item, nuevoEstado, motivo);
    if (!res.success) {
      this.toastService.show(res.error || 'No se pudo actualizar el platillo.', 'error');
      return;
    }
    if (nuevoEstado === 'listo' && res.orden_completa_lista) {
      const label = item.numero_orden ? `#${item.numero_orden}` : `#${item.order_id}`;
      this.toastService.show(`Orden ${label} 100% lista para servir.`, 'success');
    }
  }

  async onAdvanceCard(card: KdsCardGroup, nuevoEstado: KdsEstadoCocina): Promise<void> {
    const res = await this.kdsService.advanceCard(card, nuevoEstado);
    if (!res.success) {
      this.toastService.show(res.error || 'No se pudo actualizar la tanda.', 'error');
      return;
    }
    if (nuevoEstado === 'listo' && res.orden_completa_lista) {
      const label = card.numero_orden ? `#${card.numero_orden}` : `#${card.order_id}`;
      this.toastService.show(`Orden ${label} 100% lista para servir.`, 'success');
    }
  }

  statusLabel(estado: KdsEstadoCocina): string {
    switch (estado) {
      case 'pendiente':
        return 'Pendiente';
      case 'en_preparacion':
        return 'En prep.';
      case 'listo':
        return 'Listo';
      case 'servido':
        return 'Servido';
      default:
        return estado;
    }
  }

  serviceBadgeClasses(tipo: string): string {
    const lower = (tipo || '').toLowerCase();
    if (lower.includes('delivery') || lower.includes('domicilio')) {
      return 'bg-sky-500/15 border-sky-500/35 text-sky-300';
    }
    if (lower.includes('llevar')) {
      return 'bg-purple-500/15 border-purple-500/35 text-purple-300';
    }
    return 'bg-white/6 border-white/12 text-zinc-300';
  }

  slaBadgeClasses(status: KdsSlaStatus): string {
    switch (status) {
      case 'urgent':
        return 'bg-red-500/20 border-red-500/50 text-red-200 animate-pulse';
      case 'warning':
        return 'bg-amber-500/20 border-amber-500/50 text-amber-200';
      default:
        return 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300';
    }
  }

  cardBorderClasses(card: KdsCardGroup): string {
    if (card.allReady) return 'border-emerald-500/45';
    if (card.slaStatus === 'urgent') return 'border-red-500/60';
    if (card.slaStatus === 'warning') return 'border-amber-500/50';
    return 'border-white/10';
  }

  itemRowClasses(estado: KdsEstadoCocina): string {
    switch (estado) {
      case 'en_preparacion':
        return 'bg-amber-500/10 border-amber-500/35';
      case 'listo':
        return 'bg-emerald-500/10 border-emerald-500/35';
      case 'servido':
        return 'bg-white/[0.02] border-white/5 opacity-60';
      default:
        return 'bg-[#121216] border-white/10';
    }
  }

  itemStatusBadgeClasses(estado: KdsEstadoCocina): string {
    switch (estado) {
      case 'en_preparacion':
        return 'bg-amber-500/20 border-amber-500/40 text-amber-300';
      case 'listo':
        return 'bg-emerald-500/20 border-emerald-500/40 text-emerald-300';
      case 'servido':
        return 'bg-zinc-700/40 border-zinc-500/40 text-zinc-300';
      default:
        return 'bg-white/10 border-white/15 text-zinc-300';
    }
  }
}
