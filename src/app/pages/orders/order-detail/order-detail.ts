import { Component, ChangeDetectionStrategy, inject, signal, OnInit, computed } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { LucideAngularModule } from 'lucide-angular';
import { ActivatedRoute, Router } from '@angular/router';
import { AuthService } from '@auth/data-access/auth.services';
import { UserRole } from '@core/domain/order/order.types';
import { OrdersService } from '@core/services/orders.service';
import { CashRegisterService } from '@core/services/cash-register.service';
import { UserFeedbackService } from '@core/services/user-feedback.service';
import { LoggerService } from '@core/services/logger.service';
import { TickService } from '@core/services/tick.service';
import { ToastService } from '@core/services/toast.service';
import { TicketPrintComponent } from '@features/tickets/components/ticket-print.component';
import { TicketService } from '@features/tickets/services/ticket.service';
import { PaymentCheckoutModal } from '@features/payments/payment-checkout-modal/payment-checkout-modal';
import { GrowthApi } from '@core/api/growth.api';
import { GrowthService } from '@core/services/growth.service';
import { formatDeliveryStateLabel } from '@core/models/growth.model';
import {
  SupervisorPinModal,
  type SupervisorPinConfirmEvent,
} from '@shared/components/supervisor-pin-modal/supervisor-pin-modal';
import type {
  DescuentoPedidoItem,
  DescuentoTipo,
  OrderFinancialDetail,
  PagoPedidoItem,
  RegisterPaymentRpcResponse,
} from '@core/models/cash-register.model';

import { OrderDetailHeader } from './components/order-detail-header/order-detail-header';
import {
  OrderClientUpdateEvent,
  OrderDetailSummary,
  ServiceTypeChangeEvent,
} from './components/order-detail-summary/order-detail-summary';
import { OrderDetailItems } from './components/order-detail-items/order-detail-items';
import { OrderDetailTotals } from './components/order-detail-totals/order-detail-totals';

@Component({
  selector: 'app-order-detail',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    LucideAngularModule,
    TicketPrintComponent,
    OrderDetailHeader,
    OrderDetailSummary,
    OrderDetailItems,
    OrderDetailTotals,
    PaymentCheckoutModal,
    SupervisorPinModal
  ],
  templateUrl: './order-detail.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [TickService]
})
export class OrderDetail implements OnInit {
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private ordersService = inject(OrdersService);
  private cashRegisterService = inject(CashRegisterService);
  private feedback = inject(UserFeedbackService);
  private logger = inject(LoggerService);
  private ticketService = inject(TicketService);
  private tickService = inject(TickService);
  private toastService = inject(ToastService);
  private authService = inject(AuthService, { optional: true });
  private growthApi = inject(GrowthApi);
  readonly growthService = inject(GrowthService);

  readonly userRole = computed<UserRole>(() => {
    if (this.authService?.isAuthenticated() === true && this.authService?.profileLoaded()) {
      return this.authService.role();
    }
    return 'mesero';
  });

  orderId = signal<string | null>(null);
  orderIdNumber = computed(() => {
    const id = this.orderId();
    return id ? Number(id) : null;
  });

  // Estado local como respaldo / inicialización
  private rawOrder = signal<any>(null);
  private rawItems = signal<any[]>([]);

  readonly financialDetail = signal<OrderFinancialDetail | null>(null);
  readonly paymentModalOpen = signal(false);
  readonly showDiscountForm = signal(false);
  readonly discountTipo = signal<DescuentoTipo>('porcentaje');
  readonly discountEtiqueta = signal('');
  readonly discountValor = signal<number>(10);
  readonly couponCodeInput = signal('');
  readonly applyingCoupon = signal(false);
  readonly selectedDeliveryCourierId = signal('');
  readonly assigningCourier = signal(false);

  readonly pinModalOpen = signal(false);
  readonly pinAction = signal<'apply_discount' | 'void_discount' | 'void_payment' | 'cancel_order' | null>(null);
  readonly pinTargetId = signal<number | null>(null);
  readonly pinBusy = signal(false);
  readonly pinError = signal<string | null>(null);
  readonly pinModalTitle = signal('Autorización de Supervisor');
  readonly pinModalSubtitle = signal('');
  readonly pendingOpenPaymentFromRoute = signal(false);

