-- ======================================================================================
-- ROLLBACK: supabase/rollbacks/rollback_f1_2c_m1b_cierre_costo_sku_y_rls_catalogo.sql
-- DESCRIPTION: Restaura privilegios de tabla SELECT/INSERT/UPDATE para authenticated
--              en productos, producto_variantes y modificadores, y restablece las
--              políticas SELECT rbac_select_staff_* previas en catálogo, metodos_pago
--              y tipos_servicio (100% idempotente).
-- ======================================================================================

BEGIN;

GRANT SELECT, INSERT, UPDATE ON TABLE
  public.productos,
  public.producto_variantes,
  public.modificadores
TO authenticated;

DO $$
DECLARE
  v_tbl text;
  v_tables text[] := ARRAY[
    'categorias',
    'productos',
    'producto_variantes',
    'producto_fotos',
    'modificador_categorias',
    'modificadores',
    'producto_modificadores',
    'metodos_pago',
    'tipos_servicio'
  ];
BEGIN
  FOREACH v_tbl IN ARRAY v_tables LOOP
    EXECUTE format('DROP POLICY IF EXISTS rbac_select_catalogo_%I ON public.%I;', v_tbl, v_tbl);
    EXECUTE format('DROP POLICY IF EXISTS rbac_select_staff_%I ON public.%I;', v_tbl, v_tbl);
    EXECUTE format(
      'CREATE POLICY rbac_select_staff_%I ON public.%I AS PERMISSIVE FOR SELECT TO authenticated USING ((SELECT privado.es_staff_activo()));',
      v_tbl, v_tbl
    );
  END LOOP;
END $$;

COMMIT;
