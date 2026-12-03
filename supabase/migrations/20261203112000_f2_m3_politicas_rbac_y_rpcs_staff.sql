-- ======================================================================================
-- MIGRATION: 20261203112000_f2_m3_politicas_rbac_y_rpcs_staff.sql
-- DESCRIPTION: Fase 2 (Local unico) - M3:
--              1. Elimina todas las politicas dev_all_* y authenticated_all_* heredadas.
--              2. Crea politicas RBAC reales por rol y accion (una politica por accion
--                 para mantener 0006_multiple_permissive_policies = 0 y 0008 = 0):
--                 - Catalogo: SELECT para staff activo; INSERT/UPDATE/DELETE para admin/gerente.
--                 - Operacion POS: SELECT/INSERT/UPDATE para staff activo; DELETE para admin/gerente.
--                 - Storage bucket 'imagenes': escrituras solo para admin/gerente.
--              3. Endurece public.orders_create_v1 y public.accept_order_request para exigir
--                 privado.es_staff_activo() (bloqueando cuentas pendiente/inactivas con 42501).
-- ROLLBACK: Ver supabase/rollbacks/rollback_f2_m3_politicas_rbac_y_rpcs_staff.sql
-- ======================================================================================

BEGIN;

-- --------------------------------------------------------------------------------------
-- 1. ELIMINAR POLITICAS HEREDADAS dev_all_* Y authenticated_all_*
-- --------------------------------------------------------------------------------------
DROP POLICY IF EXISTS dev_all_categorias ON public.categorias;
DROP POLICY IF EXISTS dev_all_productos ON public.productos;
DROP POLICY IF EXISTS dev_all_producto_variantes ON public.producto_variantes;
DROP POLICY IF EXISTS producto_fotos_select_authenticated ON public.producto_fotos;
DROP POLICY IF EXISTS producto_fotos_insert_authenticated ON public.producto_fotos;
DROP POLICY IF EXISTS producto_fotos_delete_authenticated ON public.producto_fotos;
DROP POLICY IF EXISTS dev_all_modificador_categorias ON public.modificador_categorias;
DROP POLICY IF EXISTS dev_all_modificadores ON public.modificadores;
DROP POLICY IF EXISTS dev_all_producto_modificadores ON public.producto_modificadores;
DROP POLICY IF EXISTS dev_all_metodos_pago ON public.metodos_pago;
DROP POLICY IF EXISTS dev_all_tipos_servicio ON public.tipos_servicio;
DROP POLICY IF EXISTS dev_all_turnos ON public.turnos;

DROP POLICY IF EXISTS dev_all_clientes ON public.clientes;
DROP POLICY IF EXISTS dev_all_orders ON public.orders;
DROP POLICY IF EXISTS dev_all_order_items ON public.order_items;
DROP POLICY IF EXISTS dev_all_order_item_modificadores ON public.order_item_modificadores;
DROP POLICY IF EXISTS dev_all_tickets ON public.tickets;
DROP POLICY IF EXISTS authenticated_all_order_requests ON public.order_requests;
DROP POLICY IF EXISTS authenticated_all_order_request_items ON public.order_request_items;
DROP POLICY IF EXISTS authenticated_all_order_request_item_modificadores ON public.order_request_item_modificadores;
DROP POLICY IF EXISTS authenticated_all_order_daily_counter ON public.order_daily_counter;

-- --------------------------------------------------------------------------------------
-- 2. POLITICAS RBAC PARA TABLAS DE CATALOGO (SELECT staff activo; WRITE admin/gerente)
-- --------------------------------------------------------------------------------------
DO $$
DECLARE
  v_tbl text;
  v_catalog_tables text[] := ARRAY[
    'categorias',
    'productos',
    'producto_variantes',
    'producto_fotos',
    'modificador_categorias',
    'modificadores',
    'producto_modificadores',
    'metodos_pago',
    'tipos_servicio',
    'turnos'
  ];
