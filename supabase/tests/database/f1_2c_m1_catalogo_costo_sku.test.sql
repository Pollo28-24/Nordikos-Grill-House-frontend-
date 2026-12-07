-- ======================================================================================
-- pgTAP TEST SUITE: Fase 1 Etapa 2C — Sub-etapa 2C-1 (Cierre costo/sku + RLS catálogo)
-- Archivo: supabase/tests/database/f1_2c_m1_catalogo_costo_sku.test.sql
-- ======================================================================================

BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET search_path TO public, extensions;

SELECT plan(41);

-- --------------------------------------------------------------------------------------
-- 1. Invariantes globales de esquema / Advisors (0006=0, 0008=0, 0011=0, InitPlan=0)
-- --------------------------------------------------------------------------------------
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
      SELECT tablename, effective_role, effective_cmd
      FROM expanded_cmds
      WHERE effective_role IN ('anon', 'authenticated')
      GROUP BY tablename, effective_role, effective_cmd
      HAVING count(*) > 1
    )
    SELECT count(*)::int FROM dups
  ),
  0,
  '2C-1: cero políticas permisivas duplicadas en public (advisor 0006 = 0)'
);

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
  '2C-1: cero tablas con RLS sin políticas (advisor 0008 = 0)'
);

SELECT is(
  (
    SELECT count(*)::int
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname IN ('public', 'privado')
      AND p.prokind IN ('f', 'p')
      AND (p.proconfig IS NULL OR NOT ('search_path=""' = ANY(p.proconfig) OR 'search_path=' = ANY(p.proconfig)))
  ),
  0,
  '2C-1: todas las funciones en public y privado mantienen search_path vacío (0011 = 0)'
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
  '2C-1: todas las políticas RLS en public usan InitPlan (SELECT privado.*)'
);

-- --------------------------------------------------------------------------------------
-- 2. Privilegios column-level y privilegios de ejecución en las 4 RPCs
-- --------------------------------------------------------------------------------------
SELECT is(
  (
    SELECT count(*)::int
    FROM information_schema.column_privileges
    WHERE table_schema = 'public'
      AND grantee IN ('anon', 'authenticated')
      AND table_name IN ('productos', 'producto_variantes', 'modificadores')
      AND column_name IN ('costo', 'sku')
      AND privilege_type IN ('SELECT', 'INSERT', 'UPDATE')
  ),
  0,
  '2C-1: anon y authenticated tienen 0 privilegios SELECT/INSERT/UPDATE sobre costo y sku'
);

SELECT ok(
  has_column_privilege('authenticated', 'public.productos', 'nombre', 'SELECT')
  AND has_column_privilege('authenticated', 'public.productos', 'precio', 'UPDATE')
  AND has_column_privilege('authenticated', 'public.productos', 'orden', 'UPDATE')
  AND has_column_privilege('authenticated', 'public.producto_variantes', 'precio', 'SELECT')
  AND has_column_privilege('authenticated', 'public.modificadores', 'disponible', 'UPDATE')
  AND has_table_privilege('authenticated', 'public.productos', 'DELETE')
  AND has_table_privilege('authenticated', 'public.producto_variantes', 'DELETE')
  AND has_table_privilege('authenticated', 'public.modificadores', 'DELETE'),
  '2C-1: authenticated conserva lectura/escritura en columnas públicas y DELETE filtrado por RLS'
);

SELECT ok(
  NOT has_function_privilege('anon', 'public.admin_obtener_costos_catalogo_v1()', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.admin_crear_producto_v1(jsonb, jsonb)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.admin_actualizar_producto_v1(bigint, jsonb, jsonb)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.admin_guardar_modificador_v1(bigint, jsonb)', 'EXECUTE')
  AND has_function_privilege('authenticated', 'public.admin_obtener_costos_catalogo_v1()', 'EXECUTE')
  AND has_function_privilege('authenticated', 'public.admin_crear_producto_v1(jsonb, jsonb)', 'EXECUTE')
  AND has_function_privilege('authenticated', 'public.admin_actualizar_producto_v1(bigint, jsonb, jsonb)', 'EXECUTE')
  AND has_function_privilege('authenticated', 'public.admin_guardar_modificador_v1(bigint, jsonb)', 'EXECUTE'),
  '2C-1: EXECUTE revocado para anon y habilitado para authenticated/service_role en las 4 RPCs admin'
);

-- --------------------------------------------------------------------------------------
-- Setup de fixtures sintéticos para pruebas de catálogo, cliente y variantes
-- --------------------------------------------------------------------------------------
INSERT INTO auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_user_meta_data, created_at, updated_at, is_sso_user, is_anonymous
)
VALUES (
  '00000000-0000-0000-0000-000000000000'::uuid,
  '00000000-0000-4000-a000-000000000098'::uuid,
  'authenticated', 'authenticated', 'cliente-2c1@nordikos-synthetic.test',
  '$2a$10$abcdefghijklmnopqrstuvABCDEFGHIJKLMNOPQRSTUVWXYZ01234',
  now(), '{"name":"Cliente Sintético 2C1"}'::jsonb, now(), now(), false, false
);

