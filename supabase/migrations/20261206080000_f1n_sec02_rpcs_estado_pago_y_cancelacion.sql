-- ======================================================================================
-- MIGRATION: 20261206080000_f1n_sec02_rpcs_estado_pago_y_cancelacion.sql
-- DESCRIPTION: Fase 1 (Bloque 1 / SEC-02 - F1-M-A aditiva, 100% retrocompatible):
--   1. Crea RPCs SECURITY DEFINER dedicadas con search_path = '' y validación interna de rol:
--      - public.actualizar_estado_pago_orden_v1(p_order_id, p_estado_pago, p_metodo_pago_id, p_propina)
--      - public.actualizar_estado_pago_masivo_v1(p_order_ids, p_estado_pago)
--      - public.actualizar_estado_pedido_v1(p_order_id, p_estado_pedido)
--      - public.actualizar_estado_pedido_masivo_v1(p_order_ids, p_estado_pedido)
--      - public.cancelar_orden_v1(p_order_id, p_motivo_cancelacion, p_nota_general)
--      - public.rechazar_solicitud_pedido_v1(p_request_id, p_motivo_rechazo)
--   2. Endurece las 5 RPCs POS existentes (orders_create_v1 7/11 args, accept_order_request,
--      agregar_items_orden_v1, ajustar_cantidad_item_orden_v1, cancelar_item_orden_v1):
--      - Cambia el candado de entrada de es_staff_activo() -> tiene_rol(['admin','gerente','cajero','mesero'])
--        expulsando a 'cocinero' y 'pendiente' con 42501.
--      - Valida p_turno_id en orders_create_v1 / accept_order_request si no es NULL (SHIFT_INVALID).
--      - Bloquea modificaciones de ítems/propinas en órdenes 'entregado' y 'pagado' para roles no supervisores.
-- DESPLIEGUE: Segura de aplicar antes del frontend nuevo y de F1-M-B (aditiva, no revoca ACL/RLS).
-- ROLLBACK: Ver supabase/rollbacks/rollback_f1n_sec02_rpcs_estado_pago_y_cancelacion.sql
-- ======================================================================================

BEGIN;

