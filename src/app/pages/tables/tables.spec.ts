import { Component, provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import {
  LucideAngularModule,
  Armchair,
  RefreshCw,
  AlertCircle,
  Loader2,
  CheckCircle2,
  X,
  Users,
  Eye,
  PlusCircle,
  CreditCard,
  Plus,
  Utensils,
  ShoppingBag,
  Bike,
  Receipt,
  Clock,
  ChefHat,
  Printer,
  Share2,
  ChevronLeft,
  FileText,
  MoreVertical,
  Ban,
  Pencil,
  Layers,
  Save,
  Trash2,
  RotateCcw,
  Wifi,
  WifiOff,
  Edit3,
  MapPin,
  User,
  Phone,
  DollarSign,
  QrCode,
  Download,
  Copy,
  Link,
  Split,
} from 'lucide-angular';
import { TablesPage } from './tables';
import { TablesService } from '@core/services/tables.service';
import { OrdersService } from '@core/services/orders.service';
import { ToastService } from '@core/services/toast.service';
import { AuthService } from '@auth/data-access/auth.services';
import { ConfiguracionOperativa, MesaConCuentas, MesaQrAdminItem, ZonaMesa } from '@core/models/table.model';
import { Navbar } from '@shared/components/navbar/navbar';
import { OrderCard } from '@pages/orders/orders-by-service/components/order-card/order-card';
import { OrderDetailHeader } from '@pages/orders/order-detail/components/order-detail-header/order-detail-header';
import { OrderDetailSummary } from '@pages/orders/order-detail/components/order-detail-summary/order-detail-summary';

@Component({
  selector: 'app-navbar',
  standalone: true,
  template: '',
})
class MockNavbarComponent {}

describe('TablesPage y OccupiedTableModal', () => {
  let zonesSig: ReturnType<typeof signal<ZonaMesa[]>>;
  let tablesSig: ReturnType<typeof signal<MesaConCuentas[]>>;
  let selectedZoneIdSig: ReturnType<typeof signal<number | null>>;
  let selectedStatusSig: ReturnType<typeof signal<any>>;
  let tablesServiceMock: any;
  let ordersServiceMock: any;
  let authServiceMock: any;
  let isAdminOrManagerSig: ReturnType<typeof signal<boolean>>;
  let isOnlineSig: ReturnType<typeof signal<boolean>>;
  let isOfflineSessionSig: ReturnType<typeof signal<boolean>>;
  let showInactiveSig: ReturnType<typeof signal<boolean>>;
  let qrTablesSig: ReturnType<typeof signal<MesaQrAdminItem[]>>;
  let operationalConfigSig: ReturnType<typeof signal<ConfiguracionOperativa | null>>;
  let routerSpy: jasmine.SpyObj<Router>;
  let toastSpy: jasmine.SpyObj<ToastService>;

  const sampleTables: MesaConCuentas[] = [
    {
      id: 1,
      sucursal_id: 1,
      zona_id: 1,
      zona_nombre: 'Salón Principal',
      numero: 'M1',
      nombre: 'Mesa 1',
      capacidad: 4,
      estado: 'ocupada',
      orden_actual_id: 501,
      unida_a_mesa_id: null,
      activa: true,
      total_acumulado: 250,
      tiene_pagada_sin_entregar: true,
      cuentas_activas: [
        {
          id: 501,
          numero_orden: 10,
          mesa_id: 1,
          numero_mesa: 'M1',
          numero_comensales: 2,
          estado_pedido: 'confirmado',
          estado_pago: 'pagado',
          total: 250,
          total_pagado: 250,
          fecha_creacion: '2026-12-10T18:00:00Z',
          nota_general: null,
          cliente_nombre: 'Carlos',
          pagada_falta_entregar: true,
        },
      ],
    },
    {
      id: 2,
      sucursal_id: 1,
      zona_id: 2,
      zona_nombre: 'Terraza',
      numero: 'T1',
      nombre: 'Terraza 1',
      capacidad: 4,
      estado: 'disponible',
      orden_actual_id: null,
      unida_a_mesa_id: null,
      activa: true,
      total_acumulado: 0,
      tiene_pagada_sin_entregar: false,
      cuentas_activas: [],
    },
    {
      id: 3,
      sucursal_id: 1,
      zona_id: 2,
      zona_nombre: 'Terraza',
      numero: 'T2',
      nombre: 'Terraza 2',
      capacidad: 4,
      estado: 'fuera_servicio',
      orden_actual_id: null,
      unida_a_mesa_id: null,
      activa: true,
      total_acumulado: 0,
      tiene_pagada_sin_entregar: false,
      cuentas_activas: [],
    },
  ];

  beforeEach(async () => {
    zonesSig = signal<ZonaMesa[]>([
      { id: 1, sucursal_id: 1, nombre: 'Salón Principal', descripcion: null, orden_visual: 1, activa: true },
      { id: 2, sucursal_id: 1, nombre: 'Terraza', descripcion: null, orden_visual: 2, activa: true },
    ]);
    tablesSig = signal<MesaConCuentas[]>(sampleTables);
    selectedZoneIdSig = signal<number | null>(null);
    selectedStatusSig = signal<'all' | any>('all');
    isAdminOrManagerSig = signal(true);
    isOnlineSig = signal(true);
    isOfflineSessionSig = signal(false);
    showInactiveSig = signal(false);
    qrTablesSig = signal<MesaQrAdminItem[]>([
      {
        id: 1,
        zona_id: 1,
        zona_nombre: 'Salón Principal',
        numero: 'M1',
        nombre: 'Mesa 1',
        capacidad: 4,
        estado: 'ocupada',
        activa: true,
        token_qr: '1234567890abcdef1234567890abcdef',
        qr_generado_en: '2026-12-10T10:00:00Z',
      },
    ]);
    operationalConfigSig = signal<ConfiguracionOperativa | null>({
      sucursal_id: 1,
      pedidos_web_activos: true,
      pedidos_qr_activos: true,
      mensaje_cierre_qr: null,
    });

    tablesServiceMock = {
      zones: zonesSig,
      activeZones: () => zonesSig().filter((z) => z.activa),
      tables: tablesSig,
      tablesWithOrders: tablesSig,
      filteredTables: () => {
        const z = selectedZoneIdSig();
        const s = selectedStatusSig();
        const inc = showInactiveSig();
        return tablesSig().filter(
          (m) => (inc || m.activa) && (z === null || m.zona_id === z) && (s === 'all' || m.estado === s)
        );
      },
      summary: () => ({
        total: tablesSig().length,
        disponible: 1,
        ocupada: 1,
        reservada: 0,
        limpieza: 0,
        fuera_servicio: 1,
        pagada_falta_entregar: 1,
        inactivas: 0,
      }),
      loading: signal(false),
      refreshing: signal(false),
      updatingTableId: signal<number | null>(null),
      savingAdmin: signal(false),
      qrTables: qrTablesSig,
      qrLoading: signal(false),
      rotatingTableId: signal<number | null>(null),
      operationalConfig: operationalConfigSig,
      savingOperationalConfig: signal(false),
      error: signal<string | null>(null),
      offlineNotice: signal<string | null>(null),
      selectedZoneId: selectedZoneIdSig,
      selectedStatusFilter: selectedStatusSig,
      showInactiveTables: showInactiveSig,
      setShowInactiveTables: jasmine.createSpy('setShowInactiveTables').and.callFake(async (v: boolean) => {
        showInactiveSig.set(v);
      }),
      loadBoard: jasmine.createSpy('loadBoard').and.resolveTo(),
      subscribeRealtime: jasmine.createSpy('subscribeRealtime'),
      unsubscribeRealtime: jasmine.createSpy('unsubscribeRealtime'),
      changeManualState: jasmine.createSpy('changeManualState').and.resolveTo({ success: true }),
      saveTableAdmin: jasmine.createSpy('saveTableAdmin').and.resolveTo({ success: true }),
      toggleTableActive: jasmine.createSpy('toggleTableActive').and.resolveTo({ success: true }),
      saveZoneAdmin: jasmine.createSpy('saveZoneAdmin').and.resolveTo({ success: true }),
      loadQrTables: jasmine.createSpy('loadQrTables').and.resolveTo({ success: true }),
      loadOperationalConfig: jasmine.createSpy('loadOperationalConfig').and.resolveTo({ success: true }),
      rotateQrToken: jasmine.createSpy('rotateQrToken').and.resolveTo({ success: true }),
      updateOperationalConfig: jasmine.createSpy('updateOperationalConfig').and.resolveTo({ success: true }),
      mergeTables: jasmine.createSpy('mergeTables').and.resolveTo({ success: true, alreadyMerged: false }),
      separateTable: jasmine.createSpy('separateTable').and.resolveTo({ success: true, modo: 'secundaria', separadas: 1 }),
    };

    authServiceMock = {
      isAdminOrManager: isAdminOrManagerSig,
      isOnline: isOnlineSig,
      isOfflineSession: isOfflineSessionSig,
    };

    ordersServiceMock = {
      editingOrderId: signal<number | string | null>(null),
      clearCart: jasmine.createSpy('clearCart'),
    };

    routerSpy = jasmine.createSpyObj<Router>('Router', ['navigate']);
    toastSpy = jasmine.createSpyObj<ToastService>('ToastService', ['show']);

    await TestBed.configureTestingModule({
      imports: [
        TablesPage,
        LucideAngularModule.pick({
          Armchair,
          RefreshCw,
          AlertCircle,
          Loader2,
          CheckCircle2,
          X,
          Users,
          Eye,
          PlusCircle,
          CreditCard,
          Plus,
          Utensils,
          ShoppingBag,
          Bike,
          Receipt,
          Clock,
          ChefHat,
          Printer,
          Share2,
          ChevronLeft,
          FileText,
          MoreVertical,
          Ban,
          Pencil,
          Layers,
          Save,
          Trash2,
          RotateCcw,
          Wifi,
          WifiOff,
          Edit3,
          MapPin,
          User,
          Phone,
          DollarSign,
          QrCode,
          Download,
          Copy,
          Link,
          Split,
        }),
      ],
      providers: [
        provideZonelessChangeDetection(),
        { provide: TablesService, useValue: tablesServiceMock },
        { provide: AuthService, useValue: authServiceMock },
        { provide: OrdersService, useValue: ordersServiceMock },
        { provide: Router, useValue: routerSpy },
        { provide: ToastService, useValue: toastSpy },
      ],
    })
      .overrideComponent(TablesPage, {
        remove: { imports: [Navbar] },
        add: { imports: [MockNavbarComponent] },
      })
      .compileComponents();
  });

  it('filtra por zona, muestra insignia "Pagada · Falta entregar" y navega al tocar mesa disponible', () => {
    const fixture = TestBed.createComponent(TablesPage);
    fixture.detectChanges();

    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('M1');
    expect(text).toContain('T1');
    expect(text).toContain('Pagada · Falta entregar');

    fixture.componentInstance.selectZone(2);
    fixture.detectChanges();
    expect(fixture.componentInstance.filteredTables().map((m) => m.numero)).toEqual(['T1', 'T2']);

    fixture.componentInstance.onSelectTable(sampleTables[1]); // T1 disponible
    expect(ordersServiceMock.editingOrderId()).toBeNull();
    expect(ordersServiceMock.clearCart).toHaveBeenCalled();
    expect(routerSpy.navigate).toHaveBeenCalledWith(['/orders/new/browse'], {
      queryParams: { mesaId: '2' },
    });

    routerSpy.navigate.calls.reset();
    fixture.componentInstance.onSelectTable(sampleTables[2]); // T2 fuera_servicio
    expect(routerSpy.navigate).not.toHaveBeenCalled();
    expect(toastSpy.show).toHaveBeenCalled();
  });

  it('mesa ocupada abre modal con las 4 acciones y "Agregar productos" entra en modo edición sin crear orden nueva', () => {
    const fixture = TestBed.createComponent(TablesPage);
    fixture.detectChanges();

    fixture.componentInstance.onSelectTable(sampleTables[0]); // M1 ocupada
    fixture.detectChanges();

    const dialog: HTMLElement | null = fixture.nativeElement.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog?.textContent).toContain('Ver cuenta actual');
    expect(dialog?.textContent).toContain('Agregar productos');
    expect(dialog?.textContent).toContain('Cuenta pagada'); // deshabilitado porque ya está pagada
    expect(dialog?.textContent).toContain('Abrir cuenta separada');
    expect(fixture.nativeElement.querySelector('[data-testid="badge-pagada-falta-entregar"]')).not.toBeNull();

    // Acción 1: Ver cuenta actual
    fixture.componentInstance.onViewOrder(501);
    expect(routerSpy.navigate).toHaveBeenCalledWith(['/orders', 501]);

    // Acción 2: Agregar productos a esta cuenta (preserva editingOrderId -> usa agregar_items_orden_v1 en Cart)
    routerSpy.navigate.calls.reset();
    ordersServiceMock.clearCart.calls.reset();
    fixture.componentInstance.onAddProductsToOrder(501);
    expect(ordersServiceMock.clearCart).toHaveBeenCalledTimes(1);
    expect(ordersServiceMock.editingOrderId()).toBe(501);
    expect(routerSpy.navigate).toHaveBeenCalledWith(['/orders/new/browse']);

    // Acción 3: Pedir cuenta
    routerSpy.navigate.calls.reset();
    fixture.componentInstance.onRequestBill(502);
    expect(routerSpy.navigate).toHaveBeenCalledWith(['/orders', 502], {
      queryParams: { openPayment: '1' },
    });

    // Acción 4: Abrir cuenta separada
    routerSpy.navigate.calls.reset();
    ordersServiceMock.clearCart.calls.reset();
    fixture.componentInstance.onOpenSeparateAccount(sampleTables[0]);
    expect(ordersServiceMock.clearCart).toHaveBeenCalledTimes(1);
    expect(ordersServiceMock.editingOrderId()).toBeNull();
    expect(routerSpy.navigate).toHaveBeenCalledWith(['/orders/new/browse'], {
      queryParams: { mesaId: '1' },
    });
  });

  it('OrderCard y OrderDetailHeader muestran insignia "Pagada · Falta entregar" cuando estado_pago === "pagado" y estado_pedido === "confirmado"', async () => {
    await TestBed.resetTestingModule();
    await TestBed.configureTestingModule({
      imports: [
        OrderCard,
        OrderDetailHeader,
        LucideAngularModule.pick({
          Utensils,
          ShoppingBag,
          Bike,
          Receipt,
          Clock,
          ChefHat,
          Printer,
          Share2,
          ChevronLeft,
          FileText,
          MoreVertical,
          Ban,
          CheckCircle2,
        }),
      ],
      providers: [provideZonelessChangeDetection()],
    }).compileComponents();

    const cardFix = TestBed.createComponent(OrderCard);
    cardFix.componentRef.setInput('order', {
      id: 700,
      numero_orden: 15,
      fecha_creacion: '2026-12-10T18:00:00Z',
      total: 150,
      estado_pedido: 'confirmado',
      estado_pago: 'pagado',
      metodo_pago_id: 1,
      tipo_servicio_id: 1,
      turno_id: null,
      numero_mesa: 'M1',
      cliente_nombre: 'Luis',
      tipo_servicio_nombre: 'En mesa',
    });
    cardFix.componentRef.setInput('active', false);
    cardFix.componentRef.setInput('currentTime', Date.now());
    cardFix.detectChanges();

    expect(
      cardFix.nativeElement.querySelector('[data-testid="order-card-pagada-falta-entregar"]')?.textContent
    ).toContain('Pagada · Falta entregar');
    expect(cardFix.nativeElement.textContent).toContain('Mesa M1');

    const headerFix = TestBed.createComponent(OrderDetailHeader);
    headerFix.componentRef.setInput('orderId', '700');
    headerFix.componentRef.setInput('order', {
      id: 700,
      numero_orden: 15,
      estado_pedido: 'confirmado',
      estado_pago: 'pagado',
    });
    headerFix.detectChanges();

    expect(
      headerFix.nativeElement.querySelector('[data-testid="detail-badge-pagada-falta-entregar"]')?.textContent
    ).toContain('Pagada · Falta entregar');
  });

  it('oculta controles admin a mesero y permite crear/editar mesas y zonas cuando es admin', async () => {
    isAdminOrManagerSig.set(false);
    const fixture = TestBed.createComponent(TablesPage);
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('[data-testid="tables-new-mesa-btn"]')).toBeNull();
    expect(fixture.nativeElement.querySelector('[data-testid="table-edit-btn-1"]')).toBeNull();

    isAdminOrManagerSig.set(true);
    fixture.detectChanges();

    const newBtn: HTMLButtonElement | null = fixture.nativeElement.querySelector(
      '[data-testid="tables-new-mesa-btn"]'
    );
    expect(newBtn).not.toBeNull();
    newBtn!.click();
    fixture.detectChanges();

    const numeroInput: HTMLInputElement | null = fixture.nativeElement.querySelector(
      '[data-testid="table-admin-numero-input"]'
    );
    expect(numeroInput).not.toBeNull();
    numeroInput!.value = 'M10';
    numeroInput!.dispatchEvent(new Event('input'));
    const saveBtn: HTMLButtonElement = fixture.nativeElement.querySelector(
      '[data-testid="table-admin-save-btn"]'
    );
    saveBtn.click();
    fixture.detectChanges();
    await Promise.resolve();

    expect(tablesServiceMock.saveTableAdmin).toHaveBeenCalledWith(
      'crear',
      null,
      jasmine.objectContaining({ zona_id: 1, numero: 'M10', capacidad: 4, activa: true })
    );

    const zonesBtn: HTMLButtonElement = fixture.nativeElement.querySelector(
      '[data-testid="tables-manage-zones-btn"]'
    );
    zonesBtn.click();
    fixture.detectChanges();

    const zoneNombreInput: HTMLInputElement = fixture.nativeElement.querySelector(
      '[data-testid="zone-admin-nombre-input"]'
    );
    zoneNombreInput.value = 'Barra Alta';
    zoneNombreInput.dispatchEvent(new Event('input'));
    fixture.nativeElement.querySelector('[data-testid="zone-admin-save-btn"]').click();
    fixture.detectChanges();
    await Promise.resolve();

    expect(tablesServiceMock.saveZoneAdmin).toHaveBeenCalledWith(
      null,
      jasmine.objectContaining({ nombre: 'Barra Alta', activa: true })
    );
  });

  it('oculta botón Códigos QR a mesero, abre TableQrModal para admin, alterna switch QR y confirma rotación', async () => {
    isAdminOrManagerSig.set(false);
    const fixture = TestBed.createComponent(TablesPage);
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('[data-testid="tables-qr-admin-btn"]')).toBeNull();

    isAdminOrManagerSig.set(true);
    fixture.detectChanges();

    const qrBtn: HTMLButtonElement | null = fixture.nativeElement.querySelector(
      '[data-testid="tables-qr-admin-btn"]'
    );
    expect(qrBtn).not.toBeNull();
    qrBtn!.click();
    fixture.detectChanges();
    await Promise.resolve();

    expect(tablesServiceMock.loadQrTables).toHaveBeenCalledTimes(1);
    expect(tablesServiceMock.loadOperationalConfig).toHaveBeenCalledTimes(1);

    const modal: HTMLElement | null = fixture.nativeElement.querySelector('[data-testid="table-qr-modal"]');
    expect(modal).not.toBeNull();
    expect(modal?.textContent).toContain('M1');
    expect(modal?.textContent).toContain('Salón Principal');

    const switchBtn: HTMLButtonElement | null = fixture.nativeElement.querySelector(
      '[data-testid="qr-operational-switch"]'
    );
    expect(switchBtn).not.toBeNull();
    switchBtn!.click();
    fixture.detectChanges();
    await Promise.resolve();

    expect(tablesServiceMock.updateOperationalConfig).toHaveBeenCalledWith(
      jasmine.objectContaining({ pedidos_qr_activos: false })
    );

    const rotateBtn: HTMLButtonElement | null = fixture.nativeElement.querySelector(
      '[data-testid="qr-rotate-btn-1"]'
    );
    expect(rotateBtn).not.toBeNull();
    rotateBtn!.click();
    fixture.detectChanges();

    const confirmBtn: HTMLButtonElement | null = fixture.nativeElement.querySelector(
      '[data-testid="qr-rotate-confirm-btn"]'
    );
    expect(confirmBtn).not.toBeNull();
    confirmBtn!.click();
    fixture.detectChanges();
    await Promise.resolve();

    expect(tablesServiceMock.rotateQrToken).toHaveBeenCalledWith(1);
  });

  it('OrderDetailSummary permite seleccionar mesa física del salón y emite mesaId al guardar servicio', async () => {
    await TestBed.resetTestingModule();
    await TestBed.configureTestingModule({
      imports: [
        OrderDetailSummary,
        LucideAngularModule.pick({
          Utensils,
          ShoppingBag,
          Bike,
          Edit3,
          MapPin,
          User,
          Phone,
          Clock,
          DollarSign,
          Share2,
        }),
      ],
      providers: [
        provideZonelessChangeDetection(),
        { provide: TablesService, useValue: tablesServiceMock },
      ],
    }).compileComponents();

    const fix = TestBed.createComponent(OrderDetailSummary);
    fix.componentRef.setInput('order', {
      id: 800,
      estado_pedido: 'confirmado',
      estado_pago: 'pendiente',
      fecha_creacion: '2026-12-10T18:00:00Z',
      tipo_servicio_nombre: 'Para Llevar',
      tipos_servicio: { nombre: 'Para Llevar' },
      clientes: { nombre: 'Cliente Prueba' },
      metodos_pago: { nombre: 'Efectivo' },
    });
    fix.componentRef.setInput('currentTime', Date.now());
    fix.componentRef.setInput('role', 'admin');
    fix.detectChanges();

    const emitted: any[] = [];
    fix.componentInstance.changeServiceType.subscribe((ev) => emitted.push(ev));

    fix.componentInstance.startEditingService();
    fix.componentInstance.selectedServiceCode.set('comedor');
    fix.detectChanges();

    const selectEl: HTMLSelectElement | null = fix.nativeElement.querySelector(
      '[data-testid="order-detail-mesa-select"]'
    );
    expect(selectEl).not.toBeNull();
    fix.componentInstance.onSelectMesa('2');
    fix.componentInstance.saveServiceTypeChange();

    expect(emitted.length).toBe(1);
    expect(emitted[0]).toEqual(
      jasmine.objectContaining({
        serviceCode: 'comedor',
        mesaId: 2,
        numeroMesa: 'T1',
      })
    );
  });

  it('permite unir una mesa disponible a una principal y separar una mesa unida', async () => {
    const fixture = TestBed.createComponent(TablesPage);
    fixture.detectChanges();

    const mergeBtn: HTMLButtonElement | null = fixture.nativeElement.querySelector(
      '[data-testid="table-merge-btn-1"]'
    );
    expect(mergeBtn).not.toBeNull();
    mergeBtn!.click();
    fixture.detectChanges();

    const modal: HTMLElement | null = fixture.nativeElement.querySelector(
      '[data-testid="table-merge-modal"]'
    );
    expect(modal).not.toBeNull();

    const candidateBtn: HTMLButtonElement | null = fixture.nativeElement.querySelector(
      '[data-testid="table-merge-candidate-2"]'
    );
    expect(candidateBtn).not.toBeNull();
    expect(fixture.nativeElement.querySelector('[data-testid="table-merge-candidate-3"]')).toBeNull();

    candidateBtn!.click();
    fixture.detectChanges();
    await Promise.resolve();

    expect(tablesServiceMock.mergeTables).toHaveBeenCalledWith(1, 2);

    tablesSig.set([
      sampleTables[0],
      { ...sampleTables[1], unida_a_mesa_id: 1, estado: 'ocupada' },
      sampleTables[2],
    ]);
    fixture.detectChanges();

    expect(
      fixture.nativeElement.querySelector('[data-testid="table-merged-to-badge-2"]')?.textContent
    ).toContain('Unida a M1');

    const sepBtn: HTMLButtonElement | null = fixture.nativeElement.querySelector(
      '[data-testid="table-separate-btn-2"]'
    );
    expect(sepBtn).not.toBeNull();
    sepBtn!.click();
    fixture.detectChanges();
    await Promise.resolve();

    expect(tablesServiceMock.separateTable).toHaveBeenCalledWith(2);
  });
});
