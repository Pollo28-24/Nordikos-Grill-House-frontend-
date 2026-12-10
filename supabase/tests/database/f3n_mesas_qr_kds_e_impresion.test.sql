-- ======================================================================================
-- TEST SUITE: f3n_mesas_qr_kds_e_impresion.test.sql
-- OBJETIVO:   Verificar Fase 3 - M2a y M2b:
--             - Advisors 0001/0006/0008/0011 en BD completa tras M2a+M2b
--             - Corte y backfill limpio (v_cola_kds vacía, archivado_historico excluido)
--             - Publicación supabase_realtime excluyendo mesas.token_qr
--             - Retrocompatibilidad de firmas viejas (orders_create_v1 7/11/13,
--               agregar_items_orden_v1 4/5, create_public_order_request_v1 9/10,
--               registrar_pago_orden_v1 3/4, cobrar_ordenes_masivo_v1 2/3)
--             - Ruteo multi-estación, ADICIONAL por rondas e idempotencia batch_request_id
--             - Liberación atómica multi-cuenta en mesas (cobrar sin cerrar -> entregado -> libre)
--             - QR público: rotar, rate limit, toggle operativo, mensaje unificado y anti-takeover
--             - KDS máquina de estados, retrocesos auditados y cola de impresión SKIP LOCKED
-- ======================================================================================

BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET search_path TO public, extensions, pg_catalog;

SELECT plan(77);

-- Fixtures temporales de sesión pgTAP
CREATE TEMP TABLE _f3n_fx (
  tag text PRIMARY KEY,
  id_val bigint,
  text_val text
);
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE _f3n_fx TO authenticated, anon;

-- Cliente autenticado sintético (...0013) para probar flujo QR con cuenta logueada
INSERT INTO auth.users (
  instance_id, id, aud, role, email, encrypted_password,
  email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
  created_at, updated_at, is_sso_user, is_anonymous
)
VALUES (
  '00000000-0000-0000-0000-000000000000'::uuid,
  '00000000-0000-4000-a000-000000000013'::uuid,
  'authenticated',
  'authenticated',
  'cliente.f3m2@nordikos-synthetic.test',
  '$2a$10$abcdefghijklmnopqrstuvABCDEFGHIJKLMNOPQRSTUVWXYZ01234',
  now(),
  '{"provider":"email","providers":["email"]}'::jsonb,
  '{"nombre_completo":"Cliente F3M2 QR"}'::jsonb,
  now(),
  now(),
  false,
  false
)
ON CONFLICT (id) DO NOTHING;

-- --------------------------------------------------------------------------------------
-- 1..4) ADVISORS GLOBALES TRAS M2a + M2b
-- --------------------------------------------------------------------------------------
SELECT is(
  (
    SELECT count(*)::int
    FROM pg_constraint c
    JOIN pg_class tbl ON tbl.oid = c.conrelid
    JOIN pg_namespace nsp ON nsp.oid = tbl.relnamespace
    WHERE c.contype = 'f'
      AND (
        (nsp.nspname = 'public' AND tbl.relname IN (
          'configuracion_operativa', 'zonas', 'estaciones_cocina', 'mesas', 'configuracion_impresion',
          'categorias', 'productos', 'orders', 'order_items', 'order_requests', 'tickets'
        ))
        OR (nsp.nspname = 'privado' AND tbl.relname = 'qr_lookup_rate_limit')
      )
      AND NOT EXISTS (
        SELECT 1
        FROM pg_index i
        WHERE i.indrelid = c.conrelid
          AND i.indisvalid
          AND i.indpred IS NULL
          AND (i.indkey::smallint[])[0:(array_length(c.conkey, 1) - 1)] = c.conkey
      )
  ),
  0,
  'F3-M2: Advisor 0001 = 0 FKs sin índice NO parcial en tablas F3'
);

SELECT is(
  (
    SELECT count(*)::int
    FROM (
      SELECT schemaname, tablename, cmd, role_name
      FROM pg_policies p,
           LATERAL unnest(p.roles) AS role_name
      WHERE schemaname = 'public'
        AND permissive = 'PERMISSIVE'
      GROUP BY 1, 2, 3, 4
      HAVING count(*) > 1
    ) dup
  ),
  0,
  'F3-M2: Advisor 0006 = 0 políticas permisivas duplicadas en public'
);

SELECT is(
  (
    SELECT count(*)::int
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relkind = 'r'
      AND c.relrowsecurity = true
      AND NOT EXISTS (
        SELECT 1 FROM pg_policies p
        WHERE p.schemaname = 'public' AND p.tablename = c.relname
      )
  ),
  0,
  'F3-M2: Advisor 0008 = 0 tablas RLS sin política en public'
);

SELECT is(
  (
    SELECT count(*)::int
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname IN ('public', 'privado')
      AND p.prokind = 'f'
      AND (
        p.proconfig IS NULL
        OR NOT EXISTS (SELECT 1 FROM unnest(p.proconfig) cfg WHERE cfg LIKE 'search_path=%')
      )
  ),
  0,
  'F3-M2: Advisor 0011 = 0 funciones con search_path mutable en public/privado'
);

-- --------------------------------------------------------------------------------------
-- 5..7) CORTE HISTÓRICO Y PUBLICACIÓN SUPABASE_REALTIME (Ajuste #8)
-- --------------------------------------------------------------------------------------
SELECT ok(
  (SELECT count(*) FROM public.v_cola_kds) = 0
  AND (SELECT count(*) FROM public.tickets WHERE estado_impresion = 'pendiente') = 0
  AND (SELECT count(*) FROM public.tickets WHERE estado_impresion = 'archivado_historico') >= 1,
  'F3-M2a corte: v_cola_kds vacía, 0 tickets pendientes y tickets previos archivados como archivado_historico'
);

SELECT is(
  (
    SELECT count(*)::int
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename IN ('mesas', 'tickets', 'kds_senales')
  ),
  3,
  'F3-M2b/M3 Ajuste #8: supabase_realtime incluye mesas, tickets y kds_senales'
);

SELECT ok(
  NOT ('token_qr' = ANY(
    COALESCE(
      (SELECT attnames FROM pg_publication_tables
       WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'mesas'),
      ARRAY[]::name[]
    )
  )),
  'F3-M2b Ajuste #8: token_qr está EXCLUIDO de las columnas Realtime de public.mesas'
);

-- --------------------------------------------------------------------------------------
-- 8..13) RBAC DE obtener_qr_mesas_v1 (Ajuste #6: exclusivo admin/gerente)
-- --------------------------------------------------------------------------------------
SET LOCAL ROLE anon;
SELECT throws_ok($sql$SELECT public.obtener_qr_mesas_v1()$sql$, '42501', NULL, 'F3-M2b Ajuste #6 anon: obtener_qr_mesas_v1 bloqueado (42501)');
RESET ROLE;

SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-a000-000000000013', true);
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-a000-000000000013","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
SELECT throws_ok($sql$SELECT public.obtener_qr_mesas_v1()$sql$, '42501', NULL, 'F3-M2b Ajuste #6 cliente: obtener_qr_mesas_v1 bloqueado (42501)');

SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-a000-000000000004', true);
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-a000-000000000004","role":"authenticated"}', true);
SELECT throws_ok($sql$SELECT public.obtener_qr_mesas_v1()$sql$, '42501', NULL, 'F3-M2b Ajuste #6 mesero: obtener_qr_mesas_v1 bloqueado (42501)');

SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-a000-000000000003', true);
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-a000-000000000003","role":"authenticated"}', true);
SELECT throws_ok($sql$SELECT public.obtener_qr_mesas_v1()$sql$, '42501', NULL, 'F3-M2b Ajuste #6 cajero: obtener_qr_mesas_v1 bloqueado (42501)');

SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-a000-000000000005', true);
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-a000-000000000005","role":"authenticated"}', true);
SELECT throws_ok($sql$SELECT public.obtener_qr_mesas_v1()$sql$, '42501', NULL, 'F3-M2b Ajuste #6 cocinero: obtener_qr_mesas_v1 bloqueado (42501)');

SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-a000-000000000002', true);
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-a000-000000000002","role":"authenticated"}', true);
SELECT ok(
  (public.obtener_qr_mesas_v1()->>'status') = 'success'
  AND jsonb_array_length(public.obtener_qr_mesas_v1()->'mesas') >= 10
  AND ((public.obtener_qr_mesas_v1()->'mesas'->0)->>'token_qr') IS NOT NULL,
  'F3-M2b Ajuste #6 gerente: obtener_qr_mesas_v1 devuelve listado completo con token_qr'
);

-- --------------------------------------------------------------------------------------
-- 14..16) ADMIN CATÁLOGO (visibilidad dual + estación + tiempo_preparacion_min)
-- --------------------------------------------------------------------------------------
SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-a000-000000000001', true);
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-a000-000000000001","role":"authenticated"}', true);

