-- ======================================================================================
-- MIGRACIÓN: 20261208120000_f3_m3_rol_cocinero_y_aislamiento_kds.sql
-- DESCRIPCIÓN (Fase 3 — M3: Habilitación controlada de 'cocinero' + Aislamiento KDS Opción 1):
--   1. Habilita 'cocinero' en privado.manejar_nuevo_usuario_auth() (ramas INSERT y
--      transición UPDATE de panel_admin) manteniendo bloqueados 'admin' y 'pendiente'.
--   2. Habilita 'cocinero' en public.admin_gestionar_personal_v1() para asignaciones y
--      cambios de rol desde el panel administrativo (con protección intacta del último admin).
--   3. Opción 1 confirmada — Aislamiento estricto de 'cocinero' fuera de public.orders:
--      - Redefine rbac_select_orders quitando 'cocinero' (cerrando exposición directa y
--        Realtime de montos financieros y direcciones/GPS de entrega; cocina consume
--        exclusivamente obtener_cola_kds_v1 + señales en order_items/tickets).
--      - Redefine rbac_update_tickets quitando 'cocinero' del UPDATE directo de tabla
--        (cocina opera la cola mediante RPCs dedicadas de KDS e impresión).
-- ROLLBACK: supabase/rollbacks/rollback_f3_m3_rol_cocinero_y_aislamiento_kds.sql
-- ======================================================================================

BEGIN;

-- --------------------------------------------------------------------------------------
-- 1. HABILITAR 'cocinero' EN TRIGGER DE ALTA ADMINISTRATIVA (auth.users -> perfiles)
-- --------------------------------------------------------------------------------------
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
$function$;

REVOKE ALL ON FUNCTION privado.manejar_nuevo_usuario_auth() FROM PUBLIC, anon, authenticated;

-- --------------------------------------------------------------------------------------
-- 2. HABILITAR 'cocinero' EN RPC ATÓMICA DE GESTIÓN DE PERSONAL
-- --------------------------------------------------------------------------------------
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

-- --------------------------------------------------------------------------------------
-- 3. OPCIÓN 1 PURA ("REALTIME COMO SEÑAL + REFETCH obtener_cola_kds_v1"):
--    - Elimina privado.es_orden_activa_cocina (costo O(N) por fila) y retira order_items
--      de supabase_realtime (evitando emitir precio_unitario/total en WAL para KDS).
--    - Excluye 'cocinero' de rbac_select_orders, rbac_select_order_items,
--      rbac_select_order_item_modificadores y rbac_update_tickets (0 filas directas).
--    - Crea tabla de señal pura public.kds_senales (sin montos ni PII) + triggers
--      internos + publicación en supabase_realtime para disparar refetch en /kds.
-- --------------------------------------------------------------------------------------
DROP FUNCTION IF EXISTS privado.es_orden_activa_cocina(bigint);

