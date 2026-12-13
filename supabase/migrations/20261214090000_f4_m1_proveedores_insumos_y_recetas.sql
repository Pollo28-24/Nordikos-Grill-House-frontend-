-- ======================================================================================
-- MIGRACIÓN: 20261214090000_f4_m1_proveedores_insumos_y_recetas.sql
-- DESCRIPCIÓN (Fase 4 — M1: Proveedores, Categorías de Insumos, Insumos, Subproductos,
--              Recetas con Merma, Snapshots de Costo Unitario yBlindaje RLS Mono-Sucursal):
--   1. Crea tablas base de inventario y recetas adaptadas al modo mono-sucursal activo
--      (sucursal_id = 1 sin FK a public.sucursales; RLS con privado.tiene_rol):
--      - public.proveedores
--      - public.categorias_insumos (con seed inicial de 7 categorías)
--      - public.insumos
--      - public.subproductos
--      - public.recetas (soporte simple | variante | modificador | subproducto)
--      - public.items_receta (insumo o subproducto + merma_aplicada_pct)
--   2. Agrega evolución aditiva compatible:
--      - public.productos.controla_inventario (boolean DEFAULT false) + column grants
--      - public.order_items.costo_unitario (numeric(12,4) DEFAULT 0)
--      - public.order_item_modificadores.costo_unitario (numeric(12,4) DEFAULT 0)
--   3. Cumple Advisors Supabase:
--      - 0001 = 0: todas las FKs poseen índice B-tree NO parcial (indpred IS NULL).
--      - 0003 = 0: InitPlan (SELECT privado.tiene_rol(...)) en todas las políticas RLS.
--      - 0006 = 0: 1 política permisiva por comando (SELECT/INSERT/UPDATE/DELETE) y rol.
--      - 0008 = 0: RLS habilitado con políticas explícitas en las 6 tablas nuevas.
-- ROLLBACK: supabase/rollbacks/rollback_f4_m1_proveedores_insumos_y_recetas.sql
-- ======================================================================================

BEGIN;