INSERT INTO _f3n_fx (tag, id_val, text_val)
SELECT
  'mesa_' || lower(m.numero),
  m.id,
  m.token_qr
FROM jsonb_to_recordset((public.obtener_qr_mesas_v1()->'mesas')) AS m(id bigint, numero text, token_qr text)
WHERE m.numero IN ('M1', 'M2', 'M3', 'M4', 'M5', 'M6');

WITH prod_bebida AS (
  SELECT ((public.admin_crear_producto_v1(
    jsonb_build_object(
      'categoria_id', 9,
      'nombre', 'Limonada Nórdica Test',
      'precio', 55,
      'price_type', 'simple',
      'disponible', true,
      'visible_pos', true,
      'visible_menu_web', true,
      'tiempo_preparacion_min', 4
    ),
    '[]'::jsonb
  )->'producto')->>'id')::bigint AS id_val
)
INSERT INTO _f3n_fx (tag, id_val)
SELECT 'prod_barra', id_val FROM prod_bebida;

SELECT ok(
  (
    SELECT p.categoria_id = 9 AND p.tiempo_preparacion_min = 4 AND p.visible_pos = true AND p.visible_menu_web = true
    FROM public.productos p
    WHERE p.id = (SELECT id_val FROM _f3n_fx WHERE tag = 'prod_barra')
  ),
  'F3-M2a admin_crear_producto_v1: crea bebida con visible_pos, visible_menu_web y tiempo_preparacion_min=4'
);

SELECT ok(
  ((public.admin_actualizar_producto_v1(
    (SELECT id_val FROM _f3n_fx WHERE tag = 'prod_barra'),
    jsonb_build_object(
      'categoria_id', 9,
      'estacion_cocina_id', (SELECT id FROM public.estaciones_cocina WHERE sucursal_id = 1 AND codigo = 'barra'),
      'nombre', 'Limonada Nórdica Test',
      'precio', 60,
      'price_type', 'simple',
      'disponible', true,
      'visible_pos', true,
      'visible_menu_web', true,
      'tiempo_preparacion_min', 5
    ),
    '[]'::jsonb
  )->'producto')->>'tiempo_preparacion_min')::int = 5,
  'F3-M2a admin_actualizar_producto_v1: asigna estacion_cocina_id explícito y actualiza SLA a 5 min'
);

SELECT is(
  (public.reencolar_ticket_impresion_v1(
    (SELECT id FROM public.tickets WHERE estado_impresion = 'archivado_historico' ORDER BY id LIMIT 1)
  ))->>'error_code',
  'TICKET_ARCHIVED',
  'F3-M2b: reencolar_ticket_impresion_v1 rechaza tickets en archivado_historico'
);

-- --------------------------------------------------------------------------------------
-- 17..26) RETROCOMPATIBILIDAD DE FIRMAS + RUTEO POR ESTACIÓN + RONDAS + IDEMPOTENCIA
-- --------------------------------------------------------------------------------------
SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-a000-000000000004', true);
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-a000-000000000004","role":"authenticated"}', true);

INSERT INTO _f3n_fx (tag, id_val)
SELECT 'turno_m2b', ((public.abrir_turno_caja_v1(1, 500.00, 1)->'turno_caja')->>'id')::bigint;

-- 17) Firma 7-arg (cola offline IndexedDB, Ajuste #2 + Decision #5)
WITH o7 AS (
  SELECT (public.orders_create_v1(
    NULL::bigint, 4::bigint, 1::bigint, 1::bigint, 0::numeric,
    '[{"producto_id":101,"cantidad":1}]'::jsonb,
    'f3-compat-7arg-1'
  )->>'order_id')::bigint AS id_val
)
INSERT INTO _f3n_fx (tag, id_val) SELECT 'ord_7arg', id_val FROM o7;

SELECT ok(
  (SELECT id_val FROM _f3n_fx WHERE tag = 'ord_7arg') IS NOT NULL
  AND (SELECT count(*) FROM public.tickets WHERE order_id = (SELECT id_val FROM _f3n_fx WHERE tag = 'ord_7arg') AND tipo = 'ticket_cocina' AND estado_impresion = 'pendiente') = 1,
  'F3-M2a Ajuste #2 + Decision #5: orders_create_v1(7 args offline) sigue operativa y encola ticket_cocina'
);

-- 18) Firma 11-arg en Para llevar (tipo 2) con 3 estaciones
WITH o11 AS (
  SELECT (public.orders_create_v1(
    NULL::bigint, 4::bigint, 2::bigint, 1::bigint, 0::numeric,
    jsonb_build_array(
      jsonb_build_object('producto_id', 101, 'cantidad', 1),
      jsonb_build_object('producto_id', 105, 'variante_id', 201, 'cantidad', 1),
      jsonb_build_object('producto_id', (SELECT id_val FROM _f3n_fx WHERE tag = 'prod_barra'), 'cantidad', 2)
    ),
    'f3-compat-11arg-2',
    'Para llevar 3 estaciones', NULL, NULL, NULL
  )->>'order_id')::bigint AS id_val
)
INSERT INTO _f3n_fx (tag, id_val) SELECT 'ord_11arg', id_val FROM o11;

