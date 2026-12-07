import { Routes } from '@angular/router';
import { changePasswordGuard, publicGuard } from '@shared/guards/auth-guard';

export default[
  {
    path: 'log-in',
    loadComponent: () => import('../log-in/log-in').then(m => m.default),
    canActivate: [publicGuard],
  },
  {
    path: 'sign-up',
    loadComponent: () => import('../sign-up/sign-up').then(m => m.default),
    canActivate: [publicGuard],
  },
  {
    path: 'verify-otp',
    loadComponent: () => import('../verify-otp/verify-otp').then(m => m.default),
    canActivate: [publicGuard],
  },
  {
    path: 'forgot-password',
    loadComponent: () => import('../forgot-password/forgot-password').then(m => m.default),
  },
  {
    path: 'change-password',
    loadComponent: () => import('../change-password/change-password').then(m => m.default),
    canActivate: [changePasswordGuard],
  },
  {
    path: 'pending-approval',
    loadComponent: () => import('../pending-approval/pending-approval').then(m => m.default),
  },
  {
    path: '**',
    redirectTo: 'log-in',
  }
  

] as Routes;
