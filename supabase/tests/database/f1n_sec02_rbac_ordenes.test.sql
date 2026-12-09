-- ======================================================================================
-- pgTAP TEST SUITE: Fase 1 (Bloque 1 / SEC-02)
-- Archivo: supabase/tests/database/f1n_sec02_rbac_ordenes.test.sql
-- Descripción: Pruebas de abuso RBAC, privilegios columna/tabla (con RETURNING),
--              aislamiento de cocinero, RPCs SECURITY DEFINER en órdenes pagado/cancelado/
--              entregado y cero regresiones para mesero/gerente/admin.
-- ======================================================================================

BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET search_path TO public, extensions;

SELECT plan(86);

-- --------------------------------------------------------------------------------------
-- 1. INVARIANTES DE SEGURIDAD (0006, 0008, 0011, InitPlan y privilegios ACL)
-- --------------------------------------------------------------------------------------
SELECT is(
  (
    SELECT count(*)::int
    FROM (
      SELECT tablename, cmd, role_name
      FROM pg_policies p, LATERAL unnest(p.roles) AS role_name
      WHERE p.schemaname = 'public' AND p.permissive = 'PERMISSIVE'
      GROUP BY tablename, cmd, role_name
      HAVING count(*) > 1
    ) dups
  ),
  0,
  'SEC-02: cero políticas permisivas duplicadas en public (0006 = 0)'
);

SELECT is(
  (
    SELECT count(*)::int
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relrowsecurity
      AND NOT EXISTS (SELECT 1 FROM pg_policies p WHERE p.schemaname = 'public' AND p.tablename = c.relname)
  ),
  0,
  'SEC-02: todas las tablas con RLS tienen política (0008 = 0)'
);

SELECT is(
  (
    SELECT count(*)::int
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname IN ('public', 'privado')
      AND p.prokind = 'f'
      AND (p.proconfig IS NULL OR NOT ('search_path=""' = ANY(p.proconfig) OR 'search_path=' = ANY(p.proconfig)))
  ),
  0,
  'SEC-02: todas las funciones en public y privado tienen search_path fijo vacío (0011 = 0)'
);

SELECT is(
  (
    SELECT count(*)::int
    FROM pg_policies
    WHERE schemaname = 'public'
      AND (
        COALESCE(qual, '') ~ '(?<!SELECT )privado\.(es_staff_activo|tiene_rol)\('
        OR COALESCE(with_check, '') ~ '(?<!SELECT )privado\.(es_staff_activo|tiene_rol)\('
      )
  ),
  0,
  'SEC-02: todas las políticas RLS usan InitPlan (SELECT privado.*)'
);

SELECT ok(
  NOT has_table_privilege('authenticated', 'public.orders', 'INSERT')
  AND NOT has_table_privilege('authenticated', 'public.orders', 'DELETE')
  AND NOT has_table_privilege('authenticated', 'public.order_items', 'INSERT')
  AND NOT has_table_privilege('authenticated', 'public.order_items', 'UPDATE')
  AND NOT has_table_privilege('authenticated', 'public.order_items', 'DELETE')
  AND NOT has_column_privilege('authenticated', 'public.orders', 'total', 'UPDATE')
  AND NOT has_column_privilege('authenticated', 'public.orders', 'propina', 'UPDATE')
  AND NOT has_column_privilege('authenticated', 'public.orders', 'estado_pago', 'UPDATE')
  AND NOT has_column_privilege('authenticated', 'public.orders', 'estado_pedido', 'UPDATE')
  AND NOT has_column_privilege('authenticated', 'public.order_items', 'precio_unitario', 'UPDATE')
  AND NOT has_column_privilege('authenticated', 'public.order_items', 'total', 'UPDATE'),
  'SEC-02: authenticated sin privilegios ACL de escritura en columnas financieras ni INSERT/DELETE directo'
);

SELECT ok(
  NOT has_function_privilege('anon', 'public.actualizar_estado_pago_orden_v1(bigint, text, bigint, numeric)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.actualizar_estado_pago_masivo_v1(bigint[], text)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.actualizar_estado_pedido_v1(bigint, text)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.actualizar_estado_pedido_masivo_v1(bigint[], text)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.cancelar_orden_v1(bigint, text, text)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.rechazar_solicitud_pedido_v1(bigint, text)', 'EXECUTE'),
  'SEC-02: anon no tiene EXECUTE sobre ninguna de las 6 RPCs nuevas'
);

-- --------------------------------------------------------------------------------------
-- 2. FIXTURES DE ÓRDENES PARA ESCENARIOS ABIERTO, PAGADO, ENTREGADO Y CANCELADO
-- --------------------------------------------------------------------------------------
SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-a000-000000000001', true);
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-a000-000000000001","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;

CREATE TEMP TABLE _sec02_fx (
  tag text PRIMARY KEY,
  order_id bigint,
  item_id bigint
);

