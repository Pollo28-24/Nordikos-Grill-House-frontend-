-- ======================================================================================
-- MIGRACIÓN: 20261215100000_f5_m3_rpcs_delivery_cupones_puntos_y_keyset.sql
-- DESCRIPCIÓN (Fase 5 — M3: RPCs de Delivery Haversine, Cupones Atómicos, Lealtad
--              Automática, Tracking Repartidores, Reseñas Verificadas y Keyset Orders):
--   1. Configuración del local + zonas de entrega + cotizador Haversine público:
--      - actualizar_coordenadas_local_v1, admin_gestionar_zona_entrega_v1,
--        privado.calcular_distancia_haversine_km, cotizar_envio_entrega_v1
--   2. Cupones atómicos y flujo Checkout Web / POS:
--      - admin_gestionar_cupon_v1, privado.evaluar_cupon_interno, validar_cupon_v1,
--        aplicar_cupon_orden_v1
--      - create_public_order_request_v1 (11-arg sin DEFAULTs + 10-arg wrapper),
--        accept_order_request (traspaso de envío/cupones a descuentos_pedido + recálculo),
--        rechazar_solicitud_pedido_v1 (liberación atómica de canje de cupón).
--   3. Lealtad append-only + triggers en orders:
--      - privado.normalizar_estado_entrega_inicial (BEFORE INSERT ON orders)
--      - privado.procesar_lealtad_y_cupones_orden (AFTER INSERT OR UPDATE ON orders:
--        acumulación idempotente al entregar+pagar, reversión en cancelación/reembolso)
--      - admin_configurar_lealtad_v1, admin_gestionar_recompensa_lealtad_v1,
--        admin_ajustar_puntos_cliente_v1, canjear_recompensa_lealtad_v1,
--        obtener_resumen_lealtad_cliente_v1.
--   4. Despacho y tracking de repartidores:
--      - asignar_repartidor_orden_v1, actualizar_estado_entrega_repartidor_v1,
--        registrar_ubicacion_repartidor_v1, listar_repartidores_activos_v1.
--   5. Reseñas verificadas + paginación Keyset / Cursor:
--      - calificar_pedido_v1, responder_calificacion_v1, listar_ordenes_cursor_v1.
-- ROLLBACK: supabase/rollbacks/rollback_f5_m3_rpcs_delivery_cupones_puntos_y_keyset.sql
-- ======================================================================================

BEGIN;

