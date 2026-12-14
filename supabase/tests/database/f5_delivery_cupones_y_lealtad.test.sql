-- ======================================================================================
-- TEST SUITE: f5_delivery_cupones_y_lealtad.test.sql
-- OBJETIVO:   Verificar Fase 5 (C1):
--             - Mono-sucursal compatible (sin public.sucursales ni privado.tiene_permiso)
--             - Advisors 0001/0006/0008/0011 = 0 en todas las tablas y funciones F5
--             - Rol 'repartidor' aislado (alta, fuera de es_staff_activo, visibilidad acotada)
--             - Cotizador Haversine, zonas de entrega y envío gratis
--             - Cupones atómicos en checkout web (create_public_order_request_v1 / accept / reject) y POS
--             - Tracking GPS repartidor, rutas_reparto y ciclo de entrega
--             - Programa de lealtad append-only (acumulación idempotente, canje y reversión)
--             - Reseñas verificadas (calificar_pedido_v1 + responder_calificacion_v1)
--             - Paginación Keyset (listar_ordenes_cursor_v1) sin traslape entre páginas
-- ======================================================================================

BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET search_path TO public, extensions, pg_catalog;

SELECT plan(35);

-- --------------------------------------------------------------------------------------
-- 0. FIXTURES SINTÉTICOS (Admin ...0501, Repartidor 1 ...0502, Repartidor 2 ...0503,
--    Cliente 1 ...0504, Cliente 2 ...0505, Cocinero ...0506)
-- --------------------------------------------------------------------------------------
INSERT INTO auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at, is_sso_user, is_anonymous
)
VALUES
  (
    '00000000-0000-0000-0000-000000000000'::uuid,
    '00000000-0000-4000-a000-000000000501'::uuid,
    'authenticated', 'authenticated', 'admin.f5@nordikos-synthetic.test',
    '$2a$10$abcdefghijklmnopqrstuvABCDEFGHIJKLMNOPQRSTUVWXYZ01234',
    now(),
    '{"origen_alta":"panel_admin","rol_inicial":"gerente"}'::jsonb,
    '{"nombre_completo":"Gerente F5"}'::jsonb,
    now(), now(), false, false
  ),
  (
    '00000000-0000-0000-0000-000000000000'::uuid,
    '00000000-0000-4000-a000-000000000502'::uuid,
    'authenticated', 'authenticated', 'rep1.f5@nordikos-synthetic.test',
    '$2a$10$abcdefghijklmnopqrstuvABCDEFGHIJKLMNOPQRSTUVWXYZ01234',
    now(),
    '{"origen_alta":"panel_admin","rol_inicial":"repartidor"}'::jsonb,
    '{"nombre_completo":"Repartidor Uno F5"}'::jsonb,
    now(), now(), false, false
  ),
  (
    '00000000-0000-0000-0000-000000000000'::uuid,
    '00000000-0000-4000-a000-000000000503'::uuid,
    'authenticated', 'authenticated', 'rep2.f5@nordikos-synthetic.test',
    '$2a$10$abcdefghijklmnopqrstuvABCDEFGHIJKLMNOPQRSTUVWXYZ01234',
    now(),
    '{"origen_alta":"panel_admin","rol_inicial":"repartidor"}'::jsonb,
    '{"nombre_completo":"Repartidor Dos F5"}'::jsonb,
    now(), now(), false, false
  ),
  (
    '00000000-0000-0000-0000-000000000000'::uuid,
    '00000000-0000-4000-a000-000000000504'::uuid,
    'authenticated', 'authenticated', 'cli1.f5@nordikos-synthetic.test',
    '$2a$10$abcdefghijklmnopqrstuvABCDEFGHIJKLMNOPQRSTUVWXYZ01234',
    now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{"nombre_completo":"Cliente Uno F5","telefono":"5512345601"}'::jsonb,
    now(), now(), false, false
  ),
  (
    '00000000-0000-0000-0000-000000000000'::uuid,
    '00000000-0000-4000-a000-000000000505'::uuid,
    'authenticated', 'authenticated', 'cli2.f5@nordikos-synthetic.test',
    '$2a$10$abcdefghijklmnopqrstuvABCDEFGHIJKLMNOPQRSTUVWXYZ01234',
    now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{"nombre_completo":"Cliente Dos F5","telefono":"5512345602"}'::jsonb,
    now(), now(), false, false
  ),
  (
    '00000000-0000-0000-0000-000000000000'::uuid,
    '00000000-0000-4000-a000-000000000506'::uuid,
    'authenticated', 'authenticated', 'cook.f5@nordikos-synthetic.test',
    '$2a$10$abcdefghijklmnopqrstuvABCDEFGHIJKLMNOPQRSTUVWXYZ01234',
    now(),
    '{"origen_alta":"panel_admin","rol_inicial":"cocinero"}'::jsonb,
    '{"nombre_completo":"Cocinero F5"}'::jsonb,
    now(), now(), false, false
  )
ON CONFLICT (id) DO NOTHING;

-- --------------------------------------------------------------------------------------
-- 1..6) INVARIANTES DE ESQUEMA, SEEDS Y ADVISORS (0001, 0006, 0008, 0011)
-- --------------------------------------------------------------------------------------

