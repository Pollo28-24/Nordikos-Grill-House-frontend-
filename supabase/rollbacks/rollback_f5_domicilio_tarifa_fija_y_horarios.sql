-- Rollback idempotente para 20261220210000_f5_domicilio_tarifa_fija_y_horarios.sql
BEGIN;

DROP FUNCTION IF EXISTS public.admin_actualizar_config_domicilio_v1(text, numeric, numeric, numeric, text, numeric);
DROP FUNCTION IF EXISTS public.get_public_delivery_config();

ALTER TABLE public.order_requests
  DROP COLUMN IF EXISTS distancia_km;

DO $$
BEGIN
  IF to_regclass('privado.backup_20261220_cfg_domicilio') IS NOT NULL THEN
    UPDATE public.configuracion_operativa co
    SET horarios_json = b.horarios_json,
        zona_horaria = b.zona_horaria,
        updated_at = b.updated_at
    FROM privado.backup_20261220_cfg_domicilio b
    WHERE co.sucursal_id = b.sucursal_id;
  END IF;
END $$;

ALTER TABLE public.configuracion_operativa
  DROP CONSTRAINT IF EXISTS chk_cfg_avisar_distancia_km,
  DROP CONSTRAINT IF EXISTS chk_cfg_nota_envio_len,
  DROP CONSTRAINT IF EXISTS chk_cfg_envio_gratis_fijo,
  DROP CONSTRAINT IF EXISTS chk_cfg_pedido_minimo_fijo,
  DROP CONSTRAINT IF EXISTS chk_cfg_tarifa_envio_fija,
  DROP CONSTRAINT IF EXISTS chk_cfg_modo_cobertura_envio,
  DROP COLUMN IF EXISTS avisar_distancia_mayor_km,
  DROP COLUMN IF EXISTS nota_envio,
  DROP COLUMN IF EXISTS envio_gratis_desde_fijo,
  DROP COLUMN IF EXISTS pedido_minimo_envio_fijo,
  DROP COLUMN IF EXISTS tarifa_envio_fija,
  DROP COLUMN IF EXISTS modo_cobertura_envio;

COMMIT;
