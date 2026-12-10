-- ======================================================================================
-- TEST SUITE: f3n_esquema_rls_y_grants.test.sql
-- OBJETIVO:   Verificar Fase 3 - M1 (Salones, Mesas QR, Estaciones de Cocina,
--             Configuración Operativa e Impresión, Visibilidad Dual, Idempotencia de
--             Tickets NULLS NOT DISTINCT, Advisors 0001/0006/0008/0011 e InitPlan,
--             grants por columna en productos/mesas y aislamiento RLS por rol).
-- ======================================================================================

BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET search_path TO public, extensions, pg_catalog;

SELECT plan(42);

-- --------------------------------------------------------------------------------------
-- 0. FIXTURE CLIENTE AUTENTICADO (...0012)
-- --------------------------------------------------------------------------------------
INSERT INTO auth.users (
  instance_id, id, aud, role, email, encrypted_password,
  email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
  created_at, updated_at, is_sso_user, is_anonymous
)
VALUES (
  '00000000-0000-0000-0000-000000000000'::uuid,
  '00000000-0000-4000-a000-000000000012'::uuid,
  'authenticated',
  'authenticated',
  'cliente.f3m1@nordikos-synthetic.test',
  '$2a$10$abcdefghijklmnopqrstuvABCDEFGHIJKLMNOPQRSTUVWXYZ01234',
  now(),
  '{"provider":"email","providers":["email"]}'::jsonb,
  '{"nombre_completo":"Cliente F3M1"}'::jsonb,
  now(),
  now(),
  false,
  false
)
ON CONFLICT (id) DO NOTHING;

-- --------------------------------------------------------------------------------------
-- 1. INVARIANTES DE ESQUEMA, ADVISORS (0001, 0006, 0008, 0011) E INITPLAN
-- --------------------------------------------------------------------------------------

-- 1) No existen public.sucursales ni privado.tiene_permiso (Opción A mono-sucursal)
SELECT ok(
  to_regclass('public.sucursales') IS NULL
  AND to_regprocedure('privado.tiene_permiso(text)') IS NULL
  AND to_regprocedure('privado.tiene_permiso(text[])') IS NULL,
  'F3-M1-D1: esquema compatible mono-sucursal sin public.sucursales ni privado.tiene_permiso'
);

-- 2) Todas las tablas nuevas y modificadas existen con RLS activado en las nuevas
SELECT is(
  (
    SELECT count(*)::int
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relkind = 'r'
      AND c.relname IN (
        'configuracion_operativa', 'zonas', 'estaciones_cocina', 'mesas', 'configuracion_impresion'
      )
      AND c.relrowsecurity = true
  ),
  5,
  'F3-M1: las 5 tablas nuevas existen con RLS habilitado'
);

-- 3) Advisor 0001: cero FKs sin índice B-tree NO parcial en tablas F3 y modificadas
SELECT is(
  (
    SELECT count(*)::int
    FROM pg_constraint c
    JOIN pg_class tbl ON tbl.oid = c.conrelid
    JOIN pg_namespace nsp ON nsp.oid = tbl.relnamespace
    WHERE c.contype = 'f'
      AND nsp.nspname = 'public'
      AND tbl.relname IN (
        'configuracion_operativa', 'zonas', 'estaciones_cocina', 'mesas', 'configuracion_impresion',
        'categorias', 'productos', 'orders', 'order_items', 'order_requests', 'tickets'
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
  'F3-M1-0001: cero FKs nuevas o modificadas sin índice NO parcial'
);

-- 4) Advisor 0006: cero políticas permisivas duplicadas por (tabla, rol efectivo, comando)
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
        CASE WHEN r = 'public' THEN ARRAY['anon', 'authenticated']::name[] ELSE ARRAY[r]::name[] END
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
        CASE WHEN er.cmd = 'ALL' THEN ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE']::text[] ELSE ARRAY[er.cmd]::text[] END
      ) AS eff_cmd
    )
    SELECT count(*)::int
    FROM (
      SELECT tablename, effective_role, effective_cmd
      FROM expanded_cmds
      WHERE effective_role IN ('anon', 'authenticated')
      GROUP BY 1, 2, 3
      HAVING count(*) > 1
    ) dups
  ),
  0,
  'F3-M1-0006: cero políticas permisivas duplicadas en esquema public'
);

