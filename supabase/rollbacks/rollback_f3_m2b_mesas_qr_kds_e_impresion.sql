-- ======================================================================================
-- ROLLBACK: rollback_f3_m2b_mesas_qr_kds_e_impresion.sql
-- DESCRIPCIÓN: Revierte idempotentemente 20261208114500_f3_m2b_mesas_qr_kds_e_impresion.sql,
--              eliminando las nuevas RPCs de QR/Mesas/KDS/Impresión, la tabla
--              privado.qr_lookup_rate_limit, las membresías supabase_realtime nuevas y
--              restaurando las firmas y cuerpos verbatim previos de Fase 2 / F1.
-- ======================================================================================

BEGIN;

-- 1. Retirar tablas agregadas a supabase_realtime solo si están presentes
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'mesas'
  ) THEN
    ALTER PUBLICATION supabase_realtime DROP TABLE public.mesas;
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'tickets'
  ) THEN
    ALTER PUBLICATION supabase_realtime DROP TABLE public.tickets;
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'order_items'
  ) THEN
    ALTER PUBLICATION supabase_realtime DROP TABLE public.order_items;
  END IF;
END $$;

-- 2. Eliminar RPCs nuevas de M2b y firmas ampliadas
DROP FUNCTION IF EXISTS public.reencolar_ticket_impresion_v1(bigint);
DROP FUNCTION IF EXISTS public.reportar_error_impresion_v1(bigint, text, text);
DROP FUNCTION IF EXISTS public.confirmar_ticket_impreso_v1(bigint[], text, text);
DROP FUNCTION IF EXISTS public.reclamar_tickets_impresion_v1(text, text[], integer, integer);
DROP FUNCTION IF EXISTS public.kds_avanzar_ronda_estacion_v1(bigint, integer, text, text, text);
DROP FUNCTION IF EXISTS public.kds_avanzar_estado_item_v1(bigint, text, text);
DROP FUNCTION IF EXISTS public.obtener_cola_kds_v1(text, boolean);
DROP FUNCTION IF EXISTS public.actualizar_configuracion_operativa_v1(boolean, boolean, text);
DROP FUNCTION IF EXISTS public.cambiar_servicio_o_mesa_orden_v1(bigint, bigint, bigint, text, smallint, text, text, numeric, numeric, numeric);
DROP FUNCTION IF EXISTS public.cambiar_estado_mesa_manual_v1(bigint, text);
DROP FUNCTION IF EXISTS public.admin_gestionar_mesa_v1(text, bigint, jsonb);
DROP FUNCTION IF EXISTS public.rotar_token_qr_mesa_v1(bigint);
DROP FUNCTION IF EXISTS public.obtener_qr_mesas_v1(bigint);
DROP FUNCTION IF EXISTS public.resolver_mesa_por_token_qr(text);

DROP FUNCTION IF EXISTS public.cobrar_ordenes_masivo_v1(bigint[], bigint, boolean);
DROP FUNCTION IF EXISTS public.registrar_pago_orden_v1(bigint, jsonb, bigint, boolean);
DROP FUNCTION IF EXISTS public.create_public_order_request_v1(jsonb, bigint, text, text, text, text, bigint, jsonb, jsonb, text);

DROP FUNCTION IF EXISTS privado.extraer_bucket_qr();
DROP TABLE IF EXISTS privado.qr_lookup_rate_limit;

