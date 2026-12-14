-- ======================================================================================
-- MIGRACIÓN: 20261215093000_f5_m2_direcciones_cupones_lealtad_y_resenas.sql
-- DESCRIPCIÓN (Fase 5 — M2: Libreta de Direcciones, Cupones + Canjes, Programa de
--              Lealtad Append-Only + Recompensas y Reseñas Verificadas):
--   1. public.direcciones_cliente (con unicidad de dirección principal por cliente).
--   2. public.cupones y public.canjes_cupon + columnas en order_requests y descuentos_pedido.
--   3. public.programas_lealtad, public.recompensas_lealtad y
--      public.movimientos_puntos_lealtad (append-only mediante privado.bloquear_mutacion_append_only
--      e índice único anti doble ganancia por orden), sincronizado con clientes.puntos_disponibles.
--   4. public.calificaciones_pedido (1 reseña verificada por orden entregada/pagada).
--   5. Índices B-tree NO parciales en todas las FKs (Advisor 0001 = 0) y políticas RLS
--      por comando + InitPlan (Advisors 0003/0006/0008 = 0).
-- ROLLBACK: supabase/rollbacks/rollback_f5_m2_direcciones_cupones_lealtad_y_resenas.sql
-- ======================================================================================

BEGIN;

-- --------------------------------------------------------------------------------------
-- 1. LIBRETA DE DIRECCIONES DEL CLIENTE (public.direcciones_cliente)
-- --------------------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.direcciones_cliente (
  id bigserial PRIMARY KEY,
  cliente_id bigint NOT NULL REFERENCES public.clientes(id) ON DELETE CASCADE,
  etiqueta varchar(50) NOT NULL CHECK (pg_catalog.char_length(pg_catalog.btrim(etiqueta)) >= 2),
  direccion_texto text NOT NULL CHECK (pg_catalog.char_length(pg_catalog.btrim(direccion_texto)) >= 5),
  referencias text NULL,
  latitud numeric(10,7) NULL CHECK (latitud IS NULL OR (latitud >= -90 AND latitud <= 90)),
  longitud numeric(10,7) NULL CHECK (longitud IS NULL OR (longitud >= -180 AND longitud <= 180)),
  zona_entrega_id bigint NULL REFERENCES public.zonas_entrega(id) ON DELETE SET NULL,
  es_principal boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_direcciones_cliente_cliente_id
  ON public.direcciones_cliente (cliente_id, es_principal DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_direcciones_cliente_zona_entrega_id
  ON public.direcciones_cliente (zona_entrega_id);

CREATE UNIQUE INDEX IF NOT EXISTS uq_direcciones_cliente_una_principal
  ON public.direcciones_cliente (cliente_id)
  WHERE es_principal = true;

DROP TRIGGER IF EXISTS trg_updated_at_direcciones_cliente ON public.direcciones_cliente;
CREATE TRIGGER trg_updated_at_direcciones_cliente
  BEFORE UPDATE ON public.direcciones_cliente
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE OR REPLACE FUNCTION privado.garantizar_una_direccion_principal()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  IF NEW.es_principal IS TRUE THEN
    UPDATE public.direcciones_cliente
    SET es_principal = false
    WHERE cliente_id = NEW.cliente_id
      AND id IS DISTINCT FROM NEW.id
      AND es_principal = true;
  END IF;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION privado.garantizar_una_direccion_principal() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_direcciones_cliente_una_principal ON public.direcciones_cliente;
CREATE TRIGGER trg_direcciones_cliente_una_principal
  BEFORE INSERT OR UPDATE OF es_principal ON public.direcciones_cliente
  FOR EACH ROW
  WHEN (NEW.es_principal = true)
  EXECUTE FUNCTION privado.garantizar_una_direccion_principal();

REVOKE ALL ON TABLE public.direcciones_cliente FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.direcciones_cliente TO authenticated;
GRANT ALL ON TABLE public.direcciones_cliente TO service_role;

REVOKE ALL ON SEQUENCE public.direcciones_cliente_id_seq FROM PUBLIC, anon, authenticated;
GRANT USAGE, SELECT ON SEQUENCE public.direcciones_cliente_id_seq TO authenticated, service_role;

ALTER TABLE public.direcciones_cliente ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rbac_select_direcciones_cliente ON public.direcciones_cliente;
CREATE POLICY rbac_select_direcciones_cliente
  ON public.direcciones_cliente
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING (
    (SELECT privado.tiene_rol(ARRAY['admin'::text, 'gerente'::text, 'cajero'::text, 'mesero'::text]))
    OR cliente_id = (SELECT privado.cliente_id_actual())
  );

DROP POLICY IF EXISTS rbac_insert_direcciones_cliente ON public.direcciones_cliente;
CREATE POLICY rbac_insert_direcciones_cliente
  ON public.direcciones_cliente
  AS PERMISSIVE
  FOR INSERT
  TO authenticated
  WITH CHECK (
    (SELECT privado.tiene_rol(ARRAY['admin'::text, 'gerente'::text, 'cajero'::text, 'mesero'::text]))
    OR cliente_id = (SELECT privado.cliente_id_actual())
  );

DROP POLICY IF EXISTS rbac_update_direcciones_cliente ON public.direcciones_cliente;
CREATE POLICY rbac_update_direcciones_cliente
  ON public.direcciones_cliente
  AS PERMISSIVE
  FOR UPDATE
  TO authenticated
  USING (
    (SELECT privado.tiene_rol(ARRAY['admin'::text, 'gerente'::text, 'cajero'::text, 'mesero'::text]))
    OR cliente_id = (SELECT privado.cliente_id_actual())
  )
  WITH CHECK (
    (SELECT privado.tiene_rol(ARRAY['admin'::text, 'gerente'::text, 'cajero'::text, 'mesero'::text]))
    OR cliente_id = (SELECT privado.cliente_id_actual())
  );

DROP POLICY IF EXISTS rbac_delete_direcciones_cliente ON public.direcciones_cliente;
CREATE POLICY rbac_delete_direcciones_cliente
  ON public.direcciones_cliente
  AS PERMISSIVE
  FOR DELETE
  TO authenticated
  USING (
    (SELECT privado.tiene_rol(ARRAY['admin'::text, 'gerente'::text, 'cajero'::text, 'mesero'::text]))
    OR cliente_id = (SELECT privado.cliente_id_actual())
  );

-- --------------------------------------------------------------------------------------
-- 2. CUPONES Y CANJES ATÓMICOS (public.cupones y public.canjes_cupon)
-- --------------------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.cupones (
  id bigserial PRIMARY KEY,
  sucursal_id bigint NOT NULL DEFAULT 1 CHECK (sucursal_id >= 1),
  codigo varchar(40) NOT NULL CHECK (codigo = pg_catalog.upper(pg_catalog.btrim(codigo)) AND pg_catalog.char_length(codigo) >= 3),
  nombre varchar(100) NOT NULL CHECK (pg_catalog.char_length(pg_catalog.btrim(nombre)) >= 2),
  descripcion text NULL,
  tipo_descuento text NOT NULL CHECK (tipo_descuento IN ('porcentaje', 'monto_fijo', 'envio_gratis')),
  valor numeric(12,2) NOT NULL CHECK (
    CASE
      WHEN tipo_descuento = 'porcentaje' THEN (valor > 0 AND valor <= 100)
      WHEN tipo_descuento = 'monto_fijo' THEN valor > 0
      ELSE valor >= 0
    END
  ),
  descuento_maximo numeric(12,2) NULL CHECK (descuento_maximo IS NULL OR descuento_maximo > 0),
  monto_minimo_compra numeric(12,2) NOT NULL DEFAULT 0 CHECK (monto_minimo_compra >= 0),
  tipo_servicio_id bigint NULL REFERENCES public.tipos_servicio(id) ON DELETE SET NULL,
  usos_maximos_globales integer NULL CHECK (usos_maximos_globales IS NULL OR usos_maximos_globales >= 1),
  usos_maximos_por_cliente integer NOT NULL DEFAULT 1 CHECK (usos_maximos_por_cliente >= 1),
  solo_primera_compra boolean NOT NULL DEFAULT false,
  usos_actuales integer NOT NULL DEFAULT 0 CHECK (usos_actuales >= 0),
  valido_desde timestamptz NOT NULL DEFAULT now(),
  valido_hasta timestamptz NULL,
  activo boolean NOT NULL DEFAULT true,
  creado_por uuid NULL REFERENCES public.perfiles(usuario_id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_cupones_sucursal_codigo UNIQUE (sucursal_id, codigo),
  CONSTRAINT chk_cupones_vigencia CHECK (valido_hasta IS NULL OR valido_hasta > valido_desde)
);

CREATE INDEX IF NOT EXISTS idx_cupones_tipo_servicio_id
  ON public.cupones (tipo_servicio_id);

CREATE INDEX IF NOT EXISTS idx_cupones_creado_por
  ON public.cupones (creado_por);

CREATE INDEX IF NOT EXISTS idx_cupones_sucursal_activo_codigo
  ON public.cupones (sucursal_id, activo, codigo);

DROP TRIGGER IF EXISTS trg_updated_at_cupones ON public.cupones;
CREATE TRIGGER trg_updated_at_cupones
  BEFORE UPDATE ON public.cupones
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

REVOKE ALL ON TABLE public.cupones FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.cupones TO authenticated;
GRANT ALL ON TABLE public.cupones TO service_role;

REVOKE ALL ON SEQUENCE public.cupones_id_seq FROM PUBLIC, anon, authenticated;
GRANT ALL ON SEQUENCE public.cupones_id_seq TO service_role;

ALTER TABLE public.cupones ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rbac_select_cupones ON public.cupones;
CREATE POLICY rbac_select_cupones
  ON public.cupones
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING ((SELECT privado.tiene_rol(ARRAY['admin'::text, 'gerente'::text, 'cajero'::text, 'mesero'::text])));

DROP POLICY IF EXISTS rbac_insert_cupones ON public.cupones;
CREATE POLICY rbac_insert_cupones
  ON public.cupones
  AS PERMISSIVE
  FOR INSERT
  TO authenticated
  WITH CHECK (false);

DROP POLICY IF EXISTS rbac_update_cupones ON public.cupones;
CREATE POLICY rbac_update_cupones
  ON public.cupones
  AS PERMISSIVE
  FOR UPDATE
  TO authenticated
  USING (false)
  WITH CHECK (false);

DROP POLICY IF EXISTS rbac_delete_cupones ON public.cupones;
CREATE POLICY rbac_delete_cupones
  ON public.cupones
  AS PERMISSIVE
  FOR DELETE
  TO authenticated
  USING (false);

CREATE TABLE IF NOT EXISTS public.canjes_cupon (
  id bigserial PRIMARY KEY,
  sucursal_id bigint NOT NULL DEFAULT 1 CHECK (sucursal_id >= 1),
  cupon_id bigint NOT NULL REFERENCES public.cupones(id) ON DELETE RESTRICT,
  cliente_id bigint NULL REFERENCES public.clientes(id) ON DELETE SET NULL,
  order_id bigint NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  order_request_id bigint NULL REFERENCES public.order_requests(id) ON DELETE CASCADE,
  descuento_pedido_id bigint NULL REFERENCES public.descuentos_pedido(id) ON DELETE SET NULL,
  monto_descuento_aplicado numeric(12,2) NOT NULL DEFAULT 0 CHECK (monto_descuento_aplicado >= 0),
  estado text NOT NULL DEFAULT 'aplicado' CHECK (estado IN ('aplicado', 'anulado')),
  canjeado_por uuid NULL REFERENCES public.perfiles(usuario_id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_canjes_cupon_destino CHECK (order_id IS NOT NULL OR order_request_id IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS idx_canjes_cupon_cupon_id
  ON public.canjes_cupon (cupon_id);

CREATE INDEX IF NOT EXISTS idx_canjes_cupon_cliente_id
  ON public.canjes_cupon (cliente_id);

CREATE INDEX IF NOT EXISTS idx_canjes_cupon_order_id
  ON public.canjes_cupon (order_id);

CREATE INDEX IF NOT EXISTS idx_canjes_cupon_order_request_id
  ON public.canjes_cupon (order_request_id);

CREATE INDEX IF NOT EXISTS idx_canjes_cupon_descuento_pedido_id
  ON public.canjes_cupon (descuento_pedido_id);

CREATE INDEX IF NOT EXISTS idx_canjes_cupon_canjeado_por
  ON public.canjes_cupon (canjeado_por);

CREATE UNIQUE INDEX IF NOT EXISTS uq_canjes_cupon_order
  ON public.canjes_cupon (cupon_id, order_id)
  WHERE order_id IS NOT NULL AND estado = 'aplicado';

CREATE UNIQUE INDEX IF NOT EXISTS uq_canjes_cupon_request
  ON public.canjes_cupon (cupon_id, order_request_id)
  WHERE order_request_id IS NOT NULL AND estado = 'aplicado';

DROP TRIGGER IF EXISTS trg_updated_at_canjes_cupon ON public.canjes_cupon;
CREATE TRIGGER trg_updated_at_canjes_cupon
  BEFORE UPDATE ON public.canjes_cupon
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

REVOKE ALL ON TABLE public.canjes_cupon FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.canjes_cupon TO authenticated;
GRANT ALL ON TABLE public.canjes_cupon TO service_role;

REVOKE ALL ON SEQUENCE public.canjes_cupon_id_seq FROM PUBLIC, anon, authenticated;
GRANT ALL ON SEQUENCE public.canjes_cupon_id_seq TO service_role;

ALTER TABLE public.canjes_cupon ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rbac_select_canjes_cupon ON public.canjes_cupon;
CREATE POLICY rbac_select_canjes_cupon
  ON public.canjes_cupon
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING (
    (SELECT privado.tiene_rol(ARRAY['admin'::text, 'gerente'::text, 'cajero'::text, 'mesero'::text]))
    OR (
      cliente_id IS NOT NULL
      AND cliente_id = (SELECT privado.cliente_id_actual())
    )
  );

DROP POLICY IF EXISTS rbac_insert_canjes_cupon ON public.canjes_cupon;
CREATE POLICY rbac_insert_canjes_cupon
  ON public.canjes_cupon
  AS PERMISSIVE
  FOR INSERT
  TO authenticated
  WITH CHECK (false);

DROP POLICY IF EXISTS rbac_update_canjes_cupon ON public.canjes_cupon;
CREATE POLICY rbac_update_canjes_cupon
  ON public.canjes_cupon
  AS PERMISSIVE
  FOR UPDATE
  TO authenticated
  USING (false)
  WITH CHECK (false);

DROP POLICY IF EXISTS rbac_delete_canjes_cupon ON public.canjes_cupon;
CREATE POLICY rbac_delete_canjes_cupon
  ON public.canjes_cupon
  AS PERMISSIVE
  FOR DELETE
  TO authenticated
  USING (false);

ALTER TABLE public.order_requests
  ADD COLUMN IF NOT EXISTS cupon_id bigint NULL REFERENCES public.cupones(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS codigo_cupon varchar(40) NULL,
  ADD COLUMN IF NOT EXISTS descuento_estimado numeric(12,2) NOT NULL DEFAULT 0 CHECK (descuento_estimado >= 0);

CREATE INDEX IF NOT EXISTS idx_order_requests_cupon_id
  ON public.order_requests (cupon_id);

ALTER TABLE public.descuentos_pedido
  ADD COLUMN IF NOT EXISTS cupon_id bigint NULL REFERENCES public.cupones(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_descuentos_pedido_cupon_id
  ON public.descuentos_pedido (cupon_id);

-- --------------------------------------------------------------------------------------
-- 3. PROGRAMA DE LEALTAD, RECOMPENSAS Y KARDEX APPEND-ONLY DE PUNTOS
-- --------------------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.programas_lealtad (
  id bigserial PRIMARY KEY,
  sucursal_id bigint NOT NULL DEFAULT 1 CHECK (sucursal_id >= 1),
  nombre varchar(80) NOT NULL DEFAULT 'Club Nórdikos' CHECK (pg_catalog.char_length(pg_catalog.btrim(nombre)) >= 2),
  puntos_por_unidad_monetaria numeric(8,4) NOT NULL DEFAULT 0.1000 CHECK (puntos_por_unidad_monetaria >= 0),
  minimo_compra_para_acumular numeric(10,2) NOT NULL DEFAULT 50.00 CHECK (minimo_compra_para_acumular >= 0),
  valor_monetario_por_punto numeric(10,4) NOT NULL DEFAULT 1.0000 CHECK (valor_monetario_por_punto > 0),
  dias_expiracion integer NULL CHECK (dias_expiracion IS NULL OR dias_expiracion > 0),
  activo boolean NOT NULL DEFAULT true,
  updated_by uuid NULL REFERENCES public.perfiles(usuario_id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_programas_lealtad_sucursal UNIQUE (sucursal_id)
);

CREATE INDEX IF NOT EXISTS idx_programas_lealtad_updated_by
  ON public.programas_lealtad (updated_by);

DROP TRIGGER IF EXISTS trg_updated_at_programas_lealtad ON public.programas_lealtad;
CREATE TRIGGER trg_updated_at_programas_lealtad
  BEFORE UPDATE ON public.programas_lealtad
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

INSERT INTO public.programas_lealtad (
  sucursal_id, nombre, puntos_por_unidad_monetaria, minimo_compra_para_acumular, valor_monetario_por_punto, dias_expiracion, activo
)
VALUES (1, 'Club Nórdikos', 0.1000, 50.00, 1.0000, NULL, true)
ON CONFLICT (sucursal_id) DO NOTHING;

REVOKE ALL ON TABLE public.programas_lealtad FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.programas_lealtad TO anon, authenticated;
GRANT ALL ON TABLE public.programas_lealtad TO service_role;

REVOKE ALL ON SEQUENCE public.programas_lealtad_id_seq FROM PUBLIC, anon, authenticated;
GRANT ALL ON SEQUENCE public.programas_lealtad_id_seq TO service_role;

ALTER TABLE public.programas_lealtad ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rbac_select_programas_lealtad ON public.programas_lealtad;
CREATE POLICY rbac_select_programas_lealtad
  ON public.programas_lealtad
  AS PERMISSIVE
  FOR SELECT
  TO anon, authenticated
  USING (
    activo = true
    OR (SELECT privado.tiene_rol(ARRAY['admin'::text, 'gerente'::text, 'cajero'::text, 'mesero'::text]))
  );

DROP POLICY IF EXISTS rbac_insert_programas_lealtad ON public.programas_lealtad;
CREATE POLICY rbac_insert_programas_lealtad
  ON public.programas_lealtad
  AS PERMISSIVE
  FOR INSERT
  TO authenticated
  WITH CHECK (false);

DROP POLICY IF EXISTS rbac_update_programas_lealtad ON public.programas_lealtad;
CREATE POLICY rbac_update_programas_lealtad
  ON public.programas_lealtad
  AS PERMISSIVE
  FOR UPDATE
  TO authenticated
  USING (false)
  WITH CHECK (false);

DROP POLICY IF EXISTS rbac_delete_programas_lealtad ON public.programas_lealtad;
CREATE POLICY rbac_delete_programas_lealtad
  ON public.programas_lealtad
  AS PERMISSIVE
  FOR DELETE
  TO authenticated
  USING (false);

CREATE TABLE IF NOT EXISTS public.recompensas_lealtad (
  id bigserial PRIMARY KEY,
  sucursal_id bigint NOT NULL DEFAULT 1 CHECK (sucursal_id >= 1),
  nombre varchar(100) NOT NULL CHECK (pg_catalog.char_length(pg_catalog.btrim(nombre)) >= 2),
  descripcion text NULL,
  puntos_requeridos integer NOT NULL CHECK (puntos_requeridos > 0),
  tipo_beneficio text NOT NULL CHECK (tipo_beneficio IN ('descuento_fijo', 'porcentaje', 'envio_gratis')),
  valor_beneficio numeric(12,2) NOT NULL CHECK (
    CASE
      WHEN tipo_beneficio = 'porcentaje' THEN (valor_beneficio > 0 AND valor_beneficio <= 100)
      WHEN tipo_beneficio = 'descuento_fijo' THEN valor_beneficio > 0
      ELSE valor_beneficio >= 0
    END
  ),
  producto_id bigint NULL REFERENCES public.productos(id) ON DELETE SET NULL,
  stock_disponible integer NULL CHECK (stock_disponible IS NULL OR stock_disponible >= 0),
  orden integer NOT NULL DEFAULT 0,
  activo boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_recompensas_lealtad_sucursal_nombre UNIQUE (sucursal_id, nombre)
);

CREATE INDEX IF NOT EXISTS idx_recompensas_lealtad_producto_id
  ON public.recompensas_lealtad (producto_id);

CREATE INDEX IF NOT EXISTS idx_recompensas_lealtad_sucursal_activo_orden
  ON public.recompensas_lealtad (sucursal_id, activo, orden, id);

DROP TRIGGER IF EXISTS trg_updated_at_recompensas_lealtad ON public.recompensas_lealtad;
CREATE TRIGGER trg_updated_at_recompensas_lealtad
  BEFORE UPDATE ON public.recompensas_lealtad
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

INSERT INTO public.recompensas_lealtad (
  sucursal_id, nombre, descripcion, puntos_requeridos, tipo_beneficio, valor_beneficio, orden, activo
)
VALUES
  (1, '$50 de descuento', 'Cupón automático de $50 MXN en tu siguiente orden', 50, 'descuento_fijo', 50.00, 1, true),
  (1, 'Envío gratis', 'Cubre el costo estándar de envío a domicilio en tu zona', 30, 'envio_gratis', 0.00, 2, true)
ON CONFLICT (sucursal_id, nombre) DO NOTHING;

REVOKE ALL ON TABLE public.recompensas_lealtad FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.recompensas_lealtad TO anon, authenticated;
GRANT ALL ON TABLE public.recompensas_lealtad TO service_role;

REVOKE ALL ON SEQUENCE public.recompensas_lealtad_id_seq FROM PUBLIC, anon, authenticated;
GRANT ALL ON SEQUENCE public.recompensas_lealtad_id_seq TO service_role;

ALTER TABLE public.recompensas_lealtad ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rbac_select_recompensas_lealtad ON public.recompensas_lealtad;
CREATE POLICY rbac_select_recompensas_lealtad
  ON public.recompensas_lealtad
  AS PERMISSIVE
  FOR SELECT
  TO anon, authenticated
  USING (
    activo = true
    OR (SELECT privado.tiene_rol(ARRAY['admin'::text, 'gerente'::text, 'cajero'::text, 'mesero'::text]))
  );

DROP POLICY IF EXISTS rbac_insert_recompensas_lealtad ON public.recompensas_lealtad;
CREATE POLICY rbac_insert_recompensas_lealtad
  ON public.recompensas_lealtad
  AS PERMISSIVE
  FOR INSERT
  TO authenticated
  WITH CHECK (false);

DROP POLICY IF EXISTS rbac_update_recompensas_lealtad ON public.recompensas_lealtad;
CREATE POLICY rbac_update_recompensas_lealtad
  ON public.recompensas_lealtad
  AS PERMISSIVE
  FOR UPDATE
  TO authenticated
  USING (false)
  WITH CHECK (false);

DROP POLICY IF EXISTS rbac_delete_recompensas_lealtad ON public.recompensas_lealtad;
CREATE POLICY rbac_delete_recompensas_lealtad
  ON public.recompensas_lealtad
  AS PERMISSIVE
  FOR DELETE
  TO authenticated
  USING (false);

CREATE TABLE IF NOT EXISTS public.movimientos_puntos_lealtad (
  id bigserial PRIMARY KEY,
  sucursal_id bigint NOT NULL DEFAULT 1 CHECK (sucursal_id >= 1),
  cliente_id bigint NOT NULL REFERENCES public.clientes(id) ON DELETE RESTRICT,
  order_id bigint NULL REFERENCES public.orders(id) ON DELETE SET NULL,
  recompensa_id bigint NULL REFERENCES public.recompensas_lealtad(id) ON DELETE SET NULL,
  tipo text NOT NULL CHECK (tipo IN ('ganancia', 'canje', 'ajuste_manual', 'expiracion', 'reembolso')),
  puntos integer NOT NULL CHECK (puntos <> 0),
  saldo_resultante integer NOT NULL CHECK (saldo_resultante >= 0),
  descripcion text NOT NULL CHECK (pg_catalog.char_length(pg_catalog.btrim(descripcion)) >= 3),
  registrado_por uuid NULL REFERENCES public.perfiles(usuario_id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_movimientos_puntos_lealtad_cliente_fecha
  ON public.movimientos_puntos_lealtad (cliente_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_movimientos_puntos_lealtad_order_id
  ON public.movimientos_puntos_lealtad (order_id);

CREATE INDEX IF NOT EXISTS idx_movimientos_puntos_lealtad_recompensa_id
  ON public.movimientos_puntos_lealtad (recompensa_id);

CREATE INDEX IF NOT EXISTS idx_movimientos_puntos_lealtad_registrado_por
  ON public.movimientos_puntos_lealtad (registrado_por);

CREATE UNIQUE INDEX IF NOT EXISTS uq_mov_lealtad_ganancia_reembolso_order
  ON public.movimientos_puntos_lealtad (order_id, tipo)
  WHERE order_id IS NOT NULL AND tipo IN ('ganancia', 'reembolso');

DROP TRIGGER IF EXISTS trg_append_only_movimientos_puntos_lealtad ON public.movimientos_puntos_lealtad;
CREATE TRIGGER trg_append_only_movimientos_puntos_lealtad
  BEFORE UPDATE OR DELETE ON public.movimientos_puntos_lealtad
  FOR EACH ROW EXECUTE FUNCTION privado.bloquear_mutacion_append_only();

REVOKE ALL ON TABLE public.movimientos_puntos_lealtad FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.movimientos_puntos_lealtad TO authenticated;
GRANT ALL ON TABLE public.movimientos_puntos_lealtad TO service_role;

REVOKE ALL ON SEQUENCE public.movimientos_puntos_lealtad_id_seq FROM PUBLIC, anon, authenticated;
GRANT ALL ON SEQUENCE public.movimientos_puntos_lealtad_id_seq TO service_role;

ALTER TABLE public.movimientos_puntos_lealtad ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rbac_select_movimientos_puntos_lealtad ON public.movimientos_puntos_lealtad;
CREATE POLICY rbac_select_movimientos_puntos_lealtad
  ON public.movimientos_puntos_lealtad
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING (
    (SELECT privado.tiene_rol(ARRAY['admin'::text, 'gerente'::text, 'cajero'::text, 'mesero'::text]))
    OR cliente_id = (SELECT privado.cliente_id_actual())
  );

DROP POLICY IF EXISTS rbac_insert_movimientos_puntos_lealtad ON public.movimientos_puntos_lealtad;
CREATE POLICY rbac_insert_movimientos_puntos_lealtad
  ON public.movimientos_puntos_lealtad
  AS PERMISSIVE
  FOR INSERT
  TO authenticated
  WITH CHECK (false);

DROP POLICY IF EXISTS rbac_update_movimientos_puntos_lealtad ON public.movimientos_puntos_lealtad;
CREATE POLICY rbac_update_movimientos_puntos_lealtad
  ON public.movimientos_puntos_lealtad
  AS PERMISSIVE
  FOR UPDATE
  TO authenticated
  USING (false)
  WITH CHECK (false);

DROP POLICY IF EXISTS rbac_delete_movimientos_puntos_lealtad ON public.movimientos_puntos_lealtad;
CREATE POLICY rbac_delete_movimientos_puntos_lealtad
  ON public.movimientos_puntos_lealtad
  AS PERMISSIVE
  FOR DELETE
  TO authenticated
  USING (false);

-- --------------------------------------------------------------------------------------
-- 4. RESEÑAS VERIFICADAS DE PEDIDOS (public.calificaciones_pedido)
-- --------------------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.calificaciones_pedido (
  id bigserial PRIMARY KEY,
  sucursal_id bigint NOT NULL DEFAULT 1 CHECK (sucursal_id >= 1),
  order_id bigint NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  cliente_id bigint NOT NULL REFERENCES public.clientes(id) ON DELETE CASCADE,
  puntuacion_general smallint NOT NULL CHECK (puntuacion_general BETWEEN 1 AND 5),
  puntuacion_comida smallint NULL CHECK (puntuacion_comida IS NULL OR puntuacion_comida BETWEEN 1 AND 5),
  puntuacion_servicio smallint NULL CHECK (puntuacion_servicio IS NULL OR puntuacion_servicio BETWEEN 1 AND 5),
  puntuacion_entrega smallint NULL CHECK (puntuacion_entrega IS NULL OR puntuacion_entrega BETWEEN 1 AND 5),
  comentario text NULL,
  visible_publico boolean NOT NULL DEFAULT true,
  respuesta_gerencia text NULL,
  respondido_por uuid NULL REFERENCES public.perfiles(usuario_id) ON DELETE SET NULL,
  respondido_en timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_calificaciones_pedido_order UNIQUE (order_id)
);

CREATE INDEX IF NOT EXISTS idx_calificaciones_pedido_cliente_id
  ON public.calificaciones_pedido (cliente_id);

CREATE INDEX IF NOT EXISTS idx_calificaciones_pedido_respondido_por
  ON public.calificaciones_pedido (respondido_por);

CREATE INDEX IF NOT EXISTS idx_calificaciones_pedido_visible_fecha
  ON public.calificaciones_pedido (visible_publico, created_at DESC);

DROP TRIGGER IF EXISTS trg_updated_at_calificaciones_pedido ON public.calificaciones_pedido;
CREATE TRIGGER trg_updated_at_calificaciones_pedido
  BEFORE UPDATE ON public.calificaciones_pedido
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

REVOKE ALL ON TABLE public.calificaciones_pedido FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.calificaciones_pedido TO anon, authenticated;
GRANT ALL ON TABLE public.calificaciones_pedido TO service_role;

REVOKE ALL ON SEQUENCE public.calificaciones_pedido_id_seq FROM PUBLIC, anon, authenticated;
GRANT ALL ON SEQUENCE public.calificaciones_pedido_id_seq TO service_role;

ALTER TABLE public.calificaciones_pedido ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rbac_select_calificaciones_pedido ON public.calificaciones_pedido;
CREATE POLICY rbac_select_calificaciones_pedido
  ON public.calificaciones_pedido
  AS PERMISSIVE
  FOR SELECT
  TO anon, authenticated
  USING (
    visible_publico = true
    OR (SELECT privado.tiene_rol(ARRAY['admin'::text, 'gerente'::text, 'cajero'::text, 'mesero'::text]))
    OR cliente_id = (SELECT privado.cliente_id_actual())
  );

DROP POLICY IF EXISTS rbac_insert_calificaciones_pedido ON public.calificaciones_pedido;
CREATE POLICY rbac_insert_calificaciones_pedido
  ON public.calificaciones_pedido
  AS PERMISSIVE
  FOR INSERT
  TO authenticated
  WITH CHECK (false);

DROP POLICY IF EXISTS rbac_update_calificaciones_pedido ON public.calificaciones_pedido;
CREATE POLICY rbac_update_calificaciones_pedido
  ON public.calificaciones_pedido
  AS PERMISSIVE
  FOR UPDATE
  TO authenticated
  USING (false)
  WITH CHECK (false);

DROP POLICY IF EXISTS rbac_delete_calificaciones_pedido ON public.calificaciones_pedido;
CREATE POLICY rbac_delete_calificaciones_pedido
  ON public.calificaciones_pedido
  AS PERMISSIVE
  FOR DELETE
  TO authenticated
  USING (false);

COMMIT;
