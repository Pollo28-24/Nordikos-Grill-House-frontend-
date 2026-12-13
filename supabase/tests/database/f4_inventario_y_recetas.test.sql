-- ======================================================================================
-- TEST SUITE: f4_inventario_y_recetas.test.sql
-- OBJETIVO:   Verificar Fase 4 (B1):
--             - Mono-sucursal compatible (sin public.sucursales ni privado.tiene_permiso)
--             - Advisors 0001/0006/0008/0011 = 0 en todas las tablas y funciones
--             - Proveedores, Insumos, Subproductos, Recetas (simple/variante/modificador/
--               subproducto) con merma, Compras con CPP y recálculo en cascada
--             - Descuento atómico e idempotente en órdenes, rondas adicionales, ajuste
--               de cantidad y reversa por cancelación + snapshot costo_unitario
--             - Candado append-only (42501) en movimientos_inventario
--             - Conteo físico, merma cocina y aislamiento estricto por rol
-- ======================================================================================

BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET search_path TO public, extensions, pg_catalog;

SELECT plan(34);

-- --------------------------------------------------------------------------------------
-- 0. FIXTURES SINTÉTICOS (Cocinero ...0401 y Cliente ...0402)
-- --------------------------------------------------------------------------------------
INSERT INTO auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at, is_sso_user, is_anonymous
)
VALUES
  (
    '00000000-0000-0000-0000-000000000000'::uuid,
    '00000000-0000-4000-a000-000000000401'::uuid,
    'authenticated', 'authenticated', 'cocinero.f4@nordikos-synthetic.test',
    '$2a$10$abcdefghijklmnopqrstuvABCDEFGHIJKLMNOPQRSTUVWXYZ01234',
    now(),
    '{"origen_alta":"panel_admin","rol_inicial":"cocinero"}'::jsonb,
    '{"nombre_completo":"Cocinero F4"}'::jsonb,
    now(), now(), false, false
  ),
  (
    '00000000-0000-0000-0000-000000000000'::uuid,
    '00000000-0000-4000-a000-000000000402'::uuid,
    'authenticated', 'authenticated', 'cliente.f4@nordikos-synthetic.test',
    '$2a$10$abcdefghijklmnopqrstuvABCDEFGHIJKLMNOPQRSTUVWXYZ01234',
    now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{"nombre_completo":"Cliente F4"}'::jsonb,
    now(), now(), false, false
  )
ON CONFLICT (id) DO NOTHING;

-- --------------------------------------------------------------------------------------
-- 1..6) INVARIANTES DE ESQUEMA, SEED Y ADVISORS (0001, 0006, 0008, 0011)
-- --------------------------------------------------------------------------------------

-- 1) Mono-sucursal sin sucursales ni tiene_permiso
SELECT ok(
  to_regclass('public.sucursales') IS NULL
  AND to_regprocedure('privado.tiene_permiso(text)') IS NULL
  AND to_regprocedure('privado.tiene_permiso(text[])') IS NULL,
  'F4-D1: compatibilidad mono-sucursal preservada sin sucursales ni tiene_permiso'
);

-- 2) Las 11 tablas nuevas tienen RLS habilitado
SELECT is(
  (
    SELECT count(*)::int
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relkind = 'r'
      AND c.relname IN (
        'proveedores', 'categorias_insumos', 'insumos', 'subproductos', 'recetas', 'items_receta',
        'compras_insumos', 'items_compra_insumo', 'movimientos_inventario',
        'conteos_fisicos', 'items_conteo_fisico'
      )
      AND c.relrowsecurity = true
  ),
  11,
  'F4-M1/M2: las 11 tablas nuevas tienen RLS habilitado'
);

-- 3) Seed base de 7 categorías de insumos
SELECT is(
  (SELECT count(*)::int FROM public.categorias_insumos WHERE sucursal_id = 1),
  7,
  'F4-M1: seed inicial de 7 categorias_insumos'
);

