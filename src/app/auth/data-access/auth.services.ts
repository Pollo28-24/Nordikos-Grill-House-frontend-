import { computed, inject, Injectable, PLATFORM_ID, signal } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { SupabaseService } from '@shared/data-access/supabase.service';
import { LoggerService } from '@core/services/logger.service';
import { SignInWithPasswordCredentials, User } from '@supabase/supabase-js';

export type UserRole = 'admin' | 'gerente' | 'cajero' | 'mesero' | 'cocinero' | 'pendiente' | 'cliente';
export type AccountType = 'personal' | 'cliente';
export type AssignableStaffRole = 'gerente' | 'cajero' | 'mesero' | 'cocinero';

export interface UserProfile {
  usuario_id: string;
  nombre_completo: string;
  email: string | null;
  telefono?: string | null;
  rol: UserRole;
  tipo_cuenta?: AccountType;
  activo: boolean;
  debe_cambiar_clave?: boolean;
}

export const ACTIVE_STAFF_ROLES: readonly UserRole[] = [
  'admin',
  'gerente',
  'cajero',
  'mesero',
  'cocinero',
];

export const POS_ROLES: readonly UserRole[] = ['admin', 'gerente', 'cajero', 'mesero'];
export const ASSIGNABLE_STAFF_ROLES: readonly AssignableStaffRole[] = [
  'gerente',
  'cajero',
  'mesero',
  'cocinero',
];
export const MANAGER_ROLES: readonly UserRole[] = ['admin', 'gerente'];

export const USER_ROLE_LABELS: Record<UserRole, string> = {
  admin: 'Administrador',
  gerente: 'Gerente',
  cajero: 'Cajero',
  mesero: 'Mesero',
  cocinero: 'Cocinero',
  pendiente: 'Pendiente',
  cliente: 'Cliente',
};

export interface VerifyAndChangePasswordParams {
  currentPassword: string;
  newPassword: string;
  captchaToken?: string;
  nonce?: string;
}

export interface VerifyAndChangePasswordResult {
  error: Error | null;
  needsReauthOtp?: boolean;
}

export interface EmailSignUp {
  email: string;
  password: string;
  name?: string;
  telefono?: string;
  captchaToken?: string;
}

export interface VerifyEmailOtpParams {
  email: string;
  token: string;
  type: 'signup' | 'recovery' | 'email_change';
}

@Injectable({
  providedIn: 'root',
})
export class AuthService {
  private platformId = inject(PLATFORM_ID);
  private supabase = inject(SupabaseService).supabaseClient;
  private logger = inject(LoggerService);

  private readonly _user = signal<User | null>(null);
  private readonly _isAuthenticated = signal<boolean | null>(null); // null means "not checked yet"
  private readonly _profile = signal<UserProfile | null>(null);
  private readonly _profileLoaded = signal<boolean>(false);
  private readonly _legacyRbacFallback = signal<boolean>(false);

  readonly user = this._user.asReadonly();
  readonly isAuthenticated = this._isAuthenticated.asReadonly();
  readonly profile = this._profile.asReadonly();
  readonly profileLoaded = this._profileLoaded.asReadonly();

  readonly role = computed<UserRole>(() => {
    if (this._legacyRbacFallback() && this._isAuthenticated() === true) {
      return 'admin';
    }
    return this._profile()?.rol ?? 'pendiente';
  });

  readonly isActiveStaff = computed<boolean>(() => {
    if (this._isAuthenticated() !== true) return false;
    if (this._legacyRbacFallback()) return true;
    const p = this._profile();
    return Boolean(
      p &&
        p.activo &&
        p.tipo_cuenta !== 'cliente' &&
        ACTIVE_STAFF_ROLES.includes(p.rol)
    );
  });

  readonly isAdmin = computed<boolean>(() => {
    return this.isActiveStaff() && this.role() === 'admin';
  });

  readonly isAdminOrManager = computed<boolean>(() => {
    return this.isActiveStaff() && MANAGER_ROLES.includes(this.role());
  });

  readonly isPosStaff = computed<boolean>(() => {
    return this.isActiveStaff() && POS_ROLES.includes(this.role());
  });

  readonly isKitchenStaff = computed<boolean>(() => {
    return this.isActiveStaff() && this.role() === 'cocinero';
  });

