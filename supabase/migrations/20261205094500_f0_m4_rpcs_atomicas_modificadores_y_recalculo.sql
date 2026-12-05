-- ======================================================================================
-- MIGRACIÓN: F0-M4 — Motor de Modificadores, Refactor orders_create_v1 y RPCs Atómicas
-- DESCRIPCIÓN:
--   1. Crea privado.validar_modificadores_item() (DRY: pertenencia, disponibilidad,
--      cantidad_maxima, obligatoriedad, RADIO y min/max de modificador_categorias).
--   2. Instala trigger defensivo trg_recalcular_total_orden_items (mantiene orders.total
--      cuadrado ante cambios en order_items) y optimiza trigger_confirmar_orden.
--   3. Refactoriza orders_create_v1 con pre-validación previa al INSERT (0 huecos en
--      numero_orden, 1 evento 'orden_creada', 0 UPDATE falsos, ticket correcto, soporte
--      retrocompatible de 7 args + 4 opcionales DEFAULT NULL para nota/mesa/dir/ref).
--   4. Endurece create_public_order_request_v1 (delega modificadores al validador
--      central, evita doble lectura de catálogo y normaliza dígitos de teléfono) y
--      accept_order_request (valida metodo_pago_id e inserta ticket).
--   5. Crea RPCs atómicas agregar_items_orden_v1, ajustar_cantidad_item_orden_v1 y
--      cancelar_item_orden_v1, más privado.expirar_solicitudes_web_vencidas().
-- ======================================================================================

BEGIN;

