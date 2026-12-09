-- ======================================================================================
-- MIGRACIÓN: 20261208093000_f2n_m2_rpcs_caja_split_bill_y_antifraude.sql
-- DESCRIPCIÓN (Fase 2 — M2: RPCs Atómicas de Caja, Split Bill, Descuentos y PIN Antifraude):
--   1. Gestión y verificación segura de PIN de supervisor en privado.pines_supervisor
--      (configurar_pin_supervisor_v1, estado_mi_pin_supervisor_v1,
--       listar_supervisores_autorizadores_v1, privado.verificar_autorizacion_supervisor).
--   2. Cajas y turnos reales (gestionar_caja_v1, abrir_turno_caja_v1,
--      registrar_movimiento_caja_v1, cerrar_turno_caja_v1).
--   3. Pagos múltiples / Split Bill / cobro masivo / anulación y descuentos auditados
--      (registrar_pago_orden_v1, cobrar_ordenes_masivo_v1, anular_pago_pedido_v1,
--       aplicar_descuento_orden_v1, anular_descuento_orden_v1, cancelar_orden_auditada_v1).
--   4. Reconciliación de recalcular_total_orden_desde_items(), orders_create_v1,
--      accept_order_request, agregar_items_orden_v1, ajustar_cantidad_item_orden_v1,
--      actualizar_estado_pago_orden_v1, actualizar_estado_pago_masivo_v1 y cancelar_orden_v1.
-- ROLLBACK: supabase/rollbacks/rollback_f2n_m2_rpcs_caja_split_bill_y_antifraude.sql
-- ======================================================================================

BEGIN;

-- --------------------------------------------------------------------------------------
-- 1. HELPERS INTERNOS DE SUPERVISOR, TURNO ACTIVO Y RECÁLCULO FINANCIERO
-- --------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION privado.rol_actual_activo()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT p.rol
  FROM public.perfiles p
  WHERE p.usuario_id = (SELECT auth.uid())
    AND p.activo = true
    AND p.tipo_cuenta = 'personal'
  LIMIT 1;
$function$;

