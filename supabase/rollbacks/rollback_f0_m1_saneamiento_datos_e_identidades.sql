-- ======================================================================================
-- ROLLBACK: supabase/rollbacks/rollback_f0_m1_saneamiento_datos_e_identidades.sql
-- DESCRIPTION: Revierte quirúrgicamente los ajustes de datos aplicados en F0-M1
--              sobre dbltmjhhukhjrhyvurlo usando los valores exactos capturados previo
--              a la ejecución (además del respaldo completo backups/20261204_pre_fase0_full_data.sql).
--              Nota: Los perfiles desechables desactivados en Paso 0 NO se reactivan aquí.
-- ======================================================================================

BEGIN;

-- 1. Revertir totales originales de órdenes #62 y #702
UPDATE public.orders SET total = 2623.00 WHERE id = 62 AND total = 3748.00;
UPDATE public.orders SET total = 280.00 WHERE id = 702 AND total = 140.00;

-- 2. Eliminar línea sintética de ajuste en orden #111
DELETE FROM public.order_items
WHERE order_id = 111
  AND nombre_producto = 'Ajuste histórico de migración (orden sin desglose)'
  AND nota = 'Reconciliación F0-M1';

-- 3. Revertir estado_pago a 'pagado' en las 7 órdenes canceladas
UPDATE public.orders
SET estado_pago = 'pagado'
WHERE id IN (65, 199, 209, 897, 967, 1210, 1259)
  AND estado_pedido = 'cancelado';

-- 4. Revertir metodo_pago_id y tipo_servicio_id a NULL en las 3 órdenes semilla (1, 2, 3)
UPDATE public.orders
SET metodo_pago_id = NULL,
    tipo_servicio_id = NULL
WHERE id IN (1, 2, 3)
  AND total = 0;

-- 5. Revertir las 31 solicitudes expiradas por F0-M1 a estado 'pending'
UPDATE public.order_requests
SET estado = 'pending',
    motivo_rechazo = NULL
WHERE id IN (29, 30, 31, 32, 33, 34, 39, 46, 48, 49, 50, 51, 52, 54, 55, 56, 58, 59, 63, 76, 80, 85, 86, 89, 90, 91, 92, 93, 94, 98, 101)
  AND estado = 'expired';

-- 6. Restaurar cliente duplicado id=30 y sus referencias exactas (order 849, request 68)
INSERT INTO public.clientes (id, nombre, telefono, email, direccion, created_at)
OVERRIDING SYSTEM VALUE
VALUES (30, 'uriel', '9516603891', 'maelu080@gmail.com', 'guadalupe victoria', '2026-10-06 00:31:55.273302')
ON CONFLICT (id) DO NOTHING;

UPDATE public.orders SET cliente_id = 30 WHERE id = 849 AND cliente_id = 1;
UPDATE public.order_requests SET cliente_id = 30 WHERE id = 68 AND cliente_id = 1;

COMMIT;
