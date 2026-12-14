import { createClient, type SupabaseClient, type User } from 'jsr:@supabase/supabase-js@2';

export const ASSIGNABLE_STAFF_ROLES = ['gerente', 'cajero', 'mesero', 'cocinero', 'repartidor'] as const;
export type AssignableStaffRole = (typeof ASSIGNABLE_STAFF_ROLES)[number];

const DEFAULT_ALLOWED_ORIGINS = [
  'https://nordikos-grill-house-frontend.vercel.app',
  'http://localhost:4200',
];

function getAllowedOrigins(): string[] {
  const raw = Deno.env.get('ALLOWED_ORIGINS');
  if (!raw || !raw.trim()) {
    return DEFAULT_ALLOWED_ORIGINS;
  }
  const parsed = raw
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0 && item !== '*');
  return parsed.length > 0 ? parsed : DEFAULT_ALLOWED_ORIGINS;
}

export function resolveCorsHeaders(req: Request): { allowed: boolean; headers: Record<string, string> } {
  const origin = req.headers.get('Origin');
  if (!origin) {
    return { allowed: true, headers: {} };
  }

  const allowedOrigins = getAllowedOrigins();
  if (!allowedOrigins.includes(origin)) {
    return { allowed: false, headers: {} };
  }

  return {
    allowed: true,
    headers: {
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Vary': 'Origin',
    },
  };
}

export function jsonResponse(
  body: Record<string, unknown>,
  status: number,
  corsHeaders: Record<string, string> = {}
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      ...corsHeaders,
    },
  });
}

const MAX_JSON_BODY_BYTES = 16 * 1024; // 16 KB

async function readBoundedText(
  req: Request,
  corsHeaders: Record<string, string>
): Promise<{ text: string | null; errorResponse: Response | null }> {
  const rawLength = req.headers.get('Content-Length');
  if (rawLength !== null && rawLength.trim() !== '') {
    const parsedLength = Number(rawLength.trim());
    if (!Number.isInteger(parsedLength) || parsedLength < 0) {
      return {
        text: null,
        errorResponse: jsonResponse(
          { error_code: 'INVALID_JSON', error: 'Cabecera Content-Length inválida.' },
          400,
          corsHeaders
        ),
      };
    }
    if (parsedLength > MAX_JSON_BODY_BYTES) {
      return {
        text: null,
        errorResponse: jsonResponse(
          { error_code: 'PAYLOAD_TOO_LARGE', error: 'La solicitud excede el límite máximo de 16 KB.' },
          413,
          corsHeaders
        ),
      };
    }
  }

  if (!req.body) {
    return { text: '', errorResponse: null };
  }

  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;

      totalBytes += value.byteLength;
      if (totalBytes > MAX_JSON_BODY_BYTES) {
        try {
          await reader.cancel();
        } catch {
          // Ignorar error de cancelación del stream
        }
        return {
          text: null,
          errorResponse: jsonResponse(
            { error_code: 'PAYLOAD_TOO_LARGE', error: 'La solicitud excede el límite máximo de 16 KB.' },
            413,
            corsHeaders
          ),
        };
      }
      chunks.push(value);
    }
  } catch {
    return {
      text: null,
      errorResponse: jsonResponse(
        { error_code: 'INVALID_JSON', error: 'No se pudo leer el cuerpo de la solicitud.' },
        400,
        corsHeaders
      ),
    };
  }

  const merged = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return { text: new TextDecoder().decode(merged), errorResponse: null };
}

export async function parseJsonBody(
  req: Request,
  corsHeaders: Record<string, string>
): Promise<{ data: Record<string, unknown> | null; errorResponse: Response | null }> {
  const { text, errorResponse: readError } = await readBoundedText(req, corsHeaders);
  if (readError || text === null) {
    return { data: null, errorResponse: readError };
  }

  if (!text.trim()) {
    return {
      data: null,
      errorResponse: jsonResponse(
        { error_code: 'INVALID_JSON', error: 'El cuerpo de la solicitud no puede estar vacío.' },
        400,
        corsHeaders
      ),
    };
  }

  try {
    const raw = JSON.parse(text);
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return {
        data: null,
        errorResponse: jsonResponse(
          { error_code: 'INVALID_JSON', error: 'El cuerpo de la solicitud debe ser un objeto JSON.' },
          400,
          corsHeaders
        ),
      };
    }
    return { data: raw as Record<string, unknown>, errorResponse: null };
  } catch {
    return {
      data: null,
      errorResponse: jsonResponse(
        { error_code: 'INVALID_JSON', error: 'Cuerpo JSON malformado.' },
        400,
        corsHeaders
      ),
    };
  }
}

export interface VerifiedAdminContext {
  caller: User;
  adminClient: SupabaseClient;
  corsHeaders: Record<string, string>;
}

export async function verifyAdminRequest(
  req: Request
): Promise<{ ctx: VerifiedAdminContext | null; errorResponse: Response | null }> {
  const cors = resolveCorsHeaders(req);
  if (!cors.allowed) {
    return {
      ctx: null,
      errorResponse: jsonResponse(
        { error_code: 'FORBIDDEN_ORIGIN', error: 'Origen no autorizado.' },
        403
      ),
    };
  }

  if (req.method === 'OPTIONS') {
    return {
      ctx: null,
      errorResponse: new Response(null, { status: 204, headers: cors.headers }),
    };
  }

  if (req.method !== 'POST') {
    return {
      ctx: null,
      errorResponse: jsonResponse(
        { error_code: 'METHOD_NOT_ALLOWED', error: 'Método HTTP no permitido.' },
        405,
        cors.headers
      ),
    };
  }

  const authHeader = req.headers.get('Authorization');
  if (!authHeader || !/^Bearer\s+\S+/i.test(authHeader)) {
    return {
      ctx: null,
      errorResponse: jsonResponse(
        { error_code: 'UNAUTHORIZED', error: 'Token de autorización requerido.' },
        401,
        cors.headers
      ),
    };
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');

  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    return {
      ctx: null,
      errorResponse: jsonResponse(
        { error_code: 'SERVER_CONFIG_ERROR', error: 'Configuración incompleta en Edge Function.' },
        500,
        cors.headers
      ),
    };
  }

  const callerClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const {
    data: { user: caller },
    error: authError,
  } = await callerClient.auth.getUser();

  if (authError || !caller) {
    return {
      ctx: null,
      errorResponse: jsonResponse(
        { error_code: 'INVALID_SESSION', error: 'Sesión inválida o expirada.' },
        401,
        cors.headers
      ),
    };
  }

  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: callerProfile, error: profileErr } = await adminClient
    .from('perfiles')
    .select('usuario_id, rol, activo, tipo_cuenta')
    .eq('usuario_id', caller.id)
    .maybeSingle();

  if (profileErr) {
    return {
      ctx: null,
      errorResponse: jsonResponse(
        { error_code: 'PROFILE_CHECK_FAILED', error: 'No se pudo verificar el perfil del solicitante.' },
        500,
        cors.headers
      ),
    };
  }

  if (
    !callerProfile ||
    callerProfile.activo !== true ||
    callerProfile.tipo_cuenta !== 'personal' ||
    callerProfile.rol !== 'admin'
  ) {
    return {
      ctx: null,
      errorResponse: jsonResponse(
        {
          error_code: 'FORBIDDEN_ADMIN_ONLY',
          error: 'Acceso denegado: solo el Administrador activo puede ejecutar esta operación.',
        },
        403,
        cors.headers
      ),
    };
  }

  return {
    ctx: { caller, adminClient, corsHeaders: cors.headers },
    errorResponse: null,
  };
}