-- 5) Advisor 0008: cero tablas RLS sin políticas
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
  'F3-M1-0008: cero tablas RLS sin políticas'
);

-- 6) Advisor 0011: todas las funciones nuevas/actualizadas tienen search_path=''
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
  'F3-M1-0011: cero funciones con search_path mutable en public o privado'
);

-- 7) InitPlan en todas las políticas nuevas y existentes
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
  'F3-M1-InitPlan: todas las políticas RLS en public envuelven helpers privado.* en SELECT'
);

-- --------------------------------------------------------------------------------------
-- 2. SEEDS, UNICIDAD NULLS NOT DISTINCT Y TRIGGERS DE COMPATIBILIDAD
-- --------------------------------------------------------------------------------------

-- 8) Estaciones sembradas (parrilla, cocina, barra) y configuracion_operativa
SELECT is(
  (
    SELECT string_agg(codigo || ':' || imprime_comanda::text, ',' ORDER BY orden_visual)
    FROM public.estaciones_cocina
    WHERE sucursal_id = 1 AND activa = true
  ),
  'parrilla:true,cocina:true,barra:true',
  'F3-M1: estaciones parrilla, cocina y barra sembradas en orden con imprime_comanda=true'
);

-- 9) Mapeo inicial de categorías 4..10
SELECT ok(
  (SELECT ec.codigo FROM public.categorias c JOIN public.estaciones_cocina ec ON ec.id = c.estacion_cocina_default_id WHERE c.id = 4) = 'parrilla'
  AND (SELECT ec.codigo FROM public.categorias c JOIN public.estaciones_cocina ec ON ec.id = c.estacion_cocina_default_id WHERE c.id = 5) = 'parrilla'
  AND (SELECT ec.codigo FROM public.categorias c JOIN public.estaciones_cocina ec ON ec.id = c.estacion_cocina_default_id WHERE c.id = 6) = 'parrilla'
  AND (SELECT ec.codigo FROM public.categorias c JOIN public.estaciones_cocina ec ON ec.id = c.estacion_cocina_default_id WHERE c.id = 8) = 'parrilla'
  AND (SELECT ec.codigo FROM public.categorias c JOIN public.estaciones_cocina ec ON ec.id = c.estacion_cocina_default_id WHERE c.id = 7) = 'cocina'
  AND (SELECT ec.codigo FROM public.categorias c JOIN public.estaciones_cocina ec ON ec.id = c.estacion_cocina_default_id WHERE c.id = 10) = 'cocina'
  AND (SELECT ec.codigo FROM public.categorias c JOIN public.estaciones_cocina ec ON ec.id = c.estacion_cocina_default_id WHERE c.id = 9) = 'barra',
  'F3-M1: mapeo inicial de categorías 4..10 a parrilla, cocina y barra aplicado'
);

-- 10) Mesas base con token_qr >= 32 caracteres y único
SELECT ok(
  (SELECT count(*) FROM public.mesas WHERE activa = true) >= 10
  AND (SELECT count(*) FROM public.mesas WHERE pg_catalog.char_length(token_qr) < 32) = 0
  AND EXISTS (SELECT 1 FROM public.configuracion_operativa WHERE sucursal_id = 1 AND pedidos_qr_activos = true),
  'F3-M1: zonas/mesas sembradas con token_qr de >= 128 bits y configuracion_operativa activa'
);

-- 11) Unicidad NULLS NOT DISTINCT en tickets: orden+ronda+estacion(NULL)+tipo no se duplica
INSERT INTO public.orders (
  id, cliente_id, subtotal, total, propina, estado_pedido, estado_pago, tipo_servicio_id
) OVERRIDING SYSTEM VALUE
VALUES (9801, NULL, 100, 100, 0, 'confirmado', 'pendiente', 2);

INSERT INTO public.tickets (order_id, tipo, estacion_cocina_id, ronda, impreso)
VALUES (9801, 'ticket_llevar', NULL, 1, false);

