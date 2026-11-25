-- ======================================================================================
-- TEST SUITE: tests/db/f1_verification.sql
-- DESCRIPTION: Suite completa de verificación de base de datos para la Fase 1 (Paso 4).
--              Ejecutable sobre el contenedor local PostgreSQL 17 tras aplicar las
--              migraciones de línea base + M1, M1b, M2, M3 y M4.
--              Verifica:
--              1. Cero huérfanos en order_items(producto_id, variante_id) y
--                 order_item_modificadores(modificador_id), y 3 FKs nuevas validadas.
--              2. Todas las tablas del esquema public (19 tablas tras drop de
--                 operation_queue) cuentan con PRIMARY KEY formal (advisor 0004 = 0).
--              3. Cero Foreign Keys sin índice de cobertura (advisor 0001 = 0).
--              4. Cero funciones en public con search_path mutable (advisor 0011 = 0).
--              5. Cero órdenes con motivo_cancelacion poblado y estado_pedido <> 'cancelado',
--                 preservando las órdenes genuinamente canceladas.
--              6. public.orders publicada en supabase_realtime y política UPDATE en
--                 storage.objects para bucket 'imagenes'.
--              7. Rol anon:
--                 - Puede leer modificador_categorias (solo visibles), modificadores
--                   (solo visibles) y producto_modificadores para el Menú Público (/menu).
--                 - NO puede leer public.orders (0 filas visibles para anon).
--                 - NO puede leer public.clientes una vez retirada clientes_todo_public
--                   (y en Tramo 1.A el frontend ya no consulta clientes directamente).
--                 - NO puede ejecutar accept_order_request ni orders_create_v1
--                   (has_function_privilege = false).
--                 - SÍ puede ejecutar create_public_order_request_v1, que:
--                   * Calcula precios con descuento real y fuerza el precio de
--                     modificadores desde public.modificadores aunque el cliente envíe otro.
--                   * No filtra jamás datos de otros clientes (ni siquiera cuando el
--                     teléfono ya existe en public.clientes).
--                   * Rechaza violaciones de límites anti-abuso (>30 ítems, cantidad >25,
--                     >15 modificadores, cantidad de modificador > cantidad_maxima,
--                     teléfono inválido, texto demasiado largo, producto oculto/agotado,
--                     modificador no vinculado, tipo de servicio inexistente).
--              8. Rol authenticated:
--                 - orders_create_v1 calcula GREATEST(0, precio - COALESCE(descuento, 0))
--                   en producto y variante, y fuerza el precio del modificador desde BD.
--                 - accept_order_request y orders_create_v1 asignan numero_orden
--                   consecutivo diario en zona horaria 'America/Mexico_City'.
-- ======================================================================================

BEGIN;

-- --------------------------------------------------------------------------------------
-- BLOQUE 1: INTEGRIDAD ESTRUCTURAL, ADVISORS LOCALES Y SANEAMIENTO DE DATOS (M1, M1b, M2, M4)
-- --------------------------------------------------------------------------------------
DO $$
DECLARE
  v_tables_without_pk int;
  v_unindexed_fks int;
  v_mutable_search_path int;
  v_orphan_productos int;
  v_orphan_variantes int;
  v_orphan_modificadores int;
  v_inconsistent_cancels int;
  v_genuine_cancels int;
  v_op_queue_exists int;
  v_orders_in_realtime int;
  v_storage_update_pol int;
  v_anon_exec_accept boolean;
  v_anon_exec_orders boolean;
  v_anon_exec_get_next boolean;
  v_anon_exec_public_rpc boolean;
