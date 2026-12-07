import { importProvidersFrom, PLATFORM_ID, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRouteSnapshot, Router, RouterStateSnapshot, provideRouter } from '@angular/router';
import { routes } from '@app/app.routes';
import {
  AuthService,
  POS_ROLES,
  type UserProfile,
} from '@auth/data-access/auth.services';
import ChangePasswordComponent from '@auth/features/change-password/change-password';
import { LoggerService } from '@core/services/logger.service';
import { ToastService } from '@core/services/toast.service';
import { ManageStaffPage } from '@pages/manage-staff/manage-staff';
import StaffProfilePage from '@pages/staff-profile/staff-profile';
import { SupabaseService } from '@shared/data-access/supabase.service';
import {
  changePasswordGuard,
  privateGuard,
  publicGuard,
  resolveRootRedirectTarget,
  roleGuard,
  rootRedirectFn,
} from '@shared/guards/auth-guard';
import {
  AlertCircle,
  ArrowLeft,
  Bell,
  BookOpen,
  Check,
  Copy,
  Eye,
  EyeOff,
  Home,
  Info,
  KeyRound,
  Loader2,
  Lock,
  LogOut,
  Mail,
  Menu,
  Phone,
  PlusCircle,
  RefreshCw,
  Search,
  Shield,
  ShieldCheck,
  TrendingUp,
  User,
  UserPlus,
  Users,
  X,
} from 'lucide-angular';
import { LucideAngularModule } from 'lucide-angular';