REVOKE ALL ON FUNCTION privado.rol_actual_activo() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.configurar_pin_supervisor_v1(
  p_pin text,
  p_target_usuario_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_actor_rol text;
  v_target_uid uuid;
  v_target public.perfiles%ROWTYPE;
  v_clean_pin text;
  v_existed boolean := false;
BEGIN
  IF v_uid IS NULL OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente'])) THEN
    RAISE EXCEPTION 'Solo administración o gerencia pueden configurar un PIN de supervisor.'
      USING ERRCODE = '42501';
  END IF;

  v_actor_rol := privado.rol_actual_activo();
  v_target_uid := COALESCE(p_target_usuario_id, v_uid);

  IF v_target_uid <> v_uid AND v_actor_rol IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'Solo el Administrador puede configurar el PIN de otro supervisor.'
      USING ERRCODE = '42501';
  END IF;

  v_clean_pin := pg_catalog.btrim(COALESCE(p_pin, ''));
  IF v_clean_pin !~ '^[0-9]{4,6}$' THEN
    RETURN jsonb_build_object(
      'status', 'validation_error',
      'error_code', 'INVALID_PIN_FORMAT',
      'message', 'El PIN debe contener entre 4 y 6 dígitos numéricos.'
    );
  END IF;

  SELECT * INTO v_target
  FROM public.perfiles p
  WHERE p.usuario_id = v_target_uid;

  IF NOT FOUND
     OR v_target.activo IS NOT TRUE
     OR v_target.tipo_cuenta IS DISTINCT FROM 'personal'
     OR v_target.rol NOT IN ('admin', 'gerente') THEN
    RETURN jsonb_build_object(
      'status', 'error',
      'error_code', 'SUPERVISOR_INVALID',
      'message', 'El usuario destino no corresponde a un Administrador o Gerente activo.'
    );
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM privado.pines_supervisor ps WHERE ps.usuario_id = v_target_uid
  ) INTO v_existed;

  INSERT INTO privado.pines_supervisor (
    usuario_id, hash_pin, intentos_fallidos, bloqueado_hasta, updated_by
  )
  VALUES (
    v_target_uid,
    extensions.crypt(v_clean_pin, extensions.gen_salt('bf', 8)),
    0,
    NULL,
    v_uid
  )
  ON CONFLICT (usuario_id) DO UPDATE
    SET hash_pin = EXCLUDED.hash_pin,
        intentos_fallidos = 0,
        bloqueado_hasta = NULL,
        updated_by = v_uid,
        updated_at = now();

  INSERT INTO public.registros_auditoria (
    tabla, registro_id, accion, actor_usuario_id, rol_actor, motivo, datos_nuevos
  )
  VALUES (
    'pines_supervisor',
    v_target_uid::text,
    CASE WHEN v_existed THEN 'UPDATE' ELSE 'INSERT' END,
    v_uid,
    v_actor_rol,
    'Configuración de PIN de autorización POS',
    jsonb_build_object('target_usuario_id', v_target_uid, 'rol_destino', v_target.rol)
  );

  RETURN jsonb_build_object(
    'status', 'success',
    'usuario_id', v_target_uid,
    'tiene_pin', true
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.estado_mi_pin_supervisor_v1()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_row privado.pines_supervisor%ROWTYPE;
BEGIN
  IF v_uid IS NULL OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente'])) THEN
    RAISE EXCEPTION 'Solo administración o gerencia pueden consultar su PIN POS.'
      USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_row
  FROM privado.pines_supervisor ps
  WHERE ps.usuario_id = v_uid;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'status', 'success',
      'tiene_pin', false,
      'bloqueado_hasta', NULL,
      'updated_at', NULL
    );
  END IF;

  RETURN jsonb_build_object(
    'status', 'success',
    'tiene_pin', true,
    'bloqueado_hasta', CASE WHEN v_row.bloqueado_hasta > now() THEN v_row.bloqueado_hasta ELSE NULL END,
    'updated_at', v_row.updated_at
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.listar_supervisores_autorizadores_v1()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT CASE
    WHEN (SELECT auth.uid()) IS NULL
         OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente', 'cajero', 'mesero'])) THEN
      jsonb_build_object('status', 'error', 'error_code', '42501', 'message', 'Permisos de personal POS requeridos.')
    ELSE
      jsonb_build_object(
        'status', 'success',
        'supervisores', COALESCE((
          SELECT jsonb_agg(
            jsonb_build_object(
              'usuario_id', p.usuario_id,
              'nombre_completo', COALESCE(NULLIF(pg_catalog.btrim(p.nombre_completo), ''), p.rol),
              'rol', p.rol,
              'tiene_pin', (ps.usuario_id IS NOT NULL)
            )
            ORDER BY CASE WHEN p.rol = 'admin' THEN 0 ELSE 1 END, p.nombre_completo ASC
          )
          FROM public.perfiles p
          LEFT JOIN privado.pines_supervisor ps ON ps.usuario_id = p.usuario_id
          WHERE p.activo = true
            AND p.tipo_cuenta = 'personal'
            AND p.rol IN ('admin', 'gerente')
        ), '[]'::jsonb)
      )
  END;
$function$;

CREATE OR REPLACE FUNCTION privado.verificar_autorizacion_supervisor(
  p_supervisor_usuario_id uuid DEFAULT NULL,
  p_pin text DEFAULT NULL,
  p_contexto text DEFAULT 'autorizacion_pos'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_actor_rol text;
  v_sup public.perfiles%ROWTYPE;
  v_pin_row privado.pines_supervisor%ROWTYPE;
  v_clean_pin text;
  v_next_attempts int;
  v_locked_until timestamptz;
BEGIN
  IF v_uid IS NULL OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente', 'cajero', 'mesero'])) THEN
    RETURN jsonb_build_object(
      'ok', false,
      'error_code', '42501',
      'message', 'Permisos de personal POS requeridos.'
    );
  END IF;

  v_actor_rol := privado.rol_actual_activo();

  IF v_actor_rol IN ('admin', 'gerente') THEN
    RETURN jsonb_build_object(
      'ok', true,
      'supervisor_id', v_uid,
      'modo', 'rol_directo'
    );
  END IF;

  IF p_supervisor_usuario_id IS NULL THEN
    RETURN jsonb_build_object(
      'ok', false,
      'error_code', 'SUPERVISOR_REQUIRED',
      'message', 'Selecciona un gerente o administrador autorizador e ingresa su PIN.'
    );
  END IF;

  SELECT * INTO v_sup
  FROM public.perfiles p
  WHERE p.usuario_id = p_supervisor_usuario_id;

  IF NOT FOUND
     OR v_sup.activo IS NOT TRUE
     OR v_sup.tipo_cuenta IS DISTINCT FROM 'personal'
     OR v_sup.rol NOT IN ('admin', 'gerente') THEN
    INSERT INTO public.registros_auditoria (
      tabla, registro_id, accion, actor_usuario_id, rol_actor, motivo, datos_nuevos
    )
    VALUES (
      'pines_supervisor',
      p_supervisor_usuario_id::text,
      'UPDATE',
      v_uid,
      v_actor_rol,
      'Intento con supervisor inválido (' || COALESCE(p_contexto, 'pos') || ')',
      jsonb_build_object('resultado', 'supervisor_invalido')
    );

    RETURN jsonb_build_object(
      'ok', false,
      'error_code', 'SUPERVISOR_INVALID',
      'message', 'El supervisor seleccionado no está activo o no tiene permisos de gerencia.'
    );
  END IF;

  SELECT * INTO v_pin_row
  FROM privado.pines_supervisor ps
  WHERE ps.usuario_id = p_supervisor_usuario_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'ok', false,
      'error_code', 'SUPERVISOR_PIN_NOT_CONFIGURED',
      'message', 'El supervisor seleccionado aún no ha configurado su PIN POS en Mi Perfil.'
    );
  END IF;

  IF v_pin_row.bloqueado_hasta IS NOT NULL AND v_pin_row.bloqueado_hasta > now() THEN
    RETURN jsonb_build_object(
      'ok', false,
      'error_code', 'SUPERVISOR_PIN_LOCKED',
      'message', 'PIN bloqueado temporalmente por intentos fallidos. Espera 5 minutos o usa otro supervisor.'
    );
  END IF;

  v_clean_pin := pg_catalog.btrim(COALESCE(p_pin, ''));
  IF v_clean_pin = '' OR v_pin_row.hash_pin IS DISTINCT FROM extensions.crypt(v_clean_pin, v_pin_row.hash_pin) THEN
    v_next_attempts := COALESCE(v_pin_row.intentos_fallidos, 0) + 1;
    v_locked_until := CASE WHEN v_next_attempts >= 5 THEN now() + interval '5 minutes' ELSE NULL END;

    UPDATE privado.pines_supervisor
    SET intentos_fallidos = v_next_attempts,
        bloqueado_hasta = v_locked_until
    WHERE usuario_id = p_supervisor_usuario_id;

    INSERT INTO public.registros_auditoria (
      tabla, registro_id, accion, actor_usuario_id, rol_actor, motivo, datos_nuevos
    )
    VALUES (
      'pines_supervisor',
      p_supervisor_usuario_id::text,
      'UPDATE',
      v_uid,
      v_actor_rol,
      'PIN de supervisor incorrecto (' || COALESCE(p_contexto, 'pos') || ')',
      jsonb_build_object(
        'supervisor_id', p_supervisor_usuario_id,
        'intentos_fallidos', v_next_attempts,
        'bloqueado', (v_locked_until IS NOT NULL)
      )
    );

    RETURN jsonb_build_object(
      'ok', false,
      'error_code', 'INVALID_SUPERVISOR_PIN',
      'message', CASE
        WHEN v_locked_until IS NOT NULL THEN 'PIN incorrecto. Autorización bloqueada 5 minutos por seguridad.'
        ELSE 'PIN de supervisor inválido.'
      END
    );
  END IF;

  UPDATE privado.pines_supervisor
  SET intentos_fallidos = 0,
      bloqueado_hasta = NULL
  WHERE usuario_id = p_supervisor_usuario_id;

  RETURN jsonb_build_object(
    'ok', true,
    'supervisor_id', p_supervisor_usuario_id,
    'modo', 'pin_supervisor'
  );
END;
$function$;

REVOKE ALL ON FUNCTION privado.verificar_autorizacion_supervisor(uuid, text, text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION privado.resolver_turno_caja_abierto(
  p_turno_caja_id bigint DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_es_supervisor boolean;
  v_tc public.turnos_caja%ROWTYPE;
  v_open_count int := 0;
BEGIN
  IF v_uid IS NULL OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente', 'cajero', 'mesero'])) THEN
    RETURN jsonb_build_object('ok', false, 'error_code', '42501', 'message', 'Permisos de personal POS requeridos.');
  END IF;

  v_es_supervisor := (SELECT privado.tiene_rol(ARRAY['admin', 'gerente']));

  IF p_turno_caja_id IS NOT NULL THEN
    SELECT * INTO v_tc
    FROM public.turnos_caja tc
    WHERE tc.id = p_turno_caja_id
    FOR UPDATE;

    IF NOT FOUND OR v_tc.estado <> 'abierto' THEN
      RETURN jsonb_build_object(
        'ok', false,
        'error_code', 'SHIFT_REQUIRED',
        'message', 'El turno de caja indicado no se encuentra abierto.'
      );
    END IF;

    IF NOT v_es_supervisor AND v_tc.usuario_apertura_id <> v_uid THEN
      RETURN jsonb_build_object(
        'ok', false,
        'error_code', 'SHIFT_NOT_OWNED',
        'message', 'Solo puedes cobrar dentro de tu propio turno de caja abierto.'
      );
    END IF;

    RETURN jsonb_build_object('ok', true, 'turno_caja_id', v_tc.id, 'caja_id', v_tc.caja_id);
  END IF;

  SELECT * INTO v_tc
  FROM public.turnos_caja tc
  WHERE tc.usuario_apertura_id = v_uid
    AND tc.estado = 'abierto'
  ORDER BY tc.abierto_en DESC
  LIMIT 1
  FOR UPDATE;

  IF FOUND THEN
    RETURN jsonb_build_object('ok', true, 'turno_caja_id', v_tc.id, 'caja_id', v_tc.caja_id);
  END IF;

  IF v_es_supervisor THEN
    SELECT pg_catalog.count(*)::int INTO v_open_count
    FROM public.turnos_caja tc
    WHERE tc.estado = 'abierto';

    IF v_open_count = 1 THEN
      SELECT * INTO v_tc
      FROM public.turnos_caja tc
      WHERE tc.estado = 'abierto'
      LIMIT 1
      FOR UPDATE;

      RETURN jsonb_build_object('ok', true, 'turno_caja_id', v_tc.id, 'caja_id', v_tc.caja_id);
    ELSIF v_open_count > 1 THEN
      RETURN jsonb_build_object(
        'ok', false,
        'error_code', 'SHIFT_SELECTION_REQUIRED',
        'message', 'Hay múltiples cajas abiertas; selecciona explícitamente la caja donde deseas registrar el cobro.'
      );
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'ok', false,
    'error_code', 'SHIFT_REQUIRED',
    'message', 'Debes abrir un turno en Caja antes de registrar cobros.'
  );
END;
$function$;

REVOKE ALL ON FUNCTION privado.resolver_turno_caja_abierto(bigint) FROM PUBLIC, anon, authenticated;

-- Helper de recálculo financiero integral (mantiene subtotal, descuentos, total y estado_pago consistentes)
CREATE OR REPLACE FUNCTION privado.recalcular_orden_financiera(p_order_id bigint)
RETURNS public.orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_order public.orders%ROWTYPE;
  v_items_sum numeric(12,2);
  v_desc_sum numeric(12,2);
  v_neto numeric(12,2);
  v_pagado_neto numeric(12,2);
  v_propina_pagos numeric(12,2);
  v_has_pagos boolean := false;
  v_propina_final numeric(12,2);
  v_estado_pago_final text;
BEGIN
  SELECT * INTO v_order
  FROM public.orders o
  WHERE o.id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  SELECT COALESCE(SUM(oi.total), 0)::numeric(12,2)
  INTO v_items_sum
  FROM public.order_items oi
  WHERE oi.order_id = p_order_id
    AND COALESCE(oi.estado, 'activo') <> 'cancelado';

  SELECT COALESCE(SUM(dp.monto), 0)::numeric(12,2)
  INTO v_desc_sum
  FROM public.descuentos_pedido dp
  WHERE dp.order_id = p_order_id
    AND dp.estado = 'activo';

  v_desc_sum := LEAST(v_items_sum, GREATEST(0::numeric(12,2), v_desc_sum));
  v_neto := GREATEST(
    0::numeric(12,2),
    v_items_sum - v_desc_sum + COALESCE(v_order.costo_envio, 0) + COALESCE(v_order.cargo_servicio, 0) + COALESCE(v_order.total_impuestos, 0)
  );

  SELECT
    EXISTS (SELECT 1 FROM public.pagos_pedido pp WHERE pp.order_id = p_order_id AND pp.estado = 'aprobado'),
    COALESCE(SUM(CASE WHEN pp.tipo_transaccion = 'cobro' THEN pp.monto ELSE -pp.monto END), 0)::numeric(12,2),
    COALESCE(SUM(CASE WHEN pp.tipo_transaccion = 'cobro' THEN pp.propina ELSE -pp.propina END), 0)::numeric(12,2)
  INTO v_has_pagos, v_pagado_neto, v_propina_pagos
  FROM public.pagos_pedido pp
  WHERE pp.order_id = p_order_id
    AND pp.estado = 'aprobado';

  v_pagado_neto := GREATEST(0::numeric(12,2), v_pagado_neto);

  IF NOT v_has_pagos AND v_order.estado_pago = 'pagado' THEN
    -- Orden histórica sin filas en pagos_pedido
    v_pagado_neto := GREATEST(COALESCE(v_order.total_pagado, 0), v_neto);
  END IF;

  IF v_has_pagos THEN
    v_propina_final := GREATEST(0::numeric(12,2), v_propina_pagos);
  ELSE
    v_propina_final := GREATEST(0::numeric(12,2), COALESCE(v_order.propina, 0));
  END IF;

  IF v_order.estado_pago = 'reembolsado' THEN
    v_estado_pago_final := 'reembolsado';
  ELSIF v_order.estado_pago = 'fallido' AND v_pagado_neto = 0 THEN
    v_estado_pago_final := 'fallido';
  ELSIF v_pagado_neto >= v_neto AND (v_pagado_neto > 0 OR v_desc_sum > 0) THEN
    v_estado_pago_final := 'pagado';
  ELSIF v_pagado_neto > 0 THEN
    v_estado_pago_final := 'parcial';
  ELSE
    v_estado_pago_final := 'pendiente';
  END IF;

  UPDATE public.orders
  SET subtotal = v_items_sum,
      total_descuentos = v_desc_sum,
      total_pagado = v_pagado_neto,
      propina = v_propina_final,
      total = v_neto + v_propina_final,
      estado_pago = v_estado_pago_final
  WHERE id = p_order_id
  RETURNING * INTO v_order;

  RETURN v_order;
END;
$function$;

REVOKE ALL ON FUNCTION privado.recalcular_orden_financiera(bigint) FROM PUBLIC, anon, authenticated;

-- --------------------------------------------------------------------------------------
-- 2. GESTIÓN DE CAJAS, APERTURA, MOVIMIENTOS Y ARQUEO CIEGO
-- --------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.gestionar_caja_v1(
  p_accion text,
  p_caja_id bigint DEFAULT NULL,
  p_nombre text DEFAULT NULL,
  p_codigo text DEFAULT NULL,
  p_activo boolean DEFAULT true
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_rol text;
  v_nombre text;
  v_codigo text;
  v_caja public.cajas%ROWTYPE;
BEGIN
  IF v_uid IS NULL OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente'])) THEN
    RAISE EXCEPTION 'Solo administración o gerencia pueden configurar cajas operativas.'
      USING ERRCODE = '42501';
  END IF;

  v_rol := privado.rol_actual_activo();

  IF p_accion = 'crear' THEN
    v_nombre := NULLIF(pg_catalog.btrim(COALESCE(p_nombre, '')), '');
    v_codigo := pg_catalog.upper(NULLIF(pg_catalog.btrim(COALESCE(p_codigo, '')), ''));

    IF v_nombre IS NULL OR pg_catalog.char_length(v_nombre) < 2
       OR v_codigo IS NULL OR v_codigo !~ '^[A-Z0-9_-]{2,24}$' THEN
      RETURN jsonb_build_object(
        'status', 'validation_error',
        'error_code', 'INVALID_CAJA_DATA',
        'message', 'Indica un nombre válido y un código alfanumérico corto (ej. CAJA-02, BARRA-01).'
      );
    END IF;

    BEGIN
      INSERT INTO public.cajas (sucursal_id, nombre, codigo, activo)
      VALUES (1, v_nombre, v_codigo, COALESCE(p_activo, true))
      RETURNING * INTO v_caja;
    EXCEPTION WHEN unique_violation THEN
      RETURN jsonb_build_object(
        'status', 'error',
        'error_code', 'CAJA_CODE_DUPLICATE',
        'message', 'Ya existe una caja registrada con ese código.'
      );
    END;

    INSERT INTO public.registros_auditoria (
      tabla, registro_id, accion, actor_usuario_id, rol_actor, motivo, datos_nuevos
    )
    VALUES (
      'cajas', v_caja.id::text, 'INSERT', v_uid, v_rol, 'Alta de caja operativa',
      jsonb_build_object('nombre', v_caja.nombre, 'codigo', v_caja.codigo, 'activo', v_caja.activo)
    );

    RETURN jsonb_build_object('status', 'success', 'caja', to_jsonb(v_caja));

  ELSIF p_accion IN ('actualizar', 'cambiar_estado') THEN
    SELECT * INTO v_caja FROM public.cajas c WHERE c.id = p_caja_id FOR UPDATE;
    IF NOT FOUND THEN
      RETURN jsonb_build_object('status', 'error', 'error_code', 'CAJA_NOT_FOUND', 'message', 'Caja no encontrada.');
    END IF;

    IF p_activo = false AND EXISTS (
      SELECT 1 FROM public.turnos_caja tc WHERE tc.caja_id = p_caja_id AND tc.estado = 'abierto'
    ) THEN
      RETURN jsonb_build_object(
        'status', 'error',
        'error_code', 'CAJA_HAS_OPEN_SHIFT',
        'message', 'No puedes desactivar una caja mientras tenga un turno abierto.'
      );
    END IF;

    v_nombre := COALESCE(NULLIF(pg_catalog.btrim(COALESCE(p_nombre, '')), ''), v_caja.nombre);
    v_codigo := COALESCE(pg_catalog.upper(NULLIF(pg_catalog.btrim(COALESCE(p_codigo, '')), '')), v_caja.codigo);

    IF pg_catalog.char_length(v_nombre) < 2 OR v_codigo !~ '^[A-Z0-9_-]{2,24}$' THEN
      RETURN jsonb_build_object(
        'status', 'validation_error',
        'error_code', 'INVALID_CAJA_DATA',
        'message', 'El nombre o código de la caja no es válido.'
      );
    END IF;

    BEGIN
      UPDATE public.cajas
      SET nombre = CASE WHEN p_accion = 'actualizar' THEN v_nombre ELSE nombre END,
          codigo = CASE WHEN p_accion = 'actualizar' THEN v_codigo ELSE codigo END,
          activo = COALESCE(p_activo, activo)
      WHERE id = p_caja_id
      RETURNING * INTO v_caja;
    EXCEPTION WHEN unique_violation THEN
      RETURN jsonb_build_object(
        'status', 'error',
        'error_code', 'CAJA_CODE_DUPLICATE',
        'message', 'Ya existe otra caja con ese código.'
      );
    END;

    INSERT INTO public.registros_auditoria (
      tabla, registro_id, accion, actor_usuario_id, rol_actor, motivo, datos_nuevos
    )
    VALUES (
      'cajas', v_caja.id::text, 'UPDATE', v_uid, v_rol, 'Actualización de caja operativa',
      jsonb_build_object('nombre', v_caja.nombre, 'codigo', v_caja.codigo, 'activo', v_caja.activo)
    );

    RETURN jsonb_build_object('status', 'success', 'caja', to_jsonb(v_caja));
  END IF;

  RETURN jsonb_build_object('status', 'error', 'error_code', 'INVALID_ACTION', 'message', 'Acción inválida para gestionar cajas.');
END;
$function$;

CREATE OR REPLACE FUNCTION public.abrir_turno_caja_v1(
  p_caja_id bigint,
  p_monto_apertura numeric,
  p_turno_catalogo_id bigint DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_rol text;
  v_caja public.cajas%ROWTYPE;
  v_tc public.turnos_caja%ROWTYPE;
  v_monto numeric(12,2);
BEGIN
  IF v_uid IS NULL OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente', 'cajero', 'mesero'])) THEN
    RAISE EXCEPTION 'Permisos de personal POS requeridos para abrir turno de caja.'
      USING ERRCODE = '42501';
  END IF;

  v_rol := privado.rol_actual_activo();

  IF p_monto_apertura IS NULL
     OR p_monto_apertura = 'NaN'::numeric
     OR p_monto_apertura = 'Infinity'::numeric
     OR p_monto_apertura = '-Infinity'::numeric
     OR p_monto_apertura < 0 THEN
    RETURN jsonb_build_object(
      'status', 'validation_error',
      'error_code', 'INVALID_OPENING_AMOUNT',
      'message', 'El fondo de apertura debe ser un monto válido mayor o igual a $0.00.'
    );
  END IF;
  v_monto := pg_catalog.round(p_monto_apertura, 2);

  IF p_turno_catalogo_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.turnos t WHERE t.id = p_turno_catalogo_id
  ) THEN
    RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'SHIFT_INVALID', 'message', 'Franja de turno inválida.');
  END IF;

  SELECT * INTO v_caja FROM public.cajas c WHERE c.id = p_caja_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'CAJA_NOT_FOUND', 'message', 'La caja seleccionada no existe.');
  END IF;

  IF v_caja.activo IS NOT TRUE THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'CAJA_INACTIVE', 'message', 'La caja seleccionada está desactivada.');
  END IF;

  IF v_rol NOT IN ('admin', 'gerente') AND EXISTS (
    SELECT 1 FROM public.turnos_caja tc WHERE tc.usuario_apertura_id = v_uid AND tc.estado = 'abierto'
  ) THEN
    RETURN jsonb_build_object(
      'status', 'error',
      'error_code', 'USER_ALREADY_HAS_OPEN_SHIFT',
      'message', 'Ya tienes un turno de caja abierto. Ciérralo antes de abrir otro.'
    );
  END IF;

  BEGIN
    INSERT INTO public.turnos_caja (
      sucursal_id, caja_id, turno_catalogo_id, usuario_apertura_id,
      estado, monto_apertura, efectivo_esperado
    )
    VALUES (
      v_caja.sucursal_id, v_caja.id, p_turno_catalogo_id, v_uid,
      'abierto', v_monto, v_monto
    )
    RETURNING * INTO v_tc;
  EXCEPTION WHEN unique_violation THEN
    RETURN jsonb_build_object(
      'status', 'error',
      'error_code', 'CAJA_ALREADY_OPEN',
      'message', 'Esta caja ya tiene un turno abierto en curso.'
    );
  END;

  INSERT INTO public.registros_auditoria (
    tabla, registro_id, accion, actor_usuario_id, rol_actor, motivo, datos_nuevos
  )
  VALUES (
    'turnos_caja',
    v_tc.id::text,
    'INSERT',
    v_uid,
    v_rol,
    'Apertura de turno de caja',
    jsonb_build_object(
      'caja_id', v_caja.id,
      'caja_codigo', v_caja.codigo,
      'monto_apertura', v_tc.monto_apertura,
      'turno_catalogo_id', p_turno_catalogo_id
    )
  );

  RETURN jsonb_build_object(
    'status', 'success',
    'turno_caja', jsonb_build_object(
      'id', v_tc.id,
      'caja_id', v_tc.caja_id,
      'caja_nombre', v_caja.nombre,
      'caja_codigo', v_caja.codigo,
      'turno_catalogo_id', v_tc.turno_catalogo_id,
      'usuario_apertura_id', v_tc.usuario_apertura_id,
      'abierto_en', v_tc.abierto_en,
      'estado', v_tc.estado,
      'monto_apertura', v_tc.monto_apertura
    )
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.registrar_movimiento_caja_v1(
  p_turno_caja_id bigint,
  p_categoria_id bigint,
  p_monto numeric,
  p_descripcion text,
  p_supervisor_id uuid DEFAULT NULL,
  p_pin text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_rol text;
  v_tc public.turnos_caja%ROWTYPE;
  v_cat public.categorias_movimiento_caja%ROWTYPE;
  v_auth jsonb;
  v_autorizado_por uuid := NULL;
  v_monto numeric(12,2);
  v_desc text;
  v_mov public.movimientos_caja%ROWTYPE;
BEGIN
  IF v_uid IS NULL OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente', 'cajero', 'mesero'])) THEN
    RAISE EXCEPTION 'Permisos de personal POS requeridos para registrar movimientos de caja.'
      USING ERRCODE = '42501';
  END IF;

  v_rol := privado.rol_actual_activo();

  IF p_monto IS NULL
     OR p_monto = 'NaN'::numeric
     OR p_monto = 'Infinity'::numeric
     OR p_monto = '-Infinity'::numeric
     OR p_monto <= 0 THEN
    RETURN jsonb_build_object(
      'status', 'validation_error',
      'error_code', 'INVALID_AMOUNT',
      'message', 'El monto del movimiento debe ser mayor a $0.00.'
    );
  END IF;
  v_monto := pg_catalog.round(p_monto, 2);

  v_desc := NULLIF(pg_catalog.left(pg_catalog.btrim(COALESCE(p_descripcion, '')), 250), '');
  IF v_desc IS NULL OR pg_catalog.char_length(v_desc) < 3 THEN
    RETURN jsonb_build_object(
      'status', 'validation_error',
      'error_code', 'INVALID_DESCRIPTION',
      'message', 'Ingresa una descripción de al menos 3 caracteres.'
    );
  END IF;

  SELECT * INTO v_tc
  FROM public.turnos_caja tc
  WHERE tc.id = p_turno_caja_id
  FOR UPDATE;

  IF NOT FOUND OR v_tc.estado <> 'abierto' THEN
    RETURN jsonb_build_object(
      'status', 'error',
      'error_code', 'SHIFT_NOT_OPEN',
      'message', 'El turno de caja no está abierto.'
    );
  END IF;

  IF v_rol NOT IN ('admin', 'gerente') AND v_tc.usuario_apertura_id <> v_uid THEN
    RETURN jsonb_build_object(
      'status', 'error',
      'error_code', 'SHIFT_NOT_OWNED',
      'message', 'Solo puedes registrar movimientos en tu propio turno abierto.'
    );
  END IF;

  SELECT * INTO v_cat
  FROM public.categorias_movimiento_caja c
  WHERE c.id = p_categoria_id
    AND c.activo = true;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'status', 'error',
      'error_code', 'CATEGORY_INVALID',
      'message', 'Categoría de movimiento inválida o inactiva.'
    );
  END IF;

  IF v_cat.requiere_autorizacion_gerente THEN
    v_auth := privado.verificar_autorizacion_supervisor(p_supervisor_id, p_pin, 'movimiento_caja');
    IF NOT COALESCE((v_auth->>'ok')::boolean, false) THEN
      RETURN jsonb_build_object(
        'status', 'error',
        'error_code', v_auth->>'error_code',
        'message', v_auth->>'message'
      );
    END IF;
    v_autorizado_por := NULLIF(v_auth->>'supervisor_id', '')::uuid;
  END IF;

  IF v_cat.tipo = 'egreso' AND v_monto > COALESCE(v_tc.efectivo_esperado, 0) THEN
    RETURN jsonb_build_object(
      'status', 'error',
      'error_code', 'INSUFFICIENT_CASH_IN_SHIFT',
      'message', 'El retiro excede el efectivo disponible esperado en el turno.'
    );
  END IF;

  INSERT INTO public.movimientos_caja (
    sucursal_id, turno_caja_id, categoria_id, tipo, monto, descripcion,
    registrado_por, autorizado_por, estado
  )
  VALUES (
    v_tc.sucursal_id, v_tc.id, v_cat.id, v_cat.tipo, v_monto, v_desc,
    v_uid, v_autorizado_por, 'activo'
  )
  RETURNING * INTO v_mov;

  PERFORM pg_catalog.set_config('app.allow_financial_mutation', 'on', true);
  BEGIN
    UPDATE public.turnos_caja
    SET total_ingresos_manuales = total_ingresos_manuales + CASE WHEN v_cat.tipo = 'ingreso' THEN v_monto ELSE 0 END,
        total_egresos_manuales = total_egresos_manuales + CASE WHEN v_cat.tipo = 'egreso' THEN v_monto ELSE 0 END,
        efectivo_esperado = efectivo_esperado + CASE WHEN v_cat.tipo = 'ingreso' THEN v_monto ELSE -v_monto END
    WHERE id = v_tc.id;
  EXCEPTION WHEN OTHERS THEN
    PERFORM pg_catalog.set_config('app.allow_financial_mutation', '', true);
    RAISE;
  END;
  PERFORM pg_catalog.set_config('app.allow_financial_mutation', '', true);

  INSERT INTO public.registros_auditoria (
    tabla, registro_id, accion, actor_usuario_id, rol_actor, motivo, datos_nuevos
  )
  VALUES (
    'movimientos_caja',
    v_mov.id::text,
    'INSERT',
    v_uid,
    v_rol,
    v_desc,
    jsonb_build_object(
      'turno_caja_id', v_tc.id,
      'categoria', v_cat.nombre,
      'tipo', v_cat.tipo,
      'monto', v_monto,
      'autorizado_por', v_autorizado_por
    )
  );

  RETURN jsonb_build_object(
    'status', 'success',
    'movimiento', jsonb_build_object(
      'id', v_mov.id,
      'turno_caja_id', v_mov.turno_caja_id,
      'categoria_id', v_mov.categoria_id,
      'categoria_nombre', v_cat.nombre,
      'tipo', v_mov.tipo,
      'monto', v_mov.monto,
      'descripcion', v_mov.descripcion,
      'created_at', v_mov.created_at
    )
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.cerrar_turno_caja_v1(
  p_turno_caja_id bigint,
  p_efectivo_contado numeric,
  p_tarjeta_contada numeric DEFAULT NULL,
  p_transferencia_contada numeric DEFAULT NULL,
  p_desglose jsonb DEFAULT '{}'::jsonb,
  p_observaciones text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_rol text;
  v_tc public.turnos_caja%ROWTYPE;
  v_ef_contado numeric(12,2);
  v_tj_contada numeric(12,2);
  v_tr_contada numeric(12,2);
  v_ventas_ef numeric(12,2) := 0;
  v_ventas_tj numeric(12,2) := 0;
  v_ventas_tr numeric(12,2) := 0;
  v_reemb_ef numeric(12,2) := 0;
  v_propinas numeric(12,2) := 0;
  v_ingresos numeric(12,2) := 0;
  v_egresos numeric(12,2) := 0;
  v_ef_esperado numeric(12,2) := 0;
  v_diferencia numeric(12,2) := 0;
  v_estado_cierre text;
  v_obs text;
BEGIN
  IF v_uid IS NULL OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente', 'cajero', 'mesero'])) THEN
    RAISE EXCEPTION 'Permisos de personal POS requeridos para cerrar turno de caja.'
      USING ERRCODE = '42501';
  END IF;

  v_rol := privado.rol_actual_activo();

  IF p_efectivo_contado IS NULL
     OR p_efectivo_contado = 'NaN'::numeric
     OR p_efectivo_contado = 'Infinity'::numeric
     OR p_efectivo_contado = '-Infinity'::numeric
     OR p_efectivo_contado < 0 THEN
    RETURN jsonb_build_object(
      'status', 'validation_error',
      'error_code', 'INVALID_COUNTED_AMOUNT',
      'message', 'El efectivo contado debe ser un número válido mayor o igual a $0.00.'
    );
  END IF;
  v_ef_contado := pg_catalog.round(p_efectivo_contado, 2);

  IF p_tarjeta_contada IS NOT NULL THEN
    IF p_tarjeta_contada = 'NaN'::numeric OR p_tarjeta_contada = 'Infinity'::numeric OR p_tarjeta_contada = '-Infinity'::numeric OR p_tarjeta_contada < 0 THEN
      RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_COUNTED_AMOUNT', 'message', 'El monto contado de tarjeta no puede ser negativo.');
    END IF;
    v_tj_contada := pg_catalog.round(p_tarjeta_contada, 2);
  END IF;

  IF p_transferencia_contada IS NOT NULL THEN
    IF p_transferencia_contada = 'NaN'::numeric OR p_transferencia_contada = 'Infinity'::numeric OR p_transferencia_contada = '-Infinity'::numeric OR p_transferencia_contada < 0 THEN
      RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_COUNTED_AMOUNT', 'message', 'El monto contado de transferencia no puede ser negativo.');
    END IF;
    v_tr_contada := pg_catalog.round(p_transferencia_contada, 2);
  END IF;

  SELECT * INTO v_tc
  FROM public.turnos_caja tc
  WHERE tc.id = p_turno_caja_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'SHIFT_NOT_FOUND', 'message', 'Turno de caja no encontrado.');
  END IF;

  IF v_tc.estado <> 'abierto' THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'SHIFT_ALREADY_CLOSED', 'message', 'Este turno de caja ya fue cerrado previamente.');
  END IF;

  IF v_rol NOT IN ('admin', 'gerente') AND v_tc.usuario_apertura_id <> v_uid THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'SHIFT_NOT_OWNED', 'message', 'Solo el titular del turno o gerencia pueden cerrar esta caja.');
  END IF;

  -- Recalcular totales exactos desde pagos_pedido + movimientos_caja para evitar cualquier deriva
  SELECT
    COALESCE(SUM(CASE
      WHEN pp.tipo_transaccion = 'cobro' AND (cf.tipo_cuenta = 'efectivo' OR pg_catalog.lower(mp.nombre) LIKE '%efectivo%')
      THEN pp.monto ELSE 0 END), 0)::numeric(12,2),
    COALESCE(SUM(CASE
      WHEN pp.tipo_transaccion = 'reembolso' AND (cf.tipo_cuenta = 'efectivo' OR pg_catalog.lower(mp.nombre) LIKE '%efectivo%')
      THEN pp.monto ELSE 0 END), 0)::numeric(12,2),
    GREATEST(0::numeric(12,2), COALESCE(SUM(CASE
      WHEN (cf.tipo_cuenta = 'terminal_pos' OR pg_catalog.lower(mp.nombre) LIKE '%tarjeta%')
      THEN CASE WHEN pp.tipo_transaccion = 'cobro' THEN pp.monto ELSE -pp.monto END
      ELSE 0 END), 0))::numeric(12,2),
    GREATEST(0::numeric(12,2), COALESCE(SUM(CASE
      WHEN (cf.tipo_cuenta = 'banco' OR pg_catalog.lower(mp.nombre) LIKE '%transfer%')
      THEN CASE WHEN pp.tipo_transaccion = 'cobro' THEN pp.monto ELSE -pp.monto END
      ELSE 0 END), 0))::numeric(12,2),
    GREATEST(0::numeric(12,2), COALESCE(SUM(CASE
      WHEN pp.tipo_transaccion = 'cobro' THEN pp.propina ELSE -pp.propina END), 0))::numeric(12,2)
  INTO v_ventas_ef, v_reemb_ef, v_ventas_tj, v_ventas_tr, v_propinas
  FROM public.pagos_pedido pp
  JOIN public.metodos_pago mp ON mp.id = pp.metodo_pago_id
  LEFT JOIN public.cuentas_financieras cf ON cf.id = mp.cuenta_financiera_id
  WHERE pp.turno_caja_id = p_turno_caja_id
    AND pp.estado = 'aprobado';

  SELECT
    COALESCE(SUM(CASE WHEN mc.tipo = 'ingreso' THEN mc.monto ELSE 0 END), 0)::numeric(12,2),
    COALESCE(SUM(CASE WHEN mc.tipo = 'egreso' THEN mc.monto ELSE 0 END), 0)::numeric(12,2)
  INTO v_ingresos, v_egresos
  FROM public.movimientos_caja mc
  WHERE mc.turno_caja_id = p_turno_caja_id
    AND mc.estado = 'activo';

  v_ef_esperado := pg_catalog.round(
    v_tc.monto_apertura + v_ventas_ef + v_ingresos - v_egresos - v_reemb_ef,
    2
  );
  v_diferencia := pg_catalog.round(v_ef_contado - v_ef_esperado, 2);

  v_estado_cierre := CASE
    WHEN pg_catalog.abs(v_diferencia) < 0.50 THEN 'cerrado_ok'
    WHEN v_diferencia >= 0.50 THEN 'cerrado_sobrante'
    ELSE 'cerrado_faltante'
  END;

  v_obs := NULLIF(pg_catalog.left(pg_catalog.btrim(COALESCE(p_observaciones, '')), 500), '');

  PERFORM pg_catalog.set_config('app.allow_financial_mutation', 'on', true);
  BEGIN
    UPDATE public.turnos_caja
    SET usuario_cierre_id = v_uid,
        cerrado_en = now(),
        estado = v_estado_cierre,
        total_ventas_efectivo = v_ventas_ef,
        total_ventas_tarjeta = v_ventas_tj,
        total_ventas_transferencia = v_ventas_tr,
        total_reembolsos_efectivo = v_reemb_ef,
        total_ingresos_manuales = v_ingresos,
        total_egresos_manuales = v_egresos,
        total_propinas = v_propinas,
        efectivo_esperado = v_ef_esperado,
        efectivo_contado = v_ef_contado,
        tarjeta_contada = v_tj_contada,
        transferencia_contada = v_tr_contada,
        diferencia_efectivo = v_diferencia,
        desglose_denominaciones = COALESCE(p_desglose, '{}'::jsonb),
        observaciones_cierre = v_obs
    WHERE id = p_turno_caja_id
    RETURNING * INTO v_tc;
  EXCEPTION WHEN OTHERS THEN
    PERFORM pg_catalog.set_config('app.allow_financial_mutation', '', true);
    RAISE;
  END;
  PERFORM pg_catalog.set_config('app.allow_financial_mutation', '', true);

  INSERT INTO public.registros_auditoria (
    tabla, registro_id, accion, actor_usuario_id, rol_actor, motivo, datos_anteriores, datos_nuevos
  )
  VALUES (
    'turnos_caja',
    v_tc.id::text,
    'UPDATE',
    v_uid,
    v_rol,
    COALESCE(v_obs, 'Arqueo ciego y cierre de turno de caja'),
    jsonb_build_object('estado', 'abierto'),
    jsonb_build_object(
      'estado', v_tc.estado,
      'monto_apertura', v_tc.monto_apertura,
      'total_ventas_efectivo', v_tc.total_ventas_efectivo,
      'total_ventas_tarjeta', v_tc.total_ventas_tarjeta,
      'total_ventas_transferencia', v_tc.total_ventas_transferencia,
      'total_reembolsos_efectivo', v_tc.total_reembolsos_efectivo,
      'total_ingresos_manuales', v_tc.total_ingresos_manuales,
      'total_egresos_manuales', v_tc.total_egresos_manuales,
      'total_propinas', v_tc.total_propinas,
      'efectivo_esperado', v_tc.efectivo_esperado,
      'efectivo_contado', v_tc.efectivo_contado,
      'diferencia_efectivo', v_tc.diferencia_efectivo
    )
  );

  RETURN jsonb_build_object(
    'status', 'success',
    'corte', jsonb_build_object(
      'id', v_tc.id,
      'caja_id', v_tc.caja_id,
      'estado', v_tc.estado,
      'abierto_en', v_tc.abierto_en,
      'cerrado_en', v_tc.cerrado_en,
      'monto_apertura', v_tc.monto_apertura,
      'total_ventas_efectivo', v_tc.total_ventas_efectivo,
      'total_ventas_tarjeta', v_tc.total_ventas_tarjeta,
      'total_ventas_transferencia', v_tc.total_ventas_transferencia,
      'total_reembolsos_efectivo', v_tc.total_reembolsos_efectivo,
      'total_ingresos_manuales', v_tc.total_ingresos_manuales,
      'total_egresos_manuales', v_tc.total_egresos_manuales,
      'total_propinas', v_tc.total_propinas,
      'efectivo_esperado', v_tc.efectivo_esperado,
      'efectivo_contado', v_tc.efectivo_contado,
      'tarjeta_contada', v_tc.tarjeta_contada,
      'transferencia_contada', v_tc.transferencia_contada,
      'diferencia_efectivo', v_tc.diferencia_efectivo,
      'observaciones_cierre', v_tc.observaciones_cierre
    )
  );
