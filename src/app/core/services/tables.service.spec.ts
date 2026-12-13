import { TestBed } from '@angular/core/testing';
import { PLATFORM_ID, provideZonelessChangeDetection } from '@angular/core';
import { TABLES_REALTIME_DEBOUNCE_MS, TablesService } from './tables.service';
import { TablesApi } from '@core/api/tables.api';
import { LoggerService } from '@core/services/logger.service';
import { SupabaseService } from '@shared/data-access/supabase.service';

describe('TablesService (zonas, cuentas activas y Realtime con debounce)', () => {
  let apiSpy: jasmine.SpyObj<TablesApi>;
  let loggerSpy: jasmine.SpyObj<LoggerService>;

  const sampleZones = [
    { id: 1, sucursal_id: 1, nombre: 'Salón Principal', descripcion: null, orden_visual: 1, activa: true },
    { id: 2, sucursal_id: 1, nombre: 'Terraza', descripcion: null, orden_visual: 2, activa: true },
  ];

  const sampleTables = [
    {
      id: 1,
      sucursal_id: 1,
      zona_id: 1,
      numero: 'M1',
      nombre: 'Mesa 1',
      capacidad: 4,
      estado: 'ocupada',
      orden_actual_id: 501,
      unida_a_mesa_id: null,
      activa: true,
    },
    {
      id: 2,
      sucursal_id: 1,
      zona_id: 2,
      numero: 'T1',
      nombre: 'Terraza 1',
      capacidad: 4,
      estado: 'disponible',
      orden_actual_id: null,
      unida_a_mesa_id: null,
      activa: true,
    },
  ];

  const sampleActiveOrders = [
    {
      id: 501,
      numero_orden: 12,
      mesa_id: 1,
      numero_mesa: 'M1',
      numero_comensales: 3,
      estado_pedido: 'confirmado',
      estado_pago: 'pagado',
      total: 320,
      total_pagado: 320,
      fecha_creacion: '2026-12-10T18:00:00Z',
      nota_general: 'Sin picante',
      clientes: { nombre: 'Ana López' },
    },
    {
      id: 502,
      numero_orden: 13,
      mesa_id: 1,
      numero_mesa: 'M1',
      numero_comensales: 2,
      estado_pedido: 'confirmado',
      estado_pago: 'pendiente',
      total: 180,
      total_pagado: 0,
      fecha_creacion: '2026-12-10T18:10:00Z',
      nota_general: null,
      clientes: null,
    },
  ];

  beforeEach(() => {
    apiSpy = jasmine.createSpyObj<TablesApi>('TablesApi', [
      'getZones',
      'getTables',
      'getActiveTableOrders',
      'setManualState',
      'manageTableAdmin',
      'createZone',
      'updateZone',
      'getTablesQrAdmin',
      'rotateTableQrToken',
      'getOperationalConfig',
      'updateOperationalConfig',
      'createTablesRealtimeChannel',
      'removeRealtimeChannel',
    ]);
    loggerSpy = jasmine.createSpyObj<LoggerService>('LoggerService', ['info', 'warn', 'error']);

    apiSpy.getZones.and.resolveTo({ data: sampleZones, error: null } as any);
    apiSpy.getTables.and.resolveTo({ data: sampleTables, error: null } as any);
    apiSpy.getActiveTableOrders.and.resolveTo({ data: sampleActiveOrders, error: null } as any);
    apiSpy.setManualState.and.resolveTo({ data: { status: 'success', mesa_id: 2, estado: 'limpieza' }, error: null } as any);
    apiSpy.manageTableAdmin.and.resolveTo({ data: { status: 'success', mesa: sampleTables[1] }, error: null } as any);
    apiSpy.createZone.and.resolveTo({ data: sampleZones[0], error: null } as any);
    apiSpy.updateZone.and.resolveTo({ data: sampleZones[0], error: null } as any);
    apiSpy.getTablesQrAdmin.and.resolveTo({
      data: {
        status: 'success',
        mesas: [
          {
            id: 1,
            zona_id: 1,
            zona_nombre: 'Salón Principal',
            numero: 'M1',
            nombre: 'Mesa 1',
            capacidad: 4,
            estado: 'disponible',
            activa: true,
            token_qr: 'token-inicial-1234567890abcdef12345678',
            qr_generado_en: '2026-12-10T10:00:00Z',
          },
        ],
      },
      error: null,
    } as any);
    apiSpy.rotateTableQrToken.and.resolveTo({
      data: {
        status: 'success',
        mesa_id: 1,
        numero: 'M1',
        token_qr: 'token-rotado-abcdef1234567890abcdef12',
        qr_generado_en: '2026-12-13T12:00:00Z',
      },
      error: null,
    } as any);
    apiSpy.getOperationalConfig.and.resolveTo({
      data: {
        sucursal_id: 1,
        pedidos_web_activos: true,
        pedidos_qr_activos: true,
        mensaje_cierre_qr: null,
      },
      error: null,
    } as any);
    apiSpy.updateOperationalConfig.and.resolveTo({
      data: {
        status: 'success',
        configuracion: {
          sucursal_id: 1,
          pedidos_web_activos: true,
          pedidos_qr_activos: false,
          mensaje_cierre_qr: 'Pausa temporal en salón',
        },
      },
      error: null,
    } as any);
  });

  it('TablesApi.getTables excluye token_qr de la proyección y suscribe Realtime solo a public.mesas', () => {
    const order2Spy = jasmine.createSpy('order2').and.resolveTo({ data: [], error: null });
    const order1Spy = jasmine.createSpy('order1').and.returnValue({ order: order2Spy });
    const eq2Spy = jasmine.createSpy('eq2').and.returnValue({ order: order1Spy });
    const eq1Spy = jasmine.createSpy('eq1').and.returnValue({ eq: eq2Spy });
    const selectSpy = jasmine.createSpy('select').and.returnValue({ eq: eq1Spy });
    const fromSpy = jasmine.createSpy('from').and.returnValue({ select: selectSpy });

    const subscribeSpy = jasmine.createSpy('subscribe').and.returnValue({ id: 'ch-mesas' });
    const onSpy = jasmine.createSpy('on').and.returnValue({ subscribe: subscribeSpy });
    const channelSpy = jasmine.createSpy('channel').and.returnValue({ on: onSpy });

    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        TablesApi,
        { provide: SupabaseService, useValue: { client: { from: fromSpy, channel: channelSpy } } },
      ],
    });

    const api = TestBed.inject(TablesApi);
    api.getTables();

    expect(fromSpy).toHaveBeenCalledWith('mesas');
    const selectedCols = selectSpy.calls.mostRecent().args[0] as string;
    expect(selectedCols).not.toContain('token_qr');

    api.createTablesRealtimeChannel(() => {});
    expect(channelSpy).toHaveBeenCalledWith('tables-mesas-realtime');
    expect(onSpy).toHaveBeenCalledOnceWith(
      'postgres_changes',
      jasmine.objectContaining({ event: '*', schema: 'public', table: 'mesas' }),
      jasmine.any(Function)
    );
  });

  it('agrupa cuentas activas por mesa, calcula total e identifica "pagada_falta_entregar"', async () => {
    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        TablesService,
        { provide: TablesApi, useValue: apiSpy },
        { provide: LoggerService, useValue: loggerSpy },
        { provide: PLATFORM_ID, useValue: 'browser' },
      ],
    });

    const service = TestBed.inject(TablesService);
    await service.loadBoard();

    const m1 = service.tablesWithOrders().find((m) => m.id === 1)!;
    expect(m1.zona_nombre).toBe('Salón Principal');
    expect(m1.cuentas_activas.length).toBe(2);
    expect(m1.total_acumulado).toBe(500);
    expect(m1.tiene_pagada_sin_entregar).toBeTrue();
    expect(m1.cuentas_activas[0].pagada_falta_entregar).toBeTrue();
    expect(m1.cuentas_activas[1].pagada_falta_entregar).toBeFalse();

    service.selectedZoneId.set(2);
    expect(service.filteredTables().map((m) => m.numero)).toEqual(['T1']);
    service.selectedZoneId.set(null);
    service.selectedStatusFilter.set('ocupada');
    expect(service.filteredTables().map((m) => m.numero)).toEqual(['M1']);
  });

  it('aplica debounce de ~300 ms en eventos Realtime de mesas antes de refetchear cuentas activas', async () => {
    let realtimeHandler: (() => void) | null = null;
    apiSpy.createTablesRealtimeChannel.and.callFake((cb: () => void) => {
      realtimeHandler = cb;
      return { id: 'rt-1' } as any;
    });

    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        TablesService,
        { provide: TablesApi, useValue: apiSpy },
        { provide: LoggerService, useValue: loggerSpy },
        { provide: PLATFORM_ID, useValue: 'browser' },
      ],
    });

    const service = TestBed.inject(TablesService);
    service.subscribeRealtime();
    expect(realtimeHandler).not.toBeNull();

    realtimeHandler!();
    realtimeHandler!();
    realtimeHandler!();

    expect(apiSpy.getTables).not.toHaveBeenCalled();
    expect(apiSpy.getActiveTableOrders).not.toHaveBeenCalled();

    await new Promise((r) => setTimeout(r, TABLES_REALTIME_DEBOUNCE_MS + 60));

    expect(apiSpy.getTables).toHaveBeenCalledTimes(1);
    expect(apiSpy.getActiveTableOrders).toHaveBeenCalledTimes(1);

    service.unsubscribeRealtime();
    expect(apiSpy.removeRealtimeChannel).toHaveBeenCalledWith({ id: 'rt-1' });
  });

  it('en SSR (server) omite suscripción Realtime de forma segura', () => {
    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        TablesService,
        { provide: TablesApi, useValue: apiSpy },
        { provide: LoggerService, useValue: loggerSpy },
        { provide: PLATFORM_ID, useValue: 'server' },
      ],
    });

    const service = TestBed.inject(TablesService);
    service.subscribeRealtime();
    service.scheduleRealtimeRefetch();

    expect(apiSpy.createTablesRealtimeChannel).not.toHaveBeenCalled();
  });

  it('changeManualState retorna error de RPC y refresca cuando tiene éxito', async () => {
    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        TablesService,
        { provide: TablesApi, useValue: apiSpy },
        { provide: LoggerService, useValue: loggerSpy },
        { provide: PLATFORM_ID, useValue: 'browser' },
      ],
    });

    const service = TestBed.inject(TablesService);

    apiSpy.setManualState.and.resolveTo({
      data: null,
      error: new Error('La mesa aún tiene cuentas activas.'),
    } as any);
    const fail = await service.changeManualState(1, 'disponible');
    expect(fail.success).toBeFalse();
    expect(fail.error).toContain('cuentas activas');

    apiSpy.setManualState.and.resolveTo({ data: { status: 'success' }, error: null } as any);
    const ok = await service.changeManualState(2, 'limpieza');
    expect(ok.success).toBeTrue();
    expect(apiSpy.getTables).toHaveBeenCalledTimes(1);
  });

  it('restaura tablero de mesas desde caché offline ante fallo de red y bloquea mutaciones admin offline', async () => {
    const cacheMock = {
      saveSnapshot: jasmine.createSpy('saveSnapshot').and.resolveTo(),
      getSnapshot: jasmine.createSpy('getSnapshot').and.resolveTo({
        key: 'tables:board:v1',
        updatedAt: Date.now(),
        data: {
          zones: sampleZones,
          tables: sampleTables,
          activeOrders: [
            {
              id: 501,
              numero_orden: 12,
              mesa_id: 1,
              numero_mesa: 'M1',
              numero_comensales: 3,
              estado_pedido: 'confirmado',
              estado_pago: 'pagado',
              total: 320,
              total_pagado: 320,
              fecha_creacion: '2026-12-10T18:00:00Z',
              nota_general: null,
              cliente_nombre: 'Ana López',
              pagada_falta_entregar: true,
            },
          ],
        },
      }),
    };

    apiSpy.getTables.and.rejectWith(new TypeError('Failed to fetch'));

    const { PosOfflineCacheService } = await import('@core/services/pos-offline-cache.service');
    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        TablesService,
        { provide: TablesApi, useValue: apiSpy },
        { provide: LoggerService, useValue: loggerSpy },
        { provide: PosOfflineCacheService, useValue: cacheMock },
        { provide: PLATFORM_ID, useValue: 'browser' },
      ],
    });

    const service = TestBed.inject(TablesService);
    await service.loadBoard();

    expect(service.error()).toBeNull();
    expect(service.offlineNotice()).toContain('Modo sin conexión');
    expect(service.tables().length).toBe(2);

    const onLineSpy = spyOnProperty(navigator, 'onLine', 'get').and.returnValue(false);
    const offlineMutation = await service.saveTableAdmin('crear', null, {
      zona_id: 1,
      numero: 'M9',
      capacidad: 4,
    });
    expect(offlineMutation.success).toBeFalse();
    expect(offlineMutation.error).toContain('Sin conexión');
    expect(apiSpy.manageTableAdmin).not.toHaveBeenCalled();

    onLineSpy.and.returnValue(true);
    const onlineCreate = await service.saveTableAdmin('crear', null, {
      zona_id: 1,
      numero: 'M9',
      capacidad: 4,
    });
    expect(apiSpy.manageTableAdmin).toHaveBeenCalledWith('crear', null, {
      zona_id: 1,
      numero: 'M9',
      capacidad: 4,
    });
    expect(onlineCreate.success).toBeTrue();

    await service.saveZoneAdmin(null, { nombre: 'Jardín', orden_visual: 3, activa: true });
    expect(apiSpy.createZone).toHaveBeenCalled();

    await service.saveZoneAdmin(2, { nombre: 'Terraza VIP', activa: true });
    expect(apiSpy.updateZone).toHaveBeenCalledWith(2, { nombre: 'Terraza VIP', activa: true });
  });

  it('carga QRs de mesas, rota token actualizando señal local, administra config operativa y bloquea offline', async () => {
    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        TablesService,
        { provide: TablesApi, useValue: apiSpy },
        { provide: LoggerService, useValue: loggerSpy },
        { provide: PLATFORM_ID, useValue: 'browser' },
      ],
    });

    const service = TestBed.inject(TablesService);
    const qrRes = await service.loadQrTables();
    expect(qrRes.success).toBeTrue();
    expect(service.qrTables().length).toBe(1);
    expect(service.qrTables()[0].token_qr).toContain('token-inicial');

    const cfgRes = await service.loadOperationalConfig();
    expect(cfgRes.success).toBeTrue();
    expect(service.operationalConfig()?.pedidos_qr_activos).toBeTrue();

    const rotRes = await service.rotateQrToken(1);
    expect(rotRes.success).toBeTrue();
    expect(service.qrTables()[0].token_qr).toContain('token-rotado');

    const updCfgRes = await service.updateOperationalConfig({
      pedidos_qr_activos: false,
      mensaje_cierre_qr: 'Pausa temporal en salón',
    });
    expect(updCfgRes.success).toBeTrue();
    expect(service.operationalConfig()?.pedidos_qr_activos).toBeFalse();

    const onLineSpy = spyOnProperty(navigator, 'onLine', 'get').and.returnValue(false);
    const offlineRotate = await service.rotateQrToken(1);
    expect(offlineRotate.success).toBeFalse();
    expect(offlineRotate.error).toContain('Sin conexión');
    expect(apiSpy.rotateTableQrToken).toHaveBeenCalledTimes(1);

    const offlineCfg = await service.updateOperationalConfig({ pedidos_qr_activos: true });
    expect(offlineCfg.success).toBeFalse();
    expect(apiSpy.updateOperationalConfig).toHaveBeenCalledTimes(1);
    onLineSpy.and.returnValue(true);
  });
});
