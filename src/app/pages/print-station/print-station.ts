import {
  ChangeDetectionStrategy,
  Component,
  OnInit,
  computed,
  inject,
  signal,
} from '@angular/core';
import { CommonModule, DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { LucideAngularModule } from 'lucide-angular';
import { Navbar } from '@shared/components/navbar/navbar';
import { ToastService } from '@core/services/toast.service';
import { TicketService } from '@features/tickets/services/ticket.service';
import { TicketQueueService } from '@features/tickets/services/ticket-queue.service';
import {
  PrintStationConfig,
  PrintTransport,
  QueuedTicketRow,
  TicketPrintStatus,
  TicketType,
} from '@features/tickets/models/print-station.model';

@Component({
  selector: 'app-print-station',
  standalone: true,
  imports: [CommonModule, DatePipe, FormsModule, LucideAngularModule, Navbar],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-navbar />

    <div class="min-h-screen bg-[var(--color-ops-bg)] text-[var(--color-ops-text)] pb-12">
      <main class="max-w-7xl mx-auto px-3 sm:px-6 py-4 sm:py-5 space-y-4 sm:space-y-5">
        <!-- Header -->
        <section class="ops-surface rounded-2xl p-4 sm:p-5 flex flex-col xl:flex-row xl:items-center justify-between gap-4">
          <div class="flex items-center gap-3 min-w-0">
            <div class="w-11 h-11 rounded-xl bg-amber-500/15 border border-amber-500/35 flex items-center justify-center shrink-0">
              <lucide-icon name="printer" class="w-6 h-6 text-[#FFB300]" />
            </div>
            <div class="min-w-0">
              <div class="flex items-center gap-2.5 flex-wrap">
                <h1 class="text-xl sm:text-2xl font-bold tracking-tight text-white">
                  Estación Impresora
                </h1>
                <span
                  data-testid="station-status-pill"
                  class="px-2.5 py-1 rounded-full text-[11px] font-bold uppercase tracking-wider border"
                  [class]="isRunning()
                    ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                    : 'bg-[#1B1B20] border-white/12 text-zinc-400'"
                >
                  {{ isRunning() ? 'Estación Activa' : 'Estación Detenida' }}
                </span>
              </div>
              <p class="text-xs sm:text-sm text-zinc-400 mt-0.5">
                Cola de impresión térmica y web en vivo (Bluetooth ESC/POS, RawBT, Web y Desktop).
              </p>
            </div>
          </div>

          <div class="flex flex-wrap items-center gap-2">
            <button
              type="button"
              (click)="scanBluetooth()"
              data-testid="station-bt-btn"
              class="min-h-[44px] px-3.5 rounded-xl border text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors"
              [class]="isBluetoothConnected()
                ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-200'
                : 'bg-[#1B1B20] border-white/14 text-zinc-200 hover:bg-[#222228]'"
            >
              <lucide-icon [name]="isBluetoothConnected() ? 'wifi' : 'wifi-off'" class="w-4 h-4" />
              <span>
                {{ isBluetoothConnected() ? (selectedDeviceName() || 'BT Conectada') : 'Bluetooth / Hardware' }}
              </span>
            </button>

            <button
              type="button"
              (click)="toggleStation()"
              [disabled]="!selectedProfile() && !isRunning()"
              data-testid="station-toggle-btn"
              class="px-4 text-xs uppercase tracking-wider"
              [class]="isRunning()
                ? 'min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl font-bold cursor-pointer bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/40 text-rose-200 disabled:opacity-40'
                : 'ops-btn-primary'"
            >
              <lucide-icon [name]="isRunning() ? 'square' : 'play'" class="w-4 h-4" />
              <span>{{ isRunning() ? 'Detener estación' : 'Iniciar estación' }}</span>
            </button>

            <button
              type="button"
              (click)="refresh()"
              [disabled]="loading() || processing()"
              data-testid="station-refresh-btn"
              class="ops-btn-secondary px-3.5 text-xs"
            >
              <lucide-icon
                name="refresh-cw"
                class="w-4 h-4 text-[#FFB300]"
                [class.animate-spin]="loading() || processing()"
              />
              <span>Actualizar</span>
            </button>
          </div>
        </section>

        <!-- Alerta obligatoria de tickets pendientes históricos (§6.3) -->
        @if (pendingCount() > 0) {
          <section
            data-testid="pending-archive-banner"
            class="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
          >
            <div class="flex items-start gap-3">
              <lucide-icon name="alert-triangle" class="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
              <div class="space-y-1">
                <h2 class="text-sm font-bold text-amber-200">
                  Archivo histórico requerido antes de auto-impresión
                </h2>
                <p class="text-xs text-amber-100/85 leading-relaxed">
                  Hay {{ pendingCount() }} tickets pendientes en cola histórica. Debés archivarlos antes de activar auto-impresión para evitar que salgan tickets viejos.
                </p>
              </div>
            </div>

            @if (canArchivePending()) {
              <button
                type="button"
                (click)="archivePending()"
                [disabled]="archiving()"
                data-testid="archive-pending-btn"
                class="ops-btn-primary px-4 text-xs uppercase tracking-wider shrink-0"
              >
                <lucide-icon name="archive" class="w-4 h-4" />
                <span>{{ archiving() ? 'Archivando...' : 'Archivar pendientes históricos' }}</span>
              </button>
            } @else {
              <span class="text-xs font-semibold text-amber-200/85 shrink-0">
                Solicitá a Caja o Gerencia archivar pendientes
              </span>
            }
          </section>
        }

        @if (error()) {
          <div class="rounded-2xl border border-rose-500/35 bg-rose-500/12 px-4 py-3 text-xs text-rose-200 font-medium">
            {{ error() }}
          </div>
        }

        <div class="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-5">
          <!-- Columna Perfiles -->
          <section class="lg:col-span-5 space-y-4">
            <div class="ops-surface rounded-2xl p-4 space-y-4">
              <div class="flex items-center justify-between gap-2">
                <div>
                  <h2 class="text-sm font-bold uppercase tracking-wider text-white">
                    Perfiles de Estación
                  </h2>
                  <p class="text-xs text-zinc-400 mt-0.5">
                    Transporte, ancho de papel, estación y copias.
                  </p>
                </div>

                @if (canManageProfiles()) {
                  <button
                    type="button"
                    (click)="openNewProfileForm()"
                    data-testid="new-profile-btn"
                    class="ops-btn-secondary px-3 text-xs shrink-0"
                  >
                    <lucide-icon name="plus" class="w-4 h-4 text-[#FFB300]" />
                    <span>Nuevo</span>
                  </button>
                }
              </div>

              @if (profiles().length === 0) {
                <div class="rounded-xl border border-dashed border-white/12 bg-[#0B0B0D]/60 p-5 text-center text-xs text-zinc-400">
                  No hay perfiles cargados en <code class="text-zinc-200">configuracion_impresion</code>.
                  @if (canManageProfiles()) {
                    Creá uno para operar esta terminal como estación.
                  }
                </div>
              } @else {
                <div class="space-y-2.5">
                  @for (profile of profiles(); track profile.id) {
                    <div
                      class="rounded-xl border p-3 transition-colors"
                      [class]="selectedProfileId() === profile.id
                        ? 'bg-amber-500/10 border-amber-500/50'
                        : 'bg-[#1B1B20]/70 border-white/10 hover:border-white/20'"
                    >
                      <div class="flex items-start justify-between gap-2">
                        <button
                          type="button"
                          (click)="selectProfile(profile.id)"
                          class="text-left min-w-0 flex-1 min-h-[44px] cursor-pointer"
                        >
                          <div class="flex items-center gap-2 flex-wrap">
                            <span class="font-bold text-sm text-white truncate">
                              {{ profile.nombre_dispositivo }}
                            </span>
                            <span class="px-2 py-0.5 rounded-md bg-white/8 text-[10px] font-bold uppercase text-zinc-300 ops-tabular">
                              {{ profile.transporte }} · {{ profile.ancho_papel_mm }}mm
                            </span>
                            @if (profile.auto_imprimir) {
                              <span class="px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-500/30 text-[10px] font-bold text-emerald-300">
                                Auto ON
                              </span>
                            }
                            @if (!profile.activo) {
                              <span class="px-2 py-0.5 rounded-md bg-zinc-800 text-[10px] font-bold text-zinc-400">
                                Inactivo
                              </span>
                            }
                          </div>
                          <p class="text-[11px] text-zinc-400 mt-1 ops-tabular">
                            Estación: {{ profile.estaciones_cocina?.nombre || 'Todas' }} · Copias: {{ profile.copias }} · Tipos: {{ profile.tipos_ticket.join(', ') }}
                          </p>
                        </button>

                        @if (canManageProfiles()) {
                          <div class="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              (click)="editProfile(profile)"
                              title="Editar perfil"
                              aria-label="Editar perfil"
                              class="w-11 h-11 rounded-xl hover:bg-white/10 text-zinc-400 hover:text-white flex items-center justify-center cursor-pointer transition-colors"
                            >
                              <lucide-icon name="pencil" class="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              (click)="removeProfile(profile.id)"
                              title="Eliminar perfil"
                              aria-label="Eliminar perfil"
                              class="w-11 h-11 rounded-xl hover:bg-rose-500/15 text-zinc-400 hover:text-rose-300 flex items-center justify-center cursor-pointer transition-colors"
                            >
                              <lucide-icon name="trash-2" class="w-4 h-4" />
                            </button>
                          </div>
                        }
                      </div>
                    </div>
                  }
                </div>
              }

              <!-- Editor de perfil (solo Admin/Gerente) -->
              @if (canManageProfiles() && formOpen()) {
                <form
                  (ngSubmit)="saveProfile()"
                  data-testid="profile-form"
                  class="pt-4 border-t border-white/10 space-y-3"
                >
                  <div class="flex items-center justify-between">
                    <h3 class="text-xs font-bold uppercase tracking-wider text-[#FFB300]">
                      {{ formId() ? 'Editar perfil' : 'Nuevo perfil de estación' }}
                    </h3>
                    <button
                      type="button"
                      (click)="formOpen.set(false)"
                      class="min-h-[36px] px-2.5 rounded-lg text-xs text-zinc-400 hover:text-white hover:bg-white/8 cursor-pointer"
                    >
                      Cancelar
                    </button>
                  </div>

                  <div>
                    <label class="block text-[11px] font-bold text-zinc-400 uppercase tracking-wider mb-1">Nombre de estación</label>
                    <input
                      type="text"
                      [(ngModel)]="formNombre"
                      name="nombre_dispositivo"
                      required
                      placeholder="Ej. Impresora Parrilla 80mm"
                      class="w-full min-h-[44px] px-3 rounded-xl bg-[#0B0B0D] border border-white/14 text-base sm:text-xs text-white focus:outline-none focus:border-[#FFB300]"
                    />
                  </div>

                  <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label class="block text-[11px] font-bold text-zinc-400 uppercase tracking-wider mb-1">Transporte</label>
                      <select
                        [(ngModel)]="formTransporte"
                        name="transporte"
                        class="w-full min-h-[44px] px-3 rounded-xl bg-[#0B0B0D] border border-white/14 text-base sm:text-xs text-white focus:outline-none focus:border-[#FFB300]"
                      >
                        <option value="web">Web / Navegador</option>
                        <option value="rawbt">RawBT (Android)</option>
                        <option value="bluetooth">Bluetooth ESC/POS</option>
                        <option value="desktop">Desktop</option>
                      </select>
                    </div>

                    <div>
                      <label class="block text-[11px] font-bold text-zinc-400 uppercase tracking-wider mb-1">Estación cocina</label>
                      <select
                        [(ngModel)]="formEstacionId"
                        name="estacion_cocina_id"
                        class="w-full min-h-[44px] px-3 rounded-xl bg-[#0B0B0D] border border-white/14 text-base sm:text-xs text-white focus:outline-none focus:border-[#FFB300]"
                      >
                        <option [ngValue]="null">Todas las estaciones</option>
                        @for (st of stations(); track st.id) {
                          <option [ngValue]="st.id">{{ st.nombre }}</option>
                        }
                      </select>
                    </div>
                  </div>

                  <div class="grid grid-cols-2 gap-2.5">
                    <div>
                      <label class="block text-[11px] font-bold text-zinc-400 uppercase tracking-wider mb-1">Ancho papel</label>
                      <select
                        [(ngModel)]="formAnchoPapel"
                        name="ancho_papel_mm"
                        class="w-full min-h-[44px] px-3 rounded-xl bg-[#0B0B0D] border border-white/14 text-base sm:text-xs text-white focus:outline-none focus:border-[#FFB300]"
                      >
                        <option [ngValue]="58">58 mm</option>
                        <option [ngValue]="80">80 mm</option>
                      </select>
                    </div>

                    <div>
                      <label class="block text-[11px] font-bold text-zinc-400 uppercase tracking-wider mb-1">Copias (1-5)</label>
                      <input
                        type="number"
                        inputmode="numeric"
                        min="1"
                        max="5"
                        [(ngModel)]="formCopias"
                        name="copias"
                        class="w-full min-h-[44px] px-3 rounded-xl bg-[#0B0B0D] border border-white/14 text-base sm:text-xs text-white ops-tabular focus:outline-none focus:border-[#FFB300]"
                      />
                    </div>
                  </div>

                  <div>
                    <span class="block text-[11px] font-bold text-zinc-400 uppercase tracking-wider mb-1.5">Tipos de ticket</span>
                    <div class="flex flex-wrap gap-2">
                      @for (t of availableTicketTypes; track t.value) {
                        <label class="min-h-[44px] flex items-center gap-2 px-3 rounded-xl bg-[#0B0B0D] border border-white/12 text-xs text-zinc-200 cursor-pointer">
                          <input
                            type="checkbox"
                            class="w-4 h-4 accent-[#FFB300]"
                            [checked]="formTipos.includes(t.value)"
                            (change)="toggleTicketType(t.value)"
                          />
                          <span>{{ t.label }}</span>
                        </label>
                      }
                    </div>
                  </div>

                  <div class="space-y-2 pt-1">
                    <label
                      class="flex items-start gap-2.5 text-xs p-2.5 rounded-xl bg-[#0B0B0D] border border-white/10"
                      [class]="autoPrintCheckboxDisabled() ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'"
                    >
                      <input
                        type="checkbox"
                        [checked]="formAutoImprimir"
                        (change)="formAutoImprimir = $any($event.target).checked"
                        [disabled]="autoPrintCheckboxDisabled()"
                        data-testid="auto-imprimir-checkbox"
                        class="mt-0.5 w-4 h-4 accent-[#FFB300]"
                      />
                      <div>
                        <span class="font-bold text-white">Auto-imprimir al llegar tickets nuevos</span>
                        @if (autoPrintCheckboxDisabled()) {
                          <p class="text-[11px] text-amber-300 mt-0.5">
                            Bloqueado: primero archivá los {{ pendingCount() }} tickets pendientes históricos.
                          </p>
                        }
                      </div>
                    </label>

                    <label class="flex items-center gap-2.5 text-xs p-2.5 rounded-xl bg-[#0B0B0D] border border-white/10 cursor-pointer">
                      <input type="checkbox" class="w-4 h-4 accent-[#FFB300]" [(ngModel)]="formActivo" name="activo" />
                      <span class="text-zinc-200 font-semibold">Perfil activo</span>
                    </label>
                  </div>

                  <button
                    type="submit"
                    [disabled]="savingProfile()"
                    data-testid="save-profile-btn"
                    class="ops-btn-primary w-full text-xs uppercase tracking-wider"
                  >
                    {{ savingProfile() ? 'Guardando...' : 'Guardar perfil' }}
                  </button>
                </form>
              }
            </div>
          </section>

          <!-- Columna Cola de Tickets -->
          <section class="lg:col-span-7">
            <div class="ops-surface rounded-2xl p-4 space-y-4">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 class="text-sm font-bold uppercase tracking-wider text-white ops-tabular">
                    Cola de Tickets ({{ tickets().length }})
                  </h2>
                  <p class="text-xs text-zinc-400 ops-tabular mt-0.5">
                    Pendientes activos: {{ pendingCount() }}
                    @if (lastActivityAt(); as last) {
                      · Último lote: {{ last | date:'shortTime' }}
                    }
                  </p>
                </div>

                @if (selectedProfile()) {
                  <button
                    type="button"
                    (click)="processNow()"
                    [disabled]="processing()"
                    data-testid="claim-now-btn"
                    class="ops-btn-secondary px-3.5 text-xs"
                  >
                    Reclamar e imprimir lote
                  </button>
                }
              </div>

              <!-- Filtro rápido de cola -->
              <div class="flex items-center gap-1.5 overflow-x-auto scrollbar-hide pb-0.5">
                <button
                  type="button"
                  (click)="ticketFilter.set('all')"
                  class="min-h-[40px] px-3 rounded-xl text-xs font-bold border transition-colors cursor-pointer shrink-0 ops-tabular"
                  [class]="ticketFilter() === 'all' ? 'bg-[#FFB300] border-[#FFB300] text-[#09090B]' : 'bg-[#1B1B20] border-white/10 text-zinc-300'"
                >
                  Todos ({{ tickets().length }})
                </button>
                <button
                  type="button"
                  (click)="ticketFilter.set('pending')"
                  class="min-h-[40px] px-3 rounded-xl text-xs font-bold border transition-colors cursor-pointer shrink-0 ops-tabular"
                  [class]="ticketFilter() === 'pending' ? 'bg-[#FFB300] border-[#FFB300] text-[#09090B]' : 'bg-[#1B1B20] border-white/10 text-zinc-300'"
                >
                  Activos ({{ pendingQueueCount() }})
                </button>
                <button
                  type="button"
                  (click)="ticketFilter.set('error')"
                  class="min-h-[40px] px-3 rounded-xl text-xs font-bold border transition-colors cursor-pointer shrink-0 ops-tabular"
                  [class]="ticketFilter() === 'error' ? 'bg-rose-500/20 border-rose-500 text-rose-200' : 'bg-[#1B1B20] border-white/10 text-zinc-200'"
                >
                  Con error ({{ errorQueueCount() }})
                </button>
                <button
                  type="button"
                  (click)="ticketFilter.set('printed')"
                  class="min-h-[40px] px-3 rounded-xl text-xs font-bold border transition-colors cursor-pointer shrink-0 ops-tabular"
                  [class]="ticketFilter() === 'printed' ? 'bg-emerald-500/20 border-emerald-500 text-emerald-200' : 'bg-[#1B1B20] border-white/10 text-zinc-200'"
                >
                  Impresos ({{ printedQueueCount() }})
                </button>
              </div>

              @if (filteredTickets().length === 0) {
                <div class="rounded-xl border border-dashed border-white/12 bg-[#0B0B0D]/60 p-8 text-center text-xs text-zinc-400">
                  No hay tickets en esta vista.
                </div>
              } @else {
                <div class="space-y-2.5">
                  @for (ticket of filteredTickets(); track ticket.id) {
                    <article
                      [attr.data-testid]="'ticket-row-' + ticket.id"
                      class="rounded-xl border border-white/10 bg-[#1B1B20]/70 p-3.5 flex flex-col gap-3"
                    >
                      <div class="space-y-1.5 min-w-0">
                        <div class="flex items-center gap-2 flex-wrap">
                          <span class="font-bold text-sm text-white ops-tabular">
                            Orden #{{ ticket.payload_resumen?.numero_orden || ticket.order_id }}
                          </span>
                          <span class="px-2 py-0.5 rounded-md bg-white/8 text-[10px] font-bold uppercase text-zinc-300">
                            {{ formatTicketType(ticket.tipo) }}
                          </span>
                          @if (ticket.estacion_nombre || ticket.payload_resumen?.estacion_nombre) {
                            <span class="px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-500/25 text-[10px] font-bold text-amber-300">
                              {{ ticket.estacion_nombre || ticket.payload_resumen?.estacion_nombre }}
                            </span>
                          }
                          <span class="px-2 py-0.5 rounded-md bg-[#0B0B0D] border border-white/10 text-[10px] font-bold text-zinc-300 ops-tabular">
                            Ronda {{ ticket.ronda }}
                          </span>
                          @if (ticket.payload_resumen?.adicional) {
                            <span class="px-2 py-0.5 rounded-md bg-orange-500/15 border border-orange-500/30 text-[10px] font-bold uppercase text-orange-300">
                              Adicional
                            </span>
                          }
                          <span
                            class="px-2 py-0.5 rounded-md text-[10px] font-bold uppercase"
                            [class]="statusBadgeClass(ticket.estado_impresion)"
                          >
                            {{ ticket.estado_impresion }}
                          </span>
                        </div>

                        @if (ticket.payload_resumen?.tipo_servicio || ticket.payload_resumen?.numero_mesa || ticket.payload_resumen?.mesa_nombre || ticket.payload_resumen?.order_item_ids?.length) {
                          <p class="text-xs text-zinc-300 font-medium ops-tabular">
                            @if (ticket.payload_resumen?.tipo_servicio) {
                              <span>{{ ticket.payload_resumen?.tipo_servicio }}</span>
                            }
                            @if (ticket.payload_resumen?.numero_mesa || ticket.payload_resumen?.mesa_nombre) {
                              <span> · Mesa {{ ticket.payload_resumen?.numero_mesa || ticket.payload_resumen?.mesa_nombre }}</span>
                            }
                            @if (ticket.payload_resumen?.zona_nombre) {
                              <span> ({{ ticket.payload_resumen?.zona_nombre }})</span>
                            }
                            @if (ticket.payload_resumen?.order_item_ids?.length) {
                              <span> · {{ ticket.payload_resumen?.order_item_ids?.length }} ítems</span>
                            }
                          </p>
                        }

                        <p class="text-[11px] text-zinc-400 ops-tabular">
                          Ticket #{{ ticket.id }} · Intentos: {{ ticket.intentos_impresion }} · {{ ticket.created_at | date:'short' }}
                          @if (ticket.transporte_usado) {
                            · Vía {{ ticket.transporte_usado }}
                          }
                          @if (ticket.impreso_en) {
                            · Impreso {{ ticket.impreso_en | date:'HH:mm' }}
                          } @else if (ticket.enviado_en) {
                            · Enviado {{ ticket.enviado_en | date:'HH:mm' }}
                          } @else if (ticket.reclamado_en) {
                            · Reclamado {{ ticket.reclamado_en | date:'HH:mm' }}
                          }
                        </p>

                        @if (ticket.payload_resumen?.nota_general) {
                          <p class="text-xs text-amber-200/90 bg-amber-500/10 border border-amber-500/20 rounded-lg px-2.5 py-1.5">
                            Nota: "{{ ticket.payload_resumen?.nota_general }}"
                          </p>
                        }

                        @if (ticket.ultimo_error) {
                          <p class="text-xs text-rose-300 font-medium bg-rose-500/10 border border-rose-500/25 rounded-lg px-2.5 py-1.5">
                            Error: {{ ticket.ultimo_error }}
                          </p>
                        }
                      </div>

                      <div class="flex flex-wrap items-center gap-2 pt-1 border-t border-white/8">
                        @if (ticket.estado_impresion === 'error' || ticket.estado_impresion === 'enviado' || ticket.estado_impresion === 'reclamado') {
                          <button
                            type="button"
                            (click)="requeue(ticket.id)"
                            [attr.data-testid]="'requeue-btn-' + ticket.id"
                            class="ops-btn-secondary px-3 text-xs"
                          >
                            <lucide-icon name="rotate-ccw" class="w-3.5 h-3.5" />
                            <span>Reencolar</span>
                          </button>
                        }

                        @if (ticket.estado_impresion === 'enviado' || ticket.estado_impresion === 'pendiente' || ticket.estado_impresion === 'reclamado') {
                          <button
                            type="button"
                            (click)="confirmManually(ticket)"
                            [attr.data-testid]="'confirm-btn-' + ticket.id"
                            class="min-h-[44px] px-3 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-xs font-bold text-emerald-200 flex items-center gap-1.5 cursor-pointer"
                          >
                            <lucide-icon name="check-circle-2" class="w-3.5 h-3.5" />
                            <span>Confirmar impreso</span>
                          </button>
                        }

                        @if (ticket.estado_impresion !== 'impreso' && ticket.estado_impresion !== 'archivado_historico') {
                          <button
                            type="button"
                            (click)="printNow(ticket)"
                            [disabled]="processing()"
                            [attr.data-testid]="'print-now-btn-' + ticket.id"
                            class="ops-btn-primary px-3.5 text-xs ml-auto"
                          >
                            <lucide-icon name="printer" class="w-3.5 h-3.5" />
                            <span>Imprimir ahora</span>
                          </button>
                        }
                      </div>
                    </article>
                  }
                </div>
              }
            </div>
          </section>
        </div>
      </main>
    </div>
  `,
})
export class PrintStationPage implements OnInit {
  readonly queueService = inject(TicketQueueService);
  private readonly ticketService = inject(TicketService);
  private readonly toastService = inject(ToastService);

  readonly profiles = this.queueService.profiles;
  readonly stations = this.queueService.stations;
  readonly selectedProfileId = this.queueService.selectedProfileId;
  readonly selectedProfile = this.queueService.selectedProfile;
  readonly tickets = this.queueService.tickets;
  readonly pendingCount = this.queueService.pendingCount;
  readonly isRunning = this.queueService.isRunning;
  readonly loading = this.queueService.loading;
  readonly processing = this.queueService.processing;
  readonly error = this.queueService.error;
  readonly lastActivityAt = this.queueService.lastActivityAt;
  readonly canManageProfiles = this.queueService.canManageProfiles;
  readonly canArchivePending = this.queueService.canArchivePending;

  readonly isBluetoothConnected = this.ticketService.isBluetoothConnected;
  readonly selectedDeviceName = this.ticketService.selectedDeviceName;

  readonly archiving = signal(false);
  readonly savingProfile = signal(false);
  readonly formOpen = signal(false);
  readonly formId = signal<number | undefined>(undefined);
  readonly editingAutoImprimirOrig = signal(false);
  readonly ticketFilter = signal<'all' | 'pending' | 'error' | 'printed'>('all');

  readonly pendingQueueCount = computed(() =>
    this.tickets().filter((t) =>
      t.estado_impresion === 'pendiente' ||
      t.estado_impresion === 'reclamado' ||
      t.estado_impresion === 'enviado'
    ).length
  );
  readonly errorQueueCount = computed(() =>
    this.tickets().filter((t) => t.estado_impresion === 'error').length
  );
  readonly printedQueueCount = computed(() =>
    this.tickets().filter((t) => t.estado_impresion === 'impreso').length
  );
  readonly filteredTickets = computed(() => {
    const mode = this.ticketFilter();
    const list = this.tickets();
    if (mode === 'pending') {
      return list.filter((t) =>
        t.estado_impresion === 'pendiente' ||
        t.estado_impresion === 'reclamado' ||
        t.estado_impresion === 'enviado'
      );
    }
    if (mode === 'error') {
      return list.filter((t) => t.estado_impresion === 'error');
    }
    if (mode === 'printed') {
      return list.filter((t) => t.estado_impresion === 'impreso');
    }
    return list;
  });

  readonly autoPrintCheckboxDisabled = computed(
    () => this.pendingCount() > 0 && !this.editingAutoImprimirOrig()
  );

  formNombre = '';
  formTransporte: PrintTransport = 'web';
  formEstacionId: number | null = null;
  formTipos: TicketType[] = ['ticket_cocina', 'ticket_llevar'];
  formAnchoPapel: 58 | 80 = 58;
  formCopias = 1;
  formAutoImprimir = false;
  formActivo = true;

  readonly availableTicketTypes: readonly { value: TicketType; label: string }[] = [
    { value: 'ticket_cocina', label: 'Cocina' },
    { value: 'ticket_llevar', label: 'Para llevar' },
    { value: 'cuenta', label: 'Cuenta cliente' },
  ];

  ngOnInit(): void {
    void this.queueService.loadAll();
  }

  refresh(): void {
    void this.queueService.loadAll();
  }

  selectProfile(id: number): void {
    this.queueService.selectProfile(id);
  }

  scanBluetooth(): void {
    void this.ticketService.scanDevices();
  }

  async toggleStation(): Promise<void> {
    if (this.isRunning()) {
      this.queueService.stopStation();
      this.toastService.show('Estación detenida.', 'info');
      return;
    }

    const res = await this.queueService.startStation();
    if (!res.started) {
      this.toastService.show(res.error || 'No se pudo iniciar la estación.', 'error');
    } else {
      this.toastService.show('Estación impresora iniciada en vivo.', 'success');
    }
  }

  async archivePending(): Promise<void> {
    this.archiving.set(true);
    try {
      const res = await this.queueService.archivePendingTickets();
      if (!res.success) {
        this.toastService.show(res.error || 'No se pudieron archivar pendientes.', 'error');
      }
    } finally {
      this.archiving.set(false);
    }
  }

  openNewProfileForm(): void {
    this.formId.set(undefined);
    this.editingAutoImprimirOrig.set(false);
    this.formNombre = '';
    this.formTransporte = 'web';
    this.formEstacionId = null;
    this.formTipos = ['ticket_cocina', 'ticket_llevar'];
    this.formAnchoPapel = 58;
    this.formCopias = 1;
    this.formAutoImprimir = false;
    this.formActivo = true;
    this.formOpen.set(true);
  }

  editProfile(profile: PrintStationConfig): void {
    this.formId.set(profile.id);
    this.editingAutoImprimirOrig.set(profile.auto_imprimir);
    this.formNombre = profile.nombre_dispositivo;
    this.formTransporte = profile.transporte;
    this.formEstacionId = profile.estacion_cocina_id;
    this.formTipos = [...profile.tipos_ticket];
    this.formAnchoPapel = profile.ancho_papel_mm;
    this.formCopias = profile.copias;
    this.formAutoImprimir = profile.auto_imprimir;
    this.formActivo = profile.activo;
    this.formOpen.set(true);
  }

  toggleTicketType(type: TicketType): void {
    if (this.formTipos.includes(type)) {
      if (this.formTipos.length > 1) {
        this.formTipos = this.formTipos.filter((t) => t !== type);
      }
      return;
    }
    this.formTipos = [...this.formTipos, type];
  }

  async saveProfile(): Promise<void> {
    this.savingProfile.set(true);
    try {
      const res = await this.queueService.saveProfile({
        id: this.formId(),
        nombre_dispositivo: this.formNombre,
        transporte: this.formTransporte,
        estacion_cocina_id: this.formEstacionId,
        tipos_ticket: this.formTipos,
        ancho_papel_mm: this.formAnchoPapel,
        auto_imprimir: this.formAutoImprimir,
        copias: this.formCopias,
        activo: this.formActivo,
      });

      if (!res.success) {
        this.toastService.show(res.error || 'No se pudo guardar el perfil.', 'error');
        return;
      }

      this.formOpen.set(false);
      this.toastService.show('Perfil de impresora guardado.', 'success');
    } finally {
      this.savingProfile.set(false);
    }
  }

  async removeProfile(id: number): Promise<void> {
    const res = await this.queueService.deleteProfile(id);
    if (!res.success) {
      this.toastService.show(res.error || 'No se pudo eliminar el perfil.', 'error');
    } else {
      this.toastService.show('Perfil eliminado.', 'success');
    }
  }

  async processNow(): Promise<void> {
    await this.queueService.claimAndProcessPending();
  }

  async requeue(ticketId: number): Promise<void> {
    const res = await this.queueService.requeueTicket(ticketId);
    if (!res.success) {
      this.toastService.show(res.error || 'No se pudo reencolar.', 'error');
    } else {
      this.toastService.show('Ticket reencolado.', 'success');
    }
  }

  async confirmManually(ticket: QueuedTicketRow): Promise<void> {
    const transporte = ticket.transporte_usado ?? this.selectedProfile()?.transporte ?? 'web';
    const res = await this.queueService.confirmTicketManually(ticket.id, transporte);
    if (!res.success) {
      this.toastService.show(res.error || 'No se pudo confirmar.', 'error');
    } else {
      this.toastService.show('Ticket confirmado como impreso.', 'success');
    }
  }

  async printNow(ticket: QueuedTicketRow): Promise<void> {
    const res = await this.queueService.printSingleTicketNow(ticket);
    if (!res.success) {
      this.toastService.show(res.error || 'No se pudo imprimir el ticket.', 'error');
    } else {
      this.toastService.show('Ticket enviado a impresión.', 'success');
    }
  }

  formatTicketType(tipo: TicketType): string {
    switch (tipo) {
      case 'ticket_cocina':
        return 'Cocina';
      case 'ticket_llevar':
        return 'Para llevar';
      case 'cuenta':
        return 'Cuenta';
    }
  }

  statusBadgeClass(status: TicketPrintStatus): string {
    switch (status) {
      case 'impreso':
        return 'bg-emerald-500/15 text-emerald-300';
      case 'enviado':
        return 'bg-cyan-500/15 text-cyan-300';
      case 'reclamado':
        return 'bg-amber-500/20 text-amber-300';
      case 'error':
        return 'bg-rose-500/20 text-rose-300';
      default:
        return 'bg-zinc-800 text-zinc-300';
    }
  }
}