  readonly isCustomer = computed<boolean>(() => {
    if (this._isAuthenticated() !== true) return false;
    if (this._legacyRbacFallback()) return false;
    const p = this._profile();
    return Boolean(p && p.activo && p.rol === 'cliente');
  });

  readonly mustChangePassword = computed<boolean>(() => {
    return this.isActiveStaff() && Boolean(this._profile()?.debe_cambiar_clave);
  });

  private readonly _passwordRecoveryMode = signal<boolean>(false);
  readonly passwordRecoveryMode = this._passwordRecoveryMode.asReadonly();

  constructor() {
    if (isPlatformBrowser(this.platformId)) {
      this.setupAuthListener();
    }
  }

  hasRole(allowedRoles: readonly UserRole[]): boolean {
    if (!this.isActiveStaff()) return false;
    return allowedRoles.includes(this.role());
  }

  /**
   * Initializes auth state and RBAC profile. Used in APP_INITIALIZER to prevent flicker.
   */
  async init(): Promise<void> {
    if (!isPlatformBrowser(this.platformId)) {
      this._isAuthenticated.set(false);
      this._profile.set(null);
      this._profileLoaded.set(true);
      return;
    }

    try {
      const { data: { session }, error } = await this.supabase.auth.getSession();
      if (error) throw error;

      const user = session?.user ?? null;
      this._user.set(user);
      this._isAuthenticated.set(!!user);

      if (user) {
        await this.loadUserProfile(user.id);
      } else {
        this._profile.set(null);
        this._legacyRbacFallback.set(false);
        this._profileLoaded.set(true);
      }
    } catch (error) {
      this.logger.error('Error during auth initialization', error, 'AuthService');
      this._user.set(null);
      this._isAuthenticated.set(false);
      this._profile.set(null);
      this._legacyRbacFallback.set(false);
      this._profileLoaded.set(true);
    }
  }

  async refreshProfile(): Promise<UserProfile | null> {
    const currentUser = this._user();
    if (!currentUser) {
      this._profile.set(null);
      this._profileLoaded.set(true);
      return null;
    }
    return this.loadUserProfile(currentUser.id);
  }

  private async loadUserProfile(userId: string): Promise<UserProfile | null> {
    try {
      const { data, error } = await this.supabase
        .from('perfiles')
        .select('usuario_id, nombre_completo, email, telefono, rol, tipo_cuenta, activo, debe_cambiar_clave')
        .eq('usuario_id', userId)
        .maybeSingle();

      if (error) {
        const code = (error as { code?: string }).code ?? '';
        // Compatibilidad si las columnas nuevas (Etapa 2B) aún no se despliegan en BD
        if (code === '42703' || code === 'PGRST204') {
          const { data: legacyData, error: legacyColError } = await this.supabase
            .from('perfiles')
            .select('usuario_id, nombre_completo, email, rol, activo')
            .eq('usuario_id', userId)
            .maybeSingle();

          if (legacyColError) {
            throw legacyColError;
          }

          this._legacyRbacFallback.set(false);
          const legacyProfile = (legacyData as UserProfile | null) ?? null;
          this._profile.set(legacyProfile);
          this._profileLoaded.set(true);
          return legacyProfile;
        }

        // Compatibilidad sin interrupcion mientras Fase 2 BD aun no se aplica en produccion
        if (code === '42P01' || code === 'PGRST205') {
          this._legacyRbacFallback.set(true);
          this._profile.set(null);
          this._profileLoaded.set(true);
          return null;
        }
        throw error;
      }

      this._legacyRbacFallback.set(false);
      const profile = (data as UserProfile | null) ?? null;
      this._profile.set(profile);
      this._profileLoaded.set(true);
      return profile;
    } catch (error) {
      this.logger.error('Error loading user RBAC profile', error, 'AuthService');
      this._legacyRbacFallback.set(false);
      this._profile.set(null);
      this._profileLoaded.set(true);
      return null;
    }
  }

