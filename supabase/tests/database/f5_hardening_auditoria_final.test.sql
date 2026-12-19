-- ======================================================================================
-- TEST SUITE: f5_hardening_auditoria_final.test.sql
-- OBJETIVO:   Verificar los 4 fixes de endurecimiento post-auditoría Fases 0..5:
--   1. Vistas v_* solo lectura (sin INSERT/UPDATE/DELETE para anon/authenticated).
--   2. privado.cliente_id_actual() sin EXECUTE para anon ni PUBLIC.
--   3. Guardia de documentos de inventario (compras_insumos, items_compra_insumo,
--      conteos_fisicos, items_conteo_fisico): solo mutables en borrador/abierto,
--      transición exclusivamente vía confirmar_compra_insumos_v1 / cerrar_conteo_fisico_v1.
--   4. privado.limpiar_datos_efimeros_operacion() elimina filas expiradas y preserva recientes.
--   5. Invariantes 0006 = 0, 0008 = 0, 0011 = 0.
-- ======================================================================================

BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET search_path TO public, extensions, pg_catalog;

SELECT plan(28);

-- Fixtures sintéticos (gerente autorizado para compras y conteos)
INSERT INTO auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at, is_sso_user, is_anonymous
)
VALUES (
  '00000000-0000-0000-0000-000000000000'::uuid,
  '00000000-0000-4000-a000-000000000901'::uuid,
  'authenticated', 'authenticated', 'gerente.hardening@nordikos-synthetic.test',
  '$2a$10$abcdefghijklmnopqrstuvABCDEFGHIJKLMNOPQRSTUVWXYZ01234',
  now(),
  '{"origen_alta":"panel_admin","rol_inicial":"gerente"}'::jsonb,
  '{"nombre_completo":"Gerente Hardening"}'::jsonb,
  now(), now(), false, false
)
ON CONFLICT (id) DO NOTHING;

-- 1) Vistas v_* sin INSERT/UPDATE/DELETE para anon ni authenticated
SELECT is(
  (
    SELECT count(*)::int
    FROM information_schema.table_privileges
    WHERE table_schema = 'public'
      AND table_name IN ('v_cola_kds', 'v_margenes_productos', 'v_mi_turno_caja_actual', 'v_resumen_ventas_diarias')
      AND grantee IN ('PUBLIC', 'anon', 'authenticated')
      AND privilege_type IN ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER')
  ),
  0,
  'Fix 1a: las 4 vistas v_* no permiten escritura a PUBLIC/anon/authenticated'
);

-- 2) Vistas v_* conservan SELECT para authenticated
SELECT is(
  (
    SELECT count(*)::int
    FROM information_schema.table_privileges
    WHERE table_schema = 'public'
      AND table_name IN ('v_cola_kds', 'v_margenes_productos', 'v_mi_turno_caja_actual', 'v_resumen_ventas_diarias')
      AND grantee = 'authenticated'
      AND privilege_type = 'SELECT'
  ),
  4,
  'Fix 1b: las 4 vistas v_* mantienen SELECT para authenticated'
);

-- 3) pg_default_acl de postgres en public sin permisos abiertos a anon/PUBLIC/authenticated en tablas
SELECT ok(
  NOT EXISTS (
    SELECT 1
    FROM pg_default_acl d
    JOIN pg_namespace n ON n.oid = d.defaclnamespace
    CROSS JOIN unnest(d.defaclacl) a
    WHERE n.nspname = 'public'
      AND d.defaclobjtype = 'r'
      AND pg_get_userbyid(d.defaclrole) = 'postgres'
      AND (a::text LIKE 'anon=%' OR a::text LIKE 'authenticated=%' OR a::text LIKE '=%')
  ),
  'Fix 1c: default ACL de postgres en public no abre tablas a PUBLIC/anon/authenticated'
);

-- 4) privado.cliente_id_actual() sin EXECUTE para anon ni PUBLIC
SELECT ok(
  NOT EXISTS (
    SELECT 1
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    CROSS JOIN unnest(COALESCE(p.proacl, ARRAY[]::aclitem[])) a
    WHERE n.nspname = 'privado'
      AND p.proname = 'cliente_id_actual'
      AND (a::text LIKE 'anon=X/%' OR a::text LIKE '=X/%')
  ),
  'Fix 3: privado.cliente_id_actual() revocada para anon y PUBLIC'
);

-- 5) privado.cliente_id_actual() conserva EXECUTE para authenticated
SELECT ok(
  has_function_privilege('authenticated', 'privado.cliente_id_actual()', 'EXECUTE'),
  'Fix 3b: privado.cliente_id_actual() conserva EXECUTE para authenticated'
);

