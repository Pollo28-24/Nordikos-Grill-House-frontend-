import { Component, ChangeDetectionStrategy, inject, signal, computed, OnInit, OnDestroy, effect, HostListener } from '@angular/core';
import { DatePipe, DecimalPipe, NgClass } from '@angular/common';
import { LucideAngularModule } from 'lucide-angular';
import { Router, RouterLink } from '@angular/router';
import { OrdersService } from '@core/services/orders.service';
import { OrdersRequestsService } from '@core/services/orders-requests.service';
import { CashRegisterService } from '@core/services/cash-register.service';
import { OverlayLockService } from '@core/services/overlay-lock.service';
import { Navbar } from '@shared/components/navbar/navbar';

const getSavedFilter = <T>(key: string, defaultValue: T): T => {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') {
    return defaultValue;
  }
  try {
    const val = localStorage.getItem(`orders_filter_${key}`);
    return val ? JSON.parse(val) : defaultValue;
  } catch {
    return defaultValue;
  }
};

const saveFilter = (key: string, value: any) => {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') {
    return;
  }
  try {
    localStorage.setItem(`orders_filter_${key}`, JSON.stringify(value));
  } catch {}
};
import { LoggerService } from '@core/services/logger.service';
import { OrderStatus, PaymentStatus } from '@core/models/order.model';
import { UserFeedbackService } from '@core/services/user-feedback.service';
import { TicketPrintComponent } from '@features/tickets/components/ticket-print.component';
import { TicketService } from '@features/tickets/services/ticket.service';
import { TickService } from '@core/services/tick.service';

import { OrderKpiBar, OrderQuickKpiFilter } from './components/order-kpi-bar/order-kpi-bar';
import { ServiceTabs } from './components/service-tabs/service-tabs';
import { OrderCard } from './components/order-card/order-card';
import { OrderStatusFilterValue, PaymentStatusFilterValue } from './components/order-status-filter/order-status-filter';
import { OrderFilterModal } from './components/order-filter-modal/order-filter-modal';

export interface ActiveFilterBadge {
  id: string;
  label: string;
  type: 'date' | 'status' | 'payment';
  value?: any;
}

interface ServiceType {
  id: number;
  nombre: string;
}

@Component({
  selector: 'app-orders-by-service',
  standalone: true,
  imports: [LucideAngularModule, Navbar, TicketPrintComponent, OrderKpiBar, ServiceTabs, OrderCard, OrderFilterModal],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './orders-by-service.html',
  providers: [TickService]
})
export class OrdersByService implements OnInit, OnDestroy {
  private ordersService = inject(OrdersService);
  private ordersRequestsService = inject(OrdersRequestsService);
  private overlayLock = inject(OverlayLockService);
  private feedback = inject(UserFeedbackService);
  private router = inject(Router);
  private logger = inject(LoggerService);
  private ticketService = inject(TicketService);
  private tickService = inject(TickService);
  private cashRegisterService = inject(CashRegisterService);

  orders = this.ordersService.orders;
  loading = this.ordersService.loadingOrders;
  loadingMoreCursor = this.ordersService.loadingMoreCursor;
  cursorHasMore = this.ordersService.cursorHasMore;

  serviceTypes = signal<ServiceType[]>([]);
  selectedTypeId = signal<number | null>(getSavedFilter<number | null>('selectedTypeId', null));

  dateFilterType = signal<'today' | 'week' | 'month' | 'custom'>(getSavedFilter<'today' | 'week' | 'month' | 'custom'>('dateFilterType', 'today'));
  customStartDate = signal<string>(getSavedFilter<string>('customStartDate', new Date().toISOString().split('T')[0]));
  customEndDate = signal<string>(getSavedFilter<string>('customEndDate', new Date().toISOString().split('T')[0]));

  quickPrintOrderId = signal<number | string | null>(null);
  quickPrintType = signal<'account' | 'kitchen'>('account');
  showQuickPrintModal = signal(false);

  currentTime = this.tickService.currentTime;

  activeOrderIdMobile = signal<number | string | null>(null);

  statusFilter = signal<OrderStatusFilterValue[]>(getSavedFilter<OrderStatusFilterValue[]>('statusFilter', ['all']));
  paymentStatusFilter = signal<PaymentStatusFilterValue[]>(getSavedFilter<PaymentStatusFilterValue[]>('paymentStatusFilter', ['all']));
  searchQuery = signal<string>('');
  showFilters = signal<boolean>(getSavedFilter<boolean>('showFilters', false));
  showActionsMenu = signal(false);

  pendingRequestsCount = computed(() => this.ordersRequestsService.pendingCount());

