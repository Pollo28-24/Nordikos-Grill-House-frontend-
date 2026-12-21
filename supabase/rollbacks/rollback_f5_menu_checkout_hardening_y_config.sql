-- Rollback idempotente para 20261220170000_f5_menu_checkout_hardening_y_config.sql
-- Revierte columnas, índices, helpers y restaura las coordenadas previas si existe respaldo.

BEGIN;

-- 1. Eliminar función canónica de 12 args
DROP FUNCTION IF EXISTS public.create_public_order_request_v1(jsonb, bigint, text, text, text, text, bigint, jsonb, jsonb, text, text, uuid);

-- Nota: Para restaurar exactamente las definiciones originales de las 3 sobrecargas de create_public_order_request_v1
-- y cotizar_envio_entrega_v1, consultar supabase/backups/backup_20261220_fase2_menu_pre.json.

-- 2. Revertir helpers privados
DROP FUNCTION IF EXISTS privado.esta_abierto_por_horario(jsonb, text);
DROP FUNCTION IF EXISTS privado.punto_en_poligono_geojson(numeric, numeric, jsonb);
DROP FUNCTION IF EXISTS privado.punto_en_anillo_geojson(numeric, numeric, jsonb);

-- 3. Revertir cambios en order_requests
DROP INDEX IF EXISTS public.idx_order_requests_idempotency_key_unique;
UPDATE public.order_requests SET costo_envio = 0 WHERE costo_envio IS NULL;
ALTER TABLE public.order_requests
  ALTER COLUMN costo_envio SET DEFAULT 0,
  ALTER COLUMN costo_envio SET NOT NULL,
  DROP COLUMN IF EXISTS idempotency_key,
  DROP COLUMN IF EXISTS requiere_confirmacion_envio;

-- 4. Restaurar coordenadas previas en configuracion_operativa desde respaldo
DO $$
BEGIN
  IF to_regclass('privado.backup_20261220_configuracion_operativa') IS NOT NULL THEN
    UPDATE public.configuracion_operativa co
    SET latitud_local = b.latitud_local,
        longitud_local = b.longitud_local,
        coordenadas_actualizadas_en = b.coordenadas_actualizadas_en,
        updated_at = b.updated_at
    FROM privado.backup_20261220_configuracion_operativa b
    WHERE co.sucursal_id = b.sucursal_id;
  END IF;
END $$;

ALTER TABLE public.configuracion_operativa
  DROP COLUMN IF EXISTS zona_horaria,
  DROP COLUMN IF EXISTS tiempo_estimado_llevar_min,
  DROP COLUMN IF EXISTS horarios_json,
  DROP COLUMN IF EXISTS direccion_local,
  DROP COLUMN IF EXISTS whatsapp,
  DROP COLUMN IF EXISTS telefono;

COMMIT;