SELECT throws_ok(
  $sql$INSERT INTO public.tickets (order_id, tipo, estacion_cocina_id, ronda, impreso) VALUES (9801, 'ticket_llevar', NULL, 1, false);$sql$,
  '23505',
  NULL,
  'F3-M1-D3: uq_tickets_order_ronda_estacion_tipo (NULLS NOT DISTINCT) bloquea duplicado con estacion_cocina_id NULL'
);

-- 12) Mismo order_id + distinta ronda sí permite nuevo ticket ADICIONAL
INSERT INTO public.tickets (order_id, tipo, estacion_cocina_id, ronda, impreso)
VALUES (9801, 'ticket_llevar', NULL, 2, false);

SELECT is(
  (SELECT count(*)::int FROM public.tickets WHERE order_id = 9801),
  2,
  'F3-M1-D3: distinta ronda permite emitir ticket adicional sin colisión'
);

-- 13) Compatibilidad dual visible <-> visible_menu_web y auditoría en productos
SELECT ok(
  (SELECT visible = false AND visible_menu_web = false AND visible_pos = true FROM public.productos WHERE id = 104),
  'F3-M1-D6: producto 104 (visible=false) conserva visible_menu_web=false y queda visible en POS (visible_pos=true)'
);

UPDATE public.productos SET visible_menu_web = false, visible_pos = false WHERE id = 101;
SELECT ok(
  (SELECT visible = false AND visible_menu_web = false AND visible_pos = false FROM public.productos WHERE id = 101)
  AND EXISTS (
    SELECT 1 FROM public.registros_auditoria
    WHERE tabla = 'productos' AND registro_id = '101' AND accion = 'UPDATE'
      AND (datos_nuevos->>'visible_pos') = 'false'
  ),
  'F3-M1-D6: trigger sincroniza visible=visible_menu_web y auditoría registra cambios de visibilidad dual'
);
UPDATE public.productos SET visible_menu_web = true, visible_pos = true WHERE id = 101;

-- 13b..13d) Casos contradictorios de visibilidad dual en INSERT y UPDATE
INSERT INTO public.productos (
  id, categoria_id, nombre, precio, price_type, disponible, visible, visible_menu_web, orden
) OVERRIDING SYSTEM VALUE
VALUES
  (9802, 4, 'Prod Contradictorio Insert', 100, 'simple', true, true, false, 998),
  (9803, 4, 'Prod Legacy Insert', 100, 'simple', true, false, true, 999);

SELECT ok(
  (SELECT visible = false AND visible_menu_web = false FROM public.productos WHERE id = 9802)
  AND (SELECT visible = false AND visible_menu_web = false FROM public.productos WHERE id = 9803),
  'F3-M1-D6: INSERT con visible=true/visible_menu_web=false prioriza false; INSERT legacy visible=false oculta visible_menu_web'
);

-- Desde (true, true), UPDATE contradictorio cambiando visible=false (y manteniendo visible_menu_web=true igual a OLD)
UPDATE public.productos
SET visible = false, visible_menu_web = true
WHERE id = 101;

SELECT ok(
  (SELECT visible = false AND visible_menu_web = false FROM public.productos WHERE id = 101),
  'F3-M1-D6: UPDATE cambiando solo visible respecto a OLD sincroniza visible_menu_web aun enviando ambos campos'
);

-- Desde estado desincronizado (visible=false, visible_menu_web=true), si ambos cambian contradictoriamente manda visible_menu_web
ALTER TABLE public.productos DISABLE TRIGGER trg_sincronizar_visibilidad_producto;
UPDATE public.productos SET visible = false, visible_menu_web = true WHERE id = 101;
ALTER TABLE public.productos ENABLE TRIGGER trg_sincronizar_visibilidad_producto;

UPDATE public.productos
SET visible = true, visible_menu_web = false
WHERE id = 101;

SELECT ok(
  (SELECT visible = false AND visible_menu_web = false FROM public.productos WHERE id = 101),
  'F3-M1-D6: cuando ambos visible y visible_menu_web difieren de OLD contradictoriamente, prevalece visible_menu_web'
);

UPDATE public.productos SET visible_menu_web = true, visible_pos = true WHERE id = 101;

-- --------------------------------------------------------------------------------------
-- 3. GRANTS POR COLUMNA Y AISLAMIENTO RLS POR ROL
-- --------------------------------------------------------------------------------------

