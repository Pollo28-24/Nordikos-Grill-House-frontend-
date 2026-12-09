# 04 — Fase 3: Salones, Mesas con QR, Cocina KDS por Estación y Cola Confiable de Impresión Térmica

> **Parte de:** [Plan Maestro de Mejora y Escalamiento](./00_INDICE_Y_AUDITORIA_REAL_BD_VS_PROPUESTA.md) | **Precondición:** [Fase 2 completada](./03_FASE_2_CAJAS_ARQUEO_CIEGO_PAGOS_DIVIDIDOS_Y_ANTIFRAUDE.md)  
> **Objetivo de Fase 3:** Reemplazar `numero_mesa` en texto libre (`solo 3 de 1,284 órdenes` lo poblaron) por un **modelo estructurado de `zonas` y `mesas` con `token_qr`**, habilitar **pantallas KDS en tiempo real ruteadas por `estaciones_cocina`** (`Parrilla / Carbón`, `Cocina Caliente`, `Barra / Bebidas`), medir **SLA de preparación por platillo (`order_items`)** y conectar la arquitectura hexagonal de tickets existente (`ADR-008` y `ADR-009` en `src/app/features/tickets/`) con una **cola transaccional en `public.tickets` (`FOR UPDATE SKIP LOCKED` + `supabase_realtime`)** para erradicar el `100% impreso = false`.

---

## 1. Arquitectura Integrada Salón -> KDS -> Impresión Hexagonal (`ADR-009`)

```mermaid
sequenceDiagram
    participant MeseroWeb as POS / Menú QR (?mesa=token)
    participant DB as PostgreSQL (orders + order_items + tickets)
    participant RT as Supabase Realtime
    participant KDS as Pantalla KDS (/kds - Cocinero)
    participant PrintStation as Terminal Impresora (TicketQueueService + TicketService)

    MeseroWeb->>DB: RPC orders_create_v1 / accept_order_request (mesa_id)
    DB->>DB: Ocupa mesa + Asigna estacion_cocina_id a cada order_item + Encola tickets por estación
    DB-->>RT: Evento INSERT en orders, order_items, mesas, tickets
    RT-->>KDS: Actualiza v_cola_kds en < 500ms (filtrado por estación Parrilla/Barra)
    RT-->>PrintStation: Dispara reclamar_tickets_impresion (SKIP LOCKED)
    PrintStation->>PrintStation: TicketDocumentBuilder -> EscPosTicketRenderer (CP850) -> Bluetooth/RawBT
    PrintStation->>DB: RPC confirmar_ticket_impreso (impreso = true, estado_impresion = 'impreso')
    KDS->>DB: RPC actualizar_estado_kds_item ('en_preparacion' -> 'listo')
    DB-->>RT: Notifica al Mesero que el platillo / comanda está LISTA para servir
```

---

## 2. Migración `F3-M1` — Zonas, Mesas con QR Único y Estaciones de Cocina

### Archivo a crear:
- `supabase/migrations/20261208090000_f3_m1_zonas_mesas_qr_y_estaciones_cocina.sql`
- `supabase/rollbacks/rollback_f3_m1_zonas_mesas_qr_y_estaciones_cocina.sql`

### SQL Completo y Ejecutable de `F3-M1`:

