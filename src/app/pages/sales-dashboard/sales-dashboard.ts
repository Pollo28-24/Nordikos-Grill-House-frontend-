import { Component, PLATFORM_ID, inject, signal, computed, effect } from '@angular/core';
import { CommonModule, DecimalPipe, DatePipe, Location, isPlatformBrowser } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { LucideAngularModule } from 'lucide-angular';
import { Router, RouterLink } from '@angular/router';
import { OrdersService } from '@core/services/orders.service';
import { CashRegisterService } from '@core/services/cash-register.service';
import { InventoryApi } from '@core/api/inventory.api';
import type { VentasResumenResponse } from '@core/models/cash-register.model';
import type { MarginsReportResponse } from '@core/models/inventory.model';
import { SalesKpis } from './components/sales-kpis/sales-kpis';
import { SalesBreakdown } from './components/sales-breakdown/sales-breakdown';
import { SalesTransactions } from './components/sales-transactions/sales-transactions';

const MEXICO_CITY_TZ = 'America/Mexico_City';

function getMexicoCityDateYmd(date: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: MEXICO_CITY_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

function mexicoCityDayToUtcIso(ymd: string, endOfDay: boolean): string {
  const [year, month, day] = ymd.split('-').map(Number);
  const probeUtc = new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
  const tzPart = new Intl.DateTimeFormat('en-US', {
    timeZone: MEXICO_CITY_TZ,
    timeZoneName: 'shortOffset',
  })
    .formatToParts(probeUtc)
    .find((p) => p.type === 'timeZoneName')?.value;
  const match = tzPart?.match(/GMT([+-]\d{1,2})(?::?(\d{2}))?/i);
  const offsetHours = match ? Number(match[1]) : -6;
  const offsetMins = match?.[2] ? Math.sign(offsetHours || -1) * Number(match[2]) : 0;
  const totalOffsetMs = (offsetHours * 60 + offsetMins) * 60 * 1000;

  const targetLocalMs = endOfDay
    ? Date.UTC(year, month - 1, day, 23, 59, 59, 999)
    : Date.UTC(year, month - 1, day, 0, 0, 0, 0);

  return new Date(targetLocalMs - totalOffsetMs).toISOString();
}

function addDaysYmd(ymd: string, deltaDays: number): string {
  const [year, month, day] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(year, month - 1, day + deltaDays, 12, 0, 0));
  return dt.toISOString().slice(0, 10);
}

@Component({
  selector: 'app-sales-dashboard',
  standalone: true,
  imports: [
    CommonModule, 
    FormsModule, 
    LucideAngularModule,
    RouterLink,
    SalesKpis,
    SalesBreakdown,
    SalesTransactions
  ],
  templateUrl: './sales-dashboard.html'
})
export class SalesDashboard {
  private ordersService = inject(OrdersService);
  private cashRegisterService = inject(CashRegisterService, { optional: true });
  private inventoryApi = inject(InventoryApi, { optional: true });
  private platformId = inject(PLATFORM_ID);
  private router = inject(Router);
  private location = inject(Location);
  readonly serverSummary = signal<VentasResumenResponse | null>(null);
  readonly marginReport = signal<MarginsReportResponse | null>(null);
  
  // State (default 'today' evita pedir todo el historial y truncar en .limit)
  selectedDateRange = signal<'today' | 'week' | 'month' | 'custom' | 'all'>('today');
  customStartDate = signal<string>(getMexicoCityDateYmd());
  customEndDate = signal<string>(getMexicoCityDateYmd());
  selectedServiceType = signal<'all' | 'mesa' | 'llevar' | 'delivery'>('all');
  
  // Data from service
  loading = this.ordersService.loadingOrders;
  allOrders = this.ordersService.orders;
  
  // Derived state: All orders for the list (including cancelled)
  ordersForList = computed(() => {
    return this.allOrders();
  });

  // Órdenes cobradas reales (excluye canceladas y pendientes por cobrar)
  paidOrders = computed(() => {
    return this.allOrders().filter(o => o.estado_pedido !== 'cancelado' && o.estado_pago === 'pagado');
  });

  // Cuentas activas aún pendientes o parciales por cobrar
  pendingCollectionOrders = computed(() => {
    return this.allOrders().filter(o => o.estado_pedido !== 'cancelado' && (o.estado_pago === 'pendiente' || o.estado_pago === 'parcial'));
  });

  // Retrocompatibilidad interna: ingresos reales basados solo en órdenes cobradas
  validOrders = computed(() => this.paidOrders());
  
