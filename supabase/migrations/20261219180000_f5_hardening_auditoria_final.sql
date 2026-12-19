-- ======================================================================================
-- MIGRACIÓN: 20261219180000_f5_hardening_auditoria_final.sql
-- DESCRIPCIÓN: Endurecimiento integral post-auditoría de Fases 0..5:
--   1. Revoca INSERT/UPDATE/DELETE/TRUNCATE/REFERENCES/TRIGGER en las 4 vistas v_*
--      (solo SELECT para authenticated/service_role) y cierra pg_default_acl de postgres
--      en schema public para PUBLIC/anon/authenticated.
--   2. Protege integridad contable de documentos de inventario (compras_insumos,
--      items_compra_insumo, conteos_fisicos, items_conteo_fisico) con trigger
--      privado.proteger_documentos_inventario(), RLS por estado y bandera local
--      app.allow_inventory_doc_transition dentro de confirmar_compra_insumos_v1 y
--      cerrar_conteo_fisico_v1.
--   3. Revoca EXECUTE a PUBLIC/anon sobre privado.cliente_id_actual().
--   4. Crea privado.limpiar_datos_efimeros_operacion() y programa job diario en pg_cron
--      para depurar privado.qr_lookup_rate_limit (>24h) y public.ubicaciones_repartidores
--      (>30 días).
-- ROLLBACK: supabase/rollbacks/rollback_f5_hardening_auditoria_final.sql
-- ======================================================================================

BEGIN;

-- --------------------------------------------------------------------------------------
-- 1. PRIVILEGIOS DE VISTAS DE SOLO LECTURA Y DEFAULT PRIVILEGES EN SCHEMA PUBLIC
-- --------------------------------------------------------------------------------------
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
  ON TABLE
    public.v_cola_kds,
    public.v_margenes_productos,
    public.v_mi_turno_caja_actual,
    public.v_resumen_ventas_diarias
  FROM PUBLIC, anon, authenticated;

GRANT SELECT
  ON TABLE
    public.v_cola_kds,
    public.v_margenes_productos,
    public.v_mi_turno_caja_actual,
    public.v_resumen_ventas_diarias
  TO authenticated, service_role;

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE ALL ON TABLES FROM PUBLIC, anon, authenticated;

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE ALL ON FUNCTIONS FROM PUBLIC, anon, authenticated;

-- --------------------------------------------------------------------------------------
-- 2. PROTECCIÓN DE DOCUMENTOS DE INVENTARIO (COMPRAS Y CONTEOS FÍSICOS)
-- --------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION privado.proteger_documentos_inventario()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_compra_id bigint;
  v_conteo_id bigint;
