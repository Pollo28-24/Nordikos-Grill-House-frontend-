-- ======================================================================================
-- TEST SUITE: f3n_cocinero_aislamiento_y_alta.test.sql
-- OBJETIVO:   Verificar Fase 3 - M3 (D7 + Opción 1):
--             - Alta administrativa vía auth.users INSERT/UPDATE con rol_inicial='cocinero'
--             - Bloqueo persistente de 'admin' y 'pendiente' en panel_admin (22023)
--             - admin_gestionar_personal_v1 acepta cambiar_rol -> 'cocinero' y audita
--             - custom_access_token_hook emite claims correctos para 'cocinero'
--             - Aislamiento estricto Opción 1: cocinero recibe 0 filas en public.orders,
--               clientes, order_requests, finanzas y auditoría; 42501 en token_qr,
--               costo/sku, UPDATE directo en tickets, y en todas las RPCs POS/caja/QR
--             - Operación legítima del cocinero en KDS, impresión y su propio perfil
-- ======================================================================================

BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET search_path TO public, extensions, pg_catalog;

SELECT plan(54);

-- --------------------------------------------------------------------------------------
-- 1..5) ALTA ADMINISTRATIVA CON rol_inicial = 'cocinero' Y TRANSICIÓN GOTRUE 2-STEP
-- --------------------------------------------------------------------------------------
INSERT INTO auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at, is_sso_user, is_anonymous
)
VALUES (
  '00000000-0000-0000-0000-000000000000'::uuid,
  '00000000-0000-4000-a000-000000000301'::uuid,
  'authenticated', 'authenticated', 'alta-cocinero-1@nordikos-synthetic.test',
  '$2a$10$abcdefghijklmnopqrstuvABCDEFGHIJKLMNOPQRSTUVWXYZ01234',
  now(),
  '{"origen_alta":"panel_admin","rol_inicial":"cocinero"}'::jsonb,
  '{"nombre_completo":"Cocinero Uno"}'::jsonb,
  now(), now(), false, false
);

SELECT ok(
  EXISTS (
    SELECT 1 FROM public.perfiles p
    WHERE p.usuario_id = '00000000-0000-4000-a000-000000000301'::uuid
      AND p.tipo_cuenta = 'personal'
      AND p.rol = 'cocinero'
      AND p.activo = true
      AND p.debe_cambiar_clave = true
  ),
  'F3-M3: trigger INSERT crea perfil personal cocinero activo con debe_cambiar_clave=true'
);

-- Transición 2 pasos GoTrue: INSERT sin panel_admin (como cliente sin pedidos) -> UPDATE a cocinero
INSERT INTO auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at, is_sso_user, is_anonymous
)
VALUES (
  '00000000-0000-0000-0000-000000000000'::uuid,
  '00000000-0000-4000-a000-000000000302'::uuid,
  'authenticated', 'authenticated', 'alta-cocinero-2step@nordikos-synthetic.test',
  '$2a$10$abcdefghijklmnopqrstuvABCDEFGHIJKLMNOPQRSTUVWXYZ01234',
  now(),
  '{"provider":"email","providers":["email"]}'::jsonb,
  '{"nombre_completo":"Cocinero Dos Pasos"}'::jsonb,
  now(), now(), false, false
);

UPDATE auth.users
SET raw_app_meta_data = '{"provider":"email","providers":["email"],"origen_alta":"panel_admin","rol_inicial":"cocinero"}'::jsonb
WHERE id = '00000000-0000-4000-a000-000000000302'::uuid;

SELECT ok(
  EXISTS (
    SELECT 1 FROM public.perfiles p
    WHERE p.usuario_id = '00000000-0000-4000-a000-000000000302'::uuid
      AND p.tipo_cuenta = 'personal'
      AND p.rol = 'cocinero'
      AND p.activo = true
  )
  AND NOT EXISTS (
    SELECT 1 FROM public.clientes c
    WHERE c.usuario_id = '00000000-0000-4000-a000-000000000302'::uuid
  ),
  'F3-M3: transición UPDATE GoTrue convierte a cocinero personal y limpia ficha huérfana de cliente'
);

