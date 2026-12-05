-- ======================================================================================
-- ROLLBACK: supabase/rollbacks/rollback_f0_m5_extensiones_indices_y_rls_initplan.sql
-- DESCRIPTION: Revierte los índices, job cron y optimización InitPlan de F0-M5.
-- ======================================================================================

BEGIN;

-- 1. Desprogramar job cron si existe
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.unschedule('expirar-solicitudes-web');
  END IF;
EXCEPTION WHEN OTHERS THEN
  NULL;
END $$;

-- 2. Eliminar índices creados en F0-M5 y restaurar idx_order_requests_estado_created
DROP INDEX IF EXISTS public.idx_productos_nombre_trgm;
DROP INDEX IF EXISTS public.idx_clientes_busqueda_trgm;
DROP INDEX IF EXISTS public.idx_clientes_nombre_asc;
DROP INDEX IF EXISTS public.idx_order_items_order_activos;
DROP INDEX IF EXISTS public.idx_categorias_catalogo_orden;
DROP INDEX IF EXISTS public.idx_productos_catalogo_orden;
DROP INDEX IF EXISTS public.idx_tickets_pendientes_impresion;
DROP INDEX IF EXISTS public.idx_order_requests_created_at_desc;
DROP INDEX IF EXISTS public.idx_order_requests_pendientes;
DROP INDEX IF EXISTS public.idx_orders_activos_operacion;
DROP INDEX IF EXISTS public.idx_orders_fecha_creacion_desc;

CREATE INDEX IF NOT EXISTS idx_order_requests_estado_created
  ON public.order_requests (estado, created_at DESC);

-- Nota: Las políticas RLS con (SELECT privado.*) son funcionalmente idénticas en seguridad
-- y no requieren revertirse salvo rollback completo de F2-M3; las extensiones pg_trgm/unaccent
-- pueden permanecer instaladas sin impacto.

COMMIT;
