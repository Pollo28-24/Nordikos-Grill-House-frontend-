-- ======================================================================================
-- TEST SUITE: f5_cierre_unir_mesas_y_disponibilidad_86.test.sql
-- OBJETIVO:   Verificar el cierre final BD mono-sucursal:
--   - public.cambiar_disponibilidad_item_catalogo_v1 (86 / Agotado)
--   - public.unir_mesas_v1 / public.separar_mesa_v1 (anti-ciclos, órdenes activas, auditoría)
--   - privado.sincronizar_estado_mesa_orden (propagación y desacoplamiento automático)
--   - public.cambiar_estado_mesa_manual_v1 y public.resolver_mesa_por_token_qr con mesas unidas
--   - Invariantes 0006 = 0, 0008 = 0, 0011 = 0
-- ======================================================================================

BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET search_path TO public, extensions, pg_catalog;

SELECT plan(30);

-- Fixtures de usuarios sintéticos por rol
INSERT INTO auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at, is_sso_user, is_anonymous
)
VALUES
  (
    '00000000-0000-0000-0000-000000000000'::uuid,
    '00000000-0000-4000-a000-000000000861'::uuid,
    'authenticated', 'authenticated', 'mesero.f5c@nordikos-synthetic.test',
    '$2a$10$abcdefghijklmnopqrstuvABCDEFGHIJKLMNOPQRSTUVWXYZ01234',
    now(), '{"origen_alta":"panel_admin","rol_inicial":"mesero"}'::jsonb,
    '{"nombre_completo":"Mesero Cierre"}'::jsonb, now(), now(), false, false
  ),
  (
    '00000000-0000-0000-0000-000000000000'::uuid,
    '00000000-0000-4000-a000-000000000862'::uuid,
    'authenticated', 'authenticated', 'cocinero.f5c@nordikos-synthetic.test',
    '$2a$10$abcdefghijklmnopqrstuvABCDEFGHIJKLMNOPQRSTUVWXYZ01234',
    now(), '{"origen_alta":"panel_admin","rol_inicial":"cocinero"}'::jsonb,
    '{"nombre_completo":"Cocinero Cierre"}'::jsonb, now(), now(), false, false
  ),
  (
    '00000000-0000-0000-0000-000000000000'::uuid,
    '00000000-0000-4000-a000-000000000863'::uuid,
    'authenticated', 'authenticated', 'repartidor.f5c@nordikos-synthetic.test',
    '$2a$10$abcdefghijklmnopqrstuvABCDEFGHIJKLMNOPQRSTUVWXYZ01234',
    now(), '{"origen_alta":"panel_admin","rol_inicial":"repartidor"}'::jsonb,
    '{"nombre_completo":"Repartidor Cierre"}'::jsonb, now(), now(), false, false
  ),
  (
    '00000000-0000-0000-0000-000000000000'::uuid,
    '00000000-0000-4000-a000-000000000864'::uuid,
    'authenticated', 'authenticated', 'cliente.f5c@nordikos-synthetic.test',
    '$2a$10$abcdefghijklmnopqrstuvABCDEFGHIJKLMNOPQRSTUVWXYZ01234',
    now(), '{"provider":"email","providers":["email"]}'::jsonb,
    '{"nombre_completo":"Cliente Cierre"}'::jsonb, now(), now(), false, false
  )
ON CONFLICT (id) DO NOTHING;

-- Fixtures de catálogo
INSERT INTO public.categorias (nombre, visible, orden)
VALUES ('Cat Cierre 86', true, 999)
RETURNING id AS cat_id \gset

INSERT INTO public.productos (categoria_id, nombre, precio, price_type, visible, disponible)
VALUES (:cat_id, 'Prod Cierre 86', 120, 'simple', true, true)
RETURNING id AS prod_id \gset

INSERT INTO public.producto_variantes (producto_id, nombre, precio, disponible)
VALUES (:prod_id, 'Var Cierre 86', 140, true)
RETURNING id AS var_id \gset

INSERT INTO public.modificador_categorias (nombre, visible)
VALUES ('ModCat Cierre 86', true)
RETURNING id AS modcat_id \gset

INSERT INTO public.modificadores (categoria_id, nombre, precio, visible, disponible)
VALUES (:modcat_id, 'Mod Cierre 86', 25, true, true)
RETURNING id AS mod_id \gset

