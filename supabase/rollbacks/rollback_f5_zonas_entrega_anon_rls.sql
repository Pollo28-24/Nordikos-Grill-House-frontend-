-- Rollback idempotente para 20261220172000_f5_zonas_entrega_anon_rls.sql
BEGIN;

DROP POLICY IF EXISTS anon_select_zonas_entrega ON public.zonas_entrega;
DROP POLICY IF EXISTS rbac_select_zonas_entrega ON public.zonas_entrega;

CREATE POLICY rbac_select_zonas_entrega
  ON public.zonas_entrega
  FOR SELECT
  TO anon, authenticated
  USING (
    activa = true
    OR (SELECT privado.tiene_rol(ARRAY['admin'::text, 'gerente'::text, 'cajero'::text, 'mesero'::text]))
  );

COMMIT;
