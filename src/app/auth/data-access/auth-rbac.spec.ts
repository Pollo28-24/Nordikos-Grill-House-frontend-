import { TestBed } from '@angular/core/testing';
import { PLATFORM_ID, provideZonelessChangeDetection } from '@angular/core';
import { ActivatedRouteSnapshot, Router, RouterStateSnapshot } from '@angular/router';
import {
  ACTIVE_STAFF_ROLES,
  ASSIGNABLE_STAFF_ROLES,
  AuthService,
  DELIVERY_ACCESS_ROLES,
  KITCHEN_AND_POS_ROLES,
  MANAGER_ROLES,
  POS_ROLES,
  UserProfile,
} from './auth.services';
import { SupabaseService } from '@shared/data-access/supabase.service';
import { LoggerService } from '@core/services/logger.service';
import { PosOfflineCacheService } from '@core/services/pos-offline-cache.service';
import { privateGuard, publicGuard, resolveRootRedirectTarget, roleGuard } from '@shared/guards/auth-guard';

const AUTH_CACHE_KEY = 'nordikos_auth_profile_cache_v1';

function buildSupabaseMock(options: {
  sessionUser?: { id: string; email?: string; app_metadata?: Record<string, any> } | null;
  sessionError?: any;
  profileResponse?: { data: UserProfile | null; error: any };
}) {
  const maybeSingle = jasmine.createSpy('maybeSingle').and.resolveTo(
    options.profileResponse ?? { data: null, error: null }
  );
  const eq = jasmine.createSpy('eq').and.returnValue({ maybeSingle });
  const select = jasmine.createSpy('select').and.returnValue({ eq });
  const from = jasmine.createSpy('from').and.returnValue({ select });

  return {
    supabaseClient: {
      auth: {
        getSession: jasmine.createSpy('getSession').and.resolveTo({
          data: { session: options.sessionUser ? { user: options.sessionUser } : null },
          error: options.sessionError ?? null,
        }),
        refreshSession: jasmine.createSpy('refreshSession').and.resolveTo({
          data: { session: options.sessionUser ? { user: options.sessionUser } : null },
          error: null,
        }),
        onAuthStateChange: jasmine.createSpy('onAuthStateChange').and.returnValue({
          data: { subscription: { unsubscribe: () => {} } },
        }),
        signInWithPassword: jasmine.createSpy('signInWithPassword'),
        signOut: jasmine.createSpy('signOut').and.resolveTo({ error: null }),
        signUp: jasmine.createSpy('signUp'),
      },
      from,
    },
    spies: { from, select, eq, maybeSingle },
  };
}

