-- ======================================================================================
-- ROLLBACK: supabase/rollbacks/rollback_f4_m3_rpcs_inventario_y_vista_margenes.sql
-- DESCRIPCIÓN: Revierte de forma 100% idempotente 20261214100000_f4_m3_...
--              y restaura exactamente privado.encolar_tickets_ronda_v1 de F3-M2a.
-- ======================================================================================

BEGIN;

-- 1. Eliminar triggers agregados en F4-M3
DROP TRIGGER IF EXISTS trg_f4_orders_reversar_inventario ON public.orders;
DROP TRIGGER IF EXISTS trg_f4_order_items_sync_inventario ON public.order_items;
DROP TRIGGER IF EXISTS trg_order_item_mod_snapshot_costo ON public.order_item_modificadores;
DROP TRIGGER IF EXISTS trg_order_items_snapshot_costo ON public.order_items;

DO $$
BEGIN
  IF to_regclass('public.recetas') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS trg_recetas_recalcular ON public.recetas;
  END IF;
  IF to_regclass('public.items_receta') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS trg_items_receta_recalcular ON public.items_receta;
  END IF;
END $$;

-- 2. Eliminar vista y RPCs públicas de F4-M3
DROP VIEW IF EXISTS public.v_margenes_productos;

DROP FUNCTION IF EXISTS public.obtener_margenes_productos_v1(date, date);
DROP FUNCTION IF EXISTS public.guardar_receta_v1(jsonb, jsonb);
DROP FUNCTION IF EXISTS public.cerrar_conteo_fisico_v1(bigint);
DROP FUNCTION IF EXISTS public.registrar_merma_cocina_v1(bigint, numeric, text);
DROP FUNCTION IF EXISTS public.obtener_insumos_merma_v1();
DROP FUNCTION IF EXISTS public.reversar_inventario_cancelacion_v1(bigint);
DROP FUNCTION IF EXISTS public.descontar_inventario_orden_v1(bigint);
DROP FUNCTION IF EXISTS public.confirmar_compra_insumos_v1(bigint);