BEGIN
  -- Transición controlada exclusivamente por RPCs autorizadas
  IF pg_catalog.current_setting('app.allow_inventory_doc_transition', true) = 'on' THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;

  IF TG_TABLE_NAME = 'compras_insumos' THEN
    IF TG_OP = 'INSERT' THEN
      IF NEW.estado <> 'borrador' THEN
        RAISE EXCEPTION 'Las compras solo pueden crearse en estado borrador.'
          USING ERRCODE = '42501';
      END IF;
      RETURN NEW;
    ELSIF TG_OP = 'UPDATE' THEN
      IF OLD.estado <> 'borrador' THEN
        RAISE EXCEPTION 'No se puede modificar una compra confirmada o anulada.'
          USING ERRCODE = '42501';
      END IF;
      IF NEW.estado = 'confirmada' THEN
        RAISE EXCEPTION 'Use confirmar_compra_insumos_v1 para confirmar compras.'
          USING ERRCODE = '42501';
      END IF;
      RETURN NEW;
    ELSIF TG_OP = 'DELETE' THEN
      IF OLD.estado <> 'borrador' THEN
        RAISE EXCEPTION 'No se puede eliminar una compra confirmada o anulada.'
          USING ERRCODE = '42501';
      END IF;
      RETURN OLD;
    END IF;
  END IF;

  IF TG_TABLE_NAME = 'items_compra_insumo' THEN
    IF TG_OP = 'UPDATE' AND NEW.compra_id IS DISTINCT FROM OLD.compra_id THEN
      RAISE EXCEPTION 'No se puede reasignar una línea a otra compra.'
        USING ERRCODE = '42501';
    END IF;

    v_compra_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.compra_id ELSE NEW.compra_id END;

    -- Permitir borrado en cascada cuando la compra borrador padre ya dejó de existir
    IF TG_OP = 'DELETE' AND NOT EXISTS (
      SELECT 1 FROM public.compras_insumos c WHERE c.id = v_compra_id
    ) THEN
      RETURN OLD;
    END IF;

    IF NOT EXISTS (
      SELECT 1
      FROM public.compras_insumos c
      WHERE c.id = v_compra_id
        AND c.estado = 'borrador'
    ) THEN
      RAISE EXCEPTION 'Solo se pueden modificar líneas de compras en estado borrador.'
        USING ERRCODE = '42501';
    END IF;

    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;

  IF TG_TABLE_NAME = 'conteos_fisicos' THEN
    IF TG_OP = 'INSERT' THEN
      IF NEW.estado <> 'abierto' THEN
        RAISE EXCEPTION 'Los conteos físicos solo pueden crearse en estado abierto.'
          USING ERRCODE = '42501';
      END IF;
      RETURN NEW;
    ELSIF TG_OP = 'UPDATE' THEN
      IF OLD.estado <> 'abierto' THEN
        RAISE EXCEPTION 'No se puede modificar un conteo físico cerrado o anulado.'
          USING ERRCODE = '42501';
      END IF;
      IF NEW.estado = 'cerrado' THEN
        RAISE EXCEPTION 'Use cerrar_conteo_fisico_v1 para cerrar conteos físicos.'
          USING ERRCODE = '42501';
      END IF;
      RETURN NEW;
    ELSIF TG_OP = 'DELETE' THEN
      IF OLD.estado <> 'abierto' THEN
        RAISE EXCEPTION 'No se puede eliminar un conteo físico cerrado o anulado.'
          USING ERRCODE = '42501';
      END IF;
      RETURN OLD;
    END IF;
  END IF;

  IF TG_TABLE_NAME = 'items_conteo_fisico' THEN
    IF TG_OP = 'UPDATE' AND NEW.conteo_id IS DISTINCT FROM OLD.conteo_id THEN
      RAISE EXCEPTION 'No se puede reasignar un ítem a otro conteo físico.'
        USING ERRCODE = '42501';
    END IF;

    v_conteo_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.conteo_id ELSE NEW.conteo_id END;

    -- Permitir borrado en cascada cuando el conteo abierto padre ya dejó de existir
    IF TG_OP = 'DELETE' AND NOT EXISTS (
      SELECT 1 FROM public.conteos_fisicos cf WHERE cf.id = v_conteo_id
    ) THEN
      RETURN OLD;
    END IF;

    IF NOT EXISTS (
      SELECT 1
      FROM public.conteos_fisicos cf
      WHERE cf.id = v_conteo_id
        AND cf.estado = 'abierto'
    ) THEN
      RAISE EXCEPTION 'Solo se pueden modificar ítems de conteos físicos en estado abierto.'
        USING ERRCODE = '42501';
    END IF;

    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;

  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$function$;

REVOKE ALL ON FUNCTION privado.proteger_documentos_inventario() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_compras_insumos_doc_guard ON public.compras_insumos;
CREATE TRIGGER trg_compras_insumos_doc_guard
  BEFORE INSERT OR UPDATE OR DELETE ON public.compras_insumos
  FOR EACH ROW
  EXECUTE FUNCTION privado.proteger_documentos_inventario();

DROP TRIGGER IF EXISTS trg_items_compra_insumo_doc_guard ON public.items_compra_insumo;
CREATE TRIGGER trg_items_compra_insumo_doc_guard
  BEFORE INSERT OR UPDATE OR DELETE ON public.items_compra_insumo
  FOR EACH ROW
  EXECUTE FUNCTION privado.proteger_documentos_inventario();