-- 3. Restaurar verbatim las funciones modificadas con sus ACLs originales de producción
-- === create_public_order_request_v1(p_client_info jsonb, p_tipo_servicio_id bigint, p_numero_mesa text, p_direccion_entrega text, p_referencias text, p_nota_general text, p_metodo_pago_id bigint, p_location jsonb, p_items jsonb) ===
CREATE OR REPLACE FUNCTION public.create_public_order_request_v1(p_client_info jsonb DEFAULT '{}'::jsonb, p_tipo_servicio_id bigint DEFAULT NULL::bigint, p_numero_mesa text DEFAULT NULL::text, p_direccion_entrega text DEFAULT NULL::text, p_referencias text DEFAULT NULL::text, p_nota_general text DEFAULT NULL::text, p_metodo_pago_id bigint DEFAULT NULL::bigint, p_location jsonb DEFAULT NULL::jsonb, p_items jsonb DEFAULT '[]'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  c_max_items constant int := 30;
  c_max_item_qty constant int := 25;

  v_auth_cliente_id bigint := NULL;
  v_nombre text;
  v_telefono text;
  v_telefono_digits text;
  v_email text;
  v_cliente_dir text;
  v_cliente_id bigint := NULL;
  v_safe_email text;
  v_safe_phone text;

  v_numero_mesa text;
  v_direccion_entrega text;
  v_referencias text;
  v_nota_general text;
  v_final_nota text;
  v_lat numeric(10, 7) := NULL;
  v_lng numeric(10, 7) := NULL;
  v_acc numeric(10, 2) := NULL;

  v_item jsonb;
  v_mod_elem jsonb;
  v_items_count int;
  v_producto_id bigint;
  v_variante_id bigint;
  v_price_type text;
  v_prod_nombre text;
  v_var_nombre text;
  v_snapshot_nombre text;
  v_cantidad int;
  v_item_nota text;
  v_base_price numeric(12, 2);
  v_val_mods jsonb;
  v_mods_unit_total numeric(12, 2);
  v_unit_price numeric(12, 2);
  v_line_total numeric(12, 2);
  v_order_total numeric(12, 2) := 0;

  v_lineas_resueltas jsonb := '[]'::jsonb;
  v_linea jsonb;
  v_request_id bigint;
  v_request_code text;
  v_request_item_id bigint;
BEGIN
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'INVALID_ITEMS', 'message', 'El formato de los productos del pedido no es válido.');
  END IF;

  v_items_count := jsonb_array_length(p_items);
  IF v_items_count <= 0 THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'EMPTY_ORDER', 'message', 'El pedido debe contener al menos un producto.');
  END IF;

  IF v_items_count > c_max_items THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'MAX_ITEMS_EXCEEDED', 'message', 'El pedido excede el límite máximo permitido de productos por solicitud.');
  END IF;

  IF p_tipo_servicio_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.tipos_servicio ts WHERE ts.id = p_tipo_servicio_id) THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'INVALID_SERVICE_TYPE', 'message', 'El tipo de servicio seleccionado no es válido.');
  END IF;

  IF p_metodo_pago_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.metodos_pago mp WHERE mp.id = p_metodo_pago_id) THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'INVALID_PAYMENT_METHOD', 'message', 'El método de pago seleccionado no es válido.');
  END IF;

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
    RETURN jsonb_build_object('status', 'error', 'error_code', 'INVALID_INPUT_LENGTH', 'message', 'Uno o más campos de texto exceden la longitud máxima permitida.');
  END IF;

  IF v_telefono IS NOT NULL THEN
    v_telefono_digits := pg_catalog.regexp_replace(v_telefono, '[^0-9]', '', 'g');
    IF v_telefono !~ '^[+0-9() -]{7,20}$'
       OR pg_catalog.char_length(v_telefono_digits) < 7
       OR pg_catalog.char_length(v_telefono_digits) > 15 THEN
      RETURN jsonb_build_object('status', 'error', 'error_code', 'INVALID_PHONE', 'message', 'El formato del número telefónico no es válido.');
    END IF;
  END IF;

  IF p_location IS NOT NULL AND jsonb_typeof(p_location) = 'object' THEN
    IF (p_location->>'latitude') IS NOT NULL AND (p_location->>'longitude') IS NOT NULL THEN
      v_lat := (p_location->>'latitude')::numeric(10, 7);
      v_lng := (p_location->>'longitude')::numeric(10, 7);
      IF v_lat < -90 OR v_lat > 90 OR v_lng < -180 OR v_lng > 180 THEN
        RETURN jsonb_build_object('status', 'error', 'error_code', 'INVALID_LOCATION', 'message', 'Las coordenadas de ubicación no son válidas.');
      END IF;
    END IF;

    IF (p_location->>'accuracy') IS NOT NULL THEN
      v_acc := (p_location->>'accuracy')::numeric(10, 2);
      IF v_acc < 0 OR v_acc > 100000 THEN
        v_acc := NULL;
      END IF;
    END IF;
  END IF;

  -- Pre-validación y resolución en una sola pasada contra catálogo público
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    IF jsonb_typeof(v_item) <> 'object' THEN
      RETURN jsonb_build_object('status', 'error', 'error_code', 'INVALID_ITEM_FORMAT', 'message', 'El formato de uno de los productos no es válido.');
    END IF;

    IF (v_item->>'cantidad') IS NULL OR (v_item->>'cantidad') !~ '^[0-9]+$' THEN
      RETURN jsonb_build_object('status', 'error', 'error_code', 'INVALID_QUANTITY', 'message', 'La cantidad de cada producto debe ser un número entero válido.');
    END IF;

    v_cantidad := (v_item->>'cantidad')::int;
    IF v_cantidad < 1 OR v_cantidad > c_max_item_qty THEN
      RETURN jsonb_build_object('status', 'error', 'error_code', 'INVALID_QUANTITY', 'message', 'La cantidad por producto debe estar entre 1 y 25 unidades.');
    END IF;

    v_item_nota := NULLIF(pg_catalog.btrim(COALESCE(v_item->>'nota', '')), '');
    IF v_item_nota IS NOT NULL AND pg_catalog.char_length(v_item_nota) > 250 THEN
      RETURN jsonb_build_object('status', 'error', 'error_code', 'INVALID_INPUT_LENGTH', 'message', 'La nota de uno de los productos excede la longitud máxima permitida.');
    END IF;

    v_producto_id := NULL;
    IF COALESCE(v_item->>'producto_id', v_item->>'product_id', '') ~ '^[0-9]+$' THEN
      v_producto_id := COALESCE(v_item->>'producto_id', v_item->>'product_id')::bigint;
    END IF;

    v_variante_id := NULL;
    IF COALESCE(v_item->>'variante_id', v_item->'variante'->>'id', '') ~ '^[0-9]+$' THEN
      v_variante_id := COALESCE(v_item->>'variante_id', v_item->'variante'->>'id')::bigint;
    END IF;

    IF v_producto_id IS NULL THEN
      RETURN jsonb_build_object('status', 'error', 'error_code', 'PRODUCT_NOT_AVAILABLE', 'message', 'Uno o más productos seleccionados no son válidos o no están disponibles.');
    END IF;

    SELECT p.price_type,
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
      RETURN jsonb_build_object('status', 'error', 'error_code', 'PRODUCT_NOT_AVAILABLE', 'message', 'Uno o más productos seleccionados no están disponibles actualmente.');
    END IF;

    IF v_price_type = 'variants' OR v_variante_id IS NOT NULL THEN
      IF v_variante_id IS NULL THEN
        RETURN jsonb_build_object('status', 'error', 'error_code', 'VARIANT_REQUIRED', 'message', 'Debes seleccionar una variante válida para el producto.');
      END IF;

      SELECT pv.nombre,
             GREATEST(0::numeric, pv.precio - COALESCE(pv.descuento, 0::numeric))
      INTO v_var_nombre, v_base_price
      FROM public.producto_variantes pv
      WHERE pv.id = v_variante_id
        AND pv.producto_id = v_producto_id
        AND pv.disponible = true;

      IF NOT FOUND OR v_base_price IS NULL THEN
        RETURN jsonb_build_object('status', 'error', 'error_code', 'PRODUCT_NOT_AVAILABLE', 'message', 'La variante seleccionada no está disponible actualmente.');
      END IF;
      v_snapshot_nombre := v_prod_nombre || ' (' || v_var_nombre || ')';
    ELSE
      IF v_base_price IS NULL THEN
        RETURN jsonb_build_object('status', 'error', 'error_code', 'PRODUCT_NOT_AVAILABLE', 'message', 'El producto seleccionado no tiene un precio activo.');
      END IF;
      v_snapshot_nombre := v_prod_nombre;
    END IF;

    v_val_mods := privado.validar_modificadores_item(v_producto_id, v_item->'modificadores', true);
    IF NOT COALESCE((v_val_mods->>'ok')::boolean, false) THEN
      RETURN jsonb_build_object(
        'status', 'error',
        'error_code', v_val_mods->>'error_code',
        'message', v_val_mods->>'message'
      );
    END IF;

    v_mods_unit_total := (v_val_mods->>'mods_unit_total')::numeric(12,2);
    v_unit_price := v_base_price + v_mods_unit_total;
    v_line_total := v_cantidad * v_unit_price;
    v_order_total := v_order_total + v_line_total;

    v_lineas_resueltas := v_lineas_resueltas || jsonb_build_array(
      jsonb_build_object(
        'producto_id', v_producto_id,
        'variante_id', v_variante_id,
        'nombre_producto', v_snapshot_nombre,
        'cantidad', v_cantidad,
        'precio_unitario', v_unit_price,
        'total', v_line_total,
        'nota', v_item_nota,
        'modificadores', v_val_mods->'mods_resueltos'
      )
    );
  END LOOP;

  -- Resolución segura de cliente:
  -- A) Si existe sesión activa de cliente autenticado, vincular directamente a su propia ficha
  --    (nunca guarda GPS en clientes; solo completa dirección/referencias/teléfono si no choca).
  v_auth_cliente_id := (SELECT privado.cliente_id_actual());

  IF v_auth_cliente_id IS NOT NULL THEN
    v_cliente_id := v_auth_cliente_id;

    v_safe_phone := NULL;
    IF v_telefono_digits IS NOT NULL AND NOT EXISTS (
      SELECT 1
      FROM public.clientes c_acc
      WHERE c_acc.telefono_normalizado = v_telefono_digits
        AND c_acc.usuario_id IS NOT NULL
        AND c_acc.id <> v_cliente_id
    ) THEN
      v_safe_phone := v_telefono;
    END IF;

    UPDATE public.clientes
    SET nombre = CASE
          WHEN NULLIF(pg_catalog.btrim(COALESCE(nombre, '')), '') IS NULL
               OR pg_catalog.btrim(nombre) = 'Cliente' THEN COALESCE(v_nombre, nombre)
          ELSE nombre
        END,
        telefono = COALESCE(NULLIF(pg_catalog.btrim(COALESCE(telefono, '')), ''), v_safe_phone),
        direccion = COALESCE(NULLIF(pg_catalog.btrim(COALESCE(direccion, '')), ''), v_cliente_dir, v_direccion_entrega),
        referencias_habituales = COALESCE(NULLIF(pg_catalog.btrim(COALESCE(referencias_habituales, '')), ''), v_referencias)
    WHERE id = v_cliente_id;

  -- B) Invitado / no-cliente: únicamente puede operar sobre filas huérfanas (usuario_id IS NULL)
  ELSIF v_telefono IS NOT NULL THEN
    PERFORM pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtext('clientes_invitado_phone:' || v_telefono_digits)
    );

    SELECT c.id INTO v_cliente_id
    FROM public.clientes c
    WHERE c.telefono_normalizado = v_telefono_digits
      AND c.usuario_id IS NULL
    ORDER BY c.id ASC
    LIMIT 1
    FOR UPDATE;

    v_safe_email := NULL;
    IF v_email IS NOT NULL AND NOT EXISTS (
      SELECT 1
      FROM public.clientes c2
      WHERE pg_catalog.lower(pg_catalog.btrim(c2.email)) = pg_catalog.lower(v_email)
        AND (v_cliente_id IS NULL OR c2.id <> v_cliente_id)
    ) THEN
      v_safe_email := v_email;
    END IF;

    IF v_cliente_id IS NOT NULL THEN
      UPDATE public.clientes
      SET nombre = COALESCE(v_nombre, nombre),
          email = COALESCE(v_safe_email, email),
          direccion = COALESCE(v_cliente_dir, v_direccion_entrega, direccion),
          referencias_habituales = COALESCE(v_referencias, referencias_habituales)
      WHERE id = v_cliente_id;
    ELSE
      INSERT INTO public.clientes (nombre, telefono, email, direccion, referencias_habituales)
      VALUES (
        COALESCE(v_nombre, 'Cliente'),
        v_telefono,
        v_safe_email,
        COALESCE(v_cliente_dir, v_direccion_entrega),
        v_referencias
      )
      RETURNING id INTO v_cliente_id;
    END IF;
  END IF;

  v_final_nota := COALESCE(v_nota_general, '');
  IF v_nombre IS NOT NULL AND v_telefono IS NULL AND v_auth_cliente_id IS NULL THEN
    IF v_final_nota <> '' THEN
      v_final_nota := 'Cliente: ' || v_nombre || ' | ' || v_final_nota;
    ELSE
      v_final_nota := 'Cliente: ' || v_nombre;
    END IF;
  END IF;
  v_final_nota := NULLIF(v_final_nota, '');

  INSERT INTO public.order_requests (
    cliente_id, estado, total, nota_general, tipo_servicio_id, numero_mesa,
    direccion_entrega, referencias, metodo_pago_id, latitude, longitude, accuracy, expira_en
  )
  VALUES (
    v_cliente_id, 'pending', v_order_total, v_final_nota, p_tipo_servicio_id, v_numero_mesa,
    v_direccion_entrega, v_referencias, p_metodo_pago_id, v_lat, v_lng, v_acc, now() + interval '2 hours'
  )
  RETURNING id, request_code INTO v_request_id, v_request_code;

  FOR v_linea IN SELECT * FROM jsonb_array_elements(v_lineas_resueltas) LOOP
    INSERT INTO public.order_request_items (
      request_id, producto_id, variante_id, nombre_producto, cantidad, precio_unitario, total, nota
    )
    VALUES (
      v_request_id,
      (v_linea->>'producto_id')::bigint,
      NULLIF(v_linea->>'variante_id', '')::bigint,
      v_linea->>'nombre_producto',
      (v_linea->>'cantidad')::int,
      (v_linea->>'precio_unitario')::numeric(12,2),
      (v_linea->>'total')::numeric(12,2),
      v_linea->>'nota'
    )
    RETURNING id INTO v_request_item_id;

    FOR v_mod_elem IN SELECT * FROM jsonb_array_elements(v_linea->'modificadores') LOOP
      INSERT INTO public.order_request_item_modificadores (
        request_item_id, modificador_id, nombre_modificador, cantidad, precio_unitario
      )
      VALUES (
        v_request_item_id,
        (v_mod_elem->>'modificador_id')::bigint,
        v_mod_elem->>'nombre_modificador',
        (v_mod_elem->>'cantidad')::int,
        (v_mod_elem->>'precio_unitario')::numeric(12,2)
      );
    END LOOP;
  END LOOP;

  RETURN jsonb_build_object(
    'status', 'success',
    'request_id', v_request_id,
    'request_code', v_request_code,
    'total', v_order_total
  );
