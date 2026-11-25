-- ======================================================================================
-- MIGRATION: 20261125060253_f1_m4_realtime_modificadores_anon_y_storage.sql
-- DESCRIPTION: Fase 1 - Tramo 1.A (M4): Realtime en orders, lectura anónima de
--              modificadores para el Menú Público (/menu) y política UPDATE en Storage
--              (QW-10 parcial; QW-05 parcial):
--              1. Agrega public.orders a la publicación supabase_realtime de forma
--                 idempotente para que /orders/by-service reciba eventos en tiempo real.
--              2. Crea políticas SELECT TO anon en public.modificador_categorias
--                 (visible = true), public.modificadores (visible = true) y
--                 public.producto_modificadores (true), sin solaparse con las políticas
--                 dev_all_* (que son TO authenticated), evitando nuevas alertas de
--                 multiple_permissive_policies (0006).
--              3. Crea la política imagenes_update_authenticated (FOR UPDATE TO
--                 authenticated) en storage.objects para el bucket 'imagenes'.
--              4. NOTA SOBRE LÍMITES DEL BUCKET 'imagenes': Al auditar storage.objects en
--                 producción se detectó 1 objeto fuera de la lista MIME ('image/jpeg',
--                 'image/png', 'image/webp'): 'productos/.emptyFolderPlaceholder' con
--                 mimetype = 'application/octet-stream' (size = 0 bytes). Siguiendo la
--                 regla estricta de M4, se reporta el hallazgo y NO se incluye el límite
--                 en storage.buckets en esta migración.
-- ROLLBACK: Ver script en supabase/rollbacks/rollback_f1_m4_realtime_modificadores_anon_y_storage.sql
-- ======================================================================================

BEGIN;

-- --------------------------------------------------------------------------------------
-- 1. AGREGAR public.orders A LA PUBLICACIÓN supabase_realtime (QW-10)
-- --------------------------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'orders'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.orders;
  END IF;
END $$;

-- --------------------------------------------------------------------------------------
-- 2. POLÍTICAS SELECT TO anon PARA MODIFICADORES DEL MENÚ PÚBLICO (QW-05 PARCIAL)
--    (Roles disjuntos respecto a dev_all_* TO authenticated -> 0 solapamientos 0006)
-- --------------------------------------------------------------------------------------
DROP POLICY IF EXISTS anon_read_visible_modificador_categorias ON public.modificador_categorias;
CREATE POLICY anon_read_visible_modificador_categorias
  ON public.modificador_categorias
  AS PERMISSIVE
  FOR SELECT
  TO anon
  USING (visible = true);

DROP POLICY IF EXISTS anon_read_visible_modificadores ON public.modificadores;
CREATE POLICY anon_read_visible_modificadores
  ON public.modificadores
  AS PERMISSIVE
  FOR SELECT
  TO anon
  USING (visible = true);

DROP POLICY IF EXISTS anon_read_producto_modificadores ON public.producto_modificadores;
CREATE POLICY anon_read_producto_modificadores
  ON public.producto_modificadores
  AS PERMISSIVE
  FOR SELECT
  TO anon
  USING (true);

-- --------------------------------------------------------------------------------------
-- 3. POLÍTICA UPDATE EN storage.objects PARA EL BUCKET 'imagenes' (QW-10 PARCIAL)
-- --------------------------------------------------------------------------------------
DROP POLICY IF EXISTS imagenes_update_authenticated ON storage.objects;
CREATE POLICY imagenes_update_authenticated
  ON storage.objects
  AS PERMISSIVE
  FOR UPDATE
  TO authenticated
  USING (bucket_id = 'imagenes'::text)
  WITH CHECK (bucket_id = 'imagenes'::text);

COMMIT;
