BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET search_path TO public, extensions;

SELECT plan(14);

-- 1. Cero tablas en public sin PRIMARY KEY (advisor 0004 = 0)
SELECT is(
  (
    SELECT count(*)::int
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relkind = 'r'
      AND NOT EXISTS (
        SELECT 1 FROM pg_constraint con WHERE con.conrelid = c.oid AND con.contype = 'p'
      )
  ),
  0,
  'Todas las tablas de public tienen PRIMARY KEY'
);

-- 2. Cero Foreign Keys en public sin índice de cobertura (advisor 0001 = 0)
SELECT is(
  (
    SELECT count(*)::int
    FROM pg_constraint con
    JOIN pg_class c ON c.oid = con.conrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND con.contype = 'f'
      AND NOT EXISTS (
        SELECT 1 FROM pg_index i
        WHERE i.indrelid = con.conrelid
          AND i.indisvalid
          AND (i.indkey::smallint[])[0:array_length(con.conkey, 1)-1] = con.conkey
      )
  ),
  0,
  'Todas las Foreign Keys de public tienen índice de cobertura'
);

-- 3. Cero funciones en public con search_path mutable (advisor 0011 = 0)
SELECT is(
  (
    SELECT count(*)::int
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND (p.proconfig IS NULL OR NOT ('search_path=""' = ANY(p.proconfig) OR 'search_path=' = ANY(p.proconfig)))
  ),
  0,
  'Cero funciones en public con search_path mutable'
);

-- 4. Cero huérfanos en order_items.producto_id
SELECT is(
  (
    SELECT count(*)::int
    FROM public.order_items oi
    WHERE oi.producto_id IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM public.productos p WHERE p.id = oi.producto_id)
  ),
  0,
  'Cero order_items con producto_id huérfano'
);

-- 5. Cero órdenes con motivo_cancelacion poblado y estado_pedido <> cancelado
SELECT is(
  (
    SELECT count(*)::int
    FROM public.orders
    WHERE motivo_cancelacion IS NOT NULL
      AND btrim(motivo_cancelacion) <> ''
      AND estado_pedido <> 'cancelado'
  ),
  0,
  'Cero órdenes con motivo_cancelacion inconsistente'
);

-- 6. public.operation_queue fue eliminada
SELECT is(
  (
    SELECT count(*)::int
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = 'operation_queue'
  ),
  0,
  'La tabla huérfana public.operation_queue fue eliminada'
);

-- 7. public.orders está en supabase_realtime
SELECT is(
  (
    SELECT count(*)::int
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'orders'
  ),
  1,
  'public.orders está incluida en la publicación supabase_realtime'
);

-- 8. anon NO tiene permiso EXECUTE en accept_order_request
SELECT is(
  has_function_privilege('anon', 'public.accept_order_request(bigint, bigint, bigint)', 'EXECUTE'),
  false,
  'anon no tiene permiso EXECUTE en accept_order_request'
);

-- 9. anon NO tiene permiso EXECUTE en orders_create_v1
SELECT is(
  has_function_privilege('anon', 'public.orders_create_v1(bigint, bigint, bigint, bigint, numeric, jsonb, text)', 'EXECUTE'),
  false,
  'anon no tiene permiso EXECUTE en orders_create_v1'
);

-- 10. anon SÍ tiene permiso EXECUTE en create_public_order_request_v1
SELECT is(
  has_function_privilege('anon', 'public.create_public_order_request_v1(jsonb, bigint, text, text, text, text, bigint, jsonb, jsonb)', 'EXECUTE'),
  true,
  'anon sí tiene permiso EXECUTE en create_public_order_request_v1'
);

-- 11. create_public_order_request_v1 calcula descuentos reales e ignora precios falsos del cliente
SELECT is(
  (
    public.create_public_order_request_v1(
      '{"nombre":"Cliente pgTAP","telefono":"9510000001"}'::jsonb,
      2, NULL, NULL, NULL, NULL, 4, NULL,
      '[{"producto_id":101,"cantidad":1,"precio":0.01,"modificadores":[{"modificador_id":3,"cantidad":1,"precio_unitario":0.01}]}]'::jsonb
    )->>'total'
  )::numeric,
  120.00,
  'create_public_order_request_v1 aplica descuento real (110-10=100) y fuerza precio de modificador desde BD (+20=120)'
);

-- 12. create_public_order_request_v1 no devuelve PII de clientes
SELECT is(
  (
    public.create_public_order_request_v1(
      '{"nombre":"Cliente pgTAP","telefono":"9510000001"}'::jsonb,
      2, NULL, NULL, NULL, NULL, 4, NULL,
      '[{"producto_id":101,"cantidad":1}]'::jsonb
    ) ? 'cliente_id'
  ),
  false,
  'create_public_order_request_v1 nunca expone cliente_id ni datos de otros clientes'
);

-- 13. create_public_order_request_v1 rechaza cantidad > 25 (control anti-abuso)
SELECT is(
  public.create_public_order_request_v1(
    '{"nombre":"Test","telefono":"9510000001"}'::jsonb,
    2, NULL, NULL, NULL, NULL, 4, NULL,
    '[{"producto_id":101,"cantidad":26}]'::jsonb
  )->>'error_code',
  'INVALID_QUANTITY',
  'create_public_order_request_v1 rechaza cantidades por ítem mayores a 25'
);

-- 14. create_public_order_request_v1 rechaza productos con disponible = false
SELECT is(
  public.create_public_order_request_v1(
    '{"nombre":"Test","telefono":"9510000001"}'::jsonb,
    2, NULL, NULL, NULL, NULL, 4, NULL,
    '[{"producto_id":103,"cantidad":1}]'::jsonb
  )->>'error_code',
  'PRODUCT_NOT_AVAILABLE',
  'create_public_order_request_v1 rechaza productos agotados (disponible = false)'
);

SELECT * FROM finish();
ROLLBACK;
