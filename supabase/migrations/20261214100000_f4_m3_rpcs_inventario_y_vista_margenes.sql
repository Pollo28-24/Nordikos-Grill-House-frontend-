-- ======================================================================================
-- MIGRACIÓN: 20261214100000_f4_m3_rpcs_inventario_y_vista_margenes.sql
-- DESCRIPCIÓN (Fase 4 — M3: Motor de Costeo CPP, Recetas con Merma, Descuento/Reversa
--              Anti-Deadlock Atómico, Merma Cocina, Conteo Físico y Vista de Márgenes):
--   1. Funciones privadas (SET search_path = ''):
--      - privado.calcular_estado_stock(numeric, numeric)
--      - privado.recalcular_una_receta(bigint)
--      - privado.recalcular_costos_recetas_por_insumos(bigint[])
--      - privado.trg_recalcular_receta_costo()
--      - privado.poblar_costo_unitario_order_item()
--      - privado.poblar_costo_unitario_order_item_mod()
--      - privado.sincronizar_inventario_orden_interno(bigint) (ORDER BY insumo_id ASC FOR UPDATE)
--      - privado.encolar_tickets_ronda_v1(bigint, integer, boolean) (hook sincrónico inventario)
--   2. RPCs Públicas SECURITY DEFINER (SET search_path = ''):
--      - public.confirmar_compra_insumos_v1(bigint)
--      - public.descontar_inventario_orden_v1(bigint)
--      - public.reversar_inventario_cancelacion_v1(bigint)
--      - public.obtener_insumos_merma_v1()
--      - public.registrar_merma_cocina_v1(bigint, numeric, text)
--      - public.cerrar_conteo_fisico_v1(bigint)
--      - public.guardar_receta_v1(jsonb, jsonb)
--      - public.obtener_margenes_productos_v1(date, date)
--   3. Vista Segura:
--      - public.v_margenes_productos WITH (security_invoker = true) (admin/gerente)
-- ROLLBACK: supabase/rollbacks/rollback_f4_m3_rpcs_inventario_y_vista_margenes.sql
-- ======================================================================================

BEGIN;

-- --------------------------------------------------------------------------------------
-- 1. Helpers Privados de Estado de Stock y Recálculo en Cascada de Recetas
-- --------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION privado.calcular_estado_stock(
  p_stock_actual numeric,
  p_stock_minimo numeric
)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $function$
  SELECT CASE
    WHEN COALESCE(p_stock_actual, 0) <= 0 THEN 'agotado'
    WHEN COALESCE(p_stock_actual, 0) <= COALESCE(p_stock_minimo, 0) THEN 'bajo_minimo'
    ELSE 'disponible'
  END;
$function$;

REVOKE ALL ON FUNCTION privado.calcular_estado_stock(numeric, numeric) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION privado.recalcular_una_receta(p_receta_id bigint)
RETURNS numeric
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_receta public.recetas%ROWTYPE;
  v_costo_total numeric := 0;
  v_costo_unitario numeric(14,4) := 0;
BEGIN
  IF p_receta_id IS NULL THEN
    RETURN 0;
  END IF;

  SELECT * INTO v_receta
  FROM public.recetas r
  WHERE r.id = p_receta_id;

  IF NOT FOUND THEN
    RETURN 0;
  END IF;

  SELECT COALESCE(SUM(
    CASE
      WHEN ir.insumo_id IS NOT NULL THEN
        (
          ir.cantidad_neta
          / NULLIF(1.0 - (LEAST(99.99, GREATEST(0, COALESCE(ir.merma_aplicada_pct, i.merma_estandar_pct, 0))) / 100.0), 0)
        ) * i.costo_promedio_ponderado
      WHEN ir.subproducto_componente_id IS NOT NULL THEN
        (
          ir.cantidad_neta
          / NULLIF(1.0 - (LEAST(99.99, GREATEST(0, COALESCE(ir.merma_aplicada_pct, 0))) / 100.0), 0)
        ) * sp.costo_unitario
      ELSE 0
    END
  ), 0)
  INTO v_costo_total
  FROM public.items_receta ir
  LEFT JOIN public.insumos i ON i.id = ir.insumo_id
  LEFT JOIN public.subproductos sp ON sp.id = ir.subproducto_componente_id
  WHERE ir.receta_id = v_receta.id;

  v_costo_unitario := ROUND(COALESCE(v_costo_total, 0) / NULLIF(v_receta.cantidad_rendimiento, 0), 4);
  v_costo_unitario := COALESCE(v_costo_unitario, 0);

  UPDATE public.recetas
  SET costo_calculado = v_costo_unitario
  WHERE id = v_receta.id;

  IF v_receta.subproducto_id IS NOT NULL THEN
    UPDATE public.subproductos
    SET costo_unitario = v_costo_unitario
    WHERE id = v_receta.subproducto_id;
  ELSIF v_receta.producto_id IS NOT NULL AND v_receta.activo THEN
    UPDATE public.productos
    SET costo = ROUND(v_costo_unitario, 2)
    WHERE id = v_receta.producto_id;
  ELSIF v_receta.variante_id IS NOT NULL AND v_receta.activo THEN
    UPDATE public.producto_variantes
    SET costo = ROUND(v_costo_unitario, 2)
    WHERE id = v_receta.variante_id;
  ELSIF v_receta.modificador_id IS NOT NULL AND v_receta.activo THEN
    UPDATE public.modificadores
    SET costo = ROUND(v_costo_unitario, 2)
    WHERE id = v_receta.modificador_id;
  END IF;

  RETURN v_costo_unitario;
END;
$function$;

