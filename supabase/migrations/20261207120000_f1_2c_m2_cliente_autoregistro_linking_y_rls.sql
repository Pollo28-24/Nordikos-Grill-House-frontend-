-- ======================================================================================
-- MIGRACIÓN: F1-2C-M2 — Cliente Autoregistrable, Linking Verificado, Perfil Propio,
--                        Hardening Anti-Takeover y RLS Propio en Pedidos/Órdenes
-- DESCRIPCIÓN:
--   1. Amplía public.perfiles (CHECK perfiles_rol_check) para admitir rol = 'cliente'.
--   2. Extiende public.clientes con usuario_id, referencias_habituales, fecha_nacimiento,
--      puntos_disponibles y telefono_normalizado (columna generada STORED), además de
--      índices únicos parciales (usuario_id, lower(email), telefono por scope cuenta vs
--      invitado) e índices de consulta por cliente en order_requests y orders.
--   3. Crea privado.cliente_id_actual() y privado.vincular_cliente_verificado(...) para
--      vincular clientes históricos únicamente cuando email_confirmed_at IS NOT NULL y por
--      coincidencia de correo verificado (cero account takeover por teléfono).
--   4. Actualiza privado.manejar_nuevo_usuario_auth() + trigger al_crear_usuario_auth en
--      auth.users (incluyendo UPDATE OF email_confirmed_at) para registrar altas públicas
--      como rol = 'cliente' activo sin romper el onboarding administrativo ('panel_admin').
--   5. Endurece public.create_public_order_request_v1:
--      - Si el llamador es un cliente autenticado (rol = 'cliente'), asocia la solicitud
--        directamente a su cliente_id propio sin reciclar coordenadas ni tocar cuentas ajenas.
--      - Si el llamador es anónimo/no-cliente, opera exclusivamente sobre filas aisladas
--        con usuario_id IS NULL (impide modificar o contaminar cuentas registradas).
--   6. Crea public.actualizar_mi_perfil_cliente_v1 para edición segura de perfil cliente
--      (sincroniza perfiles + clientes sin exponer puntos_disponibles ni usuario_id a
--      mutaciones PostgREST directas).
--   7. Amplía las políticas SELECT (1 permisiva por tabla/comando con InitPlan) sobre
--      clientes, order_requests*, orders, order_items y order_item_modificadores para
--      permitir al cliente autenticado consultar y seguir únicamente su propio historial.
-- ======================================================================================

BEGIN;

-- --------------------------------------------------------------------------------------
-- 1. Ampliar perfiles_rol_check para incluir rol = 'cliente'
-- --------------------------------------------------------------------------------------
ALTER TABLE public.perfiles
  DROP CONSTRAINT IF EXISTS perfiles_rol_check;

ALTER TABLE public.perfiles
  ADD CONSTRAINT perfiles_rol_check
  CHECK (
    rol = ANY (
      ARRAY['admin', 'gerente', 'cajero', 'mesero', 'cocinero', 'pendiente', 'cliente']::text[]
    )
  );

-- --------------------------------------------------------------------------------------
-- 2. Extensión aditiva de public.clientes e índices de identidad / consulta
-- --------------------------------------------------------------------------------------
ALTER TABLE public.clientes
  ADD COLUMN IF NOT EXISTS usuario_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS referencias_habituales text,
  ADD COLUMN IF NOT EXISTS fecha_nacimiento date,
  ADD COLUMN IF NOT EXISTS puntos_disponibles integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS telefono_normalizado text GENERATED ALWAYS AS (
    NULLIF(pg_catalog.regexp_replace(COALESCE(telefono, ''), '[^0-9]', '', 'g'), '')
  ) STORED;

ALTER TABLE public.clientes
  DROP CONSTRAINT IF EXISTS chk_clientes_puntos_no_negativos;

ALTER TABLE public.clientes
  ADD CONSTRAINT chk_clientes_puntos_no_negativos
  CHECK (puntos_disponibles >= 0);

CREATE UNIQUE INDEX IF NOT EXISTS uq_clientes_usuario_id
  ON public.clientes (usuario_id)
  WHERE usuario_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_clientes_email_lower
  ON public.clientes (pg_catalog.lower(pg_catalog.btrim(email)))
  WHERE NULLIF(pg_catalog.btrim(email), '') IS NOT NULL;

