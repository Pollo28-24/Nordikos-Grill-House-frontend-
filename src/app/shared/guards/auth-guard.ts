import { inject, PLATFORM_ID } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { CanActivateFn, RedirectFunction, Router } from '@angular/router';
import { Capacitor } from '@capacitor/core';
import { AuthService, UserRole } from '@auth/data-access/auth.services';

export interface RootRedirectContext {
  isBrowser: boolean;
  isNative: boolean;
  isAuthenticated: boolean;
  isCustomer: boolean;
  isActiveStaff: boolean;
  isKitchenStaff?: boolean;
  isDeliveryStaff?: boolean;
  mustChangePassword: boolean;
}

/**
 * Resuelve el destino inicial según plataforma y sesión:
 * - Web (Vercel): invitados/clientes aterrizan directo en `/menu`; staff activo entra a `/home` (o `/kds` para cocina, `/delivery` para reparto, o onboarding).
 * - APK nativo (Capacitor): siempre entra al sistema interno (`/home` -> `/auth/log-in` si no hay sesión).
 */
export function resolveRootRedirectTarget(ctx: RootRedirectContext): string {
  const staffHome = ctx.isDeliveryStaff ? '/delivery' : ctx.isKitchenStaff ? '/kds' : '/home';

  if (!ctx.isBrowser) {
    return '/menu';
  }

  if (ctx.isNative) {
    if (ctx.isAuthenticated) {
      if (ctx.isCustomer) return '/menu';
      if (!ctx.isActiveStaff) return '/auth/pending-approval';
      return ctx.mustChangePassword ? '/auth/change-password' : staffHome;
    }
    return '/home';
  }

  if (ctx.isAuthenticated && ctx.isActiveStaff) {
    return ctx.mustChangePassword ? '/auth/change-password' : staffHome;
  }

  return '/menu';
}

export const rootRedirectFn: RedirectFunction = () => {
  const authService = inject(AuthService);
  const platformId = inject(PLATFORM_ID);
  const isBrowser = isPlatformBrowser(platformId);

  return resolveRootRedirectTarget({
    isBrowser,
    isNative: isBrowser && Capacitor.isNativePlatform(),
    isAuthenticated: authService.isAuthenticated() === true,
    isCustomer: authService.isCustomer(),
    isActiveStaff: authService.isActiveStaff(),
    isKitchenStaff: authService.isKitchenStaff(),
    isDeliveryStaff: authService.isDeliveryStaff(),
    mustChangePassword: authService.mustChangePassword(),
  });
};

/**
 * Guard para rutas privadas operativas del POS.
 * Exige sesion autenticada y perfil de staff activo (bloquea cuentas pendiente/inactivas).
 */
export const privateGuard: CanActivateFn = () => {
  const router = inject(Router);
  const authService = inject(AuthService);
  const platformId = inject(PLATFORM_ID);

  if (!isPlatformBrowser(platformId)) {
    return true;
  }

  const isAuthenticated = authService.isAuthenticated();

  if (isAuthenticated === false) {
    router.navigateByUrl('/auth/log-in');
    return false;
  }

  if (isAuthenticated === true && !authService.isActiveStaff()) {
    router.navigateByUrl(authService.isCustomer() ? '/menu' : '/auth/pending-approval');
    return false;
  }

  if (isAuthenticated === true && authService.mustChangePassword()) {
    router.navigateByUrl('/auth/change-password');
    return false;
  }

  return isAuthenticated === true;
};

/**
 * Guard parametrizado por rol RBAC para rutas administrativas (/products, /categories, /sales, etc.).
 */
export function roleGuard(allowedRoles: readonly UserRole[]): CanActivateFn {
  return () => {
    const router = inject(Router);
    const authService = inject(AuthService);
    const platformId = inject(PLATFORM_ID);

    if (!isPlatformBrowser(platformId)) {
      return true;
    }

    if (authService.isAuthenticated() !== true) {
      router.navigateByUrl('/auth/log-in');
      return false;
    }

    if (!authService.isActiveStaff()) {
      router.navigateByUrl(authService.isCustomer() ? '/menu' : '/auth/pending-approval');
      return false;
    }

    if (authService.mustChangePassword()) {
      router.navigateByUrl('/auth/change-password');
      return false;
    }

    if (!authService.hasRole(allowedRoles)) {
      router.navigateByUrl(
        authService.isDeliveryStaff()
          ? '/delivery'
          : authService.isKitchenStaff()
            ? '/kds'
            : '/home'
      );
      return false;
    }

    return true;
  };
}

/**
 * Guard para rutas publicas de autenticacion (Login / Sign-up).
 */
export const publicGuard: CanActivateFn = () => {
  const router = inject(Router);
  const authService = inject(AuthService);
  const platformId = inject(PLATFORM_ID);

  if (!isPlatformBrowser(platformId)) {
    return true;
  }

  if (authService.isAuthenticated() === true) {
    if (authService.isCustomer()) {
      router.navigateByUrl('/menu');
      return false;
    }
    if (!authService.isActiveStaff()) {
      router.navigateByUrl('/auth/pending-approval');
      return false;
    }
    router.navigateByUrl(
      authService.mustChangePassword()
        ? '/auth/change-password'
        : authService.isDeliveryStaff()
          ? '/delivery'
          : authService.isKitchenStaff()
            ? '/kds'
            : '/home'
    );
    return false;
  }

  return true;
};

/**
 * Guard exclusivo para el portal de clientes (/mi-cuenta).
 */
export const customerGuard: CanActivateFn = () => {
  const router = inject(Router);
  const authService = inject(AuthService);
  const platformId = inject(PLATFORM_ID);

  if (!isPlatformBrowser(platformId)) {
    return true;
  }

  if (authService.isAuthenticated() !== true) {
    router.navigateByUrl('/auth/log-in?returnUrl=/mi-cuenta');
    return false;
  }

  if (authService.isCustomer()) {
    return true;
  }

  if (authService.isActiveStaff()) {
    router.navigateByUrl(
      authService.mustChangePassword()
        ? '/auth/change-password'
        : authService.isDeliveryStaff()
          ? '/delivery'
          : authService.isKitchenStaff()
            ? '/kds'
            : '/home'
    );
    return false;
  }

  router.navigateByUrl('/auth/pending-approval');
  return false;
};

/**
 * Guard exclusivo para el onboarding obligatorio de cambio de contraseña inicial.
 */
export const changePasswordGuard: CanActivateFn = () => {
  const router = inject(Router);
  const authService = inject(AuthService);
  const platformId = inject(PLATFORM_ID);

  if (!isPlatformBrowser(platformId)) {
    return true;
  }

  if (authService.isAuthenticated() !== true) {
    router.navigateByUrl('/auth/log-in');
    return false;
  }

  if (!authService.isActiveStaff()) {
    router.navigateByUrl(authService.isCustomer() ? '/menu' : '/auth/pending-approval');
    return false;
  }

  if (!authService.mustChangePassword()) {
    router.navigateByUrl(
      authService.isDeliveryStaff()
        ? '/delivery'
        : authService.isKitchenStaff()
          ? '/kds'
          : '/home'
    );
    return false;
  }

  return true;
};
