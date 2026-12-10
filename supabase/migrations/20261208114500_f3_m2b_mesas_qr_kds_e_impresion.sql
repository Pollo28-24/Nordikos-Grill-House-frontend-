-- ======================================================================================
-- MIGRACIÓN: 20261208114500_f3_m2b_mesas_qr_kds_e_impresion.sql
-- DESCRIPCIÓN (Fase 3 — M2b: Mesas Atómicas, Menú QR + Rate Limit, Solicitudes Web,
--              Pagos/Estados con Liberación de Mesa, KDS y Cola Confiable de Impresión):
--   1. Tabla privada de rate limit para resolución QR (privado.qr_lookup_rate_limit).
--   2. QR público y solicitudes web:
--      - resolver_mesa_por_token_qr (rate limit + mensaje único TABLE_NOT_FOUND)
--      - create_public_order_request_v1 (9->10 args, p_mesa_token DEFAULT NULL,
--        visible_menu_web = true, blindaje anti-takeover F1-2C-M2 intacto)
--      - accept_order_request y rechazar_solicitud_pedido_v1 (revisado_por/en + ruteo)
--   3. Gestión y operación de mesas / configuración operativa:
--      - obtener_qr_mesas_v1 (exclusivo admin/gerente), rotar_token_qr_mesa_v1,
--        admin_gestionar_mesa_v1, cambiar_estado_mesa_manual_v1,
--        cambiar_servicio_o_mesa_orden_v1, actualizar_configuracion_operativa_v1
--   4. Pagos y estados de pedido con sincronización atómica de mesas:
--      - registrar_pago_orden_v1 (3->4 args, p_cerrar_orden DEFAULT false)
--      - cobrar_ordenes_masivo_v1 (2->3 args, p_cerrar_ordenes DEFAULT false)
--      - actualizar_estado_pedido_v1, actualizar_estado_pedido_masivo_v1
--   5. KDS en vivo y Cola de Impresión:
--      - obtener_cola_kds_v1, kds_avanzar_estado_item_v1, kds_avanzar_ronda_estacion_v1
--        (retrocesos restringidos y auditados obligatoriamente)
--      - reclamar_tickets_impresion_v1 (SKIP LOCKED + lease), confirmar_ticket_impreso_v1
--        (RawBT -> 'enviado'), reportar_error_impresion_v1, reencolar_ticket_impresion_v1
--   6. Publicación supabase_realtime sobre order_items, tickets y mesas sin token_qr.
-- ROLLBACK: supabase/rollbacks/rollback_f3_m2b_mesas_qr_kds_e_impresion.sql
-- ======================================================================================

BEGIN;

-- --------------------------------------------------------------------------------------
-- 1. RATE LIMIT PRIVADO PARA CONSULTAS QR PÚBLICAS
-- --------------------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS privado.qr_lookup_rate_limit (
  bucket_key text NOT NULL,
  window_start timestamptz NOT NULL,
  hits integer NOT NULL DEFAULT 1 CHECK (hits >= 1),
  PRIMARY KEY (bucket_key, window_start)
);

REVOKE ALL ON TABLE privado.qr_lookup_rate_limit FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE privado.qr_lookup_rate_limit TO service_role;

CREATE OR REPLACE FUNCTION privado.extraer_bucket_qr()
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_headers_raw text;
  v_headers jsonb;
  v_ip text;
  v_sub text;
BEGIN
  v_headers_raw := NULLIF(pg_catalog.btrim(COALESCE(pg_catalog.current_setting('request.headers', true), '')), '');
  IF v_headers_raw IS NOT NULL THEN
    BEGIN
      v_headers := v_headers_raw::jsonb;
      v_ip := NULLIF(pg_catalog.btrim(pg_catalog.split_part(COALESCE(v_headers->>'x-forwarded-for', ''), ',', 1)), '');
      IF v_ip IS NULL THEN
        v_ip := NULLIF(pg_catalog.btrim(COALESCE(v_headers->>'x-real-ip', '')), '');
      END IF;
      IF v_ip IS NULL THEN
        v_ip := NULLIF(pg_catalog.btrim(COALESCE(v_headers->>'cf-connecting-ip', '')), '');
      END IF;
    EXCEPTION WHEN OTHERS THEN
      v_ip := NULL;
    END;
  END IF;

  v_sub := NULLIF(pg_catalog.btrim(COALESCE(pg_catalog.current_setting('request.jwt.claim.sub', true), '')), '');

  RETURN COALESCE(
    CASE WHEN v_ip IS NOT NULL THEN 'ip:' || pg_catalog.left(v_ip, 80) END,
    CASE WHEN v_sub IS NOT NULL THEN 'sub:' || v_sub END,
    'anon:global'
  );
END;
$function$;

REVOKE ALL ON FUNCTION privado.extraer_bucket_qr() FROM PUBLIC, anon, authenticated;

