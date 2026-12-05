-- ======================================================================================
-- MIGRACIÓN: F0-M2 — Normalización DDL (timestamptz, fecha_operativa, FKs ON DELETE, CHECKs)
-- DESCRIPCIÓN:
--   1. Convierte las 16 columnas timestamp without time zone en las 9 tablas legacy a
--      timestamptz interpretando las marcas existentes en UTC (Server TimeZone = UTC).
--   2. Agrega updated_at + trigger en clientes, fecha_operativa generada en orders con
--      índice único uq_orders_fecha_operativa_numero y expira_en en order_requests.
--   3. Normaliza las 7 Foreign Keys sin política ON DELETE explícita (confdeltype = 'a').
--   4. Añade restricciones CHECK de dominio monetario, cantidades y modificadores.
-- ======================================================================================

BEGIN;

-- 1. Convertir las 16 columnas timestamp without time zone -> timestamptz
ALTER TABLE public.categorias
  ALTER COLUMN created_at TYPE timestamptz USING created_at AT TIME ZONE 'UTC',
  ALTER COLUMN updated_at TYPE timestamptz USING updated_at AT TIME ZONE 'UTC';

ALTER TABLE public.productos
  ALTER COLUMN created_at TYPE timestamptz USING created_at AT TIME ZONE 'UTC',
  ALTER COLUMN updated_at TYPE timestamptz USING updated_at AT TIME ZONE 'UTC';

ALTER TABLE public.producto_variantes
  ALTER COLUMN created_at TYPE timestamptz USING created_at AT TIME ZONE 'UTC',
  ALTER COLUMN updated_at TYPE timestamptz USING updated_at AT TIME ZONE 'UTC';

ALTER TABLE public.modificador_categorias
  ALTER COLUMN created_at TYPE timestamptz USING created_at AT TIME ZONE 'UTC',
  ALTER COLUMN updated_at TYPE timestamptz USING updated_at AT TIME ZONE 'UTC';

ALTER TABLE public.modificadores
  ALTER COLUMN created_at TYPE timestamptz USING created_at AT TIME ZONE 'UTC',
  ALTER COLUMN updated_at TYPE timestamptz USING updated_at AT TIME ZONE 'UTC';

ALTER TABLE public.producto_modificadores
  ALTER COLUMN created_at TYPE timestamptz USING created_at AT TIME ZONE 'UTC',
  ALTER COLUMN updated_at TYPE timestamptz USING updated_at AT TIME ZONE 'UTC';

ALTER TABLE public.clientes
  ALTER COLUMN created_at TYPE timestamptz USING created_at AT TIME ZONE 'UTC',
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

DROP TRIGGER IF EXISTS trg_updated_at_clientes ON public.clientes;
CREATE TRIGGER trg_updated_at_clientes
  BEFORE UPDATE ON public.clientes
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.metodos_pago
  ALTER COLUMN created_at TYPE timestamptz USING created_at AT TIME ZONE 'UTC',
  ALTER COLUMN updated_at TYPE timestamptz USING updated_at AT TIME ZONE 'UTC';

ALTER TABLE public.tickets
  ALTER COLUMN created_at TYPE timestamptz USING created_at AT TIME ZONE 'UTC';

-- 2. Agregar fecha_operativa en orders (zona America/Mexico_City) y expira_en en order_requests
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS fecha_operativa date
    GENERATED ALWAYS AS ((fecha_creacion AT TIME ZONE 'America/Mexico_City')::date) STORED;

CREATE UNIQUE INDEX IF NOT EXISTS uq_orders_fecha_operativa_numero
  ON public.orders (fecha_operativa, numero_orden)
  WHERE numero_orden IS NOT NULL;

ALTER TABLE public.order_requests
  ADD COLUMN IF NOT EXISTS expira_en timestamptz NOT NULL DEFAULT (now() + interval '2 hours');

-- 3. Normalizar las 7 Foreign Keys sin política ON DELETE explícita
ALTER TABLE public.productos
  DROP CONSTRAINT IF EXISTS productos_categoria_id_fkey,
  ADD CONSTRAINT productos_categoria_id_fkey
    FOREIGN KEY (categoria_id) REFERENCES public.categorias(id) ON DELETE RESTRICT;

ALTER TABLE public.modificadores
  DROP CONSTRAINT IF EXISTS modificadores_categoria_id_fkey,
  ADD CONSTRAINT modificadores_categoria_id_fkey
    FOREIGN KEY (categoria_id) REFERENCES public.modificador_categorias(id) ON DELETE RESTRICT;

