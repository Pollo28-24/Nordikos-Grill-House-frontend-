-- ======================================================================================
-- MIGRACIÓN: 20261208113000_f3_m2a_saneamiento_tickets_y_ruteo.sql
-- DESCRIPCIÓN (Fase 3 — M2a: Saneamiento KDS/Tickets con Corte Único, Helpers de Mesa y
--              Ruteo de Tickets por Estación con Idempotencia):
--   1. Helpers internos en privado (SET search_path = ''):
--      - privado.resolver_estacion_producto(p_producto_id)
--      - privado.sincronizar_estado_mesa_orden(p_mesa_id) (FOR UPDATE sobre mesas)
--      - privado.encolar_tickets_ronda_v1(p_order_id, p_ronda, p_es_adicional)
--      - privado.archivar_tickets_ronda_sin_items_v1(p_order_id, p_ronda)
--   2. Vista public.v_cola_kds WITH (security_invoker = true) sin totales ni PII.
--   3. Backfill idempotente con corte único explícito (v_corte := now()):
--      - order_items abiertos > 12h -> estado_cocina = 'servido' (no altera orders ni caja)
--      - order_items entregados/cancelados -> 'servido'/'cancelado'
--      - tickets previos no impresos -> estado_impresion = 'archivado_historico'
--      - Verificación dura RAISE EXCEPTION contra ítems fantasma / tickets sin archivar.
--   4. Catálogo admin y pipeline POS core con retrocompatibilidad DEFAULT:
--      - admin_crear_producto_v1 / admin_actualizar_producto_v1 (visibilidad dual + estación + SLA)
--      - orders_create_v1 (mantiene firma 7-arg + actualiza 11-arg -> 13-arg sin PGRST203)
--      - agregar_items_orden_v1 (ronda adicional + p_batch_request_id idempotente)
--      - ajustar_cantidad_item_orden_v1, cancelar_orden_v1, cancelar_orden_auditada_v1
-- ROLLBACK: supabase/rollbacks/rollback_f3_m2a_saneamiento_tickets_y_ruteo.sql
-- ======================================================================================

BEGIN;

-- --------------------------------------------------------------------------------------
-- 1. HELPERS INTERNOS DE RUTA DE ESTACIÓN, MESA ATÓMICA Y COLA DE TICKETS
-- --------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION privado.resolver_estacion_producto(p_producto_id bigint)
RETURNS bigint
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT COALESCE(
    (
      SELECT COALESCE(p.estacion_cocina_id, cat.estacion_cocina_default_id)
      FROM public.productos p
      LEFT JOIN public.categorias cat ON cat.id = p.categoria_id
      WHERE p.id = p_producto_id
      LIMIT 1
    ),
    (
      SELECT ec.id
      FROM public.estaciones_cocina ec
      WHERE ec.sucursal_id = 1
        AND ec.codigo = 'cocina'
        AND ec.activa = true
      LIMIT 1
    )
  );
$function$;

REVOKE ALL ON FUNCTION privado.resolver_estacion_producto(bigint) FROM PUBLIC, anon, authenticated;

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

  -- Lock explícito sobre fila de mesa (invariante de orden de bloqueos: orders -> mesas)
  SELECT * INTO v_mesa
  FROM public.mesas m
  WHERE m.id = p_mesa_id
  FOR UPDATE;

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
  ELSE
    UPDATE public.mesas
    SET estado = CASE
          WHEN v_mesa.estado = 'fuera_servicio' THEN 'fuera_servicio'
          WHEN v_mesa.estado = 'reservada' AND v_mesa.orden_actual_id IS NULL THEN 'reservada'
          ELSE 'disponible'
        END,
        orden_actual_id = NULL
    WHERE id = p_mesa_id;
  END IF;
END;
$function$;

REVOKE ALL ON FUNCTION privado.sincronizar_estado_mesa_orden(bigint) FROM PUBLIC, anon, authenticated;

