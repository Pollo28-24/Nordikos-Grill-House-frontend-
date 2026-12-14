-- ======================================================================================
-- ROLLBACK: rollback_f5_m2_direcciones_cupones_lealtad_y_resenas.sql
-- DESCRIPCIÓN: Revierte de forma idempotente 20261215093000_f5_m2_direcciones_cupones_lealtad_y_resenas.sql.
-- ======================================================================================

BEGIN;

DROP TABLE IF EXISTS public.calificaciones_pedido CASCADE;

DO $$
BEGIN
  IF to_regclass('public.movimientos_puntos_lealtad') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS trg_append_only_movimientos_puntos_lealtad ON public.movimientos_puntos_lealtad;
  END IF;
END $$;

DROP TABLE IF EXISTS public.movimientos_puntos_lealtad CASCADE;
DROP TABLE IF EXISTS public.recompensas_lealtad CASCADE;
DROP TABLE IF EXISTS public.programas_lealtad CASCADE;

DROP INDEX IF EXISTS public.idx_descuentos_pedido_cupon_id;
ALTER TABLE public.descuentos_pedido
  DROP COLUMN IF EXISTS cupon_id;

DROP INDEX IF EXISTS public.idx_order_requests_cupon_id;
ALTER TABLE public.order_requests
  DROP COLUMN IF EXISTS descuento_estimado,
  DROP COLUMN IF EXISTS codigo_cupon,
  DROP COLUMN IF EXISTS cupon_id;

DROP TABLE IF EXISTS public.canjes_cupon CASCADE;
DROP TABLE IF EXISTS public.cupones CASCADE;

DROP TABLE IF EXISTS public.direcciones_cliente CASCADE;
DROP FUNCTION IF EXISTS privado.garantizar_una_direccion_principal();

COMMIT;
