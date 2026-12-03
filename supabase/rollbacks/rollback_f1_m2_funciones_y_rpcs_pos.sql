-- ======================================================================================
-- ROLLBACK: supabase/rollbacks/rollback_f1_m2_funciones_y_rpcs_pos.sql
-- DESCRIPTION: Revierte la migración M2 (f1_m2_funciones_y_rpcs_pos) restaurando las 8
--              funciones originales del esquema public y sus permisos previos.
-- ======================================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $function$
begin
  new.updated_at = now();
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_next_order_number()
RETURNS integer
LANGUAGE plpgsql
AS $function$
DECLARE
  current_date_local DATE;
  next_value INTEGER;
BEGIN
  current_date_local := (CURRENT_TIMESTAMP AT TIME ZONE 'America/Mexico_City')::date;
  LOOP
    UPDATE order_daily_counter
    SET last_value = last_value + 1
    WHERE fecha = current_date_local
    RETURNING last_value INTO next_value;

    IF FOUND THEN
      RETURN next_value;
    END IF;

    BEGIN
      INSERT INTO order_daily_counter (fecha, last_value)
      VALUES (current_date_local, 1)
      RETURNING last_value INTO next_value;
      RETURN next_value;
    EXCEPTION WHEN unique_violation THEN
    END;
  END LOOP;
END;
$function$;

CREATE OR REPLACE FUNCTION public.set_numero_orden_diario()
RETURNS trigger
LANGUAGE plpgsql
AS $function$
BEGIN
  NEW.numero_orden := get_next_order_number();
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.confirmar_orden_al_agregar_item()
RETURNS trigger
LANGUAGE plpgsql
AS $function$
BEGIN
  UPDATE orders
  SET estado_pedido = 'confirmado'
  WHERE id = NEW.order_id
    AND estado_pedido = 'pendiente';
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.generate_request_code()
RETURNS trigger
LANGUAGE plpgsql
AS $function$
DECLARE
    v_date_str VARCHAR;
    v_seq_val INTEGER;
    v_code VARCHAR;
BEGIN
    v_date_str := to_char(CURRENT_DATE, 'YYYYMMDD');
    SELECT COALESCE(COUNT(*), 0) + 1 INTO v_seq_val
    FROM public.order_requests
    WHERE created_at::date = CURRENT_DATE;
    v_code := 'REQ-' || v_date_str || '-' || lpad(v_seq_val::text, 3, '0');
    NEW.request_code := v_code;
    RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.orders_create_v1(in_client_request_id text, in_items jsonb)
RETURNS bigint
LANGUAGE plpgsql
AS $function$
DECLARE
  created_order_id bigint;
  item jsonb;
BEGIN
  IF in_client_request_id IS NOT NULL THEN
    SELECT id INTO created_order_id
    FROM public.orders
    WHERE client_request_id = in_client_request_id
    LIMIT 1;
    IF created_order_id IS NOT NULL THEN
      RETURN created_order_id;
    END IF;
  END IF;

  IF in_items IS NULL OR jsonb_array_length(in_items) = 0 THEN
    RAISE EXCEPTION 'order must contain at least one item';
  END IF;

  FOR item IN SELECT * FROM jsonb_array_elements(in_items)
  LOOP
    IF (item ->> 'cantidad') IS NULL OR (item ->> 'cantidad')::int <= 0 THEN
      RAISE EXCEPTION 'invalid quantity';
    END IF;
  END LOOP;

  INSERT INTO public.orders (total, estado_pedido, estado_pago, client_request_id)
  VALUES (0, 'pendiente', 'pendiente', in_client_request_id)
  RETURNING id INTO created_order_id;

  RETURN created_order_id;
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
AS $function$
DECLARE
  v_order_id bigint;
  v_item jsonb;
  v_producto_id bigint;
  v_variante_id bigint;
  v_nombre_producto text;
  v_cantidad int;
  v_precio numeric;
  v_mods_unit_total numeric := 0;
  v_final_unit_price numeric;
  v_line_total numeric;
  v_order_item_id bigint;
  v_items_total numeric := 0;
  v_nota text;
