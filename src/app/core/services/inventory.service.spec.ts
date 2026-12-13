import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { AuthService } from '@auth/data-access/auth.services';
import { InventoryApi } from '@core/api/inventory.api';
import { computeMarginMetrics } from '@core/models/inventory.model';
import { LoggerService } from '@core/services/logger.service';
import { PosOfflineCacheService } from '@core/services/pos-offline-cache.service';
import { ToastService } from '@core/services/toast.service';
import { InventoryService } from './inventory.service';

describe('Entregable B2 (F4-UI): InventoryService y computeMarginMetrics', () => {
  let service: InventoryService;
  let apiSpy: jasmine.SpyObj<InventoryApi>;
  let authMock: { isAdminOrManager: jasmine.Spy };
  let cacheMock: jasmine.SpyObj<PosOfflineCacheService>;

  beforeEach(() => {
    apiSpy = jasmine.createSpyObj<InventoryApi>('InventoryApi', [
      'getCategories',
      'getSuppliers',
      'getInsumos',
      'getSubproductos',
      'getRecetas',
      'getCompras',
      'getKardex',
      'getConteos',
      'getInsumosParaMerma',
      'saveInsumo',
      'saveSupplier',
      'saveSubproducto',
      'saveReceta',
      'createDraftCompra',
      'confirmCompra',
      'registerKitchenWaste',
      'createOpenConteo',
      'closeConteo',
    ]);

    apiSpy.getCategories.and.resolveTo({ data: [{ id: 1, sucursal_id: 1, nombre: 'Proteínas', orden: 1 }], error: null } as any);
    apiSpy.getSuppliers.and.resolveTo({ data: [{ id: 10, sucursal_id: 1, nombre: 'Carnicería Norte', activo: true, dias_credito: 0 }], error: null } as any);
    apiSpy.getInsumos.and.resolveTo({
      data: [
        {
          id: 5,
          sucursal_id: 1,
          categoria_id: 1,
          proveedor_preferido_id: 10,
          nombre: 'Ribeye Choice',
          sku: 'RIB-1',
          unidad_medida: 'g',
          stock_actual: 200,
          stock_minimo: 500,
          stock_optimo: 2000,
          costo_promedio_ponderado: 0.45,
          ultimo_costo_compra: 0.45,
          merma_estandar_pct: 15,
          estado_stock: 'bajo_minimo',
          activo: true,
        },
      ],
      error: null,
    } as any);
    apiSpy.getSubproductos.and.resolveTo({ data: [], error: null } as any);
    apiSpy.getRecetas.and.resolveTo({ data: [], error: null } as any);
    apiSpy.getCompras.and.resolveTo({ data: [], error: null } as any);
    apiSpy.getKardex.and.resolveTo({ data: [], error: null } as any);
    apiSpy.getConteos.and.resolveTo({ data: [], error: null } as any);
    apiSpy.getInsumosParaMerma.and.resolveTo({
      data: {
        status: 'success',
        insumos: [
          {
            id: 5,
            nombre: 'Ribeye Choice',
            unidad_medida: 'g',
            stock_actual: 200,
            stock_minimo: 500,
            estado_stock: 'bajo_minimo',
            merma_estandar_pct: 15,
          },
        ],
      },
      error: null,
    });

    authMock = {
      isAdminOrManager: jasmine.createSpy('isAdminOrManager').and.returnValue(true),
    };

    cacheMock = jasmine.createSpyObj<PosOfflineCacheService>('PosOfflineCacheService', [
      'getSnapshot',
      'saveSnapshot',
    ]);
    cacheMock.getSnapshot.and.resolveTo(null);
    cacheMock.saveSnapshot.and.resolveTo();

    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        InventoryService,
        { provide: InventoryApi, useValue: apiSpy },
        { provide: AuthService, useValue: authMock },
        { provide: PosOfflineCacheService, useValue: cacheMock },
        { provide: LoggerService, useValue: jasmine.createSpyObj<LoggerService>('LoggerService', ['info', 'warn', 'error']) },
        { provide: ToastService, useValue: jasmine.createSpyObj<ToastService>('ToastService', ['show']) },
      ],
    });

    service = TestBed.inject(InventoryService);
  });

  it('calcula utilidad y margen bruto con clasificación healthy/warn/low/none en computeMarginMetrics', () => {
    const healthy = computeMarginMetrics(200, 0, 60);
    expect(healthy.utilidad).toBe(140);
    expect(healthy.margenPct).toBe(70);
    expect(healthy.status).toBe('healthy');

    const warn = computeMarginMetrics(100, 10, 45);
    expect(warn.precioNeto).toBe(90);
    expect(warn.margenPct).toBe(50);
    expect(warn.status).toBe('warn');

    const low = computeMarginMetrics(100, 0, 80);
    expect(low.margenPct).toBe(20);
    expect(low.status).toBe('low');

    const none = computeMarginMetrics(0, 0, 10);
    expect(none.margenPct).toBeNull();
    expect(none.status).toBe('none');
  });

  it('carga dashboard completo para admin/gerente y persiste snapshot offline', async () => {
    await service.loadDashboard();

    expect(service.schemaPending()).toBeFalse();
    expect(service.insumos().length).toBe(1);
    expect(service.lowStockCount()).toBe(1);
    expect(cacheMock.saveSnapshot).toHaveBeenCalledWith(
      'inventory:snapshot:v1',
      jasmine.objectContaining({
        insumos: jasmine.any(Array),
        suppliers: jasmine.any(Array),
      })
    );
  });

  it('rol no gerencial (cocinero) consulta únicamente obtener_insumos_merma_v1 sin consultar tablas administrativas', async () => {
    authMock.isAdminOrManager.and.returnValue(false);

    await service.loadDashboard();

    expect(apiSpy.getInsumosParaMerma).toHaveBeenCalled();
    expect(apiSpy.getInsumos).not.toHaveBeenCalled();
    expect(apiSpy.getCompras).not.toHaveBeenCalled();
    expect(apiSpy.getKardex).not.toHaveBeenCalled();
    expect(service.wasteInsumos().length).toBe(1);
  });

  it('activa schemaPending = true sin error fatal cuando la BD remota aún no tiene tablas F4 (PGRST205)', async () => {
    apiSpy.getInsumos.and.resolveTo({
      data: null,
      error: { code: 'PGRST205', message: 'Could not find the table public.insumos' },
    } as any);

    await service.loadDashboard();

    expect(service.schemaPending()).toBeTrue();
    expect(service.error()).toBeNull();
  });

  it('restaura snapshot offline en modo lectura y bloquea escrituras cuando navigator.onLine es false', async () => {
    const onLineDescriptor = Object.getOwnPropertyDescriptor(Navigator.prototype, 'onLine');
    spyOnProperty(window.navigator, 'onLine', 'get').and.returnValue(false);

    cacheMock.getSnapshot.and.resolveTo({
      key: 'inventory:snapshot:v1',
      updatedAt: Date.now(),
      data: {
        categories: [],
        suppliers: [],
        insumos: [
          {
            id: 99,
            sucursal_id: 1,
            categoria_id: null,
            proveedor_preferido_id: null,
            nombre: 'Carbón Mezquite',
            sku: null,
            unidad_medida: 'kg',
            stock_actual: 40,
            stock_minimo: 10,
            stock_optimo: null,
            costo_promedio_ponderado: 25,
            ultimo_costo_compra: 25,
            merma_estandar_pct: 0,
            estado_stock: 'disponible',
            activo: true,
          },
        ],
        subproductos: [],
        recetas: [],
        compras: [],
        kardex: [],
        conteos: [],
        wasteInsumos: [],
      },
    });

    await service.loadDashboard();

    expect(service.usingOfflineSnapshot()).toBeTrue();
    expect(service.insumos()[0].nombre).toBe('Carbón Mezquite');

    const writeRes = await service.registerWaste(99, 1, 'Prueba offline');
    expect(writeRes.success).toBeFalse();
    expect(writeRes.error).toContain('solo lectura offline');
    expect(apiSpy.registerKitchenWaste).not.toHaveBeenCalled();

    if (onLineDescriptor) {
      expect(onLineDescriptor.configurable).toBeTrue();
    }
  });
});