```sql
BEGIN;

-- 1. Áreas / Zonas físicas del restaurante
CREATE TABLE IF NOT EXISTS public.zonas (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  sucursal_id bigint NOT NULL DEFAULT 1 REFERENCES public.sucursales(id) ON DELETE CASCADE,
  nombre text NOT NULL,
  orden integer NOT NULL DEFAULT 0,
  layout_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  activo boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_zonas_sucursal_nombre UNIQUE (sucursal_id, nombre)
);

CREATE INDEX IF NOT EXISTS idx_zonas_sucursal_orden
  ON public.zonas (sucursal_id, orden) WHERE activo = true;

DROP TRIGGER IF EXISTS trg_updated_at_zonas ON public.zonas;
CREATE TRIGGER trg_updated_at_zonas
  BEFORE UPDATE ON public.zonas
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

INSERT INTO public.zonas (sucursal_id, nombre, orden)
VALUES
  (1, 'Salón Principal', 1),
  (1, 'Terraza', 2),
  (1, 'Barra', 3)
ON CONFLICT (sucursal_id, nombre) DO NOTHING;

-- 2. Mesas estructuradas con token_qr opaco (anti-enumeración de mesas desde internet)
CREATE TABLE IF NOT EXISTS public.mesas (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  sucursal_id bigint NOT NULL DEFAULT 1 REFERENCES public.sucursales(id) ON DELETE CASCADE,
  zona_id bigint NOT NULL REFERENCES public.zonas(id) ON DELETE RESTRICT,
  codigo text NOT NULL,           -- ej. 'M-01', 'M-02', 'B-01'
  nombre_visible text NOT NULL,   -- ej. 'Mesa 1', 'Mesa 2', 'Barra 1'
  capacidad smallint NOT NULL DEFAULT 4 CHECK (capacidad > 0 AND capacidad <= 50),
  token_qr text NOT NULL UNIQUE DEFAULT encode(extensions.gen_random_bytes(12), 'hex'),
  forma text NOT NULL DEFAULT 'cuadrada' CHECK (forma IN ('cuadrada', 'redonda', 'rectangular', 'barra')),
  pos_x integer NOT NULL DEFAULT 0,
  pos_y integer NOT NULL DEFAULT 0,
  unida_a_mesa_id bigint REFERENCES public.mesas(id) ON DELETE SET NULL,
  orden_actual_id bigint REFERENCES public.orders(id) ON DELETE SET NULL,
  estado text NOT NULL DEFAULT 'disponible'
    CHECK (estado IN ('disponible', 'ocupada', 'cuenta_pedida', 'reservada', 'fuera_servicio')),
  activo boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_mesas_sucursal_codigo UNIQUE (sucursal_id, codigo)
);

CREATE INDEX IF NOT EXISTS idx_mesas_zona_id ON public.mesas (zona_id);
CREATE INDEX IF NOT EXISTS idx_mesas_sucursal_estado ON public.mesas (sucursal_id, estado) WHERE activo = true;
CREATE INDEX IF NOT EXISTS idx_mesas_orden_actual ON public.mesas (orden_actual_id) WHERE orden_actual_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_mesas_unida_a ON public.mesas (unida_a_mesa_id) WHERE unida_a_mesa_id IS NOT NULL;

DROP TRIGGER IF EXISTS trg_updated_at_mesas ON public.mesas;
CREATE TRIGGER trg_updated_at_mesas
  BEFORE UPDATE ON public.mesas
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Semilla inicial de 8 mesas en Salón Principal
INSERT INTO public.mesas (sucursal_id, zona_id, codigo, nombre_visible, capacidad, pos_x, pos_y)
SELECT 1, z.id, 'M-0' || s.n, 'Mesa ' || s.n, 4, ((s.n - 1) % 4) * 2, ((s.n - 1) / 4) * 2
FROM public.zonas z
CROSS JOIN generate_series(1, 8) AS s(n)
WHERE z.sucursal_id = 1 AND z.nombre = 'Salón Principal'
ON CONFLICT (sucursal_id, codigo) DO NOTHING;

-- 3. Estaciones de Cocina / Preparación (ruteo de comandas KDS e impresoras)
CREATE TABLE IF NOT EXISTS public.estaciones_cocina (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  sucursal_id bigint NOT NULL DEFAULT 1 REFERENCES public.sucursales(id) ON DELETE CASCADE,
  codigo text NOT NULL,         -- 'parrilla', 'cocina_caliente', 'barra'
  nombre text NOT NULL,         -- 'Parrilla y Carbón', 'Cocina / Freidoras', 'Barra y Bebidas'
  color_hex char(7) NOT NULL DEFAULT '#D97706',
  imprime_comanda boolean NOT NULL DEFAULT true,
  orden integer NOT NULL DEFAULT 0,
  activo boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_estaciones_cocina_sucursal_codigo UNIQUE (sucursal_id, codigo)
);

CREATE INDEX IF NOT EXISTS idx_estaciones_cocina_sucursal
  ON public.estaciones_cocina (sucursal_id, orden) WHERE activo = true;

INSERT INTO public.estaciones_cocina (sucursal_id, codigo, nombre, color_hex, orden)
VALUES
  (1, 'parrilla', 'Parrilla y Carbón', '#DC2626', 1),
  (1, 'cocina', 'Cocina y Guarniciones', '#D97706', 2),
  (1, 'barra', 'Barra y Bebidas', '#2563EB', 3)
ON CONFLICT (sucursal_id, codigo) DO NOTHING;

-- 4. Enlazar categorias, productos, orders y order_requests con estaciones y mesas
ALTER TABLE public.categorias
  ADD COLUMN IF NOT EXISTS sucursal_id bigint NOT NULL DEFAULT 1 REFERENCES public.sucursales(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS estacion_cocina_default_id bigint REFERENCES public.estaciones_cocina(id) ON DELETE SET NULL;

ALTER TABLE public.productos
  ADD COLUMN IF NOT EXISTS sucursal_id bigint NOT NULL DEFAULT 1 REFERENCES public.sucursales(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS estacion_cocina_id bigint REFERENCES public.estaciones_cocina(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS visible_pos boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS visible_menu_web boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS tiempo_preparacion_min smallint CHECK (tiempo_preparacion_min IS NULL OR tiempo_preparacion_min > 0);

CREATE INDEX IF NOT EXISTS idx_productos_estacion_cocina
  ON public.productos (estacion_cocina_id) WHERE estacion_cocina_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_categorias_estacion_default
  ON public.categorias (estacion_cocina_default_id) WHERE estacion_cocina_default_id IS NOT NULL;

-- También otorgar SELECT sobre las nuevas columnas públicas no sensibles a anon
GRANT SELECT (visible_menu_web, tiempo_preparacion_min) ON TABLE public.productos TO anon;

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS mesa_id bigint REFERENCES public.mesas(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS numero_comensales smallint NOT NULL DEFAULT 1 CHECK (numero_comensales >= 1);

CREATE INDEX IF NOT EXISTS idx_orders_mesa_id_activos
  ON public.orders (mesa_id)
  WHERE mesa_id IS NOT NULL AND estado_pedido IN ('pendiente', 'confirmado');

ALTER TABLE public.order_requests
  ADD COLUMN IF NOT EXISTS sucursal_id bigint NOT NULL DEFAULT 1 REFERENCES public.sucursales(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS mesa_id bigint REFERENCES public.mesas(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS revisado_por uuid REFERENCES public.perfiles(usuario_id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS revisado_en timestamptz;

CREATE INDEX IF NOT EXISTS idx_order_requests_mesa_id
  ON public.order_requests (mesa_id) WHERE mesa_id IS NOT NULL;

-- RLS para zonas, mesas y estaciones_cocina
ALTER TABLE public.zonas ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mesas ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.estaciones_cocina ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.zonas, public.mesas, public.estaciones_cocina FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.zonas, public.mesas, public.estaciones_cocina TO authenticated;
GRANT ALL ON TABLE public.zonas, public.mesas, public.estaciones_cocina TO service_role;

CREATE POLICY rbac_select_zonas ON public.zonas FOR SELECT TO authenticated
  USING ((SELECT privado.es_staff_activo()));
CREATE POLICY rbac_write_zonas ON public.zonas FOR ALL TO authenticated
  USING ((SELECT privado.tiene_permiso('mesas:gestionar')))
  WITH CHECK ((SELECT privado.tiene_permiso('mesas:gestionar')));

CREATE POLICY rbac_select_mesas ON public.mesas FOR SELECT TO authenticated
  USING ((SELECT privado.es_staff_activo()));
CREATE POLICY rbac_insert_mesas ON public.mesas FOR INSERT TO authenticated
  WITH CHECK ((SELECT privado.tiene_permiso('mesas:gestionar')));
CREATE POLICY rbac_update_mesas ON public.mesas FOR UPDATE TO authenticated
  USING ((SELECT privado.tiene_permiso('mesas:operar')) OR (SELECT privado.tiene_permiso('mesas:gestionar')))
  WITH CHECK ((SELECT privado.tiene_permiso('mesas:operar')) OR (SELECT privado.tiene_permiso('mesas:gestionar')));
CREATE POLICY rbac_delete_mesas ON public.mesas FOR DELETE TO authenticated
  USING ((SELECT privado.tiene_rol(ARRAY['admin'])));

CREATE POLICY rbac_select_estaciones ON public.estaciones_cocina FOR SELECT TO authenticated
  USING ((SELECT privado.es_staff_activo()));
CREATE POLICY rbac_write_estaciones ON public.estaciones_cocina FOR ALL TO authenticated
  USING ((SELECT privado.tiene_permiso('catalogo:editar')))
  WITH CHECK ((SELECT privado.tiene_permiso('catalogo:editar')));

COMMIT;
```