-- 4) Advisor 0001: cero FKs en tablas F4 y modificadas sin índice B-tree NO parcial
SELECT is(
  (
    SELECT count(*)::int
    FROM pg_constraint c
    JOIN pg_class tbl ON tbl.oid = c.conrelid
    JOIN pg_namespace nsp ON nsp.oid = tbl.relnamespace
    WHERE c.contype = 'f'
      AND nsp.nspname = 'public'
      AND tbl.relname IN (
        'proveedores', 'categorias_insumos', 'insumos', 'subproductos', 'recetas', 'items_receta',
        'compras_insumos', 'items_compra_insumo', 'movimientos_inventario',
        'conteos_fisicos', 'items_conteo_fisico', 'order_items', 'order_item_modificadores'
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
  'F4-0001: cero FKs nuevas/modificadas sin índice NO parcial'
);

-- 5) Advisor 0006 & 0008: cero políticas permisivas duplicadas y cero tablas RLS sin políticas
SELECT is(
  (
    WITH expanded_roles AS (
      SELECT p.tablename, p.policyname, eff_role::text AS effective_role, p.cmd
      FROM pg_policies p,
      LATERAL unnest(p.roles) AS r,
      LATERAL unnest(
        CASE WHEN r = 'public' THEN ARRAY['anon', 'authenticated']::name[] ELSE ARRAY[r]::name[] END
      ) AS eff_role
      WHERE p.schemaname = 'public' AND p.permissive = 'PERMISSIVE'
    ),
    expanded_cmds AS (
      SELECT DISTINCT er.tablename, er.policyname, er.effective_role, eff_cmd AS effective_cmd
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
  'F4-0006: cero políticas permisivas duplicadas en esquema public'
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
        SELECT 1 FROM pg_policies p WHERE p.schemaname = 'public' AND p.tablename = c.relname
      )
  ) + (
    SELECT count(*)::int
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname IN ('public', 'privado')
      AND (p.proconfig IS NULL OR NOT ('search_path=""' = ANY(p.proconfig) OR 'search_path=' = ANY(p.proconfig)))
  ),
  0,
  'F4-0008/0011: todas las tablas RLS tienen políticas y todas las funciones search_path vacío'
);

-- --------------------------------------------------------------------------------------
-- SETUP DE DATOS DE PRUEBA (Proveedores, Insumos, Productos, Variantes, Modificadores)
-- --------------------------------------------------------------------------------------
DO $$
DECLARE
  v_cat_id bigint;
  v_prov_id bigint;
  v_ins_carne bigint;
  v_ins_pan bigint;
  v_ins_ajo bigint;
  v_ins_tocino bigint;
  v_subprod_aderezo bigint;
  v_prod_simple bigint;
  v_prod_var_parent bigint;
  v_variante_id bigint;
  v_mod_cat_id bigint;
  v_mod_id bigint;
  v_compra1_id bigint;
  v_compra2_id bigint;
  v_receta_id bigint;
BEGIN
  SELECT id INTO v_cat_id FROM public.categorias_insumos WHERE nombre = 'Proteínas y Cortes' LIMIT 1;

  INSERT INTO public.proveedores (nombre, contacto_nombre, telefono)
  VALUES ('Carnicería Nórdica Test', 'Juan', '555000111')
  RETURNING id INTO v_prov_id;

  INSERT INTO public.insumos (categoria_id, proveedor_preferido_id, nombre, unidad_medida, stock_minimo, merma_estandar_pct)
  VALUES
    (v_cat_id, v_prov_id, 'Carne Asada F4', 'g', 300, 20.00),
    (v_cat_id, v_prov_id, 'Pan Brioche F4', 'pza', 5, 0.00),
    (v_cat_id, v_prov_id, 'Ajo Base F4', 'g', 50, 0.00),
    (v_cat_id, v_prov_id, 'Tocino F4', 'g', 100, 0.00)
  ON CONFLICT DO NOTHING;

  SELECT id INTO v_ins_carne FROM public.insumos WHERE nombre = 'Carne Asada F4';
  SELECT id INTO v_ins_pan FROM public.insumos WHERE nombre = 'Pan Brioche F4';
  SELECT id INTO v_ins_ajo FROM public.insumos WHERE nombre = 'Ajo Base F4';
  SELECT id INTO v_ins_tocino FROM public.insumos WHERE nombre = 'Tocino F4';

  INSERT INTO public.subproductos (nombre, unidad_medida, rendimiento_lote)
  VALUES ('Aderezo Casa F4', 'g', 100)
  RETURNING id INTO v_subprod_aderezo;

  INSERT INTO public.productos (nombre, price_type, precio, disponible, visible, visible_pos, visible_menu_web)
  VALUES ('Burger Simple F4', 'simple', 180.00, true, true, true, true)
  RETURNING id INTO v_prod_simple;

  INSERT INTO public.productos (nombre, price_type, precio, disponible, visible, visible_pos, visible_menu_web)
  VALUES ('Corte Variable F4', 'variants', 0.00, true, true, true, true)
  RETURNING id INTO v_prod_var_parent;

  INSERT INTO public.producto_variantes (producto_id, nombre, precio, disponible)
  VALUES (v_prod_var_parent, '400g F4', 320.00, true)
  RETURNING id INTO v_variante_id;

  INSERT INTO public.modificador_categorias (nombre, tipo_seleccion, min_selections, max_selections, visible)
  VALUES ('Extras F4', 'CHECKBOX', 0, 5, true)
  RETURNING id INTO v_mod_cat_id;

  INSERT INTO public.modificadores (categoria_id, nombre, precio, visible, disponible)
  VALUES (v_mod_cat_id, 'Tocino Extra F4', 25.00, true, true)
  RETURNING id INTO v_mod_id;

  INSERT INTO public.producto_modificadores (producto_id, modificador_id, cantidad_maxima)
  VALUES (v_prod_simple, v_mod_id, 5);

  -- Guardar IDs en configuración local de sesión para los tests posteriores
  PERFORM set_config('test.f4_prov_id', v_prov_id::text, true);
  PERFORM set_config('test.f4_ins_carne', v_ins_carne::text, true);
  PERFORM set_config('test.f4_ins_pan', v_ins_pan::text, true);
  PERFORM set_config('test.f4_ins_ajo', v_ins_ajo::text, true);
  PERFORM set_config('test.f4_ins_tocino', v_ins_tocino::text, true);
  PERFORM set_config('test.f4_subprod_aderezo', v_subprod_aderezo::text, true);
  PERFORM set_config('test.f4_prod_simple', v_prod_simple::text, true);
  PERFORM set_config('test.f4_prod_var_parent', v_prod_var_parent::text, true);
  PERFORM set_config('test.f4_variante_id', v_variante_id::text, true);
  PERFORM set_config('test.f4_mod_id', v_mod_id::text, true);
END $$;

-- Autenticar como ADMIN (...0001) para probar RPCs de recetas y compras
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-a000-000000000001', true);
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-a000-000000000001","role":"authenticated"}', true);

-- --------------------------------------------------------------------------------------
-- 7..12) RECETAS CON MERMA, COMPRAS CON CPP Y CASCADA DE COSTOS
-- --------------------------------------------------------------------------------------