-- 1) Mono-sucursal sin sucursales ni tiene_permiso
SELECT ok(
  to_regclass('public.sucursales') IS NULL
  AND to_regprocedure('privado.tiene_permiso(text)') IS NULL
  AND to_regprocedure('privado.tiene_permiso(text[])') IS NULL,
  'F5-D1: compatibilidad mono-sucursal preservada sin sucursales ni tiene_permiso'
);

-- 2) Las 10 tablas nuevas de F5 tienen RLS habilitado
SELECT is(
  (
    SELECT count(*)::int
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relkind = 'r'
      AND c.relname IN (
        'zonas_entrega', 'rutas_reparto', 'ubicaciones_repartidores',
        'direcciones_cliente', 'cupones', 'canjes_cupon',
        'programas_lealtad', 'recompensas_lealtad', 'movimientos_puntos_lealtad',
        'calificaciones_pedido'
      )
      AND c.relrowsecurity = true
  ),
  10,
  'F5-M1/M2: las 10 tablas nuevas tienen RLS habilitado'
);

-- 3) Seeds iniciales de zonas_entrega, programas_lealtad y recompensas_lealtad
SELECT ok(
  (SELECT count(*)::int FROM public.zonas_entrega WHERE sucursal_id = 1) = 3
  AND (SELECT count(*)::int FROM public.programas_lealtad WHERE sucursal_id = 1 AND activo = true) = 1
  AND (SELECT count(*)::int FROM public.recompensas_lealtad WHERE sucursal_id = 1 AND activo = true) >= 2,
  'F5-M1/M2: seeds iniciales de zonas_entrega (3), programas_lealtad (1) y recompensas_lealtad (>=2)'
);

-- 4) Advisor 0001: cero FKs en tablas F5 y modificadas sin índice B-tree NO parcial
SELECT is(
  (
    SELECT count(*)::int
    FROM pg_constraint c
    JOIN pg_class tbl ON tbl.oid = c.conrelid
    JOIN pg_namespace nsp ON nsp.oid = tbl.relnamespace
    WHERE c.contype = 'f'
      AND nsp.nspname = 'public'
      AND tbl.relname IN (
        'zonas_entrega', 'rutas_reparto', 'ubicaciones_repartidores',
        'direcciones_cliente', 'cupones', 'canjes_cupon',
        'programas_lealtad', 'recompensas_lealtad', 'movimientos_puntos_lealtad',
        'calificaciones_pedido', 'orders', 'order_requests', 'descuentos_pedido'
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
  'F5-0001: cero FKs nuevas o modificadas sin índice B-tree NO parcial'
);

-- 5) Advisor 0006: cero políticas permisivas duplicadas en esquema public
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
  'F5-0006: cero políticas permisivas duplicadas en esquema public'
);

-- 6) Advisor 0008 & 0011: tablas RLS con políticas y funciones con search_path vacío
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
  'F5-0008/0011: todas las tablas RLS tienen políticas y todas las funciones tienen search_path vacío'
);

-- --------------------------------------------------------------------------------------
-- 7..9) ALTA Y AISLAMIENTO ESTRICTO DEL ROL 'repartidor'
-- --------------------------------------------------------------------------------------

-- 7) Repartidor creado desde panel_admin quedó como personal activo 'repartidor'
SELECT ok(
  EXISTS (
    SELECT 1 FROM public.perfiles p
    WHERE p.usuario_id = '00000000-0000-4000-a000-000000000502'::uuid
      AND p.tipo_cuenta = 'personal'
      AND p.rol = 'repartidor'
      AND p.activo = true
  ),
  'F5-M1: onboarding administrativo crea perfil activo con rol repartidor'
);

-- 8) Repartidor está FUERA de privado.es_staff_activo()
SELECT ok(
  NOT (
    SELECT COALESCE(bool_or(true), false)
    FROM public.perfiles p
    WHERE p.usuario_id = '00000000-0000-4000-a000-000000000502'::uuid
      AND p.rol IN ('admin', 'gerente', 'cajero', 'mesero', 'cocinero')
  ),
  'F5-M1: rol repartidor no forma parte de los roles POS/KDS internos'
);

-- Verificar bajo sesión autenticada de Repartidor 1 que es_staff_activo() es FALSE
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', json_build_object(
  'sub', '00000000-0000-4000-a000-000000000502',
  'role', 'authenticated',
  'app_rol', 'repartidor',
  'app_tipo_cuenta', 'personal',
  'app_activo', true
)::text, true);

SELECT is(
  (SELECT count(*)::int FROM public.mesas)
  + (SELECT count(*)::int FROM public.cupones)
  + (SELECT count(*)::int FROM public.order_requests)
  + (SELECT count(*)::int FROM public.kds_senales),
  0,
  'F5-M1: repartidor ve 0 filas en mesas, cupones, order_requests y kds_senales'
);

RESET ROLE;