DROP TRIGGER IF EXISTS trg_conteos_fisicos_doc_guard ON public.conteos_fisicos;
CREATE TRIGGER trg_conteos_fisicos_doc_guard
  BEFORE INSERT OR UPDATE OR DELETE ON public.conteos_fisicos
  FOR EACH ROW
  EXECUTE FUNCTION privado.proteger_documentos_inventario();

DROP TRIGGER IF EXISTS trg_items_conteo_fisico_doc_guard ON public.items_conteo_fisico;
CREATE TRIGGER trg_items_conteo_fisico_doc_guard
  BEFORE INSERT OR UPDATE OR DELETE ON public.items_conteo_fisico
  FOR EACH ROW
  EXECUTE FUNCTION privado.proteger_documentos_inventario();

-- Políticas RLS de escritura por estado (1 política permisiva por comando + InitPlan)
DROP POLICY IF EXISTS rbac_insert_manager_compras_insumos ON public.compras_insumos;
CREATE POLICY rbac_insert_manager_compras_insumos
  ON public.compras_insumos
  AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK (
    (SELECT privado.tiene_rol(ARRAY['admin', 'gerente']))
    AND estado = 'borrador'
  );

DROP POLICY IF EXISTS rbac_update_manager_compras_insumos ON public.compras_insumos;
CREATE POLICY rbac_update_manager_compras_insumos
  ON public.compras_insumos
  AS PERMISSIVE FOR UPDATE TO authenticated
  USING (
    (SELECT privado.tiene_rol(ARRAY['admin', 'gerente']))
    AND estado = 'borrador'
  )
  WITH CHECK (
    (SELECT privado.tiene_rol(ARRAY['admin', 'gerente']))
    AND estado IN ('borrador', 'anulada')
  );

DROP POLICY IF EXISTS rbac_delete_manager_compras_insumos ON public.compras_insumos;
CREATE POLICY rbac_delete_manager_compras_insumos
  ON public.compras_insumos
  AS PERMISSIVE FOR DELETE TO authenticated
  USING (
    (SELECT privado.tiene_rol(ARRAY['admin', 'gerente']))
    AND estado = 'borrador'
  );

DROP POLICY IF EXISTS rbac_insert_manager_items_compra_insumo ON public.items_compra_insumo;
CREATE POLICY rbac_insert_manager_items_compra_insumo
  ON public.items_compra_insumo
  AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK (
    (SELECT privado.tiene_rol(ARRAY['admin', 'gerente']))
    AND EXISTS (
      SELECT 1 FROM public.compras_insumos c
      WHERE c.id = compra_id AND c.estado = 'borrador'
    )
  );

DROP POLICY IF EXISTS rbac_update_manager_items_compra_insumo ON public.items_compra_insumo;
CREATE POLICY rbac_update_manager_items_compra_insumo
  ON public.items_compra_insumo
  AS PERMISSIVE FOR UPDATE TO authenticated
  USING (
    (SELECT privado.tiene_rol(ARRAY['admin', 'gerente']))
    AND EXISTS (
      SELECT 1 FROM public.compras_insumos c
      WHERE c.id = compra_id AND c.estado = 'borrador'
    )
  )
  WITH CHECK (
    (SELECT privado.tiene_rol(ARRAY['admin', 'gerente']))
    AND EXISTS (
      SELECT 1 FROM public.compras_insumos c
      WHERE c.id = compra_id AND c.estado = 'borrador'
    )
  );

DROP POLICY IF EXISTS rbac_delete_manager_items_compra_insumo ON public.items_compra_insumo;
CREATE POLICY rbac_delete_manager_items_compra_insumo
  ON public.items_compra_insumo
  AS PERMISSIVE FOR DELETE TO authenticated
  USING (
    (SELECT privado.tiene_rol(ARRAY['admin', 'gerente']))
    AND EXISTS (
      SELECT 1 FROM public.compras_insumos c
      WHERE c.id = compra_id AND c.estado = 'borrador'
    )
  );

