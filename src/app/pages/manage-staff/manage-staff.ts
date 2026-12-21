import {
  ChangeDetectionStrategy,
  Component,
  PLATFORM_ID,
  computed,
  inject,
  signal,
} from '@angular/core';
import { CommonModule, isPlatformBrowser } from '@angular/common';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { LucideAngularModule } from 'lucide-angular';
import {
  ASSIGNABLE_STAFF_ROLES,
  AuthService,
  type AssignableStaffRole,
  type UserRole,
} from '@auth/data-access/auth.services';
import { ConfirmService } from '@core/services/confirm.service';
import {
  type CreateStaffResult,
  type StaffMember,
  StaffService,
} from '@core/services/staff.service';
import { ToastService } from '@core/services/toast.service';
import { Navbar } from '@shared/components/navbar/navbar';

const ROLE_LABELS: Record<UserRole, string> = {
  admin: 'Administrador',
  gerente: 'Gerente',
  cajero: 'Cajero',
  mesero: 'Mesero',
  cocinero: 'Cocinero',
  repartidor: 'Repartidor',
  pendiente: 'Pendiente',
  cliente: 'Cliente',
};

@Component({
  selector: 'app-manage-staff',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule, LucideAngularModule, Navbar],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="min-h-screen bg-[var(--color-ops-bg)] text-[var(--color-ops-text)] pb-12">
      <app-navbar />

      <main class="max-w-7xl mx-auto px-3 sm:px-6 py-4 sm:py-6 space-y-5">
        <!-- Header -->
        <header class="ops-surface rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div class="flex items-center gap-3 min-w-0">
            <div class="w-11 h-11 rounded-xl bg-amber-500/15 border border-amber-500/35 text-[#FFB300] flex items-center justify-center shrink-0">
              <lucide-icon name="users" class="w-5 h-5"></lucide-icon>
            </div>
            <div class="min-w-0">
              <h1 class="text-xl sm:text-2xl font-bold text-white tracking-tight">Gestión de Personal</h1>
              <p class="text-xs sm:text-sm text-zinc-400 mt-0.5">
                Alta de empleados con clave temporal, fechas de registro y control de acceso por rol.
              </p>
            </div>
          </div>

          <div class="flex flex-wrap sm:flex-nowrap items-center gap-2.5 w-full sm:w-auto">
            <button
              type="button"
              (click)="reload()"
              [disabled]="staffService.loading()"
              class="ops-btn-secondary flex-1 sm:flex-none px-3.5 text-xs"
            >
              <lucide-icon
                name="refresh-cw"
                class="w-4 h-4 text-[#FFB300]"
                [class.animate-spin]="staffService.loading()"
              ></lucide-icon>
              <span>Actualizar</span>
            </button>

            <button
              type="button"
              (click)="toggleCreateForm()"
              class="ops-btn-primary flex-1 sm:flex-none px-4 text-xs uppercase tracking-wider"
            >
              <lucide-icon [name]="showCreateForm() ? 'x' : 'user-plus'" class="w-4 h-4"></lucide-icon>
              <span>{{ showCreateForm() ? 'Cerrar formulario' : 'Nuevo empleado' }}</span>
            </button>
          </div>
        </header>

        <!-- KPIs -->
        <div class="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div class="ops-surface rounded-2xl p-4">
            <p class="text-[11px] font-bold text-zinc-400 uppercase tracking-wider">Personal registrado</p>
            <p class="text-2xl font-bold text-white ops-tabular mt-1">{{ staffService.members().length }}</p>
          </div>
          <div class="ops-surface rounded-2xl p-4">
            <p class="text-[11px] font-bold text-zinc-400 uppercase tracking-wider">Cuentas activas</p>
            <p class="text-2xl font-bold text-emerald-400 ops-tabular mt-1">{{ activeCount() }}</p>
          </div>
          <div class="ops-surface rounded-2xl p-4">
            <p class="text-[11px] font-bold text-zinc-400 uppercase tracking-wider">Inactivos</p>
            <p class="text-2xl font-bold text-rose-400 ops-tabular mt-1">{{ inactiveCount() }}</p>
          </div>
          <div class="ops-surface rounded-2xl p-4">
            <p class="text-[11px] font-bold text-zinc-400 uppercase tracking-wider">Clave temporal pendiente</p>
            <p class="text-2xl font-bold text-[#FFB300] ops-tabular mt-1">{{ pendingPasswordCount() }}</p>
          </div>
        </div>

        <!-- One-time Temporary Password Reveal Banner -->
        @if (createdCredentials(); as creds) {
          <section class="rounded-2xl bg-emerald-950/50 border border-emerald-500/40 p-4 sm:p-5 space-y-4">
            <div class="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
              <div class="flex items-start gap-3">
                <div class="w-10 h-10 rounded-xl bg-emerald-500/20 text-emerald-400 flex items-center justify-center shrink-0">
                  <lucide-icon name="key-round" class="w-5 h-5"></lucide-icon>
                </div>
                <div>
                  <h2 class="text-base font-bold text-emerald-300">
                    Cuenta creada: {{ creds.usuario.nombre_completo }}
                  </h2>
                  <p class="text-xs text-zinc-300 mt-0.5 leading-relaxed">
                    Comparte esta contraseña temporal con el empleado ahora. Por seguridad se muestra
                    <span class="font-semibold text-white">una sola vez</span> y deberá cambiarla al iniciar sesión.
                  </p>
                </div>
              </div>

              <button
                type="button"
                (click)="dismissCredentials()"
                class="ops-btn-secondary px-3 text-xs self-end sm:self-start"
              >
                Ocultar
              </button>
            </div>

            <div class="grid grid-cols-1 md:grid-cols-3 gap-3 bg-[#0B0B0D] border border-emerald-500/25 rounded-xl p-3.5 text-sm">
              <div>
                <span class="block text-[11px] uppercase tracking-wider text-zinc-400">Correo</span>
                <span class="font-mono text-zinc-100 break-all">{{ creds.usuario.email }}</span>
              </div>
              <div>
                <span class="block text-[11px] uppercase tracking-wider text-zinc-400">Rol asignado</span>
                <span class="font-semibold text-amber-300">{{ roleLabel(creds.usuario.rol) }}</span>
              </div>
              <div>
                <span class="block text-[11px] uppercase tracking-wider text-zinc-400">Contraseña temporal</span>
                <div class="flex items-center gap-2 mt-0.5">
                  <code class="font-mono text-base font-bold text-emerald-300 select-all">
                    {{ creds.password_temporal }}
                  </code>
                </div>
              </div>
            </div>

            <div class="flex flex-wrap gap-2">
              <button
                type="button"
                (click)="copyPassword(creds.password_temporal)"
                class="min-h-[44px] px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#09090B] text-xs font-bold transition-colors cursor-pointer flex items-center gap-1.5"
              >
                <lucide-icon name="copy" class="w-4 h-4"></lucide-icon>
                <span>Copiar contraseña</span>
              </button>

              <button
                type="button"
                (click)="copyAccessSummary(creds)"
                class="ops-btn-secondary px-4 text-xs"
              >
                <lucide-icon name="copy" class="w-4 h-4 text-[#FFB300]"></lucide-icon>
                <span>Copiar correo y clave</span>
              </button>
            </div>
          </section>
        }

        <!-- Create Staff Form -->
        @if (showCreateForm()) {
          <section class="ops-surface rounded-2xl p-4 sm:p-6 space-y-4">
            <div>
              <h2 class="text-lg font-bold text-white">Alta de nuevo empleado</h2>
              <p class="text-xs text-zinc-400 mt-0.5 leading-relaxed">
                Roles operativos permitidos: Gerente, Cajero, Mesero, Cocinero o Repartidor. La cuenta inicia activa con cambio de contraseña obligatorio.
              </p>
            </div>

            <form [formGroup]="createForm" (ngSubmit)="submitCreate()" class="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label for="staff-name" class="block text-[11px] font-bold text-zinc-300 uppercase tracking-wider mb-1.5">
                  Nombre completo *
                </label>
                <input
                  id="staff-name"
                  type="text"
                  formControlName="nombre_completo"
                  placeholder="Ej. Laura Hernández"
                  class="w-full min-h-[44px] px-3.5 rounded-xl bg-[#0B0B0D] border border-white/14 focus:border-[#FFB300] outline-none text-base sm:text-sm text-zinc-100"
                />
                @if (createForm.controls.nombre_completo.touched && createForm.controls.nombre_completo.invalid) {
                  <p class="text-xs text-rose-400 mt-1">Ingresa entre 2 y 120 caracteres.</p>
                }
              </div>

              <div>
                <label for="staff-email" class="block text-[11px] font-bold text-zinc-300 uppercase tracking-wider mb-1.5">
                  Correo electrónico *
                </label>
                <input
                  id="staff-email"
                  type="email"
                  formControlName="email"
                  placeholder="empleado@nordikos.com"
                  class="w-full min-h-[44px] px-3.5 rounded-xl bg-[#0B0B0D] border border-white/14 focus:border-[#FFB300] outline-none text-base sm:text-sm text-zinc-100"
                />
                @if (createForm.controls.email.touched && createForm.controls.email.invalid) {
                  <p class="text-xs text-rose-400 mt-1">Ingresa un correo electrónico válido.</p>
                }
              </div>

              <div>
                <label for="staff-phone" class="block text-[11px] font-bold text-zinc-300 uppercase tracking-wider mb-1.5">
                  Teléfono (opcional)
                </label>
                <input
                  id="staff-phone"
                  type="tel"
                  formControlName="telefono"
                  placeholder="9511234567"
                  class="w-full min-h-[44px] px-3.5 rounded-xl bg-[#0B0B0D] border border-white/14 focus:border-[#FFB300] outline-none text-base sm:text-sm text-zinc-100 ops-tabular"
                />
                @if (createForm.controls.telefono.touched && createForm.controls.telefono.invalid) {
                  <p class="text-xs text-rose-400 mt-1">Usa de 7 a 20 dígitos/caracteres válidos.</p>
                }
              </div>

              <div>
                <label for="staff-role" class="block text-[11px] font-bold text-zinc-300 uppercase tracking-wider mb-1.5">
                  Rol operativo *
                </label>
                <select
                  id="staff-role"
                  formControlName="rol"
                  class="w-full min-h-[44px] px-3.5 rounded-xl bg-[#0B0B0D] border border-white/14 focus:border-[#FFB300] outline-none text-base sm:text-sm text-zinc-100"
                >
                  @for (roleOption of assignableRoles; track roleOption) {
                    <option [value]="roleOption">{{ roleLabel(roleOption) }}</option>
                  }
                </select>
              </div>

              <div class="md:col-span-2 flex flex-wrap items-center justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  (click)="toggleCreateForm()"
                  [disabled]="staffService.creating()"
                  class="ops-btn-secondary px-4 text-xs"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  [disabled]="staffService.creating() || createForm.invalid"
                  class="ops-btn-primary px-5 text-xs uppercase tracking-wider"
                >
                  @if (staffService.creating()) {
                    <lucide-icon name="loader-2" class="w-4 h-4 animate-spin"></lucide-icon>
                    <span>Creando cuenta...</span>
                  } @else {
                    <lucide-icon name="user-plus" class="w-4 h-4"></lucide-icon>
                    <span>Crear empleado</span>
                  }
                </button>
              </div>
            </form>
          </section>
        }

        <!-- Search, Filter & Staff List -->
        <section class="ops-surface rounded-2xl overflow-hidden">
          <div class="p-4 border-b border-white/8 space-y-3">
            <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <h2 class="text-sm font-bold uppercase tracking-wider text-white ops-tabular">
                Equipo de Nórdicos ({{ filteredMembers().length }})
              </h2>

              <div class="ops-input-shell w-full sm:w-80">
                <lucide-icon
                  name="search"
                  class="w-4 h-4 text-zinc-400 shrink-0"
                ></lucide-icon>
                <input
                  type="search"
                  [value]="searchTerm()"
                  (input)="onSearchInput($event)"
                  placeholder="Buscar por nombre, correo o rol..."
                  class="w-full bg-transparent outline-none text-base sm:text-sm text-zinc-100 placeholder:text-zinc-500"
                />
                @if (searchTerm()) {
                  <button
                    type="button"
                    (click)="searchTerm.set('')"
                    class="min-w-[36px] min-h-[36px] -mr-2 rounded-lg flex items-center justify-center text-zinc-400 hover:text-white cursor-pointer"
                    title="Limpiar búsqueda"
                    aria-label="Limpiar búsqueda"
                  >
                    <lucide-icon name="x" class="w-4 h-4"></lucide-icon>
                  </button>
                }
              </div>
            </div>

            <div class="flex items-center gap-1.5 overflow-x-auto scrollbar-hide pb-0.5">
              <button
                type="button"
                (click)="statusFilter.set('all')"
                class="min-h-[40px] px-3 rounded-xl text-xs font-bold border transition-colors cursor-pointer shrink-0 ops-tabular"
                [class]="statusFilter() === 'all' ? 'bg-[#FFB300] border-[#FFB300] text-[#09090B]' : 'bg-[#1B1B20] border-white/10 text-zinc-200'"
              >
                Todos ({{ staffService.members().length }})
              </button>
              <button
                type="button"
                (click)="statusFilter.set('active')"
                class="min-h-[40px] px-3 rounded-xl text-xs font-bold border transition-colors cursor-pointer shrink-0 ops-tabular"
                [class]="statusFilter() === 'active' ? 'bg-[#FFB300] border-[#FFB300] text-[#09090B]' : 'bg-[#1B1B20] border-white/10 text-zinc-200'"
              >
                Activos ({{ activeCount() }})
              </button>
              <button
                type="button"
                (click)="statusFilter.set('inactive')"
                class="min-h-[40px] px-3 rounded-xl text-xs font-bold border transition-colors cursor-pointer shrink-0 ops-tabular"
                [class]="statusFilter() === 'inactive' ? 'bg-[#FFB300] border-[#FFB300] text-[#09090B]' : 'bg-[#1B1B20] border-white/10 text-zinc-200'"
              >
                Inactivos ({{ inactiveCount() }})
              </button>
              <button
                type="button"
                (click)="statusFilter.set('pending_password')"
                class="min-h-[40px] px-3 rounded-xl text-xs font-bold border transition-colors cursor-pointer shrink-0 ops-tabular"
                [class]="statusFilter() === 'pending_password' ? 'bg-[#FFB300] border-[#FFB300] text-[#09090B]' : 'bg-[#1B1B20] border-white/10 text-zinc-200'"
              >
                Clave pendiente ({{ pendingPasswordCount() }})
              </button>
            </div>
          </div>

          @if (staffService.error(); as errMsg) {
            <div class="p-4 bg-rose-500/12 border-b border-rose-500/25 text-xs text-rose-200 flex items-center gap-2 font-medium">
              <lucide-icon name="alert-circle" class="w-4 h-4 shrink-0 text-rose-400"></lucide-icon>
              <span>{{ errMsg }}</span>
            </div>
          }

          @if (staffService.loading() && staffService.members().length === 0) {
            <div class="p-10 text-center text-zinc-400 text-sm flex flex-col items-center gap-2">
              <lucide-icon name="loader-2" class="w-6 h-6 animate-spin text-[#FFB300]"></lucide-icon>
              <span>Cargando cuentas de personal...</span>
            </div>
          } @else if (filteredMembers().length === 0) {
            <div class="p-10 text-center text-zinc-400 text-sm">
              No hay cuentas de personal que coincidan con el filtro.
            </div>
          } @else {
            <div class="divide-y divide-white/8">
              @for (member of filteredMembers(); track member.usuario_id) {
                <div class="p-4 sm:px-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 hover:bg-white/[0.02] transition-colors">
                  <div class="flex items-start gap-3 min-w-0">
                    <div class="w-10 h-10 rounded-xl bg-[#FFB300]/15 border border-[#FFB300]/30 text-[#FFB300] font-bold text-xs flex items-center justify-center shrink-0 uppercase">
                      {{ initials(member.nombre_completo) }}
                    </div>

                    <div class="space-y-1.5 min-w-0">
                      <div class="flex flex-wrap items-center gap-1.5">
                        <span class="font-bold text-white truncate">
                          {{ member.nombre_completo || 'Sin nombre' }}
                        </span>

                        @if (isSelf(member)) {
                          <span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-500/20 text-[#FFB300] border border-amber-500/35">
                            Tú
                          </span>
                        }

                        <span
                          class="px-2.5 py-0.5 rounded-full text-[11px] font-bold border"
                          [ngClass]="member.activo
                            ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                            : 'bg-rose-500/15 text-rose-300 border-rose-500/30'"
                        >
                          {{ member.activo ? 'Activo' : 'Inactivo' }}
                        </span>

                        <span class="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-[#1B1B20] text-zinc-200 border border-white/12">
                          {{ roleLabel(member.rol) }}
                        </span>

                        @if (member.debe_cambiar_clave) {
                          <span class="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-500/12 text-amber-300 border border-amber-500/30">
                            Clave temporal pendiente
                          </span>
                        }
                      </div>

                      <div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-zinc-400">
                        <span class="flex items-center gap-1.5">
                          <lucide-icon name="mail" class="w-3.5 h-3.5 text-zinc-500"></lucide-icon>
                          <span>{{ member.email || 'Sin correo' }}</span>
                        </span>
                        @if (member.telefono) {
                          <a [href]="'tel:' + member.telefono" class="flex items-center gap-1.5 text-[#FFB300] hover:underline font-semibold ops-tabular">
                            <lucide-icon name="phone" class="w-3.5 h-3.5"></lucide-icon>
                            <span>{{ member.telefono }}</span>
                          </a>
                        }
                        @if (member.created_at) {
                          <span class="ops-tabular text-zinc-400">
                            Alta: {{ member.created_at | date:'dd/MM/yyyy' }}
                          </span>
                        }
                      </div>
                    </div>
                  </div>

                  <div class="flex flex-wrap items-center gap-2.5 shrink-0">
                    @if (!isSelf(member)) {
                      <select
                        [value]="member.rol"
                        [disabled]="staffService.mutatingId() === member.usuario_id"
                        (change)="onRoleSelectChange(member, $event)"
                        aria-label="Cambiar rol del empleado"
                        class="min-h-[44px] px-3 rounded-xl bg-[#0B0B0D] border border-white/14 focus:border-[#FFB300] outline-none text-base sm:text-xs text-zinc-100 disabled:opacity-50"
                      >
                        @if (!isAssignableRole(member.rol)) {
                          <option [value]="member.rol" disabled>{{ roleLabel(member.rol) }}</option>
                        }
                        @for (roleOption of assignableRoles; track roleOption) {
                          <option [value]="roleOption">{{ roleLabel(roleOption) }}</option>
                        }
                      </select>

                      <button
                        type="button"
                        (click)="confirmToggleStatus(member)"
                        [disabled]="staffService.mutatingId() === member.usuario_id"
                        class="min-h-[44px] px-4 rounded-xl text-xs font-bold transition-colors cursor-pointer disabled:opacity-50 border"
                        [ngClass]="member.activo
                          ? 'bg-rose-500/12 hover:bg-rose-500/20 text-rose-300 border-rose-500/35'
                          : 'bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border-emerald-500/35'"
                      >
                        @if (staffService.mutatingId() === member.usuario_id) {
                          <span>Aplicando...</span>
                        } @else {
                          <span>{{ member.activo ? 'Desactivar' : 'Reactivar' }}</span>
                        }
                      </button>
                    } @else {
                      <span class="text-xs text-zinc-400 italic">
                        Sesión administrativa actual protegida
                      </span>
                    }
                  </div>
                </div>
              }
            </div>
          }
        </section>
      </main>
    </div>
  `,
})
export class ManageStaffPage {
  readonly staffService = inject(StaffService);
  private readonly authService = inject(AuthService);
  private readonly confirmService = inject(ConfirmService);
  private readonly toastService = inject(ToastService);
  private readonly fb = inject(FormBuilder);
  private readonly platformId = inject(PLATFORM_ID);

  readonly assignableRoles = ASSIGNABLE_STAFF_ROLES;
  readonly showCreateForm = signal(false);
  readonly searchTerm = signal('');
  readonly statusFilter = signal<'all' | 'active' | 'inactive' | 'pending_password'>('all');
  readonly createdCredentials = signal<CreateStaffResult | null>(null);

  readonly activeCount = computed(
    () => this.staffService.members().filter((m) => m.activo).length
  );

  readonly inactiveCount = computed(
    () => this.staffService.members().filter((m) => !m.activo).length
  );

  readonly pendingPasswordCount = computed(
    () => this.staffService.members().filter((m) => m.activo && m.debe_cambiar_clave).length
  );

  readonly filteredMembers = computed(() => {
    const query = this.searchTerm().trim().toLowerCase();
    const filter = this.statusFilter();
    const list = this.staffService.members().filter((m) => {
      if (filter === 'active') return m.activo;
      if (filter === 'inactive') return !m.activo;
      if (filter === 'pending_password') return m.activo && m.debe_cambiar_clave;
      return true;
    });
    if (!query) return list;

    return list.filter((member) => {
      const name = member.nombre_completo.toLowerCase();
      const email = (member.email ?? '').toLowerCase();
      const role = this.roleLabel(member.rol).toLowerCase();
      return name.includes(query) || email.includes(query) || role.includes(query);
    });
  });

  initials(name: string): string {
    const parts = (name || '').trim().split(/\s+/).filter(Boolean);
    if (parts.length === 0) return 'NR';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }

  readonly createForm = this.fb.nonNullable.group({
    nombre_completo: ['', [Validators.required, Validators.minLength(2), Validators.maxLength(120)]],
    email: ['', [Validators.required, Validators.email, Validators.maxLength(150)]],
    telefono: ['', [Validators.pattern(/^[+0-9() -]{7,20}$/)]],
    rol: ['mesero' as AssignableStaffRole, [Validators.required]],
  });

  constructor() {
    if (isPlatformBrowser(this.platformId)) {
      void this.reload();
    }
  }

  roleLabel(rol: UserRole): string {
    return ROLE_LABELS[rol] ?? rol;
  }

  isAssignableRole(rol: UserRole): rol is AssignableStaffRole {
    return ASSIGNABLE_STAFF_ROLES.includes(rol as AssignableStaffRole);
  }

  isSelf(member: StaffMember): boolean {
    return member.usuario_id === this.authService.user()?.id;
  }

  onSearchInput(event: Event): void {
    const target = event.target as HTMLInputElement | null;
    this.searchTerm.set(target?.value ?? '');
  }

  toggleCreateForm(): void {
    this.showCreateForm.update((open) => !open);
  }

  dismissCredentials(): void {
    this.createdCredentials.set(null);
  }

  async reload(): Promise<void> {
    try {
      await this.staffService.loadStaff();
    } catch (err) {
      this.toastService.show(
        err instanceof Error ? err.message : 'Error al cargar personal.',
        'error'
      );
    }
  }

  async submitCreate(): Promise<void> {
    if (this.createForm.invalid) {
      this.createForm.markAllAsTouched();
      return;
    }

    const raw = this.createForm.getRawValue();
    try {
      const result = await this.staffService.createStaffMember({
        nombre_completo: raw.nombre_completo,
        email: raw.email,
        telefono: raw.telefono.trim() || null,
        rol: raw.rol,
      });

      this.createdCredentials.set(result);
      this.createForm.reset({
        nombre_completo: '',
        email: '',
        telefono: '',
        rol: 'mesero',
      });
      this.showCreateForm.set(false);
      this.toastService.show('Cuenta de personal creada exitosamente.', 'success');
    } catch (err) {
      this.toastService.show(
        err instanceof Error ? err.message : 'No se pudo crear la cuenta.',
        'error'
      );
    }
  }

  onRoleSelectChange(member: StaffMember, event: Event): void {
    const select = event.target as HTMLSelectElement | null;
    const requestedRole = select?.value as AssignableStaffRole | undefined;
    if (!requestedRole || !this.isAssignableRole(requestedRole) || requestedRole === member.rol) {
      return;
    }

    this.confirmService.open({
      title: 'Confirmar cambio de rol',
      message: `¿Cambiar el rol de ${member.nombre_completo} de ${this.roleLabel(member.rol)} a ${this.roleLabel(requestedRole)}?`,
      confirmText: 'Cambiar rol',
      onConfirm: () => {
        void this.applyRoleChange(member.usuario_id, requestedRole, select);
      },
    });

    // Restaurar visualmente hasta que confirme/complete la mutación
    if (select) {
      select.value = member.rol;
    }
  }

  private async applyRoleChange(
    usuarioId: string,
    rol: AssignableStaffRole,
    select: HTMLSelectElement | null
  ): Promise<void> {
    try {
      const updated = await this.staffService.changeStaffRole(usuarioId, rol);
      if (select) {
        select.value = updated.rol;
      }
      this.toastService.show(`Rol actualizado a ${this.roleLabel(updated.rol)}.`, 'success');
    } catch (err) {
      this.toastService.show(
        err instanceof Error ? err.message : 'No se pudo cambiar el rol.',
        'error'
      );
    }
  }

  confirmToggleStatus(member: StaffMember): void {
    const nextActivo = !member.activo;
    this.confirmService.open({
      title: nextActivo ? 'Reactivar cuenta' : 'Desactivar cuenta',
      message: nextActivo
        ? `¿Reactivar el acceso de ${member.nombre_completo} (${this.roleLabel(member.rol)})?`
        : `¿Desactivar a ${member.nombre_completo}? Sus sesiones y tokens activos se revocarán de inmediato.`,
      confirmText: nextActivo ? 'Reactivar' : 'Desactivar',
      isDanger: !nextActivo,
      onConfirm: () => {
        void this.applyStatusChange(member.usuario_id, nextActivo);
      },
    });
  }

  private async applyStatusChange(usuarioId: string, activo: boolean): Promise<void> {
    try {
      await this.staffService.toggleStaffStatus(usuarioId, activo);
      this.toastService.show(
        activo ? 'Cuenta reactivada correctamente.' : 'Cuenta desactivada y sesiones revocadas.',
        'success'
      );
    } catch (err) {
      this.toastService.show(
        err instanceof Error ? err.message : 'No se pudo actualizar el estado de la cuenta.',
        'error'
      );
    }
  }

  async copyPassword(password: string): Promise<void> {
    await this.copyToClipboard(password, 'Contraseña temporal copiada al portapapeles.');
  }

  async copyAccessSummary(creds: CreateStaffResult): Promise<void> {
    const summary = `Acceso Nórdicos Grill House\nCorreo: ${creds.usuario.email ?? ''}\nRol: ${this.roleLabel(creds.usuario.rol)}\nContraseña temporal: ${creds.password_temporal}\n(Deberás cambiarla en tu primer inicio de sesión)`;
    await this.copyToClipboard(summary, 'Credenciales copiadas al portapapeles.');
  }

  private async copyToClipboard(text: string, successMessage: string): Promise<void> {
    if (!isPlatformBrowser(this.platformId) || !navigator?.clipboard?.writeText) {
      this.toastService.show('Portapapeles no disponible en este entorno.', 'warning');
      return;
    }

    try {
      await navigator.clipboard.writeText(text);
      this.toastService.show(successMessage, 'success');
    } catch {
      this.toastService.show('No se pudo copiar al portapapeles.', 'error');
    }
  }
}
