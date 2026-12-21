-- Rollback idempotente de 20261220220000_f5_cierre_horarios_seguridad_y_auditoria.sql
BEGIN;

DROP FUNCTION IF EXISTS public.admin_actualizar_horarios_v1(jsonb, text);
DROP FUNCTION IF EXISTS public.store_is_open(timestamptz);
DROP FUNCTION IF EXISTS privado.esta_abierto_por_horario(jsonb, text, timestamptz);

CREATE OR REPLACE FUNCTION privado.esta_abierto_por_horario(
  p_horarios jsonb,
  p_tz text DEFAULT 'America/Mexico_City'
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SET search_path TO ''
AS $function$
DECLARE
  v_tz text := COALESCE(NULLIF(pg_catalog.btrim(p_tz), ''), 'America/Mexico_City');
  v_now timestamp;
  v_isodow int;
  v_hhmm text;
  v_day_key text;
  v_day_es text;
  v_entry jsonb;
  v_open text;
  v_close text;
BEGIN
  IF p_horarios IS NULL OR jsonb_typeof(p_horarios) <> 'object' OR p_horarios = '{}'::jsonb THEN
    RETURN true;
  END IF;
  v_now := now() AT TIME ZONE v_tz;
  v_isodow := EXTRACT(ISODOW FROM v_now)::int;
  v_hhmm := to_char(v_now, 'HH24:MI');
  v_day_key := CASE v_isodow WHEN 1 THEN 'mon' WHEN 2 THEN 'tue' WHEN 3 THEN 'wed' WHEN 4 THEN 'thu' WHEN 5 THEN 'fri' WHEN 6 THEN 'sat' ELSE 'sun' END;
  v_day_es := CASE v_isodow WHEN 1 THEN 'lunes' WHEN 2 THEN 'martes' WHEN 3 THEN 'miercoles' WHEN 4 THEN 'jueves' WHEN 5 THEN 'viernes' WHEN 6 THEN 'sabado' ELSE 'domingo' END;
  v_entry := COALESCE(p_horarios->v_day_key, p_horarios->v_day_es, p_horarios->(v_isodow::text));
  IF v_entry IS NULL OR jsonb_typeof(v_entry) <> 'object' THEN RETURN true; END IF;
  IF (v_entry->>'abierto') IS NOT NULL AND (v_entry->>'abierto')::boolean = false THEN RETURN false; END IF;
  v_open := NULLIF(pg_catalog.btrim(COALESCE(v_entry->>'apertura', v_entry->>'open', '')), '');
  v_close := NULLIF(pg_catalog.btrim(COALESCE(v_entry->>'cierre', v_entry->>'close', '')), '');
  IF v_open IS NULL OR v_close IS NULL THEN RETURN true; END IF;
  IF v_open <= v_close THEN RETURN v_hhmm >= v_open AND v_hhmm <= v_close; END IF;
  RETURN v_hhmm >= v_open OR v_hhmm <= v_close;
EXCEPTION WHEN OTHERS THEN
  RETURN true;
END;
$function$;

COMMIT;