-- 7) Guardar receta de subproducto (100g Ajo -> rinde 100g Aderezo Casa F4)
SELECT is(
  (public.guardar_receta_v1(
    jsonb_build_object(
      'subproducto_id', current_setting('test.f4_subprod_aderezo')::bigint,
      'cantidad_rendimiento', 100
    ),
    jsonb_build_array(
      jsonb_build_object(
        'insumo_id', current_setting('test.f4_ins_ajo')::bigint,
        'cantidad_neta', 100
      )
    )
  )) ->> 'status',
  'success',
  'F4-M3: guardar_receta_v1 crea receta de subproducto'
);

-- 8) Guardar receta producto simple (160g netos carne c/20% merma = 200g brutos + 1 Pan + 50g Aderezo)
SELECT is(
  (public.guardar_receta_v1(
    jsonb_build_object(
      'producto_id', current_setting('test.f4_prod_simple')::bigint,
      'cantidad_rendimiento', 1
    ),
    jsonb_build_array(
      jsonb_build_object('insumo_id', current_setting('test.f4_ins_carne')::bigint, 'cantidad_neta', 160),
      jsonb_build_object('insumo_id', current_setting('test.f4_ins_pan')::bigint, 'cantidad_neta', 1),
      jsonb_build_object('subproducto_componente_id', current_setting('test.f4_subprod_aderezo')::bigint, 'cantidad_neta', 50)
    )
  )) ->> 'status',
  'success',
  'F4-M3: guardar_receta_v1 crea receta producto simple'
);

-- 9) Guardar receta variante (320g netos carne c/20% merma = 400g brutos) y modificador (50g tocino)
SELECT ok(
  (public.guardar_receta_v1(
    jsonb_build_object('variante_id', current_setting('test.f4_variante_id')::bigint, 'cantidad_rendimiento', 1),
    jsonb_build_array(jsonb_build_object('insumo_id', current_setting('test.f4_ins_carne')::bigint, 'cantidad_neta', 320))
  ) ->> 'status') = 'success'
  AND (public.guardar_receta_v1(
    jsonb_build_object('modificador_id', current_setting('test.f4_mod_id')::bigint, 'cantidad_rendimiento', 1),
    jsonb_build_array(jsonb_build_object('insumo_id', current_setting('test.f4_ins_tocino')::bigint, 'cantidad_neta', 50))
  ) ->> 'status') = 'success',
  'F4-M3: guardar_receta_v1 crea recetas de variante y modificador'
);

