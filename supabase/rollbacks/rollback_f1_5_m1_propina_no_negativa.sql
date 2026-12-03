-- ======================================================================================
-- ROLLBACK: rollback_f1_5_m1_propina_no_negativa.sql
-- DESCRIPTION: Revierte 20261203101500_f1_5_m1_propina_no_negativa.sql
--              eliminando orders_propina_non_negative_check y restaurando
--              public.orders_create_v1 a su version de M2.
-- ======================================================================================

BEGIN;

ALTER TABLE public.orders
  DROP CONSTRAINT IF EXISTS orders_propina_non_negative_check;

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
DECLARE
  v_order_id bigint;
  v_item jsonb;
  v_mod jsonb;
  v_producto_id bigint;
  v_variante_id bigint;
  v_nombre_producto text;
  v_default_nombre text;
  v_cantidad int;
  v_precio numeric(10, 2);
  v_mod_id bigint;
  v_mod_nombre text;
  v_mod_qty int;
  v_mod_precio numeric(10, 2);
  v_mods_unit_total numeric(10, 2) := 0;
  v_final_unit_price numeric(10, 2);
  v_line_total numeric(10, 2);
  v_order_item_id bigint;
  v_items_total numeric(10, 2) := 0;
  v_nota text;
BEGIN
  IF (SELECT auth.uid()) IS NULL THEN
    RAISE EXCEPTION 'Autenticación requerida para crear órdenes en POS.'
      USING ERRCODE = '42501';
  END IF;

  IF p_client_request_id IS NOT NULL AND pg_catalog.btrim(p_client_request_id) <> '' THEN
    SELECT o.id INTO v_order_id
    FROM public.orders o
    WHERE o.client_request_id = p_client_request_id
    LIMIT 1;

    IF FOUND THEN
      RETURN jsonb_build_object(
        'status', 'success',
        'order_id', v_order_id,
        'total', COALESCE((SELECT o2.total FROM public.orders o2 WHERE o2.id = v_order_id), 0)
      );
    END IF;
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'order must contain at least one item';
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    IF (v_item ->> 'cantidad') IS NULL OR (v_item ->> 'cantidad')::int <= 0 THEN
      RAISE EXCEPTION 'invalid quantity';
    END IF;
  END LOOP;

  INSERT INTO public.orders (
    cliente_id, metodo_pago_id, tipo_servicio_id, turno_id, propina, total, estado_pedido, estado_pago, client_request_id
  )
  VALUES (
    p_cliente_id, p_metodo_pago_id, p_tipo_servicio_id, p_turno_id, COALESCE(p_propina, 0), 0, 'pendiente', 'pendiente', p_client_request_id
  )
  RETURNING id INTO v_order_id;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_cantidad := COALESCE((v_item->>'cantidad')::int, 1);
    v_nombre_producto := NULLIF(pg_catalog.btrim(COALESCE(v_item->>'nombre_producto', '')), '');
    v_nota := (v_item->>'nota')::text;
    v_precio := NULL;
    v_producto_id := NULL;
    v_variante_id := NULL;
    v_default_nombre := NULL;

    IF v_item ? 'variante_id' AND (v_item->>'variante_id') IS NOT NULL AND pg_catalog.btrim(v_item->>'variante_id') <> '' THEN
      v_variante_id := (v_item->>'variante_id')::bigint;
      SELECT GREATEST(0::numeric, pv.precio - COALESCE(pv.descuento, 0::numeric)), pv.producto_id, p.nombre || ' - ' || pv.nombre
      INTO v_precio, v_producto_id, v_default_nombre
      FROM public.producto_variantes pv
      JOIN public.productos p ON p.id = pv.producto_id
      WHERE pv.id = v_variante_id AND pv.disponible = true AND p.disponible = true;
      IF v_nombre_producto IS NULL THEN v_nombre_producto := v_default_nombre; END IF;
    ELSE
      v_producto_id := (v_item->>'producto_id')::bigint;
      SELECT GREATEST(0::numeric, p.precio - COALESCE(p.descuento, 0::numeric)), p.nombre
      INTO v_precio, v_default_nombre
      FROM public.productos p
      WHERE p.id = v_producto_id AND p.disponible = true;
      IF v_nombre_producto IS NULL THEN v_nombre_producto := v_default_nombre; END IF;
    END IF;

    IF v_precio IS NULL THEN
      DELETE FROM public.orders WHERE id = v_order_id;
      RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'PRODUCT_NOT_AVAILABLE');
    END IF;

    v_mods_unit_total := 0;
    IF v_item ? 'modificadores' AND jsonb_typeof(v_item->'modificadores') = 'array' THEN
      FOR v_mod IN SELECT * FROM jsonb_array_elements(v_item->'modificadores')
      LOOP
        v_mod_qty := COALESCE((v_mod->>'cantidad')::int, 1);
        IF v_mod_qty <= 0 THEN RAISE EXCEPTION 'invalid modifier quantity'; END IF;
        v_mod_id := NULL; v_mod_precio := NULL; v_mod_nombre := NULL;
        IF (v_mod->>'modificador_id') IS NOT NULL AND (v_mod->>'modificador_id') ~ '^[0-9]+$' THEN
          SELECT md.id, md.nombre, GREATEST(0::numeric, md.precio - COALESCE(md.descuento, 0::numeric))
          INTO v_mod_id, v_mod_nombre, v_mod_precio
          FROM public.modificadores md WHERE md.id = (v_mod->>'modificador_id')::bigint AND md.disponible = true;
        ELSIF NULLIF(pg_catalog.btrim(COALESCE(v_mod->>'nombre_modificador', '')), '') IS NOT NULL THEN
          SELECT md.id, md.nombre, GREATEST(0::numeric, md.precio - COALESCE(md.descuento, 0::numeric))
          INTO v_mod_id, v_mod_nombre, v_mod_precio
          FROM public.modificadores md
          WHERE pg_catalog.lower(md.nombre) = pg_catalog.lower(pg_catalog.btrim(v_mod->>'nombre_modificador')) AND md.disponible = true
          ORDER BY md.id LIMIT 1;
        END IF;
        IF v_mod_id IS NULL OR v_mod_precio IS NULL THEN
          DELETE FROM public.orders WHERE id = v_order_id;
          RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'PRODUCT_NOT_AVAILABLE');
        END IF;
        v_mods_unit_total := v_mods_unit_total + (v_mod_qty * v_mod_precio);
      END LOOP;
    END IF;

    v_final_unit_price := v_precio + v_mods_unit_total;
    v_line_total := v_cantidad * v_final_unit_price;

    INSERT INTO public.order_items (
      order_id, producto_id, variante_id, nombre_producto, cantidad, precio_unitario, total, nota, estado
    )
    VALUES (
      v_order_id, v_producto_id, v_variante_id, v_nombre_producto, v_cantidad, v_final_unit_price, v_line_total, v_nota, 'activo'
    )
    RETURNING id INTO v_order_item_id;

    IF v_item ? 'modificadores' AND jsonb_typeof(v_item->'modificadores') = 'array' THEN
      FOR v_mod IN SELECT * FROM jsonb_array_elements(v_item->'modificadores')
      LOOP
        v_mod_qty := COALESCE((v_mod->>'cantidad')::int, 1);
        IF (v_mod->>'modificador_id') IS NOT NULL AND (v_mod->>'modificador_id') ~ '^[0-9]+$' THEN
          SELECT md.id, md.nombre, GREATEST(0::numeric, md.precio - COALESCE(md.descuento, 0::numeric))
          INTO v_mod_id, v_mod_nombre, v_mod_precio
          FROM public.modificadores md WHERE md.id = (v_mod->>'modificador_id')::bigint AND md.disponible = true;
        ELSE
          SELECT md.id, md.nombre, GREATEST(0::numeric, md.precio - COALESCE(md.descuento, 0::numeric))
          INTO v_mod_id, v_mod_nombre, v_mod_precio
          FROM public.modificadores md
          WHERE pg_catalog.lower(md.nombre) = pg_catalog.lower(pg_catalog.btrim(v_mod->>'nombre_modificador')) AND md.disponible = true
          ORDER BY md.id LIMIT 1;
        END IF;
        INSERT INTO public.order_item_modificadores (
          order_item_id, modificador_id, nombre_modificador, cantidad, precio_unitario
        )
        VALUES (
          v_order_item_id, v_mod_id,
          COALESCE(NULLIF(pg_catalog.btrim(COALESCE(v_mod->>'nombre_modificador', '')), ''), v_mod_nombre),
          v_mod_qty, v_mod_precio
        );
      END LOOP;
    END IF;
  END LOOP;

  SELECT COALESCE(SUM(oi.total), 0) INTO v_items_total
  FROM public.order_items oi
  WHERE oi.order_id = v_order_id AND COALESCE(oi.estado, 'activo') <> 'cancelado';

  UPDATE public.orders
  SET total = v_items_total + COALESCE(p_propina, 0), estado_pedido = 'confirmado'
  WHERE id = v_order_id;

  RETURN jsonb_build_object('status', 'success', 'order_id', v_order_id, 'total', v_items_total + COALESCE(p_propina, 0));
END;
$function$;

REVOKE ALL ON FUNCTION public.orders_create_v1(bigint, bigint, bigint, bigint, numeric, jsonb, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.orders_create_v1(bigint, bigint, bigint, bigint, numeric, jsonb, text) TO authenticated, service_role;

COMMIT;