  bulkDeliverableCount = computed(() =>
    this.filtered().filter(o => o.estado_pedido !== 'entregado' && o.estado_pedido !== 'cancelado').length
  );

  bulkPayableCount = computed(() =>
    this.filtered().filter(o => o.estado_pago === 'pendiente' && o.estado_pedido !== 'cancelado').length
  );

  isQuickPendingActive = computed(() => this.statusFilter().includes('pendiente'));
  isQuickUnpaidActive = computed(() => this.paymentStatusFilter().includes('pendiente'));

  activeFilterBadges = computed<ActiveFilterBadge[]>(() => {
    const badges: ActiveFilterBadge[] = [];

    const dateType = this.dateFilterType();
    if (dateType === 'week') {
      badges.push({ id: 'date-week', label: 'Semana', type: 'date' });
    } else if (dateType === 'month') {
      badges.push({ id: 'date-month', label: 'Mes', type: 'date' });
    } else if (dateType === 'custom') {
      badges.push({ id: 'date-custom', label: 'Personalizado', type: 'date' });
    }

    const sf = this.statusFilter();
    if (!sf.includes('all')) {
      sf.forEach(s => {
        const label = s === 'pendiente' ? 'Pendientes' :
                      s === 'confirmado' ? 'Confirmadas' :
                      s === 'entregado' ? 'Entregadas' : 'Canceladas';
        badges.push({ id: `status-${s}`, label, type: 'status', value: s });
      });
    }

    const pf = this.paymentStatusFilter();
    if (!pf.includes('all')) {
      pf.forEach(p => {
        const label = p === 'pendiente' ? 'Sin pagar' : p === 'parcial' ? 'Parciales' : 'Pagadas';
        badges.push({ id: `payment-${p}`, label, type: 'payment', value: p });
      });
    }

    return badges;
  });

  constructor() {
    effect(() => {
      saveFilter('selectedTypeId', this.selectedTypeId());
    });
    effect(() => {
      saveFilter('dateFilterType', this.dateFilterType());
    });
    effect(() => {
      saveFilter('customStartDate', this.customStartDate());
    });
    effect(() => {
      saveFilter('customEndDate', this.customEndDate());
    });
    effect(() => {
      saveFilter('statusFilter', this.statusFilter());
    });
    effect(() => {
      saveFilter('paymentStatusFilter', this.paymentStatusFilter());
    });
    effect(() => {
      saveFilter('showFilters', this.showFilters());
    });
  }

  hasActiveFilters = computed(() => {
    const sf = this.statusFilter();
    const pf = this.paymentStatusFilter();
    return this.dateFilterType() !== 'today' ||
           this.searchQuery().trim().length > 0 ||
           (sf.length > 0 && !sf.includes('all')) ||
           (pf.length > 0 && !pf.includes('all'));
  });

  activeQuickFilter = computed<OrderQuickKpiFilter>(() => {
    const sf = this.statusFilter();
    const pf = this.paymentStatusFilter();
    const statusAll = sf.length === 0 || sf.includes('all');
    const payAll = pf.length === 0 || pf.includes('all');

    if (payAll && sf.includes('pendiente') && sf.includes('confirmado')) {
      return 'pending';
    }
    if (statusAll && pf.includes('pendiente')) {
      return 'unpaid';
    }
    if (payAll && sf.length === 1 && sf[0] === 'entregado') {
      return 'delivered';
    }
    return 'all';
  });

  serviceTypeCounts = computed<Record<string, number>>(() => {
    const counts: Record<string, number> = {};
    for (const o of this.orders()) {
      const key = String(o.tipo_servicio_id ?? '');
      if (key) counts[key] = (counts[key] ?? 0) + 1;
    }
    return counts;
  });

  periodLabel = computed<string>(() => {
    switch (this.dateFilterType()) {
      case 'week': return 'Últimos 7 días';
      case 'month': return 'Últimos 30 días';
      case 'custom': return 'Fechas personalizadas';
      default: return 'Hoy';
    }
  });

  activeFiltersCount = computed(() => {
    let count = 0;
    if (this.dateFilterType() !== 'today') count++;
    const sf = this.statusFilter();
    if (sf.length > 0 && !sf.includes('all')) count++;
    const pf = this.paymentStatusFilter();
    if (pf.length > 0 && !pf.includes('all')) count++;
    return count;
  });

  @HostListener('document:keydown.escape')
  handleEscape() {
    if (this.showFilters()) {
      this.closeFilters();
    }
    if (this.showActionsMenu()) {
      this.closeActionsMenu();
    }
  }

  openFilters() {
    this.showFilters.set(true);
  }

