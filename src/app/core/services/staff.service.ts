import { Injectable, inject, signal } from '@angular/core';
import {
  type AccountType,
  type AssignableStaffRole,
  type UserRole,
} from '@auth/data-access/auth.services';
import { LoggerService } from '@core/services/logger.service';
import { SupabaseService } from '@shared/data-access/supabase.service';

export interface StaffMember {
  usuario_id: string;
  nombre_completo: string;
  email: string | null;
  telefono: string | null;
  rol: UserRole;
  tipo_cuenta: AccountType;
  activo: boolean;
  debe_cambiar_clave: boolean;
  created_at?: string;
}

export interface CreateStaffInput {
  email: string;
  nombre_completo: string;
  telefono?: string | null;
  rol: AssignableStaffRole;
}

export interface CreateStaffResult {
  usuario: StaffMember;
  password_temporal: string;
}

const STAFF_ERROR_MESSAGES: Record<string, string> = {
  FORBIDDEN_ORIGIN: 'Origen no autorizado para invocar la administración de personal.',
  UNAUTHORIZED: 'Tu sesión expiró. Inicia sesión nuevamente.',
  INVALID_SESSION: 'Tu sesión no es válida. Inicia sesión nuevamente.',
  FORBIDDEN_ADMIN_ONLY: 'Solo un administrador activo puede realizar esta operación.',
  INVALID_EMAIL: 'El correo electrónico ingresado no es válido.',
  INVALID_NAME: 'El nombre completo debe tener entre 2 y 120 caracteres.',
  INVALID_PHONE: 'El teléfono debe tener un formato válido (7 a 15 dígitos).',
  INVALID_ROLE: 'Solo se permite asignar roles de Gerente, Cajero, Mesero o Cocinero.',
  INVALID_USER_ID: 'Identificador de usuario inválido.',
  INVALID_ACTION: 'Acción administrativa inválida.',
  INVALID_STATUS: 'El estado activo especificado no es válido.',
  INVALID_ACCOUNT_TYPE: 'Solo las cuentas de personal pueden administrarse desde este módulo.',
  RATE_LIMIT_EXCEEDED: 'Se alcanzó el límite temporal de creación de cuentas. Intenta más tarde.',
  EMAIL_ALREADY_EXISTS: 'Ya existe una cuenta registrada con ese correo electrónico.',
  PROFILE_NOT_FOUND: 'No se encontró el perfil del empleado seleccionado.',
  SELF_ROLE_CHANGE_FORBIDDEN: 'No puedes cambiar o degradar tu propio rol administrativo.',
  SELF_DEACTIVATION_FORBIDDEN: 'No puedes desactivar tu propia cuenta administrativa.',
  LAST_ADMIN_PROTECTED: 'No se puede desactivar ni degradar al último administrador activo.',
  AUDIT_INSERT_FAILED: 'No se pudo completar el registro obligatorio en auditoría.',
  PAYLOAD_TOO_LARGE: 'La solicitud excede el tamaño máximo permitido.',
  MANAGE_STAFF_TRANSACTION_FAILED: 'No se pudo completar la operación administrativa de forma atómica.',
  SESSION_REVOCATION_UNCONFIRMED: 'No se pudo confirmar la revocación obligatoria de sesiones.',
};

const STAFF_SELECT_COLUMNS =
  'usuario_id, nombre_completo, email, telefono, rol, tipo_cuenta, activo, debe_cambiar_clave, created_at';

@Injectable({
  providedIn: 'root',
})
export class StaffService {
  private readonly supabase = inject(SupabaseService).supabaseClient;
  private readonly logger = inject(LoggerService);

  private readonly _members = signal<StaffMember[]>([]);
  private readonly _loading = signal<boolean>(false);
  private readonly _creating = signal<boolean>(false);
  private readonly _mutatingId = signal<string | null>(null);
  private readonly _error = signal<string | null>(null);

  readonly members = this._members.asReadonly();
  readonly loading = this._loading.asReadonly();
  readonly creating = this._creating.asReadonly();
  readonly mutatingId = this._mutatingId.asReadonly();
  readonly error = this._error.asReadonly();

  async loadStaff(): Promise<StaffMember[]> {
    this._loading.set(true);
    this._error.set(null);
    try {
      const { data, error } = await this.supabase
        .from('perfiles')
        .select(STAFF_SELECT_COLUMNS)
        .eq('tipo_cuenta', 'personal')
        .order('activo', { ascending: false })
        .order('created_at', { ascending: true });

      if (error) {
        throw error;
      }

      const list = ((data ?? []) as StaffMember[]).map((row) => ({
        ...row,
        telefono: row.telefono ?? null,
        tipo_cuenta: row.tipo_cuenta ?? 'personal',
        debe_cambiar_clave: Boolean(row.debe_cambiar_clave),
      }));
      this._members.set(list);
      return list;
    } catch (err) {
      const message = await this.resolveErrorMessage(err, 'No se pudo cargar el listado de personal.');
      this._error.set(message);
      this.logger.error('Error loading staff members', err, 'StaffService');
      throw new Error(message);
    } finally {
      this._loading.set(false);
    }
  }

