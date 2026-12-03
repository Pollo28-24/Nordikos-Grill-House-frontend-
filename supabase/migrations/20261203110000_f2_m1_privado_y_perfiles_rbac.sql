-- ======================================================================================
-- MIGRATION: 20261203110000_f2_m1_privado_y_perfiles_rbac.sql
-- DESCRIPTION: Fase 2 (Local unico) - M1:
--              1. Crea esquema privado (no expuesto por PostgREST) y permisos base.
--              2. Crea public.perfiles vinculada a auth.users con roles RBAC
--                 ('admin','gerente','cajero','mesero','cocinero','pendiente').
--              3. Crea helpers SECURITY DEFINER (SET search_path = ''):
--                 privado.es_staff_activo() y privado.tiene_rol(text[]).
--              4. Crea trigger al_crear_usuario_auth en auth.users para que todo nuevo
--                 auto-registro ingrese como rol='pendiente', activo=false.
--              5. Crea guarda privado.proteger_ultimo_admin() contra auto-bloqueo.
--              6. Backfill sin interrupcion: usuarios confirmados existentes -> admin/activo;
--                 no confirmados -> pendiente/inactivo.
--              7. Habilita RLS en public.perfiles con politicas disjuntas (0006=0).
-- ROLLBACK: Ver supabase/rollbacks/rollback_f2_m1_privado_y_perfiles_rbac.sql
-- ======================================================================================

BEGIN;

-- 1. Esquema privado para helpers de seguridad y triggers
CREATE SCHEMA IF NOT EXISTS privado;
REVOKE ALL ON SCHEMA privado FROM PUBLIC;
GRANT USAGE ON SCHEMA privado TO authenticated, service_role;

-- 2. Tabla public.perfiles
CREATE TABLE IF NOT EXISTS public.perfiles (
  usuario_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  nombre_completo text NOT NULL DEFAULT '',
  email text,
  rol text NOT NULL DEFAULT 'pendiente'
    CONSTRAINT perfiles_rol_check CHECK (rol IN ('admin', 'gerente', 'cajero', 'mesero', 'cocinero', 'pendiente')),
  activo boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_perfiles_rol_activo
  ON public.perfiles (rol, activo);

ALTER TABLE public.perfiles ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.perfiles FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.perfiles TO authenticated, service_role;

-- 3. Trigger de updated_at en public.perfiles
CREATE OR REPLACE FUNCTION privado.set_perfiles_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $function$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_perfiles_updated_at ON public.perfiles;
CREATE TRIGGER trg_perfiles_updated_at
  BEFORE UPDATE ON public.perfiles
  FOR EACH ROW
  EXECUTE FUNCTION privado.set_perfiles_updated_at();

-- 4. Guarda para impedir quedarse sin ningun admin activo desde sesiones de aplicacion
CREATE OR REPLACE FUNCTION privado.proteger_ultimo_admin()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_other_admins bigint;
BEGIN
  -- Permitir mantenimiento directo por superusuario/migraciones sin JWT activo
  IF (SELECT auth.uid()) IS NULL THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF OLD.rol = 'admin' AND OLD.activo = true THEN
    IF TG_OP = 'DELETE' OR NEW.rol <> 'admin' OR NEW.activo = false THEN
      SELECT count(*) INTO v_other_admins
      FROM public.perfiles
      WHERE rol = 'admin'
        AND activo = true
        AND usuario_id <> OLD.usuario_id;

      IF v_other_admins = 0 THEN
        RAISE EXCEPTION 'No se puede desactivar, degradar ni eliminar al último administrador activo.'
          USING ERRCODE = 'P0001';
      END IF;
    END IF;
  END IF;

  RETURN COALESCE(NEW, OLD);
END;
$function$;

DROP TRIGGER IF EXISTS trg_perfiles_proteger_ultimo_admin ON public.perfiles;
CREATE TRIGGER trg_perfiles_proteger_ultimo_admin
  BEFORE UPDATE OR DELETE ON public.perfiles
  FOR EACH ROW
  EXECUTE FUNCTION privado.proteger_ultimo_admin();

-- 5. Sincronizacion automatica auth.users -> public.perfiles (nuevos entran pendiente/inactivo)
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

DROP TRIGGER IF EXISTS al_crear_usuario_auth ON auth.users;
CREATE TRIGGER al_crear_usuario_auth
  AFTER INSERT OR UPDATE OF email, raw_user_meta_data ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION privado.manejar_nuevo_usuario_auth();

-- 6. Backfill inicial de usuarios existentes en auth.users (cero interrupcion en produccion)
INSERT INTO public.perfiles (usuario_id, nombre_completo, email, rol, activo)
SELECT
  u.id,
  COALESCE(
    NULLIF(pg_catalog.btrim(COALESCE(u.raw_user_meta_data->>'full_name', '')), ''),
    NULLIF(pg_catalog.btrim(COALESCE(u.raw_user_meta_data->>'name', '')), ''),
    ''
  ),
  u.email,
  CASE WHEN u.email_confirmed_at IS NOT NULL THEN 'admin' ELSE 'pendiente' END,
  (u.email_confirmed_at IS NOT NULL)
FROM auth.users u
ON CONFLICT (usuario_id) DO NOTHING;

-- 7. Helpers RBAC SECURITY DEFINER (evitan recursion RLS y fijan search_path = '')
CREATE OR REPLACE FUNCTION privado.es_staff_activo()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.perfiles p
    WHERE p.usuario_id = (SELECT auth.uid())
      AND p.activo = true
      AND p.rol IN ('admin', 'gerente', 'cajero', 'mesero', 'cocinero')
  );
