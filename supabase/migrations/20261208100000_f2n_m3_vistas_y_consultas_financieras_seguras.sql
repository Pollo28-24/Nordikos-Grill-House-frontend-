-- ======================================================================================
-- MIGRACIÓN: 20261208100000_f2n_m3_vistas_y_consultas_financieras_seguras.sql
-- DESCRIPCIÓN (Fase 2 — M3: Vistas Financieras Seguras y RPCs de Consulta/Arqueos):
--   1. Crea vistas con WITH (security_invoker = true):
--      - public.v_mi_turno_caja_actual (oculta efectivo_esperado y totales teóricos)
--      - public.v_resumen_ventas_diarias (exclusiva para admin/gerente)
--   2. Crea RPCs SECURITY DEFINER (search_path = '') para consultar de forma segura:
--      - public.obtener_mi_turno_caja_actual_v1()
--      - public.obtener_arqueos_caja_v1(p_fecha_inicio, p_fecha_fin, p_limit)
--      - public.obtener_resumen_ventas_v1(p_fecha_inicio, p_fecha_fin)
--      - public.obtener_detalle_financiero_orden_v1(p_order_id)
-- ROLLBACK: supabase/rollbacks/rollback_f2n_m3_vistas_y_consultas_financieras_seguras.sql
-- ======================================================================================

BEGIN;

-- --------------------------------------------------------------------------------------
-- 1. VISTAS SEGURAS WITH (security_invoker = true)
-- --------------------------------------------------------------------------------------

CREATE OR REPLACE VIEW public.v_mi_turno_caja_actual
WITH (security_invoker = true)
AS
SELECT
  tc.id,
  tc.sucursal_id,
  tc.caja_id,
  c.nombre AS caja_nombre,
  c.codigo AS caja_codigo,
  tc.turno_catalogo_id,
  t.nombre AS turno_nombre,
  tc.usuario_apertura_id,
  tc.abierto_en,
  tc.estado,
  tc.monto_apertura,
  (
    SELECT pg_catalog.count(*)::int
    FROM public.pagos_pedido pp
    WHERE pp.turno_caja_id = tc.id
      AND pp.estado = 'aprobado'
      AND pp.tipo_transaccion = 'cobro'
  ) AS pagos_count,
  (
    SELECT pg_catalog.count(*)::int
    FROM public.movimientos_caja mc
    WHERE mc.turno_caja_id = tc.id
      AND mc.estado = 'activo'
  ) AS movimientos_count
FROM public.turnos_caja tc
JOIN public.cajas c ON c.id = tc.caja_id
LEFT JOIN public.turnos t ON t.id = tc.turno_catalogo_id
WHERE tc.estado = 'abierto';

REVOKE ALL ON TABLE public.v_mi_turno_caja_actual FROM PUBLIC, anon;
GRANT SELECT ON TABLE public.v_mi_turno_caja_actual TO authenticated, service_role;