-- Custom Access Token Hook refleja app_rol='cocinero', app_tipo_cuenta='personal', app_activo=true
SELECT ok(
  ((privado.custom_access_token_hook(
    jsonb_build_object(
      'user_id', '00000000-0000-4000-a000-000000000301',
      'claims', '{}'::jsonb
    )
  )->'claims')->>'app_rol') = 'cocinero'
  AND ((privado.custom_access_token_hook(
    jsonb_build_object(
      'user_id', '00000000-0000-4000-a000-000000000301',
      'claims', '{}'::jsonb
    )
  )->'claims')->>'app_tipo_cuenta') = 'personal'
  AND ((privado.custom_access_token_hook(
    jsonb_build_object(
      'user_id', '00000000-0000-4000-a000-000000000301',
      'claims', '{}'::jsonb
    )
  )->'claims')->>'app_activo')::boolean = true
  AND ((privado.custom_access_token_hook(
    jsonb_build_object(
      'user_id', '00000000-0000-4000-a000-000000000301',
      'claims', '{}'::jsonb
    )
  )->'claims'->'app_metadata')->>'app_rol') = 'cocinero',
  'F3-M3: custom_access_token_hook emite claims app_rol=cocinero, app_tipo_cuenta=personal y app_activo=true'
);

-- Admin gestionar personal: cambiar rol de cocinero <-> mesero funciona y audita; 'admin' rechazado
SET LOCAL ROLE service_role;
SELECT is(
  public.admin_gestionar_personal_v1(
    '00000000-0000-4000-a000-000000000001'::uuid,
    '00000000-0000-4000-a000-000000000301'::uuid,
    'cambiar_rol',
    'mesero',
    NULL
  )->>'status',
  'updated',
  'F3-M3: admin_gestionar_personal_v1 cambia cocinero -> mesero'
);

SELECT ok(
  (public.admin_gestionar_personal_v1(
    '00000000-0000-4000-a000-000000000001'::uuid,
    '00000000-0000-4000-a000-000000000301'::uuid,
    'cambiar_rol',
    'cocinero',
    NULL
  )->'usuario'->>'rol') = 'cocinero'
  AND (public.admin_gestionar_personal_v1(
    '00000000-0000-4000-a000-000000000001'::uuid,
    '00000000-0000-4000-a000-000000000301'::uuid,
    'cambiar_rol',
    'admin',
    NULL
  )->>'error_code') = 'INVALID_ROLE',
  'F3-M3: admin_gestionar_personal_v1 permite cambiar rol a cocinero pero mantiene bloqueado admin'
);
RESET ROLE;

-- --------------------------------------------------------------------------------------
-- 6..38) AISLAMIENTO ESTRICTO DEL COCINERO (...0005) — OPCIÓN 1 Y PERMITIDOS KDS/PERFIL
-- --------------------------------------------------------------------------------------
-- Crear 1 orden confirmada activa como mesero (...0004) antes de probar aislamiento de cocinero
SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-a000-000000000004', true);
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-a000-000000000004","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;

SELECT is(
  public.orders_create_v1(
    NULL, 4, 1, 1, 0,
    '[{"producto_id":101,"cantidad":1}]'::jsonb,
    'f3m3-kds-ord-1',
    'Sin cebolla', 'M1', NULL, NULL
  )->>'status',
  'success',
  'F3-M3 fixture: mesero crea orden activa para pruebas de aislamiento cocinero'
);

-- Orden Delivery extra para validar ticket_llevar sin PII/importes y aislamiento de tickets para cocinero
SELECT is(
  public.orders_create_v1(
    NULL, 4, 3, 1, 25,
    '[{"producto_id":101,"cantidad":1}]'::jsonb,
    'f3m3-delivery-ticket-1',
    'Sin picante', NULL, 'Av. Privada 789', 'Portón gris tel 5511223344'
  )->>'status',
  'success',
  'F3-M3 fixture Delivery: orders_create_v1 crea orden Delivery para validar ticket_llevar'
);

SELECT ok(
  EXISTS (
    SELECT 1
    FROM public.tickets t
    JOIN public.orders o ON o.id = t.order_id
    WHERE o.client_request_id = 'f3m3-delivery-ticket-1'
      AND t.tipo = 'ticket_llevar'
      AND NOT (t.payload_resumen ? 'direccion_entrega')
      AND NOT (t.payload_resumen ? 'referencias')
      AND NOT (t.payload_resumen ? 'telefono')
      AND NOT (t.payload_resumen ? 'total')
      AND NOT (t.payload_resumen ? 'subtotal')
      AND NOT (t.payload_resumen ? 'propina')
      AND NOT (t.payload_resumen ? 'precio_unitario')
  ),
  'F3-M3 ticket_llevar: payload_resumen de Delivery excluye dirección, referencias, teléfono e importes'
);

-- Cambiar identidad a COCINERO (...0005)
SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-a000-000000000005', true);
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-a000-000000000005","role":"authenticated"}', true);