-- 10) Trigger activó controla_inventario = true en productos con receta
SELECT ok(
  (SELECT controla_inventario FROM public.productos WHERE id = current_setting('test.f4_prod_simple')::bigint)
  AND (SELECT controla_inventario FROM public.productos WHERE id = current_setting('test.f4_prod_var_parent')::bigint),
  'F4-M3: receta activa habilita productos.controla_inventario = true automáticamente'
);

-- Ejecutar Compra #1 y Compra #2 para validar CPP y cascada completa
DO $$
DECLARE
  v_c1 bigint;
  v_c2 bigint;
  v_res1 jsonb;
  v_res2 jsonb;
BEGIN
  INSERT INTO public.compras_insumos (proveedor_id, folio_factura)
  VALUES (current_setting('test.f4_prov_id')::bigint, 'FAC-F4-001')
  RETURNING id INTO v_c1;

  INSERT INTO public.items_compra_insumo (compra_id, insumo_id, cantidad, costo_unitario)
  VALUES
    (v_c1, current_setting('test.f4_ins_carne')::bigint, 1000, 0.20),
    (v_c1, current_setting('test.f4_ins_pan')::bigint, 20, 10.00),
    (v_c1, current_setting('test.f4_ins_ajo')::bigint, 500, 0.10),
    (v_c1, current_setting('test.f4_ins_tocino')::bigint, 500, 0.40);

  v_res1 := public.confirmar_compra_insumos_v1(v_c1);

  -- Compra #2 cambia precio de Carne de $0.20 a $0.30 con 1000g más -> CPP esperado = 0.2500
  INSERT INTO public.compras_insumos (proveedor_id, folio_factura)
  VALUES (current_setting('test.f4_prov_id')::bigint, 'FAC-F4-002')
  RETURNING id INTO v_c2;

  INSERT INTO public.items_compra_insumo (compra_id, insumo_id, cantidad, costo_unitario)
  VALUES (v_c2, current_setting('test.f4_ins_carne')::bigint, 1000, 0.30);

  v_res2 := public.confirmar_compra_insumos_v1(v_c2);
  PERFORM set_config('test.f4_c1', v_c1::text, true);
  PERFORM set_config('test.f4_c2', v_c2::text, true);
END $$;

-- 11) CPP exacto = 0.2500 y stock = 2000g en Carne Asada F4
SELECT is(
  (SELECT stock_actual::numeric(14,2) || ':' || costo_promedio_ponderado::numeric(14,4) || ':' || ultimo_costo_compra::numeric(14,2)
   FROM public.insumos WHERE id = current_setting('test.f4_ins_carne')::bigint),
  '2000.00:0.2500:0.30',
  'F4-M3: CPP ponderado = 0.2500 tras compras @0.20 y @0.30'
);

-- 12) Cascada automática a subproducto ($0.10/g), producto ($65.00), variante ($100.00) y modificador ($20.00)
SELECT is(
  (SELECT costo_unitario::numeric(14,2) FROM public.subproductos WHERE id = current_setting('test.f4_subprod_aderezo')::bigint)
  || ':' || (
    SELECT (el ->> 'costo')::numeric(10,2)
    FROM jsonb_array_elements(public.admin_obtener_costos_catalogo_v1() -> 'productos') el
    WHERE (el ->> 'id')::bigint = current_setting('test.f4_prod_simple')::bigint
  )
  || ':' || (
    SELECT (el ->> 'costo')::numeric(10,2)
    FROM jsonb_array_elements(public.admin_obtener_costos_catalogo_v1() -> 'variantes') el
    WHERE (el ->> 'id')::bigint = current_setting('test.f4_variante_id')::bigint
  )
  || ':' || (
    SELECT (el ->> 'costo')::numeric(10,2)
    FROM jsonb_array_elements(public.admin_obtener_costos_catalogo_v1() -> 'modificadores') el
    WHERE (el ->> 'id')::bigint = current_setting('test.f4_mod_id')::bigint
  ),
  '0.10:65.00:100.00:20.00',
  'F4-M3: recálculo en cascada actualiza subproducto, producto simple, variante y modificador'
);

