-- ======================================================================================
-- SEED: supabase/seed.sql
-- DESCRIPTION: Datos semilla 100% sintéticos (CERO PII real) que reproducen la
--              topología y las anomalías exactas detectadas en producción (Fase 0):
--              - 10 usuarios sintéticos en auth.users
--              - Catálogos operativos (tipos_servicio, metodos_pago, turnos, categorias,
--                modificador_categorias, modificadores, productos simple/variants,
--                producto_variantes, producto_modificadores, producto_fotos)
--              - 43 order_items con producto_id huérfano (apuntando a productos borrados)
--              - 29 orders con motivo_cancelacion poblado pero estado_pedido <> 'cancelado'
--              - 73 order_item_modificadores con modificador_id IS NULL (de 93 totales)
--              - Ítems de productos 'variants' con variante_id IS NULL
--              - Solicitudes web (order_requests) en estados pending, accepted y rejected
--              - operation_queue con 0 filas
-- ======================================================================================

BEGIN;

-- --------------------------------------------------------------------------------------
-- 1. USUARIOS SINTÉTICOS EN auth.users (10 filas)
-- --------------------------------------------------------------------------------------
INSERT INTO auth.users (
  instance_id, id, aud, role, email, encrypted_password,
  email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
  created_at, updated_at, is_sso_user, is_anonymous
)
SELECT
  '00000000-0000-0000-0000-000000000000'::uuid,
  ('00000000-0000-4000-a000-' || lpad(i::text, 12, '0'))::uuid,
  'authenticated',
  'authenticated',
  'staff' || lpad(i::text, 2, '0') || '@nordikos-synthetic.test',
  '$2a$10$abcdefghijklmnopqrstuvABCDEFGHIJKLMNOPQRSTUVWXYZ01234',
  now(),
  '{"provider":"email","providers":["email"]}'::jsonb,
  jsonb_build_object('name', 'Staff Sintetico ' || i),
  now(),
  now(),
  false,
  false
FROM generate_series(1, 10) AS s(i)
ON CONFLICT (id) DO NOTHING;

-- Si existe public.perfiles (Fase 2), asignar roles sinteticos para pruebas RBAC
DO $$
BEGIN
  IF to_regclass('public.perfiles') IS NOT NULL THEN
    UPDATE public.perfiles SET rol = 'admin', tipo_cuenta = 'personal', activo = true WHERE usuario_id = '00000000-0000-4000-a000-000000000001';
    UPDATE public.perfiles SET rol = 'gerente', tipo_cuenta = 'personal', activo = true WHERE usuario_id = '00000000-0000-4000-a000-000000000002';
    UPDATE public.perfiles SET rol = 'cajero', tipo_cuenta = 'personal', activo = true WHERE usuario_id = '00000000-0000-4000-a000-000000000003';
    UPDATE public.perfiles SET rol = 'mesero', tipo_cuenta = 'personal', activo = true WHERE usuario_id = '00000000-0000-4000-a000-000000000004';
    UPDATE public.perfiles SET rol = 'cocinero', tipo_cuenta = 'personal', activo = true WHERE usuario_id = '00000000-0000-4000-a000-000000000005';
    UPDATE public.perfiles SET rol = 'pendiente', tipo_cuenta = 'personal', activo = false
    WHERE usuario_id IN (
      '00000000-0000-4000-a000-000000000006',
      '00000000-0000-4000-a000-000000000007',
      '00000000-0000-4000-a000-000000000008',
      '00000000-0000-4000-a000-000000000009',
      '00000000-0000-4000-a000-000000000010'
    );

    -- En Etapa 2C los usuarios insertados sin origen_alta nacen como 'cliente' y si tienen
    -- email_confirmed_at crean ficha en public.clientes; staff01..10 representan personal y pendientes.
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'clientes' AND column_name = 'usuario_id'
    ) THEN
      DELETE FROM public.clientes
      WHERE usuario_id BETWEEN '00000000-0000-4000-a000-000000000001'::uuid
                           AND '00000000-0000-4000-a000-000000000010'::uuid;
      PERFORM setval(pg_get_serial_sequence('public.clientes', 'id'), 1, false);
    END IF;
  END IF;
END $$;

