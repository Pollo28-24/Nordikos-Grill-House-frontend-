-- ======================================================================================
-- MIGRACIÓN: 20261208110000_f3_m1_salones_mesas_estaciones_y_esquema.sql
-- DESCRIPCIÓN (Fase 3 — M1: Salones, Mesas QR, Estaciones de Cocina, Visibilidad Dual
--              y Esquema de Cola KDS / Impresión):
--   1. Tablas operativas mono-sucursal compatibles (sucursal_id DEFAULT 1 sin FK a
--      public.sucursales ni dependencia de privado.tiene_permiso):
--      - public.configuracion_operativa (flags de pedidos web / QR sin PII)
--      - public.zonas
--      - public.estaciones_cocina
--      - public.mesas (token_qr opaco >= 128 bits, unida_a_mesa_id diferida)
--      - public.configuracion_impresion
--   2. Evolución aditiva en categorias, productos (visible_pos / visible_menu_web /
--      estacion_cocina_id / tiempo_preparacion_min + trigger compatibilidad visible),
--      orders, order_items, order_requests y tickets (cola de impresión + clave única
--      de idempotencia (order_id, ronda, estacion_cocina_id, tipo) NULLS NOT DISTINCT).
--   3. Índices B-tree NO parciales en todas las FKs nuevas (Advisor 0001 = 0).
--   4. Seeds idempotentes de estaciones (parrilla, cocina, barra), mapeo de categorías
--      (4..10) y zonas/mesas iniciales.
--   5. Grants explícitos por columna preservando bloqueo de costo/sku en productos y
--      ocultando token_qr en mesas de SELECT directo; políticas RLS por comando e InitPlan.
-- ROLLBACK: supabase/rollbacks/rollback_f3_m1_salones_mesas_estaciones_y_esquema.sql
-- ======================================================================================

BEGIN;

