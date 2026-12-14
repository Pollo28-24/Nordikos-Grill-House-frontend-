-- ======================================================================================
-- MIGRACIÓN: 20261215090000_f5_m1_repartidor_zonas_entrega_y_tracking.sql
-- DESCRIPCIÓN (Fase 5 — M1: Rol 'repartidor' Aislado, Zonas de Entrega, Coordenadas del
--              Local, Columnas Delivery + Keyset en Orders y Tablas de Tracking):
--   1. Habilita el rol 'repartidor' en perfiles_rol_check, trigger auth.users->perfiles
--      (privado.manejar_nuevo_usuario_auth), admin_gestionar_personal_v1 y
--      actualizar_mi_perfil_personal_v1, manteniendo 'repartidor' FUERA de
--      privado.es_staff_activo() (aislamiento estricto de KDS, mesas, caja y catálogos).
--   2. Extiende public.configuracion_operativa con latitud_local / longitud_local
--      (modo mono-sucursal sucursal_id = 1 sin FK a sucursales).
--   3. Crea public.zonas_entrega + seed idempotente de zonas base.
--   4. Extiende public.orders y public.order_requests con campos de entrega, FKs con
--      índices B-tree NO parciales e índice Keyset (sucursal_id, fecha_creacion DESC, id DESC).
--   5. Crea public.rutas_reparto y public.ubicaciones_repartidores (Realtime habilitado).
--   6. Actualiza rbac_select_orders, rbac_select_order_items,
--      rbac_select_order_item_modificadores y rbac_select_clientes acotando a
--      'repartidor' únicamente a sus entregas a domicilio asignadas.
-- ROLLBACK: supabase/rollbacks/rollback_f5_m1_repartidor_zonas_entrega_y_tracking.sql
-- ======================================================================================

BEGIN;

-- --------------------------------------------------------------------------------------
-- 1. HABILITAR ROL 'repartidor' EN PERFILES Y PIPELINE DE PERSONAL (AISLADO DE STAFF POS)
-- --------------------------------------------------------------------------------------

ALTER TABLE public.perfiles
  DROP CONSTRAINT IF EXISTS perfiles_rol_check;

ALTER TABLE public.perfiles
  ADD CONSTRAINT perfiles_rol_check
  CHECK (rol IN ('admin', 'gerente', 'cajero', 'mesero', 'cocinero', 'repartidor', 'pendiente', 'cliente'));

CREATE OR REPLACE FUNCTION privado.manejar_nuevo_usuario_auth()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_origen_alta text;
  v_rol_inicial text;
  v_nombre text;
  v_telefono text;
  v_perfil_rol text;
  v_perfil_activo boolean;
