-- ======================================================================================
-- pgTAP TEST SUITE: Fase 0 — Saneamiento, Integridad, Seguridad Base y RPCs Atómicas
-- Archivo: supabase/tests/database/f0_saneamiento_y_seguridad.test.sql
-- Crecimiento incremental por migración (F0-M1 -> F0-M5 + F0-M3b).
-- ======================================================================================

BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET search_path TO public, extensions;

SELECT plan(17);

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

-- F0-M3.12: Cero privilegios TRUNCATE, TRIGGER, REFERENCES para anon/authenticated en public
SELECT is(
  (
    SELECT count(*)::int
    FROM information_schema.role_table_grants
    WHERE table_schema = 'public'
      AND grantee IN ('anon', 'authenticated')
      AND privilege_type IN ('TRUNCATE', 'TRIGGER', 'REFERENCES')
  ),
  0,
  'F0-M3: anon y authenticated sin privilegios TRUNCATE/TRIGGER/REFERENCES en public'
);

-- F0-M3.13: authenticated no puede ejecutar get_next_order_number ni mutar order_daily_counter directamente
SELECT ok(
  NOT has_function_privilege('authenticated', 'public.get_next_order_number()', 'EXECUTE')
  AND NOT EXISTS (
    SELECT 1 FROM information_schema.role_table_grants
    WHERE table_schema = 'public'
      AND table_name = 'order_daily_counter'
      AND grantee IN ('anon', 'authenticated')
      AND privilege_type IN ('INSERT', 'UPDATE', 'DELETE')
  ),
  'F0-M3: order_daily_counter y get_next_order_number() blindados frente a llamadas directas'
);

-- F0-M3.14: anon NO ve variantes, fotos ni vínculos de productos ocultos (visible = false, id=104)
INSERT INTO public.producto_variantes (id, producto_id, nombre, precio, costo, descuento, disponible)
OVERRIDING SYSTEM VALUE
VALUES (299, 104, 'Variante Oculta Test', 50, 0, 0, true);
INSERT INTO public.producto_fotos (producto_id, url)
VALUES (104, 'https://example.com/oculta.webp');
INSERT INTO public.producto_modificadores (producto_id, modificador_id, cantidad_maxima)
VALUES (104, 3, 1);

SET LOCAL ROLE anon;
SELECT is(
  (
    (SELECT count(*)::int FROM public.producto_variantes WHERE producto_id = 104)
    + (SELECT count(*)::int FROM public.producto_fotos WHERE producto_id = 104)
    + (SELECT count(*)::int FROM public.producto_modificadores WHERE producto_id = 104)
  ),
  0,
  'F0-M3: anon no recibe variantes, fotos ni modificadores de productos con visible = false'
);
RESET ROLE;

-- F0-M3.15: registros_auditoria es append-only incluso para el dueño (UPDATE prohibido 42501)
INSERT INTO public.registros_auditoria (tabla, registro_id, accion, datos_nuevos)
VALUES ('test_append_only', '1', 'INSERT', '{"test":true}'::jsonb);

SELECT throws_ok(
  $sql$UPDATE public.registros_auditoria SET accion = 'DELETE' WHERE tabla = 'test_append_only';$sql$,
  '42501',
  NULL,
  'F0-M3: registros_auditoria rechaza UPDATE con 42501 (append-only real)'
);

-- F0-M3.16: eventos_pedido rechaza DELETE directo con 42501 mientras exista la orden padre
INSERT INTO public.eventos_pedido (order_id, tipo_evento, estado_nuevo)
VALUES (1, 'test_append_only', 'confirmado');

SELECT throws_ok(
  $sql$DELETE FROM public.eventos_pedido WHERE order_id = 1 AND tipo_evento = 'test_append_only';$sql$,
  '42501',
  NULL,
  'F0-M3: eventos_pedido rechaza DELETE directo con 42501 (append-only real)'
);

-- F0-M3.17: Bucket imagenes configurado con 5 MB y MIME types seguros de imagen
SELECT ok(
  EXISTS (
    SELECT 1 FROM storage.buckets
    WHERE id = 'imagenes'
      AND file_size_limit = 5242880
      AND allowed_mime_types @> ARRAY['image/webp', 'image/jpeg', 'image/png', 'image/avif']
  ),
  'F0-M3: bucket imagenes limita uploads a 5 MB y formatos de imagen válidos'
);

SELECT * FROM finish();
ROLLBACK;
