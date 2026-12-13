import { provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import {
  LucideAngularModule,
  ChevronLeft,
  TrendingUp,
  Loader2,
  CreditCard,
  Wallet,
  PieChart,
  DollarSign,
  ShoppingBag,
  Receipt,
  Clock,
  CheckCircle,
  CheckCircle2,
  Percent,
  Inbox,
  Utensils,
  ShoppingCart,
  Bike,
  Filter,
  Search,
  ChevronRight,
  Printer,
  Share2,
  Ban,
} from 'lucide-angular';
import { SalesDashboard } from '../sales-dashboard/sales-dashboard';
import { OrdersService } from '@core/services/orders.service';
import { CashRegisterService } from '@core/services/cash-register.service';
import { InventoryApi } from '@core/api/inventory.api';

describe('Entregable B2 (F4-UI): SalesDashboard Rentabilidad Real y Degradación Pre-Deploy', () => {
  let inventoryApiSpy: jasmine.SpyObj<InventoryApi>;

  beforeEach(async () => {
    inventoryApiSpy = jasmine.createSpyObj<InventoryApi>('InventoryApi', ['getProductMargins']);

    await TestBed.configureTestingModule({
      imports: [
        SalesDashboard,
        LucideAngularModule.pick({
          ChevronLeft,
          TrendingUp,
          Loader2,
          CreditCard,
          Wallet,
          PieChart,
          DollarSign,
          ShoppingBag,
          Receipt,
          Clock,
          CheckCircle,
          CheckCircle2,
          Percent,
          Inbox,
          Utensils,
          ShoppingCart,
          Bike,
          Filter,
          Search,
          ChevronRight,
          Printer,
          Share2,
          Ban,
        }),
      ],
      providers: [
        provideZonelessChangeDetection(),
        provideRouter([]),
        {
          provide: OrdersService,
          useValue: {
            loadingOrders: signal(false),
            orders: signal([]),
            loadOrders: jasmine.createSpy('loadOrders'),
          },
        },
        {
          provide: CashRegisterService,
          useValue: {
            getSalesSummary: jasmine.createSpy('getSalesSummary').and.resolveTo({ data: null, error: null }),
          },
        },
        { provide: InventoryApi, useValue: inventoryApiSpy },
      ],
    }).compileComponents();
  });

  it('renderiza sección de Utilidad Bruta y Margen % cuando obtener_margenes_productos_v1 responde datos', async () => {
    inventoryApiSpy.getProductMargins.and.resolveTo({
      data: {
        status: 'success',
        resumen: {
          fecha_inicio: '2026-12-01',
          fecha_fin: '2026-12-13',
          ingreso_neto: 5400,
          costo_ventas: 1800,
          utilidad_bruta: 3600,
          margen_bruto_pct: 66.67,
        },
        productos: [
          {
            producto_id: 1,
            variante_id: null,
            nombre_producto: 'Burger Vikinga',
            unidades_vendidas: 30,
            ingreso_neto: 5400,
            costo_ventas: 1800,
            utilidad_bruta: 3600,
            margen_bruto_pct: 66.67,
          },
        ],
      },
      error: null,
    });

    const fixture = TestBed.createComponent(SalesDashboard);
    fixture.detectChanges();
    await new Promise((r) => setTimeout(r, 30));
    fixture.detectChanges();

    const section = fixture.nativeElement.querySelector('[data-testid="sales-margin-section"]');
    expect(section).toBeTruthy();
    expect(section.textContent).toContain('Burger Vikinga');
    expect(section.textContent).toContain('3,600.00');
  });

  it('degrada silenciosamente ocultando el bloque de márgenes cuando la RPC F4 aún no existe en remoto', async () => {
    inventoryApiSpy.getProductMargins.and.resolveTo({
      data: null,
      error: { code: 'PGRST202', message: 'Could not find the function obtener_margenes_productos_v1' } as any,
    });

    const fixture = TestBed.createComponent(SalesDashboard);
    fixture.detectChanges();
    await new Promise((r) => setTimeout(r, 30));
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('[data-testid="sales-margin-section"]')).toBeNull();
  });
});