-- --------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION privado.encolar_tickets_ronda_v1(
  p_order_id bigint,
  p_ronda integer,
  p_es_adicional boolean DEFAULT false
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_order public.orders%ROWTYPE;
  v_ts_nombre text;
  v_mesa_numero text;
  v_mesa_nombre text;
  v_zona_nombre text;
  v_default_cocina_id bigint;
  v_estacion_rec record;
  v_payload jsonb;
  v_inserted_count integer := 0;
  v_row_count integer := 0;
  v_llevar_ids bigint[];
BEGIN
  IF p_order_id IS NULL OR p_ronda IS NULL OR p_ronda < 1 THEN
    RETURN 0;
  END IF;

  SELECT * INTO v_order
  FROM public.orders o
  WHERE o.id = p_order_id;

  IF NOT FOUND THEN
    RETURN 0;
  END IF;

  SELECT ts.nombre INTO v_ts_nombre
  FROM public.tipos_servicio ts
  WHERE ts.id = v_order.tipo_servicio_id;

  IF v_order.mesa_id IS NOT NULL THEN
    SELECT m.numero, COALESCE(m.nombre, 'Mesa ' || m.numero), z.nombre
    INTO v_mesa_numero, v_mesa_nombre, v_zona_nombre
    FROM public.mesas m
    LEFT JOIN public.zonas z ON z.id = m.zona_id
    WHERE m.id = v_order.mesa_id;
  END IF;

  SELECT ec.id INTO v_default_cocina_id
  FROM public.estaciones_cocina ec
  WHERE ec.sucursal_id = v_order.sucursal_id
    AND ec.codigo = 'cocina'
    AND ec.activa = true
  LIMIT 1;

  -- 1 ticket 'ticket_cocina' por cada estación activa con imprime_comanda = true en esta ronda
  -- Aplica para TODOS los tipos de servicio (En mesa, Para llevar y Delivery)
  FOR v_estacion_rec IN
    SELECT
      ec.id AS estacion_id,
      ec.codigo AS estacion_codigo,
      ec.nombre AS estacion_nombre,
      pg_catalog.array_agg(oi.id ORDER BY oi.id ASC) AS item_ids
    FROM public.order_items oi
    JOIN public.estaciones_cocina ec
      ON ec.id = COALESCE(oi.estacion_cocina_id, v_default_cocina_id)
    WHERE oi.order_id = p_order_id
      AND oi.ronda = p_ronda
      AND COALESCE(oi.estado, 'activo') = 'activo'
      AND ec.activa = true
      AND ec.imprime_comanda = true
    GROUP BY ec.id, ec.codigo, ec.nombre, ec.orden_visual
    ORDER BY ec.orden_visual ASC, ec.id ASC
  LOOP
    v_payload := jsonb_strip_nulls(jsonb_build_object(
      'order_id', v_order.id,
      'numero_orden', v_order.numero_orden,
      'ronda', p_ronda,
      'adicional', p_es_adicional,
      'tipo_servicio_id', v_order.tipo_servicio_id,
      'tipo_servicio', COALESCE(v_ts_nombre, 'En mesa'),
      'mesa_id', v_order.mesa_id,
      'numero_mesa', COALESCE(v_mesa_numero, v_order.numero_mesa),
      'mesa_nombre', v_mesa_nombre,
      'zona_nombre', v_zona_nombre,
      'estacion_cocina_id', v_estacion_rec.estacion_id,
      'estacion_codigo', v_estacion_rec.estacion_codigo,
      'estacion_nombre', v_estacion_rec.estacion_nombre,
      'order_item_ids', v_estacion_rec.item_ids,
      'nota_general', v_order.nota_general
    ));

    INSERT INTO public.tickets (
      order_id, tipo, estacion_cocina_id, ronda, impreso, estado_impresion, payload_resumen
    )
    VALUES (
      v_order.id, 'ticket_cocina', v_estacion_rec.estacion_id, p_ronda, false, 'pendiente', v_payload
    )
    ON CONFLICT (order_id, ronda, estacion_cocina_id, tipo) DO NOTHING;

    GET DIAGNOSTICS v_row_count = ROW_COUNT;
    v_inserted_count := v_inserted_count + v_row_count;
  END LOOP;

  -- Preservar comportamiento actual de caja: emitir 'ticket_llevar' para Para llevar / Delivery
  IF v_order.tipo_servicio_id IS DISTINCT FROM 1 THEN
    SELECT pg_catalog.array_agg(oi.id ORDER BY oi.id ASC)
    INTO v_llevar_ids
    FROM public.order_items oi
    WHERE oi.order_id = p_order_id
      AND oi.ronda = p_ronda
      AND COALESCE(oi.estado, 'activo') = 'activo';

    IF COALESCE(pg_catalog.cardinality(v_llevar_ids), 0) > 0 THEN
      v_payload := jsonb_strip_nulls(jsonb_build_object(
        'order_id', v_order.id,
        'numero_orden', v_order.numero_orden,
        'ronda', p_ronda,
        'adicional', p_es_adicional,
        'tipo_servicio_id', v_order.tipo_servicio_id,
        'tipo_servicio', COALESCE(v_ts_nombre, 'Para llevar'),
        'order_item_ids', v_llevar_ids,
        'nota_general', v_order.nota_general
      ));

      INSERT INTO public.tickets (
        order_id, tipo, estacion_cocina_id, ronda, impreso, estado_impresion, payload_resumen
      )
      VALUES (
        v_order.id, 'ticket_llevar', NULL, p_ronda, false, 'pendiente', v_payload
      )
      ON CONFLICT (order_id, ronda, estacion_cocina_id, tipo) DO NOTHING;

      GET DIAGNOSTICS v_row_count = ROW_COUNT;
      v_inserted_count := v_inserted_count + v_row_count;
    END IF;
  END IF;

  RETURN v_inserted_count;
END;
$function$;

REVOKE ALL ON FUNCTION privado.encolar_tickets_ronda_v1(bigint, integer, boolean) FROM PUBLIC, anon, authenticated;

-- --------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION privado.archivar_tickets_ronda_sin_items_v1(
  p_order_id bigint,
  p_ronda integer DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_default_cocina_id bigint;
  v_tck record;
  v_has_active boolean;
BEGIN
  IF p_order_id IS NULL THEN
    RETURN;
  END IF;

  IF p_ronda IS NULL THEN
    UPDATE public.tickets
    SET estado_impresion = 'archivado_historico',
        reclamado_en = NULL,
        reclamado_por = NULL,
        ultimo_error = COALESCE(ultimo_error, 'Orden cancelada antes de completar impresión')
    WHERE order_id = p_order_id
      AND estado_impresion IN ('pendiente', 'reclamado', 'error');
    RETURN;
  END IF;

  SELECT ec.id INTO v_default_cocina_id
  FROM public.estaciones_cocina ec
  WHERE ec.sucursal_id = 1
    AND ec.codigo = 'cocina'
    AND ec.activa = true
  LIMIT 1;

  FOR v_tck IN
    SELECT t.id, t.tipo, t.estacion_cocina_id, t.ronda
    FROM public.tickets t
    WHERE t.order_id = p_order_id
      AND t.ronda = p_ronda
      AND t.estado_impresion IN ('pendiente', 'reclamado', 'error')
      AND t.tipo IN ('ticket_cocina', 'ticket_llevar')
    FOR UPDATE
  LOOP
    IF v_tck.tipo = 'ticket_llevar' THEN
      SELECT EXISTS (
        SELECT 1 FROM public.order_items oi
        WHERE oi.order_id = p_order_id
          AND oi.ronda = p_ronda
          AND COALESCE(oi.estado, 'activo') = 'activo'
      ) INTO v_has_active;
    ELSE
      SELECT EXISTS (
        SELECT 1 FROM public.order_items oi
        WHERE oi.order_id = p_order_id
          AND oi.ronda = p_ronda
          AND COALESCE(oi.estado, 'activo') = 'activo'
          AND COALESCE(oi.estacion_cocina_id, v_default_cocina_id) = v_tck.estacion_cocina_id
      ) INTO v_has_active;
    END IF;

    IF NOT v_has_active THEN
      UPDATE public.tickets
      SET estado_impresion = 'archivado_historico',
          reclamado_en = NULL,
          reclamado_por = NULL,
          ultimo_error = COALESCE(ultimo_error, 'Ronda cancelada antes de imprimir')
      WHERE id = v_tck.id;
    END IF;
  END LOOP;
END;
$function$;

REVOKE ALL ON FUNCTION privado.archivar_tickets_ronda_sin_items_v1(bigint, integer) FROM PUBLIC, anon, authenticated;

-- --------------------------------------------------------------------------------------
-- 2. VISTA KDS SEGURA (security_invoker = true, CERO COLUMNAS FINANCIERAS NI PII)
-- --------------------------------------------------------------------------------------

CREATE OR REPLACE VIEW public.v_cola_kds
WITH (security_invoker = true) AS
SELECT
  oi.id AS item_id,
  oi.order_id,
  o.numero_orden,
  o.tipo_servicio_id,
  COALESCE(ts.nombre, 'En mesa'::character varying) AS tipo_servicio_nombre,
  o.mesa_id,
  m.numero AS mesa_numero,
  COALESCE(m.nombre, CASE WHEN m.numero IS NOT NULL THEN 'Mesa ' || m.numero ELSE NULL END) AS mesa_nombre,
  z.nombre AS zona_nombre,
  o.numero_mesa,
  o.nota_general,
  o.fecha_creacion,
  oi.ronda,
  (oi.ronda > 1) AS adicional,
  oi.producto_id,
  oi.nombre_producto,
  oi.cantidad,
  oi.nota,
  COALESCE(oi.estacion_cocina_id, ec_def.id) AS estacion_cocina_id,
  COALESCE(ec.codigo, ec_def.codigo, 'cocina'::character varying) AS estacion_codigo,
  COALESCE(ec.nombre, ec_def.nombre, 'Cocina y Guarniciones'::character varying) AS estacion_nombre,
  COALESCE(ec.color_hex, ec_def.color_hex, '#D97706'::character varying) AS estacion_color,
  oi.estado_cocina,
  oi.iniciado_en,
  oi.listo_en,
  p.tiempo_preparacion_min
FROM public.order_items oi
JOIN public.orders o ON o.id = oi.order_id
LEFT JOIN public.tipos_servicio ts ON ts.id = o.tipo_servicio_id
LEFT JOIN public.mesas m ON m.id = o.mesa_id
LEFT JOIN public.zonas z ON z.id = m.zona_id
LEFT JOIN public.productos p ON p.id = oi.producto_id
LEFT JOIN public.estaciones_cocina ec ON ec.id = oi.estacion_cocina_id
LEFT JOIN public.estaciones_cocina ec_def ON ec_def.sucursal_id = o.sucursal_id AND ec_def.codigo = 'cocina'
WHERE o.estado_pedido IN ('pendiente', 'confirmado')
  AND COALESCE(oi.estado, 'activo') = 'activo'
  AND oi.estado_cocina IN ('pendiente', 'en_preparacion', 'listo');

REVOKE ALL ON public.v_cola_kds FROM PUBLIC, anon;
GRANT SELECT ON public.v_cola_kds TO authenticated, service_role;

-- --------------------------------------------------------------------------------------
-- 3. BACKFILL IDEMPOTENTE CON CORTE ÚNICO EXPLÍCITO (D2)
-- --------------------------------------------------------------------------------------

DO $$
DECLARE
  v_corte constant timestamptz := now();
  v_default_cocina_id bigint;
  v_ghost_kds_count integer;
  v_pending_old_tickets integer;
BEGIN
  SELECT ec.id INTO v_default_cocina_id
  FROM public.estaciones_cocina ec
  WHERE ec.sucursal_id = 1
    AND ec.codigo = 'cocina'
    AND ec.activa = true
  LIMIT 1;

  -- A) Completar estacion_cocina_id en order_items existentes
  UPDATE public.order_items oi
  SET estacion_cocina_id = COALESCE(p.estacion_cocina_id, cat.estacion_cocina_default_id, v_default_cocina_id)
  FROM public.productos p
  LEFT JOIN public.categorias cat ON cat.id = p.categoria_id
  WHERE oi.producto_id = p.id
    AND oi.estacion_cocina_id IS NULL;

  UPDATE public.order_items
  SET estacion_cocina_id = v_default_cocina_id
  WHERE estacion_cocina_id IS NULL
    AND v_default_cocina_id IS NOT NULL;

  -- B) Backfill de estado_cocina usando un único corte v_corte (no altera orders ni finanzas)
  UPDATE public.order_items oi
  SET estado_cocina = CASE
        WHEN COALESCE(oi.estado, 'activo') = 'cancelado' OR o.estado_pedido = 'cancelado' THEN 'cancelado'
        WHEN o.estado_pedido = 'entregado' THEN 'servido'
        WHEN o.estado_pedido IN ('pendiente', 'confirmado')
             AND COALESCE(o.fecha_creacion, v_corte) < v_corte - interval '12 hours' THEN 'servido'
        ELSE oi.estado_cocina
      END,
      servido_en = CASE
        WHEN o.estado_pedido = 'entregado' AND COALESCE(oi.estado, 'activo') <> 'cancelado'
          THEN COALESCE(oi.servido_en, o.fecha_cierre, o.fecha_creacion, v_corte)
        WHEN o.estado_pedido IN ('pendiente', 'confirmado')
             AND COALESCE(oi.estado, 'activo') <> 'cancelado'
             AND COALESCE(o.fecha_creacion, v_corte) < v_corte - interval '12 hours'
          THEN COALESCE(oi.servido_en, v_corte)
        ELSE oi.servido_en
      END,
      cancelado_en = CASE
        WHEN (COALESCE(oi.estado, 'activo') = 'cancelado' OR o.estado_pedido = 'cancelado')
          THEN COALESCE(oi.cancelado_en, o.cancelado_en, o.fecha_cierre, v_corte)
        ELSE oi.cancelado_en
      END
  FROM public.orders o
  WHERE o.id = oi.order_id
    AND oi.estado_cocina = 'pendiente'
    AND (
      COALESCE(oi.estado, 'activo') = 'cancelado'
      OR o.estado_pedido IN ('entregado', 'cancelado')
      OR COALESCE(o.fecha_creacion, v_corte) < v_corte - interval '12 hours'
    );

  -- C) Backfill de tickets anteriores al corte único v_corte
  UPDATE public.tickets t
  SET estado_impresion = CASE
        WHEN t.impreso = true THEN 'impreso'
        ELSE 'archivado_historico'
      END,
      impreso_en = CASE
        WHEN t.impreso = true THEN COALESCE(t.impreso_en, t.created_at, v_corte)
        ELSE t.impreso_en
      END
  WHERE t.created_at < v_corte
    AND t.estado_impresion = 'pendiente';

  -- D) Validación dura post-backfill: 0 ítems viejos en v_cola_kds ni tickets viejos pendientes
  SELECT count(*)::integer INTO v_ghost_kds_count
  FROM public.v_cola_kds k
  WHERE COALESCE(k.fecha_creacion, v_corte) < v_corte - interval '12 hours';

  IF v_ghost_kds_count > 0 THEN
    RAISE EXCEPTION 'Backfill F3-M2a inconsistente: permanecen % ítems antiguos visibles en v_cola_kds.', v_ghost_kds_count
      USING ERRCODE = 'P0001';
  END IF;

  SELECT count(*)::integer INTO v_pending_old_tickets
  FROM public.tickets t
  WHERE t.created_at < v_corte
    AND t.estado_impresion = 'pendiente';

  IF v_pending_old_tickets > 0 THEN
    RAISE EXCEPTION 'Backfill F3-M2a inconsistente: permanecen % tickets históricos en pendiente.', v_pending_old_tickets
      USING ERRCODE = 'P0001';
  END IF;
END $$;