WITH c_open AS (
  SELECT (public.orders_create_v1(NULL, 4, 1, 1, 0, '[{"producto_id":101,"cantidad":2}]'::jsonb, 'sec02-open', NULL, 'Mesa 1', NULL, NULL)->>'order_id')::bigint AS oid
),
c_paid AS (
  SELECT (public.orders_create_v1(NULL, 4, 1, 1, 10, '[{"producto_id":101,"cantidad":2}]'::jsonb, 'sec02-paid', NULL, 'Mesa 2', NULL, NULL)->>'order_id')::bigint AS oid
),
c_deliv AS (
  SELECT (public.orders_create_v1(NULL, 4, 1, 1, 0, '[{"producto_id":101,"cantidad":1}]'::jsonb, 'sec02-deliv', NULL, 'Mesa 3', NULL, NULL)->>'order_id')::bigint AS oid
),
c_canc AS (
  SELECT (public.orders_create_v1(NULL, 4, 1, 1, 0, '[{"producto_id":101,"cantidad":1}]'::jsonb, 'sec02-canc', NULL, 'Mesa 4', NULL, NULL)->>'order_id')::bigint AS oid
),
c_refund AS (
  SELECT (public.orders_create_v1(NULL, 4, 1, 1, 0, '[{"producto_id":101,"cantidad":1}]'::jsonb, 'sec02-refund', NULL, 'Mesa 5', NULL, NULL)->>'order_id')::bigint AS oid
),
c_paid_adv AS (
  SELECT (public.orders_create_v1(NULL, 4, 1, 1, 0, '[{"producto_id":101,"cantidad":1}]'::jsonb, 'sec02-paid-adv', NULL, 'Mesa 6', NULL, NULL)->>'order_id')::bigint AS oid
)
INSERT INTO _sec02_fx (tag, order_id, item_id)
SELECT 'open', c_open.oid, (SELECT oi.id FROM public.order_items oi WHERE oi.order_id = c_open.oid LIMIT 1) FROM c_open
UNION ALL
SELECT 'paid', c_paid.oid, (SELECT oi.id FROM public.order_items oi WHERE oi.order_id = c_paid.oid LIMIT 1) FROM c_paid
UNION ALL
SELECT 'deliv', c_deliv.oid, (SELECT oi.id FROM public.order_items oi WHERE oi.order_id = c_deliv.oid LIMIT 1) FROM c_deliv
UNION ALL
SELECT 'canc', c_canc.oid, (SELECT oi.id FROM public.order_items oi WHERE oi.order_id = c_canc.oid LIMIT 1) FROM c_canc
UNION ALL
SELECT 'refund', c_refund.oid, (SELECT oi.id FROM public.order_items oi WHERE oi.order_id = c_refund.oid LIMIT 1) FROM c_refund
UNION ALL
SELECT 'paid_adv', c_paid_adv.oid, (SELECT oi.id FROM public.order_items oi WHERE oi.order_id = c_paid_adv.oid LIMIT 1) FROM c_paid_adv;

DO $$
DECLARE
  v_fx_turno_id bigint;
BEGIN
  v_fx_turno_id := ((public.abrir_turno_caja_v1(1, 500.00, 1)->'turno_caja')->>'id')::bigint;
  IF v_fx_turno_id IS NULL THEN
    RAISE EXCEPTION 'No se pudo abrir turno fixture para SEC-02';
  END IF;

  PERFORM public.actualizar_estado_pedido_v1((SELECT order_id FROM _sec02_fx WHERE tag = 'paid'), 'confirmado');
  PERFORM public.actualizar_estado_pago_orden_v1((SELECT order_id FROM _sec02_fx WHERE tag = 'paid'), 'pagado', 4, 10);
  PERFORM public.actualizar_estado_pedido_v1((SELECT order_id FROM _sec02_fx WHERE tag = 'deliv'), 'entregado');
  PERFORM public.cancelar_orden_v1((SELECT order_id FROM _sec02_fx WHERE tag = 'canc'), 'Cancelada fixture');
  PERFORM public.actualizar_estado_pago_orden_v1((SELECT order_id FROM _sec02_fx WHERE tag = 'refund'), 'reembolsado', 4, 0);
  PERFORM public.actualizar_estado_pedido_v1((SELECT order_id FROM _sec02_fx WHERE tag = 'paid_adv'), 'confirmado');
  PERFORM public.actualizar_estado_pago_orden_v1((SELECT order_id FROM _sec02_fx WHERE tag = 'paid_adv'), 'pagado', 4, 0);

  PERFORM public.cerrar_turno_caja_v1(v_fx_turno_id, 800.00, 0, 0, '{}'::jsonb, 'Cierre fixture SEC-02');
END $$;

RESET ROLE;

-- --------------------------------------------------------------------------------------
-- 3. PRUEBAS DE ABUSO COMO MESERO (...0004)
-- --------------------------------------------------------------------------------------
SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-a000-000000000004', true);
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-a000-000000000004","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;

SELECT throws_ok(
  $sql$UPDATE public.orders SET total = 1 WHERE id = (SELECT order_id FROM _sec02_fx WHERE tag = 'open') RETURNING id, total$sql$,
  '42501',
  NULL,
  'SEC-02 mesero: UPDATE directo con RETURNING en orders.total falla con 42501'
);

