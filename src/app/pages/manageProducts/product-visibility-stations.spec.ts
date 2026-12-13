import { ApplicationRef, Component, PLATFORM_ID, provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import {
  LucideAngularModule,
  Edit3,
  PlusCircle,
  X,
  Info,
  Trash2,
  Upload,
  Check,
  Eye,
  EyeOff,
  ChefHat,
  Tag,
  Lock,
  HelpCircle,
  GripVertical,
  ChevronUp,
  ChevronDown,
  Plus,
  Loader2,
  Search,
  AlertCircle,
  UserCheck,
  User,
  Receipt,
  Settings,
  UserPlus,
  ShoppingCart,
} from 'lucide-angular';
import { PUBLIC_PRODUCT_COLS, STAFF_PRODUCT_COLS } from '@core/api/products.api';
import { ProductsService } from '@core/services/products.service';
import { CategoriesService } from '@core/services/categories.service';
import { CategoriesApi } from '@core/api/categories.api';
import { OrdersService } from '@core/services/orders.service';
import { NewOrderProducts } from '@pages/orders/new-order/products/products';
import { PublicMenu } from '@pages/public-menu/public-menu';
import { ProductFormModal } from './product-form-modal/product-form-modal';
import { UserFeedbackService } from '@core/services/user-feedback.service';
import { LoggerService } from '@core/services/logger.service';
import { AuthService } from '@auth/data-access/auth.services';
import { SupabaseService } from '@shared/data-access/supabase.service';
import { SupabaseStorageService } from '@core/services/supabase-storage.service';
import { PublicCartService } from '@core/services/public-cart.service';
import { ClientOrdersService } from '@core/services/client-orders.service';
import { CustomerAccountService } from '@core/services/customer-account.service';
import { QrTableSessionService } from '@core/services/qr-table-session.service';

@Component({ selector: 'app-product-card', standalone: true, template: '' })
class StubPosProductCardComponent {}

@Component({ selector: 'app-product-customizer-modal', standalone: true, template: '' })
class StubPosCustomizerComponent {}

describe('Entregable A3 (UI-3): Visibilidad Dual (visible_pos / visible_menu_web) y Estaciones', () => {
  it('mantiene aislamiento estricto de columnas entre PUBLIC_PRODUCT_COLS y STAFF_PRODUCT_COLS sin costo ni sku', () => {
    expect(PUBLIC_PRODUCT_COLS).toContain('visible_menu_web');
    expect(PUBLIC_PRODUCT_COLS).toContain('tiempo_preparacion_min');
    expect(PUBLIC_PRODUCT_COLS).not.toContain('visible_pos');
    expect(PUBLIC_PRODUCT_COLS).not.toContain('estacion_cocina_id');
    expect(PUBLIC_PRODUCT_COLS).not.toContain('costo');
    expect(PUBLIC_PRODUCT_COLS).not.toContain('sku');

    expect(STAFF_PRODUCT_COLS).toContain('visible_pos');
    expect(STAFF_PRODUCT_COLS).toContain('estacion_cocina_id');
    expect(STAFF_PRODUCT_COLS).not.toContain('costo');
    expect(STAFF_PRODUCT_COLS).not.toContain('sku');
  });

  it('producto con visible_menu_web = false y visible_pos = true aparece en NewOrderProducts y queda oculto en PublicMenu', async () => {
    const dualProducts = signal([
      {
        id: '10',
        categoria_id: '4',
        nombre: 'Pechuga Especial POS',
        descripcion: 'Solo para venta en salón',
        precio: 140,
        price_type: 'simple',
        disponible: true,
        visible: false,
        visible_menu_web: false,
        visible_pos: true,
        created_at: '',
        updated_at: '',
      },
      {
        id: '11',
        categoria_id: '4',
        nombre: 'Hamburguesa Web y POS',
        descripcion: 'Visible en ambos canales',
        precio: 165,
        price_type: 'simple',
        disponible: true,
        visible: true,
        visible_menu_web: true,
        visible_pos: true,
        created_at: '',
        updated_at: '',
      },
    ]);

    const categoriesSig = signal([
      { id: '4', nombre: 'Hamburguesas', visible: true, created_at: '', updated_at: '' },
    ]);

    await TestBed.configureTestingModule({
      imports: [
        NewOrderProducts,
        PublicMenu,
        LucideAngularModule.pick({
          Search,
          AlertCircle,
          UserCheck,
          User,
          Receipt,
          Settings,
          UserPlus,
          ShoppingCart,
          Loader2,
        }),
      ],
      providers: [
        provideZonelessChangeDetection(),
        provideRouter([]),
        {
          provide: ProductsService,
          useValue: {
            products: dualProducts,
            loading: signal(false),
            error: signal(null),
            reload: jasmine.createSpy('reload'),
          },
        },
        {
          provide: CategoriesService,
          useValue: {
            visibleCategories: categoriesSig,
            categories: categoriesSig,
            kitchenStations: signal([]),
            loading: signal(false),
            error: signal(null),
            reload: jasmine.createSpy('reload'),
          },
        },
        {
          provide: OrdersService,
          useValue: {
            cart: signal([]),
            editingOrderId: signal(null),
            addProduct: jasmine.createSpy('addProduct'),
            addVariant: jasmine.createSpy('addVariant'),
          },
        },
        {
          provide: PublicCartService,
          useValue: {
            items: signal([]),
            totalItems: signal(0),
            totalAmount: signal(0),
          },
        },
        {
          provide: ClientOrdersService,
          useValue: { ordersCount: signal(0) },
        },
        {
          provide: CustomerAccountService,
          useValue: { customerProfile: signal(null), ordersCount: signal(0) },
        },
        {
          provide: AuthService,
          useValue: {
            isCustomer: signal(false),
            isActiveStaff: signal(false),
            profile: signal(null),
            role: signal('pendiente'),
          },
        },
        {
          provide: QrTableSessionService,
          useValue: {
            activeTable: signal(null),
            resolving: signal(false),
            errorMessage: signal(null),
            resolveToken: jasmine.createSpy('resolveToken'),
            restoreFromSession: jasmine.createSpy('restoreFromSession'),
          },
        },
      ],
    })
      .overrideComponent(NewOrderProducts, {
        set: {
          imports: [StubPosProductCardComponent, StubPosCustomizerComponent],
          template: '',
        },
      })
      .overrideComponent(PublicMenu, {
        set: { imports: [], template: '' },
      })
      .compileComponents();

    const posFix = TestBed.createComponent(NewOrderProducts);
    posFix.detectChanges();
    const posNames = posFix.componentInstance
      .normalizedProducts()
      .map((p: any) => p.nombre);
    expect(posNames).toContain('Pechuga Especial POS');
    expect(posNames).toContain('Hamburguesa Web y POS');

    const webFix = TestBed.createComponent(PublicMenu);
    webFix.detectChanges();
    const webNames = webFix.componentInstance.filteredProducts().map((p) => p.nombre);
    expect(webNames).not.toContain('Pechuga Especial POS');
    expect(webNames).toContain('Hamburguesa Web y POS');
  });

  it('ProductFormModal envía visible_pos, visible_menu_web, estacion_cocina_id y tiempo_preparacion_min sin romper costo/sku', async () => {
    const productsServiceSpy = jasmine.createSpyObj<ProductsService>('ProductsService', [
      'createProduct',
      'updateProduct',
      'validateCreateDto',
      'getProduct',
      'canConvertToSimple',
    ]);
    productsServiceSpy.validateCreateDto.and.returnValue(null);
    productsServiceSpy.createProduct.and.resolveTo({
      id: '99',
      nombre: 'Corte Ribeye',
      price_type: 'simple',
      created_at: '',
      updated_at: '',
    });

    await TestBed.configureTestingModule({
      imports: [
        ProductFormModal,
        LucideAngularModule.pick({
          Edit3,
          PlusCircle,
          X,
          Info,
          Trash2,
          Upload,
          Check,
          Eye,
          EyeOff,
          ChefHat,
          Tag,
          Lock,
          HelpCircle,
          GripVertical,
          ChevronUp,
          ChevronDown,
          Plus,
          Loader2,
        }),
      ],
      providers: [
        provideZonelessChangeDetection(),
        { provide: ProductsService, useValue: productsServiceSpy },
        {
          provide: CategoriesService,
          useValue: {
            categories: signal([{ id: '4', nombre: 'Cortes', estacion_cocina_default_id: 1 }]),
            kitchenStations: signal([
              { id: 1, sucursal_id: 1, codigo: 'parrilla', nombre: 'Parrilla y Carbón', color_hex: '#EA580C', imprime_comanda: true, orden_visual: 1, activa: true },
              { id: 2, sucursal_id: 1, codigo: 'barra', nombre: 'Barra y Bebidas', color_hex: '#0284C7', imprime_comanda: true, orden_visual: 3, activa: true },
            ]),
          },
        },
        {
          provide: UserFeedbackService,
          useValue: jasmine.createSpyObj('UserFeedbackService', ['showSuccess', 'showError', 'confirmAndExecute']),
        },
        { provide: LoggerService, useValue: jasmine.createSpyObj('LoggerService', ['info', 'warn', 'error']) },
        { provide: DialogRef, useValue: jasmine.createSpyObj('DialogRef', ['close']) },
        { provide: DIALOG_DATA, useValue: { categoria_id: '4' } },
      ],
    }).compileComponents();

    const fixture = TestBed.createComponent(ProductFormModal);
    fixture.detectChanges();

    fixture.componentInstance.productForm.patchValue({
      nombre: 'Corte Ribeye 400g',
      precio: 380,
      costo: 165,
      sku: 'RIB-400',
      visible_menu_web: false,
      visible: false,
      visible_pos: true,
      estacion_cocina_id: 1,
      tiempo_preparacion_min: 18,
    });

    await fixture.componentInstance.submitForm();

    expect(productsServiceSpy.createProduct).toHaveBeenCalledWith(
      jasmine.objectContaining({
        nombre: 'Corte Ribeye 400g',
        precio: 380,
        costo: 165,
        sku: 'RIB-400',
        visible: false,
        visible_menu_web: false,
        visible_pos: true,
        estacion_cocina_id: 1,
        tiempo_preparacion_min: 18,
      })
    );
  });

  it('CategoriesService carga kitchenStations únicamente cuando el usuario es staff activo', async () => {
    const isAuthenticatedSig = signal<boolean | null>(false);
    const isActiveStaffSig = signal<boolean>(false);
    const userSig = signal<{ id: string } | null>(null);

    const catApiSpy = jasmine.createSpyObj<CategoriesApi>('CategoriesApi', [
      'getAll',
      'getAllAdmin',
      'getKitchenStations',
    ]);
    catApiSpy.getAll.and.resolveTo({ data: [], error: null } as any);
    catApiSpy.getAllAdmin.and.resolveTo({ data: [], error: null } as any);
    catApiSpy.getKitchenStations.and.resolveTo({
      data: [{ id: 1, sucursal_id: 1, codigo: 'parrilla', nombre: 'Parrilla y Carbón', color_hex: '#EA580C', imprime_comanda: true, orden_visual: 1, activa: true }],
      error: null,
    } as any);

    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        CategoriesService,
        { provide: CategoriesApi, useValue: catApiSpy },
        {
          provide: AuthService,
          useValue: {
            isAuthenticated: isAuthenticatedSig.asReadonly(),
            isActiveStaff: isActiveStaffSig.asReadonly(),
            user: userSig.asReadonly(),
          },
        },
        { provide: ProductsService, useValue: { reload: jasmine.createSpy('reload') } },
        { provide: SupabaseService, useValue: { client: {} } },
        { provide: SupabaseStorageService, useValue: {} },
        { provide: LoggerService, useValue: jasmine.createSpyObj('LoggerService', ['info', 'warn', 'error']) },
        { provide: PLATFORM_ID, useValue: 'browser' },
      ],
    });

    const appRef = TestBed.inject(ApplicationRef);
    const service = TestBed.inject(CategoriesService);

    service.kitchenStations();
    appRef.tick();
    await new Promise((r) => setTimeout(r, 20));
    expect(catApiSpy.getKitchenStations).not.toHaveBeenCalled();

    userSig.set({ id: 'staff-1' });
    isAuthenticatedSig.set(true);
    isActiveStaffSig.set(true);
    appRef.tick();
    await new Promise((r) => setTimeout(r, 20));

    expect(catApiSpy.getKitchenStations).toHaveBeenCalledTimes(1);
    expect(service.kitchenStations().length).toBe(1);
    expect(service.kitchenStations()[0].codigo).toBe('parrilla');
  });
});