-- --------------------------------------------------------------------------------------
-- 4. CATÁLOGO ADMIN DUAL (admin_crear_producto_v1 / admin_actualizar_producto_v1)
-- --------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.admin_crear_producto_v1(
  p_producto jsonb,
  p_variantes jsonb DEFAULT '[]'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_nombre text;
  v_descripcion text;
  v_categoria_id bigint;
  v_estacion_cocina_id bigint;
  v_price_type text;
  v_precio numeric(10, 2);
  v_costo numeric(10, 2);
  v_descuento numeric(10, 2);
  v_sku text;
  v_embalaje text;
  v_disponible boolean;
  v_visible_pos boolean;
  v_visible_menu_web boolean;
  v_visible boolean;
  v_tiempo_prep smallint;
  v_orden integer;
  v_created public.productos%ROWTYPE;
  v_var jsonb;
  v_var_nombre text;
  v_var_precio numeric(10, 2);
  v_var_costo numeric(10, 2);
  v_var_descuento numeric(10, 2);
  v_var_sku text;
  v_var_embalaje text;
  v_var_disponible boolean;
  v_raw_num numeric;
  v_raw_int integer;
  v_variantes_json jsonb := '[]'::jsonb;
BEGIN
  IF (SELECT auth.uid()) IS NULL
     OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente'])) THEN
    RAISE EXCEPTION 'Acceso denegado: se requiere rol admin o gerente activo para crear productos.'
      USING ERRCODE = '42501';
  END IF;

  IF p_producto IS NULL OR jsonb_typeof(p_producto) <> 'object' THEN
    RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_PAYLOAD', 'message', 'Formato de producto inválido.');
  END IF;

  IF p_variantes IS NOT NULL AND jsonb_typeof(p_variantes) <> 'array' THEN
    RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_VARIANTS', 'message', 'Formato de variantes inválido.');
  END IF;

  v_nombre := NULLIF(pg_catalog.btrim(COALESCE(p_producto ->> 'nombre', '')), '');
  IF v_nombre IS NULL OR pg_catalog.char_length(v_nombre) < 2 THEN
    RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_PRODUCT_NAME', 'message', 'El nombre del producto debe tener al menos 2 caracteres.');
  END IF;

  v_price_type := COALESCE(NULLIF(pg_catalog.btrim(COALESCE(p_producto ->> 'price_type', '')), ''), 'simple');
  IF v_price_type NOT IN ('simple', 'variants') THEN
    RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_PRICE_TYPE', 'message', 'Tipo de precio inválido.');
  END IF;

  v_categoria_id := NULLIF(pg_catalog.btrim(COALESCE(p_producto ->> 'categoria_id', '')), '')::bigint;
  IF v_categoria_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.categorias c WHERE c.id = v_categoria_id) THEN
    RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_CATEGORY', 'message', 'La categoría seleccionada no existe.');
  END IF;

  IF NULLIF(pg_catalog.btrim(COALESCE(p_producto ->> 'estacion_cocina_id', '')), '') IS NOT NULL THEN
    IF pg_catalog.btrim(p_producto ->> 'estacion_cocina_id') !~ '^[0-9]+$' THEN
      RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_KITCHEN_STATION', 'message', 'La estación de cocina seleccionada no es válida.');
    END IF;
    v_estacion_cocina_id := (pg_catalog.btrim(p_producto ->> 'estacion_cocina_id'))::bigint;
    IF NOT EXISTS (SELECT 1 FROM public.estaciones_cocina ec WHERE ec.id = v_estacion_cocina_id AND ec.activa = true) THEN
      RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_KITCHEN_STATION', 'message', 'La estación de cocina seleccionada no existe o está inactiva.');
    END IF;
  ELSE
    v_estacion_cocina_id := NULL;
  END IF;

  IF NULLIF(pg_catalog.btrim(COALESCE(p_producto ->> 'tiempo_preparacion_min', '')), '') IS NOT NULL THEN
    IF pg_catalog.btrim(p_producto ->> 'tiempo_preparacion_min') !~ '^[0-9]+$' THEN
      RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_PREP_TIME', 'message', 'El tiempo de preparación debe ser un entero entre 1 y 240 minutos.');
    END IF;
    v_raw_int := (pg_catalog.btrim(p_producto ->> 'tiempo_preparacion_min'))::integer;
    IF v_raw_int < 1 OR v_raw_int > 240 THEN
      RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_PREP_TIME', 'message', 'El tiempo de preparación debe estar entre 1 y 240 minutos.');
    END IF;
    v_tiempo_prep := v_raw_int::smallint;
  ELSE
    v_tiempo_prep := NULL;
  END IF;

  v_raw_num := NULLIF(pg_catalog.btrim(COALESCE(p_producto ->> 'precio', '')), '')::numeric;
  IF v_raw_num IS NOT NULL THEN
    IF v_raw_num = 'NaN'::numeric OR v_raw_num = 'Infinity'::numeric OR v_raw_num = '-Infinity'::numeric OR v_raw_num < 0 THEN
      RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_NUMERIC_VALUE', 'message', 'El precio debe ser un número válido no negativo.');
    END IF;
    v_precio := v_raw_num;
  ELSIF v_price_type = 'simple' THEN
    v_precio := 0;
  ELSE
    v_precio := NULL;
  END IF;

  v_raw_num := COALESCE(NULLIF(pg_catalog.btrim(COALESCE(p_producto ->> 'costo', '')), '')::numeric, 0);
  IF v_raw_num = 'NaN'::numeric OR v_raw_num = 'Infinity'::numeric OR v_raw_num = '-Infinity'::numeric OR v_raw_num < 0 THEN
    RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_NUMERIC_VALUE', 'message', 'El costo debe ser un número válido no negativo.');
  END IF;
  v_costo := v_raw_num;

  v_raw_num := COALESCE(NULLIF(pg_catalog.btrim(COALESCE(p_producto ->> 'descuento', '')), '')::numeric, 0);
  IF v_raw_num = 'NaN'::numeric OR v_raw_num = 'Infinity'::numeric OR v_raw_num = '-Infinity'::numeric OR v_raw_num < 0 THEN
    RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_NUMERIC_VALUE', 'message', 'El descuento debe ser un número válido no negativo.');
  END IF;
  v_descuento := v_raw_num;

  v_descripcion := NULLIF(pg_catalog.btrim(COALESCE(p_producto ->> 'descripcion', '')), '');
  v_sku := NULLIF(pg_catalog.btrim(COALESCE(p_producto ->> 'sku', '')), '');
  v_embalaje := NULLIF(pg_catalog.btrim(COALESCE(p_producto ->> 'embalaje', '')), '');
  v_disponible := COALESCE((p_producto ->> 'disponible')::boolean, true);
  v_visible_pos := COALESCE((p_producto ->> 'visible_pos')::boolean, true);
  v_visible_menu_web := COALESCE(
    (p_producto ->> 'visible_menu_web')::boolean,
    (p_producto ->> 'visible')::boolean,
    true
  );
  v_visible := v_visible_menu_web;
  v_orden := COALESCE(NULLIF(pg_catalog.btrim(COALESCE(p_producto ->> 'orden', '')), '')::integer, 0);

  INSERT INTO public.productos (
    categoria_id, estacion_cocina_id, nombre, descripcion, precio, price_type,
    sku, costo, descuento, embalaje, disponible, visible, visible_pos, visible_menu_web,
    tiempo_preparacion_min, orden
  )
  VALUES (
    v_categoria_id, v_estacion_cocina_id, v_nombre, v_descripcion, v_precio, v_price_type,
    v_sku, v_costo, v_descuento, v_embalaje, v_disponible, v_visible, v_visible_pos, v_visible_menu_web,
    v_tiempo_prep, v_orden
  )
  RETURNING * INTO v_created;

  IF v_price_type = 'variants' AND p_variantes IS NOT NULL AND jsonb_array_length(p_variantes) > 0 THEN
    FOR v_var IN SELECT * FROM jsonb_array_elements(p_variantes)
    LOOP
      IF jsonb_typeof(v_var) <> 'object' THEN
        RAISE EXCEPTION 'Formato de variante inválido.' USING ERRCODE = '22023';
      END IF;

      v_var_nombre := NULLIF(pg_catalog.btrim(COALESCE(v_var ->> 'nombre', '')), '');
      IF v_var_nombre IS NULL THEN
        RAISE EXCEPTION 'El nombre de cada variante es obligatorio.' USING ERRCODE = '22023';
      END IF;

      v_raw_num := COALESCE(NULLIF(pg_catalog.btrim(COALESCE(v_var ->> 'precio', '')), '')::numeric, 0);
      IF v_raw_num = 'NaN'::numeric OR v_raw_num = 'Infinity'::numeric OR v_raw_num = '-Infinity'::numeric OR v_raw_num < 0 THEN
        RAISE EXCEPTION 'El precio de variante debe ser válido y no negativo.' USING ERRCODE = '22023';
      END IF;
      v_var_precio := v_raw_num;

      v_raw_num := COALESCE(NULLIF(pg_catalog.btrim(COALESCE(v_var ->> 'costo', '')), '')::numeric, 0);
      IF v_raw_num = 'NaN'::numeric OR v_raw_num = 'Infinity'::numeric OR v_raw_num = '-Infinity'::numeric OR v_raw_num < 0 THEN
        RAISE EXCEPTION 'El costo de variante debe ser válido y no negativo.' USING ERRCODE = '22023';
      END IF;
      v_var_costo := v_raw_num;

      v_raw_num := COALESCE(NULLIF(pg_catalog.btrim(COALESCE(v_var ->> 'descuento', '')), '')::numeric, 0);
      IF v_raw_num = 'NaN'::numeric OR v_raw_num = 'Infinity'::numeric OR v_raw_num = '-Infinity'::numeric OR v_raw_num < 0 THEN
        RAISE EXCEPTION 'El descuento de variante debe ser válido y no negativo.' USING ERRCODE = '22023';
      END IF;
      v_var_descuento := v_raw_num;

      v_var_sku := NULLIF(pg_catalog.btrim(COALESCE(v_var ->> 'sku', '')), '');
      v_var_embalaje := NULLIF(pg_catalog.btrim(COALESCE(v_var ->> 'embalaje', '')), '');
      v_var_disponible := COALESCE((v_var ->> 'disponible')::boolean, true);

      INSERT INTO public.producto_variantes (
        producto_id, nombre, precio, costo, descuento, sku, embalaje, disponible
      )
      VALUES (
        v_created.id, v_var_nombre, v_var_precio, v_var_costo,
        v_var_descuento, v_var_sku, v_var_embalaje, v_var_disponible
      );
    END LOOP;

    SELECT COALESCE(jsonb_agg(to_jsonb(pv) ORDER BY pv.id), '[]'::jsonb)
    INTO v_variantes_json
    FROM public.producto_variantes pv
    WHERE pv.producto_id = v_created.id;
  END IF;

  RETURN jsonb_build_object(
    'status', 'success',
    'producto', to_jsonb(v_created),
    'variantes', v_variantes_json
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_crear_producto_v1(jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_crear_producto_v1(jsonb, jsonb) TO authenticated, service_role;

-- --------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.admin_actualizar_producto_v1(
  p_producto_id bigint,
  p_producto jsonb,
  p_variantes jsonb DEFAULT NULL::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_existing public.productos%ROWTYPE;
  v_updated public.productos%ROWTYPE;
  v_nombre text;
  v_descripcion text;
  v_categoria_id bigint;
  v_estacion_cocina_id bigint;
  v_price_type text;
  v_precio numeric(10, 2);
  v_costo numeric(10, 2);
  v_descuento numeric(10, 2);
  v_sku text;
  v_embalaje text;
  v_disponible boolean;
  v_visible_pos boolean;
  v_visible_menu_web boolean;
  v_visible boolean;
  v_tiempo_prep smallint;
  v_orden integer;
  v_raw_num numeric;
  v_raw_int integer;
  v_keep_ids bigint[] := ARRAY[]::bigint[];
  v_var jsonb;
  v_var_id bigint;
  v_var_nombre text;
  v_var_precio numeric(10, 2);
  v_var_costo numeric(10, 2);
  v_var_descuento numeric(10, 2);
  v_var_sku text;
  v_var_embalaje text;
  v_var_disponible boolean;
  v_variantes_json jsonb := '[]'::jsonb;
BEGIN
  IF (SELECT auth.uid()) IS NULL
     OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente'])) THEN
    RAISE EXCEPTION 'Acceso denegado: se requiere rol admin o gerente activo para actualizar productos.'
      USING ERRCODE = '42501';
  END IF;

  IF p_producto_id IS NULL OR p_producto IS NULL OR jsonb_typeof(p_producto) <> 'object' THEN
    RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_PAYLOAD', 'message', 'Parámetros inválidos para actualizar producto.');
  END IF;

  IF p_variantes IS NOT NULL AND jsonb_typeof(p_variantes) <> 'array' THEN
    RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_VARIANTS', 'message', 'Formato de variantes inválido.');
  END IF;

  SELECT * INTO v_existing
  FROM public.productos
  WHERE id = p_producto_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'PRODUCT_NOT_FOUND', 'message', 'Producto no encontrado.');
  END IF;

  IF p_producto ? 'nombre' THEN
    v_nombre := NULLIF(pg_catalog.btrim(COALESCE(p_producto ->> 'nombre', '')), '');
    IF v_nombre IS NULL OR pg_catalog.char_length(v_nombre) < 2 THEN
      RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_PRODUCT_NAME', 'message', 'El nombre del producto debe tener al menos 2 caracteres.');
    END IF;
  ELSE
    v_nombre := v_existing.nombre;
  END IF;

  IF p_producto ? 'descripcion' THEN
    v_descripcion := NULLIF(pg_catalog.btrim(COALESCE(p_producto ->> 'descripcion', '')), '');
  ELSE
    v_descripcion := v_existing.descripcion;
  END IF;

  IF p_producto ? 'categoria_id' THEN
    v_categoria_id := NULLIF(pg_catalog.btrim(COALESCE(p_producto ->> 'categoria_id', '')), '')::bigint;
    IF v_categoria_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.categorias c WHERE c.id = v_categoria_id) THEN
      RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_CATEGORY', 'message', 'La categoría seleccionada no existe.');
    END IF;
  ELSE
    v_categoria_id := v_existing.categoria_id;
  END IF;

  IF p_producto ? 'estacion_cocina_id' THEN
    IF NULLIF(pg_catalog.btrim(COALESCE(p_producto ->> 'estacion_cocina_id', '')), '') IS NOT NULL THEN
      IF pg_catalog.btrim(p_producto ->> 'estacion_cocina_id') !~ '^[0-9]+$' THEN
        RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_KITCHEN_STATION', 'message', 'La estación de cocina seleccionada no es válida.');
      END IF;
      v_estacion_cocina_id := (pg_catalog.btrim(p_producto ->> 'estacion_cocina_id'))::bigint;
      IF NOT EXISTS (SELECT 1 FROM public.estaciones_cocina ec WHERE ec.id = v_estacion_cocina_id AND ec.activa = true) THEN
        RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_KITCHEN_STATION', 'message', 'La estación de cocina seleccionada no existe o está inactiva.');
      END IF;
    ELSE
      v_estacion_cocina_id := NULL;
    END IF;
  ELSE
    v_estacion_cocina_id := v_existing.estacion_cocina_id;
  END IF;

  IF p_producto ? 'tiempo_preparacion_min' THEN
    IF NULLIF(pg_catalog.btrim(COALESCE(p_producto ->> 'tiempo_preparacion_min', '')), '') IS NOT NULL THEN
      IF pg_catalog.btrim(p_producto ->> 'tiempo_preparacion_min') !~ '^[0-9]+$' THEN
        RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_PREP_TIME', 'message', 'El tiempo de preparación debe ser un entero entre 1 y 240 minutos.');
      END IF;
      v_raw_int := (pg_catalog.btrim(p_producto ->> 'tiempo_preparacion_min'))::integer;
      IF v_raw_int < 1 OR v_raw_int > 240 THEN
        RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_PREP_TIME', 'message', 'El tiempo de preparación debe estar entre 1 y 240 minutos.');
      END IF;
      v_tiempo_prep := v_raw_int::smallint;
    ELSE
      v_tiempo_prep := NULL;
    END IF;
  ELSE
    v_tiempo_prep := v_existing.tiempo_preparacion_min;
  END IF;

  IF p_producto ? 'price_type' THEN
    v_price_type := COALESCE(NULLIF(pg_catalog.btrim(COALESCE(p_producto ->> 'price_type', '')), ''), v_existing.price_type);
    IF v_price_type NOT IN ('simple', 'variants') THEN
      RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_PRICE_TYPE', 'message', 'Tipo de precio inválido.');
    END IF;
  ELSE
    v_price_type := v_existing.price_type;
  END IF;

  IF p_producto ? 'precio' THEN
    v_raw_num := NULLIF(pg_catalog.btrim(COALESCE(p_producto ->> 'precio', '')), '')::numeric;
    IF v_raw_num IS NOT NULL THEN
      IF v_raw_num = 'NaN'::numeric OR v_raw_num = 'Infinity'::numeric OR v_raw_num = '-Infinity'::numeric OR v_raw_num < 0 THEN
        RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_NUMERIC_VALUE', 'message', 'El precio debe ser un número válido no negativo.');
      END IF;
      v_precio := v_raw_num;
    ELSE
      v_precio := NULL;
    END IF;
  ELSE
    v_precio := v_existing.precio;
  END IF;

  IF p_producto ? 'costo' THEN
    v_raw_num := COALESCE(NULLIF(pg_catalog.btrim(COALESCE(p_producto ->> 'costo', '')), '')::numeric, 0);
    IF v_raw_num = 'NaN'::numeric OR v_raw_num = 'Infinity'::numeric OR v_raw_num = '-Infinity'::numeric OR v_raw_num < 0 THEN
      RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_NUMERIC_VALUE', 'message', 'El costo debe ser un número válido no negativo.');
    END IF;
    v_costo := v_raw_num;
  ELSE
    v_costo := v_existing.costo;
  END IF;

  IF p_producto ? 'descuento' THEN
    v_raw_num := COALESCE(NULLIF(pg_catalog.btrim(COALESCE(p_producto ->> 'descuento', '')), '')::numeric, 0);
    IF v_raw_num = 'NaN'::numeric OR v_raw_num = 'Infinity'::numeric OR v_raw_num = '-Infinity'::numeric OR v_raw_num < 0 THEN
      RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_NUMERIC_VALUE', 'message', 'El descuento debe ser un número válido no negativo.');
    END IF;
    v_descuento := v_raw_num;
  ELSE
    v_descuento := v_existing.descuento;
  END IF;

  IF p_producto ? 'sku' THEN
    v_sku := NULLIF(pg_catalog.btrim(COALESCE(p_producto ->> 'sku', '')), '');
  ELSE
    v_sku := v_existing.sku;
  END IF;

  IF p_producto ? 'embalaje' THEN
    v_embalaje := NULLIF(pg_catalog.btrim(COALESCE(p_producto ->> 'embalaje', '')), '');
  ELSE
    v_embalaje := v_existing.embalaje;
  END IF;

  IF p_producto ? 'disponible' THEN
    v_disponible := COALESCE((p_producto ->> 'disponible')::boolean, v_existing.disponible);
  ELSE
    v_disponible := v_existing.disponible;
  END IF;

  IF p_producto ? 'visible_pos' THEN
    v_visible_pos := COALESCE((p_producto ->> 'visible_pos')::boolean, v_existing.visible_pos);
  ELSE
    v_visible_pos := v_existing.visible_pos;
  END IF;

  IF p_producto ? 'visible_menu_web' THEN
    v_visible_menu_web := COALESCE((p_producto ->> 'visible_menu_web')::boolean, v_existing.visible_menu_web);
    v_visible := v_visible_menu_web;
  ELSIF p_producto ? 'visible' THEN
    v_visible := COALESCE((p_producto ->> 'visible')::boolean, v_existing.visible);
    v_visible_menu_web := v_visible;
  ELSE
    v_visible := v_existing.visible;
    v_visible_menu_web := v_existing.visible_menu_web;
  END IF;

  IF p_producto ? 'orden' THEN
    v_orden := COALESCE(NULLIF(pg_catalog.btrim(COALESCE(p_producto ->> 'orden', '')), '')::integer, v_existing.orden);
  ELSE
    v_orden := v_existing.orden;
  END IF;

  -- Manejo atómico de variantes
  IF v_price_type = 'simple' THEN
    IF EXISTS (SELECT 1 FROM public.producto_variantes pv WHERE pv.producto_id = p_producto_id) THEN
      IF EXISTS (
        SELECT 1 FROM public.order_items oi
        WHERE oi.producto_id = p_producto_id AND oi.variante_id IS NOT NULL
      ) OR EXISTS (
        SELECT 1 FROM public.order_request_items ori
        WHERE ori.producto_id = p_producto_id AND ori.variante_id IS NOT NULL
      ) THEN
        RETURN jsonb_build_object(
          'status', 'error',
          'error_code', 'VARIANT_HISTORY_PROTECTED',
          'message', 'Este producto tiene variantes utilizadas en pedidos anteriores. Para conservar la integridad del historial de ventas, no puede convertirse en un producto de precio simple.'
        );
      END IF;

      DELETE FROM public.producto_variantes WHERE producto_id = p_producto_id;
    END IF;
  ELSIF p_variantes IS NOT NULL THEN
    SELECT COALESCE(pg_catalog.array_agg(pv.id), ARRAY[]::bigint[])
    INTO v_keep_ids
    FROM public.producto_variantes pv
    WHERE pv.producto_id = p_producto_id
      AND pv.id IN (
        SELECT (elem ->> 'id')::bigint
        FROM jsonb_array_elements(p_variantes) AS elem
        WHERE (elem ->> 'id') ~ '^[0-9]+$'
      );

    DELETE FROM public.producto_variantes pv
    WHERE pv.producto_id = p_producto_id
      AND (pg_catalog.cardinality(v_keep_ids) = 0 OR pv.id <> ALL(v_keep_ids));

    FOR v_var IN SELECT * FROM jsonb_array_elements(p_variantes)
    LOOP
      IF jsonb_typeof(v_var) <> 'object' THEN
        RAISE EXCEPTION 'Formato de variante inválido.' USING ERRCODE = '22023';
      END IF;

      v_var_nombre := NULLIF(pg_catalog.btrim(COALESCE(v_var ->> 'nombre', '')), '');
      IF v_var_nombre IS NULL THEN
        RAISE EXCEPTION 'El nombre de cada variante es obligatorio.' USING ERRCODE = '22023';
      END IF;

      v_raw_num := COALESCE(NULLIF(pg_catalog.btrim(COALESCE(v_var ->> 'precio', '')), '')::numeric, 0);
      IF v_raw_num = 'NaN'::numeric OR v_raw_num = 'Infinity'::numeric OR v_raw_num = '-Infinity'::numeric OR v_raw_num < 0 THEN
        RAISE EXCEPTION 'El precio de variante debe ser válido y no negativo.' USING ERRCODE = '22023';
      END IF;
      v_var_precio := v_raw_num;

      v_raw_num := COALESCE(NULLIF(pg_catalog.btrim(COALESCE(v_var ->> 'costo', '')), '')::numeric, 0);
      IF v_raw_num = 'NaN'::numeric OR v_raw_num = 'Infinity'::numeric OR v_raw_num = '-Infinity'::numeric OR v_raw_num < 0 THEN
        RAISE EXCEPTION 'El costo de variante debe ser válido y no negativo.' USING ERRCODE = '22023';
      END IF;
      v_var_costo := v_raw_num;

      v_raw_num := COALESCE(NULLIF(pg_catalog.btrim(COALESCE(v_var ->> 'descuento', '')), '')::numeric, 0);
      IF v_raw_num = 'NaN'::numeric OR v_raw_num = 'Infinity'::numeric OR v_raw_num = '-Infinity'::numeric OR v_raw_num < 0 THEN
        RAISE EXCEPTION 'El descuento de variante debe ser válido y no negativo.' USING ERRCODE = '22023';
      END IF;
      v_var_descuento := v_raw_num;

      v_var_sku := NULLIF(pg_catalog.btrim(COALESCE(v_var ->> 'sku', '')), '');
      v_var_embalaje := NULLIF(pg_catalog.btrim(COALESCE(v_var ->> 'embalaje', '')), '');
      v_var_disponible := COALESCE((v_var ->> 'disponible')::boolean, true);

      v_var_id := NULL;
      IF (v_var ->> 'id') ~ '^[0-9]+$' THEN
        v_var_id := (v_var ->> 'id')::bigint;
      END IF;

      IF v_var_id IS NOT NULL AND v_var_id = ANY(v_keep_ids) THEN
        UPDATE public.producto_variantes
        SET nombre = v_var_nombre,
            precio = v_var_precio,
            costo = v_var_costo,
            descuento = v_var_descuento,
            sku = v_var_sku,
            embalaje = v_var_embalaje,
            disponible = v_var_disponible,
            updated_at = now()
        WHERE id = v_var_id
          AND producto_id = p_producto_id;
      ELSE
        INSERT INTO public.producto_variantes (
          producto_id, nombre, precio, costo, descuento, sku, embalaje, disponible
        )
        VALUES (
          p_producto_id, v_var_nombre, v_var_precio, v_var_costo,
          v_var_descuento, v_var_sku, v_var_embalaje, v_var_disponible
        );
      END IF;
    END LOOP;
  END IF;

  UPDATE public.productos
  SET categoria_id = v_categoria_id,
      estacion_cocina_id = v_estacion_cocina_id,
      nombre = v_nombre,
      descripcion = v_descripcion,
      precio = v_precio,
      price_type = v_price_type,
      sku = v_sku,
      costo = v_costo,
      descuento = v_descuento,
      embalaje = v_embalaje,
      disponible = v_disponible,
      visible = v_visible,
      visible_pos = v_visible_pos,
      visible_menu_web = v_visible_menu_web,
      tiempo_preparacion_min = v_tiempo_prep,
      orden = v_orden,
      updated_at = now()
  WHERE id = p_producto_id
  RETURNING * INTO v_updated;

  SELECT COALESCE(jsonb_agg(to_jsonb(pv) ORDER BY pv.id), '[]'::jsonb)
  INTO v_variantes_json
  FROM public.producto_variantes pv
  WHERE pv.producto_id = p_producto_id;

  RETURN jsonb_build_object(
    'status', 'success',
    'producto', to_jsonb(v_updated),
    'variantes', v_variantes_json
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_actualizar_producto_v1(bigint, jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_actualizar_producto_v1(bigint, jsonb, jsonb) TO authenticated, service_role;

-- --------------------------------------------------------------------------------------
-- 5. RPCS POS DE CREACIÓN, RONDAS, AJUSTES Y CANCELACIÓN CON RUTEO POR ESTACIÓN
-- --------------------------------------------------------------------------------------

-- Reemplazar 11-arg por 13-arg (DEFAULT NULL solo en args 12..13 para mantener cero PGRST203 con 7-arg)
DROP FUNCTION IF EXISTS public.orders_create_v1(bigint, bigint, bigint, bigint, numeric, jsonb, text, text, text, text, text);

CREATE OR REPLACE FUNCTION public.orders_create_v1(
  p_cliente_id bigint,
  p_metodo_pago_id bigint,
  p_tipo_servicio_id bigint,
  p_turno_id bigint,
  p_propina numeric,
  p_items jsonb,
  p_client_request_id text,
  p_nota_general text,
  p_numero_mesa text,
  p_direccion_entrega text,
  p_referencias text,
  p_mesa_id bigint DEFAULT NULL::bigint,
  p_numero_comensales smallint DEFAULT NULL::smallint
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_order_id bigint;
  v_numero_orden int;
  v_existing_total numeric(12,2);
  v_existing_mesa_id bigint;
  v_existing_ronda int;
  v_propina numeric(12,2);
  v_item jsonb;
  v_mod_elem jsonb;
  v_cantidad int;
  v_producto_id bigint;
  v_variante_id bigint;
  v_nombre_producto text;
  v_default_nombre text;
  v_precio numeric(12,2);
  v_nota text;
  v_val_mods jsonb;
  v_mods_unit_total numeric(12,2);
  v_unit_price numeric(12,2);
  v_line_total numeric(12,2);
  v_items_total numeric(12,2) := 0;
  v_lineas_resueltas jsonb := '[]'::jsonb;
  v_linea jsonb;
  v_order_item_id bigint;
  v_open_turno_caja_id bigint;
  v_mesa_id bigint := NULL;
  v_clean_mesa_text text;
  v_mesa_numero text := NULL;
  v_mesa_activa boolean;
  v_mesa_estado text;
  v_comensales smallint := NULL;
  v_estacion_id bigint;
  v_tickets_generados integer := 0;
BEGIN
  IF v_uid IS NULL
     OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente', 'cajero', 'mesero'])) THEN
    RAISE EXCEPTION 'Permisos de personal POS requeridos para crear órdenes en POS.'
      USING ERRCODE = '42501';
  END IF;

  IF p_client_request_id IS NOT NULL AND pg_catalog.btrim(p_client_request_id) <> '' THEN
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('orders_req:' || p_client_request_id));

    SELECT o.id, o.numero_orden, o.total, o.mesa_id, o.ronda_actual
    INTO v_order_id, v_numero_orden, v_existing_total, v_existing_mesa_id, v_existing_ronda
    FROM public.orders o
    WHERE o.client_request_id = p_client_request_id
    LIMIT 1;

    IF FOUND THEN
      RETURN jsonb_build_object(
        'status', 'success',
        'idempotent', true,
        'order_id', v_order_id,
        'numero_orden', v_numero_orden,
        'mesa_id', v_existing_mesa_id,
        'ronda_actual', COALESCE(v_existing_ronda, 1),
        'total', COALESCE(v_existing_total, 0)
      );
    END IF;
  END IF;

  IF p_propina IS NOT NULL AND (
    p_propina = 'NaN'::numeric
    OR p_propina = 'Infinity'::numeric
    OR p_propina = '-Infinity'::numeric
    OR p_propina < 0
  ) THEN
    RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_TIP', 'message', 'La propina no puede ser negativa.');
  END IF;
  v_propina := COALESCE(p_propina, 0);

  IF p_metodo_pago_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.metodos_pago mp WHERE mp.id = p_metodo_pago_id) THEN
    RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'PAYMENT_METHOD_INVALID', 'message', 'Método de pago inválido.');
  END IF;

  IF p_tipo_servicio_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.tipos_servicio ts WHERE ts.id = p_tipo_servicio_id) THEN
    RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'SERVICE_TYPE_INVALID', 'message', 'Tipo de servicio inválido.');
  END IF;

  IF p_turno_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.turnos t WHERE t.id = p_turno_id) THEN
    RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'SHIFT_INVALID', 'message', 'Turno seleccionado inválido.');
  END IF;

  IF p_cliente_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.clientes c WHERE c.id = p_cliente_id) THEN
    RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'CLIENT_NOT_FOUND', 'message', 'El cliente seleccionado no existe.');
  END IF;

  IF p_numero_comensales IS NOT NULL THEN
    IF p_numero_comensales < 1 OR p_numero_comensales > 50 THEN
      RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_GUEST_COUNT', 'message', 'El número de comensales debe estar entre 1 y 50.');
    END IF;
    v_comensales := p_numero_comensales;
  END IF;

  v_clean_mesa_text := NULLIF(pg_catalog.btrim(COALESCE(p_numero_mesa, '')), '');
  IF p_tipo_servicio_id = 1 THEN
    IF p_mesa_id IS NOT NULL THEN
      SELECT m.id, m.numero, m.activa, m.estado
      INTO v_mesa_id, v_mesa_numero, v_mesa_activa, v_mesa_estado
      FROM public.mesas m
      WHERE m.id = p_mesa_id;

      IF NOT FOUND OR v_mesa_activa IS NOT TRUE OR v_mesa_estado = 'fuera_servicio' THEN
        RETURN jsonb_build_object(
          'status', 'validation_error',
          'error_code', 'TABLE_NOT_AVAILABLE',
          'message', 'La mesa seleccionada no está disponible o se encuentra fuera de servicio.'
        );
      END IF;
      v_clean_mesa_text := v_mesa_numero;
    ELSIF v_clean_mesa_text IS NOT NULL THEN
      -- Fallback tolerante para clientes offline IndexedDB que aún envían solo numero_mesa
      SELECT m.id, m.numero INTO v_mesa_id, v_mesa_numero
      FROM public.mesas m
      WHERE m.activa = true
        AND m.estado <> 'fuera_servicio'
        AND (
          pg_catalog.lower(m.numero) = pg_catalog.lower(v_clean_mesa_text)
          OR pg_catalog.lower(COALESCE(m.nombre, '')) = pg_catalog.lower(v_clean_mesa_text)
        )
      LIMIT 1;
      IF v_mesa_numero IS NOT NULL THEN
        v_clean_mesa_text := v_mesa_numero;
      END IF;
    END IF;
  ELSE
    v_mesa_id := NULL;
    v_clean_mesa_text := NULL;
    v_comensales := NULL;
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'EMPTY_ORDER', 'message', 'La orden debe contener al menos un producto.');
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    IF jsonb_typeof(v_item) <> 'object' OR (v_item->>'cantidad') IS NULL OR (v_item->>'cantidad') !~ '^[0-9]+$' OR (v_item->>'cantidad')::int <= 0 THEN
      RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_QUANTITY', 'message', 'Cantidad de producto inválida.');
    END IF;

    v_cantidad := (v_item->>'cantidad')::int;
    v_nombre_producto := NULLIF(pg_catalog.btrim(COALESCE(v_item->>'nombre_producto', '')), '');
    v_nota := NULLIF(pg_catalog.btrim(COALESCE(v_item->>'nota', '')), '');
    v_precio := NULL;
    v_producto_id := NULL;
    v_variante_id := NULL;

    IF COALESCE(v_item->>'variante_id', v_item->'variante'->>'id', '') ~ '^[0-9]+$' THEN
      v_variante_id := COALESCE(v_item->>'variante_id', v_item->'variante'->>'id')::bigint;
      SELECT GREATEST(0::numeric, pv.precio - COALESCE(pv.descuento, 0::numeric)),
             pv.producto_id,
             p.nombre || ' - ' || pv.nombre
      INTO v_precio, v_producto_id, v_default_nombre
      FROM public.producto_variantes pv
      JOIN public.productos p ON p.id = pv.producto_id
      WHERE pv.id = v_variante_id
        AND pv.disponible = true
        AND p.disponible = true
        AND p.visible_pos = true;
    ELSIF COALESCE(v_item->>'producto_id', v_item->>'product_id', '') ~ '^[0-9]+$' THEN
      v_producto_id := COALESCE(v_item->>'producto_id', v_item->>'product_id')::bigint;
      SELECT GREATEST(0::numeric, p.precio - COALESCE(p.descuento, 0::numeric)),
             p.nombre
      INTO v_precio, v_default_nombre
      FROM public.productos p
      WHERE p.id = v_producto_id
        AND p.price_type = 'simple'
        AND p.disponible = true
        AND p.visible_pos = true;
    END IF;

    IF v_precio IS NULL OR v_producto_id IS NULL THEN
      RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'PRODUCT_NOT_AVAILABLE', 'message', 'Producto o variante agotado o inválido.');
    END IF;

    v_val_mods := privado.validar_modificadores_item(v_producto_id, v_item->'modificadores', false);
    IF NOT COALESCE((v_val_mods->>'ok')::boolean, false) THEN
      RETURN jsonb_build_object(
        'status', 'validation_error',
        'error_code', v_val_mods->>'error_code',
        'message', v_val_mods->>'message'
      );
    END IF;

    v_estacion_id := privado.resolver_estacion_producto(v_producto_id);
    v_mods_unit_total := (v_val_mods->>'mods_unit_total')::numeric(12,2);
    v_unit_price := v_precio + v_mods_unit_total;
    v_line_total := v_cantidad * v_unit_price;
    v_items_total := v_items_total + v_line_total;

    v_lineas_resueltas := v_lineas_resueltas || jsonb_build_array(
      jsonb_build_object(
        'producto_id', v_producto_id,
        'variante_id', v_variante_id,
        'estacion_cocina_id', v_estacion_id,
        'nombre_producto', COALESCE(v_nombre_producto, v_default_nombre),
        'cantidad', v_cantidad,
        'precio_unitario', v_unit_price,
        'total', v_line_total,
        'nota', v_nota,
        'modificadores', v_val_mods->'mods_resueltos'
      )
    );
  END LOOP;

  SELECT tc.id INTO v_open_turno_caja_id
  FROM public.turnos_caja tc
  WHERE tc.usuario_apertura_id = v_uid
    AND tc.estado = 'abierto'
  ORDER BY tc.abierto_en DESC
  LIMIT 1;

  INSERT INTO public.orders (
    cliente_id, metodo_pago_id, tipo_servicio_id, turno_id, turno_caja_id, creado_por,
    subtotal, propina, total,
    estado_pedido, estado_pago, client_request_id,
    nota_general, mesa_id, numero_mesa, numero_comensales, ronda_actual,
    direccion_entrega, referencias
  )
  VALUES (
    p_cliente_id, p_metodo_pago_id, p_tipo_servicio_id, p_turno_id, v_open_turno_caja_id, v_uid,
    v_items_total, v_propina, v_items_total + v_propina,
    'confirmado', 'pendiente', p_client_request_id,
    NULLIF(pg_catalog.btrim(COALESCE(p_nota_general, '')), ''),
    v_mesa_id,
    v_clean_mesa_text,
    v_comensales,
    1,
    NULLIF(pg_catalog.btrim(COALESCE(p_direccion_entrega, '')), ''),
    NULLIF(pg_catalog.btrim(COALESCE(p_referencias, '')), '')
  )
  RETURNING id, numero_orden INTO v_order_id, v_numero_orden;

  FOR v_linea IN SELECT * FROM jsonb_array_elements(v_lineas_resueltas) LOOP
    INSERT INTO public.order_items (
      order_id, producto_id, variante_id, estacion_cocina_id, ronda, estado_cocina,
      nombre_producto, cantidad, precio_unitario, total, nota, estado
    )
    VALUES (
      v_order_id,
      (v_linea->>'producto_id')::bigint,
      NULLIF(v_linea->>'variante_id', '')::bigint,
      NULLIF(v_linea->>'estacion_cocina_id', '')::bigint,
      1,
      'pendiente',
      v_linea->>'nombre_producto',
      (v_linea->>'cantidad')::int,
      (v_linea->>'precio_unitario')::numeric(12,2),
      (v_linea->>'total')::numeric(12,2),
      v_linea->>'nota',
      'activo'
    )
    RETURNING id INTO v_order_item_id;

    FOR v_mod_elem IN SELECT * FROM jsonb_array_elements(v_linea->'modificadores') LOOP
      INSERT INTO public.order_item_modificadores (
        order_item_id, modificador_id, nombre_modificador, cantidad, precio_unitario
      )
      VALUES (
        v_order_item_id,
        (v_mod_elem->>'modificador_id')::bigint,
        v_mod_elem->>'nombre_modificador',
        (v_mod_elem->>'cantidad')::int,
        (v_mod_elem->>'precio_unitario')::numeric(12,2)
      );
    END LOOP;
  END LOOP;

  v_tickets_generados := privado.encolar_tickets_ronda_v1(v_order_id, 1, false);
  PERFORM privado.sincronizar_estado_mesa_orden(v_mesa_id);

  RETURN jsonb_build_object(
    'status', 'success',
    'order_id', v_order_id,
    'numero_orden', v_numero_orden,
    'turno_caja_id', v_open_turno_caja_id,
    'mesa_id', v_mesa_id,
    'ronda_actual', 1,
    'tickets_generados', v_tickets_generados,
    'total', v_items_total + v_propina
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.orders_create_v1(bigint, bigint, bigint, bigint, numeric, jsonb, text, text, text, text, text, bigint, smallint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.orders_create_v1(bigint, bigint, bigint, bigint, numeric, jsonb, text, text, text, text, text, bigint, smallint) TO authenticated, service_role;

-- Firma 7-arg operativa para cola offline de IndexedDB y llamadas compactas
CREATE OR REPLACE FUNCTION public.orders_create_v1(
  p_cliente_id bigint,
  p_metodo_pago_id bigint,
  p_tipo_servicio_id bigint,
  p_turno_id bigint,
  p_propina numeric,
  p_items jsonb,
  p_client_request_id text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  IF (SELECT auth.uid()) IS NULL
     OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente', 'cajero', 'mesero'])) THEN
    RAISE EXCEPTION 'Permisos de personal POS requeridos para crear órdenes en POS.'
      USING ERRCODE = '42501';
  END IF;

  RETURN public.orders_create_v1(
    p_cliente_id, p_metodo_pago_id, p_tipo_servicio_id, p_turno_id, p_propina, p_items, p_client_request_id,
    NULL::text, NULL::text, NULL::text, NULL::text, NULL::bigint, NULL::smallint
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.orders_create_v1(bigint, bigint, bigint, bigint, numeric, jsonb, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.orders_create_v1(bigint, bigint, bigint, bigint, numeric, jsonb, text) TO authenticated, service_role;

-- --------------------------------------------------------------------------------------

DROP FUNCTION IF EXISTS public.agregar_items_orden_v1(bigint, jsonb, text, numeric);

CREATE OR REPLACE FUNCTION public.agregar_items_orden_v1(
  p_order_id bigint,
  p_items jsonb,
  p_nota_general text DEFAULT NULL::text,
  p_propina numeric DEFAULT NULL::numeric,
  p_batch_request_id text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_order public.orders%ROWTYPE;
  v_es_supervisor boolean;
  v_clean_batch text;
  v_existing_ronda integer;
  v_next_ronda integer;
  v_item jsonb;
  v_mod_elem jsonb;
  v_cantidad int;
  v_producto_id bigint;
  v_variante_id bigint;
  v_precio numeric(12,2);
  v_default_nombre text;
  v_val_mods jsonb;
  v_unit_price numeric(12,2);
  v_line_total numeric(12,2);
  v_lineas jsonb := '[]'::jsonb;
  v_linea jsonb;
  v_order_item_id bigint;
  v_propina_final numeric(12,2);
  v_updated public.orders%ROWTYPE;
  v_tickets_generados integer := 0;
BEGIN
  IF (SELECT auth.uid()) IS NULL
     OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente', 'cajero', 'mesero'])) THEN
    RAISE EXCEPTION 'Permisos de personal POS requeridos para agregar productos.'
      USING ERRCODE = '42501';
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'EMPTY_ITEMS', 'message', 'Debes incluir al menos un producto.');
  END IF;

  IF p_propina IS NOT NULL AND (
    p_propina = 'NaN'::numeric
    OR p_propina = 'Infinity'::numeric
    OR p_propina = '-Infinity'::numeric
    OR p_propina < 0
  ) THEN
    RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_TIP', 'message', 'La propina no puede ser negativa.');
  END IF;

  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_NOT_FOUND', 'message', 'Orden no encontrada.');
  END IF;

  v_clean_batch := NULLIF(pg_catalog.left(pg_catalog.btrim(COALESCE(p_batch_request_id, '')), 120), '');
  IF v_clean_batch IS NOT NULL THEN
    SELECT oi.ronda INTO v_existing_ronda
    FROM public.order_items oi
    WHERE oi.order_id = p_order_id
      AND oi.batch_request_id = v_clean_batch
    LIMIT 1;

    IF FOUND THEN
      RETURN jsonb_build_object(
        'status', 'success',
        'idempotent', true,
        'order_id', p_order_id,
        'subtotal', v_order.subtotal,
        'total', v_order.total,
        'estado_pago', v_order.estado_pago,
        'ronda', v_existing_ronda,
        'tickets_generados', 0
      );
    END IF;
  END IF;

  IF v_order.estado_pedido = 'cancelado' THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_CANCELLED', 'message', 'No se pueden agregar productos a una orden cancelada.');
  END IF;

  v_es_supervisor := (SELECT privado.tiene_rol(ARRAY['admin', 'gerente']));

  IF NOT v_es_supervisor THEN
    IF v_order.estado_pago IN ('parcial', 'pagado', 'reembolsado') THEN
      RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_ALREADY_PAID', 'message', 'La orden ya tiene cobros registrados; solicita apoyo de gerencia para modificarla.');
    END IF;

    IF v_order.estado_pedido = 'entregado' THEN
      RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_ALREADY_DELIVERED', 'message', 'La orden ya fue entregada; solicita apoyo de gerencia para modificarla.');
    END IF;
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    IF jsonb_typeof(v_item) <> 'object' OR (v_item->>'cantidad') IS NULL OR (v_item->>'cantidad') !~ '^[0-9]+$' OR (v_item->>'cantidad')::int <= 0 THEN
      RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_QUANTITY', 'message', 'Cantidad de producto inválida.');
    END IF;

    v_cantidad := (v_item->>'cantidad')::int;
    v_precio := NULL;
    v_producto_id := NULL;
    v_variante_id := NULL;

    IF COALESCE(v_item->>'variante_id', v_item->'variante'->>'id', '') ~ '^[0-9]+$' THEN
      v_variante_id := COALESCE(v_item->>'variante_id', v_item->'variante'->>'id')::bigint;
      SELECT GREATEST(0::numeric, pv.precio - COALESCE(pv.descuento, 0::numeric)), pv.producto_id, p.nombre || ' - ' || pv.nombre
      INTO v_precio, v_producto_id, v_default_nombre
      FROM public.producto_variantes pv
      JOIN public.productos p ON p.id = pv.producto_id
      WHERE pv.id = v_variante_id
        AND pv.disponible = true
        AND p.disponible = true
        AND p.visible_pos = true;
    ELSIF COALESCE(v_item->>'producto_id', v_item->>'product_id', '') ~ '^[0-9]+$' THEN
      v_producto_id := COALESCE(v_item->>'producto_id', v_item->>'product_id')::bigint;
      SELECT GREATEST(0::numeric, p.precio - COALESCE(p.descuento, 0::numeric)), p.nombre
      INTO v_precio, v_default_nombre
      FROM public.productos p
      WHERE p.id = v_producto_id
        AND p.price_type = 'simple'
        AND p.disponible = true
        AND p.visible_pos = true;
    END IF;

    IF v_precio IS NULL OR v_producto_id IS NULL THEN
      RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'PRODUCT_NOT_AVAILABLE', 'message', 'Producto o variante no disponible.');
    END IF;

    v_val_mods := privado.validar_modificadores_item(v_producto_id, v_item->'modificadores', false);
    IF NOT COALESCE((v_val_mods->>'ok')::boolean, false) THEN
      RETURN jsonb_build_object('status', 'validation_error', 'error_code', v_val_mods->>'error_code', 'message', v_val_mods->>'message');
    END IF;

    v_unit_price := v_precio + (v_val_mods->>'mods_unit_total')::numeric(12,2);
    v_line_total := v_cantidad * v_unit_price;

    v_lineas := v_lineas || jsonb_build_array(jsonb_build_object(
      'producto_id', v_producto_id,
      'variante_id', v_variante_id,
      'estacion_cocina_id', privado.resolver_estacion_producto(v_producto_id),
      'nombre_producto', COALESCE(NULLIF(pg_catalog.btrim(COALESCE(v_item->>'nombre_producto', '')), ''), v_default_nombre),
      'cantidad', v_cantidad,
      'precio_unitario', v_unit_price,
      'total', v_line_total,
      'nota', NULLIF(pg_catalog.btrim(COALESCE(v_item->>'nota', '')), ''),
      'modificadores', v_val_mods->'mods_resueltos'
    ));
  END LOOP;

  v_next_ronda := GREATEST(1, COALESCE(v_order.ronda_actual, 1)) + 1;

  FOR v_linea IN SELECT * FROM jsonb_array_elements(v_lineas) LOOP
    INSERT INTO public.order_items (
      order_id, producto_id, variante_id, estacion_cocina_id, ronda, batch_request_id, estado_cocina,
      nombre_producto, cantidad, precio_unitario, total, nota, estado
    )
    VALUES (
      p_order_id,
      (v_linea->>'producto_id')::bigint,
      NULLIF(v_linea->>'variante_id','')::bigint,
      NULLIF(v_linea->>'estacion_cocina_id','')::bigint,
      v_next_ronda,
      v_clean_batch,
      'pendiente',
      v_linea->>'nombre_producto',
      (v_linea->>'cantidad')::int,
      (v_linea->>'precio_unitario')::numeric(12,2),
      (v_linea->>'total')::numeric(12,2),
      v_linea->>'nota',
      'activo'
    )
    RETURNING id INTO v_order_item_id;

    FOR v_mod_elem IN SELECT * FROM jsonb_array_elements(v_linea->'modificadores') LOOP
      INSERT INTO public.order_item_modificadores (order_item_id, modificador_id, nombre_modificador, cantidad, precio_unitario)
      VALUES (v_order_item_id, (v_mod_elem->>'modificador_id')::bigint, v_mod_elem->>'nombre_modificador',
              (v_mod_elem->>'cantidad')::int, (v_mod_elem->>'precio_unitario')::numeric(12,2));
    END LOOP;
  END LOOP;

  v_propina_final := GREATEST(0, COALESCE(p_propina, v_order.propina, 0));

  UPDATE public.orders
  SET propina = v_propina_final,
      ronda_actual = v_next_ronda,
      nota_general = COALESCE(NULLIF(pg_catalog.btrim(COALESCE(p_nota_general, '')), ''), nota_general)
  WHERE id = p_order_id;

  v_updated := privado.recalcular_orden_financiera(p_order_id);
  v_tickets_generados := privado.encolar_tickets_ronda_v1(p_order_id, v_next_ronda, true);

  RETURN jsonb_build_object(
    'status', 'success',
    'order_id', p_order_id,
    'subtotal', v_updated.subtotal,
    'total', v_updated.total,
    'estado_pago', v_updated.estado_pago,
    'ronda', v_next_ronda,
    'tickets_generados', v_tickets_generados
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.agregar_items_orden_v1(bigint, jsonb, text, numeric, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.agregar_items_orden_v1(bigint, jsonb, text, numeric, text) TO authenticated, service_role;

-- --------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.ajustar_cantidad_item_orden_v1(
  p_order_id bigint,
  p_item_id bigint,
  p_nueva_cantidad integer,
  p_motivo text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_order public.orders%ROWTYPE;
  v_item public.order_items%ROWTYPE;
  v_es_supervisor boolean;
  v_items_sum_actual numeric(12,2);
  v_nuevo_subtotal numeric(12,2);
  v_nuevo_neto numeric(12,2);
  v_nuevo_total numeric(12,2);
  v_clean_motivo text;
BEGIN
  IF v_uid IS NULL
     OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente', 'cajero', 'mesero'])) THEN
    RAISE EXCEPTION 'Permisos de personal POS requeridos para ajustar líneas de la orden.'
      USING ERRCODE = '42501';
  END IF;

  IF p_nueva_cantidad IS NULL OR p_nueva_cantidad < 0 OR p_nueva_cantidad > 100 THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'INVALID_QUANTITY', 'message', 'Cantidad fuera de rango.');
  END IF;

  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_NOT_FOUND', 'message', 'Orden no encontrada.');
  END IF;

  IF v_order.estado_pedido = 'cancelado' THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_CANCELLED', 'message', 'No se pueden ajustar productos de una orden cancelada.');
  END IF;

  v_es_supervisor := (SELECT privado.tiene_rol(ARRAY['admin', 'gerente']));

  IF NOT v_es_supervisor THEN
    IF v_order.estado_pago IN ('parcial', 'pagado', 'reembolsado') THEN
      RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_ALREADY_PAID', 'message', 'No puedes ajustar platillos de una orden con cobros registrados sin autorización de gerencia.');
    END IF;

    IF v_order.estado_pedido = 'entregado' THEN
      RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_ALREADY_DELIVERED', 'message', 'No puedes ajustar platillos de una orden ya entregada sin autorización de gerencia.');
    END IF;
  END IF;

  SELECT * INTO v_item FROM public.order_items WHERE id = p_item_id AND order_id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ITEM_NOT_FOUND', 'message', 'Línea no encontrada en la orden.');
  END IF;

  IF COALESCE(v_item.estado, 'activo') = 'cancelado' THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ITEM_ALREADY_CANCELLED', 'message', 'No se puede modificar una línea que ya fue cancelada.');
  END IF;

  SELECT COALESCE(SUM(oi.total), 0)::numeric(12,2) INTO v_items_sum_actual
  FROM public.order_items oi
  WHERE oi.order_id = p_order_id
    AND COALESCE(oi.estado, 'activo') <> 'cancelado';

  v_nuevo_subtotal := GREATEST(
    0::numeric(12,2),
    v_items_sum_actual - v_item.total + (CASE WHEN p_nueva_cantidad = 0 THEN 0 ELSE p_nueva_cantidad * v_item.precio_unitario END)
  );
  v_nuevo_neto := GREATEST(
    0::numeric(12,2),
    v_nuevo_subtotal - LEAST(v_nuevo_subtotal, COALESCE(v_order.total_descuentos, 0))
    + COALESCE(v_order.costo_envio, 0) + COALESCE(v_order.cargo_servicio, 0) + COALESCE(v_order.total_impuestos, 0)
  );

  IF COALESCE(v_order.total_pagado, 0) > 0 AND v_nuevo_neto < v_order.total_pagado THEN
    RETURN jsonb_build_object(
      'status', 'error',
      'error_code', 'AMOUNT_BELOW_PAID',
      'message', format('El nuevo neto ($%s) quedaría por debajo de lo ya cobrado ($%s). Anula primero el pago excedente.', v_nuevo_neto, v_order.total_pagado)
    );
  END IF;

  v_clean_motivo := NULLIF(pg_catalog.left(pg_catalog.btrim(COALESCE(p_motivo, '')), 250), '');
  PERFORM pg_catalog.set_config('app.item_reason', COALESCE(v_clean_motivo, ''), true);

  IF p_nueva_cantidad = 0 THEN
    UPDATE public.order_items
    SET estado = 'cancelado',
        estado_cocina = 'cancelado',
        cancelado_en = now(),
        cancelado_por = v_uid,
        motivo_cancelacion = COALESCE(v_clean_motivo, motivo_cancelacion, 'Línea cancelada en POS')
    WHERE id = p_item_id;

    PERFORM privado.archivar_tickets_ronda_sin_items_v1(p_order_id, v_item.ronda);
  ELSE
    UPDATE public.order_items
    SET cantidad = p_nueva_cantidad,
        total = p_nueva_cantidad * v_item.precio_unitario
    WHERE id = p_item_id;
  END IF;

  PERFORM pg_catalog.set_config('app.item_reason', '', true);

  SELECT o.total INTO v_nuevo_total FROM public.orders o WHERE o.id = p_order_id;
  RETURN jsonb_build_object('status', 'success', 'new_quantity', p_nueva_cantidad, 'new_order_total', v_nuevo_total);
END;
$function$;

REVOKE ALL ON FUNCTION public.ajustar_cantidad_item_orden_v1(bigint, bigint, integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ajustar_cantidad_item_orden_v1(bigint, bigint, integer, text) TO authenticated, service_role;

-- --------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.cancelar_orden_auditada_v1(
  p_order_id bigint,
  p_motivo text,
  p_reembolsar_efectivo boolean DEFAULT false,
  p_supervisor_id uuid DEFAULT NULL::uuid,
  p_pin text DEFAULT NULL::text,
  p_turno_caja_id bigint DEFAULT NULL::bigint
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_rol text;
  v_motivo text;
  v_order public.orders%ROWTYPE;
  v_auth jsonb;
  v_sup_id uuid := NULL;
  v_has_paid boolean := false;
  v_pago record;
  v_needs_open_shift boolean := false;
  v_shift_res jsonb;
  v_open_turno_id bigint := NULL;
  v_cash_refund_total numeric(12,2) := 0;
  v_legacy_refund_amt numeric(12,2) := 0;
  v_nuevo_estado_pago text;
BEGIN
  IF v_uid IS NULL OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente', 'cajero', 'mesero'])) THEN
    RAISE EXCEPTION 'Permisos de personal POS requeridos para cancelar órdenes.'
      USING ERRCODE = '42501';
  END IF;

  v_rol := privado.rol_actual_activo();

  IF p_order_id IS NULL THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_NOT_FOUND', 'message', 'Orden inválida.');
  END IF;

  v_motivo := NULLIF(pg_catalog.left(pg_catalog.btrim(COALESCE(p_motivo, '')), 250), '');
  IF v_motivo IS NULL OR pg_catalog.char_length(v_motivo) < 5 THEN
    RETURN jsonb_build_object(
      'status', 'validation_error',
      'error_code', 'CANCELLATION_REASON_REQUIRED',
      'message', 'Debes indicar un motivo de cancelación de al menos 5 caracteres.'
    );
  END IF;

  SELECT * INTO v_order FROM public.orders o WHERE o.id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_NOT_FOUND', 'message', 'Orden no encontrada.');
  END IF;

  IF v_order.estado_pedido = 'cancelado' THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_ALREADY_CANCELLED', 'message', 'La orden ya fue cancelada previamente.');
  END IF;

  v_has_paid := (v_order.estado_pago IN ('parcial', 'pagado') OR COALESCE(v_order.total_pagado, 0) > 0);

  IF v_has_paid OR v_order.estado_pedido = 'entregado' THEN
    v_auth := privado.verificar_autorizacion_supervisor(p_supervisor_id, p_pin, 'cancelar_orden');
    IF NOT COALESCE((v_auth->>'ok')::boolean, false) THEN
      RETURN jsonb_build_object('status', 'error', 'error_code', v_auth->>'error_code', 'message', v_auth->>'message');
    END IF;
    v_sup_id := NULLIF(v_auth->>'supervisor_id', '')::uuid;
  END IF;

  IF v_has_paid THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.pagos_pedido pp
      JOIN public.metodos_pago mp ON mp.id = pp.metodo_pago_id
      LEFT JOIN public.cuentas_financieras cf ON cf.id = mp.cuenta_financiera_id
      WHERE pp.order_id = p_order_id
        AND pp.estado = 'aprobado'
        AND pp.tipo_transaccion = 'cobro'
        AND (p_reembolsar_efectivo = true OR cf.tipo_cuenta = 'efectivo' OR pg_catalog.lower(mp.nombre) LIKE '%efectivo%')
    ) INTO v_needs_open_shift;

    IF NOT v_needs_open_shift AND p_reembolsar_efectivo = true THEN
      v_needs_open_shift := true;
    END IF;

    IF v_needs_open_shift THEN
      v_shift_res := privado.resolver_turno_caja_abierto(p_turno_caja_id);
      IF NOT COALESCE((v_shift_res->>'ok')::boolean, false) THEN
        RETURN jsonb_build_object(
          'status', 'error',
          'error_code', v_shift_res->>'error_code',
          'message', 'Se requiere un turno de caja abierto para registrar el reembolso en efectivo.'
        );
      END IF;
      v_open_turno_id := (v_shift_res->>'turno_caja_id')::bigint;
    END IF;

    IF EXISTS (
      SELECT 1 FROM public.pagos_pedido pp
      WHERE pp.order_id = p_order_id AND pp.estado = 'aprobado' AND pp.tipo_transaccion = 'cobro'
    ) THEN
      FOR v_pago IN
        SELECT pp.*, mp.nombre AS mp_nombre, cf.tipo_cuenta AS cf_tipo
        FROM public.pagos_pedido pp
        JOIN public.metodos_pago mp ON mp.id = pp.metodo_pago_id
        LEFT JOIN public.cuentas_financieras cf ON cf.id = mp.cuenta_financiera_id
        WHERE pp.order_id = p_order_id
          AND pp.estado = 'aprobado'
          AND pp.tipo_transaccion = 'cobro'
      LOOP
        INSERT INTO public.pagos_pedido (
          sucursal_id, order_id, turno_caja_id, metodo_pago_id, registrado_por,
          tipo_transaccion, numero_comensal, monto, propina, referencia_externa, estado, motivo_anulacion
        )
        VALUES (
          v_pago.sucursal_id,
          p_order_id,
          v_open_turno_id,
          CASE WHEN p_reembolsar_efectivo THEN COALESCE((SELECT mp2.id FROM public.metodos_pago mp2 WHERE pg_catalog.lower(mp2.nombre) LIKE '%efectivo%' ORDER BY mp2.id LIMIT 1), v_pago.metodo_pago_id) ELSE v_pago.metodo_pago_id END,
          v_uid,
          'reembolso',
          v_pago.numero_comensal,
          v_pago.monto,
          v_pago.propina,
          'Reembolso por cancelación de orden #' || COALESCE(v_order.numero_orden, p_order_id),
          'aprobado',
          v_motivo
        );

        IF p_reembolsar_efectivo OR v_pago.cf_tipo = 'efectivo' OR pg_catalog.lower(v_pago.mp_nombre) LIKE '%efectivo%' THEN
          v_cash_refund_total := v_cash_refund_total + v_pago.monto;
        END IF;
      END LOOP;
    ELSE
      v_legacy_refund_amt := GREATEST(0::numeric(12,2), COALESCE(v_order.total_pagado, GREATEST(0, v_order.total - COALESCE(v_order.propina, 0))));
      IF v_legacy_refund_amt > 0 THEN
        INSERT INTO public.pagos_pedido (
          sucursal_id, order_id, turno_caja_id, metodo_pago_id, registrado_por,
          tipo_transaccion, monto, propina, referencia_externa, estado, motivo_anulacion
        )
        VALUES (
          v_order.sucursal_id,
          p_order_id,
          v_open_turno_id,
          CASE WHEN p_reembolsar_efectivo THEN COALESCE((SELECT mp2.id FROM public.metodos_pago mp2 WHERE pg_catalog.lower(mp2.nombre) LIKE '%efectivo%' ORDER BY mp2.id LIMIT 1), v_order.metodo_pago_id) ELSE v_order.metodo_pago_id END,
          v_uid,
          'reembolso',
          v_legacy_refund_amt,
          COALESCE(v_order.propina, 0),
          'Reembolso orden histórica #' || COALESCE(v_order.numero_orden, p_order_id),
          'aprobado',
          v_motivo
        );

        IF p_reembolsar_efectivo THEN
          v_cash_refund_total := v_cash_refund_total + v_legacy_refund_amt;
        END IF;
      END IF;
    END IF;

    IF v_cash_refund_total > 0 AND v_open_turno_id IS NOT NULL THEN
      PERFORM pg_catalog.set_config('app.allow_financial_mutation', 'on', true);
      BEGIN
        UPDATE public.turnos_caja
        SET total_reembolsos_efectivo = total_reembolsos_efectivo + v_cash_refund_total,
            efectivo_esperado = efectivo_esperado - v_cash_refund_total
        WHERE id = v_open_turno_id;
      EXCEPTION WHEN OTHERS THEN
        PERFORM pg_catalog.set_config('app.allow_financial_mutation', '', true);
        RAISE;
      END;
      PERFORM pg_catalog.set_config('app.allow_financial_mutation', '', true);
    END IF;

    v_nuevo_estado_pago := CASE
      WHEN COALESCE(v_order.total_pagado, 0) > 0 OR COALESCE(v_order.total, 0) > 0 THEN 'reembolsado'
      ELSE 'pendiente'
    END;
  ELSE
    v_nuevo_estado_pago := v_order.estado_pago;
  END IF;

  UPDATE public.orders
  SET estado_pedido = 'cancelado',
      estado_pago = v_nuevo_estado_pago,
      total_pagado = CASE WHEN v_nuevo_estado_pago = 'reembolsado' THEN 0 ELSE total_pagado END,
      fecha_cierre = COALESCE(v_order.fecha_cierre, now()),
      motivo_cancelacion = v_motivo,
      cancelado_por = v_uid,
      aprobado_cancelacion_por = v_sup_id,
      cancelado_en = now()
  WHERE id = p_order_id;

  -- Sincronizar KDS, tickets pendientes y ocupación atómica de mesa
  UPDATE public.order_items
  SET estado_cocina = 'cancelado',
      cancelado_en = now(),
      cancelado_por = v_uid,
      motivo_cancelacion = v_motivo
  WHERE order_id = p_order_id
    AND estado_cocina <> 'cancelado';

  PERFORM privado.archivar_tickets_ronda_sin_items_v1(p_order_id, NULL);
  PERFORM privado.sincronizar_estado_mesa_orden(v_order.mesa_id);

  INSERT INTO public.registros_auditoria (
    tabla, registro_id, accion, actor_usuario_id, rol_actor, motivo, datos_anteriores, datos_nuevos
  )
  VALUES (
    'orders',
    p_order_id::text,
    'UPDATE',
    v_uid,
    v_rol,
    v_motivo,
    jsonb_build_object('estado_pedido', v_order.estado_pedido, 'estado_pago', v_order.estado_pago, 'total_pagado', v_order.total_pagado),
    jsonb_build_object(
      'estado_pedido', 'cancelado',
      'estado_pago', v_nuevo_estado_pago,
      'aprobado_cancelacion_por', v_sup_id,
      'reembolso_efectivo', v_cash_refund_total
    )
  );

  RETURN jsonb_build_object(
    'status', 'success',
    'order_id', p_order_id,
    'estado_pedido', 'cancelado',
    'estado_pago', v_nuevo_estado_pago,
    'aprobado_cancelacion_por', v_sup_id,
    'reembolso_efectivo', v_cash_refund_total
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.cancelar_orden_auditada_v1(bigint, text, boolean, uuid, text, bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancelar_orden_auditada_v1(bigint, text, boolean, uuid, text, bigint) TO authenticated, service_role;

-- --------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.cancelar_orden_v1(
  p_order_id bigint,
  p_motivo_cancelacion text DEFAULT NULL::text,
  p_nota_general text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_order public.orders%ROWTYPE;
  v_es_supervisor boolean;
  v_motivo text;
  v_nota text;
  v_nuevo_estado_pago text;
BEGIN
  IF v_uid IS NULL
     OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente', 'cajero', 'mesero'])) THEN
    RAISE EXCEPTION 'Permisos de personal POS requeridos para cancelar órdenes.'
      USING ERRCODE = '42501';
  END IF;

  IF p_order_id IS NULL THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_NOT_FOUND', 'message', 'Orden inválida.');
  END IF;

  v_motivo := NULLIF(pg_catalog.left(pg_catalog.btrim(COALESCE(p_motivo_cancelacion, '')), 250), '');
  IF v_motivo IS NULL THEN
    RETURN jsonb_build_object(
      'status', 'validation_error',
      'error_code', 'CANCELLATION_REASON_REQUIRED',
      'message', 'Debes indicar el motivo de la cancelación.'
    );
  END IF;
  v_nota := NULLIF(pg_catalog.btrim(COALESCE(p_nota_general, '')), '');

  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_NOT_FOUND', 'message', 'Orden no encontrada.');
  END IF;

  IF v_order.estado_pedido = 'cancelado' THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_ALREADY_CANCELLED', 'message', 'La orden ya fue cancelada previamente.');
  END IF;

  v_es_supervisor := (SELECT privado.tiene_rol(ARRAY['admin', 'gerente']));

  IF NOT v_es_supervisor THEN
    IF v_order.estado_pago IN ('pagado', 'parcial') OR COALESCE(v_order.total_pagado, 0) > 0 THEN
      RETURN jsonb_build_object(
        'status', 'error',
        'error_code', 'ORDER_ALREADY_PAID',
        'message', 'La orden ya tiene cobros registrados; usa autorización de supervisor.'
      );
    END IF;

    IF v_order.estado_pedido = 'entregado' THEN
      RETURN jsonb_build_object(
        'status', 'error',
        'error_code', 'ORDER_ALREADY_DELIVERED',
        'message', 'La orden ya fue entregada; solo gerencia o administración pueden cancelarla.'
      );
    END IF;
  END IF;

  IF v_es_supervisor AND (v_order.estado_pago IN ('pagado', 'parcial') OR v_order.estado_pedido = 'entregado') THEN
    IF v_nota IS NOT NULL THEN
      UPDATE public.orders SET nota_general = v_nota WHERE id = p_order_id;
    END IF;
    RETURN public.cancelar_orden_auditada_v1(p_order_id, v_motivo, false, v_uid, NULL, NULL);
  END IF;

  v_nuevo_estado_pago := CASE
    WHEN v_order.estado_pago IN ('pagado', 'parcial') AND COALESCE(v_order.total, 0) > 0 THEN 'reembolsado'
    WHEN v_order.estado_pago IN ('pagado', 'parcial') THEN 'pendiente'
    ELSE v_order.estado_pago
  END;

  UPDATE public.orders
  SET estado_pedido = 'cancelado',
      estado_pago = v_nuevo_estado_pago,
      fecha_cierre = COALESCE(v_order.fecha_cierre, now()),
      motivo_cancelacion = v_motivo,
      nota_general = COALESCE(v_nota, v_order.nota_general),
      cancelado_por = v_uid,
      cancelado_en = now()
  WHERE id = p_order_id;

  -- Sincronizar KDS, tickets pendientes y ocupación atómica de mesa
  UPDATE public.order_items
  SET estado_cocina = 'cancelado',
      cancelado_en = now(),
      cancelado_por = v_uid,
      motivo_cancelacion = v_motivo
  WHERE order_id = p_order_id
    AND estado_cocina <> 'cancelado';

  PERFORM privado.archivar_tickets_ronda_sin_items_v1(p_order_id, NULL);
  PERFORM privado.sincronizar_estado_mesa_orden(v_order.mesa_id);

  RETURN jsonb_build_object(
    'status', 'success',
    'order_id', p_order_id,
    'estado_pedido', 'cancelado',
    'estado_pago', v_nuevo_estado_pago
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.cancelar_orden_v1(bigint, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancelar_orden_v1(bigint, text, text) TO authenticated, service_role;

COMMIT;
