import {
  ASSIGNABLE_STAFF_ROLES,
  type AssignableStaffRole,
  jsonResponse,
  parseJsonBody,
  verifyAdminRequest,
} from '../_shared/admin-auth.ts';

const EMAIL_REGEX = /^[^\s@%\\]+@[^\s@%\\]+\.[^\s@%\\]+$/;
const PHONE_FORMAT_REGEX = /^[+0-9() -]{7,20}$/;

const UPPER_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const LOWER_CHARS = 'abcdefghijkmnopqrstuvwxyz';
const DIGIT_CHARS = '23456789';
const SYMBOL_CHARS = '!@#$%&*-_=+?';
const ALL_CHARS = UPPER_CHARS + LOWER_CHARS + DIGIT_CHARS + SYMBOL_CHARS;

function randomIndex(maxExclusive: number): number {
  const limit = Math.floor(0x100000000 / maxExclusive) * maxExclusive;
  const buf = new Uint32Array(1);
  let val = 0;
  do {
    crypto.getRandomValues(buf);
    val = buf[0];
  } while (val >= limit);
  return val % maxExclusive;
}

function generateStrongTemporaryPassword(length = 16): string {
  const targetLen = Math.max(16, length);
  const chars: string[] = [
    UPPER_CHARS[randomIndex(UPPER_CHARS.length)],
    UPPER_CHARS[randomIndex(UPPER_CHARS.length)],
    LOWER_CHARS[randomIndex(LOWER_CHARS.length)],
    LOWER_CHARS[randomIndex(LOWER_CHARS.length)],
    DIGIT_CHARS[randomIndex(DIGIT_CHARS.length)],
    DIGIT_CHARS[randomIndex(DIGIT_CHARS.length)],
    SYMBOL_CHARS[randomIndex(SYMBOL_CHARS.length)],
    SYMBOL_CHARS[randomIndex(SYMBOL_CHARS.length)],
  ];

  while (chars.length < targetLen) {
    chars.push(ALL_CHARS[randomIndex(ALL_CHARS.length)]);
  }

  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomIndex(i + 1);
    const tmp = chars[i];
    chars[i] = chars[j];
    chars[j] = tmp;
  }

  return chars.join('');
}