DROP POLICY IF EXISTS rbac_insert_manager_conteos_fisicos ON public.conteos_fisicos;
CREATE POLICY rbac_insert_manager_conteos_fisicos
  ON public.conteos_fisicos
  AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK (
    (SELECT privado.tiene_rol(ARRAY['admin', 'gerente']))
    AND estado = 'abierto'
  );

DROP POLICY IF EXISTS rbac_update_manager_conteos_fisicos ON public.conteos_fisicos;
CREATE POLICY rbac_update_manager_conteos_fisicos
  ON public.conteos_fisicos
  AS PERMISSIVE FOR UPDATE TO authenticated
  USING (
    (SELECT privado.tiene_rol(ARRAY['admin', 'gerente']))
    AND estado = 'abierto'
  )
  WITH CHECK (
    (SELECT privado.tiene_rol(ARRAY['admin', 'gerente']))
    AND estado IN ('abierto', 'anulado')
  );

DROP POLICY IF EXISTS rbac_delete_manager_conteos_fisicos ON public.conteos_fisicos;
CREATE POLICY rbac_delete_manager_conteos_fisicos
  ON public.conteos_fisicos
  AS PERMISSIVE FOR DELETE TO authenticated
  USING (
    (SELECT privado.tiene_rol(ARRAY['admin', 'gerente']))
    AND estado = 'abierto'
  );

DROP POLICY IF EXISTS rbac_insert_manager_items_conteo_fisico ON public.items_conteo_fisico;
CREATE POLICY rbac_insert_manager_items_conteo_fisico
  ON public.items_conteo_fisico
  AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK (
    (SELECT privado.tiene_rol(ARRAY['admin', 'gerente']))
    AND EXISTS (
      SELECT 1 FROM public.conteos_fisicos cf
      WHERE cf.id = conteo_id AND cf.estado = 'abierto'
    )
  );

DROP POLICY IF EXISTS rbac_update_manager_items_conteo_fisico ON public.items_conteo_fisico;
CREATE POLICY rbac_update_manager_items_conteo_fisico
  ON public.items_conteo_fisico
  AS PERMISSIVE FOR UPDATE TO authenticated
  USING (
    (SELECT privado.tiene_rol(ARRAY['admin', 'gerente']))
    AND EXISTS (
      SELECT 1 FROM public.conteos_fisicos cf
      WHERE cf.id = conteo_id AND cf.estado = 'abierto'
    )
  )
  WITH CHECK (
    (SELECT privado.tiene_rol(ARRAY['admin', 'gerente']))
    AND EXISTS (
      SELECT 1 FROM public.conteos_fisicos cf
      WHERE cf.id = conteo_id AND cf.estado = 'abierto'
    )
  );

DROP POLICY IF EXISTS rbac_delete_manager_items_conteo_fisico ON public.items_conteo_fisico;
CREATE POLICY rbac_delete_manager_items_conteo_fisico
  ON public.items_conteo_fisico
  AS PERMISSIVE FOR DELETE TO authenticated
  USING (
    (SELECT privado.tiene_rol(ARRAY['admin', 'gerente']))
    AND EXISTS (
      SELECT 1 FROM public.conteos_fisicos cf
      WHERE cf.id = conteo_id AND cf.estado = 'abierto'
    )
  );

-- Actualizar confirmar_compra_insumos_v1 habilitando temporalmente la bandera local
CREATE OR REPLACE FUNCTION public.confirmar_compra_insumos_v1(p_compra_id bigint)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_rol text;
  v_compra public.compras_insumos%ROWTYPE;
  v_item_rec record;
  v_insumo public.insumos%ROWTYPE;
  v_base_qty numeric;
  v_base_val numeric;
  v_nuevo_cpp numeric(14,4);
  v_nuevo_stock numeric(14,4);
  v_nuevo_estado text;
  v_insumo_ids bigint[] := ARRAY[]::bigint[];
  v_subtotal numeric(14,2) := 0;
  v_recetas_recalculadas integer := 0;
