-- ======================================================================================
-- ROLLBACK: supabase/rollbacks/rollback_f4_m1_proveedores_insumos_y_recetas.sql
-- DESCRIPCIÓN: Revierte de forma 100% idempotente 20261214090000_f4_m1_...
-- ======================================================================================

BEGIN;

-- 1. Revocar column grants aditivos y eliminar columnas agregadas en tablas existentes
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'productos'
      AND column_name = 'controla_inventario'
  ) THEN
    REVOKE SELECT (controla_inventario), INSERT (controla_inventario), UPDATE (controla_inventario)
      ON TABLE public.productos FROM authenticated;
    ALTER TABLE public.productos DROP COLUMN IF EXISTS controla_inventario;
  END IF;
END $$;

ALTER TABLE public.order_item_modificadores
  DROP COLUMN IF EXISTS costo_unitario;

ALTER TABLE public.order_items
  DROP COLUMN IF EXISTS costo_unitario;

-- 2. Eliminar tablas creadas en F4-M1 en orden inverso de dependencias
DROP TABLE IF EXISTS public.items_receta;
DROP TABLE IF EXISTS public.recetas;
DROP TABLE IF EXISTS public.subproductos;
DROP TABLE IF EXISTS public.insumos;
DROP TABLE IF EXISTS public.categorias_insumos;
DROP TABLE IF EXISTS public.proveedores;

COMMIT;
