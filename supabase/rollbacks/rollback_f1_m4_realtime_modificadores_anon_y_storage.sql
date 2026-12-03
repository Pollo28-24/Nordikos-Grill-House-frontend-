-- ======================================================================================
-- ROLLBACK: supabase/rollbacks/rollback_f1_m4_realtime_modificadores_anon_y_storage.sql
-- DESCRIPTION: Revierte la migración M4 (f1_m4_realtime_modificadores_anon_y_storage):
--              1. Remueve public.orders de la publicación supabase_realtime.
--              2. Elimina las 3 políticas SELECT TO anon en modificador_categorias,
--                 modificadores y producto_modificadores.
--              3. Elimina la política imagenes_update_authenticated en storage.objects.
-- ======================================================================================

BEGIN;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'orders'
  ) THEN
    ALTER PUBLICATION supabase_realtime DROP TABLE public.orders;
  END IF;
END $$;

DROP POLICY IF EXISTS anon_read_visible_modificador_categorias ON public.modificador_categorias;
DROP POLICY IF EXISTS anon_read_visible_modificadores ON public.modificadores;
DROP POLICY IF EXISTS anon_read_producto_modificadores ON public.producto_modificadores;

DROP POLICY IF EXISTS imagenes_update_authenticated ON storage.objects;

COMMIT;