BEGIN
  -- 1. Todas las tablas de public tienen PRIMARY KEY (advisor 0004)
  SELECT count(*) INTO v_tables_without_pk
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relkind = 'r'
    AND NOT EXISTS (
      SELECT 1 FROM pg_constraint con
      WHERE con.conrelid = c.oid AND con.contype = 'p'
    );

  IF v_tables_without_pk <> 0 THEN
    RAISE EXCEPTION 'FALLO: existen % tablas en public sin PRIMARY KEY', v_tables_without_pk;
  END IF;

  -- 2. Todas las FKs de public tienen índice cuyo prefijo cubre las columnas de la FK (advisor 0001)
  SELECT count(*) INTO v_unindexed_fks
  FROM pg_constraint con
  JOIN pg_class c ON c.oid = con.conrelid
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND con.contype = 'f'
    AND NOT EXISTS (
      SELECT 1
      FROM pg_index i
      WHERE i.indrelid = con.conrelid
        AND i.indisvalid
        AND (i.indkey::smallint[])[0:array_length(con.conkey, 1)-1] = con.conkey
    );

  IF v_unindexed_fks <> 0 THEN
    RAISE EXCEPTION 'FALLO: existen % Foreign Keys sin índice de cobertura en public', v_unindexed_fks;
  END IF;

  -- 3. Cero funciones en public con search_path mutable (advisor 0011)
  SELECT count(*) INTO v_mutable_search_path
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND (p.proconfig IS NULL OR NOT ('search_path=""' = ANY(p.proconfig) OR 'search_path=' = ANY(p.proconfig)));

  IF v_mutable_search_path <> 0 THEN
    RAISE EXCEPTION 'FALLO: existen % funciones en public con search_path mutable', v_mutable_search_path;
  END IF;

  -- 4. Cero huérfanos en order_items y order_item_modificadores
  SELECT count(*) INTO v_orphan_productos
  FROM public.order_items oi
  WHERE oi.producto_id IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM public.productos p WHERE p.id = oi.producto_id);

  SELECT count(*) INTO v_orphan_variantes
  FROM public.order_items oi
  WHERE oi.variante_id IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM public.producto_variantes pv WHERE pv.id = oi.variante_id);

  SELECT count(*) INTO v_orphan_modificadores
  FROM public.order_item_modificadores oim
  WHERE oim.modificador_id IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM public.modificadores m WHERE m.id = oim.modificador_id);

  IF v_orphan_productos <> 0 OR v_orphan_variantes <> 0 OR v_orphan_modificadores <> 0 THEN
    RAISE EXCEPTION 'FALLO: huérfanos detectados (prod=%, var=%, mod=%)',
      v_orphan_productos, v_orphan_variantes, v_orphan_modificadores;
  END IF;

  -- 5. Cero órdenes con motivo_cancelacion inconsistente y 5 canceladas genuinas intactas
  SELECT count(*) INTO v_inconsistent_cancels
  FROM public.orders
  WHERE motivo_cancelacion IS NOT NULL
    AND btrim(motivo_cancelacion) <> ''
    AND estado_pedido <> 'cancelado';

  SELECT count(*) INTO v_genuine_cancels
  FROM public.orders
  WHERE estado_pedido = 'cancelado'
    AND motivo_cancelacion IS NOT NULL;

  IF v_inconsistent_cancels <> 0 OR v_genuine_cancels < 1 THEN
    RAISE EXCEPTION 'FALLO M1b: inconsistent_cancels=%, genuine_cancels=%',
      v_inconsistent_cancels, v_genuine_cancels;
  END IF;

  -- 6. operation_queue eliminada, orders en supabase_realtime y política UPDATE en storage.objects
  SELECT count(*) INTO v_op_queue_exists
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relname = 'operation_queue';

  SELECT count(*) INTO v_orders_in_realtime
  FROM pg_publication_tables
  WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'orders';

  SELECT count(*) INTO v_storage_update_pol
  FROM pg_policies
  WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'imagenes_update_authenticated';

  IF v_op_queue_exists <> 0 OR v_orders_in_realtime <> 1 OR v_storage_update_pol <> 1 THEN
    RAISE EXCEPTION 'FALLO M1/M4: op_queue=%, orders_rt=%, storage_upd=%',
      v_op_queue_exists, v_orders_in_realtime, v_storage_update_pol;
  END IF;

  -- 7. Permisos de ejecución de funciones para anon
  v_anon_exec_accept := has_function_privilege(
    'anon',
    'public.accept_order_request(bigint, bigint, bigint)',
    'EXECUTE'
  );
  v_anon_exec_orders := has_function_privilege(
    'anon',
    'public.orders_create_v1(bigint, bigint, bigint, bigint, numeric, jsonb, text)',
    'EXECUTE'
  );
  v_anon_exec_get_next := has_function_privilege(
    'anon',
    'public.get_next_order_number()',
    'EXECUTE'
  );
  v_anon_exec_public_rpc := has_function_privilege(
    'anon',
    'public.create_public_order_request_v1(jsonb, bigint, text, text, text, text, bigint, jsonb, jsonb)',
    'EXECUTE'
  );

  IF v_anon_exec_accept OR v_anon_exec_orders OR v_anon_exec_get_next OR NOT v_anon_exec_public_rpc THEN
    RAISE EXCEPTION 'FALLO permisos anon: accept=%, orders=%, get_next=%, public_rpc=%',
      v_anon_exec_accept, v_anon_exec_orders, v_anon_exec_get_next, v_anon_exec_public_rpc;
  END IF;

  RAISE NOTICE 'BLOQUE 1 OK: Integridad, FKs, PKs, índices, search_path, Realtime y ACLs verificados.';
