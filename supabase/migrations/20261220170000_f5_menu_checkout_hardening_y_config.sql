-- Migración: 20261220170000_f5_menu_checkout_hardening_y_config.sql
-- Propósito (Fase 2 Menú & Checkout Público):
--   1. Respalda configuracion_operativa en esquema privado.
--   2. Agrega columnas de contacto, dirección, horarios y tiempos en configuracion_operativa
--      y actualiza las coordenadas reales del local (San Pablo Huixtepec, Oax.).
--   3. Permite costo_envio NULL en order_requests, agrega requiere_confirmacion_envio e idempotency_key (uuid).
--   4. Agrega helper privado.punto_en_poligono_geojson y actualiza cotizar_envio_entrega_v1
--      para soportar poligono_geojson con respaldo Haversine y detección de borde de cobertura.
--   5. Elimina las sobrecargas antiguas (9, 10, 11 args) de create_public_order_request_v1 y deja
--      UNA sola función canónica (12 args con DEFAULT NULL) que valida SIEMPRE:
--      idempotencia, pedidos_web_activos/qr, horario (si configurado), cobertura y pedido mínimo,
--      y guarda costo_envio = NULL + requiere_confirmacion_envio = true cuando Delivery no trae coordenadas.

BEGIN;

-- 0. Respaldo interno en esquema privado (sin exponer en public / Advisors RLS)
CREATE TABLE IF NOT EXISTS privado.backup_20261220_configuracion_operativa AS
SELECT * FROM public.configuracion_operativa;

-- 1. Columnas de configuración operativa del local
ALTER TABLE public.configuracion_operativa
  ADD COLUMN IF NOT EXISTS telefono text,
  ADD COLUMN IF NOT EXISTS whatsapp text,
  ADD COLUMN IF NOT EXISTS direccion_local text,
  ADD COLUMN IF NOT EXISTS horarios_json jsonb,
  ADD COLUMN IF NOT EXISTS tiempo_estimado_llevar_min smallint NOT NULL DEFAULT 25,
  ADD COLUMN IF NOT EXISTS zona_horaria text NOT NULL DEFAULT 'America/Mexico_City';

UPDATE public.configuracion_operativa
SET latitud_local = 16.8242389,
    longitud_local = -96.7835369,
    coordenadas_actualizadas_en = now(),
    telefono = COALESCE(NULLIF(pg_catalog.btrim(telefono), ''), '951 222 4034'),
    whatsapp = COALESCE(NULLIF(pg_catalog.btrim(whatsapp), ''), '5219512224034'),
    direccion_local = COALESCE(NULLIF(pg_catalog.btrim(direccion_local), ''), 'C. Zaragoza 26, Barrio de la Soledad, 71265 San Pablo Huixtepec, Oax.'),
    tiempo_estimado_llevar_min = COALESCE(tiempo_estimado_llevar_min, 25),
    zona_horaria = COALESCE(NULLIF(pg_catalog.btrim(zona_horaria), ''), 'America/Mexico_City'),
    updated_at = now()
WHERE sucursal_id = 1;

-- 2. Endurecimiento de public.order_requests (envío por confirmar + idempotencia)
ALTER TABLE public.order_requests
  ALTER COLUMN costo_envio DROP NOT NULL,
  ALTER COLUMN costo_envio DROP DEFAULT;

ALTER TABLE public.order_requests
  ADD COLUMN IF NOT EXISTS requiere_confirmacion_envio boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS idempotency_key uuid;

CREATE UNIQUE INDEX IF NOT EXISTS idx_order_requests_idempotency_key_unique
  ON public.order_requests (idempotency_key)
  WHERE idempotency_key IS NOT NULL;

-- 3. Helper GeoJSON ray-casting (RFC 7946: [lng, lat]) sin requerir PostGIS
CREATE OR REPLACE FUNCTION privado.punto_en_anillo_geojson(
  p_lat numeric,
  p_lng numeric,
  p_ring jsonb
)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
SET search_path TO ''
AS $function$
DECLARE
  v_n int;
  v_i int;
  v_j int;
  v_xi double precision;
  v_yi double precision;
  v_xj double precision;
  v_yj double precision;
  v_x double precision := p_lng::double precision;
  v_y double precision := p_lat::double precision;
  v_inside boolean := false;
  v_intersect boolean;
