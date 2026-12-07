-- ======================================================================================
-- ROLLBACK: supabase/rollbacks/rollback_f1_2c_m1a_rpcs_catalogo_admin_costo_sku.sql
-- DESCRIPTION: Elimina de forma idempotente las 4 RPCs administrativas de catálogo (2C-1a).
-- ======================================================================================

BEGIN;

DROP FUNCTION IF EXISTS public.admin_obtener_costos_catalogo_v1();
DROP FUNCTION IF EXISTS public.admin_crear_producto_v1(jsonb, jsonb);
DROP FUNCTION IF EXISTS public.admin_actualizar_producto_v1(bigint, jsonb, jsonb);
DROP FUNCTION IF EXISTS public.admin_guardar_modificador_v1(bigint, jsonb);

COMMIT;
