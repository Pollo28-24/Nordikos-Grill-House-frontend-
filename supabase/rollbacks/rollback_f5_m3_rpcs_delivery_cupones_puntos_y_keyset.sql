-- ======================================================================================
-- ROLLBACK: rollback_f5_m3_rpcs_delivery_cupones_puntos_y_keyset.sql
-- DESCRIPCIÓN: Revierte de forma idempotente 20261215100000_f5_m3_rpcs_delivery_cupones_puntos_y_keyset.sql
--   restaurando create_public_order_request_v1 (10-arg), accept_order_request y
--   rechazar_solicitud_pedido_v1 de F3-M2b.
-- ======================================================================================

BEGIN;

DROP FUNCTION IF EXISTS public.listar_ordenes_cursor_v1(timestamptz, bigint, integer, text, bigint, text);
DROP FUNCTION IF EXISTS public.responder_calificacion_v1(bigint, text, boolean);
DROP FUNCTION IF EXISTS public.calificar_pedido_v1(bigint, integer, integer, integer, integer, text);
DROP FUNCTION IF EXISTS public.registrar_ubicacion_repartidor_v1(numeric, numeric, bigint, numeric, numeric);
DROP FUNCTION IF EXISTS public.actualizar_estado_entrega_repartidor_v1(bigint, text, text);
DROP FUNCTION IF EXISTS public.asignar_repartidor_orden_v1(bigint, uuid, text);
DROP FUNCTION IF EXISTS public.listar_repartidores_activos_v1();
DROP FUNCTION IF EXISTS public.obtener_resumen_lealtad_cliente_v1();
DROP FUNCTION IF EXISTS public.canjear_recompensa_lealtad_v1(bigint);
DROP FUNCTION IF EXISTS public.admin_ajustar_puntos_cliente_v1(bigint, integer, text);
DROP FUNCTION IF EXISTS public.admin_gestionar_recompensa_lealtad_v1(text, bigint, text, text, integer, text, numeric, integer, integer, boolean);
DROP FUNCTION IF EXISTS public.admin_configurar_lealtad_v1(text, numeric, numeric, numeric, boolean);

DO $$
BEGIN
  IF to_regclass('public.orders') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS trg_orders_lealtad_y_cupones ON public.orders;
    DROP TRIGGER IF EXISTS trg_orders_normalizar_estado_entrega ON public.orders;
  END IF;
END $$;

DROP FUNCTION IF EXISTS privado.procesar_lealtad_y_cupones_orden();
DROP FUNCTION IF EXISTS privado.normalizar_estado_entrega_inicial();

