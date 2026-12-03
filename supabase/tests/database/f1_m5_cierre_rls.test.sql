BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET search_path TO public, extensions;

SELECT plan(18);

-- 1. Cero políticas *_todo_public en public
SELECT is(
  (
    SELECT count(*)::int
    FROM pg_policies
    WHERE schemaname = 'public'
      AND policyname LIKE '%todo_public%'
  ),
  0,
  'M5: cero políticas *_todo_public remanentes en public'
);

-- 2. Cero alertas 0006_multiple_permissive_policies (ningún par rol+acción repetido en políticas PERMISSIVE)
SELECT is(
  (
    WITH expanded_roles AS (
      SELECT
        p.tablename,
        p.policyname,
        eff_role::text AS effective_role,
        p.cmd
      FROM pg_policies p,
      LATERAL unnest(p.roles) AS r,
      LATERAL unnest(
        CASE
          WHEN r = 'public' THEN ARRAY['anon', 'authenticated']::name[]
          ELSE ARRAY[r]::name[]
        END
      ) AS eff_role
      WHERE p.schemaname = 'public'
        AND p.permissive = 'PERMISSIVE'
    ),
    expanded_cmds AS (
      SELECT DISTINCT
        er.tablename,
        er.policyname,
        er.effective_role,
        eff_cmd AS effective_cmd
      FROM expanded_roles er,
      LATERAL unnest(
        CASE
          WHEN er.cmd = 'ALL' THEN ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE']::text[]
          ELSE ARRAY[er.cmd]::text[]
        END
      ) AS eff_cmd
    ),
    dups AS (
      SELECT tablename, effective_role, effective_cmd, count(*) AS cnt
      FROM expanded_cmds
      WHERE effective_role IN ('anon', 'authenticated')
      GROUP BY tablename, effective_role, effective_cmd
      HAVING count(*) > 1
    )
    SELECT count(*)::int FROM dups
  ),
  0,
  'M5: cero políticas permisivas duplicadas por tabla/rol/acción (advisor 0006 = 0)'
);

-- 3. Cero tablas con RLS habilitado sin políticas (advisor 0008 = 0) y order_daily_counter cubierta
SELECT is(
  (
    SELECT count(*)::int
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relkind = 'r'
      AND c.relrowsecurity
      AND NOT EXISTS (
        SELECT 1 FROM pg_policies p
        WHERE p.schemaname = 'public' AND p.tablename = c.relname
      )
  ),
  0,
  'M5: cero tablas con RLS habilitado sin políticas (advisor 0008 = 0)'
);

SELECT ok(
  (
    SELECT count(*)::int
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'order_daily_counter'
      AND 'authenticated' = ANY(roles)
  ) >= 1,
  'M5: order_daily_counter tiene al menos una política explícita para authenticated'
);

-- 4. anon tiene 0 privilegios DELETE, TRUNCATE, TRIGGER, REFERENCES, INSERT, UPDATE en public
SELECT is(
  (
    SELECT count(*)::int
    FROM information_schema.role_table_grants
    WHERE table_schema = 'public'
      AND grantee = 'anon'
      AND privilege_type IN ('DELETE', 'TRUNCATE', 'TRIGGER', 'REFERENCES', 'INSERT', 'UPDATE')
  ),
  0,
  'M5: anon tiene cero privilegios DELETE/TRUNCATE/TRIGGER/REFERENCES/INSERT/UPDATE en public'
);

-- 5. anon tiene 0 privilegios directos en clientes y order_requests* (y tablas operativas POS)
SELECT is(
  (
    SELECT count(*)::int
    FROM information_schema.role_table_grants
    WHERE table_schema = 'public'
      AND grantee = 'anon'
      AND table_name IN (
        'clientes', 'order_requests', 'order_request_items',
        'order_request_item_modificadores', 'orders', 'order_items',
        'order_item_modificadores', 'tickets', 'turnos', 'order_daily_counter'
      )
  ),
  0,
  'M5: anon sin ningún grant directo en clientes, order_requests*, orders*, tickets, turnos ni order_daily_counter'
);

-- 6. Pruebas bajo SET LOCAL ROLE anon
SET LOCAL ROLE anon;