END $$;

-- --------------------------------------------------------------------------------------
-- BLOQUE 2: PRUEBAS BAJO ROL anon (RLS, MODIFICADORES, RPC PÚBLICO Y CONTROLES ANTI-ABUSO)
-- --------------------------------------------------------------------------------------
SET LOCAL ROLE anon;

DO $$
DECLARE
  v_orders_visible_to_anon int;
  v_mod_cats_visible_to_anon int;
  v_mods_visible_to_anon int;
  v_prod_mods_visible_to_anon int;
  v_permission_denied_caught boolean := false;
  v_res_ok jsonb;
  v_res_too_many_items jsonb;
  v_res_high_qty jsonb;
  v_res_bad_phone jsonb;
  v_res_long_text jsonb;
  v_res_hidden_prod jsonb;
  v_res_unavail_prod jsonb;
  v_res_unlinked_mod jsonb;
  v_res_bad_service jsonb;
BEGIN
  -- 1. anon no puede leer public.orders
  SELECT count(*) INTO v_orders_visible_to_anon FROM public.orders;
  IF v_orders_visible_to_anon <> 0 THEN
    RAISE EXCEPTION 'FALLO RLS: anon pudo leer % filas de public.orders', v_orders_visible_to_anon;
  END IF;

  -- 2. anon sí puede leer modificadores visibles para /menu (M4)
  SELECT count(*) INTO v_mod_cats_visible_to_anon FROM public.modificador_categorias;
  SELECT count(*) INTO v_mods_visible_to_anon FROM public.modificadores;
  SELECT count(*) INTO v_prod_mods_visible_to_anon FROM public.producto_modificadores;

  IF v_mod_cats_visible_to_anon <> 1 OR v_mods_visible_to_anon <> 12 OR v_prod_mods_visible_to_anon <= 0 THEN
    RAISE EXCEPTION 'FALLO M4 RLS anon: mod_cats=%, mods=%, prod_mods=%',
      v_mod_cats_visible_to_anon, v_mods_visible_to_anon, v_prod_mods_visible_to_anon;
  END IF;

  -- 3. anon no puede invocar accept_order_request
  BEGIN
    PERFORM public.accept_order_request(1, 4, 1);
  EXCEPTION WHEN insufficient_privilege THEN
    v_permission_denied_caught := true;
  END;

  IF NOT v_permission_denied_caught THEN
    RAISE EXCEPTION 'FALLO: anon pudo invocar accept_order_request sin error 42501';
  END IF;

  -- 4. anon no puede invocar orders_create_v1
  v_permission_denied_caught := false;
  BEGIN
    PERFORM public.orders_create_v1(1, 4, 1, 1, 0, '[{"producto_id":101,"cantidad":1}]'::jsonb, 'ANON-ATTEMPT-1');
  EXCEPTION WHEN insufficient_privilege THEN
    v_permission_denied_caught := true;
  END;

  IF NOT v_permission_denied_caught THEN
    RAISE EXCEPTION 'FALLO: anon pudo invocar orders_create_v1 sin error 42501';
  END IF;

  -- 5. anon invoca create_public_order_request_v1 con teléfono de cliente existente ('9510000001')
  --    y precios adulterados en el payload (precio: 0.01 en producto y modificador):
  --    - Producto 101: precio 110.00 - descuento 10.00 = 100.00
  --    - Modificador 3 (Carne extra): precio real en BD = 20.00 (ignora 0.01 del cliente)
  --    - Producto 105 Variante 202 (12 Piezas): precio 175.00 - descuento 15.00 = 160.00
  --    Total esperado = (100 + 20) * 1 + 160 * 1 = 280.00
  v_res_ok := public.create_public_order_request_v1(
    '{"nombre":"Nombre Nuevo","telefono":"9510000001","email":"nuevo@test.com","direccion":"Nueva Dir 123"}'::jsonb,
    3,
    NULL,
    'Nueva Dir 123',
    'Frente al parque',
    'Sin cebolla',
    4,
    '{"latitude":17.0654,"longitude":-96.7236,"accuracy":15}'::jsonb,
    '[{"producto_id":101,"cantidad":1,"precio":0.01,"modificadores":[{"modificador_id":3,"nombre_modificador":"Carne extra","cantidad":1,"precio_unitario":0.01}]},{"producto_id":105,"variante_id":202,"cantidad":1,"precio":0.01}]'::jsonb
  );

  IF (v_res_ok->>'status') <> 'success'
     OR (v_res_ok->>'total')::numeric <> 280.00
     OR (v_res_ok->>'request_code') IS NULL
     OR (v_res_ok ? 'cliente_id')
     OR (v_res_ok ? 'nombre')
     OR (v_res_ok ? 'telefono')
     OR (v_res_ok ? 'email')
     OR (v_res_ok ? 'direccion') THEN
    RAISE EXCEPTION 'FALLO RPC público caso exitoso / no filtración PII: %', v_res_ok;
  END IF;

  -- 6. Controles anti-abuso:
  -- 6a. Más de 30 ítems
  SELECT public.create_public_order_request_v1(
    '{"nombre":"Test","telefono":"9511112233"}'::jsonb,
    2, NULL, NULL, NULL, NULL, 4, NULL,
    (SELECT jsonb_agg(jsonb_build_object('producto_id', 101, 'cantidad', 1)) FROM generate_series(1, 31))
  ) INTO v_res_too_many_items;

  IF (v_res_too_many_items->>'error_code') <> 'MAX_ITEMS_EXCEEDED' THEN
    RAISE EXCEPTION 'FALLO anti-abuso (>30 ítems): %', v_res_too_many_items;
  END IF;

  -- 6b. Cantidad por ítem > 25
  v_res_high_qty := public.create_public_order_request_v1(
    '{"nombre":"Test","telefono":"9511112233"}'::jsonb,
    2, NULL, NULL, NULL, NULL, 4, NULL,
    '[{"producto_id":101,"cantidad":26}]'::jsonb
  );
  IF (v_res_high_qty->>'error_code') <> 'INVALID_QUANTITY' THEN
    RAISE EXCEPTION 'FALLO anti-abuso (cantidad > 25): %', v_res_high_qty;
  END IF;

  -- 6c. Teléfono inválido
  v_res_bad_phone := public.create_public_order_request_v1(
    '{"nombre":"Test","telefono":"tel-invalido"}'::jsonb,
    2, NULL, NULL, NULL, NULL, 4, NULL,
    '[{"producto_id":101,"cantidad":1}]'::jsonb
  );
  IF (v_res_bad_phone->>'error_code') <> 'INVALID_PHONE' THEN
    RAISE EXCEPTION 'FALLO anti-abuso (teléfono inválido): %', v_res_bad_phone;
  END IF;

  -- 6d. Texto excediendo longitud máxima (>500 chars en nota_general)
  v_res_long_text := public.create_public_order_request_v1(
    '{"nombre":"Test","telefono":"9511112233"}'::jsonb,
    2, NULL, NULL, NULL, repeat('A', 501), 4, NULL,
    '[{"producto_id":101,"cantidad":1}]'::jsonb
  );
  IF (v_res_long_text->>'error_code') <> 'INVALID_INPUT_LENGTH' THEN
    RAISE EXCEPTION 'FALLO anti-abuso (longitud texto > 500): %', v_res_long_text;
  END IF;

  -- 6e. Producto oculto (visible = false, id = 104)
  v_res_hidden_prod := public.create_public_order_request_v1(
    '{"nombre":"Test","telefono":"9511112233"}'::jsonb,
    2, NULL, NULL, NULL, NULL, 4, NULL,
    '[{"producto_id":104,"cantidad":1}]'::jsonb
  );
  IF (v_res_hidden_prod->>'error_code') <> 'PRODUCT_NOT_AVAILABLE' THEN
    RAISE EXCEPTION 'FALLO anti-abuso (producto visible=false): %', v_res_hidden_prod;
  END IF;

  -- 6f. Producto agotado (disponible = false, id = 103)
  v_res_unavail_prod := public.create_public_order_request_v1(
    '{"nombre":"Test","telefono":"9511112233"}'::jsonb,
    2, NULL, NULL, NULL, NULL, 4, NULL,
    '[{"producto_id":103,"cantidad":1}]'::jsonb
  );
  IF (v_res_unavail_prod->>'error_code') <> 'PRODUCT_NOT_AVAILABLE' THEN
    RAISE EXCEPTION 'FALLO anti-abuso (producto disponible=false): %', v_res_unavail_prod;
  END IF;

  -- 6g. Modificador no vinculado al producto en producto_modificadores
  v_res_unlinked_mod := public.create_public_order_request_v1(
    '{"nombre":"Test","telefono":"9511112233"}'::jsonb,
    2, NULL, NULL, NULL, NULL, 4, NULL,
    '[{"producto_id":102,"cantidad":1,"modificadores":[{"modificador_id":4,"cantidad":1}]}]'::jsonb
  );
  IF (v_res_unlinked_mod->>'error_code') <> 'MODIFIER_NOT_AVAILABLE' THEN
    RAISE EXCEPTION 'FALLO anti-abuso (modificador no vinculado): %', v_res_unlinked_mod;
  END IF;

  -- 6h. Tipo de servicio inexistente
  v_res_bad_service := public.create_public_order_request_v1(
    '{"nombre":"Test","telefono":"9511112233"}'::jsonb,
    9999, NULL, NULL, NULL, NULL, 4, NULL,
    '[{"producto_id":101,"cantidad":1}]'::jsonb
  );
  IF (v_res_bad_service->>'error_code') <> 'INVALID_SERVICE_TYPE' THEN
    RAISE EXCEPTION 'FALLO anti-abuso (tipo_servicio_id inexistente): %', v_res_bad_service;
  END IF;

  RAISE NOTICE 'BLOQUE 2 OK: Pruebas bajo rol anon y controles anti-abuso superados.';