  async createStaffMember(input: CreateStaffInput): Promise<CreateStaffResult> {
    this._creating.set(true);
    this._error.set(null);
    try {
      const cleanedPhone = input.telefono?.trim() || null;
      const { data, error } = await this.supabase.functions.invoke('crear-cuenta-personal', {
        body: {
          email: input.email.trim().toLowerCase(),
          nombre_completo: input.nombre_completo.trim(),
          ...(cleanedPhone ? { telefono: cleanedPhone } : {}),
          rol: input.rol,
        },
      });

      if (error) {
        throw new Error(
          await this.resolveErrorMessage(error, 'No se pudo crear la cuenta del empleado.')
        );
      }

      const payload = (data ?? null) as Partial<CreateStaffResult> | null;
      if (!payload?.usuario || !payload.password_temporal) {
        throw new Error('Respuesta incompleta del servidor al crear la cuenta.');
      }

      const normalizedUser: StaffMember = {
        ...payload.usuario,
        telefono: payload.usuario.telefono ?? null,
        tipo_cuenta: payload.usuario.tipo_cuenta ?? 'personal',
        debe_cambiar_clave: Boolean(payload.usuario.debe_cambiar_clave),
      };

      this._members.update((prev) => {
        const filtered = prev.filter((item) => item.usuario_id !== normalizedUser.usuario_id);
        return [normalizedUser, ...filtered];
      });

      return {
        usuario: normalizedUser,
        password_temporal: payload.password_temporal,
      };
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : await this.resolveErrorMessage(err, 'No se pudo crear la cuenta del empleado.');
      this._error.set(message);
      this.logger.error('Error creating staff member', err, 'StaffService');
      throw new Error(message);
    } finally {
      this._creating.set(false);
    }
  }

  async changeStaffRole(usuarioId: string, rol: AssignableStaffRole): Promise<StaffMember> {
    return this.mutateStaffMember(usuarioId, {
      accion: 'cambiar_rol',
      usuario_id: usuarioId,
      rol,
    });
  }

  async toggleStaffStatus(usuarioId: string, activo: boolean): Promise<StaffMember> {
    return this.mutateStaffMember(usuarioId, {
      accion: 'cambiar_estado',
      usuario_id: usuarioId,
      activo,
    });
  }

  private async mutateStaffMember(
    usuarioId: string,
    body: {
      accion: 'cambiar_rol' | 'cambiar_estado';
      usuario_id: string;
      rol?: AssignableStaffRole;
      activo?: boolean;
    }
  ): Promise<StaffMember> {
    this._mutatingId.set(usuarioId);
    this._error.set(null);
    try {
      const { data, error } = await this.supabase.functions.invoke('gestionar-personal', { body });
      if (error) {
        throw new Error(
          await this.resolveErrorMessage(error, 'No se pudo actualizar la cuenta de personal.')
        );
      }

      const payload = (data ?? null) as { usuario?: StaffMember } | null;
      if (!payload?.usuario) {
        throw new Error('El servidor no devolvió el perfil actualizado.');
      }

      const updated: StaffMember = {
        ...payload.usuario,
        telefono: payload.usuario.telefono ?? null,
        tipo_cuenta: payload.usuario.tipo_cuenta ?? 'personal',
        debe_cambiar_clave: Boolean(payload.usuario.debe_cambiar_clave),
      };

      this._members.update((prev) =>
        prev.map((member) => (member.usuario_id === updated.usuario_id ? updated : member))
      );
      return updated;
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : await this.resolveErrorMessage(err, 'No se pudo actualizar la cuenta de personal.');
      this._error.set(message);
      this.logger.error('Error updating staff member', err, 'StaffService');
      throw new Error(message);
    } finally {
      this._mutatingId.set(null);
    }
  }

  private async resolveErrorMessage(err: unknown, fallback: string): Promise<string> {
    const candidate = err as {
      context?: { clone?: () => Response; json?: () => Promise<unknown> };
      message?: string;
    } | null;

    if (candidate?.context) {
      try {
        const responseLike =
          typeof candidate.context.clone === 'function'
            ? candidate.context.clone()
            : candidate.context;
        if (responseLike && typeof responseLike.json === 'function') {
          const body = (await responseLike.json()) as Record<string, unknown> | null;
          const code = typeof body?.['error_code'] === 'string' ? body['error_code'] : '';
          if (code && STAFF_ERROR_MESSAGES[code]) {
            return STAFF_ERROR_MESSAGES[code];
          }
          const serverMessage = typeof body?.['error'] === 'string' ? body['error'].trim() : '';
          if (serverMessage) {
            return serverMessage;
          }
        }
      } catch {
        // Ignora error de parseo del body para usar fallback controlado
      }
    }

    if (typeof candidate?.message === 'string' && candidate.message.trim()) {
      return candidate.message;
    }

    return fallback;
  }
}
