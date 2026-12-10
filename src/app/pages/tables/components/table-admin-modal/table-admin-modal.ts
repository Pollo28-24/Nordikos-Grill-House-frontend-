import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  input,
  output,
  signal,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { LucideAngularModule } from 'lucide-angular';
import {
  MesaAdminPayload,
  MesaOperativa,
  ZonaAdminPayload,
  ZonaMesa,
} from '@core/models/table.model';

export type TableAdminModalTab = 'table' | 'zones';

export interface SaveTableAdminEvent {
  mesaId: number | null;
  payload: MesaAdminPayload;
}

export interface SaveZoneAdminEvent {
  zonaId: number | null;
  payload: ZonaAdminPayload;
}

@Component({
  selector: 'app-table-admin-modal',
  standalone: true,
  imports: [CommonModule, LucideAngularModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (open()) {
      <div
        class="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/80 backdrop-blur-sm"
        (click)="onBackdropClick()"
      >
        <div
          class="w-full max-w-xl bg-[#18181B] border border-white/15 rounded-2xl shadow-2xl overflow-hidden max-h-[92vh] flex flex-col"
          (click)="$event.stopPropagation()"
        >
          <!-- Header -->
          <div class="px-5 py-4 border-b border-white/10 bg-black/30 flex items-center justify-between gap-3 shrink-0">
            <div class="min-w-0">
              <span class="text-[10px] font-extrabold uppercase tracking-widest text-[#FFB300]">
                Configuración de Salón
              </span>
              <h2 class="text-lg sm:text-xl font-black text-white truncate">
                @if (activeTab() === 'zones') {
                  Administrar Zonas y Áreas
                } @else if (editingTable(); as mesa) {
                  Editar {{ mesa.numero }} ({{ mesa.nombre || 'Mesa' }})
                } @else {
                  Nueva Mesa
                }
              </h2>
            </div>

            <button
              type="button"
              (click)="closeModal.emit()"
              [disabled]="saving()"
              aria-label="Cerrar configuración"
              class="w-9 h-9 rounded-xl bg-white/5 hover:bg-white/10 text-zinc-400 hover:text-white flex items-center justify-center cursor-pointer transition shrink-0 disabled:opacity-40"
            >
              <lucide-icon name="x" class="w-4 h-4" />
            </button>
          </div>

          <!-- Pestañas -->
          <div class="px-5 pt-3 flex items-center gap-2 border-b border-white/10 bg-black/20 shrink-0">
            <button
              type="button"
              (click)="switchTab('table')"
              class="px-3.5 py-2 text-xs font-bold border-b-2 transition cursor-pointer flex items-center gap-1.5"
              [class]="activeTab() === 'table'
                ? 'border-[#FFB300] text-[#FFB300]'
                : 'border-transparent text-zinc-400 hover:text-zinc-200'"
            >
              <lucide-icon name="armchair" class="w-3.5 h-3.5" />
              <span>{{ editingTable() ? 'Editar Mesa' : 'Mesa' }}</span>
            </button>

            <button
              type="button"
              (click)="switchTab('zones')"
              class="px-3.5 py-2 text-xs font-bold border-b-2 transition cursor-pointer flex items-center gap-1.5"
              [class]="activeTab() === 'zones'
                ? 'border-[#FFB300] text-[#FFB300]'
                : 'border-transparent text-zinc-400 hover:text-zinc-200'"
            >
              <lucide-icon name="layers" class="w-3.5 h-3.5" />
              <span>Zonas ({{ zones().length }})</span>
            </button>
          </div>

          <!-- Cuerpo scrolleable -->
          <div class="p-5 overflow-y-auto space-y-4">
            @if (localError() || errorMessage()) {
              <div class="p-3 rounded-xl bg-red-500/10 border border-red-500/30 text-red-200 text-xs font-medium flex items-start gap-2">
                <lucide-icon name="alert-circle" class="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                <span>{{ localError() || errorMessage() }}</span>
              </div>
            }

            @if (activeTab() === 'table') {
              <form (submit)="submitTable($event)" class="space-y-4">
                <div>
                  <label class="block text-xs font-bold text-zinc-300 mb-1.5">
                    Zona / Salón *
                  </label>
                  <select
                    [value]="tableZoneId() ?? ''"
                    (change)="onSelectTableZone($any($event.target).value)"
                    class="w-full h-11 px-3 rounded-xl bg-black/50 border border-white/15 text-white text-sm font-medium focus:border-[#FFB300] focus:outline-none"
                    data-testid="table-admin-zone-select"
                  >
                    @for (z of selectableZones(); track z.id) {
                      <option [value]="z.id">
                        {{ z.nombre }}{{ z.activa ? '' : ' (Inactiva)' }}
                      </option>
                    }
                  </select>
                </div>

                <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label class="block text-xs font-bold text-zinc-300 mb-1.5">
                      Código / Número de mesa *
                    </label>
                    <input
                      type="text"
                      maxlength="20"
                      [value]="tableNumero()"
                      (input)="tableNumero.set($any($event.target).value)"
                      placeholder="Ej. M1, T4, VIP-1"
                      class="w-full h-11 px-3 rounded-xl bg-black/50 border border-white/15 text-white text-sm font-semibold focus:border-[#FFB300] focus:outline-none"
                      data-testid="table-admin-numero-input"
                    />
                  </div>

                  <div>
                    <label class="block text-xs font-bold text-zinc-300 mb-1.5">
                      Capacidad (personas) *
                    </label>
                    <input
                      type="number"
                      min="1"
                      max="40"
                      [value]="tableCapacidad()"
                      (input)="tableCapacidad.set($any($event.target).value)"
                      class="w-full h-11 px-3 rounded-xl bg-black/50 border border-white/15 text-white text-sm font-semibold tabular-nums focus:border-[#FFB300] focus:outline-none"
                      data-testid="table-admin-capacidad-input"
                    />
                  </div>
                </div>

                <div>
                  <label class="block text-xs font-bold text-zinc-300 mb-1.5">
                    Nombre descriptivo (opcional)
                  </label>
                  <input
                    type="text"
                    maxlength="60"
                    [value]="tableNombre()"
                    (input)="tableNombre.set($any($event.target).value)"
                    placeholder="Ej. Mesa 1, Terraza Esquina, Mesa Ventana"
                    class="w-full h-11 px-3 rounded-xl bg-black/50 border border-white/15 text-white text-sm font-medium focus:border-[#FFB300] focus:outline-none"
                    data-testid="table-admin-nombre-input"
                  />
                  <p class="text-[11px] text-zinc-500 mt-1">
                    Si lo dejas vacío al crear, se generará automáticamente como "Mesa {{ tableNumero() || '...' }}".
                  </p>
                </div>

                @if (editingTable(); as mesa) {
                  <div class="rounded-xl bg-black/30 border border-white/10 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <p class="text-xs font-bold text-zinc-200">
                        Visibilidad operativa de la mesa
                      </p>
                      <p class="text-[11px] text-zinc-400">
                        Desactivar la oculta del salón y del selector POS sin perder historial.
                      </p>
                    </div>
                    <button
                      type="button"
                      [disabled]="saving()"
                      (click)="requestToggleActive(mesa)"
                      class="h-9 px-3 rounded-lg border text-xs font-bold cursor-pointer transition shrink-0 flex items-center justify-center gap-1.5 disabled:opacity-50"
                      [class]="mesa.activa
                        ? 'bg-red-500/10 hover:bg-red-500/20 border-red-500/30 text-red-300'
                        : 'bg-emerald-500/15 hover:bg-emerald-500/25 border-emerald-500/30 text-emerald-300'"
                      data-testid="table-admin-toggle-active-btn"
                    >
                      <lucide-icon [name]="mesa.activa ? 'trash-2' : 'rotate-ccw'" class="w-3.5 h-3.5" />
                      <span>{{ mesa.activa ? 'Quitar del salón' : 'Reactivar mesa' }}</span>
                    </button>
                  </div>
                }

                <div class="pt-2 flex flex-col-reverse sm:flex-row sm:justify-end gap-2.5">
                  <button
                    type="button"
                    (click)="closeModal.emit()"
                    [disabled]="saving()"
                    class="h-11 px-4 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/10 text-zinc-300 text-xs font-bold cursor-pointer transition disabled:opacity-50"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    [disabled]="saving() || selectableZones().length === 0"
                    class="h-11 px-5 rounded-xl bg-[#FFB300] hover:bg-[#FFA000] text-zinc-950 text-xs font-black cursor-pointer transition flex items-center justify-center gap-2 disabled:opacity-50"
                    data-testid="table-admin-save-btn"
                  >
                    @if (saving()) {
                      <lucide-icon name="loader-2" class="w-4 h-4 animate-spin" />
                    } @else {
                      <lucide-icon name="save" class="w-4 h-4" />
                    }
                    <span>{{ editingTable() ? 'Guardar cambios' : 'Crear mesa' }}</span>
                  </button>
                </div>
              </form>
            } @else {
              <!-- Gestión de Zonas -->
              <form (submit)="submitZone($event)" class="rounded-xl bg-black/30 border border-white/10 p-4 space-y-3">
                <div class="flex items-center justify-between gap-2">
                  <h3 class="text-xs font-extrabold uppercase tracking-wider text-zinc-300">
                    {{ editingZoneId() ? 'Editar zona' : 'Crear nueva zona' }}
                  </h3>
                  @if (editingZoneId()) {
                    <button
                      type="button"
                      (click)="resetZoneForm()"
                      class="text-[11px] font-bold text-[#FFB300] hover:underline cursor-pointer"
                    >
                      + Crear nueva
                    </button>
                  }
                </div>

                <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div class="sm:col-span-2">
                    <label class="block text-[11px] font-bold text-zinc-400 mb-1">
                      Nombre de la zona *
                    </label>
                    <input
                      type="text"
                      maxlength="80"
                      [value]="zoneNombre()"
                      (input)="zoneNombre.set($any($event.target).value)"
                      placeholder="Ej. Salón Principal, Terraza, VIP"
                      class="w-full h-10 px-3 rounded-xl bg-black/50 border border-white/15 text-white text-sm font-semibold focus:border-[#FFB300] focus:outline-none"
                      data-testid="zone-admin-nombre-input"
                    />
                  </div>
                  <div>
                    <label class="block text-[11px] font-bold text-zinc-400 mb-1">
                      Orden visual
                    </label>
                    <input
                      type="number"
                      [value]="zoneOrden()"
                      (input)="zoneOrden.set($any($event.target).value)"
                      class="w-full h-10 px-3 rounded-xl bg-black/50 border border-white/15 text-white text-sm font-semibold tabular-nums focus:border-[#FFB300] focus:outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label class="block text-[11px] font-bold text-zinc-400 mb-1">
                    Descripción (opcional)
                  </label>
                  <input
                    type="text"
                    maxlength="140"
                    [value]="zoneDescripcion()"
                    (input)="zoneDescripcion.set($any($event.target).value)"
                    placeholder="Ej. Área interior climatizada"
                    class="w-full h-10 px-3 rounded-xl bg-black/50 border border-white/15 text-white text-sm font-medium focus:border-[#FFB300] focus:outline-none"
                  />
                </div>

                <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-1">
                  <label class="inline-flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
                    <input
                      type="checkbox"
                      [checked]="zoneActiva()"
                      (change)="zoneActiva.set($any($event.target).checked)"
                      class="w-4 h-4 rounded accent-[#FFB300]"
                    />
                    <span>Zona activa</span>
                  </label>

                  <button
                    type="submit"
                    [disabled]="saving()"
                    class="h-10 px-4 rounded-xl bg-[#FFB300] hover:bg-[#FFA000] text-zinc-950 text-xs font-black cursor-pointer transition flex items-center justify-center gap-1.5 disabled:opacity-50"
                    data-testid="zone-admin-save-btn"
                  >
                    @if (saving()) {
                      <lucide-icon name="loader-2" class="w-3.5 h-3.5 animate-spin" />
                    } @else {
                      <lucide-icon name="save" class="w-3.5 h-3.5" />
                    }
                    <span>{{ editingZoneId() ? 'Actualizar zona' : 'Agregar zona' }}</span>
                  </button>
                </div>
              </form>

              <!-- Lista de Zonas existentes -->
              <div class="space-y-2">
                <p class="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
                  Zonas registradas
                </p>
                @for (z of zones(); track z.id) {
                  <div class="rounded-xl bg-white/[0.03] border border-white/10 p-3 flex items-center justify-between gap-3">
                    <div class="min-w-0">
                      <div class="flex items-center gap-2 flex-wrap">
                        <span class="text-sm font-bold text-white truncate">{{ z.nombre }}</span>
                        <span
                          class="px-2 py-0.5 rounded-full text-[10px] font-bold border"
                          [class]="z.activa
                            ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                            : 'bg-zinc-500/15 border-zinc-500/30 text-zinc-400'"
                        >
                          {{ z.activa ? 'Activa' : 'Inactiva' }}
                        </span>
                      </div>
                      @if (z.descripcion) {
                        <p class="text-[11px] text-zinc-400 truncate mt-0.5">{{ z.descripcion }}</p>
                      }
                    </div>

                    <button
                      type="button"
                      (click)="editZone(z)"
                      class="h-8 px-3 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-zinc-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer shrink-0"
                    >
                      <lucide-icon name="pencil" class="w-3 h-3 text-[#FFB300]" />
                      <span>Editar</span>
                    </button>
                  </div>
                } @empty {
                  <p class="text-xs text-zinc-500 py-4 text-center">No hay zonas configuradas.</p>
                }
              </div>
            }
          </div>
        </div>
      </div>
    }
  `,
})
export class TableAdminModal {
  readonly open = input(false);
  readonly initialTab = input<TableAdminModalTab>('table');
  readonly editingTable = input<MesaOperativa | null>(null);
  readonly zones = input<ZonaMesa[]>([]);
  readonly saving = input(false);
  readonly errorMessage = input<string | null>(null);

  readonly closeModal = output<void>();
  readonly saveTable = output<SaveTableAdminEvent>();
  readonly toggleTableActive = output<{ mesaId: number; activa: boolean }>();
  readonly saveZone = output<SaveZoneAdminEvent>();

  readonly activeTab = signal<TableAdminModalTab>('table');
  readonly localError = signal<string | null>(null);

  // Campos de mesa
  readonly tableZoneId = signal<number | null>(null);
  readonly tableNumero = signal('');
  readonly tableNombre = signal('');
  readonly tableCapacidad = signal('4');

  // Campos de zona
  readonly editingZoneId = signal<number | null>(null);
  readonly zoneNombre = signal('');
  readonly zoneDescripcion = signal('');
  readonly zoneOrden = signal('1');
  readonly zoneActiva = signal(true);

  readonly selectableZones = computed(() => {
    const editingZoneId = this.editingTable()?.zona_id ?? null;
    return this.zones().filter((z) => z.activa || z.id === editingZoneId);
  });

  constructor() {
    effect(() => {
      if (!this.open()) return;
      this.localError.set(null);
      this.activeTab.set(this.initialTab());

      const mesa = this.editingTable();
      const firstActiveZone = this.zones().find((z) => z.activa) ?? this.zones()[0] ?? null;
      if (mesa) {
        this.tableZoneId.set(mesa.zona_id);
        this.tableNumero.set(mesa.numero);
        this.tableNombre.set(mesa.nombre ?? '');
        this.tableCapacidad.set(String(mesa.capacidad ?? 4));
      } else {
        this.tableZoneId.set(firstActiveZone ? firstActiveZone.id : null);
        this.tableNumero.set('');
        this.tableNombre.set('');
        this.tableCapacidad.set('4');
      }

      if (this.initialTab() === 'zones') {
        this.resetZoneForm();
      }
    });
  }

  onBackdropClick(): void {
    if (!this.saving()) {
      this.closeModal.emit();
    }
  }

  switchTab(tab: TableAdminModalTab): void {
    this.localError.set(null);
    this.activeTab.set(tab);
    if (tab === 'zones') {
      this.resetZoneForm();
    }
  }

  onSelectTableZone(rawValue: string): void {
    const parsed = Number(rawValue);
    this.tableZoneId.set(Number.isFinite(parsed) && parsed > 0 ? parsed : null);
  }

  submitTable(event: Event): void {
    event.preventDefault();
    this.localError.set(null);

    const zonaId = this.tableZoneId();
    const numero = this.tableNumero().trim();
    const nombre = this.tableNombre().trim();
    const capacidad = Number(this.tableCapacidad());

    if (!zonaId) {
      this.localError.set('Selecciona una zona válida para la mesa.');
      return;
    }
    if (!numero) {
      this.localError.set('El código o número de mesa es obligatorio.');
      return;
    }
    if (!Number.isInteger(capacidad) || capacidad < 1 || capacidad > 40) {
      this.localError.set('La capacidad debe ser un número entero entre 1 y 40 personas.');
      return;
    }

    const editing = this.editingTable();
    this.saveTable.emit({
      mesaId: editing ? editing.id : null,
      payload: {
        zona_id: zonaId,
        numero,
        nombre: nombre || null,
        capacidad,
        activa: editing ? editing.activa : true,
      },
    });
  }

  requestToggleActive(mesa: MesaOperativa): void {
    this.localError.set(null);
    this.toggleTableActive.emit({ mesaId: mesa.id, activa: !mesa.activa });
  }

  editZone(zona: ZonaMesa): void {
    this.localError.set(null);
    this.editingZoneId.set(zona.id);
    this.zoneNombre.set(zona.nombre);
    this.zoneDescripcion.set(zona.descripcion ?? '');
    this.zoneOrden.set(String(zona.orden_visual ?? 0));
    this.zoneActiva.set(Boolean(zona.activa));
  }

  resetZoneForm(): void {
    this.editingZoneId.set(null);
    this.zoneNombre.set('');
    this.zoneDescripcion.set('');
    const nextOrder = this.zones().length + 1;
    this.zoneOrden.set(String(nextOrder));
    this.zoneActiva.set(true);
  }

  submitZone(event: Event): void {
    event.preventDefault();
    this.localError.set(null);

    const nombre = this.zoneNombre().trim();
    const descripcion = this.zoneDescripcion().trim();
    const ordenVisual = Number(this.zoneOrden());

    if (!nombre) {
      this.localError.set('El nombre de la zona es obligatorio.');
      return;
    }

    this.saveZone.emit({
      zonaId: this.editingZoneId(),
      payload: {
        nombre,
        descripcion: descripcion || null,
        orden_visual: Number.isFinite(ordenVisual) ? Math.trunc(ordenVisual) : 0,
        activa: this.zoneActiva(),
      },
    });
  }
}