BEGIN
  FOREACH v_tbl IN ARRAY v_catalog_tables LOOP
    EXECUTE format('DROP POLICY IF EXISTS rbac_select_staff_%I ON public.%I;', v_tbl, v_tbl);
    EXECUTE format(
      'CREATE POLICY rbac_select_staff_%I ON public.%I AS PERMISSIVE FOR SELECT TO authenticated USING (privado.es_staff_activo());',
      v_tbl, v_tbl
    );

    EXECUTE format('DROP POLICY IF EXISTS rbac_insert_manager_%I ON public.%I;', v_tbl, v_tbl);
    EXECUTE format(
      'CREATE POLICY rbac_insert_manager_%I ON public.%I AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK (privado.tiene_rol(ARRAY[''admin'',''gerente'']));',
      v_tbl, v_tbl
    );

    EXECUTE format('DROP POLICY IF EXISTS rbac_update_manager_%I ON public.%I;', v_tbl, v_tbl);
    EXECUTE format(
      'CREATE POLICY rbac_update_manager_%I ON public.%I AS PERMISSIVE FOR UPDATE TO authenticated USING (privado.tiene_rol(ARRAY[''admin'',''gerente''])) WITH CHECK (privado.tiene_rol(ARRAY[''admin'',''gerente'']));',
      v_tbl, v_tbl
    );

    EXECUTE format('DROP POLICY IF EXISTS rbac_delete_manager_%I ON public.%I;', v_tbl, v_tbl);
    EXECUTE format(
      'CREATE POLICY rbac_delete_manager_%I ON public.%I AS PERMISSIVE FOR DELETE TO authenticated USING (privado.tiene_rol(ARRAY[''admin'',''gerente'']));',
      v_tbl, v_tbl
    );
  END LOOP;
END $$;

-- --------------------------------------------------------------------------------------
-- 3. POLITICAS RBAC PARA TABLAS OPERATIVAS POS (SELECT/INSERT/UPDATE staff; DELETE admin/gerente)
-- --------------------------------------------------------------------------------------
DO $$
DECLARE
  v_tbl text;
  v_pos_tables text[] := ARRAY[
    'clientes',
    'orders',
    'order_items',
    'order_item_modificadores',
    'tickets',
    'order_requests',
    'order_request_items',
    'order_request_item_modificadores',
    'order_daily_counter'
  ];
BEGIN
  FOREACH v_tbl IN ARRAY v_pos_tables LOOP
    EXECUTE format('DROP POLICY IF EXISTS rbac_select_staff_%I ON public.%I;', v_tbl, v_tbl);
    EXECUTE format(
      'CREATE POLICY rbac_select_staff_%I ON public.%I AS PERMISSIVE FOR SELECT TO authenticated USING (privado.es_staff_activo());',
      v_tbl, v_tbl
    );

    EXECUTE format('DROP POLICY IF EXISTS rbac_insert_staff_%I ON public.%I;', v_tbl, v_tbl);
    EXECUTE format(
      'CREATE POLICY rbac_insert_staff_%I ON public.%I AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK (privado.es_staff_activo());',
      v_tbl, v_tbl
    );

    EXECUTE format('DROP POLICY IF EXISTS rbac_update_staff_%I ON public.%I;', v_tbl, v_tbl);
    EXECUTE format(
      'CREATE POLICY rbac_update_staff_%I ON public.%I AS PERMISSIVE FOR UPDATE TO authenticated USING (privado.es_staff_activo()) WITH CHECK (privado.es_staff_activo());',
      v_tbl, v_tbl
    );

    EXECUTE format('DROP POLICY IF EXISTS rbac_delete_manager_%I ON public.%I;', v_tbl, v_tbl);
    EXECUTE format(
      'CREATE POLICY rbac_delete_manager_%I ON public.%I AS PERMISSIVE FOR DELETE TO authenticated USING (privado.tiene_rol(ARRAY[''admin'',''gerente'']));',
      v_tbl, v_tbl
    );
  END LOOP;
END $$;

-- --------------------------------------------------------------------------------------
-- 4. STORAGE BUCKET 'imagenes': ESCRITURAS SOLO PARA admin/gerente
-- --------------------------------------------------------------------------------------
DROP POLICY IF EXISTS imagenes_insert_authenticated ON storage.objects;
CREATE POLICY imagenes_insert_authenticated
  ON storage.objects
  AS PERMISSIVE
  FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'imagenes'::text
    AND privado.tiene_rol(ARRAY['admin', 'gerente'])
  );

DROP POLICY IF EXISTS imagenes_update_authenticated ON storage.objects;
CREATE POLICY imagenes_update_authenticated
  ON storage.objects
  AS PERMISSIVE
  FOR UPDATE
  TO authenticated
  USING (
    bucket_id = 'imagenes'::text
    AND privado.tiene_rol(ARRAY['admin', 'gerente'])
  )
  WITH CHECK (
    bucket_id = 'imagenes'::text
    AND privado.tiene_rol(ARRAY['admin', 'gerente'])
  );

DROP POLICY IF EXISTS imagenes_delete_authenticated ON storage.objects;
CREATE POLICY imagenes_delete_authenticated
  ON storage.objects
  AS PERMISSIVE
  FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'imagenes'::text
    AND privado.tiene_rol(ARRAY['admin', 'gerente'])
  );