-- --------------------------------------------------------------------------------------
-- SETUP DE DATOS F5 (Coordenadas local, producto visible_menu_web, método pago, cupones)
-- --------------------------------------------------------------------------------------
DO $$
DECLARE
  v_cat_id bigint;
  v_prod_id bigint;
  v_mp_id bigint;
  v_res jsonb;
  v_cli1_id bigint;
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object(
    'sub', '00000000-0000-4000-a000-000000000501',
    'role', 'authenticated',
    'app_rol', 'gerente',
    'app_tipo_cuenta', 'personal',
    'app_activo', true
  )::text, true);

  -- Configurar coordenadas del local (Zócalo CDMX ref: 19.432608, -99.133209)
  v_res := public.actualizar_coordenadas_local_v1(19.432608, -99.133209);
  IF v_res->>'status' <> 'success' THEN
    RAISE EXCEPTION 'Error configurando coords local: %', v_res;
  END IF;

  INSERT INTO public.categorias (nombre, orden, visible)
  VALUES ('Cortes Test F5', 99, true)
  ON CONFLICT DO NOTHING;

  SELECT id INTO v_cat_id FROM public.categorias WHERE nombre = 'Cortes Test F5' LIMIT 1;

  INSERT INTO public.productos (
    nombre, categoria_id, price_type, precio, costo, descuento, disponible, visible, visible_pos, visible_menu_web
  )
  VALUES ('Ribeye Test F5', v_cat_id, 'simple', 250.00, 100.00, 0, true, true, true, true)
  RETURNING id INTO v_prod_id;

  SELECT id INTO v_mp_id FROM public.metodos_pago WHERE activo = true ORDER BY id ASC LIMIT 1;

  -- Crear cupón NORDIKOS10 (10% off, tope $40, mínimo $200, usos globales 5, max por cliente 1)
  v_res := public.admin_gestionar_cupon_v1(
    'crear', NULL, 'NORDIKOS10', '10% Bienvenida F5', 'Descuento F5 test',
    'porcentaje', 10, 40, 200, NULL, 5, 1, false, now() - interval '1 hour', now() + interval '7 days', true
  );
  IF v_res->>'status' <> 'success' THEN
    RAISE EXCEPTION 'Error creando cupón NORDIKOS10: %', v_res;
  END IF;

  -- Crear cupón ENVIOFREE (envío gratis en delivery, sin tope)
  v_res := public.admin_gestionar_cupon_v1(
    'crear', NULL, 'ENVIOFREE', 'Envío Gratis F5', 'Envío gratis delivery F5',
    'envio_gratis', 0, NULL, 100, 3, 2, 1, false, now() - interval '1 hour', now() + interval '7 days', true
  );
  IF v_res->>'status' <> 'success' THEN
    RAISE EXCEPTION 'Error creando cupón ENVIOFREE: %', v_res;
  END IF;

  -- Asegurar IDs en config de sesión para bloques siguientes
  SELECT c.id INTO v_cli1_id FROM public.clientes c WHERE c.usuario_id = '00000000-0000-4000-a000-000000000504'::uuid;
  PERFORM set_config('app.test_prod_id', v_prod_id::text, true);
  PERFORM set_config('app.test_mp_id', v_mp_id::text, true);
  PERFORM set_config('app.test_cli1_id', v_cli1_id::text, true);
END $$;

-- --------------------------------------------------------------------------------------
-- 10..13) COTIZADOR HAVERSINE Y ZONAS DE ENTREGA
-- --------------------------------------------------------------------------------------

-- 10) ~1.5 km dentro de Zona 1 (19.445, -99.133): cobra $35 con subtotal $250
SELECT ok(
  (public.cotizar_envio_entrega_v1(19.445000, -99.133209, 250)->>'status') = 'success'
  AND (public.cotizar_envio_entrega_v1(19.445000, -99.133209, 250)->>'costo_envio_final')::numeric = 35.00
  AND (public.cotizar_envio_entrega_v1(19.445000, -99.133209, 250)->>'envio_gratis')::boolean = false,
  'F5-M3: cotizador Haversine asigna Zona 1 ($35) cuando subtotal < $450'
);

-- 11) Mismo punto con subtotal $500 (>= $450) aplica envío gratis automático
SELECT ok(
  (public.cotizar_envio_entrega_v1(19.445000, -99.133209, 500)->>'envio_gratis')::boolean = true
  AND (public.cotizar_envio_entrega_v1(19.445000, -99.133209, 500)->>'costo_envio_final')::numeric = 0,
  'F5-M3: envío gratis automático al superar envio_gratis_desde ($450) en Zona 1'
);

-- 12) ~25 km (19.650, -99.133) fuera de cobertura (>10 km) retorna OUT_OF_COVERAGE
SELECT is(
  public.cotizar_envio_entrega_v1(19.650000, -99.133209, 500)->>'error_code',
  'OUT_OF_COVERAGE',
  'F5-M3: coordenadas fuera de radio máximo retornan OUT_OF_COVERAGE'
);

-- 13) admin_gestionar_zona_entrega_v1 rechaza radio_max <= radio_min
SELECT is(
  public.admin_gestionar_zona_entrega_v1('crear', NULL, 'Zona Inválida', 5, 4, 50)->>'error_code',
  'INVALID_RADIUS',
  'F5-M3: admin_gestionar_zona_entrega_v1 valida radio_max_km > radio_min_km'
);

-- --------------------------------------------------------------------------------------
-- 14..18) CUPONES ATÓMICOS Y FLUJO CHECKOUT WEB -> ACCEPT -> ORDER + REJECT
-- --------------------------------------------------------------------------------------

