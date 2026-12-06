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

  IF NOT v_perfil.activo OR v_perfil.rol = 'pendiente' THEN
    RAISE EXCEPTION 'Solo cuentas activas pueden completar el cambio de contraseña inicial.'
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
