import { TestBed } from '@angular/core/testing';
import { PLATFORM_ID, provideZonelessChangeDetection, signal } from '@angular/core';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { EMPTY } from 'rxjs';
import {
  LucideAngularModule,
  ShoppingBag,
  Trash2,
  Minus,
  Plus,
  MessageSquare,
  Save,
  CheckCircle,
  Loader2,
  XCircle,
  AlertTriangle,
  X,
  CreditCard,
  SlidersHorizontal,
  ChevronDown,
  ChevronUp,
  Utensils,
  Bike,
  LayoutGrid,
  Armchair,
  User,
  FileText,
  Percent,
  Check,
} from 'lucide-angular';

import { OrdersService } from './orders.service';
import { OrdersApi } from '../api/orders.api';
import { LocalOrder, OrderDatabase } from './order-db.service';
import { CartState } from '../state/cart.state';
import { OrdersRepository } from '../repositories/orders.repository';
import { LoggerService } from './logger.service';
import { ToastService } from './toast.service';
import { ProductsService } from './products.service';
import { ProductsApi } from '../api/products.api';
import { PosOfflineCacheService } from './pos-offline-cache.service';
import { AuthService } from '@auth/data-access/auth.services';
import { SupabaseStorageService } from '@core/services/supabase-storage.service';
import { SupabaseService } from '@shared/data-access/supabase.service';
import { TablesService } from './tables.service';
import { OrderCreateDto } from '../models/order.model';
import { translateOrderCreateError } from '../utils/order-error.utils';
import { NewOrderCart } from '../../pages/orders/new-order/cart/cart';

function buildSampleDto(overrides: Partial<OrderCreateDto> = {}): OrderCreateDto {
  return {
    cliente_id: null,
    metodo_pago_id: 4,
    tipo_servicio_id: 1,
    turno_id: null,
    propina: 0,
    nota_general: null,
    client_request_id: 'a1b2c3d4-1111-4444-8888-000000000001',
    items: [
      {
        producto_id: 101,
        nombre_producto: 'Hamburguesa Nórdica Clásica',
        cantidad: 2,
        modificadores: [{ modificador_id: 3, nombre_modificador: 'Carne extra', cantidad: 1 }],
      },
    ],
    ...overrides,
  };
}

