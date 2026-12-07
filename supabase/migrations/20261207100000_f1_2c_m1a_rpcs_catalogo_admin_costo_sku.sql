-- ======================================================================================
-- MIGRACIÓN: 20261207100000_f1_2c_m1a_rpcs_catalogo_admin_costo_sku.sql
-- DESCRIPCIÓN (Fase 1 Etapa 2C — Sub-etapa 2C-1 Parte A, 100% aditiva):
--   1. Crea RPCs SECURITY DEFINER (SET search_path = '') exclusivas para admin/gerente:
--      - public.admin_obtener_costos_catalogo_v1()
--      - public.admin_crear_producto_v1(p_producto jsonb, p_variantes jsonb)
--      - public.admin_actualizar_producto_v1(p_producto_id bigint, p_producto jsonb, p_variantes jsonb)
--      - public.admin_guardar_modificador_v1(p_modificador_id bigint, p_payload jsonb)
--   2. Permite desplegar el frontend Angular adaptado sin cortes antes de aplicar F1-2C-M1b
--      (que revoca SELECT/INSERT/UPDATE sobre costo y sku a authenticated).
-- ROLLBACK: supabase/rollbacks/rollback_f1_2c_m1a_rpcs_catalogo_admin_costo_sku.sql
-- ======================================================================================

BEGIN;

-- --------------------------------------------------------------------------------------
-- 1. Lectura administrativa de costo y sku (productos, producto_variantes, modificadores)
-- --------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_obtener_costos_catalogo_v1()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  IF (SELECT auth.uid()) IS NULL
     OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente'])) THEN
    RAISE EXCEPTION 'Acceso denegado: se requiere rol admin o gerente activo para consultar costos y SKU.'
      USING ERRCODE = '42501';
  END IF;

  RETURN jsonb_build_object(
    'productos', COALESCE(
      (
        SELECT jsonb_agg(
          jsonb_build_object(
            'id', p.id,
            'costo', p.costo,
            'sku', p.sku
          )
          ORDER BY p.id
        )
        FROM public.productos p
      ),
      '[]'::jsonb
    ),
    'variantes', COALESCE(
      (
        SELECT jsonb_agg(
          jsonb_build_object(
            'id', pv.id,
            'costo', pv.costo,
            'sku', pv.sku
          )
          ORDER BY pv.id
        )
        FROM public.producto_variantes pv
      ),
      '[]'::jsonb
    ),
    'modificadores', COALESCE(
      (
        SELECT jsonb_agg(
          jsonb_build_object(
            'id', m.id,
            'costo', m.costo,
            'sku', m.sku
          )
          ORDER BY m.id
        )
        FROM public.modificadores m
      ),
      '[]'::jsonb
    )
  );
END;
$function$;

-- --------------------------------------------------------------------------------------
-- 2. Creación atómica de producto (+ variantes con costo/sku) solo para admin/gerente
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

