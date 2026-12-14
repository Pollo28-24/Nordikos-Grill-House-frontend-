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

  let requestedRol: AssignableStaffRole | null = null;
  let requestedActivo: boolean | null = null;

  if (accion === 'cambiar_rol') {
    const rawRol = typeof body.rol === 'string' ? body.rol.trim() : '';
    if (!ASSIGNABLE_STAFF_ROLES.includes(rawRol as AssignableStaffRole)) {
      return jsonResponse(
        {
          error_code: 'INVALID_ROLE',
          error: 'Rol no permitido. Roles asignables: gerente, cajero, mesero, cocinero, repartidor.',
        },
        400,
        corsHeaders
      );
    }
    requestedRol = rawRol as AssignableStaffRole;
  }

  if (accion === 'cambiar_estado') {
    if (typeof body.activo !== 'boolean') {
      return jsonResponse(
        { error_code: 'INVALID_STATUS', error: 'El campo activo debe ser booleano.' },
        400,
        corsHeaders
      );
    }
    requestedActivo = body.activo;
  }

  // Transacción atómica en BD: bloqueo FOR UPDATE de admins activos, validación último admin/self,
  // UPDATE en public.perfiles, revocación de sesiones y registro obligatorio en registros_auditoria.
  const { data: rpcData, error: rpcError } = await adminClient.rpc('admin_gestionar_personal_v1', {
    p_actor_id: caller.id,
    p_target_id: targetUserId,
    p_accion: accion,
    p_rol: requestedRol,
    p_activo: requestedActivo,
  });

  if (rpcError) {
    return jsonResponse(
      {
        error_code: 'MANAGE_STAFF_TRANSACTION_FAILED',
        error: 'No se pudo completar la operación administrativa de forma atómica.',
      },
      500,
      corsHeaders
    );
  }

  const result = (rpcData ?? null) as {
    status?: string;
    http_status?: number;
    error_code?: string;
    error?: string;
    usuario?: Record<string, unknown>;
    session_revoked?: boolean;
  } | null;

  if (!result) {
    return jsonResponse(
      {
        error_code: 'EMPTY_RPC_RESPONSE',
        error: 'Respuesta vacía al gestionar la cuenta de personal.',
      },
      500,
      corsHeaders
    );
  }

  if (result.status === 'error') {
    const status = typeof result.http_status === 'number' ? result.http_status : 400;
    return jsonResponse(
      {
        error_code: result.error_code ?? 'MANAGE_STAFF_ERROR',
        error: result.error ?? 'Error al gestionar la cuenta de personal.',
      },
      status,
      corsHeaders
    );
  }

  if (
    result.status !== 'updated' ||
    !result.usuario ||
    (accion === 'cambiar_estado' && requestedActivo === false && result.session_revoked !== true)
  ) {
    return jsonResponse(
      {
        error_code: 'SESSION_REVOCATION_UNCONFIRMED',
        error: 'La actualización no confirmó la revocación obligatoria de sesiones.',
      },
      500,
      corsHeaders
    );
  }

  return jsonResponse(
    {
      status: 'updated',
      usuario: result.usuario,
      ...(typeof result.session_revoked === 'boolean'
        ? { session_revoked: result.session_revoked }
        : {}),
    },
    200,
    corsHeaders
  );
});