END;
$function$;

-- --------------------------------------------------------------------------------------
-- 3. COBROS MÚLTIPLES (SPLIT BILL), COBRO MASIVO, DESCUENTOS Y CANCELACIÓN AUDITADA
-- --------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.registrar_pago_orden_v1(
  p_order_id bigint,
  p_pagos jsonb,
  p_turno_caja_id bigint DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_rol text;
  v_shift_res jsonb;
  v_turno_caja_id bigint;
  v_order public.orders%ROWTYPE;
  v_neto numeric(12,2);
  v_saldo_pendiente numeric(12,2);
  v_elem jsonb;
  v_metodo_id bigint;
  v_mp_nombre text;
  v_tipo_cuenta text;
  v_monto numeric(12,2);
  v_propina numeric(12,2);
  v_recibido numeric(12,2);
  v_cambio numeric(12,2);
  v_comensal smallint;
  v_ref text;
  v_lote_monto numeric(12,2) := 0;
  v_cambio_total numeric(12,2) := 0;
  v_ef_add numeric(12,2) := 0;
  v_tj_add numeric(12,2) := 0;
  v_tr_add numeric(12,2) := 0;
  v_prop_add numeric(12,2) := 0;
  v_metodo_principal bigint;
  v_pagos_resueltos jsonb := '[]'::jsonb;
  v_pago_row jsonb;
  v_pago_id bigint;
  v_pagos_ids bigint[] := ARRAY[]::bigint[];
  v_updated_order public.orders%ROWTYPE;
BEGIN
  IF v_uid IS NULL OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente', 'cajero', 'mesero'])) THEN
    RAISE EXCEPTION 'Permisos de personal POS requeridos para registrar pagos.'
      USING ERRCODE = '42501';
  END IF;

  v_rol := privado.rol_actual_activo();

  IF p_order_id IS NULL THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_NOT_FOUND', 'message', 'Orden inválida.');
  END IF;

  IF p_pagos IS NULL OR jsonb_typeof(p_pagos) <> 'array' OR jsonb_array_length(p_pagos) = 0 THEN
    RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'EMPTY_PAYMENTS', 'message', 'Debes registrar al menos una línea de pago.');
  END IF;

  IF jsonb_array_length(p_pagos) > 20 THEN
    RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'MAX_PAYMENTS_EXCEEDED', 'message', 'Máximo 20 pagos por operación.');
  END IF;

  SELECT * INTO v_order
  FROM public.orders o
  WHERE o.id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_NOT_FOUND', 'message', 'Orden no encontrada.');
  END IF;

  IF v_order.estado_pedido = 'cancelado' THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_CANCELLED', 'message', 'No se puede cobrar una orden cancelada.');
  END IF;

  IF v_order.estado_pago = 'reembolsado' THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_REFUNDED', 'message', 'La orden fue reembolsada y no admite cobros.');
  END IF;

  IF v_order.estado_pago = 'pagado' THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_ALREADY_PAID', 'message', 'Esta orden ya se encuentra liquidada en su totalidad.');
  END IF;

  -- Opción A: turno_caja abierto obligatorio para TODO cobro (Efectivo, Tarjeta, Transferencia)
  v_shift_res := privado.resolver_turno_caja_abierto(p_turno_caja_id);
  IF NOT COALESCE((v_shift_res->>'ok')::boolean, false) THEN
    RETURN jsonb_build_object(
      'status', 'error',
      'error_code', v_shift_res->>'error_code',
      'message', v_shift_res->>'message'
    );
  END IF;
  v_turno_caja_id := (v_shift_res->>'turno_caja_id')::bigint;

  -- Recalcular base autoritativa antes de aceptar pagos
  v_order := privado.recalcular_orden_financiera(p_order_id);
  v_neto := GREATEST(
    0::numeric(12,2),
    COALESCE(v_order.subtotal, 0) - COALESCE(v_order.total_descuentos, 0)
    + COALESCE(v_order.costo_envio, 0) + COALESCE(v_order.cargo_servicio, 0) + COALESCE(v_order.total_impuestos, 0)
  );
  v_saldo_pendiente := GREATEST(0::numeric(12,2), v_neto - COALESCE(v_order.total_pagado, 0));

  IF v_saldo_pendiente <= 0 THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_ALREADY_PAID', 'message', 'La orden no tiene saldo pendiente por cobrar.');
  END IF;

  FOR v_elem IN SELECT * FROM jsonb_array_elements(p_pagos) LOOP
    IF jsonb_typeof(v_elem) <> 'object' THEN
      RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_PAYMENT_FORMAT', 'message', 'Formato de pago inválido.');
    END IF;

    IF COALESCE(v_elem->>'metodo_pago_id', '') !~ '^[0-9]+$' THEN
      RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'PAYMENT_METHOD_INVALID', 'message', 'Método de pago inválido.');
    END IF;
    v_metodo_id := (v_elem->>'metodo_pago_id')::bigint;

    SELECT mp.nombre, cf.tipo_cuenta
    INTO v_mp_nombre, v_tipo_cuenta
    FROM public.metodos_pago mp
    LEFT JOIN public.cuentas_financieras cf ON cf.id = mp.cuenta_financiera_id
    WHERE mp.id = v_metodo_id
      AND mp.activo = true
      AND mp.disponible_pos = true;

    IF NOT FOUND THEN
      RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'PAYMENT_METHOD_INVALID', 'message', 'Método de pago inválido o deshabilitado en POS.');
    END IF;

    BEGIN
      v_monto := (v_elem->>'monto')::numeric;
      v_propina := COALESCE(NULLIF(v_elem->>'propina', '')::numeric, 0);
      v_recibido := NULLIF(v_elem->>'monto_recibido', '')::numeric;
    EXCEPTION WHEN OTHERS THEN
      RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_PAYMENT_AMOUNT', 'message', 'Los importes del pago deben ser numéricos válidos.');
    END;

    IF v_monto IS NULL OR v_monto = 'NaN'::numeric OR v_monto = 'Infinity'::numeric OR v_monto = '-Infinity'::numeric OR v_monto <= 0 THEN
      RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_PAYMENT_AMOUNT', 'message', 'Cada pago aplicado debe ser mayor a $0.00.');
    END IF;
    v_monto := pg_catalog.round(v_monto, 2);

    IF v_propina = 'NaN'::numeric OR v_propina = 'Infinity'::numeric OR v_propina = '-Infinity'::numeric OR v_propina < 0 THEN
      RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_TIP', 'message', 'La propina no puede ser negativa.');
    END IF;
    v_propina := pg_catalog.round(v_propina, 2);

    IF v_recibido IS NOT NULL AND (v_recibido = 'NaN'::numeric OR v_recibido = 'Infinity'::numeric OR v_recibido = '-Infinity'::numeric OR v_recibido < 0) THEN
      RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_PAYMENT_AMOUNT', 'message', 'El monto recibido es inválido.');
    END IF;

    IF v_tipo_cuenta = 'efectivo' OR pg_catalog.lower(v_mp_nombre) LIKE '%efectivo%' THEN
      IF v_recibido IS NOT NULL THEN
        v_recibido := pg_catalog.round(v_recibido, 2);
        IF v_recibido < (v_monto + v_propina) THEN
          RETURN jsonb_build_object(
            'status', 'validation_error',
            'error_code', 'INSUFFICIENT_AMOUNT_RECEIVED',
            'message', 'El efectivo recibido es menor al total a cobrar (monto + propina).'
          );
        END IF;
        v_cambio := pg_catalog.round(v_recibido - (v_monto + v_propina), 2);
      ELSE
        v_recibido := pg_catalog.round(v_monto + v_propina, 2);
        v_cambio := 0;
      END IF;
      v_ef_add := v_ef_add + v_monto;
    ELSE
      v_cambio := 0;
      v_recibido := COALESCE(pg_catalog.round(v_recibido, 2), pg_catalog.round(v_monto + v_propina, 2));
      IF v_tipo_cuenta = 'terminal_pos' OR pg_catalog.lower(v_mp_nombre) LIKE '%tarjeta%' THEN
        v_tj_add := v_tj_add + v_monto;
      ELSE
        v_tr_add := v_tr_add + v_monto;
      END IF;
    END IF;

    v_comensal := NULL;
    IF NULLIF(pg_catalog.btrim(COALESCE(v_elem->>'numero_comensal', '')), '') IS NOT NULL THEN
      IF (v_elem->>'numero_comensal') !~ '^[0-9]+$' OR (v_elem->>'numero_comensal')::int < 1 OR (v_elem->>'numero_comensal')::int > 100 THEN
        RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_GUEST_NUMBER', 'message', 'Número de comensal inválido.');
      END IF;
      v_comensal := (v_elem->>'numero_comensal')::smallint;
    END IF;

    v_ref := NULLIF(pg_catalog.left(pg_catalog.btrim(COALESCE(v_elem->>'referencia_externa', '')), 120), '');

    v_lote_monto := v_lote_monto + v_monto;
    v_prop_add := v_prop_add + v_propina;
    v_cambio_total := v_cambio_total + v_cambio;
    IF v_metodo_principal IS NULL THEN
      v_metodo_principal := v_metodo_id;
    END IF;

    v_pagos_resueltos := v_pagos_resueltos || jsonb_build_array(
      jsonb_build_object(
        'metodo_pago_id', v_metodo_id,
        'monto', v_monto,
        'propina', v_propina,
        'monto_recibido', v_recibido,
        'cambio_entregado', v_cambio,
        'numero_comensal', v_comensal,
        'referencia_externa', v_ref
      )
    );
  END LOOP;

  IF v_lote_monto > v_saldo_pendiente THEN
    RETURN jsonb_build_object(
      'status', 'validation_error',
      'error_code', 'OVERPAYMENT_NOT_ALLOWED',
      'message', format('El monto a cobrar ($%s) supera el saldo pendiente de la cuenta ($%s).', v_lote_monto, v_saldo_pendiente)
    );
  END IF;

  FOR v_pago_row IN SELECT * FROM jsonb_array_elements(v_pagos_resueltos) LOOP
    INSERT INTO public.pagos_pedido (
      sucursal_id, order_id, turno_caja_id, metodo_pago_id, registrado_por,
      tipo_transaccion, numero_comensal, monto, propina, monto_recibido, cambio_entregado,
      referencia_externa, estado
    )
    VALUES (
      v_order.sucursal_id,
      p_order_id,
      v_turno_caja_id,
      (v_pago_row->>'metodo_pago_id')::bigint,
      v_uid,
      'cobro',
      NULLIF(v_pago_row->>'numero_comensal', '')::smallint,
      (v_pago_row->>'monto')::numeric(12,2),
      (v_pago_row->>'propina')::numeric(12,2),
      NULLIF(v_pago_row->>'monto_recibido', '')::numeric(12,2),
      (v_pago_row->>'cambio_entregado')::numeric(12,2),
      NULLIF(v_pago_row->>'referencia_externa', ''),
      'aprobado'
    )
    RETURNING id INTO v_pago_id;

    v_pagos_ids := array_append(v_pagos_ids, v_pago_id);
  END LOOP;

  PERFORM pg_catalog.set_config('app.allow_financial_mutation', 'on', true);
  BEGIN
    UPDATE public.turnos_caja
    SET total_ventas_efectivo = total_ventas_efectivo + v_ef_add,
        total_ventas_tarjeta = total_ventas_tarjeta + v_tj_add,
        total_ventas_transferencia = total_ventas_transferencia + v_tr_add,
        total_propinas = total_propinas + v_prop_add,
        efectivo_esperado = efectivo_esperado + v_ef_add
    WHERE id = v_turno_caja_id;
  EXCEPTION WHEN OTHERS THEN
    PERFORM pg_catalog.set_config('app.allow_financial_mutation', '', true);
    RAISE;
  END;
  PERFORM pg_catalog.set_config('app.allow_financial_mutation', '', true);

  UPDATE public.orders
  SET turno_caja_id = COALESCE(turno_caja_id, v_turno_caja_id),
      metodo_pago_id = COALESCE(v_metodo_principal, metodo_pago_id)
  WHERE id = p_order_id;

  v_updated_order := privado.recalcular_orden_financiera(p_order_id);

  INSERT INTO public.eventos_pedido (order_id, tipo_evento, estado_anterior, estado_nuevo, actor_usuario_id, detalles)
  VALUES (
    p_order_id,
    'pago_registrado',
    v_order.estado_pago,
    v_updated_order.estado_pago,
    v_uid,
    jsonb_build_object(
      'turno_caja_id', v_turno_caja_id,
      'pagos_ids', v_pagos_ids,
      'monto_lote', v_lote_monto,
      'propina_lote', v_prop_add,
      'cambio_total', v_cambio_total,
      'rol_actor', v_rol
    )
  );

  RETURN jsonb_build_object(
    'status', 'success',
    'order_id', p_order_id,
    'turno_caja_id', v_turno_caja_id,
    'estado_pago', v_updated_order.estado_pago,
    'metodo_pago_id', v_updated_order.metodo_pago_id,
    'subtotal', v_updated_order.subtotal,
    'total_descuentos', v_updated_order.total_descuentos,
    'total_pagado', v_updated_order.total_pagado,
    'saldo_pendiente', GREATEST(0::numeric(12,2), (v_updated_order.total - v_updated_order.propina) - v_updated_order.total_pagado),
    'propina', v_updated_order.propina,
    'total', v_updated_order.total,
    'cambio_total', v_cambio_total,
    'pagos_ids', v_pagos_ids
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.cobrar_ordenes_masivo_v1(
  p_order_ids bigint[],
  p_turno_caja_id bigint DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_shift_res jsonb;
  v_turno_caja_id bigint;
  v_order public.orders%ROWTYPE;
  v_rec public.orders%ROWTYPE;
  v_neto numeric(12,2);
  v_saldo numeric(12,2);
  v_prop numeric(12,2);
  v_mp_nombre text;
  v_tipo_cuenta text;
  v_ef_add numeric(12,2) := 0;
  v_tj_add numeric(12,2) := 0;
  v_tr_add numeric(12,2) := 0;
  v_prop_add numeric(12,2) := 0;
  v_updated_ids bigint[] := ARRAY[]::bigint[];
  v_updated_count int := 0;
  v_skipped_cancelled int := 0;
  v_skipped_paid int := 0;
  v_skipped_partial int := 0;
  v_skipped_refunded int := 0;
BEGIN
  IF v_uid IS NULL OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente', 'cajero', 'mesero'])) THEN
    RAISE EXCEPTION 'Permisos de personal POS requeridos para cobro masivo de órdenes.'
      USING ERRCODE = '42501';
  END IF;

  IF p_order_ids IS NULL OR COALESCE(pg_catalog.cardinality(p_order_ids), 0) = 0 THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'EMPTY_ORDER_IDS', 'message', 'Debes seleccionar al menos una orden.');
  END IF;

  IF pg_catalog.array_ndims(p_order_ids) <> 1 THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'INVALID_ORDER_IDS', 'message', 'La lista de órdenes debe ser un arreglo unidimensional.');
  END IF;

  IF pg_catalog.cardinality(p_order_ids) > 200 THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_IDS_LIMIT_EXCEEDED', 'message', 'Se excedió el límite de órdenes por operación masiva.');
  END IF;

  -- Pre-verificar órdenes elegibles antes de exigir turno abierto (evita ocultar ORDER_ALREADY_PAID / ORDER_REFUNDED / ORDER_CANCELLED)
  FOR v_order IN
    SELECT o.*
    FROM public.orders o
    WHERE o.id IN (SELECT DISTINCT u_id FROM pg_catalog.unnest(p_order_ids) AS u_id WHERE u_id IS NOT NULL)
    ORDER BY o.id ASC
    FOR UPDATE
  LOOP
    IF v_order.estado_pedido = 'cancelado' THEN
      v_skipped_cancelled := v_skipped_cancelled + 1;
    ELSIF v_order.estado_pago = 'pagado' THEN
      v_skipped_paid := v_skipped_paid + 1;
    ELSIF v_order.estado_pago = 'reembolsado' THEN
      v_skipped_refunded := v_skipped_refunded + 1;
    ELSIF v_order.estado_pago = 'parcial' THEN
      v_skipped_partial := v_skipped_partial + 1;
    ELSE
      v_updated_count := v_updated_count + 1;
    END IF;
  END LOOP;

  IF v_updated_count = 0 THEN
    IF v_skipped_cancelled > 0 THEN
      RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_CANCELLED', 'message', 'Las órdenes seleccionadas están canceladas y no pueden cobrarse.');
    ELSIF v_skipped_partial > 0 THEN
      RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_PARTIAL_PAYMENT', 'message', 'Las órdenes con pago parcial deben liquidarse desde el detalle de la cuenta.');
    ELSIF v_skipped_paid > 0 THEN
      RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_ALREADY_PAID', 'message', 'Las órdenes seleccionadas ya fueron cobradas previamente.');
    ELSIF v_skipped_refunded > 0 THEN
      RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_REFUNDED', 'message', 'Las órdenes seleccionadas fueron reembolsadas.');
    END IF;
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_NOT_FOUND', 'message', 'No se encontraron órdenes válidas para cobrar.');
  END IF;

  -- Reiniciar contadores para ejecución real con turno validado
  v_updated_count := 0;
  v_skipped_cancelled := 0;
  v_skipped_paid := 0;
  v_skipped_partial := 0;
  v_skipped_refunded := 0;

  v_shift_res := privado.resolver_turno_caja_abierto(p_turno_caja_id);
  IF NOT COALESCE((v_shift_res->>'ok')::boolean, false) THEN
    RETURN jsonb_build_object(
      'status', 'error',
      'error_code', v_shift_res->>'error_code',
      'message', v_shift_res->>'message'
    );
  END IF;
  v_turno_caja_id := (v_shift_res->>'turno_caja_id')::bigint;

  FOR v_order IN
    SELECT o.*
    FROM public.orders o
    WHERE o.id IN (SELECT DISTINCT u_id FROM pg_catalog.unnest(p_order_ids) AS u_id WHERE u_id IS NOT NULL)
    ORDER BY o.id ASC
  LOOP
    IF v_order.estado_pedido = 'cancelado' THEN
      v_skipped_cancelled := v_skipped_cancelled + 1;
      CONTINUE;
    END IF;

    IF v_order.estado_pago = 'pagado' THEN
      v_skipped_paid := v_skipped_paid + 1;
      CONTINUE;
    END IF;

    IF v_order.estado_pago = 'reembolsado' THEN
      v_skipped_refunded := v_skipped_refunded + 1;
      CONTINUE;
    END IF;

    IF v_order.estado_pago = 'parcial' THEN
      v_skipped_partial := v_skipped_partial + 1;
      CONTINUE;
    END IF;

    v_rec := privado.recalcular_orden_financiera(v_order.id);
    v_neto := GREATEST(0::numeric(12,2), v_rec.total - COALESCE(v_rec.propina, 0));
    v_saldo := GREATEST(0::numeric(12,2), v_neto - COALESCE(v_rec.total_pagado, 0));
    v_prop := GREATEST(0::numeric(12,2), COALESCE(v_rec.propina, 0));

    IF v_saldo > 0 THEN
      SELECT mp.nombre, cf.tipo_cuenta
      INTO v_mp_nombre, v_tipo_cuenta
      FROM public.metodos_pago mp
      LEFT JOIN public.cuentas_financieras cf ON cf.id = mp.cuenta_financiera_id
      WHERE mp.id = v_rec.metodo_pago_id;

      INSERT INTO public.pagos_pedido (
        sucursal_id, order_id, turno_caja_id, metodo_pago_id, registrado_por,
        tipo_transaccion, monto, propina, monto_recibido, cambio_entregado, estado
      )
      VALUES (
        v_rec.sucursal_id, v_rec.id, v_turno_caja_id, v_rec.metodo_pago_id, v_uid,
        'cobro', v_saldo, v_prop, v_saldo + v_prop, 0, 'aprobado'
      );

      IF v_tipo_cuenta = 'efectivo' OR pg_catalog.lower(COALESCE(v_mp_nombre, '')) LIKE '%efectivo%' THEN
        v_ef_add := v_ef_add + v_saldo;
      ELSIF v_tipo_cuenta = 'terminal_pos' OR pg_catalog.lower(COALESCE(v_mp_nombre, '')) LIKE '%tarjeta%' THEN
        v_tj_add := v_tj_add + v_saldo;
      ELSE
        v_tr_add := v_tr_add + v_saldo;
      END IF;
      v_prop_add := v_prop_add + v_prop;
    END IF;

    UPDATE public.orders
    SET turno_caja_id = COALESCE(turno_caja_id, v_turno_caja_id)
    WHERE id = v_rec.id;

    PERFORM privado.recalcular_orden_financiera(v_rec.id);

    v_updated_ids := array_append(v_updated_ids, v_rec.id);
    v_updated_count := v_updated_count + 1;
  END LOOP;

  IF v_updated_count > 0 THEN
    PERFORM pg_catalog.set_config('app.allow_financial_mutation', 'on', true);
    BEGIN
      UPDATE public.turnos_caja
      SET total_ventas_efectivo = total_ventas_efectivo + v_ef_add,
          total_ventas_tarjeta = total_ventas_tarjeta + v_tj_add,
          total_ventas_transferencia = total_ventas_transferencia + v_tr_add,
          total_propinas = total_propinas + v_prop_add,
          efectivo_esperado = efectivo_esperado + v_ef_add
      WHERE id = v_turno_caja_id;
    EXCEPTION WHEN OTHERS THEN
      PERFORM pg_catalog.set_config('app.allow_financial_mutation', '', true);
      RAISE;
    END;
    PERFORM pg_catalog.set_config('app.allow_financial_mutation', '', true);
  END IF;

  IF v_updated_count = 0 THEN
    IF v_skipped_cancelled > 0 THEN
      RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_CANCELLED', 'message', 'Las órdenes seleccionadas están canceladas y no pueden cobrarse.');
    ELSIF v_skipped_partial > 0 THEN
      RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_PARTIAL_PAYMENT', 'message', 'Las órdenes con pago parcial deben liquidarse desde el detalle de la cuenta.');
    ELSIF v_skipped_paid > 0 THEN
      RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_ALREADY_PAID', 'message', 'Las órdenes seleccionadas ya fueron cobradas previamente.');
    ELSIF v_skipped_refunded > 0 THEN
      RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_REFUNDED', 'message', 'Las órdenes seleccionadas fueron reembolsadas.');
    END IF;
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_NOT_FOUND', 'message', 'No se encontraron órdenes válidas para cobrar.');
  END IF;

  RETURN jsonb_build_object(
    'status', 'success',
    'turno_caja_id', v_turno_caja_id,
    'updated_count', v_updated_count,
    'updated_ids', v_updated_ids,
    'skipped_cancelled', v_skipped_cancelled,
    'skipped_paid', v_skipped_paid,
    'skipped_partial', v_skipped_partial,
    'skipped_refunded', v_skipped_refunded
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.aplicar_descuento_orden_v1(
  p_order_id bigint,
  p_tipo text,
  p_etiqueta text,
  p_motivo text,
  p_valor numeric DEFAULT NULL,
  p_supervisor_id uuid DEFAULT NULL,
  p_pin text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_rol text;
  v_auth jsonb;
  v_sup_id uuid;
  v_order public.orders%ROWTYPE;
  v_etiqueta text;
  v_motivo text;
  v_neto_actual numeric(12,2);
  v_disponible_descontar numeric(12,2);
  v_porcentaje numeric(5,2) := NULL;
  v_monto_desc numeric(12,2);
  v_desc_id bigint;
  v_updated public.orders%ROWTYPE;
BEGIN
  IF v_uid IS NULL OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente', 'cajero', 'mesero'])) THEN
    RAISE EXCEPTION 'Permisos de personal POS requeridos para aplicar descuentos.'
      USING ERRCODE = '42501';
  END IF;

  v_rol := privado.rol_actual_activo();

  IF p_tipo IS NULL OR p_tipo NOT IN ('porcentaje', 'monto_fijo', 'cortesia') THEN
    RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_DISCOUNT_TYPE', 'message', 'Tipo de descuento inválido.');
  END IF;

  v_etiqueta := NULLIF(pg_catalog.left(pg_catalog.btrim(COALESCE(p_etiqueta, '')), 80), '');
  v_motivo := NULLIF(pg_catalog.left(pg_catalog.btrim(COALESCE(p_motivo, '')), 250), '');
  IF v_etiqueta IS NULL OR pg_catalog.char_length(v_etiqueta) < 2
     OR v_motivo IS NULL OR pg_catalog.char_length(v_motivo) < 3 THEN
    RETURN jsonb_build_object(
      'status', 'validation_error',
      'error_code', 'DISCOUNT_REASON_REQUIRED',
      'message', 'Debes indicar etiqueta y motivo válido (mínimo 3 caracteres) para el descuento.'
    );
  END IF;

  v_auth := privado.verificar_autorizacion_supervisor(p_supervisor_id, p_pin, 'descuento_orden');
  IF NOT COALESCE((v_auth->>'ok')::boolean, false) THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', v_auth->>'error_code', 'message', v_auth->>'message');
  END IF;
  v_sup_id := NULLIF(v_auth->>'supervisor_id', '')::uuid;

  SELECT * INTO v_order FROM public.orders o WHERE o.id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_NOT_FOUND', 'message', 'Orden no encontrada.');
  END IF;

  IF v_order.estado_pedido = 'cancelado' THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_CANCELLED', 'message', 'No se puede aplicar descuento a una orden cancelada.');
  END IF;

  IF v_order.estado_pago = 'reembolsado' THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_REFUNDED', 'message', 'La orden ya fue reembolsada.');
  END IF;

  v_order := privado.recalcular_orden_financiera(p_order_id);
  v_neto_actual := GREATEST(0::numeric(12,2), v_order.total - COALESCE(v_order.propina, 0));
  v_disponible_descontar := GREATEST(0::numeric(12,2), v_neto_actual - COALESCE(v_order.total_pagado, 0));

  IF v_disponible_descontar <= 0 THEN
    RETURN jsonb_build_object(
      'status', 'error',
      'error_code', 'DISCOUNT_EXCEEDS_BALANCE',
      'message', 'La orden ya está cubierta; anula o reembolsa un pago antes de aplicar descuento.'
    );
  END IF;

  IF p_tipo = 'porcentaje' THEN
    IF p_valor IS NULL OR p_valor = 'NaN'::numeric OR p_valor = 'Infinity'::numeric OR p_valor <= 0 OR p_valor > 100 THEN
      RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_DISCOUNT_VALUE', 'message', 'El porcentaje debe estar entre 0.01% y 100%.');
    END IF;
    v_porcentaje := pg_catalog.round(p_valor, 2);
    v_monto_desc := pg_catalog.round(v_order.subtotal * (v_porcentaje / 100.0), 2);
  ELSIF p_tipo = 'monto_fijo' THEN
    IF p_valor IS NULL OR p_valor = 'NaN'::numeric OR p_valor = 'Infinity'::numeric OR p_valor <= 0 THEN
      RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_DISCOUNT_VALUE', 'message', 'El monto del descuento debe ser mayor a $0.00.');
    END IF;
    v_monto_desc := pg_catalog.round(p_valor, 2);
  ELSE
    -- cortesia: si p_valor es NULL, bonifica el saldo restante completo
    IF p_valor IS NOT NULL AND (p_valor = 'NaN'::numeric OR p_valor = 'Infinity'::numeric OR p_valor <= 0) THEN
      RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_DISCOUNT_VALUE', 'message', 'El monto de cortesía es inválido.');
    END IF;
    v_monto_desc := COALESCE(pg_catalog.round(p_valor, 2), v_disponible_descontar);
  END IF;

  IF v_monto_desc <= 0 OR v_monto_desc > v_disponible_descontar THEN
    RETURN jsonb_build_object(
      'status', 'validation_error',
      'error_code', 'DISCOUNT_EXCEEDS_BALANCE',
      'message', format('El descuento ($%s) supera el saldo pendiente de la cuenta ($%s).', v_monto_desc, v_disponible_descontar)
    );
  END IF;

  INSERT INTO public.descuentos_pedido (
    sucursal_id, order_id, tipo, etiqueta, motivo, porcentaje, monto, estado, aplicado_por, autorizado_por
  )
  VALUES (
    v_order.sucursal_id, p_order_id, p_tipo, v_etiqueta, v_motivo, v_porcentaje, v_monto_desc, 'activo', v_uid, v_sup_id
  )
  RETURNING id INTO v_desc_id;

  v_updated := privado.recalcular_orden_financiera(p_order_id);

  INSERT INTO public.registros_auditoria (
    tabla, registro_id, accion, actor_usuario_id, rol_actor, motivo, datos_nuevos
  )
  VALUES (
    'descuentos_pedido',
    v_desc_id::text,
    'INSERT',
    v_uid,
    v_rol,
    v_motivo,
    jsonb_build_object(
      'order_id', p_order_id,
      'tipo', p_tipo,
      'etiqueta', v_etiqueta,
      'monto', v_monto_desc,
      'autorizado_por', v_sup_id
    )
  );

  RETURN jsonb_build_object(
    'status', 'success',
    'descuento_id', v_desc_id,
    'order_id', p_order_id,
    'subtotal', v_updated.subtotal,
    'total_descuentos', v_updated.total_descuentos,
    'total_pagado', v_updated.total_pagado,
    'total', v_updated.total,
    'estado_pago', v_updated.estado_pago
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.anular_descuento_orden_v1(
  p_descuento_id bigint,
  p_motivo text,
  p_supervisor_id uuid DEFAULT NULL,
  p_pin text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_rol text;
  v_auth jsonb;
  v_sup_id uuid;
  v_desc public.descuentos_pedido%ROWTYPE;
  v_motivo text;
  v_updated public.orders%ROWTYPE;
BEGIN
  IF v_uid IS NULL OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente', 'cajero', 'mesero'])) THEN
    RAISE EXCEPTION 'Permisos de personal POS requeridos.' USING ERRCODE = '42501';
  END IF;

  v_rol := privado.rol_actual_activo();
  v_motivo := NULLIF(pg_catalog.left(pg_catalog.btrim(COALESCE(p_motivo, '')), 250), '');
  IF v_motivo IS NULL OR pg_catalog.char_length(v_motivo) < 3 THEN
    RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'DISCOUNT_REASON_REQUIRED', 'message', 'Indica el motivo para anular el descuento.');
  END IF;

  v_auth := privado.verificar_autorizacion_supervisor(p_supervisor_id, p_pin, 'anular_descuento');
  IF NOT COALESCE((v_auth->>'ok')::boolean, false) THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', v_auth->>'error_code', 'message', v_auth->>'message');
  END IF;
  v_sup_id := NULLIF(v_auth->>'supervisor_id', '')::uuid;

  SELECT * INTO v_desc FROM public.descuentos_pedido d WHERE d.id = p_descuento_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'DISCOUNT_NOT_FOUND', 'message', 'Descuento no encontrado.');
  END IF;

  IF v_desc.estado <> 'activo' THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'DISCOUNT_ALREADY_VOID', 'message', 'Este descuento ya fue anulado.');
  END IF;

  PERFORM pg_catalog.set_config('app.allow_financial_mutation', 'on', true);
  BEGIN
    UPDATE public.descuentos_pedido
    SET estado = 'anulado',
        anulado_por = v_sup_id,
        anulado_en = now()
    WHERE id = p_descuento_id;
  EXCEPTION WHEN OTHERS THEN
    PERFORM pg_catalog.set_config('app.allow_financial_mutation', '', true);
    RAISE;
  END;
  PERFORM pg_catalog.set_config('app.allow_financial_mutation', '', true);

  v_updated := privado.recalcular_orden_financiera(v_desc.order_id);

  INSERT INTO public.registros_auditoria (
    tabla, registro_id, accion, actor_usuario_id, rol_actor, motivo, datos_anteriores, datos_nuevos
  )
  VALUES (
    'descuentos_pedido',
    p_descuento_id::text,
    'UPDATE',
    v_uid,
    v_rol,
    v_motivo,
    jsonb_build_object('estado', 'activo', 'monto', v_desc.monto),
    jsonb_build_object('estado', 'anulado', 'anulado_por', v_sup_id, 'order_id', v_desc.order_id)
  );

  RETURN jsonb_build_object(
    'status', 'success',
    'order_id', v_desc.order_id,
    'total_descuentos', v_updated.total_descuentos,
    'total', v_updated.total,
    'estado_pago', v_updated.estado_pago
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.anular_pago_pedido_v1(
  p_pago_id bigint,
  p_motivo text,
  p_supervisor_id uuid DEFAULT NULL,
  p_pin text DEFAULT NULL,
  p_turno_caja_id bigint DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_rol text;
  v_auth jsonb;
  v_sup_id uuid;
  v_motivo text;
  v_pago public.pagos_pedido%ROWTYPE;
  v_mp_nombre text;
  v_tipo_cuenta text;
  v_is_cash boolean := false;
  v_tc_pago public.turnos_caja%ROWTYPE;
  v_shift_res jsonb;
  v_open_turno_id bigint;
  v_updated public.orders%ROWTYPE;
BEGIN
  IF v_uid IS NULL OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente', 'cajero', 'mesero'])) THEN
    RAISE EXCEPTION 'Permisos de personal POS requeridos.' USING ERRCODE = '42501';
  END IF;

  v_rol := privado.rol_actual_activo();
  v_motivo := NULLIF(pg_catalog.left(pg_catalog.btrim(COALESCE(p_motivo, '')), 250), '');
  IF v_motivo IS NULL OR pg_catalog.char_length(v_motivo) < 5 THEN
    RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'CANCELLATION_REASON_REQUIRED', 'message', 'Debes indicar un motivo de al menos 5 caracteres para anular un cobro.');
  END IF;

  v_auth := privado.verificar_autorizacion_supervisor(p_supervisor_id, p_pin, 'anular_pago');
  IF NOT COALESCE((v_auth->>'ok')::boolean, false) THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', v_auth->>'error_code', 'message', v_auth->>'message');
  END IF;
  v_sup_id := NULLIF(v_auth->>'supervisor_id', '')::uuid;

  SELECT * INTO v_pago FROM public.pagos_pedido pp WHERE pp.id = p_pago_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'PAYMENT_NOT_FOUND', 'message', 'Cobro no encontrado.');
  END IF;

  IF v_pago.estado <> 'aprobado' OR v_pago.tipo_transaccion <> 'cobro' THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'PAYMENT_ALREADY_VOID', 'message', 'Solo pueden anularse cobros aprobados vigentes.');
  END IF;

  SELECT mp.nombre, cf.tipo_cuenta INTO v_mp_nombre, v_tipo_cuenta
  FROM public.metodos_pago mp
  LEFT JOIN public.cuentas_financieras cf ON cf.id = mp.cuenta_financiera_id
  WHERE mp.id = v_pago.metodo_pago_id;

  v_is_cash := (v_tipo_cuenta = 'efectivo' OR pg_catalog.lower(COALESCE(v_mp_nombre, '')) LIKE '%efectivo%');

  IF v_pago.turno_caja_id IS NOT NULL THEN
    SELECT * INTO v_tc_pago FROM public.turnos_caja tc WHERE tc.id = v_pago.turno_caja_id FOR UPDATE;
  END IF;

  IF v_pago.turno_caja_id IS NOT NULL AND v_tc_pago.estado = 'abierto' THEN
    -- El turno original sigue abierto: revertir directo en el mismo turno
    PERFORM pg_catalog.set_config('app.allow_financial_mutation', 'on', true);
    BEGIN
      UPDATE public.pagos_pedido
      SET estado = 'anulado',
          anulado_por = v_sup_id,
          anulado_en = now(),
          motivo_anulacion = v_motivo
      WHERE id = p_pago_id;

      UPDATE public.turnos_caja
      SET total_ventas_efectivo = GREATEST(0, total_ventas_efectivo - CASE WHEN v_is_cash THEN v_pago.monto ELSE 0 END),
          total_ventas_tarjeta = GREATEST(0, total_ventas_tarjeta - CASE WHEN NOT v_is_cash AND (v_tipo_cuenta = 'terminal_pos' OR pg_catalog.lower(COALESCE(v_mp_nombre, '')) LIKE '%tarjeta%') THEN v_pago.monto ELSE 0 END),
          total_ventas_transferencia = GREATEST(0, total_ventas_transferencia - CASE WHEN NOT v_is_cash AND NOT (v_tipo_cuenta = 'terminal_pos' OR pg_catalog.lower(COALESCE(v_mp_nombre, '')) LIKE '%tarjeta%') THEN v_pago.monto ELSE 0 END),
          total_propinas = GREATEST(0, total_propinas - v_pago.propina),
          efectivo_esperado = efectivo_esperado - CASE WHEN v_is_cash THEN v_pago.monto ELSE 0 END
      WHERE id = v_tc_pago.id;
    EXCEPTION WHEN OTHERS THEN
      PERFORM pg_catalog.set_config('app.allow_financial_mutation', '', true);
      RAISE;
    END;
    PERFORM pg_catalog.set_config('app.allow_financial_mutation', '', true);
  ELSE
    -- Turno ya cerrado: nunca mutar corte histórico; registrar reembolso inverso en turno abierto actual si hay salida física de efectivo
    IF v_is_cash THEN
      v_shift_res := privado.resolver_turno_caja_abierto(p_turno_caja_id);
      IF NOT COALESCE((v_shift_res->>'ok')::boolean, false) THEN
        RETURN jsonb_build_object(
          'status', 'error',
          'error_code', v_shift_res->>'error_code',
          'message', 'El cobro pertenece a un turno cerrado; abre un turno actual para registrar el reembolso en efectivo.'
        );
      END IF;
      v_open_turno_id := (v_shift_res->>'turno_caja_id')::bigint;
    ELSE
      v_open_turno_id := NULL;
    END IF;

    INSERT INTO public.pagos_pedido (
      sucursal_id, order_id, turno_caja_id, metodo_pago_id, registrado_por,
      tipo_transaccion, numero_comensal, monto, propina, referencia_externa, estado, motivo_anulacion
    )
    VALUES (
      v_pago.sucursal_id, v_pago.order_id, v_open_turno_id, v_pago.metodo_pago_id, v_sup_id,
      'reembolso', v_pago.numero_comensal, v_pago.monto, v_pago.propina,
      'Reverso pago #' || v_pago.id, 'aprobado', v_motivo
    );

    IF v_is_cash AND v_open_turno_id IS NOT NULL THEN
      PERFORM pg_catalog.set_config('app.allow_financial_mutation', 'on', true);
      BEGIN
        UPDATE public.turnos_caja
        SET total_reembolsos_efectivo = total_reembolsos_efectivo + v_pago.monto,
            efectivo_esperado = efectivo_esperado - v_pago.monto
        WHERE id = v_open_turno_id;
      EXCEPTION WHEN OTHERS THEN
        PERFORM pg_catalog.set_config('app.allow_financial_mutation', '', true);
        RAISE;
      END;
      PERFORM pg_catalog.set_config('app.allow_financial_mutation', '', true);
    END IF;
  END IF;

  v_updated := privado.recalcular_orden_financiera(v_pago.order_id);

  INSERT INTO public.registros_auditoria (
    tabla, registro_id, accion, actor_usuario_id, rol_actor, motivo, datos_anteriores, datos_nuevos
  )
  VALUES (
    'pagos_pedido',
    p_pago_id::text,
    'UPDATE',
    v_uid,
    v_rol,
    v_motivo,
    jsonb_build_object('monto', v_pago.monto, 'propina', v_pago.propina, 'metodo_pago_id', v_pago.metodo_pago_id),
    jsonb_build_object('order_id', v_pago.order_id, 'autorizado_por', v_sup_id, 'nuevo_estado_pago', v_updated.estado_pago)
  );

  RETURN jsonb_build_object(
    'status', 'success',
    'order_id', v_pago.order_id,
    'estado_pago', v_updated.estado_pago,
    'total_pagado', v_updated.total_pagado,
    'propina', v_updated.propina,
    'total', v_updated.total
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.cancelar_orden_auditada_v1(
  p_order_id bigint,
  p_motivo text,
  p_reembolsar_efectivo boolean DEFAULT false,
  p_supervisor_id uuid DEFAULT NULL,
  p_pin text DEFAULT NULL,
  p_turno_caja_id bigint DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_rol text;
  v_motivo text;
  v_order public.orders%ROWTYPE;
  v_auth jsonb;
  v_sup_id uuid := NULL;
  v_has_paid boolean := false;
  v_pago record;
  v_needs_open_shift boolean := false;
  v_shift_res jsonb;
  v_open_turno_id bigint := NULL;
  v_cash_refund_total numeric(12,2) := 0;
  v_legacy_refund_amt numeric(12,2) := 0;
  v_nuevo_estado_pago text;
BEGIN
  IF v_uid IS NULL OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente', 'cajero', 'mesero'])) THEN
    RAISE EXCEPTION 'Permisos de personal POS requeridos para cancelar órdenes.'
      USING ERRCODE = '42501';
  END IF;

  v_rol := privado.rol_actual_activo();

  IF p_order_id IS NULL THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_NOT_FOUND', 'message', 'Orden inválida.');
  END IF;

  v_motivo := NULLIF(pg_catalog.left(pg_catalog.btrim(COALESCE(p_motivo, '')), 250), '');
  IF v_motivo IS NULL OR pg_catalog.char_length(v_motivo) < 5 THEN
    RETURN jsonb_build_object(
      'status', 'validation_error',
      'error_code', 'CANCELLATION_REASON_REQUIRED',
      'message', 'Debes indicar un motivo de cancelación de al menos 5 caracteres.'
    );
  END IF;

  SELECT * INTO v_order FROM public.orders o WHERE o.id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_NOT_FOUND', 'message', 'Orden no encontrada.');
  END IF;

  IF v_order.estado_pedido = 'cancelado' THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_ALREADY_CANCELLED', 'message', 'La orden ya fue cancelada previamente.');
  END IF;

  v_has_paid := (v_order.estado_pago IN ('parcial', 'pagado') OR COALESCE(v_order.total_pagado, 0) > 0);

  IF v_has_paid OR v_order.estado_pedido = 'entregado' THEN
    v_auth := privado.verificar_autorizacion_supervisor(p_supervisor_id, p_pin, 'cancelar_orden');
    IF NOT COALESCE((v_auth->>'ok')::boolean, false) THEN
      RETURN jsonb_build_object('status', 'error', 'error_code', v_auth->>'error_code', 'message', v_auth->>'message');
    END IF;
    v_sup_id := NULLIF(v_auth->>'supervisor_id', '')::uuid;
  END IF;

  IF v_has_paid THEN
    -- Determinar si se necesita turno abierto para egresar reembolso en efectivo
    SELECT EXISTS (
      SELECT 1
      FROM public.pagos_pedido pp
      JOIN public.metodos_pago mp ON mp.id = pp.metodo_pago_id
      LEFT JOIN public.cuentas_financieras cf ON cf.id = mp.cuenta_financiera_id
      WHERE pp.order_id = p_order_id
        AND pp.estado = 'aprobado'
        AND pp.tipo_transaccion = 'cobro'
        AND (p_reembolsar_efectivo = true OR cf.tipo_cuenta = 'efectivo' OR pg_catalog.lower(mp.nombre) LIKE '%efectivo%')
    ) INTO v_needs_open_shift;

    IF NOT v_needs_open_shift AND p_reembolsar_efectivo = true THEN
      v_needs_open_shift := true;
    END IF;

    IF v_needs_open_shift THEN
      v_shift_res := privado.resolver_turno_caja_abierto(p_turno_caja_id);
      IF NOT COALESCE((v_shift_res->>'ok')::boolean, false) THEN
        RETURN jsonb_build_object(
          'status', 'error',
          'error_code', v_shift_res->>'error_code',
          'message', 'Se requiere un turno de caja abierto para registrar el reembolso en efectivo.'
        );
      END IF;
      v_open_turno_id := (v_shift_res->>'turno_caja_id')::bigint;
    END IF;

    IF EXISTS (
      SELECT 1 FROM public.pagos_pedido pp
      WHERE pp.order_id = p_order_id AND pp.estado = 'aprobado' AND pp.tipo_transaccion = 'cobro'
    ) THEN
      FOR v_pago IN
        SELECT pp.*, mp.nombre AS mp_nombre, cf.tipo_cuenta AS cf_tipo
        FROM public.pagos_pedido pp
        JOIN public.metodos_pago mp ON mp.id = pp.metodo_pago_id
        LEFT JOIN public.cuentas_financieras cf ON cf.id = mp.cuenta_financiera_id
        WHERE pp.order_id = p_order_id
          AND pp.estado = 'aprobado'
          AND pp.tipo_transaccion = 'cobro'
      LOOP
        INSERT INTO public.pagos_pedido (
          sucursal_id, order_id, turno_caja_id, metodo_pago_id, registrado_por,
          tipo_transaccion, numero_comensal, monto, propina, referencia_externa, estado, motivo_anulacion
        )
        VALUES (
          v_pago.sucursal_id,
          p_order_id,
          CASE WHEN p_reembolsar_efectivo OR v_pago.cf_tipo = 'efectivo' OR pg_catalog.lower(v_pago.mp_nombre) LIKE '%efectivo%' THEN v_open_turno_id ELSE v_open_turno_id END,
          CASE WHEN p_reembolsar_efectivo THEN COALESCE((SELECT mp2.id FROM public.metodos_pago mp2 WHERE pg_catalog.lower(mp2.nombre) LIKE '%efectivo%' ORDER BY mp2.id LIMIT 1), v_pago.metodo_pago_id) ELSE v_pago.metodo_pago_id END,
          v_uid,
          'reembolso',
          v_pago.numero_comensal,
          v_pago.monto,
          v_pago.propina,
          'Reembolso por cancelación de orden #' || COALESCE(v_order.numero_orden, p_order_id),
          'aprobado',
          v_motivo
        );

        IF p_reembolsar_efectivo OR v_pago.cf_tipo = 'efectivo' OR pg_catalog.lower(v_pago.mp_nombre) LIKE '%efectivo%' THEN
          v_cash_refund_total := v_cash_refund_total + v_pago.monto;
        END IF;
      END LOOP;
    ELSE
      -- Orden histórica sin filas previas en pagos_pedido
      v_legacy_refund_amt := GREATEST(0::numeric(12,2), COALESCE(v_order.total_pagado, GREATEST(0, v_order.total - COALESCE(v_order.propina, 0))));
      IF v_legacy_refund_amt > 0 THEN
        INSERT INTO public.pagos_pedido (
          sucursal_id, order_id, turno_caja_id, metodo_pago_id, registrado_por,
          tipo_transaccion, monto, propina, referencia_externa, estado, motivo_anulacion
        )
        VALUES (
          v_order.sucursal_id,
          p_order_id,
          v_open_turno_id,
          CASE WHEN p_reembolsar_efectivo THEN COALESCE((SELECT mp2.id FROM public.metodos_pago mp2 WHERE pg_catalog.lower(mp2.nombre) LIKE '%efectivo%' ORDER BY mp2.id LIMIT 1), v_order.metodo_pago_id) ELSE v_order.metodo_pago_id END,
          v_uid,
          'reembolso',
          v_legacy_refund_amt,
          COALESCE(v_order.propina, 0),
          'Reembolso orden histórica #' || COALESCE(v_order.numero_orden, p_order_id),
          'aprobado',
          v_motivo
        );

        IF p_reembolsar_efectivo THEN
          v_cash_refund_total := v_cash_refund_total + v_legacy_refund_amt;
        END IF;
      END IF;
    END IF;

    IF v_cash_refund_total > 0 AND v_open_turno_id IS NOT NULL THEN
      PERFORM pg_catalog.set_config('app.allow_financial_mutation', 'on', true);
      BEGIN
        UPDATE public.turnos_caja
        SET total_reembolsos_efectivo = total_reembolsos_efectivo + v_cash_refund_total,
            efectivo_esperado = efectivo_esperado - v_cash_refund_total
        WHERE id = v_open_turno_id;
      EXCEPTION WHEN OTHERS THEN
        PERFORM pg_catalog.set_config('app.allow_financial_mutation', '', true);
        RAISE;
      END;
      PERFORM pg_catalog.set_config('app.allow_financial_mutation', '', true);
    END IF;

    v_nuevo_estado_pago := CASE
      WHEN COALESCE(v_order.total_pagado, 0) > 0 OR COALESCE(v_order.total, 0) > 0 THEN 'reembolsado'
      ELSE 'pendiente'
    END;
  ELSE
    v_nuevo_estado_pago := v_order.estado_pago;
  END IF;

  UPDATE public.orders
  SET estado_pedido = 'cancelado',
      estado_pago = v_nuevo_estado_pago,
      total_pagado = CASE WHEN v_nuevo_estado_pago = 'reembolsado' THEN 0 ELSE total_pagado END,
      fecha_cierre = COALESCE(v_order.fecha_cierre, now()),
      motivo_cancelacion = v_motivo,
      cancelado_por = v_uid,
      aprobado_cancelacion_por = v_sup_id,
      cancelado_en = now()
  WHERE id = p_order_id;

  INSERT INTO public.registros_auditoria (
    tabla, registro_id, accion, actor_usuario_id, rol_actor, motivo, datos_anteriores, datos_nuevos
  )
  VALUES (
    'orders',
    p_order_id::text,
    'UPDATE',
    v_uid,
    v_rol,
    v_motivo,
    jsonb_build_object('estado_pedido', v_order.estado_pedido, 'estado_pago', v_order.estado_pago, 'total_pagado', v_order.total_pagado),
    jsonb_build_object(
      'estado_pedido', 'cancelado',
      'estado_pago', v_nuevo_estado_pago,
      'aprobado_cancelacion_por', v_sup_id,
      'reembolso_efectivo', v_cash_refund_total
    )
  );

  RETURN jsonb_build_object(
    'status', 'success',
    'order_id', p_order_id,
    'estado_pedido', 'cancelado',
    'estado_pago', v_nuevo_estado_pago,
    'aprobado_cancelacion_por', v_sup_id,
    'reembolso_efectivo', v_cash_refund_total
  );
END;
$function$;

-- --------------------------------------------------------------------------------------
-- 4. RECONCILIACIÓN DE TRIGGERS Y RPCS EXISTENTES (subtotal, descuentos, 'parcial', turnos_caja)
-- --------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.recalcular_total_orden_desde_items()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_target_order_id bigint := COALESCE(NEW.order_id, OLD.order_id);
BEGIN
  PERFORM privado.recalcular_orden_financiera(v_target_order_id);
  RETURN COALESCE(NEW, OLD);
END;
$function$;

REVOKE ALL ON FUNCTION public.recalcular_total_orden_desde_items() FROM PUBLIC, anon, authenticated;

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
  v_uid uuid := (SELECT auth.uid());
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
  v_open_turno_caja_id bigint;
BEGIN
  IF v_uid IS NULL
     OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente', 'cajero', 'mesero'])) THEN
    RAISE EXCEPTION 'Permisos de personal POS requeridos para crear órdenes en POS.'
      USING ERRCODE = '42501';
  END IF;

  IF p_client_request_id IS NOT NULL AND pg_catalog.btrim(p_client_request_id) <> '' THEN
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('orders_req:' || p_client_request_id));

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

  IF p_propina IS NOT NULL AND (
    p_propina = 'NaN'::numeric
    OR p_propina = 'Infinity'::numeric
    OR p_propina = '-Infinity'::numeric
    OR p_propina < 0
  ) THEN
    RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_TIP', 'message', 'La propina no puede ser negativa.');
  END IF;
  v_propina := COALESCE(p_propina, 0);

  IF p_metodo_pago_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.metodos_pago mp WHERE mp.id = p_metodo_pago_id) THEN
    RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'PAYMENT_METHOD_INVALID', 'message', 'Método de pago inválido.');
  END IF;

  IF p_tipo_servicio_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.tipos_servicio ts WHERE ts.id = p_tipo_servicio_id) THEN
    RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'SERVICE_TYPE_INVALID', 'message', 'Tipo de servicio inválido.');
  END IF;

  IF p_turno_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.turnos t WHERE t.id = p_turno_id) THEN
    RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'SHIFT_INVALID', 'message', 'Turno seleccionado inválido.');
  END IF;

  IF p_cliente_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.clientes c WHERE c.id = p_cliente_id) THEN
    RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'CLIENT_NOT_FOUND', 'message', 'El cliente seleccionado no existe.');
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'EMPTY_ORDER', 'message', 'La orden debe contener al menos un producto.');
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    IF jsonb_typeof(v_item) <> 'object' OR (v_item->>'cantidad') IS NULL OR (v_item->>'cantidad') !~ '^[0-9]+$' OR (v_item->>'cantidad')::int <= 0 THEN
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

  SELECT tc.id INTO v_open_turno_caja_id
  FROM public.turnos_caja tc
  WHERE tc.usuario_apertura_id = v_uid
    AND tc.estado = 'abierto'
  ORDER BY tc.abierto_en DESC
  LIMIT 1;

  INSERT INTO public.orders (
    cliente_id, metodo_pago_id, tipo_servicio_id, turno_id, turno_caja_id, creado_por,
    subtotal, propina, total,
    estado_pedido, estado_pago, client_request_id,
    nota_general, numero_mesa, direccion_entrega, referencias
  )
  VALUES (
    p_cliente_id, p_metodo_pago_id, p_tipo_servicio_id, p_turno_id, v_open_turno_caja_id, v_uid,
    v_items_total, v_propina, v_items_total + v_propina,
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
    'turno_caja_id', v_open_turno_caja_id,
    'total', v_items_total + v_propina
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.accept_order_request(
  p_request_id bigint,
  p_metodo_pago_id bigint,
  p_turno_id bigint DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_req record;
  v_order_id bigint;
  v_numero_orden int;
  v_item record;
  v_new_item_id bigint;
  v_mod record;
  v_final_metodo_pago_id bigint;
  v_open_turno_caja_id bigint;
BEGIN
  IF v_uid IS NULL
     OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente', 'cajero', 'mesero'])) THEN
    RAISE EXCEPTION 'Permisos de personal POS requeridos para aceptar solicitudes de pedido.'
      USING ERRCODE = '42501';
  END IF;

  IF p_turno_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.turnos t WHERE t.id = p_turno_id
  ) THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'SHIFT_INVALID', 'message', 'Turno seleccionado inválido.');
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

  SELECT tc.id INTO v_open_turno_caja_id
  FROM public.turnos_caja tc
  WHERE tc.usuario_apertura_id = v_uid
    AND tc.estado = 'abierto'
  ORDER BY tc.abierto_en DESC
  LIMIT 1;

  INSERT INTO public.orders (
    cliente_id, fecha_creacion, subtotal, total, propina, estado_pedido, estado_pago,
    metodo_pago_id, tipo_servicio_id, turno_id, turno_caja_id, creado_por,
    nota_general, numero_mesa, direccion_entrega, referencias, latitude, longitude, accuracy, client_request_id
  )
  VALUES (
    v_req.cliente_id, now(), v_req.total, v_req.total, 0, 'confirmado', 'pendiente',
    v_final_metodo_pago_id, v_req.tipo_servicio_id, p_turno_id, v_open_turno_caja_id, v_uid,
    v_req.nota_general, v_req.numero_mesa, v_req.direccion_entrega, v_req.referencias,
    v_req.latitude, v_req.longitude, v_req.accuracy, v_req.request_code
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
    'request_code', v_req.request_code,
    'turno_caja_id', v_open_turno_caja_id
  );