-- 6a. Lectura e inserción directa bloqueadas con 42501 (insufficient_privilege)
SELECT throws_ok(
  'SELECT count(*) FROM public.clientes',
  '42501',
  NULL,
  'M5: anon recibe 42501 al intentar SELECT directo en public.clientes'
);

SELECT throws_ok(
  $sql$INSERT INTO public.clientes (nombre, telefono) VALUES ('Hack', '9519998888')$sql$,
  '42501',
  NULL,
  'M5: anon recibe 42501 al intentar INSERT directo en public.clientes'
);

SELECT throws_ok(
  'SELECT count(*) FROM public.order_requests',
  '42501',
  NULL,
  'M5: anon recibe 42501 al intentar SELECT directo en public.order_requests'
);

SELECT throws_ok(
  $sql$INSERT INTO public.order_requests (total, tipo_servicio_id) VALUES (1, 1)$sql$,
  '42501',
  NULL,
  'M5: anon recibe 42501 al intentar INSERT directo en public.order_requests'
);

SELECT throws_ok(
  $sql$INSERT INTO public.order_request_items (request_id, nombre_producto, cantidad, precio_unitario, total) VALUES (1, 'X', 1, 1, 1)$sql$,
  '42501',
  NULL,
  'M5: anon recibe 42501 al intentar INSERT directo en public.order_request_items'
);

SELECT throws_ok(
  $sql$INSERT INTO public.order_request_item_modificadores (request_item_id, nombre_modificador, cantidad, precio_unitario) VALUES (1, 'X', 1, 1)$sql$,
  '42501',
  NULL,
  'M5: anon recibe 42501 al intentar INSERT directo en public.order_request_item_modificadores'
);

SELECT throws_ok(
  'DELETE FROM public.productos WHERE id = 101',
  '42501',
  NULL,
  'M5: anon recibe 42501 al intentar DELETE en public.productos'
);

-- 6b. Catálogo público sigue accesible para anon (solo productos visibles)
SELECT is(
  (SELECT count(*)::int FROM public.productos WHERE id = 104),
  0,
  'M5: producto oculto (visible=false, id=104) queda oculto para anon por RLS'
);

SELECT ok(
  (SELECT count(*) FROM public.productos) > 0
  AND (SELECT count(*) FROM public.categorias) > 0
  AND (SELECT count(*) FROM public.modificadores) > 0
  AND (SELECT count(*) FROM public.tipos_servicio) > 0
  AND (SELECT count(*) FROM public.metodos_pago) > 0,
  'M5: anon conserva lectura SELECT del catálogo público para /menu'
);

-- 6c. RPC público create_public_order_request_v1 (SECURITY DEFINER) sigue funcionando tras M5
SELECT is(
  (
    public.create_public_order_request_v1(
      '{"nombre":"Cliente Post-M5","telefono":"9510000099","email":"m5@test.com"}'::jsonb,
      2,
      NULL,
      NULL,
      NULL,
      'Pedido prueba M5',
      4,
      NULL,
      '[{"producto_id":101,"cantidad":1,"modificadores":[{"modificador_id":3,"cantidad":1}]},{"producto_id":105,"variante_id":202,"cantidad":1}]'::jsonb
    )->>'status'
  ),
  'success',
  'M5: create_public_order_request_v1 (SECURITY DEFINER) sigue operando para anon sin acceso directo a tablas'
);

RESET ROLE;

-- 7. Pruebas bajo rol authenticated (POS no se rompe tras M5)
SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-a000-000000000001', true);
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-a000-000000000001","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;

SELECT ok(
  (SELECT count(*) FROM public.order_requests) > 0
  AND (SELECT count(*) FROM public.order_request_items) > 0
  AND (SELECT count(*) FROM public.clientes) > 0
  AND (SELECT count(*) FROM public.order_daily_counter) >= 0
  AND (SELECT count(*) FROM public.productos WHERE id = 104) = 1,
  'M5: authenticated conserva lectura completa de order_requests*, clientes, order_daily_counter y productos ocultos'
);

SELECT is(
  (public.accept_order_request(1, 4, 1)->>'status'),
  'success',
  'M5: authenticated puede aceptar solicitudes web vía accept_order_request tras retirar *_todo_public'
);

RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