-- --------------------------------------------------------------------------------------
-- 1. NUEVAS RPCs DE PAGO, ESTADO DE PEDIDO, CANCELACIÓN Y RECHAZO DE SOLICITUD
-- --------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.actualizar_estado_pago_orden_v1(
  p_order_id bigint,
  p_estado_pago text,
  p_metodo_pago_id bigint DEFAULT NULL,
  p_propina numeric DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_order public.orders%ROWTYPE;
  v_es_supervisor boolean;
  v_subtotal numeric(12,2);
  v_propina_final numeric(12,2);
  v_total_final numeric(12,2);
  v_metodo_final bigint;
BEGIN
  IF (SELECT auth.uid()) IS NULL
     OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente', 'cajero', 'mesero'])) THEN
    RAISE EXCEPTION 'Permisos de personal POS requeridos para actualizar el estado de pago.'
      USING ERRCODE = '42501';
  END IF;

  IF p_order_id IS NULL THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_NOT_FOUND', 'message', 'Orden inválida.');
  END IF;

  IF p_estado_pago IS NULL OR p_estado_pago NOT IN ('pendiente', 'pagado', 'fallido', 'reembolsado') THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'INVALID_PAYMENT_STATUS', 'message', 'Estado de pago inválido.');
  END IF;

  IF p_propina IS NOT NULL AND (
    p_propina = 'NaN'::numeric
    OR p_propina = 'Infinity'::numeric
    OR p_propina = '-Infinity'::numeric
    OR p_propina < 0
  ) THEN
    RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_TIP', 'message', 'La propina no puede ser negativa.');
  END IF;

  IF p_metodo_pago_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.metodos_pago mp WHERE mp.id = p_metodo_pago_id
  ) THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'PAYMENT_METHOD_INVALID', 'message', 'Método de pago inválido.');
  END IF;

  SELECT * INTO v_order
  FROM public.orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_NOT_FOUND', 'message', 'Orden no encontrada.');
  END IF;

  IF v_order.estado_pedido = 'cancelado' THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_CANCELLED', 'message', 'No se puede actualizar el pago de una orden cancelada.');
  END IF;

  v_es_supervisor := (SELECT privado.tiene_rol(ARRAY['admin', 'gerente']));

  IF NOT v_es_supervisor THEN
    IF v_order.estado_pago = 'pagado' THEN
      RETURN jsonb_build_object(
        'status', 'error',
        'error_code', 'ORDER_ALREADY_PAID',
        'message', 'La orden ya está cobrada; solicita apoyo de gerencia para modificar o revertir el pago.'
      );
    END IF;

    IF v_order.estado_pago = 'reembolsado' THEN
      RETURN jsonb_build_object(
        'status', 'error',
        'error_code', 'ORDER_REFUNDED',
        'message', 'La orden fue reembolsada; solo gerencia o administración pueden modificar su estado de pago.'
      );
    END IF;

    IF p_estado_pago <> 'pagado' THEN
      RETURN jsonb_build_object(
        'status', 'error',
        'error_code', 'INSUFFICIENT_ROLE_FOR_PAYMENT_STATUS',
        'message', 'Solo gerencia o administración pueden asignar ese estado de pago.'
      );
    END IF;
  END IF;

  SELECT COALESCE(SUM(oi.total), 0)
  INTO v_subtotal
  FROM public.order_items oi
  WHERE oi.order_id = p_order_id
    AND COALESCE(oi.estado, 'activo') <> 'cancelado';

  v_propina_final := GREATEST(0::numeric, COALESCE(p_propina, v_order.propina, 0));
  v_total_final := GREATEST(0::numeric, v_subtotal + v_propina_final);
  v_metodo_final := COALESCE(p_metodo_pago_id, v_order.metodo_pago_id);

  UPDATE public.orders
  SET estado_pago = p_estado_pago,
      metodo_pago_id = v_metodo_final,
      propina = v_propina_final,
      total = v_total_final
  WHERE id = p_order_id;

  RETURN jsonb_build_object(
    'status', 'success',
    'order_id', p_order_id,
    'estado_pago', p_estado_pago,
    'metodo_pago_id', v_metodo_final,
    'propina', v_propina_final,
    'total', v_total_final
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.actualizar_estado_pago_masivo_v1(
  p_order_ids bigint[],
  p_estado_pago text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_es_supervisor boolean;
  v_order public.orders%ROWTYPE;
  v_updated_ids bigint[] := ARRAY[]::bigint[];
  v_updated_count int := 0;
  v_skipped_cancelled int := 0;
  v_skipped_paid int := 0;
  v_skipped_refunded int := 0;
BEGIN
  IF (SELECT auth.uid()) IS NULL
     OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente', 'cajero', 'mesero'])) THEN
    RAISE EXCEPTION 'Permisos de personal POS requeridos para actualización masiva de pagos.'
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

  IF p_estado_pago IS NULL OR p_estado_pago NOT IN ('pendiente', 'pagado', 'fallido', 'reembolsado') THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'INVALID_PAYMENT_STATUS', 'message', 'Estado de pago inválido.');
  END IF;

  v_es_supervisor := (SELECT privado.tiene_rol(ARRAY['admin', 'gerente']));

  IF NOT v_es_supervisor AND p_estado_pago <> 'pagado' THEN
    RETURN jsonb_build_object(
      'status', 'error',
      'error_code', 'INSUFFICIENT_ROLE_FOR_PAYMENT_STATUS',
      'message', 'Solo gerencia o administración pueden asignar ese estado de pago de forma masiva.'
    );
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
      CONTINUE;
    END IF;

    IF v_order.estado_pago = 'pagado' AND NOT v_es_supervisor THEN
      v_skipped_paid := v_skipped_paid + 1;
      CONTINUE;
    END IF;

    IF v_order.estado_pago = 'reembolsado' AND NOT v_es_supervisor THEN
      v_skipped_refunded := v_skipped_refunded + 1;
      CONTINUE;
    END IF;

    UPDATE public.orders
    SET estado_pago = p_estado_pago
    WHERE id = v_order.id;

    v_updated_ids := array_append(v_updated_ids, v_order.id);
    v_updated_count := v_updated_count + 1;
  END LOOP;

  IF v_updated_count = 0 THEN
    IF v_skipped_cancelled > 0 THEN
      RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_CANCELLED', 'message', 'Las órdenes seleccionadas están canceladas y no pueden cobrarse.');
    ELSIF v_skipped_paid > 0 THEN
      RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_ALREADY_PAID', 'message', 'Las órdenes seleccionadas ya fueron cobradas previamente.');
    ELSIF v_skipped_refunded > 0 THEN
      RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_REFUNDED', 'message', 'Las órdenes seleccionadas fueron reembolsadas; solo gerencia o administración pueden modificar su pago.');
    END IF;
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_NOT_FOUND', 'message', 'No se encontraron órdenes válidas para actualizar.');
  END IF;

  RETURN jsonb_build_object(
    'status', 'success',
    'updated_count', v_updated_count,
    'updated_ids', v_updated_ids,
    'skipped_cancelled', v_skipped_cancelled,
    'skipped_paid', v_skipped_paid,
    'skipped_refunded', v_skipped_refunded
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.actualizar_estado_pedido_v1(
  p_order_id bigint,
  p_estado_pedido text
)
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

  SELECT * INTO v_order
  FROM public.orders
  WHERE id = p_order_id
  FOR UPDATE;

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

  IF NOT v_es_supervisor AND v_order.estado_pago = 'pagado' AND (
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
      'message', 'La orden ya está cobrada; solo gerencia o administración pueden retroceder su estado.'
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

CREATE OR REPLACE FUNCTION public.actualizar_estado_pedido_masivo_v1(
  p_order_ids bigint[],
  p_estado_pedido text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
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

    IF NOT v_es_supervisor AND v_order.estado_pago = 'pagado' AND (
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
      RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_ALREADY_PAID', 'message', 'Las órdenes ya cobradas solo pueden retrocederse por gerencia o administración.');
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

CREATE OR REPLACE FUNCTION public.cancelar_orden_v1(
  p_order_id bigint,
  p_motivo_cancelacion text DEFAULT NULL,
  p_nota_general text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_order public.orders%ROWTYPE;
  v_es_supervisor boolean;
  v_motivo text;
  v_nota text;
  v_nuevo_estado_pago text;
BEGIN
  IF (SELECT auth.uid()) IS NULL
     OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente', 'cajero', 'mesero'])) THEN
    RAISE EXCEPTION 'Permisos de personal POS requeridos para cancelar órdenes.'
      USING ERRCODE = '42501';
  END IF;

  IF p_order_id IS NULL THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_NOT_FOUND', 'message', 'Orden inválida.');
  END IF;

  v_motivo := NULLIF(pg_catalog.left(pg_catalog.btrim(COALESCE(p_motivo_cancelacion, '')), 250), '');
  IF v_motivo IS NULL THEN
    RETURN jsonb_build_object(
      'status', 'validation_error',
      'error_code', 'CANCELLATION_REASON_REQUIRED',
      'message', 'Debes indicar el motivo de la cancelación.'
    );
  END IF;
  v_nota := NULLIF(pg_catalog.btrim(COALESCE(p_nota_general, '')), '');

  SELECT * INTO v_order
  FROM public.orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_NOT_FOUND', 'message', 'Orden no encontrada.');
  END IF;

  IF v_order.estado_pedido = 'cancelado' THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_ALREADY_CANCELLED', 'message', 'La orden ya fue cancelada previamente.');
  END IF;

  v_es_supervisor := (SELECT privado.tiene_rol(ARRAY['admin', 'gerente']));

  IF NOT v_es_supervisor THEN
    IF v_order.estado_pago = 'pagado' THEN
      RETURN jsonb_build_object(
        'status', 'error',
        'error_code', 'ORDER_ALREADY_PAID',
        'message', 'La orden ya fue cobrada; solo gerencia o administración pueden cancelarla.'
      );
    END IF;

    IF v_order.estado_pedido = 'entregado' THEN
      RETURN jsonb_build_object(
        'status', 'error',
        'error_code', 'ORDER_ALREADY_DELIVERED',
        'message', 'La orden ya fue entregada; solo gerencia o administración pueden cancelarla.'
      );
    END IF;
  END IF;

  -- Mantener coherencia contable evitando recrear órdenes en estado cancelado + pagado
  v_nuevo_estado_pago := CASE
    WHEN v_order.estado_pago = 'pagado' AND COALESCE(v_order.total, 0) > 0 THEN 'reembolsado'
    WHEN v_order.estado_pago = 'pagado' THEN 'pendiente'
    ELSE v_order.estado_pago
  END;

  UPDATE public.orders
  SET estado_pedido = 'cancelado',
      estado_pago = v_nuevo_estado_pago,
      fecha_cierre = COALESCE(v_order.fecha_cierre, now()),
      motivo_cancelacion = v_motivo,
      nota_general = COALESCE(v_nota, v_order.nota_general)
  WHERE id = p_order_id;

  RETURN jsonb_build_object(
    'status', 'success',
    'order_id', p_order_id,
    'estado_pedido', 'cancelado',
    'estado_pago', v_nuevo_estado_pago
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.rechazar_solicitud_pedido_v1(
  p_request_id bigint,
  p_motivo_rechazo text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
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

-- --------------------------------------------------------------------------------------
-- 2. ENDURECIMIENTO DE LAS 5 RPCs POS EXISTENTES (SIN cocinero NI pendiente)
-- --------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.orders_create_v1(
  p_cliente_id bigint,
  p_metodo_pago_id bigint,
  p_tipo_servicio_id bigint,
  p_turno_id bigint,
  p_propina numeric,
  p_items jsonb,
  p_client_request_id text,
  p_nota_general text,
  p_numero_mesa text,
  p_direccion_entrega text,
  p_referencias text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_order_id bigint;
  v_numero_orden int;
  v_existing_total numeric(12,2);
  v_propina numeric(12,2);
  v_item jsonb;
  v_mod_elem jsonb;
  v_cantidad int;
  v_producto_id bigint;
  v_variante_id bigint;
  v_nombre_producto text;
  v_default_nombre text;
  v_precio numeric(12,2);
  v_nota text;
  v_val_mods jsonb;
  v_mods_unit_total numeric(12,2);
  v_unit_price numeric(12,2);
  v_line_total numeric(12,2);
  v_items_total numeric(12,2) := 0;
  v_lineas_resueltas jsonb := '[]'::jsonb;
  v_linea jsonb;
  v_order_item_id bigint;
BEGIN
  IF (SELECT auth.uid()) IS NULL
     OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente', 'cajero', 'mesero'])) THEN
    RAISE EXCEPTION 'Permisos de personal POS requeridos para crear órdenes en POS.'
      USING ERRCODE = '42501';
  END IF;

  IF p_client_request_id IS NOT NULL AND pg_catalog.btrim(p_client_request_id) <> '' THEN
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('orders_req:' || p_client_request_id));

    SELECT o.id, o.numero_orden, o.total INTO v_order_id, v_numero_orden, v_existing_total
    FROM public.orders o
    WHERE o.client_request_id = p_client_request_id
    LIMIT 1;

    IF FOUND THEN
      RETURN jsonb_build_object(
        'status', 'success',
        'order_id', v_order_id,
        'numero_orden', v_numero_orden,
        'total', COALESCE(v_existing_total, 0)
      );
    END IF;
  END IF;

  IF p_propina IS NOT NULL AND (
    p_propina = 'NaN'::numeric
    OR p_propina = 'Infinity'::numeric
    OR p_propina = '-Infinity'::numeric
    OR p_propina < 0
  ) THEN
    RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_TIP', 'message', 'La propina no puede ser negativa.');
  END IF;
  v_propina := COALESCE(p_propina, 0);

  IF p_metodo_pago_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.metodos_pago mp WHERE mp.id = p_metodo_pago_id) THEN
    RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'PAYMENT_METHOD_INVALID', 'message', 'Método de pago inválido.');
  END IF;

  IF p_tipo_servicio_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.tipos_servicio ts WHERE ts.id = p_tipo_servicio_id) THEN
    RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'SERVICE_TYPE_INVALID', 'message', 'Tipo de servicio inválido.');
  END IF;

  IF p_turno_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.turnos t WHERE t.id = p_turno_id) THEN
    RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'SHIFT_INVALID', 'message', 'Turno seleccionado inválido.');
  END IF;

  IF p_cliente_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.clientes c WHERE c.id = p_cliente_id) THEN
    RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'CLIENT_NOT_FOUND', 'message', 'El cliente seleccionado no existe.');
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'EMPTY_ORDER', 'message', 'La orden debe contener al menos un producto.');
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    IF jsonb_typeof(v_item) <> 'object' OR (v_item->>'cantidad') IS NULL OR (v_item->>'cantidad') !~ '^[0-9]+$' OR (v_item->>'cantidad')::int <= 0 THEN
      RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_QUANTITY', 'message', 'Cantidad de producto inválida.');
    END IF;

    v_cantidad := (v_item->>'cantidad')::int;
    v_nombre_producto := NULLIF(pg_catalog.btrim(COALESCE(v_item->>'nombre_producto', '')), '');
    v_nota := NULLIF(pg_catalog.btrim(COALESCE(v_item->>'nota', '')), '');
    v_precio := NULL;
    v_producto_id := NULL;
    v_variante_id := NULL;

    IF COALESCE(v_item->>'variante_id', v_item->'variante'->>'id', '') ~ '^[0-9]+$' THEN
      v_variante_id := COALESCE(v_item->>'variante_id', v_item->'variante'->>'id')::bigint;
      SELECT GREATEST(0::numeric, pv.precio - COALESCE(pv.descuento, 0::numeric)),
             pv.producto_id,
             p.nombre || ' - ' || pv.nombre
      INTO v_precio, v_producto_id, v_default_nombre
      FROM public.producto_variantes pv
      JOIN public.productos p ON p.id = pv.producto_id
      WHERE pv.id = v_variante_id AND pv.disponible = true AND p.disponible = true;
    ELSIF COALESCE(v_item->>'producto_id', v_item->>'product_id', '') ~ '^[0-9]+$' THEN
      v_producto_id := COALESCE(v_item->>'producto_id', v_item->>'product_id')::bigint;
      SELECT GREATEST(0::numeric, p.precio - COALESCE(p.descuento, 0::numeric)),
             p.nombre
      INTO v_precio, v_default_nombre
      FROM public.productos p
      WHERE p.id = v_producto_id AND p.price_type = 'simple' AND p.disponible = true;
    END IF;

    IF v_precio IS NULL OR v_producto_id IS NULL THEN
      RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'PRODUCT_NOT_AVAILABLE', 'message', 'Producto o variante agotado o inválido.');
    END IF;

    v_val_mods := privado.validar_modificadores_item(v_producto_id, v_item->'modificadores', false);
    IF NOT COALESCE((v_val_mods->>'ok')::boolean, false) THEN
      RETURN jsonb_build_object(
        'status', 'validation_error',
        'error_code', v_val_mods->>'error_code',
        'message', v_val_mods->>'message'
      );
    END IF;

    v_mods_unit_total := (v_val_mods->>'mods_unit_total')::numeric(12,2);
    v_unit_price := v_precio + v_mods_unit_total;
    v_line_total := v_cantidad * v_unit_price;
    v_items_total := v_items_total + v_line_total;

    v_lineas_resueltas := v_lineas_resueltas || jsonb_build_array(
      jsonb_build_object(
        'producto_id', v_producto_id,
        'variante_id', v_variante_id,
        'nombre_producto', COALESCE(v_nombre_producto, v_default_nombre),
        'cantidad', v_cantidad,
        'precio_unitario', v_unit_price,
        'total', v_line_total,
        'nota', v_nota,
        'modificadores', v_val_mods->'mods_resueltos'
      )
    );
  END LOOP;

  INSERT INTO public.orders (
    cliente_id, metodo_pago_id, tipo_servicio_id, turno_id, propina, total,
    estado_pedido, estado_pago, client_request_id,
    nota_general, numero_mesa, direccion_entrega, referencias
  )
  VALUES (
    p_cliente_id, p_metodo_pago_id, p_tipo_servicio_id, p_turno_id, v_propina, v_items_total + v_propina,
    'confirmado', 'pendiente', p_client_request_id,
    NULLIF(pg_catalog.btrim(COALESCE(p_nota_general, '')), ''),
    NULLIF(pg_catalog.btrim(COALESCE(p_numero_mesa, '')), ''),
    NULLIF(pg_catalog.btrim(COALESCE(p_direccion_entrega, '')), ''),
    NULLIF(pg_catalog.btrim(COALESCE(p_referencias, '')), '')
  )
  RETURNING id, numero_orden INTO v_order_id, v_numero_orden;

  FOR v_linea IN SELECT * FROM jsonb_array_elements(v_lineas_resueltas) LOOP
    INSERT INTO public.order_items (
      order_id, producto_id, variante_id, nombre_producto, cantidad, precio_unitario, total, nota, estado
    )
    VALUES (
      v_order_id,
      (v_linea->>'producto_id')::bigint,
      NULLIF(v_linea->>'variante_id', '')::bigint,
      v_linea->>'nombre_producto',
      (v_linea->>'cantidad')::int,
      (v_linea->>'precio_unitario')::numeric(12,2),
      (v_linea->>'total')::numeric(12,2),
      v_linea->>'nota',
      'activo'
    )
    RETURNING id INTO v_order_item_id;

    FOR v_mod_elem IN SELECT * FROM jsonb_array_elements(v_linea->'modificadores') LOOP
      INSERT INTO public.order_item_modificadores (
        order_item_id, modificador_id, nombre_modificador, cantidad, precio_unitario
      )
      VALUES (
        v_order_item_id,
        (v_mod_elem->>'modificador_id')::bigint,
        v_mod_elem->>'nombre_modificador',
        (v_mod_elem->>'cantidad')::int,
        (v_mod_elem->>'precio_unitario')::numeric(12,2)
      );
    END LOOP;
  END LOOP;

  INSERT INTO public.tickets (order_id, tipo, impreso)
  VALUES (v_order_id, CASE WHEN p_tipo_servicio_id = 1 THEN 'ticket_cocina' ELSE 'ticket_llevar' END, false);

  RETURN jsonb_build_object(
    'status', 'success',
    'order_id', v_order_id,
    'numero_orden', v_numero_orden,
    'total', v_items_total + v_propina
  );