  // Filtered by service type for the UI list
  filteredOrders = computed(() => {
    let orders = this.ordersForList();
    const service = this.selectedServiceType();
    
    if (service !== 'all') {
      const serviceNameMap: Record<string, string> = {
        'mesa': 'Mesa',
        'llevar': 'Para Llevar',
        'delivery': 'Delivery'
      };
      const targetName = serviceNameMap[service] || service;
      orders = orders.filter(o => 
        o.tipo_servicio_nombre.toLowerCase().includes(targetName.toLowerCase()) || 
        o.tipo_servicio_nombre.toLowerCase().includes(service)
      );
    }
    
    // Sort by date descending
    return [...orders].sort((a, b) => new Date(b.fecha_creacion).getTime() - new Date(a.fecha_creacion).getTime());
  });
  
  // KPIs - Ingresos cobrados reales + Propina cobrada + Por cobrar (respaldados por RPC si está disponible)
  totalRevenue = computed(() => {
    const srv = this.serverSummary();
    if (srv) return Number(srv.kpis?.total_ingresos_cobrados || 0);
    return this.allOrders()
      .filter(o => o.estado_pedido !== 'cancelado' && (o.estado_pago === 'pagado' || o.estado_pago === 'parcial'))
      .reduce((acc, order) => {
        const cobrado = order.estado_pago === 'parcial'
          ? Number(order.total_pagado || 0) + Number(order.propina || 0)
          : Number(order.total || 0);
        return acc + cobrado;
      }, 0);
  });

  totalTips = computed(() => {
    const srv = this.serverSummary();
    if (srv) return Number(srv.kpis?.total_propinas || 0);
    return this.paidOrders().reduce((acc, order) => acc + Number(order.propina || 0), 0);
  });

  totalDiscounts = computed(() => {
    const srv = this.serverSummary();
    if (srv) return Number(srv.kpis?.total_descuentos || 0);
    return this.allOrders()
      .filter(o => o.estado_pedido !== 'cancelado')
      .reduce((acc, order) => acc + Number(order.total_descuentos || 0), 0);
  });

  partialOrdersCount = computed(() => {
    const srv = this.serverSummary();
    if (srv) return Number(srv.kpis?.ordenes_parciales || 0);
    return this.allOrders().filter(o => o.estado_pedido !== 'cancelado' && o.estado_pago === 'parcial').length;
  });

  pendingCollectionAmount = computed(() => {
    const srv = this.serverSummary();
    if (srv) return Number(srv.kpis?.monto_por_cobrar || 0);
    return this.pendingCollectionOrders().reduce((acc, order) => {
      const neto = Math.max(0, Number(order.total || 0) - Number(order.propina || 0));
      const pagado = Number(order.total_pagado || 0);
      return acc + Math.max(0, neto - pagado);
    }, 0);
  });

  pendingCollectionCount = computed(() => {
    const srv = this.serverSummary();
    if (srv) return Number(srv.kpis?.ordenes_pendientes_cobro || 0);
    return this.pendingCollectionOrders().length;
  });

  totalOrdersCount = computed(() => {
    const srv = this.serverSummary();
    if (srv) return Number(srv.kpis?.ordenes_pagadas || 0);
    return this.paidOrders().length;
  });

  averageTicket = computed(() => {
    const srv = this.serverSummary();
    if (srv) return Number(srv.kpis?.ticket_promedio || 0);
    const count = this.totalOrdersCount();
    return count > 0 ? this.totalRevenue() / count : 0;
  });

  paymentMethodsBreakdown = computed(() => this.serverSummary()?.desglose_metodos_pago ?? []);
  arqueosAuditSummary = computed(() => this.serverSummary()?.resumen_arqueos ?? null);

  netRevenueWithoutTips = computed(() => {
    const srv = this.serverSummary();
    if (srv?.kpis?.ingreso_neto_sin_propina !== undefined) {
      return Number(srv.kpis.ingreso_neto_sin_propina || 0);
    }
    return Math.max(0, this.totalRevenue() - this.totalTips());
  });

  cancelledOrdersCount = computed(() => {
    const srv = this.serverSummary();
    if (srv?.kpis?.ordenes_canceladas !== undefined) {
      return Number(srv.kpis.ordenes_canceladas || 0);
    }
    return this.allOrders().filter(o => o.estado_pedido === 'cancelado').length;
  });

  refundedOrdersCount = computed(() => {
    const srv = this.serverSummary();
    if (srv?.kpis?.ordenes_reembolsadas !== undefined) {
      return Number(srv.kpis.ordenes_reembolsadas || 0);
    }
    return this.allOrders().filter(o => o.estado_pago === 'reembolsado').length;
  });
  