-- --------------------------------------------------------------------------------------
-- 1. TABLAS NUEVAS DE OPERACIÓN, SALONES, MESAS QR, ESTACIONES E IMPRESIÓN
-- --------------------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.configuracion_operativa (
  sucursal_id bigint PRIMARY KEY DEFAULT 1 CHECK (sucursal_id >= 1),
  pedidos_web_activos boolean NOT NULL DEFAULT true,
  pedidos_qr_activos boolean NOT NULL DEFAULT true,
  mensaje_cierre_qr text NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NULL REFERENCES public.perfiles(usuario_id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_configuracion_operativa_updated_by
  ON public.configuracion_operativa (updated_by);

DROP TRIGGER IF EXISTS trg_updated_at_configuracion_operativa ON public.configuracion_operativa;
CREATE TRIGGER trg_updated_at_configuracion_operativa
  BEFORE UPDATE ON public.configuracion_operativa
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

INSERT INTO public.configuracion_operativa (
  sucursal_id, pedidos_web_activos, pedidos_qr_activos, mensaje_cierre_qr
)
VALUES (1, true, true, NULL)
ON CONFLICT (sucursal_id) DO NOTHING;

-- --------------------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.zonas (
  id bigserial PRIMARY KEY,
  sucursal_id bigint NOT NULL DEFAULT 1 CHECK (sucursal_id >= 1),
  nombre varchar(80) NOT NULL,
  descripcion text NULL,
  orden_visual integer NOT NULL DEFAULT 0,
  activa boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_zonas_sucursal_nombre UNIQUE (sucursal_id, nombre)
);

CREATE INDEX IF NOT EXISTS idx_zonas_sucursal_activa_orden
  ON public.zonas (sucursal_id, activa, orden_visual, id);

DROP TRIGGER IF EXISTS trg_updated_at_zonas ON public.zonas;
CREATE TRIGGER trg_updated_at_zonas
  BEFORE UPDATE ON public.zonas
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- --------------------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.estaciones_cocina (
  id bigserial PRIMARY KEY,
  sucursal_id bigint NOT NULL DEFAULT 1 CHECK (sucursal_id >= 1),
  codigo varchar(30) NOT NULL CHECK (codigo ~ '^[a-z0-9_]{2,30}$'),
  nombre varchar(80) NOT NULL,
  color_hex varchar(7) NOT NULL DEFAULT '#EA580C' CHECK (color_hex ~ '^#[0-9A-Fa-f]{6}$'),
  imprime_comanda boolean NOT NULL DEFAULT true,
  orden_visual integer NOT NULL DEFAULT 0,
  activa boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_estaciones_cocina_sucursal_codigo UNIQUE (sucursal_id, codigo)
);

CREATE INDEX IF NOT EXISTS idx_estaciones_cocina_sucursal_activa_orden
  ON public.estaciones_cocina (sucursal_id, activa, orden_visual, id);

DROP TRIGGER IF EXISTS trg_updated_at_estaciones_cocina ON public.estaciones_cocina;
CREATE TRIGGER trg_updated_at_estaciones_cocina
  BEFORE UPDATE ON public.estaciones_cocina
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- --------------------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.mesas (
  id bigserial PRIMARY KEY,
  sucursal_id bigint NOT NULL DEFAULT 1 CHECK (sucursal_id >= 1),
  zona_id bigint NOT NULL REFERENCES public.zonas(id) ON DELETE RESTRICT,
  numero varchar(20) NOT NULL,
  nombre varchar(60) NULL,
  capacidad smallint NOT NULL DEFAULT 4 CHECK (capacidad >= 1 AND capacidad <= 40),
  estado text NOT NULL DEFAULT 'disponible'
    CHECK (estado IN ('disponible', 'ocupada', 'reservada', 'limpieza', 'fuera_servicio')),
  token_qr text NOT NULL DEFAULT pg_catalog.encode(extensions.gen_random_bytes(16), 'hex')
    CHECK (pg_catalog.char_length(token_qr) >= 32),
  qr_generado_en timestamptz NOT NULL DEFAULT now(),
  unida_a_mesa_id bigint NULL REFERENCES public.mesas(id) ON DELETE SET NULL,
  orden_actual_id bigint NULL REFERENCES public.orders(id) ON DELETE SET NULL,
  activa boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_mesas_token_qr UNIQUE (token_qr),
  CONSTRAINT uq_mesas_sucursal_numero UNIQUE (sucursal_id, numero),
  CONSTRAINT chk_mesas_no_self_merge CHECK (unida_a_mesa_id IS NULL OR unida_a_mesa_id <> id)
);

-- Índices NO parciales obligatorios para todas las FKs (Advisor 0001 = 0)
CREATE INDEX IF NOT EXISTS idx_mesas_zona_id
  ON public.mesas (zona_id);
CREATE INDEX IF NOT EXISTS idx_mesas_orden_actual_id
  ON public.mesas (orden_actual_id);
CREATE INDEX IF NOT EXISTS idx_mesas_unida_a_mesa_id
  ON public.mesas (unida_a_mesa_id);
CREATE INDEX IF NOT EXISTS idx_mesas_sucursal_activa_estado
  ON public.mesas (sucursal_id, activa, estado);

DROP TRIGGER IF EXISTS trg_updated_at_mesas ON public.mesas;
CREATE TRIGGER trg_updated_at_mesas
  BEFORE UPDATE ON public.mesas
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- --------------------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.configuracion_impresion (
  id bigserial PRIMARY KEY,
  sucursal_id bigint NOT NULL DEFAULT 1 CHECK (sucursal_id >= 1),
  nombre_dispositivo varchar(80) NOT NULL,
  transporte text NOT NULL CHECK (transporte IN ('bluetooth', 'rawbt', 'web', 'desktop')),
  estacion_cocina_id bigint NULL REFERENCES public.estaciones_cocina(id) ON DELETE SET NULL,
  tipos_ticket text[] NOT NULL DEFAULT ARRAY['ticket_cocina']::text[]
    CHECK (
      tipos_ticket <@ ARRAY['ticket_cocina', 'ticket_llevar', 'cuenta']::text[]
      AND pg_catalog.cardinality(tipos_ticket) >= 1
    ),
  ancho_papel_mm smallint NOT NULL DEFAULT 58 CHECK (ancho_papel_mm IN (58, 80)),
  auto_imprimir boolean NOT NULL DEFAULT false,
  copias smallint NOT NULL DEFAULT 1 CHECK (copias >= 1 AND copias <= 5),
  activo boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_configuracion_impresion_estacion_cocina_id
  ON public.configuracion_impresion (estacion_cocina_id);

DROP TRIGGER IF EXISTS trg_updated_at_configuracion_impresion ON public.configuracion_impresion;
CREATE TRIGGER trg_updated_at_configuracion_impresion
  BEFORE UPDATE ON public.configuracion_impresion
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- --------------------------------------------------------------------------------------
-- 2. EVOLUCIÓN ADITIVA EN TABLAS EXISTENTES Y COMPATIBILIDAD DE CATÁLOGO DUAL
-- --------------------------------------------------------------------------------------

-- 2.1 public.categorias
ALTER TABLE public.categorias
  ADD COLUMN IF NOT EXISTS estacion_cocina_default_id bigint NULL
    REFERENCES public.estaciones_cocina(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_categorias_estacion_cocina_default_id
  ON public.categorias (estacion_cocina_default_id);

-- 2.2 public.productos (visibilidad dual POS vs Menú Web + estación + SLA)
DO $$
DECLARE
  v_needs_visibility_backfill boolean := false;
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'productos'
      AND column_name = 'visible_menu_web'
  ) THEN
    v_needs_visibility_backfill := true;
  END IF;

  ALTER TABLE public.productos
    ADD COLUMN IF NOT EXISTS estacion_cocina_id bigint NULL
      REFERENCES public.estaciones_cocina(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS visible_pos boolean NOT NULL DEFAULT true,
    ADD COLUMN IF NOT EXISTS visible_menu_web boolean NOT NULL DEFAULT true,
    ADD COLUMN IF NOT EXISTS tiempo_preparacion_min smallint NULL;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.productos'::regclass
      AND conname = 'chk_productos_tiempo_preparacion_min'
  ) THEN
    ALTER TABLE public.productos
      ADD CONSTRAINT chk_productos_tiempo_preparacion_min
      CHECK (tiempo_preparacion_min IS NULL OR (tiempo_preparacion_min > 0 AND tiempo_preparacion_min <= 240));
  END IF;

  IF v_needs_visibility_backfill THEN
    -- Los 11 productos existentes con visible = false conservan visible_menu_web = false
    -- pero quedan visibles en POS (visible_pos = true).
    UPDATE public.productos
    SET visible_menu_web = COALESCE(visible, true),
        visible_pos = true;
  END IF;
END $$;

COMMENT ON COLUMN public.productos.visible IS
  'DEPRECADA (Fase 3): usar visible_menu_web (catálogo público web) y visible_pos (POS). Se mantiene sincronizada con visible_menu_web por compatibilidad hacia atrás.';

CREATE INDEX IF NOT EXISTS idx_productos_estacion_cocina_id
  ON public.productos (estacion_cocina_id);

DROP INDEX IF EXISTS public.idx_productos_catalogo_orden;
CREATE INDEX idx_productos_catalogo_orden
  ON public.productos USING btree (orden, nombre)
  INCLUDE (categoria_id, precio, descuento, price_type, disponible)
  WHERE (visible_menu_web = true);

CREATE OR REPLACE FUNCTION privado.sincronizar_visibilidad_producto()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $function$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.visible_menu_web = false THEN
      NEW.visible := false;
    ELSIF NEW.visible = false THEN
      NEW.visible_menu_web := false;
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.visible_menu_web IS DISTINCT FROM OLD.visible_menu_web THEN
    NEW.visible := NEW.visible_menu_web;
  ELSIF NEW.visible IS DISTINCT FROM OLD.visible THEN
    NEW.visible_menu_web := NEW.visible;
  END IF;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION privado.sincronizar_visibilidad_producto() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_sincronizar_visibilidad_producto ON public.productos;
CREATE TRIGGER trg_sincronizar_visibilidad_producto
  BEFORE INSERT OR UPDATE ON public.productos
  FOR EACH ROW EXECUTE FUNCTION privado.sincronizar_visibilidad_producto();

CREATE OR REPLACE FUNCTION privado.registrar_auditoria_catalogo()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_actor uuid := privado.resolver_actor_usuario_id();
  v_old_json jsonb;
  v_new_json jsonb;
BEGIN
  IF TG_OP = 'DELETE' THEN
    INSERT INTO public.registros_auditoria (tabla, registro_id, accion, actor_usuario_id, datos_anteriores, datos_nuevos)
    VALUES (TG_TABLE_NAME, OLD.id::text, 'DELETE', v_actor, to_jsonb(OLD), NULL);
    RETURN OLD;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    v_old_json := to_jsonb(OLD);
    v_new_json := to_jsonb(NEW);

    IF (v_old_json->>'precio') IS DISTINCT FROM (v_new_json->>'precio')
       OR (v_old_json->>'costo') IS DISTINCT FROM (v_new_json->>'costo')
       OR (v_old_json->>'descuento') IS DISTINCT FROM (v_new_json->>'descuento')
       OR (v_old_json->>'disponible') IS DISTINCT FROM (v_new_json->>'disponible')
       OR (v_old_json->>'visible') IS DISTINCT FROM (v_new_json->>'visible')
       OR (v_old_json->>'visible_pos') IS DISTINCT FROM (v_new_json->>'visible_pos')
       OR (v_old_json->>'visible_menu_web') IS DISTINCT FROM (v_new_json->>'visible_menu_web')
       OR (v_old_json->>'estacion_cocina_id') IS DISTINCT FROM (v_new_json->>'estacion_cocina_id')
       OR (v_old_json->>'tiempo_preparacion_min') IS DISTINCT FROM (v_new_json->>'tiempo_preparacion_min')
       OR (v_old_json->>'obligatorio') IS DISTINCT FROM (v_new_json->>'obligatorio')
       OR (v_old_json->>'min_selections') IS DISTINCT FROM (v_new_json->>'min_selections')
       OR (v_old_json->>'max_selections') IS DISTINCT FROM (v_new_json->>'max_selections') THEN
      INSERT INTO public.registros_auditoria (tabla, registro_id, accion, actor_usuario_id, datos_anteriores, datos_nuevos)
      VALUES (TG_TABLE_NAME, NEW.id::text, 'UPDATE', v_actor, v_old_json, v_new_json);
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION privado.registrar_auditoria_catalogo() FROM PUBLIC, anon, authenticated;

-- 2.3 public.orders
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS mesa_id bigint NULL
    REFERENCES public.mesas(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS numero_comensales smallint NULL,
  ADD COLUMN IF NOT EXISTS ronda_actual integer NOT NULL DEFAULT 1;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.orders'::regclass
      AND conname = 'chk_orders_numero_comensales'
  ) THEN
    ALTER TABLE public.orders
      ADD CONSTRAINT chk_orders_numero_comensales
      CHECK (numero_comensales IS NULL OR (numero_comensales >= 1 AND numero_comensales <= 50));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.orders'::regclass
      AND conname = 'chk_orders_ronda_actual'
  ) THEN
    ALTER TABLE public.orders
      ADD CONSTRAINT chk_orders_ronda_actual
      CHECK (ronda_actual >= 1);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_orders_mesa_id
  ON public.orders (mesa_id);
CREATE INDEX IF NOT EXISTS idx_orders_mesa_activas
  ON public.orders (mesa_id, estado_pedido)
  WHERE mesa_id IS NOT NULL AND estado_pedido IN ('pendiente', 'confirmado');

-- 2.4 public.order_items
ALTER TABLE public.order_items
  ADD COLUMN IF NOT EXISTS estacion_cocina_id bigint NULL
    REFERENCES public.estaciones_cocina(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS ronda integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS batch_request_id text NULL,
  ADD COLUMN IF NOT EXISTS estado_cocina text NOT NULL DEFAULT 'pendiente',
  ADD COLUMN IF NOT EXISTS iniciado_en timestamptz NULL,
  ADD COLUMN IF NOT EXISTS listo_en timestamptz NULL,
  ADD COLUMN IF NOT EXISTS servido_en timestamptz NULL,
  ADD COLUMN IF NOT EXISTS cancelado_en timestamptz NULL,
  ADD COLUMN IF NOT EXISTS cancelado_por uuid NULL
    REFERENCES public.perfiles(usuario_id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS motivo_cancelacion text NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.order_items'::regclass
      AND conname = 'chk_order_items_ronda'
  ) THEN
    ALTER TABLE public.order_items
      ADD CONSTRAINT chk_order_items_ronda
      CHECK (ronda >= 1);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.order_items'::regclass
      AND conname = 'chk_order_items_estado_cocina'
  ) THEN
    ALTER TABLE public.order_items
      ADD CONSTRAINT chk_order_items_estado_cocina
      CHECK (estado_cocina IN ('pendiente', 'en_preparacion', 'listo', 'servido', 'cancelado'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_order_items_estacion_cocina_id
  ON public.order_items (estacion_cocina_id);
CREATE INDEX IF NOT EXISTS idx_order_items_cancelado_por
  ON public.order_items (cancelado_por);
CREATE INDEX IF NOT EXISTS idx_order_items_kds_cola
  ON public.order_items (estado_cocina, estacion_cocina_id, ronda);
CREATE INDEX IF NOT EXISTS idx_order_items_order_batch
  ON public.order_items (order_id, batch_request_id)
  WHERE batch_request_id IS NOT NULL;

-- 2.5 public.order_requests
ALTER TABLE public.order_requests
  ADD COLUMN IF NOT EXISTS mesa_id bigint NULL
    REFERENCES public.mesas(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS origen_qr boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS revisado_por uuid NULL
    REFERENCES public.perfiles(usuario_id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS revisado_en timestamptz NULL;

CREATE INDEX IF NOT EXISTS idx_order_requests_mesa_id
  ON public.order_requests (mesa_id);
CREATE INDEX IF NOT EXISTS idx_order_requests_revisado_por
  ON public.order_requests (revisado_por);

-- 2.6 public.tickets (cola de impresión confiable + clave única de idempotencia)
ALTER TABLE public.tickets
  ADD COLUMN IF NOT EXISTS estacion_cocina_id bigint NULL
    REFERENCES public.estaciones_cocina(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS ronda integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS estado_impresion text NOT NULL DEFAULT 'pendiente',
  ADD COLUMN IF NOT EXISTS reclamado_en timestamptz NULL,
  ADD COLUMN IF NOT EXISTS reclamado_por uuid NULL
    REFERENCES public.perfiles(usuario_id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS enviado_en timestamptz NULL,
  ADD COLUMN IF NOT EXISTS impreso_en timestamptz NULL,
  ADD COLUMN IF NOT EXISTS intentos_impresion integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS ultimo_error text NULL,
  ADD COLUMN IF NOT EXISTS transporte_usado text NULL,
  ADD COLUMN IF NOT EXISTS payload_resumen jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.tickets'::regclass
      AND conname = 'chk_tickets_tipo'
  ) THEN
    ALTER TABLE public.tickets
      ADD CONSTRAINT chk_tickets_tipo
      CHECK (tipo IN ('ticket_cocina', 'ticket_llevar', 'cuenta'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.tickets'::regclass
      AND conname = 'chk_tickets_ronda'
  ) THEN
    ALTER TABLE public.tickets
      ADD CONSTRAINT chk_tickets_ronda
      CHECK (ronda >= 1);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.tickets'::regclass
      AND conname = 'chk_tickets_estado_impresion'
  ) THEN
    ALTER TABLE public.tickets
      ADD CONSTRAINT chk_tickets_estado_impresion
      CHECK (estado_impresion IN ('pendiente', 'reclamado', 'enviado', 'impreso', 'error', 'archivado_historico'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.tickets'::regclass
      AND conname = 'chk_tickets_intentos_impresion'
  ) THEN
    ALTER TABLE public.tickets
      ADD CONSTRAINT chk_tickets_intentos_impresion
      CHECK (intentos_impresion >= 0);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.tickets'::regclass
      AND conname = 'chk_tickets_transporte_usado'
  ) THEN
    ALTER TABLE public.tickets
      ADD CONSTRAINT chk_tickets_transporte_usado
      CHECK (transporte_usado IS NULL OR transporte_usado IN ('bluetooth', 'rawbt', 'web', 'desktop'));
  END IF;
END $$;

DROP TRIGGER IF EXISTS trg_updated_at_tickets ON public.tickets;
CREATE TRIGGER trg_updated_at_tickets
  BEFORE UPDATE ON public.tickets
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE INDEX IF NOT EXISTS idx_tickets_estacion_cocina_id
  ON public.tickets (estacion_cocina_id);
CREATE INDEX IF NOT EXISTS idx_tickets_reclamado_por
  ON public.tickets (reclamado_por);
CREATE INDEX IF NOT EXISTS idx_tickets_cola_estado
  ON public.tickets (estado_impresion, estacion_cocina_id, created_at);

-- PostgreSQL 17: NULLS NOT DISTINCT asegura idempotencia incluso cuando estacion_cocina_id IS NULL
CREATE UNIQUE INDEX IF NOT EXISTS uq_tickets_order_ronda_estacion_tipo
  ON public.tickets (order_id, ronda, estacion_cocina_id, tipo) NULLS NOT DISTINCT;

-- --------------------------------------------------------------------------------------
-- 3. SEEDS INICIALES IDEMPOTENTES (estaciones, mapeo categorías 4..10, zonas y mesas)
-- --------------------------------------------------------------------------------------

INSERT INTO public.estaciones_cocina (
  sucursal_id, codigo, nombre, color_hex, imprime_comanda, orden_visual, activa
)
VALUES
  (1, 'parrilla', 'Parrilla y Carbón', '#EA580C', true, 1, true),
  (1, 'cocina', 'Cocina y Guarniciones', '#D97706', true, 2, true),
  (1, 'barra', 'Barra y Bebidas', '#0284C7', true, 3, true)
ON CONFLICT (sucursal_id, codigo) DO NOTHING;

DO $$
DECLARE
  v_parrilla_id bigint;
  v_cocina_id bigint;
  v_barra_id bigint;
  v_salon_id bigint;
  v_terraza_id bigint;
BEGIN
  SELECT id INTO v_parrilla_id FROM public.estaciones_cocina WHERE sucursal_id = 1 AND codigo = 'parrilla';
  SELECT id INTO v_cocina_id   FROM public.estaciones_cocina WHERE sucursal_id = 1 AND codigo = 'cocina';
  SELECT id INTO v_barra_id    FROM public.estaciones_cocina WHERE sucursal_id = 1 AND codigo = 'barra';

  -- Mapeo inicial de categorías existentes (4,5,6,8 -> parrilla; 7,10 -> cocina; 9 -> barra)
  UPDATE public.categorias
  SET estacion_cocina_default_id = v_parrilla_id
  WHERE id IN (4, 5, 6, 8)
    AND estacion_cocina_default_id IS NULL;

  UPDATE public.categorias
  SET estacion_cocina_default_id = v_cocina_id
  WHERE id IN (7, 10)
    AND estacion_cocina_default_id IS NULL;

  UPDATE public.categorias
  SET estacion_cocina_default_id = v_barra_id
  WHERE id = 9
    AND estacion_cocina_default_id IS NULL;

  -- Zonas base
  INSERT INTO public.zonas (sucursal_id, nombre, descripcion, orden_visual, activa)
  VALUES
    (1, 'Salón Principal', 'Área interior principal y mesas de servicio', 1, true),
    (1, 'Terraza', 'Área exterior abierta', 2, true)
  ON CONFLICT (sucursal_id, nombre) DO NOTHING;

  SELECT id INTO v_salon_id   FROM public.zonas WHERE sucursal_id = 1 AND nombre = 'Salón Principal';
  SELECT id INTO v_terraza_id FROM public.zonas WHERE sucursal_id = 1 AND nombre = 'Terraza';

  -- Mesas base iniciales (editables desde /tables)
  INSERT INTO public.mesas (sucursal_id, zona_id, numero, nombre, capacidad, activa)
  VALUES
    (1, v_salon_id, 'M1', 'Mesa 1', 4, true),
    (1, v_salon_id, 'M2', 'Mesa 2', 4, true),
    (1, v_salon_id, 'M3', 'Mesa 3', 4, true),
    (1, v_salon_id, 'M4', 'Mesa 4', 4, true),
    (1, v_salon_id, 'M5', 'Mesa 5', 6, true),
    (1, v_salon_id, 'M6', 'Mesa 6', 6, true),
    (1, v_terraza_id, 'T1', 'Terraza 1', 4, true),
    (1, v_terraza_id, 'T2', 'Terraza 2', 4, true),
    (1, v_terraza_id, 'T3', 'Terraza 3', 4, true),
    (1, v_terraza_id, 'T4', 'Terraza 4', 6, true)
  ON CONFLICT (sucursal_id, numero) DO NOTHING;
END $$;

-- --------------------------------------------------------------------------------------
-- 4. GRANTS EXPLÍCITOS POR TABLA, COLUMNA Y SECUENCIA
-- --------------------------------------------------------------------------------------

REVOKE ALL ON TABLE
  public.configuracion_operativa,
  public.zonas,
  public.estaciones_cocina,
  public.mesas,
  public.configuracion_impresion
FROM PUBLIC, anon, authenticated;

GRANT ALL ON TABLE
  public.configuracion_operativa,
  public.zonas,
  public.estaciones_cocina,
  public.mesas,
  public.configuracion_impresion
TO service_role;

-- Flags operativas sin PII legibles por anon y authenticated; escrituras únicamente vía RPC
GRANT SELECT ON TABLE public.configuracion_operativa TO anon, authenticated;

-- Catálogo operativo editable por admin/gerente vía RLS y legible por staff activo
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  public.zonas,
  public.estaciones_cocina,
  public.configuracion_impresion
TO authenticated;

-- En mesas, token_qr queda excluido de SELECT directo y toda mutación pasa por RPC atómica
GRANT SELECT (
  id, sucursal_id, zona_id, numero, nombre, capacidad, estado,
  qr_generado_en, unida_a_mesa_id, orden_actual_id, activa, created_at, updated_at
) ON TABLE public.mesas TO authenticated;

-- Secuencias de tablas nuevas
REVOKE ALL ON SEQUENCE
  public.zonas_id_seq,
  public.estaciones_cocina_id_seq,
  public.mesas_id_seq,
  public.configuracion_impresion_id_seq
FROM PUBLIC, anon;

GRANT USAGE, SELECT ON SEQUENCE
  public.zonas_id_seq,
  public.estaciones_cocina_id_seq,
  public.configuracion_impresion_id_seq
TO authenticated, service_role;

GRANT USAGE, SELECT ON SEQUENCE public.mesas_id_seq TO service_role;

-- Column-level grants en public.productos preservando blindaje de costo/sku (F1-2C-M1B)
GRANT SELECT (visible_menu_web, tiempo_preparacion_min)
  ON TABLE public.productos TO anon;

GRANT SELECT (estacion_cocina_id, visible_pos, visible_menu_web, tiempo_preparacion_min)
  ON TABLE public.productos TO authenticated;
GRANT INSERT (estacion_cocina_id, visible_pos, visible_menu_web, tiempo_preparacion_min)
  ON TABLE public.productos TO authenticated;
GRANT UPDATE (estacion_cocina_id, visible_pos, visible_menu_web, tiempo_preparacion_min)
  ON TABLE public.productos TO authenticated;

-- --------------------------------------------------------------------------------------
-- 5. POLÍTICAS RLS POR COMANDO E INITPLAN (Advisor 0006 = 0 y 0008 = 0)
-- --------------------------------------------------------------------------------------

ALTER TABLE public.configuracion_operativa ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.zonas ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.estaciones_cocina ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mesas ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.configuracion_impresion ENABLE ROW LEVEL SECURITY;

-- configuracion_operativa (una política SELECT para anon, otra para authenticated)
DROP POLICY IF EXISTS anon_read_configuracion_operativa ON public.configuracion_operativa;
CREATE POLICY anon_read_configuracion_operativa
  ON public.configuracion_operativa
  AS PERMISSIVE FOR SELECT TO anon
  USING (true);

DROP POLICY IF EXISTS rbac_select_configuracion_operativa ON public.configuracion_operativa;
CREATE POLICY rbac_select_configuracion_operativa
  ON public.configuracion_operativa
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (true);

-- zonas, estaciones_cocina, configuracion_impresion (SELECT staff activo; WRITE admin/gerente)
DO $$
DECLARE
  v_tbl text;
  v_cfg_tables text[] := ARRAY['zonas', 'estaciones_cocina', 'configuracion_impresion'];
BEGIN
  FOREACH v_tbl IN ARRAY v_cfg_tables LOOP
    EXECUTE format('DROP POLICY IF EXISTS rbac_select_staff_%I ON public.%I;', v_tbl, v_tbl);
    EXECUTE format(
      'CREATE POLICY rbac_select_staff_%I ON public.%I AS PERMISSIVE FOR SELECT TO authenticated USING ((SELECT privado.es_staff_activo()));',
      v_tbl, v_tbl
    );

    EXECUTE format('DROP POLICY IF EXISTS rbac_insert_manager_%I ON public.%I;', v_tbl, v_tbl);
    EXECUTE format(
      'CREATE POLICY rbac_insert_manager_%I ON public.%I AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK ((SELECT privado.tiene_rol(ARRAY[''admin'', ''gerente''])));',
      v_tbl, v_tbl
    );

    EXECUTE format('DROP POLICY IF EXISTS rbac_update_manager_%I ON public.%I;', v_tbl, v_tbl);
    EXECUTE format(
      'CREATE POLICY rbac_update_manager_%I ON public.%I AS PERMISSIVE FOR UPDATE TO authenticated USING ((SELECT privado.tiene_rol(ARRAY[''admin'', ''gerente'']))) WITH CHECK ((SELECT privado.tiene_rol(ARRAY[''admin'', ''gerente''])));',
      v_tbl, v_tbl
    );

    EXECUTE format('DROP POLICY IF EXISTS rbac_delete_manager_%I ON public.%I;', v_tbl, v_tbl);
    EXECUTE format(
      'CREATE POLICY rbac_delete_manager_%I ON public.%I AS PERMISSIVE FOR DELETE TO authenticated USING ((SELECT privado.tiene_rol(ARRAY[''admin'', ''gerente''])));',
      v_tbl, v_tbl
    );
  END LOOP;
END $$;

-- mesas (SELECT staff activo sobre columnas no sensibles; mutaciones vía RPCs)
DROP POLICY IF EXISTS rbac_select_staff_mesas ON public.mesas;
CREATE POLICY rbac_select_staff_mesas
  ON public.mesas
  AS PERMISSIVE FOR SELECT TO authenticated
  USING ((SELECT privado.es_staff_activo()));

-- Actualizar políticas SELECT de catálogo web para usar visible_menu_web = true
DROP POLICY IF EXISTS anon_read_visible_productos ON public.productos;
CREATE POLICY anon_read_visible_productos
  ON public.productos
  AS PERMISSIVE FOR SELECT TO anon
  USING (visible_menu_web = true);

DROP POLICY IF EXISTS rbac_select_catalogo_productos ON public.productos;
CREATE POLICY rbac_select_catalogo_productos
  ON public.productos
  AS PERMISSIVE FOR SELECT TO authenticated
  USING ((SELECT privado.es_staff_activo()) OR (visible_menu_web = true));

DROP POLICY IF EXISTS anon_read_producto_variantes ON public.producto_variantes;
CREATE POLICY anon_read_producto_variantes
  ON public.producto_variantes
  AS PERMISSIVE FOR SELECT TO anon
  USING (
    EXISTS (
      SELECT 1 FROM public.productos p
      WHERE p.id = producto_variantes.producto_id
        AND p.visible_menu_web = true
    )
  );

DROP POLICY IF EXISTS rbac_select_catalogo_producto_variantes ON public.producto_variantes;
CREATE POLICY rbac_select_catalogo_producto_variantes
  ON public.producto_variantes
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (
    (SELECT privado.es_staff_activo())
    OR EXISTS (
      SELECT 1 FROM public.productos p
      WHERE p.id = producto_variantes.producto_id
        AND p.visible_menu_web = true
    )
  );

DROP POLICY IF EXISTS anon_read_producto_fotos ON public.producto_fotos;
CREATE POLICY anon_read_producto_fotos
  ON public.producto_fotos
  AS PERMISSIVE FOR SELECT TO anon
  USING (
    EXISTS (
      SELECT 1 FROM public.productos p
      WHERE p.id = producto_fotos.producto_id
        AND p.visible_menu_web = true
    )
  );

DROP POLICY IF EXISTS rbac_select_catalogo_producto_fotos ON public.producto_fotos;
CREATE POLICY rbac_select_catalogo_producto_fotos
  ON public.producto_fotos
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (
    (SELECT privado.es_staff_activo())
    OR EXISTS (
      SELECT 1 FROM public.productos p
      WHERE p.id = producto_fotos.producto_id
        AND p.visible_menu_web = true
    )
  );

DROP POLICY IF EXISTS anon_read_producto_modificadores ON public.producto_modificadores;
CREATE POLICY anon_read_producto_modificadores
  ON public.producto_modificadores
  AS PERMISSIVE FOR SELECT TO anon
  USING (
    EXISTS (
      SELECT 1 FROM public.productos p
      WHERE p.id = producto_modificadores.producto_id
        AND p.visible_menu_web = true
    )
  );

DROP POLICY IF EXISTS rbac_select_catalogo_producto_modificadores ON public.producto_modificadores;
CREATE POLICY rbac_select_catalogo_producto_modificadores
  ON public.producto_modificadores
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (
    (SELECT privado.es_staff_activo())
    OR EXISTS (
      SELECT 1 FROM public.productos p
      WHERE p.id = producto_modificadores.producto_id
        AND p.visible_menu_web = true
    )
  );

COMMIT;
