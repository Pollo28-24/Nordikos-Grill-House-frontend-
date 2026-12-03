import { computed, inject, Injectable, PLATFORM_ID, signal } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { SupabaseService } from '@shared/data-access/supabase.service';
import { LoggerService } from '@core/services/logger.service';
import { SignInWithPasswordCredentials, User } from '@supabase/supabase-js';

export type UserRole = 'admin' | 'gerente' | 'cajero' | 'mesero' | 'cocinero' | 'pendiente';

export interface UserProfile {
  usuario_id: string;
  nombre_completo: string;
  email: string | null;
  rol: UserRole;
  activo: boolean;
}

export const ACTIVE_STAFF_ROLES: readonly UserRole[] = [
  'admin',
  'gerente',
  'cajero',
  'mesero',
  'cocinero',
];

export const MANAGER_ROLES: readonly UserRole[] = ['admin', 'gerente'];

export interface EmailSignUp {
  email: string;
  password: string;
  name?: string;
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
    return Boolean(p && p.activo && ACTIVE_STAFF_ROLES.includes(p.rol));
  });

  readonly isAdminOrManager = computed<boolean>(() => {
    return this.isActiveStaff() && MANAGER_ROLES.includes(this.role());
  });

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
        .select('usuario_id, nombre_completo, email, rol, activo')
        .eq('usuario_id', userId)
        .maybeSingle();

      if (error) {
        const code = (error as { code?: string }).code ?? '';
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
    this.supabase.auth.onAuthStateChange((_event, session) => {
      const user = session?.user ?? null;
      this._user.set(user);
      this._isAuthenticated.set(!!user);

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
    return this.supabase.auth.signUp({
      email: credentials.email,
      password: credentials.password,
      options: {
        data: {
          name: credentials.name,
        },
        emailRedirectTo: isPlatformBrowser(this.platformId) ? `${window.location.origin}/auth/log-in` : '',
      },
    });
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
