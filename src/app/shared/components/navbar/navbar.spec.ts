import { provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import {
  LucideAngularModule,
  Armchair,
  BookOpen,
  ChevronDown,
  FolderOpen,
  Home,
  Layers,
  LogOut,
  Menu,
  PlusCircle,
  ShoppingCart,
  SlidersHorizontal,
  TrendingUp,
  User,
  Users,
  Wallet,
  WifiOff,
  Bell,
  X,
  ChefHat,
  Printer,
  PackageSearch,
  Bike,
  Tag,
} from 'lucide-angular';
import { Navbar } from './navbar';
import { AuthService } from '@auth/data-access/auth.services';
import { ToastService } from '@core/services/toast.service';
import { OrdersRequestsService } from '@core/services/orders-requests.service';
import { CashRegisterService } from '@core/services/cash-register.service';
import { KdsService } from '@core/services/kds.service';

describe('Navbar (dropdown Gestión y pastilla Sin conexión)', () => {
  let isOnlineSig: ReturnType<typeof signal<boolean>>;
  let isOfflineSessionSig: ReturnType<typeof signal<boolean>>;
  let isAdminSig: ReturnType<typeof signal<boolean>>;
  let isAdminOrManagerSig: ReturnType<typeof signal<boolean>>;
  let isPosStaffSig: ReturnType<typeof signal<boolean>>;
  let isKitchenStaffSig: ReturnType<typeof signal<boolean>>;
  let isDeliveryStaffSig: ReturnType<typeof signal<boolean>>;
  let requestsMock: any;
  let cashMock: any;
  let kdsMock: any;

  beforeEach(async () => {
    isOnlineSig = signal(true);
    isOfflineSessionSig = signal(false);
    isAdminSig = signal(true);
    isAdminOrManagerSig = signal(true);
    isPosStaffSig = signal(true);
    isKitchenStaffSig = signal(false);
    isDeliveryStaffSig = signal(false);

    const authMock = {
      user: signal({ id: 'u-admin' }),
      profile: signal({ usuario_id: 'u-admin', nombre_completo: 'Uriel', rol: 'admin', activo: true }),
      isActiveStaff: signal(true),
      isAdmin: isAdminSig,
      isAdminOrManager: isAdminOrManagerSig,
      isPosStaff: isPosStaffSig,
      isKitchenStaff: isKitchenStaffSig,
      isDeliveryStaff: isDeliveryStaffSig,
      isOnline: isOnlineSig,
      isOfflineSession: isOfflineSessionSig,
      mustChangePassword: () => false,
      signOut: jasmine.createSpy('signOut').and.resolveTo({ error: null }),
    };

    requestsMock = {
      pendingCount: signal(0),
      loadRequests: jasmine.createSpy('loadRequests'),
      subscribeRealtime: jasmine.createSpy('subscribeRealtime'),
    };

    cashMock = {
      hasOpenShift: signal(true),
      ensureLoaded: jasmine.createSpy('ensureLoaded').and.resolveTo(),
      resetSessionState: jasmine.createSpy('resetSessionState'),
    };

    kdsMock = {
      startPosReadyNotifications: jasmine.createSpy('startPosReadyNotifications'),
    };

    await TestBed.configureTestingModule({
      imports: [
        Navbar,
        LucideAngularModule.pick({
          Armchair,
          BookOpen,
          ChevronDown,
          FolderOpen,
          Home,
          Layers,
          LogOut,
          Menu,
          PlusCircle,
          ShoppingCart,
          SlidersHorizontal,
          TrendingUp,
          User,
          Users,
          Wallet,
          WifiOff,
          Bell,
          X,
          ChefHat,
          Printer,
          PackageSearch,
          Bike,
          Tag,
        }),
      ],
      providers: [
        provideZonelessChangeDetection(),
        provideRouter([]),
        { provide: AuthService, useValue: authMock },
        { provide: ToastService, useValue: { show: jasmine.createSpy('show') } },
        { provide: OrdersRequestsService, useValue: requestsMock },
        { provide: CashRegisterService, useValue: cashMock },
        { provide: KdsService, useValue: kdsMock },
      ],
    }).compileComponents();
  });

  it('muestra el menú desplegable Gestión para admin y oculta pastilla Sin conexión cuando hay red', () => {
    const fixture = TestBed.createComponent(Navbar);
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('[data-testid="navbar-offline-pill"]')).toBeNull();
    const gestionBtn: HTMLButtonElement | null = fixture.nativeElement.querySelector(
      '[data-testid="navbar-gestion-btn"]'
    );
    expect(gestionBtn).not.toBeNull();

    gestionBtn!.click();
    fixture.detectChanges();

    const dropdown = fixture.nativeElement.querySelector('[data-testid="navbar-gestion-dropdown"]');
    expect(dropdown).not.toBeNull();
    expect(dropdown.textContent).toContain('Productos');
    expect(dropdown.textContent).toContain('Personal');
  });

  it('muestra pastilla Sin conexión cuando pierde red o usa sesión offline', () => {
    const fixture = TestBed.createComponent(Navbar);
    isOnlineSig.set(false);
    isOfflineSessionSig.set(true);
    fixture.detectChanges();

    const pill = fixture.nativeElement.querySelector('[data-testid="navbar-offline-pill"]');
    expect(pill).not.toBeNull();
    expect(pill.textContent).toContain('Sin conexión');
  });

  it('oculta enlaces POS y no dispara requests/caja cuando el usuario es cocinero', () => {
    isAdminSig.set(false);
    isAdminOrManagerSig.set(false);
    isPosStaffSig.set(false);
    isKitchenStaffSig.set(true);

    const fixture = TestBed.createComponent(Navbar);
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('[data-testid="navbar-kds-link"]')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('[data-testid="navbar-gestion-btn"]')).toBeNull();
    expect(requestsMock.loadRequests).not.toHaveBeenCalled();
    expect(cashMock.ensureLoaded).not.toHaveBeenCalled();
    expect(kdsMock.startPosReadyNotifications).not.toHaveBeenCalled();
  });

  it('muestra Reparto y oculta KDS, Impresora y Gestión cuando el usuario es repartidor', () => {
    isAdminSig.set(false);
    isAdminOrManagerSig.set(false);
    isPosStaffSig.set(false);
    isKitchenStaffSig.set(false);
    isDeliveryStaffSig.set(true);

    const fixture = TestBed.createComponent(Navbar);
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('[data-testid="navbar-delivery-link"]')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('[data-testid="navbar-kds-link"]')).toBeNull();
    expect(fixture.nativeElement.querySelector('[data-testid="navbar-print-station-link"]')).toBeNull();
    expect(fixture.nativeElement.querySelector('[data-testid="navbar-gestion-btn"]')).toBeNull();
  });
});