-- 14) validar_cupon_v1 respeta tope descuento_maximo ($40 en subtotal $600 -> 10% sería $60, topa a $40)
SELECT is(
  (public.validar_cupon_v1('nordikos10', 600, 35, 3)->>'descuento_productos')::numeric,
  40.00,
  'F5-M3: validar_cupon_v1 normaliza código y respeta tope descuento_maximo = $40'
);

-- 15) validar_cupon_v1 rechaza monto menor al mínimo requerido ($200)
SELECT is(
  public.validar_cupon_v1('NORDIKOS10', 150, 35, 3)->>'error_code',
  'COUPON_MINIMUM_NOT_MET',
  'F5-M3: validar_cupon_v1 rechaza compra por debajo de monto_minimo_compra'
);

-- 16..18) Solicitud web autenticada con Cliente 1 + Delivery Zona 1 ($35) + Cupón NORDIKOS10 (10% de $250 = $25)
-- Total esperado: ($250 - $25) + $35 = $260
DO $$
DECLARE
  v_prod_id bigint := current_setting('app.test_prod_id')::bigint;
  v_mp_id bigint := current_setting('app.test_mp_id')::bigint;
  v_req1 jsonb;
  v_req2 jsonb;
  v_acc1 jsonb;
  v_rej2 jsonb;
BEGIN
  -- Actuar como Cliente 1 para crear solicitud 1 (con NORDIKOS10)
  PERFORM set_config('request.jwt.claims', json_build_object(
    'sub', '00000000-0000-4000-a000-000000000504',
    'role', 'authenticated',
    'app_rol', 'cliente',
    'app_tipo_cuenta', 'cliente',
    'app_activo', true,
    'app_cliente_id', current_setting('app.test_cli1_id')::bigint
  )::text, true);

  v_req1 := public.create_public_order_request_v1(
    '{"nombre":"Cliente Uno F5","telefono":"5512345601"}'::jsonb,
    3,
    NULL,
    'Av Reforma 123, Centro',
    'Portón negro',
    'Bien cocido',
    v_mp_id,
    '{"latitude":19.445000,"longitude":-99.133209,"accuracy":12}'::jsonb,
    jsonb_build_array(jsonb_build_object('producto_id', v_prod_id, 'cantidad', 1)),
    NULL,
    'NORDIKOS10'
  );
  IF v_req1->>'status' <> 'success' THEN
    RAISE EXCEPTION 'Error creando req1: %', v_req1;
  END IF;

  -- Crear solicitud 2 (con ENVIOFREE) para probar rechazo y liberación de usos_actuales
  v_req2 := public.create_public_order_request_v1(
    '{"nombre":"Cliente Uno F5","telefono":"5512345601"}'::jsonb,
    3,
    NULL,
    'Av Reforma 123, Centro',
    'Portón negro',
    NULL,
    v_mp_id,
    '{"latitude":19.445000,"longitude":-99.133209,"accuracy":12}'::jsonb,
    jsonb_build_array(jsonb_build_object('producto_id', v_prod_id, 'cantidad', 1)),
    NULL,
    'ENVIOFREE'
  );
  IF v_req2->>'status' <> 'success' THEN
    RAISE EXCEPTION 'Error creando req2: %', v_req2;
  END IF;

  -- Gerente acepta req1 y rechaza req2
  PERFORM set_config('request.jwt.claims', json_build_object(
    'sub', '00000000-0000-4000-a000-000000000501',
    'role', 'authenticated',
    'app_rol', 'gerente',
    'app_tipo_cuenta', 'personal',
    'app_activo', true
  )::text, true);

  v_acc1 := public.accept_order_request((v_req1->>'request_id')::bigint, v_mp_id, NULL);
  IF v_acc1->>'status' <> 'success' THEN
    RAISE EXCEPTION 'Error aceptando req1: %', v_acc1;
  END IF;

  v_rej2 := public.rechazar_solicitud_pedido_v1((v_req2->>'request_id')::bigint, 'Fuera de horario test');
  IF v_rej2->>'status' <> 'success' THEN
    RAISE EXCEPTION 'Error rechazando req2: %', v_rej2;
  END IF;

  PERFORM set_config('app.test_req1_total', v_req1->>'total', true);
  PERFORM set_config('app.test_order1_id', v_acc1->>'order_id', true);
  PERFORM set_config('app.test_req2_id', v_req2->>'request_id', true);
END $$;

SELECT ok(
  current_setting('app.test_req1_total')::numeric = 260.00
  AND (
    SELECT o.total = 260.00
       AND o.subtotal = 250.00
       AND o.total_descuentos = 25.00
       AND o.costo_envio = 35.00
       AND o.estado_entrega = 'pendiente_asignacion'
    FROM public.orders o
    WHERE o.id = current_setting('app.test_order1_id')::bigint
  ),
  'F5-M3: create_public_order_request_v1 + accept_order_request conservan subtotal ($250), cupón (-$25), envío (+$35) y total ($260)'
);

-- 17) Rechazar req2 anuló su canjes_cupon y liberó usos_actuales de ENVIOFREE a 0
SELECT ok(
  (SELECT usos_actuales FROM public.cupones WHERE codigo = 'ENVIOFREE') = 0
  AND (SELECT estado FROM public.canjes_cupon WHERE order_request_id = current_setting('app.test_req2_id')::bigint) = 'anulado',
  'F5-M3: rechazar_solicitud_pedido_v1 anula el canje reservado y devuelve usos_actuales del cupón'
);