SELECT ok(
  (SELECT count(*) FROM public.tickets WHERE order_id = (SELECT id_val FROM _f3n_fx WHERE tag = 'ord_11arg') AND tipo = 'ticket_cocina') = 3
  AND (SELECT count(*) FROM public.tickets WHERE order_id = (SELECT id_val FROM _f3n_fx WHERE tag = 'ord_11arg') AND tipo = 'ticket_llevar') = 1,
  'F3-M2a Confirmación #2: orders_create_v1(11 args) Para llevar emite 3 ticket_cocina (parrilla/cocina/barra) + 1 ticket_llevar'
);

-- 19) Firma 13-arg en M1 con producto 104 (visible_menu_web=false, visible_pos=true) y comensales=4
WITH o13 AS (
  SELECT (public.orders_create_v1(
    NULL::bigint, 4::bigint, 1::bigint, 1::bigint, 0::numeric,
    '[{"producto_id":104,"cantidad":1},{"producto_id":101,"cantidad":1}]'::jsonb,
    'f3-m1-c1-r1',
    'Cuenta 1 M1', 'M1', NULL, NULL,
    (SELECT id_val FROM _f3n_fx WHERE tag = 'mesa_m1'),
    4::smallint
  )->>'order_id')::bigint AS id_val
)
INSERT INTO _f3n_fx (tag, id_val) SELECT 'm1_ord1', id_val FROM o13;

SELECT ok(
  (SELECT o.mesa_id = (SELECT id_val FROM _f3n_fx WHERE tag = 'mesa_m1') AND o.numero_comensales = 4 FROM public.orders o WHERE o.id = (SELECT id_val FROM _f3n_fx WHERE tag = 'm1_ord1'))
  AND (SELECT m.estado FROM public.mesas m WHERE m.id = (SELECT id_val FROM _f3n_fx WHERE tag = 'mesa_m1')) = 'ocupada',
  'F3-M2a Decision #6/D4: orders_create_v1(13 args) permite prod 104 en POS, guarda mesa_id/comensales y ocupa M1'
);

-- 20) Replay idempotente con mismo client_request_id retorna idempotent = true
SELECT is(
  (public.orders_create_v1(
    NULL::bigint, 4::bigint, 1::bigint, 1::bigint, 0::numeric,
    '[{"producto_id":104,"cantidad":1},{"producto_id":101,"cantidad":1}]'::jsonb,
    'f3-m1-c1-r1',
    'Cuenta 1 M1', 'M1', NULL, NULL,
    (SELECT id_val FROM _f3n_fx WHERE tag = 'mesa_m1'),
    4::smallint
  )->>'idempotent')::boolean,
  true,
  'F3-M2a idempotencia: reintento de orders_create_v1 retorna idempotent = true'
);

-- 21..22) agregar_items_orden_v1 legacy (4 args) crea ronda 2 y ticket ADICIONAL
SELECT is(
  (public.agregar_items_orden_v1(
    (SELECT id_val FROM _f3n_fx WHERE tag = 'm1_ord1'),
    '[{"producto_id":105,"variante_id":201,"cantidad":1}]'::jsonb,
    'Nota ronda 2',
    0
  )->>'ronda')::int,
  2,
  'F3-M2a Decision #5: agregar_items_orden_v1 legacy (4 args) crea ronda 2'
);

SELECT ok(
  EXISTS (
    SELECT 1 FROM public.tickets t
    WHERE t.order_id = (SELECT id_val FROM _f3n_fx WHERE tag = 'm1_ord1')
      AND t.ronda = 2
      AND (t.payload_resumen->>'adicional')::boolean = true
  ),
  'F3-M2a Decision #5: ticket de ronda 2 queda marcado con payload adicional = true'
);

-- 23..25) Idempotencia por p_batch_request_id y segundo batch distinto (Ajuste #4)
SELECT is(
  (public.agregar_items_orden_v1(
    (SELECT id_val FROM _f3n_fx WHERE tag = 'm1_ord1'),
    jsonb_build_array(jsonb_build_object('producto_id', (SELECT id_val FROM _f3n_fx WHERE tag = 'prod_barra'), 'cantidad', 1)),
    NULL, NULL, 'batch-kds-unico-1'
  )->>'ronda')::int,
  3,
  'F3-M2a D3: primer llamado con batch_request_id crea ronda 3'
);

SELECT is(
  (public.agregar_items_orden_v1(
    (SELECT id_val FROM _f3n_fx WHERE tag = 'm1_ord1'),
    jsonb_build_array(jsonb_build_object('producto_id', (SELECT id_val FROM _f3n_fx WHERE tag = 'prod_barra'), 'cantidad', 1)),
    NULL, NULL, 'batch-kds-unico-1'
  )->>'idempotent')::boolean,
  true,
  'F3-M2a D3: replay con mismo p_batch_request_id retorna idempotent = true sin duplicar ronda ni ticket'
);

SELECT is(
  (public.agregar_items_orden_v1(
    (SELECT id_val FROM _f3n_fx WHERE tag = 'm1_ord1'),
    '[{"producto_id":102,"cantidad":1}]'::jsonb,
    NULL, NULL, 'batch-kds-distinto-2'
  )->>'ronda')::int,
  4,
  'F3-M2a Ajuste #4: segunda llamada agregar_items_orden_v1 con distinto batch_request_id crea ronda 4'
);

-- 26) Cancelar único ítem de ronda 4 marca estado_cocina='cancelado' y archiva ticket ronda 4
INSERT INTO _f3n_fx (tag, id_val)
SELECT 'item_ronda4', id
FROM public.order_items
WHERE order_id = (SELECT id_val FROM _f3n_fx WHERE tag = 'm1_ord1')
  AND ronda = 4
LIMIT 1;

SELECT is(
  (public.ajustar_cantidad_item_orden_v1(
    (SELECT id_val FROM _f3n_fx WHERE tag = 'm1_ord1'),
    (SELECT id_val FROM _f3n_fx WHERE tag = 'item_ronda4'),
    0,
    'Cliente se arrepintió de ronda 4'
  )->>'status'),
  'success',
  'F3-M2a D4: ajustar_cantidad_item_orden_v1(..., 0) retorna success'
);

SELECT ok(
  (SELECT estado_cocina FROM public.order_items WHERE id = (SELECT id_val FROM _f3n_fx WHERE tag = 'item_ronda4')) = 'cancelado'
  AND (SELECT estado_impresion FROM public.tickets WHERE order_id = (SELECT id_val FROM _f3n_fx WHERE tag = 'm1_ord1') AND ronda = 4 LIMIT 1) = 'archivado_historico',
  'F3-M2a D4: ítem cancelado queda estado_cocina=cancelado y su ticket pasa a archivado_historico'
);