describe('Fase 2 — RBAC AuthService & Route Guards', () => {
  const dummyRoute = {} as ActivatedRouteSnapshot;
  const dummyState = {} as RouterStateSnapshot;

  beforeEach(() => {
    localStorage.removeItem(AUTH_CACHE_KEY);
    localStorage.removeItem('sb-test-auth-token');
  });

  afterEach(() => {
    localStorage.removeItem(AUTH_CACHE_KEY);
    localStorage.removeItem('sb-test-auth-token');
  });

  async function setup(options: {
    sessionUser?: { id: string; email?: string; app_metadata?: Record<string, any> } | null;
    sessionError?: any;
    profileResponse?: { data: UserProfile | null; error: any };
    offlineCacheMock?: Partial<PosOfflineCacheService>;
  }) {
    const mock = buildSupabaseMock(options);
    const routerSpy = jasmine.createSpyObj<Router>('Router', ['navigateByUrl']);
    const loggerSpy = jasmine.createSpyObj<LoggerService>('LoggerService', ['info', 'warn', 'error']);
    const offlineCacheSpy =
      options.offlineCacheMock ??
      jasmine.createSpyObj<PosOfflineCacheService>('PosOfflineCacheService', ['clearByPrefix']);

    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        AuthService,
        { provide: SupabaseService, useValue: mock },
        { provide: Router, useValue: routerSpy },
        { provide: LoggerService, useValue: loggerSpy },
        { provide: PosOfflineCacheService, useValue: offlineCacheSpy },
        { provide: PLATFORM_ID, useValue: 'browser' },
      ],
    });

    const authService = TestBed.inject(AuthService);
    await authService.init();
    return { authService, routerSpy, loggerSpy, mock, offlineCacheSpy };
  }

  it('perfil admin activo habilita isActiveStaff, isAdminOrManager y roleGuard(MANAGER_ROLES)', async () => {
    const { authService, routerSpy } = await setup({
      sessionUser: { id: 'u-admin' },
      profileResponse: {
        data: { usuario_id: 'u-admin', nombre_completo: 'Admin', email: 'a@test.com', rol: 'admin', activo: true },
        error: null,
      },
    });

    expect(authService.isActiveStaff()).toBeTrue();
    expect(authService.isAdminOrManager()).toBeTrue();
    expect(authService.role()).toBe('admin');

    const canPrivate = TestBed.runInInjectionContext(() => privateGuard(dummyRoute, dummyState));
    const canAdmin = TestBed.runInInjectionContext(() => roleGuard(MANAGER_ROLES)(dummyRoute, dummyState));
    expect(canPrivate).toBeTrue();
    expect(canAdmin).toBeTrue();
    expect(routerSpy.navigateByUrl).not.toHaveBeenCalled();
  });

  it('perfil cajero activo pasa privateGuard pero es bloqueado en rutas de gerente/admin', async () => {
    const { authService, routerSpy } = await setup({
      sessionUser: { id: 'u-cajero' },
      profileResponse: {
        data: { usuario_id: 'u-cajero', nombre_completo: 'Cajero', email: 'c@test.com', rol: 'cajero', activo: true },
        error: null,
      },
    });

    expect(authService.isActiveStaff()).toBeTrue();
    expect(authService.isAdminOrManager()).toBeFalse();

    const canPos = TestBed.runInInjectionContext(() => privateGuard(dummyRoute, dummyState));
    const canSales = TestBed.runInInjectionContext(() => roleGuard(MANAGER_ROLES)(dummyRoute, dummyState));
    expect(canPos).toBeTrue();
    expect(canSales).toBeFalse();
    expect(routerSpy.navigateByUrl).toHaveBeenCalledWith('/home');
  });

  it('cuenta recien registrada (rol pendiente, activo false) es bloqueada hacia /auth/pending-approval', async () => {
    const { authService, routerSpy } = await setup({
      sessionUser: { id: 'u-pend' },
      profileResponse: {
        data: { usuario_id: 'u-pend', nombre_completo: 'Nuevo', email: 'n@test.com', rol: 'pendiente', activo: false },
        error: null,
      },
    });

    expect(authService.isAuthenticated()).toBeTrue();
    expect(authService.isActiveStaff()).toBeFalse();

    const canPrivate = TestBed.runInInjectionContext(() => privateGuard(dummyRoute, dummyState));
    expect(canPrivate).toBeFalse();
    expect(routerSpy.navigateByUrl).toHaveBeenCalledWith('/auth/pending-approval');

    routerSpy.navigateByUrl.calls.reset();
    const canPublic = TestBed.runInInjectionContext(() => publicGuard(dummyRoute, dummyState));
    expect(canPublic).toBeFalse();
    expect(routerSpy.navigateByUrl).toHaveBeenCalledWith('/auth/pending-approval');
  });

  it('usuario anonimo en privateGuard redirige a /auth/log-in y puede acceder a publicGuard', async () => {
    const { routerSpy } = await setup({ sessionUser: null });

    const canPrivate = TestBed.runInInjectionContext(() => privateGuard(dummyRoute, dummyState));
    expect(canPrivate).toBeFalse();
    expect(routerSpy.navigateByUrl).toHaveBeenCalledWith('/auth/log-in');

    const canPublic = TestBed.runInInjectionContext(() => publicGuard(dummyRoute, dummyState));
    expect(canPublic).toBeTrue();
  });

  it('fallback de despliegue gradual: si public.perfiles aun no existe (42P01), mantiene acceso operativo sin bloquear POS', async () => {
    const { authService } = await setup({
      sessionUser: { id: 'u-legacy' },
      profileResponse: {
        data: null,
        error: { code: '42P01', message: 'relation "public.perfiles" does not exist' },
      },
    });

    expect(authService.isAuthenticated()).toBeTrue();
    expect(authService.isActiveStaff()).toBeTrue();
    expect(authService.isAdminOrManager()).toBeTrue();
  });

  it('perfil cocinero activo habilita isKitchenStaff y ASSIGNABLE_STAFF_ROLES, pero queda fuera de POS_ROLES y MANAGER_ROLES', async () => {
    expect(ASSIGNABLE_STAFF_ROLES).toContain('cocinero');
    expect(ACTIVE_STAFF_ROLES).toContain('cocinero');

    const { authService, routerSpy } = await setup({
      sessionUser: { id: 'u-cocina' },
      profileResponse: {
        data: { usuario_id: 'u-cocina', nombre_completo: 'Chef KDS', email: 'chef@test.com', rol: 'cocinero', activo: true },
        error: null,
      },
    });

    expect(authService.isActiveStaff()).toBeTrue();
    expect(authService.isKitchenStaff()).toBeTrue();
    expect(authService.isPosStaff()).toBeFalse();
    expect(authService.isAdminOrManager()).toBeFalse();

    const canKds = TestBed.runInInjectionContext(() => roleGuard(ACTIVE_STAFF_ROLES)(dummyRoute, dummyState));
    const canPos = TestBed.runInInjectionContext(() => roleGuard(POS_ROLES)(dummyRoute, dummyState));
    const canAdmin = TestBed.runInInjectionContext(() => roleGuard(MANAGER_ROLES)(dummyRoute, dummyState));
    expect(canKds).toBeTrue();
    expect(canPos).toBeFalse();
    expect(canAdmin).toBeFalse();
    expect(routerSpy.navigateByUrl).toHaveBeenCalledWith('/kds');

    expect(
      resolveRootRedirectTarget({
        isBrowser: true,
        isNative: false,
        isAuthenticated: true,
        isCustomer: false,
        isActiveStaff: true,
        isKitchenStaff: true,
        mustChangePassword: false,
      })
    ).toBe('/kds');
  });

  it('perfil repartidor activo habilita isDeliveryStaff y DELIVERY_ACCESS_ROLES, quedando fuera de KITCHEN_AND_POS_ROLES y POS_ROLES', async () => {
    expect(ASSIGNABLE_STAFF_ROLES).toContain('repartidor');
    expect(ACTIVE_STAFF_ROLES).toContain('repartidor');
    expect(DELIVERY_ACCESS_ROLES).toContain('repartidor');
    expect(KITCHEN_AND_POS_ROLES).not.toContain('repartidor');

    const { authService, routerSpy } = await setup({
      sessionUser: { id: 'u-reparto' },
      profileResponse: {
        data: { usuario_id: 'u-reparto', nombre_completo: 'Moto Uno', email: 'moto@test.com', rol: 'repartidor', activo: true },
        error: null,
      },
    });

    expect(authService.isActiveStaff()).toBeTrue();
    expect(authService.isDeliveryStaff()).toBeTrue();
    expect(authService.isKitchenStaff()).toBeFalse();
    expect(authService.isPosStaff()).toBeFalse();
    expect(authService.isAdminOrManager()).toBeFalse();

    const canDelivery = TestBed.runInInjectionContext(() => roleGuard(DELIVERY_ACCESS_ROLES)(dummyRoute, dummyState));
    const canKds = TestBed.runInInjectionContext(() => roleGuard(KITCHEN_AND_POS_ROLES)(dummyRoute, dummyState));
    expect(canDelivery).toBeTrue();
    expect(canKds).toBeFalse();
    expect(routerSpy.navigateByUrl).toHaveBeenCalledWith('/delivery');

    expect(
      resolveRootRedirectTarget({
        isBrowser: true,
        isNative: false,
        isAuthenticated: true,
        isCustomer: false,
        isActiveStaff: true,
        isDeliveryStaff: true,
        mustChangePassword: false,
      })
    ).toBe('/delivery');
  });

  it('en fallo de red en loadUserProfile conserva perfil cacheado sin enviar a pending-approval', async () => {
    localStorage.setItem(
      AUTH_CACHE_KEY,
      JSON.stringify({
        usuario_id: 'u-admin',
        profile: {
          usuario_id: 'u-admin',
          nombre_completo: 'Uriel Admin',
          email: 'admin@nordikos.com',
          rol: 'admin',
          activo: true,
        },
        user: { id: 'u-admin', email: 'admin@nordikos.com' },
        cachedAt: Date.now(),
      })
    );

    const { authService, routerSpy } = await setup({
      sessionUser: { id: 'u-admin', email: 'admin@nordikos.com' },
      profileResponse: {
        data: null,
        error: new TypeError('Failed to fetch'),
      },
    });

    expect(authService.isActiveStaff()).toBeTrue();
    expect(authService.role()).toBe('admin');
    expect(authService.isOfflineSession()).toBeTrue();

    const canPrivate = TestBed.runInInjectionContext(() => privateGuard(dummyRoute, dummyState));
    expect(canPrivate).toBeTrue();
    expect(routerSpy.navigateByUrl).not.toHaveBeenCalledWith('/auth/pending-approval');
  });

  it('cuando el servidor responde data null SIN error de red limpia caché previo y marca pendiente', async () => {
    localStorage.setItem(
      AUTH_CACHE_KEY,
      JSON.stringify({
        usuario_id: 'u-revoked',
        profile: {
          usuario_id: 'u-revoked',
          nombre_completo: 'Ex Admin',
          email: 'revoked@nordikos.com',
          rol: 'admin',
          activo: true,
        },
        user: { id: 'u-revoked', email: 'revoked@nordikos.com' },
        cachedAt: Date.now(),
      })
    );

    const { authService } = await setup({
      sessionUser: { id: 'u-revoked', email: 'revoked@nordikos.com' },
      profileResponse: {
        data: null,
        error: null,
      },
    });

    expect(authService.isActiveStaff()).toBeFalse();
    expect(authService.role()).toBe('pendiente');
    expect(localStorage.getItem(AUTH_CACHE_KEY)).toBeNull();
  });

  it('en arranque offline restaura contingencia de staff cacheado y reconcilia al volver online', async () => {
    localStorage.setItem('sb-test-auth-token', '{"access_token":"cached-jwt"}');
    localStorage.setItem(
      AUTH_CACHE_KEY,
      JSON.stringify({
        usuario_id: 'u-mesero',
        profile: {
          usuario_id: 'u-mesero',
          nombre_completo: 'Mesero Offline',
          email: 'mesero@nordikos.com',
          rol: 'mesero',
          activo: true,
        },
        user: { id: 'u-mesero', email: 'mesero@nordikos.com' },
        cachedAt: Date.now(),
      })
    );

    const onLineSpy = spyOnProperty(navigator, 'onLine', 'get').and.returnValue(false);
    const { authService, mock } = await setup({
      sessionUser: null,
      sessionError: new TypeError('Failed to fetch'),
      profileResponse: {
        data: {
          usuario_id: 'u-mesero',
          nombre_completo: 'Mesero Online',
          email: 'mesero@nordikos.com',
          rol: 'mesero',
          activo: true,
        },
        error: null,
      },
    });

    expect(authService.isOnline()).toBeFalse();
    expect(authService.isAuthenticated()).toBeTrue();
    expect(authService.isActiveStaff()).toBeTrue();
    expect(authService.isOfflineSession()).toBeTrue();
    expect(authService.profile()?.nombre_completo).toBe('Mesero Offline');

    // Simular regreso de red
    onLineSpy.and.returnValue(true);
    mock.supabaseClient.auth.getSession.and.resolveTo({
      data: { session: { user: { id: 'u-mesero', email: 'mesero@nordikos.com' } } },
      error: null,
    });

    window.dispatchEvent(new Event('online'));
    await new Promise((r) => setTimeout(r, 20));

    expect(authService.isOnline()).toBeTrue();
    expect(authService.isOfflineSession()).toBeFalse();
    expect(authService.profile()?.nombre_completo).toBe('Mesero Online');
  });

  it('signOut limpia el caché local de perfil y catálogos por usuario', async () => {
    const clearByPrefixSpy = jasmine.createSpy('clearByPrefix').and.resolveTo();
    const { authService } = await setup({
      sessionUser: { id: 'u-admin' },
      profileResponse: {
        data: { usuario_id: 'u-admin', nombre_completo: 'Admin', email: 'a@test.com', rol: 'admin', activo: true },
        error: null,
      },
      offlineCacheMock: { clearByPrefix: clearByPrefixSpy } as any,
    });

    expect(localStorage.getItem(AUTH_CACHE_KEY)).not.toBeNull();
    await authService.signOut();

    expect(localStorage.getItem(AUTH_CACHE_KEY)).toBeNull();
    expect(clearByPrefixSpy).toHaveBeenCalledWith('products:user:');
    expect(clearByPrefixSpy).toHaveBeenCalledWith('categories:user:');
  });
});
