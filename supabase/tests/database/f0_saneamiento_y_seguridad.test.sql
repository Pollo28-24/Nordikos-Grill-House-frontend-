-- ======================================================================================
-- pgTAP TEST SUITE: Fase 0 — Saneamiento, Integridad, Seguridad Base y RPCs Atómicas
-- Archivo: supabase/tests/database/f0_saneamiento_y_seguridad.test.sql
-- Crecimiento incremental por migración (F0-M1 -> F0-M5 + F0-M3b).
-- ======================================================================================

BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET search_path TO public, extensions;

SELECT plan(35);

-- F0-M1.1: Cero cuentas desechables activas o con rol <> 'pendiente'
SELECT is(
  (
    SELECT count(*)::int
    FROM public.perfiles
    WHERE (activo = true OR rol <> 'pendiente')
      AND (
        lower(COALESCE(email, '')) LIKE '%@isfew.com'
        OR lower(COALESCE(email, '')) LIKE '%@exahut.com'
        OR lower(COALESCE(email, '')) LIKE '%@duoley.com'
      )
  ),
  0,
  'F0-M1: cero cuentas desechables activas o con privilegios'
);

-- F0-M1.2: Cero órdenes en estado contradictorio cancelado + pagado
SELECT is(
  (
    SELECT count(*)::int
    FROM public.orders
    WHERE estado_pedido = 'cancelado'
      AND estado_pago = 'pagado'
  ),
  0,
  'F0-M1: cero órdenes con estado_pedido=cancelado y estado_pago=pagado'
);

-- F0-M1.3: Cero órdenes con metodo_pago_id o tipo_servicio_id en NULL
SELECT is(
  (
    SELECT count(*)::int
    FROM public.orders
    WHERE metodo_pago_id IS NULL
       OR tipo_servicio_id IS NULL
  ),
  0,
  'F0-M1: cero órdenes sin metodo_pago_id o tipo_servicio_id'
);

-- F0-M1.4: Cero solicitudes web pending con más de 12 horas de antigüedad
SELECT is(
  (
    SELECT count(*)::int
    FROM public.order_requests
    WHERE estado = 'pending'
      AND created_at < (now() - interval '12 hours')
  ),
  0,
  'F0-M1: cero order_requests pending con antigüedad mayor a 12h'
);

-- F0-M1.5: Cero emails duplicados (case-insensitive / trimmed) en public.clientes
SELECT is(
  (
    SELECT count(*)::int
    FROM (
      SELECT lower(pg_catalog.btrim(email))
      FROM public.clientes
      WHERE email IS NOT NULL AND pg_catalog.btrim(email) <> ''
      GROUP BY 1
      HAVING count(*) > 1
    ) d
  ),
  0,
  'F0-M1: cero correos electrónicos duplicados en public.clientes'
);

-- F0-M2.6: Cero columnas timestamp without time zone remanentes en public
SELECT is(
  (
    SELECT count(*)::int
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND data_type = 'timestamp without time zone'
  ),
  0,
  'F0-M2: cero columnas timestamp without time zone en esquema public'
);

-- F0-M2.7: Cero Foreign Keys en public con regla implícita NO ACTION (confdeltype = 'a')
SELECT is(
  (
    SELECT count(*)::int
    FROM pg_constraint
    WHERE connamespace = 'public'::regnamespace
      AND contype = 'f'
      AND confdeltype = 'a'
  ),
  0,
  'F0-M2: todas las Foreign Keys de public tienen política ON DELETE explícita'
);

-- F0-M2.8: Columnas fecha_operativa y expira_en existen con el tipo esperado
SELECT ok(
  EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'orders' AND column_name = 'fecha_operativa' AND data_type = 'date'
  ) AND EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'order_requests' AND column_name = 'expira_en' AND data_type = 'timestamp with time zone'
  ),
  'F0-M2: existen orders.fecha_operativa (date) y order_requests.expira_en (timestamptz)'
);

