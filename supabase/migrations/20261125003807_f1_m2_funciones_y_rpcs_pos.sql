-- ======================================================================================
-- MIGRATION: 20261125003807_f1_m2_funciones_y_rpcs_pos.sql
-- DESCRIPTION: Fase 1 - Tramo 1.A (M2): Endurecimiento y corrección de funciones y RPCs
--              (QW-04, QW-09, QW-01 parcial; advisors 0011 y 0028):
--              1. Fija SET search_path = '' y nombres calificados (public.) en todas las
--                 funciones de public (resuelve 100% de 0011_function_search_path_mutable).
--              2. generate_request_code(): usa zona horaria 'America/Mexico_City' +
--                 pg_advisory_xact_lock para evitar colisiones concurrentes y desfase UTC.
--              3. accept_order_request(): exige (SELECT auth.uid()) IS NOT NULL y delega
--                 la generación de numero_orden al trigger trigger_set_numero_orden /
--                 public.get_next_order_number() (America/Mexico_City), eliminando el
--                 cálculo duplicado en UTC.
--              4. orders_create_v1(): elimina la sobrecarga heredada (text, jsonb), exige
--                 (SELECT auth.uid()) IS NOT NULL, aplica descuentos reales de BD
--                 GREATEST(0, precio - COALESCE(descuento, 0)) tanto en productos como en
--                 variantes, y lee precio y disponibilidad (disponible = true) de cada
--                 modificador directamente desde public.modificadores (ignorando el
--                 precio_unitario enviado por el cliente).
--              5. Revoca EXECUTE de PUBLIC y anon en accept_order_request, orders_create_v1
--                 y get_next_order_number, otorgándolo solo a authenticated y service_role
--                 (resuelve 0028_anon_security_definer_function_executable).
-- ROLLBACK: Ver script en supabase/rollbacks/rollback_f1_m2_funciones_y_rpcs_pos.sql
-- ======================================================================================

BEGIN;

-- --------------------------------------------------------------------------------------
-- 1. FUNCIONES DE TRIGGER Y NUMERACIÓN CON SET search_path = '' (QW-04, QW-09)
-- --------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $function$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_next_order_number()
RETURNS integer
LANGUAGE plpgsql
SET search_path = ''
AS $function$
DECLARE
  current_date_local date;
  next_value integer;
BEGIN
  current_date_local := (CURRENT_TIMESTAMP AT TIME ZONE 'America/Mexico_City')::date;

  LOOP
    UPDATE public.order_daily_counter
    SET last_value = last_value + 1
    WHERE fecha = current_date_local
    RETURNING last_value INTO next_value;

    IF FOUND THEN
      RETURN next_value;
    END IF;

    BEGIN
      INSERT INTO public.order_daily_counter (fecha, last_value)
      VALUES (current_date_local, 1)
      RETURNING last_value INTO next_value;

      RETURN next_value;
    EXCEPTION WHEN unique_violation THEN
      -- Otro proceso insertó la fecha simultáneamente -> reintentar en el LOOP
    END;
  END LOOP;
END;
$function$;

CREATE OR REPLACE FUNCTION public.set_numero_orden_diario()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $function$
BEGIN
  IF NEW.numero_orden IS NULL THEN
    NEW.numero_orden := public.get_next_order_number();
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.confirmar_orden_al_agregar_item()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $function$
BEGIN
  UPDATE public.orders
  SET estado_pedido = 'confirmado'
  WHERE id = NEW.order_id
    AND estado_pedido = 'pendiente';

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.generate_request_code()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $function$
DECLARE
  v_today_mx date;
  v_date_str varchar;
  v_seq_val integer;
  v_code varchar;
BEGIN
  IF NEW.request_code IS NOT NULL AND pg_catalog.btrim(NEW.request_code) <> '' THEN
    RETURN NEW;
  END IF;

  v_today_mx := (CURRENT_TIMESTAMP AT TIME ZONE 'America/Mexico_City')::date;
  v_date_str := pg_catalog.to_char(v_today_mx, 'YYYYMMDD');

  -- Bloqueo transaccional por día operativo en zona America/Mexico_City
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('order_requests_code:' || v_date_str));

  SELECT COALESCE(
    MAX((pg_catalog.substring(orq.request_code, '^REQ-[0-9]{8}-([0-9]+)$'))::integer),
    COUNT(*)
  ) + 1
  INTO v_seq_val
  FROM public.order_requests orq
  WHERE orq.request_code LIKE 'REQ-' || v_date_str || '-%';

  v_code := 'REQ-' || v_date_str || '-' || pg_catalog.lpad(v_seq_val::text, 3, '0');
  NEW.request_code := v_code;
  RETURN NEW;