-- --------------------------------------------------------------------------------------
-- 1. Proveedores
-- --------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.proveedores (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  sucursal_id bigint NOT NULL DEFAULT 1 CHECK (sucursal_id >= 1),
  nombre text NOT NULL CHECK (pg_catalog.char_length(pg_catalog.btrim(nombre)) >= 2),
  razon_social text,
  rfc text,
  contacto_nombre text,
  telefono text,
  email text,
  dias_credito smallint NOT NULL DEFAULT 0 CHECK (dias_credito >= 0),
  notas text,
  activo boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_proveedores_sucursal_activos
  ON public.proveedores (sucursal_id, activo, nombre);

DROP TRIGGER IF EXISTS trg_proveedores_updated_at ON public.proveedores;
CREATE TRIGGER trg_proveedores_updated_at
  BEFORE UPDATE ON public.proveedores
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- --------------------------------------------------------------------------------------
-- 2. Categorías de Insumos + Seed base
-- --------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.categorias_insumos (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  sucursal_id bigint NOT NULL DEFAULT 1 CHECK (sucursal_id >= 1),
  nombre text NOT NULL CHECK (pg_catalog.char_length(pg_catalog.btrim(nombre)) >= 2),
  orden integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_categorias_insumos_nombre UNIQUE (sucursal_id, nombre)
);

INSERT INTO public.categorias_insumos (sucursal_id, nombre, orden)
VALUES
  (1, 'Proteínas y Cortes', 1),
  (1, 'Panadería', 2),
  (1, 'Verduras y Frescos', 3),
  (1, 'Lácteos y Embutidos', 4),
  (1, 'Abarrotes y Salsas', 5),
  (1, 'Bebidas', 6),
  (1, 'Carbón, Leña y Empaques', 7)
ON CONFLICT (sucursal_id, nombre) DO NOTHING;

-- --------------------------------------------------------------------------------------
-- 3. Insumos (Materia prima con CPP, merma estándar y estado de stock)
-- --------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.insumos (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  sucursal_id bigint NOT NULL DEFAULT 1 CHECK (sucursal_id >= 1),
  categoria_id bigint REFERENCES public.categorias_insumos(id) ON DELETE SET NULL,
  proveedor_preferido_id bigint REFERENCES public.proveedores(id) ON DELETE SET NULL,
  nombre text NOT NULL CHECK (pg_catalog.char_length(pg_catalog.btrim(nombre)) >= 2),
  sku text,
  unidad_medida text NOT NULL CHECK (unidad_medida IN ('g', 'kg', 'ml', 'l', 'pza', 'porcion')),
  stock_actual numeric(14,4) NOT NULL DEFAULT 0,
  stock_minimo numeric(14,4) NOT NULL DEFAULT 0 CHECK (stock_minimo >= 0),
  stock_optimo numeric(14,4) CHECK (stock_optimo IS NULL OR stock_optimo >= 0),
  costo_promedio_ponderado numeric(14,4) NOT NULL DEFAULT 0 CHECK (costo_promedio_ponderado >= 0),
  ultimo_costo_compra numeric(14,4) NOT NULL DEFAULT 0 CHECK (ultimo_costo_compra >= 0),
  merma_estandar_pct numeric(5,2) NOT NULL DEFAULT 0 CHECK (merma_estandar_pct >= 0 AND merma_estandar_pct < 100),
  estado_stock text NOT NULL DEFAULT 'disponible' CHECK (estado_stock IN ('disponible', 'bajo_minimo', 'agotado')),
  activo boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_insumos_sucursal_estado
  ON public.insumos (sucursal_id, activo, estado_stock);

-- Índices B-tree NO parciales sobre todas las FKs (Advisor 0001 = 0)
CREATE INDEX IF NOT EXISTS idx_insumos_categoria_id
  ON public.insumos (categoria_id);
CREATE INDEX IF NOT EXISTS idx_insumos_proveedor_id
  ON public.insumos (proveedor_preferido_id);

DROP TRIGGER IF EXISTS trg_insumos_updated_at ON public.insumos;
CREATE TRIGGER trg_insumos_updated_at
  BEFORE UPDATE ON public.insumos
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- --------------------------------------------------------------------------------------
-- 4. Subproductos (preparaciones internas: aderezos, marinados, salsas, blends)
-- --------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.subproductos (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  sucursal_id bigint NOT NULL DEFAULT 1 CHECK (sucursal_id >= 1),
  nombre text NOT NULL CHECK (pg_catalog.char_length(pg_catalog.btrim(nombre)) >= 2),
  unidad_medida text NOT NULL CHECK (unidad_medida IN ('g', 'kg', 'ml', 'l', 'pza', 'porcion')),
  rendimiento_lote numeric(14,4) NOT NULL DEFAULT 1 CHECK (rendimiento_lote > 0),
  stock_actual numeric(14,4) NOT NULL DEFAULT 0,
  stock_minimo numeric(14,4) NOT NULL DEFAULT 0 CHECK (stock_minimo >= 0),
  costo_unitario numeric(14,4) NOT NULL DEFAULT 0 CHECK (costo_unitario >= 0),
  activo boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_subproductos_sucursal
  ON public.subproductos (sucursal_id, activo, nombre);

DROP TRIGGER IF EXISTS trg_subproductos_updated_at ON public.subproductos;
CREATE TRIGGER trg_subproductos_updated_at
  BEFORE UPDATE ON public.subproductos
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- --------------------------------------------------------------------------------------
-- 5. Recetas / Escandallos e Ítems de Receta
-- --------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.recetas (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  sucursal_id bigint NOT NULL DEFAULT 1 CHECK (sucursal_id >= 1),
  producto_id bigint REFERENCES public.productos(id) ON DELETE CASCADE,
  variante_id bigint REFERENCES public.producto_variantes(id) ON DELETE CASCADE,
  modificador_id bigint REFERENCES public.modificadores(id) ON DELETE CASCADE,
  subproducto_id bigint REFERENCES public.subproductos(id) ON DELETE CASCADE,
  cantidad_rendimiento numeric(14,4) NOT NULL DEFAULT 1 CHECK (cantidad_rendimiento > 0),
  costo_calculado numeric(14,4) NOT NULL DEFAULT 0 CHECK (costo_calculado >= 0),
  notas_preparacion text,
  activo boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_recetas_unico_destino CHECK (
    (producto_id IS NOT NULL)::int
    + (variante_id IS NOT NULL)::int
    + (modificador_id IS NOT NULL)::int
    + (subproducto_id IS NOT NULL)::int = 1
  )
);

-- Índices únicos NO parciales: permiten múltiples NULL y garantizan Advisor 0001 = 0
CREATE UNIQUE INDEX IF NOT EXISTS uq_recetas_producto
  ON public.recetas (producto_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_recetas_variante
  ON public.recetas (variante_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_recetas_modificador
  ON public.recetas (modificador_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_recetas_subproducto
  ON public.recetas (subproducto_id);

CREATE INDEX IF NOT EXISTS idx_recetas_sucursal
  ON public.recetas (sucursal_id, activo);

DROP TRIGGER IF EXISTS trg_recetas_updated_at ON public.recetas;
CREATE TRIGGER trg_recetas_updated_at
  BEFORE UPDATE ON public.recetas
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.items_receta (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  receta_id bigint NOT NULL REFERENCES public.recetas(id) ON DELETE CASCADE,
  insumo_id bigint REFERENCES public.insumos(id) ON DELETE RESTRICT,
  subproducto_componente_id bigint REFERENCES public.subproductos(id) ON DELETE RESTRICT,
  cantidad_neta numeric(14,4) NOT NULL CHECK (cantidad_neta > 0),
  merma_aplicada_pct numeric(5,2) CHECK (merma_aplicada_pct IS NULL OR (merma_aplicada_pct >= 0 AND merma_aplicada_pct < 100)),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_items_receta_componente CHECK (
    (insumo_id IS NOT NULL)::int + (subproducto_componente_id IS NOT NULL)::int = 1
  )
);

CREATE INDEX IF NOT EXISTS idx_items_receta_receta_id
  ON public.items_receta (receta_id);
CREATE INDEX IF NOT EXISTS idx_items_receta_insumo_id
  ON public.items_receta (insumo_id);
CREATE INDEX IF NOT EXISTS idx_items_receta_subprod_id
  ON public.items_receta (subproducto_componente_id);

-- --------------------------------------------------------------------------------------
-- 6. Evolución Aditiva en Productos y Snapshots de Costo en Ítems de Orden
-- --------------------------------------------------------------------------------------
ALTER TABLE public.productos
  ADD COLUMN IF NOT EXISTS controla_inventario boolean NOT NULL DEFAULT false;

ALTER TABLE public.order_items
  ADD COLUMN IF NOT EXISTS costo_unitario numeric(12,4) NOT NULL DEFAULT 0 CHECK (costo_unitario >= 0);

ALTER TABLE public.order_item_modificadores
  ADD COLUMN IF NOT EXISTS costo_unitario numeric(12,4) NOT NULL DEFAULT 0 CHECK (costo_unitario >= 0);

-- Preservar blindaje de costo/sku en productos otorgando solo controla_inventario
GRANT SELECT (controla_inventario), INSERT (controla_inventario), UPDATE (controla_inventario)
  ON TABLE public.productos TO authenticated;

-- --------------------------------------------------------------------------------------
-- 7. Seguridad RLS, Grants y Secuencias (0006 = 0, 0008 = 0, InitPlan)
-- --------------------------------------------------------------------------------------
DO $$
DECLARE
  v_tbl text;
  v_tables text[] := ARRAY[
    'proveedores',
    'categorias_insumos',
    'insumos',
    'subproductos',
    'recetas',
    'items_receta'
  ];
BEGIN
  FOREACH v_tbl IN ARRAY v_tables LOOP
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

REVOKE ALL ON SEQUENCE
  public.proveedores_id_seq,
  public.categorias_insumos_id_seq,
  public.insumos_id_seq,
  public.subproductos_id_seq,
  public.recetas_id_seq,
  public.items_receta_id_seq
FROM PUBLIC, anon;

GRANT USAGE, SELECT ON SEQUENCE
  public.proveedores_id_seq,
  public.categorias_insumos_id_seq,
  public.insumos_id_seq,
  public.subproductos_id_seq,
  public.recetas_id_seq,
  public.items_receta_id_seq
TO authenticated, service_role;

COMMIT;
