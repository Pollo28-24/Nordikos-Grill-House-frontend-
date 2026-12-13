import { PLATFORM_ID, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { KDS_REALTIME_DEBOUNCE_MS, KdsService } from './kds.service';
import { KdsApi } from '@core/api/kds.api';
import { LoggerService } from './logger.service';
import { ToastService } from './toast.service';
import { SupabaseService } from '@shared/data-access/supabase.service';
import { KdsQueueItem, KdsSenalRow } from '@core/models/kds.model';

describe('Entregable A4 (UI-4): KdsApi y KdsService (Opción 1 Pura)', () => {
  const sampleStations = [
    { id: 1, sucursal_id: 1, codigo: 'parrilla', nombre: 'Parrilla y Carbón', color_hex: '#EA580C', imprime_comanda: true, orden_visual: 1, activa: true },
    { id: 2, sucursal_id: 1, codigo: 'barra', nombre: 'Barra y Bebidas', color_hex: '#0284C7', imprime_comanda: true, orden_visual: 3, activa: true },
  ];

  const makeItem = (overrides: Partial<KdsQueueItem> = {}): KdsQueueItem => ({
    item_id: 10,
    order_id: 500,
    numero_orden: 12,
    tipo_servicio_id: 1,
    tipo_servicio_nombre: 'En mesa',
    mesa_id: 1,
    mesa_numero: 'M1',
    mesa_nombre: 'Mesa 1',
    zona_nombre: 'Salón Principal',
    numero_mesa: 'M1',
    nota_general: null,
    fecha_creacion: new Date(Date.now() - 12 * 60000).toISOString(),
    ronda: 1,
    adicional: false,
    producto_id: 101,
    nombre_producto: 'Hamburguesa Nórdica',
    cantidad: 2,
    nota: 'Término medio',
    estacion_cocina_id: 1,
    estacion_codigo: 'parrilla',
    estacion_nombre: 'Parrilla y Carbón',
    estacion_color: '#EA580C',
    estado_cocina: 'pendiente',
    iniciado_en: null,
    listo_en: null,
    servido_en: null,
    tiempo_preparacion_min: 10,
    modificadores: [{ nombre: 'Tocino Extra', cantidad: 1 }],
    ...overrides,
  });

  it('KdsApi usa exclusivamente estaciones_cocina, RPCs KDS y kds_senales (cero consultas a orders/order_items)', async () => {
    const rpcSpy = jasmine.createSpy('rpc').and.resolveTo({
      data: { status: 'success', items: [] },
      error: null,
    });
    const fromSpy = jasmine.createSpy('from').and.callFake((table: string) => {
      if (table === 'orders' || table === 'order_items') {
        throw new Error(`Prohibido consultar ${table} desde KDS`);
      }
      return {
        select: () => ({
          eq: () => ({
            eq: () => ({
              order: () => ({
                order: () => Promise.resolve({ data: sampleStations, error: null }),
              }),
            }),
          }),
        }),
      };
    });
    const subscribeSpy = jasmine.createSpy('subscribe').and.returnValue({ id: 'ch-kds' });
    const onSpy = jasmine.createSpy('on').and.returnValue({ subscribe: subscribeSpy });
    const channelSpy = jasmine.createSpy('channel').and.returnValue({ on: onSpy });

    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        KdsApi,
        {
          provide: SupabaseService,
          useValue: { client: { rpc: rpcSpy, from: fromSpy, channel: channelSpy } },
        },
      ],
    });

    const api = TestBed.inject(KdsApi);
    await api.getStations();
    expect(fromSpy).toHaveBeenCalledWith('estaciones_cocina');

    await api.getQueue('parrilla', false);
    expect(rpcSpy).toHaveBeenCalledWith('obtener_cola_kds_v1', {
      p_estacion_codigo: 'parrilla',
      p_incluir_servidos: false,
    });

    await api.advanceItemStatus(10, 'en_preparacion');
    expect(rpcSpy).toHaveBeenCalledWith('kds_avanzar_estado_item_v1', {
      p_order_item_id: 10,
      p_nuevo_estado: 'en_preparacion',
      p_motivo: null,
    });

    api.createKdsSignalsChannel(() => {});
    expect(onSpy).toHaveBeenCalledWith(
      'postgres_changes',
      jasmine.objectContaining({ event: '*', schema: 'public', table: 'kds_senales' }),
      jasmine.any(Function)
    );
  });

  it('KdsService agrupa por (order_id, ronda, estacion), calcula SLA, ejecuta RPCs y refetchea ante señal Realtime', async () => {
    let realtimeCb: ((row: Partial<KdsSenalRow>) => void) | null = null;
    const apiSpy = jasmine.createSpyObj<KdsApi>('KdsApi', [
      'getStations',
      'getQueue',
      'advanceItemStatus',
      'advanceRoundStation',
      'createKdsSignalsChannel',
      'removeChannel',
    ]);
    apiSpy.getStations.and.resolveTo({ data: sampleStations, error: null } as any);
    apiSpy.getQueue.and.resolveTo({
      data: {
        status: 'success',
        items: [
          makeItem({ item_id: 10, order_id: 500, ronda: 1, estacion_codigo: 'parrilla', tiempo_preparacion_min: 10 }),
          makeItem({ item_id: 11, order_id: 500, ronda: 1, estacion_codigo: 'barra', estacion_nombre: 'Barra y Bebidas', tiempo_preparacion_min: 4 }),
          makeItem({ item_id: 12, order_id: 500, ronda: 2, adicional: true, estacion_codigo: 'parrilla', tiempo_preparacion_min: 5 }),
        ],
      },
      error: null,
    } as any);
    apiSpy.advanceItemStatus.and.resolveTo({
      data: { status: 'success', order_item_id: 10, order_id: 500, estado_cocina: 'en_preparacion', orden_completa_lista: false },
      error: null,
    } as any);
    apiSpy.advanceRoundStation.and.resolveTo({
      data: { status: 'success', order_id: 500, updated_count: 1, orden_completa_lista: true },
      error: null,
    } as any);
    apiSpy.createKdsSignalsChannel.and.callFake((cb: (row: Partial<KdsSenalRow>) => void) => {
      realtimeCb = cb;
      return { id: 'rt-kds' } as any;
    });

    const toastSpy = jasmine.createSpyObj<ToastService>('ToastService', ['show']);

    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        KdsService,
        { provide: KdsApi, useValue: apiSpy },
        { provide: LoggerService, useValue: jasmine.createSpyObj('LoggerService', ['info', 'warn', 'error']) },
        { provide: ToastService, useValue: toastSpy },
        { provide: PLATFORM_ID, useValue: 'browser' },
      ],
    });

    const service = TestBed.inject(KdsService);
    await service.loadBoard();

    const cards = service.groupedCards();
    expect(cards.length).toBe(3);
    expect(cards[0].mesa_etiqueta).toBe('Mesa M1 · Salón Principal');
    expect(cards[0].slaStatus).toBe('warning'); // 12 min >= 10 min SLA
    expect(cards[2].adicional).toBeTrue();
    expect(cards[2].slaStatus).toBe('urgent'); // 12 min > ceil(5 * 1.4) = 7 min

    await service.advanceItem(cards[0].items[0], 'en_preparacion');
    expect(apiSpy.advanceItemStatus).toHaveBeenCalledWith(10, 'en_preparacion', null);

    await service.advanceCard(cards[2], 'listo');
    expect(apiSpy.advanceRoundStation).toHaveBeenCalledWith(500, 2, 'parrilla', 'listo', null);

    const callsBeforeRt = apiSpy.getQueue.calls.count();
    service.subscribeRealtime();
    realtimeCb!({ order_id: 500, tipo_evento: 'nueva_ronda' });
    await new Promise((r) => setTimeout(r, KDS_REALTIME_DEBOUNCE_MS + 60));
    expect(apiSpy.getQueue.calls.count()).toBe(callsBeforeRt + 1);

    // Notificación a meseros cuando todos los ítems activos están en 'listo'
    apiSpy.getQueue.and.resolveTo({
      data: {
        status: 'success',
        items: [makeItem({ item_id: 10, order_id: 500, numero_orden: 12, estado_cocina: 'listo' })],
      },
      error: null,
    } as any);
    await service.checkAndNotifyReadyOrders();
    expect(toastSpy.show).toHaveBeenCalledWith('Orden #12 lista en cocina para servir', 'success', 5000);
  });
});