CREATE OR REPLACE VIEW public.v_resumen_ventas_diarias
WITH (security_invoker = true)
AS
SELECT
  o.sucursal_id,
  (o.fecha_creacion AT TIME ZONE 'America/Mexico_City')::date AS fecha_operativa,
  o.tipo_servicio_id,
  COALESCE(ts.nombre, 'N/A') AS tipo_servicio_nombre,
  pg_catalog.count(*)::int AS ordenes_totales,
  pg_catalog.count(*) FILTER (WHERE o.estado_pedido <> 'cancelado' AND o.estado_pago = 'pagado')::int AS ordenes_pagadas,
  pg_catalog.count(*) FILTER (WHERE o.estado_pedido <> 'cancelado' AND o.estado_pago = 'parcial')::int AS ordenes_parciales,
  pg_catalog.count(*) FILTER (WHERE o.estado_pedido <> 'cancelado' AND o.estado_pago IN ('pendiente', 'parcial'))::int AS ordenes_pendientes_cobro,
  pg_catalog.count(*) FILTER (WHERE o.estado_pedido = 'cancelado')::int AS ordenes_canceladas,
  pg_catalog.count(*) FILTER (WHERE o.estado_pago = 'reembolsado')::int AS ordenes_reembolsadas,
  COALESCE(SUM(CASE WHEN o.estado_pedido <> 'cancelado' THEN COALESCE(NULLIF(o.subtotal, 0), GREATEST(0, o.total - COALESCE(o.propina, 0))) ELSE 0 END), 0)::numeric(12,2) AS subtotal_bruto,
  COALESCE(SUM(CASE WHEN o.estado_pedido <> 'cancelado' THEN COALESCE(o.total_descuentos, 0) ELSE 0 END), 0)::numeric(12,2) AS total_descuentos,
  COALESCE(SUM(CASE WHEN o.estado_pedido <> 'cancelado' AND o.estado_pago IN ('pagado', 'parcial') THEN COALESCE(o.propina, 0) ELSE 0 END), 0)::numeric(12,2) AS total_propinas,
  COALESCE(SUM(CASE WHEN o.estado_pedido <> 'cancelado' AND o.estado_pago IN ('pagado', 'parcial') THEN COALESCE(NULLIF(o.total_pagado, 0), CASE WHEN o.estado_pago = 'pagado' THEN GREATEST(0, o.total - COALESCE(o.propina, 0)) ELSE 0 END) ELSE 0 END), 0)::numeric(12,2) AS ingreso_neto_cobrado,
  COALESCE(SUM(CASE WHEN o.estado_pedido <> 'cancelado' AND o.estado_pago IN ('pagado', 'parcial') THEN COALESCE(NULLIF(o.total_pagado, 0), CASE WHEN o.estado_pago = 'pagado' THEN GREATEST(0, o.total - COALESCE(o.propina, 0)) ELSE 0 END) + COALESCE(o.propina, 0) ELSE 0 END), 0)::numeric(12,2) AS ingreso_cobrado_real
FROM public.orders o
LEFT JOIN public.tipos_servicio ts ON ts.id = o.tipo_servicio_id
WHERE (SELECT privado.tiene_rol(ARRAY['admin', 'gerente']))
GROUP BY
  o.sucursal_id,
  (o.fecha_creacion AT TIME ZONE 'America/Mexico_City')::date,
  o.tipo_servicio_id,
  COALESCE(ts.nombre, 'N/A');

REVOKE ALL ON TABLE public.v_resumen_ventas_diarias FROM PUBLIC, anon;
GRANT SELECT ON TABLE public.v_resumen_ventas_diarias TO authenticated, service_role;

-- --------------------------------------------------------------------------------------
-- 2. RPCs DE CONSULTA SEGURA (CAJA ACTUAL CIEGA, ARQUEOS GERENCIA, VENTAS Y DETALLE)
-- --------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.obtener_mi_turno_caja_actual_v1()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_es_supervisor boolean;
  v_mi_turno jsonb;
  v_turnos_abiertos jsonb;
  v_cajas jsonb;
  v_categorias jsonb;
  v_movimientos jsonb;
  v_mi_turno_id bigint;