-- --------------------------------------------------------------------------------------
-- 28..37) MÚLTIPLES CUENTAS EN MESA Y LIBERACIÓN ATÓMICA (D4 + Ajuste #4)
-- --------------------------------------------------------------------------------------

WITH m1o2 AS (
  SELECT (public.orders_create_v1(
    NULL::bigint, 4::bigint, 1::bigint, 1::bigint, 0::numeric,
    '[{"producto_id":101,"cantidad":1}]'::jsonb,
    'f3-m1-c2-r1',
    'Cuenta 2 M1', 'M1', NULL, NULL,
    (SELECT id_val FROM _f3n_fx WHERE tag = 'mesa_m1'),
    2::smallint
  )->>'order_id')::bigint AS id_val
)
INSERT INTO _f3n_fx (tag, id_val) SELECT 'm1_ord2', id_val FROM m1o2;

-- 28) Cobrar Cuenta 1 de M1 con firma vieja 3 args (p_cerrar_orden DEFAULT false)
SELECT is(
  (public.registrar_pago_orden_v1(
    (SELECT id_val FROM _f3n_fx WHERE tag = 'm1_ord1'),
    jsonb_build_array(jsonb_build_object('metodo_pago_id', 4, 'monto', (SELECT total FROM public.orders WHERE id = (SELECT id_val FROM _f3n_fx WHERE tag = 'm1_ord1')), 'propina', 0)),
    (SELECT id_val FROM _f3n_fx WHERE tag = 'turno_m2b')
  )->>'estado_pago'),
  'pagado',
  'F3-M2b Confirmación #3: registrar_pago_orden_v1(3 args, sin cerrar) liquida Cuenta 1'
);

SELECT ok(
  (SELECT estado_pedido FROM public.orders WHERE id = (SELECT id_val FROM _f3n_fx WHERE tag = 'm1_ord1')) = 'confirmado'
  AND (SELECT estado FROM public.mesas WHERE id = (SELECT id_val FROM _f3n_fx WHERE tag = 'mesa_m1')) = 'ocupada',
  'F3-M2b Confirmación #3: Cuenta 1 sin cerrar sigue confirmado y mesa M1 ocupada'
);

-- 30) Entregar Cuenta 1 mientras Cuenta 2 sigue abierta -> M1 SIGUE ocupada (multi-cuenta)
SELECT is(
  public.actualizar_estado_pedido_v1((SELECT id_val FROM _f3n_fx WHERE tag = 'm1_ord1'), 'entregado')->>'status',
  'success',
  'F3-M2b D4 multi-cuenta: entrega Cuenta 1 de M1'
);

SELECT is(
  (SELECT estado FROM public.mesas WHERE id = (SELECT id_val FROM _f3n_fx WHERE tag = 'mesa_m1')),
  'ocupada',
  'F3-M2b D4 multi-cuenta: M1 NO se libera mientras Cuenta 2 sigue activa'
);

-- 32) Cobrar Cuenta 2 con 4 args p_cerrar_orden = true -> cierra Cuenta 2 y libera M1 atómicamente
SELECT is(
  public.registrar_pago_orden_v1(
    (SELECT id_val FROM _f3n_fx WHERE tag = 'm1_ord2'),
    jsonb_build_array(jsonb_build_object('metodo_pago_id', 4, 'monto', 100.00, 'propina', 0)),
    (SELECT id_val FROM _f3n_fx WHERE tag = 'turno_m2b'),
    true
  )->>'estado_pedido',
  'entregado',
  'F3-M2b D4: cobrar última cuenta con p_cerrar_orden=true la marca entregado'
);

SELECT ok(
  (SELECT estado FROM public.mesas WHERE id = (SELECT id_val FROM _f3n_fx WHERE tag = 'mesa_m1')) = 'disponible'
  AND (SELECT orden_actual_id FROM public.mesas WHERE id = (SELECT id_val FROM _f3n_fx WHERE tag = 'mesa_m1')) IS NULL,
  'F3-M2b D4: al cobrar última cuenta con p_cerrar_orden=true, M1 se libera atómicamente a disponible'
);

-- 34..35) Ajuste #4: orden única en M2 -> cobro SIN cerrar -> luego 'entregado' -> M2 libre
WITH m2o AS (
  SELECT (public.orders_create_v1(
    NULL::bigint, 4::bigint, 1::bigint, 1::bigint, 0::numeric,
    '[{"producto_id":101,"cantidad":1}]'::jsonb,
    'f3-m2-ajuste4', 'Cuenta M2 Ajuste4', 'M2', NULL, NULL,
    (SELECT id_val FROM _f3n_fx WHERE tag = 'mesa_m2'), 2::smallint
  )->>'order_id')::bigint AS id_val
)
INSERT INTO _f3n_fx (tag, id_val) SELECT 'm2_ord', id_val FROM m2o;

SELECT is(
  public.registrar_pago_orden_v1(
    (SELECT id_val FROM _f3n_fx WHERE tag = 'm2_ord'),
    '[{"metodo_pago_id":4,"monto":100,"propina":0}]'::jsonb,
    (SELECT id_val FROM _f3n_fx WHERE tag = 'turno_m2b'),
    false
  )->>'estado_pago',
  'pagado',
  'F3-M2b Ajuste #4: cobro sin cerrar deja orden pagada'
);

SELECT ok(
  (SELECT estado FROM public.mesas WHERE id = (SELECT id_val FROM _f3n_fx WHERE tag = 'mesa_m2')) = 'ocupada'
  AND (public.actualizar_estado_pedido_v1((SELECT id_val FROM _f3n_fx WHERE tag = 'm2_ord'), 'entregado')->>'estado_pedido') = 'entregado',
  'F3-M2b Ajuste #4: M2 sigue ocupada hasta marcar orden entregado'
);

SELECT is(
  (SELECT estado FROM public.mesas WHERE id = (SELECT id_val FROM _f3n_fx WHERE tag = 'mesa_m2')),
  'disponible',
  'F3-M2b Ajuste #4: tras marcar entregado, M2 pasa atómicamente a disponible'
);

-- 37) cobrar_ordenes_masivo_v1(3 args p_cerrar_ordenes=true) libera M4
WITH m4o AS (
  SELECT (public.orders_create_v1(
    NULL::bigint, 4::bigint, 1::bigint, 1::bigint, 0::numeric,
    '[{"producto_id":101,"cantidad":1}]'::jsonb,
    'f3-m4-masivo', 'Cuenta M4 Masivo', 'M4', NULL, NULL,
    (SELECT id_val FROM _f3n_fx WHERE tag = 'mesa_m4'), 2::smallint
  )->>'order_id')::bigint AS id_val
)
INSERT INTO _f3n_fx (tag, id_val) SELECT 'm4_ord', id_val FROM m4o;

SELECT is(
  (public.cobrar_ordenes_masivo_v1(
    ARRAY[(SELECT id_val FROM _f3n_fx WHERE tag = 'm4_ord')],
    (SELECT id_val FROM _f3n_fx WHERE tag = 'turno_m2b'),
    true
  )->>'updated_count')::int,
  1,
  'F3-M2b: cobrar_ordenes_masivo_v1(..., p_cerrar_ordenes=true) cobra orden en M4'
);

