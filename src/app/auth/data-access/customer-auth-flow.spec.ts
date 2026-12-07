import { PLATFORM_ID, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRouteSnapshot, Router, RouterStateSnapshot } from '@angular/router';
import {
  AuthService,
  POS_ROLES,
  type UserProfile,
} from './auth.services';
import { SupabaseService } from '@shared/data-access/supabase.service';
import { LoggerService } from '@core/services/logger.service';
import { ClientOrdersService } from '@core/services/client-orders.service';
import { CustomerAccountService } from '@core/services/customer-account.service';
import { PublicCartService } from '@core/services/public-cart.service';
import { ProductsService } from '@core/services/products.service';
import { ProductsApi } from '@core/api/products.api';
import { ModifiersService } from '@core/services/modifiers/modifiers.service';
import {
  changePasswordGuard,
  customerGuard,
  privateGuard,
  publicGuard,
  roleGuard,
} from '@shared/guards/auth-guard';

describe('Fase 1 Etapa 2C-2 — Cliente Autoregistrable, Guards, GPS Fresco y Reordenar', () => {
  const dummyRoute = {} as ActivatedRouteSnapshot;
  const dummyState = {} as RouterStateSnapshot;

  let routerSpy: jasmine.SpyObj<Router>;
  let loggerSpy: jasmine.SpyObj<LoggerService>;
  let rpcSpy: jasmine.Spy;
  let authVerifyOtpSpy: jasmine.Spy;
  let authResendSpy: jasmine.Spy;
  let authResetPassSpy: jasmine.Spy;
  let authReauthSpy: jasmine.Spy;
  let authUpdateUserSpy: jasmine.Spy;
  let authSignUpSpy: jasmine.Spy;
  let authSignInWithPasswordSpy: jasmine.Spy;

  function configureModule(options: {
    sessionUser?: { id: string; email?: string } | null;
    profile?: UserProfile | null;
    catalogProducts?: any[];
  }) {
    rpcSpy = jasmine.createSpy('rpc').and.resolveTo({
      data: {
        status: 'success',
        cliente: {
          id: 99,
          usuario_id: options.sessionUser?.id ?? 'u-cli',
          nombre: 'Ana Nórdikos',
          telefono: '9511112233',
          email: 'ana@test.com',
          direccion: 'Calle Sol 10',
          referencias_habituales: 'Casa verde',
          fecha_nacimiento: null,
          puntos_disponibles: 0,
        },
      },
      error: null,
    });

    authVerifyOtpSpy = jasmine.createSpy('verifyOtp').and.resolveTo({
      data: { user: options.sessionUser ?? { id: 'u-cli', email: 'ana@test.com' }, session: {} },
      error: null,
    });
    authResendSpy = jasmine.createSpy('resend').and.resolveTo({ data: {}, error: null });
    authResetPassSpy = jasmine.createSpy('resetPasswordForEmail').and.resolveTo({ data: {}, error: null });
    authReauthSpy = jasmine.createSpy('reauthenticate').and.resolveTo({ data: {}, error: null });
    authUpdateUserSpy = jasmine.createSpy('updateUser').and.resolveTo({
      data: { user: options.sessionUser ?? { id: 'u-cli', email: 'ana@test.com' } },
      error: null,
    });
    authSignUpSpy = jasmine.createSpy('signUp').and.resolveTo({
      data: { user: { id: 'u-cli', email: 'ana@test.com' }, session: null },
      error: null,
    });
    authSignInWithPasswordSpy = jasmine.createSpy('signInWithPassword').and.resolveTo({
      data: { user: options.sessionUser ?? { id: 'u-cli', email: 'ana@test.com' }, session: {} },
      error: null,
    });

    const supabaseMock = {
      supabaseClient: {
        auth: {
          getSession: jasmine.createSpy('getSession').and.resolveTo({
            data: { session: options.sessionUser ? { user: options.sessionUser } : null },
            error: null,
          }),
          onAuthStateChange: jasmine.createSpy('onAuthStateChange').and.returnValue({
            data: { subscription: { unsubscribe: () => {} } },
          }),
          signInWithPassword: authSignInWithPasswordSpy,
          signOut: jasmine.createSpy('signOut').and.resolveTo({ error: null }),
          signUp: authSignUpSpy,
          verifyOtp: authVerifyOtpSpy,
          resend: authResendSpy,
          resetPasswordForEmail: authResetPassSpy,
          reauthenticate: authReauthSpy,
          updateUser: authUpdateUserSpy,
        },
        rpc: rpcSpy,
        channel: jasmine.createSpy('channel').and.returnValue({
          on: jasmine.createSpy('on').and.callFake(function (this: any) {
            return this;
          }),
          subscribe: jasmine.createSpy('subscribe').and.returnValue({}),
        }),
        removeChannel: jasmine.createSpy('removeChannel').and.resolveTo('ok'),
        from: jasmine.createSpy('from').and.callFake((table: string) => {
          if (table === 'perfiles') {
            return {
              select: () => ({
                eq: () => ({
                  maybeSingle: jasmine.createSpy('maybeSingle').and.resolveTo({
                    data: options.profile ?? null,
                    error: null,
                  }),
                }),
              }),
            };
          }
          if (table === 'clientes') {
            return {
              select: () => ({
                eq: () => ({
                  maybeSingle: jasmine.createSpy('maybeSingle').and.resolveTo({
                    data: null,
                    error: null,
                  }),
                }),
              }),
            };
          }
          return {
            select: () => ({
              order: () => ({
                limit: jasmine.createSpy('limit').and.resolveTo({ data: [], error: null }),
              }),
            }),
          };
        }),
      },
      client: null as any,
    };
    supabaseMock.client = supabaseMock.supabaseClient;

    routerSpy = jasmine.createSpyObj<Router>('Router', ['navigateByUrl', 'navigate']);
    loggerSpy = jasmine.createSpyObj<LoggerService>('LoggerService', ['info', 'warn', 'error']);

    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        AuthService,
        ClientOrdersService,
        CustomerAccountService,
        PublicCartService,
        { provide: SupabaseService, useValue: supabaseMock },
        { provide: Router, useValue: routerSpy },
        { provide: LoggerService, useValue: loggerSpy },
        {
          provide: ProductsService,
          useValue: {
            products: () => options.catalogProducts ?? [],
            reload: jasmine.createSpy('reload'),
          },
        },
        {
          provide: ProductsApi,
          useValue: {
            getAll: jasmine.createSpy('getAll').and.resolveTo({ data: [], error: null }),
          },
        },
        {
          provide: ModifiersService,
          useValue: {
            modifiers: () => [],
          },
        },
        { provide: PLATFORM_ID, useValue: 'browser' },
      ],
    });
  }

  afterEach(() => {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem('nordikos_customer_profile');
      localStorage.removeItem('nordikos_public_cart');
    }
  });

  it('perfil cliente activo pasa customerGuard pero redirige a /menu en guards operativos y publicGuard', async () => {
    configureModule({
      sessionUser: { id: 'u-cli-1', email: 'cliente@test.com' },
      profile: {
        usuario_id: 'u-cli-1',
        nombre_completo: 'Cliente Test',
        email: 'cliente@test.com',
        rol: 'cliente',
        tipo_cuenta: 'cliente',
        activo: true,
        debe_cambiar_clave: false,
      },
    });

    const authService = TestBed.inject(AuthService);
    await authService.init();

    expect(authService.isCustomer()).toBeTrue();
    expect(authService.isActiveStaff()).toBeFalse();
    expect(authService.isPosStaff()).toBeFalse();

    const canCustomer = TestBed.runInInjectionContext(() => customerGuard(dummyRoute, dummyState));
    expect(canCustomer).toBeTrue();

    const canPrivate = TestBed.runInInjectionContext(() => privateGuard(dummyRoute, dummyState));
    expect(canPrivate).toBeFalse();
    expect(routerSpy.navigateByUrl).toHaveBeenCalledWith('/menu');

    routerSpy.navigateByUrl.calls.reset();
    const canPos = TestBed.runInInjectionContext(() => roleGuard(POS_ROLES)(dummyRoute, dummyState));
    expect(canPos).toBeFalse();
    expect(routerSpy.navigateByUrl).toHaveBeenCalledWith('/menu');

    routerSpy.navigateByUrl.calls.reset();
    const canPublic = TestBed.runInInjectionContext(() => publicGuard(dummyRoute, dummyState));
    expect(canPublic).toBeFalse();
    expect(routerSpy.navigateByUrl).toHaveBeenCalledWith('/menu');

    routerSpy.navigateByUrl.calls.reset();
    const canOnboarding = TestBed.runInInjectionContext(() => changePasswordGuard(dummyRoute, dummyState));
    expect(canOnboarding).toBeFalse();
    expect(routerSpy.navigateByUrl).toHaveBeenCalledWith('/menu');
  });

  it('customerGuard redirige anónimo a /auth/log-in?returnUrl=/mi-cuenta y staff activo a /home', async () => {
    configureModule({ sessionUser: null, profile: null });
    const authService = TestBed.inject(AuthService);
    await authService.init();

    const canAnon = TestBed.runInInjectionContext(() => customerGuard(dummyRoute, dummyState));
    expect(canAnon).toBeFalse();
    expect(routerSpy.navigateByUrl).toHaveBeenCalledWith('/auth/log-in?returnUrl=/mi-cuenta');

    TestBed.resetTestingModule();
    configureModule({
      sessionUser: { id: 'u-staff-1', email: 'staff@test.com' },
      profile: {
        usuario_id: 'u-staff-1',
        nombre_completo: 'Mesero',
        email: 'staff@test.com',
        rol: 'mesero',
        tipo_cuenta: 'personal',
        activo: true,
        debe_cambiar_clave: false,
      },
    });
    const staffAuth = TestBed.inject(AuthService);
    await staffAuth.init();

    const canStaff = TestBed.runInInjectionContext(() => customerGuard(dummyRoute, dummyState));
    expect(canStaff).toBeFalse();
    expect(routerSpy.navigateByUrl).toHaveBeenCalledWith('/home');
  });

  it('AuthService envía captchaToken/OTP/nonce en signUp, verifyEmailOtp, resend, recovery y reauthenticate', async () => {
    configureModule({
      sessionUser: { id: 'u-cli-1', email: 'ana@test.com' },
      profile: {
        usuario_id: 'u-cli-1',
        nombre_completo: 'Ana',
        email: 'ana@test.com',
        rol: 'cliente',
        tipo_cuenta: 'cliente',
        activo: true,
      },
    });
    const authService = TestBed.inject(AuthService);
    await authService.init();

    await authService.signUp({
      email: 'ana@test.com',
      password: 'Password1!',
      name: 'Ana',
      telefono: '9511112233',
      captchaToken: 'tok-cf-1',
    });
    expect(authSignUpSpy).toHaveBeenCalledWith(
      jasmine.objectContaining({
        email: 'ana@test.com',
        options: jasmine.objectContaining({
          captchaToken: 'tok-cf-1',
          data: jasmine.objectContaining({
            nombre_completo: 'Ana',
            telefono: '9511112233',
          }),
        }),
      })
    );

    await authService.verifyEmailOtp({ email: 'ana@test.com', token: '123456', type: 'signup' });
    expect(authVerifyOtpSpy).toHaveBeenCalledWith({
      email: 'ana@test.com',
      token: '123456',
      type: 'signup',
    });

    await authService.resendConfirmationOtp('ana@test.com', 'tok-cf-2');
    expect(authResendSpy).toHaveBeenCalledWith({
      type: 'signup',
      email: 'ana@test.com',
      options: { captchaToken: 'tok-cf-2' },
    });

    await authService.requestPasswordRecovery('ana@test.com', 'tok-cf-3');
    expect(authResetPassSpy).toHaveBeenCalledWith(
      'ana@test.com',
      jasmine.objectContaining({ captchaToken: 'tok-cf-3' })
    );

    await authService.reauthenticateForSensitiveAction();
    expect(authReauthSpy).toHaveBeenCalled();

    await authService.updateAuthenticatedPassword('NuevaClave1!', '654321');
    expect(authUpdateUserSpy).toHaveBeenCalledWith({
      password: 'NuevaClave1!',
      nonce: '654321',
    });
  });

  it('ClientOrdersService NUNCA persiste ni recicla ubicación GPS en CustomerProfile', () => {
    configureModule({ sessionUser: null, profile: null });
    const clientOrders = TestBed.inject(ClientOrdersService);

    clientOrders.saveCustomerProfile({
      nombre: 'Invitado',
      telefono: '9519998877',
      direccion: 'Calle Hidalgo 4',
      location: { latitude: 17.065, longitude: -96.723, accuracy: 10 },
    });

    const loaded = clientOrders.getCustomerProfile();
    expect(loaded?.nombre).toBe('Invitado');
    expect(loaded?.location).toBeUndefined();
  });

  it('CustomerAccountService.updateProfile invoca RPC seguro y reorderToCart omite ítems agotados', async () => {
    configureModule({
      sessionUser: { id: 'u-cli-1', email: 'ana@test.com' },
      profile: {
        usuario_id: 'u-cli-1',
        nombre_completo: 'Ana',
        email: 'ana@test.com',
        rol: 'cliente',
        tipo_cuenta: 'cliente',
        activo: true,
      },
      catalogProducts: [
        {
          id: '101',
          nombre: 'Burger Clásica Vigente',
          precio: 140,
          descuento: 10,
          price_type: 'simple',
          visible: true,
          disponible: true,
          variants: [],
          modifiers: [
            { id: 3, nombre: 'Carne extra', precio: 25, descuento: 0, visible: true, disponible: true, cantidad_maxima: 2 },
            { id: 4, nombre: 'Mod Agotado', precio: 15, descuento: 0, visible: true, disponible: false, cantidad_maxima: 1 },
          ],
          created_at: '',
          updated_at: '',
        },
        {
          id: '102',
          nombre: 'Producto Agotado',
          precio: 155,
          descuento: 0,
          price_type: 'simple',
          visible: true,
          disponible: false,
          variants: [],
          modifiers: [],
          created_at: '',
          updated_at: '',
        },
      ],
    });

    const authService = TestBed.inject(AuthService);
    await authService.init();

    const accountService = TestBed.inject(CustomerAccountService);
    const cartService = TestBed.inject(PublicCartService);

    const upd = await accountService.updateProfile({
      nombre: 'Ana Nórdikos',
      telefono: '9511112233',
      direccion: 'Calle Sol 10',
      referencias_habituales: 'Casa verde',
      fecha_nacimiento: null,
    });
    expect(upd.success).toBeTrue();
    expect(rpcSpy).toHaveBeenCalledWith('actualizar_mi_perfil_cliente_v1', {
      p_nombre: 'Ana Nórdikos',
      p_telefono: '9511112233',
      p_direccion: 'Calle Sol 10',
      p_referencias_habituales: 'Casa verde',
      p_fecha_nacimiento: null,
    });

    const res = await accountService.reorderToCart({
      key: 'req-1',
      request_id: 1,
      request_code: 'REQ-01',
      order_id: null,
      numero_orden: null,
      created_at: new Date().toISOString(),
      service_name: 'Para llevar',
      service_code: 'llevar',
      payment_method: 'Efectivo',
      total: 300,
      nota_general: null,
      numero_mesa: null,
      direccion_entrega: null,
      referencias: null,
      latitude: null,
      longitude: null,
      accuracy: null,
      status_code: 'pending',
      status_label: 'Esperando confirmación',
      status_tone: 'pending',
      status_reason: null,
      items: [
        {
          producto_id: 101,
          variante_id: null,
          nombre_producto: 'Burger Clásica Vigente',
          cantidad: 2,
          precio_unitario: 120, // precio viejo que NO debe usarse
          total: 240,
          nota: 'Bien cocida',
          modificadores: [
            { modificador_id: 3, nombre_modificador: 'Carne extra', cantidad: 1, precio_unitario: 20 },
            { modificador_id: 4, nombre_modificador: 'Mod Agotado', cantidad: 1, precio_unitario: 15 },
          ],
        },
        {
          producto_id: 102,
          variante_id: null,
          nombre_producto: 'Producto Agotado',
          cantidad: 1,
          precio_unitario: 155,
          total: 155,
          nota: null,
          modificadores: [],
        },
      ],
    });

    expect(res.addedCount).toBe(1);
    expect(res.skippedItems).toEqual(['Producto Agotado']);
    expect(cartService.items().length).toBe(1);
    // Precio vigente: (140 - 10 = 130 base) + 25 Carne extra = 155 (omite Mod Agotado)
    expect(cartService.items()[0].precio_total_unitario).toBe(155);
    expect(cartService.items()[0].modificadores?.length).toBe(1);
  });

  it('AuthService.verifyAndChangePassword valida contraseña actual, maneja reautenticación y protege la sesión ante error', async () => {
    configureModule({
      sessionUser: { id: 'u-staff-2', email: 'cajero@test.com' },
      profile: {
        usuario_id: 'u-staff-2',
        nombre_completo: 'Cajero Test',
        email: 'cajero@test.com',
        rol: 'cajero',
        tipo_cuenta: 'personal',
        activo: true,
        debe_cambiar_clave: false,
      },
    });
    const authService = TestBed.inject(AuthService);
    await authService.init();

    // 1. Bloquea misma contraseña antes de invocar red
    const sameRes = await authService.verifyAndChangePassword({
      currentPassword: 'Password1!',
      newPassword: 'Password1!',
      captchaToken: 'cf-1',
    });
    expect(sameRes.error?.message).toContain('diferente');
    expect(authSignInWithPasswordSpy).not.toHaveBeenCalled();

    // 2. Contraseña actual inválida: NO actualiza ni pierde sesión
    authSignInWithPasswordSpy.and.resolveTo({
      data: { user: null, session: null },
      error: { message: 'Invalid login credentials' },
    });
    const badRes = await authService.verifyAndChangePassword({
      currentPassword: 'WrongPassword1!',
      newPassword: 'NewPassword2!',
      captchaToken: 'cf-2',
    });
    expect(badRes.error?.message).toContain('incorrecta');
    expect(authUpdateUserSpy).not.toHaveBeenCalled();
    expect(authService.isAuthenticated()).toBeTrue();
    expect(authService.profile()?.rol).toBe('cajero');

    // 3. Flujo directo exitoso enviando current_password
    authSignInWithPasswordSpy.and.resolveTo({
      data: { user: { id: 'u-staff-2', email: 'cajero@test.com' }, session: {} },
      error: null,
    });
    const okRes = await authService.verifyAndChangePassword({
      currentPassword: 'Password1!',
      newPassword: 'NewPassword2!',
      captchaToken: 'cf-3',
    });
    expect(okRes.error).toBeNull();
    expect(authSignInWithPasswordSpy).toHaveBeenCalledWith({
      email: 'cajero@test.com',
      password: 'Password1!',
      options: { captchaToken: 'cf-3' },
    });
    expect(authUpdateUserSpy).toHaveBeenCalledWith({
      password: 'NewPassword2!',
      current_password: 'Password1!',
    });

    // 4. Fallback si Supabase exige reauthentication OTP nonce
    authSignInWithPasswordSpy.calls.reset();
    authUpdateUserSpy.calls.reset();
    authUpdateUserSpy.and.resolveTo({
      data: { user: null },
      error: { message: 'Password update requires reauthentication' },
    });
    const reauthRes = await authService.verifyAndChangePassword({
      currentPassword: 'NewPassword2!',
      newPassword: 'NewPassword3!',
      captchaToken: 'cf-4',
    });
    expect(reauthRes.needsReauthOtp).toBeTrue();

    // Segundo paso con OTP nonce no repite signInWithPassword
    authSignInWithPasswordSpy.calls.reset();
    authUpdateUserSpy.and.resolveTo({
      data: { user: { id: 'u-staff-2', email: 'cajero@test.com' } },
      error: null,
    });
    const otpOk = await authService.verifyAndChangePassword({
      currentPassword: 'NewPassword2!',
      newPassword: 'NewPassword3!',
      nonce: '778899',
    });
    expect(otpOk.error).toBeNull();
    expect(authSignInWithPasswordSpy).not.toHaveBeenCalled();
    expect(authUpdateUserSpy).toHaveBeenCalledWith({
      password: 'NewPassword3!',
      current_password: 'NewPassword2!',
      nonce: '778899',
    });
  });

  it('AuthService.updateStaffOwnProfile invoca actualizar_mi_perfil_personal_v1 y actualiza el perfil en memoria', async () => {
    configureModule({
      sessionUser: { id: 'u-admin-1', email: 'uriel@test.com' },
      profile: {
        usuario_id: 'u-admin-1',
        nombre_completo: 'Uriel',
        email: 'uriel@test.com',
        telefono: null,
        rol: 'admin',
        tipo_cuenta: 'personal',
        activo: true,
        debe_cambiar_clave: false,
      },
    });
    const authService = TestBed.inject(AuthService);
    await authService.init();

    rpcSpy.and.resolveTo({
      data: {
        status: 'success',
        perfil: {
          usuario_id: 'u-admin-1',
          nombre_completo: 'Uriel Hernández',
          email: 'uriel@test.com',
          telefono: '951 222 3344',
          rol: 'admin',
          tipo_cuenta: 'personal',
          activo: true,
          debe_cambiar_clave: false,
        },
      },
      error: null,
    });

    const res = await authService.updateStaffOwnProfile({
      nombre_completo: '  Uriel Hernández  ',
      telefono: '  951 222 3344  ',
    });

    expect(res.error).toBeNull();
    expect(rpcSpy).toHaveBeenCalledWith('actualizar_mi_perfil_personal_v1', {
      p_nombre_completo: 'Uriel Hernández',
      p_telefono: '951 222 3344',
    });
    expect(authService.profile()?.nombre_completo).toBe('Uriel Hernández');
    expect(authService.profile()?.telefono).toBe('951 222 3344');
  });
});