END;
$function$;

-- === accept_order_request(p_request_id bigint, p_metodo_pago_id bigint, p_turno_id bigint) ===
CREATE OR REPLACE FUNCTION public.accept_order_request(p_request_id bigint, p_metodo_pago_id bigint, p_turno_id bigint DEFAULT NULL::bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_req record;
  v_order_id bigint;
  v_numero_orden int;
  v_item record;
  v_new_item_id bigint;
  v_mod record;
  v_final_metodo_pago_id bigint;
  v_open_turno_caja_id bigint;
BEGIN
  IF v_uid IS NULL
     OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente', 'cajero', 'mesero'])) THEN
    RAISE EXCEPTION 'Permisos de personal POS requeridos para aceptar solicitudes de pedido.'
      USING ERRCODE = '42501';
  END IF;

  IF p_turno_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.turnos t WHERE t.id = p_turno_id
  ) THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'SHIFT_INVALID', 'message', 'Turno seleccionado inválido.');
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

  SELECT tc.id INTO v_open_turno_caja_id
  FROM public.turnos_caja tc
  WHERE tc.usuario_apertura_id = v_uid
    AND tc.estado = 'abierto'
  ORDER BY tc.abierto_en DESC
  LIMIT 1;

  INSERT INTO public.orders (
    cliente_id, fecha_creacion, subtotal, total, propina, estado_pedido, estado_pago,
    metodo_pago_id, tipo_servicio_id, turno_id, turno_caja_id, creado_por,
    nota_general, numero_mesa, direccion_entrega, referencias, latitude, longitude, accuracy, client_request_id
  )
  VALUES (
    v_req.cliente_id, now(), v_req.total, v_req.total, 0, 'confirmado', 'pendiente',
    v_final_metodo_pago_id, v_req.tipo_servicio_id, p_turno_id, v_open_turno_caja_id, v_uid,
    v_req.nota_general, v_req.numero_mesa, v_req.direccion_entrega, v_req.referencias,
    v_req.latitude, v_req.longitude, v_req.accuracy, v_req.request_code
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
    'request_code', v_req.request_code,
    'turno_caja_id', v_open_turno_caja_id
  );