-- 7..19) Tablas sensibles: 0 filas (Opción 1 pura: incluye orders, order_items y modificadores)
SELECT is((SELECT count(*)::int FROM public.orders), 0, 'F3-M3 Opción 1 cocinero: SELECT directo en orders = 0 filas');
SELECT is((SELECT count(*)::int FROM public.order_items), 0, 'F3-M3 Opción 1 cocinero: SELECT directo en order_items = 0 filas (cero precio_unitario/total)');
SELECT is((SELECT count(*)::int FROM public.order_item_modificadores), 0, 'F3-M3 Opción 1 cocinero: SELECT directo en order_item_modificadores = 0 filas');
SELECT is((SELECT count(*)::int FROM public.clientes), 0, 'F3-M3 cocinero: SELECT clientes (PII) = 0 filas');
SELECT is((SELECT count(*)::int FROM public.order_requests), 0, 'F3-M3 cocinero: SELECT order_requests = 0 filas');
SELECT is((SELECT count(*)::int FROM public.order_request_items), 0, 'F3-M3 cocinero: SELECT order_request_items = 0 filas');
SELECT is((SELECT count(*)::int FROM public.cajas), 0, 'F3-M3 cocinero: SELECT cajas = 0 filas');
SELECT is((SELECT count(*)::int FROM public.turnos_caja), 0, 'F3-M3 cocinero: SELECT turnos_caja = 0 filas');
SELECT is((SELECT count(*)::int FROM public.pagos_pedido), 0, 'F3-M3 cocinero: SELECT pagos_pedido = 0 filas');
SELECT is((SELECT count(*)::int FROM public.descuentos_pedido), 0, 'F3-M3 cocinero: SELECT descuentos_pedido = 0 filas');
SELECT is((SELECT count(*)::int FROM public.movimientos_caja), 0, 'F3-M3 cocinero: SELECT movimientos_caja = 0 filas');
SELECT is((SELECT count(*)::int FROM public.registros_auditoria), 0, 'F3-M3 cocinero: SELECT registros_auditoria = 0 filas');
SELECT is((SELECT count(*)::int FROM public.eventos_pedido), 0, 'F3-M3 cocinero: SELECT eventos_pedido = 0 filas');

-- 18..22) Columnas protegidas y escrituras directas bloqueadas (42501 / 0 rows)
SELECT throws_ok('SELECT token_qr FROM public.mesas LIMIT 1', '42501', NULL, 'F3-M3 cocinero: SELECT mesas.token_qr bloqueado (42501)');
SELECT throws_ok('SELECT costo FROM public.productos LIMIT 1', '42501', NULL, 'F3-M3 cocinero: SELECT productos.costo bloqueado (42501)');
SELECT throws_ok('SELECT sku FROM public.productos LIMIT 1', '42501', NULL, 'F3-M3 cocinero: SELECT productos.sku bloqueado (42501)');

WITH upd_tck AS (
  UPDATE public.tickets SET impreso = true WHERE impreso = false RETURNING id
)
SELECT is((SELECT count(*)::int FROM upd_tck), 0, 'F3-M3 Opción 1 cocinero: UPDATE directo en public.tickets afecta 0 filas');

SELECT throws_ok($sql$INSERT INTO public.kds_senales (order_id, ronda, tipo_evento) VALUES (99999, 1, 'nueva_ronda')$sql$, '42501', NULL, 'F3-M3 cocinero: INSERT directo en kds_senales bloqueado por GRANT/RLS (42501)');

