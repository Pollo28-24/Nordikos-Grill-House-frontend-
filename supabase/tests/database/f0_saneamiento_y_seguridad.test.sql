-- ======================================================================================
-- pgTAP TEST SUITE: Fase 0 — Saneamiento, Integridad, Seguridad Base y RPCs Atómicas
-- Archivo: supabase/tests/database/f0_saneamiento_y_seguridad.test.sql
-- Crecimiento incremental por migración (F0-M1 -> F0-M5).
-- ======================================================================================

BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET search_path TO public, extensions;

SELECT plan(5);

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

SELECT * FROM finish();
ROLLBACK;