-- --------------------------------------------------------------------------------------
-- 2. CATÁLOGOS BASE (tipos_servicio, metodos_pago, turnos, categorias)
-- --------------------------------------------------------------------------------------
INSERT INTO public.tipos_servicio (id, nombre) OVERRIDING SYSTEM VALUE VALUES
  (1, 'En mesa'),
  (2, 'Para llevar'),
  (3, 'Delivery');

SELECT setval(pg_get_serial_sequence('public.tipos_servicio', 'id'), 3, true);

INSERT INTO public.metodos_pago (id, nombre, tipo) OVERRIDING SYSTEM VALUE VALUES
  (4, 'Efectivo', 'manual'),
  (5, 'Tarjeta', 'online'),
  (6, 'Transferencia', 'online');

SELECT setval(pg_get_serial_sequence('public.metodos_pago', 'id'), 6, true);

INSERT INTO public.turnos (id, nombre, hora_inicio, hora_fin) OVERRIDING SYSTEM VALUE VALUES
  (1, 'Tarde', '14:00:00', '20:00:00'),
  (2, 'Noche', '20:00:00', '23:59:00'),
  (3, 'Mañana', '08:00:00', '14:00:00');

SELECT setval(pg_get_serial_sequence('public.turnos', 'id'), 4, true);

INSERT INTO public.categorias (id, nombre, descripcion, visible, orden) OVERRIDING SYSTEM VALUE VALUES
  (4, 'Hamburguesas Artesanales', 'Carne de res con aderezos especiales y pan artesanal', true, 1),
  (5, 'Hamburguesas Especialidad', 'Especialidades de la casa con ingredientes premium', true, 2),
  (6, 'Baguis y Grillados', 'Baguettes artesanales, choripanes y grillados', true, 3),
  (7, 'Snacks', 'Aros de cebolla, nuggets, papas, alitas y dedos de queso', true, 7),
  (8, 'Combos y Promociones', 'Combinaciones especiales para compartir', true, 5),
  (9, 'Bebidas', 'Refrescos, cervezas, smoothies, cafés y bebidas especiales', true, 4),
  (10, 'Postres', 'Pay de queso y postres caseros', true, 6);

SELECT setval(pg_get_serial_sequence('public.categorias', 'id'), 10, true);

-- --------------------------------------------------------------------------------------
-- 3. MODIFICADORES Y CATEGORÍAS DE MODIFICADORES
-- --------------------------------------------------------------------------------------
INSERT INTO public.modificador_categorias (
  id, nombre, descripcion, visible, tipo_seleccion, min_selections, max_selections, obligatorio, orden_visual
) OVERRIDING SYSTEM VALUE VALUES
  (3, 'sin ingredientes', 'Opciones para remover ingredientes del producto', false, 'CHECKBOX', 0, 99, false, 6),
  (4, 'Adicionales', 'Extras disponibles para productos', true, 'CHECKBOX', 0, 99, false, 10);

SELECT setval(pg_get_serial_sequence('public.modificador_categorias', 'id'), 6, true);

INSERT INTO public.modificadores (
  id, categoria_id, nombre, precio, costo, descuento, visible, disponible, cantidad_maxima
) OVERRIDING SYSTEM VALUE VALUES
  (3, 4, 'Carne extra', 20.00, 0, NULL, true, true, 1),
  (4, 4, 'Queso extra', 10.00, 0, NULL, true, true, 1),
  (5, 4, 'Piña asada', 10.00, 0, NULL, true, true, 1),
  (6, 4, 'Aros de cebolla', 10.00, 0, NULL, true, true, 1),
  (7, 4, 'Tocino', 15.00, 0, NULL, true, true, 1),
  (8, 3, 'Sin Catsup', 0.00, 0, NULL, true, true, 1),
  (9, 3, 'Sin Mostaza', 0.00, 0, NULL, true, true, 1),
  (10, 3, 'Sin Lechuga', 0.00, 0, NULL, true, true, 1),
  (11, 3, 'Sin Tomate', 0.00, 0, NULL, true, true, 1),
  (12, 3, 'Sin Cebolla', 0.00, 0, NULL, true, true, 1),
  (13, 3, 'Sin Pepinillos', 0.00, 0, NULL, true, true, 1),
  (15, 3, 'Sin picante', 0.00, 0, NULL, true, false, 1);

SELECT setval(pg_get_serial_sequence('public.modificadores', 'id'), 16, true);

