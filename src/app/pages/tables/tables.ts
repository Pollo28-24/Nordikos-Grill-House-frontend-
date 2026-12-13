import {
  ChangeDetectionStrategy,
  Component,
  OnDestroy,
  OnInit,
  computed,
  inject,
  signal,
} from '@angular/core';
import { CommonModule, DecimalPipe } from '@angular/common';
import { Router } from '@angular/router';
import { LucideAngularModule } from 'lucide-angular';
import { Navbar } from '@shared/components/navbar/navbar';
import { TablesService } from '@core/services/tables.service';
import { OrdersService } from '@core/services/orders.service';
import { ToastService } from '@core/services/toast.service';
import { AuthService } from '@auth/data-access/auth.services';
import { MesaConCuentas, MesaEstado, MesaOperativa } from '@core/models/table.model';
import { OccupiedTableModal } from './components/occupied-table-modal/occupied-table-modal';
import {
  SaveTableAdminEvent,
  SaveZoneAdminEvent,
  TableAdminModal,
  TableAdminModalTab,
} from './components/table-admin-modal/table-admin-modal';
import {
  SaveOperationalConfigEvent,
  TableQrModal,
} from './components/table-qr-modal/table-qr-modal';

const STATUS_LABELS: Record<MesaEstado, string> = {
  disponible: 'Disponible',
  ocupada: 'Ocupada',
  reservada: 'Reservada',
  limpieza: 'Limpieza',
  fuera_servicio: 'Fuera de servicio',
};

