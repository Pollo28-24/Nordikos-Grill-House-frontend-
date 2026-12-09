-- ======================================================================================
-- MIGRACIÓN: 20261208090000_f2n_m1_cajas_turnos_pagos_descuentos_y_pines.sql
-- DESCRIPCIÓN (Fase 2 — M1: Tablas Financieras, Pines Aislados, RLS y Blind Count):
--   1. Crea tablas financieras mono-sucursal compatibles con Etapa 2A diferida:
--      - public.cuentas_financieras + evolución de public.metodos_pago
--      - public.cajas (semilla CAJA-01)
--      - public.turnos_caja (reemplazo operativo de public.turnos)
--      - public.pagos_pedido (Split Bill, pagos mixtos y reembolsos)
--      - public.categorias_movimiento_caja + public.movimientos_caja
--      - public.descuentos_pedido
--      - privado.pines_supervisor (hash bcrypt aislado, nunca expuesto en public.perfiles)
--   2. Evoluciona public.orders de forma aditiva (subtotal, total_descuentos,
--      costo_envio, cargo_servicio, total_impuestos, total_pagado, turno_caja_id,
--      creado_por, cancelado_por, aprobado_cancelacion_por, cancelado_en,
--      estado_pago 'parcial') + backfill contable limpio.
--   3. Enriquecimiento de public.registros_auditoria (rol_actor, motivo).
--   4. Blind Count estricto por ACL de columna en turnos_caja + protección append-only
--      del libro mayor financiero + índices en 100% de FKs (0001=0, 0006=0, 0008=0).
-- ROLLBACK: supabase/rollbacks/rollback_f2n_m1_cajas_turnos_pagos_descuentos_y_pines.sql
-- ======================================================================================

BEGIN;

-- --------------------------------------------------------------------------------------
-- 1. CUENTAS FINANCIERAS Y EVOLUCIÓN DE public.metodos_pago
-- --------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.cuentas_financieras (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  sucursal_id bigint NOT NULL DEFAULT 1 CHECK (sucursal_id >= 1),
  nombre text NOT NULL CHECK (pg_catalog.char_length(pg_catalog.btrim(nombre)) >= 2),
  tipo_cuenta text NOT NULL CHECK (tipo_cuenta IN ('efectivo', 'terminal_pos', 'banco', 'billetera_digital')),
  moneda char(3) NOT NULL DEFAULT 'MXN',
  activo boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_cuentas_financieras_sucursal_nombre UNIQUE (sucursal_id, nombre)
);

DROP TRIGGER IF EXISTS trg_updated_at_cuentas_financieras ON public.cuentas_financieras;
CREATE TRIGGER trg_updated_at_cuentas_financieras
  BEFORE UPDATE ON public.cuentas_financieras
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

INSERT INTO public.cuentas_financieras (sucursal_id, nombre, tipo_cuenta)
VALUES
  (1, 'Efectivo Caja Principal', 'efectivo'),
  (1, 'Terminal Bancaria POS', 'terminal_pos'),
  (1, 'Cuenta Bancaria Transferencias', 'banco')
ON CONFLICT (sucursal_id, nombre) DO NOTHING;

