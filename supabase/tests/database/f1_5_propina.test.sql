BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET search_path TO public, extensions;

SELECT plan(6);

-- 1. Restriccion CHECK presente en public.orders
SELECT ok(
  EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.orders'::regclass
      AND conname = 'orders_propina_non_negative_check'
      AND contype = 'c'
  ),
  'public.orders tiene CHECK orders_propina_non_negative_check'
);

-- 2. INSERT directo con propina negativa falla con 23514 (check_violation)
SELECT throws_ok(
  $sql$
    INSERT INTO public.orders (metodo_pago_id, tipo_servicio_id, propina, total, estado_pedido, estado_pago)
    VALUES (4, 1, -5, 100, 'pendiente', 'pendiente');
  $sql$,
  '23514',
  NULL,
  'INSERT directo en public.orders con propina negativa es rechazado por CHECK'
);

-- Configurar sesion autenticada valida (staff01) para probar orders_create_v1
SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-a000-000000000001', true);
SELECT set_config(
  'request.jwt.claims',
  json_build_object('sub', '00000000-0000-4000-a000-000000000001', 'role', 'authenticated')::text,
  true
);
SET LOCAL ROLE authenticated;

-- 3. orders_create_v1 con p_propina negativa devuelve validation_error / INVALID_TIP
SELECT is(
  (public.orders_create_v1(
    NULL, 4, 1, NULL, -10,
    '[{"producto_id": 101, "cantidad": 1}]'::jsonb,
    'f15-test-neg-tip'
  ))->>'error_code',
  'INVALID_TIP',
  'orders_create_v1 rechaza propina negativa devolviendo INVALID_TIP'
);

-- 4. Verificar que no se creo ninguna orden tras rechazo por INVALID_TIP
SELECT is(
  (SELECT count(*)::int FROM public.orders WHERE client_request_id = 'f15-test-neg-tip'),
  0,
  'orders_create_v1 no persiste orden cuando p_propina < 0'
);

-- 5. orders_create_v1 con propina positiva suma correctamente items (100) + propina (25) = 125
SELECT is(
  ((public.orders_create_v1(
    NULL, 4, 1, NULL, 25,
    '[{"producto_id": 101, "cantidad": 1}]'::jsonb,
    'f15-test-pos-tip'
  ))->>'total')::numeric,
  125.00,
  'orders_create_v1 suma p_propina positiva al total de la orden (100 + 25 = 125)'
);

-- 6. orders_create_v1 con p_propina NULL persiste propina = 0 (sentencias separadas por snapshot MVCC)
SELECT public.orders_create_v1(
  NULL, 4, 1, NULL, NULL,
  '[{"producto_id": 101, "cantidad": 1}]'::jsonb,
  'f15-test-null-tip'
);

SELECT is(
  (SELECT propina::numeric FROM public.orders WHERE client_request_id = 'f15-test-null-tip'),
  0.00::numeric,
  'orders_create_v1 normaliza p_propina NULL a 0'
);

RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
