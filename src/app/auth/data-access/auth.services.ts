import { computed, DestroyRef, inject, Injectable, PLATFORM_ID, signal } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { Capacitor } from '@capacitor/core';
import { SupabaseService } from '@shared/data-access/supabase.service';
import { LoggerService } from '@core/services/logger.service';
import {
  isBrowserOffline,
  isNetworkFailure,
  PosOfflineCacheService,
} from '@core/services/pos-offline-cache.service';
import { SignInWithPasswordCredentials, User } from '@supabase/supabase-js';

export const AUTH_PROFILE_CACHE_KEY = 'nordikos_auth_profile_cache_v1';

interface CachedAuthState {
  usuario_id: string;
  profile: UserProfile;
  user: {
    id: string;
    email?: string | null;
    app_metadata?: Record<string, unknown>;
    user_metadata?: Record<string, unknown>;
  };
  cachedAt: number;
}

export type UserRole =
  | 'admin'
  | 'gerente'
  | 'cajero'
  | 'mesero'
  | 'cocinero'
  | 'repartidor'
  | 'pendiente'
  | 'cliente';
export type AccountType = 'personal' | 'cliente';
export type AssignableStaffRole = 'gerente' | 'cajero' | 'mesero' | 'cocinero' | 'repartidor';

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
  'repartidor',
];

export const POS_ROLES: readonly UserRole[] = ['admin', 'gerente', 'cajero', 'mesero'];
export const KITCHEN_AND_POS_ROLES: readonly UserRole[] = [
  'admin',
  'gerente',
  'cajero',
  'mesero',
  'cocinero',
];
export const DELIVERY_ACCESS_ROLES: readonly UserRole[] = [
  'admin',
  'gerente',
  'cajero',
  'mesero',
  'repartidor',
];
export const ASSIGNABLE_STAFF_ROLES: readonly AssignableStaffRole[] = [
  'gerente',
  'cajero',
  'mesero',
  'cocinero',
  'repartidor',
];
export const MANAGER_ROLES: readonly UserRole[] = ['admin', 'gerente'];