SELECT throws_ok(
  $sql$UPDATE public.orders SET propina = 999 WHERE id = (SELECT order_id FROM _sec02_fx WHERE tag = 'open') RETURNING id, propina$sql$,
  '42501',
  NULL,
  'SEC-02 mesero: UPDATE directo con RETURNING en orders.propina falla con 42501'
);

SELECT throws_ok(
  $sql$UPDATE public.orders SET estado_pago = 'pagado' WHERE id = (SELECT order_id FROM _sec02_fx WHERE tag = 'open') RETURNING id, estado_pago$sql$,
  '42501',
  NULL,
  'SEC-02 mesero: UPDATE directo con RETURNING en orders.estado_pago falla con 42501'
);

SELECT throws_ok(
  $sql$UPDATE public.order_items SET precio_unitario = 0, total = 0 WHERE id = (SELECT item_id FROM _sec02_fx WHERE tag = 'open') RETURNING id, total$sql$,
  '42501',
  NULL,
  'SEC-02 mesero: UPDATE directo con RETURNING en order_items.precio_unitario/total falla con 42501'
);

SELECT throws_ok(
  $sql$INSERT INTO public.order_items (order_id, producto_id, nombre_producto, cantidad, precio_unitario, total, estado) VALUES ((SELECT order_id FROM _sec02_fx WHERE tag = 'open'), 101, 'Hack', 1, 0, 0, 'activo') RETURNING id$sql$,
  '42501',
  NULL,
  'SEC-02 mesero: INSERT directo con RETURNING en order_items falla con 42501'
);

SELECT throws_ok(
  $sql$INSERT INTO public.orders (metodo_pago_id, tipo_servicio_id, total, estado_pedido, estado_pago) VALUES (4, 1, 0, 'confirmado', 'pagado') RETURNING id$sql$,
  '42501',
  NULL,
  'SEC-02 mesero: INSERT directo con RETURNING en public.orders falla con 42501'
);

SELECT throws_ok(
  $sql$DELETE FROM public.orders WHERE id = (SELECT order_id FROM _sec02_fx WHERE tag = 'open')$sql$,
  '42501',
  NULL,
  'SEC-02 mesero: DELETE directo en public.orders falla con 42501'
);

-- UPDATE no financiero permitido en orden abierta, pero bloqueado por RLS en orden pagada
WITH upd_paid AS (
  UPDATE public.orders
  SET numero_mesa = 'Mesa Hack'
  WHERE id = (SELECT order_id FROM _sec02_fx WHERE tag = 'paid')
  RETURNING id
)
SELECT is(
  (SELECT count(*)::int FROM upd_paid),
  0,
  'SEC-02 mesero: UPDATE RLS en orden pagada afecta 0 filas'
);

WITH upd_open AS (
  UPDATE public.orders
  SET numero_mesa = 'Mesa 1B'
  WHERE id = (SELECT order_id FROM _sec02_fx WHERE tag = 'open')
  RETURNING numero_mesa
)
SELECT is(
  (SELECT numero_mesa FROM upd_open),
  'Mesa 1B',
  'SEC-02 mesero: UPDATE no financiero (numero_mesa) en orden abierta funciona para cambiar mesa/servicio'
);

-- Mutaciones vía RPC de mesero sobre orden PAGADA deben fallar con el error esperado
SELECT is(
  public.agregar_items_orden_v1((SELECT order_id FROM _sec02_fx WHERE tag = 'paid'), '[{"producto_id":101,"cantidad":1}]'::jsonb, NULL, NULL)->>'error_code',
  'ORDER_ALREADY_PAID',
  'SEC-02 mesero: agregar_items_orden_v1 en orden pagada devuelve ORDER_ALREADY_PAID'
);

SELECT is(
  public.ajustar_cantidad_item_orden_v1((SELECT order_id FROM _sec02_fx WHERE tag = 'paid'), (SELECT item_id FROM _sec02_fx WHERE tag = 'paid'), 5, 'Hack')->>'error_code',
  'ORDER_ALREADY_PAID',
  'SEC-02 mesero: ajustar_cantidad_item_orden_v1 en orden pagada devuelve ORDER_ALREADY_PAID'
);

SELECT is(
  public.cancelar_item_orden_v1((SELECT order_id FROM _sec02_fx WHERE tag = 'paid'), (SELECT item_id FROM _sec02_fx WHERE tag = 'paid'), 'Hack')->>'error_code',
  'ORDER_ALREADY_PAID',
  'SEC-02 mesero: cancelar_item_orden_v1 en orden pagada devuelve ORDER_ALREADY_PAID'
);

SELECT is(
  public.actualizar_estado_pago_orden_v1((SELECT order_id FROM _sec02_fx WHERE tag = 'paid'), 'pendiente', NULL, NULL)->>'error_code',
  'ORDER_ALREADY_PAID',
  'SEC-02 mesero: revertir pago en orden pagada devuelve ORDER_ALREADY_PAID'
);

SELECT is(
  public.actualizar_estado_pago_orden_v1((SELECT order_id FROM _sec02_fx WHERE tag = 'open'), 'reembolsado', NULL, NULL)->>'error_code',
  'INSUFFICIENT_ROLE_FOR_PAYMENT_STATUS',
  'SEC-02 mesero: marcar reembolsado devuelve INSUFFICIENT_ROLE_FOR_PAYMENT_STATUS'
);

