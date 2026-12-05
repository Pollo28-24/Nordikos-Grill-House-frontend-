-- ======================================================================================
-- ROLLBACK: supabase/rollbacks/rollback_f1n_sec02_rpcs_estado_pago_y_cancelacion.sql
-- DESCRIPTION: Revierte F1-M-A eliminando las 6 RPCs nuevas y restaurando in-place
--              las 5 RPCs existentes a su definición de F0-M6.
-- ======================================================================================

BEGIN;

DROP FUNCTION IF EXISTS public.actualizar_estado_pago_orden_v1(bigint, text, bigint, numeric);
DROP FUNCTION IF EXISTS public.actualizar_estado_pago_masivo_v1(bigint[], text);
DROP FUNCTION IF EXISTS public.actualizar_estado_pedido_v1(bigint, text);
DROP FUNCTION IF EXISTS public.actualizar_estado_pedido_masivo_v1(bigint[], text);
DROP FUNCTION IF EXISTS public.cancelar_orden_v1(bigint, text, text);
DROP FUNCTION IF EXISTS public.rechazar_solicitud_pedido_v1(bigint, text);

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
  RETURN public.orders_create_v1(
    p_cliente_id, p_metodo_pago_id, p_tipo_servicio_id, p_turno_id, p_propina, p_items, p_client_request_id,
    NULL::text, NULL::text, NULL::text, NULL::text
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.accept_order_request(
  p_request_id bigint,
  p_metodo_pago_id bigint,
  p_turno_id bigint DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_req record;
  v_order_id bigint;
  v_numero_orden int;
  v_item record;
  v_new_item_id bigint;
  v_mod record;
  v_final_metodo_pago_id bigint;
BEGIN
  IF (SELECT auth.uid()) IS NULL OR NOT (SELECT privado.es_staff_activo()) THEN
    RAISE EXCEPTION 'Permisos de personal activo requeridos para aceptar solicitudes de pedido.'
      USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_req
  FROM public.order_requests
  WHERE id = p_request_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'REQUEST_NOT_FOUND', 'message', 'Solicitud no encontrada con ID: ' || p_request_id);
  END IF;

  IF v_req.estado <> 'pending' THEN
    RETURN jsonb_build_object(
      'status', 'error',
      'error_code', 'REQUEST_NOT_PENDING',
      'message', 'La solicitud ya fue procesada o cancelada previamente (estado actual: ' || v_req.estado || ')'
    );
  END IF;

  v_final_metodo_pago_id := COALESCE(p_metodo_pago_id, v_req.metodo_pago_id);
  IF v_final_metodo_pago_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.metodos_pago mp WHERE mp.id = v_final_metodo_pago_id
  ) THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'PAYMENT_METHOD_INVALID', 'message', 'Método de pago inválido o faltante.');
  END IF;

  INSERT INTO public.orders (
    cliente_id, fecha_creacion, total, propina, estado_pedido, estado_pago,
    metodo_pago_id, tipo_servicio_id, turno_id, nota_general, numero_mesa,
    direccion_entrega, referencias, latitude, longitude, accuracy, client_request_id
  )
  VALUES (
    v_req.cliente_id, now(), v_req.total, 0, 'confirmado', 'pendiente',
    v_final_metodo_pago_id, v_req.tipo_servicio_id, p_turno_id, v_req.nota_general, v_req.numero_mesa,
    v_req.direccion_entrega, v_req.referencias, v_req.latitude, v_req.longitude, v_req.accuracy, v_req.request_code
  )
  RETURNING id, numero_orden INTO v_order_id, v_numero_orden;

  FOR v_item IN
    SELECT * FROM public.order_request_items WHERE request_id = p_request_id ORDER BY id ASC
  LOOP
    INSERT INTO public.order_items (
      order_id, producto_id, variante_id, nombre_producto, cantidad, precio_unitario, total, nota, estado
    )
    VALUES (
      v_order_id, v_item.producto_id, v_item.variante_id, v_item.nombre_producto,
      v_item.cantidad, v_item.precio_unitario, v_item.total, v_item.nota, 'activo'
    )
    RETURNING id INTO v_new_item_id;

    FOR v_mod IN
      SELECT * FROM public.order_request_item_modificadores WHERE request_item_id = v_item.id ORDER BY id ASC
    LOOP
      INSERT INTO public.order_item_modificadores (
        order_item_id, modificador_id, nombre_modificador, cantidad, precio_unitario
      )
      VALUES (
        v_new_item_id, v_mod.modificador_id, v_mod.nombre_modificador, v_mod.cantidad, v_mod.precio_unitario
      );
    END LOOP;
  END LOOP;

  INSERT INTO public.tickets (order_id, tipo, impreso)
  VALUES (v_order_id, CASE WHEN v_req.tipo_servicio_id = 1 THEN 'ticket_cocina' ELSE 'ticket_llevar' END, false);

  UPDATE public.order_requests
  SET estado = 'accepted', accepted_at = now()
  WHERE id = p_request_id;

  RETURN jsonb_build_object(
    'status', 'success',
    'order_id', v_order_id,
    'numero_orden', v_numero_orden,
    'request_code', v_req.request_code
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.agregar_items_orden_v1(
  p_order_id bigint,
  p_items jsonb,
  p_nota_general text DEFAULT NULL,
  p_propina numeric DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_order public.orders%ROWTYPE;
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
  v_nuevo_subtotal numeric(12,2);
  v_propina_final numeric(12,2);
BEGIN
  IF (SELECT auth.uid()) IS NULL OR NOT (SELECT privado.es_staff_activo()) THEN
    RAISE EXCEPTION 'Permisos de personal activo requeridos.' USING ERRCODE = '42501';
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'EMPTY_ITEMS', 'message', 'Debes incluir al menos un producto.');
  END IF;

  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_NOT_FOUND', 'message', 'Orden no encontrada.');
  END IF;

  IF v_order.estado_pedido = 'cancelado' THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_CANCELLED', 'message', 'No se pueden agregar productos a una orden cancelada.');
  END IF;

  IF v_order.estado_pago = 'pagado' AND NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente'])) THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_ALREADY_PAID', 'message', 'La orden ya está cobrada; solicita apoyo de gerencia.');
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
      WHERE pv.id = v_variante_id AND pv.disponible = true AND p.disponible = true;
    ELSIF COALESCE(v_item->>'producto_id', v_item->>'product_id', '') ~ '^[0-9]+$' THEN
      v_producto_id := COALESCE(v_item->>'producto_id', v_item->>'product_id')::bigint;
      SELECT GREATEST(0::numeric, p.precio - COALESCE(p.descuento, 0::numeric)), p.nombre
      INTO v_precio, v_default_nombre
      FROM public.productos p
      WHERE p.id = v_producto_id AND p.price_type = 'simple' AND p.disponible = true;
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
      'producto_id', v_producto_id, 'variante_id', v_variante_id,
      'nombre_producto', COALESCE(NULLIF(pg_catalog.btrim(COALESCE(v_item->>'nombre_producto', '')), ''), v_default_nombre),
      'cantidad', v_cantidad, 'precio_unitario', v_unit_price, 'total', v_line_total,
      'nota', NULLIF(pg_catalog.btrim(COALESCE(v_item->>'nota', '')), ''),
      'modificadores', v_val_mods->'mods_resueltos'
    ));
  END LOOP;

  FOR v_linea IN SELECT * FROM jsonb_array_elements(v_lineas) LOOP
    INSERT INTO public.order_items (order_id, producto_id, variante_id, nombre_producto, cantidad, precio_unitario, total, nota, estado)
    VALUES (p_order_id, (v_linea->>'producto_id')::bigint, NULLIF(v_linea->>'variante_id','')::bigint,
            v_linea->>'nombre_producto', (v_linea->>'cantidad')::int, (v_linea->>'precio_unitario')::numeric(12,2),
            (v_linea->>'total')::numeric(12,2), v_linea->>'nota', 'activo')
    RETURNING id INTO v_order_item_id;

    FOR v_mod_elem IN SELECT * FROM jsonb_array_elements(v_linea->'modificadores') LOOP
      INSERT INTO public.order_item_modificadores (order_item_id, modificador_id, nombre_modificador, cantidad, precio_unitario)
      VALUES (v_order_item_id, (v_mod_elem->>'modificador_id')::bigint, v_mod_elem->>'nombre_modificador',
              (v_mod_elem->>'cantidad')::int, (v_mod_elem->>'precio_unitario')::numeric(12,2));
    END LOOP;
  END LOOP;

  SELECT COALESCE(SUM(oi.total), 0) INTO v_nuevo_subtotal
  FROM public.order_items oi
  WHERE oi.order_id = p_order_id AND COALESCE(oi.estado, 'activo') <> 'cancelado';

  v_propina_final := GREATEST(0, COALESCE(p_propina, v_order.propina, 0));

  UPDATE public.orders
  SET propina = v_propina_final,
      nota_general = COALESCE(NULLIF(pg_catalog.btrim(COALESCE(p_nota_general, '')), ''), nota_general),
      total = v_nuevo_subtotal + v_propina_final
  WHERE id = p_order_id;

  RETURN jsonb_build_object('status', 'success', 'order_id', p_order_id, 'total', v_nuevo_subtotal + v_propina_final);
END;
$function$;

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

CREATE OR REPLACE FUNCTION public.cancelar_item_orden_v1(
  p_order_id bigint,
  p_item_id bigint,
  p_motivo text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  RETURN public.ajustar_cantidad_item_orden_v1(p_order_id, p_item_id, 0, p_motivo);
END;
$function$;

COMMIT;
