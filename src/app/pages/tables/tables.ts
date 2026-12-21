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

    <div class="min-h-[100dvh] bg-[var(--color-ops-bg)] text-[var(--color-ops-text)] pb-12">
      <main class="max-w-7xl mx-auto px-4 sm:px-6 py-5 sm:py-6 space-y-5">
        <!-- Encabezado y KPIs -->
        <section class="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div class="min-w-0">
            <h1 class="text-xl sm:text-2xl font-bold tracking-tight text-zinc-100">
              Salón y mesas
            </h1>
            <p class="text-xs sm:text-sm text-zinc-400 mt-1">
              Control operativo de zonas, cuentas activas y estados en tiempo real.
            </p>
          </div>

          <div class="flex flex-wrap items-center gap-2">
            <span class="px-3 py-1.5 rounded-xl bg-emerald-500/12 border border-emerald-500/25 text-emerald-300 text-xs font-semibold ops-tabular">
              {{ summary().disponible }} Disponibles
            </span>
            <span class="px-3 py-1.5 rounded-xl bg-amber-500/12 border border-amber-500/25 text-[#FFB300] text-xs font-semibold ops-tabular">
              {{ summary().ocupada }} Ocupadas
            </span>
            @if (summary().pagada_falta_entregar > 0) {
              <span class="px-3 py-1.5 rounded-xl bg-emerald-500/18 border border-emerald-400/35 text-emerald-200 text-xs font-bold ops-tabular">
                {{ summary().pagada_falta_entregar }} Pagada · Falta entregar
              </span>
            }

            @if (isAdminOrManager()) {
              <button
                type="button"
                (click)="openCreateTableModal()"
                [disabled]="!isOnline()"
                class="ops-btn-primary px-3.5 text-xs"
                data-testid="tables-new-mesa-btn"
              >
                <lucide-icon name="plus" class="w-4 h-4" />
                <span>Nueva mesa</span>
              </button>

              <button
                type="button"
                (click)="openZonesModal()"
                [disabled]="!isOnline()"
                class="ops-btn-secondary px-3.5 text-xs"
                data-testid="tables-manage-zones-btn"
              >
                <lucide-icon name="layers" class="w-4 h-4 text-[#FFB300]" />
                <span>Zonas</span>
              </button>

              <button
                type="button"
                (click)="openQrModal()"
                [disabled]="!isOnline()"
                class="ops-btn-secondary px-3.5 text-xs"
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

        @if (!isOnline() || isOfflineSession() || offlineNotice()) {
          <div class="p-3.5 rounded-xl bg-amber-500/12 border border-amber-500/30 flex items-start gap-2.5 text-xs sm:text-sm text-amber-200 font-medium">
            <lucide-icon name="wifi-off" class="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <span>
              {{ offlineNotice() || 'Sin conexión: estás viendo la última copia local del salón. Podés seguir tomando órdenes offline y se sincronizarán al recuperar internet.' }}
            </span>
          </div>
        }

        <!-- Filtros por Zona y Estado -->
        <section class="ops-surface rounded-2xl p-3.5 sm:p-4 space-y-3">
          <div class="flex flex-wrap items-center gap-2">
            <span class="text-xs font-semibold uppercase tracking-wider text-zinc-400 mr-1">
              Zonas:
            </span>
            <button
              type="button"
              (click)="selectZone(null)"
              class="px-3 min-h-[40px] rounded-xl text-xs font-bold border transition-colors cursor-pointer ops-tabular"
              [class]="selectedZoneId() === null
                ? 'bg-[#FFB300] border-[#FFB300] text-[#09090B]'
                : 'bg-[#1B1B20] border-white/10 text-zinc-300 hover:text-white'"
            >
              Todas ({{ summary().total }})
            </button>
            @for (z of visibleZones(); track z.id) {
              <button
                type="button"
                (click)="selectZone(z.id)"
                class="px-3 min-h-[40px] rounded-xl text-xs font-bold border transition-colors cursor-pointer"
                [class]="selectedZoneId() === z.id
                  ? 'bg-[#FFB300] border-[#FFB300] text-[#09090B]'
                  : 'bg-[#1B1B20] border-white/10 text-zinc-300 hover:text-white'"
              >
                {{ z.nombre }}{{ z.activa ? '' : ' (Inactiva)' }}
              </button>
            }

            @if (isAdminOrManager()) {
              <button
                type="button"
                (click)="toggleShowInactiveTables()"
                class="ml-auto px-3 min-h-[40px] rounded-xl text-xs font-semibold border transition-colors cursor-pointer flex items-center gap-1.5"
                [class]="showInactiveTables()
                  ? 'bg-zinc-100 border-zinc-100 text-[#09090B]'
                  : 'bg-[#1B1B20] border-white/10 text-zinc-300 hover:text-white'"
                data-testid="tables-toggle-inactive-btn"
              >
                <span>{{ showInactiveTables() ? 'Ocultando inactivas: No' : 'Ver inactivas' }}</span>
              </button>
            }
          </div>

          <div class="flex flex-wrap items-center gap-2 pt-2.5 border-t border-white/8">
            <span class="text-xs font-semibold uppercase tracking-wider text-zinc-400 mr-1">
              Estado:
            </span>
            <button
              type="button"
              (click)="selectStatus('all')"
              class="px-3 min-h-[36px] rounded-lg text-xs font-semibold border transition-colors cursor-pointer"
              [class]="selectedStatusFilter() === 'all'
                ? 'bg-zinc-100 border-zinc-100 text-[#09090B]'
                : 'bg-[#1B1B20] border-white/10 text-zinc-300 hover:text-white'"
            >
              Todos
            </button>
            @for (st of statusFilterOptions; track st) {
              <button
                type="button"
                (click)="selectStatus(st)"
                class="px-3 min-h-[36px] rounded-lg text-xs font-semibold border transition-colors cursor-pointer"
                [class]="selectedStatusFilter() === st
                  ? 'bg-zinc-100 border-zinc-100 text-[#09090B]'
                  : 'bg-[#1B1B20] border-white/10 text-zinc-300 hover:text-white'"
              >
                {{ labelEstado(st) }}
              </button>
            }
          </div>
        </section>

        <!-- Error / Loading / Empty -->
        @if (error()) {
          <div class="p-4 rounded-xl bg-red-500/12 border border-red-500/30 flex items-center justify-between gap-3">
            <div class="flex items-center gap-2.5 text-sm text-red-200 font-medium">
              <lucide-icon name="alert-circle" class="w-5 h-5 text-red-400 shrink-0" />
              <span>{{ error() }}</span>
            </div>
            <button
              type="button"
              (click)="refreshBoard()"
              class="ops-btn-danger px-3.5 text-xs shrink-0"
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
          <div class="py-16 text-center rounded-2xl ops-surface px-4">
            <p class="text-base font-bold text-zinc-100">No hay mesas para el filtro actual</p>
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
                class="group rounded-xl border p-4 transition-colors cursor-pointer flex flex-col justify-between gap-4"
                [ngClass]="tableCardClasses(mesa)"
              >
                <div class="space-y-3">
                  <div class="flex items-start justify-between gap-2">
                    <div class="min-w-0">
                      <div class="flex items-center gap-2 flex-wrap">
                        <span class="text-xl font-bold tracking-tight text-zinc-100 ops-tabular">
                          {{ mesa.numero }}
                        </span>
                        <span class="text-[11px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded bg-[#1B1B20] border border-white/10 text-zinc-300">
                          {{ mesa.zona_nombre || 'Salón' }}
                        </span>
                        @if (mesa.unida_a_mesa_id) {
                          <span
                            class="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded bg-sky-500/15 border border-sky-400/35 text-sky-200"
                            [attr.data-testid]="'table-merged-to-badge-' + mesa.id"
                          >
                            <lucide-icon name="link" class="w-3 h-3 shrink-0" />
                            Unida a {{ principalTableNumber(mesa.unida_a_mesa_id) }}
                          </span>
                        } @else if (mergedChildren(mesa.id).length > 0) {
                          <span
                            class="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded bg-sky-500/15 border border-sky-400/35 text-sky-200"
                            [attr.data-testid]="'table-merged-children-badge-' + mesa.id"
                          >
                            <lucide-icon name="link" class="w-3 h-3 shrink-0" />
                            Unida con {{ mergedChildrenLabel(mesa.id) }}
                          </span>
                        }
                      </div>
                      <p class="text-xs font-medium text-zinc-400 truncate mt-0.5 ops-tabular">
                        {{ mesa.nombre || 'Mesa ' + mesa.numero }} · Cap. {{ mesa.capacidad }}
                      </p>
                    </div>

                    <div class="flex flex-col items-end gap-1 shrink-0">
                      <span
                        class="px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase tracking-wider border shrink-0"
                        [ngClass]="statusBadgeClasses(mesa.estado)"
                      >
                        {{ labelEstado(mesa.estado) }}
                      </span>
                      @if (!mesa.activa) {
                        <span class="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-zinc-700/60 border border-zinc-500/40 text-zinc-200">
                          Inactiva
                        </span>
                      }
                    </div>
                  </div>

                  @if (mesa.cuentas_activas.length > 0) {
                    <div class="rounded-xl bg-[#0B0B0D] border border-white/8 p-3 space-y-2">
                      <div class="flex items-center justify-between text-xs">
                        <span class="font-semibold text-zinc-300 ops-tabular">
                          {{ mesa.cuentas_activas.length }}
                          {{ mesa.cuentas_activas.length === 1 ? 'cuenta abierta' : 'cuentas abiertas' }}
                        </span>
                        <span class="font-bold text-[#FFB300] ops-tabular">
                          \${{ mesa.total_acumulado | number:'1.2-2' }}
                        </span>
                      </div>

                      @if (mesa.tiene_pagada_sin_entregar) {
                        <div
                          class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-500/15 border border-emerald-400/35 text-emerald-200 text-[11px] font-bold uppercase tracking-wider w-full"
                          data-testid="table-badge-pagada-falta-entregar"
                        >
                          <lucide-icon name="check-circle-2" class="w-3.5 h-3.5 text-emerald-300 shrink-0" />
                          <span class="truncate">Pagada · Falta entregar</span>
                        </div>
                      }
                    </div>
                  } @else if (mesa.unida_a_mesa_id) {
                    <div class="rounded-xl bg-sky-500/10 border border-sky-400/25 p-3 text-xs text-sky-100">
                      Unida a la mesa principal <strong class="font-bold">{{ principalTableNumber(mesa.unida_a_mesa_id) }}</strong>. Toca para operar sobre la cuenta principal.
                    </div>
                  } @else {
                    <div class="rounded-xl bg-[#0B0B0D] border border-white/8 p-3 text-xs text-zinc-400">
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

                <div
                  class="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-white/8"
                  (click)="$event.stopPropagation()"
                >
                  <div class="flex items-center gap-1.5 flex-wrap">
                    @if (mesa.activa) {
                      @if (mesa.unida_a_mesa_id) {
                        <button
                          type="button"
                          [disabled]="updatingTableId() === mesa.id || !isOnline()"
                          (click)="onSeparateTable(mesa)"
                          class="min-h-[36px] px-2.5 rounded-lg bg-amber-500/12 hover:bg-amber-500/20 border border-amber-500/30 text-amber-200 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors disabled:opacity-50"
                          [attr.data-testid]="'table-separate-btn-' + mesa.id"
                        >
                          <lucide-icon name="split" class="w-3.5 h-3.5 shrink-0" />
                          <span>Separar mesa</span>
                        </button>
                      } @else {
                        @if (mesa.estado !== 'disponible' && mesa.cuentas_activas.length === 0 && mergedChildren(mesa.id).length === 0) {
                          <button
                            type="button"
                            [disabled]="updatingTableId() === mesa.id || !isOnline()"
                            (click)="setTableState(mesa.id, 'disponible')"
                            class="min-h-[36px] px-2.5 rounded-lg bg-emerald-500/12 hover:bg-emerald-500/20 border border-emerald-500/25 text-emerald-300 text-xs font-semibold cursor-pointer transition-colors disabled:opacity-50"
                          >
                            Liberar
                          </button>
                        }
                        @if (mesa.estado === 'disponible' && mergedChildren(mesa.id).length === 0) {
                          <button
                            type="button"
                            [disabled]="updatingTableId() === mesa.id || !isOnline()"
                            (click)="setTableState(mesa.id, 'reservada')"
                            class="min-h-[36px] px-2.5 rounded-lg bg-sky-500/12 hover:bg-sky-500/20 border border-sky-500/25 text-sky-300 text-xs font-semibold cursor-pointer transition-colors disabled:opacity-50"
                          >
                            Reservar
                          </button>
                          <button
                            type="button"
                            [disabled]="updatingTableId() === mesa.id || !isOnline()"
                            (click)="setTableState(mesa.id, 'limpieza')"
                            class="min-h-[36px] px-2.5 rounded-lg bg-purple-500/12 hover:bg-purple-500/20 border border-purple-500/25 text-purple-300 text-xs font-semibold cursor-pointer transition-colors disabled:opacity-50"
                          >
                            Limpieza
                          </button>
                        }
                        @if (mesa.estado !== 'fuera_servicio') {
                          <button
                            type="button"
                            [disabled]="updatingTableId() === mesa.id || !isOnline()"
                            (click)="openMergeModal(mesa)"
                            class="min-h-[36px] px-2.5 rounded-lg bg-sky-500/12 hover:bg-sky-500/20 border border-sky-500/30 text-sky-200 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors disabled:opacity-50"
                            [attr.data-testid]="'table-merge-btn-' + mesa.id"
                          >
                            <lucide-icon name="link" class="w-3.5 h-3.5 shrink-0" />
                            <span>Unir</span>
                          </button>
                        }
                        @if (mergedChildren(mesa.id).length > 0) {
                          <button
                            type="button"
                            [disabled]="updatingTableId() === mesa.id || !isOnline()"
                            (click)="onSeparateTable(mesa)"
                            class="min-h-[36px] px-2.5 rounded-lg bg-amber-500/12 hover:bg-amber-500/20 border border-amber-500/30 text-amber-200 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors disabled:opacity-50"
                            [attr.data-testid]="'table-separate-btn-' + mesa.id"
                          >
                            <lucide-icon name="split" class="w-3.5 h-3.5 shrink-0" />
                            <span>Separar ({{ mergedChildren(mesa.id).length }})</span>
                          </button>
                        }
                      }
                    }

                    @if (isAdminOrManager()) {
                      <button
                        type="button"
                        [disabled]="!isOnline()"
                        (click)="openEditTableModal(mesa)"
                        class="min-h-[36px] px-2.5 rounded-lg bg-[#1B1B20] hover:bg-[#222228] border border-white/10 text-zinc-200 text-xs font-semibold flex items-center gap-1 cursor-pointer transition-colors disabled:opacity-45"
                        [attr.data-testid]="'table-edit-btn-' + mesa.id"
                      >
                        <lucide-icon name="pencil" class="w-3.5 h-3.5 text-[#FFB300]" />
                        <span>Editar</span>
                      </button>
                    }
                  </div>

                  <span class="text-xs font-bold text-[#FFB300] whitespace-nowrap">
                    @if (!mesa.activa) {
                      Inactiva
                    } @else if (mesa.unida_a_mesa_id) {
                      Ir a {{ principalTableNumber(mesa.unida_a_mesa_id) }} →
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
      [mergedChildren]="selectedOccupiedTable() ? mergedChildren(selectedOccupiedTable()!.id) : []"
      (closeModal)="closeOccupiedModal()"
      (viewOrder)="onViewOrder($event)"
      (addProductsToOrder)="onAddProductsToOrder($event)"
      (requestBill)="onRequestBill($event)"
      (openSeparateAccount)="onOpenSeparateAccount($event)"
      (separateMergedTables)="onSeparateTable($event)"
    />

    @if (mergeModalPrincipalTable(); as principal) {
      <div
        class="fixed inset-0 z-[70] flex items-center justify-center bg-black/75 p-4"
        (click)="closeMergeModal()"
        data-testid="table-merge-modal"
      >
        <div
          class="w-full max-w-md max-h-[85dvh] flex flex-col rounded-2xl bg-[#131316] border border-white/14 shadow-[0_24px_64px_rgba(0,0,0,0.75)] overflow-hidden"
          role="dialog"
          aria-modal="true"
          [attr.aria-label]="'Unir mesa a ' + principal.numero"
          (click)="$event.stopPropagation()"
        >
          <div class="px-5 py-4 border-b border-white/8 flex items-center justify-between gap-3">
            <div class="min-w-0">
              <h2 class="text-base font-bold text-zinc-100">
                Unir mesa a {{ principal.numero }}
              </h2>
              <p class="text-xs text-zinc-400 mt-0.5">
                Selecciona una mesa disponible sin órdenes activas para agruparla.
              </p>
            </div>
            <button
              type="button"
              (click)="closeMergeModal()"
              class="ops-btn-secondary w-11 px-0 shrink-0"
              aria-label="Cerrar modal de unión de mesas"
            >
              <lucide-icon name="x" class="w-4 h-4" />
            </button>
          </div>

          <div class="flex-1 overflow-y-auto p-4 space-y-2">
            @if (mergeCandidates().length === 0) {
              <div class="rounded-xl bg-[#0B0B0D] border border-white/8 p-5 text-center space-y-1">
                <p class="text-sm font-semibold text-zinc-200">No hay mesas elegibles para unir</p>
                <p class="text-xs text-zinc-400">
                  Las mesas secundarias deben estar activas, libres de órdenes y no estar unidas previamente.
                </p>
              </div>
            } @else {
              @for (candidate of mergeCandidates(); track candidate.id) {
                <button
                  type="button"
                  [disabled]="updatingTableId() === candidate.id"
                  (click)="onConfirmMerge(principal.id, candidate)"
                  class="w-full min-h-[52px] px-4 py-3 rounded-xl bg-[#0B0B0D] hover:bg-[#1B1B20] border border-white/10 hover:border-sky-400/45 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer disabled:opacity-50"
                  [attr.data-testid]="'table-merge-candidate-' + candidate.id"
                >
                  <div class="min-w-0">
                    <div class="flex items-center gap-2">
                      <span class="text-sm font-bold text-zinc-100 ops-tabular">{{ candidate.numero }}</span>
                      <span class="text-[11px] font-semibold text-zinc-400">{{ candidate.zona_nombre || 'Salón' }}</span>
                    </div>
                    <p class="text-xs text-zinc-400 ops-tabular">
                      {{ candidate.nombre || 'Mesa ' + candidate.numero }} · Cap. {{ candidate.capacidad }} · {{ labelEstado(candidate.estado) }}
                    </p>
                  </div>
                  <span class="px-2.5 py-1 rounded-lg bg-sky-500/15 border border-sky-400/35 text-sky-200 text-xs font-bold shrink-0">
                    Unir
                  </span>
                </button>
              }
            }
          </div>
        </div>
      </div>
    }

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

  readonly mergeModalPrincipalTableId = signal<number | null>(null);
  readonly mergeModalPrincipalTable = computed<MesaConCuentas | null>(() => {
    const id = this.mergeModalPrincipalTableId();
    if (id === null) return null;
    return this.tablesService.tablesWithOrders().find((m) => m.id === id) ?? null;
  });

  readonly mergedChildrenByPrincipal = computed(() => {
    const map = new Map<number, MesaConCuentas[]>();
    for (const mesa of this.tablesService.tablesWithOrders()) {
      if (!mesa.unida_a_mesa_id) continue;
      const list = map.get(mesa.unida_a_mesa_id) ?? [];
      list.push(mesa);
      map.set(mesa.unida_a_mesa_id, list);
    }
    return map;
  });

  readonly mergeCandidates = computed<MesaConCuentas[]>(() => {
    const principal = this.mergeModalPrincipalTable();
    if (!principal) return [];
    const childrenMap = this.mergedChildrenByPrincipal();
    return this.tablesService.tablesWithOrders().filter((m) => {
      if (!m.activa) return false;
      if (m.id === principal.id) return false;
      if (m.unida_a_mesa_id !== null) return false;
      if ((childrenMap.get(m.id)?.length ?? 0) > 0) return false;
      if (m.estado === 'fuera_servicio') return false;
      if (m.cuentas_activas.length > 0) return false;
      return true;
    });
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

    if (mesa.unida_a_mesa_id) {
      const principal = this.tablesService
        .tablesWithOrders()
        .find((m) => m.id === mesa.unida_a_mesa_id);
      if (principal) {
        this.toastService.show(
          `Mesa ${mesa.numero} está unida a ${principal.numero}. Operando sobre ${principal.numero}.`,
          'info'
        );
        this.onSelectTable(principal);
        return;
      }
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

  mergedChildren(principalId: number): MesaConCuentas[] {
    return this.mergedChildrenByPrincipal().get(principalId) ?? [];
  }

  mergedChildrenLabel(principalId: number): string {
    return this.mergedChildren(principalId)
      .map((m) => m.numero)
      .join(', ');
  }

  principalTableNumber(principalId: number): string {
    const found = this.tablesService.tablesWithOrders().find((m) => m.id === principalId);
    return found?.numero ?? `#${principalId}`;
  }

  openMergeModal(mesa: MesaConCuentas): void {
    if (!this.isOnline()) {
      this.toastService.show('Necesitas conexión a internet para unir mesas.', 'warning');
      return;
    }
    this.mergeModalPrincipalTableId.set(mesa.id);
  }

  closeMergeModal(): void {
    this.mergeModalPrincipalTableId.set(null);
  }

  async onConfirmMerge(principalId: number, candidate: MesaConCuentas): Promise<void> {
    const principalNum = this.principalTableNumber(principalId);
    const res = await this.tablesService.mergeTables(principalId, candidate.id);
    if (res.success) {
      this.toastService.show(
        res.alreadyMerged
          ? `${candidate.numero} ya estaba unida a ${principalNum}.`
          : `Mesa ${candidate.numero} unida a ${principalNum}.`,
        'success'
      );
      this.closeMergeModal();
    } else {
      this.toastService.show(res.error || 'No se pudieron unir las mesas.', 'error');
    }
  }

  async onSeparateTable(mesa: MesaConCuentas): Promise<void> {
    if (!this.isOnline()) {
      this.toastService.show('Necesitas conexión a internet para separar mesas.', 'warning');
      return;
    }
    const res = await this.tablesService.separateTable(mesa.id);
    if (res.success) {
      const msg =
        res.modo === 'principal'
          ? `Se separaron ${res.separadas ?? 0} mesa(s) de ${mesa.numero}.`
          : `Mesa ${mesa.numero} separada correctamente.`;
      this.toastService.show(msg, 'success');
    } else {
      this.toastService.show(res.error || 'No se pudo separar la mesa.', 'error');
    }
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
      return 'bg-[#131316] border-white/8 opacity-60 hover:opacity-80';
    }
    switch (mesa.estado) {
      case 'ocupada':
        return 'bg-[#131316] border-amber-500/35 hover:border-amber-400/70';
      case 'disponible':
        return 'bg-[#131316] border-emerald-500/25 hover:border-emerald-400/60';
      case 'reservada':
        return 'bg-[#131316] border-sky-500/25 hover:border-sky-400/60';
      case 'limpieza':
        return 'bg-[#131316] border-purple-500/25 hover:border-purple-400/60';
      case 'fuera_servicio':
        return 'bg-[#131316] border-red-500/25 opacity-60';
      default:
        return 'bg-[#131316] border-white/10';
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