-- 1. Validador centralizado de modificadores y reglas de modificador_categorias (DRY)
CREATE OR REPLACE FUNCTION privado.validar_modificadores_item(
  p_producto_id bigint,
  p_modificadores jsonb,
  p_exigir_visibles boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  c_max_mods_per_item constant int := 15;
  c_max_mod_qty constant int := 10;
  v_mod jsonb;
  v_mod_id bigint;
  v_mod_nombre text;
  v_mod_cat_id bigint;
  v_mod_qty int;
  v_mod_price numeric(12,2);
  v_mod_max_allowed int;
  v_mods_total numeric(12,2) := 0;
  v_resueltos jsonb := '[]'::jsonb;
  v_rule record;
BEGIN
  IF p_modificadores IS NOT NULL AND jsonb_typeof(p_modificadores) <> 'null' THEN
    IF jsonb_typeof(p_modificadores) <> 'array' THEN
      RETURN jsonb_build_object('ok', false, 'error_code', 'INVALID_MODIFIERS_FORMAT', 'message', 'Formato de modificadores inválido.');
    END IF;

    IF jsonb_array_length(p_modificadores) > c_max_mods_per_item THEN
      RETURN jsonb_build_object('ok', false, 'error_code', 'MAX_MODIFIERS_EXCEEDED', 'message', 'Se excedió el límite de modificadores por producto.');
    END IF;

    FOR v_mod IN SELECT * FROM jsonb_array_elements(p_modificadores) LOOP
      IF jsonb_typeof(v_mod) <> 'object' THEN
        RETURN jsonb_build_object('ok', false, 'error_code', 'INVALID_MODIFIERS_FORMAT', 'message', 'Elemento de modificador inválido.');
      END IF;

      IF (v_mod->>'cantidad') IS NOT NULL AND (v_mod->>'cantidad') !~ '^[0-9]+$' THEN
        RETURN jsonb_build_object('ok', false, 'error_code', 'INVALID_MODIFIER_QUANTITY', 'message', 'Cantidad de modificador inválida.');
      END IF;

      v_mod_qty := COALESCE((v_mod->>'cantidad')::int, 1);
      IF v_mod_qty < 1 OR v_mod_qty > c_max_mod_qty THEN
        RETURN jsonb_build_object('ok', false, 'error_code', 'INVALID_MODIFIER_QUANTITY', 'message', 'Cantidad de modificador fuera de rango.');
      END IF;

      v_mod_id := NULL;
      IF COALESCE(v_mod->>'modificador_id', v_mod->>'id') ~ '^[0-9]+$' THEN
        SELECT md.id,
               md.nombre,
               md.categoria_id,
               GREATEST(0::numeric, md.precio - COALESCE(md.descuento, 0::numeric)),
               LEAST(c_max_mod_qty, COALESCE(pm.cantidad_maxima, md.cantidad_maxima, c_max_mod_qty))
        INTO v_mod_id, v_mod_nombre, v_mod_cat_id, v_mod_price, v_mod_max_allowed
        FROM public.modificadores md
        JOIN public.producto_modificadores pm
          ON pm.modificador_id = md.id AND pm.producto_id = p_producto_id
        WHERE md.id = COALESCE(v_mod->>'modificador_id', v_mod->>'id')::bigint
          AND md.disponible = true
          AND (NOT p_exigir_visibles OR md.visible = true);
      ELSIF NULLIF(pg_catalog.btrim(COALESCE(v_mod->>'nombre_modificador', v_mod->>'nombre', '')), '') IS NOT NULL THEN
        SELECT md.id,
               md.nombre,
               md.categoria_id,
               GREATEST(0::numeric, md.precio - COALESCE(md.descuento, 0::numeric)),
               LEAST(c_max_mod_qty, COALESCE(pm.cantidad_maxima, md.cantidad_maxima, c_max_mod_qty))
        INTO v_mod_id, v_mod_nombre, v_mod_cat_id, v_mod_price, v_mod_max_allowed
        FROM public.modificadores md
        JOIN public.producto_modificadores pm
          ON pm.modificador_id = md.id AND pm.producto_id = p_producto_id
        WHERE pg_catalog.lower(md.nombre) = pg_catalog.lower(pg_catalog.btrim(COALESCE(v_mod->>'nombre_modificador', v_mod->>'nombre')))
          AND md.disponible = true
          AND (NOT p_exigir_visibles OR md.visible = true)
        ORDER BY md.id ASC
        LIMIT 1;
      END IF;

      IF v_mod_id IS NULL THEN
        RETURN jsonb_build_object('ok', false, 'error_code', 'MODIFIER_NOT_AVAILABLE', 'message', 'Modificador no disponible o no asignado a este producto.');
      END IF;

      IF v_mod_qty > v_mod_max_allowed THEN
        RETURN jsonb_build_object('ok', false, 'error_code', 'MODIFIER_MAX_EXCEEDED', 'message', 'Cantidad de modificador supera el máximo permitido.');
      END IF;

      v_mods_total := v_mods_total + (v_mod_qty * v_mod_price);
      v_resueltos := v_resueltos || jsonb_build_array(
        jsonb_build_object(
          'modificador_id', v_mod_id,
          'categoria_id', v_mod_cat_id,
          'nombre_modificador', v_mod_nombre,
          'cantidad', v_mod_qty,
          'precio_unitario', v_mod_price
        )
      );
    END LOOP;
  END IF;

  -- Validar reglas por grupo (modificador_categorias) asociadas a modificadores disponibles del producto
  FOR v_rule IN
    WITH grupos_producto AS (
      SELECT DISTINCT mc.id, mc.nombre, mc.tipo_seleccion, mc.min_selections, mc.max_selections, mc.obligatorio
      FROM public.producto_modificadores pm
      JOIN public.modificadores md ON md.id = pm.modificador_id
      JOIN public.modificador_categorias mc ON mc.id = md.categoria_id
      WHERE pm.producto_id = p_producto_id
        AND md.disponible = true
        AND (NOT p_exigir_visibles OR (md.visible = true AND mc.visible = true))
    ),
    selecciones AS (
      SELECT (elem->>'categoria_id')::bigint AS categoria_id,
             COALESCE(SUM((elem->>'cantidad')::int), 0) AS total_unidades
      FROM jsonb_array_elements(v_resueltos) elem
      WHERE elem->>'categoria_id' IS NOT NULL
      GROUP BY 1
    )
    SELECT gp.*,
           COALESCE(s.total_unidades, 0) AS total_unidades
    FROM grupos_producto gp
    LEFT JOIN selecciones s ON s.categoria_id = gp.id
  LOOP
    IF v_rule.obligatorio AND v_rule.total_unidades < GREATEST(1, v_rule.min_selections) THEN
      RETURN jsonb_build_object(
        'ok', false,
        'error_code', 'MODIFIER_GROUP_REQUIRED',
        'message', format('Debes elegir al menos %s opción(es) en "%s".', GREATEST(1, v_rule.min_selections), v_rule.nombre)
      );
    END IF;

    IF NOT v_rule.obligatorio AND v_rule.total_unidades > 0 AND v_rule.total_unidades < v_rule.min_selections THEN
      RETURN jsonb_build_object(
        'ok', false,
        'error_code', 'MODIFIER_MIN_NOT_MET',
        'message', format('Debes elegir al menos %s opción(es) en "%s".', v_rule.min_selections, v_rule.nombre)
      );
    END IF;

    IF v_rule.tipo_seleccion = 'RADIO' AND v_rule.total_unidades > 1 THEN
      RETURN jsonb_build_object(
        'ok', false,
        'error_code', 'MODIFIER_RADIO_EXCEEDED',
        'message', format('Solo puedes elegir 1 opción en "%s".', v_rule.nombre)
      );
    END IF;

    IF v_rule.total_unidades > v_rule.max_selections THEN
      RETURN jsonb_build_object(
        'ok', false,
        'error_code', 'MODIFIER_MAX_EXCEEDED',
        'message', format('Máximo %s selecciones permitidas en "%s".', v_rule.max_selections, v_rule.nombre)
      );
    END IF;
  END LOOP;

  RETURN jsonb_build_object(
    'ok', true,
    'mods_unit_total', v_mods_total,
    'mods_resueltos', v_resueltos
  );
END;
$function$;

REVOKE ALL ON FUNCTION privado.validar_modificadores_item(bigint, jsonb, boolean) FROM PUBLIC, anon, authenticated;

-- 2. Auditoría extendida de order_items con motivo opcional + Trigger automático de recálculo de orders.total
CREATE OR REPLACE FUNCTION privado.registrar_auditoria_order_items()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_actor uuid := privado.resolver_actor_usuario_id();
  v_motivo text := NULLIF(pg_catalog.btrim(COALESCE(pg_catalog.current_setting('app.item_reason', true), '')), '');
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.estado IS DISTINCT FROM OLD.estado
       OR NEW.cantidad IS DISTINCT FROM OLD.cantidad
       OR NEW.total IS DISTINCT FROM OLD.total THEN
      INSERT INTO public.eventos_pedido (order_id, tipo_evento, estado_anterior, estado_nuevo, actor_usuario_id, detalles)
      VALUES (
        NEW.order_id,
        CASE WHEN NEW.estado = 'cancelado' AND OLD.estado IS DISTINCT FROM 'cancelado' THEN 'item_cancelado' ELSE 'item_ajustado' END,
        OLD.estado,
        NEW.estado,
        v_actor,
        jsonb_strip_nulls(jsonb_build_object(
          'order_item_id', NEW.id,
          'nombre_producto', NEW.nombre_producto,
          'cantidad_anterior', OLD.cantidad,
          'cantidad_nueva', NEW.cantidad,
          'total_anterior', OLD.total,
          'total_nuevo', NEW.total,
          'motivo', v_motivo
        ))
      );

      IF NEW.estado = 'cancelado' AND OLD.estado IS DISTINCT FROM 'cancelado' THEN
        INSERT INTO public.registros_auditoria (tabla, registro_id, accion, actor_usuario_id, datos_anteriores, datos_nuevos)
        VALUES ('order_items', NEW.id::text, 'UPDATE', v_actor, to_jsonb(OLD), to_jsonb(NEW));
      END IF;
    END IF;
    RETURN NEW;
  ELSIF TG_OP = 'DELETE' THEN
    INSERT INTO public.registros_auditoria (tabla, registro_id, accion, actor_usuario_id, datos_anteriores, datos_nuevos)
    VALUES ('order_items', OLD.id::text, 'DELETE', v_actor, to_jsonb(OLD), NULL);
    RETURN OLD;
  END IF;
  RETURN NULL;
END;
$function$;

REVOKE ALL ON FUNCTION privado.registrar_auditoria_order_items() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.recalcular_total_orden_desde_items()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_target_order_id bigint := COALESCE(NEW.order_id, OLD.order_id);
  v_items_sum numeric(12,2);
BEGIN
  SELECT COALESCE(SUM(oi.total), 0)
  INTO v_items_sum
  FROM public.order_items oi
  WHERE oi.order_id = v_target_order_id
    AND COALESCE(oi.estado, 'activo') <> 'cancelado';

  UPDATE public.orders o
  SET total = GREATEST(0, v_items_sum + COALESCE(o.propina, 0))
  WHERE o.id = v_target_order_id
    AND o.total IS DISTINCT FROM GREATEST(0, v_items_sum + COALESCE(o.propina, 0));

  RETURN COALESCE(NEW, OLD);
END;
$function$;

REVOKE ALL ON FUNCTION public.recalcular_total_orden_desde_items() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_recalcular_total_orden_items ON public.order_items;
CREATE TRIGGER trg_recalcular_total_orden_items
  AFTER UPDATE OF estado, cantidad, total OR DELETE ON public.order_items
  FOR EACH ROW EXECUTE FUNCTION public.recalcular_total_orden_desde_items();

DROP TRIGGER IF EXISTS trigger_confirmar_orden ON public.order_items;
CREATE TRIGGER trigger_confirmar_orden
  AFTER INSERT ON public.order_items
  FOR EACH ROW
  WHEN (COALESCE(NEW.estado, 'activo') = 'activo')
  EXECUTE FUNCTION public.confirmar_orden_al_agregar_item();

-- 3. Refactor atómico de public.orders_create_v1 (11 params) + wrapper retrocompatible (7 params):
--    Pre-valida todo ANTES de insertar en public.orders (0 huecos en numero_orden, 1 evento limpio)
CREATE OR REPLACE FUNCTION public.orders_create_v1(
  p_cliente_id bigint,
  p_metodo_pago_id bigint,
  p_tipo_servicio_id bigint,
  p_turno_id bigint,
  p_propina numeric,
  p_items jsonb,
  p_client_request_id text,
  p_nota_general text,
  p_numero_mesa text,
  p_direccion_entrega text,
  p_referencias text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_order_id bigint;
  v_numero_orden int;
  v_existing_total numeric(12,2);
  v_propina numeric(12,2);
  v_item jsonb;
  v_mod_elem jsonb;
  v_cantidad int;
  v_producto_id bigint;
  v_variante_id bigint;
  v_nombre_producto text;
  v_default_nombre text;
  v_precio numeric(12,2);
  v_nota text;
  v_val_mods jsonb;
  v_mods_unit_total numeric(12,2);
  v_unit_price numeric(12,2);
  v_line_total numeric(12,2);
  v_items_total numeric(12,2) := 0;
  v_lineas_resueltas jsonb := '[]'::jsonb;
  v_linea jsonb;
  v_order_item_id bigint;
BEGIN
  IF (SELECT auth.uid()) IS NULL OR NOT (SELECT privado.es_staff_activo()) THEN
    RAISE EXCEPTION 'Permisos de personal activo requeridos para crear órdenes en POS.' USING ERRCODE = '42501';
  END IF;

  IF p_client_request_id IS NOT NULL AND pg_catalog.btrim(p_client_request_id) <> '' THEN
    SELECT o.id, o.numero_orden, o.total INTO v_order_id, v_numero_orden, v_existing_total
    FROM public.orders o
    WHERE o.client_request_id = p_client_request_id
    LIMIT 1;

    IF FOUND THEN
      RETURN jsonb_build_object(
        'status', 'success',
        'order_id', v_order_id,
        'numero_orden', v_numero_orden,
        'total', COALESCE(v_existing_total, 0)
      );
    END IF;
  END IF;

  v_propina := COALESCE(p_propina, 0);
  IF v_propina < 0 THEN
    RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_TIP', 'message', 'La propina no puede ser negativa.');
  END IF;

  IF p_metodo_pago_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.metodos_pago mp WHERE mp.id = p_metodo_pago_id) THEN
    RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'PAYMENT_METHOD_INVALID', 'message', 'Método de pago inválido.');
  END IF;

  IF p_tipo_servicio_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.tipos_servicio ts WHERE ts.id = p_tipo_servicio_id) THEN
    RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'SERVICE_TYPE_INVALID', 'message', 'Tipo de servicio inválido.');
  END IF;

  IF p_cliente_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.clientes c WHERE c.id = p_cliente_id) THEN
    RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'CLIENT_NOT_FOUND', 'message', 'El cliente seleccionado no existe.');
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'EMPTY_ORDER', 'message', 'La orden debe contener al menos un producto.');
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    IF jsonb_typeof(v_item) <> 'object' THEN
      RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_ITEM_FORMAT', 'message', 'Formato de producto inválido.');
    END IF;

    IF (v_item->>'cantidad') IS NULL OR (v_item->>'cantidad') !~ '^[0-9]+$' OR (v_item->>'cantidad')::int <= 0 THEN
      RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_QUANTITY', 'message', 'Cantidad de producto inválida.');
    END IF;

    v_cantidad := (v_item->>'cantidad')::int;
    v_nombre_producto := NULLIF(pg_catalog.btrim(COALESCE(v_item->>'nombre_producto', '')), '');
    v_nota := NULLIF(pg_catalog.btrim(COALESCE(v_item->>'nota', '')), '');
    v_precio := NULL;
    v_producto_id := NULL;
    v_variante_id := NULL;

    IF COALESCE(v_item->>'variante_id', v_item->'variante'->>'id', '') ~ '^[0-9]+$' THEN
      v_variante_id := COALESCE(v_item->>'variante_id', v_item->'variante'->>'id')::bigint;
      SELECT GREATEST(0::numeric, pv.precio - COALESCE(pv.descuento, 0::numeric)),
             pv.producto_id,
             p.nombre || ' - ' || pv.nombre
      INTO v_precio, v_producto_id, v_default_nombre
      FROM public.producto_variantes pv
      JOIN public.productos p ON p.id = pv.producto_id
      WHERE pv.id = v_variante_id AND pv.disponible = true AND p.disponible = true;
    ELSIF COALESCE(v_item->>'producto_id', v_item->>'product_id', '') ~ '^[0-9]+$' THEN
      v_producto_id := COALESCE(v_item->>'producto_id', v_item->>'product_id')::bigint;
      SELECT GREATEST(0::numeric, p.precio - COALESCE(p.descuento, 0::numeric)),
             p.nombre
      INTO v_precio, v_default_nombre
      FROM public.productos p
      WHERE p.id = v_producto_id AND p.price_type = 'simple' AND p.disponible = true;
    END IF;

    IF v_precio IS NULL OR v_producto_id IS NULL THEN
      RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'PRODUCT_NOT_AVAILABLE', 'message', 'Producto o variante agotado o inválido.');
    END IF;

    v_val_mods := privado.validar_modificadores_item(v_producto_id, v_item->'modificadores', false);
    IF NOT COALESCE((v_val_mods->>'ok')::boolean, false) THEN
      RETURN jsonb_build_object(
        'status', 'validation_error',
        'error_code', v_val_mods->>'error_code',
        'message', v_val_mods->>'message'
      );
    END IF;

    v_mods_unit_total := (v_val_mods->>'mods_unit_total')::numeric(12,2);
    v_unit_price := v_precio + v_mods_unit_total;
    v_line_total := v_cantidad * v_unit_price;
    v_items_total := v_items_total + v_line_total;

    v_lineas_resueltas := v_lineas_resueltas || jsonb_build_array(
      jsonb_build_object(
        'producto_id', v_producto_id,
        'variante_id', v_variante_id,
        'nombre_producto', COALESCE(v_nombre_producto, v_default_nombre),
        'cantidad', v_cantidad,
        'precio_unitario', v_unit_price,
        'total', v_line_total,
        'nota', v_nota,
        'modificadores', v_val_mods->'mods_resueltos'
      )
    );
  END LOOP;

  INSERT INTO public.orders (
    cliente_id, metodo_pago_id, tipo_servicio_id, turno_id, propina, total,
    estado_pedido, estado_pago, client_request_id,
    nota_general, numero_mesa, direccion_entrega, referencias
  )
  VALUES (
    p_cliente_id, p_metodo_pago_id, p_tipo_servicio_id, p_turno_id, v_propina, v_items_total + v_propina,
    'confirmado', 'pendiente', p_client_request_id,
    NULLIF(pg_catalog.btrim(COALESCE(p_nota_general, '')), ''),
    NULLIF(pg_catalog.btrim(COALESCE(p_numero_mesa, '')), ''),
    NULLIF(pg_catalog.btrim(COALESCE(p_direccion_entrega, '')), ''),
    NULLIF(pg_catalog.btrim(COALESCE(p_referencias, '')), '')
  )
  RETURNING id, numero_orden INTO v_order_id, v_numero_orden;

  FOR v_linea IN SELECT * FROM jsonb_array_elements(v_lineas_resueltas) LOOP
    INSERT INTO public.order_items (
      order_id, producto_id, variante_id, nombre_producto, cantidad, precio_unitario, total, nota, estado
    )
    VALUES (
      v_order_id,
      (v_linea->>'producto_id')::bigint,
      NULLIF(v_linea->>'variante_id', '')::bigint,
      v_linea->>'nombre_producto',
      (v_linea->>'cantidad')::int,
      (v_linea->>'precio_unitario')::numeric(12,2),
      (v_linea->>'total')::numeric(12,2),
      v_linea->>'nota',
      'activo'
    )
    RETURNING id INTO v_order_item_id;

    FOR v_mod_elem IN SELECT * FROM jsonb_array_elements(v_linea->'modificadores') LOOP
      INSERT INTO public.order_item_modificadores (
        order_item_id, modificador_id, nombre_modificador, cantidad, precio_unitario
      )
      VALUES (
        v_order_item_id,
        (v_mod_elem->>'modificador_id')::bigint,
        v_mod_elem->>'nombre_modificador',
        (v_mod_elem->>'cantidad')::int,
        (v_mod_elem->>'precio_unitario')::numeric(12,2)
      );
    END LOOP;
  END LOOP;

  INSERT INTO public.tickets (order_id, tipo, impreso)
  VALUES (v_order_id, CASE WHEN p_tipo_servicio_id = 1 THEN 'ticket_cocina' ELSE 'ticket_llevar' END, false);

  RETURN jsonb_build_object(
    'status', 'success',
    'order_id', v_order_id,
    'numero_orden', v_numero_orden,
    'total', v_items_total + v_propina
  );