END;
$function$;

-- === rechazar_solicitud_pedido_v1(p_request_id bigint, p_motivo_rechazo text) ===
CREATE OR REPLACE FUNCTION public.rechazar_solicitud_pedido_v1(p_request_id bigint, p_motivo_rechazo text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_req public.order_requests%ROWTYPE;
  v_motivo text;
BEGIN
  IF (SELECT auth.uid()) IS NULL
     OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente', 'cajero', 'mesero'])) THEN
    RAISE EXCEPTION 'Permisos de personal POS requeridos para rechazar solicitudes web.'
      USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_req
  FROM public.order_requests
  WHERE id = p_request_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'REQUEST_NOT_FOUND', 'message', 'Solicitud no encontrada.');
  END IF;

  IF v_req.estado <> 'pending' THEN
    RETURN jsonb_build_object(
      'status', 'error',
      'error_code', 'REQUEST_NOT_PENDING',
      'message', 'La solicitud ya fue procesada o expiró (estado actual: ' || v_req.estado || ').'
    );
  END IF;

  v_motivo := COALESCE(
    NULLIF(pg_catalog.left(pg_catalog.btrim(COALESCE(p_motivo_rechazo, '')), 250), ''),
    'Rechazada en caja'
  );

  UPDATE public.order_requests
  SET estado = 'rejected',
      motivo_rechazo = v_motivo
  WHERE id = p_request_id;

  RETURN jsonb_build_object(
    'status', 'success',
    'request_id', p_request_id,
    'estado', 'rejected',
    'motivo_rechazo', v_motivo
  );
END;
$function$;

-- === actualizar_estado_pedido_v1(p_order_id bigint, p_estado_pedido text) ===
CREATE OR REPLACE FUNCTION public.actualizar_estado_pedido_v1(p_order_id bigint, p_estado_pedido text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_order public.orders%ROWTYPE;
  v_es_supervisor boolean;
BEGIN
  IF (SELECT auth.uid()) IS NULL
     OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente', 'cajero', 'mesero'])) THEN
    RAISE EXCEPTION 'Permisos de personal POS requeridos para actualizar el estado del pedido.'
      USING ERRCODE = '42501';
  END IF;

  IF p_order_id IS NULL THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_NOT_FOUND', 'message', 'Orden inválida.');
  END IF;

  IF p_estado_pedido = 'cancelado' THEN
    RETURN jsonb_build_object(
      'status', 'error',
      'error_code', 'USE_CANCEL_ORDER_RPC',
      'message', 'Las cancelaciones deben ejecutarse mediante cancelar_orden_v1 con motivo registrado.'
    );
  END IF;

  IF p_estado_pedido IS NULL OR p_estado_pedido NOT IN ('pendiente', 'confirmado', 'entregado') THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'INVALID_ORDER_STATUS', 'message', 'Estado de pedido inválido.');
  END IF;

  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_NOT_FOUND', 'message', 'Orden no encontrada.');
  END IF;

  v_es_supervisor := (SELECT privado.tiene_rol(ARRAY['admin', 'gerente']));

  IF v_order.estado_pedido = 'cancelado' THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_CANCELLED', 'message', 'No se puede cambiar el estado de una orden cancelada.');
  END IF;

  IF NOT v_es_supervisor AND v_order.estado_pedido = 'entregado' AND p_estado_pedido <> 'entregado' THEN
    RETURN jsonb_build_object(
      'status', 'error',
      'error_code', 'ORDER_ALREADY_DELIVERED',
      'message', 'Solo gerencia o administración pueden reabrir una orden ya entregada.'
    );
  END IF;

  IF NOT v_es_supervisor AND v_order.estado_pago IN ('pagado', 'parcial') AND (
    p_estado_pedido = 'pendiente'
    OR (
      CASE v_order.estado_pedido WHEN 'pendiente' THEN 1 WHEN 'confirmado' THEN 2 WHEN 'entregado' THEN 3 ELSE 0 END
      >
      CASE p_estado_pedido WHEN 'pendiente' THEN 1 WHEN 'confirmado' THEN 2 WHEN 'entregado' THEN 3 ELSE 0 END
    )
  ) THEN
    RETURN jsonb_build_object(
      'status', 'error',
      'error_code', 'ORDER_ALREADY_PAID',
      'message', 'La orden ya tiene cobros registrados; solo gerencia o administración pueden retroceder su estado.'
    );
  END IF;

  UPDATE public.orders
  SET estado_pedido = p_estado_pedido,
      fecha_cierre = CASE
        WHEN p_estado_pedido = 'entregado' THEN COALESCE(v_order.fecha_cierre, now())
        WHEN p_estado_pedido IN ('pendiente', 'confirmado') THEN NULL
        ELSE v_order.fecha_cierre
      END
  WHERE id = p_order_id;

  RETURN jsonb_build_object(
    'status', 'success',
    'order_id', p_order_id,
    'estado_pedido', p_estado_pedido
  );
END;
$function$;