export const USER_ROLE_LABELS: Record<UserRole, string> = {
  admin: 'Administrador',
  gerente: 'Gerente',
  cajero: 'Cajero',
  mesero: 'Mesero',
  cocinero: 'Cocinero',
  repartidor: 'Repartidor',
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
  private destroyRef = inject(DestroyRef);
  private supabase = inject(SupabaseService).supabaseClient;
  private logger = inject(LoggerService);
  private offlineCache = inject(PosOfflineCacheService, { optional: true });

  private readonly _user = signal<User | null>(null);
  private readonly _isAuthenticated = signal<boolean | null>(null); // null means "not checked yet"
  private readonly _profile = signal<UserProfile | null>(null);
  private readonly _profileLoaded = signal<boolean>(false);
  private readonly _legacyRbacFallback = signal<boolean>(false);
  private readonly _isOnline = signal<boolean>(true);
  private readonly _isOfflineSession = signal<boolean>(false);
  private networkListenersBound = false;

  readonly user = this._user.asReadonly();
  readonly isAuthenticated = this._isAuthenticated.asReadonly();
  readonly profile = this._profile.asReadonly();
  readonly profileLoaded = this._profileLoaded.asReadonly();
  readonly isOnline = this._isOnline.asReadonly();
  readonly isOfflineSession = this._isOfflineSession.asReadonly();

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

  readonly isDeliveryStaff = computed<boolean>(() => {
    return this.isActiveStaff() && this.role() === 'repartidor';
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
      this._isOnline.set(!isBrowserOffline());
      this.setupNetworkListeners();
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
      this._isOfflineSession.set(false);
      return;
    }

    this._isOnline.set(!isBrowserOffline());
    this.setupNetworkListeners();

    try {
      const { data: { session }, error } = await this.supabase.auth.getSession();
      if (error) {
        if (this.tryRestoreOfflineContingencySession(error)) {
          return;
        }
        throw error;
      }

      const user = session?.user ?? null;
      if (user) {
        this._user.set(user);
        this._isAuthenticated.set(true);
        await this.loadUserProfile(user.id, user);
        return;
      }

      if (this.tryRestoreOfflineContingencySession(null)) {
        return;
      }

      this._user.set(null);
      this._isAuthenticated.set(false);
      this._profile.set(null);
      this._legacyRbacFallback.set(false);
      this._isOfflineSession.set(false);
      this._profileLoaded.set(true);
    } catch (error) {
      if (this.tryRestoreOfflineContingencySession(error)) {
        return;
      }
      this.logger.error('Error during auth initialization', error, 'AuthService');
      this._user.set(null);
      this._isAuthenticated.set(false);
      this._profile.set(null);
      this._legacyRbacFallback.set(false);
      this._isOfflineSession.set(false);
      this._profileLoaded.set(true);
    }
  }

  async refreshProfile(): Promise<UserProfile | null> {
    const currentUser = this._user();
    if (!currentUser) {
      this._profile.set(null);
      this._isOfflineSession.set(false);
      this._profileLoaded.set(true);
      return null;
    }
    return this.loadUserProfile(currentUser.id, currentUser);
  }

  private async loadUserProfile(
    userId: string,
    userObj: User | null = this._user()
  ): Promise<UserProfile | null> {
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
          this._isOfflineSession.set(false);
          if (legacyProfile) {
            this.saveCachedAuthState(userId, legacyProfile, userObj);
          } else {
            this.clearCachedAuthState(userId);
          }
          this._profileLoaded.set(true);
          return legacyProfile;
        }

        // Compatibilidad sin interrupcion mientras Fase 2 BD aun no se aplica en produccion
        if (code === '42P01' || code === 'PGRST205') {
          this._legacyRbacFallback.set(true);
          this._profile.set(null);
          this._isOfflineSession.set(false);
          this._profileLoaded.set(true);
          return null;
        }
        throw error;
      }

      this._legacyRbacFallback.set(false);
      const profile = (data as UserProfile | null) ?? null;
      this._profile.set(profile);
      this._isOfflineSession.set(false);
      if (profile) {
        this.saveCachedAuthState(userId, profile, userObj);
      } else {
        // Respuesta explícita del servidor sin perfil (usuario pendiente/eliminado)
        this.clearCachedAuthState(userId);
      }
      this._profileLoaded.set(true);
      return profile;
    } catch (error) {
      this.logger.error('Error loading user RBAC profile', error, 'AuthService');
      if (isNetworkFailure(error)) {
        const fallback = this.resolveOfflineFallbackProfile(userId, userObj);
        if (fallback) {
          this._legacyRbacFallback.set(false);
          this._profile.set(fallback);
          this._isOfflineSession.set(true);
          this._profileLoaded.set(true);
          return fallback;
        }
      }

      this._legacyRbacFallback.set(false);
      this._profile.set(null);
      this._isOfflineSession.set(false);
      this._profileLoaded.set(true);
      return null;
    }
  }

  private setupAuthListener() {
    this.supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_OUT') {
        this._passwordRecoveryMode.set(false);
        this.clearCachedAuthState();
        this._user.set(null);
        this._isAuthenticated.set(false);
        this._profile.set(null);
        this._legacyRbacFallback.set(false);
        this._isOfflineSession.set(false);
        this._profileLoaded.set(true);
        return;
      }

      const user = session?.user ?? null;
      if (!user) {
        // Evitar expulsión silenciosa offline cuando falla refresh en segundo plano sin SIGNED_OUT
        if (this.tryRestoreOfflineContingencySession(null)) {
          return;
        }
        this._user.set(null);
        this._isAuthenticated.set(false);
        this._profile.set(null);
        this._legacyRbacFallback.set(false);
        this._isOfflineSession.set(false);
        this._profileLoaded.set(true);
        return;
      }

      this._user.set(user);
      this._isAuthenticated.set(true);

      if (event === 'PASSWORD_RECOVERY') {
        this._passwordRecoveryMode.set(true);
      }

      void this.loadUserProfile(user.id, user);
    });
  }

  private setupNetworkListeners(): void {
    if (this.networkListenersBound || !isPlatformBrowser(this.platformId)) {
      return;
    }
    this.networkListenersBound = true;

    const handleOnline = () => {
      this._isOnline.set(true);
      if (this._isAuthenticated() === true || this._isOfflineSession()) {
        void this.reconcileOnlineSession();
      }
    };

    const handleOffline = () => {
      this._isOnline.set(false);
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    this.destroyRef.onDestroy(() => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    });
  }

  private async reconcileOnlineSession(): Promise<void> {
    if (isBrowserOffline()) return;
    try {
      const getSessionRes = await this.supabase.auth.getSession();
      if (getSessionRes.error) {
        if (!isNetworkFailure(getSessionRes.error)) {
          await this.handleInvalidatedSession();
        }
        return;
      }

      let activeSession = getSessionRes.data?.session ?? null;
      if (!activeSession && typeof this.supabase.auth.refreshSession === 'function') {
        const refreshed = await this.supabase.auth.refreshSession();
        if (refreshed.error && !isNetworkFailure(refreshed.error)) {
          await this.handleInvalidatedSession();
          return;
        }
        activeSession = refreshed.data?.session ?? null;
      }

      if (activeSession?.user) {
        this._user.set(activeSession.user);
        this._isAuthenticated.set(true);
        await this.loadUserProfile(activeSession.user.id, activeSession.user);
      } else if (!this._isOfflineSession()) {
        await this.handleInvalidatedSession();
      }
    } catch (err) {
      if (!isNetworkFailure(err)) {
        await this.handleInvalidatedSession();
      }
    }
  }

  private async handleInvalidatedSession(): Promise<void> {
    this.clearCachedAuthState();
    this._user.set(null);
    this._isAuthenticated.set(false);
    this._profile.set(null);
    this._legacyRbacFallback.set(false);
    this._isOfflineSession.set(false);
    this._profileLoaded.set(true);
  }

  private tryRestoreOfflineContingencySession(error: unknown): boolean {
    if (!isPlatformBrowser(this.platformId)) return false;

    const offlineOrNetworkErr = isBrowserOffline() || isNetworkFailure(error);
    if (!offlineOrNetworkErr) return false;

    const isNative = Capacitor.isNativePlatform();
    // Si está en APK nativo o el navegador reporta offline, restaurar último staff activo cacheado
    if (!isNative && !isBrowserOffline()) return false;

    const cached = this.readCachedAuthState();
    if (!cached || !cached.profile?.activo || !ACTIVE_STAFF_ROLES.includes(cached.profile.rol)) {
      return false;
    }

    // Si en web normal la sesión ya expiró/no existe token en localStorage, no restaurar sin evidencia
    if (!isNative && !this.hasPersistedSupabaseSessionToken()) {
      return false;
    }

    this._user.set(cached.user as User);
    this._isAuthenticated.set(true);
    this._legacyRbacFallback.set(false);
    this._profile.set(cached.profile);
    this._isOfflineSession.set(true);
    this._profileLoaded.set(true);
    return true;
  }

  private resolveOfflineFallbackProfile(
    userId: string,
    userObj: User | null
  ): UserProfile | null {
    const inMemory = this._profile();
    if (inMemory && inMemory.usuario_id === userId) {
      return inMemory;
    }

    const cached = this.readCachedAuthState();
    if (cached && cached.usuario_id === userId) {
      return cached.profile;
    }

    if (userObj && userObj.id === userId) {
      return this.buildFallbackProfileFromJwt(userObj);
    }

    return null;
  }

  private buildFallbackProfileFromJwt(user: User): UserProfile | null {
    const appMeta = (user.app_metadata ?? {}) as Record<string, unknown>;
    const rawRol = appMeta['app_rol'];
    if (typeof rawRol !== 'string') return null;

    const rol = rawRol as UserRole;
    const activo = appMeta['app_activo'] === true;
    const tipoCuenta = (appMeta['app_tipo_cuenta'] as AccountType | undefined) ?? undefined;
    const debeCambiar = Boolean(appMeta['app_debe_cambiar_clave']);
    const metaNombre =
      (user.user_metadata?.['nombre_completo'] as string | undefined) ||
      (user.user_metadata?.['name'] as string | undefined) ||
      user.email ||
      'Personal';

    return {
      usuario_id: user.id,
      nombre_completo: metaNombre,
      email: user.email ?? null,
      rol,
      tipo_cuenta: tipoCuenta,
      activo,
      debe_cambiar_clave: debeCambiar,
    };
  }

  private saveCachedAuthState(
    userId: string,
    profile: UserProfile,
    userObj: User | null
  ): void {
    if (!isPlatformBrowser(this.platformId) || typeof localStorage === 'undefined') return;
    try {
      const payload: CachedAuthState = {
        usuario_id: userId,
        profile,
        user: {
          id: userObj?.id ?? userId,
          email: userObj?.email ?? profile.email ?? null,
          app_metadata: (userObj?.app_metadata as Record<string, unknown>) ?? {},
          user_metadata: (userObj?.user_metadata as Record<string, unknown>) ?? {},
        },
        cachedAt: Date.now(),
      };
      localStorage.setItem(AUTH_PROFILE_CACHE_KEY, JSON.stringify(payload));
    } catch {
      // Silencioso en caso de storage restringido
    }
  }

  private readCachedAuthState(): CachedAuthState | null {
    if (!isPlatformBrowser(this.platformId) || typeof localStorage === 'undefined') return null;
    try {
      const raw = localStorage.getItem(AUTH_PROFILE_CACHE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as CachedAuthState;
      if (!parsed?.usuario_id || !parsed?.profile?.usuario_id) return null;
      return parsed;
    } catch {
      return null;
    }
  }

  private clearCachedAuthState(onlyForUserId?: string): void {
    if (!isPlatformBrowser(this.platformId) || typeof localStorage === 'undefined') return;
    try {
      if (onlyForUserId) {
        const current = this.readCachedAuthState();
        if (current && current.usuario_id !== onlyForUserId) return;
      }
      localStorage.removeItem(AUTH_PROFILE_CACHE_KEY);
    } catch {
      // Ignore cleanup failure
    }
  }

  private hasPersistedSupabaseSessionToken(): boolean {
    if (!isPlatformBrowser(this.platformId) || typeof localStorage === 'undefined') return false;
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key && /^sb-.*-auth-token$/i.test(key) && localStorage.getItem(key)) {
          return true;
        }
      }
      return false;
    } catch {
      return false;
    }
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
    this.clearCachedAuthState();
    void this.offlineCache?.clearByPrefix('products:user:');
    void this.offlineCache?.clearByPrefix('categories:user:');
    let res: { error: any };
    try {
      res = await this.supabase.auth.signOut();
    } catch (err) {
      res = { error: err };
    }
    this._user.set(null);
    this._isAuthenticated.set(false);
    this._profile.set(null);
    this._legacyRbacFallback.set(false);
    this._isOfflineSession.set(false);
    this._passwordRecoveryMode.set(false);
    return res;
  }
}
