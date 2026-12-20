-- ======================================================================================
-- ROLLBACK: rollback_f5_cierre_unir_mesas_y_disponibilidad_86.sql
-- DESCRIPCIÓN: Revierte de forma idempotente 20261220160000_f5_cierre_unir_mesas_y_disponibilidad_86.sql
--              y restaura las definiciones previas de mesas/QR.
-- ======================================================================================

BEGIN;

DROP FUNCTION IF EXISTS public.cambiar_disponibilidad_item_catalogo_v1(text, bigint, boolean);
DROP FUNCTION IF EXISTS public.unir_mesas_v1(bigint, bigint);
DROP FUNCTION IF EXISTS public.separar_mesa_v1(bigint);

CREATE OR REPLACE FUNCTION privado.sincronizar_estado_mesa_orden(p_mesa_id bigint)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_mesa public.mesas%ROWTYPE;
  v_active_order_id bigint;
BEGIN
  IF p_mesa_id IS NULL THEN
    RETURN;
  END IF;

  -- Lock explícito sobre fila de mesa (invariante de orden de bloqueos: orders -> mesas)
  SELECT * INTO v_mesa
  FROM public.mesas m
  WHERE m.id = p_mesa_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  SELECT o.id INTO v_active_order_id
  FROM public.orders o
  WHERE o.mesa_id = p_mesa_id
    AND o.estado_pedido IN ('pendiente', 'confirmado')
  ORDER BY o.fecha_creacion ASC, o.id ASC
  LIMIT 1;

  IF v_active_order_id IS NOT NULL THEN
    UPDATE public.mesas
    SET estado = 'ocupada',
        orden_actual_id = v_active_order_id
    WHERE id = p_mesa_id;
  ELSE
    UPDATE public.mesas
    SET estado = CASE
          WHEN v_mesa.estado = 'fuera_servicio' THEN 'fuera_servicio'
          WHEN v_mesa.estado = 'reservada' AND v_mesa.orden_actual_id IS NULL THEN 'reservada'
          ELSE 'disponible'
        END,
        orden_actual_id = NULL
    WHERE id = p_mesa_id;
  END IF;
END;
$function$;

REVOKE ALL ON FUNCTION privado.sincronizar_estado_mesa_orden(bigint) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.cambiar_estado_mesa_manual_v1(p_mesa_id bigint, p_estado text)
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

  DELETE FROM privado.qr_lookup_rate_limit
  WHERE window_start < now() - interval '15 minutes';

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

COMMIT;
