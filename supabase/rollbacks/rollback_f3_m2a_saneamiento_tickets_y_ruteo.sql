-- ======================================================================================
-- ROLLBACK: supabase/rollbacks/rollback_f3_m2a_saneamiento_tickets_y_ruteo.sql
-- DESCRIPCIÓN: Revierte de forma idempotente 20261208113000_f3_m2a_...
--              Recrea exactamente las firmas originales (incluidas orders_create_v1 11-arg
--              y agregar_items_orden_v1 4-arg) con su cuerpo y GRANT/REVOKE previos.
-- ======================================================================================

BEGIN;

DROP FUNCTION IF EXISTS public.agregar_items_orden_v1(bigint, jsonb, text, numeric, text);

-- === admin_actualizar_producto_v1(p_producto_id bigint, p_producto jsonb, p_variantes jsonb) ===
CREATE OR REPLACE FUNCTION public.admin_actualizar_producto_v1(p_producto_id bigint, p_producto jsonb, p_variantes jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_existing public.productos%ROWTYPE;
  v_updated public.productos%ROWTYPE;
  v_nombre text;
  v_descripcion text;
  v_categoria_id bigint;
  v_price_type text;
  v_precio numeric(10, 2);
  v_costo numeric(10, 2);
  v_descuento numeric(10, 2);
  v_sku text;
  v_embalaje text;
  v_disponible boolean;
  v_visible boolean;
  v_orden integer;
  v_raw_num numeric;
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

  IF p_producto ? 'visible' THEN
    v_visible := COALESCE((p_producto ->> 'visible')::boolean, v_existing.visible);
  ELSE
    v_visible := v_existing.visible;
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
    -- Identificar IDs existentes propios de este producto que permanecen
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

-- === admin_crear_producto_v1(p_producto jsonb, p_variantes jsonb) ===
CREATE OR REPLACE FUNCTION public.admin_crear_producto_v1(p_producto jsonb, p_variantes jsonb DEFAULT '[]'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_nombre text;
  v_descripcion text;
  v_categoria_id bigint;
  v_price_type text;
  v_precio numeric(10, 2);
  v_costo numeric(10, 2);
  v_descuento numeric(10, 2);
  v_sku text;
  v_embalaje text;
  v_disponible boolean;
  v_visible boolean;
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
  v_visible := COALESCE((p_producto ->> 'visible')::boolean, true);
  v_orden := COALESCE(NULLIF(pg_catalog.btrim(COALESCE(p_producto ->> 'orden', '')), '')::integer, 0);

  INSERT INTO public.productos (
    categoria_id, nombre, descripcion, precio, price_type,
    sku, costo, descuento, embalaje, disponible, visible, orden
  )
  VALUES (
    v_categoria_id, v_nombre, v_descripcion, v_precio, v_price_type,
    v_sku, v_costo, v_descuento, v_embalaje, v_disponible, v_visible, v_orden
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

-- === agregar_items_orden_v1(p_order_id bigint, p_items jsonb, p_nota_general text, p_propina numeric) ===
CREATE OR REPLACE FUNCTION public.agregar_items_orden_v1(p_order_id bigint, p_items jsonb, p_nota_general text DEFAULT NULL::text, p_propina numeric DEFAULT NULL::numeric)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_order public.orders%ROWTYPE;
  v_es_supervisor boolean;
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

  v_propina_final := GREATEST(0, COALESCE(p_propina, v_order.propina, 0));

  UPDATE public.orders
  SET propina = v_propina_final,
      nota_general = COALESCE(NULLIF(pg_catalog.btrim(COALESCE(p_nota_general, '')), ''), nota_general)
  WHERE id = p_order_id;

  v_updated := privado.recalcular_orden_financiera(p_order_id);

  RETURN jsonb_build_object(
    'status', 'success',
    'order_id', p_order_id,
    'subtotal', v_updated.subtotal,
    'total', v_updated.total,
    'estado_pago', v_updated.estado_pago
  );
END;
$function$;

-- === ajustar_cantidad_item_orden_v1(p_order_id bigint, p_item_id bigint, p_nueva_cantidad integer, p_motivo text) ===
CREATE OR REPLACE FUNCTION public.ajustar_cantidad_item_orden_v1(p_order_id bigint, p_item_id bigint, p_nueva_cantidad integer, p_motivo text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_order public.orders%ROWTYPE;
  v_item public.order_items%ROWTYPE;
  v_es_supervisor boolean;
  v_items_sum_actual numeric(12,2);
  v_nuevo_subtotal numeric(12,2);
  v_nuevo_neto numeric(12,2);
  v_nuevo_total numeric(12,2);
BEGIN
  IF (SELECT auth.uid()) IS NULL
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

  -- Verificar antes de mutar que el nuevo neto no quede debajo de lo ya pagado en pagos_pedido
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

  PERFORM pg_catalog.set_config('app.item_reason', '', true);

  SELECT o.total INTO v_nuevo_total FROM public.orders o WHERE o.id = p_order_id;
  RETURN jsonb_build_object('status', 'success', 'new_quantity', p_nueva_cantidad, 'new_order_total', v_nuevo_total);
END;
$function$;

-- === cancelar_orden_auditada_v1(p_order_id bigint, p_motivo text, p_reembolsar_efectivo boolean, p_supervisor_id uuid, p_pin text, p_turno_caja_id bigint) ===
CREATE OR REPLACE FUNCTION public.cancelar_orden_auditada_v1(p_order_id bigint, p_motivo text, p_reembolsar_efectivo boolean DEFAULT false, p_supervisor_id uuid DEFAULT NULL::uuid, p_pin text DEFAULT NULL::text, p_turno_caja_id bigint DEFAULT NULL::bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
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
    -- Determinar si se necesita turno abierto para egresar reembolso en efectivo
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
          CASE WHEN p_reembolsar_efectivo OR v_pago.cf_tipo = 'efectivo' OR pg_catalog.lower(v_pago.mp_nombre) LIKE '%efectivo%' THEN v_open_turno_id ELSE v_open_turno_id END,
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
      -- Orden histórica sin filas previas en pagos_pedido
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

-- === cancelar_orden_v1(p_order_id bigint, p_motivo_cancelacion text, p_nota_general text) ===
CREATE OR REPLACE FUNCTION public.cancelar_orden_v1(p_order_id bigint, p_motivo_cancelacion text DEFAULT NULL::text, p_nota_general text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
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

  RETURN jsonb_build_object(
    'status', 'success',
    'order_id', p_order_id,
    'estado_pedido', 'cancelado',
    'estado_pago', v_nuevo_estado_pago
  );
END;
$function$;

-- === orders_create_v1(p_cliente_id bigint, p_metodo_pago_id bigint, p_tipo_servicio_id bigint, p_turno_id bigint, p_propina numeric, p_items jsonb, p_client_request_id text) ===
CREATE OR REPLACE FUNCTION public.orders_create_v1(p_cliente_id bigint, p_metodo_pago_id bigint, p_tipo_servicio_id bigint, p_turno_id bigint, p_propina numeric, p_items jsonb, p_client_request_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF (SELECT auth.uid()) IS NULL
     OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente', 'cajero', 'mesero'])) THEN
    RAISE EXCEPTION 'Permisos de personal POS requeridos para crear órdenes en POS.'
      USING ERRCODE = '42501';
  END IF;

  RETURN public.orders_create_v1(
    p_cliente_id, p_metodo_pago_id, p_tipo_servicio_id, p_turno_id, p_propina, p_items, p_client_request_id,
    NULL::text, NULL::text, NULL::text, NULL::text
  );
END;
$function$;

-- === orders_create_v1(p_cliente_id bigint, p_metodo_pago_id bigint, p_tipo_servicio_id bigint, p_turno_id bigint, p_propina numeric, p_items jsonb, p_client_request_id text, p_nota_general text, p_numero_mesa text, p_direccion_entrega text, p_referencias text) ===
CREATE OR REPLACE FUNCTION public.orders_create_v1(p_cliente_id bigint, p_metodo_pago_id bigint, p_tipo_servicio_id bigint, p_turno_id bigint, p_propina numeric, p_items jsonb, p_client_request_id text, p_nota_general text, p_numero_mesa text, p_direccion_entrega text, p_referencias text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_uid uuid := (SELECT auth.uid());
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
  v_open_turno_caja_id bigint;
BEGIN
  IF v_uid IS NULL
     OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente', 'cajero', 'mesero'])) THEN
    RAISE EXCEPTION 'Permisos de personal POS requeridos para crear órdenes en POS.'
      USING ERRCODE = '42501';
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
    nota_general, numero_mesa, direccion_entrega, referencias
  )
  VALUES (
    p_cliente_id, p_metodo_pago_id, p_tipo_servicio_id, p_turno_id, v_open_turno_caja_id, v_uid,
    v_items_total, v_propina, v_items_total + v_propina,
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
    'turno_caja_id', v_open_turno_caja_id,
    'total', v_items_total + v_propina
  );
END;
$function$;


-- Eliminar firma 13-arg de orders_create_v1 una vez restauradas 11-arg y 7-arg
DROP FUNCTION IF EXISTS public.orders_create_v1(bigint, bigint, bigint, bigint, numeric, jsonb, text, text, text, text, text, bigint, smallint);

-- Restaurar privilegios EXECUTE exactos previos a F3-M2a
REVOKE ALL ON FUNCTION public.admin_crear_producto_v1(jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_crear_producto_v1(jsonb, jsonb) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.admin_actualizar_producto_v1(bigint, jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_actualizar_producto_v1(bigint, jsonb, jsonb) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.agregar_items_orden_v1(bigint, jsonb, text, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.agregar_items_orden_v1(bigint, jsonb, text, numeric) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.ajustar_cantidad_item_orden_v1(bigint, bigint, integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ajustar_cantidad_item_orden_v1(bigint, bigint, integer, text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.cancelar_orden_auditada_v1(bigint, text, boolean, uuid, text, bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancelar_orden_auditada_v1(bigint, text, boolean, uuid, text, bigint) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.cancelar_orden_v1(bigint, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancelar_orden_v1(bigint, text, text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.orders_create_v1(bigint, bigint, bigint, bigint, numeric, jsonb, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.orders_create_v1(bigint, bigint, bigint, bigint, numeric, jsonb, text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.orders_create_v1(bigint, bigint, bigint, bigint, numeric, jsonb, text, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.orders_create_v1(bigint, bigint, bigint, bigint, numeric, jsonb, text, text, text, text, text) TO authenticated, service_role;

-- Revertir vista KDS y helpers privados introducidos en F3-M2a
DROP VIEW IF EXISTS public.v_cola_kds;

DROP FUNCTION IF EXISTS privado.archivar_tickets_ronda_sin_items_v1(bigint, integer);
DROP FUNCTION IF EXISTS privado.encolar_tickets_ronda_v1(bigint, integer, boolean);
DROP FUNCTION IF EXISTS privado.sincronizar_estado_mesa_orden(bigint);
DROP FUNCTION IF EXISTS privado.resolver_estacion_producto(bigint);

-- Restablecer estado inicial de columnas F3 si siguen presentes tras revertir M2a
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'tickets' AND column_name = 'estado_impresion'
  ) THEN
    UPDATE public.tickets
    SET estado_impresion = 'pendiente',
        impreso_en = NULL
    WHERE estado_impresion IN ('archivado_historico', 'impreso');
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'order_items' AND column_name = 'estado_cocina'
  ) THEN
    UPDATE public.order_items
    SET estado_cocina = 'pendiente',
        servido_en = NULL,
        cancelado_en = NULL
    WHERE estado_cocina IN ('servido', 'cancelado');
  END IF;
END $$;

COMMIT;