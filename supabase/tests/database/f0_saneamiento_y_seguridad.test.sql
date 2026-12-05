-- ======================================================================================
-- pgTAP TEST SUITE: Fase 0 — Saneamiento, Integridad, Seguridad Base y RPCs Atómicas
-- Archivo: supabase/tests/database/f0_saneamiento_y_seguridad.test.sql
-- Crecimiento incremental por migración (F0-M1 -> F0-M5).
-- ======================================================================================

BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET search_path TO public, extensions;

SELECT plan(11);

-- F0-M1.1: Cero cuentas desechables activas o con rol <> 'pendiente'
SELECT is(
  (
    SELECT count(*)::int
    FROM public.perfiles
    WHERE (activo = true OR rol <> 'pendiente')
      AND (
        lower(COALESCE(email, '')) LIKE '%@isfew.com'
        OR lower(COALESCE(email, '')) LIKE '%@exahut.com'
        OR lower(COALESCE(email, '')) LIKE '%@duoley.com'
      )
  ),
  0,
  'F0-M1: cero cuentas desechables activas o con privilegios'
);

-- F0-M1.2: Cero órdenes en estado contradictorio cancelado + pagado
SELECT is(
  (
    SELECT count(*)::int
    FROM public.orders
    WHERE estado_pedido = 'cancelado'
      AND estado_pago = 'pagado'
  ),
  0,
  'F0-M1: cero órdenes con estado_pedido=cancelado y estado_pago=pagado'
);

-- F0-M1.3: Cero órdenes con metodo_pago_id o tipo_servicio_id en NULL
SELECT is(
  (
    SELECT count(*)::int
    FROM public.orders
    WHERE metodo_pago_id IS NULL
       OR tipo_servicio_id IS NULL
  ),
  0,
  'F0-M1: cero órdenes sin metodo_pago_id o tipo_servicio_id'
);

-- F0-M1.4: Cero solicitudes web pending con más de 12 horas de antigüedad
SELECT is(
  (
    SELECT count(*)::int
    FROM public.order_requests
    WHERE estado = 'pending'
      AND created_at < (now() - interval '12 hours')
  ),
  0,
  'F0-M1: cero order_requests pending con antigüedad mayor a 12h'
);

-- F0-M1.5: Cero emails duplicados (case-insensitive / trimmed) en public.clientes
SELECT is(
  (
    SELECT count(*)::int
    FROM (
      SELECT lower(pg_catalog.btrim(email))
      FROM public.clientes
      WHERE email IS NOT NULL AND pg_catalog.btrim(email) <> ''
      GROUP BY 1
      HAVING count(*) > 1
    ) d
  ),
  0,
  'F0-M1: cero correos electrónicos duplicados en public.clientes'
);

-- F0-M2.6: Cero columnas timestamp without time zone remanentes en public
SELECT is(
  (
    SELECT count(*)::int
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND data_type = 'timestamp without time zone'
  ),
  0,
  'F0-M2: cero columnas timestamp without time zone en esquema public'
);

-- F0-M2.7: Cero Foreign Keys en public con regla implícita NO ACTION (confdeltype = 'a')
SELECT is(
  (
    SELECT count(*)::int
    FROM pg_constraint
    WHERE connamespace = 'public'::regnamespace
      AND contype = 'f'
      AND confdeltype = 'a'
  ),
  0,
  'F0-M2: todas las Foreign Keys de public tienen política ON DELETE explícita'
);

-- F0-M2.8: Columnas fecha_operativa y expira_en existen con el tipo esperado
SELECT ok(
  EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'orders' AND column_name = 'fecha_operativa' AND data_type = 'date'
  ) AND EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'order_requests' AND column_name = 'expira_en' AND data_type = 'timestamp with time zone'
  ),
  'F0-M2: existen orders.fecha_operativa (date) y order_requests.expira_en (timestamptz)'
);

-- F0-M2.9: uq_orders_fecha_operativa_numero impide dos órdenes con mismo numero_orden el mismo día operativo
SELECT throws_ok(
  $sql$
    INSERT INTO public.orders (fecha_creacion, numero_orden, total, propina, estado_pedido, estado_pago, metodo_pago_id, tipo_servicio_id)
    VALUES
      ('2026-12-04T15:00:00Z'::timestamptz, 7777, 100, 0, 'confirmado', 'pendiente', 4, 1),
      ('2026-12-04T18:00:00Z'::timestamptz, 7777, 100, 0, 'confirmado', 'pendiente', 4, 1);
  $sql$,
  '23505',
  NULL,
  'F0-M2: índice único impide duplicar numero_orden dentro de la misma fecha_operativa'
);

-- F0-M2.10: CHECK chk_order_items_valores_validos rechaza cantidad <= 0
SELECT throws_ok(
  $sql$
    INSERT INTO public.order_items (order_id, producto_id, nombre_producto, cantidad, precio_unitario, total, estado)
    VALUES (1, 101, 'Test Inválido', 0, 100, 0, 'activo');
  $sql$,
  '23514',
  NULL,
  'F0-M2: chk_order_items_valores_validos rechaza cantidad <= 0'
);

-- F0-M2.11: CHECK chk_modificador_categorias_rango_selecciones rechaza min_selections > max_selections
SELECT throws_ok(
  $sql$
    INSERT INTO public.modificador_categorias (nombre, min_selections, max_selections, tipo_seleccion, obligatorio)
    VALUES ('Grupo Inválido Test', 3, 1, 'CHECKBOX', false);
  $sql$,
  '23514',
  NULL,
  'F0-M2: chk_modificador_categorias_rango_selecciones rechaza min_selections > max_selections'
);

SELECT * FROM finish();
ROLLBACK;
