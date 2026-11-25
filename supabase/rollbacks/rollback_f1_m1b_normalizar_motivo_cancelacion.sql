-- ======================================================================================
-- ROLLBACK: supabase/rollbacks/rollback_f1_m1b_normalizar_motivo_cancelacion.sql
-- DESCRIPTION: Revierte la migración M1b (f1_m1b_normalizar_motivo_cancelacion) para las
--              29 órdenes documentadas en docs/db/f1_datos_afectados.md (Sección 3):
--              - Si nota_general contiene el separador ' | [Motivo cancelación previo]: ',
--                separa de vuelta nota_general y motivo_cancelacion.
--              - En las 17 órdenes donde tiene_nota_general_previa era false (IDs: 70, 82,
--                83, 121, 122, 125, 128, 144, 150, 151, 170, 172, 181, 538, 707, 708, 856
--                en producción; 11..29 en semilla local), mueve nota_general de regreso a
--                motivo_cancelacion y restaura nota_general = NULL.
--              - Para restauración bit a bit en producción también se cuenta con el volcado
--                backups/20261124_prod_full_data.sql.
-- ======================================================================================

BEGIN;

-- 1. Revertir filas donde se concatenó con el separador ' | [Motivo cancelación previo]: '
UPDATE public.orders
SET
  motivo_cancelacion = split_part(nota_general, ' | [Motivo cancelación previo]: ', 2),
  nota_general = split_part(nota_general, ' | [Motivo cancelación previo]: ', 1)
WHERE nota_general LIKE '% | [Motivo cancelación previo]: %'
  AND estado_pedido <> 'cancelado';

-- 2. Revertir filas donde nota_general previa era NULL (IDs productivos y de semilla local)
UPDATE public.orders
SET
  motivo_cancelacion = nota_general,
  nota_general = NULL
WHERE id IN (
  -- IDs en producción con tiene_nota_general_previa = false
  70, 82, 83, 121, 122, 125, 128, 144, 150, 151, 170, 172, 181, 538, 707, 708, 856,
  -- IDs en semilla sintética local con tiene_nota_general_previa = false
  11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29
)
  AND motivo_cancelacion IS NULL
  AND estado_pedido <> 'cancelado';

COMMIT;