SELECT is(
  public.cancelar_orden_v1((SELECT order_id FROM _sec02_fx WHERE tag = 'paid'), 'Intento cancelar pagada')->>'error_code',
  'ORDER_ALREADY_PAID',
  'SEC-02 mesero: cancelar_orden_v1 en orden pagada devuelve ORDER_ALREADY_PAID'
);

-- Mutaciones vía RPC de mesero sobre orden ENTREGADA deben fallar
SELECT is(
  public.agregar_items_orden_v1((SELECT order_id FROM _sec02_fx WHERE tag = 'deliv'), '[{"producto_id":101,"cantidad":1}]'::jsonb, NULL, NULL)->>'error_code',
  'ORDER_ALREADY_DELIVERED',
  'SEC-02 mesero: agregar_items_orden_v1 en orden entregada devuelve ORDER_ALREADY_DELIVERED'
);

SELECT is(
  public.actualizar_estado_pedido_v1((SELECT order_id FROM _sec02_fx WHERE tag = 'deliv'), 'confirmado')->>'error_code',
  'ORDER_ALREADY_DELIVERED',
  'SEC-02 mesero: reabrir orden entregada devuelve ORDER_ALREADY_DELIVERED'
);

SELECT is(
  public.cancelar_orden_v1((SELECT order_id FROM _sec02_fx WHERE tag = 'deliv'), 'Intento cancelar entregada')->>'error_code',
  'ORDER_ALREADY_DELIVERED',
  'SEC-02 mesero: cancelar orden entregada sin gerencia devuelve ORDER_ALREADY_DELIVERED'
);

-- Mutaciones vía RPC de mesero sobre orden CANCELADA deben fallar con ORDER_CANCELLED / ORDER_ALREADY_CANCELLED
SELECT is(
  public.agregar_items_orden_v1((SELECT order_id FROM _sec02_fx WHERE tag = 'canc'), '[{"producto_id":101,"cantidad":1}]'::jsonb, NULL, NULL)->>'error_code',
  'ORDER_CANCELLED',
  'SEC-02 mesero: agregar_items_orden_v1 en orden cancelada devuelve ORDER_CANCELLED'
);

SELECT is(
  public.ajustar_cantidad_item_orden_v1((SELECT order_id FROM _sec02_fx WHERE tag = 'canc'), (SELECT item_id FROM _sec02_fx WHERE tag = 'canc'), 2, NULL)->>'error_code',
  'ORDER_CANCELLED',
  'SEC-02 mesero: ajustar_cantidad_item_orden_v1 en orden cancelada devuelve ORDER_CANCELLED'
);

SELECT is(
  public.actualizar_estado_pago_orden_v1((SELECT order_id FROM _sec02_fx WHERE tag = 'canc'), 'pagado', NULL, NULL)->>'error_code',
  'ORDER_CANCELLED',
  'SEC-02 mesero: actualizar_estado_pago_orden_v1 en orden cancelada devuelve ORDER_CANCELLED'
);

SELECT is(
  public.actualizar_estado_pedido_v1((SELECT order_id FROM _sec02_fx WHERE tag = 'canc'), 'confirmado')->>'error_code',
  'ORDER_CANCELLED',
  'SEC-02 mesero: actualizar_estado_pedido_v1 en orden cancelada devuelve ORDER_CANCELLED'
);

SELECT is(
  public.cancelar_orden_v1((SELECT order_id FROM _sec02_fx WHERE tag = 'canc'), 'Doble')->>'error_code',
  'ORDER_ALREADY_CANCELLED',
  'SEC-02 mesero: cancelar_orden_v1 en orden ya cancelada devuelve ORDER_ALREADY_CANCELLED'
);

-- Validaciones adicionales de hardening F1-M-A (NaN, retrocesos en pagada, reembolsada, arrays 2D, >200 y motivo vacío)
SELECT is(
  public.orders_create_v1(NULL, 4, 1, NULL, 'NaN'::numeric, '[{"producto_id":101,"cantidad":1}]'::jsonb, 'sec02-nan-create')->>'error_code',
  'INVALID_TIP',
  'SEC-02 mesero: orders_create_v1 rechaza p_propina NaN con INVALID_TIP'
);

SELECT is(
  public.agregar_items_orden_v1((SELECT order_id FROM _sec02_fx WHERE tag = 'open'), '[{"producto_id":101,"cantidad":1}]'::jsonb, NULL, 'NaN'::numeric)->>'error_code',
  'INVALID_TIP',
  'SEC-02 mesero: agregar_items_orden_v1 rechaza p_propina NaN con INVALID_TIP'
);

SELECT is(
  public.actualizar_estado_pago_orden_v1((SELECT order_id FROM _sec02_fx WHERE tag = 'open'), 'pagado', NULL, 'NaN'::numeric)->>'error_code',
  'INVALID_TIP',
  'SEC-02 mesero: actualizar_estado_pago_orden_v1 rechaza p_propina NaN con INVALID_TIP'
);