END;
$function$;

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
  v_es_supervisor boolean;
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
  v_propina_final numeric(12,2);
  v_updated public.orders%ROWTYPE;
BEGIN
  IF (SELECT auth.uid()) IS NULL
     OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente', 'cajero', 'mesero'])) THEN
    RAISE EXCEPTION 'Permisos de personal POS requeridos para agregar productos.'
      USING ERRCODE = '42501';
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'EMPTY_ITEMS', 'message', 'Debes incluir al menos un producto.');
  END IF;

  IF p_propina IS NOT NULL AND (
    p_propina = 'NaN'::numeric
    OR p_propina = 'Infinity'::numeric
    OR p_propina = '-Infinity'::numeric
    OR p_propina < 0
  ) THEN
    RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_TIP', 'message', 'La propina no puede ser negativa.');
  END IF;

  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_NOT_FOUND', 'message', 'Orden no encontrada.');
  END IF;

  IF v_order.estado_pedido = 'cancelado' THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_CANCELLED', 'message', 'No se pueden agregar productos a una orden cancelada.');
  END IF;

  v_es_supervisor := (SELECT privado.tiene_rol(ARRAY['admin', 'gerente']));

  IF NOT v_es_supervisor THEN
    IF v_order.estado_pago IN ('parcial', 'pagado', 'reembolsado') THEN
      RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_ALREADY_PAID', 'message', 'La orden ya tiene cobros registrados; solicita apoyo de gerencia para modificarla.');
    END IF;

    IF v_order.estado_pedido = 'entregado' THEN
      RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_ALREADY_DELIVERED', 'message', 'La orden ya fue entregada; solicita apoyo de gerencia para modificarla.');
    END IF;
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

  v_propina_final := GREATEST(0, COALESCE(p_propina, v_order.propina, 0));

  UPDATE public.orders
  SET propina = v_propina_final,
      nota_general = COALESCE(NULLIF(pg_catalog.btrim(COALESCE(p_nota_general, '')), ''), nota_general)
  WHERE id = p_order_id;

  v_updated := privado.recalcular_orden_financiera(p_order_id);

  RETURN jsonb_build_object(
    'status', 'success',
    'order_id', p_order_id,
    'subtotal', v_updated.subtotal,
    'total', v_updated.total,
    'estado_pago', v_updated.estado_pago
  );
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
  v_es_supervisor boolean;
  v_items_sum_actual numeric(12,2);
  v_nuevo_subtotal numeric(12,2);
  v_nuevo_neto numeric(12,2);
  v_nuevo_total numeric(12,2);