  private setupAuthListener() {
    this.supabase.auth.onAuthStateChange((event, session) => {
      const user = session?.user ?? null;
      this._user.set(user);
      this._isAuthenticated.set(!!user);

      if (event === 'PASSWORD_RECOVERY') {
        this._passwordRecoveryMode.set(true);
      } else if (event === 'SIGNED_OUT') {
        this._passwordRecoveryMode.set(false);
      }

      if (user) {
        void this.loadUserProfile(user.id);
      } else {
        this._profile.set(null);
        this._legacyRbacFallback.set(false);
        this._profileLoaded.set(true);
      }
    });
  }

  getSession() {
    return this.supabase.auth.getSession();
  }

  session() {
    return this.getSession();
  }

  async getUser() {
    if (this._isAuthenticated() !== null) {
      return { data: { user: this._user() }, error: null };
    }
    return this.getUserFromServer();
  }

  private async getUserFromServer() {
    const {
      data: { session },
      error: sessionError,
    } = await this.getSession();
    if (sessionError) {
      this.logger.error('Error getting session', sessionError, 'AuthService');
      return { data: { user: null }, error: sessionError };
    }
    if (session && session.user) {
      return { data: { user: session.user }, error: null };
    }
    return { data: { user: null }, error: null };
  }

  signUp(credentials: EmailSignUp) {
    const cleanedName = credentials.name?.trim() || undefined;
    const cleanedPhone = credentials.telefono?.trim() || undefined;
    return this.supabase.auth.signUp({
      email: credentials.email.trim(),
      password: credentials.password,
      options: {
        data: {
          name: cleanedName,
          nombre_completo: cleanedName,
          ...(cleanedPhone ? { telefono: cleanedPhone } : {}),
        },
        ...(credentials.captchaToken ? { captchaToken: credentials.captchaToken } : {}),
        emailRedirectTo: isPlatformBrowser(this.platformId)
          ? `${window.location.origin}/auth/verify-otp`
          : '',
      },
    });
  }

  async verifyEmailOtp(params: VerifyEmailOtpParams) {
    const res = await this.supabase.auth.verifyOtp({
      email: params.email.trim(),
      token: params.token.trim(),
      type: params.type,
    });
    if (!res.error && res.data.user) {
      this._user.set(res.data.user);
      this._isAuthenticated.set(true);
      if (params.type === 'recovery') {
        this._passwordRecoveryMode.set(true);
      }
      await this.loadUserProfile(res.data.user.id);
    }
    return res;
  }

  resendConfirmationOtp(email: string, captchaToken?: string) {
    return this.supabase.auth.resend({
      type: 'signup',
      email: email.trim(),
      options: {
        ...(captchaToken ? { captchaToken } : {}),
      },
    });
  }

  requestPasswordRecovery(email: string, captchaToken?: string) {
    return this.supabase.auth.resetPasswordForEmail(email.trim(), {
      redirectTo: isPlatformBrowser(this.platformId)
        ? `${window.location.origin}/auth/forgot-password`
        : '',
      ...(captchaToken ? { captchaToken } : {}),
    });
  }

  reauthenticateForSensitiveAction() {
    return this.supabase.auth.reauthenticate();
  }

  async updateAuthenticatedPassword(newPassword: string, nonce?: string) {
    const res = await this.supabase.auth.updateUser({
      password: newPassword,
      ...(nonce?.trim() ? { nonce: nonce.trim() } : {}),
    });
    if (!res.error) {
      this._passwordRecoveryMode.set(false);
      if (res.data?.user) {
        this._user.set(res.data.user);
      }
      await this.refreshProfile();
    }
    return res;
  }

