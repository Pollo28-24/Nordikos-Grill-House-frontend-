import { Component, PLATFORM_ID, provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import {
  LucideAngularModule,
  QrCode,
  Utensils,
  Bike,
  ShoppingBag,
  AlertCircle,
  AlertTriangle,
  MapPin,
  Info,
  User,
  Phone,
  Mail,
  Loader,
  Check,
  Navigation,
  ExternalLink,
  UserCheck,
  ChevronRight,
  ChevronLeft,
  ChevronDown,
  Send,
  X,
  CreditCard,
  Banknote,
  Smartphone,
  ShieldCheck,
  CheckCircle,
  Share2,
  ListOrdered,
  RefreshCw,
  Inbox,
  Tag,
  MessageSquare,
  PlusCircle,
  Clock,
  CheckCircle2,
  XCircle,
  CheckSquare,
  Slash,
} from 'lucide-angular';
import {
  QR_TABLE_SESSION_STORAGE_KEY,
  QrTableSessionService,
} from '@core/services/qr-table-session.service';
import { OrdersRequestsApi } from '@core/api/orders-requests.api';
import { OrdersRequestsService } from '@core/services/orders-requests.service';
import { LoggerService } from '@core/services/logger.service';
import { PublicCheckout } from './components/public-checkout/public-checkout';
import { ToastService } from '@core/services/toast.service';
import { ClientOrdersService } from '@core/services/client-orders.service';
import { AuthService } from '@auth/data-access/auth.services';
import { CustomerAccountService } from '@core/services/customer-account.service';
import { OverlayLockService } from '@core/services/overlay-lock.service';
import { OrderRequestsPage } from '@pages/orders/order-requests/order-requests';
import { Navbar } from '@shared/components/navbar/navbar';

@Component({
  selector: 'app-navbar',
  standalone: true,
  template: '',
})
class MockNavbarComponent {}

describe('Entregable A2 (UI-2): Menú Público QR (/menu?mesa) y Solicitudes QR', () => {
  beforeEach(() => {
    sessionStorage.clear();
    localStorage.clear();
  });

  afterEach(() => {
    sessionStorage.clear();
    localStorage.clear();
  });

  it('QrTableSessionService guarda contexto válido en sessionStorage (NUNCA localStorage) y maneja token inválido sin bloquear', async () => {
    const apiSpy = jasmine.createSpyObj<OrdersRequestsApi>('OrdersRequestsApi', [
      'resolveTableByQrToken',
    ]);
    const loggerSpy = jasmine.createSpyObj<LoggerService>('LoggerService', ['info', 'warn', 'error']);

    apiSpy.resolveTableByQrToken.and.resolveTo({
      data: {
        status: 'success',
        pedidos_qr_activos: true,
        mesa: {
          id: 5,
          numero: 'M5',
          nombre: 'Mesa 5',
          zona_nombre: 'Salón Principal',
        },
      },
      error: null,
    } as any);

    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        QrTableSessionService,
        { provide: OrdersRequestsApi, useValue: apiSpy },
        { provide: LoggerService, useValue: loggerSpy },
        { provide: PLATFORM_ID, useValue: 'browser' },
      ],
    });

    const service = TestBed.inject(QrTableSessionService);
    const resolved = await service.resolveToken('tok-valid-123');

    expect(resolved).not.toBeNull();
    expect(resolved?.mesa_id).toBe(5);
    expect(resolved?.numero).toBe('M5');
    expect(sessionStorage.getItem(QR_TABLE_SESSION_STORAGE_KEY)).toContain('tok-valid-123');
    expect(localStorage.getItem(QR_TABLE_SESSION_STORAGE_KEY)).toBeNull();

    apiSpy.resolveTableByQrToken.and.resolveTo({
      data: {
        status: 'error',
        error_code: 'TABLE_NOT_FOUND',
        message: 'El código QR no corresponde a una mesa disponible.',
      },
      error: null,
    } as any);

    const invalid = await service.resolveToken('tok-rotado');
    expect(invalid).toBeNull();
    expect(service.activeTable()).toBeNull();
    expect(service.errorCode()).toBe('TABLE_NOT_FOUND');
    expect(service.errorMessage()).toContain('Para llevar o a Domicilio');
    expect(sessionStorage.getItem(QR_TABLE_SESSION_STORAGE_KEY)).toBeNull();
  });

  it('PublicCheckout prioriza QR en sessionStorage sobre draft previo de Delivery, envía p_mesa_token y permite salir del modo QR', async () => {
    localStorage.setItem(
      'nordikos_checkout_draft',
      JSON.stringify({
        nombre: 'Juan',
        telefono: '9511112233',
        email: '',
        tipo_servicio_id: 3,
        numero_mesa: '',
        direccion: 'Calle Falsa 123',
        referencias: '',
        nota_general: '',
        location: null,
        manualAddressMode: true,
      })
    );
    sessionStorage.setItem(
      QR_TABLE_SESSION_STORAGE_KEY,
      JSON.stringify({
        token: 'qr-tok-m2',
        mesa_id: 2,
        numero: 'M2',
        nombre: 'Mesa 2',
        zona_nombre: 'Terraza',
        resolvedAt: Date.now(),
      })
    );

    const requestsApiSpy = jasmine.createSpyObj<OrdersRequestsApi>('OrdersRequestsApi', [
      'getServiceTypes',
      'resolveTableByQrToken',
      'createPublicOrderRequest',
    ]);
    requestsApiSpy.getServiceTypes.and.resolveTo({
      data: [
        { id: 1, nombre: 'En mesa' },
        { id: 2, nombre: 'Para llevar' },
        { id: 3, nombre: 'Delivery' },
      ],
      error: null,
    } as any);

    const requestsServiceSpy = jasmine.createSpyObj<OrdersRequestsService>('OrdersRequestsService', [
      'submitRequest',
    ]);
    requestsServiceSpy.submitRequest.and.resolveTo({
      success: true,
      request_code: 'REQ-QR-1',
      request_id: 100,
      total: 150,
    });

    const toastSpy = jasmine.createSpyObj<ToastService>('ToastService', ['show']);
    const clientOrdersSpy = jasmine.createSpyObj<ClientOrdersService>(
      'ClientOrdersService',
      ['getCustomerProfile', 'saveCustomerProfile', 'addOrder', 'getWhatsAppShareUrl'],
      { ordersCount: signal(0) }
    );
    clientOrdersSpy.getCustomerProfile.and.returnValue(null);

    await TestBed.configureTestingModule({
      imports: [
        PublicCheckout,
        LucideAngularModule.pick({
          QrCode,
          Utensils,
          Bike,
          ShoppingBag,
          AlertCircle,
          AlertTriangle,
          MapPin,
          Info,
          User,
          Phone,
          Mail,
          Loader,
          Check,
          Navigation,
          ExternalLink,
          UserCheck,
          ChevronRight,
          ChevronLeft,
          ChevronDown,
          Send,
          X,
          CreditCard,
          Banknote,
          Smartphone,
          ShieldCheck,
          CheckCircle,
        }),
      ],
      providers: [
        provideZonelessChangeDetection(),
        provideRouter([]),
        QrTableSessionService,
        { provide: OrdersRequestsApi, useValue: requestsApiSpy },
        { provide: OrdersRequestsService, useValue: requestsServiceSpy },
        { provide: ToastService, useValue: toastSpy },
        { provide: ClientOrdersService, useValue: clientOrdersSpy },
        {
          provide: AuthService,
          useValue: {
            isCustomer: signal(false),
            user: signal(null),
            profile: signal(null),
          },
        },
        {
          provide: CustomerAccountService,
          useValue: {
            customerProfile: signal(null),
            ordersCount: signal(0),
            refreshHistory: jasmine.createSpy('refreshHistory'),
          },
        },
        {
          provide: OverlayLockService,
          useValue: {
            lock: jasmine.createSpy('lock'),
            unlock: jasmine.createSpy('unlock'),
          },
        },
        { provide: LoggerService, useValue: jasmine.createSpyObj('LoggerService', ['info', 'warn', 'error']) },
        { provide: PLATFORM_ID, useValue: 'browser' },
      ],
    }).compileComponents();

    const fixture = TestBed.createComponent(PublicCheckout);
    fixture.componentRef.setInput('isOpen', true);
    fixture.componentRef.setInput('items', [
      { id: '1', product_id: 1, nombre: 'Burger', precio: 150, cantidad: 1, modificadores: [] },
    ]);
    fixture.componentRef.setInput('total', 150);
    fixture.detectChanges();
    await fixture.componentInstance.loadServiceTypes();
    fixture.detectChanges();

    expect(fixture.componentInstance.serviceCode()).toBe('mesa');
    expect(fixture.componentInstance.selectedServiceId()).toBe(1);
    expect(fixture.componentInstance.checkoutForm.getRawValue().numero_mesa).toBe('M2');
    expect(fixture.nativeElement.querySelector('[data-testid="checkout-qr-mesa-badge"]')?.textContent).toContain('Mesa M2');

    await fixture.componentInstance.submitOrder();
    expect(requestsServiceSpy.submitRequest).toHaveBeenCalledWith(
      jasmine.objectContaining({
        tipo_servicio_id: 1,
        numero_mesa: 'M2',
        mesa_token: 'qr-tok-m2',
      })
    );

    // Probar botón de escape "Cambiar a Para llevar / Delivery"
    const exitBtn: HTMLButtonElement | null = fixture.nativeElement.querySelector(
      '[data-testid="checkout-exit-qr-btn"]'
    );
    expect(exitBtn).not.toBeNull();
    exitBtn!.click();
    fixture.detectChanges();

    expect(sessionStorage.getItem(QR_TABLE_SESSION_STORAGE_KEY)).toBeNull();
    expect(fixture.componentInstance.isQrLocked()).toBeFalse();
    expect(fixture.componentInstance.step()).toBe('service');
  });

  it('OrderRequestsPage renderiza badge "QR · Mesa X" para solicitudes originadas por QR', async () => {
    const requestsSig = signal([
      {
        id: 77,
        request_code: 'REQ-QR-77',
        cliente_id: null,
        estado: 'pending' as const,
        total: 220,
        nota_general: null,
        tipo_servicio_id: 1,
        mesa_id: 3,
        origen_qr: true,
        numero_mesa: 'M3',
        mesas: { id: 3, numero: 'M3', nombre: 'Mesa 3' },
        direccion_entrega: null,
        motivo_rechazo: null,
        created_at: new Date().toISOString(),
        accepted_at: null,
        clientes: { id: 1, nombre: 'Mesa M3', telefono: '', email: null, direccion: null },
        tipos_servicio: { nombre: 'En mesa' },
        order_request_items: [],
      },
    ]);

    await TestBed.configureTestingModule({
      imports: [
        OrderRequestsPage,
        LucideAngularModule.pick({
          ListOrdered,
          RefreshCw,
          AlertCircle,
          Inbox,
          User,
          Phone,
          Tag,
          QrCode,
          MapPin,
          Share2,
          MessageSquare,
          PlusCircle,
          Clock,
          CheckCircle2,
          XCircle,
          X,
          CreditCard,
          Check,
          CheckCircle,
          CheckSquare,
          Slash,
        }),
      ],
      providers: [
        provideZonelessChangeDetection(),
        provideRouter([]),
        {
          provide: OrdersRequestsService,
          useValue: {
            allRequests: requestsSig,
            pendingCount: signal(1),
            loading: signal(false),
            error: signal(null),
            loadRequests: jasmine.createSpy('loadRequests'),
            subscribeRealtime: jasmine.createSpy('subscribeRealtime'),
            unsubscribeRealtime: jasmine.createSpy('unsubscribeRealtime'),
            getPaymentMethods: jasmine.createSpy('getPaymentMethods').and.resolveTo([]),
          },
        },
        { provide: ToastService, useValue: jasmine.createSpyObj('ToastService', ['show']) },
      ],
    })
      .overrideComponent(OrderRequestsPage, {
        remove: { imports: [Navbar] },
        add: { imports: [MockNavbarComponent] },
      })
      .compileComponents();

    const fixture = TestBed.createComponent(OrderRequestsPage);
    fixture.detectChanges();

    const badge = fixture.nativeElement.querySelector('[data-testid="request-qr-mesa-badge"]');
    expect(badge).not.toBeNull();
    expect(badge.textContent).toContain('QR · Mesa M3');
  });
});
