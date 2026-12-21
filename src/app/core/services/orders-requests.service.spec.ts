import { TestBed } from '@angular/core/testing';
import { ApplicationRef, PLATFORM_ID, provideZonelessChangeDetection, signal } from '@angular/core';
import { Location } from '@angular/common';
import { Router } from '@angular/router';
import { OrdersRequestsService } from './orders-requests.service';
import { OrdersRequestsApi } from '../api/orders-requests.api';
import { LoggerService } from './logger.service';
import { OrdersService } from './orders.service';
import { OrdersApi } from '../api/orders.api';
import { OrderDatabase } from './order-db.service';
import { CartState } from '../state/cart.state';
import { OrdersRepository } from '../repositories/orders.repository';
import { translateOrderCreateError } from '../utils/order-error.utils';
import { OrdersByService } from '../../pages/orders/orders-by-service/orders-by-service';
import { UserFeedbackService } from './user-feedback.service';
import { OverlayLockService } from './overlay-lock.service';
import { TicketService } from '@features/tickets/services/ticket.service';
import { TickService } from './tick.service';
import { ProductsService } from './products.service';
import { ModifiersService } from './modifiers/modifiers.service';
import { ProductsApi, PUBLIC_PRODUCT_COLS, PUBLIC_VARIANT_COLS, PUBLIC_MODIFIER_COLS } from '../api/products.api';
import { AuthService } from '@auth/data-access/auth.services';
import { SupabaseStorageService } from './supabase-storage.service';
import { SupabaseService } from '@shared/data-access/supabase.service';
import { SalesDashboard } from '../../pages/sales-dashboard/sales-dashboard';