CREATE TABLE IF NOT EXISTS public.kds_senales (
  order_id bigint PRIMARY KEY REFERENCES public.orders(id) ON DELETE CASCADE,
  ronda integer NOT NULL DEFAULT 1,
  estacion_cocina_id bigint REFERENCES public.estaciones_cocina(id) ON DELETE SET NULL,
  tipo_evento text NOT NULL CHECK (tipo_evento IN ('nueva_ronda', 'item_estado', 'item_cancelado', 'orden_cerrada')),
  actualizado_en timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_kds_senales_estacion_cocina_id
  ON public.kds_senales (estacion_cocina_id);

REVOKE ALL ON TABLE public.kds_senales FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.kds_senales TO authenticated;
GRANT ALL ON TABLE public.kds_senales TO service_role;

ALTER TABLE public.kds_senales ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rbac_select_kds_senales ON public.kds_senales;
CREATE POLICY rbac_select_kds_senales
  ON public.kds_senales
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING ((SELECT privado.tiene_rol(ARRAY['admin'::text, 'gerente'::text, 'cajero'::text, 'mesero'::text, 'cocinero'::text])));

DROP POLICY IF EXISTS rbac_insert_kds_senales ON public.kds_senales;
CREATE POLICY rbac_insert_kds_senales
  ON public.kds_senales
  AS PERMISSIVE
  FOR INSERT
  TO authenticated
  WITH CHECK (false);

DROP POLICY IF EXISTS rbac_update_kds_senales ON public.kds_senales;
CREATE POLICY rbac_update_kds_senales
  ON public.kds_senales
  AS PERMISSIVE
  FOR UPDATE
  TO authenticated
  USING (false)
  WITH CHECK (false);

DROP POLICY IF EXISTS rbac_delete_kds_senales ON public.kds_senales;
CREATE POLICY rbac_delete_kds_senales
  ON public.kds_senales
  AS PERMISSIVE
  FOR DELETE
  TO authenticated
  USING (false);

CREATE OR REPLACE FUNCTION privado.emitir_senal_kds_item()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_tipo text;
BEGIN
  IF NEW.order_id IS NULL THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    v_tipo := 'nueva_ronda';
  ELSIF COALESCE(NEW.estado, 'activo') = 'cancelado' OR NEW.estado_cocina = 'cancelado' THEN
    v_tipo := 'item_cancelado';
  ELSIF NEW.estado_cocina IS DISTINCT FROM OLD.estado_cocina
        OR NEW.cantidad IS DISTINCT FROM OLD.cantidad
        OR NEW.nota IS DISTINCT FROM OLD.nota
        OR NEW.estacion_cocina_id IS DISTINCT FROM OLD.estacion_cocina_id THEN
    v_tipo := 'item_estado';
  ELSE
    RETURN NEW;
  END IF;

  INSERT INTO public.kds_senales (order_id, ronda, estacion_cocina_id, tipo_evento, actualizado_en)
  VALUES (NEW.order_id, GREATEST(1, COALESCE(NEW.ronda, 1)), NEW.estacion_cocina_id, v_tipo, now())
  ON CONFLICT (order_id) DO UPDATE
  SET ronda = GREATEST(public.kds_senales.ronda, EXCLUDED.ronda),
      estacion_cocina_id = COALESCE(EXCLUDED.estacion_cocina_id, public.kds_senales.estacion_cocina_id),
      tipo_evento = EXCLUDED.tipo_evento,
      actualizado_en = now();

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION privado.emitir_senal_kds_item() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_kds_senal_order_items ON public.order_items;
CREATE TRIGGER trg_kds_senal_order_items
  AFTER INSERT OR UPDATE ON public.order_items
  FOR EACH ROW
  EXECUTE FUNCTION privado.emitir_senal_kds_item();

CREATE OR REPLACE FUNCTION privado.emitir_senal_kds_orden()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  IF NEW.estado_pedido IN ('entregado', 'cancelado')
     AND OLD.estado_pedido IS DISTINCT FROM NEW.estado_pedido THEN
    INSERT INTO public.kds_senales (order_id, ronda, estacion_cocina_id, tipo_evento, actualizado_en)
    VALUES (NEW.id, GREATEST(1, COALESCE(NEW.ronda_actual, 1)), NULL, 'orden_cerrada', now())
    ON CONFLICT (order_id) DO UPDATE
    SET ronda = GREATEST(public.kds_senales.ronda, EXCLUDED.ronda),
        tipo_evento = 'orden_cerrada',
        actualizado_en = now();

    -- Retención acotada sin cron externo: las señales cerradas >24h se purgan al cerrar órdenes
    DELETE FROM public.kds_senales
    WHERE tipo_evento = 'orden_cerrada'
      AND actualizado_en < now() - interval '24 hours';
  END IF;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION privado.emitir_senal_kds_orden() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_kds_senal_orders ON public.orders;
CREATE TRIGGER trg_kds_senal_orders
  AFTER UPDATE OF estado_pedido ON public.orders
  FOR EACH ROW
  EXECUTE FUNCTION privado.emitir_senal_kds_orden();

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

DROP POLICY IF EXISTS rbac_select_tickets ON public.tickets;
CREATE POLICY rbac_select_tickets
  ON public.tickets
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING (
    (SELECT privado.tiene_rol(ARRAY['admin'::text, 'gerente'::text, 'cajero'::text, 'mesero'::text]))
    OR (
      (SELECT privado.tiene_rol(ARRAY['cocinero'::text]))
      AND tipo = 'ticket_cocina'
    )
  );

DROP POLICY IF EXISTS rbac_update_tickets ON public.tickets;
CREATE POLICY rbac_update_tickets
  ON public.tickets
  AS PERMISSIVE
  FOR UPDATE
  TO authenticated
  USING ((SELECT privado.tiene_rol(ARRAY['admin'::text, 'gerente'::text, 'cajero'::text, 'mesero'::text])))
  WITH CHECK ((SELECT privado.tiene_rol(ARRAY['admin'::text, 'gerente'::text, 'cajero'::text, 'mesero'::text])));

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'order_items'
  ) THEN
    ALTER PUBLICATION supabase_realtime DROP TABLE public.order_items;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'kds_senales'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.kds_senales;
  END IF;
END $$;

COMMIT;