END;
$function$;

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
BEGIN
  RETURN public.orders_create_v1(
    p_cliente_id, p_metodo_pago_id, p_tipo_servicio_id, p_turno_id, p_propina, p_items, p_client_request_id,
    NULL::text, NULL::text, NULL::text, NULL::text
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.orders_create_v1(bigint, bigint, bigint, bigint, numeric, jsonb, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.orders_create_v1(bigint, bigint, bigint, bigint, numeric, jsonb, text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.orders_create_v1(bigint, bigint, bigint, bigint, numeric, jsonb, text, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.orders_create_v1(bigint, bigint, bigint, bigint, numeric, jsonb, text, text, text, text, text) TO authenticated, service_role;

-- 4. Refactor create_public_order_request_v1 (delega modificadores, sin doble lectura de catálogo, teléfono normalizado)
CREATE OR REPLACE FUNCTION public.create_public_order_request_v1(
  p_client_info jsonb DEFAULT '{}'::jsonb,
  p_tipo_servicio_id bigint DEFAULT NULL::bigint,
  p_numero_mesa text DEFAULT NULL::text,
  p_direccion_entrega text DEFAULT NULL::text,
  p_referencias text DEFAULT NULL::text,
  p_nota_general text DEFAULT NULL::text,
  p_metodo_pago_id bigint DEFAULT NULL::bigint,
  p_location jsonb DEFAULT NULL::jsonb,
  p_items jsonb DEFAULT '[]'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  c_max_items constant int := 30;
  c_max_item_qty constant int := 25;

  v_nombre text;
  v_telefono text;
  v_telefono_digits text;
  v_email text;
  v_cliente_dir text;
  v_cliente_id bigint := NULL;

  v_numero_mesa text;
  v_direccion_entrega text;
  v_referencias text;
  v_nota_general text;
  v_final_nota text;
  v_lat numeric(10, 7) := NULL;
  v_lng numeric(10, 7) := NULL;
  v_acc numeric(10, 2) := NULL;

  v_item jsonb;
  v_mod_elem jsonb;
  v_items_count int;
  v_producto_id bigint;
  v_variante_id bigint;
  v_price_type text;
  v_prod_nombre text;
  v_var_nombre text;
  v_snapshot_nombre text;
  v_cantidad int;
  v_item_nota text;
  v_base_price numeric(12, 2);
  v_val_mods jsonb;
  v_mods_unit_total numeric(12, 2);
  v_unit_price numeric(12, 2);
  v_line_total numeric(12, 2);
  v_order_total numeric(12, 2) := 0;

  v_lineas_resueltas jsonb := '[]'::jsonb;
  v_linea jsonb;
  v_request_id bigint;
  v_request_code text;
  v_request_item_id bigint;
BEGIN
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'INVALID_ITEMS', 'message', 'El formato de los productos del pedido no es válido.');
  END IF;

  v_items_count := jsonb_array_length(p_items);
  IF v_items_count <= 0 THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'EMPTY_ORDER', 'message', 'El pedido debe contener al menos un producto.');
  END IF;

  IF v_items_count > c_max_items THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'MAX_ITEMS_EXCEEDED', 'message', 'El pedido excede el límite máximo permitido de productos por solicitud.');
  END IF;

  IF p_tipo_servicio_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.tipos_servicio ts WHERE ts.id = p_tipo_servicio_id) THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'INVALID_SERVICE_TYPE', 'message', 'El tipo de servicio seleccionado no es válido.');
  END IF;

  IF p_metodo_pago_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.metodos_pago mp WHERE mp.id = p_metodo_pago_id) THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'INVALID_PAYMENT_METHOD', 'message', 'El método de pago seleccionado no es válido.');
  END IF;

  v_nombre := NULLIF(pg_catalog.btrim(COALESCE(p_client_info->>'nombre', '')), '');
  v_telefono := NULLIF(pg_catalog.btrim(COALESCE(p_client_info->>'telefono', '')), '');
  v_email := NULLIF(pg_catalog.btrim(COALESCE(p_client_info->>'email', '')), '');
  v_cliente_dir := NULLIF(pg_catalog.btrim(COALESCE(p_client_info->>'direccion', '')), '');

  v_numero_mesa := NULLIF(pg_catalog.btrim(COALESCE(p_numero_mesa, '')), '');
  v_direccion_entrega := NULLIF(pg_catalog.btrim(COALESCE(p_direccion_entrega, '')), '');
  v_referencias := NULLIF(pg_catalog.btrim(COALESCE(p_referencias, '')), '');
  v_nota_general := NULLIF(pg_catalog.btrim(COALESCE(p_nota_general, '')), '');

  IF (v_nombre IS NOT NULL AND pg_catalog.char_length(v_nombre) > 120)
     OR (v_email IS NOT NULL AND pg_catalog.char_length(v_email) > 150)
     OR (v_cliente_dir IS NOT NULL AND pg_catalog.char_length(v_cliente_dir) > 300)
     OR (v_numero_mesa IS NOT NULL AND pg_catalog.char_length(v_numero_mesa) > 40)
     OR (v_direccion_entrega IS NOT NULL AND pg_catalog.char_length(v_direccion_entrega) > 300)
     OR (v_referencias IS NOT NULL AND pg_catalog.char_length(v_referencias) > 300)
     OR (v_nota_general IS NOT NULL AND pg_catalog.char_length(v_nota_general) > 500) THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'INVALID_INPUT_LENGTH', 'message', 'Uno o más campos de texto exceden la longitud máxima permitida.');
  END IF;

  IF v_telefono IS NOT NULL THEN
    v_telefono_digits := pg_catalog.regexp_replace(v_telefono, '[^0-9]', '', 'g');
    IF v_telefono !~ '^[+0-9() -]{7,20}$'
       OR pg_catalog.char_length(v_telefono_digits) < 7
       OR pg_catalog.char_length(v_telefono_digits) > 15 THEN
      RETURN jsonb_build_object('status', 'error', 'error_code', 'INVALID_PHONE', 'message', 'El formato del número telefónico no es válido.');
    END IF;
  END IF;

  IF p_location IS NOT NULL AND jsonb_typeof(p_location) = 'object' THEN
    IF (p_location->>'latitude') IS NOT NULL AND (p_location->>'longitude') IS NOT NULL THEN
      v_lat := (p_location->>'latitude')::numeric(10, 7);
      v_lng := (p_location->>'longitude')::numeric(10, 7);
      IF v_lat < -90 OR v_lat > 90 OR v_lng < -180 OR v_lng > 180 THEN
        RETURN jsonb_build_object('status', 'error', 'error_code', 'INVALID_LOCATION', 'message', 'Las coordenadas de ubicación no son válidas.');
      END IF;
    END IF;

    IF (p_location->>'accuracy') IS NOT NULL THEN
      v_acc := (p_location->>'accuracy')::numeric(10, 2);
      IF v_acc < 0 OR v_acc > 100000 THEN
        v_acc := NULL;
      END IF;
    END IF;
  END IF;

  -- Pre-validación y resolución en una sola pasada contra catálogo público
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    IF jsonb_typeof(v_item) <> 'object' THEN
      RETURN jsonb_build_object('status', 'error', 'error_code', 'INVALID_ITEM_FORMAT', 'message', 'El formato de uno de los productos no es válido.');
    END IF;

    IF (v_item->>'cantidad') IS NULL OR (v_item->>'cantidad') !~ '^[0-9]+$' THEN
      RETURN jsonb_build_object('status', 'error', 'error_code', 'INVALID_QUANTITY', 'message', 'La cantidad de cada producto debe ser un número entero válido.');
    END IF;

    v_cantidad := (v_item->>'cantidad')::int;
    IF v_cantidad < 1 OR v_cantidad > c_max_item_qty THEN
      RETURN jsonb_build_object('status', 'error', 'error_code', 'INVALID_QUANTITY', 'message', 'La cantidad por producto debe estar entre 1 y 25 unidades.');
    END IF;

    v_item_nota := NULLIF(pg_catalog.btrim(COALESCE(v_item->>'nota', '')), '');
    IF v_item_nota IS NOT NULL AND pg_catalog.char_length(v_item_nota) > 250 THEN
      RETURN jsonb_build_object('status', 'error', 'error_code', 'INVALID_INPUT_LENGTH', 'message', 'La nota de uno de los productos excede la longitud máxima permitida.');
    END IF;

    v_producto_id := NULL;
    IF COALESCE(v_item->>'producto_id', v_item->>'product_id', '') ~ '^[0-9]+$' THEN
      v_producto_id := COALESCE(v_item->>'producto_id', v_item->>'product_id')::bigint;
    END IF;

    v_variante_id := NULL;
    IF COALESCE(v_item->>'variante_id', v_item->'variante'->>'id', '') ~ '^[0-9]+$' THEN
      v_variante_id := COALESCE(v_item->>'variante_id', v_item->'variante'->>'id')::bigint;
    END IF;

    IF v_producto_id IS NULL THEN
      RETURN jsonb_build_object('status', 'error', 'error_code', 'PRODUCT_NOT_AVAILABLE', 'message', 'Uno o más productos seleccionados no son válidos o no están disponibles.');
    END IF;

    SELECT p.price_type,
           p.nombre,
           GREATEST(0::numeric, p.precio - COALESCE(p.descuento, 0::numeric))
    INTO v_price_type, v_prod_nombre, v_base_price
    FROM public.productos p
    LEFT JOIN public.categorias cat ON cat.id = p.categoria_id
    WHERE p.id = v_producto_id
      AND p.visible = true
      AND p.disponible = true
      AND (p.categoria_id IS NULL OR cat.visible = true);

    IF NOT FOUND THEN
      RETURN jsonb_build_object('status', 'error', 'error_code', 'PRODUCT_NOT_AVAILABLE', 'message', 'Uno o más productos seleccionados no están disponibles actualmente.');
    END IF;

    IF v_price_type = 'variants' OR v_variante_id IS NOT NULL THEN
      IF v_variante_id IS NULL THEN
        RETURN jsonb_build_object('status', 'error', 'error_code', 'VARIANT_REQUIRED', 'message', 'Debes seleccionar una variante válida para el producto.');
      END IF;

      SELECT pv.nombre,
             GREATEST(0::numeric, pv.precio - COALESCE(pv.descuento, 0::numeric))
      INTO v_var_nombre, v_base_price
      FROM public.producto_variantes pv
      WHERE pv.id = v_variante_id
        AND pv.producto_id = v_producto_id
        AND pv.disponible = true;

      IF NOT FOUND OR v_base_price IS NULL THEN
        RETURN jsonb_build_object('status', 'error', 'error_code', 'PRODUCT_NOT_AVAILABLE', 'message', 'La variante seleccionada no está disponible actualmente.');
      END IF;
      v_snapshot_nombre := v_prod_nombre || ' (' || v_var_nombre || ')';
    ELSE
      IF v_base_price IS NULL THEN
        RETURN jsonb_build_object('status', 'error', 'error_code', 'PRODUCT_NOT_AVAILABLE', 'message', 'El producto seleccionado no tiene un precio activo.');
      END IF;
      v_snapshot_nombre := v_prod_nombre;
    END IF;

    v_val_mods := privado.validar_modificadores_item(v_producto_id, v_item->'modificadores', true);
    IF NOT COALESCE((v_val_mods->>'ok')::boolean, false) THEN
      RETURN jsonb_build_object(
        'status', 'error',
        'error_code', v_val_mods->>'error_code',
        'message', v_val_mods->>'message'
      );
    END IF;

    v_mods_unit_total := (v_val_mods->>'mods_unit_total')::numeric(12,2);
    v_unit_price := v_base_price + v_mods_unit_total;
    v_line_total := v_cantidad * v_unit_price;
    v_order_total := v_order_total + v_line_total;

    v_lineas_resueltas := v_lineas_resueltas || jsonb_build_array(
      jsonb_build_object(
        'producto_id', v_producto_id,
        'variante_id', v_variante_id,
        'nombre_producto', v_snapshot_nombre,
        'cantidad', v_cantidad,
        'precio_unitario', v_unit_price,
        'total', v_line_total,
        'nota', v_item_nota,
        'modificadores', v_val_mods->'mods_resueltos'
      )
    );
  END LOOP;

  -- Upsert interno por dígitos normalizados de teléfono
  IF v_telefono IS NOT NULL THEN
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('clientes_phone:' || v_telefono_digits));

    SELECT c.id INTO v_cliente_id
    FROM public.clientes c
    WHERE pg_catalog.regexp_replace(COALESCE(c.telefono, ''), '[^0-9]', '', 'g') = v_telefono_digits
    ORDER BY c.id ASC
    LIMIT 1;

    IF v_cliente_id IS NOT NULL THEN
      UPDATE public.clientes
      SET nombre = COALESCE(v_nombre, nombre),
          email = COALESCE(v_email, email),
          direccion = COALESCE(v_cliente_dir, v_direccion_entrega, direccion)
      WHERE id = v_cliente_id;
    ELSE
      INSERT INTO public.clientes (nombre, telefono, email, direccion)
      VALUES (COALESCE(v_nombre, 'Cliente'), v_telefono, v_email, COALESCE(v_cliente_dir, v_direccion_entrega))
      RETURNING id INTO v_cliente_id;
    END IF;
  END IF;

  v_final_nota := COALESCE(v_nota_general, '');
  IF v_nombre IS NOT NULL AND v_telefono IS NULL THEN
    IF v_final_nota <> '' THEN
      v_final_nota := 'Cliente: ' || v_nombre || ' | ' || v_final_nota;
    ELSE
      v_final_nota := 'Cliente: ' || v_nombre;
    END IF;
  END IF;
  v_final_nota := NULLIF(v_final_nota, '');

  INSERT INTO public.order_requests (
    cliente_id, estado, total, nota_general, tipo_servicio_id, numero_mesa,
    direccion_entrega, referencias, metodo_pago_id, latitude, longitude, accuracy, expira_en
  )
  VALUES (
    v_cliente_id, 'pending', v_order_total, v_final_nota, p_tipo_servicio_id, v_numero_mesa,
    v_direccion_entrega, v_referencias, p_metodo_pago_id, v_lat, v_lng, v_acc, now() + interval '2 hours'
  )
  RETURNING id, request_code INTO v_request_id, v_request_code;

  FOR v_linea IN SELECT * FROM jsonb_array_elements(v_lineas_resueltas) LOOP
    INSERT INTO public.order_request_items (
      request_id, producto_id, variante_id, nombre_producto, cantidad, precio_unitario, total, nota
    )
    VALUES (
      v_request_id,
      (v_linea->>'producto_id')::bigint,
      NULLIF(v_linea->>'variante_id', '')::bigint,
      v_linea->>'nombre_producto',
      (v_linea->>'cantidad')::int,
      (v_linea->>'precio_unitario')::numeric(12,2),
      (v_linea->>'total')::numeric(12,2),
      v_linea->>'nota'
    )
    RETURNING id INTO v_request_item_id;

    FOR v_mod_elem IN SELECT * FROM jsonb_array_elements(v_linea->'modificadores') LOOP
      INSERT INTO public.order_request_item_modificadores (
        request_item_id, modificador_id, nombre_modificador, cantidad, precio_unitario
      )
      VALUES (
        v_request_item_id,
        (v_mod_elem->>'modificador_id')::bigint,
        v_mod_elem->>'nombre_modificador',
        (v_mod_elem->>'cantidad')::int,
        (v_mod_elem->>'precio_unitario')::numeric(12,2)
      );
    END LOOP;
  END LOOP;

  RETURN jsonb_build_object(
    'status', 'success',
    'request_id', v_request_id,
    'request_code', v_request_code,
    'total', v_order_total
  );