-- --------------------------------------------------------------------------------------
-- 2. QR PÚBLICO Y SOLICITUDES WEB (create_public_order_request_v1, accept, rechazar)
-- --------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.resolver_mesa_por_token_qr(p_token_qr text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_bucket text;
  v_window timestamptz;
  v_hits integer;
  v_cfg public.configuracion_operativa%ROWTYPE;
  v_clean_token text;
  v_mesa record;
BEGIN
  v_bucket := privado.extraer_bucket_qr();
  v_window := pg_catalog.date_trunc('minute', now());

  -- Purga acotada en cada consulta para impedir crecimiento ilimitado
  DELETE FROM privado.qr_lookup_rate_limit
  WHERE window_start < now() - interval '15 minutes';

  -- Si este bucket ya acumuló >= 30 fallos en el minuto en curso, bloquear de inmediato
  SELECT r.hits INTO v_hits
  FROM privado.qr_lookup_rate_limit r
  WHERE r.bucket_key = v_bucket
    AND r.window_start = v_window;

  IF COALESCE(v_hits, 0) >= 30 THEN
    RETURN jsonb_build_object(
      'status', 'error',
      'error_code', 'QR_RATE_LIMITED',
      'message', 'Demasiadas consultas seguidas. Intentá nuevamente en un minuto.'
    );
  END IF;

  SELECT * INTO v_cfg
  FROM public.configuracion_operativa co
  WHERE co.sucursal_id = 1
  LIMIT 1;

  IF FOUND AND v_cfg.pedidos_qr_activos IS NOT TRUE THEN
    RETURN jsonb_build_object(
      'status', 'error',
      'error_code', 'QR_ORDERS_DISABLED',
      'message', COALESCE(NULLIF(pg_catalog.btrim(COALESCE(v_cfg.mensaje_cierre_qr, '')), ''), 'Los pedidos por QR en mesa no están habilitados en este momento.')
    );
  END IF;

  v_clean_token := NULLIF(pg_catalog.btrim(COALESCE(p_token_qr, '')), '');

  SELECT
    m.id,
    m.numero,
    COALESCE(m.nombre, 'Mesa ' || m.numero) AS nombre,
    m.capacidad,
    m.estado,
    z.nombre AS zona_nombre
  INTO v_mesa
  FROM public.mesas m
  JOIN public.zonas z ON z.id = m.zona_id
  WHERE v_clean_token IS NOT NULL
    AND m.token_qr = v_clean_token
    AND m.activa = true
    AND z.activa = true
    AND m.estado <> 'fuera_servicio'
  LIMIT 1;

  -- Contar ÚNICAMENTE consultas fallidas (evita falsos positivos bajo NAT / Wi-Fi del local)
  IF NOT FOUND THEN
    INSERT INTO privado.qr_lookup_rate_limit (bucket_key, window_start, hits)
    VALUES (v_bucket, v_window, 1)
    ON CONFLICT (bucket_key, window_start)
    DO UPDATE SET hits = privado.qr_lookup_rate_limit.hits + 1
    RETURNING hits INTO v_hits;

    IF v_hits > 30 THEN
      RETURN jsonb_build_object(
        'status', 'error',
        'error_code', 'QR_RATE_LIMITED',
        'message', 'Demasiadas consultas seguidas. Intentá nuevamente en un minuto.'
      );
    END IF;

    RETURN jsonb_build_object(
      'status', 'error',
      'error_code', 'TABLE_NOT_FOUND',
      'message', 'El código QR no corresponde a una mesa disponible.'
    );
  END IF;

  RETURN jsonb_build_object(
    'status', 'success',
    'pedidos_qr_activos', true,
    'mesa', jsonb_build_object(
      'id', v_mesa.id,
      'numero', v_mesa.numero,
      'nombre', v_mesa.nombre,
      'capacidad', v_mesa.capacidad,
      'estado', v_mesa.estado,
      'zona_nombre', v_mesa.zona_nombre
    )
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.resolver_mesa_por_token_qr(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.resolver_mesa_por_token_qr(text) TO anon, authenticated, service_role;

-- --------------------------------------------------------------------------------------

-- Firma 10-arg sin DEFAULTs para convivir con la firma legacy 9-arg sin colisión SQL/PGRST203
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

    -- Servidor fuerza canal En mesa y mesa resuelta desde token (previene spoofing)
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

  -- Pre-validación y resolución contra catálogo web público (visible_menu_web = true)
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

  -- Resolución segura de cliente (F1-2C-M2 intacta):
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

-- Wrapper retrocompatible 9-arg (sin p_mesa_token): preserva llamadas heredadas y verificación ACL existente
CREATE OR REPLACE FUNCTION public.create_public_order_request_v1(
  p_client_info jsonb DEFAULT '{}'::jsonb,
  p_tipo_servicio_id bigint DEFAULT NULL::bigint,
  p_numero_mesa text DEFAULT NULL::text,
  p_direccion_entrega text DEFAULT NULL::text,
  p_referencias text DEFAULT NULL::text,
  p_nota_general text DEFAULT NULL::text,
  p_metodo_pago_id bigint DEFAULT NULL::bigint,
  p_location jsonb DEFAULT NULL::jsonb,
  p_items jsonb DEFAULT '[]'::jsonb
)
RETURNS jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT public.create_public_order_request_v1(
    p_client_info,
    p_tipo_servicio_id,
    p_numero_mesa,
    p_direccion_entrega,
    p_referencias,
    p_nota_general,
    p_metodo_pago_id,
    p_location,
    p_items,
    NULL::text
  );
$function$;

REVOKE ALL ON FUNCTION public.create_public_order_request_v1(jsonb, bigint, text, text, text, text, bigint, jsonb, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_public_order_request_v1(jsonb, bigint, text, text, text, text, bigint, jsonb, jsonb) TO anon, authenticated, service_role;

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

-- --------------------------------------------------------------------------------------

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

-- --------------------------------------------------------------------------------------
-- 3. GESTIÓN DE MESAS, TOKEN QR (EXCLUSIVO ADMIN/GERENTE) Y CONFIGURACIÓN OPERATIVA
-- --------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.obtener_qr_mesas_v1(p_mesa_id bigint DEFAULT NULL::bigint)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_mesas jsonb;
BEGIN
  IF (SELECT auth.uid()) IS NULL
     OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente'])) THEN
    RAISE EXCEPTION 'Acceso denegado: solo administración o gerencia pueden consultar códigos QR de mesas.'
      USING ERRCODE = '42501';
  END IF;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', m.id,
        'zona_id', m.zona_id,
        'zona_nombre', z.nombre,
        'numero', m.numero,
        'nombre', COALESCE(m.nombre, 'Mesa ' || m.numero),
        'capacidad', m.capacidad,
        'estado', m.estado,
        'activa', m.activa,
        'token_qr', m.token_qr,
        'qr_generado_en', m.qr_generado_en
      )
      ORDER BY z.orden_visual ASC, m.numero ASC, m.id ASC
    ),
    '[]'::jsonb
  )
  INTO v_mesas
  FROM public.mesas m
  JOIN public.zonas z ON z.id = m.zona_id
  WHERE m.sucursal_id = 1
    AND (p_mesa_id IS NULL OR m.id = p_mesa_id);

  RETURN jsonb_build_object('status', 'success', 'mesas', v_mesas);
END;
$function$;

REVOKE ALL ON FUNCTION public.obtener_qr_mesas_v1(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.obtener_qr_mesas_v1(bigint) TO authenticated, service_role;

-- --------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.rotar_token_qr_mesa_v1(p_mesa_id bigint)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_old public.mesas%ROWTYPE;
  v_new public.mesas%ROWTYPE;
BEGIN
  IF v_uid IS NULL OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente'])) THEN
    RAISE EXCEPTION 'Acceso denegado: solo administración o gerencia pueden rotar tokens QR.'
      USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_old FROM public.mesas WHERE id = p_mesa_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'TABLE_NOT_FOUND', 'message', 'Mesa no encontrada.');
  END IF;

  UPDATE public.mesas
  SET token_qr = pg_catalog.encode(extensions.gen_random_bytes(16), 'hex'),
      qr_generado_en = now()
  WHERE id = p_mesa_id
  RETURNING * INTO v_new;

  INSERT INTO public.registros_auditoria (
    tabla, registro_id, accion, actor_usuario_id, rol_actor, motivo, datos_anteriores, datos_nuevos
  )
  VALUES (
    'mesas', p_mesa_id::text, 'UPDATE', v_uid, privado.rol_actual_activo(), 'Rotación manual de QR',
    jsonb_build_object('qr_generado_en', v_old.qr_generado_en),
    jsonb_build_object('qr_generado_en', v_new.qr_generado_en, 'rotado', true)
  );

  RETURN jsonb_build_object(
    'status', 'success',
    'mesa_id', v_new.id,
    'numero', v_new.numero,
    'token_qr', v_new.token_qr,
    'qr_generado_en', v_new.qr_generado_en
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.rotar_token_qr_mesa_v1(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rotar_token_qr_mesa_v1(bigint) TO authenticated, service_role;

-- --------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.admin_gestionar_mesa_v1(
  p_accion text,
  p_mesa_id bigint DEFAULT NULL::bigint,
  p_payload jsonb DEFAULT '{}'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_existing public.mesas%ROWTYPE;
  v_saved public.mesas%ROWTYPE;
  v_zona_id bigint;
  v_numero text;
  v_nombre text;
  v_capacidad smallint;
  v_activa boolean;
BEGIN
  IF v_uid IS NULL OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente'])) THEN
    RAISE EXCEPTION 'Acceso denegado: solo administración o gerencia pueden administrar mesas.'
      USING ERRCODE = '42501';
  END IF;

  IF p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object' THEN
    RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_PAYLOAD', 'message', 'Formato inválido.');
  END IF;

  IF p_accion = 'crear' THEN
    v_zona_id := NULLIF(pg_catalog.btrim(COALESCE(p_payload->>'zona_id', '')), '')::bigint;
    IF v_zona_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.zonas z WHERE z.id = v_zona_id) THEN
      RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_ZONE', 'message', 'La zona seleccionada no existe.');
    END IF;

    v_numero := NULLIF(pg_catalog.left(pg_catalog.btrim(COALESCE(p_payload->>'numero', '')), 20), '');
    IF v_numero IS NULL THEN
      RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_TABLE_NUMBER', 'message', 'El número o código de mesa es obligatorio.');
    END IF;

    IF EXISTS (SELECT 1 FROM public.mesas m WHERE m.sucursal_id = 1 AND pg_catalog.lower(m.numero) = pg_catalog.lower(v_numero)) THEN
      RETURN jsonb_build_object('status', 'error', 'error_code', 'DUPLICATE_TABLE_NUMBER', 'message', 'Ya existe otra mesa con ese número.');
    END IF;

    v_nombre := COALESCE(NULLIF(pg_catalog.left(pg_catalog.btrim(COALESCE(p_payload->>'nombre', '')), 60), ''), 'Mesa ' || v_numero);
    v_capacidad := COALESCE(NULLIF(pg_catalog.btrim(COALESCE(p_payload->>'capacidad', '')), '')::smallint, 4);
    IF v_capacidad < 1 OR v_capacidad > 40 THEN
      RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_CAPACITY', 'message', 'La capacidad debe estar entre 1 y 40 personas.');
    END IF;

    INSERT INTO public.mesas (sucursal_id, zona_id, numero, nombre, capacidad, activa)
    VALUES (1, v_zona_id, v_numero, v_nombre, v_capacidad, COALESCE((p_payload->>'activa')::boolean, true))
    RETURNING * INTO v_saved;

  ELSIF p_accion = 'actualizar' THEN
    SELECT * INTO v_existing FROM public.mesas WHERE id = p_mesa_id FOR UPDATE;
    IF NOT FOUND THEN
      RETURN jsonb_build_object('status', 'error', 'error_code', 'TABLE_NOT_FOUND', 'message', 'Mesa no encontrada.');
    END IF;

    v_zona_id := COALESCE(NULLIF(pg_catalog.btrim(COALESCE(p_payload->>'zona_id', '')), '')::bigint, v_existing.zona_id);
    IF NOT EXISTS (SELECT 1 FROM public.zonas z WHERE z.id = v_zona_id) THEN
      RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_ZONE', 'message', 'La zona seleccionada no existe.');
    END IF;

    IF p_payload ? 'numero' THEN
      v_numero := NULLIF(pg_catalog.left(pg_catalog.btrim(COALESCE(p_payload->>'numero', '')), 20), '');
      IF v_numero IS NULL THEN
        RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_TABLE_NUMBER', 'message', 'El número de mesa es obligatorio.');
      END IF;
    ELSE
      v_numero := v_existing.numero;
    END IF;

    IF EXISTS (
      SELECT 1 FROM public.mesas m
      WHERE m.sucursal_id = 1 AND pg_catalog.lower(m.numero) = pg_catalog.lower(v_numero) AND m.id <> p_mesa_id
    ) THEN
      RETURN jsonb_build_object('status', 'error', 'error_code', 'DUPLICATE_TABLE_NUMBER', 'message', 'Ya existe otra mesa con ese número.');
    END IF;

    v_nombre := COALESCE(NULLIF(pg_catalog.left(pg_catalog.btrim(COALESCE(p_payload->>'nombre', '')), 60), ''), v_existing.nombre);
    v_capacidad := COALESCE(NULLIF(pg_catalog.btrim(COALESCE(p_payload->>'capacidad', '')), '')::smallint, v_existing.capacidad);
    IF v_capacidad < 1 OR v_capacidad > 40 THEN
      RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_CAPACITY', 'message', 'La capacidad debe estar entre 1 y 40 personas.');
    END IF;

    v_activa := COALESCE((p_payload->>'activa')::boolean, v_existing.activa);
    IF v_activa = false AND EXISTS (
      SELECT 1 FROM public.orders o WHERE o.mesa_id = p_mesa_id AND o.estado_pedido IN ('pendiente', 'confirmado')
    ) THEN
      RETURN jsonb_build_object('status', 'error', 'error_code', 'TABLE_HAS_ACTIVE_ORDERS', 'message', 'No podés desactivar una mesa con cuentas activas.');
    END IF;

    UPDATE public.mesas
    SET zona_id = v_zona_id,
        numero = v_numero,
        nombre = v_nombre,
        capacidad = v_capacidad,
        activa = v_activa
    WHERE id = p_mesa_id
    RETURNING * INTO v_saved;
  ELSE
    RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_ACTION', 'message', 'Acción inválida (usa crear o actualizar).');
  END IF;

  RETURN jsonb_build_object(
    'status', 'success',
    'mesa', jsonb_build_object(
      'id', v_saved.id,
      'sucursal_id', v_saved.sucursal_id,
      'zona_id', v_saved.zona_id,
      'numero', v_saved.numero,
      'nombre', v_saved.nombre,
      'capacidad', v_saved.capacidad,
      'estado', v_saved.estado,
      'activa', v_saved.activa,
      'orden_actual_id', v_saved.orden_actual_id
    )
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_gestionar_mesa_v1(text, bigint, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_gestionar_mesa_v1(text, bigint, jsonb) TO authenticated, service_role;

-- --------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.cambiar_estado_mesa_manual_v1(
  p_mesa_id bigint,
  p_estado text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_mesa public.mesas%ROWTYPE;
BEGIN
  IF (SELECT auth.uid()) IS NULL
     OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente', 'cajero', 'mesero'])) THEN
    RAISE EXCEPTION 'Permisos de personal POS requeridos para cambiar el estado de la mesa.'
      USING ERRCODE = '42501';
  END IF;

  IF p_estado IS NULL OR p_estado NOT IN ('disponible', 'reservada', 'limpieza', 'fuera_servicio') THEN
    RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_TABLE_STATE', 'message', 'Estado manual de mesa inválido.');
  END IF;

  SELECT * INTO v_mesa FROM public.mesas WHERE id = p_mesa_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'TABLE_NOT_FOUND', 'message', 'Mesa no encontrada.');
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.orders o
    WHERE o.mesa_id = p_mesa_id
      AND o.estado_pedido IN ('pendiente', 'confirmado')
  ) THEN
    RETURN jsonb_build_object(
      'status', 'error',
      'error_code', 'TABLE_HAS_ACTIVE_ORDERS',
      'message', 'La mesa tiene cuentas activas; cerralas o reasignalás antes de cambiar su estado manualmente.'
    );
  END IF;

  UPDATE public.mesas
  SET estado = p_estado,
      orden_actual_id = NULL
  WHERE id = p_mesa_id;

  RETURN jsonb_build_object('status', 'success', 'mesa_id', p_mesa_id, 'estado', p_estado);
END;
$function$;

REVOKE ALL ON FUNCTION public.cambiar_estado_mesa_manual_v1(bigint, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cambiar_estado_mesa_manual_v1(bigint, text) TO authenticated, service_role;

-- --------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.cambiar_servicio_o_mesa_orden_v1(
  p_order_id bigint,
  p_tipo_servicio_id bigint,
  p_mesa_id bigint DEFAULT NULL::bigint,
  p_numero_mesa text DEFAULT NULL::text,
  p_numero_comensales smallint DEFAULT NULL::smallint,
  p_direccion_entrega text DEFAULT NULL::text,
  p_referencias text DEFAULT NULL::text,
  p_latitude numeric DEFAULT NULL::numeric,
  p_longitude numeric DEFAULT NULL::numeric,
  p_accuracy numeric DEFAULT NULL::numeric
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_order public.orders%ROWTYPE;
  v_es_supervisor boolean;
  v_old_mesa_id bigint;
  v_new_mesa_id bigint := NULL;
  v_new_mesa_numero text := NULL;
  v_mesa_activa boolean;
  v_mesa_estado text;
  v_clean_mesa_text text;
  v_comensales smallint := NULL;
BEGIN
  IF v_uid IS NULL OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente', 'cajero', 'mesero'])) THEN
    RAISE EXCEPTION 'Permisos de personal POS requeridos para modificar servicio o mesa.'
      USING ERRCODE = '42501';
  END IF;

  IF p_tipo_servicio_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.tipos_servicio ts WHERE ts.id = p_tipo_servicio_id) THEN
    RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'SERVICE_TYPE_INVALID', 'message', 'Tipo de servicio inválido.');
  END IF;

  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_NOT_FOUND', 'message', 'Orden no encontrada.');
  END IF;

  IF v_order.estado_pedido = 'cancelado' THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_CANCELLED', 'message', 'No se puede reasignar una orden cancelada.');
  END IF;

  v_es_supervisor := (SELECT privado.tiene_rol(ARRAY['admin', 'gerente']));
  IF NOT v_es_supervisor AND (v_order.estado_pedido NOT IN ('pendiente', 'confirmado') OR v_order.estado_pago <> 'pendiente') THEN
    RETURN jsonb_build_object(
      'status', 'error',
      'error_code', 'ORDER_LOCKED_FOR_SERVICE_CHANGE',
      'message', 'Solo administración o gerencia pueden cambiar el servicio/mesa de órdenes cerradas o con cobros.'
    );
  END IF;

  v_old_mesa_id := v_order.mesa_id;
  v_clean_mesa_text := NULLIF(pg_catalog.btrim(COALESCE(p_numero_mesa, '')), '');

  IF p_tipo_servicio_id = 1 THEN
    IF p_mesa_id IS NOT NULL THEN
      SELECT m.id, m.numero, m.activa, m.estado
      INTO v_new_mesa_id, v_new_mesa_numero, v_mesa_activa, v_mesa_estado
      FROM public.mesas m
      WHERE m.id = p_mesa_id;

      IF NOT FOUND OR v_mesa_activa IS NOT TRUE OR v_mesa_estado = 'fuera_servicio' THEN
        RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'TABLE_NOT_AVAILABLE', 'message', 'La mesa destino no está disponible.');
      END IF;
      v_clean_mesa_text := v_new_mesa_numero;
    ELSIF v_clean_mesa_text IS NOT NULL THEN
      SELECT m.id, m.numero INTO v_new_mesa_id, v_new_mesa_numero
      FROM public.mesas m
      WHERE m.activa = true AND m.estado <> 'fuera_servicio'
        AND (pg_catalog.lower(m.numero) = pg_catalog.lower(v_clean_mesa_text) OR pg_catalog.lower(COALESCE(m.nombre, '')) = pg_catalog.lower(v_clean_mesa_text))
      LIMIT 1;
      IF v_new_mesa_numero IS NOT NULL THEN
        v_clean_mesa_text := v_new_mesa_numero;
      END IF;
    END IF;
    v_comensales := COALESCE(p_numero_comensales, v_order.numero_comensales);
  ELSE
    v_new_mesa_id := NULL;
    v_clean_mesa_text := NULL;
    v_comensales := NULL;
  END IF;

  UPDATE public.orders
  SET tipo_servicio_id = p_tipo_servicio_id,
      mesa_id = v_new_mesa_id,
      numero_mesa = v_clean_mesa_text,
      numero_comensales = v_comensales,
      direccion_entrega = CASE WHEN p_tipo_servicio_id = 3 THEN COALESCE(NULLIF(pg_catalog.btrim(COALESCE(p_direccion_entrega, '')), ''), direccion_entrega) ELSE NULL END,
      referencias = CASE WHEN p_tipo_servicio_id = 3 THEN COALESCE(NULLIF(pg_catalog.btrim(COALESCE(p_referencias, '')), ''), referencias) ELSE NULL END,
      latitude = CASE WHEN p_tipo_servicio_id = 3 THEN COALESCE(p_latitude, latitude) ELSE NULL END,
      longitude = CASE WHEN p_tipo_servicio_id = 3 THEN COALESCE(p_longitude, longitude) ELSE NULL END,
      accuracy = CASE WHEN p_tipo_servicio_id = 3 THEN COALESCE(p_accuracy, accuracy) ELSE NULL END
  WHERE id = p_order_id;

  -- Orden ascendente estricto de bloqueos sobre mesas para evitar deadlocks
  IF v_old_mesa_id IS NOT NULL AND v_new_mesa_id IS NOT NULL AND v_old_mesa_id <> v_new_mesa_id THEN
    PERFORM privado.sincronizar_estado_mesa_orden(LEAST(v_old_mesa_id, v_new_mesa_id));
    PERFORM privado.sincronizar_estado_mesa_orden(GREATEST(v_old_mesa_id, v_new_mesa_id));
  ELSE
    IF v_old_mesa_id IS NOT NULL THEN
      PERFORM privado.sincronizar_estado_mesa_orden(v_old_mesa_id);
    END IF;
    IF v_new_mesa_id IS NOT NULL AND v_new_mesa_id IS DISTINCT FROM v_old_mesa_id THEN
      PERFORM privado.sincronizar_estado_mesa_orden(v_new_mesa_id);
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'status', 'success',
    'order_id', p_order_id,
    'tipo_servicio_id', p_tipo_servicio_id,
    'mesa_id', v_new_mesa_id,
    'numero_mesa', v_clean_mesa_text
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.cambiar_servicio_o_mesa_orden_v1(bigint, bigint, bigint, text, smallint, text, text, numeric, numeric, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cambiar_servicio_o_mesa_orden_v1(bigint, bigint, bigint, text, smallint, text, text, numeric, numeric, numeric) TO authenticated, service_role;

-- --------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.actualizar_configuracion_operativa_v1(
  p_pedidos_web_activos boolean DEFAULT NULL::boolean,
  p_pedidos_qr_activos boolean DEFAULT NULL::boolean,
  p_mensaje_cierre_qr text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_prev public.configuracion_operativa%ROWTYPE;
  v_saved public.configuracion_operativa%ROWTYPE;
BEGIN
  IF v_uid IS NULL OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente'])) THEN
    RAISE EXCEPTION 'Acceso denegado: solo administración o gerencia pueden editar la configuración operativa.'
      USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_prev FROM public.configuracion_operativa WHERE sucursal_id = 1 FOR UPDATE;
  IF NOT FOUND THEN
    INSERT INTO public.configuracion_operativa (sucursal_id, updated_by) VALUES (1, v_uid) RETURNING * INTO v_prev;
  END IF;

  UPDATE public.configuracion_operativa
  SET pedidos_web_activos = COALESCE(p_pedidos_web_activos, v_prev.pedidos_web_activos),
      pedidos_qr_activos = COALESCE(p_pedidos_qr_activos, v_prev.pedidos_qr_activos),
      mensaje_cierre_qr = CASE WHEN p_mensaje_cierre_qr IS NULL THEN v_prev.mensaje_cierre_qr ELSE NULLIF(pg_catalog.left(pg_catalog.btrim(p_mensaje_cierre_qr), 250), '') END,
      updated_by = v_uid
  WHERE sucursal_id = 1
  RETURNING * INTO v_saved;

  RETURN jsonb_build_object(
    'status', 'success',
    'configuracion', to_jsonb(v_saved)
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.actualizar_configuracion_operativa_v1(boolean, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.actualizar_configuracion_operativa_v1(boolean, boolean, text) TO authenticated, service_role;

-- --------------------------------------------------------------------------------------
-- 4. PAGOS Y ESTADOS CON LIBERACIÓN ATÓMICA DE MESA
-- --------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.actualizar_estado_pedido_v1(p_order_id bigint, p_estado_pedido text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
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

  PERFORM privado.sincronizar_estado_mesa_orden(v_order.mesa_id);

  RETURN jsonb_build_object(
    'status', 'success',
    'order_id', p_order_id,
    'estado_pedido', p_estado_pedido
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.actualizar_estado_pedido_v1(bigint, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.actualizar_estado_pedido_v1(bigint, text) TO authenticated, service_role;

-- --------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.actualizar_estado_pedido_masivo_v1(p_order_ids bigint[], p_estado_pedido text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_es_supervisor boolean;
  v_order public.orders%ROWTYPE;
  v_updated_ids bigint[] := ARRAY[]::bigint[];
  v_mesa_ids bigint[] := ARRAY[]::bigint[];
  v_m_id bigint;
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

    IF v_order.mesa_id IS NOT NULL THEN
      v_mesa_ids := array_append(v_mesa_ids, v_order.mesa_id);
    END IF;
    v_updated_ids := array_append(v_updated_ids, v_order.id);
    v_updated_count := v_updated_count + 1;
  END LOOP;

  FOR v_m_id IN
    SELECT DISTINCT x FROM pg_catalog.unnest(v_mesa_ids) AS x ORDER BY x ASC
  LOOP
    PERFORM privado.sincronizar_estado_mesa_orden(v_m_id);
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

REVOKE ALL ON FUNCTION public.actualizar_estado_pedido_masivo_v1(bigint[], text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.actualizar_estado_pedido_masivo_v1(bigint[], text) TO authenticated, service_role;

-- --------------------------------------------------------------------------------------

-- Firma 4-arg sin DEFAULTs para convivir con wrapper 3-arg sin ambigüedad SQL/PGRST203
CREATE OR REPLACE FUNCTION public.registrar_pago_orden_v1(
  p_order_id bigint,
  p_pagos jsonb,
  p_turno_caja_id bigint,
  p_cerrar_orden boolean
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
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

  v_shift_res := privado.resolver_turno_caja_abierto(p_turno_caja_id);
  IF NOT COALESCE((v_shift_res->>'ok')::boolean, false) THEN
    RETURN jsonb_build_object(
      'status', 'error',
      'error_code', v_shift_res->>'error_code',
      'message', v_shift_res->>'message'
    );
  END IF;
  v_turno_caja_id := (v_shift_res->>'turno_caja_id')::bigint;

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
      v_recibido := NULL;
      v_cambio := 0;
      IF v_tipo_cuenta = 'terminal_pos' OR pg_catalog.lower(v_mp_nombre) LIKE '%tarjeta%' THEN
        v_tj_add := v_tj_add + v_monto;
      ELSE
        v_tr_add := v_tr_add + v_monto;
      END IF;
    END IF;

    IF NULLIF(pg_catalog.btrim(COALESCE(v_elem->>'numero_comensal', '')), '') IS NOT NULL THEN
      IF pg_catalog.btrim(v_elem->>'numero_comensal') !~ '^[0-9]+$' THEN
        RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_GUEST_NUMBER', 'message', 'Número de comensal inválido.');
      END IF;
      v_comensal := (v_elem->>'numero_comensal')::smallint;
      IF v_comensal < 1 OR v_comensal > 50 THEN
        RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_GUEST_NUMBER', 'message', 'Número de comensal fuera de rango.');
      END IF;
    ELSE
      v_comensal := NULL;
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

  IF COALESCE(p_cerrar_orden, false) = true
     AND v_updated_order.estado_pago = 'pagado'
     AND v_updated_order.estado_pedido IN ('pendiente', 'confirmado') THEN
    UPDATE public.orders
    SET estado_pedido = 'entregado',
        fecha_cierre = COALESCE(v_updated_order.fecha_cierre, now())
    WHERE id = p_order_id
    RETURNING * INTO v_updated_order;
  END IF;

  PERFORM privado.sincronizar_estado_mesa_orden(v_updated_order.mesa_id);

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
      'rol_actor', v_rol,
      'cerrar_orden', COALESCE(p_cerrar_orden, false)
    )
  );

  RETURN jsonb_build_object(
    'status', 'success',
    'order_id', p_order_id,
    'turno_caja_id', v_turno_caja_id,
    'estado_pago', v_updated_order.estado_pago,
    'estado_pedido', v_updated_order.estado_pedido,
    'mesa_id', v_updated_order.mesa_id,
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

REVOKE ALL ON FUNCTION public.registrar_pago_orden_v1(bigint, jsonb, bigint, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.registrar_pago_orden_v1(bigint, jsonb, bigint, boolean) TO authenticated, service_role;

-- Wrapper retrocompatible 3-arg (pre-cierre = false): preserva 'Crear y Cobrar en Caja' y chequeos ACL F2N
CREATE OR REPLACE FUNCTION public.registrar_pago_orden_v1(
  p_order_id bigint,
  p_pagos jsonb,
  p_turno_caja_id bigint DEFAULT NULL::bigint
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  IF (SELECT auth.uid()) IS NULL
     OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente', 'cajero', 'mesero'])) THEN
    RAISE EXCEPTION 'Permisos de personal POS requeridos para registrar pagos.'
      USING ERRCODE = '42501';
  END IF;

  RETURN public.registrar_pago_orden_v1(p_order_id, p_pagos, p_turno_caja_id, false);
END;
$function$;

REVOKE ALL ON FUNCTION public.registrar_pago_orden_v1(bigint, jsonb, bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.registrar_pago_orden_v1(bigint, jsonb, bigint) TO authenticated, service_role;

-- --------------------------------------------------------------------------------------

DROP FUNCTION IF EXISTS public.cobrar_ordenes_masivo_v1(bigint[], bigint);

CREATE OR REPLACE FUNCTION public.cobrar_ordenes_masivo_v1(
  p_order_ids bigint[],
  p_turno_caja_id bigint DEFAULT NULL::bigint,
  p_cerrar_ordenes boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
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
  v_mesa_ids bigint[] := ARRAY[]::bigint[];
  v_m_id bigint;
  v_updated_count int := 0;
  v_skipped_cancelled int := 0;
  v_skipped_paid int := 0;
  v_skipped_partial int := 0;
  v_skipped_refunded int := 0;
BEGIN
  IF v_uid IS NULL OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente', 'cajero', 'mesero'])) THEN
    RAISE EXCEPTION 'Permisos de personal POS requeridos para cobro masivo.'
      USING ERRCODE = '42501';
  END IF;

  IF p_order_ids IS NULL OR COALESCE(pg_catalog.cardinality(p_order_ids), 0) = 0 THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'EMPTY_ORDER_IDS', 'message', 'Debes seleccionar al menos una orden.');
  END IF;

  IF pg_catalog.array_ndims(p_order_ids) <> 1 THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'INVALID_ORDER_IDS', 'message', 'La lista de órdenes debe ser un arreglo unidimensional.');
  END IF;

  IF pg_catalog.cardinality(p_order_ids) > 200 THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_IDS_LIMIT_EXCEEDED', 'message', 'Se excedió el límite de 200 órdenes por cobro masivo.');
  END IF;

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

    v_rec := privado.recalcular_orden_financiera(v_rec.id);

    IF COALESCE(p_cerrar_ordenes, false) = true
       AND v_rec.estado_pago = 'pagado'
       AND v_rec.estado_pedido IN ('pendiente', 'confirmado') THEN
      UPDATE public.orders
      SET estado_pedido = 'entregado',
          fecha_cierre = COALESCE(v_rec.fecha_cierre, now())
      WHERE id = v_rec.id;
    END IF;

    IF v_rec.mesa_id IS NOT NULL THEN
      v_mesa_ids := array_append(v_mesa_ids, v_rec.mesa_id);
    END IF;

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

    FOR v_m_id IN
      SELECT DISTINCT x FROM pg_catalog.unnest(v_mesa_ids) AS x ORDER BY x ASC
    LOOP
      PERFORM privado.sincronizar_estado_mesa_orden(v_m_id);
    END LOOP;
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

REVOKE ALL ON FUNCTION public.cobrar_ordenes_masivo_v1(bigint[], bigint, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cobrar_ordenes_masivo_v1(bigint[], bigint, boolean) TO authenticated, service_role;

-- --------------------------------------------------------------------------------------
-- 5. KDS EN VIVO (obtener_cola_kds_v1, kds_avanzar_estado_item_v1, kds_avanzar_ronda_estacion_v1)
-- --------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.obtener_cola_kds_v1(
  p_estacion_codigo text DEFAULT NULL::text,
  p_incluir_servidos boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_clean_codigo text := NULLIF(pg_catalog.btrim(COALESCE(p_estacion_codigo, '')), '');
  v_items jsonb;
BEGIN
  IF (SELECT auth.uid()) IS NULL
     OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente', 'cajero', 'mesero', 'cocinero'])) THEN
    RAISE EXCEPTION 'Permisos de personal operativo requeridos para consultar cola KDS.'
      USING ERRCODE = '42501';
  END IF;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'item_id', oi.id,
        'order_id', o.id,
        'numero_orden', o.numero_orden,
        'tipo_servicio_id', o.tipo_servicio_id,
        'tipo_servicio_nombre', COALESCE(ts.nombre, 'En mesa'),
        'mesa_id', o.mesa_id,
        'mesa_numero', m.numero,
        'mesa_nombre', COALESCE(m.nombre, CASE WHEN m.numero IS NOT NULL THEN 'Mesa ' || m.numero ELSE NULL END),
        'zona_nombre', z.nombre,
        'numero_mesa', o.numero_mesa,
        'nota_general', o.nota_general,
        'fecha_creacion', o.fecha_creacion,
        'ronda', oi.ronda,
        'adicional', (oi.ronda > 1),
        'producto_id', oi.producto_id,
        'nombre_producto', oi.nombre_producto,
        'cantidad', oi.cantidad,
        'nota', oi.nota,
        'estacion_cocina_id', COALESCE(oi.estacion_cocina_id, ec_def.id),
        'estacion_codigo', COALESCE(ec.codigo, ec_def.codigo, 'cocina'),
        'estacion_nombre', COALESCE(ec.nombre, ec_def.nombre, 'Cocina y Guarniciones'),
        'estacion_color', COALESCE(ec.color_hex, ec_def.color_hex, '#D97706'),
        'estado_cocina', oi.estado_cocina,
        'iniciado_en', oi.iniciado_en,
        'listo_en', oi.listo_en,
        'servido_en', oi.servido_en,
        'tiempo_preparacion_min', p.tiempo_preparacion_min,
        'modificadores', COALESCE(
          (
            SELECT jsonb_agg(
              jsonb_build_object(
                'nombre', oim.nombre_modificador,
                'cantidad', oim.cantidad
              )
              ORDER BY oim.id ASC
            )
            FROM public.order_item_modificadores oim
            WHERE oim.order_item_id = oi.id
          ),
          '[]'::jsonb
        )
      )
      ORDER BY o.fecha_creacion ASC, oi.ronda ASC, oi.id ASC
    ),
    '[]'::jsonb
  )
  INTO v_items
  FROM public.order_items oi
  JOIN public.orders o ON o.id = oi.order_id
  LEFT JOIN public.tipos_servicio ts ON ts.id = o.tipo_servicio_id
  LEFT JOIN public.mesas m ON m.id = o.mesa_id
  LEFT JOIN public.zonas z ON z.id = m.zona_id
  LEFT JOIN public.productos p ON p.id = oi.producto_id
  LEFT JOIN public.estaciones_cocina ec ON ec.id = oi.estacion_cocina_id
  LEFT JOIN public.estaciones_cocina ec_def ON ec_def.sucursal_id = o.sucursal_id AND ec_def.codigo = 'cocina'
  WHERE o.estado_pedido IN ('pendiente', 'confirmado')
    AND COALESCE(oi.estado, 'activo') = 'activo'
    AND (
      oi.estado_cocina IN ('pendiente', 'en_preparacion', 'listo')
      OR (COALESCE(p_incluir_servidos, false) = true AND oi.estado_cocina = 'servido' AND oi.servido_en >= now() - interval '2 hours')
    )
    AND (v_clean_codigo IS NULL OR COALESCE(ec.codigo, ec_def.codigo, 'cocina') = v_clean_codigo);

  RETURN jsonb_build_object('status', 'success', 'items', v_items);
END;
$function$;

REVOKE ALL ON FUNCTION public.obtener_cola_kds_v1(text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.obtener_cola_kds_v1(text, boolean) TO authenticated, service_role;

-- --------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.kds_avanzar_estado_item_v1(
  p_order_item_id bigint,
  p_nuevo_estado text,
  p_motivo text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_rol text;
  v_item public.order_items%ROWTYPE;
  v_order public.orders%ROWTYPE;
  v_es_retroceso boolean := false;
  v_clean_motivo text;
  v_orden_completa_lista boolean;
BEGIN
  IF v_uid IS NULL
     OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente', 'cajero', 'mesero', 'cocinero'])) THEN
    RAISE EXCEPTION 'Permisos de personal operativo requeridos para actualizar KDS.'
      USING ERRCODE = '42501';
  END IF;

  IF p_nuevo_estado IS NULL OR p_nuevo_estado NOT IN ('pendiente', 'en_preparacion', 'listo', 'servido') THEN
    RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_KDS_STATE', 'message', 'Estado KDS inválido.');
  END IF;

  SELECT oi.* INTO v_item
  FROM public.order_items oi
  WHERE oi.id = p_order_item_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ITEM_NOT_FOUND', 'message', 'Platillo no encontrado.');
  END IF;

  SELECT * INTO v_order FROM public.orders o WHERE o.id = v_item.order_id;

  IF v_order.estado_pedido NOT IN ('pendiente', 'confirmado')
     OR COALESCE(v_item.estado, 'activo') = 'cancelado'
     OR v_item.estado_cocina = 'cancelado' THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ITEM_NOT_ACTIVE_FOR_KDS', 'message', 'El platillo o comanda ya no se encuentra activo en cocina.');
  END IF;

  IF v_item.estado_cocina = 'servido' THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'INVALID_STATE_TRANSITION', 'message', 'Un platillo ya servido es terminal y no puede retrocederse.');
  END IF;

  IF v_item.estado_cocina = p_nuevo_estado THEN
    SELECT NOT EXISTS (
      SELECT 1 FROM public.order_items oi2
      WHERE oi2.order_id = v_item.order_id
        AND COALESCE(oi2.estado, 'activo') = 'activo'
        AND oi2.estado_cocina IN ('pendiente', 'en_preparacion')
    ) INTO v_orden_completa_lista;

    RETURN jsonb_build_object(
      'status', 'success',
      'order_item_id', p_order_item_id,
      'estado_cocina', v_item.estado_cocina,
      'orden_completa_lista', v_orden_completa_lista
    );
  END IF;

  v_rol := privado.rol_actual_activo();

  IF v_item.estado_cocina = 'pendiente' AND p_nuevo_estado IN ('en_preparacion', 'listo') THEN
    v_es_retroceso := false;
  ELSIF v_item.estado_cocina = 'en_preparacion' AND p_nuevo_estado = 'listo' THEN
    v_es_retroceso := false;
  ELSIF v_item.estado_cocina = 'listo' AND p_nuevo_estado = 'servido' THEN
    v_es_retroceso := false;
  ELSIF (v_item.estado_cocina = 'en_preparacion' AND p_nuevo_estado = 'pendiente')
     OR (v_item.estado_cocina = 'listo' AND p_nuevo_estado = 'en_preparacion') THEN
    IF v_rol NOT IN ('cocinero', 'gerente', 'admin') THEN
      RETURN jsonb_build_object(
        'status', 'error',
        'error_code', 'FORBIDDEN_KDS_ROLLBACK',
        'message', 'Solo cocina, gerencia o administración pueden retroceder el estado en KDS.'
      );
    END IF;
    v_es_retroceso := true;
  ELSE
    RETURN jsonb_build_object(
      'status', 'error',
      'error_code', 'INVALID_STATE_TRANSITION',
      'message', format('Transición KDS no permitida: %s -> %s.', v_item.estado_cocina, p_nuevo_estado)
    );
  END IF;

  -- Actualiza únicamente columnas KDS (no toca estado, cantidad ni total para no disparar recálculo financiero)
  UPDATE public.order_items
  SET estado_cocina = p_nuevo_estado,
      iniciado_en = CASE
        WHEN p_nuevo_estado IN ('en_preparacion', 'listo') THEN COALESCE(iniciado_en, now())
        WHEN p_nuevo_estado = 'pendiente' THEN NULL
        ELSE iniciado_en
      END,
      listo_en = CASE
        WHEN p_nuevo_estado = 'listo' THEN now()
        WHEN p_nuevo_estado IN ('pendiente', 'en_preparacion') THEN NULL
        ELSE listo_en
      END,
      servido_en = CASE
        WHEN p_nuevo_estado = 'servido' THEN now()
        ELSE servido_en
      END
  WHERE id = p_order_item_id;

  IF v_es_retroceso THEN
    v_clean_motivo := COALESCE(
      NULLIF(pg_catalog.left(pg_catalog.btrim(COALESCE(p_motivo, '')), 250), ''),
      'Retroceso operativo desde KDS'
    );

    INSERT INTO public.registros_auditoria (
      tabla, registro_id, accion, actor_usuario_id, rol_actor, motivo, datos_anteriores, datos_nuevos
    )
    VALUES (
      'order_items', p_order_item_id::text, 'UPDATE', v_uid, v_rol, v_clean_motivo,
      jsonb_build_object('estado_cocina', v_item.estado_cocina),
      jsonb_build_object('estado_cocina', p_nuevo_estado)
    );

    INSERT INTO public.eventos_pedido (
      order_id, tipo_evento, estado_anterior, estado_nuevo, actor_usuario_id, detalles
    )
    VALUES (
      v_item.order_id, 'kds_estado_retrocedido', v_item.estado_cocina, p_nuevo_estado, v_uid,
      jsonb_build_object(
        'order_item_id', p_order_item_id,
        'nombre_producto', v_item.nombre_producto,
        'rol_actor', v_rol,
        'motivo', v_clean_motivo
      )
    );
  END IF;

  SELECT NOT EXISTS (
    SELECT 1 FROM public.order_items oi2
    WHERE oi2.order_id = v_item.order_id
      AND COALESCE(oi2.estado, 'activo') = 'activo'
      AND oi2.estado_cocina IN ('pendiente', 'en_preparacion')
  ) INTO v_orden_completa_lista;

  RETURN jsonb_build_object(
    'status', 'success',
    'order_item_id', p_order_item_id,
    'order_id', v_item.order_id,
    'estado_cocina', p_nuevo_estado,
    'orden_completa_lista', v_orden_completa_lista
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.kds_avanzar_estado_item_v1(bigint, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.kds_avanzar_estado_item_v1(bigint, text, text) TO authenticated, service_role;

-- --------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.kds_avanzar_ronda_estacion_v1(
  p_order_id bigint,
  p_ronda integer,
  p_estacion_codigo text,
  p_nuevo_estado text,
  p_motivo text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_item_rec record;
  v_res jsonb;
  v_updated_ids bigint[] := ARRAY[]::bigint[];
  v_clean_codigo text := NULLIF(pg_catalog.btrim(COALESCE(p_estacion_codigo, '')), '');
  v_last_complete boolean := false;
BEGIN
  IF (SELECT auth.uid()) IS NULL
     OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente', 'cajero', 'mesero', 'cocinero'])) THEN
    RAISE EXCEPTION 'Permisos de personal operativo requeridos para actualizar tanda en KDS.'
      USING ERRCODE = '42501';
  END IF;

  FOR v_item_rec IN
    SELECT oi.id
    FROM public.order_items oi
    LEFT JOIN public.estaciones_cocina ec ON ec.id = oi.estacion_cocina_id
    WHERE oi.order_id = p_order_id
      AND oi.ronda = COALESCE(p_ronda, 1)
      AND COALESCE(oi.estado, 'activo') = 'activo'
      AND oi.estado_cocina <> 'cancelado'
      AND oi.estado_cocina <> 'servido'
      AND (v_clean_codigo IS NULL OR COALESCE(ec.codigo, 'cocina') = v_clean_codigo)
    ORDER BY oi.id ASC
    FOR UPDATE OF oi
  LOOP
    v_res := public.kds_avanzar_estado_item_v1(v_item_rec.id, p_nuevo_estado, p_motivo);
    IF (v_res->>'status') <> 'success' THEN
      RETURN v_res;
    END IF;
    v_updated_ids := array_append(v_updated_ids, v_item_rec.id);
    v_last_complete := COALESCE((v_res->>'orden_completa_lista')::boolean, false);
  END LOOP;

  RETURN jsonb_build_object(
    'status', 'success',
    'order_id', p_order_id,
    'updated_ids', v_updated_ids,
    'updated_count', pg_catalog.cardinality(v_updated_ids),
    'orden_completa_lista', v_last_complete
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.kds_avanzar_ronda_estacion_v1(bigint, integer, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.kds_avanzar_ronda_estacion_v1(bigint, integer, text, text, text) TO authenticated, service_role;

-- --------------------------------------------------------------------------------------
-- 6. COLA CONFIABLE DE IMPRESIÓN (FOR UPDATE SKIP LOCKED + LEASE + RAWBT 'enviado')
-- --------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.reclamar_tickets_impresion_v1(
  p_estacion_codigo text DEFAULT NULL::text,
  p_tipos text[] DEFAULT ARRAY['ticket_cocina'::text, 'ticket_llevar'::text],
  p_limit integer DEFAULT 10,
  p_lease_seconds integer DEFAULT 120
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_rol text := privado.rol_actual_activo();
  v_clean_codigo text := NULLIF(pg_catalog.btrim(COALESCE(p_estacion_codigo, '')), '');
  v_limit integer := GREATEST(1, LEAST(COALESCE(p_limit, 10), 50));
  v_lease integer := GREATEST(15, LEAST(COALESCE(p_lease_seconds, 120), 900));
  v_claimed jsonb;
BEGIN
  IF v_uid IS NULL
     OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente', 'cajero', 'mesero', 'cocinero'])) THEN
    RAISE EXCEPTION 'Permisos operativos requeridos para reclamar cola de impresión.'
      USING ERRCODE = '42501';
  END IF;

  -- 1) Liberar reclamos huérfanos cuyo lease expiró
  UPDATE public.tickets
  SET estado_impresion = 'pendiente',
      reclamado_en = NULL,
      reclamado_por = NULL
  WHERE estado_impresion = 'reclamado'
    AND reclamado_en IS NOT NULL
    AND reclamado_en < now() - pg_catalog.make_interval(secs => v_lease);

  -- 2) Reclamar atómicamente con SKIP LOCKED
  WITH elegibles AS (
    SELECT t.id
    FROM public.tickets t
    LEFT JOIN public.estaciones_cocina ec ON ec.id = t.estacion_cocina_id
    WHERE t.estado_impresion = 'pendiente'
      AND (v_rol IS DISTINCT FROM 'cocinero' OR t.tipo = 'ticket_cocina')
      AND (p_tipos IS NULL OR t.tipo = ANY(p_tipos))
      AND (
        v_clean_codigo IS NULL
        OR ec.codigo = v_clean_codigo
      )
    ORDER BY t.created_at ASC, t.id ASC
    FOR UPDATE OF t SKIP LOCKED
    LIMIT v_limit
  ),
  reclamados AS (
    UPDATE public.tickets t
    SET estado_impresion = 'reclamado',
        reclamado_en = now(),
        reclamado_por = v_uid,
        intentos_impresion = t.intentos_impresion + 1
    FROM elegibles e
    WHERE t.id = e.id
    RETURNING t.*
  )
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', r.id,
        'order_id', r.order_id,
        'tipo', r.tipo,
        'estacion_cocina_id', r.estacion_cocina_id,
        'estacion_codigo', ec.codigo,
        'estacion_nombre', ec.nombre,
        'ronda', r.ronda,
        'estado_impresion', r.estado_impresion,
        'intentos_impresion', r.intentos_impresion,
        'payload_resumen', r.payload_resumen,
        'created_at', r.created_at
      )
      ORDER BY r.created_at ASC, r.id ASC
    ),
    '[]'::jsonb
  )
  INTO v_claimed
  FROM reclamados r
  LEFT JOIN public.estaciones_cocina ec ON ec.id = r.estacion_cocina_id;

  RETURN jsonb_build_object('status', 'success', 'tickets', v_claimed);
END;
$function$;

REVOKE ALL ON FUNCTION public.reclamar_tickets_impresion_v1(text, text[], integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reclamar_tickets_impresion_v1(text, text[], integer, integer) TO authenticated, service_role;

-- --------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.confirmar_ticket_impreso_v1(
  p_ticket_ids bigint[],
  p_transporte text DEFAULT 'web'::text,
  p_resultado text DEFAULT 'impreso'::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_final_state text;
  v_updated_ids bigint[];
BEGIN
  IF (SELECT auth.uid()) IS NULL
     OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente', 'cajero', 'mesero', 'cocinero'])) THEN
    RAISE EXCEPTION 'Permisos operativos requeridos para confirmar impresión.'
      USING ERRCODE = '42501';
  END IF;

  IF p_ticket_ids IS NULL OR COALESCE(pg_catalog.cardinality(p_ticket_ids), 0) = 0 THEN
    RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'EMPTY_TICKET_IDS', 'message', 'Debes indicar al menos un ticket.');
  END IF;

  IF p_transporte IS NULL OR p_transporte NOT IN ('bluetooth', 'rawbt', 'web', 'desktop') THEN
    RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_TRANSPORT', 'message', 'Transporte de impresión inválido.');
  END IF;

  IF p_resultado IS NULL OR p_resultado NOT IN ('enviado', 'impreso') THEN
    RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_PRINT_RESULT', 'message', 'Resultado de impresión inválido.');
  END IF;

  -- RawBT sin confirmación manual explícita pasa a 'enviado' (impreso sigue false hasta confirmación o reimpresión)
  v_final_state := CASE
    WHEN p_transporte = 'rawbt' AND p_resultado = 'enviado' THEN 'enviado'
    ELSE p_resultado
  END;

  WITH upd AS (
    UPDATE public.tickets t
    SET estado_impresion = v_final_state,
        transporte_usado = p_transporte,
        impreso = (v_final_state = 'impreso'),
        enviado_en = CASE WHEN v_final_state = 'enviado' THEN COALESCE(enviado_en, now()) ELSE COALESCE(enviado_en, now()) END,
        impreso_en = CASE WHEN v_final_state = 'impreso' THEN now() ELSE t.impreso_en END,
        reclamado_en = NULL,
        reclamado_por = NULL,
        ultimo_error = NULL
    WHERE t.id = ANY(p_ticket_ids)
      AND t.estado_impresion <> 'archivado_historico'
    RETURNING t.id
  )
  SELECT COALESCE(pg_catalog.array_agg(id ORDER BY id), ARRAY[]::bigint[])
  INTO v_updated_ids
  FROM upd;

  RETURN jsonb_build_object(
    'status', 'success',
    'estado_impresion', v_final_state,
    'updated_ids', v_updated_ids,
    'updated_count', pg_catalog.cardinality(v_updated_ids)
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.confirmar_ticket_impreso_v1(bigint[], text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.confirmar_ticket_impreso_v1(bigint[], text, text) TO authenticated, service_role;

-- --------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.reportar_error_impresion_v1(
  p_ticket_id bigint,
  p_error text,
  p_transporte text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_err text;
  v_tck public.tickets%ROWTYPE;
BEGIN
  IF (SELECT auth.uid()) IS NULL
     OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente', 'cajero', 'mesero', 'cocinero'])) THEN
    RAISE EXCEPTION 'Permisos operativos requeridos para reportar error de impresión.'
      USING ERRCODE = '42501';
  END IF;

  IF p_transporte IS NOT NULL AND p_transporte NOT IN ('bluetooth', 'rawbt', 'web', 'desktop') THEN
    RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_TRANSPORT', 'message', 'Transporte inválido.');
  END IF;

  SELECT * INTO v_tck FROM public.tickets WHERE id = p_ticket_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'TICKET_NOT_FOUND', 'message', 'Ticket no encontrado.');
  END IF;

  IF v_tck.estado_impresion = 'archivado_historico' THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'TICKET_ARCHIVED', 'message', 'Un ticket archivado no admite cambios.');
  END IF;

  v_err := COALESCE(NULLIF(pg_catalog.left(pg_catalog.btrim(COALESCE(p_error, '')), 500), ''), 'Error desconocido de impresora');

  UPDATE public.tickets
  SET estado_impresion = 'error',
      impreso = false,
      ultimo_error = v_err,
      transporte_usado = COALESCE(p_transporte, transporte_usado),
      reclamado_en = NULL,
      reclamado_por = NULL
  WHERE id = p_ticket_id;

  RETURN jsonb_build_object('status', 'success', 'ticket_id', p_ticket_id, 'estado_impresion', 'error', 'ultimo_error', v_err);
END;
$function$;

REVOKE ALL ON FUNCTION public.reportar_error_impresion_v1(bigint, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reportar_error_impresion_v1(bigint, text, text) TO authenticated, service_role;

-- --------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.reencolar_ticket_impresion_v1(p_ticket_id bigint)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_tck public.tickets%ROWTYPE;
BEGIN
  IF (SELECT auth.uid()) IS NULL
     OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente', 'cajero', 'mesero', 'cocinero'])) THEN
    RAISE EXCEPTION 'Permisos operativos requeridos para reencolar ticket.'
      USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_tck FROM public.tickets WHERE id = p_ticket_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'TICKET_NOT_FOUND', 'message', 'Ticket no encontrado.');
  END IF;

  IF v_tck.estado_impresion = 'archivado_historico' THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'TICKET_ARCHIVED', 'message', 'Los tickets archivados históricamente no pueden reencolarse.');
  END IF;

  UPDATE public.tickets
  SET estado_impresion = 'pendiente',
      impreso = false,
      reclamado_en = NULL,
      reclamado_por = NULL,
      ultimo_error = NULL
  WHERE id = p_ticket_id;

  RETURN jsonb_build_object('status', 'success', 'ticket_id', p_ticket_id, 'estado_impresion', 'pendiente');
END;
$function$;

REVOKE ALL ON FUNCTION public.reencolar_ticket_impresion_v1(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reencolar_ticket_impresion_v1(bigint) TO authenticated, service_role;

-- --------------------------------------------------------------------------------------
-- 7. PUBLICACIÓN REALTIME (order_items, tickets y mesas SIN token_qr)
-- --------------------------------------------------------------------------------------

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'order_items'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.order_items;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'tickets'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.tickets;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'mesas'
  ) THEN
    -- PostgreSQL 17: excluir token_qr de la lista de columnas replicadas por WAL Realtime
    ALTER PUBLICATION supabase_realtime ADD TABLE public.mesas (
      id, sucursal_id, zona_id, numero, nombre, capacidad, estado,
      qr_generado_en, unida_a_mesa_id, orden_actual_id, activa, created_at, updated_at
    );
  END IF;
END $$;

COMMIT;