-- F0-M2.9: uq_orders_fecha_operativa_numero impide dos órdenes con mismo numero_orden el mismo día operativo
SELECT throws_ok(
  $sql$
    INSERT INTO public.orders (fecha_creacion, numero_orden, total, propina, estado_pedido, estado_pago, metodo_pago_id, tipo_servicio_id)
    VALUES
      ('2026-12-04T15:00:00Z'::timestamptz, 7777, 100, 0, 'confirmado', 'pendiente', 4, 1),
      ('2026-12-04T18:00:00Z'::timestamptz, 7777, 100, 0, 'confirmado', 'pendiente', 4, 1);
  $sql$,
  '23505',
  NULL,
  'F0-M2: índice único impide duplicar numero_orden dentro de la misma fecha_operativa'
);

-- F0-M2.10: CHECK chk_order_items_valores_validos rechaza cantidad <= 0
SELECT throws_ok(
  $sql$
    INSERT INTO public.order_items (order_id, producto_id, nombre_producto, cantidad, precio_unitario, total, estado)
    VALUES (1, 101, 'Test Inválido', 0, 100, 0, 'activo');
  $sql$,
  '23514',
  NULL,
  'F0-M2: chk_order_items_valores_validos rechaza cantidad <= 0'
);

-- F0-M2.11: CHECK chk_modificador_categorias_rango_selecciones rechaza min_selections > max_selections
SELECT throws_ok(
  $sql$
    INSERT INTO public.modificador_categorias (nombre, min_selections, max_selections, tipo_seleccion, obligatorio)
    VALUES ('Grupo Inválido Test', 3, 1, 'CHECKBOX', false);
  $sql$,
  '23514',
  NULL,
  'F0-M2: chk_modificador_categorias_rango_selecciones rechaza min_selections > max_selections'
);

-- F0-M3.12: Cero privilegios TRUNCATE, TRIGGER, REFERENCES para anon/authenticated en public
SELECT is(
  (
    SELECT count(*)::int
    FROM information_schema.role_table_grants
    WHERE table_schema = 'public'
      AND grantee IN ('anon', 'authenticated')
      AND privilege_type IN ('TRUNCATE', 'TRIGGER', 'REFERENCES')
  ),
  0,
  'F0-M3: anon y authenticated sin privilegios TRUNCATE/TRIGGER/REFERENCES en public'
);

-- F0-M3.13: authenticated no puede ejecutar get_next_order_number ni mutar order_daily_counter directamente
SELECT ok(
  NOT has_function_privilege('authenticated', 'public.get_next_order_number()', 'EXECUTE')
  AND NOT EXISTS (
    SELECT 1 FROM information_schema.role_table_grants
    WHERE table_schema = 'public'
      AND table_name = 'order_daily_counter'
      AND grantee IN ('anon', 'authenticated')
      AND privilege_type IN ('INSERT', 'UPDATE', 'DELETE')
  ),
  'F0-M3: order_daily_counter y get_next_order_number() blindados frente a llamadas directas'
);

-- F0-M3.14: anon NO ve variantes, fotos ni vínculos de productos ocultos (visible = false, id=104)
INSERT INTO public.producto_variantes (id, producto_id, nombre, precio, costo, descuento, disponible)
OVERRIDING SYSTEM VALUE
VALUES (299, 104, 'Variante Oculta Test', 50, 0, 0, true);
INSERT INTO public.producto_fotos (producto_id, url)
VALUES (104, 'https://example.com/oculta.webp');
INSERT INTO public.producto_modificadores (producto_id, modificador_id, cantidad_maxima)
VALUES (104, 3, 1);

SET LOCAL ROLE anon;
SELECT is(
  (
    (SELECT count(*)::int FROM public.producto_variantes WHERE producto_id = 104)
    + (SELECT count(*)::int FROM public.producto_fotos WHERE producto_id = 104)
    + (SELECT count(*)::int FROM public.producto_modificadores WHERE producto_id = 104)
  ),
  0,
  'F0-M3: anon no recibe variantes, fotos ni modificadores de productos con visible = false'
);
RESET ROLE;

-- F0-M3.15: registros_auditoria es append-only incluso para el dueño (UPDATE prohibido 42501)
INSERT INTO public.registros_auditoria (tabla, registro_id, accion, datos_nuevos)
VALUES ('test_append_only', '1', 'INSERT', '{"test":true}'::jsonb);