UPDATE public.perfiles
SET tipo_cuenta = 'cliente'
WHERE usuario_id = '00000000-0000-4000-a000-000000000098'::uuid;

INSERT INTO public.categorias (id, nombre, descripcion, visible, orden)
OVERRIDING SYSTEM VALUE
VALUES (91, 'Categoría Oculta 2C1', 'Solo visible para staff', false, 99);

INSERT INTO public.modificadores (id, categoria_id, nombre, precio, costo, sku, visible, disponible, cantidad_maxima)
OVERRIDING SYSTEM VALUE
VALUES (910, 4, 'Extra Oculto 2C1', 15.00, 4.00, 'SKU-OCULTO-910', false, true, 1);

-- Variantes, fotos y modificadores colgados del producto oculto 104
INSERT INTO public.producto_variantes (id, producto_id, nombre, precio, costo, sku, disponible)
OVERRIDING SYSTEM VALUE
VALUES (904, 104, 'Variante Oculta 104', 99.00, 33.00, 'SKU-V904', true);
INSERT INTO public.producto_fotos (producto_id, url)
VALUES (104, 'https://example.com/2c1-oculta-104.webp');
INSERT INTO public.producto_modificadores (producto_id, modificador_id, cantidad_maxima)
VALUES (104, 3, 1);

-- Producto con variantes SIN uso histórico (9001) + registro histórico para producto 105
INSERT INTO public.productos (id, categoria_id, nombre, precio, price_type, costo, sku, disponible, visible, orden)
OVERRIDING SYSTEM VALUE
VALUES (9001, 4, 'Combo Convertible 2C1', NULL, 'variants', 45.00, 'SKU-9001', true, true, 90);

INSERT INTO public.producto_variantes (id, producto_id, nombre, precio, costo, sku, disponible)
OVERRIDING SYSTEM VALUE
VALUES
  (9101, 9001, 'Chica', 80.00, 25.00, 'SKU-9101', true),
  (9102, 9001, 'Grande', 120.00, 40.00, 'SKU-9102', true);

INSERT INTO public.order_items (order_id, producto_id, variante_id, nombre_producto, cantidad, precio_unitario, total, estado)
VALUES (1, 105, 202, 'Alitas a la Parrilla - 12 Piezas', 1, 160.00, 160.00, 'activo');

-- --------------------------------------------------------------------------------------
-- 3. Pruebas bajo SET LOCAL ROLE anon
-- --------------------------------------------------------------------------------------
SET LOCAL ROLE anon;

SELECT throws_ok('SELECT public.admin_obtener_costos_catalogo_v1()', '42501', NULL, '2C-1: anon recibe 42501 en admin_obtener_costos_catalogo_v1');
SELECT throws_ok($$SELECT public.admin_crear_producto_v1('{"nombre":"Hack"}'::jsonb, '[]'::jsonb)$$, '42501', NULL, '2C-1: anon recibe 42501 en admin_crear_producto_v1');
SELECT throws_ok($$SELECT public.admin_actualizar_producto_v1(101, '{"nombre":"Hack"}'::jsonb, NULL)$$, '42501', NULL, '2C-1: anon recibe 42501 en admin_actualizar_producto_v1');
SELECT throws_ok($$SELECT public.admin_guardar_modificador_v1(NULL, '{"nombre":"Hack","categoria_id":4}'::jsonb)$$, '42501', NULL, '2C-1: anon recibe 42501 en admin_guardar_modificador_v1');

RESET ROLE;

-- --------------------------------------------------------------------------------------
-- 4. Pruebas bajo authenticated como cliente / no-staff (...0098)
-- --------------------------------------------------------------------------------------
SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-a000-000000000098', true);
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-a000-000000000098","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;