END;
$function$;

-- 5. Endurecer accept_order_request (valida metodo_pago_id e inserta ticket)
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
  IF (SELECT auth.uid()) IS NULL OR NOT (SELECT privado.es_staff_activo()) THEN
    RAISE EXCEPTION 'Permisos de personal activo requeridos para aceptar solicitudes de pedido.'
      USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_req
  FROM public.order_requests
  WHERE id = p_request_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'REQUEST_NOT_FOUND', 'message', 'Solicitud no encontrada con ID: ' || p_request_id);
  END IF;

  IF v_req.estado <> 'pending' THEN
    RETURN jsonb_build_object(
      'status', 'error',
      'error_code', 'REQUEST_NOT_PENDING',
      'message', 'La solicitud ya fue procesada o cancelada previamente (estado actual: ' || v_req.estado || ')'
    );
  END IF;

  v_final_metodo_pago_id := COALESCE(p_metodo_pago_id, v_req.metodo_pago_id);
  IF v_final_metodo_pago_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.metodos_pago mp WHERE mp.id = v_final_metodo_pago_id
  ) THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'PAYMENT_METHOD_INVALID', 'message', 'Método de pago inválido o faltante.');
  END IF;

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

  INSERT INTO public.tickets (order_id, tipo, impreso)
  VALUES (v_order_id, CASE WHEN v_req.tipo_servicio_id = 1 THEN 'ticket_cocina' ELSE 'ticket_llevar' END, false);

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