-- Separar unicidad de teléfono entre cuentas registradas y fichas invitadas sin cuenta:
-- evita duplicados dentro de cada universo y previene bloqueo 23505 o takeover cuando un
-- usuario nuevo confirma su email utilizando un teléfono usado previamente sin cuenta.
CREATE UNIQUE INDEX IF NOT EXISTS uq_clientes_telefono_cuenta
  ON public.clientes (telefono_normalizado)
  WHERE telefono_normalizado IS NOT NULL AND usuario_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_clientes_telefono_invitado
  ON public.clientes (telefono_normalizado)
  WHERE telefono_normalizado IS NOT NULL AND usuario_id IS NULL;

CREATE INDEX IF NOT EXISTS idx_order_requests_cliente_created
  ON public.order_requests (cliente_id, created_at DESC)
  WHERE cliente_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_orders_cliente_fecha
  ON public.orders (cliente_id, fecha_creacion DESC)
  WHERE cliente_id IS NOT NULL;

-- --------------------------------------------------------------------------------------
-- 3. Funciones privadas de identidad y vinculación verificada de cliente
-- --------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION privado.cliente_id_actual()
RETURNS bigint
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT c.id
  FROM public.clientes c
  JOIN public.perfiles p ON p.usuario_id = c.usuario_id
  WHERE c.usuario_id = (SELECT auth.uid())
    AND p.activo = true
    AND p.rol = 'cliente'
  LIMIT 1;
$function$;

REVOKE ALL ON FUNCTION privado.cliente_id_actual() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION privado.cliente_id_actual() TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION privado.vincular_cliente_verificado(
  p_usuario_id uuid,
  p_email text,
  p_nombre text DEFAULT NULL,
  p_telefono text DEFAULT NULL
)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_email_norm text;
  v_nombre text;
  v_telefono text;
  v_telefono_digits text;
  v_cliente_id bigint;
  v_existing_phone_digits text;
  v_phone_safe text;
BEGIN
  IF p_usuario_id IS NULL THEN
    RETURN NULL;
  END IF;

  v_email_norm := NULLIF(pg_catalog.lower(pg_catalog.btrim(COALESCE(p_email, ''))), '');
  v_nombre := NULLIF(pg_catalog.btrim(COALESCE(p_nombre, '')), '');
  v_telefono := NULLIF(pg_catalog.btrim(COALESCE(p_telefono, '')), '');

  IF v_telefono IS NOT NULL THEN
    v_telefono_digits := NULLIF(pg_catalog.regexp_replace(v_telefono, '[^0-9]', '', 'g'), '');
    IF v_telefono_digits IS NULL
       OR pg_catalog.char_length(v_telefono_digits) < 7
       OR pg_catalog.char_length(v_telefono_digits) > 15 THEN
      v_telefono := NULL;
      v_telefono_digits := NULL;
    END IF;
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext('clientes_uid:' || p_usuario_id::text)
  );
  IF v_email_norm IS NOT NULL THEN
    PERFORM pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtext('clientes_email:' || v_email_norm)
    );
  END IF;

  -- A) Si el usuario ya tiene fila vinculada, sincronizar solo email (si está libre) y datos vacíos
  SELECT c.id, c.telefono_normalizado
  INTO v_cliente_id, v_existing_phone_digits
  FROM public.clientes c
  WHERE c.usuario_id = p_usuario_id
  LIMIT 1
  FOR UPDATE;

  IF v_cliente_id IS NOT NULL THEN
    IF v_email_norm IS NOT NULL AND NOT EXISTS (
      SELECT 1
      FROM public.clientes c2
      WHERE pg_catalog.lower(pg_catalog.btrim(c2.email)) = v_email_norm
        AND c2.id <> v_cliente_id
    ) THEN
      UPDATE public.clientes
      SET email = v_email_norm
      WHERE id = v_cliente_id
        AND pg_catalog.lower(pg_catalog.btrim(COALESCE(email, ''))) IS DISTINCT FROM v_email_norm;
    END IF;

    RETURN v_cliente_id;
  END IF;

  -- Validar si v_telefono ya pertenece a otra cuenta verificada (anti-colisión / anti-takeover)
  v_phone_safe := v_telefono;
  IF v_telefono_digits IS NOT NULL AND EXISTS (
    SELECT 1
    FROM public.clientes c_acc
    WHERE c_acc.telefono_normalizado = v_telefono_digits
      AND c_acc.usuario_id IS NOT NULL
      AND c_acc.usuario_id <> p_usuario_id
  ) THEN
    v_phone_safe := NULL;
  END IF;

  -- B) Vincular fila histórica huérfana ÚNICAMENTE por email exacto (el caller ya garantizó email_confirmed_at IS NOT NULL)
  IF v_email_norm IS NOT NULL THEN
    SELECT c.id, c.telefono_normalizado
    INTO v_cliente_id, v_existing_phone_digits
    FROM public.clientes c
    WHERE pg_catalog.lower(pg_catalog.btrim(c.email)) = v_email_norm
      AND c.usuario_id IS NULL
    ORDER BY c.id ASC
    LIMIT 1
    FOR UPDATE;

    IF v_cliente_id IS NOT NULL THEN
      -- Si la fila huérfana traía un teléfono ya tomado por otra cuenta verificada, preservar unicidad sin romper la vinculación
      IF v_existing_phone_digits IS NOT NULL AND EXISTS (
        SELECT 1
        FROM public.clientes c_acc
        WHERE c_acc.telefono_normalizado = v_existing_phone_digits
          AND c_acc.usuario_id IS NOT NULL
          AND c_acc.usuario_id <> p_usuario_id
      ) THEN
        UPDATE public.clientes
        SET usuario_id = p_usuario_id,
            email = v_email_norm,
            nombre = COALESCE(NULLIF(pg_catalog.btrim(nombre), ''), v_nombre, 'Cliente'),
            telefono = v_phone_safe
        WHERE id = v_cliente_id;
      ELSE
        UPDATE public.clientes
        SET usuario_id = p_usuario_id,
            email = v_email_norm,
            nombre = COALESCE(NULLIF(pg_catalog.btrim(nombre), ''), v_nombre, 'Cliente'),
            telefono = COALESCE(NULLIF(pg_catalog.btrim(telefono), ''), v_phone_safe)
        WHERE id = v_cliente_id;
      END IF;

      RETURN v_cliente_id;
    END IF;
  END IF;

  -- C) Sin coincidencia previa por correo verificado: crear nueva ficha propia
  IF v_email_norm IS NOT NULL AND EXISTS (
    SELECT 1
    FROM public.clientes c_em
    WHERE pg_catalog.lower(pg_catalog.btrim(c_em.email)) = v_email_norm
  ) THEN
    v_email_norm := NULL;
  END IF;

  INSERT INTO public.clientes (usuario_id, nombre, telefono, email)
  VALUES (
    p_usuario_id,
    COALESCE(v_nombre, 'Cliente'),
    v_phone_safe,
    v_email_norm
  )
  RETURNING id INTO v_cliente_id;

  RETURN v_cliente_id;