-- --------------------------------------------------------------------------------------
-- 5. ENDURECER RPCs POS: EXIGIR privado.es_staff_activo() (BLOQUEA pendiente/inactivo)
-- --------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.orders_create_v1(
  p_cliente_id bigint,
  p_metodo_pago_id bigint,
  p_tipo_servicio_id bigint,
  p_turno_id bigint,
  p_propina numeric,
  p_items jsonb,
  p_client_request_id text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_order_id bigint;
  v_item jsonb;
  v_mod jsonb;
  v_producto_id bigint;
  v_variante_id bigint;
  v_nombre_producto text;
  v_default_nombre text;
  v_cantidad int;
  v_precio numeric(10, 2);
  v_mod_id bigint;
  v_mod_nombre text;
  v_mod_qty int;
  v_mod_precio numeric(10, 2);
  v_mods_unit_total numeric(10, 2) := 0;
  v_final_unit_price numeric(10, 2);
  v_line_total numeric(10, 2);
  v_order_item_id bigint;
  v_items_total numeric(10, 2) := 0;
  v_nota text;
  v_propina numeric(10, 2);
BEGIN
  -- 1. Exigir sesion autenticada Y perfil de staff activo (Fase 2 RBAC)
  IF (SELECT auth.uid()) IS NULL OR NOT privado.es_staff_activo() THEN
    RAISE EXCEPTION 'Permisos de personal activo requeridos para crear órdenes en POS.'
      USING ERRCODE = '42501';
  END IF;

  -- 2. Idempotencia por client_request_id
  IF p_client_request_id IS NOT NULL AND pg_catalog.btrim(p_client_request_id) <> '' THEN
    SELECT o.id INTO v_order_id
    FROM public.orders o
    WHERE o.client_request_id = p_client_request_id
    LIMIT 1;

    IF FOUND THEN
      RETURN jsonb_build_object(
        'status', 'success',
        'order_id', v_order_id,
        'total', COALESCE((SELECT o2.total FROM public.orders o2 WHERE o2.id = v_order_id), 0)
      );
    END IF;
  END IF;

  -- 2b. Validar propina no negativa (Fase 1.5)
  v_propina := COALESCE(p_propina, 0);
  IF v_propina < 0 THEN
    RETURN jsonb_build_object(
      'status', 'validation_error',
      'error_code', 'INVALID_TIP'
    );
  END IF;

  -- 3. Validar arreglo de items y cantidades
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'order must contain at least one item';
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    IF (v_item ->> 'cantidad') IS NULL OR (v_item ->> 'cantidad')::int <= 0 THEN
      RAISE EXCEPTION 'invalid quantity';
    END IF;
  END LOOP;

  -- 4. Crear cabecera de orden base
  INSERT INTO public.orders (
    cliente_id, metodo_pago_id, tipo_servicio_id, turno_id, propina, total, estado_pedido, estado_pago, client_request_id
  )
  VALUES (
    p_cliente_id, p_metodo_pago_id, p_tipo_servicio_id, p_turno_id, v_propina, 0, 'pendiente', 'pendiente', p_client_request_id
  )
  RETURNING id INTO v_order_id;

  -- 5. Procesar e insertar items y modificadores validando precios y disponibilidad reales en BD
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_cantidad := COALESCE((v_item->>'cantidad')::int, 1);
    v_nombre_producto := NULLIF(pg_catalog.btrim(COALESCE(v_item->>'nombre_producto', '')), '');
    v_nota := (v_item->>'nota')::text;
    v_precio := NULL;
    v_producto_id := NULL;
    v_variante_id := NULL;
    v_default_nombre := NULL;

    IF v_item ? 'variante_id'
       AND (v_item->>'variante_id') IS NOT NULL
       AND pg_catalog.btrim(v_item->>'variante_id') <> '' THEN
      v_variante_id := (v_item->>'variante_id')::bigint;

      SELECT
        GREATEST(0::numeric, pv.precio - COALESCE(pv.descuento, 0::numeric)),
        pv.producto_id,
        p.nombre || ' - ' || pv.nombre
      INTO v_precio, v_producto_id, v_default_nombre
      FROM public.producto_variantes pv
      JOIN public.productos p ON p.id = pv.producto_id
      WHERE pv.id = v_variante_id
        AND pv.disponible = true
        AND p.disponible = true;

      IF v_nombre_producto IS NULL THEN
        v_nombre_producto := v_default_nombre;
      END IF;
    ELSE
      v_producto_id := (v_item->>'producto_id')::bigint;

      SELECT
        GREATEST(0::numeric, p.precio - COALESCE(p.descuento, 0::numeric)),
        p.nombre
      INTO v_precio, v_default_nombre
      FROM public.productos p
      WHERE p.id = v_producto_id
        AND p.disponible = true;

      IF v_nombre_producto IS NULL THEN
        v_nombre_producto := v_default_nombre;
      END IF;
    END IF;

    IF v_precio IS NULL THEN
      DELETE FROM public.orders WHERE id = v_order_id;
      RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'PRODUCT_NOT_AVAILABLE');
    END IF;

    v_mods_unit_total := 0;
    IF v_item ? 'modificadores' AND jsonb_typeof(v_item->'modificadores') = 'array' THEN
      FOR v_mod IN SELECT * FROM jsonb_array_elements(v_item->'modificadores')
      LOOP
        v_mod_qty := COALESCE((v_mod->>'cantidad')::int, 1);
        IF v_mod_qty <= 0 THEN
          RAISE EXCEPTION 'invalid modifier quantity';
        END IF;

        v_mod_id := NULL;
        v_mod_precio := NULL;
        v_mod_nombre := NULL;

        IF (v_mod->>'modificador_id') IS NOT NULL AND (v_mod->>'modificador_id') ~ '^[0-9]+$' THEN
          SELECT md.id, md.nombre, GREATEST(0::numeric, md.precio - COALESCE(md.descuento, 0::numeric))
          INTO v_mod_id, v_mod_nombre, v_mod_precio
          FROM public.modificadores md
          WHERE md.id = (v_mod->>'modificador_id')::bigint AND md.disponible = true;
        ELSIF NULLIF(pg_catalog.btrim(COALESCE(v_mod->>'nombre_modificador', '')), '') IS NOT NULL THEN
          SELECT md.id, md.nombre, GREATEST(0::numeric, md.precio - COALESCE(md.descuento, 0::numeric))
          INTO v_mod_id, v_mod_nombre, v_mod_precio
          FROM public.modificadores md
          WHERE pg_catalog.lower(md.nombre) = pg_catalog.lower(pg_catalog.btrim(v_mod->>'nombre_modificador'))
            AND md.disponible = true
          ORDER BY md.id LIMIT 1;
        END IF;

        IF v_mod_id IS NULL OR v_mod_precio IS NULL THEN
          DELETE FROM public.orders WHERE id = v_order_id;
          RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'PRODUCT_NOT_AVAILABLE');
        END IF;

        v_mods_unit_total := v_mods_unit_total + (v_mod_qty * v_mod_precio);
      END LOOP;
    END IF;

    v_final_unit_price := v_precio + v_mods_unit_total;
    v_line_total := v_cantidad * v_final_unit_price;

    INSERT INTO public.order_items (
      order_id, producto_id, variante_id, nombre_producto, cantidad, precio_unitario, total, nota, estado
    )
    VALUES (
      v_order_id, v_producto_id, v_variante_id, v_nombre_producto, v_cantidad, v_final_unit_price, v_line_total, v_nota, 'activo'
    )
    RETURNING id INTO v_order_item_id;

    IF v_item ? 'modificadores' AND jsonb_typeof(v_item->'modificadores') = 'array' THEN
      FOR v_mod IN SELECT * FROM jsonb_array_elements(v_item->'modificadores')
      LOOP
        v_mod_qty := COALESCE((v_mod->>'cantidad')::int, 1);

        IF (v_mod->>'modificador_id') IS NOT NULL AND (v_mod->>'modificador_id') ~ '^[0-9]+$' THEN
          SELECT md.id, md.nombre, GREATEST(0::numeric, md.precio - COALESCE(md.descuento, 0::numeric))
          INTO v_mod_id, v_mod_nombre, v_mod_precio
          FROM public.modificadores md
          WHERE md.id = (v_mod->>'modificador_id')::bigint AND md.disponible = true;
        ELSE
          SELECT md.id, md.nombre, GREATEST(0::numeric, md.precio - COALESCE(md.descuento, 0::numeric))
          INTO v_mod_id, v_mod_nombre, v_mod_precio
          FROM public.modificadores md
          WHERE pg_catalog.lower(md.nombre) = pg_catalog.lower(pg_catalog.btrim(v_mod->>'nombre_modificador'))
            AND md.disponible = true
          ORDER BY md.id LIMIT 1;
        END IF;

        INSERT INTO public.order_item_modificadores (
          order_item_id, modificador_id, nombre_modificador, cantidad, precio_unitario
        )
        VALUES (
          v_order_item_id,
          v_mod_id,
          COALESCE(NULLIF(pg_catalog.btrim(COALESCE(v_mod->>'nombre_modificador', '')), ''), v_mod_nombre),
          v_mod_qty,
          v_mod_precio
        );
      END LOOP;
    END IF;
  END LOOP;

  -- 6. Calcular total final de items y confirmar orden
  SELECT COALESCE(SUM(oi.total), 0) INTO v_items_total
  FROM public.order_items oi
  WHERE oi.order_id = v_order_id
    AND COALESCE(oi.estado, 'activo') <> 'cancelado';

  UPDATE public.orders
  SET total = v_items_total + v_propina,
      estado_pedido = 'confirmado'
  WHERE id = v_order_id;

  RETURN jsonb_build_object(
    'status', 'success',
    'order_id', v_order_id,
    'total', v_items_total + v_propina
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.accept_order_request(
  p_request_id bigint,
  p_metodo_pago_id bigint,
  p_turno_id bigint DEFAULT NULL::bigint
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_req record;
  v_order_id bigint;
  v_numero_orden int;
  v_item record;
  v_new_item_id bigint;
  v_mod record;
  v_final_metodo_pago_id bigint;
BEGIN
  -- 1. Exigir sesion autenticada Y perfil de staff activo (Fase 2 RBAC)
  IF (SELECT auth.uid()) IS NULL OR NOT privado.es_staff_activo() THEN
    RAISE EXCEPTION 'Permisos de personal activo requeridos para aceptar solicitudes de pedido.'
      USING ERRCODE = '42501';
  END IF;

  -- 2. Bloqueo exclusivo de fila
  SELECT * INTO v_req
  FROM public.order_requests
  WHERE id = p_request_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'error', 'message', 'Solicitud no encontrada con ID: ' || p_request_id);
  END IF;

  IF v_req.estado <> 'pending' THEN
    RETURN jsonb_build_object(
      'status', 'error',
      'message', 'La solicitud ya fue procesada o cancelada previamente (estado actual: ' || v_req.estado || ')'
    );
  END IF;

  v_final_metodo_pago_id := COALESCE(p_metodo_pago_id, v_req.metodo_pago_id);

  -- 3. Insertar orden oficial
  INSERT INTO public.orders (
    cliente_id, fecha_creacion, total, propina, estado_pedido, estado_pago,
    metodo_pago_id, tipo_servicio_id, turno_id, nota_general, numero_mesa,
    direccion_entrega, referencias, latitude, longitude, accuracy, client_request_id
  )
  VALUES (
    v_req.cliente_id, now(), v_req.total, 0, 'confirmado', 'pendiente',
    v_final_metodo_pago_id, v_req.tipo_servicio_id, p_turno_id, v_req.nota_general, v_req.numero_mesa,
    v_req.direccion_entrega, v_req.referencias, v_req.latitude, v_req.longitude, v_req.accuracy, v_req.request_code
  )
  RETURNING id, numero_orden INTO v_order_id, v_numero_orden;

  -- 4. Copiar items y modificadores preservando snapshot
  FOR v_item IN
    SELECT * FROM public.order_request_items WHERE request_id = p_request_id ORDER BY id ASC
  LOOP
    INSERT INTO public.order_items (
      order_id, producto_id, variante_id, nombre_producto, cantidad, precio_unitario, total, nota, estado
    )
    VALUES (
      v_order_id, v_item.producto_id, v_item.variante_id, v_item.nombre_producto,
      v_item.cantidad, v_item.precio_unitario, v_item.total, v_item.nota, 'activo'
    )
    RETURNING id INTO v_new_item_id;

    FOR v_mod IN
      SELECT * FROM public.order_request_item_modificadores WHERE request_item_id = v_item.id ORDER BY id ASC
    LOOP
      INSERT INTO public.order_item_modificadores (
        order_item_id, modificador_id, nombre_modificador, cantidad, precio_unitario
      )
      VALUES (
        v_new_item_id, v_mod.modificador_id, v_mod.nombre_modificador, v_mod.cantidad, v_mod.precio_unitario
      );
    END LOOP;
  END LOOP;

  -- 5. Marcar solicitud como aceptada
  UPDATE public.order_requests
  SET estado = 'accepted', accepted_at = now()
  WHERE id = p_request_id;

  RETURN jsonb_build_object(
    'status', 'success',
    'order_id', v_order_id,
    'numero_orden', v_numero_orden,
    'request_code', v_req.request_code
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.orders_create_v1(bigint, bigint, bigint, bigint, numeric, jsonb, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.orders_create_v1(bigint, bigint, bigint, bigint, numeric, jsonb, text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.accept_order_request(bigint, bigint, bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.accept_order_request(bigint, bigint, bigint) TO authenticated, service_role;

COMMIT;