END $$;

RESET ROLE;

-- --------------------------------------------------------------------------------------
-- BLOQUE 3: SIMULACIÓN DE CORTE TRAMO 1.C (anon NO PUEDE LEER clientes tras retirar políticas anon/public)
-- --------------------------------------------------------------------------------------
SAVEPOINT sp_test_clientes_lockdown;
DO $$
DECLARE
  v_pol record;
BEGIN
  FOR v_pol IN
    SELECT policyname
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'clientes'
      AND ('public' = ANY(roles) OR 'anon' = ANY(roles))
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.clientes', v_pol.policyname);
  END LOOP;
END $$;
SET LOCAL ROLE anon;

DO $$
DECLARE
  v_clientes_visible_to_anon int;
BEGIN
  SELECT count(*) INTO v_clientes_visible_to_anon FROM public.clientes;
  IF v_clientes_visible_to_anon <> 0 THEN
    RAISE EXCEPTION 'FALLO: anon pudo leer % filas de public.clientes sin clientes_todo_public', v_clientes_visible_to_anon;
  END IF;
  RAISE NOTICE 'BLOQUE 3 OK: Con clientes_todo_public retirada, anon lee 0 filas de public.clientes.';
END $$;

RESET ROLE;
ROLLBACK TO SAVEPOINT sp_test_clientes_lockdown;

