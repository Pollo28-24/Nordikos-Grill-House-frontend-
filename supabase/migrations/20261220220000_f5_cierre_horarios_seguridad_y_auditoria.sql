-- Migración: 20261220220000_f5_cierre_horarios_seguridad_y_auditoria.sql
-- Propósito:
--   1. Helper exacto privado.esta_abierto_por_horario con intervalo semiabierto [apertura, cierre),
--      cruce de medianoche (incluyendo día anterior) y retorno NULL si horarios_json está vacío/null.
--   2. RPC público public.store_is_open(p_now timestamptz DEFAULT now()) para pruebas y lectura exacta.
--   3. Seguridad estricta + auditoría en public.admin_actualizar_config_domicilio_v1
--      (REVOKE PUBLIC/anon, GRANT authenticated/service_role, registro en public.registros_auditoria).
--   4. Nueva RPC public.admin_actualizar_horarios_v1 con validación y auditoría.
--   5. public.get_public_delivery_config() incluye horarios_json y zona_horaria.
--   6. Exención server-side de staff POS en public.create_public_order_request_v1
--      (auth.uid() + privado.tiene_rol, nunca parámetro de cliente) y cierre con STORE_CLOSED exacto.

BEGIN;

-- 1. Reemplazar privado.esta_abierto_por_horario (sin dejar sobrecarga 2-args)
DROP FUNCTION IF EXISTS privado.esta_abierto_por_horario(jsonb, text);

CREATE OR REPLACE FUNCTION privado.esta_abierto_por_horario(
  p_horarios jsonb,
  p_tz text DEFAULT 'America/Mexico_City',
  p_now timestamptz DEFAULT now()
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
  v_prev_isodow int;
  v_hhmm text;
  v_entry jsonb;
  v_prev_entry jsonb;
  v_open text;
  v_close text;
  v_prev_open text;
  v_prev_close text;
BEGIN
  IF p_horarios IS NULL OR jsonb_typeof(p_horarios) <> 'object' OR p_horarios = '{}'::jsonb THEN
    RETURN NULL;
  END IF;

  v_now := COALESCE(p_now, now()) AT TIME ZONE v_tz;
  v_isodow := EXTRACT(ISODOW FROM v_now)::int;
  v_prev_isodow := CASE WHEN v_isodow = 1 THEN 7 ELSE v_isodow - 1 END;
  v_hhmm := to_char(v_now, 'HH24:MI');

  -- 1) Revisar si ayer tuvo ventana que cruzó medianoche hacia hoy
  v_prev_entry := COALESCE(
    p_horarios->(CASE v_prev_isodow WHEN 1 THEN 'mon' WHEN 2 THEN 'tue' WHEN 3 THEN 'wed' WHEN 4 THEN 'thu' WHEN 5 THEN 'fri' WHEN 6 THEN 'sat' ELSE 'sun' END),
    p_horarios->(CASE v_prev_isodow WHEN 1 THEN 'lunes' WHEN 2 THEN 'martes' WHEN 3 THEN 'miercoles' WHEN 4 THEN 'jueves' WHEN 5 THEN 'viernes' WHEN 6 THEN 'sabado' ELSE 'domingo' END),
    p_horarios->(v_prev_isodow::text)
  );
  IF v_prev_entry IS NOT NULL AND jsonb_typeof(v_prev_entry) = 'object'
     AND COALESCE((v_prev_entry->>'abierto')::boolean, true) = true THEN
    v_prev_open := NULLIF(pg_catalog.btrim(COALESCE(v_prev_entry->>'apertura', v_prev_entry->>'open', '')), '');
    v_prev_close := NULLIF(pg_catalog.btrim(COALESCE(v_prev_entry->>'cierre', v_prev_entry->>'close', '')), '');
    IF v_prev_open IS NOT NULL AND v_prev_close IS NOT NULL
       AND v_prev_open > v_prev_close
       AND v_hhmm < v_prev_close THEN
      RETURN true;
    END IF;
  END IF;

  -- 2) Evaluar día actual [apertura, cierre)
  v_entry := COALESCE(
    p_horarios->(CASE v_isodow WHEN 1 THEN 'mon' WHEN 2 THEN 'tue' WHEN 3 THEN 'wed' WHEN 4 THEN 'thu' WHEN 5 THEN 'fri' WHEN 6 THEN 'sat' ELSE 'sun' END),
    p_horarios->(CASE v_isodow WHEN 1 THEN 'lunes' WHEN 2 THEN 'martes' WHEN 3 THEN 'miercoles' WHEN 4 THEN 'jueves' WHEN 5 THEN 'viernes' WHEN 6 THEN 'sabado' ELSE 'domingo' END),
    p_horarios->(v_isodow::text)
  );

  IF v_entry IS NULL OR jsonb_typeof(v_entry) <> 'object' THEN
    RETURN false;
  END IF;

  IF (v_entry->>'abierto') IS NOT NULL AND (v_entry->>'abierto')::boolean = false THEN
    RETURN false;
  END IF;

  v_open := NULLIF(pg_catalog.btrim(COALESCE(v_entry->>'apertura', v_entry->>'open', '')), '');
  v_close := NULLIF(pg_catalog.btrim(COALESCE(v_entry->>'cierre', v_entry->>'close', '')), '');

  IF v_open IS NULL OR v_close IS NULL THEN
    RETURN NULL;
  END IF;

  IF v_open < v_close THEN
    RETURN v_hhmm >= v_open AND v_hhmm < v_close;
  ELSIF v_open > v_close THEN
    -- Cruce de medianoche: abierto desde v_open hasta las 23:59 (y mañana < v_close)
    RETURN v_hhmm >= v_open;
  ELSE
    RETURN false;
  END IF;