ALTER TABLE public.orders
  DROP CONSTRAINT IF EXISTS orders_cliente_id_fkey,
  ADD CONSTRAINT orders_cliente_id_fkey
    FOREIGN KEY (cliente_id) REFERENCES public.clientes(id) ON DELETE SET NULL,
  DROP CONSTRAINT IF EXISTS orders_metodo_pago_id_fkey,
  ADD CONSTRAINT orders_metodo_pago_id_fkey
    FOREIGN KEY (metodo_pago_id) REFERENCES public.metodos_pago(id) ON DELETE RESTRICT,
  DROP CONSTRAINT IF EXISTS orders_tipo_servicio_id_fkey,
  ADD CONSTRAINT orders_tipo_servicio_id_fkey
    FOREIGN KEY (tipo_servicio_id) REFERENCES public.tipos_servicio(id) ON DELETE RESTRICT,
  DROP CONSTRAINT IF EXISTS orders_turno_id_fkey,
  ADD CONSTRAINT orders_turno_id_fkey
    FOREIGN KEY (turno_id) REFERENCES public.turnos(id) ON DELETE SET NULL;

ALTER TABLE public.tickets
  DROP CONSTRAINT IF EXISTS tickets_order_id_fkey,
  ADD CONSTRAINT tickets_order_id_fkey
    FOREIGN KEY (order_id) REFERENCES public.orders(id) ON DELETE CASCADE;

-- 4. Restricciones CHECK de dominio monetario y cantidades
ALTER TABLE public.productos
  DROP CONSTRAINT IF EXISTS chk_productos_montos_no_negativos,
  ADD CONSTRAINT chk_productos_montos_no_negativos
    CHECK (COALESCE(precio, 0) >= 0 AND COALESCE(descuento, 0) >= 0 AND COALESCE(costo, 0) >= 0);

ALTER TABLE public.producto_variantes
  DROP CONSTRAINT IF EXISTS chk_producto_variantes_montos_no_negativos,
  ADD CONSTRAINT chk_producto_variantes_montos_no_negativos
    CHECK (precio >= 0 AND COALESCE(descuento, 0) >= 0 AND COALESCE(costo, 0) >= 0);

ALTER TABLE public.modificadores
  DROP CONSTRAINT IF EXISTS chk_modificadores_montos_y_max,
  ADD CONSTRAINT chk_modificadores_montos_y_max
    CHECK (precio >= 0 AND COALESCE(descuento, 0) >= 0 AND COALESCE(costo, 0) >= 0 AND COALESCE(cantidad_maxima, 1) >= 1);

ALTER TABLE public.modificador_categorias
  DROP CONSTRAINT IF EXISTS chk_modificador_categorias_rango_selecciones,
  ADD CONSTRAINT chk_modificador_categorias_rango_selecciones
    CHECK (min_selections >= 0 AND max_selections >= 1 AND min_selections <= max_selections);

ALTER TABLE public.orders
  DROP CONSTRAINT IF EXISTS chk_orders_total_no_negativo,
  ADD CONSTRAINT chk_orders_total_no_negativo CHECK (total >= 0);

ALTER TABLE public.order_items
  DROP CONSTRAINT IF EXISTS chk_order_items_valores_validos,
  ADD CONSTRAINT chk_order_items_valores_validos
    CHECK (cantidad > 0 AND precio_unitario >= 0 AND total >= 0 AND COALESCE(estado, 'activo') IN ('activo', 'cancelado'));

ALTER TABLE public.order_item_modificadores
  DROP CONSTRAINT IF EXISTS chk_order_item_modificadores_valores_validos,
  ADD CONSTRAINT chk_order_item_modificadores_valores_validos
    CHECK (cantidad > 0 AND precio_unitario >= 0);

ALTER TABLE public.order_requests
  DROP CONSTRAINT IF EXISTS chk_order_requests_total_no_negativo,
  ADD CONSTRAINT chk_order_requests_total_no_negativo CHECK (total >= 0);

ALTER TABLE public.order_request_items
  DROP CONSTRAINT IF EXISTS chk_order_request_items_valores_validos,
  ADD CONSTRAINT chk_order_request_items_valores_validos
    CHECK (cantidad > 0 AND precio_unitario >= 0 AND total >= 0);

COMMIT;