---

## 3. Migración `F3-M2` — Ciclo de Preparación KDS en `order_items` y Cola Real de Impresión en `tickets`

### Archivo a crear:
- `supabase/migrations/20261208093000_f3_m2_kds_order_items_y_cola_tickets.sql`
- `supabase/rollbacks/rollback_f3_m2_kds_order_items_y_cola_tickets.sql`

### SQL Completo y Ejecutable de `F3-M2`:

```sql
BEGIN;

-- 1. Evolución KDS y costeo snapshot sobre public.order_items
ALTER TABLE public.order_items
  ADD COLUMN IF NOT EXISTS costo_unitario numeric(12,4) NOT NULL DEFAULT 0 CHECK (costo_unitario >= 0),
  ADD COLUMN IF NOT EXISTS estacion_cocina_id bigint REFERENCES public.estaciones_cocina(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS estado_cocina text NOT NULL DEFAULT 'pendiente'
    CHECK (estado_cocina IN ('pendiente', 'en_preparacion', 'listo', 'servido', 'cancelado')),
  ADD COLUMN IF NOT EXISTS numero_tiempo smallint NOT NULL DEFAULT 1 CHECK (numero_tiempo BETWEEN 1 AND 5),
  ADD COLUMN IF NOT EXISTS numero_comensal smallint CHECK (numero_comensal IS NULL OR numero_comensal >= 1),
  ADD COLUMN IF NOT EXISTS enviado_cocina_en timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS en_preparacion_en timestamptz,
  ADD COLUMN IF NOT EXISTS listo_en timestamptz,
  ADD COLUMN IF NOT EXISTS servido_en timestamptz,
  ADD COLUMN IF NOT EXISTS cancelado_en timestamptz,
  ADD COLUMN IF NOT EXISTS cancelado_por uuid REFERENCES public.perfiles(usuario_id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS motivo_cancelacion text;

-- Sincronizar filas históricas cerradas para que no aparezcan como pendientes en KDS al desplegar!
UPDATE public.order_items oi
SET estado_cocina = CASE
  WHEN oi.estado = 'cancelado' OR o.estado_pedido = 'cancelado' THEN 'cancelado'
  WHEN o.estado_pedido = 'entregado' THEN 'servido'
  ELSE 'pendiente'
END
FROM public.orders o
WHERE o.id = oi.order_id
  AND oi.estado_cocina = 'pendiente'
  AND (oi.estado = 'cancelado' OR o.estado_pedido IN ('entregado', 'cancelado'));

CREATE INDEX IF NOT EXISTS idx_order_items_kds_cola
  ON public.order_items (estacion_cocina_id, estado_cocina, enviado_cocina_en ASC)
  WHERE estado_cocina IN ('pendiente', 'en_preparacion', 'listo') AND COALESCE(estado, 'activo') <> 'cancelado';

CREATE INDEX IF NOT EXISTS idx_order_items_cancelado_por
  ON public.order_items (cancelado_por) WHERE cancelado_por IS NOT NULL;

-- 2. Configuración de impresoras por sucursal/estación y evolución de public.tickets a cola real
CREATE TABLE IF NOT EXISTS public.configuracion_impresion (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  sucursal_id bigint NOT NULL DEFAULT 1 REFERENCES public.sucursales(id) ON DELETE CASCADE,
  estacion_cocina_id bigint REFERENCES public.estaciones_cocina(id) ON DELETE SET NULL,
  nombre_impresora text NOT NULL,                  -- ej. 'Impresora Caja 58mm', 'Impresora Parrilla 80mm'
  rol_ticket text NOT NULL CHECK (rol_ticket IN ('cuenta_cliente', 'comanda_cocina', 'ambos')),
  ancho_papel_mm smallint NOT NULL DEFAULT 58 CHECK (ancho_papel_mm IN (58, 80)),
  transporte_preferido text NOT NULL DEFAULT 'bluetooth' CHECK (transporte_preferido IN ('bluetooth', 'rawbt', 'web')),
  mac_bluetooth text,
  copias smallint NOT NULL DEFAULT 1 CHECK (copias BETWEEN 1 AND 5),
  auto_imprimir boolean NOT NULL DEFAULT false,
  activo boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_configuracion_impresion_sucursal
  ON public.configuracion_impresion (sucursal_id) WHERE activo = true;
CREATE INDEX IF NOT EXISTS idx_configuracion_impresion_estacion
  ON public.configuracion_impresion (estacion_cocina_id) WHERE estacion_cocina_id IS NOT NULL;

ALTER TABLE public.configuracion_impresion ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.configuracion_impresion FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.configuracion_impresion TO authenticated;
GRANT ALL ON TABLE public.configuracion_impresion TO service_role;

CREATE POLICY rbac_select_config_impresion ON public.configuracion_impresion FOR SELECT TO authenticated
  USING ((SELECT privado.es_staff_activo()));
CREATE POLICY rbac_write_config_impresion ON public.configuracion_impresion FOR ALL TO authenticated
  USING ((SELECT privado.tiene_rol(ARRAY['admin', 'gerente'])))
  WITH CHECK ((SELECT privado.tiene_rol(ARRAY['admin', 'gerente'])));

-- Evolución de public.tickets (sanea los 1,246 tickets viejos para que NO se impriman de golpe al activar la cola!)
ALTER TABLE public.tickets
  ADD COLUMN IF NOT EXISTS sucursal_id bigint NOT NULL DEFAULT 1 REFERENCES public.sucursales(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS estacion_cocina_id bigint REFERENCES public.estaciones_cocina(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS estado_impresion text NOT NULL DEFAULT 'pendiente'
    CHECK (estado_impresion IN ('pendiente', 'imprimiendo', 'impreso', 'error', 'archivado_historico')),
  ADD COLUMN IF NOT EXISTS intentos smallint NOT NULL DEFAULT 0 CHECK (intentos >= 0),
  ADD COLUMN IF NOT EXISTS reclamado_en timestamptz,
  ADD COLUMN IF NOT EXISTS reclamado_por uuid REFERENCES public.perfiles(usuario_id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS impreso_en timestamptz,
  ADD COLUMN IF NOT EXISTS ultimo_error text,
  ADD COLUMN IF NOT EXISTS payload_resumen jsonb NOT NULL DEFAULT '{}'::jsonb;

-- CRÍTICO: Archivar los 1,246 tickets históricos anteriores al despliegue para que ninguna impresora escupa 1,246 rollos!
UPDATE public.tickets
SET estado_impresion = 'archivado_historico'
WHERE impreso = false
  AND created_at < (now() - interval '2 hours');

DROP INDEX IF EXISTS public.idx_tickets_pendientes_impresion;
CREATE INDEX idx_tickets_cola_activa
  ON public.tickets (sucursal_id, estacion_cocina_id, created_at ASC, id)
  WHERE estado_impresion = 'pendiente';

CREATE INDEX IF NOT EXISTS idx_tickets_reclamado_por
  ON public.tickets (reclamado_por) WHERE reclamado_por IS NOT NULL;

COMMIT;
```