SELECT is(
  (SELECT estado FROM public.mesas WHERE id = (SELECT id_val FROM _f3n_fx WHERE tag = 'mesa_m4')),
  'disponible',
  'F3-M2b: cobrar_ordenes_masivo_v1 con p_cerrar_ordenes=true libera M4 a disponible'
);

-- 39..41) cambiar_servicio_o_mesa_orden_v1 mueve ocupación M2 -> M3 -> Para llevar (M3 libre)
WITH mv AS (
  SELECT (public.orders_create_v1(
    NULL::bigint, 4::bigint, 1::bigint, 1::bigint, 0::numeric,
    '[{"producto_id":101,"cantidad":1}]'::jsonb,
    'f3-m2-move', 'Orden movible', 'M2', NULL, NULL,
    (SELECT id_val FROM _f3n_fx WHERE tag = 'mesa_m2'), 3::smallint
  )->>'order_id')::bigint AS id_val
)
INSERT INTO _f3n_fx (tag, id_val) SELECT 'move_ord', id_val FROM mv;

SELECT ok(
  (public.cambiar_estado_mesa_manual_v1((SELECT id_val FROM _f3n_fx WHERE tag = 'mesa_m2'), 'limpieza')->>'error_code') = 'TABLE_HAS_ACTIVE_ORDERS'
  AND (public.cambiar_servicio_o_mesa_orden_v1((SELECT id_val FROM _f3n_fx WHERE tag = 'move_ord'), 1, (SELECT id_val FROM _f3n_fx WHERE tag = 'mesa_m3'))->>'status') = 'success',
  'F3-M2b D4: bloquea cambio manual con orden activa y mueve orden M2 -> M3 vía RPC'
);

SELECT ok(
  (SELECT estado FROM public.mesas WHERE id = (SELECT id_val FROM _f3n_fx WHERE tag = 'mesa_m2')) = 'disponible'
  AND (SELECT estado FROM public.mesas WHERE id = (SELECT id_val FROM _f3n_fx WHERE tag = 'mesa_m3')) = 'ocupada'
  AND (public.cambiar_servicio_o_mesa_orden_v1((SELECT id_val FROM _f3n_fx WHERE tag = 'move_ord'), 2, NULL)->>'status') = 'success',
  'F3-M2b D4: mover a M3 liberó M2 y cambiar a Para llevar ejecuta limpio'
);

SELECT is(
  (SELECT estado FROM public.mesas WHERE id = (SELECT id_val FROM _f3n_fx WHERE tag = 'mesa_m3')),
  'disponible',
  'F3-M2b D4: tras cambiar orden a Para llevar, M3 queda disponible'
);

-- 42) cancelar_orden_v1 sobre orden en M6 libera mesa M6 y cancela ítems en KDS
WITH m6o AS (
  SELECT (public.orders_create_v1(
    NULL::bigint, 4::bigint, 1::bigint, 1::bigint, 0::numeric,
    '[{"producto_id":101,"cantidad":1}]'::jsonb,
    'f3-m6-cancel', 'Orden M6 cancel', 'M6', NULL, NULL,
    (SELECT id_val FROM _f3n_fx WHERE tag = 'mesa_m6'), 2::smallint
  )->>'order_id')::bigint AS id_val
)
INSERT INTO _f3n_fx (tag, id_val) SELECT 'm6_ord', id_val FROM m6o;

SELECT is(
  public.cancelar_orden_v1((SELECT id_val FROM _f3n_fx WHERE tag = 'm6_ord'), 'Mesa se retiró antes de cocina')->>'status',
  'success',
  'F3-M2a D4: cancelar_orden_v1 sobre orden en M6 retorna success'
);

SELECT ok(
  (SELECT estado FROM public.mesas WHERE id = (SELECT id_val FROM _f3n_fx WHERE tag = 'mesa_m6')) = 'disponible'
  AND NOT EXISTS (SELECT 1 FROM public.v_cola_kds WHERE order_id = (SELECT id_val FROM _f3n_fx WHERE tag = 'm6_ord')),
  'F3-M2a D4: tras cancelar_orden_v1, M6 queda disponible e ítems desaparecen de v_cola_kds'
);

-- --------------------------------------------------------------------------------------
-- 44..51) MENÚ QR PÚBLICO, ROTACIÓN, RATE LIMIT, TOGGLE OPERATIVO Y ANTI-TAKEOVER (D5)
-- --------------------------------------------------------------------------------------
SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-a000-000000000001', true);
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-a000-000000000001","role":"authenticated"}', true);

SELECT is(
  public.cambiar_estado_mesa_manual_v1((SELECT id_val FROM _f3n_fx WHERE tag = 'mesa_m3'), 'fuera_servicio')->>'estado',
  'fuera_servicio',
  'F3-M2b: admin cambia M3 libre a fuera_servicio'
);

WITH rotated AS (
  SELECT public.rotar_token_qr_mesa_v1((SELECT id_val FROM _f3n_fx WHERE tag = 'mesa_m5')) AS j
)
INSERT INTO _f3n_fx (tag, text_val)
SELECT 'm5_token_nuevo', j->>'token_qr' FROM rotated;

SELECT set_config('request.headers', '{"x-forwarded-for":"203.0.113.88"}', true);
SET LOCAL ROLE anon;

SELECT ok(
  (public.resolver_mesa_por_token_qr((SELECT text_val FROM _f3n_fx WHERE tag = 'm5_token_nuevo'))->>'status') = 'success'
  AND ((public.resolver_mesa_por_token_qr((SELECT text_val FROM _f3n_fx WHERE tag = 'm5_token_nuevo'))->'mesa')->>'numero') = 'M5',
  'F3-M2b D5: resolver_mesa_por_token_qr resuelve M5 tras rotación con token válido'
);

SELECT ok(
  (public.resolver_mesa_por_token_qr((SELECT text_val FROM _f3n_fx WHERE tag = 'mesa_m5'))->>'error_code') = 'TABLE_NOT_FOUND'
  AND (public.resolver_mesa_por_token_qr('token-totalmente-invalido')->>'error_code') = 'TABLE_NOT_FOUND'
  AND (public.resolver_mesa_por_token_qr((SELECT text_val FROM _f3n_fx WHERE tag = 'mesa_m3'))->>'error_code') = 'TABLE_NOT_FOUND'
  AND (public.resolver_mesa_por_token_qr((SELECT text_val FROM _f3n_fx WHERE tag = 'mesa_m5'))->>'message')
      = (public.resolver_mesa_por_token_qr('token-totalmente-invalido')->>'message')
  AND (public.resolver_mesa_por_token_qr('token-totalmente-invalido')->>'message')
      = (public.resolver_mesa_por_token_qr((SELECT text_val FROM _f3n_fx WHERE tag = 'mesa_m3'))->>'message'),
  'F3-M2b Ajuste #7: token rotado, inválido y mesa fuera_servicio retornan idéntico TABLE_NOT_FOUND y message'
);