BEGIN
  IF (SELECT auth.uid()) IS NULL
     OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente', 'cajero', 'mesero'])) THEN
    RAISE EXCEPTION 'Permisos de personal POS requeridos para ajustar líneas de la orden.'
      USING ERRCODE = '42501';
  END IF;

  IF p_nueva_cantidad IS NULL OR p_nueva_cantidad < 0 OR p_nueva_cantidad > 100 THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'INVALID_QUANTITY', 'message', 'Cantidad fuera de rango.');
  END IF;

  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_NOT_FOUND', 'message', 'Orden no encontrada.');
  END IF;

  IF v_order.estado_pedido = 'cancelado' THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_CANCELLED', 'message', 'No se pueden ajustar productos de una orden cancelada.');
  END IF;

  v_es_supervisor := (SELECT privado.tiene_rol(ARRAY['admin', 'gerente']));

  IF NOT v_es_supervisor THEN
    IF v_order.estado_pago IN ('parcial', 'pagado', 'reembolsado') THEN
      RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_ALREADY_PAID', 'message', 'No puedes ajustar platillos de una orden con cobros registrados sin autorización de gerencia.');
    END IF;

    IF v_order.estado_pedido = 'entregado' THEN
      RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_ALREADY_DELIVERED', 'message', 'No puedes ajustar platillos de una orden ya entregada sin autorización de gerencia.');
    END IF;
  END IF;

  SELECT * INTO v_item FROM public.order_items WHERE id = p_item_id AND order_id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ITEM_NOT_FOUND', 'message', 'Línea no encontrada en la orden.');
  END IF;

  IF COALESCE(v_item.estado, 'activo') = 'cancelado' THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ITEM_ALREADY_CANCELLED', 'message', 'No se puede modificar una línea que ya fue cancelada.');
  END IF;

  -- Verificar antes de mutar que el nuevo neto no quede debajo de lo ya pagado en pagos_pedido
  SELECT COALESCE(SUM(oi.total), 0)::numeric(12,2) INTO v_items_sum_actual
  FROM public.order_items oi
  WHERE oi.order_id = p_order_id
    AND COALESCE(oi.estado, 'activo') <> 'cancelado';

  v_nuevo_subtotal := GREATEST(
    0::numeric(12,2),
    v_items_sum_actual - v_item.total + (CASE WHEN p_nueva_cantidad = 0 THEN 0 ELSE p_nueva_cantidad * v_item.precio_unitario END)
  );
  v_nuevo_neto := GREATEST(
    0::numeric(12,2),
    v_nuevo_subtotal - LEAST(v_nuevo_subtotal, COALESCE(v_order.total_descuentos, 0))
    + COALESCE(v_order.costo_envio, 0) + COALESCE(v_order.cargo_servicio, 0) + COALESCE(v_order.total_impuestos, 0)
  );

  IF COALESCE(v_order.total_pagado, 0) > 0 AND v_nuevo_neto < v_order.total_pagado THEN
    RETURN jsonb_build_object(
      'status', 'error',
      'error_code', 'AMOUNT_BELOW_PAID',
      'message', format('El nuevo neto ($%s) quedaría por debajo de lo ya cobrado ($%s). Anula primero el pago excedente.', v_nuevo_neto, v_order.total_pagado)
    );
  END IF;

  PERFORM pg_catalog.set_config(
    'app.item_reason',
    COALESCE(pg_catalog.left(NULLIF(pg_catalog.btrim(COALESCE(p_motivo, '')), ''), 250), ''),
    true
  );

  IF p_nueva_cantidad = 0 THEN
    UPDATE public.order_items SET estado = 'cancelado' WHERE id = p_item_id;
  ELSE
    UPDATE public.order_items
    SET cantidad = p_nueva_cantidad,
        total = p_nueva_cantidad * v_item.precio_unitario
    WHERE id = p_item_id;
  END IF;

  PERFORM pg_catalog.set_config('app.item_reason', '', true);

  SELECT o.total INTO v_nuevo_total FROM public.orders o WHERE o.id = p_order_id;
  RETURN jsonb_build_object('status', 'success', 'new_quantity', p_nueva_cantidad, 'new_order_total', v_nuevo_total);