-- --------------------------------------------------------------------------------------
-- 13..19) ÓRDENES, MERMA AUTOMÁTICA, IDEMPOTENCIA, RONDAS, AJUSTE, CANCELACIÓN Y KARDEX
-- --------------------------------------------------------------------------------------
DO $$
DECLARE
  v_metodo_id bigint;
  v_res jsonb;
  v_order_id bigint;
  v_first_item_id bigint;
BEGIN
  SELECT id INTO v_metodo_id FROM public.metodos_pago WHERE activo = true ORDER BY id LIMIT 1;

  -- Orden 1: 2x Burger Simple F4 (+ Tocino Extra F4 x1 por burger) + 1x Corte Variable 400g
  -- Carne esperada: (2 * 200g) + (1 * 400g) = 800g -> stock Carne: 2000 - 800 = 1200g
  -- Pan esperado: 2 pzas -> stock Pan: 20 - 2 = 18
  -- Ajo esperado (vía Aderezo 50g x 2): 100g -> stock Ajo: 500 - 100 = 400g
  -- Tocino esperado (50g x 2 burgers): 100g -> stock Tocino: 500 - 100 = 400g
  v_res := public.orders_create_v1(
    NULL,
    v_metodo_id,
    1,
    NULL,
    0,
    jsonb_build_array(
      jsonb_build_object(
        'producto_id', current_setting('test.f4_prod_simple')::bigint,
        'cantidad', 2,
        'modificadores', jsonb_build_array(
          jsonb_build_object('modificador_id', current_setting('test.f4_mod_id')::bigint, 'cantidad', 1)
        )
      ),
      jsonb_build_object(
        'producto_id', current_setting('test.f4_prod_var_parent')::bigint,
        'variante_id', current_setting('test.f4_variante_id')::bigint,
        'cantidad', 1
      )
    ),
    'f4-test-order-1'
  );

  v_order_id := (v_res ->> 'order_id')::bigint;
  PERFORM set_config('test.f4_order_1', v_order_id::text, true);

  SELECT id INTO v_first_item_id
  FROM public.order_items
  WHERE order_id = v_order_id
    AND producto_id = current_setting('test.f4_prod_simple')::bigint
  LIMIT 1;
  PERFORM set_config('test.f4_order_1_item', v_first_item_id::text, true);
END $$;

-- 13) Stock tras orden #1 con merma y subproducto
SELECT is(
  (SELECT stock_actual::numeric(14,2) FROM public.insumos WHERE id = current_setting('test.f4_ins_carne')::bigint)
  || ':' || (SELECT stock_actual::numeric(14,2) FROM public.insumos WHERE id = current_setting('test.f4_ins_pan')::bigint)
  || ':' || (SELECT stock_actual::numeric(14,2) FROM public.insumos WHERE id = current_setting('test.f4_ins_ajo')::bigint)
  || ':' || (SELECT stock_actual::numeric(14,2) FROM public.insumos WHERE id = current_setting('test.f4_ins_tocino')::bigint),
  '1200.00:18.00:400.00:400.00',
  'F4-M3: orders_create_v1 descuenta carne (c/20% merma), pan, subproducto (ajo) y modificador (tocino)'
);

-- 14) Snapshot de costo_unitario guardado en order_items y order_item_modificadores
SELECT is(
  (SELECT costo_unitario::numeric(12,2) FROM public.order_items WHERE id = current_setting('test.f4_order_1_item')::bigint)
  || ':' || (SELECT costo_unitario::numeric(12,2) FROM public.order_item_modificadores WHERE order_item_id = current_setting('test.f4_order_1_item')::bigint LIMIT 1),
  '65.00:20.00',
  'F4-M3: snapshot costo_unitario guardado en order_items (65.00) y order_item_modificadores (20.00)'
);

-- 15) Idempotencia de descontar_inventario_orden_v1
SELECT ok(
  (public.descontar_inventario_orden_v1(current_setting('test.f4_order_1')::bigint) ->> 'movimientos_aplicados')::int = 0
  AND (SELECT stock_actual::numeric(14,2) FROM public.insumos WHERE id = current_setting('test.f4_ins_carne')::bigint) = 1200.00,
  'F4-M3: descontar_inventario_orden_v1 es 100% idempotente'
);

-- 16) Ronda adicional (agregar_items_orden_v1) descuenta +1 Burger Simple (Carne -200 -> 1000, Pan -1 -> 17)
DO $$
DECLARE
  v_res jsonb;
BEGIN
  v_res := public.agregar_items_orden_v1(
    current_setting('test.f4_order_1')::bigint,
    jsonb_build_array(
      jsonb_build_object('producto_id', current_setting('test.f4_prod_simple')::bigint, 'cantidad', 1)
    ),
    NULL,
    NULL,
    'f4-test-order-1-r2'
  );
  PERFORM set_config('test.f4_r2_status', COALESCE(v_res ->> 'status', ''), true);
