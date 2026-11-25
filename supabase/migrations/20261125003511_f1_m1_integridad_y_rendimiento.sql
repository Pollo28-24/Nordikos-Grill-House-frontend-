-- ======================================================================================
-- MIGRATION: 20261125003511_f1_m1_integridad_y_rendimiento.sql
-- DESCRIPTION: Fase 1 - Tramo 1.A (M1): Integridad referencial, limpieza y rendimiento
--              (QW-06, QW-07, QW-08, QW-10 parcial; advisors 0001 y 0004):
--              1. Sanea los 43 order_items con producto_id huérfano (SET producto_id = NULL)
--                 validando que el conteo sea exactamente 43 (IDs en docs/db/f1_datos_afectados.md).
--              2. Valida ausencia de NULLs y duplicados en public.producto_modificadores y
--                 promueve ux_producto_modificador a PRIMARY KEY (producto_id, modificador_id).
--              3. Elimina el índice único redundante public.productos_nombre_categoria_unique.
--              4. Agrega las 3 FKs faltantes con ON DELETE SET NULL en dos pasos
--                 (NOT VALID + VALIDATE CONSTRAINT) en order_items(producto_id, variante_id)
--                 y order_item_modificadores(modificador_id).
--              5. Crea los 18 índices de FKs de get_advisors (0001) + los 3 índices de las
--                 nuevas FKs (21 índices en total).
--              6. Elimina la tabla huérfana public.operation_queue tras verificar 0 filas.
-- ROLLBACK: Ver script completo en supabase/rollbacks/rollback_f1_m1_integridad_y_rendimiento.sql
-- ======================================================================================

BEGIN;

-- --------------------------------------------------------------------------------------
-- 1. SANEAMIENTO DE 43 order_items CON producto_id HUÉRFANO (QW-08)
-- --------------------------------------------------------------------------------------
DO $$
DECLARE
  v_total_order_items int;
  v_orphan_productos_updated int;
  v_orphan_variantes_count int;
  v_orphan_modificadores_count int;
BEGIN
  SELECT count(*) INTO v_total_order_items FROM public.order_items;

  UPDATE public.order_items oi
  SET producto_id = NULL
  WHERE oi.producto_id IS NOT NULL
    AND NOT EXISTS (
      SELECT 1 FROM public.productos p WHERE p.id = oi.producto_id
    );

  GET DIAGNOSTICS v_orphan_productos_updated = ROW_COUNT;

  -- En base poblada (producción o post-seed) deben ser exactamente 43; en shadow DB / db reset vacía (0 filas previas) es 0
  IF v_total_order_items > 0 AND v_orphan_productos_updated <> 43 THEN
    RAISE EXCEPTION 'M1 abortada: se esperaban exactamente 43 order_items con producto_id huérfano, pero se encontraron %.', v_orphan_productos_updated;
  END IF;

  SELECT count(*) INTO v_orphan_variantes_count
  FROM public.order_items oi
  WHERE oi.variante_id IS NOT NULL
    AND NOT EXISTS (
      SELECT 1 FROM public.producto_variantes pv WHERE pv.id = oi.variante_id
    );

  IF v_orphan_variantes_count <> 0 THEN
    RAISE EXCEPTION 'M1 abortada: se encontraron % order_items con variante_id huérfano (esperado 0).', v_orphan_variantes_count;
  END IF;

  SELECT count(*) INTO v_orphan_modificadores_count
  FROM public.order_item_modificadores oim
  WHERE oim.modificador_id IS NOT NULL
    AND NOT EXISTS (
      SELECT 1 FROM public.modificadores m WHERE m.id = oim.modificador_id
    );

  IF v_orphan_modificadores_count <> 0 THEN
    RAISE EXCEPTION 'M1 abortada: se encontraron % order_item_modificadores con modificador_id huérfano (esperado 0).', v_orphan_modificadores_count;
  END IF;
END $$;

-- --------------------------------------------------------------------------------------
-- 2. PRIMARY KEY COMPUESTA EN public.producto_modificadores Y LIMPIEZA DE ÍNDICE (QW-07)
-- --------------------------------------------------------------------------------------
DO $$
DECLARE
  v_null_count int;
  v_dup_count int;
BEGIN
  SELECT count(*) INTO v_null_count
  FROM public.producto_modificadores
  WHERE producto_id IS NULL OR modificador_id IS NULL;

  IF v_null_count <> 0 THEN
    RAISE EXCEPTION 'M1 abortada: public.producto_modificadores tiene % filas con producto_id o modificador_id NULL.', v_null_count;
  END IF;

  SELECT count(*) INTO v_dup_count
  FROM (
    SELECT producto_id, modificador_id
    FROM public.producto_modificadores
    GROUP BY producto_id, modificador_id
    HAVING count(*) > 1
  ) d;

  IF v_dup_count <> 0 THEN
    RAISE EXCEPTION 'M1 abortada: public.producto_modificadores tiene % pares (producto_id, modificador_id) duplicados.', v_dup_count;
  END IF;
END $$;

ALTER TABLE public.producto_modificadores
  ALTER COLUMN producto_id SET NOT NULL,
  ALTER COLUMN modificador_id SET NOT NULL;

ALTER TABLE public.producto_modificadores
  ADD CONSTRAINT producto_modificadores_pkey PRIMARY KEY USING INDEX ux_producto_modificador;

