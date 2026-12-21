-- Migración: 20261220172000_f5_zonas_entrega_anon_rls.sql
-- Propósito: Permitir lectura pública (anon) de zonas_entrega activas sin evaluar privado.tiene_rol()
-- (que disparaba 401/42501 al visitante anónimo en /menu).

BEGIN;

DROP POLICY IF EXISTS rbac_select_zonas_entrega ON public.zonas_entrega;
DROP POLICY IF EXISTS anon_select_zonas_entrega ON public.zonas_entrega;

CREATE POLICY anon_select_zonas_entrega
  ON public.zonas_entrega
  FOR SELECT
  TO anon
  USING (activa = true);

CREATE POLICY rbac_select_zonas_entrega
  ON public.zonas_entrega
  FOR SELECT
  TO authenticated
  USING (
    activa = true
    OR (SELECT privado.tiene_rol(ARRAY['admin'::text, 'gerente'::text, 'cajero'::text, 'mesero'::text]))
  );

COMMIT;
