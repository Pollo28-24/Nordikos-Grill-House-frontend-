-- ======================================================================================
-- MIGRACIÓN: 20261206090000_f1_2b_m1_perfiles_alta_personal_y_cambio_clave.sql
-- DESCRIPCIÓN (Fase 1 Bloque 2 — MVP Etapa 2B sobre public.perfiles):
--   1. Añade columnas aditivas a public.perfiles: tipo_cuenta, debe_cambiar_clave y telefono
--      (sin tocar perfiles_rol_check ni ninguna de las 79 políticas existentes).
--   2. Revoca INSERT/UPDATE/DELETE directo sobre public.perfiles para authenticated y anon,
--      preservando SELECT RLS y manteniendo revocado UPDATE sobre rol, activo, tipo_cuenta
--      y debe_cambiar_clave.
--   3. Actualiza privado.manejar_nuevo_usuario_auth() para que altas vía panel_admin
--      (raw_app_meta_data->>'origen_alta' = 'panel_admin') nazcan atómicamente con
--      rol_inicial válido ('gerente'|'cajero'|'mesero'), activo=true y debe_cambiar_clave=true.
--   4. Expone RPC public.completar_primer_cambio_clave_v1() SECURITY DEFINER (search_path='')
--      exclusiva para auth.uid() activo, dejando debe_cambiar_clave=false.
--   5. Amplía privado.registrar_auditoria_perfiles() para registrar tipo_cuenta.
-- ROLLBACK: supabase/rollbacks/rollback_f1_2b_m1_perfiles_alta_personal_y_cambio_clave.sql
-- ======================================================================================

BEGIN;

-- 1. Evolución aditiva de public.perfiles (compatible 100% con los 2 admins activos actuales)
ALTER TABLE public.perfiles
  ADD COLUMN IF NOT EXISTS tipo_cuenta text NOT NULL DEFAULT 'personal',
  ADD COLUMN IF NOT EXISTS debe_cambiar_clave boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS telefono text;

ALTER TABLE public.perfiles
  DROP CONSTRAINT IF EXISTS perfiles_tipo_cuenta_check,
  ADD CONSTRAINT perfiles_tipo_cuenta_check
    CHECK (tipo_cuenta IN ('personal', 'cliente'));

-- 2. Cerrar escritura directa en public.perfiles desde navegador (solo Edge Function service_role / RPC)
REVOKE ALL ON TABLE public.perfiles FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.perfiles TO authenticated;
GRANT ALL ON TABLE public.perfiles TO service_role;

-- 3. Trigger de alta en auth.users: soporta panel_admin (gerente|cajero|mesero) y mantiene pendiente/false por defecto
CREATE OR REPLACE FUNCTION privado.manejar_nuevo_usuario_auth()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_origen_alta text;
  v_rol_inicial text;
  v_nombre text;
  v_telefono text;