SELECT throws_ok(
  $sql$UPDATE public.registros_auditoria SET accion = 'DELETE' WHERE tabla = 'test_append_only';$sql$,
  '42501',
  NULL,
  'F0-M3: registros_auditoria rechaza UPDATE con 42501 (append-only real)'
);

-- F0-M3.16: eventos_pedido rechaza DELETE directo con 42501 mientras exista la orden padre
INSERT INTO public.eventos_pedido (order_id, tipo_evento, estado_nuevo)
VALUES (1, 'test_append_only', 'confirmado');

SELECT throws_ok(
  $sql$DELETE FROM public.eventos_pedido WHERE order_id = 1 AND tipo_evento = 'test_append_only';$sql$,
  '42501',
  NULL,
  'F0-M3: eventos_pedido rechaza DELETE directo con 42501 (append-only real)'
);

-- F0-M3.17: Bucket imagenes configurado con 5 MB y MIME types seguros de imagen
SELECT ok(
  EXISTS (
    SELECT 1 FROM storage.buckets
    WHERE id = 'imagenes'
      AND file_size_limit = 5242880
      AND allowed_mime_types @> ARRAY['image/webp', 'image/jpeg', 'image/png', 'image/avif']
  ),
  'F0-M3: bucket imagenes limita uploads a 5 MB y formatos de imagen válidos'
);

-- F0-M4: Setup de grupo obligatorio y RADIO para probar validaciones de modificadores
INSERT INTO public.modificador_categorias (id, nombre, descripcion, visible, tipo_seleccion, min_selections, max_selections, obligatorio, orden_visual)
OVERRIDING SYSTEM VALUE
VALUES (90, 'Término Carne Test', 'Obligatorio RADIO', true, 'RADIO', 1, 1, true, 1);

INSERT INTO public.modificadores (id, categoria_id, nombre, precio, costo, descuento, visible, disponible, cantidad_maxima)
OVERRIDING SYSTEM VALUE VALUES
  (901, 90, 'Medio', 0, 0, 0, true, true, 1),
  (902, 90, 'Bien cocido', 0, 0, 0, true, true, 1);

INSERT INTO public.producto_modificadores (producto_id, modificador_id, cantidad_maxima)
VALUES (102, 901, 1), (102, 902, 1);

-- Snapshot inicial de order_daily_counter
CREATE TEMP TABLE _f0m4_counter_before AS
SELECT COALESCE(MAX(last_value), 0) AS prev_val
FROM public.order_daily_counter
WHERE fecha = (CURRENT_TIMESTAMP AT TIME ZONE 'America/Mexico_City')::date;

SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-a000-000000000001', true);
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-a000-000000000001","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;

-- F0-M4.18: orders_create_v1 rechaza omitir grupo obligatorio (MODIFIER_GROUP_REQUIRED)
SELECT is(
  public.orders_create_v1(
    NULL, 4, 1, NULL, 0,
    '[{"producto_id":102,"cantidad":1}]'::jsonb,
    'f0m4-req-missing'
  )->>'error_code',
  'MODIFIER_GROUP_REQUIRED',
  'F0-M4: orders_create_v1 rechaza producto 102 sin grupo de modificador obligatorio'
);

-- F0-M4.19: orders_create_v1 rechaza >1 opción en grupo RADIO (MODIFIER_RADIO_EXCEEDED)
SELECT is(
  public.orders_create_v1(
    NULL, 4, 1, NULL, 0,
    '[{"producto_id":102,"cantidad":1,"modificadores":[{"modificador_id":901,"cantidad":1},{"modificador_id":902,"cantidad":1}]}]'::jsonb,
    'f0m4-radio-exceeded'
  )->>'error_code',
  'MODIFIER_RADIO_EXCEEDED',
  'F0-M4: orders_create_v1 rechaza 2 opciones en grupo tipo RADIO'
);

-- F0-M4.20: orders_create_v1 rechaza modificador no vinculado a producto 102
SELECT is(
  public.orders_create_v1(
    NULL, 4, 1, NULL, 0,
    '[{"producto_id":102,"cantidad":1,"modificadores":[{"modificador_id":901,"cantidad":1},{"modificador_id":8,"cantidad":1}]}]'::jsonb,
    'f0m4-unlinked-mod'
  )->>'error_code',
  'MODIFIER_NOT_AVAILABLE',
  'F0-M4: orders_create_v1 rechaza modificador no vinculado en producto_modificadores'
);