-- --------------------------------------------------------------------------------------
-- 4. PRODUCTOS, VARIANTES, FOTOS Y RELACIÓN PRODUCTO-MODIFICADORES
-- --------------------------------------------------------------------------------------
INSERT INTO public.productos (
  id, categoria_id, nombre, descripcion, precio, price_type, costo, descuento, disponible, visible, orden
) OVERRIDING SYSTEM VALUE VALUES
  (101, 4, 'Hamburguesa Nórdica Clásica', 'Carne 150g a la parrilla con queso gouda', 110.00, 'simple', 0, 10.00, true, true, 1),
  (102, 4, 'Hamburguesa Vikinga Doble', 'Doble carne a las brasas con tocino', 155.00, 'simple', 0, 0.00, true, true, 2),
  (103, 5, 'Hamburguesa Valhalla BBQ', 'Con aros de cebolla y salsa BBQ artesanal', 145.00, 'simple', 0, 0.00, false, true, 3),
  (104, 6, 'Bagui Arrachera Grill', 'Baguette artesanal con arrachera marinada', 135.00, 'simple', 0, 0.00, true, false, 4),
  (105, 7, 'Alitas a la Parrilla', 'Alitas bañadas en salsa a elección', NULL, 'variants', 0, 0.00, true, true, 5),
  (106, 7, 'Papas Gajo Nórdicas', 'Papas condimentadas con especias de la casa', NULL, 'variants', 0, 0.00, true, true, 6),
  -- Producto temporal 9999 que será eliminado para reproducir los 43 order_items huérfanos
  (9999, 4, 'Producto Histórico Eliminado', 'Será borrado para simular huérfanos', 95.00, 'simple', 0, 0.00, true, true, 99);

SELECT setval(pg_get_serial_sequence('public.productos', 'id'), 115, true);

INSERT INTO public.producto_variantes (
  id, producto_id, nombre, precio, costo, descuento, disponible
) OVERRIDING SYSTEM VALUE VALUES
  (201, 105, '6 Piezas', 95.00, 0, 0.00, true),
  (202, 105, '12 Piezas', 175.00, 0, 15.00, true),
  (203, 105, '24 Piezas', 320.00, 0, 0.00, false),
  (204, 106, 'Mediana', 65.00, 0, 0.00, true),
  (205, 106, 'Grande', 90.00, 0, 0.00, true);

SELECT setval(pg_get_serial_sequence('public.producto_variantes', 'id'), 210, true);

INSERT INTO public.producto_fotos (producto_id, url) VALUES
  (101, 'https://dbltmjhhukhjrhyvurlo.supabase.co/storage/v1/object/public/imagenes/productos/sintetico-101.webp'),
  (102, 'https://dbltmjhhukhjrhyvurlo.supabase.co/storage/v1/object/public/imagenes/productos/sintetico-102.webp'),
  (105, 'https://dbltmjhhukhjrhyvurlo.supabase.co/storage/v1/object/public/imagenes/productos/sintetico-105.webp');

-- Asignación parcial de modificadores (reproduce pares_producto_cat_parciales)
INSERT INTO public.producto_modificadores (producto_id, modificador_id, cantidad_maxima) VALUES
  (101, 3, 1),
  (101, 4, 1),
  (101, 7, 1),
  (101, 8, 1),
  (101, 12, 1),
  (102, 3, 1),
  (102, 7, 1);

-- --------------------------------------------------------------------------------------
-- 5. CLIENTES SINTÉTICOS (CERO PII REAL)
-- --------------------------------------------------------------------------------------
INSERT INTO public.clientes (id, nombre, telefono, email, direccion) OVERRIDING SYSTEM VALUE
SELECT
  i,
  'Cliente Sintetico ' || lpad(i::text, 2, '0'),
  '95100000' || lpad(i::text, 2, '0'),
  'cliente' || lpad(i::text, 2, '0') || '@nordikos-synthetic.test',
  'Av. Ficticia #' || (100 + i) || ', Col. Centro (Datos Sinteticos)'
FROM generate_series(1, 10) AS s(i);

SELECT setval(pg_get_serial_sequence('public.clientes', 'id'), 51, true);