-- === actualizar_estado_pedido_masivo_v1(p_order_ids bigint[], p_estado_pedido text) ===
CREATE OR REPLACE FUNCTION public.actualizar_estado_pedido_masivo_v1(p_order_ids bigint[], p_estado_pedido text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_es_supervisor boolean;
  v_order public.orders%ROWTYPE;
  v_updated_ids bigint[] := ARRAY[]::bigint[];
  v_updated_count int := 0;
  v_skipped_cancelled int := 0;
  v_skipped_delivered int := 0;
  v_skipped_paid int := 0;
BEGIN
  IF (SELECT auth.uid()) IS NULL
     OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente', 'cajero', 'mesero'])) THEN
    RAISE EXCEPTION 'Permisos de personal POS requeridos para actualización masiva de pedidos.'
      USING ERRCODE = '42501';
  END IF;

  IF p_order_ids IS NULL OR COALESCE(pg_catalog.cardinality(p_order_ids), 0) = 0 THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'EMPTY_ORDER_IDS', 'message', 'Debes seleccionar al menos una orden.');
  END IF;

  IF pg_catalog.array_ndims(p_order_ids) <> 1 THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'INVALID_ORDER_IDS', 'message', 'La lista de órdenes debe ser un arreglo unidimensional.');
  END IF;

  IF pg_catalog.cardinality(p_order_ids) > 200 THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_IDS_LIMIT_EXCEEDED', 'message', 'Se excedió el límite de órdenes por operación masiva.');
  END IF;

  IF p_estado_pedido = 'cancelado' THEN
    RETURN jsonb_build_object(
      'status', 'error',
      'error_code', 'USE_CANCEL_ORDER_RPC',
      'message', 'Las cancelaciones deben ejecutarse individualmente con cancelar_orden_v1.'
    );
  END IF;

  IF p_estado_pedido IS NULL OR p_estado_pedido NOT IN ('pendiente', 'confirmado', 'entregado') THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'INVALID_ORDER_STATUS', 'message', 'Estado de pedido inválido.');
  END IF;

  v_es_supervisor := (SELECT privado.tiene_rol(ARRAY['admin', 'gerente']));

  FOR v_order IN
    SELECT o.*
    FROM public.orders o
    WHERE o.id IN (SELECT DISTINCT u_id FROM pg_catalog.unnest(p_order_ids) AS u_id WHERE u_id IS NOT NULL)
    ORDER BY o.id ASC
    FOR UPDATE
  LOOP
    IF v_order.estado_pedido = 'cancelado' THEN
      v_skipped_cancelled := v_skipped_cancelled + 1;
      CONTINUE;
    END IF;

    IF NOT v_es_supervisor AND v_order.estado_pedido = 'entregado' AND p_estado_pedido <> 'entregado' THEN
      v_skipped_delivered := v_skipped_delivered + 1;
      CONTINUE;
    END IF;

    IF NOT v_es_supervisor AND v_order.estado_pago IN ('pagado', 'parcial') AND (
      p_estado_pedido = 'pendiente'
      OR (
        CASE v_order.estado_pedido WHEN 'pendiente' THEN 1 WHEN 'confirmado' THEN 2 WHEN 'entregado' THEN 3 ELSE 0 END
        >
        CASE p_estado_pedido WHEN 'pendiente' THEN 1 WHEN 'confirmado' THEN 2 WHEN 'entregado' THEN 3 ELSE 0 END
      )
    ) THEN
      v_skipped_paid := v_skipped_paid + 1;
      CONTINUE;
    END IF;

    UPDATE public.orders
    SET estado_pedido = p_estado_pedido,
        fecha_cierre = CASE
          WHEN p_estado_pedido = 'entregado' THEN COALESCE(v_order.fecha_cierre, now())
          WHEN p_estado_pedido IN ('pendiente', 'confirmado') THEN NULL
          ELSE v_order.fecha_cierre
        END
    WHERE id = v_order.id;

    v_updated_ids := array_append(v_updated_ids, v_order.id);
    v_updated_count := v_updated_count + 1;
  END LOOP;

  IF v_updated_count = 0 THEN
    IF v_skipped_cancelled > 0 THEN
      RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_CANCELLED', 'message', 'Las órdenes seleccionadas están canceladas.');
    ELSIF v_skipped_delivered > 0 THEN
      RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_ALREADY_DELIVERED', 'message', 'Las órdenes entregadas solo pueden reabrirse por gerencia o administración.');
    ELSIF v_skipped_paid > 0 THEN
      RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_ALREADY_PAID', 'message', 'Las órdenes con cobros registrados solo pueden retrocederse por gerencia o administración.');
    END IF;
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_NOT_FOUND', 'message', 'No se encontraron órdenes válidas para actualizar.');
  END IF;

  RETURN jsonb_build_object(
    'status', 'success',
    'updated_count', v_updated_count,
    'updated_ids', v_updated_ids,
    'skipped_cancelled', v_skipped_cancelled,
    'skipped_delivered', v_skipped_delivered,
    'skipped_paid', v_skipped_paid
  );
END;
$function$;

