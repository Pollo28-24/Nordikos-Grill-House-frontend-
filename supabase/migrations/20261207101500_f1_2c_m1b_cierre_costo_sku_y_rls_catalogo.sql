-- ======================================================================================
-- MIGRACIÓN: 20261207101500_f1_2c_m1b_cierre_costo_sku_y_rls_catalogo.sql
-- DESCRIPCIÓN (Fase 1 Etapa 2C — Sub-etapa 2C-1 Parte B, restrictiva + apertura cliente):
--   1. Revoca SELECT, INSERT y UPDATE a nivel tabla sobre public.productos,
--      public.producto_variantes y public.modificadores para el rol authenticated,
--      otorgando privilegios únicamente sobre las columnas públicas (excluyendo costo/sku).
--      Toda lectura/escritura de costo y sku queda canalizada vía RPCs SECURITY DEFINER
--      (F1-2C-M1a) exclusivas para admin/gerente.
--   2. Actualiza las políticas SELECT TO authenticated de las 7 tablas de catálogo
--      (categorias, productos, producto_variantes, producto_fotos, modificador_categorias,
--      modificadores, producto_modificadores) más metodos_pago y tipos_servicio para que
--      clientes autenticados / no-staff puedan consultar el menú público visible sin
--      perder la visibilidad completa del staff activo (mantiene InitPlan y 0006=0).
-- PRE-REQUISITO OBLIGATORIO DE DESPLIEGUE REMOTO:
--   Aplicar F1-2C-M1a y confirmar despliegue READY en Vercel (main) con ProductsApi,
--   ProductsService, ModifiersService y CategoriesApi adaptados ANTES de ejecutar
--   `supabase db push --remote` con esta migración.
-- ROLLBACK: supabase/rollbacks/rollback_f1_2c_m1b_cierre_costo_sku_y_rls_catalogo.sql
-- ======================================================================================

BEGIN;

-- --------------------------------------------------------------------------------------
-- 1. CIERRE COLUMN-LEVEL DE costo Y sku PARA ROLE authenticated
-- --------------------------------------------------------------------------------------

REVOKE SELECT, INSERT, UPDATE ON TABLE public.productos FROM authenticated;
GRANT SELECT (
  id, categoria_id, nombre, descripcion, precio, price_type,
  descuento, embalaje, disponible, visible, orden, created_at, updated_at
) ON TABLE public.productos TO authenticated;
GRANT INSERT (
  categoria_id, nombre, descripcion, precio, price_type,
  descuento, embalaje, disponible, visible, orden, created_at, updated_at
) ON TABLE public.productos TO authenticated;
GRANT UPDATE (
  categoria_id, nombre, descripcion, precio, price_type,
  descuento, embalaje, disponible, visible, orden, updated_at
) ON TABLE public.productos TO authenticated;

REVOKE SELECT, INSERT, UPDATE ON TABLE public.producto_variantes FROM authenticated;
GRANT SELECT (
  id, producto_id, nombre, precio, descuento, embalaje, disponible, created_at, updated_at
) ON TABLE public.producto_variantes TO authenticated;
GRANT INSERT (
  producto_id, nombre, precio, descuento, embalaje, disponible, created_at, updated_at
) ON TABLE public.producto_variantes TO authenticated;
GRANT UPDATE (
  producto_id, nombre, precio, descuento, embalaje, disponible, updated_at
) ON TABLE public.producto_variantes TO authenticated;

REVOKE SELECT, INSERT, UPDATE ON TABLE public.modificadores FROM authenticated;
GRANT SELECT (
  id, categoria_id, nombre, precio, descuento, visible, disponible, cantidad_maxima, created_at, updated_at
) ON TABLE public.modificadores TO authenticated;
GRANT INSERT (
  categoria_id, nombre, precio, descuento, visible, disponible, cantidad_maxima, created_at, updated_at
) ON TABLE public.modificadores TO authenticated;
GRANT UPDATE (
  categoria_id, nombre, precio, descuento, visible, disponible, cantidad_maxima, updated_at
) ON TABLE public.modificadores TO authenticated;

-- --------------------------------------------------------------------------------------
-- 2. POLÍTICAS SELECT DE CATÁLOGO PARA authenticated (Staff completo OR Menú público visible)
--    Mantiene exactamente 1 política permisiva por tabla/rol/cmd (advisor 0006 = 0)
--    y usa InitPlan (SELECT privado.es_staff_activo()).
-- --------------------------------------------------------------------------------------