> **Mirá ese detalle de arquitectura real en producción:** si no marcáramos `estado_impresion = 'archivado_historico'` en los `1,246` tickets viejos (`impreso = false`), en el segundo exacto en que se prenda el listener de auto-impresión Bluetooth, **la impresora escupiría 1,246 tickets viejos de febrero a diciembre**. Con ese `UPDATE` preventivo, la cola arranca limpia solo con órdenes vivas.

---

## 4. Migración `F3-M3` — RPCs de Mesa QR, KDS, Cola `SKIP LOCKED`, Vista `v_cola_kds` y Realtime

### Archivo a crear:
- `supabase/migrations/20261208100000_f3_m3_rpcs_salon_kds_impresion_y_realtime.sql`
- `supabase/rollbacks/rollback_f3_m3_rpcs_salon_kds_impresion_y_realtime.sql`

### SQL Completo de RPCs, Vista y Publicación Realtime en `F3-M3`:

```sql
BEGIN;

-- 1. RPC pública segura para resolver QR de mesa en /menu?mesa=<token_qr> sin exponer catálogo de mesas
CREATE OR REPLACE FUNCTION public.resolver_mesa_por_token_qr(p_token_qr text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_mesa record;
BEGIN
  IF p_token_qr IS NULL OR pg_catalog.char_length(pg_catalog.btrim(p_token_qr)) < 8 THEN
    RETURN jsonb_build_object('ok', false, 'error_code', 'INVALID_QR');
  END IF;

  SELECT m.id, m.codigo, m.nombre_visible, z.nombre AS zona_nombre, s.tienda_abierta, s.aceptando_pedidos_web
  INTO v_mesa
  FROM public.mesas m
  JOIN public.zonas z ON z.id = m.zona_id
  JOIN public.sucursales s ON s.id = m.sucursal_id
  WHERE m.token_qr = pg_catalog.btrim(p_token_qr)
    AND m.activo = true
    AND m.estado <> 'fuera_servicio';

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error_code', 'TABLE_NOT_FOUND');
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'mesa_id', v_mesa.id,
    'codigo', v_mesa.codigo,
    'nombre_visible', v_mesa.nombre_visible,
    'zona_nombre', v_mesa.zona_nombre,
    'tienda_abierta', v_mesa.tienda_abierta
  );
END;
$function$;

GRANT EXECUTE ON FUNCTION public.resolver_mesa_por_token_qr(text) TO anon, authenticated;

-- 2. RPC KDS: avanzar estado de preparación por ítem (y notificar cuando toda la orden está lista)
CREATE OR REPLACE FUNCTION public.actualizar_estado_kds_item(
  p_order_item_id bigint,
  p_nuevo_estado text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_item public.order_items%ROWTYPE;
  v_pendientes int;
BEGIN
  IF NOT (SELECT privado.tiene_permiso('kds:operar')) AND NOT (SELECT privado.tiene_permiso('ordenes:editar_abierta')) THEN
    RAISE EXCEPTION 'Sin permiso para actualizar estados de cocina.' USING ERRCODE = '42501';
  END IF;

  IF p_nuevo_estado NOT IN ('pendiente', 'en_preparacion', 'listo', 'servido') THEN
    RAISE EXCEPTION 'Estado de cocina no válido: %', p_nuevo_estado USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_item
  FROM public.order_items
  WHERE id = p_order_item_id
  FOR UPDATE;

  IF NOT FOUND OR v_item.estado = 'cancelado' THEN
    RETURN jsonb_build_object('ok', false, 'error_code', 'ITEM_NOT_ACTIVE');
  END IF;

  UPDATE public.order_items
  SET estado_cocina = p_nuevo_estado,
      en_preparacion_en = CASE WHEN p_nuevo_estado = 'en_preparacion' AND en_preparacion_en IS NULL THEN now() ELSE en_preparacion_en END,
      listo_en = CASE WHEN p_nuevo_estado = 'listo' THEN COALESCE(listo_en, now()) ELSE listo_en END,
      servido_en = CASE WHEN p_nuevo_estado = 'servido' THEN COALESCE(servido_en, now()) ELSE servido_en END
  WHERE id = p_order_item_id;

  SELECT count(*) INTO v_pendientes
  FROM public.order_items
  WHERE order_id = v_item.order_id
    AND COALESCE(estado, 'activo') <> 'cancelado'
    AND estado_cocina NOT IN ('listo', 'servido');

  IF v_pendientes = 0 AND p_nuevo_estado = 'listo' THEN
    INSERT INTO public.eventos_pedido (order_id, tipo_evento, estado_anterior, estado_nuevo, actor_usuario_id, detalles)
    VALUES (v_item.order_id, 'comanda_lista_cocina', v_item.estado_cocina, 'listo', (SELECT auth.uid()),
            jsonb_build_object('ultimo_item_id', p_order_item_id));
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'order_id', v_item.order_id,
    'orden_completa_lista', (v_pendientes = 0)
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.actualizar_estado_kds_item(bigint, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.actualizar_estado_kds_item(bigint, text) TO authenticated;

-- 3. Cola de impresión atómica sin duplicados entre múltiples tablets/celulares (SKIP LOCKED)
CREATE OR REPLACE FUNCTION public.reclamar_tickets_impresion(
  p_estacion_cocina_id bigint DEFAULT NULL,
  p_limite integer DEFAULT 5
)
RETURNS SETOF public.tickets
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  IF NOT (SELECT privado.tiene_permiso('tickets:imprimir')) THEN
    RAISE EXCEPTION 'Sin permiso para reclamar tickets de impresión.' USING ERRCODE = '42501';
  END IF;

  -- Liberar tickets que quedaron colgados en 'imprimiendo' más de 2 minutos por desconexión Bluetooth
  UPDATE public.tickets
  SET estado_impresion = CASE WHEN intentos >= 3 THEN 'error' ELSE 'pendiente' END,
      ultimo_error = CASE WHEN intentos >= 3 THEN 'Timeout de impresión excedido (3 intentos)' ELSE ultimo_error END
  WHERE estado_impresion = 'imprimiendo'
    AND reclamado_en < (now() - interval '2 minutes');

  RETURN QUERY
  WITH reclamados AS (
    SELECT t.id
    FROM public.tickets t
    WHERE t.estado_impresion = 'pendiente'
      AND (p_estacion_cocina_id IS NULL OR t.estacion_cocina_id = p_estacion_cocina_id)
    ORDER BY t.created_at ASC, t.id ASC
    LIMIT LEAST(GREATEST(COALESCE(p_limite, 5), 1), 20)
    FOR UPDATE SKIP LOCKED
  )
  UPDATE public.tickets tk
  SET estado_impresion = 'imprimiendo',
      intentos = tk.intentos + 1,
      reclamado_en = now(),
      reclamado_por = (SELECT auth.uid())
  FROM reclamados r
  WHERE tk.id = r.id
  RETURNING tk.*;
END;
$function$;

CREATE OR REPLACE FUNCTION public.confirmar_ticket_impreso(
  p_ticket_id bigint,
  p_exito boolean,
  p_mensaje_error text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  IF NOT (SELECT privado.tiene_permiso('tickets:imprimir')) THEN
    RAISE EXCEPTION 'Sin permiso para actualizar tickets.' USING ERRCODE = '42501';
  END IF;

  IF p_exito THEN
    UPDATE public.tickets
    SET impreso = true,
        estado_impresion = 'impreso',
        impreso_en = now(),
        ultimo_error = NULL
    WHERE id = p_ticket_id;
  ELSE
    UPDATE public.tickets
    SET impreso = false,
        estado_impresion = CASE WHEN intentos >= 3 THEN 'error' ELSE 'pendiente' END,
        ultimo_error = left(COALESCE(p_mensaje_error, 'Error de hardware térmico'), 500)
    WHERE id = p_ticket_id;
  END IF;
END;
$function$;

REVOKE ALL ON FUNCTION public.reclamar_tickets_impresion(bigint, integer), public.confirmar_ticket_impreso(bigint, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reclamar_tickets_impresion(bigint, integer), public.confirmar_ticket_impreso(bigint, boolean, text) TO authenticated;

-- 4. Vista en vivo para pantalla KDS (WITH security_invoker = true)
CREATE OR REPLACE VIEW public.v_cola_kds
WITH (security_invoker = true)
AS
SELECT
  oi.id AS order_item_id,
  oi.order_id,
  o.numero_orden,
  o.tipo_servicio_id,
  ts.nombre AS tipo_servicio_nombre,
  COALESCE(m.nombre_visible, o.numero_mesa) AS mesa_etiqueta,
  COALESCE(oi.estacion_cocina_id, p.estacion_cocina_id, cat.estacion_cocina_default_id) AS estacion_cocina_id,
  ec.nombre AS estacion_nombre,
  ec.color_hex AS estacion_color,
  oi.nombre_producto,
  oi.cantidad,
  oi.nota AS nota_item,
  o.nota_general,
  oi.numero_tiempo,
  oi.estado_cocina,
  oi.enviado_cocina_en,
  oi.en_preparacion_en,
  EXTRACT(EPOCH FROM (now() - oi.enviado_cocina_en))::int / 60 AS minutos_espera,
  COALESCE(
    (SELECT jsonb_agg(jsonb_build_object('nombre', oim.nombre_modificador, 'cantidad', oim.cantidad) ORDER BY oim.id)
     FROM public.order_item_modificadores oim WHERE oim.order_item_id = oi.id),
    '[]'::jsonb
  ) AS modificadores
FROM public.order_items oi
JOIN public.orders o ON o.id = oi.order_id
LEFT JOIN public.tipos_servicio ts ON ts.id = o.tipo_servicio_id
LEFT JOIN public.mesas m ON m.id = o.mesa_id
LEFT JOIN public.productos p ON p.id = oi.producto_id
LEFT JOIN public.categorias cat ON cat.id = p.categoria_id
LEFT JOIN public.estaciones_cocina ec
  ON ec.id = COALESCE(oi.estacion_cocina_id, p.estacion_cocina_id, cat.estacion_cocina_default_id)
WHERE o.estado_pedido IN ('pendiente', 'confirmado')
  AND COALESCE(oi.estado, 'activo') <> 'cancelado'
  AND oi.estado_cocina IN ('pendiente', 'en_preparacion', 'listo');

GRANT SELECT ON public.v_cola_kds TO authenticated;

-- 5. Habilitar Realtime idempotentemente en order_items, tickets, mesas y turnos_caja
DO $$
DECLARE
  v_tbl text;
BEGIN
  FOREACH v_tbl IN ARRAY ARRAY['order_items', 'tickets', 'mesas', 'turnos_caja'] LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = v_tbl
    ) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I;', v_tbl);
    END IF;
  END LOOP;
END $$;

COMMIT;
```

