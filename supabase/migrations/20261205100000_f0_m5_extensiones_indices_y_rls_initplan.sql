-- ======================================================================================
-- MIGRACIÓN: F0-M5 — Extensiones, Índices de Alto Impacto y Optimización InitPlan en RLS
-- DESCRIPCIÓN:
--   1. Habilita pg_trgm y unaccent en el esquema extensions (e instala/agenda pg_cron
--      para expirar solicitudes web si la extensión está disponible en el host).
--   2. Crea los índices respaldados por pg_stat_statements en orders, order_requests,
--      tickets, productos, categorias, order_items y clientes (incluyendo trigramas GIN).
--   3. Envuelve privado.es_staff_activo() y privado.tiene_rol(...) en subconsultas
--      escalares (SELECT privado.*) dentro de las políticas RLS para habilitar InitPlan
--      y evitar evaluación por fila.
-- ======================================================================================

BEGIN;

-- 1. Extensiones de búsqueda tolerante a acentos y errores
CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS unaccent WITH SCHEMA extensions;

-- 2. Índices de alto impacto justificados por pg_stat_statements
-- 2.1 Historial general de órdenes (resuelve escaneos de 300.49 ms -> Index Scan)
CREATE INDEX IF NOT EXISTS idx_orders_fecha_creacion_desc
  ON public.orders (fecha_creacion DESC);

-- 2.2 Tablero operativo de órdenes activas por servicio
CREATE INDEX IF NOT EXISTS idx_orders_activos_operacion
  ON public.orders (tipo_servicio_id, fecha_creacion DESC, id)
  WHERE estado_pedido IN ('pendiente', 'confirmado');

-- 2.3 Solicitudes web: reemplaza índice antiguo por índice parcial de pendientes + listado general
DROP INDEX IF EXISTS public.idx_order_requests_estado_created;
CREATE INDEX IF NOT EXISTS idx_order_requests_pendientes
  ON public.order_requests (created_at DESC)
  WHERE estado = 'pending';

CREATE INDEX IF NOT EXISTS idx_order_requests_created_at_desc
  ON public.order_requests (created_at DESC);

-- 2.4 Cola de impresión pendiente
CREATE INDEX IF NOT EXISTS idx_tickets_pendientes_impresion
  ON public.tickets (created_at ASC, id)
  WHERE impreso = false;

-- 2.5 Catálogo ordenado con cobertura de columnas de menú y POS
CREATE INDEX IF NOT EXISTS idx_productos_catalogo_orden
  ON public.productos (orden ASC, nombre ASC)
  INCLUDE (categoria_id, precio, descuento, price_type, disponible)
  WHERE visible = true;

CREATE INDEX IF NOT EXISTS idx_categorias_catalogo_orden
  ON public.categorias (orden ASC, nombre ASC)
  WHERE visible = true;

-- 2.6 Ítems activos por orden (para recálculo y detalle sin leer cancelados)
CREATE INDEX IF NOT EXISTS idx_order_items_order_activos
  ON public.order_items (order_id)
  INCLUDE (total, cantidad, precio_unitario)
  WHERE COALESCE(estado, 'activo') <> 'cancelado';

-- 2.7 Clientes ordenados y búsqueda trigrama en clientes y productos
CREATE INDEX IF NOT EXISTS idx_clientes_nombre_asc
  ON public.clientes (nombre ASC);

CREATE INDEX IF NOT EXISTS idx_clientes_busqueda_trgm
  ON public.clientes USING gin ((COALESCE(nombre, '') || ' ' || COALESCE(telefono, '')) extensions.gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_productos_nombre_trgm
  ON public.productos USING gin (nombre extensions.gin_trgm_ops);

-- 3. Optimización InitPlan en políticas RLS actuales sin doble envolvimiento
DO $$
DECLARE
  pol record;
  v_new_qual text;
  v_new_check text;
  v_sql text;
BEGIN
  FOR pol IN
    SELECT schemaname, tablename, policyname, qual, with_check
    FROM pg_policies
    WHERE schemaname IN ('public', 'storage')
      AND (
        COALESCE(qual, '') ~ '(?<!SELECT )privado\.(es_staff_activo|tiene_rol)\('
        OR COALESCE(with_check, '') ~ '(?<!SELECT )privado\.(es_staff_activo|tiene_rol)\('
      )
  LOOP
    v_new_qual := pol.qual;
    v_new_check := pol.with_check;

    IF v_new_qual IS NOT NULL THEN
      v_new_qual := regexp_replace(v_new_qual, '(?<!SELECT )privado\.es_staff_activo\(\)', '(SELECT privado.es_staff_activo())', 'g');
      v_new_qual := regexp_replace(v_new_qual, '(?<!SELECT )privado\.tiene_rol\(([^)]+)\)', '(SELECT privado.tiene_rol(\1))', 'g');
    END IF;

    IF v_new_check IS NOT NULL THEN
      v_new_check := regexp_replace(v_new_check, '(?<!SELECT )privado\.es_staff_activo\(\)', '(SELECT privado.es_staff_activo())', 'g');
      v_new_check := regexp_replace(v_new_check, '(?<!SELECT )privado\.tiene_rol\(([^)]+)\)', '(SELECT privado.tiene_rol(\1))', 'g');
    END IF;

    v_sql := format('ALTER POLICY %I ON %I.%I', pol.policyname, pol.schemaname, pol.tablename);
    IF v_new_qual IS NOT NULL THEN
      v_sql := v_sql || format(' USING (%s)', v_new_qual);
    END IF;
    IF v_new_check IS NOT NULL THEN
      v_sql := v_sql || format(' WITH CHECK (%s)', v_new_check);
    END IF;

    IF pol.schemaname = 'storage' THEN
      BEGIN
        EXECUTE v_sql;
      EXCEPTION WHEN insufficient_privilege THEN
        RAISE NOTICE 'Omitiendo ALTER POLICY en %.% por privilegios de propietario storage.', pol.schemaname, pol.policyname;
      END;
    ELSE
      EXECUTE v_sql;
    END IF;
  END LOOP;
END $$;

-- 4. Programación condicional de expiración automática si pg_cron está disponible/habilitable
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'pg_cron') THEN
    BEGIN
      CREATE EXTENSION IF NOT EXISTS pg_cron;
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END IF;

  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    IF NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'expirar-solicitudes-web') THEN
      PERFORM cron.schedule('expirar-solicitudes-web', '*/15 * * * *', 'SELECT privado.expirar_solicitudes_web_vencidas()');
    END IF;
  END IF;
EXCEPTION WHEN OTHERS THEN
  NULL;
END $$;

COMMIT;