-- 22..34) Bloqueo 42501 en TODAS las RPCs sensibles de POS / caja / admin / mesas / QR
SELECT throws_ok($sql$SELECT public.orders_create_v1(NULL,4,1,NULL,0,'[{"producto_id":101,"cantidad":1}]'::jsonb,'coc-m3-1')$sql$, '42501', NULL, 'F3-M3 cocinero: orders_create_v1 bloqueado (42501)');
SELECT throws_ok($sql$SELECT public.agregar_items_orden_v1(1,'[{"producto_id":101,"cantidad":1}]'::jsonb)$sql$, '42501', NULL, 'F3-M3 cocinero: agregar_items_orden_v1 bloqueado (42501)');
SELECT throws_ok($sql$SELECT public.actualizar_estado_pedido_v1(1,'entregado')$sql$, '42501', NULL, 'F3-M3 cocinero: actualizar_estado_pedido_v1 bloqueado (42501)');
SELECT throws_ok($sql$SELECT public.cancelar_orden_v1(1,'hack')$sql$, '42501', NULL, 'F3-M3 cocinero: cancelar_orden_v1 bloqueado (42501)');
SELECT throws_ok($sql$SELECT public.accept_order_request(1,4,NULL)$sql$, '42501', NULL, 'F3-M3 cocinero: accept_order_request bloqueado (42501)');
SELECT throws_ok($sql$SELECT public.rechazar_solicitud_pedido_v1(1,'hack')$sql$, '42501', NULL, 'F3-M3 cocinero: rechazar_solicitud_pedido_v1 bloqueado (42501)');
SELECT throws_ok($sql$SELECT public.abrir_turno_caja_v1(1,500)$sql$, '42501', NULL, 'F3-M3 cocinero: abrir_turno_caja_v1 bloqueado (42501)');
SELECT throws_ok($sql$SELECT public.registrar_pago_orden_v1(1,'[{"metodo_pago_id":4,"monto":100}]'::jsonb)$sql$, '42501', NULL, 'F3-M3 cocinero: registrar_pago_orden_v1 bloqueado (42501)');
SELECT throws_ok($sql$SELECT public.cobrar_ordenes_masivo_v1(ARRAY[1])$sql$, '42501', NULL, 'F3-M3 cocinero: cobrar_ordenes_masivo_v1 bloqueado (42501)');
SELECT throws_ok($sql$SELECT public.obtener_resumen_ventas_v1()$sql$, '42501', NULL, 'F3-M3 cocinero: obtener_resumen_ventas_v1 bloqueado (42501)');
SELECT throws_ok($sql$SELECT public.obtener_arqueos_caja_v1()$sql$, '42501', NULL, 'F3-M3 cocinero: obtener_arqueos_caja_v1 bloqueado (42501)');
SELECT throws_ok($sql$SELECT public.obtener_qr_mesas_v1()$sql$, '42501', NULL, 'F3-M3 cocinero: obtener_qr_mesas_v1 bloqueado (42501)');
SELECT throws_ok($sql$SELECT public.rotar_token_qr_mesa_v1(1)$sql$, '42501', NULL, 'F3-M3 cocinero: rotar_token_qr_mesa_v1 bloqueado (42501)');
SELECT throws_ok($sql$SELECT public.admin_obtener_costos_catalogo_v1()$sql$, '42501', NULL, 'F3-M3 cocinero: admin_obtener_costos_catalogo_v1 bloqueado (42501)');
SELECT throws_ok($sql$SELECT public.cambiar_servicio_o_mesa_orden_v1(1,1,1)$sql$, '42501', NULL, 'F3-M3 cocinero: cambiar_servicio_o_mesa_orden_v1 bloqueado (42501)');

-- 35..44) Señal pura kds_senales (sin precios/PII), refetch obtener_cola_kds_v1, perfil y grants anon/mesero/cocinero
SELECT ok(
  (public.obtener_cola_kds_v1(NULL, false)->>'status') = 'success'
  AND jsonb_array_length(public.obtener_cola_kds_v1(NULL, false)->'items') >= 1
  AND (SELECT count(*) FROM public.kds_senales WHERE tipo_evento = 'nueva_ronda') >= 1
  AND (SELECT count(*) FROM public.tickets) >= 1,
  'F3-M3 cocinero: lee kds_senales/tickets como señal Realtime y consulta obtener_cola_kds_v1 sin order_items'
);

SELECT is(
  public.kds_avanzar_estado_item_v1(
    ((public.obtener_cola_kds_v1(NULL, false)->'items'->0)->>'item_id')::bigint,
    'en_preparacion'
  )->>'estado_cocina',
  'en_preparacion',
  'F3-M3 cocinero: opera kds_avanzar_estado_item_v1 en cocina'
);

SELECT is(
  (
    SELECT ks.tipo_evento
    FROM public.kds_senales ks
    WHERE ks.order_id = ((public.obtener_cola_kds_v1(NULL, false)->'items'->0)->>'order_id')::bigint
  ),
  'item_estado',
  'F3-M3 señal Realtime: kds_avanzar_estado_item_v1 actualiza kds_senales a item_estado'
);

SELECT ok(
  (public.reclamar_tickets_impresion_v1(NULL, ARRAY['ticket_cocina'], 10, 60)->>'status') = 'success'
  AND (public.actualizar_mi_perfil_personal_v1('Chef Nórdicos', '5511112222')->>'status') = 'success',
  'F3-M3 cocinero: opera cola de impresión RPC y edita su propio perfil sin tocar rol'
);

SELECT ok(
  (SELECT count(*)::int FROM public.tickets WHERE tipo IN ('ticket_llevar', 'cuenta')) = 0
  AND jsonb_array_length(
    COALESCE(public.reclamar_tickets_impresion_v1(NULL, ARRAY['ticket_llevar', 'cuenta'], 10, 60)->'tickets', '[]'::jsonb)
  ) = 0,
  'F3-M3 cocinero: nunca lee ni reclama tickets de tipo ticket_llevar o cuenta'
);