-- Preparar proveedor, categoría e insumo
INSERT INTO public.proveedores (sucursal_id, nombre, activo)
VALUES (1, 'Proveedor Hardening Test', true)
RETURNING id AS prov_id \gset

INSERT INTO public.insumos (sucursal_id, categoria_id, nombre, unidad_medida, stock_actual, stock_minimo, costo_promedio_ponderado, activo)
SELECT 1, ci.id, 'Insumo Hardening Test', 'kg', 10, 2, 100, true
FROM public.categorias_insumos ci
WHERE ci.sucursal_id = 1
ORDER BY ci.id ASC
LIMIT 1
RETURNING id AS insumo_id \gset

-- Ejecutar pruebas como gerente autenticado
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"00000000-0000-4000-a000-000000000901","role":"authenticated"}';

-- 6) INSERT directo de compra en estado 'confirmada' falla con 42501
SELECT throws_ok(
  format($$INSERT INTO public.compras_insumos (sucursal_id, proveedor_id, estado, subtotal, impuestos, total) VALUES (1, %s, 'confirmada', 100, 0, 100)$$, :prov_id),
  '42501',
  NULL,
  'Fix 2a: INSERT directo de compra confirmada bloqueado (42501)'
);

-- 7) Crear compra en borrador + línea permitida
INSERT INTO public.compras_insumos (sucursal_id, proveedor_id, estado, subtotal, impuestos, total)
VALUES (1, :prov_id, 'borrador', 200, 0, 200)
RETURNING id AS compra_id \gset

INSERT INTO public.items_compra_insumo (compra_id, insumo_id, cantidad, costo_unitario)
VALUES (:compra_id, :insumo_id, 2, 100)
RETURNING id AS compra_item_id \gset

-- 8) UPDATE directo de borrador -> confirmada bloqueado
SELECT throws_ok(
  format($$UPDATE public.compras_insumos SET estado = 'confirmada' WHERE id = %s$$, :compra_id),
  '42501',
  NULL,
  'Fix 2b: UPDATE directo a compra confirmada bloqueado (42501)'
);

-- 9) Confirmar compra vía RPC autorizada funciona
SELECT is(
  (public.confirmar_compra_insumos_v1(:compra_id) ->> 'status'),
  'success',
  'Fix 2c: confirmar_compra_insumos_v1 transiciona compra borrador a confirmada'
);

-- 10..13) Compra confirmada y sus líneas no son mutables por authenticated (RLS filtra a 0 filas)
SELECT is(
  (WITH u AS (UPDATE public.compras_insumos SET total = 1 WHERE id = :compra_id RETURNING 1) SELECT count(*)::int FROM u),
  0,
  'Fix 2d: UPDATE authenticated sobre compra confirmada afecta 0 filas (RLS)'
);

SELECT is(
  (WITH d AS (DELETE FROM public.compras_insumos WHERE id = :compra_id RETURNING 1) SELECT count(*)::int FROM d),
  0,
  'Fix 2e: DELETE authenticated sobre compra confirmada afecta 0 filas (RLS)'
);

SELECT is(
  (WITH u AS (UPDATE public.items_compra_insumo SET cantidad = 99 WHERE id = :compra_item_id RETURNING 1) SELECT count(*)::int FROM u),
  0,
  'Fix 2f: UPDATE authenticated sobre línea de compra confirmada afecta 0 filas (RLS)'
);

SELECT is(
  (WITH d AS (DELETE FROM public.items_compra_insumo WHERE id = :compra_item_id RETURNING 1) SELECT count(*)::int FROM d),
  0,
  'Fix 2g: DELETE authenticated sobre línea de compra confirmada afecta 0 filas (RLS)'
);

-- 14) INSERT directo de conteo en estado 'cerrado' falla con 42501
SELECT throws_ok(
  $$INSERT INTO public.conteos_fisicos (sucursal_id, estado) VALUES (1, 'cerrado')$$,
  '42501',
  NULL,
  'Fix 2h: INSERT directo de conteo cerrado bloqueado (42501)'
);

-- 15) Crear conteo abierto + ítem permitido
INSERT INTO public.conteos_fisicos (sucursal_id, estado, notas)
VALUES (1, 'abierto', 'Conteo hardening')
RETURNING id AS conteo_id \gset

INSERT INTO public.items_conteo_fisico (conteo_id, insumo_id, cantidad_contada)
VALUES (:conteo_id, :insumo_id, 11)
RETURNING id AS conteo_item_id \gset

-- 16) UPDATE directo de abierto -> cerrado bloqueado
SELECT throws_ok(
  format($$UPDATE public.conteos_fisicos SET estado = 'cerrado' WHERE id = %s$$, :conteo_id),
  '42501',
  NULL,
  'Fix 2i: UPDATE directo a conteo cerrado bloqueado (42501)'
);