-- Rate limit > 30 consultas/minuto en bucket 203.0.113.77 con MATERIALIZED para forzar 31 invocaciones reales
SELECT set_config('request.headers', '{"x-forwarded-for":"203.0.113.77"}', true);
SELECT is(
  (
    WITH hits AS MATERIALIZED (
      SELECT g, public.resolver_mesa_por_token_qr('probe-rate-limit') AS res
      FROM generate_series(1, 31) g
    )
    SELECT res->>'error_code' FROM hits WHERE g = 31
  ),
  'QR_RATE_LIMITED',
  'F3-M2b Ajuste #7: resolver_mesa_por_token_qr aplica rate limit (>30 fallos/min por IP)'
);

-- NAT / Wi-Fi del restaurante: 40 escaneos VÁLIDOS desde la misma IP en 1 min NO se bloquean
SELECT set_config('request.headers', '{"x-forwarded-for":"203.0.113.99"}', true);
SELECT is(
  (
    WITH ok_hits AS MATERIALIZED (
      SELECT g, public.resolver_mesa_por_token_qr((SELECT text_val FROM _f3n_fx WHERE tag = 'm5_token_nuevo')) AS res
      FROM generate_series(1, 40) g
    )
    SELECT count(*)::int FROM ok_hits WHERE res->>'status' = 'success'
  ),
  40,
  'F3-M2b NAT Wi-Fi: 40 escaneos QR válidos desde la misma IP NO disparan QR_RATE_LIMITED'
);

-- Purga automática de ventanas vencidas (>15 min) en privado.qr_lookup_rate_limit
RESET ROLE;
INSERT INTO privado.qr_lookup_rate_limit (bucket_key, window_start, hits)
VALUES ('ip:expired-probe', now() - interval '20 minutes', 25)
ON CONFLICT (bucket_key, window_start) DO NOTHING;

SET LOCAL ROLE anon;
SELECT set_config('request.headers', '{"x-forwarded-for":"203.0.113.99"}', true);
SELECT is(
  public.resolver_mesa_por_token_qr((SELECT text_val FROM _f3n_fx WHERE tag = 'm5_token_nuevo'))->>'status',
  'success',
  'F3-M2b purga rate limit: invocación válida como anon ejecuta limpieza de ventanas vencidas'
);
RESET ROLE;
SELECT is(
  (SELECT count(*)::int FROM privado.qr_lookup_rate_limit WHERE bucket_key = 'ip:expired-probe'),
  0,
  'F3-M2b purga rate limit: filas vencidas (>15 min) quedaron eliminadas de privado.qr_lookup_rate_limit'
);
SET LOCAL ROLE anon;

SELECT set_config('request.headers', '{"x-forwarded-for":"203.0.113.88"}', true);

SELECT is(
  public.create_public_order_request_v1(
    '{"nombre":"Web Test","telefono":"5512345678"}'::jsonb,
    2, NULL, NULL, NULL, NULL, 4, NULL,
    '[{"producto_id":104,"cantidad":1}]'::jsonb
  )->>'error_code',
  'PRODUCT_NOT_AVAILABLE',
  'F3-M2b D6: create_public_order_request_v1 rechaza producto 104 (visible_menu_web=false)'
);

SELECT is(
  public.create_public_order_request_v1(
    '{"nombre":"Web Legacy 9","telefono":"5512345679"}'::jsonb,
    2, NULL, NULL, NULL, 'Sin p_mesa_token', 4, NULL,
    '[{"producto_id":101,"cantidad":1}]'::jsonb
  )->>'status',
  'success',
  'F3-M2b Decision #5: create_public_order_request_v1(9 args legacy) sigue operativa'
);

RESET ROLE;
SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-a000-000000000004', true);
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-a000-000000000004","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
SELECT throws_ok($sql$SELECT public.actualizar_configuracion_operativa_v1(true, false, 'Cocina cerrada')$sql$, '42501', NULL, 'F3-M2b D1: mesero no puede cambiar configuracion_operativa');

SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-a000-000000000001', true);
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-a000-000000000001","role":"authenticated"}', true);
SELECT is(
  public.actualizar_configuracion_operativa_v1(true, false, 'Cerrado QR temporalmente')->>'status',
  'success',
  'F3-M2b D1: admin desactiva pedidos_qr_activos en configuracion_operativa'
);

RESET ROLE;
SET LOCAL ROLE anon;
SELECT ok(
  (public.resolver_mesa_por_token_qr((SELECT text_val FROM _f3n_fx WHERE tag = 'm5_token_nuevo'))->>'error_code') = 'QR_ORDERS_DISABLED'
  AND (public.create_public_order_request_v1(
    '{"nombre":"QR Bloqueado","telefono":"5512345670"}'::jsonb,
    1, NULL, NULL, NULL, NULL, 4, NULL,
    '[{"producto_id":101,"cantidad":1}]'::jsonb,
    (SELECT text_val FROM _f3n_fx WHERE tag = 'm5_token_nuevo')
  )->>'error_code') = 'QR_ORDERS_DISABLED',
  'F3-M2b D1: pedidos_qr_activos=false bloquea tanto resolver_mesa_por_token_qr como create_public_order_request_v1'
);

RESET ROLE;
SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-a000-000000000001', true);
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-a000-000000000001","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
SELECT is(
  public.actualizar_configuracion_operativa_v1(true, true, NULL)->>'status',
  'success',
  'F3-M2b D1: admin reactiva pedidos_qr_activos'
);

-- Cliente autenticado (...0013) envía solicitud QR con spoofing (tipo 3, M99-SPOOF)
SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-a000-000000000013', true);
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-a000-000000000013","role":"authenticated"}', true);

WITH qr_req AS (
  SELECT public.create_public_order_request_v1(
    '{"nombre":"Cliente F3M2 QR","telefono":"5599990013"}'::jsonb,
    3, 'M99-SPOOF', 'Calle Falsa 123', NULL, 'Pedido desde QR M5', 4, NULL,
    jsonb_build_array(
      jsonb_build_object('producto_id', 101, 'cantidad', 1),
      jsonb_build_object('producto_id', (SELECT id_val FROM _f3n_fx WHERE tag = 'prod_barra'), 'cantidad', 1)
    ),
    (SELECT text_val FROM _f3n_fx WHERE tag = 'm5_token_nuevo')
  ) AS res
)
INSERT INTO _f3n_fx (tag, id_val)
SELECT 'qr_req_1', (res->>'request_id')::bigint FROM qr_req;

-- Verificar fila guardada como superuser/admin (sin sesgar por RLS de cliente)
RESET ROLE;
SELECT ok(
  EXISTS (
    SELECT 1
    FROM public.order_requests r
    JOIN public.clientes c ON c.id = r.cliente_id
    WHERE r.id = (SELECT id_val FROM _f3n_fx WHERE tag = 'qr_req_1')
      AND r.estado = 'pending'
      AND r.origen_qr = true
      AND r.tipo_servicio_id = 1
      AND r.mesa_id = (SELECT id_val FROM _f3n_fx WHERE tag = 'mesa_m5')
      AND r.numero_mesa = 'M5'
      AND r.direccion_entrega IS NULL
      AND c.usuario_id = '00000000-0000-4000-a000-000000000013'::uuid
  ),
  'F3-M2b D5: pedido QR entra pending, fuerza mesa M5 y conserva vínculo cliente F1-2C-M2'
);