BEGIN
  v_nombre := COALESCE(
    NULLIF(pg_catalog.btrim(COALESCE(NEW.raw_user_meta_data ->> 'nombre_completo', '')), ''),
    NULLIF(pg_catalog.btrim(COALESCE(NEW.raw_user_meta_data ->> 'full_name', '')), ''),
    NULLIF(pg_catalog.btrim(COALESCE(NEW.raw_user_meta_data ->> 'name', '')), ''),
    ''
  );
  v_telefono := NULLIF(
    pg_catalog.btrim(COALESCE(NULLIF(NEW.phone, ''), NEW.raw_user_meta_data ->> 'telefono', '')),
    ''
  );

  IF TG_OP = 'INSERT' THEN
    v_origen_alta := COALESCE(NEW.raw_app_meta_data ->> 'origen_alta', '');

    IF v_origen_alta = 'panel_admin' THEN
      v_rol_inicial := NULLIF(pg_catalog.btrim(COALESCE(NEW.raw_app_meta_data ->> 'rol_inicial', '')), '');
      IF v_rol_inicial IS NULL OR v_rol_inicial NOT IN ('gerente', 'cajero', 'mesero') THEN
        RAISE EXCEPTION 'Rol inicial no permitido para alta administrativa: %', COALESCE(v_rol_inicial, '<NULL>')
          USING ERRCODE = '22023';
      END IF;

      INSERT INTO public.perfiles (
        usuario_id, tipo_cuenta, nombre_completo, email, telefono, rol, activo, debe_cambiar_clave
      )
      VALUES (
        NEW.id,
        'personal',
        v_nombre,
        NEW.email,
        v_telefono,
        v_rol_inicial,
        true,
        true
      )
      ON CONFLICT (usuario_id) DO NOTHING;
    ELSE
      INSERT INTO public.perfiles (
        usuario_id, tipo_cuenta, nombre_completo, email, telefono, rol, activo, debe_cambiar_clave
      )
      VALUES (
        NEW.id,
        'personal',
        v_nombre,
        NEW.email,
        v_telefono,
        'pendiente',
        false,
        false
      )
      ON CONFLICT (usuario_id) DO NOTHING;
    END IF;
  ELSIF TG_OP = 'UPDATE' THEN
    -- GoTrue auth.admin.createUser puede insertar primero sin app_metadata y luego actualizar raw_app_meta_data:
    -- solo promover en la transición inicial de alta administrativa desde cuenta pendiente/inactiva (sin resurrección posterior).
    IF COALESCE(OLD.raw_app_meta_data ->> 'origen_alta', '') IS DISTINCT FROM 'panel_admin'
       AND COALESCE(NEW.raw_app_meta_data ->> 'origen_alta', '') = 'panel_admin' THEN
      v_rol_inicial := NULLIF(pg_catalog.btrim(COALESCE(NEW.raw_app_meta_data ->> 'rol_inicial', '')), '');
      IF v_rol_inicial IS NULL OR v_rol_inicial NOT IN ('gerente', 'cajero', 'mesero') THEN
        RAISE EXCEPTION 'Rol inicial no permitido para alta administrativa: %', COALESCE(v_rol_inicial, '<NULL>')
          USING ERRCODE = '22023';
      END IF;

      UPDATE public.perfiles
      SET email = NEW.email,
          nombre_completo = CASE WHEN v_nombre <> '' THEN v_nombre ELSE nombre_completo END,
          telefono = COALESCE(v_telefono, telefono),
          tipo_cuenta = 'personal',
          rol = v_rol_inicial,
          activo = true,
          debe_cambiar_clave = true
      WHERE usuario_id = NEW.id
        AND rol = 'pendiente'
        AND activo = false;
    ELSE
      UPDATE public.perfiles
      SET email = NEW.email,
          nombre_completo = CASE WHEN v_nombre <> '' THEN v_nombre ELSE nombre_completo END,
          telefono = COALESCE(v_telefono, telefono)
      WHERE usuario_id = NEW.id;
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION privado.manejar_nuevo_usuario_auth() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS al_crear_usuario_auth ON auth.users;
CREATE TRIGGER al_crear_usuario_auth
  AFTER INSERT OR UPDATE OF email, raw_user_meta_data, raw_app_meta_data ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION privado.manejar_nuevo_usuario_auth();

