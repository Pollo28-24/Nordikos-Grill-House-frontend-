-- ======================================================================================
-- ROLLBACK: supabase/rollbacks/rollback_f0_m4_rpcs_atomicas_modificadores_y_recalculo.sql
-- DESCRIPTION: Revierte los cambios de F0-M4 restaurando las firmas y triggers de F2-M3.
-- ======================================================================================

BEGIN;

DROP FUNCTION IF EXISTS privado.expirar_solicitudes_web_vencidas();
DROP FUNCTION IF EXISTS public.cancelar_item_orden_v1(bigint, bigint, text);
DROP FUNCTION IF EXISTS public.ajustar_cantidad_item_orden_v1(bigint, bigint, integer, text);
DROP FUNCTION IF EXISTS public.agregar_items_orden_v1(bigint, jsonb, text, numeric);
DROP FUNCTION IF EXISTS public.orders_create_v1(bigint, bigint, bigint, bigint, numeric, jsonb, text);
DROP FUNCTION IF EXISTS public.orders_create_v1(bigint, bigint, bigint, bigint, numeric, jsonb, text, text, text, text, text);

DROP TRIGGER IF EXISTS trg_recalcular_total_orden_items ON public.order_items;
DROP FUNCTION IF EXISTS public.recalcular_total_orden_desde_items();

DROP TRIGGER IF EXISTS trigger_confirmar_orden ON public.order_items;
CREATE TRIGGER trigger_confirmar_orden
  AFTER INSERT ON public.order_items
  FOR EACH ROW EXECUTE FUNCTION public.confirmar_orden_al_agregar_item();

DROP FUNCTION IF EXISTS privado.validar_modificadores_item(bigint, jsonb, boolean);

-- Nota: Si se requiere revertir completamente orders_create_v1, create_public_order_request_v1 y
-- accept_order_request a la versión anterior exacta, re-aplicar la sección correspondiente de
-- supabase/migrations/20261203112000_f2_m3_politicas_rbac_y_rpcs_staff.sql.

COMMIT;