  /**
   * Verifica la contraseña actual mediante re-autenticación por contraseña (salvo en segundo paso con OTP nonce)
   * y aplica la nueva contraseña enviando `current_password` a Supabase Auth.
   */
  async verifyAndChangePassword(
    params: VerifyAndChangePasswordParams
  ): Promise<VerifyAndChangePasswordResult> {
    const email = this._user()?.email ?? this._profile()?.email ?? null;
    if (!email) {
      return { error: new Error('No se encontró una sesión activa con correo válido.') };
    }

    if (params.currentPassword === params.newPassword) {
      return { error: new Error('La nueva contraseña debe ser diferente a la actual.') };
    }

    const nonce = params.nonce?.trim();
    if (!nonce) {
      const verifyRes = await this.supabase.auth.signInWithPassword({
        email,
        password: params.currentPassword,
        options: {
          ...(params.captchaToken ? { captchaToken: params.captchaToken } : {}),
        },
      });

      if (verifyRes.error) {
        const lower = verifyRes.error.message?.toLowerCase() ?? '';
        if (lower.includes('captcha')) {
          return {
            error: new Error(
              'La verificación de seguridad falló o expiró. Recarga el widget e intenta nuevamente.'
            ),
          };
        }
        if (lower.includes('rate limit') || (verifyRes.error as { status?: number }).status === 429) {
          return {
            error: new Error('Demasiados intentos seguidos. Espera un momento antes de intentar de nuevo.'),
          };
        }
        return { error: new Error('La contraseña actual es incorrecta.') };
      }

      if (verifyRes.data?.user) {
        this._user.set(verifyRes.data.user);
      }
    }

    const updateRes = await this.supabase.auth.updateUser({
      password: params.newPassword,
      current_password: params.currentPassword,
      ...(nonce ? { nonce } : {}),
    });

    if (updateRes.error) {
      const lower = updateRes.error.message?.toLowerCase() ?? '';
      if (lower.includes('reauth') || lower.includes('nonce')) {
        return { error: updateRes.error, needsReauthOtp: true };
      }
      return { error: updateRes.error };
    }

    this._passwordRecoveryMode.set(false);
    if (updateRes.data?.user) {
      this._user.set(updateRes.data.user);
    }
    await this.refreshProfile();
    return { error: null };
  }

  async logIn(credentials: SignInWithPasswordCredentials) {
    const res = await this.supabase.auth.signInWithPassword(credentials);
    if (!res.error && res.data.user) {
      this._user.set(res.data.user);
      this._isAuthenticated.set(true);
      await this.loadUserProfile(res.data.user.id);
    }
    return res;
  }

  async updateOwnPasswordAndCompleteOnboarding(
    newPassword: string
  ): Promise<{ error: Error | null }> {
    if (this._isAuthenticated() !== true || !this.isActiveStaff()) {
      return { error: new Error('Se requiere una sesión activa de personal.') };
    }

    const { data: updateData, error: authErr } = await this.supabase.auth.updateUser({
      password: newPassword,
    });
    if (authErr) {
      return { error: authErr };
    }

    if (updateData?.user) {
      this._user.set(updateData.user);
    }

    const { data: rpcData, error: rpcErr } = await this.supabase.rpc(
      'completar_primer_cambio_clave_v1'
    );
    if (rpcErr) {
      return { error: rpcErr as unknown as Error };
    }

    const rpcResult = rpcData as { status?: string; message?: string } | null;
    if (rpcResult?.status === 'error') {
      return { error: new Error(rpcResult.message || 'No se pudo completar el cambio de contraseña.') };
    }

    await this.refreshProfile();
    return { error: null };
  }

  /**
   * Actualiza los datos editables propios (nombre_completo y telefono) del personal activo
   * vía RPC segura sin exponer mutación de rol, estado o correo.
   */
  async updateStaffOwnProfile(params: {
    nombre_completo: string;
    telefono?: string | null;
  }): Promise<{ error: Error | null }> {
    if (this._isAuthenticated() !== true || !this.isActiveStaff()) {
      return { error: new Error('Se requiere una sesión activa de personal.') };
    }

    const { data, error } = await this.supabase.rpc('actualizar_mi_perfil_personal_v1', {
      p_nombre_completo: params.nombre_completo.trim(),
      p_telefono: params.telefono?.trim() || null,
    });

    if (error) {
      return { error: error as unknown as Error };
    }

    const rpcResult = data as {
      status?: string;
      message?: string;
      perfil?: UserProfile;
    } | null;

    if (rpcResult?.status === 'error') {
      return {
        error: new Error(rpcResult.message || 'No se pudo actualizar tu perfil.'),
      };
    }

    if (rpcResult?.perfil) {
      this._profile.set(rpcResult.perfil);
      this._profileLoaded.set(true);
    } else {
      await this.refreshProfile();
    }

    return { error: null };
  }

  async signOut() {
    const res = await this.supabase.auth.signOut();
    if (!res.error) {
      this._user.set(null);
      this._isAuthenticated.set(false);
      this._profile.set(null);
      this._legacyRbacFallback.set(false);
    }
    return res;
  }
}