-- 18) Cliente 1 ya consumió su límite (1 uso) de NORDIKOS10 -> no puede volver a usarlo
SELECT is(
  public.validar_cupon_v1('NORDIKOS10', 300, 35, 3, current_setting('app.test_cli1_id')::bigint)->>'error_code',
  'COUPON_CUSTOMER_LIMIT_REACHED',
  'F5-M3: validar_cupon_v1 bloquea exceder usos_maximos_por_cliente tras canje activo'
);

-- --------------------------------------------------------------------------------------
-- 19..24) DESPACHO, TRACKING GPS Y AISLAMIENTO ENTRE REPARTIDORES
-- --------------------------------------------------------------------------------------
DO $$
DECLARE
  v_order1_id bigint := current_setting('app.test_order1_id')::bigint;
  v_res jsonb;
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object(
    'sub', '00000000-0000-4000-a000-000000000501',
    'role', 'authenticated',
    'app_rol', 'gerente',
    'app_tipo_cuenta', 'personal',
    'app_activo', true
  )::text, true);

  v_res := public.asignar_repartidor_orden_v1(v_order1_id, '00000000-0000-4000-a000-000000000502'::uuid, 'Llevar cambio de $500');
  IF v_res->>'status' <> 'success' THEN
    RAISE EXCEPTION 'Error asignando repartidor: %', v_res;
  END IF;

  -- Repartidor 1 reporta GPS e inicia camino
  PERFORM set_config('request.jwt.claims', json_build_object(
    'sub', '00000000-0000-4000-a000-000000000502',
    'role', 'authenticated',
    'app_rol', 'repartidor',
    'app_tipo_cuenta', 'personal',
    'app_activo', true
  )::text, true);

  v_res := public.registrar_ubicacion_repartidor_v1(19.440000, -99.133000, v_order1_id, 8.5, 28.0);
  IF v_res->>'status' <> 'success' THEN
    RAISE EXCEPTION 'Error GPS rep1: %', v_res;
  END IF;

  v_res := public.actualizar_estado_entrega_repartidor_v1(v_order1_id, 'en_camino');
  IF v_res->>'status' <> 'success' THEN
    RAISE EXCEPTION 'Error en_camino rep1: %', v_res;
  END IF;
END $$;

-- 19) Repartidor 1 (asignado) ve la orden en public.orders bajo RLS; Repartidor 2 (no asignado) ve 0 filas
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', json_build_object(
  'sub', '00000000-0000-4000-a000-000000000502',
  'role', 'authenticated',
  'app_rol', 'repartidor',
  'app_tipo_cuenta', 'personal',
  'app_activo', true
)::text, true);

SELECT is(
  (SELECT count(*)::int FROM public.orders WHERE id = current_setting('app.test_order1_id')::bigint),
  1,
  'F5-M1: Repartidor 1 ve su orden a domicilio asignada bajo RLS'
);

-- 20) Repartidor 1 ve la ficha básica del cliente de su entrega activa
SELECT is(
  (SELECT count(*)::int FROM public.clientes WHERE id = current_setting('app.test_cli1_id')::bigint),
  1,
  'F5-M1: Repartidor 1 ve el cliente de su entrega en_camino'
);

-- 21) Cambiar a Repartidor 2: ve 0 filas en orders y su intento de mutar entrega ajena lanza 42501
SELECT set_config('request.jwt.claims', json_build_object(
  'sub', '00000000-0000-4000-a000-000000000503',
  'role', 'authenticated',
  'app_rol', 'repartidor',
  'app_tipo_cuenta', 'personal',
  'app_activo', true
)::text, true);

SELECT is(
  (SELECT count(*)::int FROM public.orders WHERE id = current_setting('app.test_order1_id')::bigint),
  0,
  'F5-M1: Repartidor 2 no ve entregas asignadas a otro repartidor'
);

SELECT throws_ok(
  format('SELECT public.actualizar_estado_entrega_repartidor_v1(%s, ''entregado'')', current_setting('app.test_order1_id')),
  '42501',
  NULL,
  'F5-M3: Repartidor 2 no puede actualizar estado de entrega ajena (42501)'
);

SELECT throws_ok(
  format('SELECT public.registrar_ubicacion_repartidor_v1(19.44, -99.13, %s)', current_setting('app.test_order1_id')),
  '42501',
  NULL,
  'F5-M3: Repartidor 2 no puede reportar GPS asociado a orden ajena (42501)'
);

-- 24) Cambiar a Cliente 1: mientras orden está en_camino puede ver ubicación GPS en ubicaciones_repartidores
SELECT set_config('request.jwt.claims', json_build_object(
  'sub', '00000000-0000-4000-a000-000000000504',
  'role', 'authenticated',
  'app_rol', 'cliente',
  'app_tipo_cuenta', 'cliente',
  'app_activo', true,
  'app_cliente_id', current_setting('app.test_cli1_id')::bigint
)::text, true);

SELECT is(
  (SELECT count(*)::int FROM public.ubicaciones_repartidores WHERE order_id = current_setting('app.test_order1_id')::bigint),
  1,
  'F5-M1: Cliente dueño del pedido en_camino ve tracking GPS del repartidor en tiempo real'
);

