-- ======================================================================================
-- TEST: tests/db/compat_old_frontend_vs_post_m4.sql
-- DESCRIPTION: Compara el comportamiento y totales de la versión ANTERIOR de
--              orders_create_v1 vs la versión post-M2/M4 frente a todos los payloads
--              que puede emitir el frontend actualmente desplegado en `main`, más
--              accept_order_request(..., null) y addItemsToOrder() sin modificador_id.
--              Se ejecuta dentro de una transacción con ROLLBACK al final.
-- ======================================================================================

BEGIN;

-- Simular función legacy temporal en pg_temp para comparar totales exactos lado a lado
CREATE FUNCTION pg_temp.legacy_orders_create_v1_total(
  p_propina numeric,
  p_items jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
AS $$
DECLARE
  v_item jsonb;
  v_cantidad int;
  v_precio numeric;
  v_mods_unit_total numeric;
  v_items_total numeric := 0;
BEGIN
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_cantidad := coalesce((v_item->>'cantidad')::int, 1);
    v_precio := NULL;

    IF v_item ? 'variante_id' AND (v_item->>'variante_id') IS NOT NULL AND btrim(v_item->>'variante_id') <> '' THEN
      SELECT pv.precio INTO v_precio
      FROM public.producto_variantes pv
      WHERE pv.id = (v_item->>'variante_id')::bigint AND pv.disponible = true;
    ELSE
      SELECT p.precio INTO v_precio
      FROM public.productos p
      WHERE p.id = (v_item->>'producto_id')::bigint AND p.disponible = true;
    END IF;

    IF v_precio IS NULL THEN
      RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'PRODUCT_NOT_AVAILABLE');
    END IF;

    v_mods_unit_total := 0;
    IF v_item ? 'modificadores' AND jsonb_typeof(v_item->'modificadores') = 'array' THEN
      SELECT coalesce(sum(
        coalesce((m->>'cantidad')::int, 1) * coalesce((m->>'precio_unitario')::numeric, 0)
      ), 0)
      INTO v_mods_unit_total
      FROM jsonb_array_elements(v_item->'modificadores') m;
    END IF;

    v_items_total := v_items_total + (v_cantidad * (v_precio + v_mods_unit_total));
  END LOOP;

  RETURN jsonb_build_object('status', 'success', 'total', v_items_total + coalesce(p_propina, 0));
END;
$$;

DO $$
DECLARE
  v_items_with_id jsonb;
  v_items_without_id_known jsonb;
  v_items_without_id_unknown jsonb;
  v_items_unavail_mod jsonb;
  v_items_no_discount_prod jsonb;
  v_old jsonb;
  v_new jsonb;
  v_accept jsonb;
  v_order_item_id bigint;