describe('Fase 1 Bloque 2 — Guards, Onboarding y POS_ROLES RBAC', () => {
  let router: Router;
  let authService: AuthService;
  let loggerSpy: jasmine.SpyObj<LoggerService>;
  let authUpdateUserSpy: jasmine.Spy;
  let rpcSpy: jasmine.Spy;
  let maybeSingleSpy: jasmine.Spy;
  let selectColumnsHistory: string[];

  const dummyRoute = {} as ActivatedRouteSnapshot;
  const dummyState = {} as RouterStateSnapshot;

  beforeEach(() => {
    selectColumnsHistory = [];
    authUpdateUserSpy = jasmine.createSpy('updateUser').and.resolveTo({
      data: { user: { id: 'user-1', email: 'staff@nordikos.com' } },
      error: null,
    });
    rpcSpy = jasmine.createSpy('rpc').and.resolveTo({
      data: { status: 'success', usuario_id: 'user-1', debe_cambiar_clave: false },
      error: null,
    });
    maybeSingleSpy = jasmine.createSpy('maybeSingle').and.resolveTo({
      data: {
        usuario_id: 'user-1',
        nombre_completo: 'Mesero Prueba',
        email: 'staff@nordikos.com',
        telefono: '9510001122',
        rol: 'mesero',
        tipo_cuenta: 'personal',
        activo: true,
        debe_cambiar_clave: false,
      },
      error: null,
    });

    const supabaseMock = {
      supabaseClient: {
        auth: {
          getSession: jasmine.createSpy('getSession').and.resolveTo({
            data: { session: null },
            error: null,
          }),
          onAuthStateChange: jasmine.createSpy('onAuthStateChange').and.returnValue({
            data: { subscription: { unsubscribe: jasmine.createSpy('unsubscribe') } },
          }),
          updateUser: authUpdateUserSpy,
          signOut: jasmine.createSpy('signOut').and.resolveTo({ error: null }),
        },
        from: jasmine.createSpy('from').and.callFake(() => ({
          select: jasmine.createSpy('select').and.callFake((cols: string) => {
            selectColumnsHistory.push(cols);
            return {
              eq: jasmine.createSpy('eq').and.returnValue({
                maybeSingle: maybeSingleSpy,
              }),
            };
          }),
        })),
        rpc: rpcSpy,
      },
    };

    loggerSpy = jasmine.createSpyObj<LoggerService>('LoggerService', ['info', 'warn', 'error']);

    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        provideRouter([]),
        { provide: PLATFORM_ID, useValue: 'browser' },
        { provide: SupabaseService, useValue: supabaseMock },
        { provide: LoggerService, useValue: loggerSpy },
        AuthService,
      ],
    });

    router = TestBed.inject(Router);
    spyOn(router, 'navigateByUrl').and.resolveTo(true);
    authService = TestBed.inject(AuthService);
  });

  function setAuthState(profile: UserProfile | null, authenticated = true) {
    (authService as unknown as { _user: { set: (v: unknown) => void } })._user.set(
      authenticated ? { id: profile?.usuario_id ?? 'user-1' } : null
    );
    (authService as unknown as { _isAuthenticated: { set: (v: boolean) => void } })._isAuthenticated.set(
      authenticated
    );
    (authService as unknown as { _profile: { set: (v: UserProfile | null) => void } })._profile.set(
      profile
    );
  }

  it('calcula correctamente isAdmin, isPosStaff y bloquea tipo_cuenta cliente como staff activo', () => {
    setAuthState({
      usuario_id: 'admin-1',
      nombre_completo: 'Admin',
      email: 'admin@nordikos.com',
      rol: 'admin',
      tipo_cuenta: 'personal',
      activo: true,
      debe_cambiar_clave: false,
    });
    expect(authService.isAdmin()).toBeTrue();
    expect(authService.isPosStaff()).toBeTrue();
    expect(authService.isActiveStaff()).toBeTrue();

    setAuthState({
      usuario_id: 'coc-1',
      nombre_completo: 'Chef',
      email: 'chef@nordikos.com',
      rol: 'cocinero',
      tipo_cuenta: 'personal',
      activo: true,
      debe_cambiar_clave: false,
    });
    expect(authService.isActiveStaff()).toBeTrue();
    expect(authService.isPosStaff()).toBeFalse();
    expect(authService.isAdmin()).toBeFalse();

    setAuthState({
      usuario_id: 'cli-1',
      nombre_completo: 'Cliente',
      email: 'cliente@nordikos.com',
      rol: 'mesero',
      tipo_cuenta: 'cliente',
      activo: true,
      debe_cambiar_clave: false,
    });
    expect(authService.isActiveStaff()).toBeFalse();
    expect(authService.isPosStaff()).toBeFalse();
  });

  it('redirige usuarios con debe_cambiar_clave=true a /auth/change-password sin bucles', async () => {
    setAuthState({
      usuario_id: 'mesero-1',
      nombre_completo: 'Mesero Nuevo',
      email: 'mesero@nordikos.com',
      rol: 'mesero',
      tipo_cuenta: 'personal',
      activo: true,
      debe_cambiar_clave: true,
    });

    expect(authService.mustChangePassword()).toBeTrue();

    const privateRes = await TestBed.runInInjectionContext(() =>
      privateGuard(dummyRoute, dummyState)
    );
    expect(privateRes).toBeFalse();
    expect(router.navigateByUrl).toHaveBeenCalledWith('/auth/change-password');

    const roleRes = await TestBed.runInInjectionContext(() =>
      roleGuard(POS_ROLES)(dummyRoute, dummyState)
    );
    expect(roleRes).toBeFalse();
    expect(router.navigateByUrl).toHaveBeenCalledWith('/auth/change-password');

    const publicRes = await TestBed.runInInjectionContext(() =>
      publicGuard(dummyRoute, dummyState)
    );
    expect(publicRes).toBeFalse();
    expect(router.navigateByUrl).toHaveBeenCalledWith('/auth/change-password');

    const onboardingRes = await TestBed.runInInjectionContext(() =>
      changePasswordGuard(dummyRoute, dummyState)
    );
    expect(onboardingRes).toBeTrue();
  });

  it('bloquea /auth/change-password a usuarios sin cambio obligatorio pendiente y bloquea cocinero en POS', async () => {
    setAuthState({
      usuario_id: 'coc-1',
      nombre_completo: 'Cocinero',
      email: 'cocina@nordikos.com',
      rol: 'cocinero',
      tipo_cuenta: 'personal',
      activo: true,
      debe_cambiar_clave: false,
    });

    const onboardingRes = await TestBed.runInInjectionContext(() =>
      changePasswordGuard(dummyRoute, dummyState)
    );
    expect(onboardingRes).toBeFalse();
    expect(router.navigateByUrl).toHaveBeenCalledWith('/home');

    const posRes = await TestBed.runInInjectionContext(() =>
      roleGuard(POS_ROLES)(dummyRoute, dummyState)
    );
    expect(posRes).toBeFalse();
    expect(router.navigateByUrl).toHaveBeenCalledWith('/home');

    const staffRes = await TestBed.runInInjectionContext(() =>
      roleGuard(['admin'])(dummyRoute, dummyState)
    );
    expect(staffRes).toBeFalse();
    expect(router.navigateByUrl).toHaveBeenCalledWith('/home');
  });

  it('updateOwnPasswordAndCompleteOnboarding actualiza auth, llama completar_primer_cambio_clave_v1 y limpia flag', async () => {
    setAuthState({
      usuario_id: 'user-1',
      nombre_completo: 'Mesero Prueba',
      email: 'staff@nordikos.com',
      rol: 'mesero',
      tipo_cuenta: 'personal',
      activo: true,
      debe_cambiar_clave: true,
    });

    const result = await authService.updateOwnPasswordAndCompleteOnboarding('NuevaClave123');
    expect(result.error).toBeNull();
    expect(authUpdateUserSpy).toHaveBeenCalledWith({ password: 'NuevaClave123' });
    expect(rpcSpy).toHaveBeenCalledWith('completar_primer_cambio_clave_v1');
    expect(authService.mustChangePassword()).toBeFalse();
  });

  it('degrada gracefully select de perfiles cuando la BD aún no tiene columnas 2B (42703)', async () => {
    maybeSingleSpy.and.returnValues(
      Promise.resolve({ data: null, error: { code: '42703', message: 'column does not exist' } }),
      Promise.resolve({
        data: {
          usuario_id: 'admin-1',
          nombre_completo: 'Admin Legacy',
          email: 'admin@nordikos.com',
          rol: 'admin',
          activo: true,
        },
        error: null,
      })
    );

    setAuthState(
      {
        usuario_id: 'admin-1',
        nombre_completo: 'Admin Legacy',
        email: 'admin@nordikos.com',
        rol: 'admin',
        activo: true,
      },
      true
    );

    const profile = await authService.refreshProfile();
    expect(selectColumnsHistory.length).toBe(2);
    expect(profile?.rol).toBe('admin');
    expect(authService.isActiveStaff()).toBeTrue();
    expect(authService.mustChangePassword()).toBeFalse();
  });

  it('app.routes protege /staff solo para admin y todas las rutas /orders/* con guards activos', () => {
    const staffRoute = routes.find((r) => r.path === 'staff');
    const ordersNew = routes.find((r) => r.path === 'orders/new');
    const ordersByService = routes.find((r) => r.path === 'orders/by-service');
    const ordersRequests = routes.find((r) => r.path === 'orders/requests');
    const ordersDetail = routes.find((r) => r.path === 'orders/:id');

    expect(staffRoute).toBeDefined();
    expect(staffRoute?.canActivate?.length).toBe(2);
    expect(ordersNew?.canActivate?.length).toBe(2);
    expect(ordersByService?.canActivate?.length).toBe(2);
    expect(ordersRequests?.canActivate?.length).toBe(2);
    expect(ordersDetail?.canActivate?.length).toBe(2);
  });
});