EXCEPTION WHEN OTHERS THEN
  RETURN NULL;
END;
$function$;

REVOKE ALL ON FUNCTION privado.esta_abierto_por_horario(jsonb, text, timestamptz) FROM PUBLIC;

-- 2. Helper público store_is_open(p_now timestamptz DEFAULT now())
CREATE OR REPLACE FUNCTION public.store_is_open(p_now timestamptz DEFAULT now())
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO ''
AS $function$
  SELECT privado.esta_abierto_por_horario(co.horarios_json, co.zona_horaria, COALESCE(p_now, now()))
  FROM public.configuracion_operativa co
  WHERE co.sucursal_id = 1
  LIMIT 1;
$function$;

REVOKE ALL ON FUNCTION public.store_is_open(timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.store_is_open(timestamptz) TO anon, authenticated, service_role;

-- 3. Endurecer y auditar public.admin_actualizar_config_domicilio_v1
CREATE OR REPLACE FUNCTION public.admin_actualizar_config_domicilio_v1(
  p_modo_cobertura_envio text,
  p_tarifa_envio_fija numeric DEFAULT NULL,
  p_pedido_minimo_envio_fijo numeric DEFAULT NULL,
  p_envio_gratis_desde_fijo numeric DEFAULT NULL,
  p_nota_envio text DEFAULT NULL,
  p_avisar_distancia_mayor_km numeric DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_modo text := pg_catalog.btrim(COALESCE(p_modo_cobertura_envio, ''));
  v_nota text := NULLIF(pg_catalog.btrim(COALESCE(p_nota_envio, '')), '');
  v_prev public.configuracion_operativa%ROWTYPE;
  v_row public.configuracion_operativa%ROWTYPE;
  v_rol text;
BEGIN
  IF v_uid IS NULL OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente'])) THEN
    RAISE EXCEPTION 'Permisos de administrador o gerente requeridos.'
      USING ERRCODE = '42501';
  END IF;

  IF v_modo NOT IN ('por_zonas', 'sin_limite_tarifa_fija') THEN
    RETURN jsonb_build_object('status', 'validation_error', 'message', 'Modo de cobertura inválido.');
  END IF;

  IF v_modo = 'sin_limite_tarifa_fija' AND p_tarifa_envio_fija IS NULL THEN
    RETURN jsonb_build_object('status', 'validation_error', 'message', 'Indica una tarifa fija (0 = sin costo).');
  END IF;

  IF p_tarifa_envio_fija IS NOT NULL AND (p_tarifa_envio_fija < 0 OR p_tarifa_envio_fija > 9999) THEN
    RETURN jsonb_build_object('status', 'validation_error', 'message', 'La tarifa fija debe estar entre $0 y $9,999.');
  END IF;

  IF p_pedido_minimo_envio_fijo IS NOT NULL AND p_pedido_minimo_envio_fijo < 0 THEN
    RETURN jsonb_build_object('status', 'validation_error', 'message', 'El pedido mínimo no puede ser negativo.');
  END IF;

  IF p_envio_gratis_desde_fijo IS NOT NULL AND p_envio_gratis_desde_fijo < 0 THEN
    RETURN jsonb_build_object('status', 'validation_error', 'message', 'El monto de envío gratis no puede ser negativo.');
  END IF;

  IF v_nota IS NOT NULL AND pg_catalog.char_length(v_nota) > 160 THEN
    RETURN jsonb_build_object('status', 'validation_error', 'message', 'La nota de envío no puede exceder 160 caracteres.');
  END IF;

  IF p_avisar_distancia_mayor_km IS NOT NULL AND p_avisar_distancia_mayor_km <= 0 THEN
    RETURN jsonb_build_object('status', 'validation_error', 'message', 'El aviso de distancia debe ser mayor a 0 km.');
  END IF;

  SELECT * INTO v_prev
  FROM public.configuracion_operativa
  WHERE sucursal_id = 1
  FOR UPDATE;

  UPDATE public.configuracion_operativa
  SET modo_cobertura_envio = v_modo,
      tarifa_envio_fija = CASE WHEN p_tarifa_envio_fija IS NOT NULL THEN pg_catalog.round(p_tarifa_envio_fija, 2) ELSE tarifa_envio_fija END,
      pedido_minimo_envio_fijo = CASE WHEN v_modo = 'sin_limite_tarifa_fija' THEN NULLIF(pg_catalog.round(COALESCE(p_pedido_minimo_envio_fijo, -1), 2), -1) ELSE pedido_minimo_envio_fijo END,
      envio_gratis_desde_fijo = CASE WHEN v_modo = 'sin_limite_tarifa_fija' THEN NULLIF(pg_catalog.round(COALESCE(p_envio_gratis_desde_fijo, -1), 2), -1) ELSE envio_gratis_desde_fijo END,
      nota_envio = v_nota,
      avisar_distancia_mayor_km = CASE WHEN p_avisar_distancia_mayor_km IS NOT NULL THEN pg_catalog.round(p_avisar_distancia_mayor_km, 2) ELSE NULL END,
      updated_by = v_uid,
      updated_at = now()
  WHERE sucursal_id = 1
  RETURNING * INTO v_row;

  SELECT p.rol INTO v_rol FROM public.perfiles p WHERE p.usuario_id = v_uid LIMIT 1;

  INSERT INTO public.registros_auditoria (
    tabla, registro_id, accion, actor_usuario_id, rol_actor,
    datos_anteriores, datos_nuevos, motivo
  )
  VALUES (
    'configuracion_operativa',
    '1',
    'UPDATE',
    v_uid,
    v_rol,
    jsonb_build_object(
      'modo_cobertura_envio', v_prev.modo_cobertura_envio,
      'tarifa_envio_fija', v_prev.tarifa_envio_fija,
      'pedido_minimo_envio_fijo', v_prev.pedido_minimo_envio_fijo,
      'envio_gratis_desde_fijo', v_prev.envio_gratis_desde_fijo,
      'nota_envio', v_prev.nota_envio,
      'avisar_distancia_mayor_km', v_prev.avisar_distancia_mayor_km
    ),
    jsonb_build_object(
      'modo_cobertura_envio', v_row.modo_cobertura_envio,
      'tarifa_envio_fija', v_row.tarifa_envio_fija,
      'pedido_minimo_envio_fijo', v_row.pedido_minimo_envio_fijo,
      'envio_gratis_desde_fijo', v_row.envio_gratis_desde_fijo,
      'nota_envio', v_row.nota_envio,
      'avisar_distancia_mayor_km', v_row.avisar_distancia_mayor_km
    ),
    'Actualización configuración domicilio'
  );

  RETURN jsonb_build_object(
    'status', 'success',
    'config', jsonb_build_object(
      'modo_cobertura_envio', v_row.modo_cobertura_envio,
      'tarifa_envio_fija', v_row.tarifa_envio_fija,
      'pedido_minimo_envio_fijo', v_row.pedido_minimo_envio_fijo,
      'envio_gratis_desde_fijo', v_row.envio_gratis_desde_fijo,
      'nota_envio', v_row.nota_envio,
      'avisar_distancia_mayor_km', v_row.avisar_distancia_mayor_km
    )
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_actualizar_config_domicilio_v1(text, numeric, numeric, numeric, text, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_actualizar_config_domicilio_v1(text, numeric, numeric, numeric, text, numeric) TO authenticated, service_role;

-- 4. Nueva RPC para editar horario de atención por día (con validación y auditoría)
CREATE OR REPLACE FUNCTION public.admin_actualizar_horarios_v1(
  p_horarios_json jsonb,
  p_zona_horaria text DEFAULT 'America/Mexico_City'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_tz text := COALESCE(NULLIF(pg_catalog.btrim(p_zona_horaria), ''), 'America/Mexico_City');
  v_days text[] := ARRAY['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
  v_day text;
  v_entry jsonb;
  v_open text;
  v_close text;
  v_abierto boolean;
  v_clean jsonb := '{}'::jsonb;
  v_prev public.configuracion_operativa%ROWTYPE;
  v_row public.configuracion_operativa%ROWTYPE;
  v_rol text;
BEGIN
  IF v_uid IS NULL OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente'])) THEN
    RAISE EXCEPTION 'Permisos de administrador o gerente requeridos.'
      USING ERRCODE = '42501';
  END IF;

  IF p_horarios_json IS NULL OR jsonb_typeof(p_horarios_json) <> 'object' THEN
    RETURN jsonb_build_object('status', 'validation_error', 'message', 'Formato de horario inválido.');
  END IF;

  FOREACH v_day IN ARRAY v_days LOOP
    v_entry := p_horarios_json->v_day;
    IF v_entry IS NULL OR jsonb_typeof(v_entry) <> 'object' THEN
      RETURN jsonb_build_object('status', 'validation_error', 'message', 'Falta la configuración del día ' || v_day || '.');
    END IF;

    v_abierto := COALESCE((v_entry->>'abierto')::boolean, false);
    v_open := pg_catalog.btrim(COALESCE(v_entry->>'apertura', ''));
    v_close := pg_catalog.btrim(COALESCE(v_entry->>'cierre', ''));

    IF v_open !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' OR v_close !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' THEN
      RETURN jsonb_build_object('status', 'validation_error', 'message', 'Formato de hora inválido (usa HH:MM) en ' || v_day || '.');
    END IF;

    IF v_abierto AND v_open = v_close THEN
      RETURN jsonb_build_object('status', 'validation_error', 'message', 'La apertura y cierre no pueden ser iguales en ' || v_day || '.');
    END IF;

    v_clean := v_clean || jsonb_build_object(
      v_day,
      jsonb_build_object('abierto', v_abierto, 'apertura', v_open, 'cierre', v_close)
    );
  END LOOP;

  SELECT * INTO v_prev FROM public.configuracion_operativa WHERE sucursal_id = 1 FOR UPDATE;

  UPDATE public.configuracion_operativa
  SET horarios_json = v_clean,
      zona_horaria = v_tz,
      updated_by = v_uid,
      updated_at = now()
  WHERE sucursal_id = 1
  RETURNING * INTO v_row;

  SELECT p.rol INTO v_rol FROM public.perfiles p WHERE p.usuario_id = v_uid LIMIT 1;

  INSERT INTO public.registros_auditoria (
    tabla, registro_id, accion, actor_usuario_id, rol_actor,
    datos_anteriores, datos_nuevos, motivo
  )
  VALUES (
    'configuracion_operativa',
    '1',
    'UPDATE',
    v_uid,
    v_rol,
    jsonb_build_object('horarios_json', v_prev.horarios_json, 'zona_horaria', v_prev.zona_horaria),
    jsonb_build_object('horarios_json', v_row.horarios_json, 'zona_horaria', v_row.zona_horaria),
    'Actualización de horario de atención'
  );

  RETURN jsonb_build_object(
    'status', 'success',
    'horarios_json', v_row.horarios_json,
    'zona_horaria', v_row.zona_horaria
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_actualizar_horarios_v1(jsonb, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_actualizar_horarios_v1(jsonb, text) TO authenticated, service_role;

-- 5. get_public_delivery_config() incluye horarios_json y zona_horaria
CREATE OR REPLACE FUNCTION public.get_public_delivery_config()
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_cfg public.configuracion_operativa%ROWTYPE;
  v_tarifa_min numeric(10,2);
  v_tarifa_max numeric(10,2);
  v_min_order_min numeric(10,2);
  v_eta_min smallint;
  v_eta_max smallint;
  v_radio_max numeric(10,2);
  v_zones_count int;
BEGIN
  SELECT * INTO v_cfg
  FROM public.configuracion_operativa
  WHERE sucursal_id = 1
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'modo_cobertura_envio', 'por_zonas',
      'tarifa_envio_fija', NULL,
      'pedido_minimo_envio_fijo', NULL,
      'envio_gratis_desde_fijo', NULL,
      'nota_envio', NULL,
      'avisar_distancia_mayor_km', NULL,
      'tarifa_zonas_min', NULL,
      'tarifa_zonas_max', NULL,
      'pedido_minimo_zonas_min', NULL,
      'tiempo_zonas_min', NULL,
      'tiempo_zonas_max', NULL,
      'radio_max_km', NULL,
      'zonas_activas_count', 0,
      'horarios_json', NULL,
      'zona_horaria', 'America/Mexico_City'
    );
  END IF;

  SELECT
    MIN(ze.costo_envio),
    MAX(ze.costo_envio),
    MIN(ze.pedido_minimo),
    MIN(ze.tiempo_estimado_min),
    MAX(ze.tiempo_estimado_min),
    MAX(ze.radio_max_km),
    COUNT(*)::int
  INTO v_tarifa_min, v_tarifa_max, v_min_order_min, v_eta_min, v_eta_max, v_radio_max, v_zones_count
  FROM public.zonas_entrega ze
  WHERE ze.sucursal_id = 1
    AND ze.activa = true;

  RETURN jsonb_build_object(
    'modo_cobertura_envio', v_cfg.modo_cobertura_envio,
    'tarifa_envio_fija', v_cfg.tarifa_envio_fija,
    'pedido_minimo_envio_fijo', v_cfg.pedido_minimo_envio_fijo,
    'envio_gratis_desde_fijo', v_cfg.envio_gratis_desde_fijo,
    'nota_envio', v_cfg.nota_envio,
    'avisar_distancia_mayor_km', v_cfg.avisar_distancia_mayor_km,
    'tarifa_zonas_min', v_tarifa_min,
    'tarifa_zonas_max', v_tarifa_max,
    'pedido_minimo_zonas_min', v_min_order_min,
    'tiempo_zonas_min', v_eta_min,
    'tiempo_zonas_max', v_eta_max,
    'radio_max_km', v_radio_max,
    'zonas_activas_count', COALESCE(v_zones_count, 0),
    'horarios_json', v_cfg.horarios_json,
    'zona_horaria', COALESCE(v_cfg.zona_horaria, 'America/Mexico_City')
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.get_public_delivery_config() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_delivery_config() TO anon, authenticated, service_role;

-- 6. create_public_order_request_v1 con exención server-side para staff y cierre exacto [apertura, cierre)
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
  v_is_staff boolean := false;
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
  v_distancia_km numeric(10, 2) := NULL;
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
  -- 0. Idempotencia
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
        'distancia_km', v_existing.distancia_km,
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

  -- Exención decidida 100% EN SERVIDOR por rol del usuario autenticado
  v_is_staff := (SELECT auth.uid()) IS NOT NULL
    AND (SELECT privado.tiene_rol(ARRAY['admin', 'gerente', 'cajero', 'mesero', 'cocinero']));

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
    IF FOUND AND NOT v_is_staff AND v_cfg.pedidos_qr_activos IS NOT TRUE THEN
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
    IF FOUND AND NOT v_is_staff THEN
      IF v_cfg.pedidos_web_activos IS NOT TRUE THEN
        RETURN jsonb_build_object(
          'status', 'error',
          'error_code', 'WEB_ORDERS_DISABLED',
          'message', 'Los pedidos en línea están pausados en este momento.'
        );
      END IF;

      IF COALESCE(privado.esta_abierto_por_horario(v_cfg.horarios_json, v_cfg.zona_horaria, now()), true) = false THEN
        RETURN jsonb_build_object(
          'status', 'error',
          'error_code', 'STORE_CLOSED',
          'message', 'Ya cerramos por hoy. Tu pedido no se envió.'
        );
      END IF;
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

  -- Cotización obligatoria en servidor para Delivery (tipo_servicio_id = 3)
  IF v_tipo_servicio_final = 3 THEN
    IF v_cfg.modo_cobertura_envio = 'sin_limite_tarifa_fija' THEN
      IF v_direccion_entrega IS NULL THEN
        RETURN jsonb_build_object(
          'status', 'error',
          'error_code', 'ADDRESS_REQUIRED',
          'message', 'Ingresa tu dirección escrita para el envío a domicilio.'
        );
      END IF;
      v_cotizacion := public.cotizar_envio_entrega_v1(v_lat, v_lng, v_order_subtotal);
      IF NOT COALESCE((v_cotizacion->>'cumple_pedido_minimo')::boolean, true) THEN
        RETURN jsonb_build_object(
          'status', 'error',
          'error_code', 'MINIMUM_ORDER_NOT_MET',
          'message', 'El pedido mínimo para envío a domicilio es de $' || (v_cotizacion->>'pedido_minimo') || '.'
        );
      END IF;
      v_zona_entrega_id := NULL;
      v_costo_envio := COALESCE((v_cotizacion->>'costo_envio_final')::numeric(12,2), 0);
      v_distancia_km := NULLIF(v_cotizacion->>'distancia_km', '')::numeric(10,2);
      v_requiere_confirmacion_envio := false;
    ELSIF v_lat IS NOT NULL AND v_lng IS NOT NULL
       AND v_cfg.latitud_local IS NOT NULL AND v_cfg.longitud_local IS NOT NULL THEN
      v_cotizacion := public.cotizar_envio_entrega_v1(v_lat, v_lng, v_order_subtotal);
      IF COALESCE(v_cotizacion->>'error_code', '') = 'OUT_OF_COVERAGE'
         OR COALESCE(v_cotizacion->>'status', '') = 'out_of_coverage' THEN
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
        v_distancia_km := NULLIF(v_cotizacion->>'distancia_km', '')::numeric(10,2);
        v_requiere_confirmacion_envio := false;
      ELSE
        v_zona_entrega_id := NULL;
        v_costo_envio := NULL;
        v_distancia_km := NULL;
        v_requiere_confirmacion_envio := true;
      END IF;
    ELSE
      v_zona_entrega_id := NULL;
      v_costo_envio := NULL;
      v_distancia_km := NULL;
      v_requiere_confirmacion_envio := true;
    END IF;
  ELSE
    v_zona_entrega_id := NULL;
    v_costo_envio := 0;
    v_distancia_km := NULL;
    v_requiere_confirmacion_envio := false;
  END IF;

  -- Resolución segura de cliente
  v_auth_cliente_id := (SELECT privado.cliente_id_actual());

  IF v_auth_cliente_id IS NOT NULL THEN
    v_cliente_id := v_auth_cliente_id;
    v_safe_phone := NULL;
    IF v_telefono_digits IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.clientes c_acc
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
      SELECT 1 FROM public.clientes c2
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
      VALUES (COALESCE(v_nombre, 'Cliente'), v_telefono, v_safe_email, COALESCE(v_cliente_dir, v_direccion_entrega), v_referencias)
      RETURNING id INTO v_cliente_id;
    END IF;
  END IF;

  -- Evaluación de cupón
  v_clean_coupon := NULLIF(pg_catalog.upper(pg_catalog.btrim(COALESCE(p_codigo_cupon, ''))), '');
  IF v_clean_coupon IS NOT NULL THEN
    v_coupon_eval := privado.evaluar_cupon_interno(
      v_clean_coupon, v_order_subtotal, COALESCE(v_costo_envio, 0::numeric(12,2)),
      v_tipo_servicio_final, v_cliente_id, true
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
    v_final_nota := CASE WHEN v_final_nota <> '' THEN 'Cliente: ' || v_nombre || ' | ' || v_final_nota ELSE 'Cliente: ' || v_nombre END;
  END IF;
  v_final_nota := NULLIF(v_final_nota, '');

  INSERT INTO public.order_requests (
    cliente_id, estado, total, nota_general, tipo_servicio_id,
    mesa_id, origen_qr, numero_mesa,
    direccion_entrega, referencias, metodo_pago_id, latitude, longitude, accuracy, distancia_km,
    zona_entrega_id, costo_envio, requiere_confirmacion_envio,
    cupon_id, codigo_cupon, descuento_estimado, idempotency_key, expira_en
  )
  VALUES (
    v_cliente_id, 'pending', v_order_total, v_final_nota, v_tipo_servicio_final,
    v_mesa_id, v_origen_qr, v_numero_mesa,
    v_direccion_entrega, v_referencias, p_metodo_pago_id, v_lat, v_lng, v_acc, v_distancia_km,
    v_zona_entrega_id, v_costo_envio, v_requiere_confirmacion_envio,
    v_cupon_id, v_codigo_cupon, v_descuento_estimado, p_idempotency_key, now() + interval '2 hours'
  )
  RETURNING id, request_code INTO v_request_id, v_request_code;

  IF v_cupon_id IS NOT NULL THEN
    INSERT INTO public.canjes_cupon (
      sucursal_id, cupon_id, cliente_id, order_request_id, monto_descuento_aplicado, estado
    )
    VALUES (1, v_cupon_id, v_cliente_id, v_request_id, v_descuento_estimado, 'aplicado');
    UPDATE public.cupones SET usos_actuales = usos_actuales + 1 WHERE id = v_cupon_id;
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
    'distancia_km', v_distancia_km,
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
    SELECT * INTO v_existing FROM public.order_requests WHERE idempotency_key = p_idempotency_key LIMIT 1;
    IF FOUND THEN
      RETURN jsonb_build_object(
        'status', 'success',
        'idempotent_replay', true,
        'request_id', v_existing.id,
        'request_code', v_existing.request_code,
        'costo_envio', v_existing.costo_envio,
        'distancia_km', v_existing.distancia_km,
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