-- 14..18) ANON: lee catálogo web y configuracion_operativa, bloqueado en costo/sku/visible_pos/estacion_cocina_id y tablas operativas
SET LOCAL ROLE anon;

SELECT ok(
  (SELECT count(*) FROM public.configuracion_operativa WHERE sucursal_id = 1) = 1
  AND (SELECT count(*) FROM public.productos WHERE id = 104) = 0,
  'F3-M1 anon: lee configuracion_operativa pero NO ve producto 104 (visible_menu_web=false)'
);

SELECT ok(
  (SELECT count(*) FROM (SELECT id, visible_menu_web, tiempo_preparacion_min FROM public.productos WHERE id = 101) s) = 1,
  'F3-M1 anon: lee columnas públicas nuevas (visible_menu_web, tiempo_preparacion_min)'
);

SELECT throws_ok('SELECT costo FROM public.productos LIMIT 1', '42501', NULL, 'F3-M1 anon: SELECT productos.costo bloqueado (42501)');
SELECT throws_ok('SELECT sku FROM public.productos LIMIT 1', '42501', NULL, 'F3-M1 anon: SELECT productos.sku bloqueado (42501)');
SELECT throws_ok('SELECT visible_pos FROM public.productos LIMIT 1', '42501', NULL, 'F3-M1 anon: SELECT productos.visible_pos bloqueado (42501)');
SELECT throws_ok('SELECT estacion_cocina_id FROM public.productos LIMIT 1', '42501', NULL, 'F3-M1 anon: SELECT productos.estacion_cocina_id bloqueado (42501)');
SELECT throws_ok('SELECT count(*) FROM public.mesas', '42501', NULL, 'F3-M1 anon: SELECT public.mesas bloqueado (42501)');
SELECT throws_ok('SELECT count(*) FROM public.zonas', '42501', NULL, 'F3-M1 anon: SELECT public.zonas bloqueado (42501)');
SELECT throws_ok('SELECT count(*) FROM public.estaciones_cocina', '42501', NULL, 'F3-M1 anon: SELECT public.estaciones_cocina bloqueado (42501)');
SELECT throws_ok('SELECT count(*) FROM public.configuracion_impresion', '42501', NULL, 'F3-M1 anon: SELECT public.configuracion_impresion bloqueado (42501)');

RESET ROLE;

-- 24..27) CLIENTE AUTENTICADO (...0012): sin acceso a salones/mesas/estaciones/token_qr ni costo/sku
SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-a000-000000000012', true);
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-a000-000000000012","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;

SELECT is(
  (SELECT count(*)::int FROM public.zonas)
  + (SELECT count(*)::int FROM public.estaciones_cocina)
  + (SELECT count(*)::int FROM public.configuracion_impresion)
  + (SELECT count(*)::int FROM (SELECT id FROM public.mesas) m)
  + (SELECT count(*)::int FROM public.productos WHERE id = 104),
  0,
  'F3-M1 cliente: ve 0 filas en zonas, estaciones, mesas, configuracion_impresion y productos ocultos en web'
);

SELECT throws_ok('SELECT token_qr FROM public.mesas LIMIT 1', '42501', NULL, 'F3-M1 cliente: SELECT mesas.token_qr bloqueado (42501)');
SELECT throws_ok('SELECT costo FROM public.productos LIMIT 1', '42501', NULL, 'F3-M1 cliente: SELECT productos.costo bloqueado (42501)');
SELECT throws_ok('SELECT sku FROM public.productos LIMIT 1', '42501', NULL, 'F3-M1 cliente: SELECT productos.sku bloqueado (42501)');

-- 28..31) MESERO (...0004): lee catálogo completo POS (incl. 104) y salones/mesas sin token_qr ni escrituras ni costo/sku
SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-a000-000000000004', true);
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-a000-000000000004","role":"authenticated"}', true);

SELECT ok(
  (SELECT count(*) FROM public.zonas) >= 2
  AND (SELECT count(*) FROM public.estaciones_cocina) = 3
  AND (SELECT count(*) FROM (SELECT id, numero, estado, zona_id FROM public.mesas) m) >= 10
  AND (SELECT count(*) FROM (SELECT id, visible_pos, visible_menu_web, estacion_cocina_id FROM public.productos WHERE id = 104) p) = 1,
  'F3-M1 mesero: lee zonas, estaciones, columnas operativas de mesas y producto 104 en catálogo POS'
);

