-- Rollback: rollback_f5_pago_transferencia_y_tiempos.sql
-- Idempotente y seguro: revierte estructura de pago por transferencia y tiempos estimados.

BEGIN;

DROP FUNCTION IF EXISTS public.admin_confirmar_pago_solicitud_v1(bigint);
DROP FUNCTION IF EXISTS public.admin_actualizar_config_pago_v1(boolean, text, text, text, text);
DROP FUNCTION IF EXISTS public.admin_obtener_config_pago_v1();
DROP FUNCTION IF EXISTS public.get_public_payment_config();
DROP FUNCTION IF EXISTS privado.validar_clabe_mx(text);

DROP FUNCTION IF EXISTS public.admin_actualizar_config_domicilio_v1(text, numeric, numeric, numeric, text, numeric, smallint, smallint, smallint);

CREATE OR REPLACE FUNCTION public.admin_actualizar_config_domicilio_v1(
  p_modo_cobertura_envio text,
  p_tarifa_envio_fija numeric DEFAULT NULL,
  p_pedido_minimo_envio_fijo numeric DEFAULT NULL,
  p_envio_gratis_desde_fijo numeric DEFAULT NULL,
  p_nota_envio text DEFAULT NULL,
  p_avisar_distancia_mayor_km numeric DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_modo text := pg_catalog.btrim(COALESCE(p_modo_cobertura_envio, ''));
  v_nota text := NULLIF(pg_catalog.btrim(COALESCE(p_nota_envio, '')), '');
  v_row public.configuracion_operativa%ROWTYPE;
BEGIN
  IF v_uid IS NULL OR NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente'])) THEN
    RAISE EXCEPTION 'Permisos de administrador o gerente requeridos.'
      USING ERRCODE = '42501';
  END IF;

  IF v_modo NOT IN ('por_zonas', 'sin_limite_tarifa_fija') THEN
    RETURN jsonb_build_object('status', 'validation_error', 'message', 'Modo de cobertura inválido.');
  END IF;

  UPDATE public.configuracion_operativa
  SET modo_cobertura_envio = v_modo,
      tarifa_envio_fija = CASE WHEN p_tarifa_envio_fija IS NOT NULL THEN pg_catalog.round(p_tarifa_envio_fija, 2) ELSE tarifa_envio_fija END,
      pedido_minimo_envio_fijo = CASE WHEN v_modo = 'sin_limite_tarifa_fija' THEN NULLIF(pg_catalog.round(COALESCE(p_pedido_minimo_envio_fijo, -1), 2), -1) ELSE pedido_minimo_envio_fijo END,
      envio_gratis_desde_fijo = CASE WHEN v_modo = 'sin_limite_tarifa_fija' THEN NULLIF(pg_catalog.round(COALESCE(p_envio_gratis_desde_fijo, -1), 2), -1) ELSE envio_gratis_desde_fijo END,
      nota_envio = v_nota,
      avisar_distancia_mayor_km = CASE WHEN p_avisar_distancia_mayor_km IS NOT NULL THEN pg_catalog.round(p_avisar_distancia_mayor_km, 2) ELSE NULL END,
      updated_by = v_uid,
      updated_at = now()
  WHERE sucursal_id = 1
  RETURNING * INTO v_row;

  RETURN jsonb_build_object('status', 'success', 'modo_cobertura_envio', v_row.modo_cobertura_envio);
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_actualizar_config_domicilio_v1(text, numeric, numeric, numeric, text, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_actualizar_config_domicilio_v1(text, numeric, numeric, numeric, text, numeric) TO authenticated, service_role;

ALTER TABLE public.order_requests
  DROP CONSTRAINT IF EXISTS order_requests_pago_estado_chk,
  DROP COLUMN IF EXISTS pago_estado;

ALTER TABLE public.configuracion_operativa
  DROP CONSTRAINT IF EXISTS configuracion_operativa_tiempo_domicilio_max_chk,
  DROP CONSTRAINT IF EXISTS configuracion_operativa_tiempo_domicilio_min_chk,
  DROP COLUMN IF EXISTS tiempo_domicilio_max,
  DROP COLUMN IF EXISTS tiempo_domicilio_min;

DROP TABLE IF EXISTS public.configuracion_pago;

COMMIT;