-- 6. RPCs Atómicas de edición de órdenes abiertas (eliminan llamadas partidas desde el navegador)
CREATE OR REPLACE FUNCTION public.agregar_items_orden_v1(
  p_order_id bigint,
  p_items jsonb,
  p_nota_general text DEFAULT NULL,
  p_propina numeric DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_order public.orders%ROWTYPE;
  v_item jsonb;
  v_mod_elem jsonb;
  v_cantidad int;
  v_producto_id bigint;
  v_variante_id bigint;
  v_precio numeric(12,2);
  v_default_nombre text;
  v_val_mods jsonb;
  v_unit_price numeric(12,2);
  v_line_total numeric(12,2);
  v_lineas jsonb := '[]'::jsonb;
  v_linea jsonb;
  v_order_item_id bigint;
  v_nuevo_subtotal numeric(12,2);
  v_propina_final numeric(12,2);
BEGIN
  IF (SELECT auth.uid()) IS NULL OR NOT (SELECT privado.es_staff_activo()) THEN
    RAISE EXCEPTION 'Permisos de personal activo requeridos.' USING ERRCODE = '42501';
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'EMPTY_ITEMS', 'message', 'Debes incluir al menos un producto.');
  END IF;

  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_NOT_FOUND', 'message', 'Orden no encontrada.');
  END IF;

  IF v_order.estado_pedido = 'cancelado' THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_CANCELLED', 'message', 'No se pueden agregar productos a una orden cancelada.');
  END IF;

  IF v_order.estado_pago = 'pagado' AND NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente'])) THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_ALREADY_PAID', 'message', 'La orden ya está cobrada; solicita apoyo de gerencia.');
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    IF jsonb_typeof(v_item) <> 'object' OR (v_item->>'cantidad') IS NULL OR (v_item->>'cantidad') !~ '^[0-9]+$' OR (v_item->>'cantidad')::int <= 0 THEN
      RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_QUANTITY', 'message', 'Cantidad de producto inválida.');
    END IF;

    v_cantidad := (v_item->>'cantidad')::int;
    v_precio := NULL;
    v_producto_id := NULL;
    v_variante_id := NULL;

    IF COALESCE(v_item->>'variante_id', v_item->'variante'->>'id', '') ~ '^[0-9]+$' THEN
      v_variante_id := COALESCE(v_item->>'variante_id', v_item->'variante'->>'id')::bigint;
      SELECT GREATEST(0::numeric, pv.precio - COALESCE(pv.descuento, 0::numeric)), pv.producto_id, p.nombre || ' - ' || pv.nombre
      INTO v_precio, v_producto_id, v_default_nombre
      FROM public.producto_variantes pv
      JOIN public.productos p ON p.id = pv.producto_id
      WHERE pv.id = v_variante_id AND pv.disponible = true AND p.disponible = true;
    ELSIF COALESCE(v_item->>'producto_id', v_item->>'product_id', '') ~ '^[0-9]+$' THEN
      v_producto_id := COALESCE(v_item->>'producto_id', v_item->>'product_id')::bigint;
      SELECT GREATEST(0::numeric, p.precio - COALESCE(p.descuento, 0::numeric)), p.nombre
      INTO v_precio, v_default_nombre
      FROM public.productos p
      WHERE p.id = v_producto_id AND p.price_type = 'simple' AND p.disponible = true;
    END IF;

    IF v_precio IS NULL OR v_producto_id IS NULL THEN
      RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'PRODUCT_NOT_AVAILABLE', 'message', 'Producto o variante no disponible.');
    END IF;

    v_val_mods := privado.validar_modificadores_item(v_producto_id, v_item->'modificadores', false);
    IF NOT COALESCE((v_val_mods->>'ok')::boolean, false) THEN
      RETURN jsonb_build_object('status', 'validation_error', 'error_code', v_val_mods->>'error_code', 'message', v_val_mods->>'message');
    END IF;

    v_unit_price := v_precio + (v_val_mods->>'mods_unit_total')::numeric(12,2);
    v_line_total := v_cantidad * v_unit_price;

    v_lineas := v_lineas || jsonb_build_array(jsonb_build_object(
      'producto_id', v_producto_id, 'variante_id', v_variante_id,
      'nombre_producto', COALESCE(NULLIF(pg_catalog.btrim(COALESCE(v_item->>'nombre_producto', '')), ''), v_default_nombre),
      'cantidad', v_cantidad, 'precio_unitario', v_unit_price, 'total', v_line_total,
      'nota', NULLIF(pg_catalog.btrim(COALESCE(v_item->>'nota', '')), ''),
      'modificadores', v_val_mods->'mods_resueltos'
    ));
  END LOOP;

  FOR v_linea IN SELECT * FROM jsonb_array_elements(v_lineas) LOOP
    INSERT INTO public.order_items (order_id, producto_id, variante_id, nombre_producto, cantidad, precio_unitario, total, nota, estado)
    VALUES (p_order_id, (v_linea->>'producto_id')::bigint, NULLIF(v_linea->>'variante_id','')::bigint,
            v_linea->>'nombre_producto', (v_linea->>'cantidad')::int, (v_linea->>'precio_unitario')::numeric(12,2),
            (v_linea->>'total')::numeric(12,2), v_linea->>'nota', 'activo')
    RETURNING id INTO v_order_item_id;

    FOR v_mod_elem IN SELECT * FROM jsonb_array_elements(v_linea->'modificadores') LOOP
      INSERT INTO public.order_item_modificadores (order_item_id, modificador_id, nombre_modificador, cantidad, precio_unitario)
      VALUES (v_order_item_id, (v_mod_elem->>'modificador_id')::bigint, v_mod_elem->>'nombre_modificador',
              (v_mod_elem->>'cantidad')::int, (v_mod_elem->>'precio_unitario')::numeric(12,2));
    END LOOP;
  END LOOP;

  SELECT COALESCE(SUM(oi.total), 0) INTO v_nuevo_subtotal
  FROM public.order_items oi
  WHERE oi.order_id = p_order_id AND COALESCE(oi.estado, 'activo') <> 'cancelado';

  v_propina_final := GREATEST(0, COALESCE(p_propina, v_order.propina, 0));

  UPDATE public.orders
  SET propina = v_propina_final,
      nota_general = COALESCE(NULLIF(pg_catalog.btrim(COALESCE(p_nota_general, '')), ''), nota_general),
      total = v_nuevo_subtotal + v_propina_final
  WHERE id = p_order_id;

  RETURN jsonb_build_object('status', 'success', 'order_id', p_order_id, 'total', v_nuevo_subtotal + v_propina_final);