RESET ROLE;

-- F0-M4.21: Ninguno de los 3 rechazos consumió numero_orden ni incrementó order_daily_counter
SELECT is(
  COALESCE((SELECT last_value FROM public.order_daily_counter WHERE fecha = (CURRENT_TIMESTAMP AT TIME ZONE 'America/Mexico_City')::date), 0),
  (SELECT prev_val FROM _f0m4_counter_before),
  'F0-M4: validaciones fallidas de orders_create_v1 no generan huecos en order_daily_counter'
);

SET LOCAL ROLE authenticated;

-- F0-M4.22: orders_create_v1 exitoso crea 1 orden limpia (1 evento 'orden_creada', 0 UPDATE en auditoría, 1 ticket)
SELECT is(
  (
    public.orders_create_v1(
      NULL, 4, 1, NULL, 10,
      '[{"producto_id":102,"cantidad":1,"modificadores":[{"modificador_id":901,"cantidad":1}]}]'::jsonb,
      'f0m4-ok-create',
      'Sin cebolla', 'Mesa 8', NULL, NULL
    )->>'status'
  ),
  'success',
  'F0-M4: orders_create_v1 exitoso con modificador obligatorio y campos completos'
);

RESET ROLE;

-- F0-M4.23: Verificar exactamente 1 evento 'orden_creada', 0 falsos UPDATE en auditoría y 1 ticket_cocina
SELECT ok(
  (
    SELECT count(*) = 1
    FROM public.eventos_pedido ep
    JOIN public.orders o ON o.id = ep.order_id
    WHERE o.client_request_id = 'f0m4-ok-create'
      AND ep.tipo_evento = 'orden_creada'
  ) AND (
    SELECT count(*) = 0
    FROM public.registros_auditoria ra
    JOIN public.orders o ON o.id::text = ra.registro_id
    WHERE o.client_request_id = 'f0m4-ok-create'
      AND ra.tabla = 'orders'
      AND ra.accion = 'UPDATE'
  ) AND (
    SELECT count(*) = 1
    FROM public.tickets t
    JOIN public.orders o ON o.id = t.order_id
    WHERE o.client_request_id = 'f0m4-ok-create'
      AND t.tipo = 'ticket_cocina'
  ),
  'F0-M4: orders_create_v1 genera exactamente 1 evento orden_creada, 0 falsos UPDATE y 1 ticket_cocina'
);

-- F0-M4.24: RPCs atómicas agregar -> ajustar -> cancelar recalculan orders.total en sentencias separadas
SET LOCAL ROLE authenticated;

CREATE TEMP TABLE _f0m4_target AS
SELECT id AS order_id
FROM public.orders
WHERE client_request_id = 'f0m4-ok-create'
LIMIT 1;

SELECT public.agregar_items_orden_v1(
  (SELECT order_id FROM _f0m4_target),
  '[{"producto_id":101,"cantidad":1}]'::jsonb,
  NULL, NULL
);

CREATE TEMP TABLE _f0m4_item AS
SELECT oi.id AS item_id, oi.order_id
FROM public.order_items oi
JOIN _f0m4_target t ON t.order_id = oi.order_id
WHERE oi.producto_id = 101
LIMIT 1;

SELECT public.ajustar_cantidad_item_orden_v1(
  (SELECT order_id FROM _f0m4_item),
  (SELECT item_id FROM _f0m4_item),
  2,
  'Cliente pidió doble'
);

SELECT is(
  (
    SELECT public.cancelar_item_orden_v1(
      (SELECT order_id FROM _f0m4_item),
      (SELECT item_id FROM _f0m4_item),
      'Cancelado prueba'
    )->>'new_order_total'
  )::numeric,
  165.00::numeric,
  'F0-M4: agregar -> ajustar -> cancelar recalculan orders.total atómicamente (155 + 10 propina = 165)'
);
RESET ROLE;