BEGIN
  IF p_ring IS NULL OR jsonb_typeof(p_ring) <> 'array' THEN
    RETURN false;
  END IF;

  v_n := jsonb_array_length(p_ring);
  IF v_n < 3 THEN
    RETURN false;
  END IF;

  v_j := v_n - 1;
  FOR v_i IN 0..(v_n - 1) LOOP
    v_xi := (p_ring->v_i->>0)::double precision;
    v_yi := (p_ring->v_i->>1)::double precision;
    v_xj := (p_ring->v_j->>0)::double precision;
    v_yj := (p_ring->v_j->>1)::double precision;

    v_intersect := ((v_yi > v_y) <> (v_yj > v_y))
      AND (v_x < ((v_xj - v_xi) * (v_y - v_yi)) / NULLIF(v_yj - v_yi, 0) + v_xi);

    IF v_intersect THEN
      v_inside := NOT v_inside;
    END IF;
    v_j := v_i;
  END LOOP;

  RETURN v_inside;
EXCEPTION WHEN OTHERS THEN
  RETURN false;
END;
$function$;

CREATE OR REPLACE FUNCTION privado.punto_en_poligono_geojson(
  p_lat numeric,
  p_lng numeric,
  p_geojson jsonb
)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
SET search_path TO ''
AS $function$
DECLARE
  v_geom jsonb;
  v_type text;
  v_coords jsonb;
  v_poly jsonb;
  v_hole_idx int;
  v_in_outer boolean;
  v_in_hole boolean;
BEGIN
  IF p_geojson IS NULL OR jsonb_typeof(p_geojson) <> 'object' THEN
    RETURN false;
  END IF;

  v_type := p_geojson->>'type';
  IF v_type = 'Feature' THEN
    v_geom := p_geojson->'geometry';
    IF v_geom IS NULL OR jsonb_typeof(v_geom) <> 'object' THEN
      RETURN false;
    END IF;
    v_type := v_geom->>'type';
  ELSE
    v_geom := p_geojson;
  END IF;

  v_coords := v_geom->'coordinates';
  IF v_coords IS NULL OR jsonb_typeof(v_coords) <> 'array' THEN
    RETURN false;
  END IF;

  IF v_type = 'Polygon' THEN
    IF jsonb_array_length(v_coords) < 1 THEN
      RETURN false;
    END IF;
    v_in_outer := privado.punto_en_anillo_geojson(p_lat, p_lng, v_coords->0);
    IF NOT v_in_outer THEN
      RETURN false;
    END IF;
    IF jsonb_array_length(v_coords) > 1 THEN
      FOR v_hole_idx IN 1..(jsonb_array_length(v_coords) - 1) LOOP
        IF privado.punto_en_anillo_geojson(p_lat, p_lng, v_coords->v_hole_idx) THEN
          RETURN false;
        END IF;
      END LOOP;
    END IF;
    RETURN true;
  ELSIF v_type = 'MultiPolygon' THEN
    FOR v_poly IN SELECT * FROM jsonb_array_elements(v_coords) LOOP
      IF jsonb_typeof(v_poly) = 'array' AND jsonb_array_length(v_poly) >= 1 THEN
        IF privado.punto_en_anillo_geojson(p_lat, p_lng, v_poly->0) THEN
          v_in_hole := false;
          IF jsonb_array_length(v_poly) > 1 THEN
            FOR v_hole_idx IN 1..(jsonb_array_length(v_poly) - 1) LOOP
              IF privado.punto_en_anillo_geojson(p_lat, p_lng, v_poly->v_hole_idx) THEN
                v_in_hole := true;
                EXIT;
              END IF;
            END LOOP;
          END IF;
          IF NOT v_in_hole THEN
            RETURN true;
          END IF;
        END IF;
      END IF;
    END LOOP;
    RETURN false;
  END IF;

  RETURN false;
EXCEPTION WHEN OTHERS THEN
  RETURN false;
END;
$function$;