  readonly subtotalResumen = computed(() => {
    const r = this.financialDetail()?.resumen;
    if (r) return Number(r.subtotal || 0);
    const o = this.order();
    if (o?.subtotal !== undefined && o?.subtotal !== null) return Number(o.subtotal);
    return Math.max(0, Number(o?.total || 0) - Number(o?.propina || 0));
  });

  readonly descuentosResumen = computed(() => {
    const r = this.financialDetail()?.resumen;
    if (r) return Number(r.total_descuentos || 0);
    return Number(this.order()?.total_descuentos || 0);
  });

  readonly pagadoResumen = computed(() => {
    const r = this.financialDetail()?.resumen;
    if (r) return Number(r.total_pagado || 0);
    return Number(this.order()?.total_pagado || 0);
  });

  readonly saldoPendiente = computed(() => {
    const r = this.financialDetail()?.resumen;
    if (r) return Number(r.saldo_pendiente || 0);
    const neto = Math.max(0, this.subtotalResumen() - this.descuentosResumen());
    return Math.max(0, neto - this.pagadoResumen());
  });

  readonly assignedCourierName = computed(() => {
    const courierId = this.order()?.repartidor_id;
    if (!courierId) return null;
    return this.growthService.couriers().find((c) => c.usuario_id === courierId)?.nombre_completo ?? null;
  });

  // Reactividad pura hacia el Aggregate Root del dominio
  order = computed(() => {
    const agg = this.ordersService.currentOrderAggregate();
    const id = this.orderIdNumber();
    if (agg && agg.id === id) {
      return agg.getSnapshot();
    }
    return this.rawOrder();
  });

  items = computed(() => {
    const agg = this.ordersService.currentOrderAggregate();
    const id = this.orderIdNumber();
    if (agg && agg.id === id) {
      return [...agg.items];
    }
    return this.rawItems();
  });

  syncStatusMap = this.ordersService.orderSyncStatus;
  orderLevelSync = this.ordersService.orderLevelSyncStatus;

  loading = signal(false);
  showTicket = signal(false);
  ticketType = signal<'account' | 'kitchen'>('account');
  autoPrint = signal<boolean>(true);
  currentTime = this.tickService.currentTime;

  ngOnInit() {
    const id = this.route.snapshot.paramMap.get('id');
    
    if (id && /^\d+$/.test(id)) {
      this.orderId.set(id);
      this.pendingOpenPaymentFromRoute.set(
        this.route.snapshot.queryParamMap.get('openPayment') === '1'
      );
      this.loadOrder(id);
    } else if (id === 'new') {
      this.router.navigate(['/orders/new']);
    } else {
      this.logger.warn('ID de orden no válido', { id }, 'OrderDetail');
      this.feedback.showError('ID de orden no válido');
      this.router.navigate(['/orders']);
    }
  }

  async loadOrder(id: string) {
    try {
      this.loading.set(true);
      const agg = await this.ordersService.loadOrderAggregate(id);
      if (agg) {
        this.rawOrder.set(agg.getSnapshot());
        this.rawItems.set([...agg.items]);
      } else {
        const { order, orderError, items, itemsError } = await this.ordersService.getOrderById(id);
        if (orderError) throw orderError;
        if (!order) {
          this.logger.warn('No se encontró la orden', { id }, 'OrderDetail');
          this.feedback.showError('La orden no existe');
          this.router.navigate(['/orders']);
          return;
        }
        this.rawOrder.set(order);
        if (itemsError) throw itemsError;
        this.rawItems.set(items || []);
      }

      const finRes = await this.cashRegisterService.getOrderFinancialDetail(Number(id));
      if (!finRes.error && finRes.data) {
        this.financialDetail.set(finRes.data);
      }

      const loaded = this.order();
      if (loaded?.tipo_servicio_id === 3) {
        this.selectedDeliveryCourierId.set(String(loaded.repartidor_id || ''));
        void this.growthService.loadDeliveryBoard(true);
      }
      if (
        this.pendingOpenPaymentFromRoute() &&
        loaded &&
        loaded.estado_pedido !== 'cancelado' &&
        loaded.estado_pago !== 'pagado' &&
        loaded.estado_pago !== 'reembolsado'
      ) {
        this.pendingOpenPaymentFromRoute.set(false);
        this.paymentModalOpen.set(true);
      }
    } catch (error: any) {
      this.logger.error('Error loading order', error, 'OrderDetail');
      this.feedback.showError('Error al cargar la orden');
    } finally {
      this.loading.set(false);
    }
  }