SELECT is(
  public.actualizar_estado_pedido_v1((SELECT order_id FROM _sec02_fx WHERE tag = 'paid'), 'pendiente')->>'error_code',
  'ORDER_ALREADY_PAID',
  'SEC-02 mesero: retroceso de pagada (confirmado -> pendiente) devuelve ORDER_ALREADY_PAID'
);

SELECT is(
  public.actualizar_estado_pedido_masivo_v1(ARRAY[(SELECT order_id FROM _sec02_fx WHERE tag = 'paid')], 'pendiente')->>'error_code',
  'ORDER_ALREADY_PAID',
  'SEC-02 mesero: retroceso masivo de pagada a pendiente devuelve ORDER_ALREADY_PAID'
);

SELECT is(
  public.actualizar_estado_pago_orden_v1((SELECT order_id FROM _sec02_fx WHERE tag = 'refund'), 'pagado', NULL, NULL)->>'error_code',
  'ORDER_REFUNDED',
  'SEC-02 mesero: pasar orden reembolsada a pagado devuelve ORDER_REFUNDED'
);

SELECT is(
  public.actualizar_estado_pago_masivo_v1(ARRAY[(SELECT order_id FROM _sec02_fx WHERE tag = 'refund')], 'pagado')->>'error_code',
  'ORDER_REFUNDED',
  'SEC-02 mesero: masivo de reembolsada a pagado devuelve ORDER_REFUNDED'
);

SELECT is(
  public.cancelar_orden_v1((SELECT order_id FROM _sec02_fx WHERE tag = 'open'), '   ', NULL)->>'error_code',
  'CANCELLATION_REASON_REQUIRED',
  'SEC-02 mesero: cancelar_orden_v1 exige motivo no vacío (CANCELLATION_REASON_REQUIRED)'
);

SELECT is(
  public.actualizar_estado_pago_masivo_v1(ARRAY[[1, 2], [3, 4]]::bigint[], 'pagado')->>'error_code',
  'INVALID_ORDER_IDS',
  'SEC-02 mesero: actualizar_estado_pago_masivo_v1 rechaza arreglos 2D (INVALID_ORDER_IDS)'
);

SELECT is(
  public.actualizar_estado_pedido_masivo_v1(ARRAY[[1, 2], [3, 4]]::bigint[], 'confirmado')->>'error_code',
  'INVALID_ORDER_IDS',
  'SEC-02 mesero: actualizar_estado_pedido_masivo_v1 rechaza arreglos 2D (INVALID_ORDER_IDS)'
);

SELECT is(
  public.actualizar_estado_pago_masivo_v1((SELECT pg_catalog.array_agg(g::bigint) FROM generate_series(1, 201) g), 'pagado')->>'error_code',
  'ORDER_IDS_LIMIT_EXCEEDED',
  'SEC-02 mesero: actualizar_estado_pago_masivo_v1 rechaza >200 IDs (ORDER_IDS_LIMIT_EXCEEDED)'
);

SELECT is(
  public.actualizar_estado_pedido_v1((SELECT order_id FROM _sec02_fx WHERE tag = 'paid_adv'), 'entregado')->>'status',
  'success',
  'SEC-02 mesero: avanzar orden pagada (confirmado -> entregado) sigue permitido sin regresión'
);

-- --------------------------------------------------------------------------------------
-- 4. PRUEBAS DE ABUSO Y VISIBILIDAD COMO COCINERO (...0005)
-- --------------------------------------------------------------------------------------
SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-a000-000000000005', true);
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-a000-000000000005","role":"authenticated"}', true);

SELECT ok(
  (SELECT count(*) FROM public.orders WHERE estado_pedido IN ('pendiente', 'confirmado')) >= 2
  AND (SELECT count(*) FROM public.orders WHERE estado_pedido NOT IN ('pendiente', 'confirmado')) = 0,
  'SEC-02 cocinero: SELECT sobre public.orders devuelve únicamente órdenes pendiente o confirmado'
);

SELECT is(
  (SELECT count(*)::int FROM public.clientes) + (SELECT count(*)::int FROM public.order_requests),
  0,
  'SEC-02 cocinero: SELECT sobre clientes y order_requests devuelve 0 filas'
);

SELECT throws_ok(
  $sql$UPDATE public.orders SET total = 1 WHERE id = (SELECT order_id FROM _sec02_fx WHERE tag = 'open') RETURNING id, total$sql$,
  '42501',
  NULL,
  'SEC-02 cocinero: UPDATE directo con RETURNING en orders.total falla con 42501'
);

SELECT throws_ok(
  $sql$UPDATE public.orders SET estado_pago = 'pagado' WHERE id = (SELECT order_id FROM _sec02_fx WHERE tag = 'open') RETURNING id$sql$,
  '42501',
  NULL,
  'SEC-02 cocinero: UPDATE directo con RETURNING en orders.estado_pago falla con 42501'
);

SELECT throws_ok(
  $sql$UPDATE public.order_items SET precio_unitario = 0 WHERE id = (SELECT item_id FROM _sec02_fx WHERE tag = 'open') RETURNING id$sql$,
  '42501',
  NULL,
  'SEC-02 cocinero: UPDATE directo con RETURNING en order_items.precio_unitario falla con 42501'
);