SELECT throws_ok('SELECT token_qr FROM public.mesas LIMIT 1', '42501', NULL, 'F3-M1 mesero: SELECT mesas.token_qr bloqueado (42501)');
SELECT throws_ok('SELECT costo FROM public.productos LIMIT 1', '42501', NULL, 'F3-M1 mesero: SELECT productos.costo bloqueado (42501)');
SELECT throws_ok($sql$INSERT INTO public.zonas (nombre) VALUES ('VIP Hack');$sql$, '42501', NULL, 'F3-M1 mesero: INSERT en zonas bloqueado por RLS (42501)');
SELECT throws_ok($sql$UPDATE public.mesas SET estado = 'ocupada' WHERE numero = 'M1';$sql$, '42501', NULL, 'F3-M1 mesero: UPDATE directo en mesas bloqueado (42501)');

-- 33..34) CAJERO (...0003) y COCINERO (...0005): tampoco ven token_qr ni costo/sku ni escriben estructura
SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-a000-000000000003', true);
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-a000-000000000003","role":"authenticated"}', true);
SELECT throws_ok('SELECT token_qr FROM public.mesas LIMIT 1', '42501', NULL, 'F3-M1 cajero: SELECT mesas.token_qr bloqueado (42501)');

SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-a000-000000000005', true);
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-a000-000000000005","role":"authenticated"}', true);
SELECT throws_ok('SELECT token_qr FROM public.mesas LIMIT 1', '42501', NULL, 'F3-M1 cocinero: SELECT mesas.token_qr bloqueado (42501)');

-- 35) PENDIENTE (...0006): sin acceso a tablas de Fase 3 ni productos ocultos
SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-a000-000000000006', true);
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-a000-000000000006","role":"authenticated"}', true);
SELECT is(
  (SELECT count(*)::int FROM public.zonas)
  + (SELECT count(*)::int FROM public.estaciones_cocina)
  + (SELECT count(*)::int FROM (SELECT id FROM public.mesas) m)
  + (SELECT count(*)::int FROM public.productos WHERE id = 104),
  0,
  'F3-M1 pendiente: recibe 0 filas en zonas, estaciones, mesas y productos ocultos'
);

-- 36..38) ADMIN (...0001) y GERENTE (...0002): gestionan zonas/impresion y editan visibilidad dual, sin bypass a token_qr directo
SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-a000-000000000001', true);
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-a000-000000000001","role":"authenticated"}', true);

INSERT INTO public.zonas (nombre, orden_visual) VALUES ('Bar Grill Test', 99);
INSERT INTO public.configuracion_impresion (nombre_dispositivo, transporte, estacion_cocina_id, ancho_papel_mm)
VALUES ('Térmica Parrilla Test', 'rawbt', (SELECT id FROM public.estaciones_cocina WHERE codigo = 'parrilla'), 80);

SELECT ok(
  EXISTS (SELECT 1 FROM public.zonas WHERE nombre = 'Bar Grill Test')
  AND EXISTS (SELECT 1 FROM public.configuracion_impresion WHERE nombre_dispositivo = 'Térmica Parrilla Test'),
  'F3-M1 admin: puede crear registros en zonas y configuracion_impresion vía RLS'
);

SELECT throws_ok('SELECT token_qr FROM public.mesas LIMIT 1', '42501', NULL, 'F3-M1 admin: SELECT directo de mesas.token_qr sigue bloqueado por columna (solo RPC)');

SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-a000-000000000002', true);
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-a000-000000000002","role":"authenticated"}', true);

UPDATE public.zonas SET descripcion = 'Zona editada por gerente' WHERE nombre = 'Bar Grill Test';
SELECT is(
  (SELECT descripcion FROM public.zonas WHERE nombre = 'Bar Grill Test'),
  'Zona editada por gerente',
  'F3-M1 gerente: puede actualizar zonas vía RLS'
);

RESET ROLE;
SELECT * FROM finish();
ROLLBACK;