-- Mesero (...0004) acepta solicitud QR y rechaza solicitud secundaria
SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-a000-000000000004', true);
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-a000-000000000004","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;

WITH acc AS (
  SELECT public.accept_order_request((SELECT id_val FROM _f3n_fx WHERE tag = 'qr_req_1'), 4, 1) AS res
)
INSERT INTO _f3n_fx (tag, id_val)
SELECT 'qr_acc_ord', (res->>'order_id')::bigint FROM acc;

SELECT ok(
  (SELECT id_val FROM _f3n_fx WHERE tag = 'qr_acc_ord') IS NOT NULL
  AND (SELECT estado FROM public.mesas WHERE id = (SELECT id_val FROM _f3n_fx WHERE tag = 'mesa_m5')) = 'ocupada'
  AND (SELECT revisado_por = '00000000-0000-4000-a000-000000000004'::uuid AND revisado_en IS NOT NULL FROM public.order_requests WHERE id = (SELECT id_val FROM _f3n_fx WHERE tag = 'qr_req_1'))
  AND (SELECT count(*) FROM public.tickets WHERE order_id = (SELECT id_val FROM _f3n_fx WHERE tag = 'qr_acc_ord') AND tipo = 'ticket_cocina') = 2,
  'F3-M2b D5: accept_order_request puebla revisado_por/en, ocupa M5 y encola 2 ticket_cocina'
);

RESET ROLE;
SET LOCAL ROLE anon;
WITH rej_req AS (
  SELECT (public.create_public_order_request_v1(
    '{"nombre":"Para Rechazo","telefono":"5512340099"}'::jsonb,
    2, NULL, NULL, NULL, NULL, 4, NULL,
    '[{"producto_id":101,"cantidad":1}]'::jsonb
  )->>'request_id')::bigint AS id_val
)
INSERT INTO _f3n_fx (tag, id_val) SELECT 'qr_req_rej', id_val FROM rej_req;

RESET ROLE;
SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-a000-000000000004', true);
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-a000-000000000004","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;

SELECT is(
  public.rechazar_solicitud_pedido_v1((SELECT id_val FROM _f3n_fx WHERE tag = 'qr_req_rej'), 'Fuera de cobertura')->>'status',
  'success',
  'F3-M2b D5: rechazar_solicitud_pedido_v1 retorna success'
);

SELECT ok(
  (SELECT revisado_por = '00000000-0000-4000-a000-000000000004'::uuid AND revisado_en IS NOT NULL AND motivo_rechazo = 'Fuera de cobertura'
   FROM public.order_requests WHERE id = (SELECT id_val FROM _f3n_fx WHERE tag = 'qr_req_rej')),
  'F3-M2b D5: rechazar_solicitud_pedido_v1 puebla revisado_por, revisado_en y motivo_rechazo'
);

-- --------------------------------------------------------------------------------------
-- 52..57) KDS EN VIVO (obtener_cola_kds_v1, transiciones, retrocesos auditados)
-- --------------------------------------------------------------------------------------
SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-a000-000000000005', true);
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-a000-000000000005","role":"authenticated"}', true);

SELECT ok(
  (public.obtener_cola_kds_v1('barra', false)->>'status') = 'success'
  AND EXISTS (
    SELECT 1
    FROM jsonb_array_elements(public.obtener_cola_kds_v1('barra', false)->'items') it
    WHERE (it->>'order_id')::bigint = (SELECT id_val FROM _f3n_fx WHERE tag = 'qr_acc_ord')
      AND it->>'estacion_codigo' = 'barra'
      AND NOT (it ? 'total')
      AND NOT (it ? 'precio_unitario')
      AND NOT (it ? 'telefono')
  ),
  'F3-M2b Ajuste #9: obtener_cola_kds_v1(barra) filtra ítems de barra sin precios ni PII'
);

INSERT INTO _f3n_fx (tag, id_val)
SELECT
  CASE WHEN (it->>'estacion_codigo') = 'barra' THEN 'kds_item_barra' ELSE 'kds_item_parrilla' END,
  (it->>'item_id')::bigint
FROM jsonb_array_elements(public.obtener_cola_kds_v1(NULL, false)->'items') it
WHERE (it->>'order_id')::bigint = (SELECT id_val FROM _f3n_fx WHERE tag = 'qr_acc_ord');

SELECT ok(
  (public.kds_avanzar_estado_item_v1((SELECT id_val FROM _f3n_fx WHERE tag = 'kds_item_parrilla'), 'en_preparacion')->>'estado_cocina') = 'en_preparacion'
  AND (public.kds_avanzar_estado_item_v1((SELECT id_val FROM _f3n_fx WHERE tag = 'kds_item_parrilla'), 'listo')->>'orden_completa_lista')::boolean = false,
  'F3-M2b KDS: cocinero avanza pendiente -> en_preparacion -> listo y detecta orden incompleta'
);

SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-a000-000000000004', true);
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-a000-000000000004","role":"authenticated"}', true);
SELECT is(
  public.kds_avanzar_estado_item_v1((SELECT id_val FROM _f3n_fx WHERE tag = 'kds_item_parrilla'), 'en_preparacion', 'Prueba mesero')->>'error_code',
  'FORBIDDEN_KDS_ROLLBACK',
  'F3-M2b Ajuste #3: mesero bloqueado al intentar retroceder estado KDS'
);

SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-a000-000000000005', true);
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-a000-000000000005","role":"authenticated"}', true);
SELECT is(
  public.kds_avanzar_estado_item_v1((SELECT id_val FROM _f3n_fx WHERE tag = 'kds_item_parrilla'), 'en_preparacion', 'Faltó término carbón')->>'estado_cocina',
  'en_preparacion',
  'F3-M2b Ajuste #3: cocinero puede retroceder listo -> en_preparacion'
);

-- Auditoría y eventos_pedido verificados con privilegio superuser tras el retroceso
RESET ROLE;
SELECT ok(
  EXISTS (
    SELECT 1 FROM public.registros_auditoria ra
    WHERE ra.tabla = 'order_items'
      AND ra.registro_id = (SELECT id_val FROM _f3n_fx WHERE tag = 'kds_item_parrilla')::text
      AND ra.motivo = 'Faltó término carbón'
  )
  AND EXISTS (
    SELECT 1 FROM public.eventos_pedido ep
    WHERE ep.order_id = (SELECT id_val FROM _f3n_fx WHERE tag = 'qr_acc_ord')
      AND ep.tipo_evento = 'kds_estado_retrocedido'
  ),
  'F3-M2b Ajuste #3: retroceso KDS quedó auditado en registros_auditoria y eventos_pedido'
);

SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-a000-000000000005', true);
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-a000-000000000005","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;