END $$;

SELECT ok(
  current_setting('test.f4_r2_status') = 'success'
  AND (SELECT stock_actual::numeric(14,2) FROM public.insumos WHERE id = current_setting('test.f4_ins_carne')::bigint) = 1000.00
  AND (SELECT stock_actual::numeric(14,2) FROM public.insumos WHERE id = current_setting('test.f4_ins_pan')::bigint) = 17.00,
  'F4-M3: agregar_items_orden_v1 descuenta exactamente el delta de ronda 2'
);

-- 17) Ajustar cantidad en línea (bajar de 2 a 1 burger c/tocino -> devuelve 200g carne, 1 pan, 50g ajo, 50g tocino)
DO $$
DECLARE
  v_res jsonb;
BEGIN
  v_res := public.ajustar_cantidad_item_orden_v1(
    current_setting('test.f4_order_1')::bigint,
    current_setting('test.f4_order_1_item')::bigint,
    1,
    'Ajuste por corrección de mesa F4'
  );
  PERFORM set_config('test.f4_adj_status', COALESCE(v_res ->> 'status', ''), true);
END $$;

SELECT ok(
  current_setting('test.f4_adj_status') = 'success'
  AND (SELECT stock_actual::numeric(14,2) FROM public.insumos WHERE id = current_setting('test.f4_ins_carne')::bigint) = 1200.00
  AND (SELECT stock_actual::numeric(14,2) FROM public.insumos WHERE id = current_setting('test.f4_ins_tocino')::bigint) = 450.00,
  'F4-M3: ajustar_cantidad_item_orden_v1 reversa delta de ingredientes y modificadores'
);

-- 18) Cancelación de orden completa reversa 100% del stock al valor original previo a la orden
DO $$
DECLARE
  v_res jsonb;
BEGIN
  v_res := public.cancelar_orden_v1(current_setting('test.f4_order_1')::bigint, 'Cancelación prueba F4');
  PERFORM set_config('test.f4_cancel_status', COALESCE(v_res ->> 'status', ''), true);
END $$;

SELECT ok(
  current_setting('test.f4_cancel_status') = 'success'
  AND (SELECT stock_actual::numeric(14,2) FROM public.insumos WHERE id = current_setting('test.f4_ins_carne')::bigint) = 2000.00
  AND (SELECT stock_actual::numeric(14,2) FROM public.insumos WHERE id = current_setting('test.f4_ins_pan')::bigint) = 20.00
  AND (SELECT stock_actual::numeric(14,2) FROM public.insumos WHERE id = current_setting('test.f4_ins_ajo')::bigint) = 500.00
  AND (SELECT stock_actual::numeric(14,2) FROM public.insumos WHERE id = current_setting('test.f4_ins_tocino')::bigint) = 500.00,
  'F4-M3: cancelar_orden_v1 reversa exactamente el 100% del consumo de la orden'
);

-- 19) Idempotencia en reversar_inventario_cancelacion_v1 tras cancelación ya ejecutada
SELECT is(
  (public.reversar_inventario_cancelacion_v1(current_setting('test.f4_order_1')::bigint) ->> 'movimientos_aplicados')::int,
  0,
  'F4-M3: reversar_inventario_cancelacion_v1 es idempotente tras cancelación'
);

-- 20..21) Candado append-only (42501) sobre movimientos_inventario (incluso bajo postgres/service_role)
RESET ROLE;
SELECT throws_ok(
  'UPDATE public.movimientos_inventario SET cantidad = 999 WHERE id = (SELECT id FROM public.movimientos_inventario LIMIT 1)',
  '42501',
  NULL,
  'F4-M2: UPDATE sobre movimientos_inventario bloqueado por candado append-only (42501)'
);

SELECT throws_ok(
  'DELETE FROM public.movimientos_inventario WHERE id = (SELECT id FROM public.movimientos_inventario LIMIT 1)',
  '42501',
  NULL,
  'F4-M2: DELETE sobre movimientos_inventario bloqueado por candado append-only (42501)'
);

-- --------------------------------------------------------------------------------------
-- 22..29) MERMA COCINA Y AISLAMIENTO ESTRICTO DEL ROL COCINERO / CLIENTE / ANON
-- --------------------------------------------------------------------------------------
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-a000-000000000401', true);
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-a000-000000000401","role":"authenticated"}', true);

