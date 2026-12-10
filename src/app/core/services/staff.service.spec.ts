import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { LoggerService } from '@core/services/logger.service';
import { type StaffMember, StaffService } from '@core/services/staff.service';
import { SupabaseService } from '@shared/data-access/supabase.service';

describe('StaffService', () => {
  let service: StaffService;
  let invokeSpy: jasmine.Spy;
  let orderSecondSpy: jasmine.Spy;
  let loggerSpy: jasmine.SpyObj<LoggerService>;

  const seedAdmin: StaffMember = {
    usuario_id: '00000000-0000-4000-a000-000000000001',
    nombre_completo: 'Administrador Principal',
    email: 'admin@nordikos.com',
    telefono: null,
    rol: 'admin',
    tipo_cuenta: 'personal',
    activo: true,
    debe_cambiar_clave: false,
  };

  beforeEach(() => {
    invokeSpy = jasmine.createSpy('invoke');
    orderSecondSpy = jasmine.createSpy('orderSecond').and.resolveTo({
      data: [seedAdmin],
      error: null,
    });

    const supabaseMock = {
      supabaseClient: {
        from: jasmine.createSpy('from').and.returnValue({
          select: jasmine.createSpy('select').and.returnValue({
            eq: jasmine.createSpy('eq').and.returnValue({
              order: jasmine.createSpy('orderFirst').and.returnValue({
                order: orderSecondSpy,
              }),
            }),
          }),
        }),
        functions: {
          invoke: invokeSpy,
        },
      },
    };

    loggerSpy = jasmine.createSpyObj<LoggerService>('LoggerService', ['info', 'warn', 'error']);

    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        { provide: SupabaseService, useValue: supabaseMock },
        { provide: LoggerService, useValue: loggerSpy },
        StaffService,
      ],
    });

    service = TestBed.inject(StaffService);
  });

  it('loadStaff carga únicamente cuentas de personal y actualiza la señal reactiva', async () => {
    const members = await service.loadStaff();
    expect(members.length).toBe(1);
    expect(service.members()[0].email).toBe('admin@nordikos.com');
  });

  it('createStaffMember retorna password_temporal una sola vez e inserta al empleado sin guardar la clave', async () => {
    const createdMember: StaffMember = {
      usuario_id: '00000000-0000-4000-a000-000000000099',
      nombre_completo: 'Laura Mesera',
      email: 'laura@nordikos.com',
      telefono: '9512345678',
      rol: 'mesero',
      tipo_cuenta: 'personal',
      activo: true,
      debe_cambiar_clave: true,
    };

    invokeSpy.and.resolveTo({
      data: {
        status: 'created',
        usuario: createdMember,
        password_temporal: 'Temp#Pass9912',
      },
      error: null,
    });

    const result = await service.createStaffMember({
      email: 'LAURA@NORDIKOS.COM',
      nombre_completo: '  Laura Mesera  ',
      telefono: '9512345678',
      rol: 'mesero',
    });

    expect(invokeSpy).toHaveBeenCalledWith('crear-cuenta-personal', {
      body: {
        email: 'laura@nordikos.com',
        nombre_completo: 'Laura Mesera',
        telefono: '9512345678',
        rol: 'mesero',
      },
    });
    expect(result.password_temporal).toBe('Temp#Pass9912');
    expect(service.members()[0].usuario_id).toBe(createdMember.usuario_id);
    expect(JSON.stringify(service.members())).not.toContain('Temp#Pass9912');
  });

  it('traduce códigos de error HTTP de Edge Functions a mensajes claros en español', async () => {
    const errorCodes: Array<[string, string]> = [
      ['EMAIL_ALREADY_EXISTS', 'Ya existe una cuenta registrada con ese correo electrónico.'],
      ['FORBIDDEN_ADMIN_ONLY', 'Solo un administrador activo puede realizar esta operación.'],
      ['LAST_ADMIN_PROTECTED', 'No se puede desactivar ni degradar al último administrador activo.'],
      ['SELF_DEACTIVATION_FORBIDDEN', 'No puedes desactivar tu propia cuenta administrativa.'],
      ['PAYLOAD_TOO_LARGE', 'La solicitud excede el tamaño máximo permitido.'],
      ['MANAGE_STAFF_TRANSACTION_FAILED', 'No se pudo completar la operación administrativa de forma atómica.'],
    ];

    for (const [code, expectedMsg] of errorCodes) {
      invokeSpy.and.resolveTo({
        data: null,
        error: {
          message: 'Edge Function returned a non-2xx status code',
          context: new Response(JSON.stringify({ error_code: code, error: 'raw' }), {
            status: 409,
            headers: { 'Content-Type': 'application/json' },
          }),
        },
      });

      await expectAsync(
        service.toggleStaffStatus(seedAdmin.usuario_id, false)
      ).toBeRejectedWithError(expectedMsg);
    }
  });

  it('changeStaffRole y toggleStaffStatus actualizan la fila correspondiente en members', async () => {
    await service.loadStaff();
    const secondStaff: StaffMember = {
      usuario_id: '00000000-0000-4000-a000-000000000022',
      nombre_completo: 'Carlos Cajero',
      email: 'carlos@nordikos.com',
      telefono: null,
      rol: 'cajero',
      tipo_cuenta: 'personal',
      activo: true,
      debe_cambiar_clave: false,
    };

    invokeSpy.and.resolveTo({
      data: { status: 'created', usuario: secondStaff, password_temporal: 'Tmp#123456' },
      error: null,
    });
    await service.createStaffMember({
      email: 'carlos@nordikos.com',
      nombre_completo: 'Carlos Cajero',
      rol: 'cajero',
    });

    invokeSpy.and.resolveTo({
      data: { status: 'updated', usuario: { ...secondStaff, rol: 'gerente' } },
      error: null,
    });
    const roleUpdated = await service.changeStaffRole(secondStaff.usuario_id, 'gerente');
    expect(roleUpdated.rol).toBe('gerente');

    invokeSpy.and.resolveTo({
      data: {
        status: 'updated',
        usuario: { ...secondStaff, rol: 'gerente', activo: false },
        session_revoked: true,
      },
      error: null,
    });
    const statusUpdated = await service.toggleStaffStatus(secondStaff.usuario_id, false);
    expect(statusUpdated.activo).toBeFalse();

    const stored = service.members().find((m) => m.usuario_id === secondStaff.usuario_id);
    expect(stored?.rol).toBe('gerente');
    expect(stored?.activo).toBeFalse();
  });

  it('permite alta y reasignación de personal con el rol operativo cocinero', async () => {
    const cookMember: StaffMember = {
      usuario_id: '00000000-0000-4000-a000-000000000077',
      nombre_completo: 'Mateo Parrilla',
      email: 'mateo@nordikos.com',
      telefono: null,
      rol: 'cocinero',
      tipo_cuenta: 'personal',
      activo: true,
      debe_cambiar_clave: true,
    };

    invokeSpy.and.resolveTo({
      data: {
        status: 'created',
        usuario: cookMember,
        password_temporal: 'Temp#Kitchen77',
      },
      error: null,
    });

    const created = await service.createStaffMember({
      email: 'mateo@nordikos.com',
      nombre_completo: 'Mateo Parrilla',
      rol: 'cocinero',
    });
    expect(created.usuario.rol).toBe('cocinero');

    invokeSpy.and.resolveTo({
      data: { status: 'updated', usuario: { ...cookMember, rol: 'cocinero' } },
      error: null,
    });
    const updated = await service.changeStaffRole(cookMember.usuario_id, 'cocinero');
    expect(updated.rol).toBe('cocinero');
  });
});