-- Restaurar rechazar_solicitud_pedido_v1 y accept_order_request de F3-M2b
CREATE OR REPLACE FUNCTION public.rechazar_solicitud_pedido_v1(
  p_request_id bigint,
  p_motivo_rechazo text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_req public.order_requests%ROWTYPE;
  v_motivo text;
BEGIN
  IF v_uid IS NULL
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
      motivo_rechazo = v_motivo,
      revisado_por = v_uid,
      revisado_en = now()
  WHERE id = p_request_id;

  RETURN jsonb_build_object(
    'status', 'success',
    'request_id', p_request_id,
    'estado', 'rejected',
    'motivo_rechazo', v_motivo
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.rechazar_solicitud_pedido_v1(bigint, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rechazar_solicitud_pedido_v1(bigint, text) TO authenticated, service_role;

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
  v_uid uuid := (SELECT auth.uid());
  v_req record;
  v_order_id bigint;
  v_numero_orden int;
  v_item record;
  v_new_item_id bigint;
  v_mod record;
  v_final_metodo_pago_id bigint;
  v_open_turno_caja_id bigint;
  v_mesa_id bigint := NULL;
  v_numero_mesa text;
  v_mesa_activa boolean;
  v_mesa_estado text;
  v_mesa_numero text;
  v_tickets_generados integer := 0;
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

  v_numero_mesa := v_req.numero_mesa;
  IF v_req.mesa_id IS NOT NULL THEN
    SELECT m.id, m.numero, m.activa, m.estado
    INTO v_mesa_id, v_mesa_numero, v_mesa_activa, v_mesa_estado
    FROM public.mesas m
    WHERE m.id = v_req.mesa_id;

    IF NOT FOUND OR v_mesa_activa IS NOT TRUE OR v_mesa_estado = 'fuera_servicio' THEN
      RETURN jsonb_build_object(
        'status', 'error',
        'error_code', 'TABLE_NOT_AVAILABLE',
        'message', 'La mesa asociada al pedido QR ya no se encuentra disponible.'
      );
    END IF;
    v_numero_mesa := v_mesa_numero;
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
    nota_general, mesa_id, numero_mesa, ronda_actual,
    direccion_entrega, referencias, latitude, longitude, accuracy, client_request_id
  )
  VALUES (
    v_req.cliente_id, now(), v_req.total, v_req.total, 0, 'confirmado', 'pendiente',
    v_final_metodo_pago_id, v_req.tipo_servicio_id, p_turno_id, v_open_turno_caja_id, v_uid,
    v_req.nota_general, v_mesa_id, v_numero_mesa, 1,
    v_req.direccion_entrega, v_req.referencias,
    v_req.latitude, v_req.longitude, v_req.accuracy, v_req.request_code
  )
  RETURNING id, numero_orden INTO v_order_id, v_numero_orden;

  FOR v_item IN
    SELECT * FROM public.order_request_items WHERE request_id = p_request_id ORDER BY id ASC
  LOOP
    INSERT INTO public.order_items (
      order_id, producto_id, variante_id, estacion_cocina_id, ronda, estado_cocina,
      nombre_producto, cantidad, precio_unitario, total, nota, estado
    )
    VALUES (
      v_order_id, v_item.producto_id, v_item.variante_id,
      privado.resolver_estacion_producto(v_item.producto_id), 1, 'pendiente',
      v_item.nombre_producto, v_item.cantidad, v_item.precio_unitario, v_item.total, v_item.nota, 'activo'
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

  v_tickets_generados := privado.encolar_tickets_ronda_v1(v_order_id, 1, false);
  PERFORM privado.sincronizar_estado_mesa_orden(v_mesa_id);

  UPDATE public.order_requests
  SET estado = 'accepted',
      accepted_at = now(),
      revisado_por = v_uid,
      revisado_en = now()
  WHERE id = p_request_id;

  RETURN jsonb_build_object(
    'status', 'success',
    'order_id', v_order_id,
    'numero_orden', v_numero_orden,
    'request_code', v_req.request_code,
    'turno_caja_id', v_open_turno_caja_id,
    'mesa_id', v_mesa_id,
    'tickets_generados', v_tickets_generados
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.accept_order_request(bigint, bigint, bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.accept_order_request(bigint, bigint, bigint) TO authenticated, service_role;

-- Restaurar create_public_order_request_v1 (10-arg) de F3-M2b y eliminar 11-arg
CREATE OR REPLACE FUNCTION public.create_public_order_request_v1(
  p_client_info jsonb,
  p_tipo_servicio_id bigint,
  p_numero_mesa text,
  p_direccion_entrega text,
  p_referencias text,
  p_nota_general text,
  p_metodo_pago_id bigint,
  p_location jsonb,
  p_items jsonb,
  p_mesa_token text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  c_max_items constant int := 30;
  c_max_item_qty constant int := 25;

  v_cfg public.configuracion_operativa%ROWTYPE;
  v_clean_token text;
  v_mesa_id bigint := NULL;
  v_origen_qr boolean := false;
  v_tipo_servicio_final bigint;
  v_mesa_rec record;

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

  SELECT * INTO v_cfg
  FROM public.configuracion_operativa co
  WHERE co.sucursal_id = 1
  LIMIT 1;

  v_clean_token := NULLIF(pg_catalog.btrim(COALESCE(p_mesa_token, '')), '');

  IF v_clean_token IS NOT NULL THEN
    IF FOUND AND v_cfg.pedidos_qr_activos IS NOT TRUE THEN
      RETURN jsonb_build_object(
        'status', 'error',
        'error_code', 'QR_ORDERS_DISABLED',
        'message', COALESCE(NULLIF(pg_catalog.btrim(COALESCE(v_cfg.mensaje_cierre_qr, '')), ''), 'Los pedidos por QR en mesa no están habilitados en este momento.')
      );
    END IF;

    SELECT m.id, m.numero
    INTO v_mesa_rec
    FROM public.mesas m
    JOIN public.zonas z ON z.id = m.zona_id
    WHERE m.token_qr = v_clean_token
      AND m.activa = true
      AND z.activa = true
      AND m.estado <> 'fuera_servicio'
    LIMIT 1;

    IF NOT FOUND THEN
      RETURN jsonb_build_object(
        'status', 'error',
        'error_code', 'TABLE_NOT_FOUND',
        'message', 'El código QR no corresponde a una mesa disponible.'
      );
    END IF;

    v_mesa_id := v_mesa_rec.id;
    v_numero_mesa := v_mesa_rec.numero;
    v_tipo_servicio_final := 1;
    v_origen_qr := true;
    v_direccion_entrega := NULL;
  ELSE
    IF FOUND AND v_cfg.pedidos_web_activos IS NOT TRUE THEN
      RETURN jsonb_build_object(
        'status', 'error',
        'error_code', 'WEB_ORDERS_DISABLED',
        'message', 'Los pedidos en línea no están habilitados en este momento.'
      );
    END IF;

    IF p_tipo_servicio_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.tipos_servicio ts WHERE ts.id = p_tipo_servicio_id) THEN
      RETURN jsonb_build_object('status', 'error', 'error_code', 'INVALID_SERVICE_TYPE', 'message', 'El tipo de servicio seleccionado no es válido.');
    END IF;

    v_tipo_servicio_final := p_tipo_servicio_id;
    v_numero_mesa := NULLIF(pg_catalog.btrim(COALESCE(p_numero_mesa, '')), '');
    v_direccion_entrega := NULLIF(pg_catalog.btrim(COALESCE(p_direccion_entrega, '')), '');
  END IF;

  IF p_metodo_pago_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.metodos_pago mp WHERE mp.id = p_metodo_pago_id) THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'INVALID_PAYMENT_METHOD', 'message', 'El método de pago seleccionado no es válido.');
  END IF;

  v_nombre := NULLIF(pg_catalog.btrim(COALESCE(p_client_info->>'nombre', '')), '');
  v_telefono := NULLIF(pg_catalog.btrim(COALESCE(p_client_info->>'telefono', '')), '');
  v_email := NULLIF(pg_catalog.btrim(COALESCE(p_client_info->>'email', '')), '');
  v_cliente_dir := NULLIF(pg_catalog.btrim(COALESCE(p_client_info->>'direccion', '')), '');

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

  IF NOT v_origen_qr AND p_location IS NOT NULL AND jsonb_typeof(p_location) = 'object' THEN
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
      AND p.visible_menu_web = true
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
    cliente_id, estado, total, nota_general, tipo_servicio_id,
    mesa_id, origen_qr, numero_mesa,
    direccion_entrega, referencias, metodo_pago_id, latitude, longitude, accuracy, expira_en
  )
  VALUES (
    v_cliente_id, 'pending', v_order_total, v_final_nota, v_tipo_servicio_final,
    v_mesa_id, v_origen_qr, v_numero_mesa,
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
    'total', v_order_total,
    'mesa_id', v_mesa_id,
    'numero_mesa', v_numero_mesa,
    'origen_qr', v_origen_qr
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.create_public_order_request_v1(jsonb, bigint, text, text, text, text, bigint, jsonb, jsonb, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_public_order_request_v1(jsonb, bigint, text, text, text, text, bigint, jsonb, jsonb, text) TO anon, authenticated, service_role;

DROP FUNCTION IF EXISTS public.create_public_order_request_v1(jsonb, bigint, text, text, text, text, bigint, jsonb, jsonb, text, text);

DROP FUNCTION IF EXISTS public.aplicar_cupon_orden_v1(bigint, text);
DROP FUNCTION IF EXISTS public.validar_cupon_v1(text, numeric, numeric, bigint, bigint);
DROP FUNCTION IF EXISTS privado.evaluar_cupon_interno(text, numeric, numeric, bigint, bigint, boolean);
DROP FUNCTION IF EXISTS public.admin_gestionar_cupon_v1(text, bigint, text, text, text, text, numeric, numeric, numeric, bigint, integer, integer, boolean, timestamptz, timestamptz, boolean);
DROP FUNCTION IF EXISTS public.cotizar_envio_entrega_v1(numeric, numeric, numeric);
DROP FUNCTION IF EXISTS privado.calcular_distancia_haversine_km(numeric, numeric, numeric, numeric);
DROP FUNCTION IF EXISTS public.admin_gestionar_zona_entrega_v1(text, bigint, text, numeric, numeric, numeric, numeric, numeric, integer, integer, boolean);
DROP FUNCTION IF EXISTS public.actualizar_coordenadas_local_v1(numeric, numeric);

COMMIT;