REVOKE ALL ON FUNCTION privado.recalcular_una_receta(bigint) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION privado.recalcular_costos_recetas_por_insumos(
  p_insumo_ids bigint[] DEFAULT NULL
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_receta_id bigint;
  v_subprod_ids bigint[] := ARRAY[]::bigint[];
  v_count integer := 0;
BEGIN
  -- 1. Primero recalcular subproductos impactados
  FOR v_receta_id IN
    SELECT DISTINCT r.id
    FROM public.recetas r
    WHERE r.subproducto_id IS NOT NULL
      AND (
        p_insumo_ids IS NULL
        OR EXISTS (
          SELECT 1
          FROM public.items_receta ir
          WHERE ir.receta_id = r.id
            AND ir.insumo_id = ANY(p_insumo_ids)
        )
      )
    ORDER BY r.id ASC
  LOOP
    PERFORM privado.recalcular_una_receta(v_receta_id);
    v_count := v_count + 1;
  END LOOP;

  SELECT COALESCE(pg_catalog.array_agg(DISTINCT r.subproducto_id), ARRAY[]::bigint[])
  INTO v_subprod_ids
  FROM public.recetas r
  WHERE r.subproducto_id IS NOT NULL
    AND (
      p_insumo_ids IS NULL
      OR EXISTS (
        SELECT 1
        FROM public.items_receta ir
        WHERE ir.receta_id = r.id
          AND ir.insumo_id = ANY(p_insumo_ids)
      )
    );

  -- 2. Luego recalcular recetas de productos, variantes y modificadores
  FOR v_receta_id IN
    SELECT DISTINCT r.id
    FROM public.recetas r
    WHERE r.subproducto_id IS NULL
      AND (
        p_insumo_ids IS NULL
        OR EXISTS (
          SELECT 1
          FROM public.items_receta ir
          WHERE ir.receta_id = r.id
            AND (
              ir.insumo_id = ANY(p_insumo_ids)
              OR ir.subproducto_componente_id = ANY(v_subprod_ids)
            )
        )
      )
    ORDER BY r.id ASC
  LOOP
    PERFORM privado.recalcular_una_receta(v_receta_id);
    v_count := v_count + 1;
  END LOOP;

  RETURN v_count;
END;
$function$;

REVOKE ALL ON FUNCTION privado.recalcular_costos_recetas_por_insumos(bigint[]) FROM PUBLIC, anon, authenticated;

-- --------------------------------------------------------------------------------------
-- 2. Triggers de Recálculo de Recetas y Snapshot de Costo en Órdenes
-- --------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION privado.trg_recalcular_receta_costo()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_receta_id bigint;
  v_receta public.recetas%ROWTYPE;
BEGIN
  IF pg_catalog.pg_trigger_depth() > 1 THEN
    RETURN NULL;
  END IF;

  IF TG_TABLE_NAME = 'items_receta' THEN
    v_receta_id := COALESCE(NEW.receta_id, OLD.receta_id);
  ELSE
    v_receta_id := NEW.id;
  END IF;

  IF v_receta_id IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT * INTO v_receta FROM public.recetas WHERE id = v_receta_id;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  IF v_receta.activo THEN
    IF v_receta.producto_id IS NOT NULL THEN
      UPDATE public.productos
      SET controla_inventario = true
      WHERE id = v_receta.producto_id
        AND controla_inventario = false;
    ELSIF v_receta.variante_id IS NOT NULL THEN
      UPDATE public.productos p
      SET controla_inventario = true
      FROM public.producto_variantes pv
      WHERE pv.id = v_receta.variante_id
        AND p.id = pv.producto_id
        AND p.controla_inventario = false;
    END IF;
  END IF;

  IF v_receta.subproducto_id IS NOT NULL THEN
    PERFORM privado.recalcular_costos_recetas_por_insumos(NULL);
  ELSE
    PERFORM privado.recalcular_una_receta(v_receta_id);
  END IF;

  RETURN NULL;
END;
$function$;

REVOKE ALL ON FUNCTION privado.trg_recalcular_receta_costo() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_items_receta_recalcular ON public.items_receta;
CREATE TRIGGER trg_items_receta_recalcular
  AFTER INSERT OR UPDATE OR DELETE ON public.items_receta
  FOR EACH ROW
  EXECUTE FUNCTION privado.trg_recalcular_receta_costo();

DROP TRIGGER IF EXISTS trg_recetas_recalcular ON public.recetas;
CREATE TRIGGER trg_recetas_recalcular
  AFTER INSERT OR UPDATE OF cantidad_rendimiento, activo ON public.recetas
  FOR EACH ROW
  EXECUTE FUNCTION privado.trg_recalcular_receta_costo();

CREATE OR REPLACE FUNCTION privado.poblar_costo_unitario_order_item()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_costo numeric(12,4) := 0;
BEGIN
  IF COALESCE(NEW.costo_unitario, 0) > 0 THEN
    RETURN NEW;
  END IF;

  IF NEW.variante_id IS NOT NULL THEN
    SELECT COALESCE(pv.costo, p.costo, 0)::numeric(12,4)
    INTO v_costo
    FROM public.producto_variantes pv
    JOIN public.productos p ON p.id = pv.producto_id
    WHERE pv.id = NEW.variante_id;
  ELSIF NEW.producto_id IS NOT NULL THEN
    SELECT COALESCE(p.costo, 0)::numeric(12,4)
    INTO v_costo
    FROM public.productos p
    WHERE p.id = NEW.producto_id;
  END IF;

  NEW.costo_unitario := COALESCE(v_costo, 0);
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION privado.poblar_costo_unitario_order_item() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_order_items_snapshot_costo ON public.order_items;
CREATE TRIGGER trg_order_items_snapshot_costo
  BEFORE INSERT ON public.order_items
  FOR EACH ROW
  EXECUTE FUNCTION privado.poblar_costo_unitario_order_item();

CREATE OR REPLACE FUNCTION privado.poblar_costo_unitario_order_item_mod()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_costo numeric(12,4) := 0;
BEGIN
  IF COALESCE(NEW.costo_unitario, 0) > 0 OR NEW.modificador_id IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT COALESCE(m.costo, 0)::numeric(12,4)
  INTO v_costo
  FROM public.modificadores m
  WHERE m.id = NEW.modificador_id;

  NEW.costo_unitario := COALESCE(v_costo, 0);
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION privado.poblar_costo_unitario_order_item_mod() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_order_item_mod_snapshot_costo ON public.order_item_modificadores;
CREATE TRIGGER trg_order_item_mod_snapshot_costo
  BEFORE INSERT ON public.order_item_modificadores
  FOR EACH ROW
  EXECUTE FUNCTION privado.poblar_costo_unitario_order_item_mod();

-- --------------------------------------------------------------------------------------
-- 3. Sincronización Atómica, Idempotente y Anti-Deadlock de Inventario por Orden
-- --------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION privado.sincronizar_inventario_orden_interno(p_order_id bigint)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_order public.orders%ROWTYPE;
  v_actor uuid := privado.resolver_actor_usuario_id();
  v_delta_rec record;
  v_insumo public.insumos%ROWTYPE;
  v_nuevo_stock numeric(14,4);
  v_nuevo_estado text;
  v_tipo_mov text;
  v_qty_mov numeric(14,4);
  v_seq bigint;
  v_mov_count integer := 0;
BEGIN
  IF p_order_id IS NULL THEN
    RETURN jsonb_build_object('status', 'skipped', 'movimientos_aplicados', 0);
  END IF;

  SELECT * INTO v_order
  FROM public.orders o
  WHERE o.id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'not_found', 'movimientos_aplicados', 0);
  END IF;

  -- Orden estricto insumo_id ASC FOR UPDATE sobre deltas != 0
  FOR v_delta_rec IN
    WITH active_items AS (
      SELECT
        oi.id AS order_item_id,
        oi.producto_id,
        oi.variante_id,
        oi.cantidad::numeric AS item_qty
      FROM public.order_items oi
      JOIN public.productos p ON p.id = oi.producto_id
      WHERE oi.order_id = p_order_id
        AND v_order.estado_pedido <> 'cancelado'
        AND COALESCE(oi.estado, 'activo') = 'activo'
        AND oi.cantidad > 0
        AND p.controla_inventario = true
    ),
    item_recipes AS (
      SELECT
        ai.order_item_id,
        ai.item_qty,
        r_chosen.id AS receta_id,
        r_chosen.cantidad_rendimiento
      FROM active_items ai
      JOIN LATERAL (
        SELECT r.id, r.cantidad_rendimiento
        FROM public.recetas r
        WHERE r.activo = true
          AND (
            (ai.variante_id IS NOT NULL AND r.variante_id = ai.variante_id)
            OR (ai.producto_id IS NOT NULL AND r.producto_id = ai.producto_id)
          )
        ORDER BY (r.variante_id IS NOT NULL) DESC, r.id ASC
        LIMIT 1
      ) r_chosen ON true
    ),
    mod_recipes AS (
      SELECT
        oi.id AS order_item_id,
        (oi.cantidad * oim.cantidad)::numeric AS item_qty,
        r.id AS receta_id,
        r.cantidad_rendimiento
      FROM public.order_item_modificadores oim
      JOIN public.order_items oi ON oi.id = oim.order_item_id
      JOIN public.recetas r ON r.modificador_id = oim.modificador_id AND r.activo = true
      WHERE oi.order_id = p_order_id
        AND v_order.estado_pedido <> 'cancelado'
        AND COALESCE(oi.estado, 'activo') = 'activo'
        AND oi.cantidad > 0
        AND oim.cantidad > 0
    ),
    all_recipes AS (
      SELECT item_qty, receta_id, cantidad_rendimiento FROM item_recipes
      UNION ALL
      SELECT item_qty, receta_id, cantidad_rendimiento FROM mod_recipes
    ),
    exploded_insumos AS (
      -- Insumos directos
      SELECT
        ir.insumo_id,
        (ar.item_qty / NULLIF(ar.cantidad_rendimiento, 0))
        * (
          ir.cantidad_neta
          / NULLIF(1.0 - (LEAST(99.99, GREATEST(0, COALESCE(ir.merma_aplicada_pct, i.merma_estandar_pct, 0))) / 100.0), 0)
        ) AS qty_req
      FROM all_recipes ar
      JOIN public.items_receta ir ON ir.receta_id = ar.receta_id
      JOIN public.insumos i ON i.id = ir.insumo_id
      WHERE ir.insumo_id IS NOT NULL

      UNION ALL

      -- Insumos vía subproducto componente (1 nivel)
      SELECT
        sir.insumo_id,
        (ar.item_qty / NULLIF(ar.cantidad_rendimiento, 0))
        * (
          (
            ir.cantidad_neta
            / NULLIF(1.0 - (LEAST(99.99, GREATEST(0, COALESCE(ir.merma_aplicada_pct, 0))) / 100.0), 0)
          )
          / NULLIF(sr.cantidad_rendimiento, 0)
        )
        * (
          sir.cantidad_neta
          / NULLIF(1.0 - (LEAST(99.99, GREATEST(0, COALESCE(sir.merma_aplicada_pct, si.merma_estandar_pct, 0))) / 100.0), 0)
        ) AS qty_req
      FROM all_recipes ar
      JOIN public.items_receta ir ON ir.receta_id = ar.receta_id
      JOIN public.recetas sr ON sr.subproducto_id = ir.subproducto_componente_id AND sr.activo = true
      JOIN public.items_receta sir ON sir.receta_id = sr.id
      JOIN public.insumos si ON si.id = sir.insumo_id
      WHERE ir.subproducto_componente_id IS NOT NULL
        AND sir.insumo_id IS NOT NULL
    ),
    required_by_insumo AS (
      SELECT
        insumo_id,
        ROUND(SUM(qty_req), 4) AS required_qty
      FROM exploded_insumos
      GROUP BY insumo_id
    ),
    already_deducted AS (
      SELECT
        m.insumo_id,
        ROUND(COALESCE(-SUM(m.cantidad), 0), 4) AS deducted_qty
      FROM public.movimientos_inventario m
      WHERE m.referencia_tabla = 'orders'
        AND m.referencia_id = p_order_id
        AND m.insumo_id IS NOT NULL
        AND m.tipo_movimiento IN ('salida_venta', 'reversa_cancelacion')
      GROUP BY m.insumo_id
    ),
    all_keys AS (
      SELECT insumo_id FROM required_by_insumo
      UNION
      SELECT insumo_id FROM already_deducted
    ),
    deltas AS (
      SELECT
        k.insumo_id,
        ROUND(COALESCE(r.required_qty, 0) - COALESCE(d.deducted_qty, 0), 4) AS delta_por_descontar
      FROM all_keys k
      LEFT JOIN required_by_insumo r ON r.insumo_id = k.insumo_id
      LEFT JOIN already_deducted d ON d.insumo_id = k.insumo_id
    )
    SELECT insumo_id, delta_por_descontar
    FROM deltas
    WHERE delta_por_descontar <> 0
    ORDER BY insumo_id ASC
  LOOP
    SELECT * INTO v_insumo
    FROM public.insumos i
    WHERE i.id = v_delta_rec.insumo_id
    FOR UPDATE;

    IF NOT FOUND THEN
      CONTINUE;
    END IF;

    IF v_delta_rec.delta_por_descontar > 0 THEN
      v_tipo_mov := 'salida_venta';
      v_qty_mov := -v_delta_rec.delta_por_descontar;
      v_nuevo_stock := v_insumo.stock_actual - v_delta_rec.delta_por_descontar;
    ELSE
      v_tipo_mov := 'reversa_cancelacion';
      v_qty_mov := ABS(v_delta_rec.delta_por_descontar);
      v_nuevo_stock := v_insumo.stock_actual + v_qty_mov;
    END IF;

    v_nuevo_estado := privado.calcular_estado_stock(v_nuevo_stock, v_insumo.stock_minimo);

    UPDATE public.insumos
    SET
      stock_actual = v_nuevo_stock,
      estado_stock = v_nuevo_estado
    WHERE id = v_insumo.id;

    SELECT COUNT(*)::bigint + 1
    INTO v_seq
    FROM public.movimientos_inventario m
    WHERE m.referencia_tabla = 'orders'
      AND m.referencia_id = p_order_id
      AND m.insumo_id = v_insumo.id;

    INSERT INTO public.movimientos_inventario (
      sucursal_id,
      insumo_id,
      tipo_movimiento,
      cantidad,
      stock_anterior,
      stock_posterior,
      costo_unitario,
      referencia_tabla,
      referencia_id,
      idempotency_key,
      motivo,
      actor_usuario_id
    )
    VALUES (
      v_order.sucursal_id,
      v_insumo.id,
      v_tipo_mov,
      v_qty_mov,
      v_insumo.stock_actual,
      v_nuevo_stock,
      v_insumo.costo_promedio_ponderado,
      'orders',
      p_order_id,
      format('order:%s:insumo:%s:seq:%s:%s', p_order_id, v_insumo.id, v_seq, v_tipo_mov),
      CASE
        WHEN v_tipo_mov = 'salida_venta' THEN format('Consumo por orden #%s', COALESCE(v_order.numero_orden, p_order_id))
        ELSE format('Reversa de inventario orden #%s', COALESCE(v_order.numero_orden, p_order_id))
      END,
      v_actor
    );

    v_mov_count := v_mov_count + 1;
  END LOOP;

  RETURN jsonb_build_object(
    'status', 'success',
    'order_id', p_order_id,
    'movimientos_aplicados', v_mov_count,
    'idempotent', (v_mov_count = 0)
  );