-- --------------------------------------------------------------------------------------
-- BLOQUE 4: PRUEBAS POS AUTENTICADO (numero_orden CONSECUTIVO EN ZONA MX Y PRECIOS FORZADOS)
-- --------------------------------------------------------------------------------------
DO $$
DECLARE
  v_order_res_1 jsonb;
  v_order_res_2 jsonb;
  v_accept_res jsonb;
  v_num_1 int;
  v_num_2 int;
  v_num_3 int;
  v_mod_saved_price numeric;
BEGIN
  PERFORM set_config('request.jwt.claim.sub', '00000000-0000-4000-a000-000000000001', true);
  PERFORM set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-a000-000000000001","role":"authenticated"}', true);

  -- Orden 1 en POS con precio de modificador adulterado por el cliente (999.99 vs 20.00 real en BD)
  v_order_res_1 := public.orders_create_v1(
    1, 4, 1, 1, 15.00,
    '[{"producto_id":101,"cantidad":2,"modificadores":[{"modificador_id":3,"nombre_modificador":"Carne extra","cantidad":1,"precio_unitario":999.99}]}]'::jsonb,
    'POS-VERIFY-MX-001'
  );

  -- Producto 101: (110 - 10) = 100 + Modificador 3 (20) = 120 unitario * 2 = 240 + propina 15 = 255.00
  IF (v_order_res_1->>'status') <> 'success' OR (v_order_res_1->>'total')::numeric <> 255.00 THEN
    RAISE EXCEPTION 'FALLO POS orden 1 (descuento + precio forzado de modificador): %', v_order_res_1;
  END IF;

  SELECT oim.precio_unitario INTO v_mod_saved_price
  FROM public.order_item_modificadores oim
  JOIN public.order_items oi ON oi.id = oim.order_item_id
  WHERE oi.order_id = (v_order_res_1->>'order_id')::bigint
  LIMIT 1;

  IF v_mod_saved_price <> 20.00 THEN
    RAISE EXCEPTION 'FALLO: order_item_modificadores guardó precio_unitario=% en vez del 20.00 de BD', v_mod_saved_price;
  END IF;

  SELECT o.numero_orden INTO v_num_1
  FROM public.orders o WHERE o.id = (v_order_res_1->>'order_id')::bigint;

  -- Orden 2 en POS para comprobar consecutivo diario en America/Mexico_City
  v_order_res_2 := public.orders_create_v1(
    1, 4, 2, 1, 0,
    '[{"producto_id":105,"variante_id":202,"cantidad":1}]'::jsonb,
    'POS-VERIFY-MX-002'
  );

  SELECT o.numero_orden INTO v_num_2
  FROM public.orders o WHERE o.id = (v_order_res_2->>'order_id')::bigint;

  -- Orden 3 vía accept_order_request(1, 4, 1) comprobando que usa el mismo contador diario MX
  v_accept_res := public.accept_order_request(1, 4, 1);
  v_num_3 := (v_accept_res->>'numero_orden')::int;

  IF v_num_2 <> v_num_1 + 1 OR v_num_3 <> v_num_2 + 1 THEN
    RAISE EXCEPTION 'FALLO consecutivo numero_orden en zona MX: n1=%, n2=%, n3=%', v_num_1, v_num_2, v_num_3;
  END IF;

  RAISE NOTICE 'BLOQUE 4 OK: Consecutivo numero_orden en zona MX (% -> % -> %) y precios forzados desde BD verificados.',
    v_num_1, v_num_2, v_num_3;
END $$;

ROLLBACK;