BEGIN
  SELECT id INTO v_order_id
  FROM public.orders
  WHERE client_request_id = p_client_request_id
  LIMIT 1;

  IF FOUND THEN
    RETURN jsonb_build_object(
      'status','success',
      'order_id', v_order_id,
      'total', coalesce((SELECT total FROM public.orders WHERE id = v_order_id), 0)
    );
  END IF;

  v_order_id := public.orders_create_v1(p_client_request_id, p_items);

  UPDATE public.orders
  SET cliente_id = p_cliente_id,
      metodo_pago_id = p_metodo_pago_id,
      tipo_servicio_id = p_tipo_servicio_id,
      turno_id = p_turno_id,
      propina = coalesce(p_propina, 0)
  WHERE id = v_order_id;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_cantidad := coalesce((v_item->>'cantidad')::int, 1);
    v_nombre_producto := coalesce((v_item->>'nombre_producto')::text, null);
    v_nota := (v_item->>'nota')::text;
    v_precio := null;
    v_producto_id := null;
    v_variante_id := null;

    IF v_item ? 'variante_id' AND (v_item->>'variante_id') IS NOT NULL THEN
      v_variante_id := (v_item->>'variante_id')::bigint;
      SELECT pv.precio, pv.producto_id
      INTO v_precio, v_producto_id
      FROM public.producto_variantes pv
      WHERE pv.id = v_variante_id AND pv.disponible = true;

      IF v_nombre_producto IS NULL THEN
        SELECT p.nombre INTO v_nombre_producto FROM public.productos p WHERE p.id = v_producto_id;
      END IF;
    ELSE
      v_producto_id := (v_item->>'producto_id')::bigint;
      SELECT p.precio, p.nombre
      INTO v_precio, v_nombre_producto
      FROM public.productos p
      WHERE p.id = v_producto_id AND p.disponible = true;
    END IF;

    IF v_precio IS NULL THEN
      RETURN jsonb_build_object('status','validation_error','error_code','PRODUCT_NOT_AVAILABLE');
    END IF;

    v_mods_unit_total := 0;
    IF v_item ? 'modificadores' AND jsonb_typeof(v_item->'modificadores') = 'array' THEN
      SELECT coalesce(sum(
        coalesce((m->>'cantidad')::int, 1) * coalesce((m->>'precio_unitario')::numeric, 0)
      ), 0)
      INTO v_mods_unit_total
      FROM jsonb_array_elements(v_item->'modificadores') m;
    END IF;

    v_final_unit_price := v_precio + v_mods_unit_total;
    v_line_total := v_cantidad * v_final_unit_price;

    INSERT INTO public.order_items(
      order_id, producto_id, variante_id, nombre_producto, cantidad, precio_unitario, total, nota, estado
    ) VALUES (
      v_order_id, v_producto_id, v_variante_id, v_nombre_producto, v_cantidad, v_final_unit_price, v_line_total, v_nota, 'activo'
    )
    RETURNING id INTO v_order_item_id;

    IF v_item ? 'modificadores' AND jsonb_typeof(v_item->'modificadores') = 'array' THEN
      INSERT INTO public.order_item_modificadores(order_item_id, modificador_id, nombre_modificador, cantidad, precio_unitario)
      SELECT v_order_item_id,
             CASE WHEN (m->>'modificador_id') ~ '^[0-9]+$' THEN (m->>'modificador_id')::bigint ELSE NULL END,
             (m->>'nombre_modificador')::text,
             coalesce((m->>'cantidad')::int, 1),
             coalesce((m->>'precio_unitario')::numeric, 0)
      FROM jsonb_array_elements(v_item->'modificadores') m;
    END IF;
  END LOOP;

  SELECT coalesce(sum(total), 0) INTO v_items_total
  FROM public.order_items
  WHERE order_id = v_order_id AND coalesce(estado, 'activo') != 'cancelado';

  UPDATE public.orders
  SET total = v_items_total + coalesce(p_propina, 0),
      estado_pedido = 'confirmado'
  WHERE id = v_order_id;

  RETURN jsonb_build_object(
    'status','success',
    'order_id', v_order_id,
    'total', v_items_total + coalesce(p_propina, 0)
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.accept_order_request(
  p_request_id bigint,
  p_metodo_pago_id bigint,
  p_turno_id bigint DEFAULT NULL::bigint
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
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
  SELECT * INTO v_req FROM public.order_requests WHERE id = p_request_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'error', 'message', 'Solicitud no encontrada con ID: ' || p_request_id);
  END IF;
  IF v_req.estado != 'pending' THEN
    RETURN jsonb_build_object('status', 'error', 'message', 'La solicitud ya fue procesada o cancelada previamente (estado actual: ' || v_req.estado || ')');
  END IF;
  v_final_metodo_pago_id := COALESCE(p_metodo_pago_id, v_req.metodo_pago_id);
  SELECT COALESCE(MAX(numero_orden), 0) + 1 INTO v_numero_orden FROM public.orders WHERE fecha_creacion::date = CURRENT_DATE;
  INSERT INTO public.orders (
    cliente_id, numero_orden, fecha_creacion, total, propina, estado_pedido, estado_pago,
    metodo_pago_id, tipo_servicio_id, turno_id, nota_general, numero_mesa,
    direccion_entrega, referencias, latitude, longitude, accuracy, client_request_id
  ) VALUES (
    v_req.cliente_id, v_numero_orden, now(), v_req.total, 0, 'confirmado', 'pendiente',
    v_final_metodo_pago_id, v_req.tipo_servicio_id, p_turno_id, v_req.nota_general, v_req.numero_mesa,
    v_req.direccion_entrega, v_req.referencias, v_req.latitude, v_req.longitude, v_req.accuracy, v_req.request_code
  ) RETURNING id INTO v_order_id;

  FOR v_item IN SELECT * FROM public.order_request_items WHERE request_id = p_request_id ORDER BY id ASC
  LOOP
    INSERT INTO public.order_items (
      order_id, producto_id, variante_id, nombre_producto, cantidad, precio_unitario, total, nota, estado
    ) VALUES (
      v_order_id, v_item.producto_id, v_item.variante_id, v_item.nombre_producto, v_item.cantidad, v_item.precio_unitario, v_item.total, v_item.nota, 'activo'
    ) RETURNING id INTO v_new_item_id;

    FOR v_mod IN SELECT * FROM public.order_request_item_modificadores WHERE request_item_id = v_item.id ORDER BY id ASC
    LOOP
      INSERT INTO public.order_item_modificadores (
        order_item_id, modificador_id, nombre_modificador, cantidad, precio_unitario
      ) VALUES (
        v_new_item_id, v_mod.modificador_id, v_mod.nombre_modificador, v_mod.cantidad, v_mod.precio_unitario
      );
    END LOOP;
  END LOOP;

  UPDATE public.order_requests SET estado = 'accepted', accepted_at = now() WHERE id = p_request_id;
  RETURN jsonb_build_object('status', 'success', 'order_id', v_order_id, 'numero_orden', v_numero_orden, 'request_code', v_req.request_code);
END;
$function$;

GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO PUBLIC, anon, authenticated, service_role;

COMMIT;
