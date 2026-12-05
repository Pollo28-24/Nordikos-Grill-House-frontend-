-- ======================================================================================
-- ROLLBACK: supabase/rollbacks/rollback_f0_m3_seguridad_grants_append_only_y_storage.sql
-- DESCRIPTION: Revierte los endurecimientos aplicados en F0-M3.
-- ======================================================================================

BEGIN;

-- 1. Revertir límites del bucket 'imagenes'
UPDATE storage.buckets
SET file_size_limit = NULL,
    allowed_mime_types = NULL
WHERE id = 'imagenes';

-- 2. Eliminar triggers append-only y triggers extendidos de auditoría
DROP TRIGGER IF EXISTS trg_order_items_auditoria ON public.order_items;
DROP TRIGGER IF EXISTS trg_modificador_categorias_auditoria ON public.modificador_categorias;
DROP TRIGGER IF EXISTS trg_eventos_pedido_append_only ON public.eventos_pedido;
DROP TRIGGER IF EXISTS trg_registros_auditoria_append_only ON public.registros_auditoria;
DROP FUNCTION IF EXISTS privado.registrar_auditoria_order_items();
DROP FUNCTION IF EXISTS privado.bloquear_mutacion_append_only();

-- 3. Restaurar políticas anon sin subquery visible = true (estado previo F1-M4/F2-M3)
DROP POLICY IF EXISTS anon_read_producto_variantes ON public.producto_variantes;
CREATE POLICY anon_read_producto_variantes
  ON public.producto_variantes
  AS PERMISSIVE FOR SELECT TO anon
  USING (true);

DROP POLICY IF EXISTS anon_read_producto_fotos ON public.producto_fotos;
CREATE POLICY anon_read_producto_fotos
  ON public.producto_fotos
  AS PERMISSIVE FOR SELECT TO anon
  USING (true);

DROP POLICY IF EXISTS anon_read_producto_modificadores ON public.producto_modificadores;
CREATE POLICY anon_read_producto_modificadores
  ON public.producto_modificadores
  AS PERMISSIVE FOR SELECT TO anon
  USING (true);

-- 4. Restaurar permisos de order_daily_counter y funciones trigger
GRANT INSERT, UPDATE ON TABLE public.order_daily_counter TO authenticated;

CREATE POLICY rbac_insert_staff_order_daily_counter ON public.order_daily_counter
  FOR INSERT TO authenticated WITH CHECK (privado.es_staff_activo());
CREATE POLICY rbac_update_staff_order_daily_counter ON public.order_daily_counter
  FOR UPDATE TO authenticated USING (privado.es_staff_activo()) WITH CHECK (privado.es_staff_activo());
CREATE POLICY rbac_delete_manager_order_daily_counter ON public.order_daily_counter
  FOR DELETE TO authenticated USING (privado.tiene_rol(ARRAY['admin','gerente']));

GRANT EXECUTE ON FUNCTION public.get_next_order_number() TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_numero_orden_diario() TO authenticated;
GRANT EXECUTE ON FUNCTION public.confirmar_orden_al_agregar_item() TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_updated_at() TO authenticated;
GRANT EXECUTE ON FUNCTION public.generate_request_code() TO authenticated;

COMMIT;
