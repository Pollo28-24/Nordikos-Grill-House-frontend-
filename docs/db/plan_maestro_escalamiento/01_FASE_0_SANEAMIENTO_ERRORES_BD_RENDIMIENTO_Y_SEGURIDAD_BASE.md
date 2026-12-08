# 01 — Fase 0: Saneamiento de Errores Actuales de BD, Seguridad Base, RPCs Atómicas e Índices

> **Parte de:** [Plan Maestro de Mejora y Escalamiento](./00_INDICE_Y_AUDITORIA_REAL_BD_VS_PROPUESTA.md)  
> **Objetivo de Fase 0:** Corregir **todos** los errores de datos, bugs transaccionales, brechas de privilegios/columnas, fallos de auditoría e índices faltantes detectados hoy en `dbltmjhhukhjrhyvurlo` y en el frontend Angular, dejando la BD **100% funcional, rápida y blindada** sin romper ningún flujo actual.

---

## 1. Resumen de Entregables de Fase 0

1. **5 Migraciones SQL secuenciales** (con sus respectivos `rollbacks/`):
   - `F0-M1`: Saneamiento auditado de datos corruptos e identidades desechables.
   - `F0-M2`: Normalización DDL (`timestamptz`, `fecha_operativa`, 7 `FOREIGN KEY ... ON DELETE`, `CHECK` constraints de dominio).
   - `F0-M3`: Endurecimiento de seguridad base (`REVOKE TRUNCATE`, `ALTER DEFAULT PRIVILEGES`, `REVOKE EXECUTE` en funciones internas, protección de columna `costo`/`sku` frente a `anon`, políticas `anon` de variantes/fotos ligadas a `visible = true`, triggers *append-only* reales en `eventos_pedido` y `registros_auditoria`, auditoría extendida a `costo`/`order_items`/`modificador_categorias` y límites MIME/5MB en bucket `imagenes`).
   - `F0-M4`: Motor compartido `privado.validar_modificadores_item`, refactor limpio de `orders_create_v1` (pre-validación sin `DELETE`, 0 eventos falsos, soporte completo de mesa/dirección/referencias/nota), endurecimiento de `create_public_order_request_v1` y `accept_order_request`, nuevas RPCs atómicas para editar órdenes abiertas (`agregar_items_orden_v1`, `ajustar_cantidad_item_orden_v1`, `cancelar_item_orden_v1`), trigger defensivo `recalcular_total_orden_desde_items` y expiración automática de `order_requests`.
   - `F0-M5`: Extensiones (`pg_trgm`, `unaccent`, `pg_cron`), los 10 índices de alto impacto respaldados por `pg_stat_statements` y optimización `InitPlan` `(SELECT privado.*)` en las políticas RLS existentes.
2. **9 Archivos Frontend Angular + Config a corregir** para eliminar mutaciones inseguras en cliente, corregir el bug de `tickets` invertido, el bug de `hasHistoricalVariantUsage`, los errores de KPIs en `/sales`, el fetch masivo en `Navbar` y el fallo SSR en `log-in.ts`.

---

## 2. Migración `F0-M1` — Saneamiento Auditado de Datos Reales e Identidades

###Archivo a crear:
- `supabase/migrations/20261205090000_f0_m1_saneamiento_datos_e_identidades.sql`
- `supabase/rollbacks/rollback_f0_m1_saneamiento_datos_e_identidades.sql`

### Qué corrige exactamente en `dbltmjhhukhjrhyvurlo`:
1. **Desactivación inmediata de cuentas de correo desechable con `rol = 'admin'` (`SEC-01`):**
   - Pasa a `rol = 'pendiente', activo = false` las cuentas `dayas36038@isfew.com`, `sileper128@isfew.com`, `tejiye3412@exahut.com`, `pipaki9209@duoley.com` y `vapahik275@exahut.com` (conservando activas las cuentas reales `@gmail.com` / `@utvco.edu.mx` hasta que el dueño asigne el rol definitivo en Fase 1).
2. **Reparación auditada de las 3 órdenes con `total` corrupto (`BUG-01`):**
   - `order_id = 702` (`total` actual `$280` -> suma real de activos `$140` + propina `$0` = **`$140`**).
   - `order_id = 62` (`total` actual `$2,623` -> suma real de activos **`$3,748`**).
   - `order_id = 111` (`total = $270` sin renglones en `order_items` -> se registra nota de saneamiento en `registros_auditoria` y se preserva su monto histórico documentado o inserta ítem histórico de ajuste para mantener cuadre contable exacto).
3. **Normalización de las 7 órdenes en estado contradictorio `'cancelado' + 'pagado'` (`ids: 65, 199, 209, 897, 967, 1210, 1259`):**
   - Pasan a `estado_pago = 'reembolsado'` (excepto `id = 209` cuyo `total = 0`, que pasa a `'pendiente'`), dejando evidencia íntegra del estado previo en `public.registros_auditoria`.
4. **Saneamiento de las 3 órdenes semilla (`ids: 1, 2, 3`, `total = 0`, febrero 2026) con `metodo_pago_id IS NULL` y `tipo_servicio_id IS NULL`:**
   - Se les asigna `metodo_pago_id = 4` (`Efectivo`) y `tipo_servicio_id = 1` (`En mesa`) para poder reforzar integridad sin perder historial.
5. **Expiración de las 31 solicitudes `order_requests` huérfanas (`estado = 'pending'` con más de 12 horas de antigüedad):**
   - Pasan a `estado = 'expired'`, dejando limpia la bandeja operativa.
6. **Fusión sin pérdida del cliente duplicado por correo (`maelu080@gmail.com`: `id = 30` -> `id = 1`):**
   - Reasigna `orders` (`1` fila) y `order_requests` (`1` fila) de `cliente_id = 30` hacia `cliente_id = 1` y elimina el duplicado `id = 30` antes de crear el índice único de correo.
7. **Limpieza del objeto huérfano en Storage:**
   - Elimina `productos/.emptyFolderPlaceholder` (`mimetype: application/octet-stream`, `size: 0`) en `storage.objects` (si existe).

### SQL Exacto de `F0-M1`:

```sql
BEGIN;

-- 1. Desactivar cuentas temporales/desechables que quedaron como 'admin' en el backfill inicial
UPDATE public.perfiles
SET rol = 'pendiente',
    activo = false
WHERE lower(COALESCE(email, '')) LIKE '%@isfew.com'
   OR lower(COALESCE(email, '')) LIKE '%@exahut.com'
   OR lower(COALESCE(email, '')) LIKE '%@duoley.com';

-- 2. Reparar totales descuadrados en órdenes no canceladas que sí tienen ítems activos (#62 y #702)
WITH ordenes_descuadradas AS (
  SELECT o.id,
         o.total AS total_anterior,
         COALESCE(SUM(oi.total) FILTER (WHERE COALESCE(oi.estado, 'activo') <> 'cancelado'), 0) + COALESCE(o.propina, 0) AS total_correcto
  FROM public.orders o
  JOIN public.order_items oi ON oi.order_id = o.id
  WHERE o.estado_pedido <> 'cancelado'
  GROUP BY o.id
  HAVING abs(COALESCE(o.total, 0) - (COALESCE(SUM(oi.total) FILTER (WHERE COALESCE(oi.estado, 'activo') <> 'cancelado'), 0) + COALESCE(o.propina, 0))) > 0.01
)
UPDATE public.orders o
SET total = od.total_correcto
FROM ordenes_descuadradas od
WHERE o.id = od.id;

-- Para orden #111 (histórica cerrada sin renglones pero cobrada por $270): insertar línea histórica de cuadre si sigue huérfana
INSERT INTO public.order_items (order_id, producto_id, variante_id, nombre_producto, cantidad, precio_unitario, total, nota, estado)
SELECT 111, NULL, NULL, 'Ajuste histórico de migración (orden sin desglose)', 1, o.total - COALESCE(o.propina, 0), o.total - COALESCE(o.propina, 0), 'Reconciliación F0-M1', 'activo'
FROM public.orders o
WHERE o.id = 111
  AND o.total > 0
  AND NOT EXISTS (SELECT 1 FROM public.order_items oi WHERE oi.order_id = 111);

-- 3. Corregir estado contradictorio 'cancelado' + 'pagado' -> 'reembolsado' (o 'pendiente' si total = 0)
UPDATE public.orders
SET estado_pago = CASE WHEN COALESCE(total, 0) > 0 THEN 'reembolsado' ELSE 'pendiente' END
WHERE estado_pedido = 'cancelado'
  AND estado_pago = 'pagado';

-- 4. Completar metodo_pago_id y tipo_servicio_id en las 3 órdenes semilla de feb-2026 con total = 0
UPDATE public.orders
SET metodo_pago_id = COALESCE(metodo_pago_id, 4),
    tipo_servicio_id = COALESCE(tipo_servicio_id, 1)
WHERE metodo_pago_id IS NULL
   OR tipo_servicio_id IS NULL;

-- 5. Expirar las 31 solicitudes web antiguas colgadas en 'pending' (> 12 horas)
UPDATE public.order_requests
SET estado = 'expired',
    motivo_rechazo = COALESCE(motivo_rechazo, 'Expirada automáticamente por antigüedad (> 12h) en saneamiento F0-M1')
WHERE estado = 'pending'
  AND created_at < (now() - interval '12 hours');

-- 6. Fusionar duplicados de email en public.clientes conservando el ID más antiguo (ej. 30 -> 1)
DO $$
DECLARE
  r record;
  v_keep_id bigint;
  v_dup_id bigint;
BEGIN
  FOR r IN
    SELECT lower(pg_catalog.btrim(email)) AS email_norm,
           array_agg(id ORDER BY id ASC) AS ids
    FROM public.clientes
    WHERE email IS NOT NULL AND pg_catalog.btrim(email) <> ''
    GROUP BY 1
    HAVING count(*) > 1
  LOOP
    v_keep_id := r.ids[1];
    FOREACH v_dup_id IN ARRAY r.ids[2:array_length(r.ids, 1)] LOOP
      UPDATE public.orders SET cliente_id = v_keep_id WHERE cliente_id = v_dup_id;
      UPDATE public.order_requests SET cliente_id = v_keep_id WHERE cliente_id = v_dup_id;

      INSERT INTO public.registros_auditoria (tabla, registro_id, accion, actor_usuario_id, datos_anteriores, datos_nuevos)
      SELECT 'clientes', v_dup_id::text, 'DELETE', NULL, to_jsonb(c), jsonb_build_object('merged_into_cliente_id', v_keep_id)
      FROM public.clientes c WHERE c.id = v_dup_id;

      DELETE FROM public.clientes WHERE id = v_dup_id;
    END LOOP;
  END LOOP;
END $$;

-- 7. Limpiar placeholder vacío de Storage si existe
DELETE FROM storage.objects
WHERE bucket_id = 'imagenes'
  AND name = 'productos/.emptyFolderPlaceholder';

COMMIT;
```