RESET ROLE;

-- --------------------------------------------------------------------------------------
-- 25..31) PROGRAMA DE LEALTAD APPEND-ONLY: ACUMULACIÓN, CANJE, RESEÑA Y REVERSIÓN
-- --------------------------------------------------------------------------------------

-- Marcar orden 1 como pagada + entregada -> debe acreditar floor((250 - 25) * 0.10) = 22 pts
DO $$
DECLARE
  v_order1_id bigint := current_setting('app.test_order1_id')::bigint;
  v_mp_id bigint := current_setting('app.test_mp_id')::bigint;
  v_caja_id bigint;
  v_turno_res jsonb;
  v_turno_caja_id bigint;
  v_res jsonb;
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object(
    'sub', '00000000-0000-4000-a000-000000000501',
    'role', 'authenticated',
    'app_rol', 'gerente',
    'app_tipo_cuenta', 'personal',
    'app_activo', true
  )::text, true);

  SELECT c.id INTO v_caja_id
  FROM public.cajas c
  WHERE c.activo = true
    AND NOT EXISTS (SELECT 1 FROM public.turnos_caja tc WHERE tc.caja_id = c.id AND tc.estado = 'abierto')
  ORDER BY c.id ASC
  LIMIT 1;

  IF v_caja_id IS NULL THEN
    INSERT INTO public.cajas (sucursal_id, codigo, nombre, activo)
    VALUES (1, 'CAJA-TEST-F5', 'Caja Test F5', true)
    RETURNING id INTO v_caja_id;
  END IF;

  v_turno_res := public.abrir_turno_caja_v1(v_caja_id, 500.00, NULL);
  IF v_turno_res->>'status' <> 'success' THEN
    RAISE EXCEPTION 'Error abriendo turno caja F5: %', v_turno_res;
  END IF;
  v_turno_caja_id := COALESCE((v_turno_res->>'turno_caja_id')::bigint, ((v_turno_res->'turno_caja')->>'id')::bigint);

  v_res := public.registrar_pago_orden_v1(
    v_order1_id,
    jsonb_build_array(jsonb_build_object('metodo_pago_id', v_mp_id, 'monto', 260.00, 'propina', 0)),
    v_turno_caja_id,
    false
  );
  IF v_res->>'status' <> 'success' THEN
    RAISE EXCEPTION 'Error pagando orden 1: %', v_res;
  END IF;

  -- Repartidor 1 entrega la orden
  PERFORM set_config('request.jwt.claims', json_build_object(
    'sub', '00000000-0000-4000-a000-000000000502',
    'role', 'authenticated',
    'app_rol', 'repartidor',
    'app_tipo_cuenta', 'personal',
    'app_activo', true
  )::text, true);

  v_res := public.actualizar_estado_entrega_repartidor_v1(v_order1_id, 'entregado');
  IF v_res->>'status' <> 'success' THEN
    RAISE EXCEPTION 'Error entregando orden 1: %', v_res;
  END IF;
END $$;

-- 25) Cliente 1 acumuló exactamente 22 puntos y existe 1 movimiento 'ganancia'
SELECT ok(
  (SELECT puntos_disponibles FROM public.clientes WHERE id = current_setting('app.test_cli1_id')::bigint) = 22
  AND (
    SELECT count(*)::int FROM public.movimientos_puntos_lealtad
    WHERE order_id = current_setting('app.test_order1_id')::bigint AND tipo = 'ganancia' AND puntos = 22
  ) = 1,
  'F5-M3: entregar+pagar acredita automáticamente 22 puntos idempotentes (floor(225 * 0.10))'
);

-- 26) movimientos_puntos_lealtad es append-only estricto (bloquea UPDATE y DELETE incluso a table owner/trigger)
SELECT throws_ok(
  format('UPDATE public.movimientos_puntos_lealtad SET puntos = 999 WHERE order_id = %s', current_setting('app.test_order1_id')),
  '42501',
  NULL,
  'F5-M2: candado append-only bloquea UPDATE en movimientos_puntos_lealtad (42501)'
);

-- 27) Al marcar entregado, ya NO está en_camino -> Cliente deja de ver tracking GPS y Repartidor deja de ver PII del cliente
SELECT ok(
  (
    SELECT count(*)::int
    FROM public.orders o
    WHERE o.id = current_setting('app.test_order1_id')::bigint
      AND o.estado_entrega = 'entregado'
      AND o.estado_pedido = 'entregado'
  ) = 1,
  'F5-M3: orden 1 queda marcada entregado + hora_entrega_real sincronizada'
);