END;
$function$;

REVOKE ALL ON FUNCTION privado.sincronizar_inventario_orden_interno(bigint) FROM PUBLIC, anon, authenticated;

-- Hook automático sobre encolar_tickets_ronda_v1 (orders_create_v1, accept_order_request, agregar_items_orden_v1)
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

  -- Sincronizar descuento automático de inventario para la ronda recién confirmada
  PERFORM privado.sincronizar_inventario_orden_interno(v_order.id);

  RETURN v_inserted_count;
END;
$function$;

REVOKE ALL ON FUNCTION privado.encolar_tickets_ronda_v1(bigint, integer, boolean) FROM PUBLIC, anon, authenticated;

-- Triggers para cambios posteriores (ajustar_cantidad_item_orden_v1, cancelar_orden_v1, cancelar_orden_auditada_v1)
CREATE OR REPLACE FUNCTION privado.trg_f4_sync_inventario_order_items()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  IF NEW.order_id IS NOT NULL THEN
    PERFORM privado.sincronizar_inventario_orden_interno(NEW.order_id);
  END IF;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION privado.trg_f4_sync_inventario_order_items() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_f4_order_items_sync_inventario ON public.order_items;
CREATE TRIGGER trg_f4_order_items_sync_inventario
  AFTER UPDATE OF cantidad, estado ON public.order_items
  FOR EACH ROW
  EXECUTE FUNCTION privado.trg_f4_sync_inventario_order_items();