SELECT throws_ok('SELECT costo FROM public.productos LIMIT 1', '42501', NULL, '2C-1 cliente: SELECT productos.costo bloqueado con 42501');
SELECT throws_ok('SELECT sku FROM public.productos LIMIT 1', '42501', NULL, '2C-1 cliente: SELECT productos.sku bloqueado con 42501');
SELECT throws_ok('SELECT costo FROM public.producto_variantes LIMIT 1', '42501', NULL, '2C-1 cliente: SELECT producto_variantes.costo bloqueado con 42501');
SELECT throws_ok('SELECT sku FROM public.producto_variantes LIMIT 1', '42501', NULL, '2C-1 cliente: SELECT producto_variantes.sku bloqueado con 42501');
SELECT throws_ok('SELECT costo FROM public.modificadores LIMIT 1', '42501', NULL, '2C-1 cliente: SELECT modificadores.costo bloqueado con 42501');
SELECT throws_ok('SELECT sku FROM public.modificadores LIMIT 1', '42501', NULL, '2C-1 cliente: SELECT modificadores.sku bloqueado con 42501');
SELECT throws_ok('UPDATE public.productos SET costo = 1 WHERE id = 101', '42501', NULL, '2C-1 cliente: UPDATE productos.costo bloqueado con 42501');
SELECT throws_ok($$UPDATE public.producto_variantes SET sku = 'HACK' WHERE id = 201$$, '42501', NULL, '2C-1 cliente: UPDATE producto_variantes.sku bloqueado con 42501');
SELECT throws_ok($$INSERT INTO public.modificadores (categoria_id, nombre, precio, costo) VALUES (4, 'Hack Mod', 1, 1)$$, '42501', NULL, '2C-1 cliente: INSERT modificadores.costo bloqueado con 42501');

SELECT ok(
  (SELECT count(*) FROM public.categorias) > 0
  AND (SELECT count(*) FROM public.productos) > 0
  AND (SELECT count(*) FROM public.producto_variantes) > 0
  AND (SELECT count(*) FROM public.producto_fotos) > 0
  AND (SELECT count(*) FROM public.modificador_categorias) > 0
  AND (SELECT count(*) FROM public.modificadores) > 0
  AND (SELECT count(*) FROM public.producto_modificadores) > 0
  AND (SELECT count(*) FROM public.metodos_pago) > 0
  AND (SELECT count(*) FROM public.tipos_servicio) > 0,
  '2C-1 cliente: puede leer catálogo público visible + metodos_pago + tipos_servicio'
);

SELECT is(
  (
    (SELECT count(*)::int FROM public.categorias WHERE id = 91)
    + (SELECT count(*)::int FROM public.productos WHERE id = 104)
    + (SELECT count(*)::int FROM public.producto_variantes WHERE producto_id = 104)
    + (SELECT count(*)::int FROM public.producto_fotos WHERE producto_id = 104)
    + (SELECT count(*)::int FROM public.producto_modificadores WHERE producto_id = 104)
    + (SELECT count(*)::int FROM public.modificador_categorias WHERE id = 3)
    + (SELECT count(*)::int FROM public.modificadores WHERE id = 910)
    + (SELECT count(*)::int FROM public.turnos)
  ),
  0,
  '2C-1 cliente: no ve elementos ocultos (visible=false), hijos de 104 ni public.turnos'
);

SELECT throws_ok('SELECT public.admin_obtener_costos_catalogo_v1()', '42501', NULL, '2C-1 cliente: recibe 42501 en admin_obtener_costos_catalogo_v1');
SELECT throws_ok($$SELECT public.admin_crear_producto_v1('{"nombre":"Hack"}'::jsonb, '[]'::jsonb)$$, '42501', NULL, '2C-1 cliente: recibe 42501 en admin_crear_producto_v1');
SELECT throws_ok($$SELECT public.admin_actualizar_producto_v1(101, '{"nombre":"Hack"}'::jsonb, NULL)$$, '42501', NULL, '2C-1 cliente: recibe 42501 en admin_actualizar_producto_v1');
SELECT throws_ok($$SELECT public.admin_guardar_modificador_v1(NULL, '{"nombre":"Hack","categoria_id":4}'::jsonb)$$, '42501', NULL, '2C-1 cliente: recibe 42501 en admin_guardar_modificador_v1');

-- --------------------------------------------------------------------------------------
-- 5. Pruebas como cajero (...0003): ve catálogo completo + turnos, pero sin costo/sku ni RPCs
-- --------------------------------------------------------------------------------------
SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-a000-000000000003', true);
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-a000-000000000003","role":"authenticated"}', true);

SELECT ok(
  (SELECT count(*) FROM public.productos WHERE id = 104) = 1
  AND (SELECT count(*) FROM public.categorias WHERE id = 91) = 1
  AND (SELECT count(*) FROM public.turnos) > 0,
  '2C-1 cajero: conserva acceso a productos/categorías ocultos y turnos operativos'
);