-- Eliminar índice único redundante en public.productos (cubierto por ux_productos_nombre_categoria)
DROP INDEX IF EXISTS public.productos_nombre_categoria_unique;

-- --------------------------------------------------------------------------------------
-- 3. ADICIÓN DE LAS 3 FKs FALTANTES (NOT VALID + VALIDATE CONSTRAINT) (QW-08)
-- --------------------------------------------------------------------------------------
ALTER TABLE public.order_items
  ADD CONSTRAINT order_items_producto_id_fkey
  FOREIGN KEY (producto_id) REFERENCES public.productos(id)
  ON DELETE SET NULL NOT VALID;

ALTER TABLE public.order_items
  VALIDATE CONSTRAINT order_items_producto_id_fkey;

ALTER TABLE public.order_items
  ADD CONSTRAINT order_items_variante_id_fkey
  FOREIGN KEY (variante_id) REFERENCES public.producto_variantes(id)
  ON DELETE SET NULL NOT VALID;

ALTER TABLE public.order_items
  VALIDATE CONSTRAINT order_items_variante_id_fkey;

ALTER TABLE public.order_item_modificadores
  ADD CONSTRAINT order_item_modificadores_modificador_id_fkey
  FOREIGN KEY (modificador_id) REFERENCES public.modificadores(id)
  ON DELETE SET NULL NOT VALID;

ALTER TABLE public.order_item_modificadores
  VALIDATE CONSTRAINT order_item_modificadores_modificador_id_fkey;

-- --------------------------------------------------------------------------------------
-- 4. CREACIÓN DE LOS 18 ÍNDICES DE FKs (ADVISOR 0001) + 3 ÍNDICES DE FKs NUEVAS (QW-06)
-- --------------------------------------------------------------------------------------
-- 18 índices de FKs existentes reportados por get_advisors (0001_unindexed_foreign_keys)
CREATE INDEX IF NOT EXISTS idx_modificadores_categoria_id
  ON public.modificadores USING btree (categoria_id);

CREATE INDEX IF NOT EXISTS idx_order_item_modificadores_order_item_id
  ON public.order_item_modificadores USING btree (order_item_id);

CREATE INDEX IF NOT EXISTS idx_order_items_order_id
  ON public.order_items USING btree (order_id);

CREATE INDEX IF NOT EXISTS idx_order_request_item_modificadores_modificador_id
  ON public.order_request_item_modificadores USING btree (modificador_id);

CREATE INDEX IF NOT EXISTS idx_order_request_item_modificadores_request_item_id
  ON public.order_request_item_modificadores USING btree (request_item_id);

CREATE INDEX IF NOT EXISTS idx_order_request_items_producto_id
  ON public.order_request_items USING btree (producto_id);

CREATE INDEX IF NOT EXISTS idx_order_request_items_request_id
  ON public.order_request_items USING btree (request_id);

CREATE INDEX IF NOT EXISTS idx_order_request_items_variante_id
  ON public.order_request_items USING btree (variante_id);

CREATE INDEX IF NOT EXISTS idx_order_requests_cliente_id
  ON public.order_requests USING btree (cliente_id);

CREATE INDEX IF NOT EXISTS idx_order_requests_metodo_pago_id
  ON public.order_requests USING btree (metodo_pago_id);

CREATE INDEX IF NOT EXISTS idx_order_requests_tipo_servicio_id
  ON public.order_requests USING btree (tipo_servicio_id);

CREATE INDEX IF NOT EXISTS idx_orders_cliente_id
  ON public.orders USING btree (cliente_id);

CREATE INDEX IF NOT EXISTS idx_orders_metodo_pago_id
  ON public.orders USING btree (metodo_pago_id);

CREATE INDEX IF NOT EXISTS idx_orders_turno_id
  ON public.orders USING btree (turno_id);

CREATE INDEX IF NOT EXISTS idx_producto_fotos_producto_id
  ON public.producto_fotos USING btree (producto_id);

CREATE INDEX IF NOT EXISTS idx_producto_modificadores_modificador_id
  ON public.producto_modificadores USING btree (modificador_id);

CREATE INDEX IF NOT EXISTS idx_productos_categoria_id
  ON public.productos USING btree (categoria_id);

CREATE INDEX IF NOT EXISTS idx_tickets_order_id
  ON public.tickets USING btree (order_id);

-- 3 índices de cobertura para las 3 nuevas FKs
CREATE INDEX IF NOT EXISTS idx_order_items_producto_id
  ON public.order_items USING btree (producto_id);

CREATE INDEX IF NOT EXISTS idx_order_items_variante_id
  ON public.order_items USING btree (variante_id);

CREATE INDEX IF NOT EXISTS idx_order_item_modificadores_modificador_id
  ON public.order_item_modificadores USING btree (modificador_id);

-- --------------------------------------------------------------------------------------
-- 5. ELIMINACIÓN DE LA TABLA HUÉRFANA public.operation_queue (0 FILAS)
-- --------------------------------------------------------------------------------------
DO $$
DECLARE
  v_op_queue_count int;
BEGIN
  SELECT count(*) INTO v_op_queue_count FROM public.operation_queue;
  IF v_op_queue_count <> 0 THEN
    RAISE EXCEPTION 'M1 abortada: public.operation_queue no está vacía (% filas).', v_op_queue_count;
  END IF;
END $$;

DROP TABLE public.operation_queue;

COMMIT;
