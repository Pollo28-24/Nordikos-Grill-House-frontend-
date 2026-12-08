import { TestBed } from '@angular/core/testing';
import { provideZonelessChangeDetection, signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import {
  LucideAngularModule,
  Bike,
  CheckCircle2,
  ChevronLeft,
  CreditCard,
  DollarSign,
  Inbox,
  Loader2,
  PieChart,
  Receipt,
  ShoppingBag,
  TrendingUp,
  Utensils,
  Wallet,
} from 'lucide-angular';
import { CashRegisterApi } from '@core/api/cash-register.api';
import { CashRegisterService } from '@core/services/cash-register.service';
import { OrdersService } from '@core/services/orders.service';
import { SalesDashboard } from '../../pages/sales-dashboard/sales-dashboard';
import { LoggerService } from '@core/services/logger.service';
import { SupabaseService } from '@shared/data-access/supabase.service';
import { OrderPolicy } from '@core/domain/order/order.policy';
import { OrderAggregate } from '@core/domain/order/order.aggregate';
import type { OrderSnapshot } from '@core/domain/order/order.types';
import { translateOrderCreateError } from '@core/utils/order-error.utils';
import { TicketDocumentBuilder } from '@features/tickets/domain/builders/ticket-document.builder';
import type { PrintableOrder } from '@features/tickets/domain/models/printable-order.model';

describe('Fase 2: CashRegisterService, OrderPolicy parcial, descuentos y Tickets', () => {
  describe('CashRegisterApi & CashRegisterService', () => {
    it('refreshActiveState pobla turno actual, cajas configurables, categorias y traduce errores RPC', async () => {
      const rpcSpy = jasmine.createSpy('rpc').and.callFake(async (fn: string) => {
        if (fn === 'obtener_mi_turno_caja_actual_v1') {
          return {
            data: {
              status: 'success',
              mi_turno: {
                id: 7,
                caja_id: 1,
                caja_nombre: 'Caja Principal',
                caja_codigo: 'CAJA-01',
                turno_catalogo_id: 1,
                turno_nombre: 'Tarde',
                usuario_apertura_id: 'u-1',
                usuario_apertura_nombre: 'Ana Cajera',
                abierto_en: '2026-12-08T10:00:00Z',
                estado: 'abierto',
                monto_apertura: 500,
                pagos_count: 2,
                movimientos_count: 1,
              },
              turnos_abiertos: [{ id: 7, caja_id: 1, caja_codigo: 'CAJA-01', caja_nombre: 'Caja Principal' }],
              cajas: [
                { id: 1, nombre: 'Caja Principal', codigo: 'CAJA-01', activo: true, turno_abierto_id: 7 },
                { id: 2, nombre: 'Barra Bebidas', codigo: 'BARRA-01', activo: false, turno_abierto_id: null },
              ],
              categorias_movimiento: [
                { id: 1, nombre: 'Retiro parcial', tipo: 'egreso', requiere_autorizacion_gerente: true },
              ],
              movimientos_turno: [],
            },
            error: null,
          };
        }
        if (fn === 'registrar_pago_orden_v1') {
          return {
            data: {
              status: 'error',
              error_code: 'SHIFT_REQUIRED',
              message: 'raw shift required',
            },
            error: null,
          };
        }
        return { data: { status: 'success' }, error: null };
      });

      const fromSpy = jasmine.createSpy('from').and.returnValue({
        select: () => ({
          order: async () => ({
            data: [{ id: 1, nombre: 'Tarde' }, { id: 2, nombre: 'Noche' }],
            error: null,
          }),
        }),
      });

      TestBed.configureTestingModule({
        providers: [
          provideZonelessChangeDetection(),
          CashRegisterApi,
          CashRegisterService,
          { provide: SupabaseService, useValue: { client: { rpc: rpcSpy, from: fromSpy } } },
          { provide: LoggerService, useValue: jasmine.createSpyObj('LoggerService', ['info', 'warn', 'error']) },
        ],
      });

      const service = TestBed.inject(CashRegisterService);
      const ok = await service.refreshActiveState();

      expect(ok).toBeTrue();
      expect(service.hasOwnOpenShift()).toBeTrue();
      expect(service.defaultChargeShiftId()).toBe(7);
      expect(service.activeRegisters().length).toBe(1);
      expect(service.turnosCatalog().length).toBe(2);

      const failRes = await service.registerOrderPayments({
        orderId: 99,
        pagos: [{ metodo_pago_id: 5, monto: 120, propina: 0 }],
      });
      expect(failRes.errorCode).toBe('SHIFT_REQUIRED');
      expect(failRes.error?.message).toContain('turno de caja abierto');

      service.resetSessionState();
      expect(service.activeShift()).toBeNull();
      expect(service.loaded()).toBeFalse();
    });

    it('traduce códigos críticos de Fase 2 en translateOrderCreateError', () => {
      expect(translateOrderCreateError('SHIFT_REQUIRED')).toContain('turno de caja abierto');
      expect(translateOrderCreateError('SUPERVISOR_PIN_LOCKED')).toContain('bloqueado 5 minutos');
      expect(translateOrderCreateError('OVERPAYMENT_NOT_ALLOWED')).toContain('supera el saldo');
      expect(translateOrderCreateError('DISCOUNT_EXCEEDS_BALANCE')).toContain('supera el saldo');
    });
  });

  describe('OrderPolicy & OrderAggregate con estado parcial y descuentos', () => {
    const baseSnapshot: OrderSnapshot = {
      id: 42,
      version: 1,
      cliente_id: null,
      metodo_pago_id: 4,
      tipo_servicio_id: 1,
      tipo_servicio_codigo: 'comedor',
      turno_id: 1,
      estado_pedido: 'confirmado',
      estado_pago: 'parcial',
      items: [
        {
          id: 1,
          producto_id: 10,
          nombre_producto: 'Rib Eye',
          cantidad: 2,
          precio_unitario: 250,
          total: 500,
          estado: 'activo',
          modificadores: [],
          syncStatus: 'SYNCED',
        },
      ],
      subtotal: 500,
      total_descuentos: 50,
      total_pagado: 200,
      propina: 25,
      total: 475,
      fecha_creacion: '2026-12-08T12:00:00Z',
    };

    it('restringe edición y cancelación en estado parcial a supervisores pero permite continuar cobrando al POS', () => {
      expect(OrderPolicy.canModifyItems(baseSnapshot, 'mesero')).toBeFalse();
      expect(OrderPolicy.canModifyItems(baseSnapshot, 'gerente')).toBeTrue();
      expect(OrderPolicy.canCancelOrder(baseSnapshot, 'cajero')).toBeFalse();
      expect(OrderPolicy.canCancelOrder(baseSnapshot, 'admin')).toBeTrue();
      expect(OrderPolicy.canRegisterPayment(baseSnapshot, 'mesero')).toBeTrue();
      expect(
        OrderPolicy.canRegisterPayment({ ...baseSnapshot, estado_pago: 'reembolsado' }, 'admin')
      ).toBeFalse();
    });

    it('OrderAggregate preserva total_descuentos al ajustar cantidades de ítem', () => {
      const agg = OrderAggregate.create(baseSnapshot);
      const res = agg.execute(
        {
          type: 'ADJUST_ITEM_QUANTITY',
          commandId: 'cmd-1',
          orderId: 42,
          itemId: 1,
          targetQuantity: 3,
          reason: 'courtesy_modification',
        },
        'gerente'
      );

      expect(res.result.success).toBeTrue();
      const updated = res.aggregate.getSnapshot();
      expect(updated.subtotal).toBe(750);
      expect(updated.total_descuentos).toBe(50);
      // 750 - 50 descuento + 25 propina = 725
      expect(updated.total).toBe(725);
    });
  });

  describe('TicketDocumentBuilder con descuentos, pagos mixtos, cambio y saldo pendiente', () => {
    it('incluye subtotal, descuento, pagos individuales, cambio y saldo pendiente en el ticket', () => {
      const printable: PrintableOrder = {
        id: 108,
        numeroOrden: 108,
        fechaCreacion: '2026-12-08T15:30:00Z',
        estadoPedido: 'confirmado',
        estadoPago: 'parcial',
        subtotal: 500,
        totalDescuentos: 50,
        totalPagado: 200,
        total: 450,
        propina: 0,
        pagos: [
          {
            metodoNombre: 'Efectivo',
            tipoTransaccion: 'cobro',
            numeroComensal: 1,
            monto: 200,
            propina: 0,
            cambioEntregado: 50,
          },
        ],
        items: [
          {
            id: 1,
            orderId: 108,
            nombreProducto: 'Corte Especial',
            cantidad: 1,
            precioUnitario: 500,
            total: 500,
            modificadores: [],
          },
        ],
      };

      const doc = TicketDocumentBuilder.build(printable, { documentType: 'account' });
      const totals = doc.sections.find((s) => s.type === 'totals');
      expect(totals).toBeDefined();
      if (totals?.type === 'totals') {
        expect(totals.entries.find((e) => e.key === 'discount')?.amount).toBe(50);
        expect(totals.entries.find((e) => e.key === 'paid')?.label).toContain('Efectivo (C1)');
        expect(totals.entries.find((e) => e.key === 'change')?.amount).toBe(50);
        // Neto = 450, pagado = 200 -> Saldo Pendiente = 250
        expect(totals.entries.find((e) => e.key === 'balance')?.amount).toBe(250);
      }
    });
  });

  describe('SalesDashboard integración con resumen financiero y estado parcial', () => {
    it('prioriza KPIs del RPC obtener_resumen_ventas_v1 y calcula abonos parciales locales como respaldo', async () => {
      const ordersSignal = signal<any[]>([
        {
          id: 1,
          estado_pedido: 'confirmado',
          estado_pago: 'parcial',
          total: 500,
          propina: 0,
          total_pagado: 200,
          total_descuentos: 50,
          tipo_servicio_nombre: 'Mesa',
          fecha_creacion: new Date().toISOString(),
        },
      ]);
      const ordersMock = {
        orders: ordersSignal,
        loadingOrders: signal(false),
        loadOrders: jasmine.createSpy('loadOrders'),
      };
      const cashMock = {
        getSalesSummary: jasmine.createSpy('getSalesSummary').and.resolveTo({
          data: {
            kpis: {
              total_ingresos_cobrados: 1250,
              ingreso_neto_sin_propina: 1150,
              total_propinas: 100,
              total_descuentos: 75,
              ordenes_pagadas: 4,
              ordenes_parciales: 1,
              ordenes_pendientes_cobro: 2,
              monto_por_cobrar: 300,
              ordenes_canceladas: 0,
              ordenes_reembolsadas: 0,
              ticket_promedio: 312.5,
            },
            desglose_servicio: [],
            desglose_metodos_pago: [
              { metodo_pago_id: 4, metodo_nombre: 'Efectivo', monto_neto: 750, propinas: 50, cobros_count: 3 },
            ],
            resumen_arqueos: {
              turnos_abiertos: 1,
              turnos_cerrados: 1,
              diferencia_acumulada: -20,
              faltantes_count: 1,
              sobrantes_count: 0,
            },
          },
          error: null,
          errorCode: null,
        }),
      };

      TestBed.configureTestingModule({
        imports: [
          SalesDashboard,
          LucideAngularModule.pick({
            Bike,
            CheckCircle2,
            ChevronLeft,
            CreditCard,
            DollarSign,
            Inbox,
            Loader2,
            PieChart,
            Receipt,
            ShoppingBag,
            TrendingUp,
            Utensils,
            Wallet,
          }),
        ],
        providers: [
          provideZonelessChangeDetection(),
          provideRouter([]),
          { provide: OrdersService, useValue: ordersMock },
          { provide: CashRegisterService, useValue: cashMock },
        ],
      });

      const fixture = TestBed.createComponent(SalesDashboard);
      fixture.detectChanges();
      const comp = fixture.componentInstance;

      // Respaldo local antes de que responda RPC: $200 abonados parciales, $300 pendientes, $50 descuento
      expect(comp.totalRevenue()).toBe(200);
      expect(comp.pendingCollectionAmount()).toBe(300);
      expect(comp.totalDiscounts()).toBe(50);

      await new Promise((r) => setTimeout(r, 30));
      await fixture.whenStable();
      fixture.detectChanges();

      expect(cashMock.getSalesSummary).toHaveBeenCalled();
      expect(comp.totalRevenue()).toBe(1250);
      expect(comp.totalDiscounts()).toBe(75);
      expect(comp.partialOrdersCount()).toBe(1);
      expect(comp.arqueosAuditSummary()?.faltantes_count).toBe(1);
    });
  });
});