END;
$function$;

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
BEGIN
  IF (SELECT auth.uid()) IS NULL
     OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente', 'cajero', 'mesero'])) THEN
    RAISE EXCEPTION 'Permisos de personal POS requeridos para crear órdenes en POS.'
      USING ERRCODE = '42501';
  END IF;

  RETURN public.orders_create_v1(
    p_cliente_id, p_metodo_pago_id, p_tipo_servicio_id, p_turno_id, p_propina, p_items, p_client_request_id,
    NULL::text, NULL::text, NULL::text, NULL::text
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.accept_order_request(
  p_request_id bigint,
  p_metodo_pago_id bigint,
  p_turno_id bigint DEFAULT NULL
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
  IF (SELECT auth.uid()) IS NULL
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

  INSERT INTO public.orders (
    cliente_id, fecha_creacion, total, propina, estado_pedido, estado_pago,
    metodo_pago_id, tipo_servicio_id, turno_id, nota_general, numero_mesa,
    direccion_entrega, referencias, latitude, longitude, accuracy, client_request_id
  )
  VALUES (
    v_req.cliente_id, now(), v_req.total, 0, 'confirmado', 'pendiente',
    v_final_metodo_pago_id, v_req.tipo_servicio_id, p_turno_id, v_req.nota_general, v_req.numero_mesa,
    v_req.direccion_entrega, v_req.referencias, v_req.latitude, v_req.longitude, v_req.accuracy, v_req.request_code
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
    'request_code', v_req.request_code
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.agregar_items_orden_v1(
  p_order_id bigint,
  p_items jsonb,
  p_nota_general text DEFAULT NULL,
  p_propina numeric DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_order public.orders%ROWTYPE;
  v_es_supervisor boolean;
  v_item jsonb;
  v_mod_elem jsonb;
  v_cantidad int;
  v_producto_id bigint;
  v_variante_id bigint;
  v_precio numeric(12,2);
  v_default_nombre text;
  v_val_mods jsonb;
  v_unit_price numeric(12,2);
  v_line_total numeric(12,2);
  v_lineas jsonb := '[]'::jsonb;
  v_linea jsonb;
  v_order_item_id bigint;
  v_nuevo_subtotal numeric(12,2);
  v_propina_final numeric(12,2);
BEGIN
  IF (SELECT auth.uid()) IS NULL
     OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente', 'cajero', 'mesero'])) THEN
    RAISE EXCEPTION 'Permisos de personal POS requeridos para agregar productos.'
      USING ERRCODE = '42501';
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'EMPTY_ITEMS', 'message', 'Debes incluir al menos un producto.');
  END IF;

  IF p_propina IS NOT NULL AND (
    p_propina = 'NaN'::numeric
    OR p_propina = 'Infinity'::numeric
    OR p_propina = '-Infinity'::numeric
    OR p_propina < 0
  ) THEN
    RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_TIP', 'message', 'La propina no puede ser negativa.');
  END IF;

  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_NOT_FOUND', 'message', 'Orden no encontrada.');
  END IF;

  IF v_order.estado_pedido = 'cancelado' THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_CANCELLED', 'message', 'No se pueden agregar productos a una orden cancelada.');
  END IF;

  v_es_supervisor := (SELECT privado.tiene_rol(ARRAY['admin', 'gerente']));

  IF NOT v_es_supervisor THEN
    IF v_order.estado_pago = 'pagado' THEN
      RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_ALREADY_PAID', 'message', 'La orden ya está cobrada; solicita apoyo de gerencia.');
    END IF;

    IF v_order.estado_pedido = 'entregado' THEN
      RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_ALREADY_DELIVERED', 'message', 'La orden ya fue entregada; solicita apoyo de gerencia para modificarla.');
    END IF;
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    IF jsonb_typeof(v_item) <> 'object' OR (v_item->>'cantidad') IS NULL OR (v_item->>'cantidad') !~ '^[0-9]+$' OR (v_item->>'cantidad')::int <= 0 THEN
      RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_QUANTITY', 'message', 'Cantidad de producto inválida.');
    END IF;

    v_cantidad := (v_item->>'cantidad')::int;
    v_precio := NULL;
    v_producto_id := NULL;
    v_variante_id := NULL;

    IF COALESCE(v_item->>'variante_id', v_item->'variante'->>'id', '') ~ '^[0-9]+$' THEN
      v_variante_id := COALESCE(v_item->>'variante_id', v_item->'variante'->>'id')::bigint;
      SELECT GREATEST(0::numeric, pv.precio - COALESCE(pv.descuento, 0::numeric)), pv.producto_id, p.nombre || ' - ' || pv.nombre
      INTO v_precio, v_producto_id, v_default_nombre
      FROM public.producto_variantes pv
      JOIN public.productos p ON p.id = pv.producto_id
      WHERE pv.id = v_variante_id AND pv.disponible = true AND p.disponible = true;
    ELSIF COALESCE(v_item->>'producto_id', v_item->>'product_id', '') ~ '^[0-9]+$' THEN
      v_producto_id := COALESCE(v_item->>'producto_id', v_item->>'product_id')::bigint;
      SELECT GREATEST(0::numeric, p.precio - COALESCE(p.descuento, 0::numeric)), p.nombre
      INTO v_precio, v_default_nombre
      FROM public.productos p
      WHERE p.id = v_producto_id AND p.price_type = 'simple' AND p.disponible = true;
    END IF;

    IF v_precio IS NULL OR v_producto_id IS NULL THEN
      RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'PRODUCT_NOT_AVAILABLE', 'message', 'Producto o variante no disponible.');
    END IF;

    v_val_mods := privado.validar_modificadores_item(v_producto_id, v_item->'modificadores', false);
    IF NOT COALESCE((v_val_mods->>'ok')::boolean, false) THEN
      RETURN jsonb_build_object('status', 'validation_error', 'error_code', v_val_mods->>'error_code', 'message', v_val_mods->>'message');
    END IF;

    v_unit_price := v_precio + (v_val_mods->>'mods_unit_total')::numeric(12,2);
    v_line_total := v_cantidad * v_unit_price;

    v_lineas := v_lineas || jsonb_build_array(jsonb_build_object(
      'producto_id', v_producto_id, 'variante_id', v_variante_id,
      'nombre_producto', COALESCE(NULLIF(pg_catalog.btrim(COALESCE(v_item->>'nombre_producto', '')), ''), v_default_nombre),
      'cantidad', v_cantidad, 'precio_unitario', v_unit_price, 'total', v_line_total,
      'nota', NULLIF(pg_catalog.btrim(COALESCE(v_item->>'nota', '')), ''),
      'modificadores', v_val_mods->'mods_resueltos'
    ));
  END LOOP;

  FOR v_linea IN SELECT * FROM jsonb_array_elements(v_lineas) LOOP
    INSERT INTO public.order_items (order_id, producto_id, variante_id, nombre_producto, cantidad, precio_unitario, total, nota, estado)
    VALUES (p_order_id, (v_linea->>'producto_id')::bigint, NULLIF(v_linea->>'variante_id','')::bigint,
            v_linea->>'nombre_producto', (v_linea->>'cantidad')::int, (v_linea->>'precio_unitario')::numeric(12,2),
            (v_linea->>'total')::numeric(12,2), v_linea->>'nota', 'activo')
    RETURNING id INTO v_order_item_id;

    FOR v_mod_elem IN SELECT * FROM jsonb_array_elements(v_linea->'modificadores') LOOP
      INSERT INTO public.order_item_modificadores (order_item_id, modificador_id, nombre_modificador, cantidad, precio_unitario)
      VALUES (v_order_item_id, (v_mod_elem->>'modificador_id')::bigint, v_mod_elem->>'nombre_modificador',
              (v_mod_elem->>'cantidad')::int, (v_mod_elem->>'precio_unitario')::numeric(12,2));
    END LOOP;
  END LOOP;

  SELECT COALESCE(SUM(oi.total), 0) INTO v_nuevo_subtotal
  FROM public.order_items oi
  WHERE oi.order_id = p_order_id AND COALESCE(oi.estado, 'activo') <> 'cancelado';

  v_propina_final := GREATEST(0, COALESCE(p_propina, v_order.propina, 0));

  UPDATE public.orders
  SET propina = v_propina_final,
      nota_general = COALESCE(NULLIF(pg_catalog.btrim(COALESCE(p_nota_general, '')), ''), nota_general),
      total = v_nuevo_subtotal + v_propina_final
  WHERE id = p_order_id;

  RETURN jsonb_build_object('status', 'success', 'order_id', p_order_id, 'total', v_nuevo_subtotal + v_propina_final);
END;
$function$;

CREATE OR REPLACE FUNCTION public.ajustar_cantidad_item_orden_v1(
  p_order_id bigint,
  p_item_id bigint,
  p_nueva_cantidad integer,
  p_motivo text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_order public.orders%ROWTYPE;
  v_item public.order_items%ROWTYPE;
  v_es_supervisor boolean;
  v_nuevo_total numeric(12,2);
BEGIN
  IF (SELECT auth.uid()) IS NULL
     OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente', 'cajero', 'mesero'])) THEN
    RAISE EXCEPTION 'Permisos de personal POS requeridos para ajustar líneas de la orden.'
      USING ERRCODE = '42501';
  END IF;

  IF p_nueva_cantidad IS NULL OR p_nueva_cantidad < 0 OR p_nueva_cantidad > 100 THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'INVALID_QUANTITY', 'message', 'Cantidad fuera de rango.');
  END IF;

  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_NOT_FOUND', 'message', 'Orden no encontrada.');
  END IF;

  IF v_order.estado_pedido = 'cancelado' THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_CANCELLED', 'message', 'No se pueden ajustar productos de una orden cancelada.');
  END IF;

  v_es_supervisor := (SELECT privado.tiene_rol(ARRAY['admin', 'gerente']));

  IF NOT v_es_supervisor THEN
    IF v_order.estado_pago = 'pagado' THEN
      RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_ALREADY_PAID', 'message', 'No puedes ajustar platillos de una orden ya cobrada sin autorización de gerencia.');
    END IF;

    IF v_order.estado_pedido = 'entregado' THEN
      RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_ALREADY_DELIVERED', 'message', 'No puedes ajustar platillos de una orden ya entregada sin autorización de gerencia.');
    END IF;
  END IF;

  SELECT * INTO v_item FROM public.order_items WHERE id = p_item_id AND order_id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ITEM_NOT_FOUND', 'message', 'Línea no encontrada en la orden.');
  END IF;

  IF COALESCE(v_item.estado, 'activo') = 'cancelado' THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ITEM_ALREADY_CANCELLED', 'message', 'No se puede modificar una línea que ya fue cancelada.');
  END IF;

  PERFORM pg_catalog.set_config(
    'app.item_reason',
    COALESCE(pg_catalog.left(NULLIF(pg_catalog.btrim(COALESCE(p_motivo, '')), ''), 250), ''),
    true
  );

  IF p_nueva_cantidad = 0 THEN
    UPDATE public.order_items SET estado = 'cancelado' WHERE id = p_item_id;
  ELSE
    UPDATE public.order_items
    SET cantidad = p_nueva_cantidad,
        total = p_nueva_cantidad * v_item.precio_unitario
    WHERE id = p_item_id;
  END IF;

  SELECT o.total INTO v_nuevo_total FROM public.orders o WHERE o.id = p_order_id;
  RETURN jsonb_build_object('status', 'success', 'new_quantity', p_nueva_cantidad, 'new_order_total', v_nuevo_total);
END;
$function$;

CREATE OR REPLACE FUNCTION public.cancelar_item_orden_v1(
  p_order_id bigint,
  p_item_id bigint,
  p_motivo text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  IF (SELECT auth.uid()) IS NULL
     OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente', 'cajero', 'mesero'])) THEN
    RAISE EXCEPTION 'Permisos de personal POS requeridos para cancelar líneas de la orden.'
      USING ERRCODE = '42501';
  END IF;

  RETURN public.ajustar_cantidad_item_orden_v1(p_order_id, p_item_id, 0, p_motivo);
END;
$function$;

-- --------------------------------------------------------------------------------------
-- 3. PRIVILEGIOS DE EJECUCIÓN STRICTOS (SIN PUBLIC NI anon)
-- --------------------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.actualizar_estado_pago_orden_v1(bigint, text, bigint, numeric) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.actualizar_estado_pago_masivo_v1(bigint[], text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.actualizar_estado_pedido_v1(bigint, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.actualizar_estado_pedido_masivo_v1(bigint[], text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.cancelar_orden_v1(bigint, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rechazar_solicitud_pedido_v1(bigint, text) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.actualizar_estado_pago_orden_v1(bigint, text, bigint, numeric) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.actualizar_estado_pago_masivo_v1(bigint[], text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.actualizar_estado_pedido_v1(bigint, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.actualizar_estado_pedido_masivo_v1(bigint[], text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.cancelar_orden_v1(bigint, text, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.rechazar_solicitud_pedido_v1(bigint, text) TO authenticated, service_role;

COMMIT;
