-- ======================================================================================
-- MIGRATION: 20261125144926_f1_m5_cierre_rls_y_privilegios.sql
-- DESCRIPTION: Fase 1 - Tramo 1.C (M5): Cierre estricto de políticas RLS y privilegios
--              para rol anon una vez migrado el frontend a create_public_order_request_v1:
--              1. Elimina las 5 políticas *_todo_public (clientes, order_requests,
--                 order_request_items, order_request_item_modificadores y tipos_servicio).
--              2. Retira las políticas anónimas directas de clientes y order_requests* y
--                 crea políticas explícitas TO authenticated para order_requests*.
--              3. Agrega política TO authenticated en public.order_daily_counter
--                 (resuelve 0008_rls_enabled_no_policy).
--              4. Consolida las políticas públicas de catálogo separando roles TO anon vs
--                 TO authenticated (elimina las 20 alertas 0006_multiple_permissive_policies)
--                 y restringe anon en categorias/productos a visible = true.
--              5. Revoca DELETE, TRUNCATE, TRIGGER, REFERENCES, INSERT y UPDATE de anon en
--                 todo public, revoca SELECT directo de anon sobre clientes, order_requests*,
--                 orders*, tickets, turnos y order_daily_counter, y revoca secuencias de anon.
--                 Mantiene intacto EXECUTE sobre create_public_order_request_v1 (SECURITY DEFINER).
-- ROLLBACK: Ver supabase/rollbacks/rollback_f1_m5_cierre_rls_y_privilegios.sql
-- ======================================================================================

BEGIN;

-- --------------------------------------------------------------------------------------
-- 1. ELIMINAR LAS 5 POLÍTICAS *_todo_public
-- --------------------------------------------------------------------------------------
DROP POLICY IF EXISTS clientes_todo_public ON public.clientes;
DROP POLICY IF EXISTS order_requests_todo_public ON public.order_requests;
DROP POLICY IF EXISTS order_request_items_todo_public ON public.order_request_items;
DROP POLICY IF EXISTS order_request_item_modificadores_todo_public ON public.order_request_item_modificadores;
DROP POLICY IF EXISTS tipos_servicio_todo_public ON public.tipos_servicio;

-- --------------------------------------------------------------------------------------
-- 2. RETIRAR ACCESO DIRECTO anon A clientes Y order_requests* + ASEGURAR POS authenticated
-- --------------------------------------------------------------------------------------
DROP POLICY IF EXISTS "Permitir selección anónima en clientes" ON public.clientes;
DROP POLICY IF EXISTS "Permitir inserción anónima en clientes" ON public.clientes;
DROP POLICY IF EXISTS "Permitir actualización anónima en clientes" ON public.clientes;

DROP POLICY IF EXISTS "Permitir inserción anónima en order_requests" ON public.order_requests;
DROP POLICY IF EXISTS "Permitir inserción anónima en order_request_items" ON public.order_request_items;
DROP POLICY IF EXISTS "Permitir inserción anónima en order_request_item_modificadore" ON public.order_request_item_modificadores;

DROP POLICY IF EXISTS authenticated_all_order_requests ON public.order_requests;
CREATE POLICY authenticated_all_order_requests
  ON public.order_requests
  AS PERMISSIVE
  FOR ALL
  TO authenticated
  USING ((SELECT auth.uid()) IS NOT NULL)
  WITH CHECK ((SELECT auth.uid()) IS NOT NULL);

DROP POLICY IF EXISTS authenticated_all_order_request_items ON public.order_request_items;
CREATE POLICY authenticated_all_order_request_items
  ON public.order_request_items
  AS PERMISSIVE
  FOR ALL
  TO authenticated
  USING ((SELECT auth.uid()) IS NOT NULL)
  WITH CHECK ((SELECT auth.uid()) IS NOT NULL);

DROP POLICY IF EXISTS authenticated_all_order_request_item_modificadores ON public.order_request_item_modificadores;
CREATE POLICY authenticated_all_order_request_item_modificadores
  ON public.order_request_item_modificadores
  AS PERMISSIVE
  FOR ALL
  TO authenticated
  USING ((SELECT auth.uid()) IS NOT NULL)
  WITH CHECK ((SELECT auth.uid()) IS NOT NULL);