SELECT throws_ok('SELECT costo FROM public.productos LIMIT 1', '42501', NULL, '2C-1 cajero: recibe 42501 al leer productos.costo directo');
SELECT throws_ok('SELECT public.admin_obtener_costos_catalogo_v1()', '42501', NULL, '2C-1 cajero: recibe 42501 en admin_obtener_costos_catalogo_v1');
SELECT throws_ok($$SELECT public.admin_crear_producto_v1('{"nombre":"Cajero Hack"}'::jsonb, '[]'::jsonb)$$, '42501', NULL, '2C-1 cajero: recibe 42501 en admin_crear_producto_v1');
SELECT throws_ok($$SELECT public.admin_guardar_modificador_v1(NULL, '{"nombre":"Cajero Mod","categoria_id":4}'::jsonb)$$, '42501', NULL, '2C-1 cajero: recibe 42501 en admin_guardar_modificador_v1');

-- --------------------------------------------------------------------------------------
-- 6. Pruebas como gerente (...0002) y admin (...0001): ACL directa bloqueada, RPCs OK
-- --------------------------------------------------------------------------------------
SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-a000-000000000002', true);
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-a000-000000000002","role":"authenticated"}', true);

SELECT throws_ok('SELECT costo FROM public.productos LIMIT 1', '42501', NULL, '2C-1 gerente: lectura directa de productos.costo también bloqueada (canalizada por RPC)');

SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-a000-000000000001', true);
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-a000-000000000001","role":"authenticated"}', true);

SELECT throws_ok('UPDATE public.productos SET costo = 99 WHERE id = 101', '42501', NULL, '2C-1 admin: UPDATE directo de productos.costo también bloqueado (canalizado por RPC)');

-- Gerente consulta costos globales por RPC
SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-a000-000000000002', true);
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-a000-000000000002","role":"authenticated"}', true);

SELECT ok(
  (
    WITH c AS (SELECT public.admin_obtener_costos_catalogo_v1() AS payload)
    SELECT jsonb_array_length(payload -> 'productos') > 0
       AND jsonb_array_length(payload -> 'variantes') > 0
       AND jsonb_array_length(payload -> 'modificadores') > 0
       AND EXISTS (
         SELECT 1
         FROM jsonb_array_elements(payload -> 'productos') p
         WHERE (p ->> 'id')::bigint = 9001
           AND (p ->> 'costo')::numeric = 45.00
           AND p ->> 'sku' = 'SKU-9001'
       )
    FROM c
  ),
  '2C-1 gerente: admin_obtener_costos_catalogo_v1 devuelve costo y sku reales'
);

-- Admin crea producto con variantes (incluyendo costo y sku en producto y variantes)
SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-a000-000000000001', true);
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-a000-000000000001","role":"authenticated"}', true);

CREATE TEMP TABLE _2c1_created AS
SELECT public.admin_crear_producto_v1(
  '{"nombre":"Costilla BBQ 2C1","categoria_id":4,"price_type":"variants","costo":62.5,"sku":"COST-2C1","disponible":true,"visible":true}'::jsonb,
  '[{"nombre":"Media","precio":190,"costo":75,"sku":"COST-M","disponible":true},{"nombre":"Completa","precio":320,"costo":130,"sku":"COST-C","disponible":true}]'::jsonb
) AS res;

SELECT ok(
  (SELECT (res ->> 'status') = 'success'
      AND ((res -> 'producto' ->> 'costo')::numeric = 62.50)
      AND (res -> 'producto' ->> 'sku') = 'COST-2C1'
      AND jsonb_array_length(res -> 'variantes') = 2
      AND ((res -> 'variantes' -> 0 ->> 'costo')::numeric = 75.00)
   FROM _2c1_created),
  '2C-1 admin: admin_crear_producto_v1 crea producto y variantes con costo/sku atómicamente'
);

SELECT is(
  public.admin_crear_producto_v1(
    '{"nombre":"Negativo Test","categoria_id":4,"price_type":"simple","precio":100,"costo":-5}'::jsonb,
    '[]'::jsonb
  ) ->> 'error_code',
  'INVALID_NUMERIC_VALUE',
  '2C-1 admin: admin_crear_producto_v1 rechaza costo negativo'
);

-- Gerente actualiza el producto creado: cambia costo/sku, actualiza 1 variante, elimina la otra y agrega 1 nueva + audita actor
SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-a000-000000000002', true);
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-a000-000000000002","role":"authenticated"}', true);

