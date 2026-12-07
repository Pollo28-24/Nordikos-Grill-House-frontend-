-- ======================================================================================
-- MIGRACIÓN: 20261207150000_f1_2c_m4_perfil_personal_update_rpc.sql
-- DESCRIPCIÓN:
--   Expone RPC controlada public.actualizar_mi_perfil_personal_v1(p_nombre_completo, p_telefono)
--   para que el personal activo (admin, gerente, cajero, mesero, cocinero) pueda actualizar
--   únicamente su propio nombre_completo y teléfono desde /mi-perfil, sin reabrir UPDATE directo
--   sobre public.perfiles ni permitir mutación de rol, activo, tipo_cuenta o email.
-- ROLLBACK: supabase/rollbacks/rollback_f1_2c_m4_perfil_personal_update_rpc.sql
-- ======================================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.actualizar_mi_perfil_personal_v1(
  p_nombre_completo text,
  p_telefono text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_perfil public.perfiles%ROWTYPE;
  v_updated public.perfiles%ROWTYPE;
  v_nombre text;
  v_telefono text;
  v_telefono_digits text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Autenticación requerida para actualizar tu perfil.'
      USING ERRCODE = '42501';
  END IF;

  SELECT *
  INTO v_perfil
  FROM public.perfiles
  WHERE usuario_id = v_uid
  FOR UPDATE;

  IF NOT FOUND
     OR v_perfil.activo IS NOT TRUE
     OR v_perfil.tipo_cuenta IS DISTINCT FROM 'personal'
     OR v_perfil.rol NOT IN ('admin', 'gerente', 'cajero', 'mesero', 'cocinero') THEN
    RAISE EXCEPTION 'Solo cuentas activas de personal pueden actualizar este perfil.'
      USING ERRCODE = '42501';
  END IF;

  v_nombre := NULLIF(pg_catalog.btrim(COALESCE(p_nombre_completo, '')), '');
  IF v_nombre IS NULL
     OR pg_catalog.char_length(v_nombre) < 2
     OR pg_catalog.char_length(v_nombre) > 120 THEN
    RETURN jsonb_build_object(
      'status', 'error',
      'error_code', 'INVALID_NAME',
      'message', 'El nombre completo debe tener entre 2 y 120 caracteres.'
    );
  END IF;

  v_telefono := NULLIF(pg_catalog.btrim(COALESCE(p_telefono, '')), '');
  IF v_telefono IS NOT NULL THEN
    v_telefono_digits := NULLIF(pg_catalog.regexp_replace(v_telefono, '[^0-9]', '', 'g'), '');
    IF v_telefono !~ '^[+0-9() -]{7,20}$'
       OR v_telefono_digits IS NULL
       OR pg_catalog.char_length(v_telefono_digits) < 7
       OR pg_catalog.char_length(v_telefono_digits) > 15 THEN
      RETURN jsonb_build_object(
        'status', 'error',
        'error_code', 'INVALID_PHONE',
        'message', 'Ingresa un número telefónico válido (7 a 15 dígitos).'
      );
    END IF;
  END IF;

  UPDATE public.perfiles
  SET nombre_completo = v_nombre,
      telefono = v_telefono
  WHERE usuario_id = v_uid
  RETURNING * INTO v_updated;

  RETURN jsonb_build_object(
    'status', 'success',
    'perfil', jsonb_build_object(
      'usuario_id', v_updated.usuario_id,
      'nombre_completo', v_updated.nombre_completo,
      'email', v_updated.email,
      'telefono', v_updated.telefono,
      'rol', v_updated.rol,
      'tipo_cuenta', v_updated.tipo_cuenta,
      'activo', v_updated.activo,
      'debe_cambiar_clave', v_updated.debe_cambiar_clave
    )
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.actualizar_mi_perfil_personal_v1(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.actualizar_mi_perfil_personal_v1(text, text) TO authenticated, service_role;

COMMIT;
