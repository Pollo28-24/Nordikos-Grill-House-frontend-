-- ======================================================================================
-- MIGRACIÓN: F0-M6 — Cierre de Validaciones en RPCs Atómicas y Concurrencia Idempotente
-- DESCRIPCIÓN:
--   1. privado.validar_modificadores_item: agrupa por modificador_id sumando cantidades
--      antes de validar contra cantidad_maxima (rechaza duplicados que superen el límite
--      con MODIFIER_MAX_EXCEEDED y consolida duplicados válidos).
--   2. public.orders_create_v1 (11 args): toma pg_advisory_xact_lock sobre
--      hashtext('orders_req:' || p_client_request_id) previo al SELECT de idempotencia
--      cuando p_client_request_id no es vacío, evitando colisiones 23505 en concurrencia.
--   3. public.ajustar_cantidad_item_orden_v1: rechaza órdenes en estado 'cancelado'
--      (ORDER_CANCELLED), rechaza líneas ya en estado 'cancelado' (ITEM_ALREADY_CANCELLED)
--      y limpia app.item_reason explícitamente con COALESCE(..., '') en cada invocación.
-- ======================================================================================

BEGIN;

-- 1. Validador centralizado de modificadores: acumulación por modificador_id antes de validar máximos
CREATE OR REPLACE FUNCTION privado.validar_modificadores_item(
  p_producto_id bigint,
  p_modificadores jsonb,
  p_exigir_visibles boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  c_max_mods_per_item constant int := 15;
  c_max_mod_qty constant int := 10;
  v_mod jsonb;
  v_mod_id bigint;
  v_mod_nombre text;
  v_mod_cat_id bigint;
  v_mod_qty int;
  v_mod_price numeric(12,2);
  v_mod_max_allowed int;
  v_mods_total numeric(12,2) := 0;
  v_resueltos jsonb := '[]'::jsonb;
  v_mod_agg record;
  v_rule record;
BEGIN
  IF p_modificadores IS NOT NULL AND jsonb_typeof(p_modificadores) <> 'null' THEN
    IF jsonb_typeof(p_modificadores) <> 'array' THEN
      RETURN jsonb_build_object('ok', false, 'error_code', 'INVALID_MODIFIERS_FORMAT', 'message', 'Formato de modificadores inválido.');
    END IF;

    IF jsonb_array_length(p_modificadores) > c_max_mods_per_item THEN
      RETURN jsonb_build_object('ok', false, 'error_code', 'MAX_MODIFIERS_EXCEEDED', 'message', 'Se excedió el límite de modificadores por producto.');
    END IF;

    FOR v_mod IN SELECT * FROM jsonb_array_elements(p_modificadores) LOOP
      IF jsonb_typeof(v_mod) <> 'object' THEN
        RETURN jsonb_build_object('ok', false, 'error_code', 'INVALID_MODIFIERS_FORMAT', 'message', 'Elemento de modificador inválido.');
      END IF;

      IF (v_mod->>'cantidad') IS NOT NULL AND (v_mod->>'cantidad') !~ '^[0-9]+$' THEN
        RETURN jsonb_build_object('ok', false, 'error_code', 'INVALID_MODIFIER_QUANTITY', 'message', 'Cantidad de modificador inválida.');
      END IF;

      v_mod_qty := COALESCE((v_mod->>'cantidad')::int, 1);
      IF v_mod_qty < 1 OR v_mod_qty > c_max_mod_qty THEN
        RETURN jsonb_build_object('ok', false, 'error_code', 'INVALID_MODIFIER_QUANTITY', 'message', 'Cantidad de modificador fuera de rango.');
      END IF;

      v_mod_id := NULL;
      IF COALESCE(v_mod->>'modificador_id', v_mod->>'id') ~ '^[0-9]+$' THEN
        SELECT md.id,
               md.nombre,
               md.categoria_id,
               GREATEST(0::numeric, md.precio - COALESCE(md.descuento, 0::numeric)),
               LEAST(c_max_mod_qty, COALESCE(pm.cantidad_maxima, md.cantidad_maxima, c_max_mod_qty))
        INTO v_mod_id, v_mod_nombre, v_mod_cat_id, v_mod_price, v_mod_max_allowed
        FROM public.modificadores md
        JOIN public.producto_modificadores pm
          ON pm.modificador_id = md.id AND pm.producto_id = p_producto_id
        WHERE md.id = COALESCE(v_mod->>'modificador_id', v_mod->>'id')::bigint
          AND md.disponible = true
          AND (NOT p_exigir_visibles OR md.visible = true);
      ELSIF NULLIF(pg_catalog.btrim(COALESCE(v_mod->>'nombre_modificador', v_mod->>'nombre', '')), '') IS NOT NULL THEN
        SELECT md.id,
               md.nombre,
               md.categoria_id,
               GREATEST(0::numeric, md.precio - COALESCE(md.descuento, 0::numeric)),
               LEAST(c_max_mod_qty, COALESCE(pm.cantidad_maxima, md.cantidad_maxima, c_max_mod_qty))
        INTO v_mod_id, v_mod_nombre, v_mod_cat_id, v_mod_price, v_mod_max_allowed
        FROM public.modificadores md
        JOIN public.producto_modificadores pm
          ON pm.modificador_id = md.id AND pm.producto_id = p_producto_id
        WHERE pg_catalog.lower(md.nombre) = pg_catalog.lower(pg_catalog.btrim(COALESCE(v_mod->>'nombre_modificador', v_mod->>'nombre')))
          AND md.disponible = true
          AND (NOT p_exigir_visibles OR md.visible = true)
        ORDER BY md.id ASC
        LIMIT 1;
      END IF;

      IF v_mod_id IS NULL THEN
        RETURN jsonb_build_object('ok', false, 'error_code', 'MODIFIER_NOT_AVAILABLE', 'message', 'Modificador no disponible o no asignado a este producto.');
      END IF;

      IF v_mod_qty > v_mod_max_allowed THEN
        RETURN jsonb_build_object('ok', false, 'error_code', 'MODIFIER_MAX_EXCEEDED', 'message', 'Cantidad de modificador supera el máximo permitido.');
      END IF;

      v_mods_total := v_mods_total + (v_mod_qty * v_mod_price);
      v_resueltos := v_resueltos || jsonb_build_array(
        jsonb_build_object(
          'modificador_id', v_mod_id,
          'categoria_id', v_mod_cat_id,
          'nombre_modificador', v_mod_nombre,
          'cantidad', v_mod_qty,
          'precio_unitario', v_mod_price,
          'max_allowed', v_mod_max_allowed
        )
      );
    END LOOP;

    -- Agrupar por modificador_id (sumando cantidades) antes de comparar contra cantidad_maxima
    IF jsonb_array_length(v_resueltos) > 0 THEN
      FOR v_mod_agg IN
        SELECT (elem->>'modificador_id')::bigint AS modificador_id,
               SUM((elem->>'cantidad')::int)::int AS total_qty,
               MIN((elem->>'max_allowed')::int)::int AS max_allowed
        FROM jsonb_array_elements(v_resueltos) elem
        GROUP BY 1
      LOOP
        IF v_mod_agg.total_qty > v_mod_agg.max_allowed THEN
          RETURN jsonb_build_object(
            'ok', false,
            'error_code', 'MODIFIER_MAX_EXCEEDED',
            'message', 'Cantidad de modificador supera el máximo permitido.'
          );
        END IF;
      END LOOP;

      SELECT COALESCE(
        jsonb_agg(
          jsonb_build_object(
            'modificador_id', modificador_id,
            'categoria_id', categoria_id,
            'nombre_modificador', nombre_modificador,
            'cantidad', total_qty,
            'precio_unitario', precio_unitario
          )
          ORDER BY min_ord
        ),
        '[]'::jsonb
      )
      INTO v_resueltos
      FROM (
        SELECT (elem->>'modificador_id')::bigint AS modificador_id,
               MAX((elem->>'categoria_id')::bigint) AS categoria_id,
               MIN(elem->>'nombre_modificador') AS nombre_modificador,
               SUM((elem->>'cantidad')::int)::int AS total_qty,
               MAX((elem->>'precio_unitario')::numeric(12,2)) AS precio_unitario,
               MIN(ord) AS min_ord
        FROM jsonb_array_elements(v_resueltos) WITH ORDINALITY AS t(elem, ord)
        GROUP BY (elem->>'modificador_id')::bigint
      ) consolidados;
    END IF;
  END IF;

  -- Validar reglas por grupo (modificador_categorias) asociadas a modificadores disponibles del producto
  FOR v_rule IN
    WITH grupos_producto AS (
      SELECT DISTINCT mc.id, mc.nombre, mc.tipo_seleccion, mc.min_selections, mc.max_selections, mc.obligatorio
      FROM public.producto_modificadores pm
      JOIN public.modificadores md ON md.id = pm.modificador_id
      JOIN public.modificador_categorias mc ON mc.id = md.categoria_id
      WHERE pm.producto_id = p_producto_id
        AND md.disponible = true
        AND (NOT p_exigir_visibles OR (md.visible = true AND mc.visible = true))
    ),
    selecciones AS (
      SELECT (elem->>'categoria_id')::bigint AS categoria_id,
             COALESCE(SUM((elem->>'cantidad')::int), 0) AS total_unidades
      FROM jsonb_array_elements(v_resueltos) elem
      WHERE elem->>'categoria_id' IS NOT NULL
      GROUP BY 1
    )
    SELECT gp.*,
           COALESCE(s.total_unidades, 0) AS total_unidades
    FROM grupos_producto gp
    LEFT JOIN selecciones s ON s.categoria_id = gp.id
  LOOP
    IF v_rule.obligatorio AND v_rule.total_unidades < GREATEST(1, v_rule.min_selections) THEN
      RETURN jsonb_build_object(
        'ok', false,
        'error_code', 'MODIFIER_GROUP_REQUIRED',
        'message', format('Debes elegir al menos %s opción(es) en "%s".', GREATEST(1, v_rule.min_selections), v_rule.nombre)
      );
    END IF;

    IF NOT v_rule.obligatorio AND v_rule.total_unidades > 0 AND v_rule.total_unidades < v_rule.min_selections THEN
      RETURN jsonb_build_object(
        'ok', false,
        'error_code', 'MODIFIER_MIN_NOT_MET',
        'message', format('Debes elegir al menos %s opción(es) en "%s".', v_rule.min_selections, v_rule.nombre)
      );
    END IF;

    IF v_rule.tipo_seleccion = 'RADIO' AND v_rule.total_unidades > 1 THEN
      RETURN jsonb_build_object(
        'ok', false,
        'error_code', 'MODIFIER_RADIO_EXCEEDED',
        'message', format('Solo puedes elegir 1 opción en "%s".', v_rule.nombre)
      );
    END IF;

    IF v_rule.total_unidades > v_rule.max_selections THEN
      RETURN jsonb_build_object(
        'ok', false,
        'error_code', 'MODIFIER_MAX_EXCEEDED',
        'message', format('Máximo %s selecciones permitidas en "%s".', v_rule.max_selections, v_rule.nombre)
      );
    END IF;
  END LOOP;

  RETURN jsonb_build_object(
    'ok', true,
    'mods_unit_total', v_mods_total,
    'mods_resueltos', v_resueltos
  );
END;
$function$;

REVOKE ALL ON FUNCTION privado.validar_modificadores_item(bigint, jsonb, boolean) FROM PUBLIC, anon, authenticated;

-- 2. public.orders_create_v1 (11 args): advisory xact lock previo al SELECT de idempotencia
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
  p_referencias text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_order_id bigint;
  v_numero_orden int;
  v_existing_total numeric(12,2);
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
BEGIN
  IF (SELECT auth.uid()) IS NULL OR NOT (SELECT privado.es_staff_activo()) THEN
    RAISE EXCEPTION 'Permisos de personal activo requeridos para crear órdenes en POS.' USING ERRCODE = '42501';
  END IF;

  IF p_client_request_id IS NOT NULL AND pg_catalog.btrim(p_client_request_id) <> '' THEN
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('orders_req:' || p_client_request_id));

    SELECT o.id, o.numero_orden, o.total INTO v_order_id, v_numero_orden, v_existing_total
    FROM public.orders o
    WHERE o.client_request_id = p_client_request_id
    LIMIT 1;

    IF FOUND THEN
      RETURN jsonb_build_object(
        'status', 'success',
        'order_id', v_order_id,
        'numero_orden', v_numero_orden,
        'total', COALESCE(v_existing_total, 0)
      );
    END IF;
  END IF;

  v_propina := COALESCE(p_propina, 0);
  IF v_propina < 0 THEN
    RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_TIP', 'message', 'La propina no puede ser negativa.');
  END IF;

  IF p_metodo_pago_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.metodos_pago mp WHERE mp.id = p_metodo_pago_id) THEN
    RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'PAYMENT_METHOD_INVALID', 'message', 'Método de pago inválido.');
  END IF;

  IF p_tipo_servicio_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.tipos_servicio ts WHERE ts.id = p_tipo_servicio_id) THEN
    RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'SERVICE_TYPE_INVALID', 'message', 'Tipo de servicio inválido.');
  END IF;

  IF p_cliente_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.clientes c WHERE c.id = p_cliente_id) THEN
    RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'CLIENT_NOT_FOUND', 'message', 'El cliente seleccionado no existe.');
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'EMPTY_ORDER', 'message', 'La orden debe contener al menos un producto.');
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    IF jsonb_typeof(v_item) <> 'object' THEN
      RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_ITEM_FORMAT', 'message', 'Formato de producto inválido.');
    END IF;

    IF (v_item->>'cantidad') IS NULL OR (v_item->>'cantidad') !~ '^[0-9]+$' OR (v_item->>'cantidad')::int <= 0 THEN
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
      WHERE pv.id = v_variante_id AND pv.disponible = true AND p.disponible = true;
    ELSIF COALESCE(v_item->>'producto_id', v_item->>'product_id', '') ~ '^[0-9]+$' THEN
      v_producto_id := COALESCE(v_item->>'producto_id', v_item->>'product_id')::bigint;
      SELECT GREATEST(0::numeric, p.precio - COALESCE(p.descuento, 0::numeric)),
             p.nombre
      INTO v_precio, v_default_nombre
      FROM public.productos p
      WHERE p.id = v_producto_id AND p.price_type = 'simple' AND p.disponible = true;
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

    v_mods_unit_total := (v_val_mods->>'mods_unit_total')::numeric(12,2);
    v_unit_price := v_precio + v_mods_unit_total;
    v_line_total := v_cantidad * v_unit_price;
    v_items_total := v_items_total + v_line_total;

    v_lineas_resueltas := v_lineas_resueltas || jsonb_build_array(
      jsonb_build_object(
        'producto_id', v_producto_id,
        'variante_id', v_variante_id,
        'nombre_producto', COALESCE(v_nombre_producto, v_default_nombre),
        'cantidad', v_cantidad,
        'precio_unitario', v_unit_price,
        'total', v_line_total,
        'nota', v_nota,
        'modificadores', v_val_mods->'mods_resueltos'
      )
    );
  END LOOP;

  INSERT INTO public.orders (
    cliente_id, metodo_pago_id, tipo_servicio_id, turno_id, propina, total,
    estado_pedido, estado_pago, client_request_id,
    nota_general, numero_mesa, direccion_entrega, referencias
  )
  VALUES (
    p_cliente_id, p_metodo_pago_id, p_tipo_servicio_id, p_turno_id, v_propina, v_items_total + v_propina,
    'confirmado', 'pendiente', p_client_request_id,
    NULLIF(pg_catalog.btrim(COALESCE(p_nota_general, '')), ''),
    NULLIF(pg_catalog.btrim(COALESCE(p_numero_mesa, '')), ''),
    NULLIF(pg_catalog.btrim(COALESCE(p_direccion_entrega, '')), ''),
    NULLIF(pg_catalog.btrim(COALESCE(p_referencias, '')), '')
  )
  RETURNING id, numero_orden INTO v_order_id, v_numero_orden;

  FOR v_linea IN SELECT * FROM jsonb_array_elements(v_lineas_resueltas) LOOP
    INSERT INTO public.order_items (
      order_id, producto_id, variante_id, nombre_producto, cantidad, precio_unitario, total, nota, estado
    )
    VALUES (
      v_order_id,
      (v_linea->>'producto_id')::bigint,
      NULLIF(v_linea->>'variante_id', '')::bigint,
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

  INSERT INTO public.tickets (order_id, tipo, impreso)
  VALUES (v_order_id, CASE WHEN p_tipo_servicio_id = 1 THEN 'ticket_cocina' ELSE 'ticket_llevar' END, false);

  RETURN jsonb_build_object(
    'status', 'success',
    'order_id', v_order_id,
    'numero_orden', v_numero_orden,
    'total', v_items_total + v_propina
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.orders_create_v1(bigint, bigint, bigint, bigint, numeric, jsonb, text, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.orders_create_v1(bigint, bigint, bigint, bigint, numeric, jsonb, text, text, text, text, text) TO authenticated, service_role;

-- 3. public.ajustar_cantidad_item_orden_v1: guardas sobre orden/ítem cancelado y limpieza de app.item_reason
CREATE OR REPLACE FUNCTION public.ajustar_cantidad_item_orden_v1(
  p_order_id bigint,
  p_item_id bigint,
  p_nueva_cantidad integer,
  p_motivo text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_order public.orders%ROWTYPE;
  v_item public.order_items%ROWTYPE;
  v_nuevo_total numeric(12,2);
BEGIN
  IF (SELECT auth.uid()) IS NULL OR NOT (SELECT privado.es_staff_activo()) THEN
    RAISE EXCEPTION 'Permisos de personal activo requeridos.' USING ERRCODE = '42501';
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

  IF v_order.estado_pago = 'pagado' AND NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente'])) THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_ALREADY_PAID', 'message', 'No puedes ajustar platillos de una orden ya cobrada sin autorización de gerencia.');
  END IF;

  SELECT * INTO v_item FROM public.order_items WHERE id = p_item_id AND order_id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ITEM_NOT_FOUND', 'message', 'Línea no encontrada en la orden.');
  END IF;

  IF COALESCE(v_item.estado, 'activo') = 'cancelado' THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ITEM_ALREADY_CANCELLED', 'message', 'No se puede modificar una línea que ya fue cancelada.');
  END IF;

  PERFORM pg_catalog.set_config(
    'app.item_reason',
    COALESCE(pg_catalog.left(NULLIF(pg_catalog.btrim(COALESCE(p_motivo, '')), ''), 250), ''),
    true
  );

  IF p_nueva_cantidad = 0 THEN
    UPDATE public.order_items SET estado = 'cancelado' WHERE id = p_item_id;
  ELSE
    UPDATE public.order_items
    SET cantidad = p_nueva_cantidad,
        total = p_nueva_cantidad * v_item.precio_unitario
    WHERE id = p_item_id;
  END IF;

  SELECT o.total INTO v_nuevo_total FROM public.orders o WHERE o.id = p_order_id;
  RETURN jsonb_build_object('status', 'success', 'new_quantity', p_nueva_cantidad, 'new_order_total', v_nuevo_total);
END;
$function$;

REVOKE ALL ON FUNCTION public.ajustar_cantidad_item_orden_v1(bigint, bigint, integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ajustar_cantidad_item_orden_v1(bigint, bigint, integer, text) TO authenticated, service_role;

COMMIT;