-- --------------------------------------------------------------------------------------
-- 3. POLÍTICA PARA public.order_daily_counter (RESUELVE 0008_rls_enabled_no_policy)
-- --------------------------------------------------------------------------------------
DROP POLICY IF EXISTS authenticated_all_order_daily_counter ON public.order_daily_counter;
CREATE POLICY authenticated_all_order_daily_counter
  ON public.order_daily_counter
  AS PERMISSIVE
  FOR ALL
  TO authenticated
  USING ((SELECT auth.uid()) IS NOT NULL)
  WITH CHECK ((SELECT auth.uid()) IS NOT NULL);

-- --------------------------------------------------------------------------------------
-- 4. CONSOLIDAR POLÍTICAS DE CATÁLOGO PARA ELIMINAR 0006_multiple_permissive_policies
--    (Roles estrictamente disjuntos: TO anon SELECT vs TO authenticated)
-- --------------------------------------------------------------------------------------
DROP POLICY IF EXISTS "Categorías visibles para todos" ON public.categorias;
DROP POLICY IF EXISTS anon_read_visible_categorias ON public.categorias;
CREATE POLICY anon_read_visible_categorias
  ON public.categorias
  AS PERMISSIVE
  FOR SELECT
  TO anon
  USING (visible = true);

DROP POLICY IF EXISTS "Productos visibles para todos" ON public.productos;
DROP POLICY IF EXISTS anon_read_visible_productos ON public.productos;
CREATE POLICY anon_read_visible_productos
  ON public.productos
  AS PERMISSIVE
  FOR SELECT
  TO anon
  USING (visible = true);

DROP POLICY IF EXISTS "Variantes visibles para todos" ON public.producto_variantes;
DROP POLICY IF EXISTS anon_read_producto_variantes ON public.producto_variantes;
CREATE POLICY anon_read_producto_variantes
  ON public.producto_variantes
  AS PERMISSIVE
  FOR SELECT
  TO anon
  USING (true);

DROP POLICY IF EXISTS "Fotos visibles para todos" ON public.producto_fotos;
DROP POLICY IF EXISTS anon_read_producto_fotos ON public.producto_fotos;
CREATE POLICY anon_read_producto_fotos
  ON public.producto_fotos
  AS PERMISSIVE
  FOR SELECT
  TO anon
  USING (true);

DROP POLICY IF EXISTS "Allow public read-only access to metodos_pago" ON public.metodos_pago;
DROP POLICY IF EXISTS anon_read_metodos_pago ON public.metodos_pago;
CREATE POLICY anon_read_metodos_pago
  ON public.metodos_pago
  AS PERMISSIVE
  FOR SELECT
  TO anon
  USING (true);

-- --------------------------------------------------------------------------------------
-- 5. REVOCACIÓN DE PRIVILEGIOS PELIGROSOS Y DE ACCESO DIRECTO PARA anon
-- --------------------------------------------------------------------------------------
REVOKE DELETE, TRUNCATE, TRIGGER, REFERENCES ON ALL TABLES IN SCHEMA public FROM anon;
REVOKE INSERT, UPDATE ON ALL TABLES IN SCHEMA public FROM anon;

REVOKE SELECT ON TABLE
  public.clientes,
  public.order_requests,
  public.order_request_items,
  public.order_request_item_modificadores,
  public.orders,
  public.order_items,
  public.order_item_modificadores,
  public.tickets,
  public.turnos,
  public.order_daily_counter
FROM anon;

REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon;

-- Asegurar SELECT únicamente sobre el catálogo público necesario para /menu
GRANT SELECT ON TABLE
  public.categorias,
  public.productos,
  public.producto_variantes,
  public.producto_fotos,
  public.modificador_categorias,
  public.modificadores,
  public.producto_modificadores,
  public.metodos_pago,
  public.tipos_servicio
TO anon;

-- Confirmar permiso EXECUTE en RPC público transaccional para anon y authenticated
GRANT EXECUTE ON FUNCTION public.create_public_order_request_v1(jsonb, bigint, text, text, text, text, bigint, jsonb, jsonb)
  TO anon, authenticated, service_role;

COMMIT;
