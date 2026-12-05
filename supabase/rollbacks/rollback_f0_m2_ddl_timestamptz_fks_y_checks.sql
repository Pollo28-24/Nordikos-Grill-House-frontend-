-- ======================================================================================
-- ROLLBACK: supabase/rollbacks/rollback_f0_m2_ddl_timestamptz_fks_y_checks.sql
-- DESCRIPTION: Revierte los cambios DDL de F0-M2:
--              1. Elimina las restricciones CHECK añadidas en F0-M2.
--              2. Restaura las 7 Foreign Keys a NO ACTION por defecto.
--              3. Elimina uq_orders_fecha_operativa_numero, fecha_operativa, expira_en,
--                 trg_updated_at_clientes y clientes.updated_at.
--              4. Convierte las 16 columnas timestamptz de regreso a timestamp without time zone (UTC).
-- ======================================================================================

BEGIN;

-- 1. Eliminar CHECK constraints de F0-M2
ALTER TABLE public.productos DROP CONSTRAINT IF EXISTS chk_productos_montos_no_negativos;
ALTER TABLE public.producto_variantes DROP CONSTRAINT IF EXISTS chk_producto_variantes_montos_no_negativos;
ALTER TABLE public.modificadores DROP CONSTRAINT IF EXISTS chk_modificadores_montos_y_max;
ALTER TABLE public.modificador_categorias DROP CONSTRAINT IF EXISTS chk_modificador_categorias_rango_selecciones;
ALTER TABLE public.orders DROP CONSTRAINT IF EXISTS chk_orders_total_no_negativo;
ALTER TABLE public.order_items DROP CONSTRAINT IF EXISTS chk_order_items_valores_validos;
ALTER TABLE public.order_item_modificadores DROP CONSTRAINT IF EXISTS chk_order_item_modificadores_valores_validos;
ALTER TABLE public.order_requests DROP CONSTRAINT IF EXISTS chk_order_requests_total_no_negativo;
ALTER TABLE public.order_request_items DROP CONSTRAINT IF EXISTS chk_order_request_items_valores_validos;

-- 2. Restaurar las 7 FKs a NO ACTION implícito
ALTER TABLE public.productos
  DROP CONSTRAINT IF EXISTS productos_categoria_id_fkey,
  ADD CONSTRAINT productos_categoria_id_fkey FOREIGN KEY (categoria_id) REFERENCES public.categorias(id);

ALTER TABLE public.modificadores
  DROP CONSTRAINT IF EXISTS modificadores_categoria_id_fkey,
  ADD CONSTRAINT modificadores_categoria_id_fkey FOREIGN KEY (categoria_id) REFERENCES public.modificador_categorias(id);

ALTER TABLE public.orders
  DROP CONSTRAINT IF EXISTS orders_cliente_id_fkey,
  ADD CONSTRAINT orders_cliente_id_fkey FOREIGN KEY (cliente_id) REFERENCES public.clientes(id),
  DROP CONSTRAINT IF EXISTS orders_metodo_pago_id_fkey,
  ADD CONSTRAINT orders_metodo_pago_id_fkey FOREIGN KEY (metodo_pago_id) REFERENCES public.metodos_pago(id),
  DROP CONSTRAINT IF EXISTS orders_tipo_servicio_id_fkey,
  ADD CONSTRAINT orders_tipo_servicio_id_fkey FOREIGN KEY (tipo_servicio_id) REFERENCES public.tipos_servicio(id),
  DROP CONSTRAINT IF EXISTS orders_turno_id_fkey,
  ADD CONSTRAINT orders_turno_id_fkey FOREIGN KEY (turno_id) REFERENCES public.turnos(id);

ALTER TABLE public.tickets
  DROP CONSTRAINT IF EXISTS tickets_order_id_fkey,
  ADD CONSTRAINT tickets_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id);

-- 3. Eliminar columnas, trigger e índice único añadidos en F0-M2
DROP INDEX IF EXISTS public.uq_orders_fecha_operativa_numero;
ALTER TABLE public.orders DROP COLUMN IF EXISTS fecha_operativa;
ALTER TABLE public.order_requests DROP COLUMN IF EXISTS expira_en;
DROP TRIGGER IF EXISTS trg_updated_at_clientes ON public.clientes;
ALTER TABLE public.clientes DROP COLUMN IF EXISTS updated_at;

-- 4. Revertir las 16 columnas timestamptz -> timestamp without time zone en UTC
ALTER TABLE public.categorias
  ALTER COLUMN created_at TYPE timestamp without time zone USING created_at AT TIME ZONE 'UTC',
  ALTER COLUMN updated_at TYPE timestamp without time zone USING updated_at AT TIME ZONE 'UTC';

ALTER TABLE public.productos
  ALTER COLUMN created_at TYPE timestamp without time zone USING created_at AT TIME ZONE 'UTC',
  ALTER COLUMN updated_at TYPE timestamp without time zone USING updated_at AT TIME ZONE 'UTC';

ALTER TABLE public.producto_variantes
  ALTER COLUMN created_at TYPE timestamp without time zone USING created_at AT TIME ZONE 'UTC',
  ALTER COLUMN updated_at TYPE timestamp without time zone USING updated_at AT TIME ZONE 'UTC';

ALTER TABLE public.modificador_categorias
  ALTER COLUMN created_at TYPE timestamp without time zone USING created_at AT TIME ZONE 'UTC',
  ALTER COLUMN updated_at TYPE timestamp without time zone USING updated_at AT TIME ZONE 'UTC';

ALTER TABLE public.modificadores
  ALTER COLUMN created_at TYPE timestamp without time zone USING created_at AT TIME ZONE 'UTC',
  ALTER COLUMN updated_at TYPE timestamp without time zone USING updated_at AT TIME ZONE 'UTC';

ALTER TABLE public.producto_modificadores
  ALTER COLUMN created_at TYPE timestamp without time zone USING created_at AT TIME ZONE 'UTC',
  ALTER COLUMN updated_at TYPE timestamp without time zone USING updated_at AT TIME ZONE 'UTC';

ALTER TABLE public.clientes
  ALTER COLUMN created_at TYPE timestamp without time zone USING created_at AT TIME ZONE 'UTC';

ALTER TABLE public.metodos_pago
  ALTER COLUMN created_at TYPE timestamp without time zone USING created_at AT TIME ZONE 'UTC',
  ALTER COLUMN updated_at TYPE timestamp without time zone USING updated_at AT TIME ZONE 'UTC';

ALTER TABLE public.tickets
  ALTER COLUMN created_at TYPE timestamp without time zone USING created_at AT TIME ZONE 'UTC';

COMMIT;