-- --------------------------------------------------------------------------------------
-- 3. Actualización atómica de producto (+ variantes con costo/sku) solo para admin/gerente
-- --------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_actualizar_producto_v1(
  p_producto_id bigint,
  p_producto jsonb,
  p_variantes jsonb DEFAULT NULL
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

-- --------------------------------------------------------------------------------------
-- 4. Creación/edición atómica de modificador (incluyendo costo/sku) para admin/gerente
-- --------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_guardar_modificador_v1(
  p_modificador_id bigint DEFAULT NULL,
  p_payload jsonb DEFAULT '{}'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_existing public.modificadores%ROWTYPE;
  v_saved public.modificadores%ROWTYPE;
  v_nombre text;
  v_categoria_id bigint;
  v_precio numeric(10, 2);
  v_costo numeric(10, 2);
  v_descuento numeric(10, 2);
  v_cantidad_maxima integer;
  v_visible boolean;
  v_disponible boolean;
  v_sku text;
  v_raw_num numeric;
  v_cat_json jsonb;
BEGIN
  IF (SELECT auth.uid()) IS NULL
     OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente'])) THEN
    RAISE EXCEPTION 'Acceso denegado: se requiere rol admin o gerente activo para guardar modificadores.'
      USING ERRCODE = '42501';
  END IF;

  IF p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object' THEN
    RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_PAYLOAD', 'message', 'Formato de modificador inválido.');
  END IF;

  IF p_modificador_id IS NULL THEN
    v_nombre := NULLIF(pg_catalog.btrim(COALESCE(p_payload ->> 'nombre', '')), '');
    IF v_nombre IS NULL OR pg_catalog.char_length(v_nombre) < 2 THEN
      RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_MODIFIER_NAME', 'message', 'El nombre del modificador debe tener al menos 2 caracteres.');
    END IF;

    v_categoria_id := NULLIF(pg_catalog.btrim(COALESCE(p_payload ->> 'categoria_id', '')), '')::bigint;
    IF v_categoria_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.modificador_categorias mc WHERE mc.id = v_categoria_id) THEN
      RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_MODIFIER_CATEGORY', 'message', 'La categoría de modificador seleccionada no existe.');
    END IF;

    v_raw_num := COALESCE(NULLIF(pg_catalog.btrim(COALESCE(p_payload ->> 'precio', '')), '')::numeric, 0);
    IF v_raw_num = 'NaN'::numeric OR v_raw_num = 'Infinity'::numeric OR v_raw_num = '-Infinity'::numeric OR v_raw_num < 0 THEN
      RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_NUMERIC_VALUE', 'message', 'El precio del modificador debe ser válido y no negativo.');
    END IF;
    v_precio := v_raw_num;

    v_raw_num := COALESCE(NULLIF(pg_catalog.btrim(COALESCE(p_payload ->> 'costo', '')), '')::numeric, 0);
    IF v_raw_num = 'NaN'::numeric OR v_raw_num = 'Infinity'::numeric OR v_raw_num = '-Infinity'::numeric OR v_raw_num < 0 THEN
      RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_NUMERIC_VALUE', 'message', 'El costo del modificador debe ser válido y no negativo.');
    END IF;
    v_costo := v_raw_num;

    v_raw_num := COALESCE(NULLIF(pg_catalog.btrim(COALESCE(p_payload ->> 'descuento', '')), '')::numeric, 0);
    IF v_raw_num = 'NaN'::numeric OR v_raw_num = 'Infinity'::numeric OR v_raw_num = '-Infinity'::numeric OR v_raw_num < 0 THEN
      RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_NUMERIC_VALUE', 'message', 'El descuento del modificador debe ser válido y no negativo.');
    END IF;
    v_descuento := v_raw_num;

    v_cantidad_maxima := COALESCE(NULLIF(pg_catalog.btrim(COALESCE(p_payload ->> 'cantidad_maxima', '')), '')::integer, 1);
    IF v_cantidad_maxima < 1 THEN
      RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_NUMERIC_VALUE', 'message', 'La cantidad máxima debe ser al menos 1.');
    END IF;

    v_visible := COALESCE((p_payload ->> 'visible')::boolean, true);
    v_disponible := COALESCE((p_payload ->> 'disponible')::boolean, true);
    v_sku := NULLIF(pg_catalog.btrim(COALESCE(p_payload ->> 'sku', '')), '');

    INSERT INTO public.modificadores (
      categoria_id, nombre, precio, costo, descuento,
      sku, visible, disponible, cantidad_maxima
    )
    VALUES (
      v_categoria_id, v_nombre, v_precio, v_costo, v_descuento,
      v_sku, v_visible, v_disponible, v_cantidad_maxima
    )
    RETURNING * INTO v_saved;
  ELSE
    SELECT * INTO v_existing
    FROM public.modificadores
    WHERE id = p_modificador_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RETURN jsonb_build_object('status', 'error', 'error_code', 'MODIFIER_NOT_FOUND', 'message', 'Modificador no encontrado.');
    END IF;

    IF p_payload ? 'nombre' THEN
      v_nombre := NULLIF(pg_catalog.btrim(COALESCE(p_payload ->> 'nombre', '')), '');
      IF v_nombre IS NULL OR pg_catalog.char_length(v_nombre) < 2 THEN
        RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_MODIFIER_NAME', 'message', 'El nombre del modificador debe tener al menos 2 caracteres.');
      END IF;
    ELSE
      v_nombre := v_existing.nombre;
    END IF;

    IF p_payload ? 'categoria_id' THEN
      v_categoria_id := NULLIF(pg_catalog.btrim(COALESCE(p_payload ->> 'categoria_id', '')), '')::bigint;
      IF v_categoria_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.modificador_categorias mc WHERE mc.id = v_categoria_id) THEN
        RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_MODIFIER_CATEGORY', 'message', 'La categoría de modificador seleccionada no existe.');
      END IF;
    ELSE
      v_categoria_id := v_existing.categoria_id;
    END IF;

    IF p_payload ? 'precio' THEN
      v_raw_num := COALESCE(NULLIF(pg_catalog.btrim(COALESCE(p_payload ->> 'precio', '')), '')::numeric, 0);
      IF v_raw_num = 'NaN'::numeric OR v_raw_num = 'Infinity'::numeric OR v_raw_num = '-Infinity'::numeric OR v_raw_num < 0 THEN
        RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_NUMERIC_VALUE', 'message', 'El precio del modificador debe ser válido y no negativo.');
      END IF;
      v_precio := v_raw_num;
    ELSE
      v_precio := v_existing.precio;
    END IF;

    IF p_payload ? 'costo' THEN
      v_raw_num := COALESCE(NULLIF(pg_catalog.btrim(COALESCE(p_payload ->> 'costo', '')), '')::numeric, 0);
      IF v_raw_num = 'NaN'::numeric OR v_raw_num = 'Infinity'::numeric OR v_raw_num = '-Infinity'::numeric OR v_raw_num < 0 THEN
        RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_NUMERIC_VALUE', 'message', 'El costo del modificador debe ser válido y no negativo.');
      END IF;
      v_costo := v_raw_num;
    ELSE
      v_costo := v_existing.costo;
    END IF;

    IF p_payload ? 'descuento' THEN
      v_raw_num := COALESCE(NULLIF(pg_catalog.btrim(COALESCE(p_payload ->> 'descuento', '')), '')::numeric, 0);
      IF v_raw_num = 'NaN'::numeric OR v_raw_num = 'Infinity'::numeric OR v_raw_num = '-Infinity'::numeric OR v_raw_num < 0 THEN
        RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_NUMERIC_VALUE', 'message', 'El descuento del modificador debe ser válido y no negativo.');
      END IF;
      v_descuento := v_raw_num;
    ELSE
      v_descuento := v_existing.descuento;
    END IF;

    IF p_payload ? 'cantidad_maxima' THEN
      v_cantidad_maxima := COALESCE(NULLIF(pg_catalog.btrim(COALESCE(p_payload ->> 'cantidad_maxima', '')), '')::integer, 1);
      IF v_cantidad_maxima < 1 THEN
        RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_NUMERIC_VALUE', 'message', 'La cantidad máxima debe ser al menos 1.');
      END IF;
    ELSE
      v_cantidad_maxima := v_existing.cantidad_maxima;
    END IF;

    IF p_payload ? 'visible' THEN
      v_visible := COALESCE((p_payload ->> 'visible')::boolean, v_existing.visible);
    ELSE
      v_visible := v_existing.visible;
    END IF;

    IF p_payload ? 'disponible' THEN
      v_disponible := COALESCE((p_payload ->> 'disponible')::boolean, v_existing.disponible);
    ELSE
      v_disponible := v_existing.disponible;
    END IF;

    IF p_payload ? 'sku' THEN
      v_sku := NULLIF(pg_catalog.btrim(COALESCE(p_payload ->> 'sku', '')), '');
    ELSE
      v_sku := v_existing.sku;
    END IF;

    UPDATE public.modificadores
    SET categoria_id = v_categoria_id,
        nombre = v_nombre,
        precio = v_precio,
        costo = v_costo,
        descuento = v_descuento,
        sku = v_sku,
        visible = v_visible,
        disponible = v_disponible,
        cantidad_maxima = v_cantidad_maxima,
        updated_at = now()
    WHERE id = p_modificador_id
    RETURNING * INTO v_saved;
  END IF;

  SELECT to_jsonb(mc)
  INTO v_cat_json
  FROM public.modificador_categorias mc
  WHERE mc.id = v_saved.categoria_id;

  RETURN jsonb_build_object(
    'status', 'success',
    'modificador', to_jsonb(v_saved) || jsonb_build_object('modificador_categorias', v_cat_json)
  );
END;
$function$;

-- --------------------------------------------------------------------------------------
-- 5. Privilegios de ejecución estrictos (sin PUBLIC ni anon)
-- --------------------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.admin_obtener_costos_catalogo_v1() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_obtener_costos_catalogo_v1() TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.admin_crear_producto_v1(jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_crear_producto_v1(jsonb, jsonb) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.admin_actualizar_producto_v1(bigint, jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_actualizar_producto_v1(bigint, jsonb, jsonb) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.admin_guardar_modificador_v1(bigint, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_guardar_modificador_v1(bigint, jsonb) TO authenticated, service_role;

COMMIT;
