import { inject, PLATFORM_ID } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { CanActivateFn, Router } from '@angular/router';
import { AuthService, UserRole } from '@auth/data-access/auth.services';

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
      router.navigateByUrl('/home');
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
    router.navigateByUrl(authService.mustChangePassword() ? '/auth/change-password' : '/home');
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
    router.navigateByUrl(authService.mustChangePassword() ? '/auth/change-password' : '/home');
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
    router.navigateByUrl('/home');
    return false;
  }

  return true;
};
