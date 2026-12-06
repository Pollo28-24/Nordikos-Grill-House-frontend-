-- ======================================================================================
-- ROLLBACK: supabase/rollbacks/rollback_f1n_sec02_rls_y_privilegios_ordenes.sql
-- DESCRIPTION: Revierte F1-M-B restaurando privilegios SELECT/INSERT/UPDATE/DELETE para
--              authenticated y las políticas rbac_*_staff_* previas (InitPlan F0-M5).
-- ======================================================================================

BEGIN;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  public.orders,
  public.order_items,
  public.order_item_modificadores,
  public.tickets,
  public.order_requests,
  public.order_request_items,
  public.order_request_item_modificadores
TO authenticated;

DO $$
DECLARE
  v_tbl text;
  v_pos_tables text[] := ARRAY[
    'orders',
    'order_items',
    'order_item_modificadores',
    'tickets',
    'clientes',
    'order_requests',
    'order_request_items',
    'order_request_item_modificadores'
  ];
BEGIN
  FOREACH v_tbl IN ARRAY v_pos_tables LOOP
    EXECUTE format('DROP POLICY IF EXISTS rbac_select_%I ON public.%I;', v_tbl, v_tbl);
    EXECUTE format('DROP POLICY IF EXISTS rbac_insert_%I ON public.%I;', v_tbl, v_tbl);
    EXECUTE format('DROP POLICY IF EXISTS rbac_update_%I ON public.%I;', v_tbl, v_tbl);
    EXECUTE format('DROP POLICY IF EXISTS rbac_delete_%I ON public.%I;', v_tbl, v_tbl);
    EXECUTE format('DROP POLICY IF EXISTS rbac_select_staff_%I ON public.%I;', v_tbl, v_tbl);
    EXECUTE format('DROP POLICY IF EXISTS rbac_insert_staff_%I ON public.%I;', v_tbl, v_tbl);
    EXECUTE format('DROP POLICY IF EXISTS rbac_update_staff_%I ON public.%I;', v_tbl, v_tbl);
    EXECUTE format('DROP POLICY IF EXISTS rbac_delete_manager_%I ON public.%I;', v_tbl, v_tbl);

    EXECUTE format(
      'CREATE POLICY rbac_select_staff_%I ON public.%I AS PERMISSIVE FOR SELECT TO authenticated USING ((SELECT privado.es_staff_activo()));',
      v_tbl, v_tbl
    );
    EXECUTE format(
      'CREATE POLICY rbac_insert_staff_%I ON public.%I AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK ((SELECT privado.es_staff_activo()));',
      v_tbl, v_tbl
    );
    EXECUTE format(
      'CREATE POLICY rbac_update_staff_%I ON public.%I AS PERMISSIVE FOR UPDATE TO authenticated USING ((SELECT privado.es_staff_activo())) WITH CHECK ((SELECT privado.es_staff_activo()));',
      v_tbl, v_tbl
    );
    EXECUTE format(
      'CREATE POLICY rbac_delete_manager_%I ON public.%I AS PERMISSIVE FOR DELETE TO authenticated USING ((SELECT privado.tiene_rol(ARRAY[''admin'',''gerente''])));',
      v_tbl, v_tbl
    );
  END LOOP;
END $$;

DROP POLICY IF EXISTS eventos_pedido_select_pos ON public.eventos_pedido;
DROP POLICY IF EXISTS eventos_pedido_select_staff ON public.eventos_pedido;
CREATE POLICY eventos_pedido_select_staff ON public.eventos_pedido
  AS PERMISSIVE FOR SELECT TO authenticated
  USING ((SELECT privado.es_staff_activo()));

COMMIT;
