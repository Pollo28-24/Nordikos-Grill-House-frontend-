import { Component, provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  LucideAngularModule,
  Printer,
  Wifi,
  WifiOff,
  Play,
  Square,
  RefreshCw,
  AlertTriangle,
  Archive,
  Plus,
  Pencil,
  Trash2,
  RotateCcw,
  CheckCircle2,
} from 'lucide-angular';
import { PrintStationPage } from './print-station';
import { TicketQueueService } from '@features/tickets/services/ticket-queue.service';
import { TicketService } from '@features/tickets/services/ticket.service';
import { ToastService } from '@core/services/toast.service';
import { Navbar } from '@shared/components/navbar/navbar';
import {
  PrintStationConfig,
  QueuedTicketRow,
} from '@features/tickets/models/print-station.model';

@Component({ selector: 'app-navbar', standalone: true, template: '' })
class MockNavbarComponent {}

describe('Entregable A5 (UI-5): PrintStationPage (/print-station)', () => {
  let profilesSig: ReturnType<typeof signal<PrintStationConfig[]>>;
  let selectedProfileIdSig: ReturnType<typeof signal<number | null>>;
  let ticketsSig: ReturnType<typeof signal<QueuedTicketRow[]>>;
  let pendingCountSig: ReturnType<typeof signal<number>>;
  let canManageProfilesSig: ReturnType<typeof signal<boolean>>;
  let canArchivePendingSig: ReturnType<typeof signal<boolean>>;
  let isRunningSig: ReturnType<typeof signal<boolean>>;
  let queueServiceMock: any;

  beforeEach(async () => {
    const sampleProfile: PrintStationConfig = {
      id: 1,
      sucursal_id: 1,
      nombre_dispositivo: 'Impresora Parrilla',
      transporte: 'web',
      estacion_cocina_id: 1,
      tipos_ticket: ['ticket_cocina'],
      ancho_papel_mm: 80,
      auto_imprimir: false,
      copias: 1,
      activo: true,
      estaciones_cocina: { id: 1, codigo: 'parrilla', nombre: 'Parrilla' },
    };

    profilesSig = signal([sampleProfile]);
    selectedProfileIdSig = signal<number | null>(1);
    ticketsSig = signal<QueuedTicketRow[]>([
      {
        id: 10,
        order_id: 42,
        tipo: 'ticket_cocina',
        impreso: false,
        estacion_cocina_id: 1,
        estacion_nombre: 'Parrilla',
        ronda: 1,
        estado_impresion: 'error',
        intentos_impresion: 2,
        transporte_usado: 'bluetooth',
        ultimo_error: 'Sin papel',
        created_at: '2026-12-13T12:00:00Z',
        payload_resumen: { numero_orden: 42 },
      },
    ]);
    pendingCountSig = signal(2);
    canManageProfilesSig = signal(true);
    canArchivePendingSig = signal(true);
    isRunningSig = signal(false);

    queueServiceMock = {
      profiles: profilesSig,
      stations: signal([{ id: 1, codigo: 'parrilla', nombre: 'Parrilla' }]),
      selectedProfileId: selectedProfileIdSig,
      selectedProfile: () => profilesSig().find((p) => p.id === selectedProfileIdSig()) ?? null,
      tickets: ticketsSig,
      pendingCount: pendingCountSig,
      isRunning: isRunningSig,
      loading: signal(false),
      processing: signal(false),
      error: signal<string | null>(null),
      lastActivityAt: signal<string | null>(null),
      canManageProfiles: canManageProfilesSig,
      canArchivePending: canArchivePendingSig,
      loadAll: jasmine.createSpy('loadAll').and.resolveTo(),
      selectProfile: jasmine.createSpy('selectProfile'),
      startStation: jasmine.createSpy('startStation').and.resolveTo({ started: true }),
      stopStation: jasmine.createSpy('stopStation'),
      archivePendingTickets: jasmine.createSpy('archivePendingTickets').and.resolveTo({ success: true }),
      saveProfile: jasmine.createSpy('saveProfile').and.resolveTo({ success: true }),
      deleteProfile: jasmine.createSpy('deleteProfile').and.resolveTo({ success: true }),
      claimAndProcessPending: jasmine.createSpy('claimAndProcessPending').and.resolveTo(),
      requeueTicket: jasmine.createSpy('requeueTicket').and.resolveTo({ success: true }),
      confirmTicketManually: jasmine.createSpy('confirmTicketManually').and.resolveTo({ success: true }),
      printSingleTicketNow: jasmine.createSpy('printSingleTicketNow').and.resolveTo({ success: true }),
    };

    await TestBed.configureTestingModule({
      imports: [
        PrintStationPage,
        LucideAngularModule.pick({
          Printer,
          Wifi,
          WifiOff,
          Play,
          Square,
          RefreshCw,
          AlertTriangle,
          Archive,
          Plus,
          Pencil,
          Trash2,
          RotateCcw,
          CheckCircle2,
        }),
      ],
      providers: [
        provideZonelessChangeDetection(),
        { provide: TicketQueueService, useValue: queueServiceMock },
        {
          provide: TicketService,
          useValue: {
            isBluetoothConnected: signal(false),
            selectedDeviceName: signal(''),
            scanDevices: jasmine.createSpy('scanDevices').and.resolveTo(),
          },
        },
        { provide: ToastService, useValue: jasmine.createSpyObj<ToastService>('ToastService', ['show']) },
      ],
    })
      .overrideComponent(PrintStationPage, {
        remove: { imports: [Navbar] },
        add: { imports: [MockNavbarComponent] },
      })
      .compileComponents();
  });

  it('muestra banner de archivo histórico y deshabilita auto_imprimir cuando pendingCount > 0', async () => {
    const fixture = TestBed.createComponent(PrintStationPage);
    fixture.detectChanges();

    const banner = fixture.nativeElement.querySelector('[data-testid="pending-archive-banner"]');
    const archiveBtn = fixture.nativeElement.querySelector('[data-testid="archive-pending-btn"]');
    expect(banner?.textContent).toContain('Hay 2 tickets pendientes en cola histórica');
    expect(archiveBtn).toBeTruthy();

    const newBtn = fixture.nativeElement.querySelector('[data-testid="new-profile-btn"]') as HTMLButtonElement;
    newBtn.click();
    fixture.detectChanges();

    const autoCheck = fixture.nativeElement.querySelector('[data-testid="auto-imprimir-checkbox"]') as HTMLInputElement;
    expect(autoCheck.disabled).toBeTrue();
  });

  it('oculta edición de perfiles y archivo histórico al rol cocinero, manteniendo reencolar e imprimir', () => {
    canManageProfilesSig.set(false);
    canArchivePendingSig.set(false);

    const fixture = TestBed.createComponent(PrintStationPage);
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('[data-testid="new-profile-btn"]')).toBeNull();
    expect(fixture.nativeElement.querySelector('[data-testid="archive-pending-btn"]')).toBeNull();
    expect(fixture.nativeElement.querySelector('[data-testid="requeue-btn-10"]')).toBeTruthy();
    expect(fixture.nativeElement.querySelector('[data-testid="print-now-btn-10"]')).toBeTruthy();
  });
});