END;
$function$;

CREATE OR REPLACE FUNCTION public.ajustar_cantidad_item_orden_v1(
  p_order_id bigint,
  p_item_id bigint,
  p_nueva_cantidad integer,
  p_motivo text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_order public.orders%ROWTYPE;
  v_item public.order_items%ROWTYPE;
  v_nuevo_total numeric(12,2);
BEGIN
  IF (SELECT auth.uid()) IS NULL OR NOT (SELECT privado.es_staff_activo()) THEN
    RAISE EXCEPTION 'Permisos de personal activo requeridos.' USING ERRCODE = '42501';
  END IF;

  IF p_nueva_cantidad IS NULL OR p_nueva_cantidad < 0 OR p_nueva_cantidad > 100 THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'INVALID_QUANTITY', 'message', 'Cantidad fuera de rango.');
  END IF;

  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_NOT_FOUND', 'message', 'Orden no encontrada.');
  END IF;

  IF v_order.estado_pago = 'pagado' AND NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente'])) THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_ALREADY_PAID', 'message', 'No puedes ajustar platillos de una orden ya cobrada sin autorización de gerencia.');
  END IF;

  SELECT * INTO v_item FROM public.order_items WHERE id = p_item_id AND order_id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ITEM_NOT_FOUND', 'message', 'Línea no encontrada en la orden.');
  END IF;

  IF p_motivo IS NOT NULL AND pg_catalog.btrim(p_motivo) <> '' THEN
    PERFORM pg_catalog.set_config('app.item_reason', pg_catalog.left(pg_catalog.btrim(p_motivo), 250), true);
  END IF;

  IF p_nueva_cantidad = 0 THEN
    UPDATE public.order_items SET estado = 'cancelado' WHERE id = p_item_id;
  ELSE
    UPDATE public.order_items
    SET cantidad = p_nueva_cantidad,
        total = p_nueva_cantidad * v_item.precio_unitario
    WHERE id = p_item_id;
  END IF;

  SELECT o.total INTO v_nuevo_total FROM public.orders o WHERE o.id = p_order_id;
  RETURN jsonb_build_object('status', 'success', 'new_quantity', p_nueva_cantidad, 'new_order_total', v_nuevo_total);
