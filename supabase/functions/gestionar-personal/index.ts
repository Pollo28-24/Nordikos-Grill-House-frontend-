import {
  ASSIGNABLE_STAFF_ROLES,
  type AssignableStaffRole,
  jsonResponse,
  parseJsonBody,
  verifyAdminRequest,
} from '../_shared/admin-auth.ts';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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

  const accion = typeof body.accion === 'string' ? body.accion.trim() : '';
  const targetUserId = typeof body.usuario_id === 'string' ? body.usuario_id.trim() : '';

  if (!UUID_REGEX.test(targetUserId)) {
    return jsonResponse(
      { error_code: 'INVALID_USER_ID', error: 'El identificador usuario_id no es un UUID válido.' },
      400,
      corsHeaders
    );
  }

  if (accion !== 'cambiar_rol' && accion !== 'cambiar_estado') {
    return jsonResponse(
      {
        error_code: 'INVALID_ACTION',
        error: 'Acción inválida. Acciones permitidas: cambiar_rol, cambiar_estado.',
      },
      400,
      corsHeaders
    );
  }

  const { data: target, error: targetErr } = await adminClient
    .from('perfiles')
    .select('usuario_id, nombre_completo, email, telefono, rol, tipo_cuenta, activo, debe_cambiar_clave')
    .eq('usuario_id', targetUserId)
    .maybeSingle();

  if (targetErr) {
    return jsonResponse(
      { error_code: 'PROFILE_FETCH_FAILED', error: 'Error al consultar el perfil destino.' },
      500,
      corsHeaders
    );
  }

  if (!target) {
    return jsonResponse(
      { error_code: 'PROFILE_NOT_FOUND', error: 'No se encontró el perfil indicado.' },
      404,
      corsHeaders
    );
  }

  if (target.tipo_cuenta !== 'personal') {
    return jsonResponse(
      {
        error_code: 'INVALID_ACCOUNT_TYPE',
        error: 'Solo cuentas de personal pueden administrarse desde este módulo.',
      },
      400,
      corsHeaders
    );
  }

  // Validar parámetros por acción
  let nextRol = target.rol;
  let nextActivo = target.activo;

  if (accion === 'cambiar_rol') {
    const requestedRol = typeof body.rol === 'string' ? body.rol.trim() : '';
    if (!ASSIGNABLE_STAFF_ROLES.includes(requestedRol as AssignableStaffRole)) {
      return jsonResponse(
        {
          error_code: 'INVALID_ROLE',
          error: 'Rol no permitido. Roles asignables: gerente, cajero, mesero.',
        },
        400,
        corsHeaders
      );
    }
    if (target.usuario_id === caller.id) {
      return jsonResponse(
        {
          error_code: 'SELF_ROLE_CHANGE_FORBIDDEN',
          error: 'No puedes cambiar o degradar tu propio rol administrativo.',
        },
        409,
        corsHeaders
      );
    }
    nextRol = requestedRol;
  }

  if (accion === 'cambiar_estado') {
    if (typeof body.activo !== 'boolean') {
      return jsonResponse(
        { error_code: 'INVALID_STATUS', error: 'El campo activo debe ser booleano.' },
        400,
        corsHeaders
      );
    }
    if (target.usuario_id === caller.id && body.activo === false) {
      return jsonResponse(
        {
          error_code: 'SELF_DEACTIVATION_FORBIDDEN',
          error: 'No puedes desactivar tu propia cuenta administrativa.',
        },
        409,
        corsHeaders
      );
    }
    nextActivo = body.activo;
  }

  // Bloqueo explícito de último administrador activo (service_role bypasses auth.uid() en trigger)
  const touchesActiveAdmin = target.rol === 'admin' && target.activo === true;
  const removesAdminPower = nextRol !== 'admin' || nextActivo === false;

  if (touchesActiveAdmin && removesAdminPower) {
    const { count: otherAdminsCount, error: countErr } = await adminClient
      .from('perfiles')
      .select('usuario_id', { count: 'exact', head: true })
      .eq('rol', 'admin')
      .eq('activo', true)
      .neq('usuario_id', target.usuario_id);

    if (countErr) {
      return jsonResponse(
        { error_code: 'ADMIN_COUNT_FAILED', error: 'No se pudo verificar administradores activos.' },
        500,
        corsHeaders
      );
    }

    if ((otherAdminsCount ?? 0) < 1) {
      return jsonResponse(
        {
          error_code: 'LAST_ADMIN_PROTECTED',
          error: 'No se puede desactivar ni degradar al último administrador activo del sistema.',
        },
        409,
        corsHeaders
      );
    }
  }

  const updateFields =
    accion === 'cambiar_rol' ? { rol: nextRol } : { activo: nextActivo };

  const { data: updatedProfile, error: updateErr } = await adminClient
    .from('perfiles')
    .update(updateFields)
    .eq('usuario_id', target.usuario_id)
    .select('usuario_id, nombre_completo, email, telefono, rol, tipo_cuenta, activo, debe_cambiar_clave, created_at')
    .single();

  if (updateErr || !updatedProfile) {
    return jsonResponse(
      {
        error_code: 'PROFILE_UPDATE_FAILED',
        error: updateErr?.message || 'No se pudo actualizar el perfil del empleado.',
      },
      500,
      corsHeaders
    );
  }

  let sessionRevoked: boolean | null = null;
  if (accion === 'cambiar_estado' && nextActivo === false) {
    const { error: revokeErr } = await adminClient.rpc('revocar_sesiones_usuario_v1', {
      p_usuario_id: target.usuario_id,
    });
    sessionRevoked = !revokeErr;
  }

  const { error: auditErr } = await adminClient.from('registros_auditoria').insert({
    tabla: 'perfiles',
    registro_id: target.usuario_id,
    accion: 'UPDATE',
    actor_usuario_id: caller.id,
    datos_anteriores: {
      rol: target.rol,
      activo: target.activo,
      tipo_cuenta: target.tipo_cuenta,
    },
    datos_nuevos: {
      rol: updatedProfile.rol,
      activo: updatedProfile.activo,
      tipo_cuenta: updatedProfile.tipo_cuenta,
      accion_admin: accion,
      ...(sessionRevoked !== null ? { session_revoked: sessionRevoked } : {}),
    },
  });

  if (auditErr) {
    return jsonResponse(
      {
        error_code: 'AUDIT_INSERT_FAILED',
        error: 'El perfil se actualizó pero falló el registro obligatorio en auditoría.',
      },
      500,
      corsHeaders
    );
  }

  return jsonResponse(
    {
      status: 'updated',
      usuario: updatedProfile,
      ...(sessionRevoked !== null ? { session_revoked: sessionRevoked } : {}),
    },
    200,
    corsHeaders
  );
});