-- === registrar_pago_orden_v1(p_order_id bigint, p_pagos jsonb, p_turno_caja_id bigint) ===
CREATE OR REPLACE FUNCTION public.registrar_pago_orden_v1(p_order_id bigint, p_pagos jsonb, p_turno_caja_id bigint DEFAULT NULL::bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_rol text;
  v_shift_res jsonb;
  v_turno_caja_id bigint;
  v_order public.orders%ROWTYPE;
  v_neto numeric(12,2);
  v_saldo_pendiente numeric(12,2);
  v_elem jsonb;
  v_metodo_id bigint;
  v_mp_nombre text;
  v_tipo_cuenta text;
  v_monto numeric(12,2);
  v_propina numeric(12,2);
  v_recibido numeric(12,2);
  v_cambio numeric(12,2);
  v_comensal smallint;
  v_ref text;
  v_lote_monto numeric(12,2) := 0;
  v_cambio_total numeric(12,2) := 0;
  v_ef_add numeric(12,2) := 0;
  v_tj_add numeric(12,2) := 0;
  v_tr_add numeric(12,2) := 0;
  v_prop_add numeric(12,2) := 0;
  v_metodo_principal bigint;
  v_pagos_resueltos jsonb := '[]'::jsonb;
  v_pago_row jsonb;
  v_pago_id bigint;
  v_pagos_ids bigint[] := ARRAY[]::bigint[];
  v_updated_order public.orders%ROWTYPE;
BEGIN
  IF v_uid IS NULL OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente', 'cajero', 'mesero'])) THEN
    RAISE EXCEPTION 'Permisos de personal POS requeridos para registrar pagos.'
      USING ERRCODE = '42501';
  END IF;

  v_rol := privado.rol_actual_activo();

  IF p_order_id IS NULL THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_NOT_FOUND', 'message', 'Orden inválida.');
  END IF;

  IF p_pagos IS NULL OR jsonb_typeof(p_pagos) <> 'array' OR jsonb_array_length(p_pagos) = 0 THEN
    RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'EMPTY_PAYMENTS', 'message', 'Debes registrar al menos una línea de pago.');
  END IF;

  IF jsonb_array_length(p_pagos) > 20 THEN
    RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'MAX_PAYMENTS_EXCEEDED', 'message', 'Máximo 20 pagos por operación.');
  END IF;

  SELECT * INTO v_order
  FROM public.orders o
  WHERE o.id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_NOT_FOUND', 'message', 'Orden no encontrada.');
  END IF;

  IF v_order.estado_pedido = 'cancelado' THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_CANCELLED', 'message', 'No se puede cobrar una orden cancelada.');
  END IF;

  IF v_order.estado_pago = 'reembolsado' THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_REFUNDED', 'message', 'La orden fue reembolsada y no admite cobros.');
  END IF;

  IF v_order.estado_pago = 'pagado' THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_ALREADY_PAID', 'message', 'Esta orden ya se encuentra liquidada en su totalidad.');
  END IF;

  -- Opción A: turno_caja abierto obligatorio para TODO cobro (Efectivo, Tarjeta, Transferencia)
  v_shift_res := privado.resolver_turno_caja_abierto(p_turno_caja_id);
  IF NOT COALESCE((v_shift_res->>'ok')::boolean, false) THEN
    RETURN jsonb_build_object(
      'status', 'error',
      'error_code', v_shift_res->>'error_code',
      'message', v_shift_res->>'message'
    );
  END IF;
  v_turno_caja_id := (v_shift_res->>'turno_caja_id')::bigint;

  -- Recalcular base autoritativa antes de aceptar pagos
  v_order := privado.recalcular_orden_financiera(p_order_id);
  v_neto := GREATEST(
    0::numeric(12,2),
    COALESCE(v_order.subtotal, 0) - COALESCE(v_order.total_descuentos, 0)
    + COALESCE(v_order.costo_envio, 0) + COALESCE(v_order.cargo_servicio, 0) + COALESCE(v_order.total_impuestos, 0)
  );
  v_saldo_pendiente := GREATEST(0::numeric(12,2), v_neto - COALESCE(v_order.total_pagado, 0));

  IF v_saldo_pendiente <= 0 THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_ALREADY_PAID', 'message', 'La orden no tiene saldo pendiente por cobrar.');
  END IF;

  FOR v_elem IN SELECT * FROM jsonb_array_elements(p_pagos) LOOP
    IF jsonb_typeof(v_elem) <> 'object' THEN
      RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_PAYMENT_FORMAT', 'message', 'Formato de pago inválido.');
    END IF;

    IF COALESCE(v_elem->>'metodo_pago_id', '') !~ '^[0-9]+$' THEN
      RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'PAYMENT_METHOD_INVALID', 'message', 'Método de pago inválido.');
    END IF;
    v_metodo_id := (v_elem->>'metodo_pago_id')::bigint;

    SELECT mp.nombre, cf.tipo_cuenta
    INTO v_mp_nombre, v_tipo_cuenta
    FROM public.metodos_pago mp
    LEFT JOIN public.cuentas_financieras cf ON cf.id = mp.cuenta_financiera_id
    WHERE mp.id = v_metodo_id
      AND mp.activo = true
      AND mp.disponible_pos = true;

    IF NOT FOUND THEN
      RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'PAYMENT_METHOD_INVALID', 'message', 'Método de pago inválido o deshabilitado en POS.');
    END IF;

    BEGIN
      v_monto := (v_elem->>'monto')::numeric;
      v_propina := COALESCE(NULLIF(v_elem->>'propina', '')::numeric, 0);
      v_recibido := NULLIF(v_elem->>'monto_recibido', '')::numeric;
    EXCEPTION WHEN OTHERS THEN
      RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_PAYMENT_AMOUNT', 'message', 'Los importes del pago deben ser numéricos válidos.');
    END;

    IF v_monto IS NULL OR v_monto = 'NaN'::numeric OR v_monto = 'Infinity'::numeric OR v_monto = '-Infinity'::numeric OR v_monto <= 0 THEN
      RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_PAYMENT_AMOUNT', 'message', 'Cada pago aplicado debe ser mayor a $0.00.');
    END IF;
    v_monto := pg_catalog.round(v_monto, 2);

    IF v_propina = 'NaN'::numeric OR v_propina = 'Infinity'::numeric OR v_propina = '-Infinity'::numeric OR v_propina < 0 THEN
      RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_TIP', 'message', 'La propina no puede ser negativa.');
    END IF;
    v_propina := pg_catalog.round(v_propina, 2);

    IF v_recibido IS NOT NULL AND (v_recibido = 'NaN'::numeric OR v_recibido = 'Infinity'::numeric OR v_recibido = '-Infinity'::numeric OR v_recibido < 0) THEN
      RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_PAYMENT_AMOUNT', 'message', 'El monto recibido es inválido.');
    END IF;

    IF v_tipo_cuenta = 'efectivo' OR pg_catalog.lower(v_mp_nombre) LIKE '%efectivo%' THEN
      IF v_recibido IS NOT NULL THEN
        v_recibido := pg_catalog.round(v_recibido, 2);
        IF v_recibido < (v_monto + v_propina) THEN
          RETURN jsonb_build_object(
            'status', 'validation_error',
            'error_code', 'INSUFFICIENT_AMOUNT_RECEIVED',
            'message', 'El efectivo recibido es menor al total a cobrar (monto + propina).'
          );
        END IF;
        v_cambio := pg_catalog.round(v_recibido - (v_monto + v_propina), 2);
      ELSE
        v_recibido := pg_catalog.round(v_monto + v_propina, 2);
        v_cambio := 0;
      END IF;
      v_ef_add := v_ef_add + v_monto;
    ELSE
      v_cambio := 0;
      v_recibido := COALESCE(pg_catalog.round(v_recibido, 2), pg_catalog.round(v_monto + v_propina, 2));
      IF v_tipo_cuenta = 'terminal_pos' OR pg_catalog.lower(v_mp_nombre) LIKE '%tarjeta%' THEN
        v_tj_add := v_tj_add + v_monto;
      ELSE
        v_tr_add := v_tr_add + v_monto;
      END IF;
    END IF;

    v_comensal := NULL;
    IF NULLIF(pg_catalog.btrim(COALESCE(v_elem->>'numero_comensal', '')), '') IS NOT NULL THEN
      IF (v_elem->>'numero_comensal') !~ '^[0-9]+$' OR (v_elem->>'numero_comensal')::int < 1 OR (v_elem->>'numero_comensal')::int > 100 THEN
        RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_GUEST_NUMBER', 'message', 'Número de comensal inválido.');
      END IF;
      v_comensal := (v_elem->>'numero_comensal')::smallint;
    END IF;

    v_ref := NULLIF(pg_catalog.left(pg_catalog.btrim(COALESCE(v_elem->>'referencia_externa', '')), 120), '');

    v_lote_monto := v_lote_monto + v_monto;
    v_prop_add := v_prop_add + v_propina;
    v_cambio_total := v_cambio_total + v_cambio;
    IF v_metodo_principal IS NULL THEN
      v_metodo_principal := v_metodo_id;
    END IF;

    v_pagos_resueltos := v_pagos_resueltos || jsonb_build_array(
      jsonb_build_object(
        'metodo_pago_id', v_metodo_id,
        'monto', v_monto,
        'propina', v_propina,
        'monto_recibido', v_recibido,
        'cambio_entregado', v_cambio,
        'numero_comensal', v_comensal,
        'referencia_externa', v_ref
      )
    );
  END LOOP;

  IF v_lote_monto > v_saldo_pendiente THEN
    RETURN jsonb_build_object(
      'status', 'validation_error',
      'error_code', 'OVERPAYMENT_NOT_ALLOWED',
      'message', format('El monto a cobrar ($%s) supera el saldo pendiente de la cuenta ($%s).', v_lote_monto, v_saldo_pendiente)
    );
  END IF;

  FOR v_pago_row IN SELECT * FROM jsonb_array_elements(v_pagos_resueltos) LOOP
    INSERT INTO public.pagos_pedido (
      sucursal_id, order_id, turno_caja_id, metodo_pago_id, registrado_por,
      tipo_transaccion, numero_comensal, monto, propina, monto_recibido, cambio_entregado,
      referencia_externa, estado
    )
    VALUES (
      v_order.sucursal_id,
      p_order_id,
      v_turno_caja_id,
      (v_pago_row->>'metodo_pago_id')::bigint,
      v_uid,
      'cobro',
      NULLIF(v_pago_row->>'numero_comensal', '')::smallint,
      (v_pago_row->>'monto')::numeric(12,2),
      (v_pago_row->>'propina')::numeric(12,2),
      NULLIF(v_pago_row->>'monto_recibido', '')::numeric(12,2),
      (v_pago_row->>'cambio_entregado')::numeric(12,2),
      NULLIF(v_pago_row->>'referencia_externa', ''),
      'aprobado'
    )
    RETURNING id INTO v_pago_id;

    v_pagos_ids := array_append(v_pagos_ids, v_pago_id);
  END LOOP;

  PERFORM pg_catalog.set_config('app.allow_financial_mutation', 'on', true);
  BEGIN
    UPDATE public.turnos_caja
    SET total_ventas_efectivo = total_ventas_efectivo + v_ef_add,
        total_ventas_tarjeta = total_ventas_tarjeta + v_tj_add,
        total_ventas_transferencia = total_ventas_transferencia + v_tr_add,
        total_propinas = total_propinas + v_prop_add,
        efectivo_esperado = efectivo_esperado + v_ef_add
    WHERE id = v_turno_caja_id;
  EXCEPTION WHEN OTHERS THEN
    PERFORM pg_catalog.set_config('app.allow_financial_mutation', '', true);
    RAISE;
  END;
  PERFORM pg_catalog.set_config('app.allow_financial_mutation', '', true);

  UPDATE public.orders
  SET turno_caja_id = COALESCE(turno_caja_id, v_turno_caja_id),
      metodo_pago_id = COALESCE(v_metodo_principal, metodo_pago_id)
  WHERE id = p_order_id;

  v_updated_order := privado.recalcular_orden_financiera(p_order_id);

  INSERT INTO public.eventos_pedido (order_id, tipo_evento, estado_anterior, estado_nuevo, actor_usuario_id, detalles)
  VALUES (
    p_order_id,
    'pago_registrado',
    v_order.estado_pago,
    v_updated_order.estado_pago,
    v_uid,
    jsonb_build_object(
      'turno_caja_id', v_turno_caja_id,
      'pagos_ids', v_pagos_ids,
      'monto_lote', v_lote_monto,
      'propina_lote', v_prop_add,
      'cambio_total', v_cambio_total,
      'rol_actor', v_rol
    )
  );

  RETURN jsonb_build_object(
    'status', 'success',
    'order_id', p_order_id,
    'turno_caja_id', v_turno_caja_id,
    'estado_pago', v_updated_order.estado_pago,
    'metodo_pago_id', v_updated_order.metodo_pago_id,
    'subtotal', v_updated_order.subtotal,
    'total_descuentos', v_updated_order.total_descuentos,
    'total_pagado', v_updated_order.total_pagado,
    'saldo_pendiente', GREATEST(0::numeric(12,2), (v_updated_order.total - v_updated_order.propina) - v_updated_order.total_pagado),
    'propina', v_updated_order.propina,
    'total', v_updated_order.total,
    'cambio_total', v_cambio_total,
    'pagos_ids', v_pagos_ids
  );