*(Adicionalmente, en esta migración se actualizan `orders_create_v1`, `agregar_items_orden_v1` y `accept_order_request` para: 1) resolver automáticamente `estacion_cocina_id = COALESCE(p.estacion_cocina_id, cat.estacion_cocina_default_id)` al insertar cada `order_item`; 2) si viene `mesa_id`, marcar `mesas.estado = 'ocupada', orden_actual_id = v_order_id`; 3) liberar la mesa automáticamente cuando la orden pasa a `'entregado' + 'pagado'` o `'cancelado'`)*

---

## 5. Archivos del Frontend Angular a Crear y Modificar en Fase 3

### 5.1 Mapa de Salón y Mesas QR (`/tables`)
1. **`src/app/core/api/tables.api.ts` y `src/app/core/services/tables.service.ts`:**
   - Carga reactiva de `zonas` y `mesas` + suscripción Realtime a `public.mesas`.
   - Generador de URL QR por mesa (`${origin}/menu?mesa=${mesa.token_qr}`) reutilizando el componente de QR de [home](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/src/app/pages/home/home.html).
2. **`src/app/pages/tables/tables-floor-map.ts` (ruta `/tables` protegida por `privateGuard`):**
   - Vista por pestañas de zona (`Salón Principal`, `Terraza`, `Barra`), tarjetas con semáforo de estado (`Disponible` verde, `Ocupada` ámbar con monto y minutos abiertos, `Cuenta pedida` rojo), clic directo para abrir nueva comanda en esa mesa o ir a `/orders/:orden_actual_id`, y modal de administración de mesas/descarga de QRs para `admin`/`gerente`.