BEGIN
  -- Simular usuario POS autenticado
  PERFORM set_config('request.jwt.claim.sub', '00000000-0000-4000-a000-000000000001', true);
  PERFORM set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-a000-000000000001","role":"authenticated"}', true);

  -- Caso 1: Payload EXACTO de main (ProductCustomizerModal + CartState.addVariant):
  -- Prod 102 (155.00, desc 0) + Mod 3 (20.00, con modificador_id=3) + Variante 204 de Prod 106 (65.00, desc 0)
  v_items_with_id := '[
    {
      "tempId": "pos-1",
      "producto_id": 102,
      "nombre_producto": "Hamburguesa Vikinga Doble",
      "cantidad": 1,
      "nota": "Bien cocida",
      "modificadores": [
        {"modificador_id": 3, "nombre_modificador": "Carne extra", "cantidad": 1, "precio_unitario": 20}
      ]
    },
    {
      "tempId": "pos-2",
      "variante_id": 204,
      "producto_id": 106,
      "nombre_producto": "Papas Gajo Nórdicas - Mediana",
      "cantidad": 2,
      "modificadores": []
    }
  ]'::jsonb;

  v_old := pg_temp.legacy_orders_create_v1_total(0, v_items_with_id);
  v_new := public.orders_create_v1(1, 4, 1, null, 0, v_items_with_id, 'COMPAT-MAIN-EXACT-1');

  IF (v_old->>'total')::numeric <> (v_new->>'total')::numeric OR (v_new->>'total')::numeric <> 305.00 THEN
    RAISE EXCEPTION 'Discrepancia Caso 1: old=%, new=%', v_old, v_new;
  END IF;
  RAISE NOTICE 'CASO 1 (Payload exacto main con modificador_id y variante): old_total=% vs new_total=%', v_old->>'total', v_new->>'total';

  -- Caso 2: Producto/Variante CON descuento activo en BD (Prod 101: 110 desc 10 = 100; Var 202: 175 desc 15 = 160)
  -- Compara el bug del RPC viejo (ignoraba descuento: 285) contra M2 (aplica descuento igual que cart.ts: 260)
  v_items_no_discount_prod := '[
    {"tempId": "d1", "producto_id": 101, "nombre_producto": "Hamburguesa Nórdica Clásica", "cantidad": 1, "modificadores": []},
    {"tempId": "d2", "variante_id": 202, "producto_id": 105, "nombre_producto": "Alitas a la Parrilla - 12 Piezas", "cantidad": 1, "modificadores": []}
  ]'::jsonb;

  v_old := pg_temp.legacy_orders_create_v1_total(0, v_items_no_discount_prod);
  v_new := public.orders_create_v1(1, 4, 1, null, 0, v_items_no_discount_prod, 'COMPAT-MAIN-DISCOUNT-2');
  RAISE NOTICE 'CASO 2 (Con descuento BD; en prod hoy descuentos=0): old_total(sin desc)=% vs new_total(con desc como cart.ts)=%', v_old->>'total', v_new->>'total';

  -- Caso 3: Payload SIN modificador_id pero nombre existente en catálogo ('Carne extra' + 'Tocino')
  v_items_without_id_known := '[
    {
      "tempId": "legacy-mod-1",
      "producto_id": 102,
      "nombre_producto": "Hamburguesa Vikinga Doble",
      "cantidad": 1,
      "modificadores": [
        {"nombre_modificador": "Carne extra", "cantidad": 1, "precio_unitario": 20},
        {"nombre_modificador": "Tocino", "cantidad": 1, "precio_unitario": 15}
      ]
    }
  ]'::jsonb;

  v_old := pg_temp.legacy_orders_create_v1_total(0, v_items_without_id_known);
  v_new := public.orders_create_v1(1, 4, 1, null, 0, v_items_without_id_known, 'COMPAT-LEGACY-NO-ID-KNOWN-3');
  IF (v_old->>'total')::numeric <> (v_new->>'total')::numeric OR (v_new->>'total')::numeric <> 190.00 THEN
    RAISE EXCEPTION 'Discrepancia Caso 3 (sin id pero nombre conocido): old=%, new=%', v_old, v_new;
  END IF;
  RAISE NOTICE 'CASO 3 (Sin modificador_id, nombre conocido): old_total=% vs new_total=%', v_old->>'total', v_new->>'total';

  -- Caso 4: Payload SIN modificador_id y nombre INEXISTENTE en catálogo (ej. renombrado/legacy offline)
  v_items_without_id_unknown := '[
    {
      "tempId": "legacy-mod-unknown",
      "producto_id": 102,
      "nombre_producto": "Hamburguesa Vikinga Doble",
      "cantidad": 1,
      "modificadores": [
        {"nombre_modificador": "Aderezo Secreto Descontinuado", "cantidad": 1, "precio_unitario": 25}
      ]
    }
  ]'::jsonb;

  v_old := pg_temp.legacy_orders_create_v1_total(0, v_items_without_id_unknown);
  v_new := public.orders_create_v1(1, 4, 1, null, 0, v_items_without_id_unknown, 'COMPAT-LEGACY-NO-ID-UNKNOWN-4');
  RAISE NOTICE 'CASO 4 (Sin modificador_id, nombre desconocido): old=% vs new=%', v_old, v_new;

  -- Caso 5: Modificador con disponible = false en BD (id=15 'Sin picante')
  v_items_unavail_mod := '[
    {
      "tempId": "unavail-mod",
      "producto_id": 102,
      "nombre_producto": "Hamburguesa Vikinga Doble",
      "cantidad": 1,
      "modificadores": [
        {"modificador_id": 15, "nombre_modificador": "Sin picante", "cantidad": 1, "precio_unitario": 0}
      ]
    }
  ]'::jsonb;

  v_old := pg_temp.legacy_orders_create_v1_total(0, v_items_unavail_mod);
  v_new := public.orders_create_v1(1, 4, 1, null, 0, v_items_unavail_mod, 'COMPAT-UNAVAIL-MOD-5');
  RAISE NOTICE 'CASO 5 (Modificador disponible=false): old=% vs new=%', v_old, v_new;

  -- Caso 6: accept_order_request exacto de main (shiftId = null)
  v_accept := public.accept_order_request(1, 4, null);
  IF (v_accept->>'status') <> 'success' OR (v_accept->>'order_id') IS NULL OR (v_accept->>'numero_orden') IS NULL THEN
    RAISE EXCEPTION 'Fallo Caso 6 accept_order_request con p_turno_id=null: %', v_accept;
  END IF;
  RAISE NOTICE 'CASO 6 (accept_order_request de main con p_turno_id=null): %', v_accept;

  -- Caso 7: addItemsToOrder viejo de main (inserta order_item_modificadores SIN modificador_id)
  INSERT INTO public.order_items (order_id, producto_id, nombre_producto, cantidad, precio_unitario, total, estado)
  VALUES ((v_accept->>'order_id')::bigint, 102, 'Hamburguesa Vikinga Doble', 1, 175, 175, 'activo')
  RETURNING id INTO v_order_item_id;

  INSERT INTO public.order_item_modificadores (order_item_id, nombre_modificador, cantidad, precio_unitario)
  VALUES (v_order_item_id, 'Carne extra', 1, 20);
  RAISE NOTICE 'CASO 7 (addItemsToOrder de main sin modificador_id tras M1 FK): INSERT OK en order_item_id=%', v_order_item_id;
END $$;

ROLLBACK;