@Component({
  selector: 'app-tables-page',
  standalone: true,
  imports: [
    CommonModule,
    DecimalPipe,
    LucideAngularModule,
    Navbar,
    OccupiedTableModal,
    TableAdminModal,
    TableQrModal,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-navbar />

    <div class="min-h-screen bg-[#121212] text-[#F5F5F5] pb-16">
      <main class="max-w-7xl mx-auto px-3 sm:px-6 py-5 sm:py-6 space-y-5 sm:space-y-6">
        <!-- Encabezado y KPIs -->
        <section class="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div class="min-w-0">
            <div class="flex items-center gap-2.5">
              <div class="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center shrink-0">
                <lucide-icon name="armchair" class="w-5 h-5 text-[#FFB300]" />
              </div>
              <div class="min-w-0">
                <h1 class="text-2xl sm:text-3xl font-black tracking-tight text-white">
                  Salón y Mesas
                </h1>
                <p class="text-xs sm:text-sm text-zinc-400">
                  Control operativo de zonas, cuentas activas y estados en tiempo real.
                </p>
              </div>
            </div>
          </div>

          <div class="flex flex-wrap items-center gap-2">
            <span class="px-3 py-1.5 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-emerald-300 text-xs font-bold tabular-nums">
              {{ summary().disponible }} Disponibles
            </span>
            <span class="px-3 py-1.5 rounded-xl bg-amber-500/10 border border-amber-500/25 text-[#FFB300] text-xs font-bold tabular-nums">
              {{ summary().ocupada }} Ocupadas
            </span>
            @if (summary().pagada_falta_entregar > 0) {
              <span class="px-3 py-1.5 rounded-xl bg-emerald-500/20 border border-emerald-400/40 text-emerald-200 text-xs font-extrabold tabular-nums">
                {{ summary().pagada_falta_entregar }} Pagada · Falta entregar
              </span>
            }

            @if (isAdminOrManager()) {
              <button
                type="button"
                (click)="openCreateTableModal()"
                [disabled]="!isOnline()"
                class="h-10 px-3.5 rounded-xl bg-[#FFB300] hover:bg-[#FFA000] text-zinc-950 text-xs font-black flex items-center gap-1.5 cursor-pointer transition active:scale-95 disabled:opacity-45 disabled:cursor-not-allowed"
                data-testid="tables-new-mesa-btn"
              >
                <lucide-icon name="plus" class="w-4 h-4" />
                <span>Nueva mesa</span>
              </button>

              <button
                type="button"
                (click)="openZonesModal()"
                [disabled]="!isOnline()"
                class="h-10 px-3.5 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/10 text-zinc-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer transition active:scale-95 disabled:opacity-45 disabled:cursor-not-allowed"
                data-testid="tables-manage-zones-btn"
              >
                <lucide-icon name="layers" class="w-4 h-4 text-[#FFB300]" />
                <span>Zonas</span>
              </button>

              <button
                type="button"
                (click)="openQrModal()"
                [disabled]="!isOnline()"
                class="h-10 px-3.5 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/10 text-zinc-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer transition active:scale-95 disabled:opacity-45 disabled:cursor-not-allowed"
                data-testid="tables-qr-admin-btn"
              >
                <lucide-icon name="qr-code" class="w-4 h-4 text-[#FFB300]" />
                <span>Códigos QR</span>
              </button>
            }

            <button
              type="button"
              (click)="refreshBoard()"
              [disabled]="loading() || refreshing()"
              class="h-10 px-3.5 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/10 text-zinc-200 text-xs font-bold flex items-center gap-2 cursor-pointer transition active:scale-95 disabled:opacity-50"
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

        @if (!isOnline() || isOfflineSession() || offlineNotice()) {
          <div class="p-3.5 rounded-2xl bg-amber-500/10 border border-amber-500/30 flex items-start gap-2.5 text-xs sm:text-sm text-amber-200 font-medium">
            <lucide-icon name="wifi-off" class="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <span>
              {{ offlineNotice() || 'Sin conexión: estás viendo la última copia local del salón. Podés seguir tomando órdenes offline y se sincronizarán al recuperar internet.' }}
            </span>
          </div>
        }

        <!-- Filtros por Zona y Estado -->
        <section class="bg-[#1A1A1A] border border-white/10 rounded-2xl p-3.5 sm:p-4 space-y-3">
          <div class="flex flex-wrap items-center gap-2">
            <span class="text-[11px] font-bold uppercase tracking-wider text-zinc-400 mr-1">
              Zonas:
            </span>
            <button
              type="button"
              (click)="selectZone(null)"
              class="px-3 py-1.5 rounded-xl text-xs font-bold border transition cursor-pointer"
              [class]="selectedZoneId() === null
                ? 'bg-[#FFB300] border-[#FFB300] text-zinc-950 font-black'
                : 'bg-white/[0.03] border-white/10 text-zinc-300 hover:bg-white/[0.07]'"
            >
              Todas ({{ summary().total }})
            </button>
            @for (z of visibleZones(); track z.id) {
              <button
                type="button"
                (click)="selectZone(z.id)"
                class="px-3 py-1.5 rounded-xl text-xs font-bold border transition cursor-pointer"
                [class]="selectedZoneId() === z.id
                  ? 'bg-[#FFB300] border-[#FFB300] text-zinc-950 font-black'
                  : 'bg-white/[0.03] border-white/10 text-zinc-300 hover:bg-white/[0.07]'"
              >
                {{ z.nombre }}{{ z.activa ? '' : ' (Inactiva)' }}
              </button>
            }

            @if (isAdminOrManager()) {
              <button
                type="button"
                (click)="toggleShowInactiveTables()"
                class="ml-auto px-3 py-1.5 rounded-xl text-[11px] font-bold border transition cursor-pointer flex items-center gap-1.5"
                [class]="showInactiveTables()
                  ? 'bg-zinc-200 border-zinc-200 text-zinc-950'
                  : 'bg-white/[0.03] border-white/10 text-zinc-400 hover:text-zinc-200'"
                data-testid="tables-toggle-inactive-btn"
              >
                <span>{{ showInactiveTables() ? 'Ocultando inactivas: No' : 'Ver inactivas' }}</span>
              </button>
            }
          </div>

          <div class="flex flex-wrap items-center gap-2 pt-2 border-t border-white/5">
            <span class="text-[11px] font-bold uppercase tracking-wider text-zinc-400 mr-1">
              Estado:
            </span>
            <button
              type="button"
              (click)="selectStatus('all')"
              class="px-2.5 py-1 rounded-lg text-[11px] font-bold border transition cursor-pointer"
              [class]="selectedStatusFilter() === 'all'
                ? 'bg-zinc-200 border-zinc-200 text-zinc-950'
                : 'bg-white/[0.03] border-white/10 text-zinc-400 hover:text-zinc-200'"
            >
              Todos
            </button>
            @for (st of statusFilterOptions; track st) {
              <button
                type="button"
                (click)="selectStatus(st)"
                class="px-2.5 py-1 rounded-lg text-[11px] font-bold border transition cursor-pointer"
                [class]="selectedStatusFilter() === st
                  ? 'bg-zinc-200 border-zinc-200 text-zinc-950'
                  : 'bg-white/[0.03] border-white/10 text-zinc-400 hover:text-zinc-200'"
              >
                {{ labelEstado(st) }}
              </button>
            }
          </div>
        </section>

        <!-- Error / Loading / Empty -->
        @if (error()) {
          <div class="p-4 rounded-2xl bg-red-500/10 border border-red-500/30 flex items-center justify-between gap-3">
            <div class="flex items-center gap-2.5 text-sm text-red-200 font-medium">
              <lucide-icon name="alert-circle" class="w-5 h-5 text-red-400 shrink-0" />
              <span>{{ error() }}</span>
            </div>
            <button
              type="button"
              (click)="refreshBoard()"
              class="px-3 py-1.5 rounded-lg bg-red-500/20 hover:bg-red-500/30 text-red-100 text-xs font-bold cursor-pointer"
            >
              Reintentar
            </button>
          </div>
        }

        @if (loading()) {
          <div class="py-20 flex flex-col items-center justify-center gap-3">
            <lucide-icon name="loader-2" class="w-9 h-9 text-[#FFB300] animate-spin" />
            <p class="text-sm text-zinc-400 font-medium">Cargando salón y mesas...</p>
          </div>
        } @else if (filteredTables().length === 0) {
          <div class="py-16 text-center rounded-2xl bg-[#1A1A1A] border border-white/10 px-4">
            <p class="text-base font-bold text-zinc-200">No hay mesas para el filtro actual</p>
            <p class="text-xs text-zinc-400 mt-1">
              Ajusta la zona o el filtro de estado para visualizar el resto del salón.
            </p>
          </div>
        } @else {
          <!-- Grilla de Mesas -->
          <section class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            @for (mesa of filteredTables(); track mesa.id) {
              <article
                (click)="onSelectTable(mesa)"
                class="group rounded-2xl border p-4 transition-all duration-200 cursor-pointer flex flex-col justify-between gap-4 shadow-md bg-gradient-to-b"
                [ngClass]="tableCardClasses(mesa)"
              >
                <div class="space-y-3">
                  <div class="flex items-start justify-between gap-2">
                    <div class="min-w-0">
                      <div class="flex items-center gap-2 flex-wrap">
                        <span class="text-xl font-black tracking-tight text-white">
                          {{ mesa.numero }}
                        </span>
                        <span class="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded bg-white/5 border border-white/10 text-zinc-300">
                          {{ mesa.zona_nombre || 'Salón' }}
                        </span>
                      </div>
                      <p class="text-xs font-medium text-zinc-400 truncate mt-0.5">
                        {{ mesa.nombre || 'Mesa ' + mesa.numero }} · Cap. {{ mesa.capacidad }}
                      </p>
                    </div>

                    <div class="flex flex-col items-end gap-1 shrink-0">
                      <span
                        class="px-2.5 py-1 rounded-full text-[10px] font-extrabold uppercase tracking-wider border shrink-0"
                        [ngClass]="statusBadgeClasses(mesa.estado)"
                      >
                        {{ labelEstado(mesa.estado) }}
                      </span>
                      @if (!mesa.activa) {
                        <span class="px-2 py-0.5 rounded-full text-[9px] font-black uppercase tracking-wider bg-zinc-700/60 border border-zinc-500/40 text-zinc-200">
                          Inactiva
                        </span>
                      }
                    </div>
                  </div>

                  <!-- Detalle operativo de cuentas -->
                  @if (mesa.cuentas_activas.length > 0) {
                    <div class="rounded-xl bg-black/30 border border-white/10 p-3 space-y-2">
                      <div class="flex items-center justify-between text-xs">
                        <span class="font-bold text-zinc-300">
                          {{ mesa.cuentas_activas.length }}
                          {{ mesa.cuentas_activas.length === 1 ? 'cuenta abierta' : 'cuentas abiertas' }}
                        </span>
                        <span class="font-black text-[#FFB300] tabular-nums">
                          \${{ mesa.total_acumulado | number:'1.2-2' }}
                        </span>
                      </div>

                      @if (mesa.tiene_pagada_sin_entregar) {
                        <div
                          class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-500/20 border border-emerald-400/40 text-emerald-200 text-[10px] font-extrabold uppercase tracking-wider w-full"
                          data-testid="table-badge-pagada-falta-entregar"
                        >
                          <lucide-icon name="check-circle-2" class="w-3.5 h-3.5 text-emerald-300 shrink-0" />
                          <span class="truncate">Pagada · Falta entregar</span>
                        </div>
                      }
                    </div>
                  } @else {
                    <div class="rounded-xl bg-white/[0.02] border border-white/5 p-3 text-xs text-zinc-400">
                      @switch (mesa.estado) {
                        @case ('disponible') {
                          Lista para asignar una nueva orden
                        }
                        @case ('reservada') {
                          Mesa reservada · Toca para abrir comanda
                        }
                        @case ('limpieza') {
                          En limpieza · Podés liberarla o tomar orden
                        }
                        @case ('fuera_servicio') {
                          Inhabilitada temporalmente
                        }
                        @default {
                          Toca para consultar mesa
                        }
                      }
                    </div>
                  }
                </div>

                <!-- Controles manuales rápidos -->
                <div
                  class="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-white/10"
                  (click)="$event.stopPropagation()"
                >
                  <div class="flex items-center gap-1.5 flex-wrap">
                    @if (mesa.activa) {
                      @if (mesa.estado !== 'disponible' && mesa.cuentas_activas.length === 0) {
                        <button
                          type="button"
                          [disabled]="updatingTableId() === mesa.id || !isOnline()"
                          (click)="setTableState(mesa.id, 'disponible')"
                          class="h-8 px-2.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-300 text-[11px] font-bold cursor-pointer transition disabled:opacity-50"
                        >
                          Liberar
                        </button>
                      }
                      @if (mesa.estado === 'disponible') {
                        <button
                          type="button"
                          [disabled]="updatingTableId() === mesa.id || !isOnline()"
                          (click)="setTableState(mesa.id, 'reservada')"
                          class="h-8 px-2.5 rounded-lg bg-blue-500/10 hover:bg-blue-500/20 border border-blue-500/25 text-blue-300 text-[11px] font-bold cursor-pointer transition disabled:opacity-50"
                        >
                          Reservar
                        </button>
                        <button
                          type="button"
                          [disabled]="updatingTableId() === mesa.id || !isOnline()"
                          (click)="setTableState(mesa.id, 'limpieza')"
                          class="h-8 px-2.5 rounded-lg bg-purple-500/10 hover:bg-purple-500/20 border border-purple-500/25 text-purple-300 text-[11px] font-bold cursor-pointer transition disabled:opacity-50"
                        >
                          Limpieza
                        </button>
                      }
                    }

                    @if (isAdminOrManager()) {
                      <button
                        type="button"
                        [disabled]="!isOnline()"
                        (click)="openEditTableModal(mesa)"
                        class="h-8 px-2.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-zinc-200 text-[11px] font-bold flex items-center gap-1 cursor-pointer transition disabled:opacity-45"
                        [attr.data-testid]="'table-edit-btn-' + mesa.id"
                      >
                        <lucide-icon name="pencil" class="w-3 h-3 text-[#FFB300]" />
                        <span>Editar</span>
                      </button>
                    }
                  </div>

                  <span class="text-[11px] font-extrabold text-[#FFB300] group-hover:translate-x-0.5 transition-transform whitespace-nowrap">
                    @if (!mesa.activa) {
                      Inactiva
                    } @else if (mesa.estado === 'ocupada' || mesa.cuentas_activas.length > 0) {
                      Gestionar →
                    } @else {
                      Abrir orden →
                    }
                  </span>
                </div>
              </article>
            }
          </section>
        }
      </main>
    </div>

    <app-occupied-table-modal
      [table]="selectedOccupiedTable()"
      (closeModal)="closeOccupiedModal()"
      (viewOrder)="onViewOrder($event)"
      (addProductsToOrder)="onAddProductsToOrder($event)"
      (requestBill)="onRequestBill($event)"
      (openSeparateAccount)="onOpenSeparateAccount($event)"
    />

    <app-table-admin-modal
      [open]="adminModalOpen()"
      [initialTab]="adminModalTab()"
      [editingTable]="editingTable()"
      [zones]="zones()"
      [saving]="savingAdmin()"
      [errorMessage]="adminModalError()"
      (closeModal)="closeAdminModal()"
      (saveTable)="onSaveTableAdmin($event)"
      (toggleTableActive)="onToggleTableActive($event)"
      (saveZone)="onSaveZoneAdmin($event)"
    />

    <app-table-qr-modal
      [open]="qrModalOpen()"
      [qrTables]="qrTables()"
      [loading]="qrLoading()"
      [rotatingTableId]="rotatingTableId()"
      [operationalConfig]="operationalConfig()"
      [savingConfig]="savingOperationalConfig()"
      [errorMessage]="qrModalError()"
      (closeModal)="closeQrModal()"
      (rotateToken)="onRotateQrToken($event)"
      (saveOperationalConfig)="onSaveOperationalConfig($event)"
      (linkCopied)="onQrLinkCopied($event)"
    />
  `,
})
export class TablesPage implements OnInit, OnDestroy {
  private readonly tablesService = inject(TablesService);
  private readonly ordersService = inject(OrdersService);
  private readonly toastService = inject(ToastService);
  private readonly authService = inject(AuthService);
  private readonly router = inject(Router);

  readonly zones = this.tablesService.zones;
  readonly activeZones = this.tablesService.activeZones;
  readonly filteredTables = this.tablesService.filteredTables;
  readonly summary = this.tablesService.summary;
  readonly loading = this.tablesService.loading;
  readonly refreshing = this.tablesService.refreshing;
  readonly updatingTableId = this.tablesService.updatingTableId;
  readonly savingAdmin = this.tablesService.savingAdmin;
  readonly qrTables = this.tablesService.qrTables;
  readonly qrLoading = this.tablesService.qrLoading;
  readonly rotatingTableId = this.tablesService.rotatingTableId;
  readonly operationalConfig = this.tablesService.operationalConfig;
  readonly savingOperationalConfig = this.tablesService.savingOperationalConfig;
  readonly error = this.tablesService.error;
  readonly offlineNotice = this.tablesService.offlineNotice;
  readonly selectedZoneId = this.tablesService.selectedZoneId;
  readonly selectedStatusFilter = this.tablesService.selectedStatusFilter;
  readonly showInactiveTables = this.tablesService.showInactiveTables;

  readonly isAdminOrManager = this.authService.isAdminOrManager;
  readonly isOnline = this.authService.isOnline;
  readonly isOfflineSession = this.authService.isOfflineSession;

  readonly visibleZones = computed(() =>
    this.showInactiveTables() ? this.zones() : this.activeZones()
  );

  readonly statusFilterOptions: MesaEstado[] = [
    'disponible',
    'ocupada',
    'reservada',
    'limpieza',
    'fuera_servicio',
  ];

  readonly adminModalOpen = signal(false);
  readonly adminModalTab = signal<TableAdminModalTab>('table');
  readonly editingTable = signal<MesaOperativa | null>(null);
  readonly adminModalError = signal<string | null>(null);

  readonly qrModalOpen = signal(false);
  readonly qrModalError = signal<string | null>(null);

  readonly selectedOccupiedTableId = signal<number | null>(null);
  readonly selectedOccupiedTable = computed<MesaConCuentas | null>(() => {
    const id = this.selectedOccupiedTableId();
    if (id === null) return null;
    return this.tablesService.tablesWithOrders().find((m) => m.id === id) ?? null;
  });

  ngOnInit(): void {
    void this.tablesService.loadBoard();
    this.tablesService.subscribeRealtime();
  }

  ngOnDestroy(): void {
    this.tablesService.unsubscribeRealtime();
  }

  refreshBoard(): void {
    void this.tablesService.loadBoard();
  }

  selectZone(zoneId: number | null): void {
    this.tablesService.selectedZoneId.set(zoneId);
  }

  selectStatus(status: 'all' | MesaEstado): void {
    this.tablesService.selectedStatusFilter.set(status);
  }

  toggleShowInactiveTables(): void {
    void this.tablesService.setShowInactiveTables(!this.showInactiveTables());
  }

  openCreateTableModal(): void {
    if (!this.isOnline()) {
      this.toastService.show('Necesitas conexión a internet para crear mesas.', 'warning');
      return;
    }
    this.adminModalError.set(null);
    this.editingTable.set(null);
    this.adminModalTab.set('table');
    this.adminModalOpen.set(true);
  }

  openEditTableModal(mesa: MesaOperativa): void {
    if (!this.isOnline()) {
      this.toastService.show('Necesitas conexión a internet para editar mesas.', 'warning');
      return;
    }
    this.adminModalError.set(null);
    this.editingTable.set(mesa);
    this.adminModalTab.set('table');
    this.adminModalOpen.set(true);
  }

  openZonesModal(): void {
    if (!this.isOnline()) {
      this.toastService.show('Necesitas conexión a internet para administrar zonas.', 'warning');
      return;
    }
    this.adminModalError.set(null);
    this.editingTable.set(null);
    this.adminModalTab.set('zones');
    this.adminModalOpen.set(true);
  }

  closeAdminModal(): void {
    this.adminModalOpen.set(false);
    this.adminModalError.set(null);
  }

  openQrModal(): void {
    if (!this.isOnline()) {
      this.toastService.show('Necesitas conexión a internet para gestionar los códigos QR.', 'warning');
      return;
    }
    this.qrModalError.set(null);
    this.qrModalOpen.set(true);
    void Promise.all([
      this.tablesService.loadQrTables(),
      this.tablesService.loadOperationalConfig(),
    ]).then(([qrRes, cfgRes]) => {
      if (!qrRes.success) {
        this.qrModalError.set(qrRes.error || 'No se pudieron cargar los códigos QR.');
      } else if (!cfgRes.success) {
        this.qrModalError.set(cfgRes.error || 'No se pudo cargar la configuración operativa.');
      }
    });
  }

  closeQrModal(): void {
    this.qrModalOpen.set(false);
    this.qrModalError.set(null);
  }

  async onRotateQrToken(mesaId: number): Promise<void> {
    this.qrModalError.set(null);
    const res = await this.tablesService.rotateQrToken(mesaId);
    if (res.success) {
      this.toastService.show('Código QR rotado correctamente. Imprime el nuevo código.', 'success');
    } else {
      this.qrModalError.set(res.error || 'No se pudo rotar el código QR.');
    }
  }

  async onSaveOperationalConfig(event: SaveOperationalConfigEvent): Promise<void> {
    this.qrModalError.set(null);
    const res = await this.tablesService.updateOperationalConfig({
      pedidos_qr_activos: event.pedidos_qr_activos,
      mensaje_cierre_qr: event.mensaje_cierre_qr,
    });
    if (res.success) {
      this.toastService.show('Configuración de pedidos QR actualizada.', 'success');
    } else {
      this.qrModalError.set(res.error || 'No se pudo actualizar la configuración QR.');
    }
  }

  onQrLinkCopied(message: string): void {
    this.toastService.show(message, 'success');
  }

  async onSaveTableAdmin(event: SaveTableAdminEvent): Promise<void> {
    this.adminModalError.set(null);
    const accion = event.mesaId === null ? 'crear' : 'actualizar';
    const res = await this.tablesService.saveTableAdmin(accion, event.mesaId, event.payload);
    if (res.success) {
      this.toastService.show(
        event.mesaId === null ? 'Mesa creada correctamente' : 'Mesa actualizada correctamente',
        'success'
      );
      this.closeAdminModal();
    } else {
      this.adminModalError.set(res.error || 'No se pudo guardar la mesa.');
    }
  }

  async onToggleTableActive(event: { mesaId: number; activa: boolean }): Promise<void> {
    this.adminModalError.set(null);
    const res = await this.tablesService.toggleTableActive(event.mesaId, event.activa);
    if (res.success) {
      this.toastService.show(
        event.activa ? 'Mesa reactivada en el salón' : 'Mesa quitada de operación',
        'success'
      );
      this.closeAdminModal();
    } else {
      this.adminModalError.set(res.error || 'No se pudo actualizar la visibilidad de la mesa.');
    }
  }

  async onSaveZoneAdmin(event: SaveZoneAdminEvent): Promise<void> {
    this.adminModalError.set(null);
    const res = await this.tablesService.saveZoneAdmin(event.zonaId, event.payload);
    if (res.success) {
      this.toastService.show(
        event.zonaId === null ? 'Zona creada correctamente' : 'Zona actualizada correctamente',
        'success'
      );
    } else {
      this.adminModalError.set(res.error || 'No se pudo guardar la zona.');
    }
  }

  labelEstado(estado: MesaEstado): string {
    return STATUS_LABELS[estado] ?? estado;
  }

  onSelectTable(mesa: MesaConCuentas): void {
    if (!mesa.activa) {
      this.toastService.show(
        'Esta mesa está inactiva. Reactívala desde Editar para abrir órdenes.',
        'warning'
      );
      return;
    }

    if (mesa.estado === 'fuera_servicio') {
      this.toastService.show(
        'Esta mesa está fuera de servicio. Libérala antes de abrir una comanda.',
        'warning'
      );
      return;
    }

    if (mesa.estado === 'ocupada' || mesa.cuentas_activas.length > 0) {
      this.selectedOccupiedTableId.set(mesa.id);
      return;
    }

    this.ordersService.clearCart();
    this.ordersService.editingOrderId.set(null);
    this.router.navigate(['/orders/new/browse'], {
      queryParams: { mesaId: String(mesa.id) },
    });
  }

  closeOccupiedModal(): void {
    this.selectedOccupiedTableId.set(null);
  }

  onViewOrder(orderId: number): void {
    this.selectedOccupiedTableId.set(null);
    this.router.navigate(['/orders', orderId]);
  }

  onAddProductsToOrder(orderId: number): void {
    this.selectedOccupiedTableId.set(null);
    this.ordersService.clearCart();
    this.ordersService.editingOrderId.set(orderId);
    this.router.navigate(['/orders/new/browse']);
  }

  onRequestBill(orderId: number): void {
    this.selectedOccupiedTableId.set(null);
    this.router.navigate(['/orders', orderId], {
      queryParams: { openPayment: '1' },
    });
  }

  onOpenSeparateAccount(mesa: MesaConCuentas): void {
    this.selectedOccupiedTableId.set(null);
    this.ordersService.clearCart();
    this.ordersService.editingOrderId.set(null);
    this.router.navigate(['/orders/new/browse'], {
      queryParams: { mesaId: String(mesa.id) },
    });
  }

  async setTableState(mesaId: number, estado: MesaEstado): Promise<void> {
    const res = await this.tablesService.changeManualState(mesaId, estado);
    if (res.success) {
      this.toastService.show(`Mesa actualizada a "${this.labelEstado(estado)}"`, 'success');
    } else {
      this.toastService.show(res.error || 'No se pudo cambiar el estado de la mesa', 'error');
    }
  }

  tableCardClasses(mesa: MesaConCuentas): string {
    if (!mesa.activa) {
      return 'from-[#18181B] to-[#121215] border-zinc-700/50 opacity-60 hover:opacity-80';
    }
    switch (mesa.estado) {
      case 'ocupada':
        return 'from-[#221D15] to-[#181512] border-amber-500/40 hover:border-amber-400/70';
      case 'disponible':
        return 'from-[#161D19] to-[#121614] border-emerald-500/25 hover:border-emerald-400/60';
      case 'reservada':
        return 'from-[#161A24] to-[#12141B] border-blue-500/30 hover:border-blue-400/60';
      case 'limpieza':
        return 'from-[#1D1724] to-[#15121B] border-purple-500/30 hover:border-purple-400/60';
      case 'fuera_servicio':
        return 'from-[#1C1616] to-[#141111] border-red-900/40 opacity-65';
      default:
        return 'from-[#1C1C1E] to-[#161618] border-white/10';
    }
  }

  statusBadgeClasses(estado: MesaEstado): string {
    switch (estado) {
      case 'ocupada':
        return 'bg-amber-500/15 text-[#FFB300] border-amber-500/35';
      case 'disponible':
        return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35';
      case 'reservada':
        return 'bg-blue-500/15 text-blue-300 border-blue-500/35';
      case 'limpieza':
        return 'bg-purple-500/15 text-purple-300 border-purple-500/35';
      case 'fuera_servicio':
        return 'bg-red-500/15 text-red-300 border-red-500/35';
      default:
        return 'bg-zinc-500/15 text-zinc-300 border-zinc-500/30';
    }
  }
}