REVOKE ALL ON FUNCTION privado.punto_en_anillo_geojson(numeric, numeric, jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION privado.punto_en_poligono_geojson(numeric, numeric, jsonb) FROM PUBLIC;

-- 4. Helper de horario operativo (si horarios_json es NULL, NO bloquea)
CREATE OR REPLACE FUNCTION privado.esta_abierto_por_horario(
  p_horarios jsonb,
  p_tz text DEFAULT 'America/Mexico_City'
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SET search_path TO ''
AS $function$
DECLARE
  v_tz text := COALESCE(NULLIF(pg_catalog.btrim(p_tz), ''), 'America/Mexico_City');
  v_now timestamp;
  v_isodow int;
  v_hhmm text;
  v_day_key text;
  v_day_es text;
  v_entry jsonb;
  v_open text;
  v_close text;
BEGIN
  IF p_horarios IS NULL OR jsonb_typeof(p_horarios) <> 'object' OR p_horarios = '{}'::jsonb THEN
    RETURN true;
  END IF;

  v_now := now() AT TIME ZONE v_tz;
  v_isodow := EXTRACT(ISODOW FROM v_now)::int;
  v_hhmm := to_char(v_now, 'HH24:MI');

  v_day_key := CASE v_isodow
    WHEN 1 THEN 'mon'
    WHEN 2 THEN 'tue'
    WHEN 3 THEN 'wed'
    WHEN 4 THEN 'thu'
    WHEN 5 THEN 'fri'
    WHEN 6 THEN 'sat'
    ELSE 'sun'
  END;
  v_day_es := CASE v_isodow
    WHEN 1 THEN 'lunes'
    WHEN 2 THEN 'martes'
    WHEN 3 THEN 'miercoles'
    WHEN 4 THEN 'jueves'
    WHEN 5 THEN 'viernes'
    WHEN 6 THEN 'sabado'
    ELSE 'domingo'
  END;

  v_entry := COALESCE(
    p_horarios->v_day_key,
    p_horarios->v_day_es,
    p_horarios->(v_isodow::text)
  );

  IF v_entry IS NULL OR jsonb_typeof(v_entry) <> 'object' THEN
    RETURN true;
  END IF;

  IF (v_entry->>'abierto') IS NOT NULL AND (v_entry->>'abierto')::boolean = false THEN
    RETURN false;
  END IF;

  v_open := NULLIF(pg_catalog.btrim(COALESCE(v_entry->>'apertura', v_entry->>'open', '')), '');
  v_close := NULLIF(pg_catalog.btrim(COALESCE(v_entry->>'cierre', v_entry->>'close', '')), '');

  IF v_open IS NULL OR v_close IS NULL THEN
    RETURN true;
  END IF;

  IF v_open <= v_close THEN
    RETURN v_hhmm >= v_open AND v_hhmm <= v_close;
  ELSE
    -- Ventana que cruza medianoche
    RETURN v_hhmm >= v_open OR v_hhmm <= v_close;
  END IF;
EXCEPTION WHEN OTHERS THEN
  RETURN true;
END;
$function$;

REVOKE ALL ON FUNCTION privado.esta_abierto_por_horario(jsonb, text) FROM PUBLIC;

-- 5. cotizar_envio_entrega_v1 con soporte de poligono_geojson + respaldo Haversine
CREATE OR REPLACE FUNCTION public.cotizar_envio_entrega_v1(
  p_latitud numeric,
  p_longitud numeric,
  p_subtotal numeric DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_cfg public.configuracion_operativa%ROWTYPE;
  v_dist numeric(10,2);
  v_zona public.zonas_entrega%ROWTYPE;
  v_subtotal numeric(12,2);
  v_envio_gratis boolean;
  v_costo_final numeric(12,2);
  v_cumple_minimo boolean;
  v_max_radio numeric(10,2);
  v_match_tipo text := 'radio';
  v_en_borde boolean := false;
BEGIN
  IF p_latitud IS NULL OR p_longitud IS NULL
     OR p_latitud = 'NaN'::numeric OR p_longitud = 'NaN'::numeric
     OR p_latitud < -90 OR p_latitud > 90
     OR p_longitud < -180 OR p_longitud > 180 THEN
    RETURN jsonb_build_object(
      'status', 'validation_error',
      'error_code', 'INVALID_COORDINATES',
      'cobertura', false,
      'message', 'Las coordenadas de entrega son inválidas.'
    );
  END IF;

  SELECT * INTO v_cfg
  FROM public.configuracion_operativa
  WHERE sucursal_id = 1
  LIMIT 1;

  IF NOT FOUND OR v_cfg.latitud_local IS NULL OR v_cfg.longitud_local IS NULL THEN
    RETURN jsonb_build_object(
      'status', 'error',
      'error_code', 'LOCAL_COORDS_NOT_CONFIGURED',
      'cobertura', false,
      'message', 'El local aún no tiene configuradas sus coordenadas para cotizar envíos por distancia.'
    );
  END IF;

  v_dist := pg_catalog.round(
    privado.calcular_distancia_haversine_km(v_cfg.latitud_local, v_cfg.longitud_local, p_latitud, p_longitud),
    2
  );
  v_subtotal := GREATEST(0::numeric(12,2), COALESCE(p_subtotal, 0)::numeric(12,2));

  SELECT MAX(ze.radio_max_km) INTO v_max_radio
  FROM public.zonas_entrega ze
  WHERE ze.sucursal_id = 1
    AND ze.activa = true;

  -- Prioridad 1: poligono_geojson si está definido
  SELECT ze.*
  INTO v_zona
  FROM public.zonas_entrega ze
  WHERE ze.sucursal_id = 1
    AND ze.activa = true
    AND ze.poligono_geojson IS NOT NULL
    AND privado.punto_en_poligono_geojson(p_latitud, p_longitud, ze.poligono_geojson)
  ORDER BY ze.orden ASC, ze.costo_envio ASC, ze.id ASC
  LIMIT 1;

  IF FOUND THEN
    v_match_tipo := 'poligono';
  ELSE
    -- Prioridad 2: respaldo por radio Haversine (solo zonas sin polígono o como fallback)
    SELECT ze.*
    INTO v_zona
    FROM public.zonas_entrega ze
    WHERE ze.sucursal_id = 1
      AND ze.activa = true
      AND v_dist >= ze.radio_min_km
      AND v_dist <= ze.radio_max_km
    ORDER BY ze.radio_min_km ASC, ze.costo_envio ASC, ze.id ASC
    LIMIT 1;

    IF NOT FOUND THEN
      RETURN jsonb_build_object(
        'status', 'out_of_coverage',
        'error_code', 'OUT_OF_COVERAGE',
        'cobertura', false,
        'distancia_km', v_dist,
        'radio_max_cobertura_km', v_max_radio,
        'distancia_borde_km', GREATEST(0::numeric(10,2), v_dist - COALESCE(v_max_radio, 0)),
        'message', 'Aún no llegamos a esta ubicación. Estás a ' || v_dist || ' km del local.'
      );
    END IF;
    v_match_tipo := 'radio';
  END IF;

  IF v_match_tipo = 'radio' AND v_max_radio IS NOT NULL AND v_max_radio > 0 THEN
    v_en_borde := (v_dist >= (v_max_radio * 0.90) AND v_dist <= v_max_radio);
  END IF;

  v_envio_gratis := (v_zona.envio_gratis_desde IS NOT NULL AND v_subtotal >= v_zona.envio_gratis_desde);
  v_costo_final := CASE WHEN v_envio_gratis THEN 0::numeric(12,2) ELSE v_zona.costo_envio END;
  v_cumple_minimo := (v_subtotal >= v_zona.pedido_minimo);

  RETURN jsonb_build_object(
    'status', 'success',
    'cobertura', true,
    'zona_entrega_id', v_zona.id,
    'zona_nombre', v_zona.nombre,
    'distancia_km', v_dist,
    'metodo_cobertura', v_match_tipo,
    'en_borde_cobertura', v_en_borde,
    'radio_max_cobertura_km', v_max_radio,
    'costo_envio_base', v_zona.costo_envio,
    'costo_envio_final', v_costo_final,
    'envio_gratis', v_envio_gratis,
    'envio_gratis_desde', v_zona.envio_gratis_desde,
    'pedido_minimo', v_zona.pedido_minimo,
    'cumple_pedido_minimo', v_cumple_minimo,
    'faltante_pedido_minimo', GREATEST(0::numeric(12,2), v_zona.pedido_minimo - v_subtotal),
    'tiempo_estimado_min', v_zona.tiempo_estimado_min
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.cotizar_envio_entrega_v1(numeric, numeric, numeric) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.cotizar_envio_entrega_v1(numeric, numeric, numeric) TO anon, authenticated, service_role;

-- 6. Cerrar bypass: revocar y eliminar sobrecargas 9, 10 y 11 args
DO $$
BEGIN
  IF to_regprocedure('public.create_public_order_request_v1(jsonb,bigint,text,text,text,text,bigint,jsonb,jsonb)') IS NOT NULL THEN
    REVOKE ALL ON FUNCTION public.create_public_order_request_v1(jsonb, bigint, text, text, text, text, bigint, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
    DROP FUNCTION public.create_public_order_request_v1(jsonb, bigint, text, text, text, text, bigint, jsonb, jsonb);
  END IF;

  IF to_regprocedure('public.create_public_order_request_v1(jsonb,bigint,text,text,text,text,bigint,jsonb,jsonb,text)') IS NOT NULL THEN
    REVOKE ALL ON FUNCTION public.create_public_order_request_v1(jsonb, bigint, text, text, text, text, bigint, jsonb, jsonb, text) FROM PUBLIC, anon, authenticated;
    DROP FUNCTION public.create_public_order_request_v1(jsonb, bigint, text, text, text, text, bigint, jsonb, jsonb, text);
  END IF;

  IF to_regprocedure('public.create_public_order_request_v1(jsonb,bigint,text,text,text,text,bigint,jsonb,jsonb,text,text)') IS NOT NULL THEN
    REVOKE ALL ON FUNCTION public.create_public_order_request_v1(jsonb, bigint, text, text, text, text, bigint, jsonb, jsonb, text, text) FROM PUBLIC, anon, authenticated;
    DROP FUNCTION public.create_public_order_request_v1(jsonb, bigint, text, text, text, text, bigint, jsonb, jsonb, text, text);
  END IF;
END $$;

-- 7. ÚNICA función canónica create_public_order_request_v1 (12 args con DEFAULT NULL en los 3 opcionales)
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
  p_mesa_token text DEFAULT NULL,
  p_codigo_cupon text DEFAULT NULL,
  p_idempotency_key uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  c_max_items constant int := 30;
  c_max_item_qty constant int := 25;

  v_existing public.order_requests%ROWTYPE;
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
  v_order_subtotal numeric(12, 2) := 0;

  v_zona_entrega_id bigint := NULL;
  v_costo_envio numeric(12, 2) := 0;
  v_requiere_confirmacion_envio boolean := false;
  v_cotizacion jsonb;

  v_clean_coupon text;
  v_coupon_eval jsonb;
  v_cupon_id bigint := NULL;
  v_codigo_cupon text := NULL;
  v_desc_prod numeric(12, 2) := 0;
  v_desc_envio numeric(12, 2) := 0;
  v_descuento_estimado numeric(12, 2) := 0;
  v_order_total numeric(12, 2) := 0;

  v_lineas_resueltas jsonb := '[]'::jsonb;
  v_linea jsonb;
  v_request_id bigint;
  v_request_code text;
  v_request_item_id bigint;
BEGIN
  -- 0. Idempotencia atómica si llega p_idempotency_key
  IF p_idempotency_key IS NOT NULL THEN
    PERFORM pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtext('order_req_idem:' || p_idempotency_key::text)
    );

    SELECT * INTO v_existing
    FROM public.order_requests
    WHERE idempotency_key = p_idempotency_key
    LIMIT 1;

    IF FOUND THEN
      RETURN jsonb_build_object(
        'status', 'success',
        'idempotent_replay', true,
        'request_id', v_existing.id,
        'request_code', v_existing.request_code,
        'costo_envio', v_existing.costo_envio,
        'requiere_confirmacion_envio', v_existing.requiere_confirmacion_envio,
        'descuento_estimado', COALESCE(v_existing.descuento_estimado, 0),
        'codigo_cupon', v_existing.codigo_cupon,
        'zona_entrega_id', v_existing.zona_entrega_id,
        'total', v_existing.total,
        'mesa_id', v_existing.mesa_id,
        'numero_mesa', v_existing.numero_mesa,
        'origen_qr', v_existing.origen_qr
      );
    END IF;
  END IF;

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
        'message', 'Los pedidos en línea están pausados en este momento.'
      );
    END IF;

    IF FOUND AND v_cfg.horarios_json IS NOT NULL
       AND NOT privado.esta_abierto_por_horario(v_cfg.horarios_json, v_cfg.zona_horaria) THEN
      RETURN jsonb_build_object(
        'status', 'error',
        'error_code', 'STORE_CLOSED',
        'message', 'El restaurante está cerrado en este momento. Revisa nuestro horario de atención.'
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

  -- Validación de productos contra catálogo web visible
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
    v_order_subtotal := v_order_subtotal + v_line_total;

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

  -- Cotización obligatoria de envío para Delivery (tipo_servicio_id = 3)
  IF v_tipo_servicio_final = 3 THEN
    IF v_lat IS NOT NULL AND v_lng IS NOT NULL
       AND v_cfg.latitud_local IS NOT NULL AND v_cfg.longitud_local IS NOT NULL THEN
      v_cotizacion := public.cotizar_envio_entrega_v1(v_lat, v_lng, v_order_subtotal);
      IF COALESCE(v_cotizacion->>'status', '') = 'out_of_coverage' THEN
        RETURN jsonb_build_object(
          'status', 'error',
          'error_code', 'OUT_OF_COVERAGE',
          'message', v_cotizacion->>'message'
        );
      ELSIF COALESCE(v_cotizacion->>'status', '') = 'success' THEN
        IF NOT COALESCE((v_cotizacion->>'cumple_pedido_minimo')::boolean, true) THEN
          RETURN jsonb_build_object(
            'status', 'error',
            'error_code', 'MINIMUM_ORDER_NOT_MET',
            'message', 'El pedido mínimo para ' || (v_cotizacion->>'zona_nombre') || ' es de $' || (v_cotizacion->>'pedido_minimo') || '.'
          );
        END IF;
        v_zona_entrega_id := (v_cotizacion->>'zona_entrega_id')::bigint;
        v_costo_envio := COALESCE((v_cotizacion->>'costo_envio_final')::numeric(12,2), 0);
        v_requiere_confirmacion_envio := false;
      ELSE
        -- Si no pudo cotizar por falta de config de coordenadas del local
        v_zona_entrega_id := NULL;
        v_costo_envio := NULL;
        v_requiere_confirmacion_envio := true;
      END IF;
    ELSE
      -- Delivery sin coordenadas: NUNCA guardar ni mostrar $0 como envío confirmado
      v_zona_entrega_id := NULL;
      v_costo_envio := NULL;
      v_requiere_confirmacion_envio := true;
    END IF;
  ELSE
    v_zona_entrega_id := NULL;
    v_costo_envio := 0;
    v_requiere_confirmacion_envio := false;
  END IF;

  -- Resolución segura de cliente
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

  -- Evaluación de cupón promocional
  v_clean_coupon := NULLIF(pg_catalog.upper(pg_catalog.btrim(COALESCE(p_codigo_cupon, ''))), '');
  IF v_clean_coupon IS NOT NULL THEN
    v_coupon_eval := privado.evaluar_cupon_interno(
      v_clean_coupon,
      v_order_subtotal,
      COALESCE(v_costo_envio, 0::numeric(12,2)),
      v_tipo_servicio_final,
      v_cliente_id,
      true
    );

    IF NOT COALESCE((v_coupon_eval->>'ok')::boolean, false) THEN
      RETURN jsonb_build_object(
        'status', 'error',
        'error_code', v_coupon_eval->>'error_code',
        'message', v_coupon_eval->>'message'
      );
    END IF;

    v_cupon_id := (v_coupon_eval->>'cupon_id')::bigint;
    v_codigo_cupon := v_coupon_eval->>'codigo';
    v_desc_prod := COALESCE((v_coupon_eval->>'descuento_productos')::numeric(12,2), 0);
    IF v_requiere_confirmacion_envio THEN
      v_desc_envio := 0;
    ELSE
      v_desc_envio := COALESCE((v_coupon_eval->>'descuento_envio')::numeric(12,2), 0);
      v_costo_envio := GREATEST(0::numeric(12,2), COALESCE(v_costo_envio, 0) - v_desc_envio);
    END IF;
    v_descuento_estimado := v_desc_prod + v_desc_envio;
  END IF;

  v_order_total := GREATEST(0::numeric(12,2), v_order_subtotal - v_desc_prod)
    + CASE WHEN v_requiere_confirmacion_envio THEN 0::numeric(12,2) ELSE COALESCE(v_costo_envio, 0) END;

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
    direccion_entrega, referencias, metodo_pago_id, latitude, longitude, accuracy,
    zona_entrega_id, costo_envio, requiere_confirmacion_envio,
    cupon_id, codigo_cupon, descuento_estimado, idempotency_key, expira_en
  )
  VALUES (
    v_cliente_id, 'pending', v_order_total, v_final_nota, v_tipo_servicio_final,
    v_mesa_id, v_origen_qr, v_numero_mesa,
    v_direccion_entrega, v_referencias, p_metodo_pago_id, v_lat, v_lng, v_acc,
    v_zona_entrega_id, v_costo_envio, v_requiere_confirmacion_envio,
    v_cupon_id, v_codigo_cupon, v_descuento_estimado, p_idempotency_key, now() + interval '2 hours'
  )
  RETURNING id, request_code INTO v_request_id, v_request_code;

  IF v_cupon_id IS NOT NULL THEN
    INSERT INTO public.canjes_cupon (
      sucursal_id, cupon_id, cliente_id, order_request_id,
      monto_descuento_aplicado, estado
    )
    VALUES (
      1, v_cupon_id, v_cliente_id, v_request_id,
      v_descuento_estimado, 'aplicado'
    );

    UPDATE public.cupones
    SET usos_actuales = usos_actuales + 1
    WHERE id = v_cupon_id;
  END IF;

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
    'idempotent_replay', false,
    'request_id', v_request_id,
    'request_code', v_request_code,
    'subtotal', v_order_subtotal,
    'costo_envio', v_costo_envio,
    'requiere_confirmacion_envio', v_requiere_confirmacion_envio,
    'descuento_estimado', v_descuento_estimado,
    'codigo_cupon', v_codigo_cupon,
    'zona_entrega_id', v_zona_entrega_id,
    'total', v_order_total,
    'mesa_id', v_mesa_id,
    'numero_mesa', v_numero_mesa,
    'origen_qr', v_origen_qr
  );
EXCEPTION WHEN unique_violation THEN
  IF p_idempotency_key IS NOT NULL THEN
    SELECT * INTO v_existing
    FROM public.order_requests
    WHERE idempotency_key = p_idempotency_key
    LIMIT 1;
    IF FOUND THEN
      RETURN jsonb_build_object(
        'status', 'success',
        'idempotent_replay', true,
        'request_id', v_existing.id,
        'request_code', v_existing.request_code,
        'costo_envio', v_existing.costo_envio,
        'requiere_confirmacion_envio', v_existing.requiere_confirmacion_envio,
        'descuento_estimado', COALESCE(v_existing.descuento_estimado, 0),
        'codigo_cupon', v_existing.codigo_cupon,
        'zona_entrega_id', v_existing.zona_entrega_id,
        'total', v_existing.total,
        'mesa_id', v_existing.mesa_id,
        'numero_mesa', v_existing.numero_mesa,
        'origen_qr', v_existing.origen_qr
      );
    END IF;
  END IF;
  RAISE;
END;
$function$;

REVOKE ALL ON FUNCTION public.create_public_order_request_v1(jsonb, bigint, text, text, text, text, bigint, jsonb, jsonb, text, text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_public_order_request_v1(jsonb, bigint, text, text, text, text, bigint, jsonb, jsonb, text, text, uuid) TO anon, authenticated, service_role;

COMMIT;
