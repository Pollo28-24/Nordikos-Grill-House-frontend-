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

    <div class="min-h-screen bg-[#0D0D10] text-[#F5F5F5] pb-16">
      <main class="max-w-7xl mx-auto px-3 sm:px-6 py-5 space-y-5">
        <!-- Header -->
        <section class="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div class="flex items-center gap-3 min-w-0">
            <div class="w-11 h-11 rounded-2xl bg-amber-500/15 border border-amber-500/35 flex items-center justify-center shrink-0">
              <lucide-icon name="printer" class="w-6 h-6 text-[#FFB300]" />
            </div>
            <div class="min-w-0">
              <div class="flex items-center gap-2.5 flex-wrap">
                <h1 class="text-2xl sm:text-3xl font-black tracking-tight text-white">
                  Estación Impresora
                </h1>
                <span
                  data-testid="station-status-pill"
                  class="px-2.5 py-1 rounded-full text-[11px] font-black uppercase tracking-wider border"
                  [class]="isRunning()
                    ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                    : 'bg-zinc-800 border-white/10 text-zinc-400'"
                >
                  {{ isRunning() ? 'Estación Activa' : 'Estación Detenida' }}
                </span>
              </div>
              <p class="text-xs sm:text-sm text-zinc-400">
                Cola de impresión térmica y web en vivo (ADR-009: Bluetooth, RawBT, Web y Desktop).
              </p>
            </div>
          </div>

          <div class="flex flex-wrap items-center gap-2">
            <button
              type="button"
              (click)="scanBluetooth()"
              data-testid="station-bt-btn"
              class="h-10 px-3 rounded-xl border text-xs font-bold flex items-center gap-1.5 cursor-pointer transition"
              [class]="isBluetoothConnected()
                ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-200'
                : 'bg-white/[0.04] border-white/10 text-zinc-300 hover:bg-white/[0.08]'"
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
              class="h-10 px-4 rounded-xl text-xs font-black uppercase tracking-wider flex items-center gap-1.5 cursor-pointer transition disabled:opacity-40"
              [class]="isRunning()
                ? 'bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/40 text-rose-200'
                : 'bg-[#FFB300] hover:bg-[#FFB300]/90 text-zinc-950'"
            >
              <lucide-icon [name]="isRunning() ? 'square' : 'play'" class="w-4 h-4" />
              <span>{{ isRunning() ? 'Detener estación' : 'Iniciar estación' }}</span>
            </button>

            <button
              type="button"
              (click)="refresh()"
              [disabled]="loading() || processing()"
              data-testid="station-refresh-btn"
              class="h-10 px-3.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-zinc-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer transition disabled:opacity-50"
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
                <h2 class="text-sm font-extrabold text-amber-200">
                  Archivo histórico requerido antes de auto-impresión
                </h2>
                <p class="text-xs text-amber-100/80">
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
                class="h-10 px-4 rounded-xl bg-amber-400 hover:bg-amber-300 text-zinc-950 font-black text-xs uppercase tracking-wider flex items-center gap-1.5 shrink-0 cursor-pointer transition disabled:opacity-50"
              >
                <lucide-icon name="archive" class="w-4 h-4" />
                <span>{{ archiving() ? 'Archivando...' : 'Archivar pendientes históricos' }}</span>
              </button>
            } @else {
              <span class="text-[11px] font-semibold text-amber-200/80 shrink-0">
                Solicitá a Caja o Gerencia archivar pendientes
              </span>
            }
          </section>
        }

        @if (error()) {
          <div class="rounded-2xl border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
            {{ error() }}
          </div>
        }

        <div class="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <!-- Columna Perfiles -->
          <section class="lg:col-span-5 space-y-4">
            <div class="bg-[#16161B] border border-white/10 rounded-2xl p-4 space-y-4">
              <div class="flex items-center justify-between gap-2">
                <div>
                  <h2 class="text-sm font-black uppercase tracking-wider text-white">
                    Perfiles de Estación
                  </h2>
                  <p class="text-xs text-zinc-400">
                    Configuración de transporte, papel, estación y copias.
                  </p>
                </div>

                @if (canManageProfiles()) {
                  <button
                    type="button"
                    (click)="openNewProfileForm()"
                    data-testid="new-profile-btn"
                    class="h-9 px-3 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-xs font-bold text-white flex items-center gap-1.5 cursor-pointer"
                  >
                    <lucide-icon name="plus" class="w-4 h-4 text-[#FFB300]" />
                    <span>Nuevo</span>
                  </button>
                }
              </div>

              @if (profiles().length === 0) {
                <div class="rounded-xl border border-dashed border-white/10 p-4 text-center text-xs text-zinc-400">
                  No hay perfiles cargados en <code class="text-zinc-300">configuracion_impresion</code>.
                  @if (canManageProfiles()) {
                    Creá uno para operar esta terminal como estación.
                  }
                </div>
              } @else {
                <div class="space-y-2.5">
                  @for (profile of profiles(); track profile.id) {
                    <div
                      class="rounded-xl border p-3 transition"
                      [class]="selectedProfileId() === profile.id
                        ? 'bg-amber-500/10 border-amber-500/45'
                        : 'bg-zinc-900/60 border-white/10 hover:border-white/20'"
                    >
                      <div class="flex items-start justify-between gap-2">
                        <button
                          type="button"
                          (click)="selectProfile(profile.id)"
                          class="text-left min-w-0 flex-1 cursor-pointer"
                        >
                          <div class="flex items-center gap-2 flex-wrap">
                            <span class="font-bold text-sm text-white truncate">
                              {{ profile.nombre_dispositivo }}
                            </span>
                            <span class="px-2 py-0.5 rounded-md bg-white/[0.06] text-[10px] font-bold uppercase text-zinc-300">
                              {{ profile.transporte }} · {{ profile.ancho_papel_mm }}mm
                            </span>
                            @if (profile.auto_imprimir) {
                              <span class="px-2 py-0.5 rounded-md bg-emerald-500/15 text-[10px] font-bold text-emerald-300">
                                Auto ON
                              </span>
                            }
                            @if (!profile.activo) {
                              <span class="px-2 py-0.5 rounded-md bg-zinc-800 text-[10px] font-bold text-zinc-400">
                                Inactivo
                              </span>
                            }
                          </div>
                          <p class="text-[11px] text-zinc-400 mt-1">
                            Estación: {{ profile.estaciones_cocina?.nombre || 'Todas' }} · Copias: {{ profile.copias }} · Tipos: {{ profile.tipos_ticket.join(', ') }}
                          </p>
                        </button>

                        @if (canManageProfiles()) {
                          <div class="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              (click)="editProfile(profile)"
                              title="Editar perfil"
                              class="p-1.5 rounded-lg hover:bg-white/10 text-zinc-400 hover:text-white cursor-pointer"
                            >
                              <lucide-icon name="pencil" class="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              (click)="removeProfile(profile.id)"
                              title="Eliminar perfil"
                              class="p-1.5 rounded-lg hover:bg-rose-500/15 text-zinc-400 hover:text-rose-300 cursor-pointer"
                            >
                              <lucide-icon name="trash-2" class="w-3.5 h-3.5" />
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
                  class="pt-3 border-t border-white/10 space-y-3"
                >
                  <div class="flex items-center justify-between">
                    <h3 class="text-xs font-black uppercase tracking-wider text-[#FFB300]">
                      {{ formId() ? 'Editar perfil' : 'Nuevo perfil de estación' }}
                    </h3>
                    <button
                      type="button"
                      (click)="formOpen.set(false)"
                      class="text-xs text-zinc-400 hover:text-white cursor-pointer"
                    >
                      Cancelar
                    </button>
                  </div>

                  <div>
                    <label class="block text-[11px] font-bold text-zinc-400 mb-1">Nombre de estación</label>
                    <input
                      type="text"
                      [(ngModel)]="formNombre"
                      name="nombre_dispositivo"
                      required
                      placeholder="Ej. Impresora Parrilla 80mm"
                      class="w-full h-9 px-3 rounded-xl bg-zinc-900 border border-white/10 text-xs text-white focus:outline-none focus:border-[#FFB300]"
                    />
                  </div>

                  <div class="grid grid-cols-2 gap-2.5">
                    <div>
                      <label class="block text-[11px] font-bold text-zinc-400 mb-1">Transporte</label>
                      <select
                        [(ngModel)]="formTransporte"
                        name="transporte"
                        class="w-full h-9 px-2.5 rounded-xl bg-zinc-900 border border-white/10 text-xs text-white"
                      >
                        <option value="web">Web / Navegador</option>
                        <option value="rawbt">RawBT (Android)</option>
                        <option value="bluetooth">Bluetooth ESC/POS</option>
                        <option value="desktop">Desktop</option>
                      </select>
                    </div>

                    <div>
                      <label class="block text-[11px] font-bold text-zinc-400 mb-1">Estación cocina</label>
                      <select
                        [(ngModel)]="formEstacionId"
                        name="estacion_cocina_id"
                        class="w-full h-9 px-2.5 rounded-xl bg-zinc-900 border border-white/10 text-xs text-white"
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
                      <label class="block text-[11px] font-bold text-zinc-400 mb-1">Ancho papel</label>
                      <select
                        [(ngModel)]="formAnchoPapel"
                        name="ancho_papel_mm"
                        class="w-full h-9 px-2.5 rounded-xl bg-zinc-900 border border-white/10 text-xs text-white"
                      >
                        <option [ngValue]="58">58 mm</option>
                        <option [ngValue]="80">80 mm</option>
                      </select>
                    </div>

                    <div>
                      <label class="block text-[11px] font-bold text-zinc-400 mb-1">Copias (1-5)</label>
                      <input
                        type="number"
                        min="1"
                        max="5"
                        [(ngModel)]="formCopias"
                        name="copias"
                        class="w-full h-9 px-3 rounded-xl bg-zinc-900 border border-white/10 text-xs text-white"
                      />
                    </div>
                  </div>

                  <div>
                    <span class="block text-[11px] font-bold text-zinc-400 mb-1.5">Tipos de ticket</span>
                    <div class="flex flex-wrap gap-2">
                      @for (t of availableTicketTypes; track t.value) {
                        <label class="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-zinc-900 border border-white/10 text-xs text-zinc-200 cursor-pointer">
                          <input
                            type="checkbox"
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
                      class="flex items-start gap-2 text-xs"
                      [class]="autoPrintCheckboxDisabled() ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'"
                    >
                      <input
                        type="checkbox"
                        [checked]="formAutoImprimir"
                        (change)="formAutoImprimir = $any($event.target).checked"
                        [disabled]="autoPrintCheckboxDisabled()"
                        data-testid="auto-imprimir-checkbox"
                        class="mt-0.5"
                      />
                      <div>
                        <span class="font-bold text-white">Auto-imprimir al llegar tickets nuevos</span>
                        @if (autoPrintCheckboxDisabled()) {
                          <p class="text-[11px] text-amber-300">
                            Bloqueado: primero archivá los {{ pendingCount() }} tickets pendientes históricos.
                          </p>
                        }
                      </div>
                    </label>

                    <label class="flex items-center gap-2 text-xs cursor-pointer">
                      <input type="checkbox" [(ngModel)]="formActivo" name="activo" />
                      <span class="text-zinc-300">Perfil activo</span>
                    </label>
                  </div>

                  <button
                    type="submit"
                    [disabled]="savingProfile()"
                    data-testid="save-profile-btn"
                    class="w-full h-10 rounded-xl bg-[#FFB300] hover:bg-[#FFB300]/90 text-zinc-950 font-black text-xs uppercase tracking-wider cursor-pointer disabled:opacity-50"
                  >
                    {{ savingProfile() ? 'Guardando...' : 'Guardar perfil' }}
                  </button>
                </form>
              }
            </div>
          </section>

          <!-- Columna Cola de Tickets -->
          <section class="lg:col-span-7">
            <div class="bg-[#16161B] border border-white/10 rounded-2xl p-4 space-y-4">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 class="text-sm font-black uppercase tracking-wider text-white">
                    Cola de Tickets ({{ tickets().length }})
                  </h2>
                  <p class="text-xs text-zinc-400">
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
                    class="h-9 px-3 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-xs font-bold text-zinc-100 cursor-pointer disabled:opacity-50"
                  >
                    Reclamar e imprimir lote
                  </button>
                }
              </div>

              @if (tickets().length === 0) {
                <div class="rounded-xl border border-dashed border-white/10 p-8 text-center text-xs text-zinc-400">
                  No hay tickets recientes fuera de archivo histórico.
                </div>
              } @else {
                <div class="space-y-2.5">
                  @for (ticket of tickets(); track ticket.id) {
                    <article
                      [attr.data-testid]="'ticket-row-' + ticket.id"
                      class="rounded-xl border border-white/10 bg-zinc-900/70 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div class="space-y-1 min-w-0">
                        <div class="flex items-center gap-2 flex-wrap">
                          <span class="font-black text-sm text-white">
                            Orden #{{ ticket.payload_resumen?.numero_orden || ticket.order_id }}
                          </span>
                          <span class="px-2 py-0.5 rounded-md bg-white/[0.06] text-[10px] font-bold uppercase text-zinc-300">
                            {{ formatTicketType(ticket.tipo) }}
                          </span>
                          @if (ticket.estacion_nombre || ticket.payload_resumen?.estacion_nombre) {
                            <span class="px-2 py-0.5 rounded-md bg-amber-500/15 text-[10px] font-bold text-amber-300">
                              {{ ticket.estacion_nombre || ticket.payload_resumen?.estacion_nombre }}
                            </span>
                          }
                          <span class="px-2 py-0.5 rounded-md bg-zinc-800 text-[10px] font-bold text-zinc-300">
                            Ronda {{ ticket.ronda }}
                          </span>
                          <span
                            class="px-2 py-0.5 rounded-md text-[10px] font-black uppercase"
                            [class]="statusBadgeClass(ticket.estado_impresion)"
                          >
                            {{ ticket.estado_impresion }}
                          </span>
                        </div>

                        <p class="text-[11px] text-zinc-400">
                          Ticket #{{ ticket.id }} · Intentos: {{ ticket.intentos_impresion }} · {{ ticket.created_at | date:'short' }}
                          @if (ticket.transporte_usado) {
                            · Vía {{ ticket.transporte_usado }}
                          }
                        </p>

                        @if (ticket.ultimo_error) {
                          <p class="text-[11px] text-rose-300 font-medium">
                            Error: {{ ticket.ultimo_error }}
                          </p>
                        }
                      </div>

                      <div class="flex flex-wrap items-center gap-1.5 shrink-0">
                        @if (ticket.estado_impresion === 'error' || ticket.estado_impresion === 'enviado' || ticket.estado_impresion === 'reclamado') {
                          <button
                            type="button"
                            (click)="requeue(ticket.id)"
                            [attr.data-testid]="'requeue-btn-' + ticket.id"
                            class="h-8 px-2.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-[11px] font-bold text-zinc-200 flex items-center gap-1 cursor-pointer"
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
                            class="h-8 px-2.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-[11px] font-bold text-emerald-200 flex items-center gap-1 cursor-pointer"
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
                            class="h-8 px-2.5 rounded-lg bg-[#FFB300] hover:bg-[#FFB300]/90 text-zinc-950 text-[11px] font-black flex items-center gap-1 cursor-pointer disabled:opacity-50"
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