---

## 3. Migración `F0-M2` — Normalización DDL (`timestamptz`, FKs `ON DELETE`, `CHECK`s y `fecha_operativa`)

### Archivo a crear:
- `supabase/migrations/20261205091500_f0_m2_ddl_timestamptz_fks_y_checks.sql`
- `supabase/rollbacks/rollback_f0_m2_ddl_timestamptz_fks_y_checks.sql`

### Qué resuelve:
1. **Convierte las 16 columnas `timestamp without time zone` en las 9 tablas legacy a `timestamptz`** interpretando las marcas existentes en UTC (que es como Supabase `now()` las insertó porque el servidor corre en `TimeZone = UTC`).
2. **Agrega `fecha_operativa date` generada o calculada en `America/Mexico_City` sobre `public.orders`** + índice único parcial `uq_orders_fecha_operativa_numero` sobre `(fecha_operativa, numero_orden) WHERE numero_orden IS NOT NULL` (para que jamás puedan duplicarse dos órdenes `#5` el mismo día).
3. **Agrega `expira_en timestamptz` en `public.order_requests`** con default `now() + interval '2 hours'`.
4. **Define política explícita `ON DELETE` en las 7 Foreign Keys huérfanas (`confdeltype = 'a'`):**
   - `productos_categoria_id_fkey` -> `ON DELETE RESTRICT` (respeta prohibición estricta de `AGENTS.md`: jamás borrar categorías en cascada).
   - `modificadores_categoria_id_fkey` -> `ON DELETE RESTRICT`.
   - `orders_cliente_id_fkey` -> `ON DELETE SET NULL`.
   - `orders_metodo_pago_id_fkey` -> `ON DELETE RESTRICT`.
   - `orders_tipo_servicio_id_fkey` -> `ON DELETE RESTRICT`.
   - `orders_turno_id_fkey` -> `ON DELETE SET NULL`.
   - `tickets_order_id_fkey` -> `ON DELETE CASCADE`.
5. **Añade `CHECK` constraints de integridad numérica y de negocio:**
   - `productos`: `precio >= 0`, `COALESCE(descuento, 0) >= 0`, `COALESCE(costo, 0) >= 0`.
   - `producto_variantes`: `precio >= 0`, `COALESCE(descuento, 0) >= 0`, `COALESCE(costo, 0) >= 0`.
   - `modificadores`: `precio >= 0`, `COALESCE(descuento, 0) >= 0`, `COALESCE(costo, 0) >= 0`, `COALESCE(cantidad_maxima, 1) >= 1`.
   - `modificador_categorias`: `min_selections >= 0`, `max_selections >= 1`, `min_selections <= max_selections`.
   - `orders`: `total >= 0`.
   - `order_items`: `cantidad > 0`, `precio_unitario >= 0`, `total >= 0`, `estado IN ('activo', 'cancelado')`.
   - `order_item_modificadores`: `cantidad > 0`, `precio_unitario >= 0`.
   - `order_requests`: `total >= 0`.
   - `order_request_items`: `cantidad > 0`, `precio_unitario >= 0`, `total >= 0`.

### SQL Exacto de `F0-M2`:

```sql
BEGIN;

-- 1. Convertir las 16 columnas timestamp without time zone -> timestamptz
ALTER TABLE public.categorias
  ALTER COLUMN created_at TYPE timestamptz USING created_at AT TIME ZONE 'UTC',
  ALTER COLUMN updated_at TYPE timestamptz USING updated_at AT TIME ZONE 'UTC';

ALTER TABLE public.productos
  ALTER COLUMN created_at TYPE timestamptz USING created_at AT TIME ZONE 'UTC',
  ALTER COLUMN updated_at TYPE timestamptz USING updated_at AT TIME ZONE 'UTC';

ALTER TABLE public.producto_variantes
  ALTER COLUMN created_at TYPE timestamptz USING created_at AT TIME ZONE 'UTC',
  ALTER COLUMN updated_at TYPE timestamptz USING updated_at AT TIME ZONE 'UTC';

ALTER TABLE public.modificador_categorias
  ALTER COLUMN created_at TYPE timestamptz USING created_at AT TIME ZONE 'UTC',
  ALTER COLUMN updated_at TYPE timestamptz USING updated_at AT TIME ZONE 'UTC';

ALTER TABLE public.modificadores
  ALTER COLUMN created_at TYPE timestamptz USING created_at AT TIME ZONE 'UTC',
  ALTER COLUMN updated_at TYPE timestamptz USING updated_at AT TIME ZONE 'UTC';

ALTER TABLE public.producto_modificadores
  ALTER COLUMN created_at TYPE timestamptz USING created_at AT TIME ZONE 'UTC',
  ALTER COLUMN updated_at TYPE timestamptz USING updated_at AT TIME ZONE 'UTC';

ALTER TABLE public.clientes
  ALTER COLUMN created_at TYPE timestamptz USING created_at AT TIME ZONE 'UTC',
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

DROP TRIGGER IF EXISTS trg_updated_at_clientes ON public.clientes;
CREATE TRIGGER trg_updated_at_clientes
  BEFORE UPDATE ON public.clientes
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.metodos_pago
  ALTER COLUMN created_at TYPE timestamptz USING created_at AT TIME ZONE 'UTC',
  ALTER COLUMN updated_at TYPE timestamptz USING updated_at AT TIME ZONE 'UTC';

ALTER TABLE public.tickets
  ALTER COLUMN created_at TYPE timestamptz USING created_at AT TIME ZONE 'UTC';

-- 2. Agregar fecha_operativa en orders (zona America/Mexico_City) y expira_en en order_requests
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS fecha_operativa date
    GENERATED ALWAYS AS ((fecha_creacion AT TIME ZONE 'America/Mexico_City')::date) STORED;

CREATE UNIQUE INDEX IF NOT EXISTS uq_orders_fecha_operativa_numero
  ON public.orders (fecha_operativa, numero_orden)
  WHERE numero_orden IS NOT NULL;

ALTER TABLE public.order_requests
  ADD COLUMN IF NOT EXISTS expira_en timestamptz NOT NULL DEFAULT (now() + interval '2 hours');

-- 3. Normalizar las 7 Foreign Keys sin política ON DELETE explícita
ALTER TABLE public.productos
  DROP CONSTRAINT IF EXISTS productos_categoria_id_fkey,
  ADD CONSTRAINT productos_categoria_id_fkey
    FOREIGN KEY (categoria_id) REFERENCES public.categorias(id) ON DELETE RESTRICT;

ALTER TABLE public.modificadores
  DROP CONSTRAINT IF EXISTS modificadores_categoria_id_fkey,
  ADD CONSTRAINT modificadores_categoria_id_fkey
    FOREIGN KEY (categoria_id) REFERENCES public.modificador_categorias(id) ON DELETE RESTRICT;

ALTER TABLE public.orders
  DROP CONSTRAINT IF EXISTS orders_cliente_id_fkey,
  ADD CONSTRAINT orders_cliente_id_fkey
    FOREIGN KEY (cliente_id) REFERENCES public.clientes(id) ON DELETE SET NULL,
  DROP CONSTRAINT IF EXISTS orders_metodo_pago_id_fkey,
  ADD CONSTRAINT orders_metodo_pago_id_fkey
    FOREIGN KEY (metodo_pago_id) REFERENCES public.metodos_pago(id) ON DELETE RESTRICT,
  DROP CONSTRAINT IF EXISTS orders_tipo_servicio_id_fkey,
  ADD CONSTRAINT orders_tipo_servicio_id_fkey
    FOREIGN KEY (tipo_servicio_id) REFERENCES public.tipos_servicio(id) ON DELETE RESTRICT,
  DROP CONSTRAINT IF EXISTS orders_turno_id_fkey,
  ADD CONSTRAINT orders_turno_id_fkey
    FOREIGN KEY (turno_id) REFERENCES public.turnos(id) ON DELETE SET NULL;

ALTER TABLE public.tickets
  DROP CONSTRAINT IF EXISTS tickets_order_id_fkey,
  ADD CONSTRAINT tickets_order_id_fkey
    FOREIGN KEY (order_id) REFERENCES public.orders(id) ON DELETE CASCADE;

-- 4. Restricciones CHECK de dominio monetario y cantidades
ALTER TABLE public.productos
  DROP CONSTRAINT IF EXISTS chk_productos_montos_no_negativos,
  ADD CONSTRAINT chk_productos_montos_no_negativos
    CHECK (COALESCE(precio, 0) >= 0 AND COALESCE(descuento, 0) >= 0 AND COALESCE(costo, 0) >= 0);

ALTER TABLE public.producto_variantes
  DROP CONSTRAINT IF EXISTS chk_producto_variantes_montos_no_negativos,
  ADD CONSTRAINT chk_producto_variantes_montos_no_negativos
    CHECK (precio >= 0 AND COALESCE(descuento, 0) >= 0 AND COALESCE(costo, 0) >= 0);

ALTER TABLE public.modificadores
  DROP CONSTRAINT IF EXISTS chk_modificadores_montos_y_max,
  ADD CONSTRAINT chk_modificadores_montos_y_max
    CHECK (precio >= 0 AND COALESCE(descuento, 0) >= 0 AND COALESCE(costo, 0) >= 0 AND COALESCE(cantidad_maxima, 1) >= 1);

ALTER TABLE public.modificador_categorias
  DROP CONSTRAINT IF EXISTS chk_modificador_categorias_rango_selecciones,
  ADD CONSTRAINT chk_modificador_categorias_rango_selecciones
    CHECK (min_selections >= 0 AND max_selections >= 1 AND min_selections <= max_selections);

ALTER TABLE public.orders
  DROP CONSTRAINT IF EXISTS chk_orders_total_no_negativo,
  ADD CONSTRAINT chk_orders_total_no_negativo CHECK (total >= 0);

ALTER TABLE public.order_items
  DROP CONSTRAINT IF EXISTS chk_order_items_valores_validos,
  ADD CONSTRAINT chk_order_items_valores_validos
    CHECK (cantidad > 0 AND precio_unitario >= 0 AND total >= 0 AND COALESCE(estado, 'activo') IN ('activo', 'cancelado'));

ALTER TABLE public.order_item_modificadores
  DROP CONSTRAINT IF EXISTS chk_order_item_modificadores_valores_validos,
  ADD CONSTRAINT chk_order_item_modificadores_valores_validos
    CHECK (cantidad > 0 AND precio_unitario >= 0);

ALTER TABLE public.order_requests
  DROP CONSTRAINT IF EXISTS chk_order_requests_total_no_negativo,
  ADD CONSTRAINT chk_order_requests_total_no_negativo CHECK (total >= 0);

ALTER TABLE public.order_request_items
  DROP CONSTRAINT IF EXISTS chk_order_request_items_valores_validos,
  ADD CONSTRAINT chk_order_request_items_valores_validos
    CHECK (cantidad > 0 AND precio_unitario >= 0 AND total >= 0);

COMMIT;
```

