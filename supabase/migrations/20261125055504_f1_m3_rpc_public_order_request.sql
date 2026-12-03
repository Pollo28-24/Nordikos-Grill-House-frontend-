-- ======================================================================================
-- MIGRATION: 20261125055504_f1_m3_rpc_public_order_request.sql
-- DESCRIPTION: Fase 1 - Tramo 1.A (M3): Creación del RPC público transaccional
--              public.create_public_order_request_v1 (QW-03):
--              - SECURITY DEFINER con SET search_path = '' y GRANT EXECUTE a
--                anon, authenticated y service_role.
--              - Encapsula la creación/actualización interna de cliente por teléfono
--                sin exponer jamás datos de public.clientes al rol anon.
--              - Calcula el 100% de precios y descuentos desde la BD (productos,
--                producto_variantes y modificadores), exigiendo visible = true y
--                disponible = true en catálogo público.
--              - Controles anti-abuso integrados:
--                * Máximo de ítems por pedido: 30
--                * Cantidad por ítem: 1..25
--                * Máximo de modificadores por ítem: 15
--                * Cantidad por modificador: 1..LEAST(10, cantidad_maxima de BD)
--                * Longitudes máximas de texto: nombre (120), teléfono (7..20 chars y
--                  7..15 dígitos), email (150), dirección/entrega (300), referencias (300),
--                  número de mesa (40), nota general (500), nota por ítem (250).
--                * Validación de coordenadas GPS: lat (-90..90), lng (-180..180),
--                  accuracy (0..100000).
--                * Validación de existencia de tipo_servicio_id y metodo_pago_id.
--                * Mensajes de error genéricos sin filtración de datos de clientes.
--              - Retorna únicamente: {status, request_id, request_code, total}.
-- ROLLBACK: Ver script en supabase/rollbacks/rollback_f1_m3_rpc_public_order_request.sql
-- ======================================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.create_public_order_request_v1(
  p_client_info jsonb DEFAULT '{}'::jsonb,
  p_tipo_servicio_id bigint DEFAULT NULL,
  p_numero_mesa text DEFAULT NULL,
  p_direccion_entrega text DEFAULT NULL,
  p_referencias text DEFAULT NULL,
  p_nota_general text DEFAULT NULL,
  p_metodo_pago_id bigint DEFAULT NULL,
  p_location jsonb DEFAULT NULL,
  p_items jsonb DEFAULT '[]'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  -- Límites anti-abuso
  c_max_items constant int := 30;
  c_max_item_qty constant int := 25;
  c_max_mods_per_item constant int := 15;
  c_max_mod_qty constant int := 10;

  -- Datos de cliente normalizados
  v_nombre text;
  v_telefono text;
  v_telefono_digits text;
  v_email text;
  v_cliente_dir text;
  v_cliente_id bigint := NULL;

  -- Datos de solicitud normalizados
  v_numero_mesa text;
  v_direccion_entrega text;
  v_referencias text;
  v_nota_general text;
  v_final_nota text;
  v_lat numeric(10, 7) := NULL;
  v_lng numeric(10, 7) := NULL;
  v_acc numeric(10, 2) := NULL;

  -- Variables de iteración y validación de catálogo
  v_item jsonb;
  v_mod jsonb;
  v_items_count int;
  v_mods_count int;
  v_producto_id bigint;
  v_variante_id bigint;
  v_price_type text;
  v_prod_nombre text;
  v_var_nombre text;
  v_snapshot_nombre text;
  v_cantidad int;
  v_item_nota text;
  v_base_price numeric(10, 2);
  v_mods_unit_total numeric(10, 2);
  v_unit_price numeric(10, 2);
  v_line_total numeric(10, 2);
  v_order_total numeric(10, 2) := 0;

  v_mod_id bigint;
  v_mod_nombre text;
  v_mod_qty int;
  v_mod_price numeric(10, 2);
  v_mod_max_allowed int;

  -- IDs persistidos
  v_request_id bigint;
  v_request_code text;
  v_request_item_id bigint;
BEGIN
  -- ----------------------------------------------------------------------------------
  -- 1. VALIDACIÓN DE ESTRUCTURA Y LÍMITES DE CANTIDAD DE ÍTEMS
  -- ----------------------------------------------------------------------------------
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' THEN
    RETURN jsonb_build_object(
      'status', 'error',
      'error_code', 'INVALID_ITEMS',
      'message', 'El formato de los productos del pedido no es válido.'
    );
  END IF;

  v_items_count := jsonb_array_length(p_items);
  IF v_items_count <= 0 THEN
    RETURN jsonb_build_object(
      'status', 'error',
      'error_code', 'EMPTY_ORDER',
      'message', 'El pedido debe contener al menos un producto.'
    );
  END IF;

  IF v_items_count > c_max_items THEN
    RETURN jsonb_build_object(
      'status', 'error',
      'error_code', 'MAX_ITEMS_EXCEEDED',
      'message', 'El pedido excede el límite máximo permitido de productos por solicitud.'
    );
  END IF;

  -- ----------------------------------------------------------------------------------
  -- 2. VALIDACIÓN DE TIPO DE SERVICIO Y MÉTODO DE PAGO
  -- ----------------------------------------------------------------------------------
  IF p_tipo_servicio_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.tipos_servicio ts WHERE ts.id = p_tipo_servicio_id
  ) THEN
    RETURN jsonb_build_object(
      'status', 'error',
      'error_code', 'INVALID_SERVICE_TYPE',
      'message', 'El tipo de servicio seleccionado no es válido.'
    );
  END IF;

  IF p_metodo_pago_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.metodos_pago mp WHERE mp.id = p_metodo_pago_id
  ) THEN
    RETURN jsonb_build_object(
      'status', 'error',
      'error_code', 'INVALID_PAYMENT_METHOD',
      'message', 'El método de pago seleccionado no es válido.'
    );
  END IF;

  -- ----------------------------------------------------------------------------------
  -- 3. NORMALIZACIÓN Y VALIDACIÓN DE LONGITUD DE TEXTOS Y TELÉFONO
  -- ----------------------------------------------------------------------------------
  v_nombre := NULLIF(pg_catalog.btrim(COALESCE(p_client_info->>'nombre', '')), '');
  v_telefono := NULLIF(pg_catalog.btrim(COALESCE(p_client_info->>'telefono', '')), '');
  v_email := NULLIF(pg_catalog.btrim(COALESCE(p_client_info->>'email', '')), '');
  v_cliente_dir := NULLIF(pg_catalog.btrim(COALESCE(p_client_info->>'direccion', '')), '');

  v_numero_mesa := NULLIF(pg_catalog.btrim(COALESCE(p_numero_mesa, '')), '');
  v_direccion_entrega := NULLIF(pg_catalog.btrim(COALESCE(p_direccion_entrega, '')), '');
  v_referencias := NULLIF(pg_catalog.btrim(COALESCE(p_referencias, '')), '');
  v_nota_general := NULLIF(pg_catalog.btrim(COALESCE(p_nota_general, '')), '');

  IF (v_nombre IS NOT NULL AND pg_catalog.char_length(v_nombre) > 120)
     OR (v_email IS NOT NULL AND pg_catalog.char_length(v_email) > 150)
     OR (v_cliente_dir IS NOT NULL AND pg_catalog.char_length(v_cliente_dir) > 300)
     OR (v_numero_mesa IS NOT NULL AND pg_catalog.char_length(v_numero_mesa) > 40)
     OR (v_direccion_entrega IS NOT NULL AND pg_catalog.char_length(v_direccion_entrega) > 300)
     OR (v_referencias IS NOT NULL AND pg_catalog.char_length(v_referencias) > 300)
     OR (v_nota_general IS NOT NULL AND pg_catalog.char_length(v_nota_general) > 500) THEN
    RETURN jsonb_build_object(
      'status', 'error',
      'error_code', 'INVALID_INPUT_LENGTH',
      'message', 'Uno o más campos de texto exceden la longitud máxima permitida.'
    );
  END IF;

  IF v_telefono IS NOT NULL THEN
    v_telefono_digits := pg_catalog.regexp_replace(v_telefono, '[^0-9]', '', 'g');
    IF v_telefono !~ '^[+0-9() -]{7,20}$'
       OR pg_catalog.char_length(v_telefono_digits) < 7
       OR pg_catalog.char_length(v_telefono_digits) > 15 THEN
      RETURN jsonb_build_object(
        'status', 'error',
        'error_code', 'INVALID_PHONE',
        'message', 'El formato del número telefónico no es válido.'
      );
    END IF;
  END IF;

  -- ----------------------------------------------------------------------------------
  -- 4. VALIDACIÓN DE COORDENADAS GPS (SI SE PROVEEN)
  -- ----------------------------------------------------------------------------------
  IF p_location IS NOT NULL AND jsonb_typeof(p_location) = 'object' THEN
    IF (p_location->>'latitude') IS NOT NULL AND (p_location->>'longitude') IS NOT NULL THEN
      v_lat := (p_location->>'latitude')::numeric(10, 7);
      v_lng := (p_location->>'longitude')::numeric(10, 7);
      IF v_lat < -90 OR v_lat > 90 OR v_lng < -180 OR v_lng > 180 THEN
        RETURN jsonb_build_object(
          'status', 'error',
          'error_code', 'INVALID_LOCATION',
          'message', 'Las coordenadas de ubicación no son válidas.'
        );
      END IF;
    END IF;

    IF (p_location->>'accuracy') IS NOT NULL THEN
      v_acc := (p_location->>'accuracy')::numeric(10, 2);
      IF v_acc < 0 OR v_acc > 100000 THEN
        v_acc := NULL;
      END IF;
    END IF;
  END IF;

  -- ----------------------------------------------------------------------------------
  -- 5. PRE-VALIDACIÓN DE ÍTEMS, VARIANTES Y MODIFICADORES CONTRA CATÁLOGO PÚBLICO
  --    (Garantiza atomicidad y evita tocar public.clientes si el carrito es inválido)
  -- ----------------------------------------------------------------------------------
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    IF jsonb_typeof(v_item) <> 'object' THEN
      RETURN jsonb_build_object(
        'status', 'error',
        'error_code', 'INVALID_ITEM_FORMAT',
        'message', 'El formato de uno de los productos no es válido.'
      );
    END IF;

    -- Validar cantidad por ítem (1..25)
    IF (v_item->>'cantidad') IS NULL OR (v_item->>'cantidad') !~ '^[0-9]+$' THEN
      RETURN jsonb_build_object(
        'status', 'error',
        'error_code', 'INVALID_QUANTITY',
        'message', 'La cantidad de cada producto debe ser un número entero válido.'
      );
    END IF;

    v_cantidad := (v_item->>'cantidad')::int;
    IF v_cantidad < 1 OR v_cantidad > c_max_item_qty THEN
      RETURN jsonb_build_object(
        'status', 'error',
        'error_code', 'INVALID_QUANTITY',
        'message', 'La cantidad por producto debe estar entre 1 y 25 unidades.'
      );
    END IF;

    -- Validar longitud de nota del ítem
    v_item_nota := NULLIF(pg_catalog.btrim(COALESCE(v_item->>'nota', '')), '');
    IF v_item_nota IS NOT NULL AND pg_catalog.char_length(v_item_nota) > 250 THEN
      RETURN jsonb_build_object(
        'status', 'error',
        'error_code', 'INVALID_INPUT_LENGTH',
        'message', 'La nota de uno de los productos excede la longitud máxima permitida.'
      );
    END IF;

    -- Resolver producto_id (soporta producto_id o product_id)
    v_producto_id := NULL;
    IF COALESCE(v_item->>'producto_id', v_item->>'product_id') ~ '^[0-9]+$' THEN
      v_producto_id := COALESCE(v_item->>'producto_id', v_item->>'product_id')::bigint;
    END IF;

    -- Resolver variante_id (soporta variante_id o variante.id)
    v_variante_id := NULL;
    IF COALESCE(v_item->>'variante_id', v_item->'variante'->>'id') ~ '^[0-9]+$' THEN
      v_variante_id := COALESCE(v_item->>'variante_id', v_item->'variante'->>'id')::bigint;
    END IF;

    IF v_producto_id IS NULL THEN
      RETURN jsonb_build_object(
        'status', 'error',
        'error_code', 'PRODUCT_NOT_AVAILABLE',
        'message', 'Uno o más productos seleccionados no son válidos o no están disponibles.'
      );
    END IF;

    -- Verificar producto visible y disponible (y categoría visible)
    SELECT
      p.price_type,
      p.nombre,
      GREATEST(0::numeric, p.precio - COALESCE(p.descuento, 0::numeric))
    INTO v_price_type, v_prod_nombre, v_base_price
    FROM public.productos p
    LEFT JOIN public.categorias cat ON cat.id = p.categoria_id
    WHERE p.id = v_producto_id
      AND p.visible = true
      AND p.disponible = true
      AND (p.categoria_id IS NULL OR cat.visible = true);

    IF NOT FOUND THEN
      RETURN jsonb_build_object(
        'status', 'error',
        'error_code', 'PRODUCT_NOT_AVAILABLE',
        'message', 'Uno o más productos seleccionados no están disponibles actualmente.'
      );
    END IF;

    IF v_price_type = 'variants' OR v_variante_id IS NOT NULL THEN
      IF v_variante_id IS NULL THEN
        RETURN jsonb_build_object(
          'status', 'error',
          'error_code', 'VARIANT_REQUIRED',
          'message', 'Debes seleccionar una variante válida para el producto.'
        );
      END IF;

      SELECT
        pv.nombre,
        GREATEST(0::numeric, pv.precio - COALESCE(pv.descuento, 0::numeric))
      INTO v_var_nombre, v_base_price
      FROM public.producto_variantes pv
      WHERE pv.id = v_variante_id
        AND pv.producto_id = v_producto_id
        AND pv.disponible = true;

      IF NOT FOUND OR v_base_price IS NULL THEN
        RETURN jsonb_build_object(
          'status', 'error',
          'error_code', 'PRODUCT_NOT_AVAILABLE',
          'message', 'La variante seleccionada no está disponible actualmente.'
        );
      END IF;
    ELSE
      IF v_base_price IS NULL THEN
        RETURN jsonb_build_object(
          'status', 'error',
          'error_code', 'PRODUCT_NOT_AVAILABLE',
          'message', 'El producto seleccionado no tiene un precio activo.'
        );
      END IF;
    END IF;

    -- Validar modificadores del ítem
    v_mods_unit_total := 0;
    IF v_item ? 'modificadores' AND v_item->'modificadores' IS NOT NULL AND jsonb_typeof(v_item->'modificadores') <> 'null' THEN
      IF jsonb_typeof(v_item->'modificadores') <> 'array' THEN
        RETURN jsonb_build_object(
          'status', 'error',
          'error_code', 'INVALID_MODIFIERS_FORMAT',
          'message', 'El formato de los modificadores no es válido.'
        );
      END IF;

      v_mods_count := jsonb_array_length(v_item->'modificadores');
      IF v_mods_count > c_max_mods_per_item THEN
        RETURN jsonb_build_object(
          'status', 'error',
          'error_code', 'MAX_MODIFIERS_EXCEEDED',
          'message', 'Se excedió el límite máximo de opciones adicionales por producto.'
        );
      END IF;

      FOR v_mod IN SELECT * FROM jsonb_array_elements(v_item->'modificadores')
      LOOP
        IF (v_mod->>'cantidad') IS NOT NULL AND (v_mod->>'cantidad') !~ '^[0-9]+$' THEN
          RETURN jsonb_build_object(
            'status', 'error',
            'error_code', 'INVALID_MODIFIER_QUANTITY',
            'message', 'La cantidad del modificador no es válida.'
          );
        END IF;

        v_mod_qty := COALESCE((v_mod->>'cantidad')::int, 1);
        IF v_mod_qty < 1 OR v_mod_qty > c_max_mod_qty THEN
          RETURN jsonb_build_object(
            'status', 'error',
            'error_code', 'INVALID_MODIFIER_QUANTITY',
            'message', 'La cantidad seleccionada en un modificador excede el límite permitido.'
          );
        END IF;

        v_mod_id := NULL;
        v_mod_price := NULL;
        v_mod_max_allowed := c_max_mod_qty;

        IF COALESCE(v_mod->>'modificador_id', v_mod->>'id') ~ '^[0-9]+$' THEN
          SELECT
            md.id,
            GREATEST(0::numeric, md.precio - COALESCE(md.descuento, 0::numeric)),
            LEAST(c_max_mod_qty, COALESCE(pm.cantidad_maxima, md.cantidad_maxima, c_max_mod_qty))
          INTO v_mod_id, v_mod_price, v_mod_max_allowed
          FROM public.modificadores md
          JOIN public.producto_modificadores pm
            ON pm.modificador_id = md.id AND pm.producto_id = v_producto_id
          WHERE md.id = COALESCE(v_mod->>'modificador_id', v_mod->>'id')::bigint
            AND md.visible = true
            AND md.disponible = true;
        ELSIF NULLIF(pg_catalog.btrim(COALESCE(v_mod->>'nombre_modificador', v_mod->>'nombre', '')), '') IS NOT NULL THEN
          SELECT
            md.id,
            GREATEST(0::numeric, md.precio - COALESCE(md.descuento, 0::numeric)),
            LEAST(c_max_mod_qty, COALESCE(pm.cantidad_maxima, md.cantidad_maxima, c_max_mod_qty))
          INTO v_mod_id, v_mod_price, v_mod_max_allowed
          FROM public.modificadores md
          JOIN public.producto_modificadores pm
            ON pm.modificador_id = md.id AND pm.producto_id = v_producto_id
          WHERE pg_catalog.lower(md.nombre) = pg_catalog.lower(pg_catalog.btrim(COALESCE(v_mod->>'nombre_modificador', v_mod->>'nombre')))
            AND md.visible = true
            AND md.disponible = true
          ORDER BY md.id
          LIMIT 1;
        END IF;

        IF v_mod_id IS NULL OR v_mod_price IS NULL THEN
          RETURN jsonb_build_object(
            'status', 'error',
            'error_code', 'MODIFIER_NOT_AVAILABLE',
            'message', 'Una o más opciones adicionales seleccionadas no están disponibles para este producto.'
          );
        END IF;

        IF v_mod_qty > v_mod_max_allowed THEN
          RETURN jsonb_build_object(
            'status', 'error',
            'error_code', 'MODIFIER_MAX_EXCEEDED',
            'message', 'La cantidad seleccionada en un modificador supera el máximo permitido.'
          );
        END IF;

        v_mods_unit_total := v_mods_unit_total + (v_mod_qty * v_mod_price);
      END LOOP;
    END IF;

    v_unit_price := v_base_price + v_mods_unit_total;
    v_line_total := v_cantidad * v_unit_price;
    v_order_total := v_order_total + v_line_total;
  END LOOP;

  -- ----------------------------------------------------------------------------------
  -- 6. RESOLUCIÓN / UPSERT INTERNO DE CLIENTE POR TELÉFONO (CERO FUGA DE PII)
  -- ----------------------------------------------------------------------------------
  IF v_telefono IS NOT NULL THEN
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('clientes_phone:' || v_telefono));

    SELECT c.id INTO v_cliente_id
    FROM public.clientes c
    WHERE c.telefono = v_telefono
    ORDER BY c.id ASC
    LIMIT 1;

    IF v_cliente_id IS NOT NULL THEN
      UPDATE public.clientes
      SET
        nombre = COALESCE(v_nombre, nombre),
        email = COALESCE(v_email, email),
        direccion = COALESCE(v_cliente_dir, v_direccion_entrega, direccion)
      WHERE id = v_cliente_id;
    ELSE
      INSERT INTO public.clientes (nombre, telefono, email, direccion)
      VALUES (
        COALESCE(v_nombre, 'Cliente'),
        v_telefono,
        v_email,
        COALESCE(v_cliente_dir, v_direccion_entrega)
      )
      RETURNING id INTO v_cliente_id;
    END IF;
  END IF;

  -- Si el cliente indicó su nombre pero no teléfono (ej. pedido en mesa), preservar en nota_general
  v_final_nota := COALESCE(v_nota_general, '');
  IF v_nombre IS NOT NULL AND v_telefono IS NULL THEN
    IF v_final_nota <> '' THEN
      v_final_nota := 'Cliente: ' || v_nombre || ' | ' || v_final_nota;
    ELSE
      v_final_nota := 'Cliente: ' || v_nombre;
    END IF;
  END IF;
  v_final_nota := NULLIF(v_final_nota, '');

  -- ----------------------------------------------------------------------------------
  -- 7. INSERCIÓN ATÓMICA DE SOLICITUD, ÍTEMS Y MODIFICADORES
  -- ----------------------------------------------------------------------------------
  INSERT INTO public.order_requests (
    cliente_id,
    estado,
    total,
    nota_general,
    tipo_servicio_id,
    numero_mesa,
    direccion_entrega,
    referencias,
    metodo_pago_id,
    latitude,
    longitude,
    accuracy
  )
  VALUES (
    v_cliente_id,
    'pending',
    v_order_total,
    v_final_nota,
    p_tipo_servicio_id,
    v_numero_mesa,
    v_direccion_entrega,
    v_referencias,
    p_metodo_pago_id,
    v_lat,
    v_lng,
    v_acc
  )
  RETURNING id, request_code INTO v_request_id, v_request_code;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_cantidad := (v_item->>'cantidad')::int;
    v_item_nota := NULLIF(pg_catalog.btrim(COALESCE(v_item->>'nota', '')), '');
    v_producto_id := COALESCE(v_item->>'producto_id', v_item->>'product_id')::bigint;
    v_variante_id := NULL;
    IF COALESCE(v_item->>'variante_id', v_item->'variante'->>'id') ~ '^[0-9]+$' THEN
      v_variante_id := COALESCE(v_item->>'variante_id', v_item->'variante'->>'id')::bigint;
    END IF;

    SELECT
      p.nombre,
      GREATEST(0::numeric, p.precio - COALESCE(p.descuento, 0::numeric))
    INTO v_prod_nombre, v_base_price
    FROM public.productos p
    WHERE p.id = v_producto_id;

    IF v_variante_id IS NOT NULL THEN
      SELECT
        pv.nombre,
        GREATEST(0::numeric, pv.precio - COALESCE(pv.descuento, 0::numeric))
      INTO v_var_nombre, v_base_price
      FROM public.producto_variantes pv
      WHERE pv.id = v_variante_id;

      v_snapshot_nombre := v_prod_nombre || ' (' || v_var_nombre || ')';
    ELSE
      v_snapshot_nombre := v_prod_nombre;
    END IF;

    v_mods_unit_total := 0;
    IF v_item ? 'modificadores' AND jsonb_typeof(v_item->'modificadores') = 'array' THEN
      FOR v_mod IN SELECT * FROM jsonb_array_elements(v_item->'modificadores')
      LOOP
        v_mod_qty := COALESCE((v_mod->>'cantidad')::int, 1);
        IF COALESCE(v_mod->>'modificador_id', v_mod->>'id') ~ '^[0-9]+$' THEN
          SELECT GREATEST(0::numeric, md.precio - COALESCE(md.descuento, 0::numeric))
          INTO v_mod_price
          FROM public.modificadores md
          WHERE md.id = COALESCE(v_mod->>'modificador_id', v_mod->>'id')::bigint;
        ELSE
          SELECT GREATEST(0::numeric, md.precio - COALESCE(md.descuento, 0::numeric))
          INTO v_mod_price
          FROM public.modificadores md
          JOIN public.producto_modificadores pm
            ON pm.modificador_id = md.id AND pm.producto_id = v_producto_id
          WHERE pg_catalog.lower(md.nombre) = pg_catalog.lower(pg_catalog.btrim(COALESCE(v_mod->>'nombre_modificador', v_mod->>'nombre')))
            AND md.visible = true
            AND md.disponible = true
          ORDER BY md.id
          LIMIT 1;
        END IF;

        v_mods_unit_total := v_mods_unit_total + (v_mod_qty * v_mod_price);
      END LOOP;
    END IF;

    v_unit_price := v_base_price + v_mods_unit_total;
    v_line_total := v_cantidad * v_unit_price;

    INSERT INTO public.order_request_items (
      request_id,
      producto_id,
      variante_id,
      nombre_producto,
      cantidad,
      precio_unitario,
      total,
      nota
    )
    VALUES (
      v_request_id,
      v_producto_id,
      v_variante_id,
      v_snapshot_nombre,
      v_cantidad,
      v_unit_price,
      v_line_total,
      v_item_nota
    )
    RETURNING id INTO v_request_item_id;

    IF v_item ? 'modificadores' AND jsonb_typeof(v_item->'modificadores') = 'array' THEN
      FOR v_mod IN SELECT * FROM jsonb_array_elements(v_item->'modificadores')
      LOOP
        v_mod_qty := COALESCE((v_mod->>'cantidad')::int, 1);
        IF COALESCE(v_mod->>'modificador_id', v_mod->>'id') ~ '^[0-9]+$' THEN
          SELECT
            md.id,
            md.nombre,
            GREATEST(0::numeric, md.precio - COALESCE(md.descuento, 0::numeric))
          INTO v_mod_id, v_mod_nombre, v_mod_price
          FROM public.modificadores md
          WHERE md.id = COALESCE(v_mod->>'modificador_id', v_mod->>'id')::bigint;
        ELSE
          SELECT
            md.id,
            md.nombre,
            GREATEST(0::numeric, md.precio - COALESCE(md.descuento, 0::numeric))
          INTO v_mod_id, v_mod_nombre, v_mod_price
          FROM public.modificadores md
          JOIN public.producto_modificadores pm
            ON pm.modificador_id = md.id AND pm.producto_id = v_producto_id
          WHERE pg_catalog.lower(md.nombre) = pg_catalog.lower(pg_catalog.btrim(COALESCE(v_mod->>'nombre_modificador', v_mod->>'nombre')))
            AND md.visible = true
            AND md.disponible = true
          ORDER BY md.id
          LIMIT 1;
        END IF;

        INSERT INTO public.order_request_item_modificadores (
          request_item_id,
          modificador_id,
          nombre_modificador,
          cantidad,
          precio_unitario
        )
        VALUES (
          v_request_item_id,
          v_mod_id,
          v_mod_nombre,
          v_mod_qty,
          v_mod_price
        );
      END LOOP;
    END IF;
  END LOOP;

  -- ----------------------------------------------------------------------------------
  -- 8. RETORNO MÍNIMO SIN PII (NUNCA DEVUELVE cliente_id NI DATOS DE OTROS CLIENTES)
  -- ----------------------------------------------------------------------------------
  RETURN jsonb_build_object(
    'status', 'success',
    'request_id', v_request_id,
    'request_code', v_request_code,
    'total', v_order_total
  );
END;
$function$;

COMMENT ON FUNCTION public.create_public_order_request_v1(jsonb, bigint, text, text, text, text, bigint, jsonb, jsonb)
  IS 'RPC público transaccional del Menú Digital (/menu). Valida precios y disponibilidad desde BD, aplica controles anti-abuso y gestiona clientes internamente sin exponer PII a anon.';

REVOKE ALL ON FUNCTION public.create_public_order_request_v1(jsonb, bigint, text, text, text, text, bigint, jsonb, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_public_order_request_v1(jsonb, bigint, text, text, text, text, bigint, jsonb, jsonb) TO anon, authenticated, service_role;

COMMIT;
