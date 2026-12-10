-- ======================================================================================
-- ROLLBACK: rollback_f3_m3_rol_cocinero_y_aislamiento_kds.sql
-- DESCRIPCIÓN: Revierte idempotentemente 20261208120000_f3_m3_rol_cocinero_y_aislamiento_kds.sql,
--              restaurando verbatim privado.manejar_nuevo_usuario_auth(),
--              public.admin_gestionar_personal_v1() con sus ACLs originales, y las
--              políticas rbac_select_orders y rbac_update_tickets previas a F3-M3.
-- ======================================================================================

BEGIN;

CREATE OR REPLACE FUNCTION privado.manejar_nuevo_usuario_auth()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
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

      -- Todo autorregistro público nace como cuenta de cliente; si ya trae correo confirmado

      -- (ej. bootstrap controlado/test) vincula su ficha, de lo contrario espera a verifyOtp.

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

    -- Transición desde alta administrativa cuando GoTrue actualiza app_metadata tras el INSERT inicial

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



      -- Solo vincular ficha de cliente cuando el perfil es cliente activo y su correo fue confirmado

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

$function$
;

CREATE OR REPLACE FUNCTION public.admin_gestionar_personal_v1(p_actor_id uuid, p_target_id uuid, p_accion text, p_rol text DEFAULT NULL::text, p_activo boolean DEFAULT NULL::boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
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

$function$
;


REVOKE ALL ON FUNCTION privado.manejar_nuevo_usuario_auth() FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.admin_gestionar_personal_v1(uuid, uuid, text, text, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_gestionar_personal_v1(uuid, uuid, text, text, boolean) TO service_role;

DROP POLICY IF EXISTS rbac_select_orders ON public.orders;
CREATE POLICY rbac_select_orders
  ON public.orders
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING (
    (SELECT privado.tiene_rol(ARRAY['admin'::text, 'gerente'::text, 'cajero'::text, 'mesero'::text]))
    OR (
      (SELECT privado.tiene_rol(ARRAY['cocinero'::text]))
      AND (estado_pedido)::text = ANY (ARRAY['pendiente'::character varying, 'confirmado'::character varying]::text[])
    )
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
    OR (
      (SELECT privado.tiene_rol(ARRAY['cocinero'::text]))
      AND EXISTS (
        SELECT 1
        FROM public.orders o
        WHERE o.id = order_items.order_id
          AND (o.estado_pedido)::text = ANY (ARRAY['pendiente'::character varying, 'confirmado'::character varying]::text[])
      )
    )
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
    OR (
      (SELECT privado.tiene_rol(ARRAY['cocinero'::text]))
      AND EXISTS (
        SELECT 1
        FROM public.order_items oi
        JOIN public.orders o ON o.id = oi.order_id
        WHERE oi.id = order_item_modificadores.order_item_id
          AND (o.estado_pedido)::text = ANY (ARRAY['pendiente'::character varying, 'confirmado'::character varying]::text[])
      )
    )
    OR EXISTS (
      SELECT 1
      FROM public.order_items oi
      JOIN public.orders o ON o.id = oi.order_id
      WHERE oi.id = order_item_modificadores.order_item_id
        AND o.cliente_id IS NOT NULL
        AND o.cliente_id = (SELECT privado.cliente_id_actual())
    )
  );

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'kds_senales'
  ) THEN
    ALTER PUBLICATION supabase_realtime DROP TABLE public.kds_senales;
  END IF;

  IF to_regclass('public.order_items') IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'order_items'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.order_items;
  END IF;
END $$;

DROP TRIGGER IF EXISTS trg_kds_senal_orders ON public.orders;
DROP TRIGGER IF EXISTS trg_kds_senal_order_items ON public.order_items;
DROP FUNCTION IF EXISTS privado.emitir_senal_kds_orden();
DROP FUNCTION IF EXISTS privado.emitir_senal_kds_item();
DROP TABLE IF EXISTS public.kds_senales;

DROP FUNCTION IF EXISTS privado.es_orden_activa_cocina(bigint);

DROP POLICY IF EXISTS rbac_select_tickets ON public.tickets;
CREATE POLICY rbac_select_tickets
  ON public.tickets
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING ((SELECT privado.tiene_rol(ARRAY['admin'::text, 'gerente'::text, 'cajero'::text, 'mesero'::text, 'cocinero'::text])));

DROP POLICY IF EXISTS rbac_update_tickets ON public.tickets;
CREATE POLICY rbac_update_tickets
  ON public.tickets
  AS PERMISSIVE
  FOR UPDATE
  TO authenticated
  USING ((SELECT privado.tiene_rol(ARRAY['admin', 'gerente', 'cajero', 'mesero', 'cocinero'])))
  WITH CHECK ((SELECT privado.tiene_rol(ARRAY['admin', 'gerente', 'cajero', 'mesero', 'cocinero'])));

COMMIT;