  // Breakdown - Solo órdenes cobradas reales
  serviceBreakdown = computed(() => {
    const orders = this.paidOrders(); 
    const breakdown = {
      mesa: { total: 0, count: 0, percentage: 0 },
      llevar: { total: 0, count: 0, percentage: 0 },
      delivery: { total: 0, count: 0, percentage: 0 }
    };
    
    let totalAll = 0;
    
    orders.forEach(o => {
      const name = o.tipo_servicio_nombre.toLowerCase();
      const total = Number(o.total);
      totalAll += total;
      
      if (name.includes('mesa')) {
        breakdown.mesa.total += total;
        breakdown.mesa.count += 1;
      } else if (name.includes('llevar')) {
        breakdown.llevar.total += total;
        breakdown.llevar.count += 1;
      } else if (name.includes('delivery')) {
        breakdown.delivery.total += total;
        breakdown.delivery.count += 1;
      }
    });
    
    if (totalAll > 0) {
      breakdown.mesa.percentage = Math.round((breakdown.mesa.total / totalAll) * 100);
      breakdown.llevar.percentage = Math.round((breakdown.llevar.total / totalAll) * 100);
      breakdown.delivery.percentage = Math.round((breakdown.delivery.total / totalAll) * 100);
    }
    
    return breakdown;
  });
  
  constructor() {
    effect((onCleanup) => {
      // Read signal synchronously to track dependency
      const range = this.selectedDateRange();
      // Allow current execution context to complete before triggering reload
      const timer = setTimeout(() => this.loadDataForRange(range));
      onCleanup(() => clearTimeout(timer));
    });
  }
  
  goBack() {
    if (typeof window !== 'undefined' && window.history.length > 1) {
      this.location.back();
    } else {
      this.router.navigate(['/orders']);
    }
  }

  setRange(range: 'today' | 'week' | 'month' | 'custom' | 'all') {
    this.selectedDateRange.set(range);
  }
  
  applyCustomDate() {
    if (this.selectedDateRange() === 'custom') {
      this.loadDataForRange('custom');
    }
  }
  
  setServiceType(type: 'all' | 'mesa' | 'llevar' | 'delivery') {
    this.selectedServiceType.set(type);
  }
  
  private loadDataForRange(range: 'today' | 'week' | 'month' | 'custom' | 'all') {
    if (range === 'all') {
      this.ordersService.loadOrders();
      void this.fetchServerSummary(null, null);
      void this.fetchMarginReport(null, null);
      return;
    }

    const todayYmd = getMexicoCityDateYmd();
    let startYmd: string | null = todayYmd;
    let endYmd: string | null = todayYmd;
    let startStr = mexicoCityDayToUtcIso(todayYmd, false);
    let endStr = mexicoCityDayToUtcIso(todayYmd, true);

    if (range === 'week') {
      const [y, m, d] = todayYmd.split('-').map(Number);
      const dayOfWeek = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
      const diffToMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
      const mondayYmd = addDaysYmd(todayYmd, diffToMonday);
      startYmd = mondayYmd;
      endYmd = todayYmd;
      startStr = mexicoCityDayToUtcIso(mondayYmd, false);
      endStr = mexicoCityDayToUtcIso(todayYmd, true);
    } else if (range === 'month') {
      const [y, m] = todayYmd.split('-').map(Number);
      const firstOfMonth = `${y}-${String(m).padStart(2, '0')}-01`;
      const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
      const lastOfMonth = `${y}-${String(m).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
      startYmd = firstOfMonth;
      endYmd = lastOfMonth;
      startStr = mexicoCityDayToUtcIso(firstOfMonth, false);
      endStr = mexicoCityDayToUtcIso(lastOfMonth, true);
    } else if (range === 'custom') {
      const customStart = this.customStartDate();
      const customEnd = this.customEndDate();
      startYmd = customStart || null;
      endYmd = customEnd || null;
      if (customStart) {
        startStr = mexicoCityDayToUtcIso(customStart, false);
      }
      if (customEnd) {
        endStr = mexicoCityDayToUtcIso(customEnd, true);
      }
    }

    this.ordersService.loadOrders({ start: startStr, end: endStr });
    void this.fetchServerSummary(startStr, endStr);
    void this.fetchMarginReport(startYmd, endYmd);
  }

  private async fetchServerSummary(fechaInicio: string | null, fechaFin: string | null) {
    if (!isPlatformBrowser(this.platformId) || !this.cashRegisterService) return;
    const res = await this.cashRegisterService.getSalesSummary({ fechaInicio, fechaFin });
    if (!res.error && res.data) {
      this.serverSummary.set(res.data);
    }
  }

  private async fetchMarginReport(fechaInicio: string | null, fechaFin: string | null) {
    if (!isPlatformBrowser(this.platformId) || !this.inventoryApi) return;
    try {
      const res = await this.inventoryApi.getProductMargins(fechaInicio, fechaFin);
      if (!res.error && res.data?.resumen) {
        this.marginReport.set(res.data);
      } else {
        this.marginReport.set(null);
      }
    } catch {
      this.marginReport.set(null);
    }
  }
}
// Trigger rebuild for Angular compiler watch mode after kpis fix