SELECT ok(
  (public.kds_avanzar_estado_item_v1((SELECT id_val FROM _f3n_fx WHERE tag = 'kds_item_parrilla'), 'listo')->>'status') = 'success'
  AND (public.kds_avanzar_ronda_estacion_v1((SELECT id_val FROM _f3n_fx WHERE tag = 'qr_acc_ord'), 1, 'barra', 'listo')->>'orden_completa_lista')::boolean = true,
  'F3-M2b KDS: al quedar listos parrilla y barra en ronda 1, orden_completa_lista devuelve true'
);

SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-a000-000000000004', true);
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-a000-000000000004","role":"authenticated"}', true);
SELECT ok(
  (public.kds_avanzar_estado_item_v1((SELECT id_val FROM _f3n_fx WHERE tag = 'kds_item_parrilla'), 'servido')->>'estado_cocina') = 'servido'
  AND (public.kds_avanzar_estado_item_v1((SELECT id_val FROM _f3n_fx WHERE tag = 'kds_item_parrilla'), 'listo')->>'error_code') = 'INVALID_STATE_TRANSITION',
  'F3-M2b Ajuste #3: servido es terminal y bloquea retrocesos posteriores'
);

-- --------------------------------------------------------------------------------------
-- 58..60+) COLA CONFIABLE DE IMPRESIÓN (SKIP LOCKED, LEASE, RAWBT 'enviado', ERROR/REENCOLAR)
-- --------------------------------------------------------------------------------------
INSERT INTO _f3n_fx (tag, id_val)
SELECT 'tck_parrilla', t.id
FROM public.tickets t
JOIN public.estaciones_cocina ec ON ec.id = t.estacion_cocina_id
WHERE t.order_id = (SELECT id_val FROM _f3n_fx WHERE tag = 'qr_acc_ord')
  AND ec.codigo = 'parrilla'
LIMIT 1;

INSERT INTO _f3n_fx (tag, id_val)
SELECT 'tck_llevar', t.id
FROM public.tickets t
WHERE t.order_id = (SELECT id_val FROM _f3n_fx WHERE tag = 'ord_11arg')
  AND t.tipo = 'ticket_llevar'
LIMIT 1;

WITH cl AS (
  SELECT public.reclamar_tickets_impresion_v1('parrilla', ARRAY['ticket_cocina'], 50, 120) AS res
)
SELECT ok(
  (res->>'status') = 'success'
  AND EXISTS (
    SELECT 1 FROM jsonb_array_elements(res->'tickets') t
    WHERE (t->>'id')::bigint = (SELECT id_val FROM _f3n_fx WHERE tag = 'tck_parrilla')
      AND (t->>'intentos_impresion')::int = 1
  )
  AND NOT EXISTS (
    SELECT 1 FROM jsonb_array_elements(res->'tickets') t
    WHERE t->>'tipo' = 'ticket_llevar'
  ),
  'F3-M2b impresión: reclamar_tickets_impresion_v1(parrilla) reclama solo tickets parrilla e inicia intentos=1'
)
FROM cl;

SELECT ok(
  NOT EXISTS (
    SELECT 1
    FROM jsonb_array_elements(public.reclamar_tickets_impresion_v1('parrilla', ARRAY['ticket_cocina'], 50, 120)->'tickets') t
    WHERE (t->>'id')::bigint = (SELECT id_val FROM _f3n_fx WHERE tag = 'tck_parrilla')
  ),
  'F3-M2b impresión: ticket reclamado dentro del lease queda oculto a reclamos concurrentes/sucesivos'
);

RESET ROLE;
UPDATE public.tickets
SET reclamado_en = now() - interval '5 minutes'
WHERE id = (SELECT id_val FROM _f3n_fx WHERE tag = 'tck_parrilla');

SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-a000-000000000003', true);
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-a000-000000000003","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;

SELECT ok(
  EXISTS (
    SELECT 1
    FROM jsonb_array_elements(public.reclamar_tickets_impresion_v1('parrilla', ARRAY['ticket_cocina'], 50, 60)->'tickets') t
    WHERE (t->>'id')::bigint = (SELECT id_val FROM _f3n_fx WHERE tag = 'tck_parrilla')
      AND (t->>'intentos_impresion')::int = 2
  ),
  'F3-M2b impresión: reclamar_tickets_impresion_v1 libera reclamos con lease expirado (intentos=2)'
);

SELECT ok(
  (public.confirmar_ticket_impreso_v1(ARRAY[(SELECT id_val FROM _f3n_fx WHERE tag = 'tck_parrilla')], 'rawbt', 'enviado')->>'estado_impresion') = 'enviado'
  AND (public.confirmar_ticket_impreso_v1(ARRAY[(SELECT id_val FROM _f3n_fx WHERE tag = 'tck_llevar')], 'bluetooth', 'impreso')->>'estado_impresion') = 'impreso',
  'F3-M2b D3: confirmar_ticket_impreso_v1 retorna enviado para RawBT e impreso para Bluetooth'
);

SELECT ok(
  (SELECT estado_impresion = 'enviado' AND impreso = false AND transporte_usado = 'rawbt'
   FROM public.tickets WHERE id = (SELECT id_val FROM _f3n_fx WHERE tag = 'tck_parrilla'))
  AND (SELECT estado_impresion = 'impreso' AND impreso = true AND transporte_usado = 'bluetooth'
       FROM public.tickets WHERE id = (SELECT id_val FROM _f3n_fx WHERE tag = 'tck_llevar')),
  'F3-M2b D3: filas confirmadas reflejan impreso=false para RawBT e impreso=true para Bluetooth'
);

SELECT is(
  public.reportar_error_impresion_v1((SELECT id_val FROM _f3n_fx WHERE tag = 'tck_parrilla'), 'Sin papel', 'bluetooth')->>'estado_impresion',
  'error',
  'F3-M2b impresión: reportar_error_impresion_v1 retorna estado error'
);

SELECT is(
  (SELECT ultimo_error FROM public.tickets WHERE id = (SELECT id_val FROM _f3n_fx WHERE tag = 'tck_parrilla')),
  'Sin papel',
  'F3-M2b impresión: reportar_error_impresion_v1 persiste ultimo_error'
);

SELECT is(
  public.reencolar_ticket_impresion_v1((SELECT id_val FROM _f3n_fx WHERE tag = 'tck_parrilla'))->>'estado_impresion',
  'pendiente',
  'F3-M2b impresión: reencolar_ticket_impresion_v1 devuelve estado pendiente'
);

SELECT is(
  (SELECT estado_impresion FROM public.tickets WHERE id = (SELECT id_val FROM _f3n_fx WHERE tag = 'tck_parrilla')),
  'pendiente',
  'F3-M2b impresión: ticket reencolado queda persistido como pendiente en tabla'
);

SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-a000-000000000013', true);
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-a000-000000000013","role":"authenticated"}', true);
SELECT throws_ok($sql$SELECT public.obtener_cola_kds_v1()$sql$, '42501', NULL, 'F3-M2b cliente: obtener_cola_kds_v1 bloqueado con 42501');

RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