CREATE OR REPLACE FUNCTION privado.trg_f4_reversar_inventario_cancelacion()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  PERFORM privado.sincronizar_inventario_orden_interno(NEW.id);
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION privado.trg_f4_reversar_inventario_cancelacion() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_f4_orders_reversar_inventario ON public.orders;
CREATE TRIGGER trg_f4_orders_reversar_inventario
  AFTER UPDATE OF estado_pedido ON public.orders
  FOR EACH ROW
  WHEN (OLD.estado_pedido IS DISTINCT FROM 'cancelado' AND NEW.estado_pedido = 'cancelado')
  EXECUTE FUNCTION privado.trg_f4_reversar_inventario_cancelacion();

-- --------------------------------------------------------------------------------------
-- 4. RPCs Públicas de Inventario, Compras, Recetas, Merma y Conteo Físico
-- --------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.confirmar_compra_insumos_v1(p_compra_id bigint)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_rol text;
  v_compra public.compras_insumos%ROWTYPE;
  v_item_rec record;
  v_insumo public.insumos%ROWTYPE;
  v_base_qty numeric;
  v_base_val numeric;
  v_nuevo_cpp numeric(14,4);
  v_nuevo_stock numeric(14,4);
  v_nuevo_estado text;
  v_insumo_ids bigint[] := ARRAY[]::bigint[];
  v_subtotal numeric(14,2) := 0;
  v_recetas_recalculadas integer := 0;
