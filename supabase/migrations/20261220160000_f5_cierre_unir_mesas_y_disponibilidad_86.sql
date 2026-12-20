-- ======================================================================================
-- MIGRACIÓN: 20261220160000_f5_cierre_unir_mesas_y_disponibilidad_86.sql
-- DESCRIPCIÓN: Cierre final de la mejora de Base de Datos mono-sucursal:
--   1. public.cambiar_disponibilidad_item_catalogo_v1(text, bigint, boolean) —
--      Control "86 / Agotado" para personal operativo (incl. cocinero), auditado vía
--      triggers existentes de catálogo.
--   2. public.unir_mesas_v1(bigint, bigint) y public.separar_mesa_v1(bigint) —
--      Unión/separación segura de mesas con lock determinístico anti-deadlock,
--      prevención de ciclos/cadenas, validación de órdenes activas y auditoría explícita.
--   3. Sincronización coherente en privado.sincronizar_estado_mesa_orden(bigint),
--      public.cambiar_estado_mesa_manual_v1(bigint, text) y
--      public.resolver_mesa_por_token_qr(text).
-- ROLLBACK: supabase/rollbacks/rollback_f5_cierre_unir_mesas_y_disponibilidad_86.sql
-- ======================================================================================

BEGIN;

-- --------------------------------------------------------------------------------------
-- 1. CONTROL OPERATIVO DE DISPONIBILIDAD "86 / AGOTADO"
-- --------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.cambiar_disponibilidad_item_catalogo_v1(
  p_entidad text,
  p_id bigint,
  p_disponible boolean
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_entidad text := lower(pg_catalog.btrim(COALESCE(p_entidad, '')));
  v_id bigint;
  v_nombre text;
  v_disp boolean;
BEGIN
  IF v_uid IS NULL
     OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente', 'cajero', 'mesero', 'cocinero'])) THEN
    RAISE EXCEPTION 'Permisos operativos requeridos para cambiar disponibilidad del catálogo.'
      USING ERRCODE = '42501';
  END IF;

  IF p_id IS NULL OR p_disponible IS NULL OR v_entidad NOT IN ('producto', 'variante', 'modificador') THEN
    RETURN jsonb_build_object(
      'status', 'validation_error',
      'error_code', 'INVALID_ENTITY',
      'message', 'Entidad inválida. Use producto, variante o modificador.'
    );
  END IF;

  IF v_entidad = 'producto' THEN
    UPDATE public.productos
    SET disponible = p_disponible
    WHERE id = p_id
    RETURNING id, nombre, disponible INTO v_id, v_nombre, v_disp;
  ELSIF v_entidad = 'variante' THEN
    UPDATE public.producto_variantes
    SET disponible = p_disponible
    WHERE id = p_id
    RETURNING id, nombre, disponible INTO v_id, v_nombre, v_disp;
  ELSE
    UPDATE public.modificadores
    SET disponible = p_disponible
    WHERE id = p_id
    RETURNING id, nombre, disponible INTO v_id, v_nombre, v_disp;
  END IF;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'status', 'not_found',
      'error_code', 'ITEM_NOT_FOUND',
      'message', 'Elemento de catálogo no encontrado.'
    );
  END IF;

  RETURN jsonb_build_object(
    'status', 'success',
    'entidad', v_entidad,
    'id', v_id,
    'nombre', v_nombre,
    'disponible', v_disp
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.cambiar_disponibilidad_item_catalogo_v1(text, bigint, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cambiar_disponibilidad_item_catalogo_v1(text, bigint, boolean) TO authenticated, service_role;

-- --------------------------------------------------------------------------------------
-- 2. UNIÓN DE MESAS (ANTI-DEADLOCK, ANTI-CICLOS Y AUDITORÍA EXPLÍCITA)
-- --------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.unir_mesas_v1(
  p_mesa_principal_id bigint,
  p_mesa_secundaria_id bigint
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_rol text;
  v_principal public.mesas%ROWTYPE;
  v_secundaria public.mesas%ROWTYPE;
  v_nuevo_estado text;
BEGIN
  IF v_uid IS NULL
     OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente', 'cajero', 'mesero'])) THEN
    RAISE EXCEPTION 'Permisos de personal POS requeridos para unir mesas.'
      USING ERRCODE = '42501';
  END IF;

  IF p_mesa_principal_id IS NULL OR p_mesa_secundaria_id IS NULL
     OR p_mesa_principal_id = p_mesa_secundaria_id THEN
    RETURN jsonb_build_object(
      'status', 'validation_error',
      'error_code', 'SAME_TABLE',
      'message', 'Debe seleccionar dos mesas distintas para unir.'
    );
  END IF;

  -- Lock determinístico ascendente anti-deadlock
  PERFORM 1
  FROM public.mesas
  WHERE id IN (p_mesa_principal_id, p_mesa_secundaria_id)
  ORDER BY id ASC
  FOR UPDATE;

  SELECT * INTO v_principal FROM public.mesas WHERE id = p_mesa_principal_id;
  SELECT * INTO v_secundaria FROM public.mesas WHERE id = p_mesa_secundaria_id;

  IF v_principal.id IS NULL OR v_secundaria.id IS NULL THEN
    RETURN jsonb_build_object(
      'status', 'not_found',
      'error_code', 'TABLE_NOT_FOUND',
      'message', 'Una o ambas mesas no existen.'
    );
  END IF;

  IF v_principal.sucursal_id <> v_secundaria.sucursal_id THEN
    RETURN jsonb_build_object(
      'status', 'validation_error',
      'error_code', 'BRANCH_MISMATCH',
      'message', 'No se pueden unir mesas de distintas sucursales.'
    );
  END IF;

  IF v_principal.activa IS NOT TRUE OR v_secundaria.activa IS NOT TRUE THEN
    RETURN jsonb_build_object(
      'status', 'validation_error',
      'error_code', 'TABLE_INACTIVE',
      'message', 'Ambas mesas deben estar activas para poder unirse.'
    );
  END IF;

  IF v_principal.estado = 'fuera_servicio' OR v_secundaria.estado = 'fuera_servicio' THEN
    RETURN jsonb_build_object(
      'status', 'validation_error',
      'error_code', 'TABLE_OUT_OF_SERVICE',
      'message', 'No se pueden unir mesas que están fuera de servicio.'
    );
  END IF;

  IF v_principal.unida_a_mesa_id IS NOT NULL THEN
    RETURN jsonb_build_object(
      'status', 'validation_error',
      'error_code', 'PRINCIPAL_IS_SECONDARY',
      'message', 'La mesa principal ya está unida a otra mesa.'
    );
  END IF;

  -- Idempotencia si ya están unidas en el mismo sentido
  IF v_secundaria.unida_a_mesa_id = p_mesa_principal_id THEN
    RETURN jsonb_build_object(
      'status', 'success',
      'already_merged', true,
      'mesa_principal_id', p_mesa_principal_id,
      'mesa_secundaria_id', p_mesa_secundaria_id,
      'estado', v_secundaria.estado
    );
  END IF;

  IF v_secundaria.unida_a_mesa_id IS NOT NULL THEN
    RETURN jsonb_build_object(
      'status', 'validation_error',
      'error_code', 'SECONDARY_ALREADY_MERGED',
      'message', 'La mesa secundaria ya está unida a otra mesa; sepárala primero.'
    );
  END IF;

  IF EXISTS (SELECT 1 FROM public.mesas m WHERE m.unida_a_mesa_id = p_mesa_secundaria_id) THEN
    RETURN jsonb_build_object(
      'status', 'validation_error',
      'error_code', 'SECONDARY_HAS_CHILDREN',
      'message', 'La mesa secundaria tiene otras mesas unidas; sepáralas primero.'
    );
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.orders o
    WHERE o.mesa_id = p_mesa_secundaria_id
      AND o.estado_pedido IN ('pendiente', 'confirmado')
  ) THEN
    RETURN jsonb_build_object(
      'status', 'error',
      'error_code', 'SECONDARY_TABLE_HAS_ACTIVE_ORDERS',
      'message', 'La mesa secundaria tiene cuentas abiertas; muévelas o ciérralas antes de unirla.'
    );
  END IF;

  v_nuevo_estado := CASE
    WHEN v_principal.estado IN ('ocupada', 'reservada') THEN v_principal.estado
    ELSE 'disponible'
  END;

  UPDATE public.mesas
  SET
    unida_a_mesa_id = p_mesa_principal_id,
    orden_actual_id = v_principal.orden_actual_id,
    estado = v_nuevo_estado
  WHERE id = p_mesa_secundaria_id;

  SELECT p.rol INTO v_rol FROM public.perfiles p WHERE p.usuario_id = v_uid;

  INSERT INTO public.registros_auditoria (
    tabla, registro_id, accion, actor_usuario_id, rol_actor, motivo, datos_anteriores, datos_nuevos
  )
  VALUES (
    'mesas',
    p_mesa_secundaria_id::text,
    'UPDATE',
    v_uid,
    v_rol,
    'Unión de mesa secundaria a mesa principal',
    jsonb_build_object(
      'unida_a_mesa_id', v_secundaria.unida_a_mesa_id,
      'orden_actual_id', v_secundaria.orden_actual_id,
      'estado', v_secundaria.estado
    ),
    jsonb_build_object(
      'unida_a_mesa_id', p_mesa_principal_id,
      'orden_actual_id', v_principal.orden_actual_id,
      'estado', v_nuevo_estado
    )
  );

  RETURN jsonb_build_object(
    'status', 'success',
    'mesa_principal_id', p_mesa_principal_id,
    'mesa_secundaria_id', p_mesa_secundaria_id,
    'estado', v_nuevo_estado
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.unir_mesas_v1(bigint, bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.unir_mesas_v1(bigint, bigint) TO authenticated, service_role;

-- --------------------------------------------------------------------------------------
-- 3. SEPARACIÓN DE MESAS (DESDE SECUNDARIA O DESDE PRINCIPAL)
-- --------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.separar_mesa_v1(p_mesa_id bigint)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_rol text;
  v_mesa public.mesas%ROWTYPE;
  v_ids bigint[];
BEGIN
  IF v_uid IS NULL
     OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente', 'cajero', 'mesero'])) THEN
    RAISE EXCEPTION 'Permisos de personal POS requeridos para separar mesas.'
      USING ERRCODE = '42501';
  END IF;

  -- Lock determinístico sobre la mesa y eventuales hijas
  PERFORM 1
  FROM public.mesas
  WHERE id = p_mesa_id OR unida_a_mesa_id = p_mesa_id
  ORDER BY id ASC
  FOR UPDATE;

  SELECT * INTO v_mesa FROM public.mesas WHERE id = p_mesa_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'status', 'not_found',
      'error_code', 'TABLE_NOT_FOUND',
      'message', 'Mesa no encontrada.'
    );
  END IF;

  SELECT p.rol INTO v_rol FROM public.perfiles p WHERE p.usuario_id = v_uid;

  IF v_mesa.unida_a_mesa_id IS NOT NULL THEN
    UPDATE public.mesas
    SET
      unida_a_mesa_id = NULL,
      orden_actual_id = NULL,
      estado = CASE WHEN estado = 'fuera_servicio' THEN 'fuera_servicio' ELSE 'disponible' END
    WHERE id = p_mesa_id;

    INSERT INTO public.registros_auditoria (
      tabla, registro_id, accion, actor_usuario_id, rol_actor, motivo, datos_anteriores, datos_nuevos
    )
    VALUES (
      'mesas',
      p_mesa_id::text,
      'UPDATE',
      v_uid,
      v_rol,
      'Separación de mesa secundaria',
      jsonb_build_object(
        'unida_a_mesa_id', v_mesa.unida_a_mesa_id,
        'orden_actual_id', v_mesa.orden_actual_id,
        'estado', v_mesa.estado
      ),
      jsonb_build_object(
        'unida_a_mesa_id', NULL,
        'orden_actual_id', NULL,
        'estado', CASE WHEN v_mesa.estado = 'fuera_servicio' THEN 'fuera_servicio' ELSE 'disponible' END
      )
    );

    RETURN jsonb_build_object(
      'status', 'success',
      'modo', 'secundaria',
      'separadas', 1,
      'mesa_principal_anterior_id', v_mesa.unida_a_mesa_id
    );
  END IF;

  WITH desacopladas AS (
    UPDATE public.mesas
    SET
      unida_a_mesa_id = NULL,
      orden_actual_id = NULL,
      estado = CASE WHEN estado = 'fuera_servicio' THEN 'fuera_servicio' ELSE 'disponible' END
    WHERE unida_a_mesa_id = p_mesa_id
    RETURNING id
  )
  SELECT COALESCE(array_agg(id ORDER BY id), ARRAY[]::bigint[])
  INTO v_ids
  FROM desacopladas;

  IF COALESCE(pg_catalog.cardinality(v_ids), 0) > 0 THEN
    INSERT INTO public.registros_auditoria (
      tabla, registro_id, accion, actor_usuario_id, rol_actor, motivo, datos_anteriores, datos_nuevos
    )
    VALUES (
      'mesas',
      p_mesa_id::text,
      'UPDATE',
      v_uid,
      v_rol,
      'Separación masiva de mesas secundarias desde mesa principal',
      jsonb_build_object('mesas_secundarias_ids', to_jsonb(v_ids)),
      jsonb_build_object('mesas_secundarias_ids', '[]'::jsonb)
    );
  END IF;

  RETURN jsonb_build_object(
    'status', 'success',
    'modo', 'principal',
    'separadas', COALESCE(pg_catalog.cardinality(v_ids), 0),
    'mesas_separadas_ids', COALESCE(to_jsonb(v_ids), '[]'::jsonb)
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.separar_mesa_v1(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.separar_mesa_v1(bigint) TO authenticated, service_role;

-- --------------------------------------------------------------------------------------
-- 4. SINCRONIZACIÓN DE ESTADO, CAMBIO MANUAL Y RESOLUCIÓN QR CON MESAS UNIDAS
-- --------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION privado.sincronizar_estado_mesa_orden(p_mesa_id bigint)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_mesa public.mesas%ROWTYPE;
  v_active_order_id bigint;
BEGIN
  IF p_mesa_id IS NULL THEN
    RETURN;
  END IF;

  -- Lock determinístico sobre mesa principal y sus secundarias (orders -> mesas)
  PERFORM 1
  FROM public.mesas m
  WHERE m.id = p_mesa_id OR m.unida_a_mesa_id = p_mesa_id
  ORDER BY m.id ASC
  FOR UPDATE;

  SELECT * INTO v_mesa
  FROM public.mesas m
  WHERE m.id = p_mesa_id;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  SELECT o.id INTO v_active_order_id
  FROM public.orders o
  WHERE o.mesa_id = p_mesa_id
    AND o.estado_pedido IN ('pendiente', 'confirmado')
  ORDER BY o.fecha_creacion ASC, o.id ASC
  LIMIT 1;

  IF v_active_order_id IS NOT NULL THEN
    UPDATE public.mesas
    SET estado = 'ocupada',
        orden_actual_id = v_active_order_id
    WHERE id = p_mesa_id;

    UPDATE public.mesas
    SET estado = 'ocupada',
        orden_actual_id = v_active_order_id
    WHERE unida_a_mesa_id = p_mesa_id
      AND estado <> 'fuera_servicio';
  ELSE
    UPDATE public.mesas
    SET estado = CASE
          WHEN v_mesa.estado = 'fuera_servicio' THEN 'fuera_servicio'
          WHEN v_mesa.estado = 'reservada' AND v_mesa.orden_actual_id IS NULL THEN 'reservada'
          ELSE 'disponible'
        END,
        orden_actual_id = NULL
    WHERE id = p_mesa_id;

    -- Liberar y desacoplar automáticamente mesas secundarias al quedar libre la principal
    IF v_mesa.estado NOT IN ('fuera_servicio') AND NOT (v_mesa.estado = 'reservada' AND v_mesa.orden_actual_id IS NULL) THEN
      UPDATE public.mesas
      SET unida_a_mesa_id = NULL,
          orden_actual_id = NULL,
          estado = 'disponible'
      WHERE unida_a_mesa_id = p_mesa_id
        AND estado <> 'fuera_servicio';
    END IF;
  END IF;
END;
$function$;

REVOKE ALL ON FUNCTION privado.sincronizar_estado_mesa_orden(bigint) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.cambiar_estado_mesa_manual_v1(p_mesa_id bigint, p_estado text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_mesa public.mesas%ROWTYPE;
BEGIN
  IF (SELECT auth.uid()) IS NULL
     OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente', 'cajero', 'mesero'])) THEN
    RAISE EXCEPTION 'Permisos de personal POS requeridos para cambiar el estado de la mesa.'
      USING ERRCODE = '42501';
  END IF;

  IF p_estado IS NULL OR p_estado NOT IN ('disponible', 'reservada', 'limpieza', 'fuera_servicio') THEN
    RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_TABLE_STATE', 'message', 'Estado manual de mesa inválido.');
  END IF;

  SELECT * INTO v_mesa FROM public.mesas WHERE id = p_mesa_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'TABLE_NOT_FOUND', 'message', 'Mesa no encontrada.');
  END IF;

  IF v_mesa.unida_a_mesa_id IS NOT NULL THEN
    RETURN jsonb_build_object(
      'status', 'error',
      'error_code', 'TABLE_IS_MERGED',
      'message', 'La mesa está unida a otra mesa; sepárala antes de cambiar su estado manualmente.'
    );
  END IF;

  IF p_estado = 'fuera_servicio'
     AND EXISTS (SELECT 1 FROM public.mesas m WHERE m.unida_a_mesa_id = p_mesa_id) THEN
    RETURN jsonb_build_object(
      'status', 'error',
      'error_code', 'TABLE_HAS_MERGED_CHILDREN',
      'message', 'La mesa tiene mesas secundarias unidas; sepáralas antes de ponerla fuera de servicio.'
    );
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.orders o
    WHERE o.mesa_id = p_mesa_id
      AND o.estado_pedido IN ('pendiente', 'confirmado')
  ) THEN
    RETURN jsonb_build_object(
      'status', 'error',
      'error_code', 'TABLE_HAS_ACTIVE_ORDERS',
      'message', 'La mesa tiene cuentas activas; cerralas o reasignalás antes de cambiar su estado manualmente.'
    );
  END IF;

  UPDATE public.mesas
  SET estado = p_estado,
      orden_actual_id = NULL
  WHERE id = p_mesa_id;

  RETURN jsonb_build_object('status', 'success', 'mesa_id', p_mesa_id, 'estado', p_estado);
END;
$function$;

REVOKE ALL ON FUNCTION public.cambiar_estado_mesa_manual_v1(bigint, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cambiar_estado_mesa_manual_v1(bigint, text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.resolver_mesa_por_token_qr(p_token_qr text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_bucket text;
  v_window timestamptz;
  v_hits integer;
  v_cfg public.configuracion_operativa%ROWTYPE;
  v_clean_token text;
  v_mesa record;
BEGIN
  v_bucket := privado.extraer_bucket_qr();
  v_window := pg_catalog.date_trunc('minute', now());

  -- Purga acotada en cada consulta para impedir crecimiento ilimitado
  DELETE FROM privado.qr_lookup_rate_limit
  WHERE window_start < now() - interval '15 minutes';

  -- Si este bucket ya acumuló >= 30 fallos en el minuto en curso, bloquear de inmediato
  SELECT r.hits INTO v_hits
  FROM privado.qr_lookup_rate_limit r
  WHERE r.bucket_key = v_bucket
    AND r.window_start = v_window;

  IF COALESCE(v_hits, 0) >= 30 THEN
    RETURN jsonb_build_object(
      'status', 'error',
      'error_code', 'QR_RATE_LIMITED',
      'message', 'Demasiadas consultas seguidas. Intentá nuevamente en un minuto.'
    );
  END IF;

  SELECT * INTO v_cfg
  FROM public.configuracion_operativa co
  WHERE co.sucursal_id = 1
  LIMIT 1;

  IF FOUND AND v_cfg.pedidos_qr_activos IS NOT TRUE THEN
    RETURN jsonb_build_object(
      'status', 'error',
      'error_code', 'QR_ORDERS_DISABLED',
      'message', COALESCE(NULLIF(pg_catalog.btrim(COALESCE(v_cfg.mensaje_cierre_qr, '')), ''), 'Los pedidos por QR en mesa no están habilitados en este momento.')
    );
  END IF;

  v_clean_token := NULLIF(pg_catalog.btrim(COALESCE(p_token_qr, '')), '');

  SELECT
    m.id,
    m.numero,
    COALESCE(m.nombre, 'Mesa ' || m.numero) AS nombre,
    m.capacidad,
    m.estado,
    z.nombre AS zona_nombre,
    m.unida_a_mesa_id,
    mp.id AS mesa_principal_id,
    mp.numero AS mesa_principal_numero
  INTO v_mesa
  FROM public.mesas m
  JOIN public.zonas z ON z.id = m.zona_id
  LEFT JOIN public.mesas mp ON mp.id = m.unida_a_mesa_id AND mp.activa = true AND mp.estado <> 'fuera_servicio'
  WHERE v_clean_token IS NOT NULL
    AND m.token_qr = v_clean_token
    AND m.activa = true
    AND z.activa = true
    AND m.estado <> 'fuera_servicio'
  LIMIT 1;

  -- Contar ÚNICAMENTE consultas fallidas (evita falsos positivos bajo NAT / Wi-Fi del local)
  IF NOT FOUND THEN
    INSERT INTO privado.qr_lookup_rate_limit (bucket_key, window_start, hits)
    VALUES (v_bucket, v_window, 1)
    ON CONFLICT (bucket_key, window_start)
    DO UPDATE SET hits = privado.qr_lookup_rate_limit.hits + 1
    RETURNING hits INTO v_hits;

    IF v_hits > 30 THEN
      RETURN jsonb_build_object(
        'status', 'error',
        'error_code', 'QR_RATE_LIMITED',
        'message', 'Demasiadas consultas seguidas. Intentá nuevamente en un minuto.'
      );
    END IF;

    RETURN jsonb_build_object(
      'status', 'error',
      'error_code', 'TABLE_NOT_FOUND',
      'message', 'El código QR no corresponde a una mesa disponible.'
    );
  END IF;

  RETURN jsonb_build_object(
    'status', 'success',
    'pedidos_qr_activos', true,
    'mesa', jsonb_build_object(
      'id', v_mesa.id,
      'numero', v_mesa.numero,
      'nombre', v_mesa.nombre,
      'capacidad', v_mesa.capacidad,
      'estado', v_mesa.estado,
      'zona_nombre', v_mesa.zona_nombre,
      'unida_a_mesa_id', v_mesa.unida_a_mesa_id,
      'mesa_principal_id', v_mesa.mesa_principal_id,
      'mesa_principal_numero', v_mesa.mesa_principal_numero
    )
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.resolver_mesa_por_token_qr(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.resolver_mesa_por_token_qr(text) TO anon, authenticated, service_role;

COMMIT;