-- F0-M5.25: Extensiones pg_trgm y unaccent instaladas en esquema extensions
SELECT ok(
  EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_trgm')
  AND EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'unaccent'),
  'F0-M5: extensiones pg_trgm y unaccent instaladas'
);

-- F0-M5.26: Todos los 11 índices de rendimiento creados en F0-M5 existen y son válidos
SELECT is(
  (
    SELECT count(*)::int
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_index i ON i.indexrelid = c.oid
    WHERE n.nspname = 'public'
      AND i.indisvalid = true
      AND c.relname IN (
        'idx_orders_fecha_creacion_desc',
        'idx_orders_activos_operacion',
        'idx_order_requests_pendientes',
        'idx_order_requests_created_at_desc',
        'idx_tickets_pendientes_impresion',
        'idx_productos_catalogo_orden',
        'idx_categorias_catalogo_orden',
        'idx_order_items_order_activos',
        'idx_clientes_nombre_asc',
        'idx_clientes_busqueda_trgm',
        'idx_productos_nombre_trgm'
      )
  ),
  11,
  'F0-M5: los 11 índices de alto impacto existen y son válidos'
);

-- F0-M5.27: Cero políticas RLS en public sin envolver privado.* en subconsulta InitPlan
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
  'F0-M5: todas las políticas RLS de public usan InitPlan (SELECT privado.*)'
);

-- F0-M3b.28: anon recibe 42501 al consultar columna sensible 'costo' o 'sku' en productos
SET LOCAL ROLE anon;

SELECT throws_ok(
  'SELECT costo FROM public.productos LIMIT 1',
  '42501',
  NULL,
  'F0-M3b: anon recibe 42501 al intentar leer columna costo en public.productos'
);

-- F0-M3b.29: anon sí puede leer columnas públicas explícitas de productos visibles
SELECT ok(
  (SELECT count(*) FROM (SELECT id, nombre, precio, visible FROM public.productos WHERE visible = true) s) > 0,
  'F0-M3b: anon consulta columnas públicas del catálogo sin costo/sku'
);

RESET ROLE;

-- ======================================================================================
-- F0-M6: Cierre de validaciones en RPCs atómicas, concurrencia idempotente y modificadores
-- ======================================================================================
SET LOCAL ROLE authenticated;

-- F0-M6.30: ajustar_cantidad_item_orden_v1 limpia app.item_reason si p_motivo es NULL en llamadas encadenadas
SELECT (
  public.orders_create_v1(
    NULL, 4, 1, NULL, 0,
    '[{"producto_id":101,"cantidad":1}]'::jsonb,
    'f0m6-lock-idem'
  )
) AS _ignore_f0m6_create \gset

CREATE TEMP TABLE _f0m6_order AS
SELECT o.id AS order_id,
       (SELECT oi.id FROM public.order_items oi WHERE oi.order_id = o.id ORDER BY oi.id ASC LIMIT 1) AS item_id
FROM public.orders o
WHERE o.client_request_id = 'f0m6-lock-idem'
LIMIT 1;

SELECT public.ajustar_cantidad_item_orden_v1(
  (SELECT order_id FROM _f0m6_order),
  (SELECT item_id FROM _f0m6_order),
  2,
  'Motivo temporal previo'
);

SELECT public.ajustar_cantidad_item_orden_v1(
  (SELECT order_id FROM _f0m6_order),
  (SELECT item_id FROM _f0m6_order),
  3,
  NULL
);

RESET ROLE;

SELECT is(
  (
    SELECT ep.detalles->>'motivo'
    FROM public.eventos_pedido ep
    WHERE ep.order_id = (SELECT order_id FROM _f0m6_order)
      AND ep.tipo_evento = 'item_ajustado'
    ORDER BY ep.id DESC
    LIMIT 1
  ),
  NULL,
  'F0-M6: ajustar_cantidad_item_orden_v1 limpia app.item_reason cuando p_motivo es NULL'
);

