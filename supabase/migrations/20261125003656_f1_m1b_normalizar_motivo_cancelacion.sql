-- ======================================================================================
-- MIGRATION: 20261125003656_f1_m1b_normalizar_motivo_cancelacion.sql
-- DESCRIPTION: Fase 1 - Tramo 1.A (M1b): Normalización sin pérdida de información de las
--              29 órdenes con motivo_cancelacion poblado pero estado_pedido <> 'cancelado'.
--              - Si nota_general está vacía/NULL, mueve motivo_cancelacion a nota_general.
--              - Si nota_general ya contiene exactamente el texto de motivo_cancelacion,
--                conserva nota_general sin duplicarlo.
--              - Si nota_general tiene otro texto distinto, concatena:
--                nota_general || ' | [Motivo cancelación previo]: ' || motivo_cancelacion.
--              - Limpia motivo_cancelacion = NULL en esas 29 filas (respetando intactas
--                las órdenes con estado_pedido = 'cancelado').
--              - IDs documentados en docs/db/f1_datos_afectados.md (Sección 3).
-- ROLLBACK: Ver script en supabase/rollbacks/rollback_f1_m1b_normalizar_motivo_cancelacion.sql
-- ======================================================================================

BEGIN;

DO $$
DECLARE
  v_total_orders int;
  v_inconsistent_updated int;
  v_remaining_inconsistent int;
BEGIN
  SELECT count(*) INTO v_total_orders FROM public.orders;

  UPDATE public.orders o
  SET
    nota_general = CASE
      WHEN o.nota_general IS NULL OR btrim(o.nota_general) = '' THEN
        btrim(o.motivo_cancelacion)
      WHEN btrim(o.nota_general) = btrim(o.motivo_cancelacion)
        OR position(btrim(o.motivo_cancelacion) IN o.nota_general) > 0 THEN
        o.nota_general
      ELSE
        btrim(o.nota_general) || ' | [Motivo cancelación previo]: ' || btrim(o.motivo_cancelacion)
    END,
    motivo_cancelacion = NULL
  WHERE o.motivo_cancelacion IS NOT NULL
    AND btrim(o.motivo_cancelacion) <> ''
    AND o.estado_pedido <> 'cancelado';

  GET DIAGNOSTICS v_inconsistent_updated = ROW_COUNT;

  -- En base poblada (producción o post-seed) deben ser exactamente 29; en shadow DB / db reset vacía (0 filas previas) es 0
  IF v_total_orders > 0 AND v_inconsistent_updated <> 29 THEN
    RAISE EXCEPTION 'M1b abortada: se esperaban exactamente 29 órdenes con motivo_cancelacion inconsistente, pero se actualizaron %.', v_inconsistent_updated;
  END IF;

  SELECT count(*) INTO v_remaining_inconsistent
  FROM public.orders
  WHERE motivo_cancelacion IS NOT NULL
    AND btrim(motivo_cancelacion) <> ''
    AND estado_pedido <> 'cancelado';

  IF v_remaining_inconsistent <> 0 THEN
    RAISE EXCEPTION 'M1b abortada: aún quedan % órdenes con motivo_cancelacion inconsistente.', v_remaining_inconsistent;
  END IF;
END $$;

COMMIT;
