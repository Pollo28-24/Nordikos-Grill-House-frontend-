-- ======================================================================================
-- ROLLBACK: rollback_f2n_m1_cajas_turnos_pagos_descuentos_y_pines.sql
-- DESCRIPCIÓN: Revierte de forma idempotente 20261208090000_f2n_m1_...
-- ======================================================================================

BEGIN;

DROP TRIGGER IF EXISTS trg_orders_init_financial_fields ON public.orders;
DROP FUNCTION IF EXISTS privado.inicializar_campos_financieros_orden();

DO $$
BEGIN
  IF to_regclass('public.descuentos_pedido') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS trg_descuentos_pedido_ledger_guard ON public.descuentos_pedido;
  END IF;
  IF to_regclass('public.movimientos_caja') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS trg_movimientos_caja_ledger_guard ON public.movimientos_caja;
  END IF;
  IF to_regclass('public.pagos_pedido') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS trg_pagos_pedido_ledger_guard ON public.pagos_pedido;
  END IF;
  IF to_regclass('public.turnos_caja') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS trg_turnos_caja_ledger_guard ON public.turnos_caja;
  END IF;
END $$;
DROP FUNCTION IF EXISTS privado.proteger_libro_mayor_financiero();

ALTER TABLE public.registros_auditoria
  DROP COLUMN IF EXISTS motivo,
  DROP COLUMN IF EXISTS rol_actor;

DROP TABLE IF EXISTS public.descuentos_pedido;
DROP TABLE IF EXISTS public.movimientos_caja;
DROP TABLE IF EXISTS public.categorias_movimiento_caja;
DROP TABLE IF EXISTS public.pagos_pedido;

DROP INDEX IF EXISTS public.idx_orders_aprobado_cancelacion_por;
DROP INDEX IF EXISTS public.idx_orders_cancelado_por;
DROP INDEX IF EXISTS public.idx_orders_creado_por;
DROP INDEX IF EXISTS public.idx_orders_turno_caja_id;

UPDATE public.orders
SET estado_pago = 'pendiente'
WHERE estado_pago = 'parcial';

ALTER TABLE public.orders
  DROP COLUMN IF EXISTS cancelado_en,
  DROP COLUMN IF EXISTS aprobado_cancelacion_por,
  DROP COLUMN IF EXISTS cancelado_por,
  DROP COLUMN IF EXISTS creado_por,
  DROP COLUMN IF EXISTS total_pagado,
  DROP COLUMN IF EXISTS total_impuestos,
  DROP COLUMN IF EXISTS cargo_servicio,
  DROP COLUMN IF EXISTS costo_envio,
  DROP COLUMN IF EXISTS total_descuentos,
  DROP COLUMN IF EXISTS subtotal,
  DROP COLUMN IF EXISTS turno_caja_id,
  DROP COLUMN IF EXISTS sucursal_id,
  DROP CONSTRAINT IF EXISTS estado_pago_check,
  ADD CONSTRAINT estado_pago_check
    CHECK (estado_pago::text = ANY (ARRAY['pendiente', 'pagado', 'fallido', 'reembolsado']::text[]));

DROP TABLE IF EXISTS public.turnos_caja;
DROP TABLE IF EXISTS privado.pines_supervisor;
DROP TABLE IF EXISTS public.cajas;

DROP INDEX IF EXISTS public.idx_metodos_pago_cuenta_financiera;
ALTER TABLE public.metodos_pago
  DROP COLUMN IF EXISTS activo,
  DROP COLUMN IF EXISTS disponible_menu_web,
  DROP COLUMN IF EXISTS disponible_pos,
  DROP COLUMN IF EXISTS cuenta_financiera_id,
  DROP COLUMN IF EXISTS sucursal_id;

DROP TABLE IF EXISTS public.cuentas_financieras;

COMMIT;