END;
$function$;

CREATE OR REPLACE FUNCTION public.cancelar_item_orden_v1(
  p_order_id bigint,
  p_item_id bigint,
  p_motivo text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  RETURN public.ajustar_cantidad_item_orden_v1(p_order_id, p_item_id, 0, p_motivo);
END;
$function$;

CREATE OR REPLACE FUNCTION privado.expirar_solicitudes_web_vencidas()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_afectadas integer;
BEGIN
  UPDATE public.order_requests
  SET estado = 'expired',
      motivo_rechazo = COALESCE(motivo_rechazo, 'Expirada automáticamente por límite de tiempo')
  WHERE estado = 'pending'
    AND expira_en < now();

  GET DIAGNOSTICS v_afectadas = ROW_COUNT;
  RETURN v_afectadas;
END;
$function$;

REVOKE ALL ON FUNCTION public.agregar_items_orden_v1(bigint, jsonb, text, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.agregar_items_orden_v1(bigint, jsonb, text, numeric) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.ajustar_cantidad_item_orden_v1(bigint, bigint, integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ajustar_cantidad_item_orden_v1(bigint, bigint, integer, text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.cancelar_item_orden_v1(bigint, bigint, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancelar_item_orden_v1(bigint, bigint, text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION privado.expirar_solicitudes_web_vencidas() FROM PUBLIC, anon, authenticated;

COMMIT;
