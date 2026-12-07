-- ======================================================================================
-- MIGRACIÓN: F1-2C-M3 — Custom Access Token Hook sobre public.perfiles (Fail-Open)
-- DESCRIPCIÓN:
--   1. Implementa privado.custom_access_token_hook(event jsonb) leyendo public.perfiles
--      (sin depender de tablas diferidas como miembros_sucursal).
--   2. Preserva íntegros todos los claims estándar de GoTrue (aud, exp, iat, sub, email,
--      phone, app_metadata, user_metadata, role, aal, amr, session_id, is_anonymous) y
--      enriquece app_rol, app_tipo_cuenta, app_activo, app_debe_cambiar_clave y app_cliente_id.
--   3. Envuelve toda la lógica en EXCEPTION WHEN OTHERS (fail-open) para nunca bloquear
--      emisión ni refresh de JWT si existiera cualquier inconsistencia transitoria.
--   4. Otorga EXECUTE exclusivamente a supabase_auth_admin y service_role (y USAGE en privado).
-- ======================================================================================

BEGIN;

CREATE OR REPLACE FUNCTION privado.custom_access_token_hook(event jsonb)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_user_id_raw text;
  v_uid uuid;
  v_claims jsonb;
  v_app_meta jsonb;
  v_rol text;
  v_tipo_cuenta text;
  v_activo boolean;
  v_debe_cambiar boolean;
  v_cliente_id bigint;
BEGIN
  IF event IS NULL OR jsonb_typeof(event) <> 'object' THEN
    RETURN event;
  END IF;

  v_claims := COALESCE(event->'claims', '{}'::jsonb);
  IF jsonb_typeof(v_claims) <> 'object' THEN
    RETURN event;
  END IF;

  v_user_id_raw := NULLIF(pg_catalog.btrim(COALESCE(event->>'user_id', '')), '');
  IF v_user_id_raw IS NULL
     OR v_user_id_raw !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RETURN jsonb_build_object('claims', v_claims);
  END IF;

  v_uid := v_user_id_raw::uuid;

  SELECT p.rol, p.tipo_cuenta, p.activo, p.debe_cambiar_clave
  INTO v_rol, v_tipo_cuenta, v_activo, v_debe_cambiar
  FROM public.perfiles p
  WHERE p.usuario_id = v_uid;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('claims', v_claims);
  END IF;

  IF v_rol = 'cliente' AND v_activo = true THEN
    SELECT c.id INTO v_cliente_id
    FROM public.clientes c
    WHERE c.usuario_id = v_uid
    LIMIT 1;
  ELSE
    v_cliente_id := NULL;
  END IF;

  v_app_meta := COALESCE(v_claims->'app_metadata', '{}'::jsonb);
  IF jsonb_typeof(v_app_meta) <> 'object' THEN
    v_app_meta := '{}'::jsonb;
  END IF;

  v_app_meta := v_app_meta || jsonb_build_object(
    'app_rol', v_rol,
    'app_tipo_cuenta', v_tipo_cuenta,
    'app_activo', v_activo,
    'app_debe_cambiar_clave', v_debe_cambiar
  );

  v_claims := v_claims || jsonb_build_object(
    'app_metadata', v_app_meta,
    'app_rol', v_rol,
    'app_tipo_cuenta', v_tipo_cuenta,
    'app_activo', v_activo,
    'app_debe_cambiar_clave', v_debe_cambiar
  );

  IF v_cliente_id IS NOT NULL THEN
    v_claims := v_claims || jsonb_build_object('app_cliente_id', v_cliente_id);
  END IF;

  RETURN jsonb_build_object('claims', v_claims);
EXCEPTION
  WHEN OTHERS THEN
    -- Fail-open obligatorio para no interrumpir autenticación ante errores inesperados
    RETURN COALESCE(event, '{}'::jsonb);
END;
$function$;

REVOKE ALL ON FUNCTION privado.custom_access_token_hook(jsonb) FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'supabase_auth_admin') THEN
    GRANT USAGE ON SCHEMA privado TO supabase_auth_admin;
    GRANT EXECUTE ON FUNCTION privado.custom_access_token_hook(jsonb) TO supabase_auth_admin;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT EXECUTE ON FUNCTION privado.custom_access_token_hook(jsonb) TO service_role;
  END IF;
END $$;

COMMIT;