END;
$function$;

REVOKE ALL ON FUNCTION privado.vincular_cliente_verificado(uuid, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION privado.vincular_cliente_verificado(uuid, text, text, text) TO service_role;

-- --------------------------------------------------------------------------------------
-- 4. Trigger de auth.users: alta pública de clientes + vinculación post-confirmación OTP
-- --------------------------------------------------------------------------------------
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
      IF v_rol_inicial IS NULL OR v_rol_inicial NOT IN ('gerente', 'cajero', 'mesero') THEN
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
      IF v_rol_inicial IS NULL OR v_rol_inicial NOT IN ('gerente', 'cajero', 'mesero') THEN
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

DROP TRIGGER IF EXISTS al_crear_usuario_auth ON auth.users;
CREATE TRIGGER al_crear_usuario_auth
  AFTER INSERT OR UPDATE OF email, email_confirmed_at, raw_user_meta_data, raw_app_meta_data ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION privado.manejar_nuevo_usuario_auth();

-- --------------------------------------------------------------------------------------
-- 5. Hardening anti-takeover de create_public_order_request_v1
-- --------------------------------------------------------------------------------------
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

  v_auth_cliente_id bigint := NULL;
  v_nombre text;
  v_telefono text;
  v_telefono_digits text;
  v_email text;
  v_cliente_dir text;
  v_cliente_id bigint := NULL;
  v_safe_email text;
  v_safe_phone text;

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

  -- Resolución segura de cliente:
  -- A) Si existe sesión activa de cliente autenticado, vincular directamente a su propia ficha
  --    (nunca guarda GPS en clientes; solo completa dirección/referencias/teléfono si no choca).
  v_auth_cliente_id := (SELECT privado.cliente_id_actual());

  IF v_auth_cliente_id IS NOT NULL THEN
    v_cliente_id := v_auth_cliente_id;

    v_safe_phone := NULL;
    IF v_telefono_digits IS NOT NULL AND NOT EXISTS (
      SELECT 1
      FROM public.clientes c_acc
      WHERE c_acc.telefono_normalizado = v_telefono_digits
        AND c_acc.usuario_id IS NOT NULL
        AND c_acc.id <> v_cliente_id
    ) THEN
      v_safe_phone := v_telefono;
    END IF;

    UPDATE public.clientes
    SET nombre = CASE
          WHEN NULLIF(pg_catalog.btrim(COALESCE(nombre, '')), '') IS NULL
               OR pg_catalog.btrim(nombre) = 'Cliente' THEN COALESCE(v_nombre, nombre)
          ELSE nombre
        END,
        telefono = COALESCE(NULLIF(pg_catalog.btrim(COALESCE(telefono, '')), ''), v_safe_phone),
        direccion = COALESCE(NULLIF(pg_catalog.btrim(COALESCE(direccion, '')), ''), v_cliente_dir, v_direccion_entrega),
        referencias_habituales = COALESCE(NULLIF(pg_catalog.btrim(COALESCE(referencias_habituales, '')), ''), v_referencias)
    WHERE id = v_cliente_id;

  -- B) Invitado / no-cliente: únicamente puede operar sobre filas huérfanas (usuario_id IS NULL)
  ELSIF v_telefono IS NOT NULL THEN
    PERFORM pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtext('clientes_invitado_phone:' || v_telefono_digits)
    );

    SELECT c.id INTO v_cliente_id
    FROM public.clientes c
    WHERE c.telefono_normalizado = v_telefono_digits
      AND c.usuario_id IS NULL
    ORDER BY c.id ASC
    LIMIT 1
    FOR UPDATE;

    v_safe_email := NULL;
    IF v_email IS NOT NULL AND NOT EXISTS (
      SELECT 1
      FROM public.clientes c2
      WHERE pg_catalog.lower(pg_catalog.btrim(c2.email)) = pg_catalog.lower(v_email)
        AND (v_cliente_id IS NULL OR c2.id <> v_cliente_id)
    ) THEN
      v_safe_email := v_email;
    END IF;

    IF v_cliente_id IS NOT NULL THEN
      UPDATE public.clientes
      SET nombre = COALESCE(v_nombre, nombre),
          email = COALESCE(v_safe_email, email),
          direccion = COALESCE(v_cliente_dir, v_direccion_entrega, direccion),
          referencias_habituales = COALESCE(v_referencias, referencias_habituales)
      WHERE id = v_cliente_id;
    ELSE
      INSERT INTO public.clientes (nombre, telefono, email, direccion, referencias_habituales)
      VALUES (
        COALESCE(v_nombre, 'Cliente'),
        v_telefono,
        v_safe_email,
        COALESCE(v_cliente_dir, v_direccion_entrega),
        v_referencias
      )
      RETURNING id INTO v_cliente_id;
    END IF;
  END IF;

  v_final_nota := COALESCE(v_nota_general, '');
  IF v_nombre IS NOT NULL AND v_telefono IS NULL AND v_auth_cliente_id IS NULL THEN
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