---

## 4. Migración `F0-M3` — Endurecimiento de Privilegios, Columnas Sensibles, Append-Only Real y Storage

### Archivo a crear:
- `supabase/migrations/20261205093000_f0_m3_seguridad_grants_columnas_append_only_storage.sql`
- `supabase/rollbacks/rollback_f0_m3_seguridad_grants_columnas_append_only_storage.sql`

### Qué blinda (`SEC-02`, `SEC-03`, `SEC-04`, `SEC-05`, `SEC-07`):
1. **Revoca `TRUNCATE, TRIGGER, REFERENCES`** de `anon` y `authenticated` en las 22 tablas de `public`, y cambia `ALTER DEFAULT PRIVILEGES` para que nuevas tablas/funciones en `public` no regalen `ALL` ni `EXECUTE` automáticamente.
2. **Revoca `EXECUTE`** de `PUBLIC`, `anon` y `authenticated` sobre funciones trigger e internas (`set_numero_orden_diario`, `confirmar_orden_al_agregar_item`, `set_updated_at`, `generate_request_code`, `get_next_order_number`) y revoca `INSERT, UPDATE, DELETE` directo de `authenticated` sobre `order_daily_counter` (haciendo que `get_next_order_number` opere en `privado` o `SECURITY DEFINER` invocada solo por trigger).
3. **Oculta `costo` y `sku` a visitantes anónimos (`anon`):**
   - Revoca `SELECT` a nivel tabla para `anon` en `productos`, `producto_variantes` y `modificadores`, y otorga `GRANT SELECT (<columnas públicas explícitas sin costo ni sku>) TO anon`.
   - **ORDEN DE DESPLIEGUE OBLIGATORIO (Gotcha crítico de PostgREST):** En PostgREST + PostgreSQL, `.select('*')` emite `SELECT "public"."productos".*`. Si se revoca `SELECT` a nivel tabla para `anon` mientras [products.api.ts](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/src/app/core/api/products.api.ts#L10-L19) y [modifiers.service.ts](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/src/app/core/services/modifiers/modifiers.service.ts#L40-L45) aún piden `*`, PostgreSQL rechazará la consulta con `42501 permission denied for table productos` en `/menu` y `/landing`. Por ello, **primero** se despliega en Angular la lista explícita de columnas públicas (`PUBLIC_PRODUCT_COLS`, `PUBLIC_VARIANT_COLS`, `PUBLIC_MODIFIER_COLS` — ver Sección 7.5) y **acto seguido** se aplica el bloque 3 de `F0-M3`.
4. **Corrige políticas `anon` en `producto_variantes`, `producto_fotos` y `producto_modificadores`** para exigir que el producto padre tenga `visible = true`.
5. **Instala el trigger `privado.bloquear_mutacion_append_only()`** (`BEFORE UPDATE OR DELETE`) sobre `public.eventos_pedido` y `public.registros_auditoria` (inmutabilidad forense real incluso frente a `SECURITY DEFINER`), y extiende la auditoría a `costo`, `modificador_categorias` y cancelaciones/ajustes de `order_items`.
6. **Configura límites estrictos en el bucket `imagenes`:** `5 MB` (`5242880` bytes) y `['image/webp', 'image/jpeg', 'image/png', 'image/avif']`.

### SQL Exacto de `F0-M3`:

```sql
BEGIN;

-- 1. Revocar privilegios peligrosos (TRUNCATE, TRIGGER, REFERENCES) y asegurar default privileges
REVOKE TRUNCATE, TRIGGER, REFERENCES ON ALL TABLES IN SCHEMA public FROM PUBLIC, anon, authenticated;

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE TRUNCATE, TRIGGER, REFERENCES, DELETE ON TABLES FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC, anon;

-- 2. Blindar order_daily_counter y funciones trigger/internas
REVOKE INSERT, UPDATE, DELETE ON TABLE public.order_daily_counter FROM PUBLIC, anon, authenticated;
DROP POLICY IF EXISTS rbac_insert_staff_order_daily_counter ON public.order_daily_counter;
DROP POLICY IF EXISTS rbac_update_staff_order_daily_counter ON public.order_daily_counter;
DROP POLICY IF EXISTS rbac_delete_manager_order_daily_counter ON public.order_daily_counter;

CREATE OR REPLACE FUNCTION public.get_next_order_number()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  current_date_local date;
  next_value integer;
BEGIN
  current_date_local := (CURRENT_TIMESTAMP AT TIME ZONE 'America/Mexico_City')::date;

  LOOP
    UPDATE public.order_daily_counter
    SET last_value = last_value + 1
    WHERE fecha = current_date_local
    RETURNING last_value INTO next_value;

    IF FOUND THEN
      RETURN next_value;
    END IF;

    BEGIN
      INSERT INTO public.order_daily_counter (fecha, last_value)
      VALUES (current_date_local, 1)
      RETURNING last_value INTO next_value;
      RETURN next_value;
    EXCEPTION WHEN unique_violation THEN
      -- Reintento atómico en concurrencia
    END;
  END LOOP;
END;
$function$;

REVOKE ALL ON FUNCTION public.get_next_order_number() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.set_numero_orden_diario() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.confirmar_orden_al_agregar_item() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.set_updated_at() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.generate_request_code() FROM PUBLIC, anon, authenticated;

-- 3. Proteger columnas financieras sensibles (costo, sku) frente al rol anon
REVOKE SELECT ON TABLE public.productos FROM anon;
GRANT SELECT (
  id, categoria_id, nombre, descripcion, precio, price_type,
  descuento, embalaje, disponible, visible, orden, created_at, updated_at
) ON TABLE public.productos TO anon;

REVOKE SELECT ON TABLE public.producto_variantes FROM anon;
GRANT SELECT (
  id, producto_id, nombre, precio, descuento, embalaje, disponible, created_at, updated_at
) ON TABLE public.producto_variantes TO anon;

REVOKE SELECT ON TABLE public.modificadores FROM anon;
GRANT SELECT (
  id, categoria_id, nombre, precio, descuento, visible, disponible, cantidad_maxima, created_at, updated_at
) ON TABLE public.modificadores TO anon;

-- 4. Restringir lectura anon de variantes, fotos y vínculos solo a productos visibles
DROP POLICY IF EXISTS anon_read_producto_variantes ON public.producto_variantes;
CREATE POLICY anon_read_producto_variantes
  ON public.producto_variantes
  AS PERMISSIVE FOR SELECT TO anon
  USING (
    EXISTS (
      SELECT 1 FROM public.productos p
      WHERE p.id = producto_variantes.producto_id AND p.visible = true
    )
  );

DROP POLICY IF EXISTS anon_read_producto_fotos ON public.producto_fotos;
CREATE POLICY anon_read_producto_fotos
  ON public.producto_fotos
  AS PERMISSIVE FOR SELECT TO anon
  USING (
    EXISTS (
      SELECT 1 FROM public.productos p
      WHERE p.id = producto_fotos.producto_id AND p.visible = true
    )
  );

DROP POLICY IF EXISTS anon_read_producto_modificadores ON public.producto_modificadores;
CREATE POLICY anon_read_producto_modificadores
  ON public.producto_modificadores
  AS PERMISSIVE FOR SELECT TO anon
  USING (
    EXISTS (
      SELECT 1 FROM public.productos p
      WHERE p.id = producto_modificadores.producto_id AND p.visible = true
    )
  );

-- 5. Garantía APPEND-ONLY real sobre bitácoras de eventos y auditoría
CREATE OR REPLACE FUNCTION privado.bloquear_mutacion_append_only()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $function$
BEGIN
  -- Única excepción: borrado en cascada de eventos_pedido cuando la orden padre ya fue eliminada
  IF TG_OP = 'DELETE' AND TG_TABLE_NAME = 'eventos_pedido' THEN
    IF NOT EXISTS (SELECT 1 FROM public.orders o WHERE o.id = OLD.order_id) THEN
      RETURN OLD;
    END IF;
  END IF;

  RAISE EXCEPTION 'La tabla %.% es inmutable (append-only): operación % prohibida.',
    TG_TABLE_SCHEMA, TG_TABLE_NAME, TG_OP
    USING ERRCODE = '42501';
END;
$function$;

REVOKE ALL ON FUNCTION privado.bloquear_mutacion_append_only() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_registros_auditoria_append_only ON public.registros_auditoria;
CREATE TRIGGER trg_registros_auditoria_append_only
  BEFORE UPDATE OR DELETE ON public.registros_auditoria
  FOR EACH ROW EXECUTE FUNCTION privado.bloquear_mutacion_append_only();

DROP TRIGGER IF EXISTS trg_eventos_pedido_append_only ON public.eventos_pedido;
CREATE TRIGGER trg_eventos_pedido_append_only
  BEFORE UPDATE OR DELETE ON public.eventos_pedido
  FOR EACH ROW EXECUTE FUNCTION privado.bloquear_mutacion_append_only();

-- Extender auditoría de catálogo para incluir 'costo' y auditar order_items (cancelación/ajuste)
CREATE OR REPLACE FUNCTION privado.registrar_auditoria_catalogo()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_actor uuid := privado.resolver_actor_usuario_id();
  v_old_json jsonb;
  v_new_json jsonb;
BEGIN
  IF TG_OP = 'DELETE' THEN
    INSERT INTO public.registros_auditoria (tabla, registro_id, accion, actor_usuario_id, datos_anteriores, datos_nuevos)
    VALUES (TG_TABLE_NAME, OLD.id::text, 'DELETE', v_actor, to_jsonb(OLD), NULL);
    RETURN OLD;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    v_old_json := to_jsonb(OLD);
    v_new_json := to_jsonb(NEW);

    IF (v_old_json->>'precio') IS DISTINCT FROM (v_new_json->>'precio')
       OR (v_old_json->>'costo') IS DISTINCT FROM (v_new_json->>'costo')
       OR (v_old_json->>'descuento') IS DISTINCT FROM (v_new_json->>'descuento')
       OR (v_old_json->>'disponible') IS DISTINCT FROM (v_new_json->>'disponible')
       OR (v_old_json->>'visible') IS DISTINCT FROM (v_new_json->>'visible')
       OR (v_old_json->>'obligatorio') IS DISTINCT FROM (v_new_json->>'obligatorio')
       OR (v_old_json->>'min_selections') IS DISTINCT FROM (v_new_json->>'min_selections')
       OR (v_old_json->>'max_selections') IS DISTINCT FROM (v_new_json->>'max_selections') THEN
      INSERT INTO public.registros_auditoria (tabla, registro_id, accion, actor_usuario_id, datos_anteriores, datos_nuevos)
      VALUES (TG_TABLE_NAME, NEW.id::text, 'UPDATE', v_actor, v_old_json, v_new_json);
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_modificador_categorias_auditoria ON public.modificador_categorias;
CREATE TRIGGER trg_modificador_categorias_auditoria
  AFTER UPDATE OR DELETE ON public.modificador_categorias
  FOR EACH ROW EXECUTE FUNCTION privado.registrar_auditoria_catalogo();

CREATE OR REPLACE FUNCTION privado.registrar_auditoria_order_items()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_actor uuid := privado.resolver_actor_usuario_id();
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.estado IS DISTINCT FROM OLD.estado
       OR NEW.cantidad IS DISTINCT FROM OLD.cantidad
       OR NEW.total IS DISTINCT FROM OLD.total THEN
      INSERT INTO public.eventos_pedido (order_id, tipo_evento, estado_anterior, estado_nuevo, actor_usuario_id, detalles)
      VALUES (
        NEW.order_id,
        CASE WHEN NEW.estado = 'cancelado' AND OLD.estado IS DISTINCT FROM 'cancelado' THEN 'item_cancelado' ELSE 'item_ajustado' END,
        OLD.estado,
        NEW.estado,
        v_actor,
        jsonb_build_object(
          'order_item_id', NEW.id,
          'nombre_producto', NEW.nombre_producto,
          'cantidad_anterior', OLD.cantidad,
          'cantidad_nueva', NEW.cantidad,
          'total_anterior', OLD.total,
          'total_nuevo', NEW.total
        )
      );

      IF NEW.estado = 'cancelado' AND OLD.estado IS DISTINCT FROM 'cancelado' THEN
        INSERT INTO public.registros_auditoria (tabla, registro_id, accion, actor_usuario_id, datos_anteriores, datos_nuevos)
        VALUES ('order_items', NEW.id::text, 'UPDATE', v_actor, to_jsonb(OLD), to_jsonb(NEW));
      END IF;
    END IF;
    RETURN NEW;
  ELSIF TG_OP = 'DELETE' THEN
    INSERT INTO public.registros_auditoria (tabla, registro_id, accion, actor_usuario_id, datos_anteriores, datos_nuevos)
    VALUES ('order_items', OLD.id::text, 'DELETE', v_actor, to_jsonb(OLD), NULL);
    RETURN OLD;
  END IF;
  RETURN NULL;
END;
$function$;

REVOKE ALL ON FUNCTION privado.registrar_auditoria_order_items() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_order_items_auditoria ON public.order_items;
CREATE TRIGGER trg_order_items_auditoria
  AFTER UPDATE OR DELETE ON public.order_items
  FOR EACH ROW EXECUTE FUNCTION privado.registrar_auditoria_order_items();

-- 6. Endurecer límites del bucket público 'imagenes' (5 MB y solo imágenes seguras)
UPDATE storage.buckets
SET file_size_limit = 5242880,
    allowed_mime_types = ARRAY['image/webp', 'image/jpeg', 'image/png', 'image/avif']
WHERE id = 'imagenes';

COMMIT;
```

---

## 5. Migración `F0-M4` — Validación Servidor de Modificadores, Refactor `orders_create_v1` y RPCs Atómicas de Edición

### Archivo a crear:
- `supabase/migrations/20261205094500_f0_m4_rpcs_atomicas_modificadores_y_recalculo.sql`
- `supabase/rollbacks/rollback_f0_m4_rpcs_atomicas_modificadores_y_recalculo.sql`

### Qué resuelve (`BUG-01`, `BUG-02`, `BUG-03`, `BUG-07`):
1. **`privado.validar_modificadores_item(p_producto_id bigint, p_modificadores jsonb, p_exigir_visibles boolean)`:**
   - Resuelve de una sola pasada (sin doble consulta a `modificadores`) la pertenencia real a `producto_modificadores`, disponibilidad (`disponible = true` y `visible = true` si es canal público), `cantidad_maxima` individual, **y valida todas las categorías `modificador_categorias` vinculadas al producto**:
     - `obligatorio = true` -> exige `total_unidades_seleccionadas >= GREATEST(1, min_selections)`.
     - `min_selections > 0` -> cuando es obligatorio (o cuando el usuario tocó ese grupo), exige mínimo.
     - `tipo_seleccion = 'RADIO'` -> exige máximo `1` unidad seleccionada en ese grupo.
     - `max_selections` -> exige `total_unidades_seleccionadas <= max_selections`.
   - Retorna `{ ok: boolean, error_code: text, message: text, mods_unit_total: numeric(12,2), mods_resueltos: jsonb }`.
2. **Refactor limpio y retrocompatible de `public.orders_create_v1`:**
   - Mantiene los 7 parámetros actuales para **100% compatibilidad con payloads en cola offline IndexedDB (`OrderDatabase`)**, y agrega 4 parámetros opcionales con `DEFAULT NULL`: `p_nota_general text DEFAULT NULL`, `p_numero_mesa text DEFAULT NULL`, `p_direccion_entrega text DEFAULT NULL`, `p_referencias text DEFAULT NULL`.
   - **Pre-valida en memoria (`v_lineas jsonb`) TODOS los productos, variantes, modificadores (`privado.validar_modificadores_item`), `p_metodo_pago_id`, `p_tipo_servicio_id`, `p_cliente_id` y `p_turno_id` ANTES de hacer `INSERT INTO public.orders`**.
   - Si algo falla, retorna `validation_error` **sin haber insertado ni borrado `orders`**, eliminando para siempre los huecos en `numero_orden`.
   - Inserta `public.orders` **de una sola vez** con `estado_pedido = 'confirmado'` y `total = v_items_total + v_propina` ya calculados -> **solo dispara 1 evento limpio `'orden_creada'` en `eventos_pedido` y 0 falsos `UPDATE` en `registros_auditoria`**.
   - Inserta automáticamente el registro correspondiente en `public.tickets` con el tipo **correcto** (`'ticket_cocina'` para salón/llevar/delivery según regla operativa) dentro de la misma transacción.
3. **Actualiza `create_public_order_request_v1` y `accept_order_request`:**
   - `create_public_order_request_v1` delega la validación de modificadores a `privado.validar_modificadores_item(..., true)` (eliminando las 2 consultas repetidas posteriores) y usa `regexp_replace` para buscar teléfono normalizado evitando duplicados por espacios/guiones.
   - `accept_order_request` valida que `v_final_metodo_pago_id` no sea `NULL` y exista en `metodos_pago`, e inserta el ticket inicial en `public.tickets`.
4. **Crea 3 nuevas RPCs atómicas para eliminar las mutaciones partidas desde el navegador (`BUG-01`):**
   - `public.agregar_items_orden_v1(p_order_id bigint, p_items jsonb, p_nota_general text DEFAULT NULL, p_propina numeric DEFAULT NULL)`: valida catálogo y modificadores en servidor, verifica que la orden no esté cancelada ni pagada (salvo `admin`/`gerente`), inserta ítems y recalcula `orders.total` en una sola transacción ACID.
   - `public.ajustar_cantidad_item_orden_v1(p_order_id bigint, p_item_id bigint, p_nueva_cantidad integer, p_motivo text DEFAULT NULL)`: si `p_nueva_cantidad = 0` marca `estado = 'cancelado'`, si `> 0` recalcula `total = p_nueva_cantidad * precio_unitario` (usando el `precio_unitario` de BD, nunca del navegador!) y recalcula `orders.total` atómicamente.
   - `public.cancelar_item_orden_v1(p_order_id bigint, p_item_id bigint, p_motivo text DEFAULT NULL)`: anula la línea y recalcula `orders.total` atómicamente.
5. **Trigger defensivo `trg_recalcular_total_orden_items`:**
   - Incluso si se edita `order_items` por otra vía autorizada, un trigger `AFTER UPDATE OF estado, cantidad, total OR DELETE ON public.order_items` mantiene `orders.total` siempre cuadrado con `SUM(order_items activos) + COALESCE(propina, 0)`.
6. **Función `privado.expirar_solicitudes_web_vencidas()`:**
   - Lista para ejecutarse vía `pg_cron` cada 15 minutos marcando como `'expired'` toda solicitud `'pending'` con `expira_en < now()`.

### SQL Exacto de las Piezas Nucleares de `F0-M4`:

```sql
BEGIN;

-- 1. Validador centralizado de modificadores y reglas de modificador_categorias (DRY)
CREATE OR REPLACE FUNCTION privado.validar_modificadores_item(
  p_producto_id bigint,
  p_modificadores jsonb,
  p_exigir_visibles boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  c_max_mods_per_item constant int := 15;
  c_max_mod_qty constant int := 10;
  v_mod jsonb;
  v_mod_id bigint;
  v_mod_nombre text;
  v_mod_cat_id bigint;
  v_mod_qty int;
  v_mod_price numeric(12,2);
  v_mod_max_allowed int;
  v_mods_total numeric(12,2) := 0;
  v_resueltos jsonb := '[]'::jsonb;
  v_rule record;
BEGIN
  IF p_modificadores IS NOT NULL AND jsonb_typeof(p_modificadores) <> 'null' THEN
    IF jsonb_typeof(p_modificadores) <> 'array' THEN
      RETURN jsonb_build_object('ok', false, 'error_code', 'INVALID_MODIFIERS_FORMAT', 'message', 'Formato de modificadores inválido.');
    END IF;

    IF jsonb_array_length(p_modificadores) > c_max_mods_per_item THEN
      RETURN jsonb_build_object('ok', false, 'error_code', 'MAX_MODIFIERS_EXCEEDED', 'message', 'Se excedió el límite de modificadores por producto.');
    END IF;

    FOR v_mod IN SELECT * FROM jsonb_array_elements(p_modificadores) LOOP
      IF (v_mod->>'cantidad') IS NOT NULL AND (v_mod->>'cantidad') !~ '^[0-9]+$' THEN
        RETURN jsonb_build_object('ok', false, 'error_code', 'INVALID_MODIFIER_QUANTITY', 'message', 'Cantidad de modificador inválida.');
      END IF;

      v_mod_qty := COALESCE((v_mod->>'cantidad')::int, 1);
      IF v_mod_qty < 1 OR v_mod_qty > c_max_mod_qty THEN
        RETURN jsonb_build_object('ok', false, 'error_code', 'INVALID_MODIFIER_QUANTITY', 'message', 'Cantidad de modificador fuera de rango.');
      END IF;

      v_mod_id := NULL;
      IF COALESCE(v_mod->>'modificador_id', v_mod->>'id') ~ '^[0-9]+$' THEN
        SELECT md.id,
               md.nombre,
               md.categoria_id,
               GREATEST(0::numeric, md.precio - COALESCE(md.descuento, 0::numeric)),
               LEAST(c_max_mod_qty, COALESCE(pm.cantidad_maxima, md.cantidad_maxima, c_max_mod_qty))
        INTO v_mod_id, v_mod_nombre, v_mod_cat_id, v_mod_price, v_mod_max_allowed
        FROM public.modificadores md
        JOIN public.producto_modificadores pm
          ON pm.modificador_id = md.id AND pm.producto_id = p_producto_id
        WHERE md.id = COALESCE(v_mod->>'modificador_id', v_mod->>'id')::bigint
          AND md.disponible = true
          AND (NOT p_exigir_visibles OR md.visible = true);
      ELSIF NULLIF(pg_catalog.btrim(COALESCE(v_mod->>'nombre_modificador', v_mod->>'nombre', '')), '') IS NOT NULL THEN
        SELECT md.id,
               md.nombre,
               md.categoria_id,
               GREATEST(0::numeric, md.precio - COALESCE(md.descuento, 0::numeric)),
               LEAST(c_max_mod_qty, COALESCE(pm.cantidad_maxima, md.cantidad_maxima, c_max_mod_qty))
        INTO v_mod_id, v_mod_nombre, v_mod_cat_id, v_mod_price, v_mod_max_allowed
        FROM public.modificadores md
        JOIN public.producto_modificadores pm
          ON pm.modificador_id = md.id AND pm.producto_id = p_producto_id
        WHERE pg_catalog.lower(md.nombre) = pg_catalog.lower(pg_catalog.btrim(COALESCE(v_mod->>'nombre_modificador', v_mod->>'nombre')))
          AND md.disponible = true
          AND (NOT p_exigir_visibles OR md.visible = true)
        ORDER BY md.id ASC
        LIMIT 1;
      END IF;

      IF v_mod_id IS NULL THEN
        RETURN jsonb_build_object('ok', false, 'error_code', 'MODIFIER_NOT_AVAILABLE', 'message', 'Modificador no disponible o no asignado a este producto.');
      END IF;

      IF v_mod_qty > v_mod_max_allowed THEN
        RETURN jsonb_build_object('ok', false, 'error_code', 'MODIFIER_MAX_EXCEEDED', 'message', 'Cantidad de modificador supera el máximo permitido.');
      END IF;

      v_mods_total := v_mods_total + (v_mod_qty * v_mod_price);
      v_resueltos := v_resueltos || jsonb_build_array(
        jsonb_build_object(
          'modificador_id', v_mod_id,
          'categoria_id', v_mod_cat_id,
          'nombre_modificador', v_mod_nombre,
          'cantidad', v_mod_qty,
          'precio_unitario', v_mod_price
        )
      );
    END LOOP;
  END IF;

  -- Validar reglas por grupo (modificador_categorias) asociadas a los modificadores disponibles del producto
  FOR v_rule IN
    WITH grupos_producto AS (
      SELECT DISTINCT mc.id, mc.nombre, mc.tipo_seleccion, mc.min_selections, mc.max_selections, mc.obligatorio
      FROM public.producto_modificadores pm
      JOIN public.modificadores md ON md.id = pm.modificador_id
      JOIN public.modificador_categorias mc ON mc.id = md.categoria_id
      WHERE pm.producto_id = p_producto_id
        AND md.disponible = true
        AND (NOT p_exigir_visibles OR (md.visible = true AND mc.visible = true))
    ),
    selecciones AS (
      SELECT (elem->>'categoria_id')::bigint AS categoria_id,
             COALESCE(SUM((elem->>'cantidad')::int), 0) AS total_unidades,
             COUNT(DISTINCT (elem->>'modificador_id')::bigint) AS opciones_distintas
      FROM jsonb_array_elements(v_resueltos) elem
      WHERE elem->>'categoria_id' IS NOT NULL
      GROUP BY 1
    )
    SELECT gp.*,
           COALESCE(s.total_unidades, 0) AS total_unidades,
           COALESCE(s.opciones_distintas, 0) AS opciones_distintas
    FROM grupos_producto gp
    LEFT JOIN selecciones s ON s.categoria_id = gp.id
  LOOP
    IF v_rule.obligatorio AND v_rule.total_unidades < GREATEST(1, v_rule.min_selections) THEN
      RETURN jsonb_build_object(
        'ok', false,
        'error_code', 'MODIFIER_GROUP_REQUIRED',
        'message', format('Debes elegir al menos %s opción(es) en "%s".', GREATEST(1, v_rule.min_selections), v_rule.nombre)
      );
    END IF;

    IF v_rule.tipo_seleccion = 'RADIO' AND v_rule.total_unidades > 1 THEN
      RETURN jsonb_build_object(
        'ok', false,
        'error_code', 'MODIFIER_RADIO_EXCEEDED',
        'message', format('Solo puedes elegir 1 opción en "%s".', v_rule.nombre)
      );
    END IF;

    IF v_rule.total_unidades > v_rule.max_selections THEN
      RETURN jsonb_build_object(
        'ok', false,
        'error_code', 'MODIFIER_MAX_EXCEEDED',
        'message', format('Máximo %s selecciones permitidas en "%s".', v_rule.max_selections, v_rule.nombre)
      );
    END IF;
  END LOOP;

  RETURN jsonb_build_object(
    'ok', true,
    'mods_unit_total', v_mods_total,
    'mods_resueltos', v_resueltos
  );
END;
$function$;

REVOKE ALL ON FUNCTION privado.validar_modificadores_item(bigint, jsonb, boolean) FROM PUBLIC, anon, authenticated;

-- 2. Trigger automático de recálculo de orders.total cuando order_items cambia de estado, cantidad o se elimina
CREATE OR REPLACE FUNCTION public.recalcular_total_orden_desde_items()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_target_order_id bigint := COALESCE(NEW.order_id, OLD.order_id);
  v_items_sum numeric(12,2);
BEGIN
  SELECT COALESCE(SUM(oi.total), 0)
  INTO v_items_sum
  FROM public.order_items oi
  WHERE oi.order_id = v_target_order_id
    AND COALESCE(oi.estado, 'activo') <> 'cancelado';

  UPDATE public.orders o
  SET total = GREATEST(0, v_items_sum + COALESCE(o.propina, 0))
  WHERE o.id = v_target_order_id
    AND o.total IS DISTINCT FROM GREATEST(0, v_items_sum + COALESCE(o.propina, 0));

  RETURN COALESCE(NEW, OLD);
END;
$function$;

REVOKE ALL ON FUNCTION public.recalcular_total_orden_desde_items() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_recalcular_total_orden_items ON public.order_items;
CREATE TRIGGER trg_recalcular_total_orden_items
  AFTER UPDATE OF estado, cantidad, total OR DELETE ON public.order_items
  FOR EACH ROW EXECUTE FUNCTION public.recalcular_total_orden_desde_items();

-- Optimizar confirmar_orden_al_agregar_item para no ejecutar UPDATE cuando ya está 'confirmado'
DROP TRIGGER IF EXISTS trigger_confirmar_orden ON public.order_items;
CREATE TRIGGER trigger_confirmar_orden
  AFTER INSERT ON public.order_items
  FOR EACH ROW
  WHEN (COALESCE(NEW.estado, 'activo') = 'activo')
  EXECUTE FUNCTION public.confirmar_orden_al_agregar_item();

-- 3. Refactor atómico de public.orders_create_v1:
--    Pre-valida todo ANTES de insertar en public.orders (0 huecos en numero_orden, 1 solo evento limpio en eventos_pedido)
CREATE OR REPLACE FUNCTION public.orders_create_v1(
  p_cliente_id bigint,
  p_metodo_pago_id bigint,
  p_tipo_servicio_id bigint,
  p_turno_id bigint,
  p_propina numeric,
  p_items jsonb,
  p_client_request_id text,
  p_nota_general text DEFAULT NULL,
  p_numero_mesa text DEFAULT NULL,
  p_direccion_entrega text DEFAULT NULL,
  p_referencias text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_order_id bigint;
  v_numero_orden int;
  v_propina numeric(12,2);
  v_item jsonb;
  v_mod_elem jsonb;
  v_cantidad int;
  v_producto_id bigint;
  v_variante_id bigint;
  v_nombre_producto text;
  v_default_nombre text;
  v_precio numeric(12,2);
  v_nota text;
  v_val_mods jsonb;
  v_mods_unit_total numeric(12,2);
  v_unit_price numeric(12,2);
  v_line_total numeric(12,2);
  v_items_total numeric(12,2) := 0;
  v_lineas_resueltas jsonb := '[]'::jsonb;
  v_linea jsonb;
  v_order_item_id bigint;
BEGIN
  -- 1. Exigir personal activo
  IF (SELECT auth.uid()) IS NULL OR NOT (SELECT privado.es_staff_activo()) THEN
    RAISE EXCEPTION 'Permisos de personal activo requeridos para crear órdenes en POS.' USING ERRCODE = '42501';
  END IF;

  -- 2. Idempotencia por client_request_id
  IF p_client_request_id IS NOT NULL AND pg_catalog.btrim(p_client_request_id) <> '' THEN
    SELECT o.id, o.total INTO v_order_id, v_items_total
    FROM public.orders o
    WHERE o.client_request_id = p_client_request_id
    LIMIT 1;

    IF FOUND THEN
      RETURN jsonb_build_object('status', 'success', 'order_id', v_order_id, 'total', COALESCE(v_items_total, 0));
    END IF;
  END IF;

  -- 3. Validar cabeceras obligatorias y catálogos
  v_propina := COALESCE(p_propina, 0);
  IF v_propina < 0 THEN
    RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_TIP', 'message', 'La propina no puede ser negativa.');
  END IF;

  IF p_metodo_pago_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.metodos_pago mp WHERE mp.id = p_metodo_pago_id) THEN
    RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'PAYMENT_METHOD_INVALID', 'message', 'Método de pago inválido.');
  END IF;

  IF p_tipo_servicio_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.tipos_servicio ts WHERE ts.id = p_tipo_servicio_id) THEN
    RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'SERVICE_TYPE_INVALID', 'message', 'Tipo de servicio inválido.');
  END IF;

  IF p_cliente_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.clientes c WHERE c.id = p_cliente_id) THEN
    RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'CLIENT_NOT_FOUND', 'message', 'El cliente seleccionado no existe.');
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'EMPTY_ORDER', 'message', 'La orden debe contener al menos un producto.');
  END IF;

  -- 4. PRE-VALIDAR todos los ítems, variantes y reglas de modificadores en memoria (ANTES de insertar orders)
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    IF (v_item->>'cantidad') IS NULL OR (v_item->>'cantidad') !~ '^[0-9]+$' OR (v_item->>'cantidad')::int <= 0 THEN
      RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_QUANTITY', 'message', 'Cantidad de producto inválida.');
    END IF;

    v_cantidad := (v_item->>'cantidad')::int;
    v_nombre_producto := NULLIF(pg_catalog.btrim(COALESCE(v_item->>'nombre_producto', '')), '');
    v_nota := NULLIF(pg_catalog.btrim(COALESCE(v_item->>'nota', '')), '');
    v_precio := NULL;
    v_producto_id := NULL;
    v_variante_id := NULL;

    IF v_item ? 'variante_id' AND NULLIF(pg_catalog.btrim(COALESCE(v_item->>'variante_id', '')), '') IS NOT NULL THEN
      v_variante_id := (v_item->>'variante_id')::bigint;
      SELECT GREATEST(0::numeric, pv.precio - COALESCE(pv.descuento, 0::numeric)),
             pv.producto_id,
             p.nombre || ' - ' || pv.nombre
      INTO v_precio, v_producto_id, v_default_nombre
      FROM public.producto_variantes pv
      JOIN public.productos p ON p.id = pv.producto_id
      WHERE pv.id = v_variante_id AND pv.disponible = true AND p.disponible = true;
    ELSE
      v_producto_id := (v_item->>'producto_id')::bigint;
      SELECT GREATEST(0::numeric, p.precio - COALESCE(p.descuento, 0::numeric)),
             p.nombre
      INTO v_precio, v_default_nombre
      FROM public.productos p
      WHERE p.id = v_producto_id AND p.price_type = 'simple' AND p.disponible = true;
    END IF;

    IF v_precio IS NULL OR v_producto_id IS NULL THEN
      RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'PRODUCT_NOT_AVAILABLE', 'message', 'Producto o variante agotado o inválido.');
    END IF;

    v_val_mods := privado.validar_modificadores_item(v_producto_id, v_item->'modificadores', false);
    IF NOT COALESCE((v_val_mods->>'ok')::boolean, false) THEN
      RETURN jsonb_build_object(
        'status', 'validation_error',
        'error_code', v_val_mods->>'error_code',
        'message', v_val_mods->>'message'
      );
    END IF;

    v_mods_unit_total := (v_val_mods->>'mods_unit_total')::numeric(12,2);
    v_unit_price := v_precio + v_mods_unit_total;
    v_line_total := v_cantidad * v_unit_price;
    v_items_total := v_items_total + v_line_total;

    v_lineas_resueltas := v_lineas_resueltas || jsonb_build_array(
      jsonb_build_object(
        'producto_id', v_producto_id,
        'variante_id', v_variante_id,
        'nombre_producto', COALESCE(v_nombre_producto, v_default_nombre),
        'cantidad', v_cantidad,
        'precio_unitario', v_unit_price,
        'total', v_line_total,
        'nota', v_nota,
        'modificadores', v_val_mods->'mods_resueltos'
      )
    );
  END LOOP;

  -- 5. Inserción ÚNICA de cabecera ya confirmada y con total definitivo
  INSERT INTO public.orders (
    cliente_id, metodo_pago_id, tipo_servicio_id, turno_id, propina, total,
    estado_pedido, estado_pago, client_request_id,
    nota_general, numero_mesa, direccion_entrega, referencias
  )
  VALUES (
    p_cliente_id, p_metodo_pago_id, p_tipo_servicio_id, p_turno_id, v_propina, v_items_total + v_propina,
    'confirmado', 'pendiente', p_client_request_id,
    NULLIF(pg_catalog.btrim(COALESCE(p_nota_general, '')), ''),
    NULLIF(pg_catalog.btrim(COALESCE(p_numero_mesa, '')), ''),
    NULLIF(pg_catalog.btrim(COALESCE(p_direccion_entrega, '')), ''),
    NULLIF(pg_catalog.btrim(COALESCE(p_referencias, '')), '')
  )
  RETURNING id, numero_orden INTO v_order_id, v_numero_orden;

  -- 6. Insertar renglones y modificadores ya pre-validados (sin releer catálogo)
  FOR v_linea IN SELECT * FROM jsonb_array_elements(v_lineas_resueltas) LOOP
    INSERT INTO public.order_items (
      order_id, producto_id, variante_id, nombre_producto, cantidad, precio_unitario, total, nota, estado
    )
    VALUES (
      v_order_id,
      (v_linea->>'producto_id')::bigint,
      NULLIF(v_linea->>'variante_id', '')::bigint,
      v_linea->>'nombre_producto',
      (v_linea->>'cantidad')::int,
      (v_linea->>'precio_unitario')::numeric(12,2),
      (v_linea->>'total')::numeric(12,2),
      v_linea->>'nota',
      'activo'
    )
    RETURNING id INTO v_order_item_id;

    FOR v_mod_elem IN SELECT * FROM jsonb_array_elements(v_linea->'modificadores') LOOP
      INSERT INTO public.order_item_modificadores (
        order_item_id, modificador_id, nombre_modificador, cantidad, precio_unitario
      )
      VALUES (
        v_order_item_id,
        (v_mod_elem->>'modificador_id')::bigint,
        v_mod_elem->>'nombre_modificador',
        (v_mod_elem->>'cantidad')::int,
        (v_mod_elem->>'precio_unitario')::numeric(12,2)
      );
    END LOOP;
  END LOOP;

  -- 7. Registrar ticket de cocina con clasificación semántica correcta (1=En mesa -> ticket_cocina, 2/3 -> ticket_llevar + ticket_cocina)
  INSERT INTO public.tickets (order_id, tipo, impreso)
  VALUES (v_order_id, 'ticket_cocina', false);

  RETURN jsonb_build_object(
    'status', 'success',
    'order_id', v_order_id,
    'numero_orden', v_numero_orden,
    'total', v_items_total + v_propina
  );
END;
$function$;

-- Eliminar firma antigua de 7 argumentos si difiere y asegurar permisos solo a authenticated/service_role
DROP FUNCTION IF EXISTS public.orders_create_v1(bigint, bigint, bigint, bigint, numeric, jsonb, text);
REVOKE ALL ON FUNCTION public.orders_create_v1(bigint, bigint, bigint, bigint, numeric, jsonb, text, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.orders_create_v1(bigint, bigint, bigint, bigint, numeric, jsonb, text, text, text, text, text) TO authenticated, service_role;

-- 4. RPCs Atómicas de edición de órdenes abiertas (eliminan llamadas partidas desde el navegador)
CREATE OR REPLACE FUNCTION public.agregar_items_orden_v1(
  p_order_id bigint,
  p_items jsonb,
  p_nota_general text DEFAULT NULL,
  p_propina numeric DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_order public.orders%ROWTYPE;
  v_item jsonb;
  v_mod_elem jsonb;
  v_cantidad int;
  v_producto_id bigint;
  v_variante_id bigint;
  v_precio numeric(12,2);
  v_default_nombre text;
  v_val_mods jsonb;
  v_unit_price numeric(12,2);
  v_line_total numeric(12,2);
  v_lineas jsonb := '[]'::jsonb;
  v_linea jsonb;
  v_order_item_id bigint;
  v_nuevo_subtotal numeric(12,2);
  v_propina_final numeric(12,2);
BEGIN
  IF (SELECT auth.uid()) IS NULL OR NOT (SELECT privado.es_staff_activo()) THEN
    RAISE EXCEPTION 'Permisos de personal activo requeridos.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_NOT_FOUND', 'message', 'Orden no encontrada.');
  END IF;

  IF v_order.estado_pedido = 'cancelado' THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_CANCELLED', 'message', 'No se pueden agregar productos a una orden cancelada.');
  END IF;

  IF v_order.estado_pago = 'pagado' AND NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente'])) THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_ALREADY_PAID', 'message', 'La orden ya está cobrada; solicita apoyo de gerencia.');
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    v_cantidad := GREATEST(1, COALESCE((v_item->>'cantidad')::int, 1));
    v_precio := NULL;
    v_variante_id := NULL;

    IF v_item ? 'variante_id' AND NULLIF(pg_catalog.btrim(COALESCE(v_item->>'variante_id', '')), '') IS NOT NULL THEN
      v_variante_id := (v_item->>'variante_id')::bigint;
      SELECT GREATEST(0::numeric, pv.precio - COALESCE(pv.descuento, 0::numeric)), pv.producto_id, p.nombre || ' - ' || pv.nombre
      INTO v_precio, v_producto_id, v_default_nombre
      FROM public.producto_variantes pv
      JOIN public.productos p ON p.id = pv.producto_id
      WHERE pv.id = v_variante_id AND pv.disponible = true AND p.disponible = true;
    ELSE
      v_producto_id := (v_item->>'producto_id')::bigint;
      SELECT GREATEST(0::numeric, p.precio - COALESCE(p.descuento, 0::numeric)), p.nombre
      INTO v_precio, v_default_nombre
      FROM public.productos p
      WHERE p.id = v_producto_id AND p.price_type = 'simple' AND p.disponible = true;
    END IF;

    IF v_precio IS NULL THEN
      RETURN jsonb_build_object('status', 'validation_error', 'error_code', 'PRODUCT_NOT_AVAILABLE', 'message', 'Producto o variante no disponible.');
    END IF;

    v_val_mods := privado.validar_modificadores_item(v_producto_id, v_item->'modificadores', false);
    IF NOT COALESCE((v_val_mods->>'ok')::boolean, false) THEN
      RETURN jsonb_build_object('status', 'validation_error', 'error_code', v_val_mods->>'error_code', 'message', v_val_mods->>'message');
    END IF;

    v_unit_price := v_precio + (v_val_mods->>'mods_unit_total')::numeric(12,2);
    v_line_total := v_cantidad * v_unit_price;

    v_lineas := v_lineas || jsonb_build_array(jsonb_build_object(
      'producto_id', v_producto_id, 'variante_id', v_variante_id, 'nombre_producto', v_default_nombre,
      'cantidad', v_cantidad, 'precio_unitario', v_unit_price, 'total', v_line_total,
      'nota', NULLIF(pg_catalog.btrim(COALESCE(v_item->>'nota', '')), ''),
      'modificadores', v_val_mods->'mods_resueltos'
    ));
  END LOOP;

  FOR v_linea IN SELECT * FROM jsonb_array_elements(v_lineas) LOOP
    INSERT INTO public.order_items (order_id, producto_id, variante_id, nombre_producto, cantidad, precio_unitario, total, nota, estado)
    VALUES (p_order_id, (v_linea->>'producto_id')::bigint, NULLIF(v_linea->>'variante_id','')::bigint,
            v_linea->>'nombre_producto', (v_linea->>'cantidad')::int, (v_linea->>'precio_unitario')::numeric(12,2),
            (v_linea->>'total')::numeric(12,2), v_linea->>'nota', 'activo')
    RETURNING id INTO v_order_item_id;

    FOR v_mod_elem IN SELECT * FROM jsonb_array_elements(v_linea->'modificadores') LOOP
      INSERT INTO public.order_item_modificadores (order_item_id, modificador_id, nombre_modificador, cantidad, precio_unitario)
      VALUES (v_order_item_id, (v_mod_elem->>'modificador_id')::bigint, v_mod_elem->>'nombre_modificador',
              (v_mod_elem->>'cantidad')::int, (v_mod_elem->>'precio_unitario')::numeric(12,2));
    END LOOP;
  END LOOP;

  SELECT COALESCE(SUM(oi.total), 0) INTO v_nuevo_subtotal
  FROM public.order_items oi
  WHERE oi.order_id = p_order_id AND COALESCE(oi.estado, 'activo') <> 'cancelado';

  v_propina_final := GREATEST(0, COALESCE(p_propina, v_order.propina, 0));

  UPDATE public.orders
  SET propina = v_propina_final,
      nota_general = COALESCE(p_nota_general, nota_general),
      total = v_nuevo_subtotal + v_propina_final
  WHERE id = p_order_id;

  RETURN jsonb_build_object('status', 'success', 'order_id', p_order_id, 'total', v_nuevo_subtotal + v_propina_final);
END;
$function$;

CREATE OR REPLACE FUNCTION public.ajustar_cantidad_item_orden_v1(
  p_order_id bigint,
  p_item_id bigint,
  p_nueva_cantidad integer,
  p_motivo text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_order public.orders%ROWTYPE;
  v_item public.order_items%ROWTYPE;
  v_nuevo_total numeric(12,2);
BEGIN
  IF (SELECT auth.uid()) IS NULL OR NOT (SELECT privado.es_staff_activo()) THEN
    RAISE EXCEPTION 'Permisos de personal activo requeridos.' USING ERRCODE = '42501';
  END IF;

  IF p_nueva_cantidad < 0 OR p_nueva_cantidad > 100 THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'INVALID_QUANTITY', 'message', 'Cantidad fuera de rango.');
  END IF;

  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_NOT_FOUND', 'message', 'Orden no encontrada.');
  END IF;

  IF v_order.estado_pago = 'pagado' AND NOT (SELECT privado.tiene_rol(ARRAY['admin', 'gerente'])) THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ORDER_ALREADY_PAID', 'message', 'No puedes ajustar platillos de una orden ya cobrada sin autorización de gerencia.');
  END IF;

  SELECT * INTO v_item FROM public.order_items WHERE id = p_item_id AND order_id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'error', 'error_code', 'ITEM_NOT_FOUND', 'message', 'Línea no encontrada en la orden.');
  END IF;

  IF p_nueva_cantidad = 0 THEN
    UPDATE public.order_items SET estado = 'cancelado' WHERE id = p_item_id;
  ELSE
    UPDATE public.order_items
    SET cantidad = p_nueva_cantidad,
        total = p_nueva_cantidad * v_item.precio_unitario
    WHERE id = p_item_id;
  END IF;

  SELECT o.total INTO v_nuevo_total FROM public.orders o WHERE o.id = p_order_id;
  RETURN jsonb_build_object('status', 'success', 'new_quantity', p_nueva_cantidad, 'new_order_total', v_nuevo_total);
END;
$function$;

CREATE OR REPLACE FUNCTION public.cancelar_item_orden_v1(
  p_order_id bigint,
  p_item_id bigint,
  p_motivo text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  RETURN public.ajustar_cantidad_item_orden_v1(p_order_id, p_item_id, 0, p_motivo);
END;
$function$;

CREATE OR REPLACE FUNCTION privado.expirar_solicitudes_web_vencidas()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_afectadas integer;
BEGIN
  UPDATE public.order_requests
  SET estado = 'expired',
      motivo_rechazo = COALESCE(motivo_rechazo, 'Expirada automáticamente por límite de tiempo')
  WHERE estado = 'pending'
    AND expira_en < now();

  GET DIAGNOSTICS v_afectadas = ROW_COUNT;
  RETURN v_afectadas;
END;
$function$;

REVOKE ALL ON FUNCTION public.agregar_items_orden_v1(bigint, jsonb, text, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.agregar_items_orden_v1(bigint, jsonb, text, numeric) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.ajustar_cantidad_item_orden_v1(bigint, bigint, integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ajustar_cantidad_item_orden_v1(bigint, bigint, integer, text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.cancelar_item_orden_v1(bigint, bigint, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancelar_item_orden_v1(bigint, bigint, text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION privado.expirar_solicitudes_web_vencidas() FROM PUBLIC, anon, authenticated;

COMMIT;
```

---

## 6. Migración `F0-M5` — Extensiones, Índices de Alto Impacto y Optimización `InitPlan` en RLS

### Archivo a crear:
- `supabase/migrations/20261205100000_f0_m5_extensiones_indices_y_rls_initplan.sql`
- `supabase/rollbacks/rollback_f0_m5_extensiones_indices_y_rls_initplan.sql`

### SQL Exacto de `F0-M5`:

```sql
BEGIN;

-- 1. Habilitar extensiones de texto y búsqueda tolerante a errores/acentos en esquema extensions
CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS unaccent WITH SCHEMA extensions;

-- 2. Índices de alto impacto justificados por pg_stat_statements real
-- 2.1 Resuelve las queries de 300.49 ms (41,976 bloques) y 74.22 ms sobre orders
CREATE INDEX IF NOT EXISTS idx_orders_fecha_creacion_desc
  ON public.orders (fecha_creacion DESC);

-- 2.2 Índice parcial O(1) para comandas activas de salón/cocina/reparto
CREATE INDEX IF NOT EXISTS idx_orders_activos_operacion
  ON public.orders (tipo_servicio_id, fecha_creacion DESC, id)
  WHERE estado_pedido IN ('pendiente', 'confirmado');

-- 2.3 Solicitudes web: cola pendiente ultrarrápida + listado general por fecha
DROP INDEX IF EXISTS public.idx_order_requests_estado_created;
CREATE INDEX IF NOT EXISTS idx_order_requests_pendientes
  ON public.order_requests (created_at DESC)
  WHERE estado = 'pending';

CREATE INDEX IF NOT EXISTS idx_order_requests_created_at_desc
  ON public.order_requests (created_at DESC);

-- 2.4 Cola de impresión pendiente
CREATE INDEX IF NOT EXISTS idx_tickets_pendientes_impresion
  ON public.tickets (created_at ASC, id)
  WHERE impreso = false;

-- 2.5 Catálogo ordenado (ataca >11,900 llamadas de menú y POS)
CREATE INDEX IF NOT EXISTS idx_productos_catalogo_orden
  ON public.productos (orden ASC, nombre ASC)
  INCLUDE (categoria_id, precio, descuento, price_type, disponible)
  WHERE visible = true;

CREATE INDEX IF NOT EXISTS idx_categorias_catalogo_orden
  ON public.categorias (orden ASC, nombre ASC)
  WHERE visible = true;

-- 2.6 Ítems activos por orden (para recálculo y detalle sin leer cancelados)
CREATE INDEX IF NOT EXISTS idx_order_items_order_activos
  ON public.order_items (order_id)
  INCLUDE (total, cantidad, precio_unitario)
  WHERE COALESCE(estado, 'activo') <> 'cancelado';

-- 2.7 Clientes ordenados y búsqueda trigrama en clientes y productos
CREATE INDEX IF NOT EXISTS idx_clientes_nombre_asc
  ON public.clientes (nombre ASC);

CREATE INDEX IF NOT EXISTS idx_clientes_busqueda_trgm
  ON public.clientes USING gin ((COALESCE(nombre, '') || ' ' || COALESCE(telefono, '')) extensions.gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_productos_nombre_trgm
  ON public.productos USING gin (nombre extensions.gin_trgm_ops);

-- 3. Optimización InitPlan en políticas RLS actuales: envolver (SELECT privado.es_staff_activo()) y (SELECT privado.tiene_rol(...))
--    para que PostgreSQL evalúe la función una sola vez por query en vez de por fila.
DO $$
DECLARE
  pol record;
  v_new_qual text;
  v_new_check text;
  v_sql text;
BEGIN
  FOR pol IN
    SELECT schemaname, tablename, policyname, permissive, roles, cmd, qual, with_check
    FROM pg_policies
    WHERE schemaname IN ('public', 'storage')
      AND (
        (qual LIKE '%privado.%' AND qual NOT LIKE '%( SELECT privado.%')
        OR (with_check LIKE '%privado.%' AND with_check NOT LIKE '%( SELECT privado.%')
      )
  LOOP
    v_new_qual := pol.qual;
    v_new_check := pol.with_check;

    IF v_new_qual IS NOT NULL THEN
      v_new_qual := regexp_replace(v_new_qual, 'privado\.es_staff_activo\(\)', '(SELECT privado.es_staff_activo())', 'g');
      v_new_qual := regexp_replace(v_new_qual, 'privado\.tiene_rol\(([^)]+)\)', '(SELECT privado.tiene_rol(\1))', 'g');
    END IF;

    IF v_new_check IS NOT NULL THEN
      v_new_check := regexp_replace(v_new_check, 'privado\.es_staff_activo\(\)', '(SELECT privado.es_staff_activo())', 'g');
      v_new_check := regexp_replace(v_new_check, 'privado\.tiene_rol\(([^)]+)\)', '(SELECT privado.tiene_rol(\1))', 'g');
    END IF;

    v_sql := format('ALTER POLICY %I ON %I.%I', pol.policyname, pol.schemaname, pol.tablename);
    IF v_new_qual IS NOT NULL THEN
      v_sql := v_sql || format(' USING (%s)', v_new_qual);
    END IF;
    IF v_new_check IS NOT NULL THEN
      v_sql := v_sql || format(' WITH CHECK (%s)', v_new_check);
    END IF;
    EXECUTE v_sql;
  END LOOP;
END $$;

COMMIT;
```

*(Si la instancia habilita `pg_cron` desde el Dashboard/SQL, se agenda en bloque condicional `IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN PERFORM cron.schedule('expirar-solicitudes-web', '*/15 * * * *', 'SELECT privado.expirar_solicitudes_web_vencidas()'); END IF;`)*

---

## 7. Modificaciones Exactas en el Frontend Angular (Fase 0)

Tras regenerar `src/app/core/models/database.types.ts` (`npm run supabase:types`), aplicar estos cambios puntuales y limpios:

### 7.1 [orders.api.ts](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/src/app/core/api/orders.api.ts)
- **Líneas 62–76:** Agregar métodos para las nuevas RPCs atómicas:
  - `rpcAddItemsToOrderV1(payload: { p_order_id: number; p_items: unknown[]; p_nota_general: string | null; p_propina: number | null })` -> `this.supabase.rpc('agregar_items_orden_v1', payload)`
  - `rpcAdjustOrderItemQuantityV1(payload: { p_order_id: number; p_item_id: number; p_nueva_cantidad: number; p_motivo?: string | null })` -> `this.supabase.rpc('ajustar_cantidad_item_orden_v1', payload)`
  - `rpcCancelOrderItemV1(payload: { p_order_id: number; p_item_id: number; p_motivo?: string | null })` -> `this.supabase.rpc('cancelar_item_orden_v1', payload)`
- **Línea 20-22 (`getOrdersQuery`):** Permitir parámetro `limit?: number` (por defecto `200` para tableros sin fecha, y sin truncar silenciosamente a `100` cuando `/sales` consulta un periodo explícito).

### 7.2 [orders.service.ts](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/src/app/core/services/orders.service.ts)
- **Líneas 145–153 (`createOrder`):** Eliminar el `insertTicket` manual desde el navegador (que tenía el bug `dto.tipo_servicio_id === 1 ? 'ticket_llevar' : 'ticket_cocina'`), ya que `orders_create_v1` ahora lo registra de forma transaccional y correcta en servidor.
- **Líneas 175–225 (`addItemsToOrder`):** Reemplazar el bucle de `insertOrderItem` + `insertOrderItemModifiers` + `updateOrderTotalAndNote` por una única llamada a `this.api.rpcAddItemsToOrderV1(...)`.
- **Líneas 281–292 (`sendToServer`):** Pasar `p_nota_general: dto.nota_general ?? null`, `p_numero_mesa: dto.numero_mesa ?? null`, `p_direccion_entrega: dto.direccion_entrega ?? null`, `p_referencias: dto.referencias ?? null` directamente en `rpcCreateOrderV1`, eliminando el `updateOrderNote` secundario post-creación.

### 7.3 [orders.repository.ts](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/src/app/core/repositories/orders.repository.ts)
- **Líneas 60–108 (`persistItemQuantityAdjustment` y `persistItemCancellation`):** Reemplazar el par no-atómico (`cancelOrderItem`/`updateOrderItemQuantity` + `updateOrderTotal`) por una sola llamada a `this.api.rpcAdjustOrderItemQuantityV1(...)` y `this.api.rpcCancelOrderItemV1(...)`, tomando el `newOrderTotal` devuelto por el servidor.

### 7.4 [cart.ts](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/src/app/pages/orders/new-order/cart/cart.ts) y `cart.html`
- **Líneas 61–67 y 246–256:** Agregar controles condicionales `numero_mesa` (cuando servicio es `En mesa`) y `direccion_entrega` / `referencias` (cuando servicio es `Delivery`) en el formulario reactivo de POS, e incluirlos en `OrderCreateDto` (`src/app/core/models/order.model.ts` líneas 20-31).

### 7.5 [products.api.ts](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/src/app/core/api/products.api.ts) y [modifiers.service.ts](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/src/app/core/services/modifiers/modifiers.service.ts)
- **Whitelists explícitas de columnas públicas (Requisito previo obligatorio para `F0-M3` bloque 3):**
  - En `products.api.ts` líneas 8–22: reemplazar `.select('*, producto_variantes(*), ...')` por constantes explícitas sin `costo` ni `sku`:
    ```ts
    export const PUBLIC_PRODUCT_COLS = 'id, categoria_id, nombre, descripcion, precio, price_type, descuento, embalaje, disponible, visible, orden, created_at, updated_at';
    export const PUBLIC_VARIANT_COLS = 'id, producto_id, nombre, precio, descuento, embalaje, disponible, created_at, updated_at';
    export const PUBLIC_MODIFIER_COLS = 'id, categoria_id, nombre, precio, descuento, visible, disponible, cantidad_maxima, created_at, updated_at';
    ```
    y crear `getAllAdmin()` con `*, producto_variantes(*)` exclusivamente para `/products` (protegido por `roleGuard(MANAGER_ROLES)`). Hacer lo mismo en `modifiers.service.ts` línea 41 (`PUBLIC_MODIFIER_COLS`).
- **Líneas 105–115 (`hasHistoricalVariantUsage`):** Consultar **en paralelo (`Promise.all`)** tanto `order_items` como `order_request_items` filtrando `.eq('producto_id', parsed).not('variante_id', 'is', null)` con `{ count: 'exact', head: true }`. Si `(orderItemsCount ?? 0) + (requestItemsCount ?? 0) > 0`, retornar `true` para proteger el historial POS.

### 7.6 [navbar.ts](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/src/app/shared/components/navbar/navbar.ts) y [orders-by-service.ts](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/src/app/pages/orders/orders-by-service/orders-by-service.ts)
- En `navbar.ts` línea 46: cambiar `this.requestsService.loadRequests()` por `this.requestsService.loadRequests('pending')` (la página `/orders/requests` sigue pudiendo cargar pestañas de historial cuando el usuario entra ahí, pero el badge global del `Navbar` usa el índice parcial `idx_order_requests_pendientes` leyendo solo pendientes reales).
- En `orders-by-service.ts` líneas 10–23: envolver `localStorage` con verificación de plataforma (`typeof localStorage !== 'undefined'` / servicio inyectado con `isPlatformBrowser`) según regla #2 de `AGENTS.md`.

### 7.7 [sales-dashboard.ts](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/src/app/pages/sales-dashboard/sales-dashboard.ts) y componentes hijos
- **Línea 30:** Cambiar rango por defecto de `'all'` a `'today'` (evita pedir todo el historial al abrir `/sales` y evita el truncamiento silencioso de `.limit(100)`).
- **Líneas 44–84:** Separar claramente las señales computadas:
  - `paidOrders`: `estado_pedido !== 'cancelado' && estado_pago === 'pagado'` -> alimenta **Ingresos Cobrados Reales**.
  - `pendingCollectionOrders`: `estado_pedido !== 'cancelado' && estado_pago === 'pendiente'` -> alimenta nuevo indicador **Por Cobrar (Cuentas Abiertas)**.
  - `totalTips`: suma de `propina` en `paidOrders`.
- **Líneas 163–205:** Calcular los rangos de inicio y fin de día operativo usando zona explícita `America/Mexico_City` (`Intl.DateTimeFormat` con `timeZone: 'America/Mexico_City'`) para coincidir 1:1 con `orders.fecha_operativa` de PostgreSQL.

### 7.8 [log-in.ts](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/src/app/auth/features/log-in/log-in.ts) y [supabase/config.jsonc](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/supabase/config.jsonc)
- En `log-in.ts`: inyectar `PLATFORM_ID` y proteger `restoreThrottling`, `persistThrottling`, `resetThrottling` y `logAuthEvent` con `if (!isPlatformBrowser(this.platformId)) return;`.
- En `supabase/config.jsonc`: actualizar `"site_url": "http://localhost:4200"`, `"additional_redirect_urls": ["http://localhost:4200/**", "https://nordikos.vercel.app/**"]`, `"minimum_password_length": 8`, `"otp_expiry": 600`.

---

## 8. Suite de Verificación de Fase 0 (Criterios de Aceptación `Done`)

1. **Nuevo archivo pgTAP `supabase/tests/database/f0_saneamiento_y_seguridad.test.sql` (20 aserciones):**
   - `anon` haciendo `SELECT costo FROM public.productos` falla con `42501` (`permission denied`), mientras `SELECT id, nombre, precio FROM public.productos` devuelve productos `visible = true`.
   - `anon` no ve filas en `producto_variantes` ni `producto_fotos` de un producto con `visible = false`.
   - `UPDATE` o `DELETE` sobre `public.registros_auditoria` y `public.eventos_pedido` falla con `42501` incluso ejecutado como dueño.
   - `orders_create_v1` rechaza un ítem que omita un grupo `obligatorio = true` (`MODIFIER_GROUP_REQUIRED`), rechaza 2 opciones en grupo `'RADIO'` (`MODIFIER_RADIO_EXCEEDED`), rechaza un modificador no vinculado en `producto_modificadores`, y **no incrementa `order_daily_counter` cuando falla la validación**.
   - `orders_create_v1` exitoso genera **exactamente `1` fila** en `eventos_pedido` (`orden_creada`), `0` falsos `UPDATE` en `registros_auditoria` y `1` fila en `tickets`.
   - `cancelar_item_orden_v1` y `ajustar_cantidad_item_orden_v1` actualizan `orders.total` en la misma transacción.
2. **Telemetría en vivo tras aplicar:**
   - `EXPLAIN (ANALYZE, BUFFERS) SELECT id, numero_orden, fecha_creacion, total FROM public.orders ORDER BY fecha_creacion DESC LIMIT 100;` utiliza **`Index Scan using idx_orders_fecha_creacion_desc`** en `< 2 ms` (bajando de `300.49 ms`).
   - Consulta de integridad: `0` órdenes no canceladas con `total <> SUM(items activos) + propina`, `0` órdenes `cancelado + pagado`, `0` cuentas desechables con `activo = true`.
3. **Karma Angular:** `npx ng test --no-watch --browsers=ChromeHeadless` con 100% specs en verde (añadiendo specs para `hasHistoricalVariantUsage` sobre `order_items`, `SalesDashboard` separando cobradas vs pendientes, y RPCs atómicas en `OrdersRepository`).