-- 3. Restaurar privado.encolar_tickets_ronda_v1 a su versión exacta F3-M2a (sin llamada F4)
CREATE OR REPLACE FUNCTION privado.encolar_tickets_ronda_v1(
  p_order_id bigint,
  p_ronda integer,
  p_es_adicional boolean DEFAULT false
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_order public.orders%ROWTYPE;
  v_ts_nombre text;
  v_mesa_numero text;
  v_mesa_nombre text;
  v_zona_nombre text;
  v_default_cocina_id bigint;
  v_estacion_rec record;
  v_payload jsonb;
  v_inserted_count integer := 0;
  v_row_count integer := 0;
  v_llevar_ids bigint[];
BEGIN
  IF p_order_id IS NULL OR p_ronda IS NULL OR p_ronda < 1 THEN
    RETURN 0;
  END IF;

  SELECT * INTO v_order
  FROM public.orders o
  WHERE o.id = p_order_id;

  IF NOT FOUND THEN
    RETURN 0;
  END IF;

  SELECT ts.nombre INTO v_ts_nombre
  FROM public.tipos_servicio ts
  WHERE ts.id = v_order.tipo_servicio_id;

  IF v_order.mesa_id IS NOT NULL THEN
    SELECT m.numero, COALESCE(m.nombre, 'Mesa ' || m.numero), z.nombre
    INTO v_mesa_numero, v_mesa_nombre, v_zona_nombre
    FROM public.mesas m
    LEFT JOIN public.zonas z ON z.id = m.zona_id
    WHERE m.id = v_order.mesa_id;
  END IF;

  SELECT ec.id INTO v_default_cocina_id
  FROM public.estaciones_cocina ec
  WHERE ec.sucursal_id = v_order.sucursal_id
    AND ec.codigo = 'cocina'
    AND ec.activa = true
  LIMIT 1;

  FOR v_estacion_rec IN
    SELECT
      ec.id AS estacion_id,
      ec.codigo AS estacion_codigo,
      ec.nombre AS estacion_nombre,
      pg_catalog.array_agg(oi.id ORDER BY oi.id ASC) AS item_ids
    FROM public.order_items oi
    JOIN public.estaciones_cocina ec
      ON ec.id = COALESCE(oi.estacion_cocina_id, v_default_cocina_id)
    WHERE oi.order_id = p_order_id
      AND oi.ronda = p_ronda
      AND COALESCE(oi.estado, 'activo') = 'activo'
      AND ec.activa = true
      AND ec.imprime_comanda = true
    GROUP BY ec.id, ec.codigo, ec.nombre, ec.orden_visual
    ORDER BY ec.orden_visual ASC, ec.id ASC
  LOOP
    v_payload := jsonb_strip_nulls(jsonb_build_object(
      'order_id', v_order.id,
      'numero_orden', v_order.numero_orden,
      'ronda', p_ronda,
      'adicional', p_es_adicional,
      'tipo_servicio_id', v_order.tipo_servicio_id,
      'tipo_servicio', COALESCE(v_ts_nombre, 'En mesa'),
      'mesa_id', v_order.mesa_id,
      'numero_mesa', COALESCE(v_mesa_numero, v_order.numero_mesa),
      'mesa_nombre', v_mesa_nombre,
      'zona_nombre', v_zona_nombre,
      'estacion_cocina_id', v_estacion_rec.estacion_id,
      'estacion_codigo', v_estacion_rec.estacion_codigo,
      'estacion_nombre', v_estacion_rec.estacion_nombre,
      'order_item_ids', v_estacion_rec.item_ids,
      'nota_general', v_order.nota_general
    ));

    INSERT INTO public.tickets (
      order_id, tipo, estacion_cocina_id, ronda, impreso, estado_impresion, payload_resumen
    )
    VALUES (
      v_order.id, 'ticket_cocina', v_estacion_rec.estacion_id, p_ronda, false, 'pendiente', v_payload
    )
    ON CONFLICT (order_id, ronda, estacion_cocina_id, tipo) DO NOTHING;

    GET DIAGNOSTICS v_row_count = ROW_COUNT;
    v_inserted_count := v_inserted_count + v_row_count;
  END LOOP;

  IF v_order.tipo_servicio_id IS DISTINCT FROM 1 THEN
    SELECT pg_catalog.array_agg(oi.id ORDER BY oi.id ASC)
    INTO v_llevar_ids
    FROM public.order_items oi
    WHERE oi.order_id = p_order_id
      AND oi.ronda = p_ronda
      AND COALESCE(oi.estado, 'activo') = 'activo';

    IF COALESCE(pg_catalog.cardinality(v_llevar_ids), 0) > 0 THEN
      v_payload := jsonb_strip_nulls(jsonb_build_object(
        'order_id', v_order.id,
        'numero_orden', v_order.numero_orden,
        'ronda', p_ronda,
        'adicional', p_es_adicional,
        'tipo_servicio_id', v_order.tipo_servicio_id,
        'tipo_servicio', COALESCE(v_ts_nombre, 'Para llevar'),
        'order_item_ids', v_llevar_ids,
        'nota_general', v_order.nota_general
      ));

      INSERT INTO public.tickets (
        order_id, tipo, estacion_cocina_id, ronda, impreso, estado_impresion, payload_resumen
      )
      VALUES (
        v_order.id, 'ticket_llevar', NULL, p_ronda, false, 'pendiente', v_payload
      )
      ON CONFLICT (order_id, ronda, estacion_cocina_id, tipo) DO NOTHING;

      GET DIAGNOSTICS v_row_count = ROW_COUNT;
      v_inserted_count := v_inserted_count + v_row_count;
    END IF;
  END IF;

  RETURN v_inserted_count;
END;
$function$;

REVOKE ALL ON FUNCTION privado.encolar_tickets_ronda_v1(bigint, integer, boolean) FROM PUBLIC, anon, authenticated;

-- 4. Eliminar helpers privados F4-M3
DROP FUNCTION IF EXISTS privado.trg_f4_reversar_inventario_cancelacion();
DROP FUNCTION IF EXISTS privado.trg_f4_sync_inventario_order_items();
DROP FUNCTION IF EXISTS privado.sincronizar_inventario_orden_interno(bigint);
DROP FUNCTION IF EXISTS privado.poblar_costo_unitario_order_item_mod();
DROP FUNCTION IF EXISTS privado.poblar_costo_unitario_order_item();
DROP FUNCTION IF EXISTS privado.trg_recalcular_receta_costo();
DROP FUNCTION IF EXISTS privado.recalcular_costos_recetas_por_insumos(bigint[]);
DROP FUNCTION IF EXISTS privado.recalcular_una_receta(bigint);
DROP FUNCTION IF EXISTS privado.calcular_estado_stock(numeric, numeric);

COMMIT;