BEGIN
  IF v_uid IS NULL OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente'])) THEN
    RAISE EXCEPTION 'Permisos de administrador o gerente requeridos para confirmar compras.'
      USING ERRCODE = '42501';
  END IF;

  SELECT p.rol INTO v_rol FROM public.perfiles p WHERE p.usuario_id = v_uid;

  SELECT * INTO v_compra
  FROM public.compras_insumos c
  WHERE c.id = p_compra_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'not_found', 'error_code', 'PURCHASE_NOT_FOUND', 'message', 'Compra no encontrada.');
  END IF;

  IF v_compra.estado <> 'borrador' THEN
    RETURN jsonb_build_object('status', 'invalid_state', 'error_code', 'PURCHASE_NOT_DRAFT', 'message', 'La compra ya fue confirmada o anulada.');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.items_compra_insumo ici WHERE ici.compra_id = p_compra_id) THEN
    RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'EMPTY_PURCHASE', 'message', 'La compra debe tener al menos un insumo.');
  END IF;

  -- Orden estricto insumo_id ASC FOR UPDATE (anti-deadlock)
  FOR v_item_rec IN
    SELECT
      ici.insumo_id,
      SUM(ici.cantidad)::numeric(14,4) AS total_cantidad,
      ROUND(SUM(ici.cantidad * ici.costo_unitario) / NULLIF(SUM(ici.cantidad), 0), 4)::numeric(14,4) AS costo_promedio_linea,
      MAX(ici.costo_unitario)::numeric(14,4) AS ultimo_costo_linea,
      SUM(ici.total_linea)::numeric(14,2) AS suma_importe
    FROM public.items_compra_insumo ici
    WHERE ici.compra_id = p_compra_id
    GROUP BY ici.insumo_id
    ORDER BY ici.insumo_id ASC
  LOOP
    SELECT * INTO v_insumo
    FROM public.insumos i
    WHERE i.id = v_item_rec.insumo_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Insumo % no encontrado.', v_item_rec.insumo_id;
    END IF;

    v_base_qty := GREATEST(v_insumo.stock_actual, 0);
    v_base_val := v_base_qty * v_insumo.costo_promedio_ponderado;
    v_nuevo_cpp := ROUND(
      (v_base_val + (v_item_rec.total_cantidad * v_item_rec.costo_promedio_linea))
      / NULLIF(v_base_qty + v_item_rec.total_cantidad, 0),
      4
    );
    v_nuevo_cpp := COALESCE(v_nuevo_cpp, v_item_rec.costo_promedio_linea);
    v_nuevo_stock := v_insumo.stock_actual + v_item_rec.total_cantidad;
    v_nuevo_estado := privado.calcular_estado_stock(v_nuevo_stock, v_insumo.stock_minimo);

    UPDATE public.insumos
    SET
      stock_actual = v_nuevo_stock,
      costo_promedio_ponderado = v_nuevo_cpp,
      ultimo_costo_compra = v_item_rec.ultimo_costo_linea,
      estado_stock = v_nuevo_estado
    WHERE id = v_insumo.id;

    INSERT INTO public.movimientos_inventario (
      sucursal_id,
      insumo_id,
      tipo_movimiento,
      cantidad,
      stock_anterior,
      stock_posterior,
      costo_unitario,
      referencia_tabla,
      referencia_id,
      idempotency_key,
      motivo,
      actor_usuario_id
    )
    VALUES (
      v_compra.sucursal_id,
      v_insumo.id,
      'entrada_compra',
      v_item_rec.total_cantidad,
      v_insumo.stock_actual,
      v_nuevo_stock,
      v_item_rec.costo_promedio_linea,
      'compras_insumos',
      p_compra_id,
      format('compra:%s:insumo:%s', p_compra_id, v_insumo.id),
      COALESCE('Compra #' || p_compra_id || COALESCE(' · Fac ' || v_compra.folio_factura, ''), 'Entrada por compra'),
      v_uid
    );

    v_insumo_ids := pg_catalog.array_append(v_insumo_ids, v_insumo.id);
    v_subtotal := v_subtotal + COALESCE(v_item_rec.suma_importe, 0);
  END LOOP;

  PERFORM pg_catalog.set_config('app.allow_inventory_doc_transition', 'on', true);

  UPDATE public.compras_insumos
  SET
    estado = 'confirmada',
    subtotal = v_subtotal,
    total = v_subtotal + COALESCE(v_compra.impuestos, 0),
    confirmado_por = v_uid,
    confirmado_en = now()
  WHERE id = p_compra_id;

  PERFORM pg_catalog.set_config('app.allow_inventory_doc_transition', 'off', true);

  v_recetas_recalculadas := privado.recalcular_costos_recetas_por_insumos(v_insumo_ids);

  INSERT INTO public.registros_auditoria (
    tabla, registro_id, accion, actor_usuario_id, rol_actor, motivo, datos_anteriores, datos_nuevos
  )
  VALUES (
    'compras_insumos',
    p_compra_id::text,
    'UPDATE',
    v_uid,
    v_rol,
    'Confirmación de compra de insumos y recálculo CPP',
    jsonb_build_object('estado', v_compra.estado),
    jsonb_build_object(
      'estado', 'confirmada',
      'total', v_subtotal + COALESCE(v_compra.impuestos, 0),
      'recetas_recalculadas', v_recetas_recalculadas
    )
  );

  RETURN jsonb_build_object(
    'status', 'success',
    'compra_id', p_compra_id,
    'insumos_actualizados', pg_catalog.cardinality(v_insumo_ids),
    'recetas_recalculadas', v_recetas_recalculadas
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.confirmar_compra_insumos_v1(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.confirmar_compra_insumos_v1(bigint) TO authenticated, service_role;

-- Actualizar cerrar_conteo_fisico_v1 habilitando temporalmente la bandera local
CREATE OR REPLACE FUNCTION public.cerrar_conteo_fisico_v1(p_conteo_id bigint)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_rol text;
  v_conteo public.conteos_fisicos%ROWTYPE;
  v_item public.items_conteo_fisico%ROWTYPE;
  v_insumo public.insumos%ROWTYPE;
  v_diff numeric(14,4);
  v_ajustes integer := 0;
BEGIN
  IF v_uid IS NULL OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente'])) THEN
    RAISE EXCEPTION 'Permisos de administrador o gerente requeridos para cerrar conteo físico.'
      USING ERRCODE = '42501';
  END IF;

  SELECT p.rol INTO v_rol FROM public.perfiles p WHERE p.usuario_id = v_uid;

  SELECT * INTO v_conteo
  FROM public.conteos_fisicos cf
  WHERE cf.id = p_conteo_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'not_found', 'error_code', 'COUNT_NOT_FOUND', 'message', 'Conteo físico no encontrado.');
  END IF;

  IF v_conteo.estado <> 'abierto' THEN
    RETURN jsonb_build_object('status', 'invalid_state', 'error_code', 'COUNT_NOT_OPEN', 'message', 'El conteo físico ya está cerrado o anulado.');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.items_conteo_fisico ic WHERE ic.conteo_id = p_conteo_id) THEN
    RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'EMPTY_COUNT', 'message', 'El conteo debe incluir al menos un insumo.');
  END IF;

  PERFORM pg_catalog.set_config('app.allow_inventory_doc_transition', 'on', true);

  FOR v_item IN
    SELECT *
    FROM public.items_conteo_fisico ic
    WHERE ic.conteo_id = p_conteo_id
    ORDER BY ic.insumo_id ASC
  LOOP
    SELECT * INTO v_insumo
    FROM public.insumos i
    WHERE i.id = v_item.insumo_id
    FOR UPDATE;

    IF NOT FOUND THEN
      CONTINUE;
    END IF;

    UPDATE public.items_conteo_fisico
    SET
      cantidad_sistema = v_insumo.stock_actual,
      costo_unitario = v_insumo.costo_promedio_ponderado
    WHERE id = v_item.id;

    v_diff := v_item.cantidad_contada - v_insumo.stock_actual;

    IF v_diff <> 0 THEN
      UPDATE public.insumos
      SET
        stock_actual = v_item.cantidad_contada,
        estado_stock = privado.calcular_estado_stock(v_item.cantidad_contada, v_insumo.stock_minimo)
      WHERE id = v_insumo.id;

      INSERT INTO public.movimientos_inventario (
        sucursal_id,
        insumo_id,
        tipo_movimiento,
        cantidad,
        stock_anterior,
        stock_posterior,
        costo_unitario,
        referencia_tabla,
        referencia_id,
        idempotency_key,
        motivo,
        actor_usuario_id
      )
      VALUES (
        v_conteo.sucursal_id,
        v_insumo.id,
        'ajuste_conteo',
        v_diff,
        v_insumo.stock_actual,
        v_item.cantidad_contada,
        v_insumo.costo_promedio_ponderado,
        'conteos_fisicos',
        p_conteo_id,
        format('conteo:%s:insumo:%s', p_conteo_id, v_insumo.id),
        COALESCE(v_conteo.notas, 'Ajuste por conteo físico #' || p_conteo_id),
        v_uid
      );

      v_ajustes := v_ajustes + 1;
    END IF;
  END LOOP;

  UPDATE public.conteos_fisicos
  SET
    estado = 'cerrado',
    cerrado_por = v_uid,
    cerrado_en = now()
  WHERE id = p_conteo_id;

  PERFORM pg_catalog.set_config('app.allow_inventory_doc_transition', 'off', true);

  INSERT INTO public.registros_auditoria (
    tabla, registro_id, accion, actor_usuario_id, rol_actor, motivo, datos_anteriores, datos_nuevos
  )
  VALUES (
    'conteos_fisicos',
    p_conteo_id::text,
    'UPDATE',
    v_uid,
    v_rol,
    'Cierre de conteo físico de inventario',
    jsonb_build_object('estado', v_conteo.estado),
    jsonb_build_object('estado', 'cerrado', 'ajustes_aplicados', v_ajustes)
  );

  RETURN jsonb_build_object(
    'status', 'success',
    'conteo_id', p_conteo_id,
    'ajustes_aplicados', v_ajustes
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.cerrar_conteo_fisico_v1(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cerrar_conteo_fisico_v1(bigint) TO authenticated, service_role;

-- --------------------------------------------------------------------------------------
-- 3. REVOCAR EXECUTE DE ANON/PUBLIC EN privado.cliente_id_actual()
-- --------------------------------------------------------------------------------------
REVOKE ALL ON FUNCTION privado.cliente_id_actual() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION privado.cliente_id_actual() TO authenticated, service_role;

-- --------------------------------------------------------------------------------------
-- 4. LIMPIEZA AUTOMÁTICA DE TABLAS EFÍMERAS (pg_cron)
-- --------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION privado.limpiar_datos_efimeros_operacion()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_qr_borrados integer := 0;
  v_ubicaciones_borradas integer := 0;
BEGIN
  DELETE FROM privado.qr_lookup_rate_limit
  WHERE window_start < now() - interval '24 hours';
  GET DIAGNOSTICS v_qr_borrados = ROW_COUNT;

  DELETE FROM public.ubicaciones_repartidores
  WHERE registrado_en < now() - interval '30 days';
  GET DIAGNOSTICS v_ubicaciones_borradas = ROW_COUNT;

  RETURN jsonb_build_object(
    'qr_rate_limit_eliminados', v_qr_borrados,
    'ubicaciones_eliminadas', v_ubicaciones_borradas
  );
END;
$function$;

REVOKE ALL ON FUNCTION privado.limpiar_datos_efimeros_operacion() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION privado.limpiar_datos_efimeros_operacion() TO service_role;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.unschedule(jobid)
    FROM cron.job
    WHERE jobname = 'limpiar-datos-efimeros-diario';

    PERFORM cron.schedule(
      'limpiar-datos-efimeros-diario',
      '15 10 * * *',
      'SELECT privado.limpiar_datos_efimeros_operacion()'
    );
  END IF;
END;
$$;

COMMIT;
