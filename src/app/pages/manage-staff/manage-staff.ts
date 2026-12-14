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
    <div class="min-h-screen bg-zinc-950 text-zinc-100">
      <app-navbar />

      <main class="max-w-6xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
        <!-- Header -->
        <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <div class="flex items-center gap-2.5">
              <div class="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-400 flex items-center justify-center">
                <lucide-icon name="users" class="w-5 h-5"></lucide-icon>
              </div>
              <div>
                <h1 class="text-2xl font-bold text-white tracking-tight">Gestión de Personal</h1>
                <p class="text-sm text-zinc-400">
                  Alta de empleados con clave temporal y control de acceso por rol.
                </p>
              </div>
            </div>
          </div>

          <div class="flex flex-wrap sm:flex-nowrap items-center gap-2.5 w-full sm:w-auto">
            <button
              type="button"
              (click)="reload()"
              [disabled]="staffService.loading()"
              class="flex-1 sm:flex-none justify-center px-3.5 py-2.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-300 text-sm font-medium transition cursor-pointer flex items-center gap-2 disabled:opacity-50"
            >
              <lucide-icon
                name="refresh-cw"
                class="w-4 h-4"
                [class.animate-spin]="staffService.loading()"
              ></lucide-icon>
              <span>Actualizar</span>
            </button>

            <button
              type="button"
              (click)="toggleCreateForm()"
              class="flex-1 sm:flex-none justify-center px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 text-sm font-semibold transition cursor-pointer flex items-center gap-2"
            >
              <lucide-icon [name]="showCreateForm() ? 'x' : 'user-plus'" class="w-4 h-4"></lucide-icon>
              <span>{{ showCreateForm() ? 'Cerrar formulario' : 'Nuevo empleado' }}</span>
            </button>
          </div>
        </div>

        <!-- KPIs -->
        <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div class="rounded-2xl bg-zinc-900/90 border border-zinc-800 p-4">
            <p class="text-xs text-zinc-400 uppercase tracking-wider">Personal registrado</p>
            <p class="text-2xl font-bold text-white mt-1">{{ staffService.members().length }}</p>
          </div>
          <div class="rounded-2xl bg-zinc-900/90 border border-zinc-800 p-4">
            <p class="text-xs text-zinc-400 uppercase tracking-wider">Cuentas activas</p>
            <p class="text-2xl font-bold text-emerald-400 mt-1">{{ activeCount() }}</p>
          </div>
          <div class="rounded-2xl bg-zinc-900/90 border border-zinc-800 p-4">
            <p class="text-xs text-zinc-400 uppercase tracking-wider">Clave temporal pendiente</p>
            <p class="text-2xl font-bold text-amber-400 mt-1">{{ pendingPasswordCount() }}</p>
          </div>
        </div>

        <!-- One-time Temporary Password Reveal Banner -->
        @if (createdCredentials(); as creds) {
          <section class="rounded-2xl bg-emerald-950/50 border border-emerald-500/40 p-5 space-y-4">
            <div class="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
              <div class="flex items-start gap-3">
                <div class="w-10 h-10 rounded-xl bg-emerald-500/20 text-emerald-400 flex items-center justify-center shrink-0">
                  <lucide-icon name="key-round" class="w-5 h-5"></lucide-icon>
                </div>
                <div>
                  <h2 class="text-base font-bold text-emerald-300">
                    Cuenta creada: {{ creds.usuario.nombre_completo }}
                  </h2>
                  <p class="text-xs text-zinc-300 mt-0.5">
                    Comparte esta contraseña temporal con el empleado ahora. Por seguridad se muestra
                    <span class="font-semibold text-white">una sola vez</span> y deberá cambiarla al iniciar sesión.
                  </p>
                </div>
              </div>

              <button
                type="button"
                (click)="dismissCredentials()"
                class="self-end sm:self-start px-3 py-1.5 rounded-lg bg-zinc-900/80 hover:bg-zinc-800 border border-zinc-700 text-xs text-zinc-300 cursor-pointer"
              >
                Ocultar
              </button>
            </div>

            <div class="grid grid-cols-1 md:grid-cols-3 gap-3 bg-zinc-950/70 border border-emerald-500/20 rounded-xl p-3.5 text-sm">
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
                class="px-3.5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-zinc-950 text-xs font-semibold transition cursor-pointer flex items-center gap-1.5"
              >
                <lucide-icon name="copy" class="w-3.5 h-3.5"></lucide-icon>
                <span>Copiar contraseña</span>
              </button>

              <button
                type="button"
                (click)="copyAccessSummary(creds)"
                class="px-3.5 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-100 text-xs font-medium transition cursor-pointer flex items-center gap-1.5"
              >
                <lucide-icon name="copy" class="w-3.5 h-3.5"></lucide-icon>
                <span>Copiar correo y clave</span>
              </button>
            </div>
          </section>
        }

        <!-- Create Staff Form -->
        @if (showCreateForm()) {
          <section class="rounded-2xl bg-zinc-900 border border-zinc-800 p-5 sm:p-6 space-y-4">
            <div class="flex items-center justify-between">
              <div>
                <h2 class="text-lg font-semibold text-white">Alta de nuevo empleado</h2>
                <p class="text-xs text-zinc-400">
                  Roles operativos permitidos: Gerente, Cajero, Mesero o Cocinero. La cuenta inicia activa con cambio de contraseña obligatorio.
                </p>
              </div>
            </div>

            <form [formGroup]="createForm" (ngSubmit)="submitCreate()" class="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label for="staff-name" class="block text-xs font-medium text-zinc-300 mb-1.5">
                  Nombre completo *
                </label>
                <input
                  id="staff-name"
                  type="text"
                  formControlName="nombre_completo"
                  placeholder="Ej. Laura Hernández"
                  class="w-full px-3.5 py-2.5 rounded-xl bg-zinc-950 border border-zinc-800 focus:border-amber-500 outline-none text-sm text-zinc-100"
                />
                @if (createForm.controls.nombre_completo.touched && createForm.controls.nombre_completo.invalid) {
                  <p class="text-xs text-red-400 mt-1">Ingresa entre 2 y 120 caracteres.</p>
                }
              </div>

              <div>
                <label for="staff-email" class="block text-xs font-medium text-zinc-300 mb-1.5">
                  Correo electrónico *
                </label>
                <input
                  id="staff-email"
                  type="email"
                  formControlName="email"
                  placeholder="empleado@nordikos.com"
                  class="w-full px-3.5 py-2.5 rounded-xl bg-zinc-950 border border-zinc-800 focus:border-amber-500 outline-none text-sm text-zinc-100"
                />
                @if (createForm.controls.email.touched && createForm.controls.email.invalid) {
                  <p class="text-xs text-red-400 mt-1">Ingresa un correo electrónico válido.</p>
                }
              </div>

              <div>
                <label for="staff-phone" class="block text-xs font-medium text-zinc-300 mb-1.5">
                  Teléfono (opcional)
                </label>
                <input
                  id="staff-phone"
                  type="tel"
                  formControlName="telefono"
                  placeholder="9511234567"
                  class="w-full px-3.5 py-2.5 rounded-xl bg-zinc-950 border border-zinc-800 focus:border-amber-500 outline-none text-sm text-zinc-100"
                />
                @if (createForm.controls.telefono.touched && createForm.controls.telefono.invalid) {
                  <p class="text-xs text-red-400 mt-1">Usa de 7 a 20 dígitos/caracteres válidos.</p>
                }
              </div>

              <div>
                <label for="staff-role" class="block text-xs font-medium text-zinc-300 mb-1.5">
                  Rol operativo *
                </label>
                <select
                  id="staff-role"
                  formControlName="rol"
                  class="w-full px-3.5 py-2.5 rounded-xl bg-zinc-950 border border-zinc-800 focus:border-amber-500 outline-none text-sm text-zinc-100"
                >
                  @for (roleOption of assignableRoles; track roleOption) {
                    <option [value]="roleOption">{{ roleLabel(roleOption) }}</option>
                  }
                </select>
              </div>

              <div class="md:col-span-2 flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  (click)="toggleCreateForm()"
                  [disabled]="staffService.creating()"
                  class="px-4 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-sm font-medium cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  [disabled]="staffService.creating() || createForm.invalid"
                  class="px-5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-zinc-950 text-sm font-semibold cursor-pointer flex items-center gap-2"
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

        <!-- Search & Staff List -->
        <section class="rounded-2xl bg-zinc-900 border border-zinc-800 overflow-hidden">
          <div class="p-4 border-b border-zinc-800 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <h2 class="text-base font-semibold text-white">Equipo de Nórdicos</h2>

            <div class="relative w-full sm:w-72">
              <lucide-icon
                name="search"
                class="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              ></lucide-icon>
              <input
                type="search"
                [value]="searchTerm()"
                (input)="onSearchInput($event)"
                placeholder="Buscar por nombre, correo o rol..."
                class="w-full pl-9 pr-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 focus:border-amber-500 outline-none text-sm text-zinc-100 placeholder:text-zinc-500"
              />
            </div>
          </div>

          @if (staffService.error(); as errMsg) {
            <div class="p-4 bg-red-500/10 border-b border-red-500/20 text-xs text-red-300 flex items-center gap-2">
              <lucide-icon name="alert-circle" class="w-4 h-4 shrink-0"></lucide-icon>
              <span>{{ errMsg }}</span>
            </div>
          }

          @if (staffService.loading() && staffService.members().length === 0) {
            <div class="p-10 text-center text-zinc-400 text-sm flex flex-col items-center gap-2">
              <lucide-icon name="loader-2" class="w-6 h-6 animate-spin text-amber-400"></lucide-icon>
              <span>Cargando cuentas de personal...</span>
            </div>
          } @else if (filteredMembers().length === 0) {
            <div class="p-10 text-center text-zinc-400 text-sm">
              No hay cuentas de personal que coincidan con el filtro.
            </div>
          } @else {
            <div class="divide-y divide-zinc-800/80">
              @for (member of filteredMembers(); track member.usuario_id) {
                <div class="p-4 sm:px-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 hover:bg-zinc-800/30 transition">
                  <div class="space-y-1 min-w-0">
                    <div class="flex flex-wrap items-center gap-2">
                      <span class="font-semibold text-white truncate">
                        {{ member.nombre_completo || 'Sin nombre' }}
                      </span>

                      @if (isSelf(member)) {
                        <span class="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-500/20 text-amber-300 border border-amber-500/30">
                          Tú
                        </span>
                      }

                      <span
                        class="px-2.5 py-0.5 rounded-full text-[11px] font-semibold border"
                        [ngClass]="member.activo
                          ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                          : 'bg-red-500/15 text-red-300 border-red-500/30'"
                      >
                        {{ member.activo ? 'Activo' : 'Inactivo' }}
                      </span>

                      <span class="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-zinc-800 text-zinc-200 border border-zinc-700">
                        {{ roleLabel(member.rol) }}
                      </span>

                      @if (member.debe_cambiar_clave) {
                        <span class="px-2 py-0.5 rounded-full text-[11px] font-medium bg-amber-500/10 text-amber-300 border border-amber-500/25">
                          Clave temporal pendiente
                        </span>
                      }
                    </div>

                    <div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-zinc-400">
                      <span class="flex items-center gap-1.5">
                        <lucide-icon name="mail" class="w-3.5 h-3.5"></lucide-icon>
                        {{ member.email || 'Sin correo' }}
                      </span>
                      @if (member.telefono) {
                        <span class="flex items-center gap-1.5">
                          <lucide-icon name="phone" class="w-3.5 h-3.5"></lucide-icon>
                          {{ member.telefono }}
                        </span>
                      }
                    </div>
                  </div>

                  <div class="flex flex-wrap items-center gap-2.5 shrink-0">
                    @if (!isSelf(member)) {
                      <select
                        [value]="member.rol"
                        [disabled]="staffService.mutatingId() === member.usuario_id"
                        (change)="onRoleSelectChange(member, $event)"
                        aria-label="Cambiar rol del empleado"
                        class="px-3 py-1.5 rounded-xl bg-zinc-950 border border-zinc-700 focus:border-amber-500 outline-none text-xs text-zinc-100 disabled:opacity-50"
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
                        class="px-3.5 py-1.5 rounded-xl text-xs font-semibold transition cursor-pointer disabled:opacity-50 border"
                        [ngClass]="member.activo
                          ? 'bg-red-500/10 hover:bg-red-500/20 text-red-300 border-red-500/30'
                          : 'bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border-emerald-500/30'"
                      >
                        @if (staffService.mutatingId() === member.usuario_id) {
                          <span>Aplicando...</span>
                        } @else {
                          <span>{{ member.activo ? 'Desactivar' : 'Reactivar' }}</span>
                        }
                      </button>
                    } @else {
                      <span class="text-xs text-zinc-500 italic">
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
  readonly createdCredentials = signal<CreateStaffResult | null>(null);

  readonly activeCount = computed(
    () => this.staffService.members().filter((m) => m.activo).length
  );

  readonly pendingPasswordCount = computed(
    () => this.staffService.members().filter((m) => m.activo && m.debe_cambiar_clave).length
  );

  readonly filteredMembers = computed(() => {
    const query = this.searchTerm().trim().toLowerCase();
    const list = this.staffService.members();
    if (!query) return list;

    return list.filter((member) => {
      const name = member.nombre_completo.toLowerCase();
      const email = (member.email ?? '').toLowerCase();
      const role = this.roleLabel(member.rol).toLowerCase();
      return name.includes(query) || email.includes(query) || role.includes(query);
    });
  });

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