-- 22) Cocinero obtiene catálogo de insumos para merma sin campos de costo
SELECT ok(
  (public.obtener_insumos_merma_v1() ->> 'status') = 'success'
  AND NOT ((public.obtener_insumos_merma_v1()::text) LIKE '%costo_promedio_ponderado%'),
  'F4-M3: cocinero consulta obtener_insumos_merma_v1 sin filtración de costos'
);

-- 23) Cocinero registra merma con motivo válido -> descuenta 1800g de Carne -> queda 200g -> estado_stock = 'bajo_minimo'
SELECT is(
  (public.registrar_merma_cocina_v1(
    current_setting('test.f4_ins_carne')::bigint,
    1800,
    'Corte quemado en parrilla por corte de gas'
  ) ->> 'estado_stock'),
  'bajo_minimo',
  'F4-M3: cocinero registra merma con motivo y actualiza stock a bajo_minimo'
);

-- 24) Cocinero recibe validation_error si motivo es vacío
SELECT is(
  (public.registrar_merma_cocina_v1(current_setting('test.f4_ins_carne')::bigint, 10, '  ') ->> 'error_code'),
  'REASON_REQUIRED',
  'F4-M3: merma exige motivo obligatorio'
);

-- 25..27) Cocinero bloqueado (42501) en RPCs administrativas de compras, conteos y márgenes
SELECT throws_ok(
  format('SELECT public.confirmar_compra_insumos_v1(%s)', current_setting('test.f4_c1')::bigint),
  '42501',
  NULL,
  'F4-M3: cocinero bloqueado (42501) en confirmar_compra_insumos_v1'
);

SELECT throws_ok(
  'SELECT public.obtener_margenes_productos_v1(NULL, NULL)',
  '42501',
  NULL,
  'F4-M3: cocinero bloqueado (42501) en obtener_margenes_productos_v1'
);

SELECT throws_ok(
  'SELECT public.guardar_receta_v1(''{}''::jsonb, ''[]''::jsonb)',
  '42501',
  NULL,
  'F4-M3: cocinero bloqueado (42501) en guardar_receta_v1'
);

-- 28) Cocinero ve 0 filas en insumos, movimientos_inventario y v_margenes_productos vía RLS
SELECT is(
  (SELECT count(*)::int FROM public.insumos)
  + (SELECT count(*)::int FROM public.movimientos_inventario)
  + (SELECT count(*)::int FROM public.v_margenes_productos),
  0,
  'F4-RLS: cocinero recibe 0 filas en insumos, kardex y v_margenes_productos'
);

-- 29) Cliente bloqueado (42501) en RPCs de inventario y merma
SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-a000-000000000402', true);
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-a000-000000000402","role":"authenticated"}', true);

SELECT throws_ok(
  'SELECT public.obtener_insumos_merma_v1()',
  '42501',
  NULL,
  'F4-RLS: cliente autenticado bloqueado (42501) en obtener_insumos_merma_v1'
);

-- 30) Anon bloqueado en funciones F4 (REVOKE EXECUTE -> 42501)
SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claim.sub', '', true);
SELECT set_config('request.jwt.claims', '{}', true);

SELECT throws_ok(
  format('SELECT public.registrar_merma_cocina_v1(%s, 1, ''test'')', current_setting('test.f4_ins_carne')::bigint),
  '42501',
  NULL,
  'F4-ACL: anon no puede invocar registrar_merma_cocina_v1'
);

-- --------------------------------------------------------------------------------------
-- 31..34) CONTEO FÍSICO Y VISTA DE MÁRGENES COMO GERENTE (...0002)
-- --------------------------------------------------------------------------------------
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-a000-000000000002', true);
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-a000-000000000002","role":"authenticated"}', true);

DO $$
DECLARE
  v_conteo_id bigint;
  v_res jsonb;
BEGIN
  -- Carne estaba en 200g tras merma de 1800g; conteo físico registra 1500g
  INSERT INTO public.conteos_fisicos (notas, creado_por)
  VALUES ('Conteo semanal parrilla F4', '00000000-0000-4000-a000-000000000002'::uuid)
  RETURNING id INTO v_conteo_id;

  INSERT INTO public.items_conteo_fisico (conteo_id, insumo_id, cantidad_contada)
  VALUES (v_conteo_id, current_setting('test.f4_ins_carne')::bigint, 1500);

  PERFORM set_config('test.f4_conteo_id', v_conteo_id::text, true);
  v_res := public.cerrar_conteo_fisico_v1(v_conteo_id);
  PERFORM set_config('test.f4_conteo_status', COALESCE(v_res ->> 'status', ''), true);