SELECT throws_ok(
  $sql$INSERT INTO public.order_items (order_id, producto_id, nombre_producto, cantidad, precio_unitario, total, estado) VALUES ((SELECT order_id FROM _sec02_fx WHERE tag = 'open'), 101, 'Hack', 1, 0, 0, 'activo') RETURNING id$sql$,
  '42501',
  NULL,
  'SEC-02 cocinero: INSERT directo con RETURNING en order_items falla con 42501'
);

WITH upd_coc AS (
  UPDATE public.orders
  SET numero_mesa = 'Cocina'
  WHERE id = (SELECT order_id FROM _sec02_fx WHERE tag = 'open')
  RETURNING id
)
SELECT is(
  (SELECT count(*)::int FROM upd_coc),
  0,
  'SEC-02 cocinero: UPDATE RLS de orders afecta 0 filas incluso en columnas abiertas'
);

SELECT throws_ok(
  $sql$SELECT public.orders_create_v1(NULL, 4, 1, NULL, 0, '[{"producto_id":101,"cantidad":1}]'::jsonb, 'coc-hack')$sql$,
  '42501',
  NULL,
  'SEC-02 cocinero: orders_create_v1 falla con 42501'
);

SELECT throws_ok(
  $sql$SELECT public.agregar_items_orden_v1((SELECT order_id FROM _sec02_fx WHERE tag = 'open'), '[{"producto_id":101,"cantidad":1}]'::jsonb)$sql$,
  '42501',
  NULL,
  'SEC-02 cocinero: agregar_items_orden_v1 falla con 42501'
);

SELECT throws_ok(
  $sql$SELECT public.ajustar_cantidad_item_orden_v1((SELECT order_id FROM _sec02_fx WHERE tag = 'open'), (SELECT item_id FROM _sec02_fx WHERE tag = 'open'), 2, NULL)$sql$,
  '42501',
  NULL,
  'SEC-02 cocinero: ajustar_cantidad_item_orden_v1 falla con 42501'
);

SELECT throws_ok(
  $sql$SELECT public.cancelar_item_orden_v1((SELECT order_id FROM _sec02_fx WHERE tag = 'open'), (SELECT item_id FROM _sec02_fx WHERE tag = 'open'), 'Hack')$sql$,
  '42501',
  NULL,
  'SEC-02 cocinero: cancelar_item_orden_v1 falla con 42501'
);

SELECT throws_ok(
  $sql$SELECT public.actualizar_estado_pago_orden_v1((SELECT order_id FROM _sec02_fx WHERE tag = 'open'), 'pagado')$sql$,
  '42501',
  NULL,
  'SEC-02 cocinero: actualizar_estado_pago_orden_v1 falla con 42501'
);

SELECT throws_ok(
  $sql$SELECT public.actualizar_estado_pedido_v1((SELECT order_id FROM _sec02_fx WHERE tag = 'open'), 'entregado')$sql$,
  '42501',
  NULL,
  'SEC-02 cocinero: actualizar_estado_pedido_v1 falla con 42501'
);

SELECT throws_ok(
  $sql$SELECT public.cancelar_orden_v1((SELECT order_id FROM _sec02_fx WHERE tag = 'open'), 'Hack')$sql$,
  '42501',
  NULL,
  'SEC-02 cocinero: cancelar_orden_v1 falla con 42501'
);

SELECT throws_ok(
  $sql$SELECT public.accept_order_request(1, 4, NULL)$sql$,
  '42501',
  NULL,
  'SEC-02 cocinero: accept_order_request falla con 42501'
);

SELECT throws_ok(
  $sql$SELECT public.rechazar_solicitud_pedido_v1(1, 'Hack')$sql$,
  '42501',
  NULL,
  'SEC-02 cocinero: rechazar_solicitud_pedido_v1 falla con 42501'
);

-- --------------------------------------------------------------------------------------
-- 4b. PRUEBAS DE CAJERO (...0003) CONTRA LAS 6 RPCS NUEVAS
-- --------------------------------------------------------------------------------------
SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-a000-000000000003', true);
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-a000-000000000003","role":"authenticated"}', true);

SELECT is(
  public.actualizar_estado_pago_orden_v1((SELECT order_id FROM _sec02_fx WHERE tag = 'refund'), 'pagado', NULL, NULL)->>'error_code',
  'ORDER_REFUNDED',
  'SEC-02 cajero: pasar reembolsado a pagado devuelve ORDER_REFUNDED'
);

SELECT is(
  public.actualizar_estado_pago_masivo_v1(ARRAY[(SELECT order_id FROM _sec02_fx WHERE tag = 'paid')], 'pagado')->>'error_code',
  'ORDER_ALREADY_PAID',
  'SEC-02 cajero: actualizar_estado_pago_masivo_v1 sobre pagada devuelve ORDER_ALREADY_PAID'
);