  closeFilters() {
    this.showFilters.set(false);
  }

  toggleFilters() {
    this.showFilters.update(v => !v);
  }

  toggleActionsMenu() {
    this.showActionsMenu.set(!this.showActionsMenu());
  }

  closeActionsMenu() {
    this.showActionsMenu.set(false);
  }

  toggleQuickPending() {
    const current = this.statusFilter();
    if (current.includes('pendiente')) {
      const next = current.filter(v => v !== 'pendiente');
      this.statusFilter.set(next.length === 0 ? ['all'] : next);
    } else {
      const withoutAll = current.filter(v => v !== 'all');
      this.statusFilter.set([...withoutAll, 'pendiente']);
    }
  }

  toggleQuickUnpaid() {
    const current = this.paymentStatusFilter();
    if (current.includes('pendiente')) {
      const next = current.filter(v => v !== 'pendiente');
      this.paymentStatusFilter.set(next.length === 0 ? ['all'] : next);
    } else {
      const withoutAll = current.filter(v => v !== 'all');
      this.paymentStatusFilter.set([...withoutAll, 'pendiente']);
    }
  }

  removeBadge(badge: ActiveFilterBadge) {
    if (badge.type === 'date') {
      this.setDateFilter('today');
    } else if (badge.type === 'status') {
      const current = this.statusFilter().filter(v => v !== badge.value);
      this.statusFilter.set(current.length === 0 ? ['all'] : current);
    } else if (badge.type === 'payment') {
      const current = this.paymentStatusFilter().filter(v => v !== badge.value);
      this.paymentStatusFilter.set(current.length === 0 ? ['all'] : current);
    }
  }

  clearAllFilters() {
    this.setDateFilter('today');
    this.statusFilter.set(['all']);
    this.paymentStatusFilter.set(['all']);
    this.searchQuery.set('');
  }

  selectQuickFilter(target: 'pending' | 'unpaid' | 'delivered') {
    if (this.activeQuickFilter() === target) {
      this.statusFilter.set(['all']);
      this.paymentStatusFilter.set(['all']);
      return;
    }
    if (target === 'pending') {
      this.statusFilter.set(['pendiente', 'confirmado']);
      this.paymentStatusFilter.set(['all']);
    } else if (target === 'unpaid') {
      this.statusFilter.set(['all']);
      this.paymentStatusFilter.set(['pendiente', 'parcial']);
    } else if (target === 'delivered') {
      this.statusFilter.set(['entregado']);
      this.paymentStatusFilter.set(['all']);
    }
  }

  executeBulkDeliver() {
    this.closeActionsMenu();
    this.bulkUpdateStatus('pedido', 'entregado');
  }

  executeBulkPay() {
    this.closeActionsMenu();
    this.bulkUpdateStatus('pago', 'pagado');
  }

  serviceTypeFilteredOrders = computed(() => {
    const all = this.orders();
    const t = this.selectedTypeId();
    if (t == null) return all;
    return all.filter(o => o.tipo_servicio_id === t);
  });

