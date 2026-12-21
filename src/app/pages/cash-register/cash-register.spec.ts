import { TestBed } from '@angular/core/testing';
import { Component, provideZonelessChangeDetection, signal } from '@angular/core';
import {
  LucideAngularModule,
  Wallet,
  AlertCircle,
  RefreshCw,
  Calculator,
  History,
  Settings2,
  Info,
  Loader2,
  CheckCircle,
  Users,
  HelpCircle,
  EyeOff,
  ArrowUpRight,
  Coins,
  AlertTriangle,
  Lock,
  KeyRound,
  X,
  ShieldCheck,
  Eye,
  Delete,
  Plus,
  Minus,
} from 'lucide-angular';
import { CashRegisterPage } from './cash-register';
import { CashRegisterService } from '@core/services/cash-register.service';
import { AuthService } from '@auth/data-access/auth.services';
import { ToastService } from '@core/services/toast.service';
import { Navbar } from '@shared/components/navbar/navbar';
import type { TurnoCajaActual } from '@core/models/cash-register.model';

@Component({ selector: 'app-navbar', standalone: true, template: '' })
class MockNavbarComponent {}

describe('CashRegisterPage UX', () => {
  const buildTestingModule = (activeShiftValue: TurnoCajaActual | null = null) => {
    const activeShift = signal<TurnoCajaActual | null>(activeShiftValue);
    const cashMock = {
      activeShift,
      openShifts: signal(activeShiftValue ? [activeShiftValue] : []),
      registers: signal([
        {
          id: 1,
          codigo: 'CAJA-01',
          nombre: 'Caja Principal Salón',
          activo: true,
          turno_abierto_id: activeShiftValue?.id ?? null,
          usuario_abierto_id: activeShiftValue?.usuario_apertura_id ?? null,
          usuario_abierto_nombre: activeShiftValue?.usuario_apertura_nombre ?? null,
        },
      ]),
      turnosCatalog: signal([{ id: 1, nombre: 'Matutino' }]),
      movementCategories: signal([
        {
          id: 1,
          nombre: 'Fondo adicional de cambio',
          tipo: 'ingreso',
          requiere_autorizacion_gerente: false,
        },
      ]),
      activeMovements: signal([]),
      shiftHistory: signal([]),
      authorizers: signal([]),
      loading: signal(false),
      historyLoading: signal(false),
      refreshActiveState: jasmine.createSpy('refreshActiveState').and.resolveTo(true),
      loadShiftHistory: jasmine.createSpy('loadShiftHistory').and.resolveTo({
        data: { arqueos: [] },
        error: null,
        errorCode: null,
      }),
      loadAuthorizers: jasmine.createSpy('loadAuthorizers').and.resolveTo([]),
      openShift: jasmine.createSpy('openShift').and.resolveTo({
        data: { turno_caja: { id: 10 } },
        error: null,
        errorCode: null,
      }),
      closeShiftBlind: jasmine.createSpy('closeShiftBlind').and.resolveTo({
        data: {
          corte: {
            id: 10,
            caja_id: 1,
            caja_codigo: 'CAJA-01',
            caja_nombre: 'Caja Principal Salón',
            abierto_en: '2026-12-09T12:00:00Z',
            cerrado_en: '2026-12-09T18:00:00Z',
            estado: 'cerrado_ok',
            monto_apertura: 0,
            total_ventas_efectivo: 0,
            total_ventas_tarjeta: 0,
            total_ventas_transferencia: 0,
            total_reembolsos_efectivo: 0,
            total_ingresos_manuales: 0,
            total_egresos_manuales: 0,
            total_propinas: 0,
            efectivo_esperado: 0,
            efectivo_contado: 0,
            diferencia_efectivo: 0,
          },
        },
        error: null,
        errorCode: null,
      }),
    };

    const toastMock = {
      show: jasmine.createSpy('show'),
    };

    TestBed.configureTestingModule({
      imports: [
        CashRegisterPage,
        LucideAngularModule.pick({
          Wallet,
          AlertCircle,
          RefreshCw,
          Calculator,
          History,
          Settings2,
          Info,
          Loader2,
          CheckCircle,
          Users,
          HelpCircle,
          EyeOff,
          ArrowUpRight,
          Coins,
          AlertTriangle,
          Lock,
          KeyRound,
          X,
          ShieldCheck,
          Eye,
          Delete,
          Plus,
          Minus,
        }),
      ],
      providers: [
        provideZonelessChangeDetection(),
        { provide: CashRegisterService, useValue: cashMock },
        { provide: AuthService, useValue: { profile: signal({ rol: 'cajero', usuario_id: 'u-1' }) } },
        { provide: ToastService, useValue: toastMock },
      ],
    }).overrideComponent(CashRegisterPage, {
      remove: { imports: [Navbar] },
      add: { imports: [MockNavbarComponent] },
    });

    return { cashMock, toastMock };
  };

  it('inicia con monto de apertura vacío (null) para evitar aperturas accidentales con $500 y permite abrir con $0 explícito', async () => {
    const { cashMock, toastMock } = buildTestingModule(null);
    const fixture = TestBed.createComponent(CashRegisterPage);
    fixture.detectChanges();
    await fixture.whenStable();

    const comp = fixture.componentInstance;
    expect(comp.openingAmount()).toBeNull();
    expect(comp.isOpeningAmountValid()).toBeFalse();

    comp.selectedCajaId.set(1);
    await comp.handleOpenShift();
    expect(cashMock.openShift).not.toHaveBeenCalled();
    expect(toastMock.show).toHaveBeenCalled();

    comp.onOpeningAmountChange('0');
    expect(comp.openingAmount()).toBe(0);
    expect(comp.isOpeningAmountValid()).toBeTrue();

    await comp.handleOpenShift();
    expect(cashMock.openShift).toHaveBeenCalledWith({
      cajaId: 1,
      montoApertura: 0,
      turnoCatalogoId: null,
    });
    expect(comp.openingAmount()).toBeNull();
  });

  it('pide confirmación explícita antes de cerrar un turno declarando $0.00 en efectivo', async () => {
    const openTurno: TurnoCajaActual = {
      id: 10,
      caja_id: 1,
      caja_nombre: 'Caja Principal Salón',
      caja_codigo: 'CAJA-01',
      turno_catalogo_id: null,
      turno_nombre: null,
      usuario_apertura_id: 'u-1',
      usuario_apertura_nombre: 'Ana Cajera',
      abierto_en: '2026-12-09T12:00:00Z',
      estado: 'abierto',
      monto_apertura: 500,
      pagos_count: 0,
      movimientos_count: 0,
    };

    const { cashMock } = buildTestingModule(openTurno);
    const fixture = TestBed.createComponent(CashRegisterPage);
    fixture.detectChanges();
    await fixture.whenStable();

    const comp = fixture.componentInstance;
    expect(comp.effectiveCountedCash()).toBe(0);
    expect(comp.confirmZeroClose()).toBeFalse();

    // Primer clic con total $0.00 activa la confirmación en lugar de cerrar accidentalmente
    comp.requestCloseShiftBlind();
    expect(comp.confirmZeroClose()).toBeTrue();
    expect(cashMock.closeShiftBlind).not.toHaveBeenCalled();

    // Al modificar billetes (> $0) se limpia confirmZeroClose y cierra en un solo clic
    comp.setDenominationCount(500, 1);
    expect(comp.confirmZeroClose()).toBeFalse();
    expect(comp.effectiveCountedCash()).toBe(500);

    comp.requestCloseShiftBlind();
    await fixture.whenStable();
    expect(cashMock.closeShiftBlind).toHaveBeenCalledTimes(1);
  });
});