SELECT is(
  public.actualizar_estado_pedido_v1((SELECT order_id FROM _sec02_fx WHERE tag = 'paid'), 'pendiente')->>'error_code',
  'ORDER_ALREADY_PAID',
  'SEC-02 cajero: retroceder pagada a pendiente devuelve ORDER_ALREADY_PAID'
);

SELECT is(
  public.actualizar_estado_pedido_masivo_v1(ARRAY[(SELECT order_id FROM _sec02_fx WHERE tag = 'deliv')], 'confirmado')->>'error_code',
  'ORDER_ALREADY_DELIVERED',
  'SEC-02 cajero: reabrir entregada masivo devuelve ORDER_ALREADY_DELIVERED'
);

SELECT is(
  public.cancelar_orden_v1((SELECT order_id FROM _sec02_fx WHERE tag = 'paid'), 'Intento cajero')->>'error_code',
  'ORDER_ALREADY_PAID',
  'SEC-02 cajero: cancelar_orden_v1 en pagada devuelve ORDER_ALREADY_PAID'
);

SELECT is(
  public.rechazar_solicitud_pedido_v1(999999, 'Prueba acceso')->>'error_code',
  'REQUEST_NOT_FOUND',
  'SEC-02 cajero: rechazar_solicitud_pedido_v1 permite acceso POS autorizado (REQUEST_NOT_FOUND en ID inexistente)'
);

-- --------------------------------------------------------------------------------------
-- 4c. AISLAMIENTO TOTAL DE PENDIENTE (...0006) Y ANON CONTRA LAS 6 RPCS NUEVAS
-- --------------------------------------------------------------------------------------
SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-a000-000000000006', true);
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-a000-000000000006","role":"authenticated"}', true);

SELECT throws_ok(
  $sql$SELECT public.actualizar_estado_pago_orden_v1((SELECT order_id FROM _sec02_fx WHERE tag = 'open'), 'pagado')$sql$,
  '42501',
  NULL,
  'SEC-02 pendiente: actualizar_estado_pago_orden_v1 falla con 42501'
);

SELECT throws_ok(
  $sql$SELECT public.actualizar_estado_pago_masivo_v1(ARRAY[(SELECT order_id FROM _sec02_fx WHERE tag = 'open')], 'pagado')$sql$,
  '42501',
  NULL,
  'SEC-02 pendiente: actualizar_estado_pago_masivo_v1 falla con 42501'
);

SELECT throws_ok(
  $sql$SELECT public.actualizar_estado_pedido_v1((SELECT order_id FROM _sec02_fx WHERE tag = 'open'), 'confirmado')$sql$,
  '42501',
  NULL,
  'SEC-02 pendiente: actualizar_estado_pedido_v1 falla con 42501'
);

SELECT throws_ok(
  $sql$SELECT public.actualizar_estado_pedido_masivo_v1(ARRAY[(SELECT order_id FROM _sec02_fx WHERE tag = 'open')], 'confirmado')$sql$,
  '42501',
  NULL,
  'SEC-02 pendiente: actualizar_estado_pedido_masivo_v1 falla con 42501'
);

SELECT throws_ok(
  $sql$SELECT public.cancelar_orden_v1((SELECT order_id FROM _sec02_fx WHERE tag = 'open'), 'Hack pendiente')$sql$,
  '42501',
  NULL,
  'SEC-02 pendiente: cancelar_orden_v1 falla con 42501'
);

SELECT throws_ok(
  $sql$SELECT public.rechazar_solicitud_pedido_v1(1, 'Hack pendiente')$sql$,
  '42501',
  NULL,
  'SEC-02 pendiente: rechazar_solicitud_pedido_v1 falla con 42501'
);

RESET ROLE;
SELECT set_config('request.jwt.claim.sub', '', true);
SELECT set_config('request.jwt.claims', '{}', true);
SET LOCAL ROLE anon;

SELECT throws_ok(
  $sql$SELECT public.actualizar_estado_pago_orden_v1(1, 'pagado')$sql$,
  '42501',
  NULL,
  'SEC-02 anon: actualizar_estado_pago_orden_v1 falla con 42501'
);

SELECT throws_ok(
  $sql$SELECT public.actualizar_estado_pago_masivo_v1(ARRAY[1]::bigint[], 'pagado')$sql$,
  '42501',
  NULL,
  'SEC-02 anon: actualizar_estado_pago_masivo_v1 falla con 42501'
);

SELECT throws_ok(
  $sql$SELECT public.actualizar_estado_pedido_v1(1, 'confirmado')$sql$,
  '42501',
  NULL,
  'SEC-02 anon: actualizar_estado_pedido_v1 falla con 42501'
);

SELECT throws_ok(
  $sql$SELECT public.actualizar_estado_pedido_masivo_v1(ARRAY[1]::bigint[], 'confirmado')$sql$,
  '42501',
  NULL,
  'SEC-02 anon: actualizar_estado_pedido_masivo_v1 falla con 42501'
);

SELECT throws_ok(
  $sql$SELECT public.cancelar_orden_v1(1, 'Hack anon')$sql$,
  '42501',
  NULL,
  'SEC-02 anon: cancelar_orden_v1 falla con 42501'
);