-- --------------------------------------------------------------------------------------
-- 6. ÓRDENES Y ANOMALÍAS REPRODUCIDAS:
--    - 29 órdenes con motivo_cancelacion poblado pero estado_pedido <> 'cancelado'
--    - 5 órdenes genuinamente canceladas (estado_pedido = 'cancelado')
--    - 16 órdenes entregadas normales
--    - 43 order_items con producto_id = 9999 (que luego se borra -> 43 huérfanos)
--    - 10 order_items de producto 'variants' (105) con variante_id IS NULL
--    - 73 order_item_modificadores con modificador_id IS NULL y 20 con modificador_id válido
-- --------------------------------------------------------------------------------------

-- 6.A: 29 órdenes con motivo_cancelacion inconsistente (estado_pedido = 'confirmado' o 'entregado')
INSERT INTO public.orders (
  id, cliente_id, fecha_creacion, total, propina, estado_pedido, estado_pago,
  metodo_pago_id, tipo_servicio_id, turno_id, client_request_id,
  nota_general, motivo_cancelacion
) OVERRIDING SYSTEM VALUE
SELECT
  i::bigint,
  CASE WHEN i <= 5 THEN i::bigint ELSE NULL::bigint END,
  now() - ((50 - i) || ' hours')::interval,
  110.00,
  0,
  CASE WHEN i % 2 = 0 THEN 'entregado' ELSE 'confirmado' END,
  CASE WHEN i % 2 = 0 THEN 'pagado' ELSE 'pendiente' END,
  4::bigint,
  ((i % 3) + 1)::bigint,
  NULL::bigint,
  'SYNTH-INC-' || lpad(i::text, 4, '0'),
  CASE WHEN i <= 10 THEN 'Sin cebolla en una pieza' ELSE NULL::text END,
  'Motivo residual historico #' || i
FROM generate_series(1, 29) AS s(i);

-- 6.B: 5 órdenes genuinamente canceladas (su motivo_cancelacion NO debe borrarse en M1b)
INSERT INTO public.orders (
  id, cliente_id, fecha_creacion, fecha_cierre, total, propina, estado_pedido, estado_pago,
  metodo_pago_id, tipo_servicio_id, turno_id, client_request_id,
  nota_general, motivo_cancelacion
) OVERRIDING SYSTEM VALUE
SELECT
  i::bigint,
  NULL::bigint,
  now() - ((50 - i) || ' hours')::interval,
  now() - ((49 - i) || ' hours')::interval,
  110.00,
  0,
  'cancelado',
  'pendiente',
  4::bigint,
  1::bigint,
  NULL::bigint,
  'SYNTH-CANC-' || lpad(i::text, 4, '0'),
  'Nota orden cancelada #' || i,
  'Cancelada por solicitud del cliente #' || i
FROM generate_series(30, 34) AS s(i);

-- 6.C: 16 órdenes normales entregadas/pagadas
INSERT INTO public.orders (
  id, cliente_id, fecha_creacion, fecha_cierre, total, propina, estado_pedido, estado_pago,
  metodo_pago_id, tipo_servicio_id, turno_id, client_request_id,
  nota_general, motivo_cancelacion
) OVERRIDING SYSTEM VALUE
SELECT
  i::bigint,
  ((i % 10) + 1)::bigint,
  now() - ((50 - i) || ' hours')::interval,
  now() - ((48 - i) || ' hours')::interval,
  215.00,
  0,
  'entregado',
  'pagado',
  5::bigint,
  2::bigint,
  1::bigint,
  'SYNTH-OK-' || lpad(i::text, 4, '0'),
  NULL::text,
  NULL::text
FROM generate_series(35, 50) AS s(i);

SELECT setval(pg_get_serial_sequence('public.orders', 'id'), 100, true);

-- 6.D: 43 order_items apuntando a producto_id = 9999 (que luego eliminaremos)
INSERT INTO public.order_items (
  id, order_id, producto_id, variante_id, nombre_producto, cantidad, precio_unitario, total, nota, estado
) OVERRIDING SYSTEM VALUE
SELECT
  i::bigint,
  (((i - 1) % 50) + 1)::bigint,
  9999::bigint,
  NULL::bigint,
  'Producto Histórico Eliminado',
  1,
  95.00,
  95.00,
  NULL::text,
  'activo'
FROM generate_series(1, 43) AS s(i);

-- Eliminamos físicamente el producto 9999 para dejar exactamente 43 order_items con producto_id huérfano
DELETE FROM public.productos WHERE id = 9999;

