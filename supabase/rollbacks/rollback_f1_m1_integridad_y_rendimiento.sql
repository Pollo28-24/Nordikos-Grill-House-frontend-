-- ======================================================================================
-- ROLLBACK: supabase/rollbacks/rollback_f1_m1_integridad_y_rendimiento.sql
-- DESCRIPTION: Revierte la migración M1 (f1_m1_integridad_y_rendimiento):
--              1. Recrea public.operation_queue con su RLS, constraints e índice.
--              2. Restaura el índice único public.productos_nombre_categoria_unique.
--              3. Revierte la PK de public.producto_modificadores a índice único
--                 ux_producto_modificador y columnas nullable.
--              4. Elimina las 3 FKs nuevas en order_items y order_item_modificadores.
--              5. Elimina los 21 índices de cobertura creados en M1.
--              6. Nota: para restaurar los 43 producto_id huérfanos originales en
--                 producción (si fuera requerido), incluye el bloque opcional con los
--                 43 pares documentados en docs/db/f1_datos_afectados.md.
-- ======================================================================================

BEGIN;

-- 1. Eliminar las 3 FKs nuevas
ALTER TABLE public.order_item_modificadores
  DROP CONSTRAINT IF EXISTS order_item_modificadores_modificador_id_fkey;

ALTER TABLE public.order_items
  DROP CONSTRAINT IF EXISTS order_items_variante_id_fkey,
  DROP CONSTRAINT IF EXISTS order_items_producto_id_fkey;

-- 2. Eliminar los 21 índices de cobertura de FKs (18 de advisor 0001 + 3 de nuevas FKs)
DROP INDEX IF EXISTS public.idx_modificadores_categoria_id;
DROP INDEX IF EXISTS public.idx_order_item_modificadores_order_item_id;
DROP INDEX IF EXISTS public.idx_order_items_order_id;
DROP INDEX IF EXISTS public.idx_order_request_item_modificadores_modificador_id;
DROP INDEX IF EXISTS public.idx_order_request_item_modificadores_request_item_id;
DROP INDEX IF EXISTS public.idx_order_request_items_producto_id;
DROP INDEX IF EXISTS public.idx_order_request_items_request_id;
DROP INDEX IF EXISTS public.idx_order_request_items_variante_id;
DROP INDEX IF EXISTS public.idx_order_requests_cliente_id;
DROP INDEX IF EXISTS public.idx_order_requests_metodo_pago_id;
DROP INDEX IF EXISTS public.idx_order_requests_tipo_servicio_id;
DROP INDEX IF EXISTS public.idx_orders_cliente_id;
DROP INDEX IF EXISTS public.idx_orders_metodo_pago_id;
DROP INDEX IF EXISTS public.idx_orders_turno_id;
DROP INDEX IF EXISTS public.idx_producto_fotos_producto_id;
DROP INDEX IF EXISTS public.idx_producto_modificadores_modificador_id;
DROP INDEX IF EXISTS public.idx_productos_categoria_id;
DROP INDEX IF EXISTS public.idx_tickets_order_id;
DROP INDEX IF EXISTS public.idx_order_items_producto_id;
DROP INDEX IF EXISTS public.idx_order_items_variante_id;
DROP INDEX IF EXISTS public.idx_order_item_modificadores_modificador_id;

-- 3. Revertir PK compuesta en public.producto_modificadores a índice único ux_producto_modificador
ALTER TABLE public.producto_modificadores
  DROP CONSTRAINT IF EXISTS producto_modificadores_pkey;

ALTER TABLE public.producto_modificadores
  ALTER COLUMN producto_id DROP NOT NULL,
  ALTER COLUMN modificador_id DROP NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS ux_producto_modificador
  ON public.producto_modificadores USING btree (producto_id, modificador_id);

-- 4. Restaurar el índice único redundante en public.productos
CREATE UNIQUE INDEX IF NOT EXISTS productos_nombre_categoria_unique
  ON public.productos USING btree (nombre, categoria_id);

-- 5. Recrear public.operation_queue vacía con su estructura original
CREATE TABLE IF NOT EXISTS public.operation_queue (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  uuid text NOT NULL,
  type text NOT NULL,
  payload jsonb NOT NULL,
  status text NOT NULL DEFAULT 'pending'::text,
  retry_count integer NOT NULL DEFAULT 0,
  last_error text NULL,
  locked_at timestamp with time zone NULL,
  related_entity text NULL,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT operation_queue_pkey PRIMARY KEY (id),
  CONSTRAINT operation_queue_uuid_key UNIQUE (uuid),
  CONSTRAINT operation_queue_status_check CHECK (status = ANY (ARRAY['pending'::text, 'processing'::text, 'failed'::text, 'done'::text, 'cancelled'::text]))
);

CREATE INDEX IF NOT EXISTS idx_operation_queue_status_created_at
  ON public.operation_queue USING btree (status, created_at);

ALTER TABLE public.operation_queue ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS dev_all_operation_queue ON public.operation_queue;
CREATE POLICY dev_all_operation_queue
  ON public.operation_queue
  AS PERMISSIVE
  FOR ALL
  TO authenticated
  USING (true)
  WITH CHECK (true);

GRANT SELECT, INSERT, REFERENCES, DELETE, TRIGGER, TRUNCATE, UPDATE
  ON TABLE public.operation_queue TO anon, authenticated, service_role;

COMMIT;
