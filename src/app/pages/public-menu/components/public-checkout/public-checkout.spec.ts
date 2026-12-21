import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideZonelessChangeDetection } from '@angular/core';
import { provideRouter } from '@angular/router';
import { PublicCheckout } from './public-checkout';
import { StoreConfigService } from '@core/services/store-config.service';
import { OrdersRequestsService } from '@core/services/orders-requests.service';
import { OrdersRequestsApi } from '@core/api/orders-requests.api';
import { ToastService } from '@core/services/toast.service';
import { ConfirmService } from '@core/services/confirm.service';
import { ProductsService } from '@core/services/products.service';
import { PublicCartService } from '@core/services/public-cart.service';
import { ClientOrdersService } from '@core/services/client-orders.service';
import { OverlayLockService } from '@core/services/overlay-lock.service';
import { AuthService } from '@auth/data-access/auth.services';
import { CustomerAccountService } from '@core/services/customer-account.service';
import { QrTableSessionService } from '@core/services/qr-table-session.service';
import { GrowthService } from '@core/services/growth.service';

describe('PublicCheckout shipping total reactivity', () => {
  let component: PublicCheckout;
  let fixture: ComponentFixture<PublicCheckout>;

  beforeEach(async () => {
    const storeConfigMock = {
      config: signal(null),
      deliveryConfig: signal({
        modo_cobertura_envio: 'sin_limite_tarifa_fija',
        tarifa_envio_fija: 20,
        pedido_minimo_envio_fijo: null,
        envio_gratis_desde_fijo: null,
        nota_envio: null,
        avisar_distancia_mayor_km: null,
        tarifa_zonas_min: null,
        tarifa_zonas_max: null,
        pedido_minimo_zonas_min: null,
        tiempo_zonas_min: null,
        tiempo_zonas_max: null,
        tiempo_domicilio_min: 25,
        tiempo_domicilio_max: 45,
        tiempo_estimado_llevar_min: 25,
        radio_max_km: null,
        zonas_activas_count: 0,
      }),
      paymentConfig: signal({ transferencia_activa: false }),
      isTransferEnabled: signal(false),
      zones: signal([]),
      loaded: signal(true),
      loading: signal(false),
      isOnline: signal(true),
      isFixedFeeMode: signal(true),
      fixedFee: signal(20),
      fixedMinOrder: signal(null),
      fixedFreeFrom: signal(null),
      deliveryNote: signal(null),
      deliveryMessage: signal('El envío a domicilio tiene un costo adicional de $20.00.'),
      cartDeliveryShortMessage: signal('Si eliges a domicilio, se suman $20.00 de envío.'),
      deliveryChipLabel: signal('Domicilio $20'),
      isWebOrderingEnabled: signal(true),
      isQrOrderingEnabled: signal(true),
      phoneDisplay: signal('951 222 4034'),
      whatsappNumber: signal('5219512224034'),
      storeAddress: signal('C. Zaragoza 26'),
      pickupEtaMinutes: signal(25),
      deliveryEtaLabel: signal('~25–45 min'),
      localCoords: signal({ lat: 16.8242389, lng: -96.7835369 }),
      hasConfiguredSchedule: signal(true),
      isStoreOpen: signal(true),
      scheduleChipLabel: signal('Abierto'),
      nextOpenSentence: signal(''),
      deliverySummary: signal({ hasZones: false, minCost: null, minOrder: null, minEta: null, maxEta: null, maxRadiusKm: null }),
      load: jasmine.createSpy('load').and.resolveTo(),
    };

    await TestBed.configureTestingModule({
      imports: [PublicCheckout],
      providers: [
        provideZonelessChangeDetection(),
        provideRouter([]),
        { provide: StoreConfigService, useValue: storeConfigMock },
        { provide: OrdersRequestsService, useValue: { submitRequest: jasmine.createSpy() } },
        {
          provide: OrdersRequestsApi,
          useValue: {
            getServiceTypes: jasmine.createSpy().and.resolveTo({
              data: [
                { id: 1, nombre: 'En mesa' },
                { id: 2, nombre: 'Para llevar' },
                { id: 3, nombre: 'Delivery' },
              ],
              error: null,
            }),
          },
        },
        { provide: ToastService, useValue: { show: jasmine.createSpy() } },
        { provide: ConfirmService, useValue: { state: signal(null), open: jasmine.createSpy() } },
        { provide: ProductsService, useValue: { products: signal([]), reload: jasmine.createSpy() } },
        { provide: PublicCartService, useValue: { items: signal([]), replaceItems: jasmine.createSpy() } },
        { provide: ClientOrdersService, useValue: { ordersCount: signal(0), getCustomerProfile: () => null, saveCustomerProfile: () => {}, addOrder: () => {}, getWhatsAppShareUrl: () => '', getTransferReceiptWhatsAppUrl: () => '' } },
        { provide: OverlayLockService, useValue: { lock: () => {}, unlock: () => {} } },
        { provide: AuthService, useValue: { isCustomer: signal(false), isActiveStaff: signal(false), user: signal(null), profile: signal(null), role: signal('anon') } },
        { provide: CustomerAccountService, useValue: { ordersCount: signal(0), customerProfile: signal(null), refreshHistory: () => Promise.resolve() } },
        { provide: QrTableSessionService, useValue: { activeTable: signal(null), clearSession: () => {} } },
        { provide: GrowthService, useValue: { customerAddresses: signal([]), loadCustomerGrowthData: () => Promise.resolve(), quoteDelivery: () => Promise.resolve(null), validateCoupon: () => Promise.resolve({ status: 'error', valido: false }) } },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(PublicCheckout);
    component = fixture.componentInstance;
    fixture.componentRef.setInput('total', 200);
    fixture.componentRef.setInput('isOpen', false);
    fixture.detectChanges();
    component.serviceTypes.set([
      { id: 1, nombre: 'En mesa' },
      { id: 2, nombre: 'Para llevar' },
      { id: 3, nombre: 'Delivery' },
    ]);
  });

  it('removes the $20 fixed delivery fee immediately when switching to En mesa or Para llevar', () => {
    component.selectService({ id: 3, nombre: 'Delivery' });
    expect(component.shippingFee()).toBe(20);
    expect(component.checkoutPricing().total).toBe(220);

    component.selectService({ id: 2, nombre: 'Para llevar' });
    expect(component.shippingFee()).toBe(0);
    expect(component.checkoutPricing().total).toBe(200);

    component.selectService({ id: 3, nombre: 'Delivery' });
    expect(component.shippingFee()).toBe(20);
    expect(component.checkoutPricing().total).toBe(220);

    component.selectService({ id: 1, nombre: 'En mesa' });
    expect(component.shippingFee()).toBe(0);
    expect(component.checkoutPricing().total).toBe(200);
  });
});
