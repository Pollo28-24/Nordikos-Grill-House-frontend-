import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { SupabaseService } from '@shared/data-access/supabase.service';
import { AuthService } from '@auth/data-access/auth.services';
import { LoggerService } from '@core/services/logger.service';
import { ToastService } from '@core/services/toast.service';
import { KdsApi } from '@core/api/kds.api';
import { SupabaseOrderRepository } from '../infrastructure/repositories/supabase-order.repository';
import { TicketService } from './ticket.service';
import { TicketQueueService } from './ticket-queue.service';
import { PrintableOrder } from '../domain/models/printable-order.model';
import { QueuedTicketRow } from '../models/print-station.model';

describe('Entregable A5 (UI-5): TicketQueueService', () => {
  let service: TicketQueueService;
  let rpcSpy: jasmine.Spy;
  let ticketServiceSpy: jasmine.SpyObj<TicketService>;
  let orderRepoSpy: jasmine.SpyObj<SupabaseOrderRepository>;
  let kdsApiSpy: jasmine.SpyObj<KdsApi>;
  let authServiceMock: {
    isAdminOrManager: jasmine.Spy;
    isPosStaff: jasmine.Spy;
  };

  let mockProfiles: any[];
  let mockTickets: any[];
  let mockPendingCount: number;
  let updatePayloads: any[];
  let capturedTicketSelectCols: string[];

  const samplePrintableOrder: PrintableOrder = {
    id: 101,
    numeroOrden: 55,
    numeroMesa: 'M3',
    fechaCreacion: '2026-12-13T12:00:00Z',
    estadoPedido: 'pendiente',
    estadoPago: 'pendiente',
    total: 320,
    propina: 0,
    tipoServicio: 'En mesa',
    items: [
      {
        id: 501,
        orderId: 101,
        nombreProducto: 'Ribeye 400g',
        cantidad: 1,
        precioUnitario: 320,
        total: 320,
        modificadores: [],
      },
    ],
  };

  beforeEach(() => {
    mockProfiles = [
      {
        id: 1,
        sucursal_id: 1,
        nombre_dispositivo: 'Parrilla Web',
        transporte: 'web',
        estacion_cocina_id: 1,
        tipos_ticket: ['ticket_cocina'],
        ancho_papel_mm: 80,
        auto_imprimir: false,
        copias: 1,
        activo: true,
        estaciones_cocina: { id: 1, codigo: 'parrilla', nombre: 'Parrilla', color_hex: '#EA580C' },
      },
    ];
    mockTickets = [];
    mockPendingCount = 0;
    updatePayloads = [];
    capturedTicketSelectCols = [];

    rpcSpy = jasmine.createSpy('rpc').and.resolveTo({ data: { status: 'success', tickets: [] }, error: null });

    const fromSpy = jasmine.createSpy('from').and.callFake((table: string) => {
      if (table === 'configuracion_impresion') {
        return {
          select: () => ({
            order: () => Promise.resolve({ data: mockProfiles, error: null }),
          }),
          insert: (payload: any) => ({
            select: () => ({
              single: () => {
                const newRow = { id: 2, ...payload };
                mockProfiles = [...mockProfiles, newRow];
                return Promise.resolve({ data: { id: 2 }, error: null });
              },
            }),
          }),
          update: (payload: any) => ({
            eq: (_col: string, id: number) => ({
              select: () => ({
                single: () => {
                  mockProfiles = mockProfiles.map((p) => (p.id === id ? { ...p, ...payload } : p));
                  return Promise.resolve({ data: { id }, error: null });
                },
              }),
            }),
          }),
          delete: () => ({
            eq: () => Promise.resolve({ error: null }),
          }),
        };
      }

      if (table === 'tickets') {
        return {
          select: (cols: string, opts?: { count?: string; head?: boolean }) => {
            if (!opts?.head) {
              capturedTicketSelectCols.push(cols);
            }
            if (opts?.head) {
              return {
                in: () => Promise.resolve({ count: mockPendingCount, error: null }),
              };
            }
            return {
              neq: () => ({
                order: () => ({
                  limit: () => Promise.resolve({ data: mockTickets, error: null }),
                }),
              }),
              eq: () => ({
                in: () => ({
                  in: () => Promise.resolve({ data: mockTickets, error: null }),
                }),
              }),
            };
          },
          update: (payload: any) => {
            updatePayloads.push(payload);
            return {
              in: () => {
                mockPendingCount = 0;
                return Promise.resolve({ error: null });
              },
            };
          },
        };
      }

      return {};
    });

    ticketServiceSpy = jasmine.createSpyObj<TicketService>('TicketService', [
      'printPrintableOrder',
      'scanDevices',
    ]);
    ticketServiceSpy.printPrintableOrder.and.resolveTo({
      outcome: 'impreso',
      transportUsed: 'web',
    });

    orderRepoSpy = jasmine.createSpyObj<SupabaseOrderRepository>('SupabaseOrderRepository', ['findById']);
    orderRepoSpy.findById.and.resolveTo(samplePrintableOrder);

    kdsApiSpy = jasmine.createSpyObj<KdsApi>('KdsApi', ['getStations', 'getQueue']);
    kdsApiSpy.getStations.and.resolveTo({
      data: [{ id: 1, sucursal_id: 1, codigo: 'parrilla', nombre: 'Parrilla', color_hex: '#EA580C', imprime_comanda: true, orden_visual: 1, activa: true }],
      error: null,
    } as any);
    kdsApiSpy.getQueue.and.resolveTo({
      data: {
        status: 'success',
        items: [
          {
            item_id: 501,
            order_id: 101,
            numero_orden: 55,
            tipo_servicio_id: 1,
            tipo_servicio_nombre: 'En mesa',
            mesa_id: 3,
            mesa_numero: 'M3',
            mesa_nombre: 'Mesa 3',
            zona_nombre: 'Salón',
            numero_mesa: 'M3',
            nota_general: 'Término medio',
            fecha_creacion: '2026-12-13T12:00:00Z',
            ronda: 2,
            adicional: true,
            producto_id: 10,
            nombre_producto: 'Ribeye 400g',
            cantidad: 1,
            nota: 'Sin sal',
            estacion_cocina_id: 1,
            estacion_codigo: 'parrilla',
            estacion_nombre: 'Parrilla',
            estacion_color: '#EA580C',
            estado_cocina: 'pendiente',
            iniciado_en: null,
            listo_en: null,
            servido_en: null,
            tiempo_preparacion_min: 15,
            modificadores: [{ nombre: 'Chimichurri', cantidad: 1 }],
          },
        ],
      },
      error: null,
    });

    authServiceMock = {
      isAdminOrManager: jasmine.createSpy('isAdminOrManager').and.returnValue(true),
      isPosStaff: jasmine.createSpy('isPosStaff').and.returnValue(true),
    };

    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        TicketQueueService,
        { provide: SupabaseService, useValue: { client: { from: fromSpy, rpc: rpcSpy, removeChannel: jasmine.createSpy('removeChannel') } } },
        { provide: AuthService, useValue: authServiceMock },
        { provide: TicketService, useValue: ticketServiceSpy },
        { provide: SupabaseOrderRepository, useValue: orderRepoSpy },
        { provide: KdsApi, useValue: kdsApiSpy },
        { provide: LoggerService, useValue: jasmine.createSpyObj<LoggerService>('LoggerService', ['info', 'warn', 'error']) },
        { provide: ToastService, useValue: jasmine.createSpyObj<ToastService>('ToastService', ['show']) },
      ],
    });

    service = TestBed.inject(TicketQueueService);
  });

  it('bloquea activar auto_imprimir mientras existan tickets pendientes históricos (§6.3)', async () => {
    mockPendingCount = 4;
    await service.loadProfiles();

    const res = await service.saveProfile({
      nombre_dispositivo: 'Impresora Barra',
      transporte: 'web',
      estacion_cocina_id: null,
      tipos_ticket: ['ticket_cocina'],
      ancho_papel_mm: 58,
      auto_imprimir: true,
      copias: 1,
      activo: true,
    });

    expect(res.success).toBeFalse();
    expect(res.error).toContain('pendientes históricos');
    expect(service.canEnableAutoPrint()).toBeFalse();
  });

  it('archivePendingTickets archiva pendientes/reclamados y habilita auto_imprimir', async () => {
    mockPendingCount = 3;
    await service.loadQueue();
    expect(service.pendingCount()).toBe(3);

    const res = await service.archivePendingTickets();
    expect(res.success).toBeTrue();
    expect(updatePayloads[0]).toEqual({ estado_impresion: 'archivado_historico' });
    expect(service.pendingCount()).toBe(0);
    expect(service.canEnableAutoPrint()).toBeTrue();
  });

  it('claimAndProcessPending reclama lote y confirmaRawBT con resultado "enviado" y p_ticket_ids como arreglo', async () => {
    mockProfiles[0] = { ...mockProfiles[0], transporte: 'rawbt' };
    await service.loadProfiles();

    const claimedTicket: QueuedTicketRow = {
      id: 901,
      order_id: 101,
      tipo: 'ticket_cocina',
      impreso: false,
      estacion_cocina_id: 1,
      estacion_codigo: 'parrilla',
      estacion_nombre: 'Parrilla',
      ronda: 2,
      estado_impresion: 'reclamado',
      intentos_impresion: 1,
      created_at: '2026-12-13T12:00:00Z',
      payload_resumen: {
        numero_orden: 55,
        adicional: true,
        order_item_ids: [501],
      },
    };

    rpcSpy.and.callFake((fnName: string) => {
      if (fnName === 'reclamar_tickets_impresion_v1') {
        return Promise.resolve({ data: { status: 'success', tickets: [claimedTicket] }, error: null });
      }
      return Promise.resolve({ data: { status: 'success' }, error: null });
    });

    ticketServiceSpy.printPrintableOrder.and.resolveTo({
      outcome: 'enviado',
      transportUsed: 'rawbt',
    });

    await service.claimAndProcessPending();

    expect(rpcSpy).toHaveBeenCalledWith('reclamar_tickets_impresion_v1', {
      p_estacion_codigo: 'parrilla',
      p_tipos: ['ticket_cocina'],
      p_limit: 10,
      p_lease_seconds: 120,
    });
    expect(orderRepoSpy.findById).toHaveBeenCalledWith(101, { itemIds: [501] });
    expect(ticketServiceSpy.printPrintableOrder).toHaveBeenCalledWith(samplePrintableOrder, {
      type: 'kitchen',
      transport: 'rawbt',
      paperWidthMm: 80,
      copies: 1,
      stationTitle: '*** PARRILLA ***',
      roundLabel: 'ADICIONAL · RONDA 2',
    });
    expect(rpcSpy).toHaveBeenCalledWith('confirmar_ticket_impreso_v1', {
      p_ticket_ids: [901],
      p_transporte: 'rawbt',
      p_resultado: 'enviado',
    });
  });

  it('reporta error mediante reportar_error_impresion_v1 cuando falla el hardware de impresión', async () => {
    await service.loadProfiles();

    const claimedTicket: QueuedTicketRow = {
      id: 902,
      order_id: 101,
      tipo: 'ticket_cocina',
      impreso: false,
      estacion_cocina_id: 1,
      estacion_codigo: 'parrilla',
      estacion_nombre: 'Parrilla',
      ronda: 1,
      estado_impresion: 'reclamado',
      intentos_impresion: 1,
      created_at: '2026-12-13T12:00:00Z',
      payload_resumen: { numero_orden: 55, order_item_ids: [501] },
    };

    rpcSpy.and.callFake((fnName: string) => {
      if (fnName === 'reclamar_tickets_impresion_v1') {
        return Promise.resolve({ data: { status: 'success', tickets: [claimedTicket] }, error: null });
      }
      return Promise.resolve({ data: { status: 'success' }, error: null });
    });

    ticketServiceSpy.printPrintableOrder.and.rejectWith(new Error('Bluetooth desconectado'));

    await service.claimAndProcessPending();

    expect(rpcSpy).toHaveBeenCalledWith('reportar_error_impresion_v1', {
      p_ticket_id: 902,
      p_error: 'Bluetooth desconectado',
      p_transporte: 'web',
    });
  });

  it('requeueTicket llama reencolar_ticket_impresion_v1 y rol cocinero arma PrintableOrder desde KDS sin tocar orders', async () => {
    await service.requeueTicket(777);
    expect(rpcSpy).toHaveBeenCalledWith('reencolar_ticket_impresion_v1', { p_ticket_id: 777 });

    authServiceMock.isPosStaff.and.returnValue(false);
    await service.loadProfiles();

    const kitchenTicket: QueuedTicketRow = {
      id: 905,
      order_id: 101,
      tipo: 'ticket_cocina',
      impreso: false,
      estacion_cocina_id: 1,
      estacion_codigo: 'parrilla',
      estacion_nombre: 'Parrilla',
      ronda: 2,
      estado_impresion: 'pendiente',
      intentos_impresion: 0,
      created_at: '2026-12-13T12:00:00Z',
      payload_resumen: {
        numero_orden: 55,
        adicional: true,
        order_item_ids: [501],
        estacion_codigo: 'parrilla',
        estacion_nombre: 'Parrilla',
      },
    };

    const res = await service.printSingleTicketNow(kitchenTicket, 'web');

    expect(res.success).toBeTrue();
    expect(orderRepoSpy.findById).not.toHaveBeenCalled();
    expect(kdsApiSpy.getQueue).toHaveBeenCalledWith('parrilla', true);
    const printedOrder = ticketServiceSpy.printPrintableOrder.calls.mostRecent().args[0];
    expect(printedOrder.items[0].nombreProducto).toBe('Ribeye 400g');
    expect(printedOrder.items[0].modificadores[0].nombre).toBe('Chimichurri');
  });

  it('loadQueue consulta únicamente columnas reales de public.tickets sin campos inexistentes (42703)', async () => {
    await service.loadQueue();

    expect(capturedTicketSelectCols.length).toBeGreaterThan(0);
    const selected = capturedTicketSelectCols[0]
      .split(',')
      .map((c) => c.trim())
      .filter(Boolean);

    expect(selected).toContain('transporte_usado');
    expect(selected).toContain('reclamado_en');
    expect(selected).toContain('reclamado_por');
    expect(selected).toContain('enviado_en');
    expect(selected).toContain('impreso_en');

    expect(selected).not.toContain('transporte');
    expect(selected).not.toContain('reclamado_at');
    expect(selected).not.toContain('impresora_id');
    expect(selected).not.toContain('impreso_at');
  });
});
