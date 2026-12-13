-- ======================================================================================
-- MIGRACIÓN: 20261214093000_f4_m2_compras_kardex_y_conteos_fisicos.sql
-- DESCRIPCIÓN (Fase 4 — M2: Compras de Insumos, Kardex Append-Only y Conteos Físicos):
--   1. Crea tablas transaccionales de inventario (modo mono-sucursal):
--      - public.compras_insumos & public.items_compra_insumo
--      - public.movimientos_inventario (Kardex estrictamente append-only con candado
--        privado.bloquear_mutacion_append_only() e índice idempotente)
--      - public.conteos_fisicos & public.items_conteo_fisico
--   2. Garantiza Advisors Supabase = 0:
--      - 0001 = 0: índice B-tree NO parcial (indpred IS NULL) en TODAS las FKs.
--      - 0003 = 0: InitPlan (SELECT privado.tiene_rol(...)) en políticas RLS.
--      - 0006 = 0: políticas permisivas separadas por comando.
--      - 0008 = 0: RLS habilitado con políticas explícitas en todas las tablas.
-- ROLLBACK: supabase/rollbacks/rollback_f4_m2_compras_kardex_y_conteos_fisicos.sql
-- ======================================================================================

BEGIN;

-- --------------------------------------------------------------------------------------
-- 1. Compras a Proveedores e Ítems de Compra
-- --------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.compras_insumos (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  sucursal_id bigint NOT NULL DEFAULT 1 CHECK (sucursal_id >= 1),
  proveedor_id bigint NOT NULL REFERENCES public.proveedores(id) ON DELETE RESTRICT,
  folio_factura text,
  fecha_compra date NOT NULL DEFAULT ((now() AT TIME ZONE 'America/Mexico_City')::date),
  estado text NOT NULL DEFAULT 'borrador' CHECK (estado IN ('borrador', 'confirmada', 'anulada')),
  subtotal numeric(14,2) NOT NULL DEFAULT 0 CHECK (subtotal >= 0),
  impuestos numeric(14,2) NOT NULL DEFAULT 0 CHECK (impuestos >= 0),
  total numeric(14,2) NOT NULL DEFAULT 0 CHECK (total >= 0),
  notas text,
  registrado_por uuid REFERENCES public.perfiles(usuario_id) ON DELETE SET NULL,
  confirmado_por uuid REFERENCES public.perfiles(usuario_id) ON DELETE SET NULL,
  confirmado_en timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_compras_insumos_sucursal_fecha
  ON public.compras_insumos (sucursal_id, fecha_compra DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_compras_insumos_proveedor_id
  ON public.compras_insumos (proveedor_id);
CREATE INDEX IF NOT EXISTS idx_compras_insumos_registrado_por
  ON public.compras_insumos (registrado_por);
CREATE INDEX IF NOT EXISTS idx_compras_insumos_confirmado_por
  ON public.compras_insumos (confirmado_por);

DROP TRIGGER IF EXISTS trg_compras_insumos_updated_at ON public.compras_insumos;
CREATE TRIGGER trg_compras_insumos_updated_at
  BEFORE UPDATE ON public.compras_insumos
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.items_compra_insumo (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  compra_id bigint NOT NULL REFERENCES public.compras_insumos(id) ON DELETE CASCADE,
  insumo_id bigint NOT NULL REFERENCES public.insumos(id) ON DELETE RESTRICT,
  cantidad numeric(14,4) NOT NULL CHECK (cantidad > 0),
  costo_unitario numeric(14,4) NOT NULL CHECK (costo_unitario >= 0),
  total_linea numeric(14,2) GENERATED ALWAYS AS (ROUND(cantidad * costo_unitario, 2)) STORED,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_items_compra_compra_id
  ON public.items_compra_insumo (compra_id);
CREATE INDEX IF NOT EXISTS idx_items_compra_insumo_id
  ON public.items_compra_insumo (insumo_id);

-- --------------------------------------------------------------------------------------
-- 2. Kardex Inmutable (movimientos_inventario — Append-Only)
-- --------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.movimientos_inventario (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  sucursal_id bigint NOT NULL DEFAULT 1 CHECK (sucursal_id >= 1),
  insumo_id bigint REFERENCES public.insumos(id) ON DELETE RESTRICT,
  subproducto_id bigint REFERENCES public.subproductos(id) ON DELETE RESTRICT,
  tipo_movimiento text NOT NULL CHECK (
    tipo_movimiento IN (
      'entrada_compra',
      'salida_venta',
      'reversa_cancelacion',
      'merma_operativa',
      'ajuste_conteo',
      'produccion_subproducto'
    )
  ),
  cantidad numeric(14,4) NOT NULL CHECK (cantidad <> 0),
  stock_anterior numeric(14,4) NOT NULL,
  stock_posterior numeric(14,4) NOT NULL,
  costo_unitario numeric(14,4) NOT NULL DEFAULT 0 CHECK (costo_unitario >= 0),
  referencia_tabla text,
  referencia_id bigint,
  idempotency_key text,
  motivo text,
  actor_usuario_id uuid REFERENCES public.perfiles(usuario_id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_mov_inv_objeto CHECK (
    (insumo_id IS NOT NULL)::int + (subproducto_id IS NOT NULL)::int = 1
  )
);

CREATE INDEX IF NOT EXISTS idx_mov_inv_insumo_id
  ON public.movimientos_inventario (insumo_id);
CREATE INDEX IF NOT EXISTS idx_mov_inv_subproducto_id
  ON public.movimientos_inventario (subproducto_id);
CREATE INDEX IF NOT EXISTS idx_mov_inv_actor_id
  ON public.movimientos_inventario (actor_usuario_id);
CREATE INDEX IF NOT EXISTS idx_mov_inv_ref
  ON public.movimientos_inventario (referencia_tabla, referencia_id, insumo_id);
CREATE INDEX IF NOT EXISTS idx_mov_inv_sucursal_created
  ON public.movimientos_inventario (sucursal_id, created_at DESC, id DESC);

CREATE UNIQUE INDEX IF NOT EXISTS uq_mov_inv_idempotency_key
  ON public.movimientos_inventario (idempotency_key)
  WHERE idempotency_key IS NOT NULL;

DROP TRIGGER IF EXISTS trg_movimientos_inventario_append_only ON public.movimientos_inventario;
CREATE TRIGGER trg_movimientos_inventario_append_only
  BEFORE UPDATE OR DELETE ON public.movimientos_inventario
  FOR EACH ROW
  EXECUTE FUNCTION privado.bloquear_mutacion_append_only();

-- --------------------------------------------------------------------------------------
-- 3. Conteos Físicos de Inventario e Ítems de Conteo
-- --------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.conteos_fisicos (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  sucursal_id bigint NOT NULL DEFAULT 1 CHECK (sucursal_id >= 1),
  fecha_conteo date NOT NULL DEFAULT ((now() AT TIME ZONE 'America/Mexico_City')::date),
  estado text NOT NULL DEFAULT 'abierto' CHECK (estado IN ('abierto', 'cerrado', 'anulado')),
  notas text,
  creado_por uuid REFERENCES public.perfiles(usuario_id) ON DELETE SET NULL,
  cerrado_por uuid REFERENCES public.perfiles(usuario_id) ON DELETE SET NULL,
  cerrado_en timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_conteos_fisicos_sucursal_fecha
  ON public.conteos_fisicos (sucursal_id, fecha_conteo DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_conteos_fisicos_creado_por
  ON public.conteos_fisicos (creado_por);
CREATE INDEX IF NOT EXISTS idx_conteos_fisicos_cerrado_por
  ON public.conteos_fisicos (cerrado_por);

DROP TRIGGER IF EXISTS trg_conteos_fisicos_updated_at ON public.conteos_fisicos;
CREATE TRIGGER trg_conteos_fisicos_updated_at
  BEFORE UPDATE ON public.conteos_fisicos
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.items_conteo_fisico (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  conteo_id bigint NOT NULL REFERENCES public.conteos_fisicos(id) ON DELETE CASCADE,
  insumo_id bigint NOT NULL REFERENCES public.insumos(id) ON DELETE RESTRICT,
  cantidad_sistema numeric(14,4) NOT NULL DEFAULT 0,
  cantidad_contada numeric(14,4) NOT NULL CHECK (cantidad_contada >= 0),
  costo_unitario numeric(14,4) NOT NULL DEFAULT 0 CHECK (costo_unitario >= 0),
  diferencia numeric(14,4) GENERATED ALWAYS AS (cantidad_contada - cantidad_sistema) STORED,
  impacto_monetario numeric(14,2) GENERATED ALWAYS AS (ROUND((cantidad_contada - cantidad_sistema) * costo_unitario, 2)) STORED,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_items_conteo_insumo UNIQUE (conteo_id, insumo_id)
);

CREATE INDEX IF NOT EXISTS idx_items_conteo_conteo_id
  ON public.items_conteo_fisico (conteo_id);
CREATE INDEX IF NOT EXISTS idx_items_conteo_insumo_id
  ON public.items_conteo_fisico (insumo_id);

-- --------------------------------------------------------------------------------------
-- 4. RLS, Grants y Secuencias (0006 = 0, 0008 = 0, InitPlan)
-- --------------------------------------------------------------------------------------
DO $$
DECLARE
  v_tbl text;
  v_rw_tables text[] := ARRAY[
    'compras_insumos',
    'items_compra_insumo',
    'conteos_fisicos',
    'items_conteo_fisico'
  ];
BEGIN
  FOREACH v_tbl IN ARRAY v_rw_tables LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', v_tbl);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon, authenticated;', v_tbl);
    EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role;', v_tbl);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO authenticated;', v_tbl);

    EXECUTE format('DROP POLICY IF EXISTS rbac_select_manager_%I ON public.%I;', v_tbl, v_tbl);
    EXECUTE format(
      'CREATE POLICY rbac_select_manager_%I ON public.%I AS PERMISSIVE FOR SELECT TO authenticated USING ((SELECT privado.tiene_rol(ARRAY[''admin'', ''gerente''])));',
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

-- Kardex: solo SELECT para admin/gerente; escritura exclusivamente via RPCs SECURITY DEFINER
ALTER TABLE public.movimientos_inventario ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.movimientos_inventario FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.movimientos_inventario TO service_role;
GRANT SELECT ON TABLE public.movimientos_inventario TO authenticated;

DROP POLICY IF EXISTS rbac_select_manager_movimientos_inventario ON public.movimientos_inventario;
CREATE POLICY rbac_select_manager_movimientos_inventario
  ON public.movimientos_inventario
  AS PERMISSIVE FOR SELECT TO authenticated
  USING ((SELECT privado.tiene_rol(ARRAY['admin', 'gerente'])));

REVOKE ALL ON SEQUENCE
  public.compras_insumos_id_seq,
  public.items_compra_insumo_id_seq,
  public.movimientos_inventario_id_seq,
  public.conteos_fisicos_id_seq,
  public.items_conteo_fisico_id_seq
FROM PUBLIC, anon;

GRANT USAGE, SELECT ON SEQUENCE
  public.compras_insumos_id_seq,
  public.items_compra_insumo_id_seq,
  public.conteos_fisicos_id_seq,
  public.items_conteo_fisico_id_seq
TO authenticated, service_role;

GRANT USAGE, SELECT ON SEQUENCE
  public.movimientos_inventario_id_seq
TO service_role;

COMMIT;