-- 2.1 categorias
DROP POLICY IF EXISTS rbac_select_staff_categorias ON public.categorias;
DROP POLICY IF EXISTS rbac_select_catalogo_categorias ON public.categorias;
CREATE POLICY rbac_select_catalogo_categorias
  ON public.categorias
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING ((SELECT privado.es_staff_activo()) OR visible = true);

-- 2.2 productos
DROP POLICY IF EXISTS rbac_select_staff_productos ON public.productos;
DROP POLICY IF EXISTS rbac_select_catalogo_productos ON public.productos;
CREATE POLICY rbac_select_catalogo_productos
  ON public.productos
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING ((SELECT privado.es_staff_activo()) OR visible = true);

-- 2.3 producto_variantes (visibles vía producto padre visible)
DROP POLICY IF EXISTS rbac_select_staff_producto_variantes ON public.producto_variantes;
DROP POLICY IF EXISTS rbac_select_catalogo_producto_variantes ON public.producto_variantes;
CREATE POLICY rbac_select_catalogo_producto_variantes
  ON public.producto_variantes
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING (
    (SELECT privado.es_staff_activo())
    OR EXISTS (
      SELECT 1
      FROM public.productos p
      WHERE p.id = producto_variantes.producto_id
        AND p.visible = true
    )
  );

-- 2.4 producto_fotos (visibles vía producto padre visible)
DROP POLICY IF EXISTS rbac_select_staff_producto_fotos ON public.producto_fotos;
DROP POLICY IF EXISTS rbac_select_catalogo_producto_fotos ON public.producto_fotos;
CREATE POLICY rbac_select_catalogo_producto_fotos
  ON public.producto_fotos
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING (
    (SELECT privado.es_staff_activo())
    OR EXISTS (
      SELECT 1
      FROM public.productos p
      WHERE p.id = producto_fotos.producto_id
        AND p.visible = true
    )
  );

-- 2.5 modificador_categorias
DROP POLICY IF EXISTS rbac_select_staff_modificador_categorias ON public.modificador_categorias;
DROP POLICY IF EXISTS rbac_select_catalogo_modificador_categorias ON public.modificador_categorias;
CREATE POLICY rbac_select_catalogo_modificador_categorias
  ON public.modificador_categorias
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING ((SELECT privado.es_staff_activo()) OR visible = true);

-- 2.6 modificadores
DROP POLICY IF EXISTS rbac_select_staff_modificadores ON public.modificadores;
DROP POLICY IF EXISTS rbac_select_catalogo_modificadores ON public.modificadores;
CREATE POLICY rbac_select_catalogo_modificadores
  ON public.modificadores
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING ((SELECT privado.es_staff_activo()) OR visible = true);

-- 2.7 producto_modificadores (visibles vía producto padre visible)
DROP POLICY IF EXISTS rbac_select_staff_producto_modificadores ON public.producto_modificadores;
DROP POLICY IF EXISTS rbac_select_catalogo_producto_modificadores ON public.producto_modificadores;
CREATE POLICY rbac_select_catalogo_producto_modificadores
  ON public.producto_modificadores
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING (
    (SELECT privado.es_staff_activo())
    OR EXISTS (
      SELECT 1
      FROM public.productos p
      WHERE p.id = producto_modificadores.producto_id
        AND p.visible = true
    )
  );

-- 2.8 metodos_pago y tipos_servicio (requeridos por PublicCheckout cuando cliente está logueado)
DROP POLICY IF EXISTS rbac_select_staff_metodos_pago ON public.metodos_pago;
DROP POLICY IF EXISTS rbac_select_catalogo_metodos_pago ON public.metodos_pago;
CREATE POLICY rbac_select_catalogo_metodos_pago
  ON public.metodos_pago
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING (true);

DROP POLICY IF EXISTS rbac_select_staff_tipos_servicio ON public.tipos_servicio;
DROP POLICY IF EXISTS rbac_select_catalogo_tipos_servicio ON public.tipos_servicio;
CREATE POLICY rbac_select_catalogo_tipos_servicio
  ON public.tipos_servicio
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING (true);

COMMIT;
