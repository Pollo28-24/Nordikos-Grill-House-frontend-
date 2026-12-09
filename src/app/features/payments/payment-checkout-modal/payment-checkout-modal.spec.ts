import { TestBed } from '@angular/core/testing';
import { provideZonelessChangeDetection, signal } from '@angular/core';
import { Router } from '@angular/router';
import {
  LucideAngularModule,
  CreditCard,
  X,
  AlertTriangle,
  Banknote,
  Layers,
  Split,
  Smartphone,
  Plus,
  Trash2,
  AlertCircle,
  Loader2,
  CheckCircle,
  KeyRound,
  Eye,
  EyeOff,
  Delete,
  ShieldCheck,
} from 'lucide-angular';
import { PaymentCheckoutModal } from './payment-checkout-modal';
import { CashRegisterService } from '@core/services/cash-register.service';
import { OrdersService } from '@core/services/orders.service';
import { AuthService } from '@auth/data-access/auth.services';
import { SupervisorPinModal } from '@shared/components/supervisor-pin-modal/supervisor-pin-modal';

describe('Modales Fase 2: PaymentCheckoutModal & SupervisorPinModal', () => {
  it('PaymentCheckoutModal divide equitativamente entre N comensales sin perder centavos y calcula cambio en efectivo', async () => {
    const cashMock = {
      activeShift: signal({
        id: 5,
        caja_id: 1,
        caja_nombre: 'Caja Principal',
        caja_codigo: 'CAJA-01',
      }),
      openShifts: signal([{ id: 5, caja_id: 1, caja_codigo: 'CAJA-01', caja_nombre: 'Caja Principal' }]),
      defaultChargeShiftId: () => 5,
      refreshActiveState: jasmine.createSpy('refreshActiveState').and.resolveTo(true),
      registerOrderPayments: jasmine.createSpy('registerOrderPayments').and.resolveTo({
        data: { status: 'success', cambio_total: 100, estado_pago: 'pagado', saldo_pendiente: 0 },
        error: null,
        errorCode: null,
      }),
    };

    const ordersMock = {
      getPaymentMethods: jasmine.createSpy('getPaymentMethods').and.resolveTo({
        data: [
          { id: 4, nombre: 'Efectivo', tipo: 'manual' },
          { id: 5, nombre: 'Tarjeta', tipo: 'online' },
        ],
        error: null,
      }),
    };

    TestBed.configureTestingModule({
      imports: [
        PaymentCheckoutModal,
        LucideAngularModule.pick({
          CreditCard,
          X,
          AlertTriangle,
          Banknote,
          Layers,
          Split,
          Smartphone,
          Plus,
          Trash2,
          AlertCircle,
          Loader2,
          CheckCircle,
        }),
      ],
      providers: [
        provideZonelessChangeDetection(),
        { provide: CashRegisterService, useValue: cashMock },
        { provide: OrdersService, useValue: ordersMock },
        { provide: AuthService, useValue: { profile: signal({ rol: 'cajero' }) } },
        { provide: Router, useValue: jasmine.createSpyObj('Router', ['navigate']) },
      ],
    });

    const fixture = TestBed.createComponent(PaymentCheckoutModal);
    fixture.componentRef.setInput('isOpen', true);
    fixture.componentRef.setInput('orderId', 10);
    fixture.componentRef.setInput('subtotal', 100);
    fixture.componentRef.setInput('totalDescuentos', 0);
    fixture.componentRef.setInput('totalPagado', 0);
    fixture.detectChanges();
    await fixture.whenStable();

    const comp = fixture.componentInstance;
    comp.singleMethodId.set(4);
    comp.singleAmount.set(100);
    comp.singleTip.set(10);
    comp.singleReceived.set(200);
    expect(comp.singleChange()).toBe(90);

    // Split bill de $100 en 3 comensales -> 33.33 + 33.33 + 33.34 = 100.00 exactos
    comp.setSplitCount(3);
    const shares = comp.splitGuests().map((g) => g.monto);
    expect(shares).toEqual([33.33, 33.33, 33.34]);
    expect(shares.reduce((a, b) => a + b, 0)).toBeCloseTo(100, 2);
  });

  it('SupervisorPinModal exige motivo >= 5 caracteres y PIN de 4-6 dígitos para roles operativos', async () => {
    const cashMock = {
      authorizers: signal([
        { usuario_id: 'sup-1', nombre_completo: 'Gerente Norte', rol: 'gerente', tiene_pin: true },
      ]),
      loadAuthorizers: jasmine.createSpy('loadAuthorizers').and.resolveTo([
        { usuario_id: 'sup-1', nombre_completo: 'Gerente Norte', rol: 'gerente', tiene_pin: true },
      ]),
    };

    TestBed.configureTestingModule({
      imports: [
        SupervisorPinModal,
        LucideAngularModule.pick({
          KeyRound,
          X,
          ShieldCheck,
          Loader2,
          AlertTriangle,
          Eye,
          EyeOff,
          Delete,
          AlertCircle,
        }),
      ],
      providers: [
        provideZonelessChangeDetection(),
        { provide: CashRegisterService, useValue: cashMock },
        { provide: AuthService, useValue: { profile: signal({ rol: 'mesero', usuario_id: 'w-1' }) } },
      ],
    });

    const fixture = TestBed.createComponent(SupervisorPinModal);
    fixture.componentRef.setInput('isOpen', true);
    fixture.detectChanges();
    await fixture.whenStable();

    const comp = fixture.componentInstance;
    const emitted: any[] = [];
    comp.confirmed.subscribe((ev) => emitted.push(ev));

    comp.selectedSupervisorId.set('sup-1');
    comp.appendDigit('4');
    comp.appendDigit('8');
    comp.appendDigit('2');
    comp.appendDigit('9');
    comp.motivo.set('Ok'); // < 5 chars
    expect(comp.canSubmit()).toBeFalse();

    comp.motivo.set('Cortesía autorizada por demora');
    expect(comp.canSubmit()).toBeTrue();
    comp.submit();
    expect(emitted.length).toBe(1);
    expect(emitted[0]).toEqual({
      supervisorId: 'sup-1',
      pin: '4829',
      motivo: 'Cortesía autorizada por demora',
    });
  });

  it('PaymentCheckoutModal indica con claridad al rol operativo cuando CAJA-01 está ocupada por otra persona', async () => {
    const cashMock = {
      activeShift: signal(null),
      openShifts: signal([]),
      registers: signal([
        {
          id: 1,
          codigo: 'CAJA-01',
          nombre: 'Caja Principal Salón',
          activo: true,
          turno_abierto_id: 99,
          usuario_abierto_id: 'admin-1',
          usuario_abierto_nombre: 'Administrador',
        },
      ]),
      defaultChargeShiftId: () => null,
      refreshActiveState: jasmine.createSpy('refreshActiveState').and.resolveTo(true),
    };

    const ordersMock = {
      getPaymentMethods: jasmine.createSpy('getPaymentMethods').and.resolveTo({
        data: [{ id: 4, nombre: 'Efectivo', tipo: 'manual' }],
        error: null,
      }),
    };

    TestBed.configureTestingModule({
      imports: [
        PaymentCheckoutModal,
        LucideAngularModule.pick({
          CreditCard,
          X,
          AlertTriangle,
          Banknote,
          Layers,
          Split,
          Smartphone,
          Plus,
          Trash2,
          AlertCircle,
          Loader2,
          CheckCircle,
        }),
      ],
      providers: [
        provideZonelessChangeDetection(),
        { provide: CashRegisterService, useValue: cashMock },
        { provide: OrdersService, useValue: ordersMock },
        { provide: AuthService, useValue: { profile: signal({ rol: 'mesero' }) } },
        { provide: Router, useValue: jasmine.createSpyObj('Router', ['navigate']) },
      ],
    });

    const fixture = TestBed.createComponent(PaymentCheckoutModal);
    fixture.componentRef.setInput('isOpen', true);
    fixture.componentRef.setInput('orderId', 11);
    fixture.componentRef.setInput('subtotal', 200);
    fixture.detectChanges();
    await fixture.whenStable();

    const comp = fixture.componentInstance;
    expect(comp.needsShiftToCharge()).toBeTrue();
    expect(comp.hasOtherOccupiedRegister()).toBeTrue();
    expect(fixture.nativeElement.textContent).toContain('CAJA-01');
    expect(fixture.nativeElement.textContent).toContain('propio turno abierto');
  });
});