-- 4. RPC controlada para completar onboarding de primer cambio de clave (sin abrir UPDATE directo)
CREATE OR REPLACE FUNCTION public.completar_primer_cambio_clave_v1()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_perfil public.perfiles%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Se requiere sesión autenticada para completar el cambio de contraseña.'
      USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_perfil
  FROM public.perfiles
  WHERE usuario_id = v_uid
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'status', 'error',
      'error_code', 'PROFILE_NOT_FOUND',
      'message', 'No se encontró perfil asociado al usuario actual.'
    );
  END IF;

  IF NOT v_perfil.activo OR v_perfil.rol = 'pendiente' OR v_perfil.tipo_cuenta IS DISTINCT FROM 'personal' THEN
    RAISE EXCEPTION 'Solo cuentas activas de personal pueden completar el cambio de contraseña inicial.'
      USING ERRCODE = '42501';
  END IF;

  UPDATE public.perfiles
  SET debe_cambiar_clave = false
  WHERE usuario_id = v_uid
    AND debe_cambiar_clave IS DISTINCT FROM false;

  RETURN jsonb_build_object(
    'status', 'success',
    'usuario_id', v_uid,
    'debe_cambiar_clave', false
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.completar_primer_cambio_clave_v1() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.completar_primer_cambio_clave_v1() TO authenticated, service_role;

-- 4b. RPC exclusiva para service_role: revocar sesiones y refresh tokens activos al desactivar personal
CREATE OR REPLACE FUNCTION public.revocar_sesiones_usuario_v1(p_usuario_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_deleted_sessions integer := 0;
BEGIN
  IF p_usuario_id IS NULL THEN
    RAISE EXCEPTION 'p_usuario_id es obligatorio para revocar sesiones.'
      USING ERRCODE = '22023';
  END IF;

  DELETE FROM auth.refresh_tokens
  WHERE user_id = p_usuario_id::text
     OR session_id IN (
       SELECT id FROM auth.sessions WHERE user_id = p_usuario_id
     );

  DELETE FROM auth.sessions
  WHERE user_id = p_usuario_id;
  GET DIAGNOSTICS v_deleted_sessions = ROW_COUNT;

  RETURN jsonb_build_object(
    'status', 'revoked',
    'usuario_id', p_usuario_id,
    'deleted_sessions', v_deleted_sessions
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.revocar_sesiones_usuario_v1(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.revocar_sesiones_usuario_v1(uuid) TO service_role;

-- 4c. RPC exclusiva para service_role: verificación exacta de email en perfiles sin wildcards ILIKE
CREATE OR REPLACE FUNCTION public.admin_existe_email_perfil_v1(p_email text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.perfiles p
    WHERE p.email IS NOT NULL
      AND pg_catalog.lower(pg_catalog.btrim(p.email)) =
          pg_catalog.lower(pg_catalog.btrim(COALESCE(p_email, '')))
  );
$function$;

REVOKE ALL ON FUNCTION public.admin_existe_email_perfil_v1(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_existe_email_perfil_v1(text) TO service_role;

-- 4d. RPC exclusiva para service_role: gestión atómica de personal con bloqueo FOR UPDATE contra carrera de último admin
CREATE OR REPLACE FUNCTION public.admin_gestionar_personal_v1(
  p_actor_id uuid,
  p_target_id uuid,
  p_accion text,
  p_rol text DEFAULT NULL,
  p_activo boolean DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_actor public.perfiles%ROWTYPE;
  v_target public.perfiles%ROWTYPE;
  v_updated public.perfiles%ROWTYPE;
  v_next_rol text;
  v_next_activo boolean;
  v_touches_active_admin boolean;
  v_removes_admin_power boolean;
  v_other_admins integer;
  v_session_revoked boolean := NULL;
  v_datos_nuevos jsonb;
BEGIN
  IF p_actor_id IS NULL OR p_target_id IS NULL THEN
    RAISE EXCEPTION 'p_actor_id y p_target_id son obligatorios.'
      USING ERRCODE = '22023';
  END IF;

  -- Serializar en orden determinístico de usuario_id todas las filas implicadas + admins activos
  PERFORM 1
  FROM public.perfiles
  WHERE usuario_id IN (p_actor_id, p_target_id)
     OR (rol = 'admin' AND activo = true)
  ORDER BY usuario_id
  FOR UPDATE;

  SELECT * INTO v_actor
  FROM public.perfiles
  WHERE usuario_id = p_actor_id;

  IF NOT FOUND
     OR v_actor.activo IS NOT TRUE
     OR v_actor.tipo_cuenta IS DISTINCT FROM 'personal'
     OR v_actor.rol IS DISTINCT FROM 'admin' THEN
    RETURN jsonb_build_object(
      'status', 'error',
      'http_status', 403,
      'error_code', 'FORBIDDEN_ADMIN_ONLY',
      'error', 'Acceso denegado: solo el Administrador activo puede ejecutar esta operación.'
    );
  END IF;

  SELECT * INTO v_target
  FROM public.perfiles
  WHERE usuario_id = p_target_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'status', 'error',
      'http_status', 404,
      'error_code', 'PROFILE_NOT_FOUND',
      'error', 'No se encontró el perfil indicado.'
    );
  END IF;

  IF v_target.tipo_cuenta IS DISTINCT FROM 'personal' THEN
    RETURN jsonb_build_object(
      'status', 'error',
      'http_status', 400,
      'error_code', 'INVALID_ACCOUNT_TYPE',
      'error', 'Solo cuentas de personal pueden administrarse desde este módulo.'
    );
  END IF;

  IF p_accion = 'cambiar_rol' THEN
    IF p_rol IS NULL OR pg_catalog.btrim(p_rol) NOT IN ('gerente', 'cajero', 'mesero') THEN
      RETURN jsonb_build_object(
        'status', 'error',
        'http_status', 400,
        'error_code', 'INVALID_ROLE',
        'error', 'Rol no permitido. Roles asignables: gerente, cajero, mesero.'
      );
    END IF;
    IF v_target.usuario_id = p_actor_id THEN
      RETURN jsonb_build_object(
        'status', 'error',
        'http_status', 409,
        'error_code', 'SELF_ROLE_CHANGE_FORBIDDEN',
        'error', 'No puedes cambiar o degradar tu propio rol administrativo.'
      );
    END IF;
    v_next_rol := pg_catalog.btrim(p_rol);
    v_next_activo := v_target.activo;
  ELSIF p_accion = 'cambiar_estado' THEN
    IF p_activo IS NULL THEN
      RETURN jsonb_build_object(
        'status', 'error',
        'http_status', 400,
        'error_code', 'INVALID_STATUS',
        'error', 'El campo activo debe ser booleano.'
      );
    END IF;
    IF v_target.usuario_id = p_actor_id AND p_activo = false THEN
      RETURN jsonb_build_object(
        'status', 'error',
        'http_status', 409,
        'error_code', 'SELF_DEACTIVATION_FORBIDDEN',
        'error', 'No puedes desactivar tu propia cuenta administrativa.'
      );
    END IF;
    v_next_rol := v_target.rol;
    v_next_activo := p_activo;
  ELSE
    RETURN jsonb_build_object(
      'status', 'error',
      'http_status', 400,
      'error_code', 'INVALID_ACTION',
      'error', 'Acción inválida. Acciones permitidas: cambiar_rol, cambiar_estado.'
    );
  END IF;

  v_touches_active_admin := (v_target.rol = 'admin' AND v_target.activo = true);
  v_removes_admin_power := (v_next_rol IS DISTINCT FROM 'admin' OR v_next_activo = false);

  IF v_touches_active_admin AND v_removes_admin_power THEN
    SELECT pg_catalog.count(*)::integer INTO v_other_admins
    FROM public.perfiles
    WHERE rol = 'admin'
      AND activo = true
      AND usuario_id <> v_target.usuario_id;

    IF COALESCE(v_other_admins, 0) < 1 THEN
      RETURN jsonb_build_object(
        'status', 'error',
        'http_status', 409,
        'error_code', 'LAST_ADMIN_PROTECTED',
        'error', 'No se puede desactivar ni degradar al último administrador activo del sistema.'
      );
    END IF;
  END IF;

  UPDATE public.perfiles
  SET rol = v_next_rol,
      activo = v_next_activo
  WHERE usuario_id = v_target.usuario_id
  RETURNING * INTO v_updated;

  IF p_accion = 'cambiar_estado' AND v_next_activo = false THEN
    PERFORM public.revocar_sesiones_usuario_v1(v_target.usuario_id);
    v_session_revoked := true;
  END IF;

  v_datos_nuevos := jsonb_build_object(
    'rol', v_updated.rol,
    'activo', v_updated.activo,
    'tipo_cuenta', v_updated.tipo_cuenta,
    'accion_admin', p_accion
  );
  IF v_session_revoked IS NOT NULL THEN
    v_datos_nuevos := v_datos_nuevos || jsonb_build_object('session_revoked', v_session_revoked);
  END IF;

  INSERT INTO public.registros_auditoria (
    tabla, registro_id, accion, actor_usuario_id, datos_anteriores, datos_nuevos
  )
  VALUES (
    'perfiles',
    v_target.usuario_id::text,
    'UPDATE',
    p_actor_id,
    jsonb_build_object('rol', v_target.rol, 'activo', v_target.activo, 'tipo_cuenta', v_target.tipo_cuenta),
    v_datos_nuevos
  );

  RETURN jsonb_build_object(
    'status', 'updated',
    'usuario', jsonb_build_object(
      'usuario_id', v_updated.usuario_id,
      'nombre_completo', v_updated.nombre_completo,
      'email', v_updated.email,
      'telefono', v_updated.telefono,
      'rol', v_updated.rol,
      'tipo_cuenta', v_updated.tipo_cuenta,
      'activo', v_updated.activo,
      'debe_cambiar_clave', v_updated.debe_cambiar_clave,
      'created_at', v_updated.created_at
    )
  ) || CASE WHEN v_session_revoked IS NOT NULL THEN jsonb_build_object('session_revoked', v_session_revoked) ELSE '{}'::jsonb END;
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_gestionar_personal_v1(uuid, uuid, text, text, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_gestionar_personal_v1(uuid, uuid, text, text, boolean) TO service_role;

-- 5. Ampliar trigger de auditoría de perfiles para registrar también tipo_cuenta
CREATE OR REPLACE FUNCTION privado.registrar_auditoria_perfiles()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_actor uuid;
BEGIN
  v_actor := privado.resolver_actor_usuario_id();

  IF TG_OP = 'INSERT' THEN
    INSERT INTO public.registros_auditoria (
      tabla, registro_id, accion, actor_usuario_id, datos_anteriores, datos_nuevos
    )
    VALUES (
      'perfiles', NEW.usuario_id::text, 'INSERT', v_actor, NULL,
      jsonb_build_object('rol', NEW.rol, 'activo', NEW.activo, 'tipo_cuenta', NEW.tipo_cuenta)
    );
    RETURN NEW;
  ELSIF TG_OP = 'UPDATE' THEN
    IF NEW.rol IS DISTINCT FROM OLD.rol
       OR NEW.activo IS DISTINCT FROM OLD.activo
       OR NEW.tipo_cuenta IS DISTINCT FROM OLD.tipo_cuenta THEN
      INSERT INTO public.registros_auditoria (
        tabla, registro_id, accion, actor_usuario_id, datos_anteriores, datos_nuevos
      )
      VALUES (
        'perfiles', NEW.usuario_id::text, 'UPDATE', v_actor,
        jsonb_build_object('rol', OLD.rol, 'activo', OLD.activo, 'tipo_cuenta', OLD.tipo_cuenta),
        jsonb_build_object('rol', NEW.rol, 'activo', NEW.activo, 'tipo_cuenta', NEW.tipo_cuenta)
      );
    END IF;
    RETURN NEW;
  ELSIF TG_OP = 'DELETE' THEN
    INSERT INTO public.registros_auditoria (
      tabla, registro_id, accion, actor_usuario_id, datos_anteriores, datos_nuevos
    )
    VALUES (
      'perfiles', OLD.usuario_id::text, 'DELETE', v_actor,
      jsonb_build_object('rol', OLD.rol, 'activo', OLD.activo, 'tipo_cuenta', OLD.tipo_cuenta), NULL
    );
    RETURN OLD;
  END IF;

  RETURN NULL;
END;
$function$;

REVOKE ALL ON FUNCTION privado.registrar_auditoria_perfiles() FROM PUBLIC, anon, authenticated;

COMMIT;