REVOKE ALL ON FUNCTION public.create_public_order_request_v1(jsonb, bigint, text, text, text, text, bigint, jsonb, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_public_order_request_v1(jsonb, bigint, text, text, text, text, bigint, jsonb, jsonb) TO anon, authenticated, service_role;

-- --------------------------------------------------------------------------------------
-- 6. RPC actualizar_mi_perfil_cliente_v1 para edición segura de perfil propio
-- --------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.actualizar_mi_perfil_cliente_v1(
  p_nombre text,
  p_telefono text DEFAULT NULL,
  p_direccion text DEFAULT NULL,
  p_referencias_habituales text DEFAULT NULL,
  p_fecha_nacimiento date DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_uid uuid;
  v_email text;
  v_email_confirmed timestamptz;
  v_rol text;
  v_activo boolean;
  v_nombre text;
  v_telefono text;
  v_telefono_digits text;
  v_direccion text;
  v_referencias text;
  v_cliente_id bigint;
  v_cliente_row public.clientes%ROWTYPE;
BEGIN
  v_uid := (SELECT auth.uid());
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Autenticación requerida para actualizar el perfil de cliente.'
      USING ERRCODE = '42501';
  END IF;

  SELECT p.rol, p.activo
  INTO v_rol, v_activo
  FROM public.perfiles p
  WHERE p.usuario_id = v_uid;

  IF v_rol IS DISTINCT FROM 'cliente' OR COALESCE(v_activo, false) = false THEN
    RAISE EXCEPTION 'Solo cuentas de cliente activas pueden usar esta función.'
      USING ERRCODE = '42501';
  END IF;

  v_nombre := NULLIF(pg_catalog.btrim(COALESCE(p_nombre, '')), '');
  IF v_nombre IS NULL OR pg_catalog.char_length(v_nombre) < 2 OR pg_catalog.char_length(v_nombre) > 120 THEN
    RETURN jsonb_build_object(
      'status', 'error',
      'error_code', 'INVALID_NAME',
      'message', 'El nombre completo debe tener entre 2 y 120 caracteres.'
    );
  END IF;

  v_telefono := NULLIF(pg_catalog.btrim(COALESCE(p_telefono, '')), '');
  v_telefono_digits := NULL;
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

  v_direccion := NULLIF(pg_catalog.btrim(COALESCE(p_direccion, '')), '');
  v_referencias := NULLIF(pg_catalog.btrim(COALESCE(p_referencias_habituales, '')), '');

  IF (v_direccion IS NOT NULL AND pg_catalog.char_length(v_direccion) > 300)
     OR (v_referencias IS NOT NULL AND pg_catalog.char_length(v_referencias) > 300) THEN
    RETURN jsonb_build_object(
      'status', 'error',
      'error_code', 'INVALID_INPUT_LENGTH',
      'message', 'La dirección y las referencias no pueden exceder 300 caracteres.'
    );
  END IF;

  IF p_fecha_nacimiento IS NOT NULL
     AND (p_fecha_nacimiento < DATE '1900-01-01' OR p_fecha_nacimiento > CURRENT_DATE) THEN
    RETURN jsonb_build_object(
      'status', 'error',
      'error_code', 'INVALID_BIRTH_DATE',
      'message', 'La fecha de nacimiento indicada no es válida.'
    );
  END IF;

  IF v_telefono_digits IS NOT NULL AND EXISTS (
    SELECT 1
    FROM public.clientes c
    WHERE c.telefono_normalizado = v_telefono_digits
      AND c.usuario_id IS NOT NULL
      AND c.usuario_id <> v_uid
  ) THEN
    RETURN jsonb_build_object(
      'status', 'error',
      'error_code', 'PHONE_ALREADY_REGISTERED',
      'message', 'Este número telefónico ya se encuentra asociado a otra cuenta.'
    );
  END IF;

  SELECT u.email, u.email_confirmed_at
  INTO v_email, v_email_confirmed
  FROM auth.users u
  WHERE u.id = v_uid;

  SELECT c.id INTO v_cliente_id
  FROM public.clientes c
  WHERE c.usuario_id = v_uid
  LIMIT 1
  FOR UPDATE;

  IF v_cliente_id IS NULL THEN
    IF v_email_confirmed IS NULL THEN
      RETURN jsonb_build_object(
        'status', 'error',
        'error_code', 'EMAIL_NOT_VERIFIED',
        'message', 'Debes verificar tu correo electrónico antes de actualizar tu perfil.'
      );
    END IF;
    v_cliente_id := privado.vincular_cliente_verificado(v_uid, v_email, v_nombre, v_telefono);
  END IF;

  UPDATE public.clientes
  SET nombre = v_nombre,
      telefono = v_telefono,
      direccion = v_direccion,
      referencias_habituales = v_referencias,
      fecha_nacimiento = p_fecha_nacimiento
  WHERE id = v_cliente_id
  RETURNING * INTO v_cliente_row;

  UPDATE public.perfiles
  SET nombre_completo = v_nombre,
      telefono = v_telefono
  WHERE usuario_id = v_uid;

  RETURN jsonb_build_object(
    'status', 'success',
    'cliente', jsonb_build_object(
      'id', v_cliente_row.id,
      'usuario_id', v_cliente_row.usuario_id,
      'nombre', v_cliente_row.nombre,
      'telefono', v_cliente_row.telefono,
      'email', v_cliente_row.email,
      'direccion', v_cliente_row.direccion,
      'referencias_habituales', v_cliente_row.referencias_habituales,
      'fecha_nacimiento', v_cliente_row.fecha_nacimiento,
      'puntos_disponibles', v_cliente_row.puntos_disponibles,
      'created_at', v_cliente_row.created_at,
      'updated_at', v_cliente_row.updated_at
    )
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.actualizar_mi_perfil_cliente_v1(text, text, text, text, date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.actualizar_mi_perfil_cliente_v1(text, text, text, text, date) TO authenticated, service_role;

-- --------------------------------------------------------------------------------------
-- 7. Ampliación de RLS SELECT (1 política permisiva por tabla/cmd con InitPlan)
-- --------------------------------------------------------------------------------------
DROP POLICY IF EXISTS rbac_select_clientes ON public.clientes;
CREATE POLICY rbac_select_clientes
  ON public.clientes
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING (
    (SELECT privado.tiene_rol(ARRAY['admin'::text, 'gerente'::text, 'cajero'::text, 'mesero'::text]))
    OR id = (SELECT privado.cliente_id_actual())
  );

DROP POLICY IF EXISTS rbac_select_order_requests ON public.order_requests;
CREATE POLICY rbac_select_order_requests
  ON public.order_requests
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING (
    (SELECT privado.tiene_rol(ARRAY['admin'::text, 'gerente'::text, 'cajero'::text, 'mesero'::text]))
    OR (
      cliente_id IS NOT NULL
      AND cliente_id = (SELECT privado.cliente_id_actual())
    )
  );

DROP POLICY IF EXISTS rbac_select_order_request_items ON public.order_request_items;
CREATE POLICY rbac_select_order_request_items
  ON public.order_request_items
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING (
    (SELECT privado.tiene_rol(ARRAY['admin'::text, 'gerente'::text, 'cajero'::text, 'mesero'::text]))
    OR EXISTS (
      SELECT 1
      FROM public.order_requests r
      WHERE r.id = order_request_items.request_id
        AND r.cliente_id IS NOT NULL
        AND r.cliente_id = (SELECT privado.cliente_id_actual())
    )
  );

DROP POLICY IF EXISTS rbac_select_order_request_item_modificadores ON public.order_request_item_modificadores;
CREATE POLICY rbac_select_order_request_item_modificadores
  ON public.order_request_item_modificadores
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING (
    (SELECT privado.tiene_rol(ARRAY['admin'::text, 'gerente'::text, 'cajero'::text, 'mesero'::text]))
    OR EXISTS (
      SELECT 1
      FROM public.order_request_items ri
      JOIN public.order_requests r ON r.id = ri.request_id
      WHERE ri.id = order_request_item_modificadores.request_item_id
        AND r.cliente_id IS NOT NULL
        AND r.cliente_id = (SELECT privado.cliente_id_actual())
    )
  );

DROP POLICY IF EXISTS rbac_select_orders ON public.orders;
CREATE POLICY rbac_select_orders
  ON public.orders
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING (
    (SELECT privado.tiene_rol(ARRAY['admin'::text, 'gerente'::text, 'cajero'::text, 'mesero'::text]))
    OR (
      (SELECT privado.tiene_rol(ARRAY['cocinero'::text]))
      AND (estado_pedido)::text = ANY (ARRAY['pendiente'::character varying, 'confirmado'::character varying]::text[])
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
    OR (
      (SELECT privado.tiene_rol(ARRAY['cocinero'::text]))
      AND EXISTS (
        SELECT 1
        FROM public.orders o
        WHERE o.id = order_items.order_id
          AND (o.estado_pedido)::text = ANY (ARRAY['pendiente'::character varying, 'confirmado'::character varying]::text[])
      )
    )
    OR EXISTS (
      SELECT 1
      FROM public.orders o
      WHERE o.id = order_items.order_id
        AND o.cliente_id IS NOT NULL
        AND o.cliente_id = (SELECT privado.cliente_id_actual())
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
    OR (
      (SELECT privado.tiene_rol(ARRAY['cocinero'::text]))
      AND EXISTS (
        SELECT 1
        FROM public.order_items oi
        JOIN public.orders o ON o.id = oi.order_id
        WHERE oi.id = order_item_modificadores.order_item_id
          AND (o.estado_pedido)::text = ANY (ARRAY['pendiente'::character varying, 'confirmado'::character varying]::text[])
      )
    )
    OR EXISTS (
      SELECT 1
      FROM public.order_items oi
      JOIN public.orders o ON o.id = oi.order_id
      WHERE oi.id = order_item_modificadores.order_item_id
        AND o.cliente_id IS NOT NULL
        AND o.cliente_id = (SELECT privado.cliente_id_actual())
    )
  );

COMMIT;
