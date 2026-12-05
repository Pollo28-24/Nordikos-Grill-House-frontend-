-- ======================================================================================
-- ROLLBACK: supabase/rollbacks/rollback_f0_m3b_restringir_costo_sku_anon.sql
-- DESCRIPTION: Restaura SELECT a nivel tabla para anon en productos, variantes y modificadores.
-- ======================================================================================

BEGIN;

GRANT SELECT ON TABLE public.productos TO anon;
GRANT SELECT ON TABLE public.producto_variantes TO anon;
GRANT SELECT ON TABLE public.modificadores TO anon;

COMMIT;