  filtered = computed(() => {
    let list = this.serviceTypeFilteredOrders();

    const sf = this.statusFilter();
    if (sf.length > 0 && !sf.includes('all')) {
      list = list.filter(o => sf.includes(o.estado_pedido as any));
    }

    const pf = this.paymentStatusFilter();
    if (pf.length > 0 && !pf.includes('all')) {
      list = list.filter(o => pf.includes(o.estado_pago as any));
    }

    const q = this.searchQuery().trim().toLowerCase().replace(/^#/, '');
    if (q) {
      list = list.filter(o => {
        const folio = String(o.numero_orden ?? '').toLowerCase();
        const id = String(o.id ?? '').toLowerCase();
        const mesa = String(o.numero_mesa ?? '').toLowerCase();
        const nota = String(o.nota_general ?? '').toLowerCase();
        return folio.includes(q) || id.includes(q) || mesa.includes(q) || nota.includes(q);
      });
    }

    return list;
  });

  selectedServiceName = computed(() => {
    const id = this.selectedTypeId();
    if (id == null) return 'Todas las órdenes';
    const s = this.serviceTypes().find(st => st.id === id);
    return s ? s.nombre : 'Todas las órdenes';
  });

  pendingCount = computed(() => {
    const orders = this.serviceTypeFilteredOrders();
    return orders.filter(o => o.estado_pedido === 'pendiente' || o.estado_pedido === 'confirmado').length;
  });

  unpaidCount = computed(() => {
    const orders = this.serviceTypeFilteredOrders();
    return orders.filter(o => o.estado_pago === 'pendiente' && o.estado_pedido !== 'cancelado').length;
  });

  deliveredCount = computed(() => {
    const orders = this.serviceTypeFilteredOrders();
    return orders.filter(o => o.estado_pedido === 'entregado').length;
  });

  activeOrdersCount = computed(() => {
    const orders = this.orders();
    return orders.filter(o => o.estado_pedido !== 'entregado' && o.estado_pedido !== 'cancelado').length;
  });

  pendingOrdersCount = computed(() => {
    const orders = this.orders();
    return orders.filter(o => o.estado_pedido === 'pendiente' || o.estado_pedido === 'confirmado').length;
  });

  setStatusFilter(value: OrderStatusFilterValue[]) {
    this.statusFilter.set(value);
  }

  setPaymentFilter(value: PaymentStatusFilterValue[]) {
    this.paymentStatusFilter.set(value);
  }

  goToRequests() {
    this.router.navigate(['/orders/requests']);
  }


  ngOnInit(): void {
    this.loadTypes();
    this.applyDateFilter();
    this.ordersService.subscribeRealtime();
    this.ordersRequestsService.loadRequests();
    this.ordersRequestsService.subscribeRealtime();
    void this.cashRegisterService.ensureLoaded();
  }

  ngOnDestroy(): void {
    this.ordersService.unsubscribeRealtime();
    this.ordersRequestsService.unsubscribeRealtime();
    if (this.overlayLock.isLocked()) {
      this.overlayLock.unlock();
    }
  }

  async loadTypes() {
    const { data, error } = await this.ordersService.getServiceTypes();
    if (!error) {
      this.serviceTypes.set((data ?? []) as ServiceType[]);
    }
  }

  applyDateFilter() {
    const type = this.dateFilterType();
    let start = '';
    let end = new Date().toISOString();

    const now = new Date();

    if (type === 'today') {
      const d = new Date();
      d.setHours(0, 0, 0, 0);
      start = d.toISOString();
    } else if (type === 'week') {
      const d = new Date();
      d.setDate(d.getDate() - 7);
      start = d.toISOString();
    } else if (type === 'month') {
      const d = new Date();
      d.setMonth(d.getMonth() - 1);
      start = d.toISOString();
    } else if (type === 'custom') {
      if (this.customStartDate()) start = new Date(this.customStartDate()).toISOString();
      if (this.customEndDate()) {
        const ed = new Date(this.customEndDate());
        ed.setHours(23, 59, 59, 999);
        end = ed.toISOString();
      }
    }

    if (start) {
      this.ordersService.loadOrders({ start, end });
    } else {
      this.ordersService.loadOrders();
    }
  }

  setDateFilter(type: 'today' | 'week' | 'month' | 'custom') {
    this.dateFilterType.set(type);
    if (type !== 'custom') {
      this.applyDateFilter();
    }
  }

  selectType(id: number | null) {
    this.selectedTypeId.set(id);
  }

  toggleActiveOrderMobile(id: number | string) {
    if (this.activeOrderIdMobile() === id) {
      this.activeOrderIdMobile.set(null);
    } else {
      this.activeOrderIdMobile.set(id);
    }
  }

  refresh() {
    this.applyDateFilter();
  }

  async updateOrderStatus(order: any, newStatus: OrderStatus) {
    const oldStatus = order.estado_pedido;
    const oldCloseDate = order.fecha_cierre;
    const newCloseDate = newStatus === 'entregado' ? new Date().toISOString() : undefined;

    order.estado_pedido = newStatus;
    order.fecha_cierre = newCloseDate;
    
    this.orders.set([...this.orders()]);

    try {
      const { error } = await this.ordersService.updateOrderStatus(order.id, newStatus, newCloseDate ?? null);
      if (error) throw error;
      this.feedback.showSuccess(`Pedido ${newStatus}`);
    } catch (err: any) {
      order.estado_pedido = oldStatus;
      order.fecha_cierre = oldCloseDate;
      this.orders.set([...this.orders()]);
      this.feedback.showError(err?.message || 'Error al actualizar pedido');
      this.logger.error('Error updating status', err, 'OrdersByService');
    }
  }

  async updatePaymentStatus(order: any, newStatus: PaymentStatus) {
    if (order.estado_pago === 'parcial' && newStatus === 'pagado') {
      this.router.navigate(['/orders', order.id], { queryParams: { openPayment: '1' } });
      return;
    }

    const oldStatus = order.estado_pago;
    order.estado_pago = newStatus;
    this.orders.set([...this.orders()]);

    try {
      const { error } = await this.ordersService.updatePaymentStatus(order.id, newStatus);
      if (error) throw error;
      this.feedback.showSuccess(`Pago ${newStatus}`);
      if (newStatus === 'pagado') {
        void this.cashRegisterService.refreshActiveState();
      }
    } catch (err: any) {
      order.estado_pago = oldStatus;
      this.orders.set([...this.orders()]);
      this.feedback.showError(err?.message || 'Error al actualizar pago');
      this.logger.error('Error updating payment', err, 'OrdersByService');
    }
  }

  navigateToOrderDetail(order: any) {
    this.router.navigate(['/orders', order.id]);
  }

  createNewOrder() {
    this.ordersService.editingOrderId.set(null);
    this.ordersService.clearCart();
    this.router.navigate(['/orders/new']);
  }

  printQuickTicket(orderId: number | string, type: 'account' | 'kitchen' = 'account') {
    this.quickPrintType.set(type);
    this.quickPrintOrderId.set(orderId);
    this.showQuickPrintModal.set(true);
  }

  async shareOrderTicketPDF(orderId: number | string) {
    try {
      const data = await this.ticketService.getTicketData(Number(orderId));
      if (data) {
        await this.ticketService.shareTicketPDF(data);
      } else {
        this.feedback.showError('No se pudieron obtener los datos de la orden');
      }
    } catch (err) {
      this.logger.error('Error sharing PDF from order card', err, 'OrdersByService');
      this.feedback.showError('Error al generar o compartir el comprobante');
    }
  }

  async onTicketReady() {
    const id = this.quickPrintOrderId();
    if (id) {
      const data = await this.ticketService.getTicketData(Number(id));
      if (data) {
        this.ticketService.printTicket(data, this.quickPrintType());
      }
    }
  }

  private filterBulkEligibleOrders<T extends { id: number; estado_pedido: string; estado_pago: string }>(
    orders: T[],
    type: 'pedido' | 'pago',
    status: OrderStatus | PaymentStatus
  ): T[] {
    if (type === 'pedido') {
      if (status === 'entregado') {
        return orders.filter(o => o.estado_pedido !== 'entregado' && o.estado_pedido !== 'cancelado');
      }
      return orders.filter(o => o.estado_pedido !== 'cancelado');
    }

    if (status === 'pagado') {
      return orders.filter(o => o.estado_pago === 'pendiente' && o.estado_pedido !== 'cancelado');
    }

    return orders.filter(o => o.estado_pedido !== 'cancelado');
  }

  async bulkUpdateStatus(type: 'pedido' | 'pago', status: OrderStatus | PaymentStatus) {
    const eligibleOrders = this.filterBulkEligibleOrders(this.filtered(), type, status);
    if (eligibleOrders.length === 0) return;

    const ids = eligibleOrders.map(o => o.id);
    const newCloseDate = status === 'entregado' ? new Date().toISOString() : undefined;

    try {
      const shiftId = status === 'pagado' ? this.cashRegisterService.defaultChargeShiftId() : null;
      const response = type === 'pedido'
        ? await this.ordersService.bulkUpdateOrderStatus(ids, status as OrderStatus, newCloseDate ?? null)
        : shiftId != null
          ? await this.ordersService.bulkUpdatePaymentStatus(ids, status as PaymentStatus, shiftId)
          : await this.ordersService.bulkUpdatePaymentStatus(ids, status as PaymentStatus);

      if (response.error) throw response.error;
      if (type === 'pago' && status === 'pagado') {
        void this.cashRegisterService.refreshActiveState();
      }

      const updatedIds = Array.isArray(response.data?.['updated_ids'])
        ? response.data['updated_ids'].map((id: unknown) => Number(id))
        : [];

      if (updatedIds.length > 0) {
        const updatedSet = new Set(updatedIds);
        this.orders.update(all => all.map(o => {
          if (!updatedSet.has(o.id)) {
            return o;
          }
          if (type === 'pedido') {
            return { ...o, estado_pedido: status as OrderStatus, fecha_cierre: newCloseDate ?? o.fecha_cierre };
          }
          return { ...o, estado_pago: status as PaymentStatus };
        }));
      }

      if (updatedIds.length < ids.length) {
        this.feedback.showSuccess(
          `Actualización parcial: ${updatedIds.length} de ${ids.length} órdenes actualizadas.`
        );
      } else {
        this.feedback.showSuccess('Actualización masiva completada');
      }
    } catch (err: any) {
      this.feedback.showError(err?.message || 'Error en actualización masiva');
    }
  }

  async loadMoreOrdersKeyset(): Promise<void> {
    await this.ordersService.loadMoreOrdersKeyset(30);
  }
}