  // -------------------------------------------------------------
  // ACCIONES GRANULARES DE LÍNEA DE PRODUCTO (OPTIMISTIC UI)
  // -------------------------------------------------------------

  async onIncrementItem(item: any) {
    const orderId = this.orderIdNumber();
    if (!orderId) return;

    const res = await this.ordersService.adjustItemQuantity(orderId, item.id, {
      delta: 1,
      reason: 'courtesy_modification',
    });

    if (!res.success) {
      this.feedback.showError(res.error || 'No se pudo agregar el producto');
    }
  }

  async onDecrementItem(item: any) {
    const orderId = this.orderIdNumber();
    if (!orderId) return;

    if (item.cantidad > 1) {
      const res = await this.ordersService.adjustItemQuantity(orderId, item.id, {
        delta: -1,
        reason: 'customer_removed',
      });
      if (!res.success) {
        this.feedback.showError(res.error || 'No se pudo decrementar el producto');
      }
    } else {
      // Cantidad es 1: confirmación explícita con motivo justificado para anular
      this.feedback.confirmAndExecute({
        title: '¿Quitar producto?',
        message: `¿Deseas quitar "${item.nombre_producto}" de la orden?`,
        confirmText: 'Quitar producto',
        cancelText: 'Cancelar',
        showInput: true,
        inputPlaceholder: 'Motivo (ej. cliente canceló, error de comanda)...',
        isDanger: true,
        action: async (reason?: string) => {
          const res = await this.ordersService.cancelOrderItem(orderId, item.id, 'customer_removed', reason?.trim());
          if (!res.success) throw new Error(res.error || 'No se pudo quitar el producto');
        },
        successMsg: `Se quitó "${item.nombre_producto}"`,
        errorMsg: 'Error al quitar producto'
      });
    }
  }

  onCancelItem(item: any) {
    const orderId = this.orderIdNumber();
    if (!orderId) return;

    this.feedback.confirmAndExecute({
      title: '¿Anular producto completo?',
      message: `Esta acción anulará las ${item.cantidad} unidades de "${item.nombre_producto}".`,
      confirmText: 'Anular producto',
      cancelText: 'Cancelar',
      showInput: true,
      inputPlaceholder: 'Motivo de la anulación...',
      isDanger: true,
      action: async (reason?: string) => {
        const res = await this.ordersService.cancelOrderItem(orderId, item.id, 'customer_removed', reason?.trim());
        if (!res.success) throw new Error(res.error || 'No se pudo anular el producto');
      },
      successMsg: `Línea de "${item.nombre_producto}" anulada`,
      errorMsg: 'Error al anular producto'
    });
  }

  // -------------------------------------------------------------
  // CAMBIO DINÁMICO DE TIPO DE SERVICIO
  // -------------------------------------------------------------

  async onChangeServiceType(event: ServiceTypeChangeEvent) {
    const orderId = this.orderIdNumber();
    if (!orderId) return;

    try {
      const res = await this.ordersService.changeOrderServiceType(
        orderId,
        event.serviceTypeId,
        event.serviceCode,
        {
          mesa_id: event.mesaId ?? null,
          numero_mesa: event.numeroMesa,
          numero_comensales: event.numeroComensales ?? null,
          direccion_entrega: event.direccionEntrega,
          referencias: event.referencias,
          newServiceName: event.serviceName,
        }
      );

      if (res.success) {
        this.feedback.showSuccess(`Servicio actualizado a "${event.serviceName}"`);
        await this.loadOrder(String(orderId));
      } else {
        this.feedback.showError(res.error || 'No se pudo actualizar el servicio');
      }
    } catch (err: any) {
      this.feedback.showError(err?.message || 'Error al cambiar servicio');
    }
  }

