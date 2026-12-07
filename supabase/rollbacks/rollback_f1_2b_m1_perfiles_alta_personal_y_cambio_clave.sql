-- ======================================================================================
-- ROLLBACK IDEMPOTENTE: F1-2B-M1 (20261206090000_f1_2b_m1_perfiles_alta_personal_y_cambio_clave.sql)
-- ======================================================================================

BEGIN;

DROP FUNCTION IF EXISTS public.admin_gestionar_personal_v1(uuid, uuid, text, text, boolean);
DROP FUNCTION IF EXISTS public.admin_existe_email_perfil_v1(text);
DROP FUNCTION IF EXISTS public.revocar_sesiones_usuario_v1(uuid);
DROP FUNCTION IF EXISTS public.completar_primer_cambio_clave_v1();

CREATE OR REPLACE FUNCTION privado.manejar_nuevo_usuario_auth()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_nombre text;
BEGIN
  v_nombre := COALESCE(
    NULLIF(pg_catalog.btrim(COALESCE(NEW.raw_user_meta_data->>'full_name', '')), ''),
    NULLIF(pg_catalog.btrim(COALESCE(NEW.raw_user_meta_data->>'name', '')), ''),
    ''
  );

  IF TG_OP = 'INSERT' THEN
    INSERT INTO public.perfiles (usuario_id, nombre_completo, email, rol, activo)
    VALUES (NEW.id, v_nombre, NEW.email, 'pendiente', false)
    ON CONFLICT (usuario_id) DO NOTHING;
  ELSIF TG_OP = 'UPDATE' THEN
    UPDATE public.perfiles
    SET email = NEW.email,
        nombre_completo = CASE WHEN v_nombre <> '' THEN v_nombre ELSE nombre_completo END
    WHERE usuario_id = NEW.id;
  END IF;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION privado.manejar_nuevo_usuario_auth() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS al_crear_usuario_auth ON auth.users;
CREATE TRIGGER al_crear_usuario_auth
  AFTER INSERT OR UPDATE OF email, raw_user_meta_data ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION privado.manejar_nuevo_usuario_auth();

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
      jsonb_build_object('rol', NEW.rol, 'activo', NEW.activo)
    );
    RETURN NEW;
  ELSIF TG_OP = 'UPDATE' THEN
    IF NEW.rol IS DISTINCT FROM OLD.rol OR NEW.activo IS DISTINCT FROM OLD.activo THEN
      INSERT INTO public.registros_auditoria (
        tabla, registro_id, accion, actor_usuario_id, datos_anteriores, datos_nuevos
      )
      VALUES (
        'perfiles', NEW.usuario_id::text, 'UPDATE', v_actor,
        jsonb_build_object('rol', OLD.rol, 'activo', OLD.activo),
        jsonb_build_object('rol', NEW.rol, 'activo', NEW.activo)
      );
    END IF;
    RETURN NEW;
  ELSIF TG_OP = 'DELETE' THEN
    INSERT INTO public.registros_auditoria (
      tabla, registro_id, accion, actor_usuario_id, datos_anteriores, datos_nuevos
    )
    VALUES (
      'perfiles', OLD.usuario_id::text, 'DELETE', v_actor,
      jsonb_build_object('rol', OLD.rol, 'activo', OLD.activo), NULL
    );
    RETURN OLD;
  END IF;

  RETURN NULL;
END;
$function$;

REVOKE ALL ON FUNCTION privado.registrar_auditoria_perfiles() FROM PUBLIC, anon, authenticated;

REVOKE ALL ON TABLE public.perfiles FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.perfiles TO authenticated, service_role;

ALTER TABLE public.perfiles
  DROP CONSTRAINT IF EXISTS perfiles_tipo_cuenta_check,
  DROP COLUMN IF EXISTS telefono,
  DROP COLUMN IF EXISTS debe_cambiar_clave,
  DROP COLUMN IF EXISTS tipo_cuenta;

COMMIT;