-- 6.E: 50 order_items adicionales válidos (incluyendo 10 de producto 'variants' 105 con variante_id NULL)
INSERT INTO public.order_items (
  id, order_id, producto_id, variante_id, nombre_producto, cantidad, precio_unitario, total, nota, estado
) OVERRIDING SYSTEM VALUE
SELECT
  (43 + i)::bigint,
  i::bigint,
  CASE WHEN i <= 10 THEN 105::bigint ELSE 101::bigint END,
  NULL::bigint,
  CASE WHEN i <= 10 THEN 'Alitas a la Parrilla' ELSE 'Hamburguesa Nórdica Clásica' END,
  1,
  110.00,
  110.00,
  NULL::text,
  'activo'
FROM generate_series(1, 50) AS s(i);

SELECT setval(pg_get_serial_sequence('public.order_items', 'id'), 200, true);

-- 6.F: 93 order_item_modificadores (73 con modificador_id IS NULL + 20 con modificador_id = 3)
INSERT INTO public.order_item_modificadores (
  order_item_id, modificador_id, nombre_modificador, cantidad, precio_unitario
)
SELECT
  (((i - 1) % 93) + 1)::bigint,
  CASE WHEN i <= 73 THEN NULL::bigint ELSE 3::bigint END,
  'Carne extra',
  1,
  20.00
FROM generate_series(1, 93) AS s(i);

-- --------------------------------------------------------------------------------------
-- 7. SOLICITUDES DE PEDIDO WEB (order_requests) Y TICKETS
-- --------------------------------------------------------------------------------------
INSERT INTO public.order_requests (
  id, cliente_id, estado, total, nota_general, tipo_servicio_id, numero_mesa,
  direccion_entrega, referencias, metodo_pago_id, latitude, longitude, accuracy
) OVERRIDING SYSTEM VALUE VALUES
  (1, 1, 'pending', 120.00, 'Sin picante por favor', 3, NULL, 'Calle Sintetica 123', 'Porton negro', 4, 17.0654000, -96.7236000, 12.50),
  (2, 2, 'accepted', 155.00, NULL, 1, 'Mesa 4', NULL, NULL, 5, NULL, NULL, NULL),
  (3, 3, 'rejected', 110.00, NULL, 2, NULL, NULL, NULL, 4, NULL, NULL, NULL);

SELECT setval(pg_get_serial_sequence('public.order_requests', 'id'), 10, true);

INSERT INTO public.order_request_items (
  id, request_id, producto_id, variante_id, nombre_producto, cantidad, precio_unitario, total, nota
) OVERRIDING SYSTEM VALUE VALUES
  (1, 1, 101, NULL, 'Hamburguesa Nórdica Clásica', 1, 120.00, 120.00, NULL),
  (2, 2, 102, NULL, 'Hamburguesa Vikinga Doble', 1, 155.00, 155.00, NULL);

SELECT setval(pg_get_serial_sequence('public.order_request_items', 'id'), 10, true);

INSERT INTO public.order_request_item_modificadores (
  request_item_id, modificador_id, nombre_modificador, cantidad, precio_unitario
) VALUES
  (1, 3, 'Carne extra', 1, 20.00);

INSERT INTO public.tickets (order_id, tipo, impreso)
SELECT i, CASE WHEN i % 2 = 0 THEN 'ticket_llevar' ELSE 'ticket_cocina' END, false
FROM generate_series(1, 20) AS s(i);

-- Si la migración M1b (20261125003656) ya fue aplicada durante supabase db reset (que corre
-- migraciones antes de seed.sql), aplicar la misma normalización sobre las 29 órdenes sembradas
-- para que el estado post-reset refleje todas las migraciones activas.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM supabase_migrations.schema_migrations
    WHERE version = '20261125003656'
  ) THEN
    UPDATE public.orders o
    SET
      nota_general = CASE
        WHEN o.nota_general IS NULL OR btrim(o.nota_general) = '' THEN
          btrim(o.motivo_cancelacion)
        WHEN btrim(o.nota_general) = btrim(o.motivo_cancelacion)
          OR position(btrim(o.motivo_cancelacion) IN o.nota_general) > 0 THEN
          o.nota_general
        ELSE
          btrim(o.nota_general) || ' | [Motivo cancelación previo]: ' || btrim(o.motivo_cancelacion)
      END,
      motivo_cancelacion = NULL
    WHERE o.motivo_cancelacion IS NOT NULL
      AND btrim(o.motivo_cancelacion) <> ''
      AND o.estado_pedido <> 'cancelado';
  END IF;