CREATE TEMP TABLE _2c1_updated AS
SELECT public.admin_actualizar_producto_v1(
  (SELECT (res -> 'producto' ->> 'id')::bigint FROM _2c1_created),
  '{"costo":68,"sku":"COST-2C1-V2","precio":210}'::jsonb,
  (
    SELECT jsonb_build_array(
      jsonb_build_object(
        'id', (res -> 'variantes' -> 0 ->> 'id')::bigint,
        'nombre', 'Media Orden',
        'precio', 205,
        'costo', 82,
        'sku', 'COST-M2',
        'disponible', true
      ),
      jsonb_build_object(
        'id', NULL,
        'nombre', 'Familiar',
        'precio', 450,
        'costo', 180,
        'sku', 'COST-FAM',
        'disponible', true
      )
    )
    FROM _2c1_created
  )
) AS res;

SELECT ok(
  (SELECT (res ->> 'status') = 'success'
      AND (res -> 'producto' ->> 'sku') = 'COST-2C1-V2'
      AND (res -> 'producto' ->> 'costo')::numeric = 68.00
      AND jsonb_array_length(res -> 'variantes') = 2
      AND EXISTS (
        SELECT 1 FROM jsonb_array_elements(res -> 'variantes') v
        WHERE v ->> 'nombre' = 'Familiar' AND (v ->> 'costo')::numeric = 180.00 AND v ->> 'sku' = 'COST-FAM'
      )
      AND EXISTS (
        SELECT 1 FROM public.registros_auditoria ra
        WHERE ra.tabla = 'productos'
          AND ra.registro_id = (res -> 'producto' ->> 'id')
          AND ra.accion = 'UPDATE'
          AND ra.actor_usuario_id = '00000000-0000-4000-a000-000000000002'::uuid
      )
   FROM _2c1_updated),
  '2C-1 gerente: admin_actualizar_producto_v1 sincroniza variantes, costo/sku y deja traza de auditoría con su actor'
);

-- Protección histórica: producto 105 con variante_id en order_items NO puede convertirse a simple
SELECT is(
  public.admin_actualizar_producto_v1(
    105,
    '{"price_type":"simple","precio":120}'::jsonb,
    NULL
  ) ->> 'error_code',
  'VARIANT_HISTORY_PROTECTED',
  '2C-1 gerente: admin_actualizar_producto_v1 impide pasar producto 105 con historial de variantes a simple'
);

-- Producto 9001 SIN uso histórico SÍ puede convertirse a simple y borra variantes
SELECT ok(
  (
    WITH conv AS (
      SELECT public.admin_actualizar_producto_v1(
        9001,
        '{"price_type":"simple","precio":95,"costo":31,"sku":"SKU-9001-SIMPLE"}'::jsonb,
        NULL
      ) AS payload
    )
    SELECT (payload ->> 'status') = 'success'
       AND (payload -> 'producto' ->> 'price_type') = 'simple'
       AND (payload -> 'producto' ->> 'costo')::numeric = 31.00
       AND jsonb_array_length(payload -> 'variantes') = 0
    FROM conv
  ),
  '2C-1 gerente: admin_actualizar_producto_v1 permite convertir variante sin historial a simple y limpia variantes'
);

-- Modificador: crear + actualizar vía admin_guardar_modificador_v1
CREATE TEMP TABLE _2c1_mod AS
SELECT public.admin_guardar_modificador_v1(
  NULL,
  '{"nombre":"Guacamole Especial 2C1","categoria_id":4,"precio":25,"costo":9.5,"descuento":0,"cantidad_maxima":2,"visible":true,"disponible":true,"sku":"MOD-GUAC"}'::jsonb
) AS res;

SELECT ok(
  (SELECT (res ->> 'status') = 'success'
      AND (res -> 'modificador' ->> 'sku') = 'MOD-GUAC'
      AND (res -> 'modificador' ->> 'costo')::numeric = 9.50
      AND (res -> 'modificador' -> 'modificador_categorias' ->> 'id')::bigint = 4
      AND (
        public.admin_guardar_modificador_v1(
          (res -> 'modificador' ->> 'id')::bigint,
          '{"costo":11.25,"sku":"MOD-GUAC-2"}'::jsonb
        ) -> 'modificador' ->> 'costo'
      )::numeric = 11.25
   FROM _2c1_mod),
  '2C-1 gerente: admin_guardar_modificador_v1 crea y actualiza modificador con costo/sku y categoría embebida'
);

SELECT throws_ok(
  $$SELECT public.admin_guardar_modificador_v1(NULL, '{"nombre":"guacamole especial 2c1","categoria_id":4,"precio":25}'::jsonb)$$,
  '23505',
  NULL,
  '2C-1 gerente: admin_guardar_modificador_v1 conserva código 23505 ante nombre duplicado en categoría'
);

RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