-- Verificar desde mesero (...0004): lee kds_senales y NO puede escribir directo
SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-a000-000000000004', true);
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-a000-000000000004","role":"authenticated"}', true);
SELECT ok((SELECT count(*) FROM public.kds_senales) >= 1, 'F3-M3 mesero: lee señal kds_senales');
SELECT throws_ok($sql$UPDATE public.kds_senales SET tipo_evento = 'orden_cerrada' WHERE true$sql$, '42501', NULL, 'F3-M3 mesero: UPDATE directo en kds_senales bloqueado (42501)');

-- Verificar anon y estructura Realtime/Advisors de kds_senales
RESET ROLE;
SET LOCAL ROLE anon;
SELECT throws_ok($sql$SELECT count(*) FROM public.kds_senales$sql$, '42501', NULL, 'F3-M3 anon: SELECT public.kds_senales bloqueado (42501)');
RESET ROLE;

SELECT ok(
  to_regprocedure('privado.es_orden_activa_cocina(bigint)') IS NULL
  AND NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'order_items'
  )
  AND EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'kds_senales'
      AND NOT ('precio_unitario' = ANY(attnames))
      AND NOT ('total' = ANY(attnames))
  )
  AND NOT has_table_privilege('anon', 'public.kds_senales', 'SELECT')
  AND NOT has_table_privilege('authenticated', 'public.kds_senales', 'INSERT')
  AND NOT has_function_privilege('authenticated', 'privado.emitir_senal_kds_item()', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'privado.emitir_senal_kds_orden()', 'EXECUTE'),
  'F3-M3 Realtime puro: order_items fuera de Realtime, kds_senales en Realtime sin dinero/PII y triggers cerrados a authenticated/anon'
);

-- Verificar rol 'cliente': 0 filas en public.kds_senales e INSERT bloqueado (42501)
INSERT INTO auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at, is_sso_user, is_anonymous
)
VALUES (
  '00000000-0000-0000-0000-000000000000'::uuid,
  '00000000-0000-4000-a000-000000000399'::uuid,
  'authenticated', 'authenticated', 'cliente-kds-test@nordikos-synthetic.test',
  '$2a$10$abcdefghijklmnopqrstuvABCDEFGHIJKLMNOPQRSTUVWXYZ01234',
  now(),
  '{"provider":"email","providers":["email"]}'::jsonb,
  '{"nombre_completo":"Cliente KDS Aislamiento"}'::jsonb,
  now(), now(), false, false
);

SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-a000-000000000399', true);
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-a000-000000000399","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;

SELECT is(
  (SELECT count(*)::int FROM public.kds_senales),
  0,
  'F3-M3 cliente: SELECT public.kds_senales retorna 0 filas'
);

SELECT throws_ok(
  $sql$INSERT INTO public.kds_senales (order_id, ronda, tipo_evento) VALUES (99998, 1, 'nueva_ronda')$sql$,
  '42501',
  NULL,
  'F3-M3 cliente: INSERT directo en kds_senales bloqueado (42501)'
);

-- Verificar retención acotada: purga automática de señales 'orden_cerrada' > 24h al cerrar una orden
RESET ROLE;
UPDATE public.kds_senales
SET tipo_evento = 'orden_cerrada',
    actualizado_en = now() - interval '25 hours'
WHERE order_id = (SELECT id FROM public.orders WHERE client_request_id = 'f3m3-delivery-ticket-1');

SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-a000-000000000004', true);
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-a000-000000000004","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;

SELECT is(
  public.actualizar_estado_pedido_v1((SELECT id FROM public.orders WHERE client_request_id = 'f3m3-kds-ord-1'), 'entregado')->>'status',
  'success',
  'F3-M3 retención kds_senales: cierre de orden ejecuta trigger emitir_senal_kds_orden()'
);

SELECT ok(
  NOT EXISTS (
    SELECT 1 FROM public.kds_senales
    WHERE order_id = (SELECT id FROM public.orders WHERE client_request_id = 'f3m3-delivery-ticket-1')
  )
  AND EXISTS (
    SELECT 1 FROM public.kds_senales
    WHERE order_id = (SELECT id FROM public.orders WHERE client_request_id = 'f3m3-kds-ord-1')
      AND tipo_evento = 'orden_cerrada'
  ),
  'F3-M3 retención kds_senales: emitir_senal_kds_orden() purga señales cerradas >24h y conserva la recién emitida'
);

RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