$function$;

CREATE OR REPLACE FUNCTION privado.tiene_rol(p_roles text[])
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.perfiles p
    WHERE p.usuario_id = (SELECT auth.uid())
      AND p.activo = true
      AND p.rol = ANY(p_roles)
  );
$function$;

REVOKE ALL ON FUNCTION privado.es_staff_activo() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION privado.es_staff_activo() TO authenticated, service_role;

REVOKE ALL ON FUNCTION privado.tiene_rol(text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION privado.tiene_rol(text[]) TO authenticated, service_role;

REVOKE ALL ON FUNCTION privado.set_perfiles_updated_at() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION privado.proteger_ultimo_admin() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION privado.manejar_nuevo_usuario_auth() FROM PUBLIC, anon, authenticated;

-- 8. Politicas RLS en public.perfiles (una sola politica permisiva por comando -> 0006 = 0)
DROP POLICY IF EXISTS perfiles_select_self_or_manager ON public.perfiles;
CREATE POLICY perfiles_select_self_or_manager
  ON public.perfiles
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING (
    usuario_id = (SELECT auth.uid())
    OR privado.tiene_rol(ARRAY['admin', 'gerente'])
  );

DROP POLICY IF EXISTS perfiles_insert_admin ON public.perfiles;
CREATE POLICY perfiles_insert_admin
  ON public.perfiles
  AS PERMISSIVE
  FOR INSERT
  TO authenticated
  WITH CHECK (privado.tiene_rol(ARRAY['admin']));

DROP POLICY IF EXISTS perfiles_update_admin ON public.perfiles;
CREATE POLICY perfiles_update_admin
  ON public.perfiles
  AS PERMISSIVE
  FOR UPDATE
  TO authenticated
  USING (privado.tiene_rol(ARRAY['admin']))
  WITH CHECK (privado.tiene_rol(ARRAY['admin']));

DROP POLICY IF EXISTS perfiles_delete_admin ON public.perfiles;
CREATE POLICY perfiles_delete_admin
  ON public.perfiles
  AS PERMISSIVE
  FOR DELETE
  TO authenticated
  USING (privado.tiene_rol(ARRAY['admin']));

COMMIT;