-- 17) Cerrar conteo vía RPC autorizada funciona
SELECT is(
  (public.cerrar_conteo_fisico_v1(:conteo_id) ->> 'status'),
  'success',
  'Fix 2j: cerrar_conteo_fisico_v1 cierra conteo abierto'
);

-- 18..20) Conteo cerrado y sus ítems no son mutables por authenticated (RLS filtra a 0 filas)
SELECT is(
  (WITH u AS (UPDATE public.conteos_fisicos SET notas = 'Alterado' WHERE id = :conteo_id RETURNING 1) SELECT count(*)::int FROM u),
  0,
  'Fix 2k: UPDATE authenticated sobre conteo cerrado afecta 0 filas (RLS)'
);

SELECT is(
  (WITH d AS (DELETE FROM public.conteos_fisicos WHERE id = :conteo_id RETURNING 1) SELECT count(*)::int FROM d),
  0,
  'Fix 2l: DELETE authenticated sobre conteo cerrado afecta 0 filas (RLS)'
);

SELECT is(
  (WITH u AS (UPDATE public.items_conteo_fisico SET cantidad_contada = 999 WHERE id = :conteo_item_id RETURNING 1) SELECT count(*)::int FROM u),
  0,
  'Fix 2m: UPDATE authenticated sobre ítem de conteo cerrado afecta 0 filas (RLS)'
);

RESET ROLE;

-- 21..24) El trigger bloquea con 42501 incluso omitiendo RLS (como postgres)
SELECT throws_ok(
  format($$UPDATE public.compras_insumos SET total = 1 WHERE id = %s$$, :compra_id),
  '42501',
  NULL,
  'Fix 2n: trigger bloquea UPDATE sobre compra confirmada incluso sin RLS (42501)'
);

SELECT throws_ok(
  format($$DELETE FROM public.items_compra_insumo WHERE id = %s$$, :compra_item_id),
  '42501',
  NULL,
  'Fix 2o: trigger bloquea DELETE sobre línea de compra confirmada incluso sin RLS (42501)'
);

SELECT throws_ok(
  format($$UPDATE public.conteos_fisicos SET notas = 'Alterado' WHERE id = %s$$, :conteo_id),
  '42501',
  NULL,
  'Fix 2p: trigger bloquea UPDATE sobre conteo cerrado incluso sin RLS (42501)'
);

SELECT throws_ok(
  format($$UPDATE public.items_conteo_fisico SET cantidad_contada = 999 WHERE id = %s$$, :conteo_item_id),
  '42501',
  NULL,
  'Fix 2q: trigger bloquea UPDATE sobre ítem de conteo cerrado incluso sin RLS (42501)'
);

-- 25) Limpieza automática de datos efímeros
INSERT INTO privado.qr_lookup_rate_limit (bucket_key, hits, window_start)
VALUES
  ('test:old', 5, now() - interval '2 days'),
  ('test:new', 1, now() - interval '1 hour')
ON CONFLICT (bucket_key) DO UPDATE SET window_start = EXCLUDED.window_start;

SELECT ok(
  (privado.limpiar_datos_efimeros_operacion() ->> 'qr_rate_limit_eliminados')::int >= 1
  AND NOT EXISTS (SELECT 1 FROM privado.qr_lookup_rate_limit WHERE bucket_key = 'test:old')
  AND EXISTS (SELECT 1 FROM privado.qr_lookup_rate_limit WHERE bucket_key = 'test:new'),
  'Fix 4: limpiar_datos_efimeros_operacion() elimina buckets >24h y preserva recientes'
);

-- 26..28) Invariantes 0006, 0008 y 0011
SELECT is(
  (SELECT count(*)::int FROM (SELECT tablename, cmd, roles FROM pg_policies WHERE schemaname = 'public' AND permissive = 'PERMISSIVE' GROUP BY tablename, cmd, roles HAVING count(*) > 1) s),
  0,
  'Advisor 0006 = 0 tras hardening'
);

SELECT is(
  (SELECT count(*)::int FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relrowsecurity AND NOT EXISTS (SELECT 1 FROM pg_policies p WHERE p.schemaname = 'public' AND p.tablename = c.relname)),
  0,
  'Advisor 0008 = 0 tras hardening'
);

SELECT is(
  (SELECT count(*)::int FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname IN ('public', 'privado') AND p.prosecdef = true AND (p.proconfig IS NULL OR NOT EXISTS (SELECT 1 FROM unnest(p.proconfig) cfg WHERE cfg LIKE 'search_path=%'))),
  0,
  'Advisor 0011 = 0 tras hardening'
);

SELECT * FROM finish();
ROLLBACK;