describe('Fase 1 Frontend Contracts (OrdersRequestsService, OrdersService, ProductsService)', () => {
  describe('OrdersRequestsService.submitRequest (RPC create_public_order_request_v1)', () => {
    let service: OrdersRequestsService;
    let apiSpy: jasmine.SpyObj<OrdersRequestsApi>;
    let loggerSpy: jasmine.SpyObj<LoggerService>;

    beforeEach(() => {
      apiSpy = jasmine.createSpyObj<OrdersRequestsApi>('OrdersRequestsApi', [
        'createPublicOrderRequest',
        'getPaymentMethods',
        'getRequestsQuery',
        'acceptOrderRequest',
        'rejectOrderRequest',
        'getServiceTypes',
        'getRealtimeChannel',
        'removeRealtimeChannel'
      ]);
      loggerSpy = jasmine.createSpyObj<LoggerService>('LoggerService', ['info', 'warn', 'error']);

      apiSpy.getPaymentMethods.and.resolveTo({
        data: [
          { id: 4, nombre: 'Efectivo' },
          { id: 5, nombre: 'Tarjeta' },
          { id: 6, nombre: 'Transferencia' }
        ],
        error: null
      } as any);

      TestBed.configureTestingModule({
        providers: [
          provideZonelessChangeDetection(),
          OrdersRequestsService,
          { provide: OrdersRequestsApi, useValue: apiSpy },
          { provide: LoggerService, useValue: loggerSpy },
          { provide: PLATFORM_ID, useValue: 'browser' }
        ]
      });

      service = TestBed.inject(OrdersRequestsService);
    });

    it('debe invocar create_public_order_request_v1 con payload normalizado de PublicCheckout y CustomizationStore', async () => {
      apiSpy.createPublicOrderRequest.and.resolveTo({
        data: {
          status: 'success',
          request_id: 42,
          request_code: 'REQ-20261124-007',
          total: 280.0
        },
        error: null
      } as any);

      const res = await service.submitRequest({
        clientInfo: {
          nombre: '  Carlos Mendoza ',
          telefono: ' 9511234567 ',
          email: ' carlos@test.com ',
          direccion: ' Av. Independencia 100 '
        },
        tipo_servicio_id: 3,
        numero_mesa: null,
        direccion_entrega: ' Av. Independencia 100 ',
        referencias: ' Portón café ',
        nota_general: ' Tocar timbre ',
        metodo_pago: 'transferencia',
        location: { latitude: 17.0654, longitude: -96.7236, accuracy: 12.5 },
        items: [
          {
            product_id: '101',
            nombre: 'Hamburguesa Nórdica Clásica',
            cantidad: 1,
            nota: ' Bien cocida ',
            modificadores: [
              {
                modificador_id: '3',
                nombre_modificador: 'Carne extra',
                cantidad: 1,
                precio_unitario: 20
              }
            ]
          },
          {
            producto_id: 105,
            nombre_producto: 'Alitas a la Parrilla',
            variante: { id: '202', nombre: '12 Piezas', precio: 175 },
            cantidad: 1,
            modifiers: [
              {
                modifierId: 7,
                nombre: 'Tocino',
                cantidad: 2,
                precioUnitario: 15
              }
            ]
          }
        ]
      });

      expect(res.success).toBeTrue();
      expect(res.request_code).toBe('REQ-20261124-007');
      expect(res.request_id).toBe(42);
      expect(res.total).toBe(280.0);

      expect(apiSpy.createPublicOrderRequest).toHaveBeenCalledTimes(1);
      const rpcArg = apiSpy.createPublicOrderRequest.calls.mostRecent().args[0];

      expect(rpcArg.p_client_info).toEqual({
        nombre: 'Carlos Mendoza',
        telefono: '9511234567',
        email: 'carlos@test.com',
        direccion: 'Av. Independencia 100'
      });
      expect(rpcArg.p_tipo_servicio_id).toBe(3);
      expect(rpcArg.p_metodo_pago_id).toBe(6);
      expect(rpcArg.p_direccion_entrega).toBe('Av. Independencia 100');
      expect(rpcArg.p_referencias).toBe('Portón café');
      expect(rpcArg.p_nota_general).toBe('Tocar timbre');
      expect(rpcArg.p_location).toEqual({ latitude: 17.0654, longitude: -96.7236, accuracy: 12.5 });

      expect(rpcArg.p_items.length).toBe(2);
      expect(rpcArg.p_items[0]).toEqual({
        producto_id: 101,
        variante_id: null,
        nombre_producto: 'Hamburguesa Nórdica Clásica',
        cantidad: 1,
        nota: 'Bien cocida',
        modificadores: [
          {
            modificador_id: 3,
            nombre_modificador: 'Carne extra',
            cantidad: 1,
            precio_unitario: 20
          }
        ]
      });
      expect(rpcArg.p_items[1]).toEqual({
        producto_id: 105,
        variante_id: 202,
        nombre_producto: 'Alitas a la Parrilla',
        cantidad: 1,
        nota: null,
        modificadores: [
          {
            modificador_id: 7,
            nombre_modificador: 'Tocino',
            cantidad: 2,
            precio_unitario: 15
          }
        ]
      });
    });

    it('debe traducir códigos de error anti-abuso y disponibilidad del RPC a mensajes claros para el comensal', async () => {
      const cases: Array<{ code: string; expectedSubstring: string }> = [
        { code: 'MAX_ITEMS_EXCEEDED', expectedSubstring: 'límite máximo permitido de 30 productos' },
        { code: 'INVALID_QUANTITY', expectedSubstring: 'entre 1 y 25 unidades' },
        { code: 'INVALID_PHONE', expectedSubstring: 'entre 7 y 15 dígitos' },
        { code: 'PRODUCT_NOT_AVAILABLE', expectedSubstring: 'se acaban de agotar o ya no están disponibles' },
        { code: 'MODIFIER_NOT_AVAILABLE', expectedSubstring: 'opciones adicionales seleccionadas ya no están disponibles' },
        { code: 'MODIFIER_MAX_EXCEEDED', expectedSubstring: 'excede la cantidad máxima permitida' }
      ];

      for (const testCase of cases) {
        apiSpy.createPublicOrderRequest.and.resolveTo({
          data: {
            status: 'error',
            error_code: testCase.code,
            message: 'Raw DB message'
          },
          error: null
        } as any);

        const res = await service.submitRequest({
          tipo_servicio_id: 2,
          items: [{ producto_id: 101, nombre_producto: 'Hamburguesa', cantidad: 1 }]
        });

        expect(res.success).toBeFalse();
        expect(res.error_code).toBe(testCase.code);
        expect(res.error).toContain(testCase.expectedSubstring);
        expect(service.error()).toContain(testCase.expectedSubstring);
      }
    });

    it('envía siempre los 12 parámetros canónicos (incluye p_mesa_token, p_codigo_cupon y p_idempotency_key) para cerrar bypass de cobertura', async () => {
      apiSpy.createPublicOrderRequest.and.resolveTo({
        data: { status: 'success', request_id: 50, request_code: 'REQ-50', total: 100 },
        error: null,
      } as any);

      await service.submitRequest({
        tipo_servicio_id: 2,
        items: [{ producto_id: 1, nombre_producto: 'Burger', cantidad: 1 }],
      });
      const normalPayload = apiSpy.createPublicOrderRequest.calls.mostRecent().args[0];
      expect(normalPayload.p_mesa_token).toBeNull();
      expect(normalPayload.p_codigo_cupon).toBeNull();
      expect(normalPayload.p_idempotency_key).toBeNull();
      expect(Object.keys(normalPayload).length).toBe(12);

      await service.submitRequest({
        tipo_servicio_id: 1,
        numero_mesa: 'M1',
        mesa_token: 'qr-token-abc',
        idempotency_key: '11111111-2222-4333-8444-555555555555',
        items: [{ producto_id: 1, nombre_producto: 'Burger', cantidad: 1 }],
      });
      const qrPayload = apiSpy.createPublicOrderRequest.calls.mostRecent().args[0];
      expect(qrPayload.p_mesa_token).toBe('qr-token-abc');
      expect(qrPayload.p_idempotency_key).toBe('11111111-2222-4333-8444-555555555555');
      expect(Object.keys(qrPayload).length).toBe(12);
    });
  });

  describe('OrdersService.addItemsToOrder (RPC atómica agregar_items_orden_v1)', () => {
    let ordersService: OrdersService;
    let ordersApiSpy: jasmine.SpyObj<OrdersApi>;

    beforeEach(() => {
      ordersApiSpy = jasmine.createSpyObj<OrdersApi>('OrdersApi', [
        'rpcAddItemsToOrderV1',
        'rpcCancelOrderItemV1',
      ]);

      ordersApiSpy.rpcAddItemsToOrderV1.and.resolveTo({
        data: { status: 'success', order_id: 99, total: 245 },
        error: null,
      } as any);
      ordersApiSpy.rpcCancelOrderItemV1.and.resolveTo({
        data: { status: 'success', new_quantity: 0, new_order_total: 100 },
        error: null,
      } as any);

      TestBed.configureTestingModule({
        providers: [
          provideZonelessChangeDetection(),
          OrdersService,
          { provide: OrdersApi, useValue: ordersApiSpy },
          { provide: OrdersRepository, useValue: {} },
          { provide: CartState, useValue: {} },
          { provide: OrderDatabase, useValue: jasmine.createSpyObj('OrderDatabase', ['save', 'markSynced', 'getPending', 'markFailed']) },
          { provide: LoggerService, useValue: jasmine.createSpyObj('LoggerService', ['info', 'warn', 'error']) },
          { provide: PLATFORM_ID, useValue: 'server' }
        ]
      });

      ordersService = TestBed.inject(OrdersService);
    });

    it('debe invocar agregar_items_orden_v1 en una sola RPC con variante_id, modificador_id saneado y propina', async () => {
      await ordersService.addItemsToOrder(
        99,
        [
          {
            producto_id: 51,
            variante_id: 65,
            nombre_producto: 'Alitas - BBQ',
            cantidad: 1,
            precio_unitario: 120,
            total: 120,
            nota: null,
            modificadores: [
              { modificador_id: 3, nombre_modificador: 'Carne extra', cantidad: 0, precio_unitario: 20 },
              { id: '7', nombre_modificador: 'Tocino', cantidad: 2, precio_unitario: 15 }
            ]
          }
        ],
        'Nota actualizada',
        25
      );

      expect(ordersApiSpy.rpcAddItemsToOrderV1).toHaveBeenCalledOnceWith({
        p_order_id: 99,
        p_nota_general: 'Nota actualizada',
        p_propina: 25,
        p_items: [
          {
            producto_id: 51,
            variante_id: 65,
            nombre_producto: 'Alitas - BBQ',
            cantidad: 1,
            nota: null,
            modificadores: [
              { modificador_id: 3, nombre_modificador: 'Carne extra', cantidad: 1 },
              { modificador_id: 7, nombre_modificador: 'Tocino', cantidad: 2 },
            ]
          }
        ]
      });
    });

    it('debe acotar propina negativa a 0 y persistir variante_id null para producto simple', async () => {
      await ordersService.addItemsToOrder(
        100,
        [{ producto_id: 41, nombre_producto: 'Hamburguesa', cantidad: 1, precio_unitario: 90, total: 90, nota: null }],
        null,
        -15
      );

      expect(ordersApiSpy.rpcAddItemsToOrderV1).toHaveBeenCalledOnceWith({
        p_order_id: 100,
        p_nota_general: null,
        p_propina: 0,
        p_items: [
          {
            producto_id: 41,
            variante_id: null,
            nombre_producto: 'Hamburguesa',
            cantidad: 1,
            nota: null,
            modificadores: []
          }
        ]
      });
    });
  });

  describe('ProductsService.update (RPC admin_actualizar_producto_v1 sin columna inexistente imagen_url)', () => {
    let productsService: ProductsService;
    let productsApiSpy: jasmine.SpyObj<ProductsApi>;

    beforeEach(() => {
      productsApiSpy = jasmine.createSpyObj<ProductsApi>('ProductsApi', [
        'getById',
        'updateAdminProduct',
        'insertFotos',
        'deleteFoto',
        'getAll'
      ]);

      productsApiSpy.getById.and.resolveTo({
        data: {
          id: 101,
          nombre: 'Hamburguesa Nórdica Clásica',
          producto_fotos: [{ id: 1, url: 'https://test/old.webp' }],
          producto_variantes: [{ id: 201, nombre: 'Chica' }]
        },
        error: null
      } as any);
      productsApiSpy.updateAdminProduct.and.resolveTo({ producto: { id: 101 }, variantes: [] });
      productsApiSpy.getAll.and.resolveTo({ data: [], error: null } as any);

      TestBed.configureTestingModule({
        providers: [
          provideZonelessChangeDetection(),
          ProductsService,
          { provide: ProductsApi, useValue: productsApiSpy },
          { provide: AuthService, useValue: {} },
          { provide: SupabaseStorageService, useValue: {} },
          { provide: SupabaseService, useValue: { client: {} } },
          { provide: LoggerService, useValue: jasmine.createSpyObj('LoggerService', ['info', 'warn', 'error']) },
          { provide: PLATFORM_ID, useValue: 'server' }
        ]
      });

      productsService = TestBed.inject(ProductsService);
    });

    it('no debe incluir imagen_url ni images en el payload enviado a updateAdminProduct y mapea UUIDs nuevos a id=null', async () => {
      const ok = await productsService.update('101', {
        nombre: 'Hamburguesa Nórdica Clásica Editada',
        precio: 115,
        costo: 45,
        sku: 'HAM-101',
        price_type: 'variants',
        variants: [
          { id: '201', nombre: 'Chica', precio: 90, costo: 30, sku: 'V-201', disponible: true } as any,
          { id: '9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d', nombre: 'Grande', precio: 130, costo: 50, sku: 'V-NEW', disponible: true } as any,
        ],
        images: [{ id: 1, url: 'https://test/old.webp' } as any],
        imagen_url: 'https://test/old.webp'
      } as any);

      expect(ok).toBeTrue();
      expect(productsApiSpy.updateAdminProduct).toHaveBeenCalledTimes(1);
      const [prodIdArg, updatePayload, variantsArg] = productsApiSpy.updateAdminProduct.calls.mostRecent().args as [number, any, any[]];
      expect(prodIdArg).toBe(101);
      expect('imagen_url' in updatePayload).toBeFalse();
      expect('images' in updatePayload).toBeFalse();
      expect('variants' in updatePayload).toBeFalse();
      expect(updatePayload.nombre).toBe('Hamburguesa Nórdica Clásica Editada');
      expect(updatePayload.costo).toBe(45);
      expect(updatePayload.sku).toBe('HAM-101');
      expect(variantsArg).toEqual([
        { id: 201, nombre: 'Chica', precio: 90, costo: 30, descuento: 0, sku: 'V-201', embalaje: '', disponible: true },
        { id: null, nombre: 'Grande', precio: 130, costo: 50, descuento: 0, sku: 'V-NEW', embalaje: '', disponible: true },
      ]);
    });
  });

  describe('Fase 0 / 2C-1 Contratos Frontend (Catálogo público, Historial variantes, RPCs Repo y SalesDashboard)', () => {
    it('ProductsApi: columnas públicas omiten costo/sku, getAllAdmin/getByIdAdmin fusionan costos vía RPC sin SELECT * y hasHistoricalVariantUsage consulta ambas tablas', async () => {
      expect(PUBLIC_PRODUCT_COLS).not.toContain('costo');
      expect(PUBLIC_PRODUCT_COLS).not.toContain('sku');
      expect(PUBLIC_VARIANT_COLS).not.toContain('costo');
      expect(PUBLIC_VARIANT_COLS).not.toContain('sku');
      expect(PUBLIC_MODIFIER_COLS).not.toContain('costo');
      expect(PUBLIC_MODIFIER_COLS).not.toContain('sku');

      const fromCalls: string[] = [];
      const productSelectCalls: string[] = [];
      const rpcCalls: string[] = [];
      const mockClient = {
        rpc: jasmine.createSpy('rpc').and.callFake(async (fn: string) => {
          rpcCalls.push(fn);
          return {
            data: {
              productos: [{ id: 105, costo: 42, sku: 'SKU-105' }],
              variantes: [{ id: 202, costo: 18, sku: 'SKU-202' }],
              modificadores: [{ id: 3, costo: 5, sku: 'SKU-M3' }],
            },
            error: null,
          };
        }),
        from: (table: string) => {
          fromCalls.push(table);
          if (table === 'productos') {
            return {
              select: (cols: string) => {
                productSelectCalls.push(cols);
                return {
                  eq: () => ({
                    single: () => Promise.resolve({
                      data: { id: 105, nombre: 'Alitas', producto_variantes: [{ id: 202, nombre: '12 pzas' }], producto_fotos: [] },
                      error: null,
                    }),
                  }),
                  order: () => ({
                    order: () => Promise.resolve({
                      data: [{
                        id: 105,
                        nombre: 'Alitas',
                        producto_variantes: [{ id: 202, nombre: '12 pzas' }],
                        producto_fotos: [],
                        producto_modificadores: [{ modificador_id: 3, modificadores: { id: 3, nombre: 'Extra' } }],
                      }],
                      error: null,
                    }),
                  }),
                };
              },
            };
          }
          const count = table === 'order_items' ? 3 : 0;
          return {
            select: () => ({
              eq: () => ({
                not: () => Promise.resolve({ count, error: null }),
              }),
            }),
          };
        },
      };

      TestBed.configureTestingModule({
        providers: [
          provideZonelessChangeDetection(),
          ProductsApi,
          { provide: SupabaseService, useValue: { client: mockClient } },
        ],
      });

      const api = TestBed.inject(ProductsApi);
      const allAdmin = await api.getAllAdmin();
      expect(allAdmin.error).toBeNull();
      expect((allAdmin.data as any[])[0].costo).toBe(42);
      expect((allAdmin.data as any[])[0].sku).toBe('SKU-105');
      expect((allAdmin.data as any[])[0].producto_variantes[0].costo).toBe(18);
      expect((allAdmin.data as any[])[0].producto_modificadores[0].modificadores.sku).toBe('SKU-M3');

      const byIdAdmin = await api.getByIdAdmin(105);
      expect(byIdAdmin.error).toBeNull();
      expect((byIdAdmin.data as any).costo).toBe(42);
      expect((byIdAdmin.data as any).producto_variantes[0].sku).toBe('SKU-202');

      expect(productSelectCalls.every(c => c.includes(PUBLIC_PRODUCT_COLS) && !c.startsWith('*,') && !c.includes('producto_variantes(*)'))).toBeTrue();
      expect(rpcCalls).toEqual(['admin_obtener_costos_catalogo_v1', 'admin_obtener_costos_catalogo_v1']);

      const hasUsage = await api.hasHistoricalVariantUsage(105);

      expect(hasUsage).toBeTrue();
      expect(fromCalls).toContain('order_items');
      expect(fromCalls).toContain('order_request_items');
    });

    it('OrdersRepository: persistItemQuantityAdjustment y persistItemCancellation usan RPC atómica única', async () => {
      const apiSpy = jasmine.createSpyObj<OrdersApi>('OrdersApi', [
        'rpcAdjustOrderItemQuantityV1',
        'rpcCancelOrderItemV1',
      ]);
      apiSpy.rpcAdjustOrderItemQuantityV1.and.resolveTo({
        data: { status: 'success', new_quantity: 3, new_order_total: 420 },
        error: null,
      } as any);
      apiSpy.rpcCancelOrderItemV1.and.resolveTo({
        data: { status: 'success', new_quantity: 0, new_order_total: 180 },
        error: null,
      } as any);

      TestBed.configureTestingModule({
        providers: [
          provideZonelessChangeDetection(),
          OrdersRepository,
          { provide: OrdersApi, useValue: apiSpy },
          { provide: SupabaseService, useValue: { client: {} } },
          { provide: LoggerService, useValue: jasmine.createSpyObj('LoggerService', ['info', 'warn', 'error']) },
        ],
      });

      const repo = TestBed.inject(OrdersRepository);
      const adj = await repo.persistItemQuantityAdjustment(10, 55, 3, 300, 390, 'customer_removed', 'cmd-1');
      expect(adj.success).toBeTrue();
      expect(adj.data).toEqual({ newQuantity: 3, newOrderTotal: 420 });
      expect(apiSpy.rpcAdjustOrderItemQuantityV1).toHaveBeenCalledOnceWith({
        p_order_id: 10,
        p_item_id: 55,
        p_nueva_cantidad: 3,
        p_motivo: 'customer_removed',
      });

      const canc = await repo.persistItemCancellation(10, 55, 100, 'waiter_error', 'cmd-2');
      expect(canc.success).toBeTrue();
      expect(canc.data).toEqual({ cancelledItemId: 55, newOrderTotal: 180 });
      expect(apiSpy.rpcCancelOrderItemV1).toHaveBeenCalledOnceWith({
        p_order_id: 10,
        p_item_id: 55,
        p_motivo: 'waiter_error',
      });
    });

    it('SalesDashboard: inicia en today y separa ingresos cobrados reales (pagado) de cuentas por cobrar (pendiente)', () => {
      const sampleOrders = signal([
        {
          id: 1,
          fecha_creacion: new Date().toISOString(),
          total: 250,
          propina: 25,
          estado_pedido: 'entregado',
          estado_pago: 'pagado',
          metodo_pago_id: 4,
          tipo_servicio_id: 1,
          turno_id: null,
          cliente_nombre: 'Ana',
          tipo_servicio_nombre: 'En mesa',
        },
        {
          id: 2,
          fecha_creacion: new Date().toISOString(),
          total: 180,
          propina: 0,
          estado_pedido: 'confirmado',
          estado_pago: 'pendiente',
          metodo_pago_id: 4,
          tipo_servicio_id: 2,
          turno_id: null,
          cliente_nombre: 'Luis',
          tipo_servicio_nombre: 'Para llevar',
        },
        {
          id: 3,
          fecha_creacion: new Date().toISOString(),
          total: 900,
          propina: 0,
          estado_pedido: 'cancelado',
          estado_pago: 'reembolsado',
          metodo_pago_id: 4,
          tipo_servicio_id: 3,
          turno_id: null,
          cliente_nombre: 'X',
          tipo_servicio_nombre: 'Delivery',
        },
      ]);

      TestBed.configureTestingModule({
        providers: [
          provideZonelessChangeDetection(),
          SalesDashboard,
          {
            provide: OrdersService,
            useValue: {
              loadingOrders: signal(false),
              orders: sampleOrders,
              loadOrders: jasmine.createSpy('loadOrders'),
            },
          },
          { provide: Router, useValue: jasmine.createSpyObj('Router', ['navigate']) },
          { provide: Location, useValue: { back: jasmine.createSpy('back') } },
        ],
      });

      const cmp = TestBed.inject(SalesDashboard);
      expect(cmp.selectedDateRange()).toBe('today');
      expect(cmp.totalRevenue()).toBe(250);
      expect(cmp.totalOrdersCount()).toBe(1);
      expect(cmp.totalTips()).toBe(25);
      expect(cmp.pendingCollectionAmount()).toBe(180);
      expect(cmp.pendingCollectionCount()).toBe(1);
    });

    it('ProductsService y ModifiersService usan proyección pública para anon/cliente/cajero y cargan costo/sku solo para admin/gerente', async () => {
      const isAuthenticatedSig = signal<boolean | null>(false);
      const isAdminOrManagerSig = signal<boolean>(false);
      const userSig = signal<{ id: string } | null>(null);

      const authMock = {
        isAuthenticated: isAuthenticatedSig.asReadonly(),
        isAdminOrManager: isAdminOrManagerSig.asReadonly(),
        user: userSig.asReadonly(),
        getUser: jasmine.createSpy('getUser').and.callFake(async () => ({ data: { user: userSig() }, error: null })),
      };

      const productsApiSpy = jasmine.createSpyObj<ProductsApi>('ProductsApi', ['getAll', 'getAllAdmin']);
      productsApiSpy.getAll.and.resolveTo({
        data: [{ id: 1, nombre: 'Publica', precio: 100, price_type: 'simple', visible: true, disponible: true }],
        error: null,
      } as any);
      productsApiSpy.getAllAdmin.and.resolveTo({
        data: [{ id: 1, nombre: 'Admin', precio: 100, costo: 40, sku: 'N-1', price_type: 'simple', visible: false, disponible: true }],
        error: null,
      } as any);

      const modSelectCalls: string[] = [];
      const modRpcCalls: Array<{ fn: string; params: any }> = [];
      const mockSupabase = {
        auth: {
          getSession: jasmine.createSpy('getSession').and.callFake(async () => ({
            data: { session: userSig() ? { user: userSig() } : null },
          })),
        },
        rpc: jasmine.createSpy('rpc').and.callFake(async (fn: string, params?: any) => {
          modRpcCalls.push({ fn, params });
          if (fn === 'admin_obtener_costos_catalogo_v1') {
            return {
              data: { productos: [], variantes: [], modificadores: [{ id: 7, costo: 12, sku: 'MOD-7' }] },
              error: null,
            };
          }
          return {
            data: {
              status: 'success',
              modificador: {
                id: 8,
                categoria_id: 4,
                nombre: 'Guacamole',
                precio: 25,
                costo: 9,
                sku: 'GUAC-8',
                visible: true,
                disponible: true,
                cantidad_maxima: 2,
                modificador_categorias: { id: 4, nombre: 'Extras', visible: true },
              },
            },
            error: null,
          };
        }),
        from: (table: string) => ({
          select: (cols: string) => {
            if (table === 'modificadores') {
              modSelectCalls.push(cols);
              return {
                order: () => Promise.resolve({
                  data: [{ id: 7, nombre: 'Tocino', precio: 15, visible: true, disponible: true, cantidad_maxima: 1 }],
                  error: null,
                }),
              };
            }
            return {
              order: () => Promise.resolve({ data: [], error: null }),
            };
          },
        }),
      };

      TestBed.configureTestingModule({
        providers: [
          provideZonelessChangeDetection(),
          ProductsService,
          ModifiersService,
          { provide: ProductsApi, useValue: productsApiSpy },
          { provide: AuthService, useValue: authMock },
          { provide: SupabaseStorageService, useValue: {} },
          { provide: SupabaseService, useValue: { client: mockSupabase } },
          { provide: LoggerService, useValue: jasmine.createSpyObj('LoggerService', ['info', 'warn', 'error']) },
          { provide: PLATFORM_ID, useValue: 'browser' },
        ],
      });

      const appRef = TestBed.inject(ApplicationRef);
      const productsService = TestBed.inject(ProductsService);
      const modifiersService = TestBed.inject(ModifiersService);

      productsService.products();
      modifiersService.modifiers();
      appRef.tick();
      await new Promise((r) => setTimeout(r, 20));

      expect(productsApiSpy.getAll).toHaveBeenCalledTimes(1);
      expect(productsApiSpy.getAllAdmin).not.toHaveBeenCalled();
      expect(modSelectCalls[0]).toContain(PUBLIC_MODIFIER_COLS);
      expect(modSelectCalls[0]).not.toContain('*,');
      expect(modRpcCalls.length).toBe(0);

      // Cliente o Cajero autenticado (no admin/gerente): sigue usando lectura pública sin costos ni RPC admin
      userSig.set({ id: 'cliente-uuid-1' });
      isAuthenticatedSig.set(true);
      isAdminOrManagerSig.set(false);
      appRef.tick();
      await new Promise((r) => setTimeout(r, 20));

      expect(productsApiSpy.getAll).toHaveBeenCalledTimes(2);
      expect(productsApiSpy.getAllAdmin).not.toHaveBeenCalled();
      expect(modRpcCalls.length).toBe(0);
      expect(modifiersService.modifiers()[0]?.costo).toBeUndefined();

      // Admin o Gerente autenticado: usa getAllAdmin() y admin_obtener_costos_catalogo_v1 sin SELECT *
      userSig.set({ id: 'admin-uuid-1' });
      isAdminOrManagerSig.set(true);
      appRef.tick();
      await new Promise((r) => setTimeout(r, 20));

      expect(productsApiSpy.getAllAdmin).toHaveBeenCalledTimes(1);
      expect(productsService.products()[0]?.nombre).toBe('Admin');
      expect(modSelectCalls.every((c) => c.startsWith(PUBLIC_MODIFIER_COLS) && !c.startsWith('*,'))).toBeTrue();
      expect(modRpcCalls.some((c) => c.fn === 'admin_obtener_costos_catalogo_v1')).toBeTrue();
      expect(modifiersService.modifiers()[0]?.costo).toBe(12);
      expect(modifiersService.modifiers()[0]?.sku).toBe('MOD-7');

      // Guardado de modificador usa RPC admin_guardar_modificador_v1
      await modifiersService.createModifier({
        nombre: 'Guacamole',
        categoria_id: 4,
        precio: 25,
        costo: 9,
        cantidad_maxima: 2,
        visible: true,
        disponible: true,
        sku: 'GUAC-8',
      });
      expect(modRpcCalls.some((c) => c.fn === 'admin_guardar_modificador_v1' && c.params?.p_modificador_id === null)).toBeTrue();
    });
  });

  describe('Fase 1 SEC-02: Contratos RPC para estado de pago, pedido, cancelación y rechazo web', () => {
    it('OrdersApi delega estados de pago/pedido, masivos, cobro y cancelación a RPCs dedicadas y traduce errores', async () => {
      const rpcSpy = jasmine.createSpy('rpc').and.callFake(async (fnName: string) => {
        if (fnName === 'actualizar_estado_pago_orden_v1') {
          return { data: { status: 'error', error_code: 'ORDER_ALREADY_PAID', message: 'raw' }, error: null };
        }
        return { data: { status: 'success', updated_count: 2 }, error: null };
      });
      const fromSpy = jasmine.createSpy('from');

      TestBed.configureTestingModule({
        providers: [
          provideZonelessChangeDetection(),
          OrdersApi,
          { provide: SupabaseService, useValue: { client: { rpc: rpcSpy, from: fromSpy } } },
        ],
      });

      const ordersApi = TestBed.inject(OrdersApi);

      const payFail = await ordersApi.updatePaymentStatus(15, 'pendiente');
      expect(rpcSpy).toHaveBeenCalledWith('actualizar_estado_pago_orden_v1', {
        p_order_id: 15,
        p_estado_pago: 'pendiente',
        p_metodo_pago_id: null,
        p_propina: null,
      });
      expect(payFail.error).toBeTruthy();
      expect(payFail.error?.message).toContain('ya fue cobrada');

      await ordersApi.updateOrderStatus(15, 'entregado', '2026-12-06T00:00:00Z');
      expect(rpcSpy).toHaveBeenCalledWith('actualizar_estado_pedido_v1', {
        p_order_id: 15,
        p_estado_pedido: 'entregado',
      });

      await ordersApi.bulkUpdateOrderStatus([1, 2], 'entregado', null);
      expect(rpcSpy).toHaveBeenCalledWith('actualizar_estado_pedido_masivo_v1', {
        p_order_ids: [1, 2],
        p_estado_pedido: 'entregado',
      });

      await ordersApi.bulkUpdatePaymentStatus([1, 2], 'pagado');
      expect(rpcSpy).toHaveBeenCalledWith('cobrar_ordenes_masivo_v1', {
        p_order_ids: [1, 2],
        p_turno_caja_id: undefined,
      });

      await ordersApi.bulkUpdatePaymentStatus([1, 2], 'reembolsado');
      expect(rpcSpy).toHaveBeenCalledWith('actualizar_estado_pago_masivo_v1', {
        p_order_ids: [1, 2],
        p_estado_pago: 'reembolsado',
      });

      await ordersApi.cancelOrder(15, 'Cliente cambió de opinión');
      expect(rpcSpy).toHaveBeenCalledWith('cancelar_orden_v1', {
        p_order_id: 15,
        p_motivo_cancelacion: 'Cliente cambió de opinión',
        p_nota_general: null,
      });

      await ordersApi.changeServiceOrMesa({
        p_order_id: 15,
        p_tipo_servicio_id: 2,
        p_mesa_id: null,
        p_numero_mesa: null,
        p_numero_comensales: null,
        p_direccion_entrega: null,
      });
      expect(rpcSpy).toHaveBeenCalledWith('cambiar_servicio_o_mesa_orden_v1', {
        p_order_id: 15,
        p_tipo_servicio_id: 2,
        p_mesa_id: null,
        p_numero_mesa: null,
        p_numero_comensales: null,
        p_direccion_entrega: null,
        p_referencias: null,
      });

      expect(fromSpy).not.toHaveBeenCalled();
    });

    it('OrdersRepository: persistPaymentRegistration y persistOrderCancellation usan registerPayment y cancelOrder RPC', async () => {
      const ordersApiSpy = jasmine.createSpyObj<OrdersApi>('OrdersApi', [
        'registerPayment',
        'cancelOrder',
      ]);
      ordersApiSpy.registerPayment.and.resolveTo({
        data: { status: 'success', order_id: 22, total: 345 },
        error: null,
      });
      ordersApiSpy.cancelOrder.and.resolveTo({
        data: { status: 'success', order_id: 22, estado_pedido: 'cancelado' },
        error: null,
      });
      const fromSpy = jasmine.createSpy('from');

      TestBed.configureTestingModule({
        providers: [
          provideZonelessChangeDetection(),
          OrdersRepository,
          { provide: OrdersApi, useValue: ordersApiSpy },
          { provide: SupabaseService, useValue: { client: { from: fromSpy } } },
          { provide: LoggerService, useValue: jasmine.createSpyObj('LoggerService', ['info', 'warn', 'error']) },
        ],
      });

      const repo = TestBed.inject(OrdersRepository);

      const payRes = await repo.persistPaymentRegistration(22, 4, 25, 999, 'cmd-pay-1');
      expect(payRes.success).toBeTrue();
      expect(payRes.data).toEqual({ orderId: 22, total: 345 });
      expect(ordersApiSpy.registerPayment).toHaveBeenCalledOnceWith(22, 4, 25);

      const cancelRes = await repo.persistOrderCancellation(22, 'Error de captura', 'cmd-canc-1');
      expect(cancelRes.success).toBeTrue();
      expect(cancelRes.data).toEqual({ orderId: 22 });
      expect(ordersApiSpy.cancelOrder).toHaveBeenCalledOnceWith(22, 'Error de captura');
      expect(fromSpy).not.toHaveBeenCalled();
    });

    it('OrdersRequestsApi.rejectOrderRequest invoca rechazar_solicitud_pedido_v1 y traduce error_code', async () => {
      const rpcSpy = jasmine.createSpy('rpc').and.resolveTo({
        data: { status: 'error', error_code: 'REQUEST_NOT_PENDING', message: 'raw' },
        error: null,
      });

      TestBed.configureTestingModule({
        providers: [
          provideZonelessChangeDetection(),
          OrdersRequestsApi,
          { provide: SupabaseService, useValue: { client: { rpc: rpcSpy } } },
        ],
      });

      const requestsApi = TestBed.inject(OrdersRequestsApi);
      const res = await requestsApi.rejectOrderRequest(77, 'Sin stock');

      expect(rpcSpy).toHaveBeenCalledOnceWith('rechazar_solicitud_pedido_v1', {
        p_request_id: 77,
        p_motivo_rechazo: 'Sin stock',
      });
      expect(res.error).toBeTruthy();
      expect((res.error as Error).message).toContain('ya fue procesada o expiró');
    });

    it('OrdersRepository.persistServiceTypeChange usa RPC cambiar_servicio_o_mesa_orden_v1 y falla sin reintentar ante error de negocio', async () => {
      const ordersApiSpy = jasmine.createSpyObj<OrdersApi>('OrdersApi', [
        'registerPayment',
        'cancelOrder',
        'changeServiceOrMesa',
      ]);
      const lockedErr = Object.assign(
        new Error(
          'Solo administración o gerencia pueden cambiar el servicio o mesa de órdenes cerradas o con cobros.'
        ),
        { error_code: 'ORDER_LOCKED_FOR_SERVICE_CHANGE' }
      );
      ordersApiSpy.changeServiceOrMesa.and.resolveTo({ data: null, error: lockedErr });

      TestBed.configureTestingModule({
        providers: [
          provideZonelessChangeDetection(),
          OrdersRepository,
          { provide: OrdersApi, useValue: ordersApiSpy },
          { provide: SupabaseService, useValue: { client: {} } },
          { provide: LoggerService, useValue: jasmine.createSpyObj('LoggerService', ['info', 'warn', 'error']) },
        ],
      });

      const repo = TestBed.inject(OrdersRepository);
      const failRes = await repo.persistServiceTypeChange(22, 2, 'llevar', null, null, 'cmd-srv-0');

      expect(failRes.success).toBeFalse();
      expect(failRes.error).toContain('Solo administración o gerencia');
      expect(ordersApiSpy.changeServiceOrMesa).toHaveBeenCalledTimes(1);

      ordersApiSpy.changeServiceOrMesa.and.resolveTo({
        data: { status: 'success', mesa_id: null, numero_mesa: null },
        error: null,
      });
      const okRes = await repo.persistServiceTypeChange(22, 2, 'llevar', null, null, 'cmd-srv-ok');
      expect(okRes.success).toBeTrue();
      expect(okRes.data).toEqual({ serviceCode: 'llevar', mesaId: null, numeroMesa: null });
      expect(ordersApiSpy.changeServiceOrMesa).toHaveBeenCalledWith({
        p_order_id: 22,
        p_tipo_servicio_id: 2,
        p_mesa_id: null,
        p_numero_mesa: null,
        p_numero_comensales: null,
        p_direccion_entrega: null,
      });
    });

    it('OrdersByService.bulkUpdateStatus envía solo órdenes elegibles y actualiza únicamente updated_ids', async () => {
      const ordersSignal = signal<any[]>([
        { id: 1, estado_pedido: 'confirmado', estado_pago: 'pendiente', tipo_servicio_id: 1 },
        { id: 2, estado_pedido: 'confirmado', estado_pago: 'pendiente', tipo_servicio_id: 1 },
        { id: 3, estado_pedido: 'entregado', estado_pago: 'pagado', tipo_servicio_id: 1 },
        { id: 4, estado_pedido: 'cancelado', estado_pago: 'pendiente', tipo_servicio_id: 1 },
      ]);

      const ordersServiceMock = {
        orders: ordersSignal,
        loadingOrders: signal(false),
        bulkUpdateOrderStatus: jasmine.createSpy('bulkUpdateOrderStatus').and.resolveTo({
          data: { status: 'success', updated_count: 1, updated_ids: [1] },
          error: null,
        }),
        bulkUpdatePaymentStatus: jasmine.createSpy('bulkUpdatePaymentStatus').and.resolveTo({
          data: { status: 'success', updated_count: 1, updated_ids: [2] },
          error: null,
        }),
        loadOrders: jasmine.createSpy('loadOrders').and.resolveTo(),
        getServiceTypes: jasmine.createSpy('getServiceTypes').and.resolveTo({ data: [], error: null }),
        subscribeRealtime: jasmine.createSpy('subscribeRealtime'),
        unsubscribeRealtime: jasmine.createSpy('unsubscribeRealtime'),
      };

      const feedbackSpy = jasmine.createSpyObj<UserFeedbackService>('UserFeedbackService', ['showSuccess', 'showError']);

      TestBed.configureTestingModule({
        providers: [
          provideZonelessChangeDetection(),
          { provide: OrdersService, useValue: ordersServiceMock },
          { provide: OrdersRequestsService, useValue: { pendingCount: signal(0), loadRequests: jasmine.createSpy('loadRequests'), subscribeRealtime: jasmine.createSpy('subscribeRealtime'), unsubscribeRealtime: jasmine.createSpy('unsubscribeRealtime') } },
          { provide: OverlayLockService, useValue: { lock: jasmine.createSpy('lock'), unlock: jasmine.createSpy('unlock'), isLocked: jasmine.createSpy('isLocked').and.returnValue(false) } },
          { provide: UserFeedbackService, useValue: feedbackSpy },
          { provide: Router, useValue: jasmine.createSpyObj('Router', ['navigate']) },
          { provide: LoggerService, useValue: jasmine.createSpyObj('LoggerService', ['info', 'warn', 'error']) },
          { provide: TicketService, useValue: { getTicketData: jasmine.createSpy('getTicketData'), printTicket: jasmine.createSpy('printTicket') } },
          { provide: TickService, useValue: { currentTime: signal(Date.now()) } },
        ],
      }).overrideComponent(OrdersByService, {
        set: { imports: [], template: '' },
      });

      const fixture = TestBed.createComponent(OrdersByService);
      const cmp = fixture.componentInstance;
      cmp.selectedTypeId.set(null);
      cmp.statusFilter.set(['all']);
      cmp.paymentStatusFilter.set(['all']);

      await cmp.bulkUpdateStatus('pedido', 'entregado');

      expect(ordersServiceMock.bulkUpdateOrderStatus).toHaveBeenCalledOnceWith([1, 2], 'entregado', jasmine.any(String));
      expect(ordersSignal().find(o => o.id === 1)?.estado_pedido).toBe('entregado');
      expect(ordersSignal().find(o => o.id === 2)?.estado_pedido).toBe('confirmado');
      expect(ordersSignal().find(o => o.id === 4)?.estado_pedido).toBe('cancelado');
      expect(feedbackSpy.showSuccess).toHaveBeenCalledWith('Actualización parcial: 1 de 2 órdenes actualizadas.');

      await cmp.bulkUpdateStatus('pago', 'pagado');
      expect(ordersServiceMock.bulkUpdatePaymentStatus).toHaveBeenCalledOnceWith([1, 2], 'pagado');
      expect(ordersSignal().find(o => o.id === 1)?.estado_pago).toBe('pendiente');
      expect(ordersSignal().find(o => o.id === 2)?.estado_pago).toBe('pagado');
    });

    it('translateOrderCreateError traduce ORDER_REFUNDED, INVALID_ORDER_IDS y CANCELLATION_REASON_REQUIRED', () => {
      expect(translateOrderCreateError('ORDER_REFUNDED')).toContain('reembolsada');
      expect(translateOrderCreateError('INVALID_ORDER_IDS')).toContain('formato inválido');
      expect(translateOrderCreateError('CANCELLATION_REASON_REQUIRED')).toContain('motivo de la cancelación');
    });
  });
});