END;
$function$;

-- Reconciliar actualizar_estado_pago_orden_v1 y actualizar_estado_pago_masivo_v1 para no permitir bypass de turnos_caja
CREATE OR REPLACE FUNCTION public.actualizar_estado_pago_orden_v1(
  p_order_id bigint,
  p_estado_pago text,
  p_metodo_pago_id bigint DEFAULT NULL,
  p_propina numeric DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_order public.orders%ROWTYPE;
  v_es_supervisor boolean;
  v_neto numeric(12,2);
  v_saldo numeric(12,2);
  v_propina_final numeric(12,2);
  v_metodo_final bigint;
BEGIN
  IF (SELECT auth.uid()) IS NULL
     OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente', 'cajero', 'mesero'])) THEN
    RAISE EXCEPTION 'Permisos de personal POS requeridos para actualizar el estado de pago.'
      USING ERRCODE = '42501';
  END IF;

  IF p_order_id IS NULL THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_NOT_FOUND', 'message', 'Orden inválida.');
  END IF;

  IF p_estado_pago IS NULL OR p_estado_pago NOT IN ('pendiente', 'pagado', 'fallido', 'reembolsado') THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'INVALID_PAYMENT_STATUS', 'message', 'Estado de pago inválido.');
  END IF;

  IF p_propina IS NOT NULL AND (
    p_propina = 'NaN'::numeric
    OR p_propina = 'Infinity'::numeric
    OR p_propina = '-Infinity'::numeric
    OR p_propina < 0
  ) THEN
    RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_TIP', 'message', 'La propina no puede ser negativa.');
  END IF;

  IF p_metodo_pago_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.metodos_pago mp WHERE mp.id = p_metodo_pago_id
  ) THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'PAYMENT_METHOD_INVALID', 'message', 'Método de pago inválido.');
  END IF;

  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_NOT_FOUND', 'message', 'Orden no encontrada.');
  END IF;

  IF v_order.estado_pedido = 'cancelado' THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_CANCELLED', 'message', 'No se puede actualizar el pago de una orden cancelada.');
  END IF;

  v_es_supervisor := (SELECT privado.tiene_rol(ARRAY['admin', 'gerente']));

  IF NOT v_es_supervisor THEN
    IF v_order.estado_pago IN ('pagado', 'parcial') THEN
      RETURN jsonb_build_object(
        'status', 'error',
        'error_code', 'ORDER_ALREADY_PAID',
        'message', 'La orden ya tiene cobros registrados; usa la pantalla de cobro o solicita apoyo de gerencia.'
      );
    END IF;

    IF v_order.estado_pago = 'reembolsado' THEN
      RETURN jsonb_build_object(
        'status', 'error',
        'error_code', 'ORDER_REFUNDED',
        'message', 'La orden fue reembolsada; solo gerencia o administración pueden modificar su estado de pago.'
      );
    END IF;

    IF p_estado_pago <> 'pagado' THEN
      RETURN jsonb_build_object(
        'status', 'error',
        'error_code', 'INSUFFICIENT_ROLE_FOR_PAYMENT_STATUS',
        'message', 'Solo gerencia o administración pueden asignar ese estado de pago.'
      );
    END IF;
  END IF;

  IF p_estado_pago = 'pagado' THEN
    -- Si la orden viene de reembolsado por acción directa de admin, limpiar estado previo para delegar al flujo de caja real
    IF v_order.estado_pago = 'reembolsado' AND v_es_supervisor THEN
      UPDATE public.orders SET estado_pago = 'pendiente', total_pagado = 0 WHERE id = p_order_id;
    END IF;

    v_order := privado.recalcular_orden_financiera(p_order_id);
    v_neto := GREATEST(0::numeric(12,2), v_order.total - COALESCE(v_order.propina, 0));
    v_saldo := GREATEST(0::numeric(12,2), v_neto - COALESCE(v_order.total_pagado, 0));
    v_propina_final := GREATEST(0::numeric(12,2), COALESCE(p_propina, v_order.propina, 0));
    v_metodo_final := COALESCE(p_metodo_pago_id, v_order.metodo_pago_id);

    IF v_saldo > 0 THEN
      RETURN public.registrar_pago_orden_v1(
        p_order_id,
        jsonb_build_array(
          jsonb_build_object(
            'metodo_pago_id', v_metodo_final,
            'monto', v_saldo,
            'propina', v_propina_final
          )
        ),
        NULL
      );
    END IF;
  END IF;

  UPDATE public.orders
  SET estado_pago = p_estado_pago,
      metodo_pago_id = COALESCE(p_metodo_pago_id, metodo_pago_id),
      propina = GREATEST(0::numeric(12,2), COALESCE(p_propina, propina, 0))
  WHERE id = p_order_id;

  v_order := privado.recalcular_orden_financiera(p_order_id);

  RETURN jsonb_build_object(
    'status', 'success',
    'order_id', p_order_id,
    'estado_pago', v_order.estado_pago,
    'metodo_pago_id', v_order.metodo_pago_id,
    'propina', v_order.propina,
    'total', v_order.total
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.actualizar_estado_pago_masivo_v1(
  p_order_ids bigint[],
  p_estado_pago text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_es_supervisor boolean;
  v_order public.orders%ROWTYPE;
  v_updated_ids bigint[] := ARRAY[]::bigint[];
  v_updated_count int := 0;
  v_skipped_cancelled int := 0;
  v_skipped_paid int := 0;
  v_skipped_refunded int := 0;
BEGIN
  IF (SELECT auth.uid()) IS NULL
     OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente', 'cajero', 'mesero'])) THEN
    RAISE EXCEPTION 'Permisos de personal POS requeridos para actualización masiva de pagos.'
      USING ERRCODE = '42501';
  END IF;

  IF p_estado_pago = 'pagado' THEN
    RETURN public.cobrar_ordenes_masivo_v1(p_order_ids, NULL);
  END IF;

  IF p_order_ids IS NULL OR COALESCE(pg_catalog.cardinality(p_order_ids), 0) = 0 THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'EMPTY_ORDER_IDS', 'message', 'Debes seleccionar al menos una orden.');
  END IF;

  IF pg_catalog.array_ndims(p_order_ids) <> 1 THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'INVALID_ORDER_IDS', 'message', 'La lista de órdenes debe ser un arreglo unidimensional.');
  END IF;

  IF pg_catalog.cardinality(p_order_ids) > 200 THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_IDS_LIMIT_EXCEEDED', 'message', 'Se excedió el límite de órdenes por operación masiva.');
  END IF;

  IF p_estado_pago IS NULL OR p_estado_pago NOT IN ('pendiente', 'pagado', 'fallido', 'reembolsado') THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'INVALID_PAYMENT_STATUS', 'message', 'Estado de pago inválido.');
  END IF;

  v_es_supervisor := (SELECT privado.tiene_rol(ARRAY['admin', 'gerente']));
  IF NOT v_es_supervisor THEN
    RETURN jsonb_build_object(
      'status', 'error',
      'error_code', 'INSUFFICIENT_ROLE_FOR_PAYMENT_STATUS',
      'message', 'Solo gerencia o administración pueden asignar ese estado de pago de forma masiva.'
    );
  END IF;

  FOR v_order IN
    SELECT o.*
    FROM public.orders o
    WHERE o.id IN (SELECT DISTINCT u_id FROM pg_catalog.unnest(p_order_ids) AS u_id WHERE u_id IS NOT NULL)
    ORDER BY o.id ASC
    FOR UPDATE
  LOOP
    IF v_order.estado_pedido = 'cancelado' THEN
      v_skipped_cancelled := v_skipped_cancelled + 1;
      CONTINUE;
    END IF;

    UPDATE public.orders
    SET estado_pago = p_estado_pago
    WHERE id = v_order.id;

    v_updated_ids := array_append(v_updated_ids, v_order.id);
    v_updated_count := v_updated_count + 1;
  END LOOP;

  IF v_updated_count = 0 THEN
    IF v_skipped_cancelled > 0 THEN
      RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_CANCELLED', 'message', 'Las órdenes seleccionadas están canceladas.');
    END IF;
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_NOT_FOUND', 'message', 'No se encontraron órdenes válidas para actualizar.');
  END IF;

  RETURN jsonb_build_object(
    'status', 'success',
    'updated_count', v_updated_count,
    'updated_ids', v_updated_ids,
    'skipped_cancelled', v_skipped_cancelled,
    'skipped_paid', v_skipped_paid,
    'skipped_refunded', v_skipped_refunded
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.cancelar_orden_v1(
  p_order_id bigint,
  p_motivo_cancelacion text DEFAULT NULL,
  p_nota_general text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_order public.orders%ROWTYPE;
  v_es_supervisor boolean;
  v_motivo text;
  v_nota text;
  v_nuevo_estado_pago text;
BEGIN
  IF v_uid IS NULL
     OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente', 'cajero', 'mesero'])) THEN
    RAISE EXCEPTION 'Permisos de personal POS requeridos para cancelar órdenes.'
      USING ERRCODE = '42501';
  END IF;

  IF p_order_id IS NULL THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_NOT_FOUND', 'message', 'Orden inválida.');
  END IF;

  v_motivo := NULLIF(pg_catalog.left(pg_catalog.btrim(COALESCE(p_motivo_cancelacion, '')), 250), '');
  IF v_motivo IS NULL THEN
    RETURN jsonb_build_object(
      'status', 'validation_error',
      'error_code', 'CANCELLATION_REASON_REQUIRED',
      'message', 'Debes indicar el motivo de la cancelación.'
    );
  END IF;
  v_nota := NULLIF(pg_catalog.btrim(COALESCE(p_nota_general, '')), '');

  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_NOT_FOUND', 'message', 'Orden no encontrada.');
  END IF;

  IF v_order.estado_pedido = 'cancelado' THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_ALREADY_CANCELLED', 'message', 'La orden ya fue cancelada previamente.');
  END IF;

  v_es_supervisor := (SELECT privado.tiene_rol(ARRAY['admin', 'gerente']));

  IF NOT v_es_supervisor THEN
    IF v_order.estado_pago IN ('pagado', 'parcial') OR COALESCE(v_order.total_pagado, 0) > 0 THEN
      RETURN jsonb_build_object(
        'status', 'error',
        'error_code', 'ORDER_ALREADY_PAID',
        'message', 'La orden ya tiene cobros registrados; usa autorización de supervisor.'
      );
    END IF;

    IF v_order.estado_pedido = 'entregado' THEN
      RETURN jsonb_build_object(
        'status', 'error',
        'error_code', 'ORDER_ALREADY_DELIVERED',
        'message', 'La orden ya fue entregada; solo gerencia o administración pueden cancelarla.'
      );
    END IF;
  END IF;

  IF v_es_supervisor AND (v_order.estado_pago IN ('pagado', 'parcial') OR v_order.estado_pedido = 'entregado') THEN
    IF v_nota IS NOT NULL THEN
      UPDATE public.orders SET nota_general = v_nota WHERE id = p_order_id;
    END IF;
    RETURN public.cancelar_orden_auditada_v1(p_order_id, v_motivo, false, v_uid, NULL, NULL);
  END IF;

  v_nuevo_estado_pago := CASE
    WHEN v_order.estado_pago IN ('pagado', 'parcial') AND COALESCE(v_order.total, 0) > 0 THEN 'reembolsado'
    WHEN v_order.estado_pago IN ('pagado', 'parcial') THEN 'pendiente'
    ELSE v_order.estado_pago
  END;

  UPDATE public.orders
  SET estado_pedido = 'cancelado',
      estado_pago = v_nuevo_estado_pago,
      fecha_cierre = COALESCE(v_order.fecha_cierre, now()),
      motivo_cancelacion = v_motivo,
      nota_general = COALESCE(v_nota, v_order.nota_general),
      cancelado_por = v_uid,
      cancelado_en = now()
  WHERE id = p_order_id;

  RETURN jsonb_build_object(
    'status', 'success',
    'order_id', p_order_id,
    'estado_pedido', 'cancelado',
    'estado_pago', v_nuevo_estado_pago
  );
END;
$function$;

-- Actualizar actualizar_estado_pedido_v1 / masivo para tratar 'parcial' igual que 'pagado' para no supervisores
CREATE OR REPLACE FUNCTION public.actualizar_estado_pedido_v1(
  p_order_id bigint,
  p_estado_pedido text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_order public.orders%ROWTYPE;
  v_es_supervisor boolean;
BEGIN
  IF (SELECT auth.uid()) IS NULL
     OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente', 'cajero', 'mesero'])) THEN
    RAISE EXCEPTION 'Permisos de personal POS requeridos para actualizar el estado del pedido.'
      USING ERRCODE = '42501';
  END IF;

  IF p_order_id IS NULL THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_NOT_FOUND', 'message', 'Orden inválida.');
  END IF;

  IF p_estado_pedido = 'cancelado' THEN
    RETURN jsonb_build_object(
      'status', 'error',
      'error_code', 'USE_CANCEL_ORDER_RPC',
      'message', 'Las cancelaciones deben ejecutarse mediante cancelar_orden_v1 con motivo registrado.'
    );
  END IF;

  IF p_estado_pedido IS NULL OR p_estado_pedido NOT IN ('pendiente', 'confirmado', 'entregado') THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'INVALID_ORDER_STATUS', 'message', 'Estado de pedido inválido.');
  END IF;

  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_NOT_FOUND', 'message', 'Orden no encontrada.');
  END IF;

  v_es_supervisor := (SELECT privado.tiene_rol(ARRAY['admin', 'gerente']));

  IF v_order.estado_pedido = 'cancelado' THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_CANCELLED', 'message', 'No se puede cambiar el estado de una orden cancelada.');
  END IF;

  IF NOT v_es_supervisor AND v_order.estado_pedido = 'entregado' AND p_estado_pedido <> 'entregado' THEN
    RETURN jsonb_build_object(
      'status', 'error',
      'error_code', 'ORDER_ALREADY_DELIVERED',
      'message', 'Solo gerencia o administración pueden reabrir una orden ya entregada.'
    );
  END IF;

  IF NOT v_es_supervisor AND v_order.estado_pago IN ('pagado', 'parcial') AND (
    p_estado_pedido = 'pendiente'
    OR (
      CASE v_order.estado_pedido WHEN 'pendiente' THEN 1 WHEN 'confirmado' THEN 2 WHEN 'entregado' THEN 3 ELSE 0 END
      >
      CASE p_estado_pedido WHEN 'pendiente' THEN 1 WHEN 'confirmado' THEN 2 WHEN 'entregado' THEN 3 ELSE 0 END
    )
  ) THEN
    RETURN jsonb_build_object(
      'status', 'error',
      'error_code', 'ORDER_ALREADY_PAID',
      'message', 'La orden ya tiene cobros registrados; solo gerencia o administración pueden retroceder su estado.'
    );
  END IF;

  UPDATE public.orders
  SET estado_pedido = p_estado_pedido,
      fecha_cierre = CASE
        WHEN p_estado_pedido = 'entregado' THEN COALESCE(v_order.fecha_cierre, now())
        WHEN p_estado_pedido IN ('pendiente', 'confirmado') THEN NULL
        ELSE v_order.fecha_cierre
      END
  WHERE id = p_order_id;

  RETURN jsonb_build_object(
    'status', 'success',
    'order_id', p_order_id,
    'estado_pedido', p_estado_pedido
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.actualizar_estado_pedido_masivo_v1(
  p_order_ids bigint[],
  p_estado_pedido text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_es_supervisor boolean;
  v_order public.orders%ROWTYPE;
  v_updated_ids bigint[] := ARRAY[]::bigint[];
  v_updated_count int := 0;
  v_skipped_cancelled int := 0;
  v_skipped_delivered int := 0;
  v_skipped_paid int := 0;
BEGIN
  IF (SELECT auth.uid()) IS NULL
     OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente', 'cajero', 'mesero'])) THEN
    RAISE EXCEPTION 'Permisos de personal POS requeridos para actualización masiva de pedidos.'
      USING ERRCODE = '42501';
  END IF;

  IF p_order_ids IS NULL OR COALESCE(pg_catalog.cardinality(p_order_ids), 0) = 0 THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'EMPTY_ORDER_IDS', 'message', 'Debes seleccionar al menos una orden.');
  END IF;

  IF pg_catalog.array_ndims(p_order_ids) <> 1 THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'INVALID_ORDER_IDS', 'message', 'La lista de órdenes debe ser un arreglo unidimensional.');
  END IF;

  IF pg_catalog.cardinality(p_order_ids) > 200 THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_IDS_LIMIT_EXCEEDED', 'message', 'Se excedió el límite de órdenes por operación masiva.');
  END IF;

  IF p_estado_pedido = 'cancelado' THEN
    RETURN jsonb_build_object(
      'status', 'error',
      'error_code', 'USE_CANCEL_ORDER_RPC',
      'message', 'Las cancelaciones deben ejecutarse individualmente con cancelar_orden_v1.'
    );
  END IF;

  IF p_estado_pedido IS NULL OR p_estado_pedido NOT IN ('pendiente', 'confirmado', 'entregado') THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'INVALID_ORDER_STATUS', 'message', 'Estado de pedido inválido.');
  END IF;

  v_es_supervisor := (SELECT privado.tiene_rol(ARRAY['admin', 'gerente']));

  FOR v_order IN
    SELECT o.*
    FROM public.orders o
    WHERE o.id IN (SELECT DISTINCT u_id FROM pg_catalog.unnest(p_order_ids) AS u_id WHERE u_id IS NOT NULL)
    ORDER BY o.id ASC
    FOR UPDATE
  LOOP
    IF v_order.estado_pedido = 'cancelado' THEN
      v_skipped_cancelled := v_skipped_cancelled + 1;
      CONTINUE;
    END IF;

    IF NOT v_es_supervisor AND v_order.estado_pedido = 'entregado' AND p_estado_pedido <> 'entregado' THEN
      v_skipped_delivered := v_skipped_delivered + 1;
      CONTINUE;
    END IF;

    IF NOT v_es_supervisor AND v_order.estado_pago IN ('pagado', 'parcial') AND (
      p_estado_pedido = 'pendiente'
      OR (
        CASE v_order.estado_pedido WHEN 'pendiente' THEN 1 WHEN 'confirmado' THEN 2 WHEN 'entregado' THEN 3 ELSE 0 END
        >
        CASE p_estado_pedido WHEN 'pendiente' THEN 1 WHEN 'confirmado' THEN 2 WHEN 'entregado' THEN 3 ELSE 0 END
      )
    ) THEN
      v_skipped_paid := v_skipped_paid + 1;
      CONTINUE;
    END IF;

    UPDATE public.orders
    SET estado_pedido = p_estado_pedido,
        fecha_cierre = CASE
          WHEN p_estado_pedido = 'entregado' THEN COALESCE(v_order.fecha_cierre, now())
          WHEN p_estado_pedido IN ('pendiente', 'confirmado') THEN NULL
          ELSE v_order.fecha_cierre
        END
    WHERE id = v_order.id;

    v_updated_ids := array_append(v_updated_ids, v_order.id);
    v_updated_count := v_updated_count + 1;
  END LOOP;

  IF v_updated_count = 0 THEN
    IF v_skipped_cancelled > 0 THEN
      RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_CANCELLED', 'message', 'Las órdenes seleccionadas están canceladas.');
    ELSIF v_skipped_delivered > 0 THEN
      RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_ALREADY_DELIVERED', 'message', 'Las órdenes entregadas solo pueden reabrirse por gerencia o administración.');
    ELSIF v_skipped_paid > 0 THEN
      RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_ALREADY_PAID', 'message', 'Las órdenes con cobros registrados solo pueden retrocederse por gerencia o administración.');
    END IF;
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_NOT_FOUND', 'message', 'No se encontraron órdenes válidas para actualizar.');
  END IF;

  RETURN jsonb_build_object(
    'status', 'success',
    'updated_count', v_updated_count,
    'updated_ids', v_updated_ids,
    'skipped_cancelled', v_skipped_cancelled,
    'skipped_delivered', v_skipped_delivered,
    'skipped_paid', v_skipped_paid
  );
END;
$function$;

-- --------------------------------------------------------------------------------------
-- 5. PRIVILEGIOS ESTRICTOS DE EJECUCIÓN SOBRE TODAS LAS NUEVAS RPCS
-- --------------------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.configurar_pin_supervisor_v1(text, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.estado_mi_pin_supervisor_v1() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.listar_supervisores_autorizadores_v1() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.gestionar_caja_v1(text, bigint, text, text, boolean) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.abrir_turno_caja_v1(bigint, numeric, bigint) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.registrar_movimiento_caja_v1(bigint, bigint, numeric, text, uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.cerrar_turno_caja_v1(bigint, numeric, numeric, numeric, jsonb, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.registrar_pago_orden_v1(bigint, jsonb, bigint) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.cobrar_ordenes_masivo_v1(bigint[], bigint) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.aplicar_descuento_orden_v1(bigint, text, text, text, numeric, uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.anular_descuento_orden_v1(bigint, text, uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.anular_pago_pedido_v1(bigint, text, uuid, text, bigint) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.cancelar_orden_auditada_v1(bigint, text, boolean, uuid, text, bigint) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.configurar_pin_supervisor_v1(text, uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.estado_mi_pin_supervisor_v1() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.listar_supervisores_autorizadores_v1() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gestionar_caja_v1(text, bigint, text, text, boolean) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.abrir_turno_caja_v1(bigint, numeric, bigint) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.registrar_movimiento_caja_v1(bigint, bigint, numeric, text, uuid, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.cerrar_turno_caja_v1(bigint, numeric, numeric, numeric, jsonb, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.registrar_pago_orden_v1(bigint, jsonb, bigint) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.cobrar_ordenes_masivo_v1(bigint[], bigint) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.aplicar_descuento_orden_v1(bigint, text, text, text, numeric, uuid, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.anular_descuento_orden_v1(bigint, text, uuid, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.anular_pago_pedido_v1(bigint, text, uuid, text, bigint) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.cancelar_orden_auditada_v1(bigint, text, boolean, uuid, text, bigint) TO authenticated, service_role;

COMMIT;