describe('Componentes UI 2B (compilación AOT y controles)', () => {
  beforeEach(() => {
    const supabaseMock = {
      supabaseClient: {
        auth: {
          getSession: jasmine.createSpy('getSession').and.resolveTo({
            data: { session: null },
            error: null,
          }),
          onAuthStateChange: jasmine.createSpy('onAuthStateChange').and.returnValue({
            data: { subscription: { unsubscribe: jasmine.createSpy('unsubscribe') } },
          }),
        },
        from: jasmine.createSpy('from').and.returnValue({
          select: jasmine.createSpy('select').and.returnValue({
            eq: jasmine.createSpy('eq').and.returnValue({
              order: jasmine.createSpy('orderFirst').and.returnValue({
                order: jasmine.createSpy('orderSecond').and.resolveTo({ data: [], error: null }),
              }),
              maybeSingle: jasmine.createSpy('maybeSingle').and.resolveTo({ data: null, error: null }),
            }),
          }),
        }),
      },
    };

    const toastSpy = jasmine.createSpyObj<ToastService>('ToastService', ['show']);
    const loggerSpy = jasmine.createSpyObj<LoggerService>('LoggerService', ['info', 'warn', 'error']);

    TestBed.configureTestingModule({
      imports: [ChangePasswordComponent, ManageStaffPage, StaffProfilePage],
      providers: [
        provideZonelessChangeDetection(),
        provideRouter([]),
        { provide: PLATFORM_ID, useValue: 'server' },
        { provide: SupabaseService, useValue: supabaseMock },
        { provide: ToastService, useValue: toastSpy },
        { provide: LoggerService, useValue: loggerSpy },
        importProvidersFrom(
          LucideAngularModule.pick({
            AlertCircle,
            ArrowLeft,
            Bell,
            BookOpen,
            Check,
            Copy,
            Eye,
            EyeOff,
            Home,
            Info,
            KeyRound,
            Loader2,
            Lock,
            LogOut,
            Mail,
            Menu,
            Phone,
            PlusCircle,
            RefreshCw,
            Search,
            Shield,
            ShieldCheck,
            TrendingUp,
            User,
            UserPlus,
            Users,
            X,
          })
        ),
      ],
    });
  });

  it('ChangePasswordComponent alterna visibilidad de contraseña sin errores de template', () => {
    const fixture = TestBed.createComponent(ChangePasswordComponent);
    fixture.detectChanges();
    const cmp = fixture.componentInstance;

    expect(cmp.showPassword()).toBeFalse();
    expect(cmp.showConfirm()).toBeFalse();

    cmp.toggleShowPassword();
    cmp.toggleShowConfirm();
    fixture.detectChanges();

    expect(cmp.showPassword()).toBeTrue();
    expect(cmp.showConfirm()).toBeTrue();
  });

  it('ManageStaffPage compila su template y alterna formulario de alta', () => {
    const fixture = TestBed.createComponent(ManageStaffPage);
    fixture.detectChanges();
    const cmp = fixture.componentInstance;

    expect(cmp.showCreateForm()).toBeFalse();
    cmp.toggleCreateForm();
    fixture.detectChanges();
    expect(cmp.showCreateForm()).toBeTrue();
  });

  it('StaffProfilePage compila su template, edita datos personales y valida cambio de contraseña', () => {
    const fixture = TestBed.createComponent(StaffProfilePage);
    fixture.detectChanges();
    const cmp = fixture.componentInstance;

    expect(cmp.activeTab()).toBe('profile');
    cmp.profileForm.patchValue({
      nombre_completo: 'Uriel Backhoff',
      telefono: '951 123 4567',
    });
    expect(cmp.profileForm.valid).toBeTrue();

    cmp.activeTab.set('security');
    fixture.detectChanges();

    cmp.passwordForm.patchValue({
      currentPassword: 'OldPassword1!',
      newPassword: 'NewPassword2!',
      confirmPassword: 'NewPassword2!',
    });
    fixture.detectChanges();

    expect(cmp.passwordForm.valid).toBeTrue();
    expect(cmp.policy().hasMinLength).toBeTrue();
    expect(cmp.policy().hasUpperAndLower).toBeTrue();
    expect(cmp.policy().hasDigit).toBeTrue();

    cmp.passwordForm.controls.confirmPassword.setValue('Diferente3!');
    expect(cmp.passwordForm.hasError('passwordMismatch')).toBeTrue();
  });

  it('la ruta /mi-perfil está registrada y protegida por privateGuard', () => {
    const miPerfil = routes.find((r) => r.path === 'mi-perfil');
    expect(miPerfil).toBeDefined();
    expect(miPerfil?.canActivate).toContain(privateGuard);
  });

  it('resolveRootRedirectTarget enruta Web hacia /menu y APK nativo hacia el panel interno', () => {
    // SSR y visitantes/clientes Web aterrizan directo en /menu
    expect(
      resolveRootRedirectTarget({
        isBrowser: false,
        isNative: false,
        isAuthenticated: false,
        isCustomer: false,
        isActiveStaff: false,
        mustChangePassword: false,
      })
    ).toBe('/menu');

    expect(
      resolveRootRedirectTarget({
        isBrowser: true,
        isNative: false,
        isAuthenticated: true,
        isCustomer: true,
        isActiveStaff: false,
        mustChangePassword: false,
      })
    ).toBe('/menu');

    // Staff activo ya logueado en Web entra al POS interno
    expect(
      resolveRootRedirectTarget({
        isBrowser: true,
        isNative: false,
        isAuthenticated: true,
        isCustomer: false,
        isActiveStaff: true,
        mustChangePassword: false,
      })
    ).toBe('/home');

    // APK nativo sin sesión va hacia /home (donde privateGuard envía al Login)
    expect(
      resolveRootRedirectTarget({
        isBrowser: true,
        isNative: true,
        isAuthenticated: false,
        isCustomer: false,
        isActiveStaff: false,
        mustChangePassword: false,
      })
    ).toBe('/home');

    // APK nativo con onboarding pendiente va a /auth/change-password
    expect(
      resolveRootRedirectTarget({
        isBrowser: true,
        isNative: true,
        isAuthenticated: true,
        isCustomer: false,
        isActiveStaff: true,
        mustChangePassword: true,
      })
    ).toBe('/auth/change-password');

    // Rutas raíz y wildcard usan rootRedirectFn
    const emptyRoute = routes.find((r) => r.path === '');
    const wildcardRoute = routes.find((r) => r.path === '**');
    expect(emptyRoute?.redirectTo).toBe(rootRedirectFn);
    expect(wildcardRoute?.redirectTo).toBe(rootRedirectFn);
  });
});