END $$;

-- Si la migración F3-M1 (20261208110000) ya fue aplicada durante supabase db reset,
-- asignar estaciones default a las categorías sembradas 4..10 (el backfill de productos
-- ocurre cuando F3-M1 se aplica antes o en el trigger de INSERT).
DO $$
DECLARE
  v_parrilla_id bigint;
  v_cocina_id bigint;
  v_barra_id bigint;
BEGIN
  IF to_regclass('public.estaciones_cocina') IS NOT NULL THEN
    SELECT id INTO v_parrilla_id FROM public.estaciones_cocina WHERE sucursal_id = 1 AND codigo = 'parrilla';
    SELECT id INTO v_cocina_id   FROM public.estaciones_cocina WHERE sucursal_id = 1 AND codigo = 'cocina';
    SELECT id INTO v_barra_id    FROM public.estaciones_cocina WHERE sucursal_id = 1 AND codigo = 'barra';

    UPDATE public.categorias
    SET estacion_cocina_default_id = v_parrilla_id
    WHERE id IN (4, 5, 6, 8)
      AND estacion_cocina_default_id IS NULL;

    UPDATE public.categorias
    SET estacion_cocina_default_id = v_cocina_id
    WHERE id IN (7, 10)
      AND estacion_cocina_default_id IS NULL;

    UPDATE public.categorias
    SET estacion_cocina_default_id = v_barra_id
    WHERE id = 9
      AND estacion_cocina_default_id IS NULL;
  END IF;

  -- Si F3-M2a (20261208113000) ya corrió durante db reset, normalizar ítems y tickets sintéticos sembrados
  IF EXISTS (
    SELECT 1
    FROM supabase_migrations.schema_migrations
    WHERE version = '20261208113000'
  ) AND to_regclass('public.estaciones_cocina') IS NOT NULL THEN
    UPDATE public.order_items oi
    SET estacion_cocina_id = COALESCE(p.estacion_cocina_id, cat.estacion_cocina_default_id, v_cocina_id)
    FROM public.productos p
    LEFT JOIN public.categorias cat ON cat.id = p.categoria_id
    WHERE oi.producto_id = p.id
      AND oi.estacion_cocina_id IS NULL;

    UPDATE public.order_items
    SET estacion_cocina_id = v_cocina_id
    WHERE estacion_cocina_id IS NULL
      AND v_cocina_id IS NOT NULL;

    UPDATE public.order_items oi
    SET estado_cocina = CASE
          WHEN COALESCE(oi.estado, 'activo') = 'cancelado' OR o.estado_pedido = 'cancelado' THEN 'cancelado'
          WHEN o.estado_pedido = 'entregado' THEN 'servido'
          WHEN o.estado_pedido IN ('pendiente', 'confirmado')
               AND COALESCE(o.fecha_creacion, now()) < now() - interval '12 hours' THEN 'servido'
          ELSE oi.estado_cocina
        END,
        servido_en = CASE
          WHEN o.estado_pedido = 'entregado' AND COALESCE(oi.estado, 'activo') <> 'cancelado'
            THEN COALESCE(oi.servido_en, o.fecha_cierre, o.fecha_creacion, now())
          WHEN o.estado_pedido IN ('pendiente', 'confirmado')
               AND COALESCE(oi.estado, 'activo') <> 'cancelado'
               AND COALESCE(o.fecha_creacion, now()) < now() - interval '12 hours'
            THEN COALESCE(oi.servido_en, now())
          ELSE oi.servido_en
        END,
        cancelado_en = CASE
          WHEN (COALESCE(oi.estado, 'activo') = 'cancelado' OR o.estado_pedido = 'cancelado')
            THEN COALESCE(oi.cancelado_en, o.cancelado_en, o.fecha_cierre, now())
          ELSE oi.cancelado_en
        END
    FROM public.orders o
    WHERE o.id = oi.order_id
      AND oi.estado_cocina = 'pendiente';

    UPDATE public.tickets t
    SET estado_impresion = CASE WHEN t.impreso = true THEN 'impreso' ELSE 'archivado_historico' END,
        impreso_en = CASE WHEN t.impreso = true THEN COALESCE(t.impreso_en, t.created_at, now()) ELSE t.impreso_en END
    WHERE t.estado_impresion = 'pendiente';
  END IF;
END $$;

COMMIT;