-- Fixtures de 3 mesas limpias en zona activa
SELECT id AS zona_id FROM public.zonas WHERE activa = true ORDER BY id LIMIT 1 \gset

INSERT INTO public.mesas (sucursal_id, zona_id, numero, nombre, capacidad, estado, token_qr, activa)
VALUES
  (1, :zona_id, 'XC1', 'Mesa Cierre 1', 4, 'disponible', encode(extensions.gen_random_bytes(20), 'hex'), true)
RETURNING id AS mesa1_id \gset

INSERT INTO public.mesas (sucursal_id, zona_id, numero, nombre, capacidad, estado, token_qr, activa)
VALUES
  (1, :zona_id, 'XC2', 'Mesa Cierre 2', 4, 'disponible', encode(extensions.gen_random_bytes(20), 'hex'), true)
RETURNING id AS mesa2_id, token_qr AS mesa2_qr \gset

INSERT INTO public.mesas (sucursal_id, zona_id, numero, nombre, capacidad, estado, token_qr, activa)
VALUES
  (1, :zona_id, 'XC3', 'Mesa Cierre 3', 4, 'disponible', encode(extensions.gen_random_bytes(20), 'hex'), true)
RETURNING id AS mesa3_id \gset

-- Tipo de servicio y método de pago base para prueba de orden
SELECT id AS svc_mesa_id FROM public.tipos_servicio ORDER BY id LIMIT 1 \gset

-- 1..2) Cocinero marca producto y variante agotados
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"00000000-0000-4000-a000-000000000862","role":"authenticated"}';

SELECT is(
  public.cambiar_disponibilidad_item_catalogo_v1('producto', :prod_id, false) ->> 'disponible',
  'false',
  '86-1: cocinero puede marcar producto como agotado'
);

SELECT is(
  public.cambiar_disponibilidad_item_catalogo_v1('variante', :var_id, false) ->> 'disponible',
  'false',
  '86-2: cocinero puede marcar variante como agotada'
);

-- 3) Mesero reactiva modificador
SET LOCAL request.jwt.claims = '{"sub":"00000000-0000-4000-a000-000000000861","role":"authenticated"}';

SELECT is(
  public.cambiar_disponibilidad_item_catalogo_v1('modificador', :mod_id, false) ->> 'status',
  'success',
  '86-3: mesero puede marcar modificador como agotado'
);

-- 4) Auditoría registrada para producto
RESET ROLE;
SELECT ok(
  EXISTS (
    SELECT 1 FROM public.registros_auditoria ra
    WHERE ra.tabla = 'productos'
      AND ra.registro_id = (:prod_id)::text
      AND ra.accion = 'UPDATE'
  ),
  '86-4: trigger de catálogo auditó cambio de disponibilidad del producto'
);

-- 5..7) Cliente, repartidor y anon bloqueados
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"00000000-0000-4000-a000-000000000864","role":"authenticated"}';
SELECT throws_ok(
  format($$SELECT public.cambiar_disponibilidad_item_catalogo_v1('producto', %s, true)$$, :prod_id),
  '42501', NULL,
  '86-5: cliente rechazado al cambiar disponibilidad (42501)'
);

SET LOCAL request.jwt.claims = '{"sub":"00000000-0000-4000-a000-000000000863","role":"authenticated"}';
SELECT throws_ok(
  format($$SELECT public.cambiar_disponibilidad_item_catalogo_v1('producto', %s, true)$$, :prod_id),
  '42501', NULL,
  '86-6: repartidor rechazado al cambiar disponibilidad (42501)'
);

RESET ROLE;
SELECT ok(
  NOT has_function_privilege('anon', 'public.cambiar_disponibilidad_item_catalogo_v1(text, bigint, boolean)', 'EXECUTE'),
  '86-7: anon no tiene EXECUTE en cambiar_disponibilidad_item_catalogo_v1'
);

-- 8..9) Validaciones de entidad e ID inexistente
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"00000000-0000-4000-a000-000000000861","role":"authenticated"}';

SELECT is(
  public.cambiar_disponibilidad_item_catalogo_v1('categoria', 1, false) ->> 'error_code',
  'INVALID_ENTITY',
  '86-8: entidad inválida retorna INVALID_ENTITY'
);

SELECT is(
  public.cambiar_disponibilidad_item_catalogo_v1('producto', 999999999, false) ->> 'error_code',
  'ITEM_NOT_FOUND',
  '86-9: id inexistente retorna ITEM_NOT_FOUND'
);

