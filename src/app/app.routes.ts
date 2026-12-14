import { Routes } from '@angular/router';
import { customerGuard, privateGuard, roleGuard, rootRedirectFn } from './shared/guards/auth-guard';
import {
  DELIVERY_ACCESS_ROLES,
  KITCHEN_AND_POS_ROLES,
  MANAGER_ROLES,
  POS_ROLES,
} from './auth/data-access/auth.services';

export const routes: Routes = [
  {
    path: 'menu',
    loadComponent: () => import('./pages/public-menu/public-menu').then((m) => m.PublicMenu),
  },
  {
    path: 'mi-cuenta',
    loadComponent: () => import('./pages/customer-account/customer-account').then((m) => m.default),
    canActivate: [customerGuard],
  },
  {
    path: 'auth',
    loadChildren: () => import('./auth/features/auth-routing/auth-routing'),
  },
  {
    path: 'home',
    loadComponent: () => import('./pages/home/home').then((m) => m.Home),
    canActivate: [privateGuard],
  },
  {
    path: 'mi-perfil',
    loadComponent: () => import('./pages/staff-profile/staff-profile').then((m) => m.default),
    canActivate: [privateGuard],
  },
  {
    path: 'products',
    loadComponent: () => import('./pages/manageProducts/products/products').then((m) => m.Products),
    canActivate: [privateGuard, roleGuard(MANAGER_ROLES)],
  },

  {
    path: 'categories',
    loadComponent: () => import('./pages/manageCategories/manageCategories').then((m) => m.ManageCategories),
    canActivate: [privateGuard, roleGuard(MANAGER_ROLES)],
  },
  {
    path: 'manageModifiers/categories',
    loadComponent: () => import('./pages/manageModifiers/categories/categories').then(m => m.ManageModifierCategories),
    canActivate: [privateGuard, roleGuard(MANAGER_ROLES)],
  },
  {
    path: 'manageModifiers/items',
    loadComponent: () => import('./pages/manageModifiers/items/items').then(m => m.ManageModifiers),
    canActivate: [privateGuard, roleGuard(MANAGER_ROLES)],
  },
  {
    path: 'tables',
    loadComponent: () => import('./pages/tables/tables').then((m) => m.TablesPage),
    canActivate: [privateGuard, roleGuard(POS_ROLES)],
  },
  {
    path: 'kds',
    loadComponent: () => import('./pages/kds/kds-board').then((m) => m.KdsBoardPage),
    canActivate: [privateGuard, roleGuard(KITCHEN_AND_POS_ROLES)],
  },
  {
    path: 'print-station',
    loadComponent: () => import('./pages/print-station/print-station').then((m) => m.PrintStationPage),
    canActivate: [privateGuard, roleGuard(KITCHEN_AND_POS_ROLES)],
  },
  {
    path: 'delivery',
    loadComponent: () => import('./pages/delivery/delivery').then((m) => m.DeliveryPage),
    canActivate: [privateGuard, roleGuard(DELIVERY_ACCESS_ROLES)],
  },
  {
    path: 'orders/new',
    loadComponent: () => import('./pages/orders/new-order/new-order').then(m => m.NewOrder),
    canActivate: [privateGuard, roleGuard(POS_ROLES)],
    children: [
      {
        path: '',
        redirectTo: 'browse',
        pathMatch: 'full'
      },
      {
        path: 'browse',
        loadComponent: () => import('./pages/orders/new-order/products/products').then(m => m.NewOrderProducts),
        canActivate: [privateGuard, roleGuard(POS_ROLES)],
      },
      {
        path: 'cart',
        loadComponent: () => import('./pages/orders/new-order/cart/cart').then(m => m.NewOrderCart),
        canActivate: [privateGuard, roleGuard(POS_ROLES)],
      }
    ]
  },
  {
    path: 'orders/by-service',
    loadComponent: () => import('./pages/orders/orders-by-service/orders-by-service').then(m => m.OrdersByService),
    canActivate: [privateGuard, roleGuard(POS_ROLES)],
  },
  {
    path: 'orders/requests',
    loadComponent: () => import('./pages/orders/order-requests/order-requests').then(m => m.OrderRequestsPage),
    canActivate: [privateGuard, roleGuard(POS_ROLES)],
  },
  {
    path: 'orders/:id',
    loadComponent: () => import('./pages/orders/order-detail/order-detail').then(m => m.OrderDetail),
    canActivate: [privateGuard, roleGuard(POS_ROLES)],
  },
  {
    path: 'cash-register',
    loadComponent: () =>
      import('./pages/cash-register/cash-register').then((m) => m.CashRegisterPage),
    canActivate: [privateGuard, roleGuard(POS_ROLES)],
  },
  {
    path: 'sales',
    loadComponent: () => import('./pages/sales-dashboard/sales-dashboard').then((m) => m.SalesDashboard),
    canActivate: [privateGuard, roleGuard(MANAGER_ROLES)],
  },
  {
    path: 'inventory',
    loadComponent: () => import('./pages/inventory/inventory').then((m) => m.InventoryPage),
    canActivate: [privateGuard, roleGuard(KITCHEN_AND_POS_ROLES)],
  },
  {
    path: 'marketing',
    loadComponent: () => import('./pages/marketing/marketing').then((m) => m.MarketingPage),
    canActivate: [privateGuard, roleGuard(MANAGER_ROLES)],
  },
  {
    path: 'staff',
    loadComponent: () => import('./pages/manage-staff/manage-staff').then((m) => m.ManageStaffPage),
    canActivate: [privateGuard, roleGuard(['admin'])],
  },
  {
    path: 'orders',
    redirectTo: 'orders/by-service',
    pathMatch: 'full',
  },
  {
    path: 'landing',
    loadComponent: () => import('./pages/landing/landing').then((m) => m.LandingPage),
  },
  {
    path: '',
    redirectTo: rootRedirectFn,
    pathMatch: 'full',
  },
  {
    path: '**',
    redirectTo: rootRedirectFn,
  }
];