BEGIN
  IF v_uid IS NULL OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente', 'cajero', 'mesero'])) THEN
    RAISE EXCEPTION 'Permisos de personal POS requeridos.' USING ERRCODE = '42501';
  END IF;

  v_es_supervisor := (SELECT privado.tiene_rol(ARRAY['admin', 'gerente']));

  SELECT tc.id INTO v_mi_turno_id
  FROM public.turnos_caja tc
  WHERE tc.usuario_apertura_id = v_uid
    AND tc.estado = 'abierto'
  ORDER BY tc.abierto_en DESC
  LIMIT 1;

  IF v_mi_turno_id IS NOT NULL THEN
    SELECT jsonb_build_object(
      'id', tc.id,
      'caja_id', tc.caja_id,
      'caja_nombre', c.nombre,
      'caja_codigo', c.codigo,
      'turno_catalogo_id', tc.turno_catalogo_id,
      'turno_nombre', t.nombre,
      'usuario_apertura_id', tc.usuario_apertura_id,
      'usuario_apertura_nombre', COALESCE(NULLIF(pg_catalog.btrim(p.nombre_completo), ''), p.rol),
      'abierto_en', tc.abierto_en,
      'estado', tc.estado,
      'monto_apertura', tc.monto_apertura,
      'pagos_count', (
        SELECT pg_catalog.count(*)::int
        FROM public.pagos_pedido pp
        WHERE pp.turno_caja_id = tc.id AND pp.estado = 'aprobado' AND pp.tipo_transaccion = 'cobro'
      ),
      'movimientos_count', (
        SELECT pg_catalog.count(*)::int
        FROM public.movimientos_caja mc
        WHERE mc.turno_caja_id = tc.id AND mc.estado = 'activo'
      )
    )
    INTO v_mi_turno
    FROM public.turnos_caja tc
    JOIN public.cajas c ON c.id = tc.caja_id
    JOIN public.perfiles p ON p.usuario_id = tc.usuario_apertura_id
    LEFT JOIN public.turnos t ON t.id = tc.turno_catalogo_id
    WHERE tc.id = v_mi_turno_id;

    SELECT COALESCE(jsonb_agg(
      jsonb_build_object(
        'id', mc.id,
        'turno_caja_id', mc.turno_caja_id,
        'categoria_id', mc.categoria_id,
        'categoria_nombre', cm.nombre,
        'tipo', mc.tipo,
        'monto', mc.monto,
        'descripcion', mc.descripcion,
        'autorizado_por', mc.autorizado_por,
        'created_at', mc.created_at
      ) ORDER BY mc.created_at DESC
    ), '[]'::jsonb)
    INTO v_movimientos
    FROM public.movimientos_caja mc
    JOIN public.categorias_movimiento_caja cm ON cm.id = mc.categoria_id
    WHERE mc.turno_caja_id = v_mi_turno_id
      AND mc.estado = 'activo';
  ELSE
    v_mi_turno := NULL;
    v_movimientos := '[]'::jsonb;
  END IF;

  -- Lista de turnos abiertos (supervisores ven todos sin exponer efectivo_esperado en esta vista operativa; personal ve solo el suyo)
  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'id', tc.id,
      'caja_id', tc.caja_id,
      'caja_nombre', c.nombre,
      'caja_codigo', c.codigo,
      'turno_catalogo_id', tc.turno_catalogo_id,
      'turno_nombre', t.nombre,
      'usuario_apertura_id', tc.usuario_apertura_id,
      'usuario_apertura_nombre', COALESCE(NULLIF(pg_catalog.btrim(p.nombre_completo), ''), p.rol),
      'abierto_en', tc.abierto_en,
      'estado', tc.estado,
      'monto_apertura', tc.monto_apertura
    ) ORDER BY tc.abierto_en DESC
  ), '[]'::jsonb)
  INTO v_turnos_abiertos
  FROM public.turnos_caja tc
  JOIN public.cajas c ON c.id = tc.caja_id
  JOIN public.perfiles p ON p.usuario_id = tc.usuario_apertura_id
  LEFT JOIN public.turnos t ON t.id = tc.turno_catalogo_id
  WHERE tc.estado = 'abierto'
    AND (v_es_supervisor OR tc.usuario_apertura_id = v_uid);

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'id', c.id,
      'nombre', c.nombre,
      'codigo', c.codigo,
      'activo', c.activo,
      'turno_abierto_id', tc_open.id,
      'usuario_abierto_id', tc_open.usuario_apertura_id,
      'usuario_abierto_nombre', COALESCE(NULLIF(pg_catalog.btrim(p_open.nombre_completo), ''), p_open.rol)
    ) ORDER BY c.id ASC
  ), '[]'::jsonb)
  INTO v_cajas
  FROM public.cajas c
  LEFT JOIN public.turnos_caja tc_open ON tc_open.caja_id = c.id AND tc_open.estado = 'abierto'
  LEFT JOIN public.perfiles p_open ON p_open.usuario_id = tc_open.usuario_apertura_id;

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'id', cm.id,
      'nombre', cm.nombre,
      'tipo', cm.tipo,
      'requiere_autorizacion_gerente', cm.requiere_autorizacion_gerente
    ) ORDER BY cm.id ASC
  ), '[]'::jsonb)
  INTO v_categorias
  FROM public.categorias_movimiento_caja cm
  WHERE cm.activo = true;

  RETURN jsonb_build_object(
    'status', 'success',
    'mi_turno', v_mi_turno,
    'turnos_abiertos', v_turnos_abiertos,
    'cajas', v_cajas,
    'categorias_movimiento', v_categorias,
    'movimientos_turno', v_movimientos
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.obtener_arqueos_caja_v1(
  p_fecha_inicio timestamptz DEFAULT NULL,
  p_fecha_fin timestamptz DEFAULT NULL,
  p_limit integer DEFAULT 50
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_limit int := LEAST(200, GREATEST(1, COALESCE(p_limit, 50)));
  v_arqueos jsonb;
BEGIN
  IF (SELECT auth.uid()) IS NULL OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente'])) THEN
    RAISE EXCEPTION 'Solo administración o gerencia pueden auditar arqueos de caja.'
      USING ERRCODE = '42501';
  END IF;

  SELECT COALESCE(jsonb_agg(row_obj ORDER BY abierto_en DESC), '[]'::jsonb)
  INTO v_arqueos
  FROM (
    SELECT
      tc.abierto_en,
      jsonb_build_object(
        'id', tc.id,
        'caja_id', tc.caja_id,
        'caja_nombre', c.nombre,
        'caja_codigo', c.codigo,
        'turno_catalogo_id', tc.turno_catalogo_id,
        'turno_nombre', t.nombre,
        'usuario_apertura_id', tc.usuario_apertura_id,
        'usuario_apertura_nombre', COALESCE(NULLIF(pg_catalog.btrim(pa.nombre_completo), ''), pa.rol),
        'usuario_cierre_id', tc.usuario_cierre_id,
        'usuario_cierre_nombre', COALESCE(NULLIF(pg_catalog.btrim(pc.nombre_completo), ''), pc.rol),
        'abierto_en', tc.abierto_en,
        'cerrado_en', tc.cerrado_en,
        'estado', tc.estado,
        'monto_apertura', tc.monto_apertura,
        'total_ventas_efectivo', tc.total_ventas_efectivo,
        'total_ventas_tarjeta', tc.total_ventas_tarjeta,
        'total_ventas_transferencia', tc.total_ventas_transferencia,
        'total_reembolsos_efectivo', tc.total_reembolsos_efectivo,
        'total_ingresos_manuales', tc.total_ingresos_manuales,
        'total_egresos_manuales', tc.total_egresos_manuales,
        'total_propinas', tc.total_propinas,
        'efectivo_esperado', tc.efectivo_esperado,
        'efectivo_contado', tc.efectivo_contado,
        'tarjeta_contada', tc.tarjeta_contada,
        'transferencia_contada', tc.transferencia_contada,
        'diferencia_efectivo', tc.diferencia_efectivo,
        'desglose_denominaciones', tc.desglose_denominaciones,
        'observaciones_cierre', tc.observaciones_cierre
      ) AS row_obj
    FROM public.turnos_caja tc
    JOIN public.cajas c ON c.id = tc.caja_id
    JOIN public.perfiles pa ON pa.usuario_id = tc.usuario_apertura_id
    LEFT JOIN public.perfiles pc ON pc.usuario_id = tc.usuario_cierre_id
    LEFT JOIN public.turnos t ON t.id = tc.turno_catalogo_id
    WHERE (p_fecha_inicio IS NULL OR tc.abierto_en >= p_fecha_inicio)
      AND (p_fecha_fin IS NULL OR tc.abierto_en <= p_fecha_fin)
    ORDER BY tc.abierto_en DESC
    LIMIT v_limit
  ) sub;

  RETURN jsonb_build_object(
    'status', 'success',
    'arqueos', v_arqueos
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.obtener_resumen_ventas_v1(
  p_fecha_inicio timestamptz DEFAULT NULL,
  p_fecha_fin timestamptz DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_kpis jsonb;
  v_servicios jsonb;
  v_metodos jsonb;
  v_arqueos jsonb;
BEGIN
  IF (SELECT auth.uid()) IS NULL OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente'])) THEN
    RAISE EXCEPTION 'Solo administración o gerencia pueden consultar el resumen financiero de ventas.'
      USING ERRCODE = '42501';
  END IF;

  WITH base_orders AS (
    SELECT
      o.id,
      o.estado_pedido,
      o.estado_pago,
      o.metodo_pago_id,
      o.tipo_servicio_id,
      COALESCE(ts.nombre, 'N/A') AS tipo_servicio_nombre,
      COALESCE(NULLIF(o.subtotal, 0), GREATEST(0, o.total - COALESCE(o.propina, 0)))::numeric(12,2) AS subtotal_calc,
      COALESCE(o.total_descuentos, 0)::numeric(12,2) AS descuentos_calc,
      COALESCE(o.propina, 0)::numeric(12,2) AS propina_calc,
      COALESCE(NULLIF(o.total_pagado, 0), CASE WHEN o.estado_pago = 'pagado' THEN GREATEST(0, o.total - COALESCE(o.propina, 0)) ELSE 0 END)::numeric(12,2) AS pagado_calc,
      GREATEST(0::numeric(12,2), (o.total - COALESCE(o.propina, 0)) - COALESCE(NULLIF(o.total_pagado, 0), CASE WHEN o.estado_pago = 'pagado' THEN GREATEST(0, o.total - COALESCE(o.propina, 0)) ELSE 0 END))::numeric(12,2) AS saldo_calc
    FROM public.orders o
    LEFT JOIN public.tipos_servicio ts ON ts.id = o.tipo_servicio_id
    WHERE (p_fecha_inicio IS NULL OR o.fecha_creacion >= p_fecha_inicio)
      AND (p_fecha_fin IS NULL OR o.fecha_creacion <= p_fecha_fin)
  )
  SELECT jsonb_build_object(
    'total_ingresos_cobrados', COALESCE(SUM(CASE WHEN estado_pedido <> 'cancelado' AND estado_pago IN ('pagado', 'parcial') THEN pagado_calc + propina_calc ELSE 0 END), 0)::numeric(12,2),
    'ingreso_neto_sin_propina', COALESCE(SUM(CASE WHEN estado_pedido <> 'cancelado' AND estado_pago IN ('pagado', 'parcial') THEN pagado_calc ELSE 0 END), 0)::numeric(12,2),
    'total_propinas', COALESCE(SUM(CASE WHEN estado_pedido <> 'cancelado' AND estado_pago IN ('pagado', 'parcial') THEN propina_calc ELSE 0 END), 0)::numeric(12,2),
    'total_descuentos', COALESCE(SUM(CASE WHEN estado_pedido <> 'cancelado' THEN descuentos_calc ELSE 0 END), 0)::numeric(12,2),
    'ordenes_pagadas', pg_catalog.count(*) FILTER (WHERE estado_pedido <> 'cancelado' AND estado_pago = 'pagado')::int,
    'ordenes_parciales', pg_catalog.count(*) FILTER (WHERE estado_pedido <> 'cancelado' AND estado_pago = 'parcial')::int,
    'ordenes_pendientes_cobro', pg_catalog.count(*) FILTER (WHERE estado_pedido <> 'cancelado' AND estado_pago IN ('pendiente', 'parcial'))::int,
    'monto_por_cobrar', COALESCE(SUM(CASE WHEN estado_pedido <> 'cancelado' AND estado_pago IN ('pendiente', 'parcial') THEN saldo_calc ELSE 0 END), 0)::numeric(12,2),
    'ordenes_canceladas', pg_catalog.count(*) FILTER (WHERE estado_pedido = 'cancelado')::int,
    'ordenes_reembolsadas', pg_catalog.count(*) FILTER (WHERE estado_pago = 'reembolsado')::int,
    'ticket_promedio', CASE
      WHEN pg_catalog.count(*) FILTER (WHERE estado_pedido <> 'cancelado' AND estado_pago = 'pagado') > 0
      THEN pg_catalog.round(
        SUM(CASE WHEN estado_pedido <> 'cancelado' AND estado_pago = 'pagado' THEN pagado_calc + propina_calc ELSE 0 END)
        / pg_catalog.count(*) FILTER (WHERE estado_pedido <> 'cancelado' AND estado_pago = 'pagado'),
        2
      )
      ELSE 0::numeric(12,2)
    END
  )
  INTO v_kpis
  FROM base_orders;

  WITH base_orders AS (
    SELECT
      o.estado_pedido,
      o.estado_pago,
      COALESCE(ts.nombre, 'N/A') AS tipo_servicio_nombre,
      COALESCE(o.propina, 0)::numeric(12,2) AS propina_calc,
      COALESCE(NULLIF(o.total_pagado, 0), CASE WHEN o.estado_pago = 'pagado' THEN GREATEST(0, o.total - COALESCE(o.propina, 0)) ELSE 0 END)::numeric(12,2) AS pagado_calc
    FROM public.orders o
    LEFT JOIN public.tipos_servicio ts ON ts.id = o.tipo_servicio_id
    WHERE (p_fecha_inicio IS NULL OR o.fecha_creacion >= p_fecha_inicio)
      AND (p_fecha_fin IS NULL OR o.fecha_creacion <= p_fecha_fin)
      AND o.estado_pedido <> 'cancelado'
      AND o.estado_pago IN ('pagado', 'parcial')
  )
  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'tipo_servicio', tipo_servicio_nombre,
      'ordenes_count', cnt,
      'total', total_srv
    ) ORDER BY total_srv DESC
  ), '[]'::jsonb)
  INTO v_servicios
  FROM (
    SELECT
      tipo_servicio_nombre,
      pg_catalog.count(*)::int AS cnt,
      COALESCE(SUM(pagado_calc + propina_calc), 0)::numeric(12,2) AS total_srv
    FROM base_orders
    GROUP BY tipo_servicio_nombre
  ) s;

  -- Desglose por método de pago combinando pagos_pedido reales + órdenes pagadas históricas previas sin pagos_pedido
  WITH pagos_reales AS (
    SELECT
      pp.metodo_pago_id,
      SUM(CASE WHEN pp.tipo_transaccion = 'cobro' THEN pp.monto ELSE -pp.monto END)::numeric(12,2) AS monto_neto,
      SUM(CASE WHEN pp.tipo_transaccion = 'cobro' THEN pp.propina ELSE -pp.propina END)::numeric(12,2) AS propinas,
      pg_catalog.count(*) FILTER (WHERE pp.tipo_transaccion = 'cobro')::int AS cobros_count
    FROM public.pagos_pedido pp
    WHERE pp.estado = 'aprobado'
      AND (p_fecha_inicio IS NULL OR pp.created_at >= p_fecha_inicio)
      AND (p_fecha_fin IS NULL OR pp.created_at <= p_fecha_fin)
    GROUP BY pp.metodo_pago_id
  ),
  pagos_historicos AS (
    SELECT
      o.metodo_pago_id,
      SUM(GREATEST(0, o.total - COALESCE(o.propina, 0)))::numeric(12,2) AS monto_neto,
      SUM(COALESCE(o.propina, 0))::numeric(12,2) AS propinas,
      pg_catalog.count(*)::int AS cobros_count
    FROM public.orders o
    WHERE o.estado_pedido <> 'cancelado'
      AND o.estado_pago = 'pagado'
      AND (p_fecha_inicio IS NULL OR o.fecha_creacion >= p_fecha_inicio)
      AND (p_fecha_fin IS NULL OR o.fecha_creacion <= p_fecha_fin)
      AND NOT EXISTS (SELECT 1 FROM public.pagos_pedido pp WHERE pp.order_id = o.id)
    GROUP BY o.metodo_pago_id
  ),
  combinados AS (
    SELECT metodo_pago_id, monto_neto, propinas, cobros_count FROM pagos_reales
    UNION ALL
    SELECT metodo_pago_id, monto_neto, propinas, cobros_count FROM pagos_historicos
  ),
  agregados AS (
    SELECT
      mp.id AS metodo_pago_id,
      mp.nombre AS metodo_nombre,
      COALESCE(SUM(c.monto_neto), 0)::numeric(12,2) AS monto_neto,
      COALESCE(SUM(c.propinas), 0)::numeric(12,2) AS propinas,
      COALESCE(SUM(c.cobros_count), 0)::int AS cobros_count
    FROM public.metodos_pago mp
    LEFT JOIN combinados c ON c.metodo_pago_id = mp.id
    GROUP BY mp.id, mp.nombre
  )
  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'metodo_pago_id', a.metodo_pago_id,
      'metodo_nombre', a.metodo_nombre,
      'monto_neto', a.monto_neto,
      'propinas', a.propinas,
      'cobros_count', a.cobros_count
    ) ORDER BY a.metodo_pago_id ASC
  ), '[]'::jsonb)
  INTO v_metodos
  FROM agregados a;

  SELECT jsonb_build_object(
    'turnos_abiertos', pg_catalog.count(*) FILTER (WHERE estado = 'abierto')::int,
    'turnos_cerrados', pg_catalog.count(*) FILTER (WHERE estado IN ('cerrado_ok', 'cerrado_sobrante', 'cerrado_faltante'))::int,
    'diferencia_acumulada', COALESCE(SUM(CASE WHEN estado IN ('cerrado_ok', 'cerrado_sobrante', 'cerrado_faltante') THEN COALESCE(diferencia_efectivo, 0) ELSE 0 END), 0)::numeric(12,2),
    'faltantes_count', pg_catalog.count(*) FILTER (WHERE estado = 'cerrado_faltante')::int,
    'sobrantes_count', pg_catalog.count(*) FILTER (WHERE estado = 'cerrado_sobrante')::int
  )
  INTO v_arqueos
  FROM public.turnos_caja tc
  WHERE (p_fecha_inicio IS NULL OR tc.abierto_en >= p_fecha_inicio)
    AND (p_fecha_fin IS NULL OR tc.abierto_en <= p_fecha_fin);

  RETURN jsonb_build_object(
    'status', 'success',
    'kpis', v_kpis,
    'desglose_servicio', v_servicios,
    'desglose_metodos_pago', v_metodos,
    'resumen_arqueos', v_arqueos
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.obtener_detalle_financiero_orden_v1(p_order_id bigint)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_is_pos boolean;
  v_order public.orders%ROWTYPE;
  v_pagos jsonb;
  v_descuentos jsonb;
  v_subtotal numeric(12,2);
  v_neto numeric(12,2);
  v_pagado numeric(12,2);
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Autenticación requerida.' USING ERRCODE = '42501';
  END IF;

  v_is_pos := (SELECT privado.tiene_rol(ARRAY['admin', 'gerente', 'cajero', 'mesero']));

  SELECT * INTO v_order FROM public.orders o WHERE o.id = p_order_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_NOT_FOUND', 'message', 'Orden no encontrada.');
  END IF;

  IF NOT v_is_pos AND (v_order.cliente_id IS NULL OR v_order.cliente_id IS DISTINCT FROM (SELECT privado.cliente_id_actual())) THEN
    RAISE EXCEPTION 'No tienes permisos para consultar el detalle financiero de esta orden.' USING ERRCODE = '42501';
  END IF;

  v_subtotal := COALESCE(NULLIF(v_order.subtotal, 0), GREATEST(0, v_order.total - COALESCE(v_order.propina, 0)));
  v_neto := GREATEST(
    0::numeric(12,2),
    v_subtotal - LEAST(v_subtotal, COALESCE(v_order.total_descuentos, 0))
    + COALESCE(v_order.costo_envio, 0) + COALESCE(v_order.cargo_servicio, 0) + COALESCE(v_order.total_impuestos, 0)
  );
  v_pagado := CASE
    WHEN v_order.estado_pago = 'pagado' AND COALESCE(v_order.total_pagado, 0) = 0 THEN v_neto
    ELSE COALESCE(v_order.total_pagado, 0)
  END;

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'id', pp.id,
      'turno_caja_id', pp.turno_caja_id,
      'metodo_pago_id', pp.metodo_pago_id,
      'metodo_nombre', mp.nombre,
      'tipo_transaccion', pp.tipo_transaccion,
      'numero_comensal', pp.numero_comensal,
      'monto', pp.monto,
      'propina', pp.propina,
      'monto_recibido', pp.monto_recibido,
      'cambio_entregado', pp.cambio_entregado,
      'referencia_externa', pp.referencia_externa,
      'estado', pp.estado,
      'motivo_anulacion', pp.motivo_anulacion,
      'registrado_por_nombre', COALESCE(NULLIF(pg_catalog.btrim(p.nombre_completo), ''), p.rol),
      'created_at', pp.created_at
    ) ORDER BY pp.id ASC
  ), '[]'::jsonb)
  INTO v_pagos
  FROM public.pagos_pedido pp
  JOIN public.metodos_pago mp ON mp.id = pp.metodo_pago_id
  LEFT JOIN public.perfiles p ON p.usuario_id = pp.registrado_por
  WHERE pp.order_id = p_order_id;

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'id', dp.id,
      'tipo', dp.tipo,
      'etiqueta', dp.etiqueta,
      'motivo', dp.motivo,
      'porcentaje', dp.porcentaje,
      'monto', dp.monto,
      'estado', dp.estado,
      'aplicado_por_nombre', COALESCE(NULLIF(pg_catalog.btrim(pa.nombre_completo), ''), pa.rol),
      'autorizado_por_nombre', COALESCE(NULLIF(pg_catalog.btrim(ps.nombre_completo), ''), ps.rol),
      'created_at', dp.created_at
    ) ORDER BY dp.id ASC
  ), '[]'::jsonb)
  INTO v_descuentos
  FROM public.descuentos_pedido dp
  LEFT JOIN public.perfiles pa ON pa.usuario_id = dp.aplicado_por
  LEFT JOIN public.perfiles ps ON ps.usuario_id = dp.autorizado_por
  WHERE dp.order_id = p_order_id;

  RETURN jsonb_build_object(
    'status', 'success',
    'resumen', jsonb_build_object(
      'order_id', v_order.id,
      'turno_caja_id', v_order.turno_caja_id,
      'subtotal', v_subtotal,
      'total_descuentos', COALESCE(v_order.total_descuentos, 0),
      'neto_consumo', v_neto,
      'total_pagado', v_pagado,
      'saldo_pendiente', GREATEST(0::numeric(12,2), v_neto - v_pagado),
      'propina', COALESCE(v_order.propina, 0),
      'total', v_order.total,
      'estado_pago', v_order.estado_pago
    ),
    'pagos', v_pagos,
    'descuentos', v_descuentos
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.obtener_mi_turno_caja_actual_v1() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.obtener_arqueos_caja_v1(timestamptz, timestamptz, integer) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.obtener_resumen_ventas_v1(timestamptz, timestamptz) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.obtener_detalle_financiero_orden_v1(bigint) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.obtener_mi_turno_caja_actual_v1() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.obtener_arqueos_caja_v1(timestamptz, timestamptz, integer) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.obtener_resumen_ventas_v1(timestamptz, timestamptz) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.obtener_detalle_financiero_orden_v1(bigint) TO authenticated, service_role;

COMMIT;
