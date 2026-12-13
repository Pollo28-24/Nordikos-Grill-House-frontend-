import { Component, provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import {
  LucideAngularModule,
  ChefHat,
  Volume2,
  VolumeX,
  RefreshCw,
  AlertCircle,
  Loader2,
  CheckCircle2,
  Clock,
  Undo2,
  Printer,
  AlertTriangle,
} from 'lucide-angular';
import { KdsBoardPage } from './kds-board';
import { KdsService } from '@core/services/kds.service';
import { ToastService } from '@core/services/toast.service';
import { AuthService } from '@auth/data-access/auth.services';
import { Navbar } from '@shared/components/navbar/navbar';
import { KdsCardGroup } from '@core/models/kds.model';

@Component({ selector: 'app-navbar', standalone: true, template: '' })
class MockNavbarComponent {}

describe('Entregable A4 (UI-4): KdsBoardPage (/kds)', () => {
  let cardsSig: ReturnType<typeof signal<KdsCardGroup[]>>;
  let kdsServiceMock: any;
  let hasRoleSpy: jasmine.Spy;

  beforeEach(async () => {
    cardsSig = signal<KdsCardGroup[]>([
      {
        key: '500:2:parrilla',
        order_id: 500,
        numero_orden: 24,
        ronda: 2,
        adicional: true,
        estacion_cocina_id: 1,
        estacion_codigo: 'parrilla',
        estacion_nombre: 'Parrilla y Carbón',
        estacion_color: '#EA580C',
        tipo_servicio_nombre: 'En mesa',
        mesa_etiqueta: 'Mesa M4 · Salón Principal',
        nota_general: 'Sin cebolla',
        fecha_creacion: new Date().toISOString(),
        elapsedMinutes: 8,
        slaMinutes: 12,
        slaStatus: 'normal',
        hasPending: false,
        hasInPrep: true,
        allReady: false,
        allServed: false,
        items: [
          {
            item_id: 77,
            order_id: 500,
            numero_orden: 24,
            tipo_servicio_id: 1,
            tipo_servicio_nombre: 'En mesa',
            mesa_id: 4,
            mesa_numero: 'M4',
            mesa_nombre: 'Mesa 4',
            zona_nombre: 'Salón Principal',
            numero_mesa: 'M4',
            nota_general: 'Sin cebolla',
            fecha_creacion: new Date().toISOString(),
            ronda: 2,
            adicional: true,
            producto_id: 10,
            nombre_producto: 'Arrachera 300g',
            cantidad: 1,
            nota: 'Bien cocida',
            estacion_cocina_id: 1,
            estacion_codigo: 'parrilla',
            estacion_nombre: 'Parrilla y Carbón',
            estacion_color: '#EA580C',
            estado_cocina: 'en_preparacion',
            iniciado_en: new Date().toISOString(),
            listo_en: null,
            servido_en: null,
            tiempo_preparacion_min: 12,
            modificadores: [{ nombre: 'Guacamole', cantidad: 1 }],
          },
        ],
      },
    ]);

    kdsServiceMock = {
      groupedCards: cardsSig,
      stations: signal([
        { id: 1, sucursal_id: 1, codigo: 'parrilla', nombre: 'Parrilla y Carbón', color_hex: '#EA580C', imprime_comanda: true, orden_visual: 1, activa: true },
      ]),
      selectedStationCode: signal<string | null>(null),
      includeServed: signal(false),
      soundEnabled: signal(true),
      loading: signal(false),
      refreshing: signal(false),
      error: signal<string | null>(null),
      busyKeys: signal<Record<string, boolean>>({}),
      activeItemsCount: signal(1),
      readyItemsCount: signal(0),
      loadBoard: jasmine.createSpy('loadBoard').and.resolveTo(),
      subscribeRealtime: jasmine.createSpy('subscribeRealtime'),
      unsubscribeRealtime: jasmine.createSpy('unsubscribeRealtime'),
      setStationFilter: jasmine.createSpy('setStationFilter'),
      setIncludeServed: jasmine.createSpy('setIncludeServed'),
      toggleSound: jasmine.createSpy('toggleSound'),
      advanceItem: jasmine.createSpy('advanceItem').and.resolveTo({ success: true, orden_completa_lista: true }),
      advanceCard: jasmine.createSpy('advanceCard').and.resolveTo({ success: true, orden_completa_lista: true }),
    };

    hasRoleSpy = jasmine.createSpy('hasRole').and.returnValue(true);

    await TestBed.configureTestingModule({
      imports: [
        KdsBoardPage,
        LucideAngularModule.pick({
          ChefHat,
          Volume2,
          VolumeX,
          RefreshCw,
          AlertCircle,
          Loader2,
          CheckCircle2,
          Clock,
          Undo2,
          Printer,
          AlertTriangle,
        }),
      ],
      providers: [
        provideZonelessChangeDetection(),
        provideRouter([]),
        { provide: KdsService, useValue: kdsServiceMock },
        { provide: ToastService, useValue: jasmine.createSpyObj('ToastService', ['show']) },
        { provide: AuthService, useValue: { hasRole: hasRoleSpy } },
      ],
    })
      .overrideComponent(KdsBoardPage, {
        remove: { imports: [Navbar] },
        add: { imports: [MockNavbarComponent] },
      })
      .compileComponents();
  });

  it('renderiza tarjeta con ronda adicional, SLA, modificadores y permite avanzar estado y retroceder si tiene rol cocina', async () => {
    const fixture = TestBed.createComponent(KdsBoardPage);
    fixture.detectChanges();

    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('Orden #24');
    expect(text).toContain('Mesa M4 · Salón Principal');
    expect(text).toContain('Arrachera 300g');
    expect(text).toContain('Guacamole');
    expect(fixture.nativeElement.querySelector('[data-testid="kds-round-badge"]')?.textContent).toContain('ADICIONAL · RONDA 2');
    expect(fixture.nativeElement.querySelector('[data-testid="kds-sla-badge"]')?.textContent).toContain('8 min');

    const rollbackBtn: HTMLButtonElement | null = fixture.nativeElement.querySelector(
      '[data-testid="kds-rollback-item-77"]'
    );
    expect(rollbackBtn).not.toBeNull();

    const readyBtn: HTMLButtonElement | null = fixture.nativeElement.querySelector(
      '[data-testid="kds-ready-item-77"]'
    );
    readyBtn!.click();
    await Promise.resolve();
    expect(kdsServiceMock.advanceItem).toHaveBeenCalledWith(
      cardsSig()[0].items[0],
      'listo',
      null
    );

    const batchBtn: HTMLButtonElement | null = fixture.nativeElement.querySelector(
      '[data-testid="kds-batch-ready-500"]'
    );
    batchBtn!.click();
    await Promise.resolve();
    expect(kdsServiceMock.advanceCard).toHaveBeenCalledWith(cardsSig()[0], 'listo');
  });

  it('oculta botón Devolver cuando el usuario no pertenece a cocinero/gerente/admin', () => {
    hasRoleSpy.and.returnValue(false);
    const fixture = TestBed.createComponent(KdsBoardPage);
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('[data-testid="kds-rollback-item-77"]')).toBeNull();
  });
});