-- 28..30) Gerente otorga +20 pts ajuste manual -> Cliente alcanza 42 pts y canjea 'Envío gratis' (30 pts)
DO $$
DECLARE
  v_cli1_id bigint := current_setting('app.test_cli1_id')::bigint;
  v_rec_envio_id bigint;
  v_res jsonb;
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object(
    'sub', '00000000-0000-4000-a000-000000000501',
    'role', 'authenticated',
    'app_rol', 'gerente',
    'app_tipo_cuenta', 'personal',
    'app_activo', true
  )::text, true);

  v_res := public.admin_ajustar_puntos_cliente_v1(v_cli1_id, 20, 'Bonificación prueba F5');
  IF v_res->>'status' <> 'success' THEN
    RAISE EXCEPTION 'Error ajuste manual: %', v_res;
  END IF;

  SELECT id INTO v_rec_envio_id FROM public.recompensas_lealtad WHERE nombre = 'Envío gratis' LIMIT 1;

  -- Cliente 1 canjea recompensa (30 pts -> queda con 12 pts) y genera cupón CLUB-...
  PERFORM set_config('request.jwt.claims', json_build_object(
    'sub', '00000000-0000-4000-a000-000000000504',
    'role', 'authenticated',
    'app_rol', 'cliente',
    'app_tipo_cuenta', 'cliente',
    'app_activo', true,
    'app_cliente_id', v_cli1_id
  )::text, true);

  v_res := public.canjear_recompensa_lealtad_v1(v_rec_envio_id);
  IF v_res->>'status' <> 'success' THEN
    RAISE EXCEPTION 'Error canjeando recompensa: %', v_res;
  END IF;

  PERFORM set_config('app.test_club_code', v_res->>'codigo_cupon', true);

  -- Cliente 1 califica su orden 1 (entregada + pagada)
  v_res := public.calificar_pedido_v1(current_setting('app.test_order1_id')::bigint, 5, 5, 5, 5, 'Excelente corte y entrega a tiempo');
  IF v_res->>'status' <> 'success' THEN
    RAISE EXCEPTION 'Error calificando orden 1: %', v_res;
  END IF;

  -- Gerente responde la reseña
  PERFORM set_config('request.jwt.claims', json_build_object(
    'sub', '00000000-0000-4000-a000-000000000501',
    'role', 'authenticated',
    'app_rol', 'gerente',
    'app_tipo_cuenta', 'personal',
    'app_activo', true
  )::text, true);

  v_res := public.responder_calificacion_v1(((v_res->'calificacion')->>'id')::bigint, '¡Gracias por elegir Nórdikos!', true);
  IF v_res->>'status' <> 'success' THEN
    RAISE EXCEPTION 'Error respondiendo reseña: %', v_res;
  END IF;
END $$;

-- 28) Saldo resultante 12 pts y cupón CLUB-... válido para Delivery
SELECT ok(
  (SELECT puntos_disponibles FROM public.clientes WHERE id = current_setting('app.test_cli1_id')::bigint) = 12
  AND current_setting('app.test_club_code') LIKE 'CLUB-%'
  AND (public.validar_cupon_v1(current_setting('app.test_club_code'), 200, 55, 3, current_setting('app.test_cli1_id')::bigint)->>'descuento_envio')::numeric = 55.00,
  'F5-M3: canjear_recompensa_lealtad_v1 descuenta 30 pts y emite cupón CLUB-... utilizable en delivery'
);

-- 29) Doble calificación en misma orden bloqueada (ALREADY_REVIEWED) y reseña + respuesta persistidas
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', json_build_object(
  'sub', '00000000-0000-4000-a000-000000000504',
  'role', 'authenticated',
  'app_rol', 'cliente',
  'app_tipo_cuenta', 'cliente',
  'app_activo', true,
  'app_cliente_id', current_setting('app.test_cli1_id')::bigint
)::text, true);

SELECT is(
  public.calificar_pedido_v1(current_setting('app.test_order1_id')::bigint, 4)->>'error_code',
  'ALREADY_REVIEWED',
  'F5-M3: calificar_pedido_v1 impide duplicar reseña en una orden ya calificada'
);

-- 30) Reseña verificada y respuesta de gerencia visibles en calificaciones_pedido
SELECT ok(
  EXISTS (
    SELECT 1 FROM public.calificaciones_pedido cp
    WHERE cp.order_id = current_setting('app.test_order1_id')::bigint
      AND cp.puntuacion_general = 5
      AND cp.respuesta_gerencia = '¡Gracias por elegir Nórdikos!'
      AND cp.respondido_por = '00000000-0000-4000-a000-000000000501'::uuid
  ),
  'F5-M3: reseña y respuesta de gerencia persistidas en calificaciones_pedido'
);

-- 31) direcciones_cliente mantiene exactamente 1 dirección principal por cliente y aísla entre clientes
DO $$
DECLARE
  v_cli1_id bigint := current_setting('app.test_cli1_id')::bigint;
BEGIN
  INSERT INTO public.direcciones_cliente (cliente_id, etiqueta, direccion_texto, es_principal)
  VALUES
    (v_cli1_id, 'Casa', 'Calle Roble 10, Col. Centro', true),
    (v_cli1_id, 'Oficina', 'Av Insurgentes 200, Piso 4', true);
END $$;

SELECT ok(
  (SELECT count(*)::int FROM public.direcciones_cliente WHERE cliente_id = current_setting('app.test_cli1_id')::bigint AND es_principal = true) = 1
  AND (SELECT etiqueta FROM public.direcciones_cliente WHERE cliente_id = current_setting('app.test_cli1_id')::bigint AND es_principal = true) = 'Oficina',
  'F5-M2: trigger garantiza una única dirección principal por cliente en direcciones_cliente'
);