BEGIN
  IF v_uid IS NULL OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente'])) THEN
    RAISE EXCEPTION 'Permisos de administrador o gerente requeridos para confirmar compras.'
      USING ERRCODE = '42501';
  END IF;

  SELECT p.rol INTO v_rol FROM public.perfiles p WHERE p.usuario_id = v_uid;

  SELECT * INTO v_compra
  FROM public.compras_insumos c
  WHERE c.id = p_compra_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'not_found', 'error_code', 'PURCHASE_NOT_FOUND', 'message', 'Compra no encontrada.');
  END IF;

  IF v_compra.estado <> 'borrador' THEN
    RETURN jsonb_build_object('status', 'invalid_state', 'error_code', 'PURCHASE_NOT_DRAFT', 'message', 'La compra ya fue confirmada o anulada.');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.items_compra_insumo ici WHERE ici.compra_id = p_compra_id) THEN
    RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'EMPTY_PURCHASE', 'message', 'La compra debe tener al menos un insumo.');
  END IF;

  -- Orden estricto insumo_id ASC FOR UPDATE (anti-deadlock)
  FOR v_item_rec IN
    SELECT
      ici.insumo_id,
      SUM(ici.cantidad)::numeric(14,4) AS total_cantidad,
      ROUND(SUM(ici.cantidad * ici.costo_unitario) / NULLIF(SUM(ici.cantidad), 0), 4)::numeric(14,4) AS costo_promedio_linea,
      MAX(ici.costo_unitario)::numeric(14,4) AS ultimo_costo_linea,
      SUM(ici.total_linea)::numeric(14,2) AS suma_importe
    FROM public.items_compra_insumo ici
    WHERE ici.compra_id = p_compra_id
    GROUP BY ici.insumo_id
    ORDER BY ici.insumo_id ASC
  LOOP
    SELECT * INTO v_insumo
    FROM public.insumos i
    WHERE i.id = v_item_rec.insumo_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Insumo % no encontrado.', v_item_rec.insumo_id;
    END IF;

    v_base_qty := GREATEST(v_insumo.stock_actual, 0);
    v_base_val := v_base_qty * v_insumo.costo_promedio_ponderado;
    v_nuevo_cpp := ROUND(
      (v_base_val + (v_item_rec.total_cantidad * v_item_rec.costo_promedio_linea))
      / NULLIF(v_base_qty + v_item_rec.total_cantidad, 0),
      4
    );
    v_nuevo_cpp := COALESCE(v_nuevo_cpp, v_item_rec.costo_promedio_linea);
    v_nuevo_stock := v_insumo.stock_actual + v_item_rec.total_cantidad;
    v_nuevo_estado := privado.calcular_estado_stock(v_nuevo_stock, v_insumo.stock_minimo);

    UPDATE public.insumos
    SET
      stock_actual = v_nuevo_stock,
      costo_promedio_ponderado = v_nuevo_cpp,
      ultimo_costo_compra = v_item_rec.ultimo_costo_linea,
      estado_stock = v_nuevo_estado
    WHERE id = v_insumo.id;

    INSERT INTO public.movimientos_inventario (
      sucursal_id,
      insumo_id,
      tipo_movimiento,
      cantidad,
      stock_anterior,
      stock_posterior,
      costo_unitario,
      referencia_tabla,
      referencia_id,
      idempotency_key,
      motivo,
      actor_usuario_id
    )
    VALUES (
      v_compra.sucursal_id,
      v_insumo.id,
      'entrada_compra',
      v_item_rec.total_cantidad,
      v_insumo.stock_actual,
      v_nuevo_stock,
      v_item_rec.costo_promedio_linea,
      'compras_insumos',
      p_compra_id,
      format('compra:%s:insumo:%s', p_compra_id, v_insumo.id),
      COALESCE('Compra #' || p_compra_id || COALESCE(' · Fac ' || v_compra.folio_factura, ''), 'Entrada por compra'),
      v_uid
    );

    v_insumo_ids := pg_catalog.array_append(v_insumo_ids, v_insumo.id);
    v_subtotal := v_subtotal + COALESCE(v_item_rec.suma_importe, 0);
  END LOOP;

  UPDATE public.compras_insumos
  SET
    estado = 'confirmada',
    subtotal = v_subtotal,
    total = v_subtotal + COALESCE(v_compra.impuestos, 0),
    confirmado_por = v_uid,
    confirmado_en = now()
  WHERE id = p_compra_id;

  v_recetas_recalculadas := privado.recalcular_costos_recetas_por_insumos(v_insumo_ids);

  INSERT INTO public.registros_auditoria (
    tabla, registro_id, accion, actor_usuario_id, rol_actor, motivo, datos_anteriores, datos_nuevos
  )
  VALUES (
    'compras_insumos',
    p_compra_id::text,
    'UPDATE',
    v_uid,
    v_rol,
    'Confirmación de compra de insumos y recálculo CPP',
    jsonb_build_object('estado', v_compra.estado),
    jsonb_build_object(
      'estado', 'confirmada',
      'total', v_subtotal + COALESCE(v_compra.impuestos, 0),
      'recetas_recalculadas', v_recetas_recalculadas
    )
  );

  RETURN jsonb_build_object(
    'status', 'success',
    'compra_id', p_compra_id,
    'insumos_actualizados', pg_catalog.cardinality(v_insumo_ids),
    'recetas_recalculadas', v_recetas_recalculadas
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.confirmar_compra_insumos_v1(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.confirmar_compra_insumos_v1(bigint) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.descontar_inventario_orden_v1(p_order_id bigint)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  IF (SELECT auth.uid()) IS NULL
     OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente', 'cajero', 'mesero'])) THEN
    RAISE EXCEPTION 'Permisos de personal POS requeridos.' USING ERRCODE = '42501';
  END IF;

  RETURN privado.sincronizar_inventario_orden_interno(p_order_id);
END;
$function$;

REVOKE ALL ON FUNCTION public.descontar_inventario_orden_v1(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.descontar_inventario_orden_v1(bigint) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.reversar_inventario_cancelacion_v1(p_order_id bigint)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_estado text;
BEGIN
  IF (SELECT auth.uid()) IS NULL
     OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente', 'cajero', 'mesero'])) THEN
    RAISE EXCEPTION 'Permisos de personal POS requeridos.' USING ERRCODE = '42501';
  END IF;

  SELECT o.estado_pedido INTO v_estado
  FROM public.orders o
  WHERE o.id = p_order_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'not_found', 'message', 'Orden no encontrada.');
  END IF;

  IF v_estado <> 'cancelado' THEN
    RETURN jsonb_build_object('status', 'invalid_state', 'message', 'La orden debe estar cancelada para reversar su inventario.');
  END IF;

  RETURN privado.sincronizar_inventario_orden_interno(p_order_id);
END;
$function$;

REVOKE ALL ON FUNCTION public.reversar_inventario_cancelacion_v1(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reversar_inventario_cancelacion_v1(bigint) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.obtener_insumos_merma_v1()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  IF (SELECT auth.uid()) IS NULL
     OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente', 'cajero', 'mesero', 'cocinero'])) THEN
    RAISE EXCEPTION 'Acceso restringido a personal activo.' USING ERRCODE = '42501';
  END IF;

  RETURN jsonb_build_object(
    'status', 'success',
    'insumos', COALESCE(
      (
        SELECT jsonb_agg(
          jsonb_build_object(
            'id', i.id,
            'nombre', i.nombre,
            'unidad_medida', i.unidad_medida,
            'stock_actual', i.stock_actual,
            'stock_minimo', i.stock_minimo,
            'estado_stock', i.estado_stock,
            'merma_estandar_pct', i.merma_estandar_pct
          )
          ORDER BY i.nombre ASC
        )
        FROM public.insumos i
        WHERE i.activo = true
      ),
      '[]'::jsonb
    )
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.obtener_insumos_merma_v1() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.obtener_insumos_merma_v1() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.registrar_merma_cocina_v1(
  p_insumo_id bigint,
  p_cantidad numeric,
  p_motivo text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_rol text;
  v_motivo text := NULLIF(pg_catalog.btrim(COALESCE(p_motivo, '')), '');
  v_insumo public.insumos%ROWTYPE;
  v_nuevo_stock numeric(14,4);
  v_nuevo_estado text;
BEGIN
  IF v_uid IS NULL
     OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente', 'cajero', 'mesero', 'cocinero'])) THEN
    RAISE EXCEPTION 'Acceso denegado: personal activo requerido para registrar merma.'
      USING ERRCODE = '42501';
  END IF;

  IF p_cantidad IS NULL OR p_cantidad <= 0 THEN
    RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_QTY', 'message', 'La cantidad de merma debe ser mayor a cero.');
  END IF;

  IF v_motivo IS NULL OR pg_catalog.char_length(v_motivo) < 3 THEN
    RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'REASON_REQUIRED', 'message', 'El motivo de merma es obligatorio (mínimo 3 caracteres).');
  END IF;

  SELECT p.rol INTO v_rol FROM public.perfiles p WHERE p.usuario_id = v_uid;

  SELECT * INTO v_insumo
  FROM public.insumos i
  WHERE i.id = p_insumo_id
    AND i.activo = true
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'not_found', 'error_code', 'INSUMO_NOT_FOUND', 'message', 'Insumo no encontrado o inactivo.');
  END IF;

  v_nuevo_stock := v_insumo.stock_actual - p_cantidad;
  v_nuevo_estado := privado.calcular_estado_stock(v_nuevo_stock, v_insumo.stock_minimo);

  UPDATE public.insumos
  SET
    stock_actual = v_nuevo_stock,
    estado_stock = v_nuevo_estado
  WHERE id = v_insumo.id;

  INSERT INTO public.movimientos_inventario (
    sucursal_id,
    insumo_id,
    tipo_movimiento,
    cantidad,
    stock_anterior,
    stock_posterior,
    costo_unitario,
    referencia_tabla,
    motivo,
    actor_usuario_id
  )
  VALUES (
    v_insumo.sucursal_id,
    v_insumo.id,
    'merma_operativa',
    -p_cantidad,
    v_insumo.stock_actual,
    v_nuevo_stock,
    v_insumo.costo_promedio_ponderado,
    'insumos',
    v_motivo,
    v_uid
  );

  INSERT INTO public.registros_auditoria (
    tabla, registro_id, accion, actor_usuario_id, rol_actor, motivo, datos_anteriores, datos_nuevos
  )
  VALUES (
    'insumos',
    v_insumo.id::text,
    'UPDATE',
    v_uid,
    v_rol,
    v_motivo,
    jsonb_build_object('stock_actual', v_insumo.stock_actual),
    jsonb_build_object('stock_actual', v_nuevo_stock, 'tipo', 'merma_operativa')
  );

  RETURN jsonb_build_object(
    'status', 'success',
    'insumo_id', v_insumo.id,
    'nombre', v_insumo.nombre,
    'unidad_medida', v_insumo.unidad_medida,
    'stock_actual', v_nuevo_stock,
    'estado_stock', v_nuevo_estado
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.registrar_merma_cocina_v1(bigint, numeric, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.registrar_merma_cocina_v1(bigint, numeric, text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.cerrar_conteo_fisico_v1(p_conteo_id bigint)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_rol text;
  v_conteo public.conteos_fisicos%ROWTYPE;
  v_item public.items_conteo_fisico%ROWTYPE;
  v_insumo public.insumos%ROWTYPE;
  v_diff numeric(14,4);
  v_ajustes integer := 0;
BEGIN
  IF v_uid IS NULL OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente'])) THEN
    RAISE EXCEPTION 'Permisos de administrador o gerente requeridos para cerrar conteo físico.'
      USING ERRCODE = '42501';
  END IF;

  SELECT p.rol INTO v_rol FROM public.perfiles p WHERE p.usuario_id = v_uid;

  SELECT * INTO v_conteo
  FROM public.conteos_fisicos cf
  WHERE cf.id = p_conteo_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'not_found', 'error_code', 'COUNT_NOT_FOUND', 'message', 'Conteo físico no encontrado.');
  END IF;

  IF v_conteo.estado <> 'abierto' THEN
    RETURN jsonb_build_object('status', 'invalid_state', 'error_code', 'COUNT_NOT_OPEN', 'message', 'El conteo físico ya está cerrado o anulado.');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.items_conteo_fisico ic WHERE ic.conteo_id = p_conteo_id) THEN
    RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'EMPTY_COUNT', 'message', 'El conteo debe incluir al menos un insumo.');
  END IF;

  FOR v_item IN
    SELECT *
    FROM public.items_conteo_fisico ic
    WHERE ic.conteo_id = p_conteo_id
    ORDER BY ic.insumo_id ASC
  LOOP
    SELECT * INTO v_insumo
    FROM public.insumos i
    WHERE i.id = v_item.insumo_id
    FOR UPDATE;

    IF NOT FOUND THEN
      CONTINUE;
    END IF;

    UPDATE public.items_conteo_fisico
    SET
      cantidad_sistema = v_insumo.stock_actual,
      costo_unitario = v_insumo.costo_promedio_ponderado
    WHERE id = v_item.id;

    v_diff := v_item.cantidad_contada - v_insumo.stock_actual;

    IF v_diff <> 0 THEN
      UPDATE public.insumos
      SET
        stock_actual = v_item.cantidad_contada,
        estado_stock = privado.calcular_estado_stock(v_item.cantidad_contada, v_insumo.stock_minimo)
      WHERE id = v_insumo.id;

      INSERT INTO public.movimientos_inventario (
        sucursal_id,
        insumo_id,
        tipo_movimiento,
        cantidad,
        stock_anterior,
        stock_posterior,
        costo_unitario,
        referencia_tabla,
        referencia_id,
        idempotency_key,
        motivo,
        actor_usuario_id
      )
      VALUES (
        v_conteo.sucursal_id,
        v_insumo.id,
        'ajuste_conteo',
        v_diff,
        v_insumo.stock_actual,
        v_item.cantidad_contada,
        v_insumo.costo_promedio_ponderado,
        'conteos_fisicos',
        p_conteo_id,
        format('conteo:%s:insumo:%s', p_conteo_id, v_insumo.id),
        COALESCE(v_conteo.notas, 'Ajuste por conteo físico #' || p_conteo_id),
        v_uid
      );

      v_ajustes := v_ajustes + 1;
    END IF;
  END LOOP;

  UPDATE public.conteos_fisicos
  SET
    estado = 'cerrado',
    cerrado_por = v_uid,
    cerrado_en = now()
  WHERE id = p_conteo_id;

  INSERT INTO public.registros_auditoria (
    tabla, registro_id, accion, actor_usuario_id, rol_actor, motivo, datos_anteriores, datos_nuevos
  )
  VALUES (
    'conteos_fisicos',
    p_conteo_id::text,
    'UPDATE',
    v_uid,
    v_rol,
    'Cierre de conteo físico de inventario',
    jsonb_build_object('estado', v_conteo.estado),
    jsonb_build_object('estado', 'cerrado', 'ajustes_aplicados', v_ajustes)
  );

  RETURN jsonb_build_object(
    'status', 'success',
    'conteo_id', p_conteo_id,
    'ajustes_aplicados', v_ajustes
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.cerrar_conteo_fisico_v1(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cerrar_conteo_fisico_v1(bigint) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.guardar_receta_v1(
  p_payload jsonb,
  p_items jsonb DEFAULT '[]'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_producto_id bigint;
  v_variante_id bigint;
  v_modificador_id bigint;
  v_subproducto_id bigint;
  v_targets integer := 0;
  v_rendimiento numeric(14,4);
  v_notas text;
  v_activo boolean;
  v_receta_id bigint;
  v_item jsonb;
  v_insumo_id bigint;
  v_subcomp_id bigint;
  v_qty numeric(14,4);
  v_merma numeric(5,2);
  v_costo_final numeric(14,4);
BEGIN
  IF v_uid IS NULL OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente'])) THEN
    RAISE EXCEPTION 'Permisos de administrador o gerente requeridos para gestionar recetas.'
      USING ERRCODE = '42501';
  END IF;

  IF p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object' THEN
    RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_PAYLOAD', 'message', 'Payload inválido.');
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' THEN
    RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_ITEMS', 'message', 'Los ingredientes deben enviarse como arreglo.');
  END IF;

  v_producto_id := NULLIF(pg_catalog.btrim(COALESCE(p_payload ->> 'producto_id', '')), '')::bigint;
  v_variante_id := NULLIF(pg_catalog.btrim(COALESCE(p_payload ->> 'variante_id', '')), '')::bigint;
  v_modificador_id := NULLIF(pg_catalog.btrim(COALESCE(p_payload ->> 'modificador_id', '')), '')::bigint;
  v_subproducto_id := NULLIF(pg_catalog.btrim(COALESCE(p_payload ->> 'subproducto_id', '')), '')::bigint;

  v_targets := (v_producto_id IS NOT NULL)::int
    + (v_variante_id IS NOT NULL)::int
    + (v_modificador_id IS NOT NULL)::int
    + (v_subproducto_id IS NOT NULL)::int;

  IF v_targets <> 1 THEN
    RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_TARGET', 'message', 'La receta debe apuntar exactamente a un destino.');
  END IF;

  v_rendimiento := COALESCE(NULLIF(pg_catalog.btrim(COALESCE(p_payload ->> 'cantidad_rendimiento', '')), '')::numeric(14,4), 1);
  IF v_rendimiento <= 0 THEN
    RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_YIELD', 'message', 'El rendimiento debe ser mayor a cero.');
  END IF;

  v_notas := NULLIF(pg_catalog.btrim(COALESCE(p_payload ->> 'notas_preparacion', '')), '');
  v_activo := COALESCE((p_payload ->> 'activo')::boolean, true);

  SELECT r.id INTO v_receta_id
  FROM public.recetas r
  WHERE (v_producto_id IS NOT NULL AND r.producto_id = v_producto_id)
     OR (v_variante_id IS NOT NULL AND r.variante_id = v_variante_id)
     OR (v_modificador_id IS NOT NULL AND r.modificador_id = v_modificador_id)
     OR (v_subproducto_id IS NOT NULL AND r.subproducto_id = v_subproducto_id);

  IF v_receta_id IS NULL THEN
    INSERT INTO public.recetas (
      sucursal_id, producto_id, variante_id, modificador_id, subproducto_id,
      cantidad_rendimiento, notas_preparacion, activo
    )
    VALUES (
      1, v_producto_id, v_variante_id, v_modificador_id, v_subproducto_id,
      v_rendimiento, v_notas, v_activo
    )
    RETURNING id INTO v_receta_id;
  ELSE
    UPDATE public.recetas
    SET
      cantidad_rendimiento = v_rendimiento,
      notas_preparacion = v_notas,
      activo = v_activo
    WHERE id = v_receta_id;
  END IF;

  DELETE FROM public.items_receta WHERE receta_id = v_receta_id;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    v_insumo_id := NULLIF(pg_catalog.btrim(COALESCE(v_item ->> 'insumo_id', '')), '')::bigint;
    v_subcomp_id := NULLIF(pg_catalog.btrim(COALESCE(v_item ->> 'subproducto_componente_id', '')), '')::bigint;
    v_qty := (v_item ->> 'cantidad_neta')::numeric(14,4);
    v_merma := NULLIF(pg_catalog.btrim(COALESCE(v_item ->> 'merma_aplicada_pct', '')), '')::numeric(5,2);

    IF (v_insumo_id IS NOT NULL)::int + (v_subcomp_id IS NOT NULL)::int <> 1 OR v_qty IS NULL OR v_qty <= 0 THEN
      RAISE EXCEPTION 'Ingrediente inválido en receta.' USING ERRCODE = '22023';
    END IF;

    IF v_subproducto_id IS NOT NULL AND v_subcomp_id IS NOT NULL THEN
      RAISE EXCEPTION 'Un subproducto no puede contener otro subproducto.' USING ERRCODE = '22023';
    END IF;

    INSERT INTO public.items_receta (
      receta_id, insumo_id, subproducto_componente_id, cantidad_neta, merma_aplicada_pct
    )
    VALUES (
      v_receta_id, v_insumo_id, v_subcomp_id, v_qty, v_merma
    );
  END LOOP;

  IF v_subproducto_id IS NOT NULL THEN
    PERFORM privado.recalcular_costos_recetas_por_insumos(NULL);
    SELECT costo_calculado INTO v_costo_final FROM public.recetas WHERE id = v_receta_id;
  ELSE
    v_costo_final := privado.recalcular_una_receta(v_receta_id);
  END IF;

  RETURN jsonb_build_object(
    'status', 'success',
    'receta_id', v_receta_id,
    'costo_calculado', COALESCE(v_costo_final, 0)
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.guardar_receta_v1(jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.guardar_receta_v1(jsonb, jsonb) TO authenticated, service_role;

-- --------------------------------------------------------------------------------------
-- 5. Vista Segura de Márgenes Reales y RPC Consultable por Gerencia
-- --------------------------------------------------------------------------------------

CREATE OR REPLACE VIEW public.v_margenes_productos
WITH (security_invoker = true)
AS
WITH line_costs AS (
  SELECT
    o.sucursal_id,
    (o.fecha_creacion AT TIME ZONE 'America/Mexico_City')::date AS fecha_operativa,
    oi.producto_id,
    oi.variante_id,
    oi.nombre_producto,
    oi.cantidad,
    COALESCE(oi.total, oi.precio_unitario * oi.cantidad) AS line_revenue,
    (
      (COALESCE(oi.costo_unitario, 0) * oi.cantidad)
      + COALESCE(
        (
          SELECT SUM(COALESCE(oim.costo_unitario, 0) * oim.cantidad * oi.cantidad)
          FROM public.order_item_modificadores oim
          WHERE oim.order_item_id = oi.id
        ),
        0
      )
    ) AS line_cost
  FROM public.order_items oi
  JOIN public.orders o ON o.id = oi.order_id
  WHERE (SELECT privado.tiene_rol(ARRAY['admin', 'gerente']))
    AND o.estado_pedido <> 'cancelado'
    AND COALESCE(oi.estado, 'activo') = 'activo'
)
SELECT
  lc.sucursal_id,
  lc.fecha_operativa,
  lc.producto_id,
  lc.variante_id,
  lc.nombre_producto,
  SUM(lc.cantidad)::bigint AS unidades_vendidas,
  ROUND(SUM(lc.line_revenue), 2)::numeric(14,2) AS ingreso_neto,
  ROUND(SUM(lc.line_cost), 2)::numeric(14,2) AS costo_ventas,
  ROUND(SUM(lc.line_revenue - lc.line_cost), 2)::numeric(14,2) AS utilidad_bruta,
  CASE
    WHEN SUM(lc.line_revenue) > 0
      THEN ROUND(((SUM(lc.line_revenue - lc.line_cost)) / SUM(lc.line_revenue)) * 100.0, 2)::numeric(7,2)
    ELSE 0::numeric(7,2)
  END AS margen_bruto_pct
FROM line_costs lc
GROUP BY
  lc.sucursal_id,
  lc.fecha_operativa,
  lc.producto_id,
  lc.variante_id,
  lc.nombre_producto;

REVOKE ALL ON TABLE public.v_margenes_productos FROM PUBLIC, anon;
GRANT SELECT ON TABLE public.v_margenes_productos TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.obtener_margenes_productos_v1(
  p_fecha_inicio date DEFAULT NULL,
  p_fecha_fin date DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_start date := COALESCE(p_fecha_inicio, ((now() AT TIME ZONE 'America/Mexico_City')::date - 29));
  v_end date := COALESCE(p_fecha_fin, (now() AT TIME ZONE 'America/Mexico_City')::date);
  v_resumen jsonb;
  v_ranking jsonb;
BEGIN
  IF (SELECT auth.uid()) IS NULL
     OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente'])) THEN
    RAISE EXCEPTION 'Acceso restringido: solo admin y gerente pueden consultar costos y márgenes.'
      USING ERRCODE = '42501';
  END IF;

  SELECT jsonb_build_object(
    'fecha_inicio', v_start,
    'fecha_fin', v_end,
    'ingreso_neto', COALESCE(ROUND(SUM(v.ingreso_neto), 2), 0),
    'costo_ventas', COALESCE(ROUND(SUM(v.costo_ventas), 2), 0),
    'utilidad_bruta', COALESCE(ROUND(SUM(v.utilidad_bruta), 2), 0),
    'margen_bruto_pct', CASE
      WHEN COALESCE(SUM(v.ingreso_neto), 0) > 0
        THEN ROUND((SUM(v.utilidad_bruta) / SUM(v.ingreso_neto)) * 100.0, 2)
      ELSE 0
    END
  )
  INTO v_resumen
  FROM public.v_margenes_productos v
  WHERE v.fecha_operativa BETWEEN v_start AND v_end;

  SELECT COALESCE(
    (
      SELECT jsonb_agg(row_to_json(t))
      FROM (
        SELECT
          v.producto_id,
          v.variante_id,
          v.nombre_producto,
          SUM(v.unidades_vendidas)::bigint AS unidades_vendidas,
          ROUND(SUM(v.ingreso_neto), 2)::numeric(14,2) AS ingreso_neto,
          ROUND(SUM(v.costo_ventas), 2)::numeric(14,2) AS costo_ventas,
          ROUND(SUM(v.utilidad_bruta), 2)::numeric(14,2) AS utilidad_bruta,
          CASE
            WHEN SUM(v.ingreso_neto) > 0
              THEN ROUND((SUM(v.utilidad_bruta) / SUM(v.ingreso_neto)) * 100.0, 2)::numeric(7,2)
            ELSE 0::numeric(7,2)
          END AS margen_bruto_pct
        FROM public.v_margenes_productos v
        WHERE v.fecha_operativa BETWEEN v_start AND v_end
        GROUP BY v.producto_id, v.variante_id, v.nombre_producto
        ORDER BY SUM(v.utilidad_bruta) DESC, SUM(v.unidades_vendidas) DESC
      ) t
    ),
    '[]'::jsonb
  )
  INTO v_ranking;

  RETURN jsonb_build_object(
    'status', 'success',
    'resumen', v_resumen,
    'productos', v_ranking
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.obtener_margenes_productos_v1(date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.obtener_margenes_productos_v1(date, date) TO authenticated, service_role;

COMMIT;