END;
$function$;

-- --------------------------------------------------------------------------------------
-- 2. ELIMINACIÓN DE SOBRECARGA HEREDADA orders_create_v1(text, jsonb) (QW-01)
-- --------------------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.orders_create_v1(text, jsonb);

-- --------------------------------------------------------------------------------------
-- 3. RPC POS: public.orders_create_v1 (QW-01, QW-04, QW-09)
-- --------------------------------------------------------------------------------------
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
  -- 1. Exigir sesión autenticada
  IF (SELECT auth.uid()) IS NULL THEN
    RAISE EXCEPTION 'Autenticación requerida para crear órdenes en POS.'
      USING ERRCODE = '42501';
  END IF;

  -- 2. Idempotencia por client_request_id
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

  -- 3. Validar arreglo de ítems y cantidades
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'order must contain at least one item';
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    IF (v_item ->> 'cantidad') IS NULL OR (v_item ->> 'cantidad')::int <= 0 THEN
      RAISE EXCEPTION 'invalid quantity';
    END IF;
  END LOOP;

  -- 4. Crear cabecera de orden base (numero_orden asignado por trigger_set_numero_orden)
  INSERT INTO public.orders (
    cliente_id,
    metodo_pago_id,
    tipo_servicio_id,
    turno_id,
    propina,
    total,
    estado_pedido,
    estado_pago,
    client_request_id
  )
  VALUES (
    p_cliente_id,
    p_metodo_pago_id,
    p_tipo_servicio_id,
    p_turno_id,
    COALESCE(p_propina, 0),
    0,
    'pendiente',
    'pendiente',
    p_client_request_id
  )
  RETURNING id INTO v_order_id;

  -- 5. Procesar e insertar ítems y modificadores validando precios y disponibilidad reales en BD
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_cantidad := COALESCE((v_item->>'cantidad')::int, 1);
    v_nombre_producto := NULLIF(pg_catalog.btrim(COALESCE(v_item->>'nombre_producto', '')), '');
    v_nota := (v_item->>'nota')::text;
    v_precio := NULL;
    v_producto_id := NULL;
    v_variante_id := NULL;
    v_default_nombre := NULL;

    IF v_item ? 'variante_id'
       AND (v_item->>'variante_id') IS NOT NULL
       AND pg_catalog.btrim(v_item->>'variante_id') <> '' THEN
      v_variante_id := (v_item->>'variante_id')::bigint;

      SELECT
        GREATEST(0::numeric, pv.precio - COALESCE(pv.descuento, 0::numeric)),
        pv.producto_id,
        p.nombre || ' - ' || pv.nombre
      INTO v_precio, v_producto_id, v_default_nombre
      FROM public.producto_variantes pv
      JOIN public.productos p ON p.id = pv.producto_id
      WHERE pv.id = v_variante_id
        AND pv.disponible = true
        AND p.disponible = true;

      IF v_nombre_producto IS NULL THEN
        v_nombre_producto := v_default_nombre;
      END IF;
    ELSE
      v_producto_id := (v_item->>'producto_id')::bigint;

      SELECT
        GREATEST(0::numeric, p.precio - COALESCE(p.descuento, 0::numeric)),
        p.nombre
      INTO v_precio, v_default_nombre
      FROM public.productos p
      WHERE p.id = v_producto_id
        AND p.disponible = true;

      IF v_nombre_producto IS NULL THEN
        v_nombre_producto := v_default_nombre;
      END IF;
    END IF;

    IF v_precio IS NULL THEN
      DELETE FROM public.orders WHERE id = v_order_id;
      RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'PRODUCT_NOT_AVAILABLE');
    END IF;

    -- Validar modificadores contra public.modificadores y calcular su suma unitaria real
    v_mods_unit_total := 0;
    IF v_item ? 'modificadores' AND jsonb_typeof(v_item->'modificadores') = 'array' THEN
      FOR v_mod IN SELECT * FROM jsonb_array_elements(v_item->'modificadores')
      LOOP
        v_mod_qty := COALESCE((v_mod->>'cantidad')::int, 1);
        IF v_mod_qty <= 0 THEN
          RAISE EXCEPTION 'invalid modifier quantity';
        END IF;

        v_mod_id := NULL;
        v_mod_precio := NULL;
        v_mod_nombre := NULL;

        IF (v_mod->>'modificador_id') IS NOT NULL AND (v_mod->>'modificador_id') ~ '^[0-9]+$' THEN
          SELECT
            md.id,
            md.nombre,
            GREATEST(0::numeric, md.precio - COALESCE(md.descuento, 0::numeric))
          INTO v_mod_id, v_mod_nombre, v_mod_precio
          FROM public.modificadores md
          WHERE md.id = (v_mod->>'modificador_id')::bigint
            AND md.disponible = true;
        ELSIF NULLIF(pg_catalog.btrim(COALESCE(v_mod->>'nombre_modificador', '')), '') IS NOT NULL THEN
          SELECT
            md.id,
            md.nombre,
            GREATEST(0::numeric, md.precio - COALESCE(md.descuento, 0::numeric))
          INTO v_mod_id, v_mod_nombre, v_mod_precio
          FROM public.modificadores md
          WHERE pg_catalog.lower(md.nombre) = pg_catalog.lower(pg_catalog.btrim(v_mod->>'nombre_modificador'))
            AND md.disponible = true
          ORDER BY md.id
          LIMIT 1;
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

    -- Insertar modificadores con precio_unitario real de public.modificadores
    IF v_item ? 'modificadores' AND jsonb_typeof(v_item->'modificadores') = 'array' THEN
      FOR v_mod IN SELECT * FROM jsonb_array_elements(v_item->'modificadores')
      LOOP
        v_mod_qty := COALESCE((v_mod->>'cantidad')::int, 1);

        IF (v_mod->>'modificador_id') IS NOT NULL AND (v_mod->>'modificador_id') ~ '^[0-9]+$' THEN
          SELECT
            md.id,
            md.nombre,
            GREATEST(0::numeric, md.precio - COALESCE(md.descuento, 0::numeric))
          INTO v_mod_id, v_mod_nombre, v_mod_precio
          FROM public.modificadores md
          WHERE md.id = (v_mod->>'modificador_id')::bigint
            AND md.disponible = true;
        ELSE
          SELECT
            md.id,
            md.nombre,
            GREATEST(0::numeric, md.precio - COALESCE(md.descuento, 0::numeric))
          INTO v_mod_id, v_mod_nombre, v_mod_precio
          FROM public.modificadores md
          WHERE pg_catalog.lower(md.nombre) = pg_catalog.lower(pg_catalog.btrim(v_mod->>'nombre_modificador'))
            AND md.disponible = true
          ORDER BY md.id
          LIMIT 1;
        END IF;

        INSERT INTO public.order_item_modificadores (
          order_item_id, modificador_id, nombre_modificador, cantidad, precio_unitario
        )
        VALUES (
          v_order_item_id,
          v_mod_id,
          COALESCE(NULLIF(pg_catalog.btrim(COALESCE(v_mod->>'nombre_modificador', '')), ''), v_mod_nombre),
          v_mod_qty,
          v_mod_precio
        );
      END LOOP;
    END IF;
  END LOOP;

  -- 6. Calcular total final de ítems y confirmar orden
  SELECT COALESCE(SUM(oi.total), 0) INTO v_items_total
  FROM public.order_items oi
  WHERE oi.order_id = v_order_id
    AND COALESCE(oi.estado, 'activo') <> 'cancelado';

  UPDATE public.orders
  SET total = v_items_total + COALESCE(p_propina, 0),
      estado_pedido = 'confirmado'
  WHERE id = v_order_id;

  RETURN jsonb_build_object(
    'status', 'success',
    'order_id', v_order_id,
    'total', v_items_total + COALESCE(p_propina, 0)
  );
