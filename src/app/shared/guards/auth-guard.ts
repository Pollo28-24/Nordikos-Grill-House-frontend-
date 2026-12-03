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
    router.navigateByUrl('/auth/pending-approval');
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
      router.navigateByUrl('/auth/pending-approval');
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
    router.navigateByUrl(authService.isActiveStaff() ? '/home' : '/auth/pending-approval');
    return false;
  }

  return true;
};