-- 10..12) Unión de mesas + auditoría + idempotencia
SELECT is(
  public.unir_mesas_v1(:mesa1_id, :mesa2_id) ->> 'status',
  'success',
  'Mesas-10: mesero une mesa2 a mesa1 correctamente'
);

RESET ROLE;
SELECT ok(
  EXISTS (
    SELECT 1 FROM public.registros_auditoria ra
    WHERE ra.tabla = 'mesas'
      AND ra.registro_id = (:mesa2_id)::text
      AND ra.motivo = 'Unión de mesa secundaria a mesa principal'
  ),
  'Mesas-11: unión registrada en registros_auditoria'
);

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"00000000-0000-4000-a000-000000000861","role":"authenticated"}';

SELECT is(
  (public.unir_mesas_v1(:mesa1_id, :mesa2_id) ->> 'already_merged'),
  'true',
  'Mesas-12: re-unir misma pareja es idempotente'
);

-- 13..16) Auto-unión y prevención de cadenas/ciclos
SELECT is(
  public.unir_mesas_v1(:mesa1_id, :mesa1_id) ->> 'error_code',
  'SAME_TABLE',
  'Mesas-13: rechaza auto-unión (SAME_TABLE)'
);

SELECT is(
  public.unir_mesas_v1(:mesa2_id, :mesa3_id) ->> 'error_code',
  'PRINCIPAL_IS_SECONDARY',
  'Mesas-14: rechaza usar mesa secundaria como principal'
);

SELECT is(
  public.unir_mesas_v1(:mesa3_id, :mesa1_id) ->> 'error_code',
  'SECONDARY_HAS_CHILDREN',
  'Mesas-15: rechaza unir principal con hijas como secundaria'
);

SELECT is(
  public.unir_mesas_v1(:mesa3_id, :mesa2_id) ->> 'error_code',
  'SECONDARY_ALREADY_MERGED',
  'Mesas-16: rechaza mover secundaria ya unida a otra mesa'
);

-- 17..18) Validaciones en cambiar_estado_mesa_manual_v1
SELECT is(
  public.cambiar_estado_mesa_manual_v1(:mesa2_id, 'limpieza') ->> 'error_code',
  'TABLE_IS_MERGED',
  'Mesas-17: rechaza cambio manual de estado en mesa secundaria unida'
);

SELECT is(
  public.cambiar_estado_mesa_manual_v1(:mesa1_id, 'fuera_servicio') ->> 'error_code',
  'TABLE_HAS_MERGED_CHILDREN',
  'Mesas-18: rechaza poner fuera_servicio una principal con hijas'
);

-- 19) QR en mesa secundaria expone mesa_principal_id y numero
RESET ROLE;
SELECT is(
  (public.resolver_mesa_por_token_qr(:'mesa2_qr') -> 'mesa' ->> 'mesa_principal_numero'),
  'XC1',
  'Mesas-19: resolver_mesa_por_token_qr informa mesa_principal_numero en mesa secundaria'
);

-- 20..22) Propagación y desacoplamiento automático vía sincronizar_estado_mesa_orden
INSERT INTO public.orders (tipo_servicio_id, mesa_id, numero_mesa, estado_pedido, estado_pago, total, sucursal_id)
VALUES (:svc_mesa_id, :mesa1_id, 'XC1', 'confirmado', 'pendiente', 100, 1)
RETURNING id AS ord1_id \gset

SELECT privado.sincronizar_estado_mesa_orden(:mesa1_id);

SELECT is(
  (SELECT estado || ':' || COALESCE(orden_actual_id::text, '') FROM public.mesas WHERE id = :mesa2_id),
  'ocupada:' || (:ord1_id)::text,
  'Mesas-20: sincronizar_estado_mesa_orden propaga ocupada y orden_actual_id a secundaria'
);

-- Orden activa en mesa3 impide unirla como secundaria
INSERT INTO public.orders (tipo_servicio_id, mesa_id, numero_mesa, estado_pedido, estado_pago, total, sucursal_id)
VALUES (:svc_mesa_id, :mesa3_id, 'XC3', 'confirmado', 'pendiente', 50, 1)
RETURNING id AS ord3_id \gset

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"00000000-0000-4000-a000-000000000861","role":"authenticated"}';
SELECT is(
  public.unir_mesas_v1(:mesa1_id, :mesa3_id) ->> 'error_code',
  'SECONDARY_TABLE_HAS_ACTIVE_ORDERS',
  'Mesas-21: rechaza unir mesa secundaria con cuenta activa'
);
RESET ROLE;