ALTER TABLE public.metodos_pago
  ADD COLUMN IF NOT EXISTS sucursal_id bigint NOT NULL DEFAULT 1 CHECK (sucursal_id >= 1),
  ADD COLUMN IF NOT EXISTS cuenta_financiera_id bigint REFERENCES public.cuentas_financieras(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS disponible_pos boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS disponible_menu_web boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS activo boolean NOT NULL DEFAULT true;

CREATE INDEX IF NOT EXISTS idx_metodos_pago_cuenta_financiera
  ON public.metodos_pago (cuenta_financiera_id);

UPDATE public.metodos_pago mp
SET cuenta_financiera_id = cf.id
FROM public.cuentas_financieras cf
WHERE mp.cuenta_financiera_id IS NULL
  AND cf.sucursal_id = mp.sucursal_id
  AND (
    (pg_catalog.lower(mp.nombre) LIKE '%efectivo%' AND cf.tipo_cuenta = 'efectivo')
    OR (pg_catalog.lower(mp.nombre) LIKE '%tarjeta%' AND cf.tipo_cuenta = 'terminal_pos')
    OR (pg_catalog.lower(mp.nombre) LIKE '%transfer%' AND cf.tipo_cuenta = 'banco')
  );

ALTER TABLE public.cuentas_financieras ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.cuentas_financieras FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.cuentas_financieras TO authenticated;
GRANT ALL ON TABLE public.cuentas_financieras TO service_role;

DROP POLICY IF EXISTS rbac_select_cuentas_financieras ON public.cuentas_financieras;
CREATE POLICY rbac_select_cuentas_financieras
  ON public.cuentas_financieras
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING ((SELECT privado.tiene_rol(ARRAY['admin', 'gerente', 'cajero', 'mesero'])));

-- --------------------------------------------------------------------------------------
-- 2. CATÁLOGO DE CAJAS OPERATIVAS (CONFIGURABLES POR ADMIN/GERENTE)
-- --------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.cajas (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  sucursal_id bigint NOT NULL DEFAULT 1 CHECK (sucursal_id >= 1),
  nombre text NOT NULL CHECK (pg_catalog.char_length(pg_catalog.btrim(nombre)) >= 2),
  codigo text NOT NULL CHECK (pg_catalog.char_length(pg_catalog.btrim(codigo)) >= 2),
  activo boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_cajas_sucursal_codigo UNIQUE (sucursal_id, codigo)
);

DROP TRIGGER IF EXISTS trg_updated_at_cajas ON public.cajas;
CREATE TRIGGER trg_updated_at_cajas
  BEFORE UPDATE ON public.cajas
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

INSERT INTO public.cajas (sucursal_id, nombre, codigo)
VALUES (1, 'Caja Principal Salón', 'CAJA-01')
ON CONFLICT (sucursal_id, codigo) DO NOTHING;

ALTER TABLE public.cajas ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.cajas FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.cajas TO authenticated;
GRANT ALL ON TABLE public.cajas TO service_role;

DROP POLICY IF EXISTS rbac_select_cajas ON public.cajas;
CREATE POLICY rbac_select_cajas
  ON public.cajas
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING ((SELECT privado.tiene_rol(ARRAY['admin', 'gerente', 'cajero', 'mesero'])));

-- --------------------------------------------------------------------------------------
-- 3. PINES DE SUPERVISOR AISLADOS EN ESQUEMA privado (NUNCA EXPUESTOS EN public.perfiles)
-- --------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS privado.pines_supervisor (
  usuario_id uuid PRIMARY KEY REFERENCES public.perfiles(usuario_id) ON DELETE CASCADE,
  hash_pin text NOT NULL,
  intentos_fallidos integer NOT NULL DEFAULT 0 CHECK (intentos_fallidos >= 0),
  bloqueado_hasta timestamptz,
  updated_by uuid REFERENCES public.perfiles(usuario_id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_pines_supervisor_updated_by
  ON privado.pines_supervisor (updated_by);

DROP TRIGGER IF EXISTS trg_updated_at_pines_supervisor ON privado.pines_supervisor;
CREATE TRIGGER trg_updated_at_pines_supervisor
  BEFORE UPDATE ON privado.pines_supervisor
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE privado.pines_supervisor ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE privado.pines_supervisor FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE privado.pines_supervisor TO service_role;

DROP POLICY IF EXISTS pines_supervisor_deny_all ON privado.pines_supervisor;
CREATE POLICY pines_supervisor_deny_all
  ON privado.pines_supervisor
  AS PERMISSIVE
  FOR ALL
  TO authenticated
  USING (false)
  WITH CHECK (false);

-- --------------------------------------------------------------------------------------
-- 4. SESIONES REALES DE CAJA (public.turnos_caja) CON ARQUEO CIEGO ESTRICTO
-- --------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.turnos_caja (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  sucursal_id bigint NOT NULL DEFAULT 1 CHECK (sucursal_id >= 1),
  caja_id bigint NOT NULL REFERENCES public.cajas(id) ON DELETE RESTRICT,
  turno_catalogo_id bigint REFERENCES public.turnos(id) ON DELETE SET NULL,
  usuario_apertura_id uuid NOT NULL REFERENCES public.perfiles(usuario_id) ON DELETE RESTRICT,
  usuario_cierre_id uuid REFERENCES public.perfiles(usuario_id) ON DELETE SET NULL,
  abierto_en timestamptz NOT NULL DEFAULT now(),
  cerrado_en timestamptz,
  estado text NOT NULL DEFAULT 'abierto'
    CHECK (estado IN ('abierto', 'cerrado_ok', 'cerrado_sobrante', 'cerrado_faltante', 'anulado')),
  monto_apertura numeric(12,2) NOT NULL DEFAULT 0 CHECK (monto_apertura >= 0),
  total_ventas_efectivo numeric(12,2) NOT NULL DEFAULT 0 CHECK (total_ventas_efectivo >= 0),
  total_ventas_tarjeta numeric(12,2) NOT NULL DEFAULT 0 CHECK (total_ventas_tarjeta >= 0),
  total_ventas_transferencia numeric(12,2) NOT NULL DEFAULT 0 CHECK (total_ventas_transferencia >= 0),
  total_reembolsos_efectivo numeric(12,2) NOT NULL DEFAULT 0 CHECK (total_reembolsos_efectivo >= 0),
  total_ingresos_manuales numeric(12,2) NOT NULL DEFAULT 0 CHECK (total_ingresos_manuales >= 0),
  total_egresos_manuales numeric(12,2) NOT NULL DEFAULT 0 CHECK (total_egresos_manuales >= 0),
  total_propinas numeric(12,2) NOT NULL DEFAULT 0 CHECK (total_propinas >= 0),
  efectivo_esperado numeric(12,2) NOT NULL DEFAULT 0,
  efectivo_contado numeric(12,2) CHECK (efectivo_contado IS NULL OR efectivo_contado >= 0),
  tarjeta_contada numeric(12,2) CHECK (tarjeta_contada IS NULL OR tarjeta_contada >= 0),
  transferencia_contada numeric(12,2) CHECK (transferencia_contada IS NULL OR transferencia_contada >= 0),
  diferencia_efectivo numeric(12,2),
  desglose_denominaciones jsonb NOT NULL DEFAULT '{}'::jsonb,
  observaciones_cierre text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Candado ACID: solo 1 sesión abierta por caja física al mismo tiempo
CREATE UNIQUE INDEX IF NOT EXISTS uq_turnos_caja_uno_abierto_por_caja
  ON public.turnos_caja (caja_id)
  WHERE estado = 'abierto';

-- Índices de cobertura no-parciales sobre todas las FKs (0001=0) + consultas operativas
CREATE INDEX IF NOT EXISTS idx_turnos_caja_caja_id
  ON public.turnos_caja (caja_id);
CREATE INDEX IF NOT EXISTS idx_turnos_caja_turno_catalogo
  ON public.turnos_caja (turno_catalogo_id);
CREATE INDEX IF NOT EXISTS idx_turnos_caja_usuario_apertura
  ON public.turnos_caja (usuario_apertura_id);
CREATE INDEX IF NOT EXISTS idx_turnos_caja_usuario_cierre
  ON public.turnos_caja (usuario_cierre_id);
CREATE INDEX IF NOT EXISTS idx_turnos_caja_sucursal_estado_fecha
  ON public.turnos_caja (sucursal_id, estado, abierto_en DESC);

DROP TRIGGER IF EXISTS trg_updated_at_turnos_caja ON public.turnos_caja;
CREATE TRIGGER trg_updated_at_turnos_caja
  BEFORE UPDATE ON public.turnos_caja
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.turnos_caja ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.turnos_caja FROM PUBLIC, anon, authenticated;
-- Ceguera estricta: nunca exponer efectivo_esperado ni acumulados teóricos por PostgREST
GRANT SELECT (
  id, sucursal_id, caja_id, turno_catalogo_id,
  usuario_apertura_id, usuario_cierre_id,
  abierto_en, cerrado_en, estado, monto_apertura,
  created_at, updated_at
) ON TABLE public.turnos_caja TO authenticated;
GRANT ALL ON TABLE public.turnos_caja TO service_role;

DROP POLICY IF EXISTS rbac_select_turnos_caja ON public.turnos_caja;
CREATE POLICY rbac_select_turnos_caja
  ON public.turnos_caja
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING (
    (SELECT privado.tiene_rol(ARRAY['admin', 'gerente']))
    OR (
      (SELECT privado.tiene_rol(ARRAY['cajero', 'mesero']))
      AND usuario_apertura_id = (SELECT auth.uid())
    )
  );

-- --------------------------------------------------------------------------------------
-- 5. EVOLUCIÓN FINANCIERA DE public.orders (ADITIVA Y RETROCOMPATIBLE)
-- --------------------------------------------------------------------------------------
ALTER TABLE public.orders
  DROP CONSTRAINT IF EXISTS estado_pago_check,
  ADD CONSTRAINT estado_pago_check
    CHECK (estado_pago::text = ANY (ARRAY['pendiente', 'parcial', 'pagado', 'fallido', 'reembolsado']::text[])),
  ADD COLUMN IF NOT EXISTS sucursal_id bigint NOT NULL DEFAULT 1 CHECK (sucursal_id >= 1),
  ADD COLUMN IF NOT EXISTS turno_caja_id bigint REFERENCES public.turnos_caja(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS subtotal numeric(12,2) NOT NULL DEFAULT 0 CHECK (subtotal >= 0),
  ADD COLUMN IF NOT EXISTS total_descuentos numeric(12,2) NOT NULL DEFAULT 0 CHECK (total_descuentos >= 0),
  ADD COLUMN IF NOT EXISTS costo_envio numeric(12,2) NOT NULL DEFAULT 0 CHECK (costo_envio >= 0),
  ADD COLUMN IF NOT EXISTS cargo_servicio numeric(12,2) NOT NULL DEFAULT 0 CHECK (cargo_servicio >= 0),
  ADD COLUMN IF NOT EXISTS total_impuestos numeric(12,2) NOT NULL DEFAULT 0 CHECK (total_impuestos >= 0),
  ADD COLUMN IF NOT EXISTS total_pagado numeric(12,2) NOT NULL DEFAULT 0 CHECK (total_pagado >= 0),
  ADD COLUMN IF NOT EXISTS creado_por uuid REFERENCES public.perfiles(usuario_id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS cancelado_por uuid REFERENCES public.perfiles(usuario_id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS aprobado_cancelacion_por uuid REFERENCES public.perfiles(usuario_id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS cancelado_en timestamptz;

-- Backfill contable limpio (total_pagado excluye propina para comparar siempre contra neto_consumo)
UPDATE public.orders
SET subtotal = GREATEST(0, total - COALESCE(propina, 0)),
    total_pagado = CASE
      WHEN estado_pago = 'pagado' THEN GREATEST(0, total - COALESCE(propina, 0))
      ELSE 0
    END
WHERE subtotal = 0 AND total > 0;

CREATE INDEX IF NOT EXISTS idx_orders_turno_caja_id
  ON public.orders (turno_caja_id);
CREATE INDEX IF NOT EXISTS idx_orders_creado_por
  ON public.orders (creado_por);
CREATE INDEX IF NOT EXISTS idx_orders_cancelado_por
  ON public.orders (cancelado_por);
CREATE INDEX IF NOT EXISTS idx_orders_aprobado_cancelacion_por
  ON public.orders (aprobado_cancelacion_por);

-- --------------------------------------------------------------------------------------
-- 6. PAGOS DE PEDIDO (SPLIT BILL, PAGOS MIXTOS Y REEMBOLSOS)
-- --------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.pagos_pedido (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  sucursal_id bigint NOT NULL DEFAULT 1 CHECK (sucursal_id >= 1),
  order_id bigint NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  turno_caja_id bigint REFERENCES public.turnos_caja(id) ON DELETE SET NULL,
  metodo_pago_id bigint NOT NULL REFERENCES public.metodos_pago(id) ON DELETE RESTRICT,
  registrado_por uuid REFERENCES public.perfiles(usuario_id) ON DELETE SET NULL,
  anulado_por uuid REFERENCES public.perfiles(usuario_id) ON DELETE SET NULL,
  tipo_transaccion text NOT NULL DEFAULT 'cobro' CHECK (tipo_transaccion IN ('cobro', 'reembolso')),
  numero_comensal smallint CHECK (numero_comensal IS NULL OR numero_comensal >= 1),
  monto numeric(12,2) NOT NULL CHECK (monto > 0),
  propina numeric(12,2) NOT NULL DEFAULT 0 CHECK (propina >= 0),
  monto_recibido numeric(12,2) CHECK (monto_recibido IS NULL OR monto_recibido >= 0),
  cambio_entregado numeric(12,2) NOT NULL DEFAULT 0 CHECK (cambio_entregado >= 0),
  referencia_externa text,
  estado text NOT NULL DEFAULT 'aprobado' CHECK (estado IN ('aprobado', 'anulado')),
  motivo_anulacion text,
  created_at timestamptz NOT NULL DEFAULT now(),
  anulado_en timestamptz
);

CREATE INDEX IF NOT EXISTS idx_pagos_pedido_order_id
  ON public.pagos_pedido (order_id);
CREATE INDEX IF NOT EXISTS idx_pagos_pedido_turno_caja
  ON public.pagos_pedido (turno_caja_id);
CREATE INDEX IF NOT EXISTS idx_pagos_pedido_metodo
  ON public.pagos_pedido (metodo_pago_id);
CREATE INDEX IF NOT EXISTS idx_pagos_pedido_registrado_por
  ON public.pagos_pedido (registrado_por);
CREATE INDEX IF NOT EXISTS idx_pagos_pedido_anulado_por
  ON public.pagos_pedido (anulado_por);
CREATE INDEX IF NOT EXISTS idx_pagos_pedido_created_at
  ON public.pagos_pedido (created_at DESC);

ALTER TABLE public.pagos_pedido ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.pagos_pedido FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.pagos_pedido TO authenticated;
GRANT ALL ON TABLE public.pagos_pedido TO service_role;

DROP POLICY IF EXISTS rbac_select_pagos_pedido ON public.pagos_pedido;
CREATE POLICY rbac_select_pagos_pedido
  ON public.pagos_pedido
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING (
    (SELECT privado.tiene_rol(ARRAY['admin', 'gerente', 'cajero', 'mesero']))
    OR EXISTS (
      SELECT 1
      FROM public.orders o
      WHERE o.id = order_id
        AND o.cliente_id IS NOT NULL
        AND o.cliente_id = (SELECT privado.cliente_id_actual())
    )
  );

-- --------------------------------------------------------------------------------------
-- 7. MOVIMIENTOS MANUALES DE CAJA (FONDEO, GASTOS MENORES Y RETIROS)
-- --------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.categorias_movimiento_caja (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  sucursal_id bigint NOT NULL DEFAULT 1 CHECK (sucursal_id >= 1),
  nombre text NOT NULL CHECK (pg_catalog.char_length(pg_catalog.btrim(nombre)) >= 2),
  tipo text NOT NULL CHECK (tipo IN ('ingreso', 'egreso')),
  requiere_autorizacion_gerente boolean NOT NULL DEFAULT false,
  activo boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_categorias_mov_caja_sucursal_nombre UNIQUE (sucursal_id, nombre)
);

INSERT INTO public.categorias_movimiento_caja (sucursal_id, nombre, tipo, requiere_autorizacion_gerente)
VALUES
  (1, 'Fondo adicional de cambio', 'ingreso', false),
  (1, 'Insumo urgente (hielo, carbón, garrafón)', 'egreso', false),
  (1, 'Pago menor a proveedor en turno', 'egreso', true),
  (1, 'Retiro parcial de seguridad', 'egreso', true)
ON CONFLICT (sucursal_id, nombre) DO NOTHING;

ALTER TABLE public.categorias_movimiento_caja ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.categorias_movimiento_caja FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.categorias_movimiento_caja TO authenticated;
GRANT ALL ON TABLE public.categorias_movimiento_caja TO service_role;

DROP POLICY IF EXISTS rbac_select_categorias_movimiento_caja ON public.categorias_movimiento_caja;
CREATE POLICY rbac_select_categorias_movimiento_caja
  ON public.categorias_movimiento_caja
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING ((SELECT privado.tiene_rol(ARRAY['admin', 'gerente', 'cajero', 'mesero'])));

CREATE TABLE IF NOT EXISTS public.movimientos_caja (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  sucursal_id bigint NOT NULL DEFAULT 1 CHECK (sucursal_id >= 1),
  turno_caja_id bigint NOT NULL REFERENCES public.turnos_caja(id) ON DELETE RESTRICT,
  categoria_id bigint NOT NULL REFERENCES public.categorias_movimiento_caja(id) ON DELETE RESTRICT,
  tipo text NOT NULL CHECK (tipo IN ('ingreso', 'egreso')),
  monto numeric(12,2) NOT NULL CHECK (monto > 0),
  descripcion text NOT NULL CHECK (pg_catalog.char_length(pg_catalog.btrim(descripcion)) >= 3),
  registrado_por uuid NOT NULL REFERENCES public.perfiles(usuario_id) ON DELETE RESTRICT,
  autorizado_por uuid REFERENCES public.perfiles(usuario_id) ON DELETE SET NULL,
  estado text NOT NULL DEFAULT 'activo' CHECK (estado IN ('activo', 'anulado')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_movimientos_caja_turno
  ON public.movimientos_caja (turno_caja_id);
CREATE INDEX IF NOT EXISTS idx_movimientos_caja_categoria
  ON public.movimientos_caja (categoria_id);
CREATE INDEX IF NOT EXISTS idx_movimientos_caja_registrado_por
  ON public.movimientos_caja (registrado_por);
CREATE INDEX IF NOT EXISTS idx_movimientos_caja_autorizado_por
  ON public.movimientos_caja (autorizado_por);

ALTER TABLE public.movimientos_caja ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.movimientos_caja FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.movimientos_caja TO authenticated;
GRANT ALL ON TABLE public.movimientos_caja TO service_role;

DROP POLICY IF EXISTS rbac_select_movimientos_caja ON public.movimientos_caja;
CREATE POLICY rbac_select_movimientos_caja
  ON public.movimientos_caja
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING (
    (SELECT privado.tiene_rol(ARRAY['admin', 'gerente']))
    OR EXISTS (
      SELECT 1
      FROM public.turnos_caja tc
      WHERE tc.id = turno_caja_id
        AND tc.usuario_apertura_id = (SELECT auth.uid())
        AND (SELECT privado.tiene_rol(ARRAY['cajero', 'mesero']))
    )
  );

-- --------------------------------------------------------------------------------------
-- 8. DESCUENTOS FORMALES AUDITADOS (public.descuentos_pedido)
-- --------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.descuentos_pedido (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  sucursal_id bigint NOT NULL DEFAULT 1 CHECK (sucursal_id >= 1),
  order_id bigint NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  tipo text NOT NULL CHECK (tipo IN ('porcentaje', 'monto_fijo', 'cortesia', 'cupon')),
  etiqueta text NOT NULL CHECK (pg_catalog.char_length(pg_catalog.btrim(etiqueta)) >= 2),
  motivo text NOT NULL CHECK (pg_catalog.char_length(pg_catalog.btrim(motivo)) >= 3),
  porcentaje numeric(5,2) CHECK (porcentaje IS NULL OR (porcentaje > 0 AND porcentaje <= 100)),
  monto numeric(12,2) NOT NULL CHECK (monto >= 0),
  estado text NOT NULL DEFAULT 'activo' CHECK (estado IN ('activo', 'anulado')),
  aplicado_por uuid NOT NULL REFERENCES public.perfiles(usuario_id) ON DELETE RESTRICT,
  autorizado_por uuid REFERENCES public.perfiles(usuario_id) ON DELETE SET NULL,
  anulado_por uuid REFERENCES public.perfiles(usuario_id) ON DELETE SET NULL,
  anulado_en timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_descuentos_pedido_order_id
  ON public.descuentos_pedido (order_id);
CREATE INDEX IF NOT EXISTS idx_descuentos_pedido_aplicado_por
  ON public.descuentos_pedido (aplicado_por);
CREATE INDEX IF NOT EXISTS idx_descuentos_pedido_autorizado_por
  ON public.descuentos_pedido (autorizado_por);
CREATE INDEX IF NOT EXISTS idx_descuentos_pedido_anulado_por
  ON public.descuentos_pedido (anulado_por);

ALTER TABLE public.descuentos_pedido ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.descuentos_pedido FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.descuentos_pedido TO authenticated;
GRANT ALL ON TABLE public.descuentos_pedido TO service_role;

DROP POLICY IF EXISTS rbac_select_descuentos_pedido ON public.descuentos_pedido;
CREATE POLICY rbac_select_descuentos_pedido
  ON public.descuentos_pedido
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING (
    (SELECT privado.tiene_rol(ARRAY['admin', 'gerente', 'cajero', 'mesero']))
    OR EXISTS (
      SELECT 1
      FROM public.orders o
      WHERE o.id = order_id
        AND o.cliente_id IS NOT NULL
        AND o.cliente_id = (SELECT privado.cliente_id_actual())
    )
  );

-- --------------------------------------------------------------------------------------
-- 9. ENRIQUECIMIENTO DE AUDITORÍA Y BLINDAJE DEL LIBRO MAYOR FINANCIERO
-- --------------------------------------------------------------------------------------
ALTER TABLE public.registros_auditoria
  ADD COLUMN IF NOT EXISTS rol_actor text,
  ADD COLUMN IF NOT EXISTS motivo text;

CREATE OR REPLACE FUNCTION privado.proteger_libro_mayor_financiero()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  IF TG_OP = 'DELETE' THEN
    -- Permitir únicamente borrado en cascada cuando la orden padre dejó de existir
    IF TG_TABLE_NAME IN ('pagos_pedido', 'descuentos_pedido') THEN
      IF NOT EXISTS (SELECT 1 FROM public.orders o WHERE o.id = OLD.order_id) THEN
        RETURN OLD;
      END IF;
    END IF;

    RAISE EXCEPTION 'La tabla %.% es libro mayor protegido: DELETE prohibido.',
      TG_TABLE_SCHEMA, TG_TABLE_NAME
      USING ERRCODE = '42501';
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF pg_catalog.current_setting('app.allow_financial_mutation', true) = 'on' THEN
      RETURN NEW;
    END IF;

    RAISE EXCEPTION 'La tabla %.% solo puede actualizarse mediante RPCs financieras autorizadas.',
      TG_TABLE_SCHEMA, TG_TABLE_NAME
      USING ERRCODE = '42501';
  END IF;

  RETURN NULL;
END;
$function$;

REVOKE ALL ON FUNCTION privado.proteger_libro_mayor_financiero() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_turnos_caja_ledger_guard ON public.turnos_caja;
CREATE TRIGGER trg_turnos_caja_ledger_guard
  BEFORE UPDATE OR DELETE ON public.turnos_caja
  FOR EACH ROW
  EXECUTE FUNCTION privado.proteger_libro_mayor_financiero();

DROP TRIGGER IF EXISTS trg_pagos_pedido_ledger_guard ON public.pagos_pedido;
CREATE TRIGGER trg_pagos_pedido_ledger_guard
  BEFORE UPDATE OR DELETE ON public.pagos_pedido
  FOR EACH ROW
  EXECUTE FUNCTION privado.proteger_libro_mayor_financiero();

DROP TRIGGER IF EXISTS trg_movimientos_caja_ledger_guard ON public.movimientos_caja;
CREATE TRIGGER trg_movimientos_caja_ledger_guard
  BEFORE UPDATE OR DELETE ON public.movimientos_caja
  FOR EACH ROW
  EXECUTE FUNCTION privado.proteger_libro_mayor_financiero();

DROP TRIGGER IF EXISTS trg_descuentos_pedido_ledger_guard ON public.descuentos_pedido;
CREATE TRIGGER trg_descuentos_pedido_ledger_guard
  BEFORE UPDATE OR DELETE ON public.descuentos_pedido
  FOR EACH ROW
  EXECUTE FUNCTION privado.proteger_libro_mayor_financiero();

-- Sincronía ligera en INSERT sobre orders cuando seed/legacy omita subtotal o total_pagado
CREATE OR REPLACE FUNCTION privado.inicializar_campos_financieros_orden()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  IF COALESCE(NEW.subtotal, 0) = 0 AND COALESCE(NEW.total, 0) > 0 THEN
    NEW.subtotal := GREATEST(0, NEW.total - COALESCE(NEW.propina, 0));
  END IF;

  IF NEW.estado_pago = 'pagado' AND COALESCE(NEW.total_pagado, 0) = 0 AND COALESCE(NEW.total, 0) > 0 THEN
    NEW.total_pagado := GREATEST(0, NEW.total - COALESCE(NEW.propina, 0));
  END IF;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION privado.inicializar_campos_financieros_orden() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_orders_init_financial_fields ON public.orders;
CREATE TRIGGER trg_orders_init_financial_fields
  BEFORE INSERT ON public.orders
  FOR EACH ROW
  EXECUTE FUNCTION privado.inicializar_campos_financieros_orden();

COMMIT;
