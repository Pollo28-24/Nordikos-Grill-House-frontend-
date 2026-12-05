-- ======================================================================================
-- MIGRACIÓN: F0-M3b — Restricción Column-Level de costo/sku para rol anon
-- DESCRIPCIÓN:
--   Revoca SELECT a nivel tabla sobre public.productos, public.producto_variantes y
--   public.modificadores para el rol anon, otorgando SELECT únicamente sobre las
--   columnas públicas explícitas (excluyendo costo y sku).
-- PRE-REQUISITO OBLIGATORIO DE DESPLIEGUE REMOTO:
--   El frontend Angular en producción (Vercel / main) DEBE contener previamente las
--   listas explícitas PUBLIC_PRODUCT_COLS, PUBLIC_VARIANT_COLS y PUBLIC_MODIFIER_COLS
--   en ProductsApi y ModifiersService antes de ejecutar `supabase db push --remote`.
-- ======================================================================================

BEGIN;

REVOKE SELECT ON TABLE public.productos FROM anon;
GRANT SELECT (
  id, categoria_id, nombre, descripcion, precio, price_type,
  descuento, embalaje, disponible, visible, orden, created_at, updated_at
) ON TABLE public.productos TO anon;

REVOKE SELECT ON TABLE public.producto_variantes FROM anon;
GRANT SELECT (
  id, producto_id, nombre, precio, descuento, embalaje, disponible, created_at, updated_at
) ON TABLE public.producto_variantes TO anon;

REVOKE SELECT ON TABLE public.modificadores FROM anon;
GRANT SELECT (
  id, categoria_id, nombre, precio, descuento, visible, disponible, cantidad_maxima, created_at, updated_at
) ON TABLE public.modificadores TO anon;

COMMIT;