  async onUpdateOrderNote(cleanText: string | null) {
    const orderId = this.orderIdNumber();
    const current = this.order();
    if (!orderId || !current) return;

    const rawNote: string = current.nota_general || '';
    const locMatch = rawNote.match(/\[LOC:\s*([^\]]+)\]/);
    let finalNote = cleanText?.trim() || null;
    if (locMatch && current.latitude == null) {
      finalNote = finalNote ? `${finalNote} [LOC:${locMatch[1]}]` : `[LOC:${locMatch[1]}]`;
    }

    const res = await this.ordersService.updateOrderNote(orderId, finalNote);
    if (res.success) {
      this.feedback.showSuccess('Nota general actualizada');
    } else {
      this.feedback.showError(res.error || 'No se pudo guardar la nota');
    }
  }

  async onUpdateOrderClient(event: OrderClientUpdateEvent) {
    const orderId = this.orderIdNumber();
    if (!orderId || !event.clientId) return;

    const res = await this.ordersService.updateOrderClient(orderId, event.clientId, {
      nombre: event.nombre,
      telefono: event.telefono ?? null,
      email: event.email ?? null,
      direccion: event.direccion ?? null,
    });
    if (res.success) {
      this.feedback.showSuccess('Datos del cliente actualizados');
    } else {
      this.feedback.showError(res.error || 'No se pudo actualizar el cliente');
    }
  }

  // -------------------------------------------------------------
  // ACCIONES CONTEXTUALES DE ORDEN
  // -------------------------------------------------------------

  async confirmOrder() {
    const id = this.orderIdNumber();
    if (!id) return;

    try {
      const { error } = await this.ordersService.updateOrderStatus(id, 'confirmado', null);
      if (error) throw error;
      await this.loadOrder(String(id));
      this.feedback.showSuccess('Comanda confirmada con éxito');
    } catch (err: any) {
      this.feedback.showError(err?.message || 'Error al confirmar comanda');
    }
  }

  async markAsDelivered() {
    const id = this.orderIdNumber();
    if (!id) return;

    this.feedback.confirmAndExecute({
      title: '¿Marcar como entregado?',
      message: 'La comanda pasará a estado entregado y registrará su hora de cierre.',
      confirmText: 'Sí, marcar entregado',
      action: async () => {
        const { error } = await this.ordersService.updateOrderStatus(id, 'entregado', new Date().toISOString());
        if (error) throw error;
        await this.loadOrder(String(id));
      },
      successMsg: 'Comanda marcada como entregada',
      errorMsg: 'Error al actualizar comanda'
    });
  }

  async registerPaymentPrompt() {
    const id = this.orderIdNumber();
    const currentOrder = this.order();
    if (!id || !currentOrder) return;
    if (
      currentOrder.estado_pedido === 'cancelado' ||
      currentOrder.estado_pago === 'pagado' ||
      currentOrder.estado_pago === 'reembolsado'
    ) {
      return;
    }
    this.paymentModalOpen.set(true);
  }

  async onPaymentCompleted(res: RegisterPaymentRpcResponse) {
    this.paymentModalOpen.set(false);
    const id = this.orderIdNumber();
    if (res.cambio_total > 0) {
      this.toastService.show(
        `Cobro registrado. Cambio a entregar: $${res.cambio_total.toFixed(2)}`,
        'success',
        6000
      );
    } else {
      this.toastService.show(
        res.estado_pago === 'parcial'
          ? `Pago parcial registrado. Saldo restante: $${res.saldo_pendiente.toFixed(2)}`
          : 'Orden liquidada en su totalidad',
        'success'
      );
    }
    if (id) {
      await this.loadOrder(String(id));
    }
  }

  requestApplyDiscount() {
    const label =
      this.discountTipo() === 'cortesia'
        ? this.discountEtiqueta().trim() || 'Cortesía'
        : this.discountEtiqueta().trim();
    if (!label) {
      this.toastService.show('Captura una etiqueta para el descuento.', 'warning');
      return;
    }
    if (this.discountTipo() !== 'cortesia' && Number(this.discountValor() || 0) <= 0) {
      this.toastService.show('Ingresa un valor mayor a cero.', 'warning');
      return;
    }
    this.pinAction.set('apply_discount');
    this.pinTargetId.set(null);
    this.pinModalTitle.set('Autorizar Descuento / Cortesía');
    this.pinModalSubtitle.set(`Aplicar "${label}" sobre la orden #${this.order()?.numero_orden || this.orderId()}.`);
    this.pinError.set(null);
    this.pinModalOpen.set(true);
  }

  requestVoidDiscount(d: DescuentoPedidoItem) {
    this.pinAction.set('void_discount');
    this.pinTargetId.set(d.id);
    this.pinModalTitle.set('Anular Descuento Aplicado');
    this.pinModalSubtitle.set(`Se revertirá "${d.etiqueta}" (-$${Number(d.monto).toFixed(2)}).`);
    this.pinError.set(null);
    this.pinModalOpen.set(true);
  }

  requestVoidPayment(pago: PagoPedidoItem) {
    this.pinAction.set('void_payment');
    this.pinTargetId.set(pago.id);
    this.pinModalTitle.set('Anular Pago Registrado');
    this.pinModalSubtitle.set(
      `Se anulará el cobro #${pago.id} por $${Number(pago.monto).toFixed(2)} (${pago.metodo_nombre}).`
    );
    this.pinError.set(null);
    this.pinModalOpen.set(true);
  }

  async cancelOrder() {
    const id = this.orderId();
    if (!id) return;

    const isPaidOrPartial =
      this.order()?.estado_pago === 'pagado' ||
      this.order()?.estado_pago === 'parcial' ||
      this.pagadoResumen() > 0;
    const isDelivered = this.order()?.estado_pedido === 'entregado';

    if (isPaidOrPartial || isDelivered) {
      this.pinAction.set('cancel_order');
      this.pinTargetId.set(Number(id));
      this.pinModalTitle.set('Autorizar Cancelación Auditada');
      this.pinModalSubtitle.set(
        isPaidOrPartial
          ? 'Esta orden tiene cobros registrados. Su cancelación emitirá el reembolso correspondiente en caja.'
          : 'Esta orden ya fue entregada. Requiere aprobación gerencial y motivo obligatorio.'
      );
      this.pinError.set(null);
      this.pinModalOpen.set(true);
      return;
    }

    this.feedback.confirmAndExecute({
      title: '¿Cancelar orden?',
      message: 'Ingresa el motivo de la cancelación. Esta acción cambiará el estado de la orden y no se podrá revertir.',
      confirmText: 'Sí, cancelar orden',
      showInput: true,
      inputPlaceholder: 'Ej. Error de captura, cliente desistió...',
      isDanger: true,
      action: async (reason?: string) => {
        const result = await this.ordersService.cancelOrder(Number(id), reason?.trim() || '');
        if (result.success) {
          await this.loadOrder(id);
        } else {
          throw new Error(result.error || 'No se pudo cancelar la orden');
        }
      },
      successMsg: 'Orden cancelada con éxito',
      errorMsg: 'Error al cancelar la orden'
    });
  }

  async confirmSupervisorPinAction(event: SupervisorPinConfirmEvent) {
    const action = this.pinAction();
    const id = this.orderIdNumber();
    if (!action || !id) return;

    this.pinBusy.set(true);
    this.pinError.set(null);

    try {
      let res: { error: Error | null };

      if (action === 'apply_discount') {
        const label =
          this.discountTipo() === 'cortesia'
            ? this.discountEtiqueta().trim() || 'Cortesía'
            : this.discountEtiqueta().trim();
        res = await this.cashRegisterService.applyOrderDiscount({
          orderId: id,
          tipo: this.discountTipo(),
          etiqueta: label,
          motivo: event.motivo,
          valor: this.discountTipo() === 'cortesia' ? null : Number(this.discountValor() || 0),
          supervisorId: event.supervisorId,
          pin: event.pin,
        });
      } else if (action === 'void_discount' && this.pinTargetId()) {
        res = await this.cashRegisterService.voidOrderDiscount({
          descuentoId: this.pinTargetId()!,
          motivo: event.motivo,
          supervisorId: event.supervisorId,
          pin: event.pin,
        });
      } else if (action === 'void_payment' && this.pinTargetId()) {
        res = await this.cashRegisterService.voidPayment({
          pagoId: this.pinTargetId()!,
          motivo: event.motivo,
          supervisorId: event.supervisorId,
          pin: event.pin,
          turnoCajaId: this.cashRegisterService.defaultChargeShiftId(),
        });
      } else if (action === 'cancel_order') {
        res = await this.cashRegisterService.cancelOrderAudited({
          orderId: id,
          motivo: event.motivo,
          reembolsarEfectivo: false,
          supervisorId: event.supervisorId,
          pin: event.pin,
          turnoCajaId: this.cashRegisterService.defaultChargeShiftId(),
        });
      } else {
        return;
      }

      if (res.error) {
        this.pinError.set(res.error.message);
        return;
      }

      this.pinModalOpen.set(false);
      this.showDiscountForm.set(false);
      this.discountEtiqueta.set('');
      this.toastService.show('Operación autorizada y registrada en bitácora.', 'success');
      await this.loadOrder(String(id));
    } finally {
      this.pinBusy.set(false);
    }
  }

  addMoreProducts() {
    const id = this.orderId();
    if (id) {
      this.ordersService.clearCart();
      this.ordersService.editingOrderId.set(id);
      this.router.navigate(['/orders/new/browse']);
    }
  }

  goBack() {
    this.router.navigate(['/orders']);
  }

  openTicket(type: 'account' | 'kitchen', autoPrint = false) {
    this.ticketType.set(type);
    this.autoPrint.set(autoPrint);
    this.showTicket.set(true);
  }

  async shareTicketPDF() {
    const id = this.orderIdNumber();
    if (!id) return;
    try {
      const data = await this.ticketService.getTicketData(id);
      if (data) {
        await this.ticketService.shareTicketPDF(data);
      } else {
        this.feedback.showError('No se pudieron obtener los datos de la orden');
      }
    } catch (err) {
      this.logger.error('Error sharing PDF', err, 'OrderDetail');
      this.feedback.showError('Error al generar o compartir el PDF');
    }
  }

  async onTicketReady() {
    if (!this.autoPrint()) return;
    const id = this.orderId();
    if (id) {
      const data = await this.ticketService.getTicketData(Number(id));
      if (data) {
        this.ticketService.printTicket(data, this.ticketType());
      }
    }
  }

  formatDeliveryState(state: string | null | undefined): string {
    return formatDeliveryStateLabel(state);
  }

  async applyOrderCoupon(): Promise<void> {
    const id = this.orderIdNumber();
    const code = this.couponCodeInput().trim().toUpperCase();
    if (!id || !code) return;
    this.applyingCoupon.set(true);
    try {
      const { data, error } = await this.growthApi.applyCouponToOrder(id, code);
      if (error || data?.status !== 'success') {
        this.feedback.showError(data?.message || 'No se pudo aplicar el cupón a la orden.');
        return;
      }
      this.couponCodeInput.set('');
      this.toastService.show(`Cupón ${data.codigo} aplicado correctamente.`, 'success');
      await this.loadOrder(String(id));
    } finally {
      this.applyingCoupon.set(false);
    }
  }

  async assignOrderCourier(): Promise<void> {
    const id = this.orderIdNumber();
    const courierId = this.selectedDeliveryCourierId();
    if (!id || !courierId) return;
    this.assigningCourier.set(true);
    try {
      const { data, error } = await this.growthService.assignCourier(id, courierId, true);
      if (error || data?.status !== 'success') {
        this.feedback.showError(data?.message || 'No se pudo asignar el repartidor.');
        return;
      }
      this.toastService.show('Repartidor asignado a la orden.', 'success');
      await this.loadOrder(String(id));
    } finally {
      this.assigningCourier.set(false);
    }
  }
}
