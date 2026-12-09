-- ======================================================================================
-- ROLLBACK: rollback_f2n_m3_vistas_y_consultas_financieras_seguras.sql
-- DESCRIPCIÓN: Revierte de forma idempotente 20261208100000_f2n_m3_...
-- ======================================================================================

BEGIN;

DROP FUNCTION IF EXISTS public.obtener_detalle_financiero_orden_v1(bigint);
DROP FUNCTION IF EXISTS public.obtener_resumen_ventas_v1(timestamptz, timestamptz);
DROP FUNCTION IF EXISTS public.obtener_arqueos_caja_v1(timestamptz, timestamptz, integer);
DROP FUNCTION IF EXISTS public.obtener_mi_turno_caja_actual_v1();

DROP VIEW IF EXISTS public.v_resumen_ventas_diarias;
DROP VIEW IF EXISTS public.v_mi_turno_caja_actual;

COMMIT;