SELECT throws_ok(
  $sql$SELECT public.rechazar_solicitud_pedido_v1(1, 'Hack anon')$sql$,
  '42501',
  NULL,
  'SEC-02 anon: rechazar_solicitud_pedido_v1 falla con 42501'
);

RESET ROLE;

-- --------------------------------------------------------------------------------------
-- 5. CERO REGRESIONES POS: MESERO (...0004), GERENTE (...0002) Y ADMIN (...0001)
-- --------------------------------------------------------------------------------------
SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-a000-000000000004', true);
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-a000-000000000004","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;

SELECT is(
  (public.abrir_turno_caja_v1(1, 500.00)->>'status'),
  'success',
  'SEC-02 mesero: abre turno en CAJA-01 para operar cobros POS'
);

SELECT is(
  (
    (public.actualizar_estado_pago_orden_v1(
      (SELECT order_id FROM _sec02_fx WHERE tag = 'open'),
      'pagado',
      4,
      25
    ))->>'total'
  )::numeric,
  225.00::numeric,
  'SEC-02 mesero: cobra orden abierta vía RPC recalculando total en servidor (200 + 25 = 225)'
);

-- Gerente (...0002): rechaza RPC sobre orden cancelada pero puede editar, cobrar masivo y cancelar pagada
SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-a000-000000000002', true);
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-a000-000000000002","role":"authenticated"}', true);

SELECT is(
  public.actualizar_estado_pago_orden_v1((SELECT order_id FROM _sec02_fx WHERE tag = 'canc'), 'reembolsado')->>'error_code',
  'ORDER_CANCELLED',
  'SEC-02 gerente: actualizar_estado_pago_orden_v1 rechaza orden ya cancelada (ORDER_CANCELLED)'
);

SELECT is(
  (
    public.agregar_items_orden_v1(
      (SELECT order_id FROM _sec02_fx WHERE tag = 'paid'),
      '[{"producto_id":101,"cantidad":1}]'::jsonb,
      NULL,
      NULL
    )->>'status'
  ),
  'success',
  'SEC-02 gerente: puede agregar productos a orden pagada sin regresión'
);

SELECT is(
  (
    public.actualizar_estado_pago_masivo_v1(
      ARRAY[(SELECT order_id FROM _sec02_fx WHERE tag = 'deliv')],
      'pagado'
    )->>'updated_count'
  )::int,
  1,
  'SEC-02 gerente: actualizar_estado_pago_masivo_v1 cobra correctamente orden entregada pendiente'
);

WITH canc_paid AS (
  SELECT public.cancelar_orden_v1(
    (SELECT order_id FROM _sec02_fx WHERE tag = 'paid'),
    'Devolución autorizada por gerencia'
  ) AS payload
)
SELECT ok(
  (
    SELECT (payload->>'status') = 'success'
       AND (payload->>'estado_pedido') = 'cancelado'
       AND (payload->>'estado_pago') = 'reembolsado'
    FROM canc_paid
  ),
  'SEC-02 gerente: cancelar_orden_v1 en orden pagada marca reembolsado evitando cancelado + pagado'
);

-- Admin (...0001): crea, entrega masivo y rechaza solicitud web sin regresión
SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-a000-000000000001', true);
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-a000-000000000001","role":"authenticated"}', true);

SELECT is(
  (
    public.actualizar_estado_pedido_masivo_v1(
      ARRAY[(SELECT order_id FROM _sec02_fx WHERE tag = 'open')],
      'entregado'
    )->>'updated_count'
  )::int,
  1,
  'SEC-02 admin: actualizar_estado_pedido_masivo_v1 marca entregado correctamente'
);

SELECT is(
  public.actualizar_estado_pago_orden_v1((SELECT order_id FROM _sec02_fx WHERE tag = 'refund'), 'pagado', 4, 0)->>'status',
  'success',
  'SEC-02 admin: puede pasar orden reembolsada a pagado'
);

SELECT is(
  public.actualizar_estado_pedido_v1((SELECT order_id FROM _sec02_fx WHERE tag = 'open'), 'pendiente')->>'status',
  'success',
  'SEC-02 admin: puede retroceder orden pagada/entregada a pendiente'
);

RESET ROLE;

-- Solicitud web pendiente sintética para probar rechazar_solicitud_pedido_v1 como mesero
INSERT INTO public.order_requests (id, request_code, estado, total, tipo_servicio_id)
OVERRIDING SYSTEM VALUE
VALUES (9901, 'REQ-SEC02-TEST', 'pending', 100.00, 2);

SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-a000-000000000004', true);
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-a000-000000000004","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;

SELECT is(
  public.rechazar_solicitud_pedido_v1(9901, 'Fuera de cobertura')->>'status',
  'success',
  'SEC-02 mesero: rechazar_solicitud_pedido_v1 rechaza solicitud pendiente vía RPC'
);

RESET ROLE;

SELECT is(
  (SELECT count(*)::int FROM public.orders WHERE estado_pedido = 'cancelado' AND estado_pago = 'pagado'),
  0,
  'SEC-02: cero órdenes quedan en estado contradictorio cancelado + pagado tras pruebas'
);

SELECT * FROM finish();
ROLLBACK;