BEGIN
  v_nombre := COALESCE(
    NULLIF(pg_catalog.btrim(COALESCE(NEW.raw_user_meta_data ->> 'nombre_completo', '')), ''),
    NULLIF(pg_catalog.btrim(COALESCE(NEW.raw_user_meta_data ->> 'full_name', '')), ''),
    NULLIF(pg_catalog.btrim(COALESCE(NEW.raw_user_meta_data ->> 'name', '')), ''),
    ''
  );
  v_telefono := NULLIF(
    pg_catalog.btrim(COALESCE(NULLIF(NEW.phone, ''), NEW.raw_user_meta_data ->> 'telefono', '')),
    ''
  );

  IF TG_OP = 'INSERT' THEN
    v_origen_alta := COALESCE(NEW.raw_app_meta_data ->> 'origen_alta', '');

    IF v_origen_alta = 'panel_admin' THEN
      v_rol_inicial := NULLIF(pg_catalog.btrim(COALESCE(NEW.raw_app_meta_data ->> 'rol_inicial', '')), '');
      IF v_rol_inicial IS NULL OR v_rol_inicial NOT IN ('gerente', 'cajero', 'mesero', 'cocinero', 'repartidor') THEN
        RAISE EXCEPTION 'Rol inicial no permitido para alta administrativa: %', COALESCE(v_rol_inicial, '<NULL>')
          USING ERRCODE = '22023';
      END IF;

      INSERT INTO public.perfiles (
        usuario_id, tipo_cuenta, nombre_completo, email, telefono, rol, activo, debe_cambiar_clave
      )
      VALUES (
        NEW.id,
        'personal',
        v_nombre,
        NEW.email,
        v_telefono,
        v_rol_inicial,
        true,
        true
      )
      ON CONFLICT (usuario_id) DO NOTHING;
    ELSE
      -- Todo autorregistro público nace como cuenta de cliente; si ya trae correo confirmado
      -- (ej. bootstrap controlado/test) vincula su ficha, de lo contrario espera a verifyOtp.
      INSERT INTO public.perfiles (
        usuario_id, tipo_cuenta, nombre_completo, email, telefono, rol, activo, debe_cambiar_clave
      )
      VALUES (
        NEW.id,
        'cliente',
        v_nombre,
        NEW.email,
        v_telefono,
        'cliente',
        true,
        false
      )
      ON CONFLICT (usuario_id) DO NOTHING;

      IF NEW.email_confirmed_at IS NOT NULL THEN
        PERFORM privado.vincular_cliente_verificado(NEW.id, NEW.email, v_nombre, v_telefono);
      END IF;
    END IF;

  ELSIF TG_OP = 'UPDATE' THEN
    -- Transición desde alta administrativa cuando GoTrue actualiza app_metadata tras el INSERT inicial
    IF COALESCE(OLD.raw_app_meta_data ->> 'origen_alta', '') IS DISTINCT FROM 'panel_admin'
       AND COALESCE(NEW.raw_app_meta_data ->> 'origen_alta', '') = 'panel_admin' THEN
      v_rol_inicial := NULLIF(pg_catalog.btrim(COALESCE(NEW.raw_app_meta_data ->> 'rol_inicial', '')), '');
      IF v_rol_inicial IS NULL OR v_rol_inicial NOT IN ('gerente', 'cajero', 'mesero', 'cocinero', 'repartidor') THEN
        RAISE EXCEPTION 'Rol inicial no permitido para alta administrativa: %', COALESCE(v_rol_inicial, '<NULL>')
          USING ERRCODE = '22023';
      END IF;

      UPDATE public.perfiles
      SET email = NEW.email,
          nombre_completo = CASE WHEN v_nombre <> '' THEN v_nombre ELSE nombre_completo END,
          telefono = COALESCE(v_telefono, telefono),
          tipo_cuenta = 'personal',
          rol = v_rol_inicial,
          activo = true,
          debe_cambiar_clave = true
      WHERE usuario_id = NEW.id
        AND (
          (rol = 'pendiente' AND activo = false)
          OR (
            rol = 'cliente'
            AND NOT EXISTS (
              SELECT 1
              FROM public.order_requests r
              JOIN public.clientes c ON c.id = r.cliente_id
              WHERE c.usuario_id = NEW.id
            )
            AND NOT EXISTS (
              SELECT 1
              FROM public.orders o
              JOIN public.clientes c ON c.id = o.cliente_id
              WHERE c.usuario_id = NEW.id
            )
          )
        );

      IF FOUND THEN
        DELETE FROM public.clientes c
        WHERE c.usuario_id = NEW.id
          AND NOT EXISTS (SELECT 1 FROM public.order_requests r WHERE r.cliente_id = c.id)
          AND NOT EXISTS (SELECT 1 FROM public.orders o WHERE o.cliente_id = c.id);
      END IF;
    ELSE
      UPDATE public.perfiles
      SET email = NEW.email,
          nombre_completo = CASE WHEN v_nombre <> '' THEN v_nombre ELSE nombre_completo END,
          telefono = COALESCE(v_telefono, telefono)
      WHERE usuario_id = NEW.id
      RETURNING rol, activo INTO v_perfil_rol, v_perfil_activo;

      -- Solo vincular ficha de cliente cuando el perfil es cliente activo y su correo fue confirmado
      IF v_perfil_rol = 'cliente'
         AND COALESCE(v_perfil_activo, false) = true
         AND NEW.email_confirmed_at IS NOT NULL
         AND (
           OLD.email_confirmed_at IS NULL
           OR NEW.email IS DISTINCT FROM OLD.email
           OR NOT EXISTS (SELECT 1 FROM public.clientes c WHERE c.usuario_id = NEW.id)
         ) THEN
        PERFORM privado.vincular_cliente_verificado(NEW.id, NEW.email, v_nombre, v_telefono);
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION privado.manejar_nuevo_usuario_auth() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.admin_gestionar_personal_v1(
  p_actor_id uuid,
  p_target_id uuid,
  p_accion text,
  p_rol text DEFAULT NULL,
  p_activo boolean DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_actor public.perfiles%ROWTYPE;
  v_target public.perfiles%ROWTYPE;
  v_updated public.perfiles%ROWTYPE;
  v_next_rol text;
  v_next_activo boolean;
  v_touches_active_admin boolean;
  v_removes_admin_power boolean;
  v_other_admins integer;
  v_session_revoked boolean := NULL;
  v_datos_nuevos jsonb;
BEGIN
  IF p_actor_id IS NULL OR p_target_id IS NULL THEN
    RAISE EXCEPTION 'p_actor_id y p_target_id son obligatorios.'
      USING ERRCODE = '22023';
  END IF;

  -- Serializar en orden determinístico de usuario_id todas las filas implicadas + admins activos
  PERFORM 1
  FROM public.perfiles
  WHERE usuario_id IN (p_actor_id, p_target_id)
     OR (rol = 'admin' AND activo = true)
  ORDER BY usuario_id
  FOR UPDATE;

  SELECT * INTO v_actor
  FROM public.perfiles
  WHERE usuario_id = p_actor_id;

  IF NOT FOUND
     OR v_actor.activo IS NOT TRUE
     OR v_actor.tipo_cuenta IS DISTINCT FROM 'personal'
     OR v_actor.rol IS DISTINCT FROM 'admin' THEN
    RETURN jsonb_build_object(
      'status', 'error',
      'http_status', 403,
      'error_code', 'FORBIDDEN_ADMIN_ONLY',
      'error', 'Acceso denegado: solo el Administrador activo puede ejecutar esta operación.'
    );
  END IF;

  SELECT * INTO v_target
  FROM public.perfiles
  WHERE usuario_id = p_target_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'status', 'error',
      'http_status', 404,
      'error_code', 'PROFILE_NOT_FOUND',
      'error', 'No se encontró el perfil indicado.'
    );
  END IF;

  IF v_target.tipo_cuenta IS DISTINCT FROM 'personal' THEN
    RETURN jsonb_build_object(
      'status', 'error',
      'http_status', 400,
      'error_code', 'INVALID_ACCOUNT_TYPE',
      'error', 'Solo cuentas de personal pueden administrarse desde este módulo.'
    );
  END IF;

  IF p_accion = 'cambiar_rol' THEN
    IF p_rol IS NULL OR pg_catalog.btrim(p_rol) NOT IN ('gerente', 'cajero', 'mesero', 'cocinero', 'repartidor') THEN
      RETURN jsonb_build_object(
        'status', 'error',
        'http_status', 400,
        'error_code', 'INVALID_ROLE',
        'error', 'Rol no permitido. Roles asignables: gerente, cajero, mesero, cocinero, repartidor.'
      );
    END IF;
    IF v_target.usuario_id = p_actor_id THEN
      RETURN jsonb_build_object(
        'status', 'error',
        'http_status', 409,
        'error_code', 'SELF_ROLE_CHANGE_FORBIDDEN',
        'error', 'No puedes cambiar o degradar tu propio rol administrativo.'
      );
    END IF;
    v_next_rol := pg_catalog.btrim(p_rol);
    v_next_activo := v_target.activo;
  ELSIF p_accion = 'cambiar_estado' THEN
    IF p_activo IS NULL THEN
      RETURN jsonb_build_object(
        'status', 'error',
        'http_status', 400,
        'error_code', 'INVALID_STATUS',
        'error', 'El campo activo debe ser booleano.'
      );
    END IF;
    IF v_target.usuario_id = p_actor_id AND p_activo = false THEN
      RETURN jsonb_build_object(
        'status', 'error',
        'http_status', 409,
        'error_code', 'SELF_DEACTIVATION_FORBIDDEN',
        'error', 'No puedes desactivar tu propia cuenta administrativa.'
      );
    END IF;
    v_next_rol := v_target.rol;
    v_next_activo := p_activo;
  ELSE
    RETURN jsonb_build_object(
      'status', 'error',
      'http_status', 400,
      'error_code', 'INVALID_ACTION',
      'error', 'Acción inválida. Acciones permitidas: cambiar_rol, cambiar_estado.'
    );
  END IF;

  v_touches_active_admin := (v_target.rol = 'admin' AND v_target.activo = true);
  v_removes_admin_power := (v_next_rol IS DISTINCT FROM 'admin' OR v_next_activo = false);

  IF v_touches_active_admin AND v_removes_admin_power THEN
    SELECT pg_catalog.count(*)::integer INTO v_other_admins
    FROM public.perfiles
    WHERE rol = 'admin'
      AND activo = true
      AND usuario_id <> v_target.usuario_id;

    IF COALESCE(v_other_admins, 0) < 1 THEN
      RETURN jsonb_build_object(
        'status', 'error',
        'http_status', 409,
        'error_code', 'LAST_ADMIN_PROTECTED',
        'error', 'No se puede desactivar ni degradar al último administrador activo del sistema.'
      );
    END IF;
  END IF;

  UPDATE public.perfiles
  SET rol = v_next_rol,
      activo = v_next_activo
  WHERE usuario_id = v_target.usuario_id
  RETURNING * INTO v_updated;

  IF p_accion = 'cambiar_estado' AND v_next_activo = false THEN
    PERFORM public.revocar_sesiones_usuario_v1(v_target.usuario_id);
    v_session_revoked := true;
  END IF;

  v_datos_nuevos := jsonb_build_object(
    'rol', v_updated.rol,
    'activo', v_updated.activo,
    'tipo_cuenta', v_updated.tipo_cuenta,
    'accion_admin', p_accion
  );
  IF v_session_revoked IS NOT NULL THEN
    v_datos_nuevos := v_datos_nuevos || jsonb_build_object('session_revoked', v_session_revoked);
  END IF;

  INSERT INTO public.registros_auditoria (
    tabla, registro_id, accion, actor_usuario_id, datos_anteriores, datos_nuevos
  )
  VALUES (
    'perfiles',
    v_target.usuario_id::text,
    'UPDATE',
    p_actor_id,
    jsonb_build_object('rol', v_target.rol, 'activo', v_target.activo, 'tipo_cuenta', v_target.tipo_cuenta),
    v_datos_nuevos
  );

  RETURN jsonb_build_object(
    'status', 'updated',
    'usuario', jsonb_build_object(
      'usuario_id', v_updated.usuario_id,
      'nombre_completo', v_updated.nombre_completo,
      'email', v_updated.email,
      'telefono', v_updated.telefono,
      'rol', v_updated.rol,
      'tipo_cuenta', v_updated.tipo_cuenta,
      'activo', v_updated.activo,
      'debe_cambiar_clave', v_updated.debe_cambiar_clave,
      'created_at', v_updated.created_at
    )
  ) || CASE WHEN v_session_revoked IS NOT NULL THEN jsonb_build_object('session_revoked', v_session_revoked) ELSE '{}'::jsonb END;
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_gestionar_personal_v1(uuid, uuid, text, text, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_gestionar_personal_v1(uuid, uuid, text, text, boolean) TO service_role;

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
     OR v_perfil.rol NOT IN ('admin', 'gerente', 'cajero', 'mesero', 'cocinero', 'repartidor') THEN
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

-- --------------------------------------------------------------------------------------
-- 2. COORDENADAS DEL LOCAL EN public.configuracion_operativa (MONO-SUCURSAL)
-- --------------------------------------------------------------------------------------

ALTER TABLE public.configuracion_operativa
  ADD COLUMN IF NOT EXISTS latitud_local numeric(10,7) NULL
    CHECK (latitud_local IS NULL OR (latitud_local >= -90 AND latitud_local <= 90)),
  ADD COLUMN IF NOT EXISTS longitud_local numeric(10,7) NULL
    CHECK (longitud_local IS NULL OR (longitud_local >= -180 AND longitud_local <= 180)),
  ADD COLUMN IF NOT EXISTS coordenadas_actualizadas_en timestamptz NULL;

-- --------------------------------------------------------------------------------------
-- 3. ZONAS DE ENTREGA (public.zonas_entrega)
-- --------------------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.zonas_entrega (
  id bigserial PRIMARY KEY,
  sucursal_id bigint NOT NULL DEFAULT 1 CHECK (sucursal_id >= 1),
  nombre varchar(80) NOT NULL CHECK (pg_catalog.char_length(pg_catalog.btrim(nombre)) >= 2),
  radio_min_km numeric(6,2) NOT NULL DEFAULT 0 CHECK (radio_min_km >= 0),
  radio_max_km numeric(6,2) NOT NULL CHECK (radio_max_km > radio_min_km),
  costo_envio numeric(10,2) NOT NULL DEFAULT 0 CHECK (costo_envio >= 0),
  pedido_minimo numeric(10,2) NOT NULL DEFAULT 0 CHECK (pedido_minimo >= 0),
  envio_gratis_desde numeric(10,2) NULL CHECK (envio_gratis_desde IS NULL OR envio_gratis_desde > 0),
  tiempo_estimado_min smallint NOT NULL DEFAULT 30 CHECK (tiempo_estimado_min > 0 AND tiempo_estimado_min <= 240),
  poligono_geojson jsonb NULL,
  orden integer NOT NULL DEFAULT 0,
  activa boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_zonas_entrega_sucursal_nombre UNIQUE (sucursal_id, nombre)
);

CREATE INDEX IF NOT EXISTS idx_zonas_entrega_sucursal_activa_radio
  ON public.zonas_entrega (sucursal_id, activa, radio_min_km, radio_max_km, orden, id);

DROP TRIGGER IF EXISTS trg_updated_at_zonas_entrega ON public.zonas_entrega;
CREATE TRIGGER trg_updated_at_zonas_entrega
  BEFORE UPDATE ON public.zonas_entrega
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

INSERT INTO public.zonas_entrega (
  sucursal_id, nombre, radio_min_km, radio_max_km, costo_envio, pedido_minimo, envio_gratis_desde, tiempo_estimado_min, orden, activa
)
VALUES
  (1, 'Zona 1 (0 - 3 km)', 0, 3, 35.00, 150.00, 450.00, 25, 1, true),
  (1, 'Zona 2 (3 - 6 km)', 3, 6, 55.00, 220.00, 650.00, 35, 2, true),
  (1, 'Zona 3 (6 - 10 km)', 6, 10, 80.00, 300.00, NULL, 45, 3, true)
ON CONFLICT (sucursal_id, nombre) DO NOTHING;

REVOKE ALL ON TABLE public.zonas_entrega FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.zonas_entrega TO anon, authenticated;
GRANT ALL ON TABLE public.zonas_entrega TO service_role;

REVOKE ALL ON SEQUENCE public.zonas_entrega_id_seq FROM PUBLIC, anon, authenticated;
GRANT ALL ON SEQUENCE public.zonas_entrega_id_seq TO service_role;

ALTER TABLE public.zonas_entrega ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rbac_select_zonas_entrega ON public.zonas_entrega;
CREATE POLICY rbac_select_zonas_entrega
  ON public.zonas_entrega
  AS PERMISSIVE
  FOR SELECT
  TO anon, authenticated
  USING (
    activa = true
    OR (SELECT privado.tiene_rol(ARRAY['admin'::text, 'gerente'::text, 'cajero'::text, 'mesero'::text]))
  );

DROP POLICY IF EXISTS rbac_insert_zonas_entrega ON public.zonas_entrega;
CREATE POLICY rbac_insert_zonas_entrega
  ON public.zonas_entrega
  AS PERMISSIVE
  FOR INSERT
  TO authenticated
  WITH CHECK (false);

DROP POLICY IF EXISTS rbac_update_zonas_entrega ON public.zonas_entrega;
CREATE POLICY rbac_update_zonas_entrega
  ON public.zonas_entrega
  AS PERMISSIVE
  FOR UPDATE
  TO authenticated
  USING (false)
  WITH CHECK (false);

DROP POLICY IF EXISTS rbac_delete_zonas_entrega ON public.zonas_entrega;
CREATE POLICY rbac_delete_zonas_entrega
  ON public.zonas_entrega
  AS PERMISSIVE
  FOR DELETE
  TO authenticated
  USING (false);

-- --------------------------------------------------------------------------------------
-- 4. EVOLUCIÓN DE public.orders Y public.order_requests PARA DELIVERY Y PAGINACIÓN KEYSET
-- --------------------------------------------------------------------------------------

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS zona_entrega_id bigint NULL REFERENCES public.zonas_entrega(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS repartidor_id uuid NULL REFERENCES public.perfiles(usuario_id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS estado_entrega text NOT NULL DEFAULT 'no_aplica',
  ADD COLUMN IF NOT EXISTS hora_asignacion_reparto timestamptz NULL,
  ADD COLUMN IF NOT EXISTS hora_salida_reparto timestamptz NULL,
  ADD COLUMN IF NOT EXISTS hora_entrega_real timestamptz NULL,
  ADD COLUMN IF NOT EXISTS motivo_fallo_entrega text NULL,
  ADD COLUMN IF NOT EXISTS instrucciones_entrega text NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.orders'::regclass
      AND conname = 'chk_orders_estado_entrega'
  ) THEN
    ALTER TABLE public.orders
      ADD CONSTRAINT chk_orders_estado_entrega
      CHECK (estado_entrega IN ('no_aplica', 'pendiente_asignacion', 'asignado', 'en_camino', 'entregado', 'fallido'));
  END IF;
END $$;

-- Índices B-tree no parciales para FKs (Advisor 0001 = 0) y Keyset Pagination
CREATE INDEX IF NOT EXISTS idx_orders_zona_entrega_id
  ON public.orders (zona_entrega_id);

CREATE INDEX IF NOT EXISTS idx_orders_repartidor_id
  ON public.orders (repartidor_id);

CREATE INDEX IF NOT EXISTS idx_orders_repartidor_estado_entrega
  ON public.orders (repartidor_id, estado_entrega, fecha_creacion DESC);

CREATE INDEX IF NOT EXISTS idx_orders_sucursal_fecha_id_desc
  ON public.orders (sucursal_id, fecha_creacion DESC, id DESC);

ALTER TABLE public.order_requests
  ADD COLUMN IF NOT EXISTS zona_entrega_id bigint NULL REFERENCES public.zonas_entrega(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS costo_envio numeric(12,2) NOT NULL DEFAULT 0 CHECK (costo_envio >= 0);

CREATE INDEX IF NOT EXISTS idx_order_requests_zona_entrega_id
  ON public.order_requests (zona_entrega_id);

-- --------------------------------------------------------------------------------------
-- 5. RUTAS DE REPARTO Y TRACKING EN VIVO (public.rutas_reparto y ubicaciones_repartidores)
-- --------------------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.rutas_reparto (
  id bigserial PRIMARY KEY,
  sucursal_id bigint NOT NULL DEFAULT 1 CHECK (sucursal_id >= 1),
  order_id bigint NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  repartidor_id uuid NOT NULL REFERENCES public.perfiles(usuario_id) ON DELETE RESTRICT,
  asignado_por uuid NULL REFERENCES public.perfiles(usuario_id) ON DELETE SET NULL,
  zona_entrega_id bigint NULL REFERENCES public.zonas_entrega(id) ON DELETE SET NULL,
  estado text NOT NULL DEFAULT 'asignado'
    CHECK (estado IN ('asignado', 'en_camino', 'entregado', 'fallido', 'cancelado')),
  distancia_km numeric(8,3) NULL CHECK (distancia_km IS NULL OR distancia_km >= 0),
  observaciones text NULL,
  asignado_en timestamptz NOT NULL DEFAULT now(),
  salio_en timestamptz NULL,
  entregado_en timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_rutas_reparto_order_id
  ON public.rutas_reparto (order_id);

CREATE INDEX IF NOT EXISTS idx_rutas_reparto_repartidor_estado
  ON public.rutas_reparto (repartidor_id, estado, asignado_en DESC);

CREATE INDEX IF NOT EXISTS idx_rutas_reparto_asignado_por
  ON public.rutas_reparto (asignado_por);

CREATE INDEX IF NOT EXISTS idx_rutas_reparto_zona_entrega_id
  ON public.rutas_reparto (zona_entrega_id);

DROP TRIGGER IF EXISTS trg_updated_at_rutas_reparto ON public.rutas_reparto;
CREATE TRIGGER trg_updated_at_rutas_reparto
  BEFORE UPDATE ON public.rutas_reparto
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

REVOKE ALL ON TABLE public.rutas_reparto FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.rutas_reparto TO authenticated;
GRANT ALL ON TABLE public.rutas_reparto TO service_role;

REVOKE ALL ON SEQUENCE public.rutas_reparto_id_seq FROM PUBLIC, anon, authenticated;
GRANT ALL ON SEQUENCE public.rutas_reparto_id_seq TO service_role;

ALTER TABLE public.rutas_reparto ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rbac_select_rutas_reparto ON public.rutas_reparto;
CREATE POLICY rbac_select_rutas_reparto
  ON public.rutas_reparto
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING (
    (SELECT privado.tiene_rol(ARRAY['admin'::text, 'gerente'::text, 'cajero'::text, 'mesero'::text]))
    OR (
      (SELECT privado.tiene_rol(ARRAY['repartidor'::text]))
      AND repartidor_id = (SELECT auth.uid())
    )
    OR EXISTS (
      SELECT 1
      FROM public.orders o
      WHERE o.id = rutas_reparto.order_id
        AND o.cliente_id IS NOT NULL
        AND o.cliente_id = (SELECT privado.cliente_id_actual())
    )
  );

DROP POLICY IF EXISTS rbac_insert_rutas_reparto ON public.rutas_reparto;
CREATE POLICY rbac_insert_rutas_reparto
  ON public.rutas_reparto
  AS PERMISSIVE
  FOR INSERT
  TO authenticated
  WITH CHECK (false);

DROP POLICY IF EXISTS rbac_update_rutas_reparto ON public.rutas_reparto;
CREATE POLICY rbac_update_rutas_reparto
  ON public.rutas_reparto
  AS PERMISSIVE
  FOR UPDATE
  TO authenticated
  USING (false)
  WITH CHECK (false);

DROP POLICY IF EXISTS rbac_delete_rutas_reparto ON public.rutas_reparto;
CREATE POLICY rbac_delete_rutas_reparto
  ON public.rutas_reparto
  AS PERMISSIVE
  FOR DELETE
  TO authenticated
  USING (false);

CREATE TABLE IF NOT EXISTS public.ubicaciones_repartidores (
  id bigserial PRIMARY KEY,
  sucursal_id bigint NOT NULL DEFAULT 1 CHECK (sucursal_id >= 1),
  repartidor_id uuid NOT NULL REFERENCES public.perfiles(usuario_id) ON DELETE CASCADE,
  order_id bigint NULL REFERENCES public.orders(id) ON DELETE SET NULL,
  latitud numeric(10,7) NOT NULL CHECK (latitud >= -90 AND latitud <= 90),
  longitud numeric(10,7) NOT NULL CHECK (longitud >= -180 AND longitud <= 180),
  precision_metros numeric(8,2) NULL CHECK (precision_metros IS NULL OR precision_metros >= 0),
  velocidad_kmh numeric(6,2) NULL CHECK (velocidad_kmh IS NULL OR velocidad_kmh >= 0),
  registrado_en timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ubicaciones_repartidores_rep_fecha
  ON public.ubicaciones_repartidores (repartidor_id, registrado_en DESC);

CREATE INDEX IF NOT EXISTS idx_ubicaciones_repartidores_order_id
  ON public.ubicaciones_repartidores (order_id);

REVOKE ALL ON TABLE public.ubicaciones_repartidores FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.ubicaciones_repartidores TO authenticated;
GRANT ALL ON TABLE public.ubicaciones_repartidores TO service_role;

REVOKE ALL ON SEQUENCE public.ubicaciones_repartidores_id_seq FROM PUBLIC, anon, authenticated;
GRANT ALL ON SEQUENCE public.ubicaciones_repartidores_id_seq TO service_role;

ALTER TABLE public.ubicaciones_repartidores ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rbac_select_ubicaciones_repartidores ON public.ubicaciones_repartidores;
CREATE POLICY rbac_select_ubicaciones_repartidores
  ON public.ubicaciones_repartidores
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING (
    (SELECT privado.tiene_rol(ARRAY['admin'::text, 'gerente'::text, 'cajero'::text, 'mesero'::text]))
    OR (
      (SELECT privado.tiene_rol(ARRAY['repartidor'::text]))
      AND repartidor_id = (SELECT auth.uid())
    )
    OR (
      order_id IS NOT NULL
      AND EXISTS (
        SELECT 1
        FROM public.orders o
        WHERE o.id = ubicaciones_repartidores.order_id
          AND o.cliente_id IS NOT NULL
          AND o.cliente_id = (SELECT privado.cliente_id_actual())
          AND o.estado_entrega IN ('asignado', 'en_camino')
      )
    )
  );

DROP POLICY IF EXISTS rbac_insert_ubicaciones_repartidores ON public.ubicaciones_repartidores;
CREATE POLICY rbac_insert_ubicaciones_repartidores
  ON public.ubicaciones_repartidores
  AS PERMISSIVE
  FOR INSERT
  TO authenticated
  WITH CHECK (false);

DROP POLICY IF EXISTS rbac_update_ubicaciones_repartidores ON public.ubicaciones_repartidores;
CREATE POLICY rbac_update_ubicaciones_repartidores
  ON public.ubicaciones_repartidores
  AS PERMISSIVE
  FOR UPDATE
  TO authenticated
  USING (false)
  WITH CHECK (false);

DROP POLICY IF EXISTS rbac_delete_ubicaciones_repartidores ON public.ubicaciones_repartidores;
CREATE POLICY rbac_delete_ubicaciones_repartidores
  ON public.ubicaciones_repartidores
  AS PERMISSIVE
  FOR DELETE
  TO authenticated
  USING (false);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'rutas_reparto'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.rutas_reparto;
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'ubicaciones_repartidores'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.ubicaciones_repartidores;
    END IF;
  END IF;
END $$;

-- --------------------------------------------------------------------------------------
-- 6. AISLAMIENTO RLS ACOTADO PARA 'repartidor' EN ORDERS, ITEMS, MODIFICADORES Y CLIENTES
-- --------------------------------------------------------------------------------------

DROP POLICY IF EXISTS rbac_select_orders ON public.orders;
CREATE POLICY rbac_select_orders
  ON public.orders
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING (
    (SELECT privado.tiene_rol(ARRAY['admin'::text, 'gerente'::text, 'cajero'::text, 'mesero'::text]))
    OR (
      (SELECT privado.tiene_rol(ARRAY['repartidor'::text]))
      AND tipo_servicio_id = 3
      AND repartidor_id = (SELECT auth.uid())
    )
    OR (
      cliente_id IS NOT NULL
      AND cliente_id = (SELECT privado.cliente_id_actual())
    )
  );

DROP POLICY IF EXISTS rbac_select_order_items ON public.order_items;
CREATE POLICY rbac_select_order_items
  ON public.order_items
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING (
    (SELECT privado.tiene_rol(ARRAY['admin'::text, 'gerente'::text, 'cajero'::text, 'mesero'::text]))
    OR EXISTS (
      SELECT 1
      FROM public.orders o
      WHERE o.id = order_items.order_id
        AND (
          (
            (SELECT privado.tiene_rol(ARRAY['repartidor'::text]))
            AND o.tipo_servicio_id = 3
            AND o.repartidor_id = (SELECT auth.uid())
          )
          OR (
            o.cliente_id IS NOT NULL
            AND o.cliente_id = (SELECT privado.cliente_id_actual())
          )
        )
    )
  );

DROP POLICY IF EXISTS rbac_select_order_item_modificadores ON public.order_item_modificadores;
CREATE POLICY rbac_select_order_item_modificadores
  ON public.order_item_modificadores
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING (
    (SELECT privado.tiene_rol(ARRAY['admin'::text, 'gerente'::text, 'cajero'::text, 'mesero'::text]))
    OR EXISTS (
      SELECT 1
      FROM public.order_items oi
      JOIN public.orders o ON o.id = oi.order_id
      WHERE oi.id = order_item_modificadores.order_item_id
        AND (
          (
            (SELECT privado.tiene_rol(ARRAY['repartidor'::text]))
            AND o.tipo_servicio_id = 3
            AND o.repartidor_id = (SELECT auth.uid())
          )
          OR (
            o.cliente_id IS NOT NULL
            AND o.cliente_id = (SELECT privado.cliente_id_actual())
          )
        )
    )
  );

DROP POLICY IF EXISTS rbac_select_clientes ON public.clientes;
CREATE POLICY rbac_select_clientes
  ON public.clientes
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING (
    (SELECT privado.tiene_rol(ARRAY['admin'::text, 'gerente'::text, 'cajero'::text, 'mesero'::text]))
    OR id = (SELECT privado.cliente_id_actual())
    OR (
      (SELECT privado.tiene_rol(ARRAY['repartidor'::text]))
      AND EXISTS (
        SELECT 1
        FROM public.orders o
        WHERE o.cliente_id = clientes.id
          AND o.tipo_servicio_id = 3
          AND o.repartidor_id = (SELECT auth.uid())
          AND o.estado_entrega IN ('asignado', 'en_camino')
      )
    )
  );

COMMIT;