END;
$function$;

-- --------------------------------------------------------------------------------------
-- 4. RPC POS: public.accept_order_request (QW-01, QW-04, QW-09)
-- --------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.accept_order_request(
  p_request_id bigint,
  p_metodo_pago_id bigint,
  p_turno_id bigint DEFAULT NULL::bigint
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
  -- 1. Exigir sesión autenticada
  IF (SELECT auth.uid()) IS NULL THEN
    RAISE EXCEPTION 'Autenticación requerida para aceptar solicitudes de pedido.'
      USING ERRCODE = '42501';
  END IF;

  -- 2. Adquirir bloqueo exclusivo de fila (SELECT ... FOR UPDATE) para evitar race conditions
  SELECT *
  INTO v_req
  FROM public.order_requests
  WHERE id = p_request_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'status', 'error',
      'message', 'Solicitud no encontrada con ID: ' || p_request_id
    );
  END IF;

  IF v_req.estado <> 'pending' THEN
    RETURN jsonb_build_object(
      'status', 'error',
      'message', 'La solicitud ya fue procesada o cancelada previamente (estado actual: ' || v_req.estado || ')'
    );
  END IF;

  -- Resolver método de pago definitivo: parámetro explícito o el preseleccionado en la solicitud
  v_final_metodo_pago_id := COALESCE(p_metodo_pago_id, v_req.metodo_pago_id);

  -- 3. Insertar la orden oficial delegando numero_orden al trigger trigger_set_numero_orden
  --    (que invoca public.get_next_order_number() en zona horaria America/Mexico_City)
  INSERT INTO public.orders (
    cliente_id,
    fecha_creacion,
    total,
    propina,
    estado_pedido,
    estado_pago,
    metodo_pago_id,
    tipo_servicio_id,
    turno_id,
    nota_general,
    numero_mesa,
    direccion_entrega,
    referencias,
    latitude,
    longitude,
    accuracy,
    client_request_id
  )
  VALUES (
    v_req.cliente_id,
    now(),
    v_req.total,
    0,
    'confirmado',
    'pendiente',
    v_final_metodo_pago_id,
    v_req.tipo_servicio_id,
    p_turno_id,
    v_req.nota_general,
    v_req.numero_mesa,
    v_req.direccion_entrega,
    v_req.referencias,
    v_req.latitude,
    v_req.longitude,
    v_req.accuracy,
    v_req.request_code
  )
  RETURNING id, numero_orden INTO v_order_id, v_numero_orden;

  -- 4. Copiar los ítems y sus modificadores manteniendo el snapshot de precios y nombres
  FOR v_item IN
    SELECT *
    FROM public.order_request_items
    WHERE request_id = p_request_id
    ORDER BY id ASC
  LOOP
    INSERT INTO public.order_items (
      order_id,
      producto_id,
      variante_id,
      nombre_producto,
      cantidad,
      precio_unitario,
      total,
      nota,
      estado
    )
    VALUES (
      v_order_id,
      v_item.producto_id,
      v_item.variante_id,
      v_item.nombre_producto,
      v_item.cantidad,
      v_item.precio_unitario,
      v_item.total,
      v_item.nota,
      'activo'
    )
    RETURNING id INTO v_new_item_id;

    FOR v_mod IN
      SELECT *
      FROM public.order_request_item_modificadores
      WHERE request_item_id = v_item.id
      ORDER BY id ASC
    LOOP
      INSERT INTO public.order_item_modificadores (
        order_item_id,
        modificador_id,
        nombre_modificador,
        cantidad,
        precio_unitario
      )
      VALUES (
        v_new_item_id,
        v_mod.modificador_id,
        v_mod.nombre_modificador,
        v_mod.cantidad,
        v_mod.precio_unitario
      );
    END LOOP;
  END LOOP;

  -- 5. Marcar la solicitud como aceptada y registrar timestamp
  UPDATE public.order_requests
  SET estado = 'accepted',
      accepted_at = now()
  WHERE id = p_request_id;

  -- 6. Retornar confirmación estructurada para el POS
  RETURN jsonb_build_object(
    'status', 'success',
    'order_id', v_order_id,
    'numero_orden', v_numero_orden,
    'request_code', v_req.request_code
  );
END;
$function$;

-- --------------------------------------------------------------------------------------
-- 5. PERMISOS DE EJECUCIÓN (REVOKE A PUBLIC/anon EN FUNCIONES POS) (QW-01)
-- --------------------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.accept_order_request(bigint, bigint, bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.accept_order_request(bigint, bigint, bigint) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.orders_create_v1(bigint, bigint, bigint, bigint, numeric, jsonb, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.orders_create_v1(bigint, bigint, bigint, bigint, numeric, jsonb, text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.get_next_order_number() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_next_order_number() TO authenticated, service_role;

COMMIT;
