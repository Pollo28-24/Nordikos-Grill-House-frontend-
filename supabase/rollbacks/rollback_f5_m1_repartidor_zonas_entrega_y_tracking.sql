-- ======================================================================================
-- ROLLBACK: rollback_f5_m1_repartidor_zonas_entrega_y_tracking.sql
-- DESCRIPCIÓN: Revierte de forma idempotente 20261215090000_f5_m1_repartidor_zonas_entrega_y_tracking.sql
--   restaurando exactamente las políticas RLS, funciones de personal y constraint de roles
--   previos a Fase 5 M1.
-- ======================================================================================

BEGIN;

-- 1. Restaurar políticas RLS previas (sin 'repartidor')
DROP POLICY IF EXISTS rbac_select_orders ON public.orders;
CREATE POLICY rbac_select_orders
  ON public.orders
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING (
    (SELECT privado.tiene_rol(ARRAY['admin'::text, 'gerente'::text, 'cajero'::text, 'mesero'::text]))
    OR (
      cliente_id IS NOT NULL
      AND cliente_id = (SELECT privado.cliente_id_actual())
    )
  );

DROP POLICY IF EXISTS rbac_select_order_items ON public.order_items;
CREATE POLICY rbac_select_order_items
  ON public.order_items
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING (
    (SELECT privado.tiene_rol(ARRAY['admin'::text, 'gerente'::text, 'cajero'::text, 'mesero'::text]))
    OR EXISTS (
      SELECT 1
      FROM public.orders o
      WHERE o.id = order_items.order_id
        AND o.cliente_id IS NOT NULL
        AND o.cliente_id = (SELECT privado.cliente_id_actual())
    )
  );

DROP POLICY IF EXISTS rbac_select_order_item_modificadores ON public.order_item_modificadores;
CREATE POLICY rbac_select_order_item_modificadores
  ON public.order_item_modificadores
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING (
    (SELECT privado.tiene_rol(ARRAY['admin'::text, 'gerente'::text, 'cajero'::text, 'mesero'::text]))
    OR EXISTS (
      SELECT 1
      FROM public.order_items oi
      JOIN public.orders o ON o.id = oi.order_id
      WHERE oi.id = order_item_modificadores.order_item_id
        AND o.cliente_id IS NOT NULL
        AND o.cliente_id = (SELECT privado.cliente_id_actual())
    )
  );

DROP POLICY IF EXISTS rbac_select_clientes ON public.clientes;
CREATE POLICY rbac_select_clientes
  ON public.clientes
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING (
    (SELECT privado.tiene_rol(ARRAY['admin'::text, 'gerente'::text, 'cajero'::text, 'mesero'::text]))
    OR id = (SELECT privado.cliente_id_actual())
  );

-- 2. Retirar publicación Realtime y eliminar tablas de tracking
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'ubicaciones_repartidores'
  ) THEN
    ALTER PUBLICATION supabase_realtime DROP TABLE public.ubicaciones_repartidores;
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'rutas_reparto'
  ) THEN
    ALTER PUBLICATION supabase_realtime DROP TABLE public.rutas_reparto;
  END IF;
END $$;

DROP TABLE IF EXISTS public.ubicaciones_repartidores CASCADE;
DROP TABLE IF EXISTS public.rutas_reparto CASCADE;

-- 3. Revertir columnas e índices en orders, order_requests, configuracion_operativa y zonas_entrega
DROP INDEX IF EXISTS public.idx_order_requests_zona_entrega_id;
ALTER TABLE public.order_requests
  DROP COLUMN IF EXISTS costo_envio,
  DROP COLUMN IF EXISTS zona_entrega_id;

DROP INDEX IF EXISTS public.idx_orders_sucursal_fecha_id_desc;
DROP INDEX IF EXISTS public.idx_orders_repartidor_estado_entrega;
DROP INDEX IF EXISTS public.idx_orders_repartidor_id;
DROP INDEX IF EXISTS public.idx_orders_zona_entrega_id;

ALTER TABLE public.orders
  DROP CONSTRAINT IF EXISTS chk_orders_estado_entrega;

