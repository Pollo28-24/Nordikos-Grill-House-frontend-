import { Component, provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  LucideAngularModule,
  PackageSearch,
  RefreshCw,
  AlertTriangle,
  WifiOff,
  Plus,
  Pencil,
  Trash2,
} from 'lucide-angular';
import { InventoryPage } from './inventory';
import { InventoryService } from '@core/services/inventory.service';
import { ProductsService } from '@core/services/products.service';
import { ModifiersService } from '@core/services/modifiers/modifiers.service';
import { ToastService } from '@core/services/toast.service';
import { Navbar } from '@shared/components/navbar/navbar';

@Component({ selector: 'app-navbar', standalone: true, template: '' })
class MockNavbarComponent {}

describe('Entregable B2 (F4-UI): InventoryPage (/inventory)', () => {
  let canManageSig: ReturnType<typeof signal<boolean>>;
  let schemaPendingSig: ReturnType<typeof signal<boolean>>;
  let usingOfflineSig: ReturnType<typeof signal<boolean>>;
  let invServiceMock: any;

  beforeEach(async () => {
    canManageSig = signal(true);
    schemaPendingSig = signal(false);
    usingOfflineSig = signal(false);

    invServiceMock = {
      categories: signal([{ id: 1, sucursal_id: 1, nombre: 'Proteínas', orden: 1 }]),
      suppliers: signal([{ id: 1, sucursal_id: 1, nombre: 'Proveedor Uno', dias_credito: 0, activo: true }]),
      insumos: signal([
        {
          id: 5,
          sucursal_id: 1,
          categoria_id: 1,
          proveedor_preferido_id: 1,
          nombre: 'Arrachera Marinada',
          sku: 'ARR-1',
          unidad_medida: 'g',
          stock_actual: 100,
          stock_minimo: 400,
          stock_optimo: 1000,
          costo_promedio_ponderado: 0.35,
          ultimo_costo_compra: 0.35,
          merma_estandar_pct: 15,
          estado_stock: 'bajo_minimo',
          activo: true,
        },
      ]),
      subproductos: signal([]),
      recetas: signal([]),
      compras: signal([]),
      kardex: signal([]),
      conteos: signal([]),
      wasteInsumos: signal([
        {
          id: 5,
          nombre: 'Arrachera Marinada',
          unidad_medida: 'g',
          stock_actual: 100,
          stock_minimo: 400,
          estado_stock: 'bajo_minimo',
          merma_estandar_pct: 15,
        },
      ]),
      loading: signal(false),
      saving: signal(false),
      error: signal<string | null>(null),
      schemaPending: schemaPendingSig,
      usingOfflineSnapshot: usingOfflineSig,
      canManageInventory: canManageSig,
      lowStockInsumos: () => invServiceMock.insumos(),
      outOfStockCount: signal(0),
      lowStockCount: signal(1),
      loadDashboard: jasmine.createSpy('loadDashboard').and.resolveTo(),
      registerWaste: jasmine.createSpy('registerWaste').and.resolveTo({ success: true }),
    };

    await TestBed.configureTestingModule({
      imports: [
        InventoryPage,
        LucideAngularModule.pick({
          PackageSearch,
          RefreshCw,
          AlertTriangle,
          WifiOff,
          Plus,
          Pencil,
          Trash2,
        }),
      ],
      providers: [
        provideZonelessChangeDetection(),
        { provide: InventoryService, useValue: invServiceMock },
        {
          provide: ProductsService,
          useValue: {
            products: signal([]),
          },
        },
        {
          provide: ModifiersService,
          useValue: {
            modifiers: signal([]),
            reloadAll: jasmine.createSpy('reloadAll'),
          },
        },
        { provide: ToastService, useValue: jasmine.createSpyObj<ToastService>('ToastService', ['show']) },
      ],
    })
      .overrideComponent(InventoryPage, {
        remove: { imports: [Navbar] },
        add: { imports: [MockNavbarComponent] },
      })
      .compileComponents();
  });

  it('muestra pestañas completas y alertas de stock mínimo para admin/gerente', () => {
    const fixture = TestBed.createComponent(InventoryPage);
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('[data-testid="inventory-manager-tabs"]')).toBeTruthy();
    expect(fixture.nativeElement.querySelector('[data-testid="inventory-alerts-banner"]')).toBeTruthy();
    expect(fixture.nativeElement.querySelector('[data-testid="inventory-insumos-panel"]')).toBeTruthy();
  });

  it('restringe a cocinero/operativo únicamente al formulario de Mermas Operativas sin costos', () => {
    canManageSig.set(false);
    const fixture = TestBed.createComponent(InventoryPage);
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('[data-testid="inventory-manager-tabs"]')).toBeNull();
    expect(fixture.nativeElement.querySelector('[data-testid="inventory-insumos-panel"]')).toBeNull();
    expect(fixture.nativeElement.querySelector('[data-testid="inventory-merma-panel"]')).toBeTruthy();
  });

  it('muestra banner informativo no bloqueante cuando schemaPending = true', () => {
    schemaPendingSig.set(true);
    const fixture = TestBed.createComponent(InventoryPage);
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('[data-testid="inventory-schema-pending-banner"]')).toBeTruthy();
  });
});