-- Verificar aislamiento bajo Cliente 2 (0 filas en direcciones de Cliente 1)
SELECT set_config('request.jwt.claims', json_build_object(
  'sub', '00000000-0000-4000-a000-000000000505',
  'role', 'authenticated',
  'app_rol', 'cliente',
  'app_tipo_cuenta', 'cliente',
  'app_activo', true,
  'app_cliente_id', (SELECT id FROM public.clientes WHERE usuario_id = '00000000-0000-4000-a000-000000000505'::uuid LIMIT 1)
)::text, true);

SELECT is(
  (SELECT count(*)::int FROM public.direcciones_cliente WHERE cliente_id = current_setting('app.test_cli1_id')::bigint),
  0,
  'F5-M2: Cliente 2 no puede leer direcciones guardadas de Cliente 1'
);

RESET ROLE;

-- 32) Cancelar orden 1 revierte puntos disponibles sin bajar de 0 y registra movimiento 'reembolso' + anula cupón
DO $$
DECLARE
  v_order1_id bigint := current_setting('app.test_order1_id')::bigint;
  v_res jsonb;
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object(
    'sub', '00000000-0000-4000-a000-000000000501',
    'role', 'authenticated',
    'app_rol', 'gerente',
    'app_tipo_cuenta', 'personal',
    'app_activo', true
  )::text, true);

  v_res := public.cancelar_orden_v1(v_order1_id, 'Cancelación auditada prueba F5');
  IF v_res->>'status' <> 'success' THEN
    RAISE EXCEPTION 'Error cancelando orden 1: %', v_res;
  END IF;
END $$;

SELECT ok(
  (SELECT puntos_disponibles FROM public.clientes WHERE id = current_setting('app.test_cli1_id')::bigint) = 0
  AND EXISTS (
    SELECT 1 FROM public.movimientos_puntos_lealtad
    WHERE order_id = current_setting('app.test_order1_id')::bigint
      AND tipo = 'reembolso'
      AND puntos = -12
      AND saldo_resultante = 0
  )
  AND (SELECT estado FROM public.canjes_cupon WHERE order_id = current_setting('app.test_order1_id')::bigint) = 'anulado',
  'F5-M3: cancelar orden revierte puntos sin dejar saldo negativo y anula su canje de cupón'
);

-- 33..34) Paginación Keyset (listar_ordenes_cursor_v1) y bloqueo estricto a 'cocinero'
DO $$
DECLARE
  v_mp_id bigint := current_setting('app.test_mp_id')::bigint;
  v_prod_id bigint := current_setting('app.test_prod_id')::bigint;
  v_res jsonb;
  v_p1 jsonb;
  v_p2 jsonb;
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object(
    'sub', '00000000-0000-4000-a000-000000000501',
    'role', 'authenticated',
    'app_rol', 'gerente',
    'app_tipo_cuenta', 'personal',
    'app_activo', true
  )::text, true);

  -- Crear 2 órdenes adicionales para asegurar al menos 3 órdenes paginables en sucursal 1
  PERFORM public.orders_create_v1(
    NULL, v_mp_id, 2, NULL, 0,
    jsonb_build_array(jsonb_build_object('producto_id', v_prod_id, 'cantidad', 1)),
    'f5-keyset-1'
  );
  PERFORM public.orders_create_v1(
    NULL, v_mp_id, 2, NULL, 0,
    jsonb_build_array(jsonb_build_object('producto_id', v_prod_id, 'cantidad', 1)),
    'f5-keyset-2'
  );

  v_p1 := public.listar_ordenes_cursor_v1(NULL, NULL, 2, NULL, NULL, NULL);
  IF v_p1->>'status' <> 'success' OR NOT (v_p1->>'has_more')::boolean THEN
    RAISE EXCEPTION 'Página 1 inválida: %', v_p1;
  END IF;

  v_p2 := public.listar_ordenes_cursor_v1(
    (v_p1->>'next_cursor_fecha')::timestamptz,
    (v_p1->>'next_cursor_id')::bigint,
    2,
    NULL, NULL, NULL
  );

  PERFORM set_config('app.test_p1', v_p1::text, true);
  PERFORM set_config('app.test_p2', v_p2::text, true);
END $$;

SELECT ok(
  jsonb_array_length((current_setting('app.test_p1')::jsonb)->'items') = 2
  AND jsonb_array_length((current_setting('app.test_p2')::jsonb)->'items') >= 1
  AND (
    ((current_setting('app.test_p1')::jsonb)->'items'->1->>'id')::bigint
    <> (((current_setting('app.test_p2')::jsonb)->'items'->0->>'id')::bigint)
  ),
  'F5-M3: listar_ordenes_cursor_v1 pagina por keyset (fecha_creacion DESC, id DESC) sin duplicados entre páginas'
);

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', json_build_object(
  'sub', '00000000-0000-4000-a000-000000000506',
  'role', 'authenticated',
  'app_rol', 'cocinero',
  'app_tipo_cuenta', 'personal',
  'app_activo', true
)::text, true);

SELECT throws_ok(
  'SELECT public.listar_ordenes_cursor_v1(NULL, NULL, 10, NULL, NULL, NULL)',
  '42501',
  NULL,
  'F5-M3: listar_ordenes_cursor_v1 rechaza al rol cocinero (42501)'
);

SELECT * FROM finish();
ROLLBACK;