-- --------------------------------------------------------------------------------------
-- 1. COORDENADAS DEL LOCAL, ZONAS DE ENTREGA Y COTIZADOR HAVERSINE
-- --------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.actualizar_coordenadas_local_v1(
  p_latitud numeric,
  p_longitud numeric
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_lat numeric(10,7);
  v_lng numeric(10,7);
  v_updated public.configuracion_operativa%ROWTYPE;
BEGIN
  IF v_uid IS NULL OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente'])) THEN
    RAISE EXCEPTION 'Solo administración o gerencia pueden configurar las coordenadas del local.'
      USING ERRCODE = '42501';
  END IF;

  IF p_latitud IS NULL OR p_longitud IS NULL
     OR p_latitud = 'NaN'::numeric OR p_longitud = 'NaN'::numeric
     OR p_latitud < -90 OR p_latitud > 90
     OR p_longitud < -180 OR p_longitud > 180 THEN
    RETURN jsonb_build_object(
      'status', 'validation_error',
      'error_code', 'INVALID_COORDINATES',
      'message', 'Las coordenadas geográficas del local son inválidas.'
    );
  END IF;

  v_lat := pg_catalog.round(p_latitud, 7);
  v_lng := pg_catalog.round(p_longitud, 7);

  INSERT INTO public.configuracion_operativa (
    sucursal_id, latitud_local, longitud_local, coordenadas_actualizadas_en, updated_by
  )
  VALUES (1, v_lat, v_lng, now(), v_uid)
  ON CONFLICT (sucursal_id) DO UPDATE
    SET latitud_local = EXCLUDED.latitud_local,
        longitud_local = EXCLUDED.longitud_local,
        coordenadas_actualizadas_en = now(),
        updated_by = v_uid
  RETURNING * INTO v_updated;

  RETURN jsonb_build_object(
    'status', 'success',
    'latitud_local', v_updated.latitud_local,
    'longitud_local', v_updated.longitud_local,
    'coordenadas_actualizadas_en', v_updated.coordenadas_actualizadas_en
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.actualizar_coordenadas_local_v1(numeric, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.actualizar_coordenadas_local_v1(numeric, numeric) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.admin_gestionar_zona_entrega_v1(
  p_accion text,
  p_zona_id bigint DEFAULT NULL,
  p_nombre text DEFAULT NULL,
  p_radio_min_km numeric DEFAULT NULL,
  p_radio_max_km numeric DEFAULT NULL,
  p_costo_envio numeric DEFAULT NULL,
  p_pedido_minimo numeric DEFAULT 0,
  p_envio_gratis_desde numeric DEFAULT NULL,
  p_tiempo_estimado_min integer DEFAULT 30,
  p_orden integer DEFAULT 0,
  p_activa boolean DEFAULT true
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_nombre text;
  v_zona public.zonas_entrega%ROWTYPE;
BEGIN
  IF v_uid IS NULL OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente'])) THEN
    RAISE EXCEPTION 'Solo administración o gerencia pueden gestionar zonas de entrega.'
      USING ERRCODE = '42501';
  END IF;

  IF p_accion = 'crear' THEN
    v_nombre := NULLIF(pg_catalog.left(pg_catalog.btrim(COALESCE(p_nombre, '')), 80), '');
    IF v_nombre IS NULL OR pg_catalog.char_length(v_nombre) < 2 THEN
      RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_NAME', 'message', 'Nombre de zona inválido.');
    END IF;
    IF p_radio_min_km IS NULL OR p_radio_max_km IS NULL OR p_radio_min_km < 0 OR p_radio_max_km <= p_radio_min_km THEN
      RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_RADIUS', 'message', 'El radio máximo debe ser mayor al radio mínimo.');
    END IF;
    IF p_costo_envio IS NULL OR p_costo_envio < 0 OR COALESCE(p_pedido_minimo, 0) < 0 THEN
      RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_AMOUNTS', 'message', 'Costo de envío y pedido mínimo deben ser mayores o iguales a $0.');
    END IF;
    IF p_envio_gratis_desde IS NOT NULL AND p_envio_gratis_desde <= 0 THEN
      RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_AMOUNTS', 'message', 'El monto de envío gratis debe ser mayor a $0.');
    END IF;

    INSERT INTO public.zonas_entrega (
      sucursal_id, nombre, radio_min_km, radio_max_km, costo_envio,
      pedido_minimo, envio_gratis_desde, tiempo_estimado_min, orden, activa
    )
    VALUES (
      1, v_nombre, p_radio_min_km, p_radio_max_km, p_costo_envio,
      COALESCE(p_pedido_minimo, 0), p_envio_gratis_desde,
      LEAST(240, GREATEST(5, COALESCE(p_tiempo_estimado_min, 30))),
      COALESCE(p_orden, 0), COALESCE(p_activa, true)
    )
    RETURNING * INTO v_zona;

    RETURN jsonb_build_object('status', 'success', 'zona', pg_catalog.to_jsonb(v_zona));

  ELSIF p_accion = 'actualizar' THEN
    IF p_zona_id IS NULL THEN
      RETURN jsonb_build_object('status', 'error', 'error_code', 'ZONE_NOT_FOUND', 'message', 'Zona requerida.');
    END IF;

    SELECT * INTO v_zona FROM public.zonas_entrega WHERE id = p_zona_id FOR UPDATE;
    IF NOT FOUND THEN
      RETURN jsonb_build_object('status', 'error', 'error_code', 'ZONE_NOT_FOUND', 'message', 'Zona de entrega no encontrada.');
    END IF;

    v_nombre := COALESCE(NULLIF(pg_catalog.left(pg_catalog.btrim(COALESCE(p_nombre, '')), 80), ''), v_zona.nombre);
    IF COALESCE(p_radio_max_km, v_zona.radio_max_km) <= COALESCE(p_radio_min_km, v_zona.radio_min_km) THEN
      RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_RADIUS', 'message', 'El radio máximo debe ser mayor al radio mínimo.');
    END IF;

    UPDATE public.zonas_entrega
    SET nombre = v_nombre,
        radio_min_km = COALESCE(p_radio_min_km, radio_min_km),
        radio_max_km = COALESCE(p_radio_max_km, radio_max_km),
        costo_envio = COALESCE(p_costo_envio, costo_envio),
        pedido_minimo = COALESCE(p_pedido_minimo, pedido_minimo),
        envio_gratis_desde = CASE WHEN p_envio_gratis_desde IS NULL THEN NULL ELSE p_envio_gratis_desde END,
        tiempo_estimado_min = LEAST(240, GREATEST(5, COALESCE(p_tiempo_estimado_min, tiempo_estimado_min))),
        orden = COALESCE(p_orden, orden),
        activa = COALESCE(p_activa, activa)
    WHERE id = p_zona_id
    RETURNING * INTO v_zona;

    RETURN jsonb_build_object('status', 'success', 'zona', pg_catalog.to_jsonb(v_zona));

  ELSIF p_accion = 'toggle' THEN
    IF p_zona_id IS NULL THEN
      RETURN jsonb_build_object('status', 'error', 'error_code', 'ZONE_NOT_FOUND', 'message', 'Zona requerida.');
    END IF;

    UPDATE public.zonas_entrega
    SET activa = COALESCE(p_activa, NOT activa)
    WHERE id = p_zona_id
    RETURNING * INTO v_zona;

    IF NOT FOUND THEN
      RETURN jsonb_build_object('status', 'error', 'error_code', 'ZONE_NOT_FOUND', 'message', 'Zona de entrega no encontrada.');
    END IF;

    RETURN jsonb_build_object('status', 'success', 'zona', pg_catalog.to_jsonb(v_zona));
  END IF;

  RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_ACTION', 'message', 'Acción inválida (crear, actualizar, toggle).');
EXCEPTION
  WHEN unique_violation THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'DUPLICATE_ZONE_NAME', 'message', 'Ya existe una zona con ese nombre.');
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_gestionar_zona_entrega_v1(text, bigint, text, numeric, numeric, numeric, numeric, numeric, integer, integer, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_gestionar_zona_entrega_v1(text, bigint, text, numeric, numeric, numeric, numeric, numeric, integer, integer, boolean) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION privado.calcular_distancia_haversine_km(
  p_lat1 numeric,
  p_lng1 numeric,
  p_lat2 numeric,
  p_lng2 numeric
)
RETURNS numeric
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $function$
  SELECT (
    6371.0::double precision * 2.0 * pg_catalog.asin(
      pg_catalog.sqrt(
        LEAST(
          1.0::double precision,
          pg_catalog.power(pg_catalog.sin(pg_catalog.radians(p_lat2::double precision - p_lat1::double precision) / 2.0), 2)
          + pg_catalog.cos(pg_catalog.radians(p_lat1::double precision))
            * pg_catalog.cos(pg_catalog.radians(p_lat2::double precision))
            * pg_catalog.power(pg_catalog.sin(pg_catalog.radians(p_lng2::double precision - p_lng1::double precision) / 2.0), 2)
        )
      )
    )
  )::numeric(10,3);
$function$;

REVOKE ALL ON FUNCTION privado.calcular_distancia_haversine_km(numeric, numeric, numeric, numeric) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.cotizar_envio_entrega_v1(
  p_latitud numeric,
  p_longitud numeric,
  p_subtotal numeric DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_cfg public.configuracion_operativa%ROWTYPE;
  v_dist numeric(10,2);
  v_zona public.zonas_entrega%ROWTYPE;
  v_subtotal numeric(12,2);
  v_envio_gratis boolean;
  v_costo_final numeric(12,2);
  v_cumple_minimo boolean;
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
      'message', 'Tu ubicación (' || v_dist || ' km) está fuera de nuestras zonas activas de cobertura.'
    );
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

-- --------------------------------------------------------------------------------------
-- 2. CUPONES ATÓMICOS, VALIDACIÓN Y ENLACE CON CHECKOUT WEB / POS
-- --------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.admin_gestionar_cupon_v1(
  p_accion text,
  p_cupon_id bigint DEFAULT NULL,
  p_codigo text DEFAULT NULL,
  p_nombre text DEFAULT NULL,
  p_descripcion text DEFAULT NULL,
  p_tipo_descuento text DEFAULT NULL,
  p_valor numeric DEFAULT NULL,
  p_descuento_maximo numeric DEFAULT NULL,
  p_monto_minimo_compra numeric DEFAULT 0,
  p_tipo_servicio_id bigint DEFAULT NULL,
  p_usos_maximos_globales integer DEFAULT NULL,
  p_usos_maximos_por_cliente integer DEFAULT 1,
  p_solo_primera_compra boolean DEFAULT false,
  p_valido_desde timestamptz DEFAULT now(),
  p_valido_hasta timestamptz DEFAULT NULL,
  p_activo boolean DEFAULT true
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_codigo text;
  v_nombre text;
  v_cupon public.cupones%ROWTYPE;
BEGIN
  IF v_uid IS NULL OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente'])) THEN
    RAISE EXCEPTION 'Solo administración o gerencia pueden gestionar cupones promocionales.'
      USING ERRCODE = '42501';
  END IF;

  IF p_accion = 'crear' THEN
    v_codigo := NULLIF(pg_catalog.upper(pg_catalog.left(pg_catalog.btrim(COALESCE(p_codigo, '')), 40)), '');
    v_nombre := NULLIF(pg_catalog.left(pg_catalog.btrim(COALESCE(p_nombre, '')), 100), '');

    IF v_codigo IS NULL OR pg_catalog.char_length(v_codigo) < 3 OR v_codigo !~ '^[A-Z0-9_-]{3,40}$' THEN
      RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_COUPON_CODE', 'message', 'El código debe tener al menos 3 caracteres alfanuméricos.');
    END IF;
    IF v_nombre IS NULL OR pg_catalog.char_length(v_nombre) < 2 THEN
      RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_NAME', 'message', 'Ingresa un nombre descriptivo para el cupón.');
    END IF;
    IF p_tipo_descuento IS NULL OR p_tipo_descuento NOT IN ('porcentaje', 'monto_fijo', 'envio_gratis') THEN
      RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_DISCOUNT_TYPE', 'message', 'Tipo de descuento inválido.');
    END IF;
    IF p_tipo_descuento = 'porcentaje' AND (p_valor IS NULL OR p_valor <= 0 OR p_valor > 100) THEN
      RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_VALUE', 'message', 'El porcentaje debe estar entre 0.01 y 100.');
    ELSIF p_tipo_descuento = 'monto_fijo' AND (p_valor IS NULL OR p_valor <= 0) THEN
      RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_VALUE', 'message', 'El monto fijo debe ser mayor a $0.');
    END IF;
    IF p_valido_hasta IS NOT NULL AND p_valido_hasta <= COALESCE(p_valido_desde, now()) THEN
      RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_DATE_RANGE', 'message', 'La fecha de expiración debe ser posterior al inicio de vigencia.');
    END IF;

    INSERT INTO public.cupones (
      sucursal_id, codigo, nombre, descripcion, tipo_descuento, valor,
      descuento_maximo, monto_minimo_compra, tipo_servicio_id,
      usos_maximos_globales, usos_maximos_por_cliente, solo_primera_compra,
      valido_desde, valido_hasta, activo, creado_por
    )
    VALUES (
      1, v_codigo, v_nombre, NULLIF(pg_catalog.btrim(COALESCE(p_descripcion, '')), ''),
      p_tipo_descuento, COALESCE(p_valor, 0),
      p_descuento_maximo, GREATEST(0, COALESCE(p_monto_minimo_compra, 0)), p_tipo_servicio_id,
      p_usos_maximos_globales, GREATEST(1, COALESCE(p_usos_maximos_por_cliente, 1)), COALESCE(p_solo_primera_compra, false),
      COALESCE(p_valido_desde, now()), p_valido_hasta, COALESCE(p_activo, true), v_uid
    )
    RETURNING * INTO v_cupon;

    RETURN jsonb_build_object('status', 'success', 'cupon', pg_catalog.to_jsonb(v_cupon));

  ELSIF p_accion = 'toggle' THEN
    IF p_cupon_id IS NULL THEN
      RETURN jsonb_build_object('status', 'error', 'error_code', 'COUPON_NOT_FOUND', 'message', 'Cupón requerido.');
    END IF;

    UPDATE public.cupones
    SET activo = COALESCE(p_activo, NOT activo)
    WHERE id = p_cupon_id
    RETURNING * INTO v_cupon;

    IF NOT FOUND THEN
      RETURN jsonb_build_object('status', 'error', 'error_code', 'COUPON_NOT_FOUND', 'message', 'Cupón no encontrado.');
    END IF;

    RETURN jsonb_build_object('status', 'success', 'cupon', pg_catalog.to_jsonb(v_cupon));
  END IF;

  RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_ACTION', 'message', 'Acción inválida (crear, toggle).');
EXCEPTION
  WHEN unique_violation THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'DUPLICATE_COUPON_CODE', 'message', 'Ya existe un cupón con ese código.');
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_gestionar_cupon_v1(text, bigint, text, text, text, text, numeric, numeric, numeric, bigint, integer, integer, boolean, timestamptz, timestamptz, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_gestionar_cupon_v1(text, bigint, text, text, text, text, numeric, numeric, numeric, bigint, integer, integer, boolean, timestamptz, timestamptz, boolean) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION privado.evaluar_cupon_interno(
  p_codigo text,
  p_subtotal numeric,
  p_costo_envio numeric,
  p_tipo_servicio_id bigint,
  p_cliente_id bigint,
  p_lock boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_clean_code text;
  v_cupon public.cupones%ROWTYPE;
  v_subtotal numeric(12,2);
  v_envio numeric(12,2);
  v_usos_cliente integer := 0;
  v_prev_orders integer := 0;
  v_desc_prod numeric(12,2) := 0;
  v_desc_envio numeric(12,2) := 0;
BEGIN
  v_clean_code := NULLIF(pg_catalog.upper(pg_catalog.btrim(COALESCE(p_codigo, ''))), '');
  IF v_clean_code IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error_code', 'INVALID_COUPON_CODE', 'message', 'Ingresa un código de cupón válido.');
  END IF;

  IF p_lock THEN
    SELECT * INTO v_cupon
    FROM public.cupones
    WHERE sucursal_id = 1
      AND codigo = v_clean_code
    FOR UPDATE;
  ELSE
    SELECT * INTO v_cupon
    FROM public.cupones
    WHERE sucursal_id = 1
      AND codigo = v_clean_code;
  END IF;

  IF NOT FOUND OR v_cupon.activo IS NOT TRUE THEN
    RETURN jsonb_build_object('ok', false, 'error_code', 'COUPON_NOT_FOUND', 'message', 'El cupón ingresado no existe o no está activo.');
  END IF;

  IF now() < v_cupon.valido_desde THEN
    RETURN jsonb_build_object('ok', false, 'error_code', 'COUPON_NOT_YET_VALID', 'message', 'Este cupón aún no inicia vigencia.');
  END IF;

  IF v_cupon.valido_hasta IS NOT NULL AND now() > v_cupon.valido_hasta THEN
    RETURN jsonb_build_object('ok', false, 'error_code', 'COUPON_EXPIRED', 'message', 'Este cupón ya expiró.');
  END IF;

  IF v_cupon.tipo_servicio_id IS NOT NULL
     AND (p_tipo_servicio_id IS NULL OR v_cupon.tipo_servicio_id <> p_tipo_servicio_id) THEN
    RETURN jsonb_build_object('ok', false, 'error_code', 'COUPON_CHANNEL_MISMATCH', 'message', 'Este cupón no aplica al canal de servicio seleccionado.');
  END IF;

  v_subtotal := GREATEST(0::numeric(12,2), COALESCE(p_subtotal, 0)::numeric(12,2));
  v_envio := GREATEST(0::numeric(12,2), COALESCE(p_costo_envio, 0)::numeric(12,2));

  IF v_subtotal < v_cupon.monto_minimo_compra THEN
    RETURN jsonb_build_object(
      'ok', false,
      'error_code', 'COUPON_MINIMUM_NOT_MET',
      'message', 'Compra mínima de $' || v_cupon.monto_minimo_compra || ' requerida para aplicar este cupón.'
    );
  END IF;

  IF v_cupon.usos_maximos_globales IS NOT NULL
     AND v_cupon.usos_actuales >= v_cupon.usos_maximos_globales THEN
    RETURN jsonb_build_object('ok', false, 'error_code', 'COUPON_GLOBAL_LIMIT_REACHED', 'message', 'Este cupón ya alcanzó el límite máximo de canjes.');
  END IF;

  IF v_cupon.solo_primera_compra THEN
    IF p_cliente_id IS NULL THEN
      RETURN jsonb_build_object('ok', false, 'error_code', 'CUSTOMER_REQUIRED_FOR_COUPON', 'message', 'Identifícate o inicia sesión para validar este cupón de primera compra.');
    END IF;

    SELECT pg_catalog.count(*)::integer INTO v_prev_orders
    FROM public.orders o
    WHERE o.cliente_id = p_cliente_id
      AND o.estado_pedido <> 'cancelado';

    IF COALESCE(v_prev_orders, 0) > 0 THEN
      RETURN jsonb_build_object('ok', false, 'error_code', 'COUPON_FIRST_ORDER_ONLY', 'message', 'Este cupón aplica únicamente en tu primera compra.');
    END IF;
  END IF;

  IF p_cliente_id IS NOT NULL THEN
    SELECT pg_catalog.count(*)::integer INTO v_usos_cliente
    FROM public.canjes_cupon cc
    WHERE cc.cupon_id = v_cupon.id
      AND cc.cliente_id = p_cliente_id
      AND cc.estado = 'aplicado';

    IF COALESCE(v_usos_cliente, 0) >= v_cupon.usos_maximos_por_cliente THEN
      RETURN jsonb_build_object('ok', false, 'error_code', 'COUPON_CUSTOMER_LIMIT_REACHED', 'message', 'Ya alcanzaste el límite de usos permitidos para este cupón.');
    END IF;
  END IF;

  IF v_cupon.tipo_descuento = 'porcentaje' THEN
    v_desc_prod := pg_catalog.round(v_subtotal * (v_cupon.valor / 100.0), 2);
    IF v_cupon.descuento_maximo IS NOT NULL THEN
      v_desc_prod := LEAST(v_desc_prod, v_cupon.descuento_maximo);
    END IF;
    v_desc_prod := LEAST(v_desc_prod, v_subtotal);
  ELSIF v_cupon.tipo_descuento = 'monto_fijo' THEN
    v_desc_prod := LEAST(v_cupon.valor, v_subtotal);
  ELSIF v_cupon.tipo_descuento = 'envio_gratis' THEN
    IF p_tipo_servicio_id IS DISTINCT FROM 3 AND v_envio <= 0 THEN
      RETURN jsonb_build_object('ok', false, 'error_code', 'COUPON_DELIVERY_ONLY', 'message', 'El cupón de envío gratis aplica solo para pedidos a domicilio con costo de envío.');
    END IF;
    v_desc_envio := v_envio;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'cupon_id', v_cupon.id,
    'codigo', v_cupon.codigo,
    'nombre', v_cupon.nombre,
    'tipo_descuento', v_cupon.tipo_descuento,
    'valor', v_cupon.valor,
    'descuento_productos', v_desc_prod,
    'descuento_envio', v_desc_envio,
    'descuento_total', (v_desc_prod + v_desc_envio)
  );
END;
$function$;

REVOKE ALL ON FUNCTION privado.evaluar_cupon_interno(text, numeric, numeric, bigint, bigint, boolean) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.validar_cupon_v1(
  p_codigo text,
  p_subtotal numeric DEFAULT 0,
  p_costo_envio numeric DEFAULT 0,
  p_tipo_servicio_id bigint DEFAULT NULL,
  p_cliente_id bigint DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_auth_cliente_id bigint := (SELECT privado.cliente_id_actual());
  v_target_cliente_id bigint := NULL;
  v_res jsonb;
BEGIN
  IF v_auth_cliente_id IS NOT NULL THEN
    v_target_cliente_id := v_auth_cliente_id;
  ELSIF (SELECT privado.tiene_rol(ARRAY['admin'::text, 'gerente'::text, 'cajero'::text, 'mesero'::text])) THEN
    v_target_cliente_id := p_cliente_id;
  END IF;

  v_res := privado.evaluar_cupon_interno(
    p_codigo,
    p_subtotal,
    p_costo_envio,
    p_tipo_servicio_id,
    v_target_cliente_id,
    false
  );

  IF NOT COALESCE((v_res->>'ok')::boolean, false) THEN
    RETURN jsonb_build_object(
      'status', 'error',
      'valido', false,
      'error_code', v_res->>'error_code',
      'message', v_res->>'message'
    );
  END IF;

  RETURN (v_res - 'ok') || jsonb_build_object('status', 'success', 'valido', true);
END;
$function$;

REVOKE ALL ON FUNCTION public.validar_cupon_v1(text, numeric, numeric, bigint, bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.validar_cupon_v1(text, numeric, numeric, bigint, bigint) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.aplicar_cupon_orden_v1(
  p_order_id bigint,
  p_codigo text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_order public.orders%ROWTYPE;
  v_eval jsonb;
  v_cupon_id bigint;
  v_codigo text;
  v_tipo text;
  v_valor numeric(12,2);
  v_desc_prod numeric(12,2);
  v_desc_envio numeric(12,2);
  v_desc_total numeric(12,2);
  v_desc_id bigint := NULL;
  v_updated public.orders%ROWTYPE;
BEGIN
  IF v_uid IS NULL OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente', 'cajero', 'mesero'])) THEN
    RAISE EXCEPTION 'Permisos de personal POS requeridos para aplicar cupones.'
      USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_order FROM public.orders o WHERE o.id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_NOT_FOUND', 'message', 'Orden no encontrada.');
  END IF;

  IF v_order.estado_pedido = 'cancelado' THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_CANCELLED', 'message', 'No se puede aplicar cupón a una orden cancelada.');
  END IF;

  IF v_order.estado_pago = 'reembolsado' THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_REFUNDED', 'message', 'La orden ya fue reembolsada.');
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.canjes_cupon cc
    WHERE cc.order_id = p_order_id AND cc.estado = 'aplicado'
  ) THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_ALREADY_HAS_COUPON', 'message', 'La orden ya tiene un cupón aplicado.');
  END IF;

  v_order := privado.recalcular_orden_financiera(p_order_id);

  v_eval := privado.evaluar_cupon_interno(
    p_codigo,
    v_order.subtotal,
    v_order.costo_envio,
    v_order.tipo_servicio_id,
    v_order.cliente_id,
    true
  );

  IF NOT COALESCE((v_eval->>'ok')::boolean, false) THEN
    RETURN jsonb_build_object(
      'status', 'error',
      'error_code', v_eval->>'error_code',
      'message', v_eval->>'message'
    );
  END IF;

  v_cupon_id := (v_eval->>'cupon_id')::bigint;
  v_codigo := v_eval->>'codigo';
  v_tipo := v_eval->>'tipo_descuento';
  v_valor := (v_eval->>'valor')::numeric(12,2);
  v_desc_prod := (v_eval->>'descuento_productos')::numeric(12,2);
  v_desc_envio := (v_eval->>'descuento_envio')::numeric(12,2);
  v_desc_total := (v_eval->>'descuento_total')::numeric(12,2);

  IF v_desc_prod > 0 THEN
    INSERT INTO public.descuentos_pedido (
      sucursal_id, order_id, tipo, etiqueta, motivo, porcentaje, monto, estado,
      aplicado_por, cupon_id
    )
    VALUES (
      v_order.sucursal_id,
      p_order_id,
      'cupon',
      'Cupón ' || v_codigo,
      'Canje promocional cupón ' || v_codigo,
      CASE WHEN v_tipo = 'porcentaje' THEN v_valor ELSE NULL END,
      v_desc_prod,
      'activo',
      v_uid,
      v_cupon_id
    )
    RETURNING id INTO v_desc_id;
  END IF;

  IF v_desc_envio > 0 THEN
    UPDATE public.orders
    SET costo_envio = GREATEST(0::numeric(12,2), costo_envio - v_desc_envio)
    WHERE id = p_order_id;
  END IF;

  INSERT INTO public.canjes_cupon (
    sucursal_id, cupon_id, cliente_id, order_id, descuento_pedido_id,
    monto_descuento_aplicado, estado, canjeado_por
  )
  VALUES (
    v_order.sucursal_id, v_cupon_id, v_order.cliente_id, p_order_id, v_desc_id,
    v_desc_total, 'aplicado', v_uid
  );

  UPDATE public.cupones
  SET usos_actuales = usos_actuales + 1
  WHERE id = v_cupon_id;

  v_updated := privado.recalcular_orden_financiera(p_order_id);

  RETURN jsonb_build_object(
    'status', 'success',
    'order_id', p_order_id,
    'cupon_id', v_cupon_id,
    'codigo', v_codigo,
    'descuento_aplicado', v_desc_total,
    'total', v_updated.total,
    'estado_pago', v_updated.estado_pago
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.aplicar_cupon_orden_v1(bigint, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.aplicar_cupon_orden_v1(bigint, text) TO authenticated, service_role;

-- --------------------------------------------------------------------------------------
-- 2.1 EVOLUCIÓN DE create_public_order_request_v1 (11-arg sin DEFAULTs + 10-arg wrapper),
--     accept_order_request Y rechazar_solicitud_pedido_v1
-- --------------------------------------------------------------------------------------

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
  p_mesa_token text,
  p_codigo_cupon text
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
  v_order_subtotal numeric(12, 2) := 0;

  v_zona_entrega_id bigint := NULL;
  v_costo_envio numeric(12, 2) := 0;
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

  -- Cotización dinámica de envío cuando aplica Delivery con coordenadas del local y del cliente
  IF v_tipo_servicio_final = 3
     AND v_lat IS NOT NULL AND v_lng IS NOT NULL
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
    END IF;
  END IF;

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

  -- Validación atómica y bloqueo de cupón promocional si el cliente proporcionó código
  v_clean_coupon := NULLIF(pg_catalog.upper(pg_catalog.btrim(COALESCE(p_codigo_cupon, ''))), '');
  IF v_clean_coupon IS NOT NULL THEN
    v_coupon_eval := privado.evaluar_cupon_interno(
      v_clean_coupon,
      v_order_subtotal,
      v_costo_envio,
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
    v_desc_envio := COALESCE((v_coupon_eval->>'descuento_envio')::numeric(12,2), 0);
    v_descuento_estimado := v_desc_prod + v_desc_envio;
    v_costo_envio := GREATEST(0::numeric(12,2), v_costo_envio - v_desc_envio);
  END IF;

  v_order_total := GREATEST(0::numeric(12,2), v_order_subtotal - v_desc_prod) + v_costo_envio;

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
    zona_entrega_id, costo_envio, cupon_id, codigo_cupon, descuento_estimado, expira_en
  )
  VALUES (
    v_cliente_id, 'pending', v_order_total, v_final_nota, v_tipo_servicio_final,
    v_mesa_id, v_origen_qr, v_numero_mesa,
    v_direccion_entrega, v_referencias, p_metodo_pago_id, v_lat, v_lng, v_acc,
    v_zona_entrega_id, v_costo_envio, v_cupon_id, v_codigo_cupon, v_descuento_estimado, now() + interval '2 hours'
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
    'request_id', v_request_id,
    'request_code', v_request_code,
    'subtotal', v_order_subtotal,
    'costo_envio', v_costo_envio,
    'descuento_estimado', v_descuento_estimado,
    'codigo_cupon', v_codigo_cupon,
    'zona_entrega_id', v_zona_entrega_id,
    'total', v_order_total,
    'mesa_id', v_mesa_id,
    'numero_mesa', v_numero_mesa,
    'origen_qr', v_origen_qr
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.create_public_order_request_v1(jsonb, bigint, text, text, text, text, bigint, jsonb, jsonb, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_public_order_request_v1(jsonb, bigint, text, text, text, text, bigint, jsonb, jsonb, text, text) TO anon, authenticated, service_role;

-- Wrapper 10-arg retrocompatible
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
    p_mesa_token,
    NULL::text
  );
$function$;

REVOKE ALL ON FUNCTION public.create_public_order_request_v1(jsonb, bigint, text, text, text, text, bigint, jsonb, jsonb, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_public_order_request_v1(jsonb, bigint, text, text, text, text, bigint, jsonb, jsonb, text) TO anon, authenticated, service_role;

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
  v_items_subtotal numeric(12,2) := 0;
  v_canje_row public.canjes_cupon%ROWTYPE;
  v_cupon_row public.cupones%ROWTYPE;
  v_desc_id bigint := NULL;
  v_desc_monto numeric(12,2) := 0;
  v_recalc public.orders%ROWTYPE;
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

  SELECT COALESCE(SUM(ori.total), 0)::numeric(12,2)
  INTO v_items_subtotal
  FROM public.order_request_items ori
  WHERE ori.request_id = p_request_id;

  INSERT INTO public.orders (
    cliente_id, fecha_creacion, subtotal, total, propina, estado_pedido, estado_pago,
    metodo_pago_id, tipo_servicio_id, turno_id, turno_caja_id, creado_por,
    nota_general, mesa_id, numero_mesa, ronda_actual,
    direccion_entrega, referencias, latitude, longitude, accuracy, client_request_id,
    zona_entrega_id, costo_envio, estado_entrega, instrucciones_entrega
  )
  VALUES (
    v_req.cliente_id, now(), v_items_subtotal, v_req.total, 0, 'confirmado', 'pendiente',
    v_final_metodo_pago_id, v_req.tipo_servicio_id, p_turno_id, v_open_turno_caja_id, v_uid,
    v_req.nota_general, v_mesa_id, v_numero_mesa, 1,
    v_req.direccion_entrega, v_req.referencias,
    v_req.latitude, v_req.longitude, v_req.accuracy, v_req.request_code,
    v_req.zona_entrega_id, COALESCE(v_req.costo_envio, 0),
    CASE WHEN v_req.tipo_servicio_id = 3 THEN 'pendiente_asignacion' ELSE 'no_aplica' END,
    v_req.referencias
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

  -- Si la solicitud web traía un cupón aplicado, transferirlo formalmente a la orden
  SELECT * INTO v_canje_row
  FROM public.canjes_cupon cc
  WHERE cc.order_request_id = p_request_id
    AND cc.estado = 'aplicado'
  ORDER BY cc.id ASC
  LIMIT 1
  FOR UPDATE;

  IF FOUND THEN
    SELECT * INTO v_cupon_row FROM public.cupones WHERE id = v_canje_row.cupon_id;
    v_desc_monto := CASE
      WHEN v_cupon_row.tipo_descuento IN ('porcentaje', 'monto_fijo')
        THEN LEAST(v_items_subtotal, v_canje_row.monto_descuento_aplicado)
      ELSE 0
    END;

    IF v_desc_monto > 0 THEN
      INSERT INTO public.descuentos_pedido (
        sucursal_id, order_id, tipo, etiqueta, motivo, porcentaje, monto, estado,
        aplicado_por, cupon_id
      )
      VALUES (
        1,
        v_order_id,
        'cupon',
        'Cupón ' || v_cupon_row.codigo,
        'Cupón aplicado desde checkout web',
        CASE WHEN v_cupon_row.tipo_descuento = 'porcentaje' THEN v_cupon_row.valor ELSE NULL END,
        v_desc_monto,
        'activo',
        v_uid,
        v_cupon_row.id
      )
      RETURNING id INTO v_desc_id;
    END IF;

    UPDATE public.canjes_cupon
    SET order_id = v_order_id,
        descuento_pedido_id = v_desc_id,
        canjeado_por = v_uid
    WHERE id = v_canje_row.id;
  END IF;

  v_recalc := privado.recalcular_orden_financiera(v_order_id);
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
    'costo_envio', v_recalc.costo_envio,
    'total', v_recalc.total,
    'tickets_generados', v_tickets_generados
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.accept_order_request(bigint, bigint, bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.accept_order_request(bigint, bigint, bigint) TO authenticated, service_role;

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
  v_cupon_id bigint;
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

  -- Liberar cupón reservado por la solicitud rechazada
  FOR v_cupon_id IN
    UPDATE public.canjes_cupon
    SET estado = 'anulado'
    WHERE order_request_id = p_request_id
      AND estado = 'aplicado'
    RETURNING cupon_id
  LOOP
    UPDATE public.cupones
    SET usos_actuales = GREATEST(0, usos_actuales - 1)
    WHERE id = v_cupon_id;
  END LOOP;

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
-- 3. LEALTAD AUTOMÁTICA EN ORDERS, AJUSTES Y CANJE DE RECOMPENSAS
-- --------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION privado.normalizar_estado_entrega_inicial()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $function$
BEGIN
  IF NEW.tipo_servicio_id = 3 AND COALESCE(NEW.estado_entrega, 'no_aplica') = 'no_aplica' THEN
    NEW.estado_entrega := 'pendiente_asignacion';
  END IF;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION privado.normalizar_estado_entrega_inicial() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_orders_normalizar_estado_entrega ON public.orders;
CREATE TRIGGER trg_orders_normalizar_estado_entrega
  BEFORE INSERT ON public.orders
  FOR EACH ROW EXECUTE FUNCTION privado.normalizar_estado_entrega_inicial();

CREATE OR REPLACE FUNCTION privado.procesar_lealtad_y_cupones_orden()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_prog public.programas_lealtad%ROWTYPE;
  v_base numeric(12,2);
  v_puntos integer;
  v_cliente public.clientes%ROWTYPE;
  v_saldo_nuevo integer;
  v_ganancia public.movimientos_puntos_lealtad%ROWTYPE;
  v_reversa integer;
  v_cupon_id bigint;
BEGIN
  -- A. Acumulación idempotente cuando la orden queda entregada Y pagada para un cliente identificado
  IF NEW.cliente_id IS NOT NULL
     AND NEW.estado_pedido = 'entregado'
     AND NEW.estado_pago = 'pagado' THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.movimientos_puntos_lealtad mpl
      WHERE mpl.order_id = NEW.id AND mpl.tipo = 'ganancia'
    ) THEN
      SELECT * INTO v_prog
      FROM public.programas_lealtad pl
      WHERE pl.sucursal_id = NEW.sucursal_id
        AND pl.activo = true
      LIMIT 1;

      IF FOUND THEN
        v_base := GREATEST(0::numeric(12,2), COALESCE(NEW.subtotal, 0) - COALESCE(NEW.total_descuentos, 0));
        IF v_base >= v_prog.minimo_compra_para_acumular THEN
          v_puntos := pg_catalog.floor(v_base * v_prog.puntos_por_unidad_monetaria)::integer;
          IF v_puntos > 0 THEN
            SELECT * INTO v_cliente
            FROM public.clientes c
            WHERE c.id = NEW.cliente_id
            FOR UPDATE;

            IF FOUND THEN
              v_saldo_nuevo := COALESCE(v_cliente.puntos_disponibles, 0) + v_puntos;

              INSERT INTO public.movimientos_puntos_lealtad (
                sucursal_id, cliente_id, order_id, tipo, puntos, saldo_resultante, descripcion
              )
              VALUES (
                NEW.sucursal_id,
                NEW.cliente_id,
                NEW.id,
                'ganancia',
                v_puntos,
                v_saldo_nuevo,
                'Puntos acumulados por orden #' || COALESCE(NEW.numero_orden::text, NEW.id::text)
              )
              ON CONFLICT (order_id, tipo) WHERE order_id IS NOT NULL AND tipo IN ('ganancia', 'reembolso')
              DO NOTHING;

              IF FOUND THEN
                UPDATE public.clientes
                SET puntos_disponibles = v_saldo_nuevo
                WHERE id = NEW.cliente_id;
              END IF;
            END IF;
          END IF;
        END IF;
      END IF;
    END IF;
  END IF;

  -- B. Anulación de cupones y reversión de puntos cuando la orden pasa a cancelada o reembolsada
  IF (NEW.estado_pedido = 'cancelado' OR NEW.estado_pago = 'reembolsado')
     AND (
       TG_OP = 'UPDATE'
       AND (OLD.estado_pedido IS DISTINCT FROM NEW.estado_pedido OR OLD.estado_pago IS DISTINCT FROM NEW.estado_pago)
     ) THEN
    FOR v_cupon_id IN
      UPDATE public.canjes_cupon
      SET estado = 'anulado'
      WHERE order_id = NEW.id
        AND estado = 'aplicado'
      RETURNING cupon_id
    LOOP
      UPDATE public.cupones
      SET usos_actuales = GREATEST(0, usos_actuales - 1)
      WHERE id = v_cupon_id;
    END LOOP;

    IF NEW.cliente_id IS NOT NULL THEN
      SELECT * INTO v_ganancia
      FROM public.movimientos_puntos_lealtad mpl
      WHERE mpl.order_id = NEW.id
        AND mpl.tipo = 'ganancia'
      LIMIT 1;

      IF FOUND AND NOT EXISTS (
        SELECT 1 FROM public.movimientos_puntos_lealtad mpl2
        WHERE mpl2.order_id = NEW.id AND mpl2.tipo = 'reembolso'
      ) THEN
        SELECT * INTO v_cliente
        FROM public.clientes c
        WHERE c.id = NEW.cliente_id
        FOR UPDATE;

        IF FOUND AND COALESCE(v_cliente.puntos_disponibles, 0) > 0 THEN
          v_reversa := LEAST(v_ganancia.puntos, v_cliente.puntos_disponibles);
          IF v_reversa > 0 THEN
            v_saldo_nuevo := v_cliente.puntos_disponibles - v_reversa;

            INSERT INTO public.movimientos_puntos_lealtad (
              sucursal_id, cliente_id, order_id, tipo, puntos, saldo_resultante, descripcion
            )
            VALUES (
              NEW.sucursal_id,
              NEW.cliente_id,
              NEW.id,
              'reembolso',
              -v_reversa,
              v_saldo_nuevo,
              'Reversión de puntos por cancelación/reembolso de orden #' || COALESCE(NEW.numero_orden::text, NEW.id::text)
            )
            ON CONFLICT (order_id, tipo) WHERE order_id IS NOT NULL AND tipo IN ('ganancia', 'reembolso')
            DO NOTHING;

            IF FOUND THEN
              UPDATE public.clientes
              SET puntos_disponibles = v_saldo_nuevo
              WHERE id = NEW.cliente_id;
            END IF;
          END IF;
        END IF;
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION privado.procesar_lealtad_y_cupones_orden() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_orders_lealtad_y_cupones ON public.orders;
CREATE TRIGGER trg_orders_lealtad_y_cupones
  AFTER INSERT OR UPDATE OF estado_pedido, estado_pago ON public.orders
  FOR EACH ROW EXECUTE FUNCTION privado.procesar_lealtad_y_cupones_orden();

CREATE OR REPLACE FUNCTION public.admin_configurar_lealtad_v1(
  p_nombre text,
  p_puntos_por_unidad_monetaria numeric,
  p_minimo_compra_para_acumular numeric,
  p_valor_monetario_por_punto numeric,
  p_activo boolean DEFAULT true
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_nombre text;
  v_prog public.programas_lealtad%ROWTYPE;
BEGIN
  IF v_uid IS NULL OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente'])) THEN
    RAISE EXCEPTION 'Solo administración o gerencia pueden configurar el programa de lealtad.'
      USING ERRCODE = '42501';
  END IF;

  v_nombre := NULLIF(pg_catalog.left(pg_catalog.btrim(COALESCE(p_nombre, '')), 80), '');
  IF v_nombre IS NULL OR pg_catalog.char_length(v_nombre) < 2 THEN
    RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_NAME', 'message', 'Nombre del programa inválido.');
  END IF;
  IF p_puntos_por_unidad_monetaria IS NULL OR p_puntos_por_unidad_monetaria < 0
     OR p_minimo_compra_para_acumular IS NULL OR p_minimo_compra_para_acumular < 0
     OR p_valor_monetario_por_punto IS NULL OR p_valor_monetario_por_punto <= 0 THEN
    RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_VALUES', 'message', 'Los parámetros numéricos de lealtad son inválidos.');
  END IF;

  INSERT INTO public.programas_lealtad (
    sucursal_id, nombre, puntos_por_unidad_monetaria, minimo_compra_para_acumular,
    valor_monetario_por_punto, activo, updated_by
  )
  VALUES (
    1, v_nombre, p_puntos_por_unidad_monetaria, p_minimo_compra_para_acumular,
    p_valor_monetario_por_punto, COALESCE(p_activo, true), v_uid
  )
  ON CONFLICT (sucursal_id) DO UPDATE
    SET nombre = EXCLUDED.nombre,
        puntos_por_unidad_monetaria = EXCLUDED.puntos_por_unidad_monetaria,
        minimo_compra_para_acumular = EXCLUDED.minimo_compra_para_acumular,
        valor_monetario_por_punto = EXCLUDED.valor_monetario_por_punto,
        activo = EXCLUDED.activo,
        updated_by = v_uid
  RETURNING * INTO v_prog;

  RETURN jsonb_build_object('status', 'success', 'programa', pg_catalog.to_jsonb(v_prog));
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_configurar_lealtad_v1(text, numeric, numeric, numeric, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_configurar_lealtad_v1(text, numeric, numeric, numeric, boolean) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.admin_gestionar_recompensa_lealtad_v1(
  p_accion text,
  p_recompensa_id bigint DEFAULT NULL,
  p_nombre text DEFAULT NULL,
  p_descripcion text DEFAULT NULL,
  p_puntos_requeridos integer DEFAULT NULL,
  p_tipo_beneficio text DEFAULT NULL,
  p_valor_beneficio numeric DEFAULT NULL,
  p_stock_disponible integer DEFAULT NULL,
  p_orden integer DEFAULT 0,
  p_activo boolean DEFAULT true
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_nombre text;
  v_rec public.recompensas_lealtad%ROWTYPE;
BEGIN
  IF v_uid IS NULL OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente'])) THEN
    RAISE EXCEPTION 'Solo administración o gerencia pueden gestionar recompensas de lealtad.'
      USING ERRCODE = '42501';
  END IF;

  IF p_accion = 'crear' THEN
    v_nombre := NULLIF(pg_catalog.left(pg_catalog.btrim(COALESCE(p_nombre, '')), 100), '');
    IF v_nombre IS NULL OR pg_catalog.char_length(v_nombre) < 2 THEN
      RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_NAME', 'message', 'Nombre de recompensa inválido.');
    END IF;
    IF p_puntos_requeridos IS NULL OR p_puntos_requeridos <= 0 THEN
      RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_POINTS', 'message', 'Los puntos requeridos deben ser mayores a 0.');
    END IF;
    IF p_tipo_beneficio IS NULL OR p_tipo_beneficio NOT IN ('descuento_fijo', 'porcentaje', 'envio_gratis') THEN
      RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_BENEFIT_TYPE', 'message', 'Tipo de beneficio inválido.');
    END IF;

    INSERT INTO public.recompensas_lealtad (
      sucursal_id, nombre, descripcion, puntos_requeridos, tipo_beneficio,
      valor_beneficio, stock_disponible, orden, activo
    )
    VALUES (
      1, v_nombre, NULLIF(pg_catalog.btrim(COALESCE(p_descripcion, '')), ''),
      p_puntos_requeridos, p_tipo_beneficio, COALESCE(p_valor_beneficio, 0),
      p_stock_disponible, COALESCE(p_orden, 0), COALESCE(p_activo, true)
    )
    RETURNING * INTO v_rec;

    RETURN jsonb_build_object('status', 'success', 'recompensa', pg_catalog.to_jsonb(v_rec));

  ELSIF p_accion = 'toggle' THEN
    IF p_recompensa_id IS NULL THEN
      RETURN jsonb_build_object('status', 'error', 'error_code', 'REWARD_NOT_FOUND', 'message', 'Recompensa requerida.');
    END IF;

    UPDATE public.recompensas_lealtad
    SET activo = COALESCE(p_activo, NOT activo)
    WHERE id = p_recompensa_id
    RETURNING * INTO v_rec;

    IF NOT FOUND THEN
      RETURN jsonb_build_object('status', 'error', 'error_code', 'REWARD_NOT_FOUND', 'message', 'Recompensa no encontrada.');
    END IF;

    RETURN jsonb_build_object('status', 'success', 'recompensa', pg_catalog.to_jsonb(v_rec));
  END IF;

  RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_ACTION', 'message', 'Acción inválida (crear, toggle).');
EXCEPTION
  WHEN unique_violation THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'DUPLICATE_REWARD', 'message', 'Ya existe una recompensa con ese nombre.');
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_gestionar_recompensa_lealtad_v1(text, bigint, text, text, integer, text, numeric, integer, integer, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_gestionar_recompensa_lealtad_v1(text, bigint, text, text, integer, text, numeric, integer, integer, boolean) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.admin_ajustar_puntos_cliente_v1(
  p_cliente_id bigint,
  p_puntos integer,
  p_descripcion text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_desc text;
  v_cliente public.clientes%ROWTYPE;
  v_saldo_nuevo integer;
  v_mov public.movimientos_puntos_lealtad%ROWTYPE;
BEGIN
  IF v_uid IS NULL OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente'])) THEN
    RAISE EXCEPTION 'Solo administración o gerencia pueden ajustar puntos manualmente.'
      USING ERRCODE = '42501';
  END IF;

  IF p_puntos IS NULL OR p_puntos = 0 THEN
    RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_POINTS', 'message', 'El ajuste de puntos debe ser distinto de 0.');
  END IF;

  v_desc := NULLIF(pg_catalog.left(pg_catalog.btrim(COALESCE(p_descripcion, '')), 250), '');
  IF v_desc IS NULL OR pg_catalog.char_length(v_desc) < 3 THEN
    RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'REASON_REQUIRED', 'message', 'Debes indicar un motivo de al menos 3 caracteres.');
  END IF;

  SELECT * INTO v_cliente
  FROM public.clientes c
  WHERE c.id = p_cliente_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'CLIENT_NOT_FOUND', 'message', 'Cliente no encontrado.');
  END IF;

  v_saldo_nuevo := COALESCE(v_cliente.puntos_disponibles, 0) + p_puntos;
  IF v_saldo_nuevo < 0 THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'INSUFFICIENT_POINTS', 'message', 'El ajuste dejaría el saldo de puntos en negativo.');
  END IF;

  INSERT INTO public.movimientos_puntos_lealtad (
    sucursal_id, cliente_id, tipo, puntos, saldo_resultante, descripcion, registrado_por
  )
  VALUES (
    1, p_cliente_id, 'ajuste_manual', p_puntos, v_saldo_nuevo, v_desc, v_uid
  )
  RETURNING * INTO v_mov;

  UPDATE public.clientes
  SET puntos_disponibles = v_saldo_nuevo
  WHERE id = p_cliente_id;

  RETURN jsonb_build_object(
    'status', 'success',
    'cliente_id', p_cliente_id,
    'saldo_resultante', v_saldo_nuevo,
    'movimiento_id', v_mov.id
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_ajustar_puntos_cliente_v1(bigint, integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_ajustar_puntos_cliente_v1(bigint, integer, text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.canjear_recompensa_lealtad_v1(
  p_recompensa_id bigint
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_cliente_id bigint := (SELECT privado.cliente_id_actual());
  v_cliente public.clientes%ROWTYPE;
  v_rec public.recompensas_lealtad%ROWTYPE;
  v_saldo_nuevo integer;
  v_codigo_cupon text;
  v_tipo_cupon text;
  v_cupon public.cupones%ROWTYPE;
  v_mov public.movimientos_puntos_lealtad%ROWTYPE;
BEGIN
  IF v_uid IS NULL OR v_cliente_id IS NULL THEN
    RAISE EXCEPTION 'Inicia sesión como cliente para canjear recompensas de lealtad.'
      USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_rec
  FROM public.recompensas_lealtad rl
  WHERE rl.id = p_recompensa_id
  FOR UPDATE;

  IF NOT FOUND OR v_rec.activo IS NOT TRUE THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'REWARD_NOT_AVAILABLE', 'message', 'La recompensa no está disponible.');
  END IF;

  IF v_rec.stock_disponible IS NOT NULL AND v_rec.stock_disponible <= 0 THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'REWARD_OUT_OF_STOCK', 'message', 'Esta recompensa se quedó sin inventario disponible.');
  END IF;

  SELECT * INTO v_cliente
  FROM public.clientes c
  WHERE c.id = v_cliente_id
  FOR UPDATE;

  IF NOT FOUND OR COALESCE(v_cliente.puntos_disponibles, 0) < v_rec.puntos_requeridos THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'INSUFFICIENT_POINTS', 'message', 'No cuentas con los puntos suficientes para esta recompensa.');
  END IF;

  v_saldo_nuevo := v_cliente.puntos_disponibles - v_rec.puntos_requeridos;
  v_tipo_cupon := CASE
    WHEN v_rec.tipo_beneficio = 'descuento_fijo' THEN 'monto_fijo'
    WHEN v_rec.tipo_beneficio = 'porcentaje' THEN 'porcentaje'
    ELSE 'envio_gratis'
  END;

  v_codigo_cupon := 'CLUB-' || pg_catalog.upper(pg_catalog.substring(pg_catalog.encode(extensions.gen_random_bytes(4), 'hex'), 1, 8));

  INSERT INTO public.cupones (
    sucursal_id, codigo, nombre, descripcion, tipo_descuento, valor,
    monto_minimo_compra, tipo_servicio_id, usos_maximos_globales,
    usos_maximos_por_cliente, solo_primera_compra, valido_desde, valido_hasta, activo, creado_por
  )
  VALUES (
    1,
    v_codigo_cupon,
    'Recompensa: ' || v_rec.nombre,
    'Cupón generado por canje de ' || v_rec.puntos_requeridos || ' puntos (cliente #' || v_cliente_id || ')',
    v_tipo_cupon,
    v_rec.valor_beneficio,
    0,
    CASE WHEN v_tipo_cupon = 'envio_gratis' THEN 3 ELSE NULL END,
    1,
    1,
    false,
    now(),
    now() + interval '30 days',
    true,
    v_uid
  )
  RETURNING * INTO v_cupon;

  INSERT INTO public.movimientos_puntos_lealtad (
    sucursal_id, cliente_id, recompensa_id, tipo, puntos, saldo_resultante, descripcion, registrado_por
  )
  VALUES (
    1, v_cliente_id, v_rec.id, 'canje', -v_rec.puntos_requeridos, v_saldo_nuevo,
    'Canje "' || v_rec.nombre || '" -> Cupón ' || v_codigo_cupon,
    v_uid
  )
  RETURNING * INTO v_mov;

  UPDATE public.clientes
  SET puntos_disponibles = v_saldo_nuevo
  WHERE id = v_cliente_id;

  IF v_rec.stock_disponible IS NOT NULL THEN
    UPDATE public.recompensas_lealtad
    SET stock_disponible = stock_disponible - 1
    WHERE id = v_rec.id;
  END IF;

  RETURN jsonb_build_object(
    'status', 'success',
    'recompensa_id', v_rec.id,
    'puntos_canjeados', v_rec.puntos_requeridos,
    'saldo_resultante', v_saldo_nuevo,
    'cupon_id', v_cupon.id,
    'codigo_cupon', v_cupon.codigo,
    'valido_hasta', v_cupon.valido_hasta,
    'movimiento_id', v_mov.id
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.canjear_recompensa_lealtad_v1(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.canjear_recompensa_lealtad_v1(bigint) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.obtener_resumen_lealtad_cliente_v1()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_cliente_id bigint := (SELECT privado.cliente_id_actual());
  v_puntos integer := 0;
  v_prog jsonb;
  v_movimientos jsonb;
  v_cupones_personales jsonb;
BEGIN
  IF (SELECT auth.uid()) IS NULL OR v_cliente_id IS NULL THEN
    RAISE EXCEPTION 'Inicia sesión como cliente para consultar tu Club de Lealtad.'
      USING ERRCODE = '42501';
  END IF;

  SELECT COALESCE(c.puntos_disponibles, 0) INTO v_puntos
  FROM public.clientes c
  WHERE c.id = v_cliente_id;

  SELECT pg_catalog.to_jsonb(pl) INTO v_prog
  FROM public.programas_lealtad pl
  WHERE pl.sucursal_id = 1
  LIMIT 1;

  SELECT COALESCE(jsonb_agg(pg_catalog.to_jsonb(m) ORDER BY m.created_at DESC, m.id DESC), '[]'::jsonb)
  INTO v_movimientos
  FROM (
    SELECT id, tipo, puntos, saldo_resultante, descripcion, order_id, recompensa_id, created_at
    FROM public.movimientos_puntos_lealtad
    WHERE cliente_id = v_cliente_id
    ORDER BY created_at DESC, id DESC
    LIMIT 30
  ) m;

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'id', cp.id,
      'codigo', cp.codigo,
      'nombre', cp.nombre,
      'tipo_descuento', cp.tipo_descuento,
      'valor', cp.valor,
      'valido_hasta', cp.valido_hasta
    ) ORDER BY cp.created_at DESC
  ), '[]'::jsonb)
  INTO v_cupones_personales
  FROM public.cupones cp
  WHERE cp.creado_por = (SELECT auth.uid())
    AND cp.codigo LIKE 'CLUB-%'
    AND cp.activo = true
    AND cp.usos_actuales < COALESCE(cp.usos_maximos_globales, 1)
    AND (cp.valido_hasta IS NULL OR cp.valido_hasta > now());

  RETURN jsonb_build_object(
    'status', 'success',
    'cliente_id', v_cliente_id,
    'puntos_disponibles', v_puntos,
    'programa', v_prog,
    'movimientos', v_movimientos,
    'cupones_disponibles', v_cupones_personales
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.obtener_resumen_lealtad_cliente_v1() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.obtener_resumen_lealtad_cliente_v1() TO authenticated, service_role;

-- --------------------------------------------------------------------------------------
-- 4. DESPACHO Y TRACKING DE REPARTIDORES
-- --------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.listar_repartidores_activos_v1()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT CASE
    WHEN (SELECT auth.uid()) IS NULL
         OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente', 'cajero', 'mesero'])) THEN
      jsonb_build_object('status', 'error', 'error_code', '42501', 'message', 'Permisos de personal POS requeridos.')
    ELSE
      jsonb_build_object(
        'status', 'success',
        'repartidores', COALESCE((
          SELECT jsonb_agg(
            jsonb_build_object(
              'usuario_id', p.usuario_id,
              'nombre_completo', COALESCE(NULLIF(pg_catalog.btrim(p.nombre_completo), ''), p.email),
              'telefono', p.telefono,
              'entregas_activas', (
                SELECT pg_catalog.count(*)::integer
                FROM public.orders o
                WHERE o.repartidor_id = p.usuario_id
                  AND o.tipo_servicio_id = 3
                  AND o.estado_entrega IN ('asignado', 'en_camino')
              )
            )
            ORDER BY p.nombre_completo ASC
          )
          FROM public.perfiles p
          WHERE p.rol = 'repartidor'
            AND p.tipo_cuenta = 'personal'
            AND p.activo = true
        ), '[]'::jsonb)
      )
  END;
$function$;

REVOKE ALL ON FUNCTION public.listar_repartidores_activos_v1() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.listar_repartidores_activos_v1() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.asignar_repartidor_orden_v1(
  p_order_id bigint,
  p_repartidor_id uuid,
  p_observaciones text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_order public.orders%ROWTYPE;
  v_rep public.perfiles%ROWTYPE;
  v_cfg public.configuracion_operativa%ROWTYPE;
  v_dist numeric(8,3) := NULL;
  v_ruta public.rutas_reparto%ROWTYPE;
BEGIN
  IF v_uid IS NULL OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente', 'cajero', 'mesero'])) THEN
    RAISE EXCEPTION 'Permisos de personal POS requeridos para asignar repartidores.'
      USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_order FROM public.orders o WHERE o.id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_NOT_FOUND', 'message', 'Orden no encontrada.');
  END IF;

  IF v_order.tipo_servicio_id IS DISTINCT FROM 3 THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'NOT_DELIVERY_ORDER', 'message', 'Solo las órdenes a domicilio pueden asignarse a un repartidor.');
  END IF;

  IF v_order.estado_pedido IN ('entregado', 'cancelado') THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_CLOSED', 'message', 'La orden ya está entregada o cancelada.');
  END IF;

  SELECT * INTO v_rep
  FROM public.perfiles p
  WHERE p.usuario_id = p_repartidor_id;

  IF NOT FOUND
     OR v_rep.rol IS DISTINCT FROM 'repartidor'
     OR v_rep.tipo_cuenta IS DISTINCT FROM 'personal'
     OR v_rep.activo IS NOT TRUE THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'INVALID_COURIER', 'message', 'El usuario seleccionado no es un repartidor activo.');
  END IF;

  SELECT * INTO v_cfg FROM public.configuracion_operativa WHERE sucursal_id = v_order.sucursal_id LIMIT 1;
  IF v_cfg.latitud_local IS NOT NULL AND v_cfg.longitud_local IS NOT NULL
     AND v_order.latitude IS NOT NULL AND v_order.longitude IS NOT NULL THEN
    v_dist := privado.calcular_distancia_haversine_km(
      v_cfg.latitud_local, v_cfg.longitud_local, v_order.latitude, v_order.longitude
    );
  END IF;

  UPDATE public.rutas_reparto
  SET estado = 'cancelado'
  WHERE order_id = p_order_id
    AND estado IN ('asignado', 'en_camino');

  INSERT INTO public.rutas_reparto (
    sucursal_id, order_id, repartidor_id, asignado_por, zona_entrega_id,
    estado, distancia_km, observaciones, asignado_en
  )
  VALUES (
    v_order.sucursal_id, p_order_id, p_repartidor_id, v_uid, v_order.zona_entrega_id,
    'asignado', v_dist, NULLIF(pg_catalog.left(pg_catalog.btrim(COALESCE(p_observaciones, '')), 250), ''), now()
  )
  RETURNING * INTO v_ruta;

  UPDATE public.orders
  SET repartidor_id = p_repartidor_id,
      estado_entrega = 'asignado',
      hora_asignacion_reparto = now(),
      motivo_fallo_entrega = NULL
  WHERE id = p_order_id;

  RETURN jsonb_build_object(
    'status', 'success',
    'order_id', p_order_id,
    'repartidor_id', p_repartidor_id,
    'ruta_id', v_ruta.id,
    'estado_entrega', 'asignado',
    'distancia_km', v_dist
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.asignar_repartidor_orden_v1(bigint, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.asignar_repartidor_orden_v1(bigint, uuid, text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.actualizar_estado_entrega_repartidor_v1(
  p_order_id bigint,
  p_nuevo_estado text,
  p_motivo_fallo text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_es_supervisor_pos boolean;
  v_es_repartidor boolean;
  v_order public.orders%ROWTYPE;
  v_motivo text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Autenticación requerida.' USING ERRCODE = '42501';
  END IF;

  v_es_supervisor_pos := (SELECT privado.tiene_rol(ARRAY['admin'::text, 'gerente'::text, 'cajero'::text, 'mesero'::text]));
  v_es_repartidor := (SELECT privado.tiene_rol(ARRAY['repartidor'::text]));

  IF NOT v_es_supervisor_pos AND NOT v_es_repartidor THEN
    RAISE EXCEPTION 'Permisos insuficientes para actualizar estado de entrega.'
      USING ERRCODE = '42501';
  END IF;

  IF p_nuevo_estado IS NULL OR p_nuevo_estado NOT IN ('en_camino', 'entregado', 'fallido') THEN
    RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_DELIVERY_STATUS', 'message', 'Estado de entrega inválido (en_camino, entregado, fallido).');
  END IF;

  SELECT * INTO v_order FROM public.orders o WHERE o.id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_NOT_FOUND', 'message', 'Orden no encontrada.');
  END IF;

  IF v_order.tipo_servicio_id IS DISTINCT FROM 3 THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'NOT_DELIVERY_ORDER', 'message', 'La orden no corresponde a envío a domicilio.');
  END IF;

  IF v_es_repartidor AND NOT v_es_supervisor_pos AND v_order.repartidor_id IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'Solo el repartidor asignado puede actualizar esta entrega.'
      USING ERRCODE = '42501';
  END IF;

  IF v_order.estado_pedido = 'cancelado' THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_CANCELLED', 'message', 'La orden fue cancelada.');
  END IF;

  IF p_nuevo_estado = 'fallido' THEN
    v_motivo := NULLIF(pg_catalog.left(pg_catalog.btrim(COALESCE(p_motivo_fallo, '')), 250), '');
    IF v_motivo IS NULL OR pg_catalog.char_length(v_motivo) < 3 THEN
      RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'REASON_REQUIRED', 'message', 'Indica el motivo del fallo de entrega (mínimo 3 caracteres).');
    END IF;
  END IF;

  UPDATE public.orders
  SET estado_entrega = p_nuevo_estado,
      hora_salida_reparto = CASE
        WHEN p_nuevo_estado = 'en_camino' THEN COALESCE(hora_salida_reparto, now())
        ELSE hora_salida_reparto
      END,
      hora_entrega_real = CASE
        WHEN p_nuevo_estado = 'entregado' THEN COALESCE(hora_entrega_real, now())
        ELSE hora_entrega_real
      END,
      motivo_fallo_entrega = CASE WHEN p_nuevo_estado = 'fallido' THEN v_motivo ELSE NULL END,
      estado_pedido = CASE WHEN p_nuevo_estado = 'entregado' THEN 'entregado' ELSE estado_pedido END,
      fecha_cierre = CASE
        WHEN p_nuevo_estado = 'entregado' THEN COALESCE(fecha_cierre, now())
        ELSE fecha_cierre
      END
  WHERE id = p_order_id;

  UPDATE public.rutas_reparto
  SET estado = p_nuevo_estado,
      salio_en = CASE
        WHEN p_nuevo_estado = 'en_camino' THEN COALESCE(salio_en, now())
        ELSE salio_en
      END,
      entregado_en = CASE
        WHEN p_nuevo_estado IN ('entregado', 'fallido') THEN now()
        ELSE entregado_en
      END,
      observaciones = CASE WHEN p_nuevo_estado = 'fallido' THEN v_motivo ELSE observaciones END
  WHERE id = (
    SELECT rr.id
    FROM public.rutas_reparto rr
    WHERE rr.order_id = p_order_id
      AND rr.repartidor_id = COALESCE(v_order.repartidor_id, v_uid)
      AND rr.estado <> 'cancelado'
    ORDER BY rr.id DESC
    LIMIT 1
  );

  RETURN jsonb_build_object(
    'status', 'success',
    'order_id', p_order_id,
    'estado_entrega', p_nuevo_estado,
    'estado_pedido', CASE WHEN p_nuevo_estado = 'entregado' THEN 'entregado' ELSE v_order.estado_pedido END
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.actualizar_estado_entrega_repartidor_v1(bigint, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.actualizar_estado_entrega_repartidor_v1(bigint, text, text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.registrar_ubicacion_repartidor_v1(
  p_latitud numeric,
  p_longitud numeric,
  p_order_id bigint DEFAULT NULL,
  p_precision numeric DEFAULT NULL,
  p_velocidad numeric DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_loc public.ubicaciones_repartidores%ROWTYPE;
BEGIN
  IF v_uid IS NULL OR NOT (SELECT privado.tiene_rol(ARRAY['repartidor'::text])) THEN
    RAISE EXCEPTION 'Solo repartidores activos pueden reportar su ubicación.'
      USING ERRCODE = '42501';
  END IF;

  IF p_latitud IS NULL OR p_longitud IS NULL
     OR p_latitud < -90 OR p_latitud > 90
     OR p_longitud < -180 OR p_longitud > 180 THEN
    RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_COORDINATES', 'message', 'Coordenadas GPS inválidas.');
  END IF;

  IF p_order_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.orders o
    WHERE o.id = p_order_id
      AND o.repartidor_id = v_uid
      AND o.tipo_servicio_id = 3
  ) THEN
    RAISE EXCEPTION 'La orden indicada no está asignada a este repartidor.'
      USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.ubicaciones_repartidores (
    sucursal_id, repartidor_id, order_id, latitud, longitud, precision_metros, velocidad_kmh
  )
  VALUES (
    1,
    v_uid,
    p_order_id,
    pg_catalog.round(p_latitud, 7),
    pg_catalog.round(p_longitud, 7),
    CASE WHEN p_precision IS NOT NULL AND p_precision >= 0 THEN pg_catalog.round(p_precision, 2) ELSE NULL END,
    CASE WHEN p_velocidad IS NOT NULL AND p_velocidad >= 0 THEN pg_catalog.round(p_velocidad, 2) ELSE NULL END
  )
  RETURNING * INTO v_loc;

  RETURN jsonb_build_object(
    'status', 'success',
    'id', v_loc.id,
    'registrado_en', v_loc.registrado_en
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.registrar_ubicacion_repartidor_v1(numeric, numeric, bigint, numeric, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.registrar_ubicacion_repartidor_v1(numeric, numeric, bigint, numeric, numeric) TO authenticated, service_role;

-- --------------------------------------------------------------------------------------
-- 5. RESEÑAS VERIFICADAS DE PEDIDOS Y PAGINACIÓN KEYSET EN ORDERS
-- --------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.calificar_pedido_v1(
  p_order_id bigint,
  p_puntuacion_general integer,
  p_puntuacion_comida integer DEFAULT NULL,
  p_puntuacion_servicio integer DEFAULT NULL,
  p_puntuacion_entrega integer DEFAULT NULL,
  p_comentario text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_cliente_id bigint := (SELECT privado.cliente_id_actual());
  v_order public.orders%ROWTYPE;
  v_cal public.calificaciones_pedido%ROWTYPE;
BEGIN
  IF v_uid IS NULL OR v_cliente_id IS NULL THEN
    RAISE EXCEPTION 'Inicia sesión como cliente para calificar tu pedido.'
      USING ERRCODE = '42501';
  END IF;

  IF p_puntuacion_general IS NULL OR p_puntuacion_general < 1 OR p_puntuacion_general > 5 THEN
    RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_RATING', 'message', 'La calificación general debe estar entre 1 y 5 estrellas.');
  END IF;

  SELECT * INTO v_order
  FROM public.orders o
  WHERE o.id = p_order_id
    AND o.cliente_id = v_cliente_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_NOT_FOUND', 'message', 'No encontramos ese pedido en tu cuenta.');
  END IF;

  IF v_order.estado_pedido <> 'entregado' OR v_order.estado_pago <> 'pagado' THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_NOT_ELIGIBLE', 'message', 'Solo puedes calificar pedidos entregados y pagados.');
  END IF;

  IF EXISTS (SELECT 1 FROM public.calificaciones_pedido cp WHERE cp.order_id = p_order_id) THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ALREADY_REVIEWED', 'message', 'Este pedido ya cuenta con una calificación registrada.');
  END IF;

  INSERT INTO public.calificaciones_pedido (
    sucursal_id, order_id, cliente_id,
    puntuacion_general, puntuacion_comida, puntuacion_servicio, puntuacion_entrega,
    comentario
  )
  VALUES (
    v_order.sucursal_id,
    p_order_id,
    v_cliente_id,
    p_puntuacion_general::smallint,
    CASE WHEN p_puntuacion_comida BETWEEN 1 AND 5 THEN p_puntuacion_comida::smallint ELSE NULL END,
    CASE WHEN p_puntuacion_servicio BETWEEN 1 AND 5 THEN p_puntuacion_servicio::smallint ELSE NULL END,
    CASE WHEN p_puntuacion_entrega BETWEEN 1 AND 5 THEN p_puntuacion_entrega::smallint ELSE NULL END,
    NULLIF(pg_catalog.left(pg_catalog.btrim(COALESCE(p_comentario, '')), 600), '')
  )
  RETURNING * INTO v_cal;

  RETURN jsonb_build_object('status', 'success', 'calificacion', pg_catalog.to_jsonb(v_cal));
END;
$function$;

REVOKE ALL ON FUNCTION public.calificar_pedido_v1(bigint, integer, integer, integer, integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.calificar_pedido_v1(bigint, integer, integer, integer, integer, text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.responder_calificacion_v1(
  p_calificacion_id bigint,
  p_respuesta text DEFAULT NULL,
  p_visible_publico boolean DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_resp text;
  v_cal public.calificaciones_pedido%ROWTYPE;
BEGIN
  IF v_uid IS NULL OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente'])) THEN
    RAISE EXCEPTION 'Solo administración o gerencia pueden responder o moderar reseñas.'
      USING ERRCODE = '42501';
  END IF;

  v_resp := NULLIF(pg_catalog.left(pg_catalog.btrim(COALESCE(p_respuesta, '')), 600), '');

  UPDATE public.calificaciones_pedido
  SET respuesta_gerencia = COALESCE(v_resp, respuesta_gerencia),
      respondido_por = CASE WHEN v_resp IS NOT NULL THEN v_uid ELSE respondido_por END,
      respondido_en = CASE WHEN v_resp IS NOT NULL THEN now() ELSE respondido_en END,
      visible_publico = COALESCE(p_visible_publico, visible_publico)
  WHERE id = p_calificacion_id
  RETURNING * INTO v_cal;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'REVIEW_NOT_FOUND', 'message', 'Calificación no encontrada.');
  END IF;

  RETURN jsonb_build_object('status', 'success', 'calificacion', pg_catalog.to_jsonb(v_cal));
END;
$function$;

REVOKE ALL ON FUNCTION public.responder_calificacion_v1(bigint, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.responder_calificacion_v1(bigint, text, boolean) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.listar_ordenes_cursor_v1(
  p_cursor_fecha timestamptz DEFAULT NULL,
  p_cursor_id bigint DEFAULT NULL,
  p_limit integer DEFAULT 30,
  p_estado_pedido text DEFAULT NULL,
  p_tipo_servicio_id bigint DEFAULT NULL,
  p_estado_entrega text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_es_pos boolean;
  v_es_repartidor boolean;
  v_cliente_id bigint;
  v_limit integer;
  v_rows jsonb;
  v_count integer;
  v_items jsonb;
  v_last jsonb;
  v_has_more boolean := false;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Autenticación requerida.' USING ERRCODE = '42501';
  END IF;

  v_es_pos := (SELECT privado.tiene_rol(ARRAY['admin'::text, 'gerente'::text, 'cajero'::text, 'mesero'::text]));
  v_es_repartidor := (SELECT privado.tiene_rol(ARRAY['repartidor'::text]));
  v_cliente_id := (SELECT privado.cliente_id_actual());

  IF NOT v_es_pos AND NOT v_es_repartidor AND v_cliente_id IS NULL THEN
    RAISE EXCEPTION 'Tu rol no tiene acceso directo al historial de órdenes.'
      USING ERRCODE = '42501';
  END IF;

  v_limit := LEAST(100, GREATEST(1, COALESCE(p_limit, 30)));

  SELECT COALESCE(jsonb_agg(pg_catalog.to_jsonb(sub)), '[]'::jsonb), pg_catalog.count(*)::integer
  INTO v_rows, v_count
  FROM (
    SELECT
      o.id,
      o.numero_orden,
      o.fecha_creacion,
      o.subtotal,
      o.total_descuentos,
      o.costo_envio,
      o.propina,
      o.total,
      o.total_pagado,
      o.estado_pedido,
      o.estado_pago,
      o.tipo_servicio_id,
      o.metodo_pago_id,
      o.mesa_id,
      o.numero_mesa,
      o.cliente_id,
      o.repartidor_id,
      o.zona_entrega_id,
      o.estado_entrega,
      o.direccion_entrega,
      o.hora_asignacion_reparto,
      o.hora_salida_reparto,
      o.hora_entrega_real
    FROM public.orders o
    WHERE o.sucursal_id = 1
      AND (
        v_es_pos
        OR (v_es_repartidor AND o.tipo_servicio_id = 3 AND o.repartidor_id = v_uid)
        OR (NOT v_es_pos AND NOT v_es_repartidor AND o.cliente_id = v_cliente_id)
      )
      AND (p_estado_pedido IS NULL OR o.estado_pedido = p_estado_pedido)
      AND (p_tipo_servicio_id IS NULL OR o.tipo_servicio_id = p_tipo_servicio_id)
      AND (p_estado_entrega IS NULL OR o.estado_entrega = p_estado_entrega)
      AND (
        p_cursor_fecha IS NULL
        OR p_cursor_id IS NULL
        OR (o.fecha_creacion, o.id) < (p_cursor_fecha, p_cursor_id)
      )
    ORDER BY o.fecha_creacion DESC, o.id DESC
    LIMIT (v_limit + 1)
  ) sub;

  IF v_count > v_limit THEN
    v_has_more := true;
    SELECT jsonb_agg(elem)
    INTO v_items
    FROM jsonb_array_elements(v_rows) WITH ORDINALITY AS t(elem, ord)
    WHERE t.ord <= v_limit;
  ELSE
    v_items := v_rows;
  END IF;

  IF jsonb_array_length(v_items) > 0 THEN
    v_last := v_items->(jsonb_array_length(v_items) - 1);
  END IF;

  RETURN jsonb_build_object(
    'status', 'success',
    'items', COALESCE(v_items, '[]'::jsonb),
    'has_more', v_has_more,
    'next_cursor_fecha', CASE WHEN v_has_more AND v_last IS NOT NULL THEN v_last->>'fecha_creacion' ELSE NULL END,
    'next_cursor_id', CASE WHEN v_has_more AND v_last IS NOT NULL THEN (v_last->>'id')::bigint ELSE NULL END
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.listar_ordenes_cursor_v1(timestamptz, bigint, integer, text, bigint, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.listar_ordenes_cursor_v1(timestamptz, bigint, integer, text, bigint, text) TO authenticated, service_role;

COMMIT;
