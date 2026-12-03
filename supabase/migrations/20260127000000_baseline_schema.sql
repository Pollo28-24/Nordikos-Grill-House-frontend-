-- ======================================================================================
-- MIGRATION: 20260127000000_baseline_schema.sql
-- DESCRIPTION: Línea base del esquema productivo de Nórdicos Grill House (PostgreSQL 17).
--              Reconstruye las 20 tablas de public, constraints, índices, funciones,
--              triggers, políticas RLS, grants, bucket 'imagenes' y publicación Realtime
--              previos a las migraciones incrementales de octubre 2026.
-- ROLLBACK: En entorno limpio basta con npx supabase db reset o DROP SCHEMA public CASCADE;
--           CREATE SCHEMA public;.
-- ======================================================================================

BEGIN;

-- --------------------------------------------------------------------------------------
-- 1. TABLAS BASE (20 TABLAS EN ESQUEMA PUBLIC)
-- --------------------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.categorias (
  id bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
  nombre character varying NOT NULL,
  descripcion text NULL,
  visible boolean NULL DEFAULT true,
  created_at timestamp without time zone NULL DEFAULT now(),
  updated_at timestamp without time zone NULL DEFAULT now(),
  orden integer NULL DEFAULT 0,
  CONSTRAINT categorias_pkey PRIMARY KEY (id),
  CONSTRAINT categorias_nombre_unique UNIQUE (nombre)
);

CREATE TABLE IF NOT EXISTS public.productos (
  id bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
  categoria_id bigint NULL,
  nombre character varying NOT NULL,
  descripcion text NULL,
  precio numeric(10, 2) NULL,
  price_type character varying NOT NULL,
  sku character varying NULL,
  costo numeric(10, 2) NULL,
  descuento numeric(10, 2) NULL,
  embalaje character varying NULL,
  disponible boolean NULL DEFAULT true,
  visible boolean NULL DEFAULT true,
  created_at timestamp without time zone NULL DEFAULT now(),
  updated_at timestamp without time zone NULL DEFAULT now(),
  orden integer NULL DEFAULT 0,
  CONSTRAINT productos_pkey PRIMARY KEY (id),
  CONSTRAINT productos_categoria_id_fkey FOREIGN KEY (categoria_id) REFERENCES public.categorias(id),
  CONSTRAINT productos_price_type_check CHECK (price_type::text = ANY (ARRAY['simple'::character varying, 'variants'::character varying]::text[]))
);