describe('Cola offline POS, traduccion de errores RPC y NewOrderCart', () => {
  describe('translateOrderCreateError', () => {
    it('traduce códigos conocidos de orders_create_v1 y provee respaldo genérico', () => {
      expect(translateOrderCreateError('PRODUCT_NOT_AVAILABLE')).toContain('agotados');
      expect(translateOrderCreateError('PAYMENT_METHOD_INVALID')).toContain('método de pago');
      expect(translateOrderCreateError('SERVICE_TYPE_INVALID')).toContain('tipo de servicio');
      expect(translateOrderCreateError('SHIFT_INVALID')).toContain('turno');
      expect(translateOrderCreateError('IDEMPOTENCY_CONFLICT')).toContain('registrada previamente');
      expect(translateOrderCreateError('UNKNOWN_CODE', 'Mensaje respaldo')).toBe('Mensaje respaldo');
      expect(translateOrderCreateError(null)).toContain('error de validación');
    });
  });

  describe('OrderDatabase.getPending()', () => {
    let db: OrderDatabase;
    const createdIds: string[] = [];

    beforeEach(() => {
      TestBed.configureTestingModule({
        providers: [provideZonelessChangeDetection(), OrderDatabase],
      });
      db = TestBed.inject(OrderDatabase);
    });

    afterEach(async () => {
      for (const id of createdIds) {
        await db.deleteOrder(id);
      }
      createdIds.length = 0;
    });

    it('solo devuelve órdenes con status === "pending" y excluye "failed" y "synced"', async () => {
      const pendingId = 'test-pending-' + crypto.randomUUID();
      const failedId = 'test-failed-' + crypto.randomUUID();
      const syncedId = 'test-synced-' + crypto.randomUUID();
      createdIds.push(pendingId, failedId, syncedId);

      const dto = buildSampleDto();
      await db.save({ id: pendingId, status: 'pending', payload: { ...dto, client_request_id: pendingId }, createdAt: 100 });
      await db.save({ id: failedId, status: 'pending', payload: { ...dto, client_request_id: failedId }, createdAt: 200 });
      await db.markFailed(failedId, 'Producto agotado');
      await db.save({ id: syncedId, status: 'pending', payload: { ...dto, client_request_id: syncedId }, createdAt: 300 });
      await db.markSynced(syncedId);

      const pending = await db.getPending();
      const returnedIds = pending.map((o) => o.id);

      expect(returnedIds).toContain(pendingId);
      expect(returnedIds).not.toContain(failedId);
      expect(returnedIds).not.toContain(syncedId);
    });
  });

  describe('OrdersService (validation_error online, offline queued, syncQueue)', () => {
    let ordersService: OrdersService;
    let apiSpy: jasmine.SpyObj<OrdersApi>;
    let dbSpy: jasmine.SpyObj<OrderDatabase>;
    let toastSpy: jasmine.SpyObj<ToastService>;
    let loggerSpy: jasmine.SpyObj<LoggerService>;
    let cartStateSpy: jasmine.SpyObj<CartState>;

    beforeEach(() => {
      apiSpy = jasmine.createSpyObj<OrdersApi>('OrdersApi', [
        'rpcCreateOrderV1',
      ]);
      dbSpy = jasmine.createSpyObj<OrderDatabase>('OrderDatabase', [
        'save',
        'markSynced',
        'markFailed',
        'getPending',
        'deleteOrder',
      ]);
      toastSpy = jasmine.createSpyObj<ToastService>('ToastService', ['show', 'remove']);
      loggerSpy = jasmine.createSpyObj<LoggerService>('LoggerService', ['info', 'warn', 'error']);
      cartStateSpy = jasmine.createSpyObj<CartState>('CartState', ['clearCart']);

      dbSpy.save.and.resolveTo();
      dbSpy.markSynced.and.resolveTo();
      dbSpy.markFailed.and.resolveTo();
      dbSpy.deleteOrder.and.resolveTo();
      dbSpy.getPending.and.resolveTo([]);

      TestBed.configureTestingModule({
        providers: [
          provideZonelessChangeDetection(),
          OrdersService,
          { provide: OrdersApi, useValue: apiSpy },
          { provide: OrderDatabase, useValue: dbSpy },
          { provide: ToastService, useValue: toastSpy },
          { provide: LoggerService, useValue: loggerSpy },
          { provide: CartState, useValue: cartStateSpy },
          { provide: OrdersRepository, useValue: {} },
          { provide: PLATFORM_ID, useValue: 'browser' },
        ],
      });

      ordersService = TestBed.inject(OrdersService);
    });

    it('validation_error online: elimina la orden de IndexedDB y devuelve validation_error con error_code', async () => {
      ordersService.isOnline.set(true);
      const dto = buildSampleDto();
      apiSpy.rpcCreateOrderV1.and.resolveTo({
        data: { status: 'validation_error', error_code: 'PRODUCT_NOT_AVAILABLE' },
        error: null,
      } as any);

      const res = await ordersService.createOrder(dto);

      expect(res).toEqual({ status: 'validation_error', error_code: 'PRODUCT_NOT_AVAILABLE' });
      expect(dbSpy.save).toHaveBeenCalledTimes(1);
      expect(dbSpy.deleteOrder).toHaveBeenCalledOnceWith(dto.client_request_id);
      expect(dbSpy.markSynced).not.toHaveBeenCalled();
      expect(cartStateSpy.clearCart).not.toHaveBeenCalled();
      expect(ordersService.error()).toBe(translateOrderCreateError('PRODUCT_NOT_AVAILABLE'));
    });

    it('offline puro: guarda en IndexedDB como pending y devuelve status "queued" (sin order_id: 0)', async () => {
      ordersService.isOnline.set(false);
      const dto = buildSampleDto();

      const res = await ordersService.createOrder(dto);

      expect(res).toEqual({ status: 'queued', client_request_id: dto.client_request_id });
      expect((res as any).status).not.toBe('success');
      expect(dbSpy.save).toHaveBeenCalledWith(
        jasmine.objectContaining({
          id: dto.client_request_id,
          status: 'pending',
          payload: dto,
        })
      );
      expect(apiSpy.rpcCreateOrderV1).not.toHaveBeenCalled();
    });

    it('validation_error durante syncQueue(): marca failed y notifica visiblemente al cajero qué orden y por qué', async () => {
      ordersService.isOnline.set(true);
      const dto = buildSampleDto({ client_request_id: 'deadbeef-2222-4444-8888-000000000002' });
      const pendingOrder: LocalOrder = {
        id: dto.client_request_id,
        status: 'pending',
        payload: dto,
        createdAt: Date.now(),
      };
      dbSpy.getPending.and.resolveTo([pendingOrder]);
      apiSpy.rpcCreateOrderV1.and.resolveTo({
        data: { status: 'validation_error', error_code: 'PRODUCT_NOT_AVAILABLE' },
        error: null,
      } as any);

      await ordersService.syncQueue();

      const expectedReason = translateOrderCreateError('PRODUCT_NOT_AVAILABLE');
      expect(dbSpy.markFailed).toHaveBeenCalledOnceWith(dto.client_request_id, expectedReason);
      expect(dbSpy.markSynced).not.toHaveBeenCalled();
      expect(loggerSpy.error).toHaveBeenCalled();
      expect(toastSpy.show).toHaveBeenCalledTimes(1);
      const [msg, toastType] = toastSpy.show.calls.mostRecent().args;
      expect(toastType).toBe('error');
      expect(msg).toContain('Hamburguesa Nórdica Clásica');
      expect(msg).toContain('deadbeef');
      expect(msg).toContain(expectedReason);
      expect(ordersService.error()).toBe(msg);
    });

    it('reconexión con orden válida: sincroniza vía RPC y marca la orden como synced', async () => {
      const dto = buildSampleDto({
        client_request_id: 'cafebabe-3333-4444-8888-000000000003',
        nota_general: 'Sin cebolla',
      });
      const pendingOrder: LocalOrder = {
        id: dto.client_request_id,
        status: 'pending',
        payload: dto,
        createdAt: Date.now(),
      };

      ordersService.isOnline.set(false);
      dbSpy.getPending.and.resolveTo([pendingOrder]);
      apiSpy.rpcCreateOrderV1.and.resolveTo({
        data: { status: 'success', order_id: 777, total: 260 },
        error: null,
      } as any);

      // Simular evento 'online' del navegador al reconectar
      window.dispatchEvent(new Event('online'));
      await new Promise((r) => setTimeout(r, 20));

      expect(ordersService.isOnline()).toBeTrue();
      expect(apiSpy.rpcCreateOrderV1).toHaveBeenCalledTimes(1);
      expect(apiSpy.rpcCreateOrderV1).toHaveBeenCalledWith(
        jasmine.objectContaining({
          p_nota_general: 'Sin cebolla',
          p_mesa_id: null,
          p_numero_mesa: null,
          p_numero_comensales: null,
          p_direccion_entrega: null,
          p_referencias: null,
        })
      );
      expect(dbSpy.markSynced).toHaveBeenCalledOnceWith(dto.client_request_id);
      expect(dbSpy.markFailed).not.toHaveBeenCalled();
      expect(toastSpy.show).not.toHaveBeenCalled();
    });

    it('compatibilidad offline con mesa_id y numero_comensales: preserva órdenes legacy sin mesa_id y envía nuevos campos cuando existen', async () => {
      const dtoWithMesa = buildSampleDto({
        client_request_id: 'feedface-4444-5555-6666-000000000004',
        mesa_id: 7,
        numero_mesa: 'T1',
        numero_comensales: 4,
      });
      const pendingOrder: LocalOrder = {
        id: dtoWithMesa.client_request_id,
        status: 'pending',
        payload: dtoWithMesa,
        createdAt: Date.now(),
      };
      ordersService.isOnline.set(true);
      dbSpy.getPending.and.resolveTo([pendingOrder]);
      apiSpy.rpcCreateOrderV1.and.resolveTo({
        data: { status: 'success', order_id: 888, total: 190 },
        error: null,
      } as any);

      await ordersService.syncQueue();

      expect(apiSpy.rpcCreateOrderV1).toHaveBeenCalledWith(
        jasmine.objectContaining({
          p_mesa_id: 7,
          p_numero_mesa: 'T1',
          p_numero_comensales: 4,
        })
      );
      expect(dbSpy.markSynced).toHaveBeenCalledOnceWith(dtoWithMesa.client_request_id);
    });
  });

  describe('NewOrderCart (UI de errores RPC y estado queued)', () => {
    let ordersServiceMock: {
      cart: ReturnType<typeof signal<any[]>>;
      creating: ReturnType<typeof signal<boolean>>;
      editingOrderId: ReturnType<typeof signal<number | string | null>>;
      getPaymentMethods: jasmine.Spy;
      getServiceTypes: jasmine.Spy;
      getClients: jasmine.Spy;
      createOrder: jasmine.Spy;
      clearCart: jasmine.Spy;
      getOrderById: jasmine.Spy;
      increment: jasmine.Spy;
      decrement: jasmine.Spy;
      remove: jasmine.Spy;
      addItemsToOrder: jasmine.Spy;
    };
    let tablesServiceMock: any;
    let queryParamMapSig: ReturnType<typeof signal<any>>;
    let toastSpy: jasmine.SpyObj<ToastService>;
    let routerSpy: jasmine.SpyObj<Router>;

    beforeEach(async () => {
      queryParamMapSig = signal(convertToParamMap({}));
      tablesServiceMock = {
        tables: signal([
          { id: 1, sucursal_id: 1, zona_id: 1, zona_nombre: 'Salón Principal', numero: 'M1', nombre: 'Mesa 1', capacidad: 4, estado: 'disponible', activa: true, orden_actual_id: null, unida_a_mesa_id: null },
        ]),
        tablesWithOrders: signal([
          { id: 1, sucursal_id: 1, zona_id: 1, zona_nombre: 'Salón Principal', numero: 'M1', nombre: 'Mesa 1', capacidad: 4, estado: 'disponible', activa: true, orden_actual_id: null, unida_a_mesa_id: null, cuentas_activas: [], total_acumulado: 0, tiene_pagada_sin_entregar: false },
        ]),
        loadBoard: jasmine.createSpy('loadBoard').and.resolveTo(),
      };
      ordersServiceMock = {
        cart: signal<any[]>([
          {
            tempId: 'tmp-1',
            producto_id: 101,
            nombre_producto: 'Hamburguesa Nórdica Clásica',
            cantidad: 1,
            modificadores: [],
          },
        ]),
        creating: signal(false),
        editingOrderId: signal<number | string | null>(null),
        getPaymentMethods: jasmine.createSpy('getPaymentMethods').and.resolveTo({
          data: [{ id: 4, nombre: 'Efectivo', tipo: 'cash' }],
          error: null,
        }),
        getServiceTypes: jasmine.createSpy('getServiceTypes').and.resolveTo({
          data: [{ id: 1, nombre: 'Para llevar' }],
          error: null,
        }),
        getClients: jasmine.createSpy('getClients').and.resolveTo({ data: [], error: null }),
        createOrder: jasmine.createSpy('createOrder'),
        clearCart: jasmine.createSpy('clearCart').and.callFake(() => ordersServiceMock.cart.set([])),
        getOrderById: jasmine.createSpy('getOrderById').and.resolveTo({ order: null, orderError: null }),
        increment: jasmine.createSpy('increment'),
        decrement: jasmine.createSpy('decrement'),
        remove: jasmine.createSpy('remove'),
        addItemsToOrder: jasmine.createSpy('addItemsToOrder').and.resolveTo(),
      };
      toastSpy = jasmine.createSpyObj<ToastService>('ToastService', ['show']);
      routerSpy = jasmine.createSpyObj<Router>('Router', ['navigate', 'createUrlTree', 'serializeUrl'], {
        events: EMPTY,
      });
      (routerSpy.createUrlTree as jasmine.Spy).and.returnValue({} as any);
      (routerSpy.serializeUrl as jasmine.Spy).and.returnValue('/orders/new/browse');

      await TestBed.configureTestingModule({
        imports: [
          NewOrderCart,
          LucideAngularModule.pick({
            ShoppingBag,
            Trash2,
            Minus,
            Plus,
            MessageSquare,
            Save,
            CheckCircle,
            Loader2,
            XCircle,
            AlertTriangle,
            X,
            CreditCard,
            SlidersHorizontal,
            ChevronDown,
            ChevronUp,
            Utensils,
            Bike,
            LayoutGrid,
            Armchair,
            User,
            FileText,
            Percent,
            Check,
          }),
        ],
        providers: [
          provideZonelessChangeDetection(),
          { provide: OrdersService, useValue: ordersServiceMock },
          { provide: ProductsService, useValue: { products: signal([]) } },
          { provide: TablesService, useValue: tablesServiceMock },
          {
            provide: ActivatedRoute,
            useValue: {
              snapshot: {
                get queryParamMap() {
                  return queryParamMapSig();
                },
              },
            },
          },
          { provide: ToastService, useValue: toastSpy },
          { provide: Router, useValue: routerSpy },
          { provide: LoggerService, useValue: jasmine.createSpyObj('LoggerService', ['info', 'warn', 'error']) },
        ],
      }).compileComponents();
    });

    it('validation_error: muestra mensaje traducido en toast y template sin limpiar el carrito ni navegar', async () => {
      const fixture = TestBed.createComponent(NewOrderCart);
      const component = fixture.componentInstance;
      await component.loadCatalogs();
      fixture.detectChanges();

      ordersServiceMock.createOrder.and.resolveTo({
        status: 'validation_error',
        error_code: 'PRODUCT_NOT_AVAILABLE',
      });

      await component.createNewOrder();
      fixture.detectChanges();

      const expectedMsg = translateOrderCreateError('PRODUCT_NOT_AVAILABLE');
      expect(toastSpy.show).toHaveBeenCalledWith(expectedMsg, 'error', 6000);
      expect(ordersServiceMock.clearCart).not.toHaveBeenCalled();
      expect(ordersServiceMock.cart().length).toBe(1);
      expect(routerSpy.navigate).not.toHaveBeenCalled();

      const alertEl: HTMLElement | null = fixture.nativeElement.querySelector('[role="alert"]');
      expect(alertEl).not.toBeNull();
      expect(alertEl?.textContent).toContain(expectedMsg);
    });

    it('estado queued (offline): muestra aviso de orden pendiente sin navegar a /orders/0 ni decir Orden #0 creada', async () => {
      const fixture = TestBed.createComponent(NewOrderCart);
      const component = fixture.componentInstance;
      await component.loadCatalogs();
      fixture.detectChanges();

      ordersServiceMock.createOrder.and.resolveTo({
        status: 'queued',
        client_request_id: 'offline-req-1',
      });

      await component.createNewOrder();
      fixture.detectChanges();

      expect(routerSpy.navigate).not.toHaveBeenCalled();
      expect(toastSpy.show).toHaveBeenCalled();
      const [toastMsg, toastType] = toastSpy.show.calls.mostRecent().args;
      expect(toastType).toBe('warning');
      expect(toastMsg).toContain('guardada sin conexión');
      expect(toastMsg).toContain('pendiente de envío');
      expect(toastMsg).not.toContain('Orden #0');

      const alertEl: HTMLElement | null = fixture.nativeElement.querySelector('[role="alert"]');
      expect(alertEl).not.toBeNull();
      expect(alertEl?.textContent).toContain('Orden guardada sin conexión, pendiente de envío');
      expect(ordersServiceMock.clearCart).toHaveBeenCalledTimes(1);
    });

    it('flujo normal online (success): conserva comportamiento de toast y navegación a /orders/:id', async () => {
      const fixture = TestBed.createComponent(NewOrderCart);
      const component = fixture.componentInstance;
      await component.loadCatalogs();
      fixture.detectChanges();

      ordersServiceMock.createOrder.and.resolveTo({
        status: 'success',
        order_id: 321,
        total: 150,
      });

      await component.createNewOrder();
      fixture.detectChanges();

      expect(toastSpy.show).toHaveBeenCalledWith('Orden #321 creada', 'success');
      expect(ordersServiceMock.clearCart).toHaveBeenCalledTimes(1);
      expect(routerSpy.navigate).toHaveBeenCalledWith(['/orders/321']);
    });

    it('updateTip: acota propinas negativas y NaN a 0 y traduce INVALID_TIP', () => {
      const fixture = TestBed.createComponent(NewOrderCart);
      const component = fixture.componentInstance;

      component.updateTip({ target: { value: '-25' } } as unknown as Event);
      expect(component.propina()).toBe(0);
      expect(component.form.value.propina).toBe(0);

      component.updateTip({ target: { value: 'abc' } } as unknown as Event);
      expect(component.propina()).toBe(0);

      component.updateTip({ target: { value: '35' } } as unknown as Event);
      expect(component.propina()).toBe(35);
      expect(translateOrderCreateError('INVALID_TIP')).toContain('propina no puede ser negativa');
      expect(translateOrderCreateError('ITEM_ALREADY_CANCELLED')).toContain('ya fue cancelada');
    });

    it('updateExistingOrder: muestra el mensaje traducido real en toast y alert cuando falla la RPC', async () => {
      ordersServiceMock.editingOrderId.set(99);
      const translatedErr = translateOrderCreateError('ORDER_ALREADY_PAID');
      ordersServiceMock.addItemsToOrder.and.rejectWith(new Error(translatedErr));

      const fixture = TestBed.createComponent(NewOrderCart);
      const component = fixture.componentInstance;
      await component.loadCatalogs();
      fixture.detectChanges();

      await component.updateExistingOrder();
      fixture.detectChanges();

      expect(toastSpy.show).toHaveBeenCalledWith(translatedErr, 'error', 6000);
      expect(routerSpy.navigate).not.toHaveBeenCalled();

      const alertEl: HTMLElement | null = fixture.nativeElement.querySelector('[role="alert"]');
      expect(alertEl).not.toBeNull();
      expect(alertEl?.textContent).toContain(translatedErr);
    });

    it('Agregar productos a esta cuenta (editingOrderId activo desde /tables): usa addItemsToOrder (agregar_items_orden_v1) y NO crea nueva orden', async () => {
      ordersServiceMock.editingOrderId.set(501);
      ordersServiceMock.addItemsToOrder.and.resolveTo();

      const fixture = TestBed.createComponent(NewOrderCart);
      const component = fixture.componentInstance;
      await component.loadCatalogs();
      fixture.detectChanges();

      await component.submit();
      fixture.detectChanges();

      expect(ordersServiceMock.addItemsToOrder).toHaveBeenCalledOnceWith(
        501,
        jasmine.any(Array),
        '',
        0
      );
      expect(ordersServiceMock.createOrder).not.toHaveBeenCalled();
      expect(routerSpy.navigate).toHaveBeenCalledWith(['/orders/by-service']);
    });

    it('createNewOrder con mesa seleccionada envía mesa_id, numero_mesa y numero_comensales', async () => {
      ordersServiceMock.getServiceTypes.and.resolveTo({
        data: [{ id: 1, nombre: 'En mesa' }],
        error: null,
      });
      ordersServiceMock.createOrder.and.resolveTo({
        status: 'success',
        order_id: 990,
        total: 120,
      });

      const fixture = TestBed.createComponent(NewOrderCart);
      const component = fixture.componentInstance;
      await component.loadCatalogs();
      component.onMesaSelectionChange('1');
      component.form.patchValue({ numero_comensales: 4 });
      fixture.detectChanges();

      await component.submit();

      expect(ordersServiceMock.createOrder).toHaveBeenCalledWith(
        jasmine.objectContaining({
          tipo_servicio_id: 1,
          mesa_id: 1,
          numero_mesa: 'M1',
          numero_comensales: 4,
        })
      );
      expect(translateOrderCreateError('TABLE_NOT_AVAILABLE')).toContain('mesa seleccionada');
      expect(translateOrderCreateError('ORDER_LOCKED_FOR_SERVICE_CHANGE')).toContain('administración');
    });

    it('preselecciona mesa y comensales desde queryParams mesaId/comensales (navegación desde /tables)', async () => {
      queryParamMapSig.set(convertToParamMap({ mesaId: '1', comensales: '3' }));
      ordersServiceMock.getServiceTypes.and.resolveTo({
        data: [
          { id: 2, nombre: 'Para llevar' },
          { id: 1, nombre: 'En mesa' },
        ],
        error: null,
      });
      ordersServiceMock.createOrder.and.resolveTo({
        status: 'success',
        order_id: 991,
        total: 120,
      });

      const fixture = TestBed.createComponent(NewOrderCart);
      const component = fixture.componentInstance;
      await component.loadCatalogs();
      fixture.detectChanges();

      expect(component.form.value.tipo_servicio_id).toBe(1);
      expect(component.form.value.mesa_id).toBe(1);
      expect(component.form.value.numero_mesa).toBe('M1');
      expect(component.form.value.numero_comensales).toBe(3);

      await component.submit();
      expect(ordersServiceMock.createOrder).toHaveBeenCalledWith(
        jasmine.objectContaining({
          tipo_servicio_id: 1,
          mesa_id: 1,
          numero_mesa: 'M1',
          numero_comensales: 3,
        })
      );
    });
  });

  describe('Resiliencia offline: catálogos y aislamiento de caché', () => {
    it('OrdersService devuelve métodos de pago, servicios y detalle de orden desde caché offline ante fallo de red', async () => {
      const snapshots = new Map<string, any>([
        ['catalog:payment_methods', { key: 'catalog:payment_methods', updatedAt: 1, data: [{ id: 1, nombre: 'Efectivo' }] }],
        ['catalog:service_types', { key: 'catalog:service_types', updatedAt: 1, data: [{ id: 1, nombre: 'En mesa' }] }],
        [
          'orders:detail:55',
          {
            key: 'orders:detail:55',
            updatedAt: 1,
            data: { order: { id: 55, total: 240, numero_mesa: 'M1' }, items: [{ id: 1, nombre_producto: 'Burger' }] },
          },
        ],
      ]);

      const apiSpy = jasmine.createSpyObj<OrdersApi>('OrdersApi', [
        'getPaymentMethods',
        'getServiceTypes',
        'getOrderById',
      ]);
      apiSpy.getPaymentMethods.and.rejectWith(new TypeError('Failed to fetch'));
      apiSpy.getServiceTypes.and.resolveTo({ data: null, error: new TypeError('Failed to fetch') } as any);
      apiSpy.getOrderById.and.rejectWith(new TypeError('Failed to fetch'));

      const cacheMock = {
        getSnapshot: jasmine.createSpy('getSnapshot').and.callFake(async (k: string) => snapshots.get(k) ?? null),
        saveSnapshot: jasmine.createSpy('saveSnapshot').and.resolveTo(),
      };

      TestBed.configureTestingModule({
        providers: [
          provideZonelessChangeDetection(),
          OrdersService,
          CartState,
          { provide: OrdersApi, useValue: apiSpy },
          { provide: OrdersRepository, useValue: {} },
          { provide: OrderDatabase, useValue: { getPending: async () => [], getPendingCount: async () => 0 } },
          { provide: LoggerService, useValue: { info: () => {}, warn: () => {}, error: () => {} } },
          { provide: ToastService, useValue: { show: () => {} } },
          { provide: PosOfflineCacheService, useValue: cacheMock },
          { provide: PLATFORM_ID, useValue: 'browser' },
        ],
      });

      const ordersService = TestBed.inject(OrdersService);
      const pm = await ordersService.getPaymentMethods();
      const st = await ordersService.getServiceTypes();
      const detail = await ordersService.getOrderById(55);

      expect(pm.error).toBeNull();
      expect(pm.data).toEqual([{ id: 1, nombre: 'Efectivo' }]);
      expect(st.error).toBeNull();
      expect(st.data).toEqual([{ id: 1, nombre: 'En mesa' }]);
      expect(detail.orderError).toBeNull();
      expect(detail.order?.id).toBe(55);
      expect(detail.items?.length).toBe(1);
    });

    it('ProductsService aisla el caché offline por scope (:manager vs :public) sin filtrar productos admin', async () => {
      const store = new Map<string, any>([
        [
          'products:user:u-admin:manager',
          { key: 'products:user:u-admin:manager', updatedAt: 1, data: [{ id: '1', nombre: 'Secreta', costo: 40 }] },
        ],
        [
          'products:user:u-mesero:public',
          { key: 'products:user:u-mesero:public', updatedAt: 1, data: [{ id: '2', nombre: 'Burger Pública' }] },
        ],
      ]);

      const isManagerSig = signal(false);
      const userSig = signal<{ id: string } | null>({ id: 'u-mesero' });

      const productsApiMock = {
        getAll: jasmine.createSpy('getAll').and.rejectWith(new TypeError('Failed to fetch')),
        getAllAdmin: jasmine.createSpy('getAllAdmin').and.rejectWith(new TypeError('Failed to fetch')),
      };

      const cacheMock = {
        getSnapshot: jasmine.createSpy('getSnapshot').and.callFake(async (k: string) => store.get(k) ?? null),
        saveSnapshot: jasmine.createSpy('saveSnapshot').and.resolveTo(),
      };

      TestBed.configureTestingModule({
        providers: [
          provideZonelessChangeDetection(),
          ProductsService,
          { provide: ProductsApi, useValue: productsApiMock },
          {
            provide: AuthService,
            useValue: {
              isAuthenticated: () => true,
              isAdminOrManager: isManagerSig,
              user: userSig,
            },
          },
          { provide: SupabaseStorageService, useValue: {} },
          { provide: SupabaseService, useValue: { client: {} } },
          { provide: LoggerService, useValue: { info: () => {}, warn: () => {}, error: () => {} } },
          { provide: PosOfflineCacheService, useValue: cacheMock },
          { provide: PLATFORM_ID, useValue: 'browser' },
        ],
      });

      const productsService = TestBed.inject(ProductsService);
      await new Promise((r) => setTimeout(r, 30));

      expect(cacheMock.getSnapshot).toHaveBeenCalledWith('products:user:u-mesero:public');
      expect(productsService.products().map((p: any) => p.nombre)).toEqual(['Burger Pública']);
    });
  });
});
