-- ======================================================================================
-- ROLLBACK: supabase/rollbacks/rollback_f1_m5_cierre_rls_y_privilegios.sql
-- DESCRIPTION: Revierte la migración M5 (20261125144926_f1_m5_cierre_rls_y_privilegios.sql):
--              1. Restaura los privilegios GRANT ALL previos de anon en public (tablas y secuencias).
--              2. Elimina las políticas nuevas creadas en M5.
--              3. Restaura las 5 políticas *_todo_public, las políticas anónimas directas de
--                 clientes y order_requests*, y las políticas previas de catálogo público.
-- ======================================================================================

BEGIN;

-- 1. Restaurar privilegios de anon en tablas y secuencias de public (estado pre-M5)
GRANT ALL ON ALL TABLES IN SCHEMA public TO anon;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO anon;

-- 2. Retirar políticas creadas en M5
DROP POLICY IF EXISTS authenticated_all_order_requests ON public.order_requests;
DROP POLICY IF EXISTS authenticated_all_order_request_items ON public.order_request_items;
DROP POLICY IF EXISTS authenticated_all_order_request_item_modificadores ON public.order_request_item_modificadores;
DROP POLICY IF EXISTS authenticated_all_order_daily_counter ON public.order_daily_counter;

DROP POLICY IF EXISTS anon_read_visible_categorias ON public.categorias;
DROP POLICY IF EXISTS anon_read_visible_productos ON public.productos;
DROP POLICY IF EXISTS anon_read_producto_variantes ON public.producto_variantes;
DROP POLICY IF EXISTS anon_read_producto_fotos ON public.producto_fotos;
DROP POLICY IF EXISTS anon_read_metodos_pago ON public.metodos_pago;

-- 3. Restaurar políticas de catálogo previas a M5
DROP POLICY IF EXISTS "Categorías visibles para todos" ON public.categorias;
CREATE POLICY "Categorías visibles para todos"
  ON public.categorias
  AS PERMISSIVE
  FOR SELECT
  TO public
  USING (true);

DROP POLICY IF EXISTS "Productos visibles para todos" ON public.productos;
CREATE POLICY "Productos visibles para todos"
  ON public.productos
  AS PERMISSIVE
  FOR SELECT
  TO public
  USING (true);

DROP POLICY IF EXISTS "Variantes visibles para todos" ON public.producto_variantes;
CREATE POLICY "Variantes visibles para todos"
  ON public.producto_variantes
  AS PERMISSIVE
  FOR SELECT
  TO public
  USING (true);

DROP POLICY IF EXISTS "Fotos visibles para todos" ON public.producto_fotos;
CREATE POLICY "Fotos visibles para todos"
  ON public.producto_fotos
  AS PERMISSIVE
  FOR SELECT
  TO public
  USING (true);

DROP POLICY IF EXISTS "Allow public read-only access to metodos_pago" ON public.metodos_pago;
CREATE POLICY "Allow public read-only access to metodos_pago"
  ON public.metodos_pago
  AS PERMISSIVE
  FOR SELECT
  TO anon, authenticated
  USING (true);

-- 4. Restaurar políticas *_todo_public y anónimas directas de clientes / order_requests*
DROP POLICY IF EXISTS "Permitir actualización anónima en clientes" ON public.clientes;
CREATE POLICY "Permitir actualización anónima en clientes"
  ON public.clientes
  AS PERMISSIVE
  FOR UPDATE
  TO anon
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS "Permitir inserción anónima en clientes" ON public.clientes;
CREATE POLICY "Permitir inserción anónima en clientes"
  ON public.clientes
  AS PERMISSIVE
  FOR INSERT
  TO anon
  WITH CHECK (true);

DROP POLICY IF EXISTS "Permitir selección anónima en clientes" ON public.clientes;
CREATE POLICY "Permitir selección anónima en clientes"
  ON public.clientes
  AS PERMISSIVE
  FOR SELECT
  TO anon
  USING (true);

DROP POLICY IF EXISTS clientes_todo_public ON public.clientes;
CREATE POLICY clientes_todo_public
  ON public.clientes
  AS PERMISSIVE
  FOR ALL
  TO public
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS "Permitir inserción anónima en order_requests" ON public.order_requests;
CREATE POLICY "Permitir inserción anónima en order_requests"
  ON public.order_requests
  AS PERMISSIVE
  FOR INSERT
  TO anon
  WITH CHECK (true);

DROP POLICY IF EXISTS order_requests_todo_public ON public.order_requests;
CREATE POLICY order_requests_todo_public
  ON public.order_requests
  AS PERMISSIVE
  FOR ALL
  TO public
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS "Permitir inserción anónima en order_request_items" ON public.order_request_items;
CREATE POLICY "Permitir inserción anónima en order_request_items"
  ON public.order_request_items
  AS PERMISSIVE
  FOR INSERT
  TO anon
  WITH CHECK (true);

DROP POLICY IF EXISTS order_request_items_todo_public ON public.order_request_items;
CREATE POLICY order_request_items_todo_public
  ON public.order_request_items
  AS PERMISSIVE
  FOR ALL
  TO public
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS "Permitir inserción anónima en order_request_item_modificadore" ON public.order_request_item_modificadores;
CREATE POLICY "Permitir inserción anónima en order_request_item_modificadore"
  ON public.order_request_item_modificadores
  AS PERMISSIVE
  FOR INSERT
  TO anon
  WITH CHECK (true);

DROP POLICY IF EXISTS order_request_item_modificadores_todo_public ON public.order_request_item_modificadores;
CREATE POLICY order_request_item_modificadores_todo_public
  ON public.order_request_item_modificadores
  AS PERMISSIVE
  FOR ALL
  TO public
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS tipos_servicio_todo_public ON public.tipos_servicio;
CREATE POLICY tipos_servicio_todo_public
  ON public.tipos_servicio
  AS PERMISSIVE
  FOR ALL
  TO public
  USING (true)
  WITH CHECK (true);

COMMIT;