CREATE TABLE IF NOT EXISTS public.producto_fotos (
  id bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
  producto_id bigint NULL,
  url text NOT NULL,
  CONSTRAINT producto_fotos_pkey PRIMARY KEY (id),
  CONSTRAINT producto_fotos_producto_id_fkey FOREIGN KEY (producto_id) REFERENCES public.productos(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS public.producto_variantes (
  id bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
  producto_id bigint NULL,
  nombre character varying NOT NULL,
  precio numeric(10, 2) NOT NULL,
  costo numeric(10, 2) NULL,
  descuento numeric(10, 2) NULL,
  sku character varying NULL,
  embalaje character varying NULL,
  disponible boolean NULL DEFAULT true,
  created_at timestamp without time zone NULL DEFAULT now(),
  updated_at timestamp without time zone NULL DEFAULT now(),
  CONSTRAINT producto_variantes_pkey PRIMARY KEY (id),
  CONSTRAINT producto_variantes_producto_id_fkey FOREIGN KEY (producto_id) REFERENCES public.productos(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS public.modificador_categorias (
  id bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
  nombre character varying NOT NULL,
  descripcion text NULL,
  visible boolean NULL DEFAULT true,
  created_at timestamp without time zone NULL DEFAULT now(),
  updated_at timestamp without time zone NULL DEFAULT now(),
  CONSTRAINT modificador_categorias_pkey PRIMARY KEY (id)
);

CREATE TABLE IF NOT EXISTS public.modificadores (
  id bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
  categoria_id bigint NULL,
  nombre character varying NOT NULL,
  precio numeric(10, 2) NOT NULL,
  costo numeric(10, 2) NULL,
  descuento numeric(10, 2) NULL,
  sku character varying NULL,
  visible boolean NULL DEFAULT true,
  cantidad_maxima integer NULL DEFAULT 1,
  created_at timestamp without time zone NULL DEFAULT now(),
  updated_at timestamp without time zone NULL DEFAULT now(),
  CONSTRAINT modificadores_pkey PRIMARY KEY (id),
  CONSTRAINT modificadores_categoria_id_fkey FOREIGN KEY (categoria_id) REFERENCES public.modificador_categorias(id)
);

CREATE TABLE IF NOT EXISTS public.producto_modificadores (
  producto_id bigint NULL,
  modificador_id bigint NULL,
  cantidad_maxima integer NULL,
  created_at timestamp without time zone NULL DEFAULT now(),
  updated_at timestamp without time zone NULL DEFAULT now(),
  CONSTRAINT producto_modificadores_producto_id_fkey FOREIGN KEY (producto_id) REFERENCES public.productos(id) ON DELETE CASCADE,
  CONSTRAINT producto_modificadores_modificador_id_fkey FOREIGN KEY (modificador_id) REFERENCES public.modificadores(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS public.clientes (
  id bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
  nombre character varying NULL,
  telefono character varying NULL,
  email character varying NULL,
  direccion text NULL,
  created_at timestamp without time zone NULL DEFAULT now(),
  CONSTRAINT clientes_pkey PRIMARY KEY (id)
);

CREATE TABLE IF NOT EXISTS public.tipos_servicio (
  id bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
  nombre character varying NOT NULL,
  CONSTRAINT tipos_servicio_pkey PRIMARY KEY (id)
);

CREATE TABLE IF NOT EXISTS public.metodos_pago (
  id bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
  nombre character varying NOT NULL,
  tipo character varying NOT NULL,
  created_at timestamp without time zone NULL DEFAULT now(),
  updated_at timestamp without time zone NULL DEFAULT now(),
  CONSTRAINT metodos_pago_pkey PRIMARY KEY (id),
  CONSTRAINT metodos_pago_tipo_check CHECK (tipo::text = ANY (ARRAY['manual'::character varying, 'online'::character varying]::text[]))
);

CREATE TABLE IF NOT EXISTS public.turnos (
  id bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
  nombre character varying NOT NULL,
  hora_inicio time without time zone NULL,
  hora_fin time without time zone NULL,
  CONSTRAINT turnos_pkey PRIMARY KEY (id)
);

CREATE TABLE IF NOT EXISTS public.orders (
  id bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
  cliente_id bigint NULL,
  fecha_creacion timestamp with time zone NULL DEFAULT now(),
  fecha_cierre timestamp with time zone NULL,
  total numeric(10, 2) NOT NULL,
  propina numeric(10, 2) NULL DEFAULT 0,
  estado_pedido character varying NOT NULL DEFAULT 'pendiente'::character varying,
  estado_pago character varying NOT NULL DEFAULT 'pendiente'::character varying,
  metodo_pago_id bigint NULL,
  tipo_servicio_id bigint NULL,
  turno_id bigint NULL,
  client_request_id text NULL,
  numero_orden integer NULL,
  nota_general text NULL,
  motivo_cancelacion text NULL,
  numero_mesa character varying(50) NULL,
  direccion_entrega text NULL,
  latitude numeric(10, 7) NULL,
  longitude numeric(10, 7) NULL,
  accuracy numeric(8, 2) NULL,
  referencias text NULL,
  CONSTRAINT orders_pkey PRIMARY KEY (id),
  CONSTRAINT orders_cliente_id_fkey FOREIGN KEY (cliente_id) REFERENCES public.clientes(id),
  CONSTRAINT orders_metodo_pago_id_fkey FOREIGN KEY (metodo_pago_id) REFERENCES public.metodos_pago(id),
  CONSTRAINT orders_tipo_servicio_id_fkey FOREIGN KEY (tipo_servicio_id) REFERENCES public.tipos_servicio(id),
  CONSTRAINT orders_turno_id_fkey FOREIGN KEY (turno_id) REFERENCES public.turnos(id),
  CONSTRAINT estado_pago_check CHECK (estado_pago::text = ANY (ARRAY['pendiente'::character varying, 'pagado'::character varying, 'fallido'::character varying, 'reembolsado'::character varying]::text[])),
  CONSTRAINT estado_pedido_check CHECK (estado_pedido::text = ANY (ARRAY['pendiente'::character varying, 'confirmado'::character varying, 'entregado'::character varying, 'cancelado'::character varying]::text[]))
);

CREATE TABLE IF NOT EXISTS public.order_items (
  id bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
  order_id bigint NULL,
  producto_id bigint NULL,
  nombre_producto character varying NOT NULL,
  cantidad integer NOT NULL,
  precio_unitario numeric(10, 2) NOT NULL,
  total numeric(10, 2) NOT NULL,
  nota text NULL,
  estado text NULL DEFAULT 'activo'::text,
  variante_id bigint NULL,
  CONSTRAINT order_items_pkey PRIMARY KEY (id),
  CONSTRAINT order_items_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS public.order_item_modificadores (
  id bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
  order_item_id bigint NULL,
  nombre_modificador character varying NOT NULL,
  cantidad integer NOT NULL,
  precio_unitario numeric(10, 2) NOT NULL,
  modificador_id bigint NULL,
  CONSTRAINT order_item_modificadores_pkey PRIMARY KEY (id),
  CONSTRAINT order_item_modificadores_order_item_id_fkey FOREIGN KEY (order_item_id) REFERENCES public.order_items(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS public.order_daily_counter (
  fecha date NOT NULL,
  last_value integer NOT NULL,
  CONSTRAINT order_daily_counter_pkey PRIMARY KEY (fecha)
);

CREATE TABLE IF NOT EXISTS public.tickets (
  id bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
  order_id bigint NULL,
  tipo character varying NOT NULL,
  impreso boolean NULL DEFAULT false,
  created_at timestamp without time zone NULL DEFAULT now(),
  CONSTRAINT tickets_pkey PRIMARY KEY (id),
  CONSTRAINT tickets_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id)
);

CREATE TABLE IF NOT EXISTS public.operation_queue (
  id integer NOT NULL,
  uuid text NOT NULL,
  type text NOT NULL,
  payload text NOT NULL,
  status text NOT NULL DEFAULT 'pending'::text,
  retry_count integer NOT NULL DEFAULT 0,
  last_error text NULL,
  locked_at text NULL,
  related_entity text NULL,
  created_at integer NOT NULL,
  CONSTRAINT operation_queue_pkey PRIMARY KEY (id),
  CONSTRAINT operation_queue_uuid_key UNIQUE (uuid),
  CONSTRAINT operation_queue_status_check CHECK (status = ANY (ARRAY['pending'::text, 'processing'::text, 'failed'::text, 'done'::text, 'cancelled'::text]))
);

CREATE TABLE IF NOT EXISTS public.order_requests (
  id bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
  cliente_id bigint NULL,
  request_code character varying NULL,
  estado character varying NOT NULL DEFAULT 'pending'::character varying,
  total numeric NOT NULL,
  nota_general text NULL,
  tipo_servicio_id bigint NULL,
  numero_mesa character varying NULL,
  direccion_entrega text NULL,
  motivo_rechazo text NULL,
  created_at timestamp with time zone NULL DEFAULT now(),
  accepted_at timestamp with time zone NULL,
  metodo_pago_id bigint NULL,
  latitude numeric(10, 7) NULL,
  longitude numeric(10, 7) NULL,
  accuracy numeric(8, 2) NULL,
  referencias text NULL,
  CONSTRAINT order_requests_pkey PRIMARY KEY (id),
  CONSTRAINT order_requests_request_code_key UNIQUE (request_code),
  CONSTRAINT order_requests_cliente_id_fkey FOREIGN KEY (cliente_id) REFERENCES public.clientes(id) ON DELETE SET NULL,
  CONSTRAINT order_requests_metodo_pago_id_fkey FOREIGN KEY (metodo_pago_id) REFERENCES public.metodos_pago(id) ON DELETE SET NULL,
  CONSTRAINT order_requests_tipo_servicio_id_fkey FOREIGN KEY (tipo_servicio_id) REFERENCES public.tipos_servicio(id) ON DELETE SET NULL,
  CONSTRAINT order_requests_estado_check CHECK (estado::text = ANY (ARRAY['pending'::character varying, 'accepted'::character varying, 'rejected'::character varying, 'expired'::character varying]::text[]))
);

CREATE TABLE IF NOT EXISTS public.order_request_items (
  id bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
  request_id bigint NULL,
  producto_id bigint NULL,
  variante_id bigint NULL,
  nombre_producto character varying NOT NULL,
  cantidad integer NOT NULL,
  precio_unitario numeric NOT NULL,
  total numeric NOT NULL,
  nota text NULL,
  CONSTRAINT order_request_items_pkey PRIMARY KEY (id),
  CONSTRAINT order_request_items_request_id_fkey FOREIGN KEY (request_id) REFERENCES public.order_requests(id) ON DELETE CASCADE,
  CONSTRAINT order_request_items_producto_id_fkey FOREIGN KEY (producto_id) REFERENCES public.productos(id) ON DELETE SET NULL,
  CONSTRAINT order_request_items_variante_id_fkey FOREIGN KEY (variante_id) REFERENCES public.producto_variantes(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS public.order_request_item_modificadores (
  id bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
  request_item_id bigint NULL,
  modificador_id bigint NULL,
  nombre_modificador character varying NOT NULL,
  cantidad integer NOT NULL,
  precio_unitario numeric NOT NULL DEFAULT 0,
  CONSTRAINT order_request_item_modificadores_pkey PRIMARY KEY (id),
  CONSTRAINT order_request_item_modificadores_request_item_id_fkey FOREIGN KEY (request_item_id) REFERENCES public.order_request_items(id) ON DELETE CASCADE,
  CONSTRAINT order_request_item_modificadores_modificador_id_fkey FOREIGN KEY (modificador_id) REFERENCES public.modificadores(id) ON DELETE SET NULL
);

-- --------------------------------------------------------------------------------------
-- 2. ÍNDICES BASE
-- --------------------------------------------------------------------------------------

CREATE INDEX IF NOT EXISTS idx_clientes_telefono
  ON public.clientes USING btree (telefono);

CREATE UNIQUE INDEX IF NOT EXISTS ux_modificador_categoria_nombre
  ON public.modificador_categorias USING btree (lower((nombre)::text));

CREATE UNIQUE INDEX IF NOT EXISTS ux_modificadores_nombre_categoria
  ON public.modificadores USING btree (lower((nombre)::text), categoria_id);

CREATE INDEX IF NOT EXISTS idx_order_requests_estado_created
  ON public.order_requests USING btree (estado, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_orders_estado_pedido_turno
  ON public.orders USING btree (estado_pedido, turno_id);

CREATE INDEX IF NOT EXISTS idx_orders_servicio_creacion
  ON public.orders USING btree (tipo_servicio_id, fecha_creacion DESC);

CREATE UNIQUE INDEX IF NOT EXISTS orders_client_request_id_uk
  ON public.orders USING btree (client_request_id) WHERE (client_request_id IS NOT NULL);

CREATE UNIQUE INDEX IF NOT EXISTS ux_producto_modificador
  ON public.producto_modificadores USING btree (producto_id, modificador_id);

CREATE UNIQUE INDEX IF NOT EXISTS producto_variantes_unique
  ON public.producto_variantes USING btree (producto_id, nombre);

CREATE UNIQUE INDEX IF NOT EXISTS productos_nombre_categoria_unique
  ON public.productos USING btree (nombre, categoria_id);

CREATE UNIQUE INDEX IF NOT EXISTS ux_productos_nombre_categoria
  ON public.productos USING btree (lower((nombre)::text), categoria_id);

-- --------------------------------------------------------------------------------------
-- 3. FUNCIONES Y PROCEDIMIENTOS BASE
-- --------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $function$
begin
  new.updated_at = now();
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_next_order_number()
RETURNS integer
LANGUAGE plpgsql
AS $function$
DECLARE
  current_date_local DATE;
  next_value INTEGER;
BEGIN

  current_date_local := (CURRENT_TIMESTAMP AT TIME ZONE 'America/Mexico_City')::date;

  LOOP
    UPDATE order_daily_counter
    SET last_value = last_value + 1
    WHERE fecha = current_date_local
    RETURNING last_value INTO next_value;

    IF FOUND THEN
      RETURN next_value;
    END IF;

    BEGIN
      INSERT INTO order_daily_counter (fecha, last_value)
      VALUES (current_date_local, 1)
      RETURNING last_value INTO next_value;

      RETURN next_value;

    EXCEPTION WHEN unique_violation THEN
      -- otro proceso lo creó → reintentar
    END;

  END LOOP;

END;
$function$;

CREATE OR REPLACE FUNCTION public.set_numero_orden_diario()
RETURNS trigger
LANGUAGE plpgsql
AS $function$
BEGIN

  NEW.numero_orden := get_next_order_number();

  RETURN NEW;

END;
$function$;

CREATE OR REPLACE FUNCTION public.confirmar_orden_al_agregar_item()
RETURNS trigger
LANGUAGE plpgsql
AS $function$
BEGIN

UPDATE orders
SET estado_pedido = 'confirmado'
WHERE id = NEW.order_id
AND estado_pedido = 'pendiente';

RETURN NEW;

END;
$function$;

CREATE OR REPLACE FUNCTION public.generate_request_code()
RETURNS trigger
LANGUAGE plpgsql
AS $function$
DECLARE
    v_date_str VARCHAR;
    v_seq_val INTEGER;
    v_code VARCHAR;
BEGIN
    v_date_str := to_char(CURRENT_DATE, 'YYYYMMDD');
    
    -- Generar correlativo diario simple
    SELECT COALESCE(COUNT(*), 0) + 1 INTO v_seq_val
    FROM public.order_requests
    WHERE created_at::date = CURRENT_DATE;

    v_code := 'REQ-' || v_date_str || '-' || lpad(v_seq_val::text, 3, '0');
    NEW.request_code := v_code;
    RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.orders_create_v1(in_client_request_id text, in_items jsonb)
RETURNS bigint
LANGUAGE plpgsql
AS $function$
DECLARE
  created_order_id bigint;
  item jsonb;
BEGIN

  -- verificar si la orden ya existe
  IF in_client_request_id IS NOT NULL THEN
    SELECT id INTO created_order_id
    FROM public.orders
    WHERE client_request_id = in_client_request_id
    LIMIT 1;

    IF created_order_id IS NOT NULL THEN
      RETURN created_order_id;
    END IF;
  END IF;

  -- validar items
  IF in_items IS NULL OR jsonb_array_length(in_items) = 0 THEN
    RAISE EXCEPTION 'order must contain at least one item';
  END IF;

  -- validar cantidades
  FOR item IN SELECT * FROM jsonb_array_elements(in_items)
  LOOP
    IF (item ->> 'cantidad') IS NULL OR (item ->> 'cantidad')::int <= 0 THEN
      RAISE EXCEPTION 'invalid quantity';
    END IF;
  END LOOP;

  -- crear orden
  INSERT INTO public.orders (
    total,
    estado_pedido,
    estado_pago,
    client_request_id
  )
  VALUES (
    0,
    'pendiente',
    'pendiente',
    in_client_request_id
  )
  RETURNING id INTO created_order_id;

  RETURN created_order_id;

END;
$function$;

CREATE OR REPLACE FUNCTION public.orders_create_v1(
  p_cliente_id bigint,
  p_metodo_pago_id bigint,
  p_tipo_servicio_id bigint,
  p_turno_id bigint,
  p_propina numeric,
  p_items jsonb,
  p_client_request_id text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
AS $function$
DECLARE
  v_order_id bigint;
  v_item jsonb;
  v_producto_id bigint;
  v_variante_id bigint;
  v_nombre_producto text;
  v_cantidad int;
  v_precio numeric;
  v_mods_unit_total numeric := 0;
  v_final_unit_price numeric;
  v_line_total numeric;
  v_order_item_id bigint;
  v_items_total numeric := 0;
  v_nota text;
BEGIN
  -- Idempotencia: si ya existe, devolverla
  SELECT id INTO v_order_id
  FROM public.orders
  WHERE client_request_id = p_client_request_id
  LIMIT 1;

  IF FOUND THEN
    RETURN jsonb_build_object(
      'status','success',
      'order_id', v_order_id,
      'total', coalesce((SELECT total FROM public.orders WHERE id = v_order_id), 0)
    );
  END IF;

  -- Crear orden base con la firma simplificada
  v_order_id := public.orders_create_v1(p_client_request_id, p_items);

  -- Completar metadatos de la orden
  UPDATE public.orders
  SET cliente_id = p_cliente_id,
      metodo_pago_id = p_metodo_pago_id,
      tipo_servicio_id = p_tipo_servicio_id,
      turno_id = p_turno_id,
      propina = coalesce(p_propina, 0)
  WHERE id = v_order_id;

  -- Insertar items
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_cantidad := coalesce((v_item->>'cantidad')::int, 1);
    v_nombre_producto := coalesce((v_item->>'nombre_producto')::text, null);
    v_nota := (v_item->>'nota')::text;
    v_precio := null;
    v_producto_id := null;
    v_variante_id := null;

    IF v_item ? 'variante_id' AND (v_item->>'variante_id') IS NOT NULL THEN
      v_variante_id := (v_item->>'variante_id')::bigint;
      SELECT pv.precio, pv.producto_id
      INTO v_precio, v_producto_id
      FROM public.producto_variantes pv
      WHERE pv.id = v_variante_id AND pv.disponible = true;

      IF v_nombre_producto IS NULL THEN
        SELECT p.nombre INTO v_nombre_producto FROM public.productos p WHERE p.id = v_producto_id;
      END IF;

    ELSE
      v_producto_id := (v_item->>'producto_id')::bigint;
      SELECT p.precio, p.nombre
      INTO v_precio, v_nombre_producto
      FROM public.productos p
      WHERE p.id = v_producto_id AND p.disponible = true;
    END IF;

    IF v_precio IS NULL THEN
      RETURN jsonb_build_object('status','validation_error','error_code','PRODUCT_NOT_AVAILABLE');
    END IF;

    -- Calcular suma de modificadores por unidad del item
    v_mods_unit_total := 0;
    IF v_item ? 'modificadores' AND jsonb_typeof(v_item->'modificadores') = 'array' THEN
      SELECT coalesce(sum(
        coalesce((m->>'cantidad')::int, 1) * coalesce((m->>'precio_unitario')::numeric, 0)
      ), 0)
      INTO v_mods_unit_total
      FROM jsonb_array_elements(v_item->'modificadores') m;
    END IF;

    v_final_unit_price := v_precio + v_mods_unit_total;
    v_line_total := v_cantidad * v_final_unit_price;

    -- Guardamos en order_items con precio_unitario (base + extras) y total real
    INSERT INTO public.order_items(
      order_id, producto_id, variante_id, nombre_producto, cantidad, precio_unitario, total, nota, estado
    ) VALUES (
      v_order_id, v_producto_id, v_variante_id, v_nombre_producto, v_cantidad, v_final_unit_price, v_line_total, v_nota, 'activo'
    )
    RETURNING id INTO v_order_item_id;

    -- Guardar modificadores asociados
    IF v_item ? 'modificadores' AND jsonb_typeof(v_item->'modificadores') = 'array' THEN
      INSERT INTO public.order_item_modificadores(order_item_id, modificador_id, nombre_modificador, cantidad, precio_unitario)
      SELECT v_order_item_id,
             CASE WHEN (m->>'modificador_id') ~ '^[0-9]+$' THEN (m->>'modificador_id')::bigint ELSE NULL END,
             (m->>'nombre_modificador')::text,
             coalesce((m->>'cantidad')::int, 1),
             coalesce((m->>'precio_unitario')::numeric, 0)
      FROM jsonb_array_elements(v_item->'modificadores') m;
    END IF;
  END LOOP;

  -- Calcular total final de items
  SELECT coalesce(sum(total), 0) INTO v_items_total
  FROM public.order_items
  WHERE order_id = v_order_id AND coalesce(estado, 'activo') != 'cancelado';

  UPDATE public.orders
  SET total = v_items_total + coalesce(p_propina, 0),
      estado_pedido = 'confirmado'
  WHERE id = v_order_id;

  RETURN jsonb_build_object(
    'status','success',
    'order_id', v_order_id,
    'total', v_items_total + coalesce(p_propina, 0)
  );

EXCEPTION
  WHEN unique_violation THEN
    SELECT id INTO v_order_id FROM public.orders WHERE client_request_id = p_client_request_id LIMIT 1;
    RETURN jsonb_build_object(
      'status','success',
      'order_id', v_order_id,
      'total', coalesce((SELECT total FROM public.orders WHERE id = v_order_id), 0)
    );
END;
$function$;

-- --------------------------------------------------------------------------------------
-- 4. TRIGGERS BASE (10 TRIGGERS EN PUBLIC)
-- --------------------------------------------------------------------------------------

DROP TRIGGER IF EXISTS trg_updated_at_categorias ON public.categorias;
CREATE TRIGGER trg_updated_at_categorias
  BEFORE UPDATE ON public.categorias
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_updated_at_metodos_pago ON public.metodos_pago;
CREATE TRIGGER trg_updated_at_metodos_pago
  BEFORE UPDATE ON public.metodos_pago
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_updated_at_modificador_categorias ON public.modificador_categorias;
CREATE TRIGGER trg_updated_at_modificador_categorias
  BEFORE UPDATE ON public.modificador_categorias
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_updated_at_modificadores ON public.modificadores;
CREATE TRIGGER trg_updated_at_modificadores
  BEFORE UPDATE ON public.modificadores
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_updated_at_producto_modificadores ON public.producto_modificadores;
CREATE TRIGGER trg_updated_at_producto_modificadores
  BEFORE UPDATE ON public.producto_modificadores
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_updated_at_producto_variantes ON public.producto_variantes;
CREATE TRIGGER trg_updated_at_producto_variantes
  BEFORE UPDATE ON public.producto_variantes
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_updated_at_productos ON public.productos;
CREATE TRIGGER trg_updated_at_productos
  BEFORE UPDATE ON public.productos
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trigger_confirmar_orden ON public.order_items;
CREATE TRIGGER trigger_confirmar_orden
  AFTER INSERT ON public.order_items
  FOR EACH ROW EXECUTE FUNCTION public.confirmar_orden_al_agregar_item();

DROP TRIGGER IF EXISTS trigger_generate_request_code ON public.order_requests;
CREATE TRIGGER trigger_generate_request_code
  BEFORE INSERT ON public.order_requests
  FOR EACH ROW EXECUTE FUNCTION public.generate_request_code();

DROP TRIGGER IF EXISTS trigger_set_numero_orden ON public.orders;
CREATE TRIGGER trigger_set_numero_orden
  BEFORE INSERT ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public.set_numero_orden_diario();

-- --------------------------------------------------------------------------------------
-- 5. ROW LEVEL SECURITY (RLS) Y POLÍTICAS BASE (34 EN PUBLIC + 3 EN STORAGE.OBJECTS)
-- --------------------------------------------------------------------------------------

ALTER TABLE public.categorias ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.clientes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.metodos_pago ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.modificador_categorias ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.modificadores ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.operation_queue ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_daily_counter ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_item_modificadores ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_request_item_modificadores ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_request_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.producto_fotos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.producto_modificadores ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.producto_variantes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.productos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tipos_servicio ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.turnos ENABLE ROW LEVEL SECURITY;

-- categorias
CREATE POLICY "Categorías visibles para todos" ON public.categorias FOR SELECT TO public USING (true);
CREATE POLICY "dev_all_categorias" ON public.categorias FOR ALL TO authenticated USING (true) WITH CHECK (true);

-- clientes
CREATE POLICY "Permitir actualización anónima en clientes" ON public.clientes FOR UPDATE TO anon USING (true) WITH CHECK (true);
CREATE POLICY "Permitir inserción anónima en clientes" ON public.clientes FOR INSERT TO anon WITH CHECK (true);
CREATE POLICY "Permitir selección anónima en clientes" ON public.clientes FOR SELECT TO anon USING (true);
CREATE POLICY "clientes_todo_public" ON public.clientes FOR ALL TO public USING (true) WITH CHECK (true);
CREATE POLICY "dev_all_clientes" ON public.clientes FOR ALL TO authenticated USING (true) WITH CHECK (true);

-- metodos_pago
CREATE POLICY "Allow public read-only access to metodos_pago" ON public.metodos_pago FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY "dev_all_metodos_pago" ON public.metodos_pago FOR ALL TO authenticated USING (true) WITH CHECK (true);

-- modificador_categorias
CREATE POLICY "dev_all_modificador_categorias" ON public.modificador_categorias FOR ALL TO authenticated USING (true) WITH CHECK (true);

-- modificadores
CREATE POLICY "dev_all_modificadores" ON public.modificadores FOR ALL TO authenticated USING (true) WITH CHECK (true);

-- order_item_modificadores
CREATE POLICY "dev_all_order_item_modificadores" ON public.order_item_modificadores FOR ALL TO authenticated USING (true) WITH CHECK (true);

-- order_items
CREATE POLICY "dev_all_order_items" ON public.order_items FOR ALL TO authenticated USING (true) WITH CHECK (true);

-- order_request_item_modificadores
CREATE POLICY "Permitir inserción anónima en order_request_item_modificadore" ON public.order_request_item_modificadores FOR INSERT TO anon WITH CHECK (true);
CREATE POLICY "order_request_item_modificadores_todo_public" ON public.order_request_item_modificadores FOR ALL TO public USING (true) WITH CHECK (true);

-- order_request_items
CREATE POLICY "Permitir inserción anónima en order_request_items" ON public.order_request_items FOR INSERT TO anon WITH CHECK (true);
CREATE POLICY "order_request_items_todo_public" ON public.order_request_items FOR ALL TO public USING (true) WITH CHECK (true);

-- order_requests
CREATE POLICY "Permitir inserción anónima en order_requests" ON public.order_requests FOR INSERT TO anon WITH CHECK (true);
CREATE POLICY "order_requests_todo_public" ON public.order_requests FOR ALL TO public USING (true) WITH CHECK (true);

-- orders
CREATE POLICY "dev_all_orders" ON public.orders FOR ALL TO authenticated USING (true) WITH CHECK (true);

-- producto_fotos
CREATE POLICY "Fotos visibles para todos" ON public.producto_fotos FOR SELECT TO public USING (true);
CREATE POLICY "producto_fotos_delete_authenticated" ON public.producto_fotos FOR DELETE TO authenticated USING (true);
CREATE POLICY "producto_fotos_insert_authenticated" ON public.producto_fotos FOR INSERT TO authenticated WITH CHECK ((( SELECT auth.uid() AS uid) IS NOT NULL));
CREATE POLICY "producto_fotos_select_authenticated" ON public.producto_fotos FOR SELECT TO authenticated USING ((( SELECT auth.uid() AS uid) IS NOT NULL));

-- producto_modificadores
CREATE POLICY "dev_all_producto_modificadores" ON public.producto_modificadores FOR ALL TO authenticated USING (true) WITH CHECK (true);

-- producto_variantes
CREATE POLICY "Variantes visibles para todos" ON public.producto_variantes FOR SELECT TO public USING (true);
CREATE POLICY "dev_all_producto_variantes" ON public.producto_variantes FOR ALL TO authenticated USING (true) WITH CHECK (true);

-- productos
CREATE POLICY "Productos visibles para todos" ON public.productos FOR SELECT TO public USING (true);
CREATE POLICY "dev_all_productos" ON public.productos FOR ALL TO authenticated USING (true) WITH CHECK (true);

-- tickets
CREATE POLICY "dev_all_tickets" ON public.tickets FOR ALL TO authenticated USING (true) WITH CHECK (true);

-- tipos_servicio
CREATE POLICY "Permitir selección anónima en tipos_servicio" ON public.tipos_servicio FOR SELECT TO anon USING (true);
CREATE POLICY "dev_all_tipos_servicio" ON public.tipos_servicio FOR ALL TO authenticated USING (true) WITH CHECK (true);
CREATE POLICY "tipos_servicio_todo_public" ON public.tipos_servicio FOR ALL TO public USING (true) WITH CHECK (true);

-- turnos
CREATE POLICY "dev_all_turnos" ON public.turnos FOR ALL TO authenticated USING (true) WITH CHECK (true);

-- --------------------------------------------------------------------------------------
-- 6. STORAGE BUCKET 'imagenes' Y POLÍTICAS EN storage.objects
-- --------------------------------------------------------------------------------------

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types, avif_autodetection)
VALUES ('imagenes', 'imagenes', true, NULL, NULL, false)
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS "imagenes_delete_authenticated" ON storage.objects;
CREATE POLICY "imagenes_delete_authenticated"
  ON storage.objects FOR DELETE TO authenticated
  USING (((bucket_id = 'imagenes'::text) AND (auth.uid() IS NOT NULL)));

DROP POLICY IF EXISTS "imagenes_insert_authenticated" ON storage.objects;
CREATE POLICY "imagenes_insert_authenticated"
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK ((bucket_id = 'imagenes'::text));

DROP POLICY IF EXISTS "imagenes_select_authenticated" ON storage.objects;
CREATE POLICY "imagenes_select_authenticated"
  ON storage.objects FOR SELECT TO authenticated
  USING ((bucket_id = 'imagenes'::text));

-- --------------------------------------------------------------------------------------
-- 7. PUBLICACIÓN REALTIME Y PRIVILEGIOS (GRANTS)
-- --------------------------------------------------------------------------------------

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'order_requests'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.order_requests;
  END IF;
END $$;

GRANT ALL ON ALL TABLES IN SCHEMA public TO anon, authenticated, service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO anon, authenticated, service_role;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO PUBLIC, anon, authenticated, service_role;

COMMIT;