END;
$function$;

-- === cobrar_ordenes_masivo_v1(p_order_ids bigint[], p_turno_caja_id bigint) ===
CREATE OR REPLACE FUNCTION public.cobrar_ordenes_masivo_v1(p_order_ids bigint[], p_turno_caja_id bigint DEFAULT NULL::bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_shift_res jsonb;
  v_turno_caja_id bigint;
  v_order public.orders%ROWTYPE;
  v_rec public.orders%ROWTYPE;
  v_neto numeric(12,2);
  v_saldo numeric(12,2);
  v_prop numeric(12,2);
  v_mp_nombre text;
  v_tipo_cuenta text;
  v_ef_add numeric(12,2) := 0;
  v_tj_add numeric(12,2) := 0;
  v_tr_add numeric(12,2) := 0;
  v_prop_add numeric(12,2) := 0;
  v_updated_ids bigint[] := ARRAY[]::bigint[];
  v_updated_count int := 0;
  v_skipped_cancelled int := 0;
  v_skipped_paid int := 0;
  v_skipped_partial int := 0;
  v_skipped_refunded int := 0;
BEGIN
  IF v_uid IS NULL OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente', 'cajero', 'mesero'])) THEN
    RAISE EXCEPTION 'Permisos de personal POS requeridos para cobro masivo de órdenes.'
      USING ERRCODE = '42501';
  END IF;

  IF p_order_ids IS NULL OR COALESCE(pg_catalog.cardinality(p_order_ids), 0) = 0 THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'EMPTY_ORDER_IDS', 'message', 'Debes seleccionar al menos una orden.');
  END IF;

  IF pg_catalog.array_ndims(p_order_ids) <> 1 THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'INVALID_ORDER_IDS', 'message', 'La lista de órdenes debe ser un arreglo unidimensional.');
  END IF;

  IF pg_catalog.cardinality(p_order_ids) > 200 THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_IDS_LIMIT_EXCEEDED', 'message', 'Se excedió el límite de órdenes por operación masiva.');
  END IF;

  -- Pre-verificar órdenes elegibles antes de exigir turno abierto (evita ocultar ORDER_ALREADY_PAID / ORDER_REFUNDED / ORDER_CANCELLED)
  FOR v_order IN
    SELECT o.*
    FROM public.orders o
    WHERE o.id IN (SELECT DISTINCT u_id FROM pg_catalog.unnest(p_order_ids) AS u_id WHERE u_id IS NOT NULL)
    ORDER BY o.id ASC
    FOR UPDATE
  LOOP
    IF v_order.estado_pedido = 'cancelado' THEN
      v_skipped_cancelled := v_skipped_cancelled + 1;
    ELSIF v_order.estado_pago = 'pagado' THEN
      v_skipped_paid := v_skipped_paid + 1;
    ELSIF v_order.estado_pago = 'reembolsado' THEN
      v_skipped_refunded := v_skipped_refunded + 1;
    ELSIF v_order.estado_pago = 'parcial' THEN
      v_skipped_partial := v_skipped_partial + 1;
    ELSE
      v_updated_count := v_updated_count + 1;
    END IF;
  END LOOP;

  IF v_updated_count = 0 THEN
    IF v_skipped_cancelled > 0 THEN
      RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_CANCELLED', 'message', 'Las órdenes seleccionadas están canceladas y no pueden cobrarse.');
    ELSIF v_skipped_partial > 0 THEN
      RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_PARTIAL_PAYMENT', 'message', 'Las órdenes con pago parcial deben liquidarse desde el detalle de la cuenta.');
    ELSIF v_skipped_paid > 0 THEN
      RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_ALREADY_PAID', 'message', 'Las órdenes seleccionadas ya fueron cobradas previamente.');
    ELSIF v_skipped_refunded > 0 THEN
      RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_REFUNDED', 'message', 'Las órdenes seleccionadas fueron reembolsadas.');
    END IF;
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_NOT_FOUND', 'message', 'No se encontraron órdenes válidas para cobrar.');
  END IF;

  -- Reiniciar contadores para ejecución real con turno validado
  v_updated_count := 0;
  v_skipped_cancelled := 0;
  v_skipped_paid := 0;
  v_skipped_partial := 0;
  v_skipped_refunded := 0;

  v_shift_res := privado.resolver_turno_caja_abierto(p_turno_caja_id);
  IF NOT COALESCE((v_shift_res->>'ok')::boolean, false) THEN
    RETURN jsonb_build_object(
      'status', 'error',
      'error_code', v_shift_res->>'error_code',
      'message', v_shift_res->>'message'
    );
  END IF;
  v_turno_caja_id := (v_shift_res->>'turno_caja_id')::bigint;

  FOR v_order IN
    SELECT o.*
    FROM public.orders o
    WHERE o.id IN (SELECT DISTINCT u_id FROM pg_catalog.unnest(p_order_ids) AS u_id WHERE u_id IS NOT NULL)
    ORDER BY o.id ASC
  LOOP
    IF v_order.estado_pedido = 'cancelado' THEN
      v_skipped_cancelled := v_skipped_cancelled + 1;
      CONTINUE;
    END IF;

    IF v_order.estado_pago = 'pagado' THEN
      v_skipped_paid := v_skipped_paid + 1;
      CONTINUE;
    END IF;

    IF v_order.estado_pago = 'reembolsado' THEN
      v_skipped_refunded := v_skipped_refunded + 1;
      CONTINUE;
    END IF;

    IF v_order.estado_pago = 'parcial' THEN
      v_skipped_partial := v_skipped_partial + 1;
      CONTINUE;
    END IF;

    v_rec := privado.recalcular_orden_financiera(v_order.id);
    v_neto := GREATEST(0::numeric(12,2), v_rec.total - COALESCE(v_rec.propina, 0));
    v_saldo := GREATEST(0::numeric(12,2), v_neto - COALESCE(v_rec.total_pagado, 0));
    v_prop := GREATEST(0::numeric(12,2), COALESCE(v_rec.propina, 0));

    IF v_saldo > 0 THEN
      SELECT mp.nombre, cf.tipo_cuenta
      INTO v_mp_nombre, v_tipo_cuenta
      FROM public.metodos_pago mp
      LEFT JOIN public.cuentas_financieras cf ON cf.id = mp.cuenta_financiera_id
      WHERE mp.id = v_rec.metodo_pago_id;

      INSERT INTO public.pagos_pedido (
        sucursal_id, order_id, turno_caja_id, metodo_pago_id, registrado_por,
        tipo_transaccion, monto, propina, monto_recibido, cambio_entregado, estado
      )
      VALUES (
        v_rec.sucursal_id, v_rec.id, v_turno_caja_id, v_rec.metodo_pago_id, v_uid,
        'cobro', v_saldo, v_prop, v_saldo + v_prop, 0, 'aprobado'
      );

      IF v_tipo_cuenta = 'efectivo' OR pg_catalog.lower(COALESCE(v_mp_nombre, '')) LIKE '%efectivo%' THEN
        v_ef_add := v_ef_add + v_saldo;
      ELSIF v_tipo_cuenta = 'terminal_pos' OR pg_catalog.lower(COALESCE(v_mp_nombre, '')) LIKE '%tarjeta%' THEN
        v_tj_add := v_tj_add + v_saldo;
      ELSE
        v_tr_add := v_tr_add + v_saldo;
      END IF;
      v_prop_add := v_prop_add + v_prop;
    END IF;

    UPDATE public.orders
    SET turno_caja_id = COALESCE(turno_caja_id, v_turno_caja_id)
    WHERE id = v_rec.id;

    PERFORM privado.recalcular_orden_financiera(v_rec.id);

    v_updated_ids := array_append(v_updated_ids, v_rec.id);
    v_updated_count := v_updated_count + 1;
  END LOOP;

  IF v_updated_count > 0 THEN
    PERFORM pg_catalog.set_config('app.allow_financial_mutation', 'on', true);
    BEGIN
      UPDATE public.turnos_caja
      SET total_ventas_efectivo = total_ventas_efectivo + v_ef_add,
          total_ventas_tarjeta = total_ventas_tarjeta + v_tj_add,
          total_ventas_transferencia = total_ventas_transferencia + v_tr_add,
          total_propinas = total_propinas + v_prop_add,
          efectivo_esperado = efectivo_esperado + v_ef_add
      WHERE id = v_turno_caja_id;
    EXCEPTION WHEN OTHERS THEN
      PERFORM pg_catalog.set_config('app.allow_financial_mutation', '', true);
      RAISE;
    END;
    PERFORM pg_catalog.set_config('app.allow_financial_mutation', '', true);
  END IF;

  IF v_updated_count = 0 THEN
    IF v_skipped_cancelled > 0 THEN
      RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_CANCELLED', 'message', 'Las órdenes seleccionadas están canceladas y no pueden cobrarse.');
    ELSIF v_skipped_partial > 0 THEN
      RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_PARTIAL_PAYMENT', 'message', 'Las órdenes con pago parcial deben liquidarse desde el detalle de la cuenta.');
    ELSIF v_skipped_paid > 0 THEN
      RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_ALREADY_PAID', 'message', 'Las órdenes seleccionadas ya fueron cobradas previamente.');
    ELSIF v_skipped_refunded > 0 THEN
      RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_REFUNDED', 'message', 'Las órdenes seleccionadas fueron reembolsadas.');
    END IF;
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_NOT_FOUND', 'message', 'No se encontraron órdenes válidas para cobrar.');
  END IF;

  RETURN jsonb_build_object(
    'status', 'success',
    'turno_caja_id', v_turno_caja_id,
    'updated_count', v_updated_count,
    'updated_ids', v_updated_ids,
    'skipped_cancelled', v_skipped_cancelled,
    'skipped_paid', v_skipped_paid,
    'skipped_partial', v_skipped_partial,
    'skipped_refunded', v_skipped_refunded
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.create_public_order_request_v1(jsonb, bigint, text, text, text, text, bigint, jsonb, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_public_order_request_v1(jsonb, bigint, text, text, text, text, bigint, jsonb, jsonb) TO anon, authenticated, service_role;

REVOKE ALL ON FUNCTION public.accept_order_request(bigint, bigint, bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.accept_order_request(bigint, bigint, bigint) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.rechazar_solicitud_pedido_v1(bigint, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rechazar_solicitud_pedido_v1(bigint, text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.actualizar_estado_pedido_v1(bigint, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.actualizar_estado_pedido_v1(bigint, text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.actualizar_estado_pedido_masivo_v1(bigint[], text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.actualizar_estado_pedido_masivo_v1(bigint[], text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.registrar_pago_orden_v1(bigint, jsonb, bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.registrar_pago_orden_v1(bigint, jsonb, bigint) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.cobrar_ordenes_masivo_v1(bigint[], bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cobrar_ordenes_masivo_v1(bigint[], bigint) TO authenticated, service_role;

COMMIT;
