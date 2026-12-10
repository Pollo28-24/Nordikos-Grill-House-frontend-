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
} from 'lucide-angular';
import { Navbar } from './navbar';
import { AuthService } from '@auth/data-access/auth.services';
import { ToastService } from '@core/services/toast.service';
import { OrdersRequestsService } from '@core/services/orders-requests.service';
import { CashRegisterService } from '@core/services/cash-register.service';

describe('Navbar (dropdown Gestión y pastilla Sin conexión)', () => {
  let isOnlineSig: ReturnType<typeof signal<boolean>>;
  let isOfflineSessionSig: ReturnType<typeof signal<boolean>>;
  let isAdminSig: ReturnType<typeof signal<boolean>>;
  let isAdminOrManagerSig: ReturnType<typeof signal<boolean>>;

  beforeEach(async () => {
    isOnlineSig = signal(true);
    isOfflineSessionSig = signal(false);
    isAdminSig = signal(true);
    isAdminOrManagerSig = signal(true);

    const authMock = {
      user: signal({ id: 'u-admin' }),
      profile: signal({ usuario_id: 'u-admin', nombre_completo: 'Uriel', rol: 'admin', activo: true }),
      isActiveStaff: signal(true),
      isAdmin: isAdminSig,
      isAdminOrManager: isAdminOrManagerSig,
      isPosStaff: signal(true),
      isOnline: isOnlineSig,
      isOfflineSession: isOfflineSessionSig,
      mustChangePassword: () => false,
      signOut: jasmine.createSpy('signOut').and.resolveTo({ error: null }),
    };

    const requestsMock = {
      pendingCount: signal(0),
      loadRequests: jasmine.createSpy('loadRequests'),
      subscribeRealtime: jasmine.createSpy('subscribeRealtime'),
    };

    const cashMock = {
      hasOpenShift: signal(true),
      ensureLoaded: jasmine.createSpy('ensureLoaded').and.resolveTo(),
      resetSessionState: jasmine.createSpy('resetSessionState'),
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
        }),
      ],
      providers: [
        provideZonelessChangeDetection(),
        provideRouter([]),
        { provide: AuthService, useValue: authMock },
        { provide: ToastService, useValue: { show: jasmine.createSpy('show') } },
        { provide: OrdersRequestsService, useValue: requestsMock },
        { provide: CashRegisterService, useValue: cashMock },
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
});