-- F0-M6.31: Idempotencia + advisory xact lock en orders_create_v1
SELECT ok(
  EXISTS (
    SELECT 1
    FROM pg_locks l
    WHERE l.locktype = 'advisory'
      AND l.objsubid = 1
      AND l.pid = pg_backend_pid()
      AND ((l.classid::bigint << 32) | (l.objid::bigint & x'ffffffff'::bigint))
          = pg_catalog.hashtext('orders_req:f0m6-lock-idem')::bigint
  ),
  'F0-M6: orders_create_v1 toma pg_advisory_xact_lock para p_client_request_id'
);

-- F0-M6.32: ajustar_cantidad_item_orden_v1 rechaza ítem ya cancelado (ITEM_ALREADY_CANCELLED)
SET LOCAL ROLE authenticated;

SELECT public.cancelar_item_orden_v1(
  (SELECT order_id FROM _f0m6_order),
  (SELECT item_id FROM _f0m6_order),
  'Cancelación inicial'
);

SELECT is(
  public.ajustar_cantidad_item_orden_v1(
    (SELECT order_id FROM _f0m6_order),
    (SELECT item_id FROM _f0m6_order),
    2,
    NULL
  )->>'error_code',
  'ITEM_ALREADY_CANCELLED',
  'F0-M6: ajustar_cantidad_item_orden_v1 rechaza modificar una línea ya cancelada'
);

-- F0-M6.33: ajustar_cantidad_item_orden_v1 rechaza orden cancelada (ORDER_CANCELLED)
RESET ROLE;

UPDATE public.orders
SET estado_pedido = 'cancelado'
WHERE id = (SELECT order_id FROM _f0m6_order);

SET LOCAL ROLE authenticated;

SELECT is(
  public.ajustar_cantidad_item_orden_v1(
    (SELECT order_id FROM _f0m6_order),
    (SELECT item_id FROM _f0m6_order),
    2,
    NULL
  )->>'error_code',
  'ORDER_CANCELLED',
  'F0-M6: ajustar_cantidad_item_orden_v1 rechaza ajustar ítems de una orden cancelada'
);

RESET ROLE;

-- F0-M6.34 y F0-M6.35: Setup categoría con max_selections amplio (10) y modificador con cantidad_maxima = 3
INSERT INTO public.modificador_categorias (id, nombre, descripcion, visible, tipo_seleccion, min_selections, max_selections, obligatorio, orden_visual)
OVERRIDING SYSTEM VALUE
VALUES (91, 'Extras Duplicados Test', 'Permite hasta 10 en grupo', true, 'STEPPER', 0, 10, false, 2);

INSERT INTO public.modificadores (id, categoria_id, nombre, precio, costo, descuento, visible, disponible, cantidad_maxima)
OVERRIDING SYSTEM VALUE
VALUES (903, 91, 'Tocino Extra Test', 20, 5, 0, true, true, 3);

INSERT INTO public.producto_modificadores (producto_id, modificador_id, cantidad_maxima)
VALUES (101, 903, 3);

-- F0-M6.34: Rechazar duplicados del mismo modificador_id que sumados exceden cantidad_maxima (2+2=4 > 3)
SELECT is(
  privado.validar_modificadores_item(
    101,
    '[{"modificador_id":903,"cantidad":2},{"modificador_id":903,"cantidad":2}]'::jsonb,
    false
  )->>'error_code',
  'MODIFIER_MAX_EXCEEDED',
  'F0-M6: privado.validar_modificadores_item rechaza modificadores duplicados que exceden cantidad_maxima'
);

-- F0-M6.35: Consolidar duplicados válidos del mismo modificador_id (1+2=3 <= 3) en 1 entrada y total exacto
SELECT ok(
  (
    WITH res AS (
      SELECT privado.validar_modificadores_item(
        101,
        '[{"modificador_id":903,"cantidad":1},{"modificador_id":903,"cantidad":2}]'::jsonb,
        false
      ) AS payload
    )
    SELECT (payload->>'ok')::boolean = true
       AND (payload->>'mods_unit_total')::numeric = 60.00
       AND jsonb_array_length(payload->'mods_resueltos') = 1
       AND ((payload->'mods_resueltos'->0->>'cantidad')::int = 3)
    FROM res
  ),
  'F0-M6: privado.validar_modificadores_item consolida duplicados dentro del límite en una sola fila'
);

SELECT * FROM finish();
ROLLBACK;
