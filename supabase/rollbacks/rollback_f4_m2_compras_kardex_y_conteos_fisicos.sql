-- ======================================================================================
-- ROLLBACK: supabase/rollbacks/rollback_f4_m2_compras_kardex_y_conteos_fisicos.sql
-- DESCRIPCIÓN: Revierte de forma 100% idempotente 20261214093000_f4_m2_...
-- ======================================================================================

BEGIN;

DROP TABLE IF EXISTS public.items_conteo_fisico;
DROP TABLE IF EXISTS public.conteos_fisicos;
DROP TABLE IF EXISTS public.movimientos_inventario;
DROP TABLE IF EXISTS public.items_compra_insumo;
DROP TABLE IF EXISTS public.compras_insumos;

COMMIT;