END $$;

-- 31) cerrar_conteo_fisico_v1 ajusta stock a 1500 y crea ajuste_conteo (+1300 respecto a 200)
SELECT ok(
  current_setting('test.f4_conteo_status') = 'success'
  AND (
    SELECT diferencia::numeric(14,2)
    FROM public.items_conteo_fisico
    WHERE conteo_id = current_setting('test.f4_conteo_id')::bigint
  ) = 1300.00
  AND EXISTS (
    SELECT 1 FROM public.movimientos_inventario m
    WHERE m.referencia_tabla = 'conteos_fisicos'
      AND m.referencia_id = current_setting('test.f4_conteo_id')::bigint
      AND m.tipo_movimiento = 'ajuste_conteo'
      AND m.cantidad = 1300
  ),
  'F4-M3: cerrar_conteo_fisico_v1 ajusta diferencia en insumos y genera kardex ajuste_conteo'
);

-- Crear orden nueva activa con 1x Burger Simple F4 ($180 venta, $65 costo) después del conteo
DO $$
DECLARE
  v_metodo_id bigint;
  v_res_ord jsonb;
  v_ord2_id bigint;
BEGIN
  SELECT id INTO v_metodo_id FROM public.metodos_pago WHERE activo = true ORDER BY id LIMIT 1;
  v_res_ord := public.orders_create_v1(
    NULL,
    v_metodo_id,
    1,
    NULL,
    0,
    jsonb_build_array(
      jsonb_build_object('producto_id', current_setting('test.f4_prod_simple')::bigint, 'cantidad', 1)
    ),
    'f4-test-order-margin'
  );
  v_ord2_id := (v_res_ord ->> 'order_id')::bigint;
  PERFORM set_config('test.f4_order_2', v_ord2_id::text, true);
END $$;

-- 32) Descuento de orden #2 deja carne en 1500 - 200 = 1300g
SELECT is(
  (SELECT stock_actual::numeric(14,2) FROM public.insumos WHERE id = current_setting('test.f4_ins_carne')::bigint),
  1300.00,
  'F4-M3: segunda orden descuenta 200g tras ajuste de conteo físico'
);

-- 33) Vista v_margenes_productos y RPC obtener_margenes_productos_v1 reportan utilidad bruta real
SELECT ok(
  EXISTS (
    SELECT 1 FROM public.v_margenes_productos v
    WHERE v.producto_id = current_setting('test.f4_prod_simple')::bigint
      AND v.ingreso_neto >= 180.00
      AND v.costo_ventas >= 65.00
      AND v.utilidad_bruta >= 115.00
      AND v.margen_bruto_pct > 0
  )
  AND (public.obtener_margenes_productos_v1(NULL, NULL) -> 'resumen' ->> 'utilidad_bruta')::numeric >= 115.00,
  'F4-M3: v_margenes_productos y obtener_margenes_productos_v1 calculan ingreso, costo y margen real'
);

-- 34) Inmutabilidad histórica de márgenes: si sube CPP después de la venta, la orden vieja mantiene costo_unitario = 65.00
DO $$
DECLARE
  v_c3 bigint;
BEGIN
  INSERT INTO public.compras_insumos (proveedor_id, folio_factura)
  VALUES (current_setting('test.f4_prov_id')::bigint, 'FAC-F4-003')
  RETURNING id INTO v_c3;

  INSERT INTO public.items_compra_insumo (compra_id, insumo_id, cantidad, costo_unitario)
  VALUES (v_c3, current_setting('test.f4_ins_carne')::bigint, 1300, 0.95);

  PERFORM public.confirmar_compra_insumos_v1(v_c3);
END $$;

SELECT ok(
  (
    SELECT oi.costo_unitario::numeric(12,2)
    FROM public.order_items oi
    WHERE oi.order_id = current_setting('test.f4_order_2')::bigint
    LIMIT 1
  ) = 65.00
  AND (
    SELECT (el ->> 'costo')::numeric(10,2)
    FROM jsonb_array_elements(public.admin_obtener_costos_catalogo_v1() -> 'productos') el
    WHERE (el ->> 'id')::bigint = current_setting('test.f4_prod_simple')::bigint
  ) > 65.00,
  'F4-M3: snapshot histórico de orden conserva 65.00 aunque el costo futuro del catálogo aumente'
);

RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