-- Cerrar orden de mesa1 libera y desacopla mesa2 automáticamente
UPDATE public.orders SET estado_pedido = 'entregado' WHERE id = :ord1_id;
SELECT privado.sincronizar_estado_mesa_orden(:mesa1_id);

SELECT ok(
  (SELECT unida_a_mesa_id IS NULL AND estado = 'disponible' FROM public.mesas WHERE id = :mesa2_id),
  'Mesas-22: al quedar libre la principal se desacopla la secundaria automáticamente'
);

-- 23..24) separar_mesa_v1 desde secundaria y desde principal
UPDATE public.orders SET estado_pedido = 'entregado' WHERE id = :ord3_id;
SELECT privado.sincronizar_estado_mesa_orden(:mesa3_id);

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"00000000-0000-4000-a000-000000000861","role":"authenticated"}';

SELECT ok(
  (public.unir_mesas_v1(:mesa1_id, :mesa2_id) ->> 'status') = 'success'
  AND (public.separar_mesa_v1(:mesa2_id) ->> 'modo') = 'secundaria'
  AND (SELECT unida_a_mesa_id IS NULL FROM public.mesas WHERE id = :mesa2_id),
  'Mesas-23: separar_mesa_v1 desde secundaria la desacopla limpiamente'
);

SELECT ok(
  (public.unir_mesas_v1(:mesa1_id, :mesa3_id) ->> 'status') = 'success'
  AND (public.separar_mesa_v1(:mesa1_id) ->> 'separadas')::int = 1
  AND (SELECT unida_a_mesa_id IS NULL FROM public.mesas WHERE id = :mesa3_id),
  'Mesas-24: separar_mesa_v1 desde principal desacopla sus secundarias'
);

-- 25..27) Permisos RBAC en unir_mesas_v1 / separar_mesa_v1
SET LOCAL request.jwt.claims = '{"sub":"00000000-0000-4000-a000-000000000864","role":"authenticated"}';
SELECT throws_ok(
  format($$SELECT public.unir_mesas_v1(%s, %s)$$, :mesa1_id, :mesa2_id),
  '42501', NULL,
  'Mesas-25: cliente rechazado en unir_mesas_v1 (42501)'
);

SET LOCAL request.jwt.claims = '{"sub":"00000000-0000-4000-a000-000000000862","role":"authenticated"}';
SELECT throws_ok(
  format($$SELECT public.unir_mesas_v1(%s, %s)$$, :mesa1_id, :mesa2_id),
  '42501', NULL,
  'Mesas-26: cocinero rechazado en unir_mesas_v1 (42501)'
);

SET LOCAL request.jwt.claims = '{"sub":"00000000-0000-4000-a000-000000000863","role":"authenticated"}';
SELECT throws_ok(
  format($$SELECT public.separar_mesa_v1(%s)$$, :mesa1_id),
  '42501', NULL,
  'Mesas-27: repartidor rechazado en separar_mesa_v1 (42501)'
);

RESET ROLE;

-- 28..30) Invariantes 0006, 0008 y 0011
SELECT is(
  (SELECT count(*)::int FROM (SELECT tablename, cmd, roles FROM pg_policies WHERE schemaname = 'public' AND permissive = 'PERMISSIVE' GROUP BY tablename, cmd, roles HAVING count(*) > 1) s),
  0,
  'Advisor 0006 = 0 tras cierre BD'
);

SELECT is(
  (SELECT count(*)::int FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relrowsecurity AND NOT EXISTS (SELECT 1 FROM pg_policies p WHERE p.schemaname = 'public' AND p.tablename = c.relname)),
  0,
  'Advisor 0008 = 0 tras cierre BD'
);

SELECT is(
  (SELECT count(*)::int FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname IN ('public', 'privado') AND p.prosecdef = true AND (p.proconfig IS NULL OR NOT EXISTS (SELECT 1 FROM unnest(p.proconfig) cfg WHERE cfg LIKE 'search_path=%'))),
  0,
  'Advisor 0011 = 0 tras cierre BD'
);

SELECT * FROM finish();
ROLLBACK;