ALTER TABLE public.orders
  DROP COLUMN IF EXISTS instrucciones_entrega,
  DROP COLUMN IF EXISTS motivo_fallo_entrega,
  DROP COLUMN IF EXISTS hora_entrega_real,
  DROP COLUMN IF EXISTS hora_salida_reparto,
  DROP COLUMN IF EXISTS hora_asignacion_reparto,
  DROP COLUMN IF EXISTS estado_entrega,
  DROP COLUMN IF EXISTS repartidor_id,
  DROP COLUMN IF EXISTS zona_entrega_id;

DROP TABLE IF EXISTS public.zonas_entrega CASCADE;

ALTER TABLE public.configuracion_operativa
  DROP COLUMN IF EXISTS coordenadas_actualizadas_en,
  DROP COLUMN IF EXISTS longitud_local,
  DROP COLUMN IF EXISTS latitud_local;

-- 4. Restaurar funciones de personal y constraint perfiles_rol_check (F3-M3)
CREATE OR REPLACE FUNCTION public.actualizar_mi_perfil_personal_v1(
  p_nombre_completo text,
  p_telefono text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_perfil public.perfiles%ROWTYPE;
  v_updated public.perfiles%ROWTYPE;
  v_nombre text;
  v_telefono text;
  v_telefono_digits text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Autenticación requerida para actualizar tu perfil.'
      USING ERRCODE = '42501';
  END IF;

  SELECT *
  INTO v_perfil
  FROM public.perfiles
  WHERE usuario_id = v_uid
  FOR UPDATE;

  IF NOT FOUND
     OR v_perfil.activo IS NOT TRUE
     OR v_perfil.tipo_cuenta IS DISTINCT FROM 'personal'
     OR v_perfil.rol NOT IN ('admin', 'gerente', 'cajero', 'mesero', 'cocinero') THEN
    RAISE EXCEPTION 'Solo cuentas activas de personal pueden actualizar este perfil.'
      USING ERRCODE = '42501';
  END IF;

  v_nombre := NULLIF(pg_catalog.btrim(COALESCE(p_nombre_completo, '')), '');
  IF v_nombre IS NULL
     OR pg_catalog.char_length(v_nombre) < 2
     OR pg_catalog.char_length(v_nombre) > 120 THEN
    RETURN jsonb_build_object(
      'status', 'error',
      'error_code', 'INVALID_NAME',
      'message', 'El nombre completo debe tener entre 2 y 120 caracteres.'
    );
  END IF;

  v_telefono := NULLIF(pg_catalog.btrim(COALESCE(p_telefono, '')), '');
  IF v_telefono IS NOT NULL THEN
    v_telefono_digits := NULLIF(pg_catalog.regexp_replace(v_telefono, '[^0-9]', '', 'g'), '');
    IF v_telefono !~ '^[+0-9() -]{7,20}$'
       OR v_telefono_digits IS NULL
       OR pg_catalog.char_length(v_telefono_digits) < 7
       OR pg_catalog.char_length(v_telefono_digits) > 15 THEN
      RETURN jsonb_build_object(
        'status', 'error',
        'error_code', 'INVALID_PHONE',
        'message', 'Ingresa un número telefónico válido (7 a 15 dígitos).'
      );
    END IF;
  END IF;

  UPDATE public.perfiles
  SET nombre_completo = v_nombre,
      telefono = v_telefono
  WHERE usuario_id = v_uid
  RETURNING * INTO v_updated;

  RETURN jsonb_build_object(
    'status', 'success',
    'perfil', jsonb_build_object(
      'usuario_id', v_updated.usuario_id,
      'nombre_completo', v_updated.nombre_completo,
      'email', v_updated.email,
      'telefono', v_updated.telefono,
      'rol', v_updated.rol,
      'tipo_cuenta', v_updated.tipo_cuenta,
      'activo', v_updated.activo,
      'debe_cambiar_clave', v_updated.debe_cambiar_clave
    )
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.actualizar_mi_perfil_personal_v1(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.actualizar_mi_perfil_personal_v1(text, text) TO authenticated, service_role;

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
    IF p_rol IS NULL OR pg_catalog.btrim(p_rol) NOT IN ('gerente', 'cajero', 'mesero', 'cocinero') THEN
      RETURN jsonb_build_object(
        'status', 'error',
        'http_status', 400,
        'error_code', 'INVALID_ROLE',
        'error', 'Rol no permitido. Roles asignables: gerente, cajero, mesero, cocinero.'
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
  v_perfil_rol text;
  v_perfil_activo boolean;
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
      IF v_rol_inicial IS NULL OR v_rol_inicial NOT IN ('gerente', 'cajero', 'mesero', 'cocinero') THEN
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
        'cliente',
        v_nombre,
        NEW.email,
        v_telefono,
        'cliente',
        true,
        false
      )
      ON CONFLICT (usuario_id) DO NOTHING;

      IF NEW.email_confirmed_at IS NOT NULL THEN
        PERFORM privado.vincular_cliente_verificado(NEW.id, NEW.email, v_nombre, v_telefono);
      END IF;
    END IF;

  ELSIF TG_OP = 'UPDATE' THEN
    IF COALESCE(OLD.raw_app_meta_data ->> 'origen_alta', '') IS DISTINCT FROM 'panel_admin'
       AND COALESCE(NEW.raw_app_meta_data ->> 'origen_alta', '') = 'panel_admin' THEN
      v_rol_inicial := NULLIF(pg_catalog.btrim(COALESCE(NEW.raw_app_meta_data ->> 'rol_inicial', '')), '');
      IF v_rol_inicial IS NULL OR v_rol_inicial NOT IN ('gerente', 'cajero', 'mesero', 'cocinero') THEN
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
        AND (
          (rol = 'pendiente' AND activo = false)
          OR (
            rol = 'cliente'
            AND NOT EXISTS (
              SELECT 1
              FROM public.order_requests r
              JOIN public.clientes c ON c.id = r.cliente_id
              WHERE c.usuario_id = NEW.id
            )
            AND NOT EXISTS (
              SELECT 1
              FROM public.orders o
              JOIN public.clientes c ON c.id = o.cliente_id
              WHERE c.usuario_id = NEW.id
            )
          )
        );

      IF FOUND THEN
        DELETE FROM public.clientes c
        WHERE c.usuario_id = NEW.id
          AND NOT EXISTS (SELECT 1 FROM public.order_requests r WHERE r.cliente_id = c.id)
          AND NOT EXISTS (SELECT 1 FROM public.orders o WHERE o.cliente_id = c.id);
      END IF;
    ELSE
      UPDATE public.perfiles
      SET email = NEW.email,
          nombre_completo = CASE WHEN v_nombre <> '' THEN v_nombre ELSE nombre_completo END,
          telefono = COALESCE(v_telefono, telefono)
      WHERE usuario_id = NEW.id
      RETURNING rol, activo INTO v_perfil_rol, v_perfil_activo;

      IF v_perfil_rol = 'cliente'
         AND COALESCE(v_perfil_activo, false) = true
         AND NEW.email_confirmed_at IS NOT NULL
         AND (
           OLD.email_confirmed_at IS NULL
           OR NEW.email IS DISTINCT FROM OLD.email
           OR NOT EXISTS (SELECT 1 FROM public.clientes c WHERE c.usuario_id = NEW.id)
         ) THEN
        PERFORM privado.vincular_cliente_verificado(NEW.id, NEW.email, v_nombre, v_telefono);
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION privado.manejar_nuevo_usuario_auth() FROM PUBLIC, anon, authenticated;

-- Limpiar posibles filas huérfanas con rol 'repartidor' antes de restaurar perfiles_rol_check en pruebas de rollback
DELETE FROM public.perfiles WHERE rol = 'repartidor';

ALTER TABLE public.perfiles
  DROP CONSTRAINT IF EXISTS perfiles_rol_check;

ALTER TABLE public.perfiles
  ADD CONSTRAINT perfiles_rol_check
  CHECK (rol IN ('admin', 'gerente', 'cajero', 'mesero', 'cocinero', 'pendiente', 'cliente'));

COMMIT;