Deno.serve(async (req: Request) => {
  const { ctx, errorResponse } = await verifyAdminRequest(req);
  if (errorResponse || !ctx) {
    return errorResponse!;
  }

  const { caller, adminClient, corsHeaders } = ctx;
  const { data: body, errorResponse: bodyError } = await parseJsonBody(req, corsHeaders);
  if (bodyError || !body) {
    return bodyError!;
  }

  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const nombreCompleto =
    typeof body.nombre_completo === 'string' ? body.nombre_completo.trim() : '';
  const rawTelefono = typeof body.telefono === 'string' ? body.telefono.trim() : '';
  const telefono = rawTelefono.length > 0 ? rawTelefono : null;
  const rol = typeof body.rol === 'string' ? body.rol.trim() : '';

  if (!email || email.length > 150 || !EMAIL_REGEX.test(email)) {
    return jsonResponse(
      { error_code: 'INVALID_EMAIL', error: 'El correo electrónico proporcionado no es válido.' },
      400,
      corsHeaders
    );
  }

  if (nombreCompleto.length < 2 || nombreCompleto.length > 120) {
    return jsonResponse(
      {
        error_code: 'INVALID_NAME',
        error: 'El nombre completo debe tener entre 2 y 120 caracteres.',
      },
      400,
      corsHeaders
    );
  }

  if (telefono !== null) {
    const digits = telefono.replace(/[^0-9]/g, '');
    if (!PHONE_FORMAT_REGEX.test(telefono) || digits.length < 7 || digits.length > 15) {
      return jsonResponse(
        { error_code: 'INVALID_PHONE', error: 'El formato del teléfono no es válido.' },
        400,
        corsHeaders
      );
    }
  }

  if (!ASSIGNABLE_STAFF_ROLES.includes(rol as AssignableStaffRole)) {
    return jsonResponse(
      {
        error_code: 'INVALID_ROLE',
        error: 'Rol no permitido para alta de personal. Roles válidos: gerente, cajero, mesero, cocinero, repartidor.',
      },
      400,
      corsHeaders
    );
  }

  // Rate limiting simple: máximo N altas por hora por administrador
  const hourlyLimit = Number(Deno.env.get('STAFF_CREATE_HOURLY_LIMIT') ?? '20');
  const effectiveLimit = Number.isFinite(hourlyLimit) && hourlyLimit > 0 ? hourlyLimit : 20;
  const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString();

  const { count: recentCreations, error: rateErr } = await adminClient
    .from('registros_auditoria')
    .select('id', { count: 'exact', head: true })
    .eq('tabla', 'perfiles')
    .eq('accion', 'INSERT')
    .eq('actor_usuario_id', caller.id)
    .gte('created_at', oneHourAgo);

  if (rateErr) {
    return jsonResponse(
      { error_code: 'RATE_LIMIT_CHECK_FAILED', error: 'No se pudo validar el límite de creación.' },
      500,
      corsHeaders
    );
  }

  if ((recentCreations ?? 0) >= effectiveLimit) {
    return jsonResponse(
      {
        error_code: 'RATE_LIMIT_EXCEEDED',
        error: 'Has alcanzado el límite temporal de creación de cuentas. Intenta más tarde.',
      },
      429,
      corsHeaders
    );
  }

  // Verificar duplicado exacto en public.perfiles (lower/trim, sin wildcards LIKE) antes de tocar Auth
  const { data: emailExists, error: existingErr } = await adminClient.rpc(
    'admin_existe_email_perfil_v1',
    { p_email: email }
  );

  if (existingErr) {
    return jsonResponse(
      { error_code: 'DUPLICATE_CHECK_FAILED', error: 'Error al validar disponibilidad del correo.' },
      500,
      corsHeaders
    );
  }

  if (emailExists === true) {
    return jsonResponse(
      { error_code: 'EMAIL_ALREADY_EXISTS', error: 'Ya existe una cuenta registrada con ese correo.' },
      409,
      corsHeaders
    );
  }

  const temporaryPassword = generateStrongTemporaryPassword(16);

  const { data: createdData, error: createUserError } = await adminClient.auth.admin.createUser({
    email,
    password: temporaryPassword,
    email_confirm: true,
    user_metadata: {
      nombre_completo: nombreCompleto,
      ...(telefono ? { telefono } : {}),
    },
    app_metadata: {
      origen_alta: 'panel_admin',
      rol_inicial: rol,
    },
  });

  if (createUserError || !createdData?.user) {
    const msg = (createUserError?.message ?? '').toLowerCase();
    const isDuplicate =
      msg.includes('already been registered') ||
      msg.includes('already exists') ||
      msg.includes('duplicate') ||
      createUserError?.status === 422;

    if (isDuplicate) {
      return jsonResponse(
        { error_code: 'EMAIL_ALREADY_EXISTS', error: 'Ya existe una cuenta registrada con ese correo.' },
        409,
        corsHeaders
      );
    }

    return jsonResponse(
      {
        error_code: 'AUTH_CREATE_FAILED',
        error: createUserError?.message || 'No se pudo crear la cuenta en Auth.',
      },
      400,
      corsHeaders
    );
  }

  const newUserId = createdData.user.id;

  const compensateAndRespond = async (reasonCode: string, reasonMessage: string) => {
    const { error: deleteErr } = await adminClient.auth.admin.deleteUser(newUserId);
    if (deleteErr) {
      return jsonResponse(
        {
          error_code: 'COMPENSATION_FAILED',
          error: `${reasonMessage} Además falló la reversión automática del usuario ${newUserId}.`,
        },
        500,
        corsHeaders
      );
    }
    return jsonResponse(
      {
        error_code: reasonCode,
        error: `${reasonMessage} Se revirtió la creación en Auth sin dejar cuentas huérfanas.`,
      },
      500,
      corsHeaders
    );
  };

  // Confirmar que el trigger atómico dejó el perfil exactamente como corresponde
  const { data: verifiedProfile, error: verifyProfileErr } = await adminClient
    .from('perfiles')
    .select('usuario_id, nombre_completo, email, telefono, rol, tipo_cuenta, activo, debe_cambiar_clave, created_at')
    .eq('usuario_id', newUserId)
    .maybeSingle();

  if (
    verifyProfileErr ||
    !verifiedProfile ||
    verifiedProfile.rol !== rol ||
    verifiedProfile.activo !== true ||
    verifiedProfile.tipo_cuenta !== 'personal' ||
    verifiedProfile.debe_cambiar_clave !== true
  ) {
    return await compensateAndRespond(
      'PROFILE_VERIFICATION_FAILED',
      'No se pudo confirmar la creación consistente del perfil de personal.'
    );
  }

  // Registro explícito de auditoría con actor_usuario_id real del admin (jamás incluir contraseña)
  const { error: auditErr } = await adminClient.from('registros_auditoria').insert({
    tabla: 'perfiles',
    registro_id: newUserId,
    accion: 'INSERT',
    actor_usuario_id: caller.id,
    datos_nuevos: {
      email,
      nombre_completo: nombreCompleto,
      telefono,
      rol,
      tipo_cuenta: 'personal',
      activo: true,
      debe_cambiar_clave: true,
      origen_alta: 'panel_admin',
    },
  });

  if (auditErr) {
    return await compensateAndRespond(
      'AUDIT_INSERT_FAILED',
      'Falló el registro obligatorio de auditoría administrativa.'
    );
  }

  return jsonResponse(
    {
      status: 'created',
      usuario: verifiedProfile,
      password_temporal: temporaryPassword,
    },
    201,
    corsHeaders
  );
});