3. **Integración en Menú Público y POS:**
   - [public-menu.ts](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/src/app/pages/public-menu/public-menu.ts#L93-L97): leer `params.get('mesa')`; si existe, llamar `resolver_mesa_por_token_qr` y guardar señal `detectedQrTable`.
   - [public-checkout.ts](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/src/app/pages/public-menu/components/public-checkout/public-checkout.ts): si `detectedQrTable()` está presente, fijar automáticamente servicio `En mesa`, prellenar `mesa_id` + `numero_mesa = nombre_visible` (solo lectura) y saltar directo a revisión/confirmación.
   - [cart.ts](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/src/app/pages/orders/new-order/cart/cart.ts): reemplazar texto libre de mesa por selector visual de `mesas` disponibles/ocupadas.

### 5.2 Pantalla KDS en Tiempo Real (`/kds`)
1. **`src/app/core/services/kds.service.ts` y `src/app/pages/kds/kds-board.ts` (ruta `/kds`):**
   - Filtro superior por estación (`Todas`, `Parrilla y Carbón`, `Cocina y Guarniciones`, `Barra y Bebidas`).
   - Tarjetas agrupadas por orden/mesa desde `v_cola_kds` con alerta cromática de SLA (`< 10 min` normal, `10–18 min` ámbar, `> 18 min` rojo parpadeante), sonido al entrar nuevo ítem por Realtime en `order_items`, y botones táctiles grandes (`Iniciar Preparación` -> `Marcar Listo`) conectados a `actualizar_estado_kds_item`.

### 5.3 Conexión del Pipeline Hexagonal de Tickets (`ADR-009`) con la Cola `public.tickets`
1. **`src/app/features/tickets/services/ticket-queue.service.ts` (Nuevo orquestador de cola):**
   - Protegido con `if (!isPlatformBrowser(this.platformId)) return;`.
   - Permite activar en cualquier tablet/celular Android de Caja o Cocina el interruptor **"Estación Auto-Impresora Activa"** (eligiendo estación y perfil `pos58` / `pos80`).
   - Se suscribe a `supabase_realtime` (`INSERT` sobre `public.tickets`) -> invoca `reclamar_tickets_impresion` -> obtiene el `PrintableOrder` mediante `SupabaseOrderRepository` (`src/app/features/tickets/infrastructure/repositories/supabase-order.repository.ts`, añadiendo filtro opcional por `estacion_cocina_id` cuando es comanda de área) -> imprime por `TicketService` (`BluetoothDeviceService` o `RawBtPrinterAdapter`) -> invoca `confirmar_ticket_impreso(ticket.id, true)`.
   - Además, cuando un usuario imprime manualmente desde [ticket-print.component.ts](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/src/app/features/tickets/components/ticket-print.component.ts#L88-L99), marca también como impreso cualquier ticket pendiente asociado a esa `order_id`.

---

## 6. Criterios de Verificación de Fase 3 (`Done`)

1. **Suite pgTAP `supabase/tests/database/f3_mesas_kds_y_cola_impresion.test.sql`:**
   - `resolver_mesa_por_token_qr` devuelve datos de la mesa para `anon` con token válido y `TABLE_NOT_FOUND` para tokens inválidos o mesas inactivas, mientras `SELECT * FROM public.mesas` como `anon` falla con `42501`.
   - Dos sesiones concurrentes llamando `reclamar_tickets_impresion` reciben conjuntos disjuntos de tickets (`0` impresiones duplicadas gracias a `SKIP LOCKED`).
   - Al marcar el último ítem de una orden como `'listo'` en `actualizar_estado_kds_item`, se emite automáticamente evento `'comanda_lista_cocina'` en `eventos_pedido`.
2. **Prueba E2E en dispositivos:** Comanda creada en celular de mesero -> aparece en `< 1s` en `/kds` en Parrilla, dispara impresión térmica automática y deja `tickets.impreso = true, estado_impresion = 'impreso'`.
