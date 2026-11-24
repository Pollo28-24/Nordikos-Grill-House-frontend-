# 00 — Inventario del Estado Actual de la Base de Datos (Supabase)

- **Proyecto Supabase:** `Nordikos_Grill_House` (ref: `dbltmjhhukhjrhyvurlo`, región: `us-east-2`, estado: `ACTIVE_HEALTHY`)
- **Motor:** PostgreSQL `17.6.1.063` (`postgres_engine: 17`, canal `ga`)
- **Fecha de auditoría (Fase 0 — Solo lectura):** `2026-11-24`
- **Rama Git de auditoría:** `feat/bd-f0-auditoria` (base `main` en `db97a79`, verificando compatibilidad con reglas funcionales de `menu` en `b0ab82a`)

> **Alcance y privacidad:** Este inventario se construyó exclusivamente mediante consultas de solo lectura sobre catálogos de PostgreSQL (`pg_catalog`, `information_schema`, `pg_policies`, `pg_publication*`, `storage.buckets`), conteos agregados (`COUNT(*)`) y herramientas MCP de diagnóstico (`list_tables`, `list_migrations`, `list_extensions`, `list_edge_functions`, `list_branches`, `get_advisors`). No se consultaron ni expusieron datos personales de clientes ni secretos de `vault`.

---

## 1. Resumen Ejecutivo del Estado Actual

- **Esquema `public`:** 20 tablas operativas, **0 vistas**, **0 vistas materializadas**, **0 enums** en `public`, **17 secuencias** (`bigint` de columnas `IDENTITY`), **8 funciones** (incluyendo sobrecarga duplicada de `orders_create_v1`) y **10 triggers**.
- **Seguridad (RLS y Privilegios):** Todas las 20 tablas de `public` tienen `relrowsecurity = true`, **pero el control efectivo está roto**:
  - **5 tablas** (`clientes`, `order_requests`, `order_request_items`, `order_request_item_modificadores`, `tipos_servicio`) poseen políticas permisivas `{public}` con `ALL` (`USING (true)` / `WITH CHECK (true)`), exponiendo lectura, modificación y borrado completo a cualquier usuario anónimo (`anon`).
  - **12 tablas** tienen políticas de desarrollo `dev_all_*` para `authenticated` (`ALL`, `USING (true)`, `WITH CHECK (true)`) sin modelo de roles ni sucursales.
  - **2 tablas** (`operation_queue`, `order_daily_counter`) tienen RLS habilitado sin ninguna política (`rls_enabled_no_policy`).
  - **2 funciones `SECURITY DEFINER`** (`accept_order_request` y `orders_create_v1` de 7 parámetros) son ejecutables por `anon` y `PUBLIC` vía `/rest/v1/rpc/...` y tienen `search_path` mutable.
  - A nivel SQL `GRANT`, `anon` y `authenticated` tienen **todos los privilegios** (`SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER`) sobre las 20 tablas de `public`.
- **Migraciones y Drift:** `supabase_migrations` **no existe** en la BD (`list_migrations` vacío `[]`), mientras el repositorio contiene 4 archivos SQL en `supabase/migrations/`. Los cambios fueron aplicados manualmente fuera del historial de migraciones (100% drift).
- **Integridad de datos existentes (riesgos ya materializados):**
  - `43` registros en `order_items` apuntan a `producto_id` ya eliminados (`oi_prod_huerfano`) por ausencia de FK.
  - `73` de `93` registros en `order_item_modificadores` tienen `modificador_id IS NULL`.
  - `29` órdenes tienen `motivo_cancelacion` poblado pero `estado_pedido <> 'cancelado'`.
  - `291` ítems históricos de productos con variantes tienen `variante_id IS NULL`.
  - `1,133` de `1,183` órdenes tienen `cliente_id IS NULL`; `1,169` tienen `turno_id IS NULL`.

---

## 2. Tablas por Esquema

### 2.1 Resumen de esquemas en la BD

| Esquema | Tablas (`r`/`p`) | Vistas (`v`) | Propósito |
| --- | ---: | ---: | --- |
| `public` | 20 | 0 | Esquema de negocio expuesto por Data API (PostgREST) |
| `auth` | 27 | 0 | Esquema gestionado por Supabase Auth (GoTrue) |
| `storage` | 10 | 0 | Esquema gestionado por Supabase Storage |
| `realtime` | 10 (`messages` particionada + 7 particiones, `schema_migrations`, `subscription`) | 0 | Esquema gestionado por Supabase Realtime |
| `vault` | 1 (`secrets`) | 1 (`decrypted_secrets`) | Extensión `supabase_vault` |
| `extensions` | 0 | 2 (`pg_stat_statements`, `pg_stat_statements_info`) | Extensiones instaladas |

*(Nota: Las tablas internas de `auth`, `storage` y `realtime` son administradas por la plataforma Supabase; se detallan al final de esta sección las relevantes para el proyecto, concentrando la especificación columna a columna en `public`.)*

---

### 2.2 Inventario completo del esquema `public` (20 tablas)

#### 1) `public.categorias` (7 filas)
- **Columnas:**
  | # | Columna | Tipo | Nullable | Default / Identity |
  | --- | --- | --- | --- | --- |
  | 1 | `id` | `bigint` (`int8`) | `NO` | `GENERATED ALWAYS AS IDENTITY` |
  | 2 | `nombre` | `character varying` | `NO` | — |
  | 3 | `descripcion` | `text` | `YES` | — |
  | 4 | `visible` | `boolean` | `YES` | `true` |
  | 5 | `created_at` | `timestamp without time zone` | `YES` | `now()` |
  | 6 | `updated_at` | `timestamp without time zone` | `YES` | `now()` |
  | 7 | `orden` | `integer` (`int4`) | `YES` | `0` |
- **PK:** `categorias_pkey` -> `PRIMARY KEY (id)`
- **UNIQUE:** `categorias_nombre_unique` -> `UNIQUE (nombre)`
- **FKs / CHECK:** Ninguna propia (referenciada por `productos.categoria_id`).
- **Índices:** `categorias_pkey (id)`, `categorias_nombre_unique (nombre)`.

#### 2) `public.productos` (72 filas)
- **Columnas:**
  | # | Columna | Tipo | Nullable | Default / Identity |
  | --- | --- | --- | --- | --- |
  | 1 | `id` | `bigint` (`int8`) | `NO` | `GENERATED ALWAYS AS IDENTITY` |
  | 2 | `categoria_id` | `bigint` (`int8`) | `YES` | — |
  | 3 | `nombre` | `character varying` | `NO` | — |
  | 4 | `descripcion` | `text` | `YES` | — |
  | 5 | `precio` | `numeric(10,2)` | `YES` | — |
  | 6 | `price_type` | `character varying` | `NO` | — |
  | 7 | `sku` | `character varying` | `YES` | — |
  | 8 | `costo` | `numeric(10,2)` | `YES` | — |
  | 9 | `descuento` | `numeric(10,2)` | `YES` | — |
  | 10 | `embalaje` | `character varying` | `YES` | — |
  | 11 | `disponible` | `boolean` | `YES` | `true` |
  | 12 | `visible` | `boolean` | `YES` | `true` |
  | 13 | `created_at` | `timestamp without time zone` | `YES` | `now()` |
  | 14 | `updated_at` | `timestamp without time zone` | `YES` | `now()` |
  | 15 | `orden` | `integer` (`int4`) | `YES` | `0` |
- **PK:** `productos_pkey` -> `PRIMARY KEY (id)`
- **FKs:** `productos_categoria_id_fkey` -> `FOREIGN KEY (categoria_id) REFERENCES categorias(id)` (`ON DELETE NO ACTION`)
- **CHECK:** `productos_price_type_check` -> `CHECK (price_type::text = ANY (ARRAY['simple', 'variants']))`
- **Índices:**
  - `productos_pkey` (`UNIQUE (id)`)
  - `productos_nombre_categoria_unique` (`UNIQUE (nombre, categoria_id)`) — redundante/sensible a mayúsculas respecto al siguiente
  - `ux_productos_nombre_categoria` (`UNIQUE (lower(nombre::text), categoria_id)`)

#### 3) `public.producto_fotos` (50 filas)
- **Columnas:**
  | # | Columna | Tipo | Nullable | Default / Identity |
  | --- | --- | --- | --- | --- |
  | 1 | `id` | `bigint` (`int8`) | `NO` | `GENERATED ALWAYS AS IDENTITY` |
  | 2 | `producto_id` | `bigint` (`int8`) | `YES` | — |
  | 3 | `url` | `text` | `NO` | — |
- **PK:** `producto_fotos_pkey` -> `PRIMARY KEY (id)`
- **FKs:** `producto_fotos_producto_id_fkey` -> `FOREIGN KEY (producto_id) REFERENCES productos(id) ON DELETE CASCADE`
- **UNIQUE / CHECK:** Ninguna.
- **Índices:** `producto_fotos_pkey (id)` *(sin índice sobre `producto_id`)*.

#### 4) `public.producto_variantes` (21 filas)
- **Columnas:**
  | # | Columna | Tipo | Nullable | Default / Identity |
  | --- | --- | --- | --- | --- |
  | 1 | `id` | `bigint` (`int8`) | `NO` | `GENERATED ALWAYS AS IDENTITY` |
  | 2 | `producto_id` | `bigint` (`int8`) | `YES` | — |
  | 3 | `nombre` | `character varying` | `NO` | — |
  | 4 | `precio` | `numeric(10,2)` | `NO` | — |
  | 5 | `costo` | `numeric(10,2)` | `YES` | — |
  | 6 | `descuento` | `numeric(10,2)` | `YES` | — |
  | 7 | `sku` | `character varying` | `YES` | — |
  | 8 | `embalaje` | `character varying` | `YES` | — |
  | 9 | `disponible` | `boolean` | `YES` | `true` |
  | 10 | `created_at` | `timestamp without time zone` | `YES` | `now()` |
  | 11 | `updated_at` | `timestamp without time zone` | `YES` | `now()` |
- **PK:** `producto_variantes_pkey` -> `PRIMARY KEY (id)`
- **FKs:** `producto_variantes_producto_id_fkey` -> `FOREIGN KEY (producto_id) REFERENCES productos(id) ON DELETE CASCADE`
- **UNIQUE / CHECK:** Ninguna declarada como constraint (`producto_variantes_unique` es índice único).
- **Índices:** `producto_variantes_pkey (id)`, `producto_variantes_unique (UNIQUE (producto_id, nombre))`.

#### 5) `public.modificador_categorias` (2 filas)
- **Columnas:**
  | # | Columna | Tipo | Nullable | Default / Identity |
  | --- | --- | --- | --- | --- |
  | 1 | `id` | `bigint` (`int8`) | `NO` | `GENERATED ALWAYS AS IDENTITY` |
  | 2 | `nombre` | `character varying` | `NO` | — |
  | 3 | `descripcion` | `text` | `YES` | — |
  | 4 | `visible` | `boolean` | `YES` | `true` |
  | 5 | `created_at` | `timestamp without time zone` | `YES` | `now()` |
  | 6 | `updated_at` | `timestamp without time zone` | `YES` | `now()` |
  | 7 | `tipo_seleccion` | `character varying(20)` | `NO` | `'CHECKBOX'::character varying` |
  | 8 | `min_selections` | `integer` (`int4`) | `NO` | `0` |
  | 9 | `max_selections` | `integer` (`int4`) | `NO` | `99` |
  | 10 | `obligatorio` | `boolean` | `NO` | `false` |
  | 11 | `orden_visual` | `integer` (`int4`) | `NO` | `10` |
- **PK:** `modificador_categorias_pkey` -> `PRIMARY KEY (id)`
- **CHECK:** `chk_modificador_categorias_tipo_seleccion` -> `CHECK (tipo_seleccion::text = ANY (ARRAY['RADIO', 'CHECKBOX', 'STEPPER']))`
- **Índices:** `modificador_categorias_pkey (id)`, `ux_modificador_categoria_nombre (UNIQUE (lower(nombre::text)))`.

#### 6) `public.modificadores` (12 filas)
- **Columnas:**
  | # | Columna | Tipo | Nullable | Default / Identity |
  | --- | --- | --- | --- | --- |
  | 1 | `id` | `bigint` (`int8`) | `NO` | `GENERATED ALWAYS AS IDENTITY` |
  | 2 | `categoria_id` | `bigint` (`int8`) | `YES` | — |
  | 3 | `nombre` | `character varying` | `NO` | — |
  | 4 | `precio` | `numeric(10,2)` | `NO` | — |
  | 5 | `costo` | `numeric(10,2)` | `YES` | — |
  | 6 | `descuento` | `numeric(10,2)` | `YES` | — |
  | 7 | `sku` | `character varying` | `YES` | — |
  | 8 | `visible` | `boolean` | `YES` | `true` |
  | 9 | `cantidad_maxima` | `integer` (`int4`) | `YES` | `1` |
  | 10 | `created_at` | `timestamp without time zone` | `YES` | `now()` |
  | 11 | `updated_at` | `timestamp without time zone` | `YES` | `now()` |
  | 12 | `disponible` | `boolean` | `NO` | `true` |
- **PK:** `modificadores_pkey` -> `PRIMARY KEY (id)`
- **FKs:** `modificadores_categoria_id_fkey` -> `FOREIGN KEY (categoria_id) REFERENCES modificador_categorias(id)` (`ON DELETE NO ACTION`)
- **Índices:** `modificadores_pkey (id)`, `ux_modificadores_nombre_categoria (UNIQUE (lower(nombre::text), categoria_id))` *(sin índice con `categoria_id` como columna líder)*.

#### 7) `public.producto_modificadores` (143 filas)
- **Columnas:** *(Nota: `attnum` 1 fue eliminado en el pasado; `ordinal_position` inicia en 2.)*
  | # | Columna | Tipo | Nullable | Default / Identity |
  | --- | --- | --- | --- | --- |
  | 2 | `producto_id` | `bigint` (`int8`) | `YES` | — |
  | 3 | `modificador_id` | `bigint` (`int8`) | `YES` | — |
  | 4 | `cantidad_maxima` | `integer` (`int4`) | `YES` | — |
  | 5 | `created_at` | `timestamp without time zone` | `YES` | `now()` |
  | 6 | `updated_at` | `timestamp without time zone` | `YES` | `now()` |
- **PK:** **NINGUNA** (alertado por advisor `0004_no_primary_key`).
- **FKs:**
  - `producto_modificadores_producto_id_fkey` -> `FOREIGN KEY (producto_id) REFERENCES productos(id) ON DELETE CASCADE`
  - `producto_modificadores_modificador_id_fkey` -> `FOREIGN KEY (modificador_id) REFERENCES modificadores(id) ON DELETE CASCADE`
- **Índices:** `ux_producto_modificador (UNIQUE (producto_id, modificador_id))` *(sin índice para `modificador_id`)*.

#### 8) `public.clientes` (51 filas)
- **Columnas:**
  | # | Columna | Tipo | Nullable | Default / Identity |
  | --- | --- | --- | --- | --- |
  | 1 | `id` | `bigint` (`int8`) | `NO` | `GENERATED ALWAYS AS IDENTITY` |
  | 2 | `nombre` | `character varying` | `YES` | — |
  | 3 | `telefono` | `character varying` | `YES` | — |
  | 4 | `email` | `character varying` | `YES` | — |
  | 5 | `direccion` | `text` | `YES` | — |
  | 6 | `created_at` | `timestamp without time zone` | `YES` | `now()` |
- **PK:** `clientes_pkey` -> `PRIMARY KEY (id)`
- **FKs / UNIQUE / CHECK:** Ninguna.
- **Índices:** `clientes_pkey (id)`, `idx_clientes_telefono (telefono)`.

#### 9) `public.tipos_servicio` (3 filas)
- **Columnas:**
  | # | Columna | Tipo | Nullable | Default / Identity |
  | --- | --- | --- | --- | --- |
  | 1 | `id` | `bigint` (`int8`) | `NO` | `GENERATED ALWAYS AS IDENTITY` |
  | 2 | `nombre` | `character varying` | `NO` | — |
- **PK:** `tipos_servicio_pkey` -> `PRIMARY KEY (id)`
- **Índices:** `tipos_servicio_pkey (id)`.

#### 10) `public.metodos_pago` (3 filas)
- **Columnas:**
  | # | Columna | Tipo | Nullable | Default / Identity |
  | --- | --- | --- | --- | --- |
  | 1 | `id` | `bigint` (`int8`) | `NO` | `GENERATED ALWAYS AS IDENTITY` |
  | 2 | `nombre` | `character varying` | `NO` | — |
  | 3 | `tipo` | `character varying` | `NO` | — |
  | 4 | `created_at` | `timestamp without time zone` | `YES` | `now()` |
  | 5 | `updated_at` | `timestamp without time zone` | `YES` | `now()` |
- **PK:** `metodos_pago_pkey` -> `PRIMARY KEY (id)`
- **CHECK:** `metodos_pago_tipo_check` -> `CHECK (tipo::text = ANY (ARRAY['manual', 'online']))`
- **Índices:** `metodos_pago_pkey (id)`.

#### 11) `public.turnos` (3 filas)
- **Columnas:**
  | # | Columna | Tipo | Nullable | Default / Identity |
  | --- | --- | --- | --- | --- |
  | 1 | `id` | `bigint` (`int8`) | `NO` | `GENERATED ALWAYS AS IDENTITY` |
  | 2 | `nombre` | `character varying` | `NO` | — |
  | 3 | `hora_inicio` | `time without time zone` | `YES` | — |
  | 4 | `hora_fin` | `time without time zone` | `YES` | — |
- **PK:** `turnos_pkey` -> `PRIMARY KEY (id)`
- **Índices:** `turnos_pkey (id)`.

#### 12) `public.orders` (1,183 filas)
- **Columnas:**
  | # | Columna | Tipo | Nullable | Default / Identity |
  | --- | --- | --- | --- | --- |
  | 1 | `id` | `bigint` (`int8`) | `NO` | `GENERATED ALWAYS AS IDENTITY` |
  | 2 | `cliente_id` | `bigint` (`int8`) | `YES` | — |
  | 3 | `fecha_creacion` | `timestamp with time zone` | `YES` | `now()` |
  | 4 | `fecha_cierre` | `timestamp with time zone` | `YES` | — |
  | 5 | `total` | `numeric(10,2)` | `NO` | — |
  | 6 | `propina` | `numeric(10,2)` | `YES` | `0` |
  | 7 | `estado_pedido` | `character varying` | `NO` | `'pendiente'::character varying` |
  | 8 | `estado_pago` | `character varying` | `NO` | `'pendiente'::character varying` |
  | 9 | `metodo_pago_id` | `bigint` (`int8`) | `YES` | — |
  | 10 | `tipo_servicio_id` | `bigint` (`int8`) | `YES` | — |
  | 11 | `turno_id` | `bigint` (`int8`) | `YES` | — |
  | 12 | `client_request_id` | `text` | `YES` | — |
  | 13 | `numero_orden` | `integer` (`int4`) | `YES` | — |
  | 14 | `nota_general` | `text` | `YES` | — |
  | 15 | `motivo_cancelacion` | `text` | `YES` | — |
  | 16 | `numero_mesa` | `character varying(50)` | `YES` | — |
  | 17 | `direccion_entrega` | `text` | `YES` | — |
  | 18 | `latitude` | `numeric(10,7)` | `YES` | — |
  | 19 | `longitude` | `numeric(10,7)` | `YES` | — |
  | 20 | `accuracy` | `numeric(8,2)` | `YES` | — |
  | 21 | `referencias` | `text` | `YES` | — |
- **PK:** `orders_pkey` -> `PRIMARY KEY (id)`
- **FKs:**
  - `orders_cliente_id_fkey` -> `FOREIGN KEY (cliente_id) REFERENCES clientes(id)`
  - `orders_metodo_pago_id_fkey` -> `FOREIGN KEY (metodo_pago_id) REFERENCES metodos_pago(id)`
  - `orders_tipo_servicio_id_fkey` -> `FOREIGN KEY (tipo_servicio_id) REFERENCES tipos_servicio(id)`
  - `orders_turno_id_fkey` -> `FOREIGN KEY (turno_id) REFERENCES turnos(id)`
- **CHECK:**
  - `estado_pago_check` -> `CHECK (estado_pago::text = ANY (ARRAY['pendiente', 'pagado', 'fallido', 'reembolsado']))`
  - `estado_pedido_check` -> `CHECK (estado_pedido::text = ANY (ARRAY['pendiente', 'confirmado', 'entregado', 'cancelado']))`
- **Índices:**
  - `orders_pkey` (`UNIQUE (id)`)
  - `orders_client_request_id_uk` (`UNIQUE (client_request_id) WHERE (client_request_id IS NOT NULL)`)
  - `idx_orders_estado_pedido_turno` (`(estado_pedido, turno_id)`)
  - `idx_orders_servicio_creacion` (`(tipo_servicio_id, fecha_creacion DESC)`)
  *(Faltan índices sobre `cliente_id`, `metodo_pago_id`, `turno_id` como columna líder, y `(fecha_creacion DESC)`).*

#### 13) `public.order_items` (3,873 filas)
- **Columnas:**
  | # | Columna | Tipo | Nullable | Default / Identity |
  | --- | --- | --- | --- | --- |
  | 1 | `id` | `bigint` (`int8`) | `NO` | `GENERATED ALWAYS AS IDENTITY` |
  | 2 | `order_id` | `bigint` (`int8`) | `YES` | — |
  | 3 | `producto_id` | `bigint` (`int8`) | `YES` | — |
  | 4 | `nombre_producto` | `character varying` | `NO` | — |
  | 5 | `cantidad` | `integer` (`int4`) | `NO` | — |
  | 6 | `precio_unitario` | `numeric(10,2)` | `NO` | — |
  | 7 | `total` | `numeric(10,2)` | `NO` | — |
  | 8 | `nota` | `text` | `YES` | — |
  | 9 | `estado` | `text` | `YES` | `'activo'::text` |
  | 10 | `variante_id` | `bigint` (`int8`) | `YES` | — |
- **PK:** `order_items_pkey` -> `PRIMARY KEY (id)`
- **FKs:** `order_items_order_id_fkey` -> `FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE` *(no hay FK sobre `producto_id` ni `variante_id`)*.
- **CHECK:** Ninguna (`estado`, `cantidad`, `precio_unitario`, `total` sin CHECK).
- **Índices:** `order_items_pkey (id)` *(sin índice sobre `order_id` — causó `294,210` `seq_scan`!).*

#### 14) `public.order_item_modificadores` (93 filas)
- **Columnas:**
  | # | Columna | Tipo | Nullable | Default / Identity |
  | --- | --- | --- | --- | --- |
  | 1 | `id` | `bigint` (`int8`) | `NO` | `GENERATED ALWAYS AS IDENTITY` |
  | 2 | `order_item_id` | `bigint` (`int8`) | `YES` | — |
  | 3 | `nombre_modificador` | `character varying` | `NO` | — |
  | 4 | `cantidad` | `integer` (`int4`) | `NO` | — |
  | 5 | `precio_unitario` | `numeric(10,2)` | `NO` | — |
  | 6 | `modificador_id` | `bigint` (`int8`) | `YES` | — |
- **PK:** `order_item_modificadores_pkey` -> `PRIMARY KEY (id)`
- **FKs:** `order_item_modificadores_order_item_id_fkey` -> `FOREIGN KEY (order_item_id) REFERENCES order_items(id) ON DELETE CASCADE` *(no hay FK sobre `modificador_id`)*.
- **Índices:** `order_item_modificadores_pkey (id)` *(sin índice sobre `order_item_id` — causó `959,071` `seq_scan`!).*

#### 15) `public.order_daily_counter` (130 filas)
- **Columnas:**
  | # | Columna | Tipo | Nullable | Default / Identity |
  | --- | --- | --- | --- | --- |
  | 1 | `fecha` | `date` | `NO` | — |
  | 2 | `last_value` | `integer` (`int4`) | `NO` | — |
- **PK:** `order_daily_counter_pkey` -> `PRIMARY KEY (fecha)`
- **FKs / CHECK:** Ninguna.
- **Índices:** `order_daily_counter_pkey (fecha)`.

#### 16) `public.tickets` (1,150 filas)
- **Columnas:**
  | # | Columna | Tipo | Nullable | Default / Identity |
  | --- | --- | --- | --- | --- |
  | 1 | `id` | `bigint` (`int8`) | `NO` | `GENERATED ALWAYS AS IDENTITY` |
  | 2 | `order_id` | `bigint` (`int8`) | `YES` | — |
  | 3 | `tipo` | `character varying` | `NO` | — |
  | 4 | `impreso` | `boolean` | `YES` | `false` |
  | 5 | `created_at` | `timestamp without time zone` | `YES` | `now()` |
- **PK:** `tickets_pkey` -> `PRIMARY KEY (id)`
- **FKs:** `tickets_order_id_fkey` -> `FOREIGN KEY (order_id) REFERENCES orders(id)` (`ON DELETE NO ACTION`)
- **Índices:** `tickets_pkey (id)` *(sin índice sobre `order_id`)*.

#### 17) `public.order_requests` (87 filas)
- **Columnas:**
  | # | Columna | Tipo | Nullable | Default / Identity |
  | --- | --- | --- | --- | --- |
  | 1 | `id` | `bigint` (`int8`) | `NO` | `GENERATED ALWAYS AS IDENTITY` |
  | 2 | `cliente_id` | `bigint` (`int8`) | `YES` | — |
  | 3 | `request_code` | `character varying` | `YES` | — |
  | 4 | `estado` | `character varying` | `NO` | `'pending'::character varying` |
  | 5 | `total` | `numeric` *(sin precisión/escala)* | `NO` | — |
  | 6 | `nota_general` | `text` | `YES` | — |
  | 7 | `tipo_servicio_id` | `bigint` (`int8`) | `YES` | — |
  | 8 | `numero_mesa` | `character varying` | `YES` | — |
  | 9 | `direccion_entrega` | `text` | `YES` | — |
  | 10 | `motivo_rechazo` | `text` | `YES` | — |
  | 11 | `created_at` | `timestamp with time zone` | `YES` | `now()` |
  | 12 | `accepted_at` | `timestamp with time zone` | `YES` | — |
  | 13 | `metodo_pago_id` | `bigint` (`int8`) | `YES` | — |
  | 14 | `latitude` | `numeric(10,7)` | `YES` | — |
  | 15 | `longitude` | `numeric(10,7)` | `YES` | — |
  | 16 | `accuracy` | `numeric(8,2)` | `YES` | — |
  | 17 | `referencias` | `text` | `YES` | — |
- **PK:** `order_requests_pkey` -> `PRIMARY KEY (id)`
- **UNIQUE:** `order_requests_request_code_key` -> `UNIQUE (request_code)`
- **FKs:**
  - `order_requests_cliente_id_fkey` -> `FOREIGN KEY (cliente_id) REFERENCES clientes(id) ON DELETE SET NULL`
  - `order_requests_metodo_pago_id_fkey` -> `FOREIGN KEY (metodo_pago_id) REFERENCES metodos_pago(id) ON DELETE SET NULL`
  - `order_requests_tipo_servicio_id_fkey` -> `FOREIGN KEY (tipo_servicio_id) REFERENCES tipos_servicio(id) ON DELETE SET NULL`
- **CHECK:** `order_requests_estado_check` -> `CHECK (estado::text = ANY (ARRAY['pending', 'accepted', 'rejected', 'expired']))`
- **Índices:** `order_requests_pkey (id)`, `order_requests_request_code_key (request_code)`, `idx_order_requests_estado_created (estado, created_at DESC)`.

#### 18) `public.order_request_items` (229 filas)
- **Columnas:**
  | # | Columna | Tipo | Nullable | Default / Identity |
  | --- | --- | --- | --- | --- |
  | 1 | `id` | `bigint` (`int8`) | `NO` | `GENERATED ALWAYS AS IDENTITY` |
  | 2 | `request_id` | `bigint` (`int8`) | `YES` | — |
  | 3 | `producto_id` | `bigint` (`int8`) | `YES` | — |
  | 4 | `variante_id` | `bigint` (`int8`) | `YES` | — |
  | 5 | `nombre_producto` | `character varying` | `NO` | — |
  | 6 | `cantidad` | `integer` (`int4`) | `NO` | — |
  | 7 | `precio_unitario` | `numeric` *(sin precisión)* | `NO` | — |
  | 8 | `total` | `numeric` *(sin precisión)* | `NO` | — |
  | 9 | `nota` | `text` | `YES` | — |
- **PK:** `order_request_items_pkey` -> `PRIMARY KEY (id)`
- **FKs:**
  - `order_request_items_request_id_fkey` -> `FOREIGN KEY (request_id) REFERENCES order_requests(id) ON DELETE CASCADE`
  - `order_request_items_producto_id_fkey` -> `FOREIGN KEY (producto_id) REFERENCES productos(id) ON DELETE SET NULL`
  - `order_request_items_variante_id_fkey` -> `FOREIGN KEY (variante_id) REFERENCES producto_variantes(id) ON DELETE SET NULL`
- **Índices:** `order_request_items_pkey (id)` *(sin índice sobre `request_id`, `producto_id`, `variante_id` — causó `320,487` `seq_scan`!).*

#### 19) `public.order_request_item_modificadores` (32 filas)
- **Columnas:**
  | # | Columna | Tipo | Nullable | Default / Identity |
  | --- | --- | --- | --- | --- |
  | 1 | `id` | `bigint` (`int8`) | `NO` | `GENERATED ALWAYS AS IDENTITY` |
  | 2 | `request_item_id` | `bigint` (`int8`) | `YES` | — |
  | 3 | `modificador_id` | `bigint` (`int8`) | `YES` | — |
  | 4 | `nombre_modificador` | `character varying` | `NO` | — |
  | 5 | `cantidad` | `integer` (`int4`) | `NO` | — |
  | 6 | `precio_unitario` | `numeric` *(sin precisión)* | `NO` | `0` |
- **PK:** `order_request_item_modificadores_pkey` -> `PRIMARY KEY (id)`
- **FKs:**
  - `order_request_item_modificadores_request_item_id_fkey` -> `FOREIGN KEY (request_item_id) REFERENCES order_request_items(id) ON DELETE CASCADE`
  - `order_request_item_modificadores_modificador_id_fkey` -> `FOREIGN KEY (modificador_id) REFERENCES modificadores(id) ON DELETE SET NULL`
- **Índices:** `order_request_item_modificadores_pkey (id)` *(sin índice sobre `request_item_id` ni `modificador_id` — causó `869,175` `seq_scan`!).*

#### 20) `public.operation_queue` (0 filas)
- **Columnas:**
  | # | Columna | Tipo | Nullable | Default / Identity |
  | --- | --- | --- | --- | --- |
  | 1 | `id` | `integer` (`int4`) | `NO` | — *(ni siquiera es IDENTITY ni serial)* |
  | 2 | `uuid` | `text` | `NO` | — |
  | 3 | `type` | `text` | `NO` | — |
  | 4 | `payload` | `text` | `NO` | — |
  | 5 | `status` | `text` | `NO` | `'pending'::text` |
  | 6 | `retry_count` | `integer` (`int4`) | `NO` | `0` |
  | 7 | `last_error` | `text` | `YES` | — |
  | 8 | `locked_at` | `text` | `YES` | — |
  | 9 | `related_entity` | `text` | `YES` | — |
  | 10 | `created_at` | `integer` (`int4`) | `NO` | — |
- **PK:** `operation_queue_pkey` -> `PRIMARY KEY (id)`
- **UNIQUE:** `operation_queue_uuid_key` -> `UNIQUE (uuid)`
- **CHECK:** `operation_queue_status_check` -> `CHECK (status = ANY (ARRAY['pending', 'processing', 'failed', 'done', 'cancelled']))`
- **Índices:** `operation_queue_pkey (id)`, `operation_queue_uuid_key (uuid)`.
- **Observación:** Esquema tipo SQLite (`created_at` integer, `locked_at` text, `payload` text). No tiene uso en el frontend ni en backend actual.

---

### 2.3 Tablas de otros esquemas de plataforma (`auth`, `storage`, `realtime`, `vault`)

- **`auth` (27 tablas, gestionado por GoTrue):**
  - Con RLS habilitado (`relrowsecurity = true`): `users` (10 filas), `refresh_tokens` (685), `sessions` (52), `mfa_amr_claims` (52), `identities` (10), `one_time_tokens` (2), `schema_migrations` (84), `audit_log_entries` (0), `instances` (0), `mfa_factors` (0), `mfa_challenges` (0), `sso_providers` (0), `sso_domains` (0), `saml_providers` (0), `saml_relay_states` (0), `flow_state` (0).
  - Con `relrowsecurity = false` (todas en 0 filas, internas de GoTrue para OAuth/WebAuthn/SCIM/MFA recovery): `custom_oauth_providers`, `mfa_recovery_code_sets`, `mfa_recovery_codes`, `oauth_authorizations`, `oauth_client_states`, `oauth_clients`, `oauth_consents`, `scim_tokens`, `scim_users`, `webauthn_challenges`, `webauthn_credentials`. *(Nota: GoTrue gestiona `auth.*` y no está expuesto vía PostgREST).*
- **`storage` (10 tablas, todas con RLS habilitado):** `buckets` (1 fila), `objects` (51 filas), `migrations` (81 filas), `s3_multipart_uploads`, `s3_multipart_uploads_parts`, `buckets_analytics`, `buckets_vectors`, `vector_indexes`, `bucket_lifecycle_states`, `lifecycle_abandoned_artifacts` (0 filas en todas las demás).
- **`realtime` (10 tablas):** `messages` (tabla particionada con RLS activo + 7 particiones `messages_2026_11_21` a `messages_2026_11_27` con `rls_enabled = false`), `schema_migrations` (65 est., `rls_enabled = false`), `subscription` (0 filas, `rls_enabled = false`).
- **`vault`:** `vault.secrets` (`rls_enabled = false`, 0 filas) y vista `vault.decrypted_secrets`.

---

## 3. Funciones, Triggers, Vistas, Extensiones, Enums y Secuencias

### 3.1 Funciones en `public` (8 definiciones / 7 nombres únicos)

| Función | Argumentos | Retorno | Seguridad | `search_path` (`proconfig`) | Hallazgos críticos |
| --- | --- | --- | --- | --- | --- |
| `accept_order_request` | `(p_request_id bigint, p_metodo_pago_id bigint, p_turno_id bigint DEFAULT NULL)` | `jsonb` | `SECURITY DEFINER` | `NULL` (mutable) | Ejecutable por `anon` y `PUBLIC`. Calcula `numero_orden` con `CURRENT_DATE` (UTC) y `MAX()+1`, pero luego el trigger `trigger_set_numero_orden` lo sobreescribe con `get_next_order_number()` (MX), devolviendo al cliente un `numero_orden` potencialmente desfasado. |
| `confirmar_orden_al_agregar_item` | `()` | `trigger` | `SECURITY INVOKER` | `NULL` (mutable) | `UPDATE orders SET estado_pedido = 'confirmado' WHERE id = NEW.order_id AND estado_pedido = 'pendiente'`. |
| `generate_request_code` | `()` | `trigger` | `SECURITY INVOKER` | `NULL` (mutable) | Genera `REQ-YYYYMMDD-NNN` usando `CURRENT_DATE` (UTC) y `COUNT(*)+1` sin lock (posible colisión concurrente con `UNIQUE(request_code)`). |
| `get_next_order_number` | `()` | `integer` | `SECURITY INVOKER` | `NULL` (mutable) | Usa `America/Mexico_City` e `INSERT/UPDATE` sobre `order_daily_counter` con retry ante `unique_violation`. **Falla si el rol invocador no tiene política RLS en `order_daily_counter`** (hoy solo funciona dentro de `SECURITY DEFINER`). |
| `orders_create_v1` *(firma v1)* | `(in_client_request_id text, in_items jsonb)` | `bigint` | `SECURITY INVOKER` | `NULL` (mutable) | Sobrecarga heredada que crea la cabecera de orden en `total=0`; llamada por la firma v2. |
| `orders_create_v1` *(firma v2)* | `(p_cliente_id bigint, p_metodo_pago_id bigint, p_tipo_servicio_id bigint, p_turno_id bigint, p_propina numeric, p_items jsonb, p_client_request_id text)` | `jsonb` | `SECURITY DEFINER` | `NULL` (mutable) | Ejecutable por `anon` y `PUBLIC`. Toma precios de `productos.precio` / `producto_variantes.precio` **sin restar `descuento`**, **confía en `m->>'precio_unitario'` enviado por el cliente** para modificadores y no valida disponibilidad de modificadores ni `p_propina >= 0`. |
| `set_numero_orden_diario` | `()` | `trigger` | `SECURITY INVOKER` | `NULL` (mutable) | Asigna `NEW.numero_orden := get_next_order_number()`. |
| `set_updated_at` | `()` | `trigger` | `SECURITY INVOKER` | `NULL` (mutable) | Asigna `new.updated_at = now()`. |

### 3.2 Triggers existentes en `public` (10 triggers)

| Tabla | Trigger | Momento / Evento | Función ejecutada |
| --- | --- | --- | --- |
| `categorias` | `trg_updated_at_categorias` | `BEFORE UPDATE` | `set_updated_at()` |
| `metodos_pago` | `trg_updated_at_metodos_pago` | `BEFORE UPDATE` | `set_updated_at()` |
| `modificador_categorias` | `trg_updated_at_modificador_categorias` | `BEFORE UPDATE` | `set_updated_at()` |
| `modificadores` | `trg_updated_at_modificadores` | `BEFORE UPDATE` | `set_updated_at()` |
| `producto_modificadores` | `trg_updated_at_producto_modificadores` | `BEFORE UPDATE` | `set_updated_at()` |
| `producto_variantes` | `trg_updated_at_producto_variantes` | `BEFORE UPDATE` | `set_updated_at()` |
| `productos` | `trg_updated_at_productos` | `BEFORE UPDATE` | `set_updated_at()` |
| `order_items` | `trigger_confirmar_orden` | `AFTER INSERT` | `confirmar_orden_al_agregar_item()` |
| `order_requests` | `trigger_generate_request_code` | `BEFORE INSERT` | `generate_request_code()` |
| `orders` | `trigger_set_numero_orden` | `BEFORE INSERT` | `set_numero_orden_diario()` |

### 3.3 Vistas, Extensiones, Enums y Secuencias

- **Vistas en `public`:** **0** vistas y **0** vistas materializadas.
- **Extensiones instaladas:** `plpgsql` (`1.0`, `pg_catalog`), `pgcrypto` (`1.3`, `extensions`), `uuid-ossp` (`1.1`, `extensions`), `pg_stat_statements` (`1.11`, `extensions`), `supabase_vault` (`0.3.1`, `vault`).
  - *Nota:* `pg_trgm`, `pgtap`, `pg_cron`, `pgmq`, `postgis` están disponibles en el catálogo pero **NO están instaladas** (`installed_version = null`).
- **Enums en `public`:** **0**. Los estados en `public` usan `character varying` / `text` con `CHECK` constraints (`auth` tiene 7 enums propios y `storage` tiene `buckettype`).
- **Secuencias en `public` (17 secuencias `bigint`, todas vinculadas a `GENERATED ALWAYS AS IDENTITY`):**
  `categorias_id_seq` (last: `10`), `clientes_id_seq` (`51`), `metodos_pago_id_seq` (`6`), `modificador_categorias_id_seq` (`6`), `modificadores_id_seq` (`16`), `order_item_modificadores_id_seq` (`94`), `order_items_id_seq` (`3876`), `order_request_item_modificadores_id_seq` (`33`), `order_request_items_id_seq` (`230`), `order_requests_id_seq` (`96`), `orders_id_seq` (`1198`), `producto_fotos_id_seq` (`84`), `producto_variantes_id_seq` (`86`), `productos_id_seq` (`115`), `tickets_id_seq` (`1150`), `tipos_servicio_id_seq` (`3`), `turnos_id_seq` (`4`). *(Nota: `operation_queue`, `order_daily_counter` y `producto_modificadores` no tienen secuencia).*

---

## 4. RLS, Privilegios (`GRANT`) y Exposición de Seguridad

### 4.1 Estado RLS y políticas por tabla en `public` (34 políticas en total)

Todas las 20 tablas de `public` tienen `relrowsecurity = true` y `relforcerowsecurity = false`. Asimismo, en **todas las 20 tablas**, `anon`, `authenticated` y `service_role` tienen `GRANT SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER`.

| Tabla | Políticas existentes | Roles | Comando | Condición (`USING` / `WITH CHECK`) | Diagnóstico real |
| --- | --- | --- | --- | --- | --- |
| `categorias` | `Categorías visibles para todos` | `{public}` | `SELECT` | `true` | Catálogo público |
| | `dev_all_categorias` | `{authenticated}` | `ALL` | `true` / `true` | Sin rol admin; duplica SELECT a `authenticated` |
| `productos` | `Productos visibles para todos` | `{public}` | `SELECT` | `true` | Expone productos ocultos (`visible = false`) y `costo` a `anon` |
| | `dev_all_productos` | `{authenticated}` | `ALL` | `true` / `true` | Sin rol; duplica SELECT |
| `producto_variantes` | `Variantes visibles para todos` | `{public}` | `SELECT` | `true` | Expone variantes y `costo` a `anon` |
| | `dev_all_producto_variantes` | `{authenticated}` | `ALL` | `true` / `true` | Sin rol; duplica SELECT |
| `producto_fotos` | `Fotos visibles para todos` | `{public}` | `SELECT` | `true` | Duplica SELECT a `authenticated` |
| | `producto_fotos_select_authenticated` | `{authenticated}` | `SELECT` | `(SELECT auth.uid()) IS NOT NULL` | Redundante con `Fotos visibles para todos` |
| | `producto_fotos_insert_authenticated` | `{authenticated}` | `INSERT` | `(SELECT auth.uid()) IS NOT NULL` | Sin rol admin |
| | `producto_fotos_delete_authenticated` | `{authenticated}` | `DELETE` | `true` | Sin verificar rol ni `auth.uid()` |
| `modificador_categorias` | `dev_all_modificador_categorias` | `{authenticated}` | `ALL` | `true` / `true` | **No hay política `anon` SELECT** (en el Menú Público hoy `modificador_categorias` embebida podría bloquearse o solo se muestra por fallback si se consulta como `anon` — *ver detalle abajo*) |
| `modificadores` | `dev_all_modificadores` | `{authenticated}` | `ALL` | `true` / `true` | **No hay política `anon` SELECT** |
| `producto_modificadores` | `dev_all_producto_modificadores` | `{authenticated}` | `ALL` | `true` / `true` | **No hay política `anon` SELECT** |
| `clientes` | `clientes_todo_public` | `{public}` | `ALL` | `true` / `true` | **CRÍTICO:** PII (`nombre`, `telefono`, `email`, `direccion`) legible, editable y borrable por cualquiera (`anon`) |
| | `Permitir selección anónima en clientes` | `{anon}` | `SELECT` | `true` | Redundante con `clientes_todo_public` |
| | `Permitir inserción anónima en clientes` | `{anon}` | `INSERT` | `true` | Redundante con `clientes_todo_public` |
| | `Permitir actualización anónima en clientes` | `{anon}` | `UPDATE` | `true` / `true` | Redundante con `clientes_todo_public` |
| | `dev_all_clientes` | `{authenticated}` | `ALL` | `true` / `true` | Redundante |
| `order_requests` | `order_requests_todo_public` | `{public}` | `ALL` | `true` / `true` | **CRÍTICO:** Todo `anon` puede leer, editar o borrar solicitudes de otros clientes |
| | `Permitir inserción anónima en order_requests` | `{anon}` | `INSERT` | `true` | Redundante |
| `order_request_items` | `order_request_items_todo_public` | `{public}` | `ALL` | `true` / `true` | **CRÍTICO:** Expuesto a lectura/escritura/borrado total por `anon` |
| | `Permitir inserción anónima en order_request_items` | `{anon}` | `INSERT` | `true` | Redundante |
| `order_request_item_modificadores` | `order_request_item_modificadores_todo_public` | `{public}` | `ALL` | `true` / `true` | **CRÍTICO:** Expuesto a lectura/escritura/borrado total por `anon` |
| | `Permitir inserción anónima en order_request_item_modificadore` | `{anon}` | `INSERT` | `true` | Redundante |
| `tipos_servicio` | `tipos_servicio_todo_public` | `{public}` | `ALL` | `true` / `true` | **CRÍTICO:** `anon` puede insertar/modificar/borrar catálogo `tipos_servicio` |
| | `Permitir selección anónima en tipos_servicio` | `{anon}` | `SELECT` | `true` | Redundante |
| | `dev_all_tipos_servicio` | `{authenticated}` | `ALL` | `true` / `true` | Redundante |
| `metodos_pago` | `Allow public read-only access to metodos_pago` | `{anon,authenticated}` | `SELECT` | `true` | Correcto para lectura pública; duplica SELECT con `dev_all` |
| | `dev_all_metodos_pago` | `{authenticated}` | `ALL` | `true` / `true` | Sin RBAC |
| `orders` | `dev_all_orders` | `{authenticated}` | `ALL` | `true` / `true` | Cualquier `authenticated` tiene control total |
| `order_items` | `dev_all_order_items` | `{authenticated}` | `ALL` | `true` / `true` | Cualquier `authenticated` tiene control total |
| `order_item_modificadores` | `dev_all_order_item_modificadores` | `{authenticated}` | `ALL` | `true` / `true` | Cualquier `authenticated` tiene control total |
| `tickets` | `dev_all_tickets` | `{authenticated}` | `ALL` | `true` / `true` | Cualquier `authenticated` tiene control total |
| `turnos` | `dev_all_turnos` | `{authenticated}` | `ALL` | `true` / `true` | Cualquier `authenticated` tiene control total |
| `operation_queue` | *(ninguna)* | — | — | — | `rls_enabled_no_policy` (denegado por defecto salvo `service_role`) |
| `order_daily_counter` | *(ninguna)* | — | — | — | `rls_enabled_no_policy` (rompe `INSERT` en `orders` para usuarios sin `SECURITY DEFINER`) |

> **Hallazgo sutil en Menú Público:** Al no existir políticas `TO anon` en `modificadores`, `modificador_categorias` ni `producto_modificadores`, cuando un comensal anónimo consulta `ProductsApi.getAll()` en `/menu`, PostgREST devuelve `productos`, `producto_variantes` y `producto_fotos`, pero los arreglos embebidos de `producto_modificadores` regresan vacíos (`[]`) para usuarios sin sesión — mientras un administrador logueado probando `/menu` en el mismo navegador sí los ve.

### 4.2 Privilegios sobre RPCs (`public`)

Todas las 8 definiciones de funciones en `public` tienen otorgado `EXECUTE` a `PUBLIC`, `anon`, `authenticated` y `service_role`. En particular, **`accept_order_request`** y **`orders_create_v1`** (7 params) son **`SECURITY DEFINER`** y están públicamente invocables sin sesión mediante `/rest/v1/rpc/...`.

### 4.3 Tablas sin RLS activo (`relrowsecurity = false`)

- En `public`: **0** tablas sin RLS (todas tienen `relrowsecurity = true`), aunque 5 tienen políticas `{public}` abiertas equivalente a no tener RLS.
- En `vault`: `vault.secrets` tiene `relrowsecurity = false` (gestionado por extensión `supabase_vault`).
- En `auth`: 11 tablas internas (`oauth_*`, `scim_*`, `webauthn_*`, `mfa_recovery_*`) tienen `relrowsecurity = false` (todas vacías).
- En `realtime`: `schema_migrations`, `subscription` y las particiones `messages_2026_*` tienen `relrowsecurity = false` (la tabla padre `realtime.messages` sí tiene `relrowsecurity = true`).

---

## 5. Realtime, Storage y Vault

### 5.1 Supabase Realtime

| Publicación | `puballtables` | Operaciones | Tablas incluidas |
| --- | --- | --- | --- |
| `supabase_realtime` | `false` | `INSERT, UPDATE, DELETE, TRUNCATE` | **`public.order_requests`** *(única tabla de negocio publicada)* |
| `supabase_realtime_messages_publication` | `false` | `INSERT, UPDATE, DELETE, TRUNCATE` | `realtime.messages_2026_11_21` .. `2026_11_27` |

> **Desfase con el código:** `OrdersService.subscribeRealtime()` (`src/app/core/services/orders.service.ts:255`) se suscribe a `postgres_changes` sobre `public.orders`, **pero `public.orders` NO está agregada a la publicación `supabase_realtime`**; por tanto, los cambios en tiempo real sobre `orders` en `/orders/by-service` actualmente no se reciben vía Postgres Changes.

### 5.2 Supabase Storage

- **Bucket existente:** `imagenes` (`id: imagenes`, `public: true`, `file_size_limit: null`, `allowed_mime_types: null`, `avif_autodetection: false`, `type: STANDARD`, `versioning_status: DISABLED`).
- **Volumen:** `51` objetos (`1,836,393` bytes ≈ `1.75 MB`), frente a `50` filas en `public.producto_fotos` (1 objeto potencialmente huérfano).
- **Políticas en `storage.objects` (3 políticas):**
  - `imagenes_select_authenticated`: `SELECT` `TO authenticated`, `USING (bucket_id = 'imagenes')`. *(El acceso a archivos se hace por URL pública `/object/public/imagenes/...`).*
  - `imagenes_insert_authenticated`: `INSERT` `TO authenticated`, `WITH CHECK (bucket_id = 'imagenes')`.
  - `imagenes_delete_authenticated`: `DELETE` `TO authenticated`, `USING ((bucket_id = 'imagenes') AND (auth.uid() IS NOT NULL))`.
  - *Ausencias:* No existe política `UPDATE` (fallarían cargas con `upsert: true`), no hay límite de tamaño ni restricción de MIME en el bucket ni validación por carpeta/sucursal.

### 5.3 Supabase Vault

- Extensión `supabase_vault` (`0.3.1`) instalada en el esquema `vault`.
- `vault.secrets`: **0 secretos almacenados** (`vault_secrets_count = 0`).

---

## 6. Migraciones: Estado en BD vs. Repositorio (Drift)

| Origen | Migraciones registradas | Estado |
| --- | --- | --- |
| **Base de datos (`list_migrations` / `supabase_migrations`)** | **0** (`[]`, el esquema `supabase_migrations` no existe en la BD) | Sin historial gestionado |
| **Repositorio (`supabase/migrations/`)** | **4 archivos** (listados abajo) | Aplicados manualmente fuera de CLI |

Archivos en `supabase/migrations/`:
1. `20261001_add_referencias_and_public_payment_methods.sql` — Agrega `referencias` a `order_requests` y `orders`, habilita lectura pública de `metodos_pago`, actualiza `accept_order_request`. *(Sí presente en la BD).*
2. `20261001_order_pipeline_omnichannel.sql` — Agrega `metodo_pago_id`, `latitude`, `longitude`, `accuracy` en `order_requests`/`orders`, `variante_id`/`modificador_id`, 3 índices compuestos y `accept_order_request` v1. *(Sí presente en la BD; `accept_order_request` fue sobreescrita por la migración anterior).*
3. `20261005_add_disponible_to_modificadores.sql` — Agrega `modificadores.disponible` con backfill `disponible = visible`. *(Sí presente en la BD).*
4. `20261005_add_rules_to_modificador_categorias.sql` — Agrega `tipo_seleccion`, `min_selections`, `max_selections`, `obligatorio`, `orden_visual` + `CHECK` en `modificador_categorias`. *(Sí presente en la BD).*

**Diagnóstico de drift:** El esquema base inicial (tablas `categorias`, `productos`, `orders`, `order_items`, `order_requests`, `operation_queue`, `order_daily_counter`, `tickets`, `turnos`, `clientes`, `metodos_pago`, `tipos_servicio`, funciones `orders_create_v1`, `get_next_order_number`, `set_updated_at`, todas las políticas `dev_all_*` y `*_todo_public`, y el bucket `imagenes`) **no existe en ningún archivo de `supabase/migrations/` del repositorio**. Además no existe `supabase/config.toml` ni integración Supabase CLI local.

---

## 7. Volumen Aproximado y Métricas de Integridad por Tabla

| Tabla (`public`) | Filas exactas | `seq_scan` | `idx_scan` | Tamaño total | Observación / Salud de datos |
| --- | ---: | ---: | ---: | --- | --- |
| `order_items` | 3,873 | 294,210 | 695 | 544 kB | **43** `producto_id` huérfanos; **291** ítems de productos `variants` con `variante_id NULL`; sin índice en `order_id`. |
| `orders` | 1,183 | 5,811 | 23,793 | 472 kB | Rango `2026-02-28` a `2026-11-24`. **1,133** sin `cliente_id`, **1,169** sin `turno_id`, **17** sin `numero_orden`, **29** con `motivo_cancelacion` pero `estado_pedido <> 'cancelado'`. |
| `tickets` | 1,150 | 13 | 79 | 160 kB | 424 `ticket_cocina`, 726 `ticket_llevar`; 0 huérfanos de `order_id`. |
| `order_request_items` | 229 | 320,487 | 63 | 72 kB | Sin índice en `request_id`; 16 filas con `variante_id`. |
| `producto_modificadores` | 143 | 3,390 | 130,099 | 56 kB | **Sin Primary Key**; 13 de 13 productos asignan subconjuntos parciales de su categoría de modificadores. |
| `order_daily_counter` | 130 | 966 | 268 | 56 kB | Sin políticas RLS. |
| `order_item_modificadores` | 93 | 959,071 | 146 | 32 kB | **73** filas con `modificador_id IS NULL`; sin índice en `order_item_id`. |
| `order_requests` | 87 | 7,167 | 378 | 96 kB | 51 `accepted`, 29 `pending`, 7 `rejected`; 56 sin `metodo_pago_id`; 14 con GPS. |
| `productos` | 72 | 55,392 | 5,333 | 112 kB | 68 `simple`, 4 `variants`; `0` con costo o descuento `> 0`. |
| `clientes` | 51 | 83,898 | 135,745 | 48 kB | 0 teléfonos nulos o duplicados actualmente (sin UNIQUE en BD). |
| `producto_fotos` | 50 | 470,123 | 169 | 64 kB | Sin índice en `producto_id`. |
| `order_request_item_modificadores` | 32 | 869,175 | 22 | 32 kB | Sin índice en `request_item_id`. |
| `producto_variantes` | 21 | 466,285 | 139 | 80 kB | `0` con costo o descuento `> 0`. |
| `modificadores` | 12 | 22,077 | 402 | 48 kB | `0` con costo `> 0`. |
| `categorias` | 7 | 7,297 | 647 | 80 kB | 0 anomalías. |
| `metodos_pago` | 3 | 39 | 20,134 | 32 kB | 1 `manual`, 2 `online`. |
| `tipos_servicio` | 3 | 35 | 101,932 | 32 kB | Catálogo fijo (Mesa / Para Llevar / Delivery). |
| `turnos` | 3 | 47 | 312 | 32 kB | Solo se consulta embebido en `getOrderById`. |
| `modificador_categorias` | 2 | 24,276 | 202 | 48 kB | Con reglas de selección desde migración `20261005`. |
| `operation_queue` | 0 | 18 | 123 | 24 kB | Sin uso activo en el proyecto; sin políticas RLS. |

*(En `auth.users`: 10 usuarios registrados. En `storage.objects`: 51 archivos.)*

---

## 8. Uso Actual de la Base de Datos en el Código del Proyecto

- **Cliente Supabase:** `@supabase/supabase-js` `2.98.0` instanciado en [supabase.service.ts](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/src/app/shared/data-access/supabase.service.ts) con URL y `anon` key desde `src/environments/environment*.ts` y `persistSession: isBrowser`.
- **Tipos generados:** **No existen** (`supabase gen types typescript` nunca se ha configurado). El proyecto usa interfaces manuales en [order.model.ts](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/src/app/core/models/order.model.ts), [product.model.ts](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/src/app/core/models/product.model.ts), [category.model.ts](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/src/app/core/models/category.model.ts) y [orders-requests.service.ts](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/src/app/core/services/orders-requests.service.ts).
- **Edge Functions:** **0** desplegadas ni en `supabase/functions/`.
- **Cola offline real:** Usa IndexedDB (`nordikos-orders-db` en [order-db.service.ts](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/src/app/core/services/order-db.service.ts)), no la tabla `public.operation_queue`.

### Contratos de código que NO se deben romper sin actualización coordinada

| Archivo del proyecto | Tablas / RPC / Storage usados | Operaciones y columnas críticas |
| --- | --- | --- |
| [categories.api.ts](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/src/app/core/api/categories.api.ts) & [categories.service.ts](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/src/app/core/services/categories.service.ts) | `categorias`, `productos`, `producto_fotos` | `SELECT *, productos(count)` ordenado por `orden, nombre`; `INSERT/UPDATE/DELETE` por `id`; borrado en cascada manual desde servicio. |
| [products.api.ts](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/src/app/core/api/products.api.ts) & [products.service.ts](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/src/app/core/services/products.service.ts) | `productos`, `producto_variantes`, `producto_fotos`, `producto_modificadores`, `modificadores`, `modificador_categorias`, `order_request_items` | Join anidado `producto_variantes(*)`, `producto_fotos(*)`, `producto_modificadores(modificador_id, modificadores(*, modificador_categorias(*)))`; conteo histórico en `order_request_items` por `(producto_id, variante_id IS NOT NULL)`. **Nota:** `ProductsService.update()` aún intenta escribir la columna inexistente `imagen_url` si cambian fotos. |
| [modifiers.service.ts](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/src/app/core/services/modifiers/modifiers.service.ts) | `modificador_categorias`, `modificadores`, `producto_modificadores` | CRUD completo; toggle directo de `visible` y `disponible`; `upsert` y `delete` por `(producto_id, modificador_id)` en `producto_modificadores`. *(La rama `menu` refuerza el requisito de respetar `disponible` y `visible` también en variantes y modificadores).* |
| [orders.api.ts](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/src/app/core/api/orders.api.ts), [orders.service.ts](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/src/app/core/services/orders.service.ts) & [orders.repository.ts](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/src/app/core/repositories/orders.repository.ts) | `orders`, `order_items`, `order_item_modificadores`, `clientes`, `tipos_servicio`, `metodos_pago`, `turnos`, `tickets`, RPC `orders_create_v1` | `rpc('orders_create_v1', { p_client_request_id, p_cliente_id, p_items, p_metodo_pago_id, p_propina, p_tipo_servicio_id, p_turno_id })`; `UPDATE` directo de `nota_general`, `total`, `propina`, `estado_pedido`, `estado_pago`, `fecha_cierre`, `motivo_cancelacion`, `tipo_servicio_id`, `numero_mesa`, `direccion_entrega`, `metodo_pago_id`; edición de ítems con `INSERT`/`UPDATE` directo a `order_items` y `order_item_modificadores`; `INSERT` a `tickets`; Realtime channel sobre `orders`. |
| [orders-requests.api.ts](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/src/app/core/api/orders-requests.api.ts) & [orders-requests.service.ts](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/src/app/core/services/orders-requests.service.ts) | `clientes`, `order_requests`, `order_request_items`, `order_request_item_modificadores`, `metodos_pago`, `tipos_servicio`, RPC `accept_order_request` | Desde `/menu` (`anon`): búsqueda por `clientes.telefono`, `INSERT/UPDATE` en `clientes`, `INSERT` secuencial en `order_requests` -> `order_request_items` -> `order_request_item_modificadores`. Desde POS (`/orders/requests`): `rpc('accept_order_request', { p_request_id, p_metodo_pago_id, p_turno_id })`, `UPDATE` rechazo en `order_requests`, Realtime en `order_requests`. |
| [supabase-order.repository.ts](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/src/app/features/tickets/infrastructure/repositories/supabase-order.repository.ts) | `orders`, `order_items`, `order_item_modificadores`, `clientes`, `tipos_servicio` | Lectura de orden e ítems para renderizado de tickets HTML / ESC/POS / PDF / WhatsApp. |
| [supabase-storage.service.ts](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/src/app/core/services/supabase-storage.service.ts), [featured-section.ts](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/src/app/pages/landing/sections/featured/featured-section.ts), [menu-categories-section.ts](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/src/app/pages/landing/sections/menu-categories/menu-categories-section.ts) | Storage bucket `imagenes`, `producto_fotos` | Sube archivos a `imagenes/productos/{uuid}.{ext}` y usa URLs públicas `/storage/v1/object/public/imagenes/productos/...` (incluyendo **10 URLs hardcodeadas** en el Landing). |
| [auth.services.ts](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/src/app/auth/data-access/auth.services.ts) | `auth.users` | `signUp` envía `options.data.name` (no `full_name`); `signInWithPassword`, `getSession`, `onAuthStateChange`. |

---

## 9. Resultado Íntegro de `get_advisors` (Seguridad, Rendimiento y Salud)

Resultados obtenidos el `2026-11-24T15:45:16Z`–`15:45:19Z` sobre `dbltmjhhukhjrhyvurlo`, clasificados por severidad:

### 9.1 Seguridad (`type: "security"`)

- **CRITICAL / ERROR:** Ninguno reportado por el linter automático *(Nota de auditoría: aunque el linter no marca `rls_disabled`, existen 5 políticas `*_todo_public` en `public` que equivalen funcionalmente a desactivar RLS frente a `anon`)*.
- **WARN (4 categorías, 13 hallazgos):**
  1. **`function_search_path_mutable` (`0011_function_search_path_mutable`, count: 8):**
     - `Function public.get_next_order_number has a role mutable search_path`
     - `Function public.set_numero_orden_diario has a role mutable search_path`
     - `Function public.confirmar_orden_al_agregar_item has a role mutable search_path`
     - `Function public.orders_create_v1 has a role mutable search_path` *(sobrecarga 1)*
     - `Function public.set_updated_at has a role mutable search_path`
     - `Function public.accept_order_request has a role mutable search_path`
     - `Function public.generate_request_code has a role mutable search_path`
     - `Function public.orders_create_v1 has a role mutable search_path` *(sobrecarga 2)*
     - Remediación: `https://supabase.com/docs/guides/database/database-linter?lint=0011_function_search_path_mutable`
  2. **`anon_security_definer_function_executable` (`0028_anon_security_definer_function_executable`, count: 2):**
     - `Function public.accept_order_request(p_request_id bigint, p_metodo_pago_id bigint, p_turno_id bigint) can be executed by the anon role as a SECURITY DEFINER function via /rest/v1/rpc/accept_order_request. Revoke EXECUTE or switch it to SECURITY INVOKER if that is not intentional.`
     - `Function public.orders_create_v1(p_cliente_id bigint, p_metodo_pago_id bigint, p_tipo_servicio_id bigint, p_turno_id bigint, p_propina numeric, p_items jsonb, p_client_request_id text) can be executed by the anon role as a SECURITY DEFINER function via /rest/v1/rpc/orders_create_v1. Revoke EXECUTE or switch it to SECURITY INVOKER if that is not intentional.`
     - Remediación: `https://supabase.com/docs/guides/database/database-linter?lint=0028_anon_security_definer_function_executable`
  3. **`authenticated_security_definer_function_executable` (`0029_authenticated_security_definer_function_executable`, count: 2):**
     - `Function public.accept_order_request(p_request_id bigint, p_metodo_pago_id bigint, p_turno_id bigint) can be executed by the authenticated role as a SECURITY DEFINER function via /rest/v1/rpc/accept_order_request.`
     - `Function public.orders_create_v1(p_cliente_id bigint, p_metodo_pago_id bigint, p_tipo_servicio_id bigint, p_turno_id bigint, p_propina numeric, p_items jsonb, p_client_request_id text) can be executed by the authenticated role as a SECURITY DEFINER function via /rest/v1/rpc/orders_create_v1.`
     - Remediación: `https://supabase.com/docs/guides/database/database-linter?lint=0029_authenticated_security_definer_function_executable`
  4. **`auth_leaked_password_protection` (count: 1):**
     - `Leaked password protection is currently disabled. Supabase Auth prevents the use of compromised passwords by checking against HaveIBeenPwned.org. Enable this feature to enhance security.`
     - Remediación: `https://supabase.com/docs/guides/auth/password-security#password-strength-and-leaked-password-protection`
- **INFO (1 categoría, 2 hallazgos):**
  1. **`rls_enabled_no_policy` (`0008_rls_enabled_no_policy`, count: 2):**
     - `Table public.operation_queue has RLS enabled, but no policies exist`
     - `Table public.order_daily_counter has RLS enabled, but no policies exist`
     - Remediación: `https://supabase.com/docs/guides/database/database-linter?lint=0008_rls_enabled_no_policy`

### 9.2 Rendimiento (`type: "performance"`)

- **WARN (1 categoría, 20 hallazgos):**
  1. **`multiple_permissive_policies` (`0006_multiple_permissive_policies`, count: 20):**
     - `public.categorias` (`authenticated`, `SELECT`): `{"Categorías visibles para todos", dev_all_categorias}`
     - `public.clientes` (`anon`, `INSERT`): `{"Permitir inserción anónima en clientes", clientes_todo_public}`
     - `public.clientes` (`anon`, `SELECT`): `{"Permitir selección anónima en clientes", clientes_todo_public}`
     - `public.clientes` (`anon`, `UPDATE`): `{"Permitir actualización anónima en clientes", clientes_todo_public}`
     - `public.clientes` (`authenticated`, `DELETE`): `{clientes_todo_public, dev_all_clientes}`
     - `public.clientes` (`authenticated`, `INSERT`): `{clientes_todo_public, dev_all_clientes}`
     - `public.clientes` (`authenticated`, `SELECT`): `{clientes_todo_public, dev_all_clientes}`
     - `public.clientes` (`authenticated`, `UPDATE`): `{clientes_todo_public, dev_all_clientes}`
     - `public.metodos_pago` (`authenticated`, `SELECT`): `{"Allow public read-only access to metodos_pago", dev_all_metodos_pago}`
     - `public.order_request_item_modificadores` (`anon`, `INSERT`): `{"Permitir inserción anónima en order_request_item_modificadore", order_request_item_modificadores_todo_public}`
     - `public.order_request_items` (`anon`, `INSERT`): `{"Permitir inserción anónima en order_request_items", order_request_items_todo_public}`
     - `public.order_requests` (`anon`, `INSERT`): `{"Permitir inserción anónima en order_requests", order_requests_todo_public}`
     - `public.producto_fotos` (`authenticated`, `SELECT`): `{"Fotos visibles para todos", producto_fotos_select_authenticated}`
     - `public.producto_variantes` (`authenticated`, `SELECT`): `{"Variantes visibles para todos", dev_all_producto_variantes}`
     - `public.productos` (`authenticated`, `SELECT`): `{"Productos visibles para todos", dev_all_productos}`
     - `public.tipos_servicio` (`anon`, `SELECT`): `{"Permitir selección anónima en tipos_servicio", tipos_servicio_todo_public}`
     - `public.tipos_servicio` (`authenticated`, `DELETE`): `{dev_all_tipos_servicio, tipos_servicio_todo_public}`
     - `public.tipos_servicio` (`authenticated`, `INSERT`): `{dev_all_tipos_servicio, tipos_servicio_todo_public}`
     - `public.tipos_servicio` (`authenticated`, `SELECT`): `{dev_all_tipos_servicio, tipos_servicio_todo_public}`
     - `public.tipos_servicio` (`authenticated`, `UPDATE`): `{dev_all_tipos_servicio, tipos_servicio_todo_public}`
     - Remediación: `https://supabase.com/docs/guides/database/database-linter?lint=0006_multiple_permissive_policies`
- **INFO (3 categorías, 20 hallazgos):**
  1. **`unindexed_foreign_keys` (`0001_unindexed_foreign_keys`, count: 18):**
     - `modificadores.modificadores_categoria_id_fkey` (`categoria_id`)
     - `order_item_modificadores.order_item_modificadores_order_item_id_fkey` (`order_item_id`)
     - `order_items.order_items_order_id_fkey` (`order_id`)
     - `order_request_item_modificadores.order_request_item_modificadores_modificador_id_fkey` (`modificador_id`)
     - `order_request_item_modificadores.order_request_item_modificadores_request_item_id_fkey` (`request_item_id`)
     - `order_request_items.order_request_items_producto_id_fkey` (`producto_id`)
     - `order_request_items.order_request_items_request_id_fkey` (`request_id`)
     - `order_request_items.order_request_items_variante_id_fkey` (`variante_id`)
     - `order_requests.order_requests_cliente_id_fkey` (`cliente_id`)
     - `order_requests.order_requests_metodo_pago_id_fkey` (`metodo_pago_id`)
     - `order_requests.order_requests_tipo_servicio_id_fkey` (`tipo_servicio_id`)
     - `orders.orders_cliente_id_fkey` (`cliente_id`)
     - `orders.orders_metodo_pago_id_fkey` (`metodo_pago_id`)
     - `orders.orders_turno_id_fkey` (`turno_id`)
     - `producto_fotos.producto_fotos_producto_id_fkey` (`producto_id`)
     - `producto_modificadores.producto_modificadores_modificador_id_fkey` (`modificador_id`)
     - `productos.productos_categoria_id_fkey` (`categoria_id`)
     - `tickets.tickets_order_id_fkey` (`order_id`)
     - Remediación: `https://supabase.com/docs/guides/database/database-linter?lint=0001_unindexed_foreign_keys`
  2. **`no_primary_key` (`0004_no_primary_key`, count: 1):**
     - `Table public.producto_modificadores does not have a primary key`
     - Remediación: `https://supabase.com/docs/guides/database/database-linter?lint=0004_no_primary_key`
  3. **`unused_index` (`0005_unused_index`, count: 1):**
     - `Index idx_order_requests_estado_created on table public.order_requests has not been used`
     - Remediación: `https://supabase.com/docs/guides/database/database-linter?lint=0005_unused_index`

### 9.3 Salud (`type: "health"`)

- Sin hallazgos (`lints: []`).

---

### Payload JSON literal de `get_advisors`

<details>
<summary>Salida exacta sin alteraciones de <code>get_advisors(security)</code> y <code>get_advisors(performance)</code></summary>

```json
{
  "security": {
    "result": {
      "lints": [
        {
          "name": "rls_enabled_no_policy",
          "title": "RLS Enabled No Policy",
          "level": "INFO",
          "facing": "EXTERNAL",
          "categories": ["SECURITY"],
          "description": "Detects cases where row level security (RLS) has been enabled on a table but no RLS policies have been created.",
          "remediation": "https://supabase.com/docs/guides/database/database-linter?lint=0008_rls_enabled_no_policy",
          "count": 2,
          "findings": [
            {
              "detail": "Table `public.operation_queue` has RLS enabled, but no policies exist",
              "metadata": { "name": "operation_queue", "type": "table", "schema": "public" },
              "observed_at": "2026-11-24T15:45:16.100Z"
            },
            {
              "detail": "Table `public.order_daily_counter` has RLS enabled, but no policies exist",
              "metadata": { "name": "order_daily_counter", "type": "table", "schema": "public" },
              "observed_at": "2026-11-24T15:45:16.100Z"
            }
          ]
        },
        {
          "name": "function_search_path_mutable",
          "title": "Function Search Path Mutable",
          "level": "WARN",
          "facing": "EXTERNAL",
          "categories": ["SECURITY"],
          "description": "Detects functions where the search_path parameter is not set.",
          "remediation": "https://supabase.com/docs/guides/database/database-linter?lint=0011_function_search_path_mutable",
          "count": 8,
          "findings": [
            { "detail": "Function `public.get_next_order_number` has a role mutable search_path", "metadata": { "name": "get_next_order_number", "type": "function", "schema": "public" }, "observed_at": "2026-11-24T15:45:16.100Z" },
            { "detail": "Function `public.set_numero_orden_diario` has a role mutable search_path", "metadata": { "name": "set_numero_orden_diario", "type": "function", "schema": "public" }, "observed_at": "2026-11-24T15:45:16.100Z" },
            { "detail": "Function `public.confirmar_orden_al_agregar_item` has a role mutable search_path", "metadata": { "name": "confirmar_orden_al_agregar_item", "type": "function", "schema": "public" }, "observed_at": "2026-11-24T15:45:16.100Z" },
            { "detail": "Function `public.orders_create_v1` has a role mutable search_path", "metadata": { "name": "orders_create_v1", "type": "function", "schema": "public" }, "observed_at": "2026-11-24T15:45:16.100Z" },
            { "detail": "Function `public.set_updated_at` has a role mutable search_path", "metadata": { "name": "set_updated_at", "type": "function", "schema": "public" }, "observed_at": "2026-11-24T15:45:16.100Z" },
            { "detail": "Function `public.accept_order_request` has a role mutable search_path", "metadata": { "name": "accept_order_request", "type": "function", "schema": "public" }, "observed_at": "2026-11-24T15:45:16.100Z" },
            { "detail": "Function `public.generate_request_code` has a role mutable search_path", "metadata": { "name": "generate_request_code", "type": "function", "schema": "public" }, "observed_at": "2026-11-24T15:45:16.100Z" },
            { "detail": "Function `public.orders_create_v1` has a role mutable search_path", "metadata": { "name": "orders_create_v1", "type": "function", "schema": "public" }, "observed_at": "2026-11-24T15:45:16.100Z" }
          ]
        },
        {
          "name": "anon_security_definer_function_executable",
          "title": "Public Can Execute SECURITY DEFINER Function",
          "level": "WARN",
          "facing": "EXTERNAL",
          "categories": ["SECURITY"],
          "description": "Detects `SECURITY DEFINER` functions that are callable without signing in. Revoke `EXECUTE`, switch the function to `SECURITY INVOKER`, or move it out of your exposed API schema if it is not meant to be public.",
          "remediation": "https://supabase.com/docs/guides/database/database-linter?lint=0028_anon_security_definer_function_executable",
          "count": 2,
          "findings": [
            {
              "detail": "Function `public.accept_order_request(p_request_id bigint, p_metodo_pago_id bigint, p_turno_id bigint)` can be executed by the `anon` role as a `SECURITY DEFINER` function via `/rest/v1/rpc/accept_order_request`. Revoke `EXECUTE` or switch it to `SECURITY INVOKER` if that is not intentional.",
              "metadata": { "name": "accept_order_request", "schema": "public", "language": "plpgsql", "arguments": "p_request_id bigint, p_metodo_pago_id bigint, p_turno_id bigint", "security_definer": true },
              "observed_at": "2026-11-24T15:45:16.100Z"
            },
            {
              "detail": "Function `public.orders_create_v1(p_cliente_id bigint, p_metodo_pago_id bigint, p_tipo_servicio_id bigint, p_turno_id bigint, p_propina numeric, p_items jsonb, p_client_request_id text)` can be executed by the `anon` role as a `SECURITY DEFINER` function via `/rest/v1/rpc/orders_create_v1`. Revoke `EXECUTE` or switch it to `SECURITY INVOKER` if that is not intentional.",
              "metadata": { "name": "orders_create_v1", "schema": "public", "language": "plpgsql", "arguments": "p_cliente_id bigint, p_metodo_pago_id bigint, p_tipo_servicio_id bigint, p_turno_id bigint, p_propina numeric, p_items jsonb, p_client_request_id text", "security_definer": true },
              "observed_at": "2026-11-24T15:45:16.100Z"
            }
          ]
        },
        {
          "name": "authenticated_security_definer_function_executable",
          "title": "Signed-In Users Can Execute SECURITY DEFINER Function",
          "level": "WARN",
          "facing": "EXTERNAL",
          "categories": ["SECURITY"],
          "description": "Detects `SECURITY DEFINER` functions that are callable by signed-in users. Revoke `EXECUTE`, switch the function to `SECURITY INVOKER`, or move it out of your exposed API schema if signed-in users should not call it.",
          "remediation": "https://supabase.com/docs/guides/database/database-linter?lint=0029_authenticated_security_definer_function_executable",
          "count": 2,
          "findings": [
            {
              "detail": "Function `public.accept_order_request(p_request_id bigint, p_metodo_pago_id bigint, p_turno_id bigint)` can be executed by the `authenticated` role as a `SECURITY DEFINER` function via `/rest/v1/rpc/accept_order_request`. Revoke `EXECUTE` or switch it to `SECURITY INVOKER` if that is not intentional.",
              "metadata": { "name": "accept_order_request", "schema": "public", "language": "plpgsql", "arguments": "p_request_id bigint, p_metodo_pago_id bigint, p_turno_id bigint", "security_definer": true },
              "observed_at": "2026-11-24T15:45:16.100Z"
            },
            {
              "detail": "Function `public.orders_create_v1(p_cliente_id bigint, p_metodo_pago_id bigint, p_tipo_servicio_id bigint, p_turno_id bigint, p_propina numeric, p_items jsonb, p_client_request_id text)` can be executed by the `authenticated` role as a `SECURITY DEFINER` function via `/rest/v1/rpc/orders_create_v1`. Revoke `EXECUTE` or switch it to `SECURITY INVOKER` if that is not intentional.",
              "metadata": { "name": "orders_create_v1", "schema": "public", "language": "plpgsql", "arguments": "p_cliente_id bigint, p_metodo_pago_id bigint, p_tipo_servicio_id bigint, p_turno_id bigint, p_propina numeric, p_items jsonb, p_client_request_id text", "security_definer": true },
              "observed_at": "2026-11-24T15:45:16.100Z"
            }
          ]
        },
        {
          "name": "auth_leaked_password_protection",
          "title": "Leaked Password Protection Disabled",
          "level": "WARN",
          "facing": "EXTERNAL",
          "categories": ["SECURITY"],
          "description": "Leaked password protection is currently disabled.",
          "remediation": "https://supabase.com/docs/guides/auth/password-security#password-strength-and-leaked-password-protection",
          "count": 1,
          "findings": [
            {
              "detail": "Supabase Auth prevents the use of compromised passwords by checking against HaveIBeenPwned.org. Enable this feature to enhance security.",
              "metadata": { "type": "auth", "entity": "Auth" }
            }
          ]
        }
      ]
    }
  },
  "performance": {
    "result": {
      "lints": [
        {
          "name": "unindexed_foreign_keys",
          "title": "Unindexed foreign keys",
          "level": "INFO",
          "facing": "EXTERNAL",
          "categories": ["PERFORMANCE"],
          "description": "Identifies foreign key constraints without a covering index, which can impact database performance.",
          "remediation": "https://supabase.com/docs/guides/database/database-linter?lint=0001_unindexed_foreign_keys",
          "count": 18,
          "findings": [
            { "detail": "Table `public.modificadores` has a foreign key `modificadores_categoria_id_fkey` without a covering index.", "metadata": { "name": "modificadores", "type": "table", "schema": "public", "fkey_name": "modificadores_categoria_id_fkey", "fkey_columns": [2] }, "observed_at": "2026-11-24T15:45:19.317Z" },
            { "detail": "Table `public.order_item_modificadores` has a foreign key `order_item_modificadores_order_item_id_fkey` without a covering index.", "metadata": { "name": "order_item_modificadores", "type": "table", "schema": "public", "fkey_name": "order_item_modificadores_order_item_id_fkey", "fkey_columns": [2] }, "observed_at": "2026-11-24T15:45:19.317Z" },
            { "detail": "Table `public.order_items` has a foreign key `order_items_order_id_fkey` without a covering index.", "metadata": { "name": "order_items", "type": "table", "schema": "public", "fkey_name": "order_items_order_id_fkey", "fkey_columns": [2] }, "observed_at": "2026-11-24T15:45:19.317Z" },
            { "detail": "Table `public.order_request_item_modificadores` has a foreign key `order_request_item_modificadores_modificador_id_fkey` without a covering index.", "metadata": { "name": "order_request_item_modificadores", "type": "table", "schema": "public", "fkey_name": "order_request_item_modificadores_modificador_id_fkey", "fkey_columns": [3] }, "observed_at": "2026-11-24T15:45:19.317Z" },
            { "detail": "Table `public.order_request_item_modificadores` has a foreign key `order_request_item_modificadores_request_item_id_fkey` without a covering index.", "metadata": { "name": "order_request_item_modificadores", "type": "table", "schema": "public", "fkey_name": "order_request_item_modificadores_request_item_id_fkey", "fkey_columns": [2] }, "observed_at": "2026-11-24T15:45:19.317Z" },
            { "detail": "Table `public.order_request_items` has a foreign key `order_request_items_producto_id_fkey` without a covering index.", "metadata": { "name": "order_request_items", "type": "table", "schema": "public", "fkey_name": "order_request_items_producto_id_fkey", "fkey_columns": [3] }, "observed_at": "2026-11-24T15:45:19.317Z" },
            { "detail": "Table `public.order_request_items` has a foreign key `order_request_items_request_id_fkey` without a covering index.", "metadata": { "name": "order_request_items", "type": "table", "schema": "public", "fkey_name": "order_request_items_request_id_fkey", "fkey_columns": [2] }, "observed_at": "2026-11-24T15:45:19.317Z" },
            { "detail": "Table `public.order_request_items` has a foreign key `order_request_items_variante_id_fkey` without a covering index.", "metadata": { "name": "order_request_items", "type": "table", "schema": "public", "fkey_name": "order_request_items_variante_id_fkey", "fkey_columns": [4] }, "observed_at": "2026-11-24T15:45:19.317Z" },
            { "detail": "Table `public.order_requests` has a foreign key `order_requests_cliente_id_fkey` without a covering index.", "metadata": { "name": "order_requests", "type": "table", "schema": "public", "fkey_name": "order_requests_cliente_id_fkey", "fkey_columns": [2] }, "observed_at": "2026-11-24T15:45:19.317Z" },
            { "detail": "Table `public.order_requests` has a foreign key `order_requests_metodo_pago_id_fkey` without a covering index.", "metadata": { "name": "order_requests", "type": "table", "schema": "public", "fkey_name": "order_requests_metodo_pago_id_fkey", "fkey_columns": [13] }, "observed_at": "2026-11-24T15:45:19.317Z" },
            { "detail": "Table `public.order_requests` has a foreign key `order_requests_tipo_servicio_id_fkey` without a covering index.", "metadata": { "name": "order_requests", "type": "table", "schema": "public", "fkey_name": "order_requests_tipo_servicio_id_fkey", "fkey_columns": [7] }, "observed_at": "2026-11-24T15:45:19.317Z" },
            { "detail": "Table `public.orders` has a foreign key `orders_cliente_id_fkey` without a covering index.", "metadata": { "name": "orders", "type": "table", "schema": "public", "fkey_name": "orders_cliente_id_fkey", "fkey_columns": [2] }, "observed_at": "2026-11-24T15:45:19.317Z" },
            { "detail": "Table `public.orders` has a foreign key `orders_metodo_pago_id_fkey` without a covering index.", "metadata": { "name": "orders", "type": "table", "schema": "public", "fkey_name": "orders_metodo_pago_id_fkey", "fkey_columns": [9] }, "observed_at": "2026-11-24T15:45:19.317Z" },
            { "detail": "Table `public.orders` has a foreign key `orders_turno_id_fkey` without a covering index.", "metadata": { "name": "orders", "type": "table", "schema": "public", "fkey_name": "orders_turno_id_fkey", "fkey_columns": [11] }, "observed_at": "2026-11-24T15:45:19.317Z" },
            { "detail": "Table `public.producto_fotos` has a foreign key `producto_fotos_producto_id_fkey` without a covering index.", "metadata": { "name": "producto_fotos", "type": "table", "schema": "public", "fkey_name": "producto_fotos_producto_id_fkey", "fkey_columns": [2] }, "observed_at": "2026-11-24T15:45:19.317Z" },
            { "detail": "Table `public.producto_modificadores` has a foreign key `producto_modificadores_modificador_id_fkey` without a covering index.", "metadata": { "name": "producto_modificadores", "type": "table", "schema": "public", "fkey_name": "producto_modificadores_modificador_id_fkey", "fkey_columns": [3] }, "observed_at": "2026-11-24T15:45:19.317Z" },
            { "detail": "Table `public.productos` has a foreign key `productos_categoria_id_fkey` without a covering index.", "metadata": { "name": "productos", "type": "table", "schema": "public", "fkey_name": "productos_categoria_id_fkey", "fkey_columns": [2] }, "observed_at": "2026-11-24T15:45:19.317Z" },
            { "detail": "Table `public.tickets` has a foreign key `tickets_order_id_fkey` without a covering index.", "metadata": { "name": "tickets", "type": "table", "schema": "public", "fkey_name": "tickets_order_id_fkey", "fkey_columns": [2] }, "observed_at": "2026-11-24T15:45:19.317Z" }
          ]
        },
        {
          "name": "no_primary_key",
          "title": "No Primary Key",
          "level": "INFO",
          "facing": "EXTERNAL",
          "categories": ["PERFORMANCE"],
          "description": "Detects if a table does not have a primary key.",
          "remediation": "https://supabase.com/docs/guides/database/database-linter?lint=0004_no_primary_key",
          "count": 1,
          "findings": [
            { "detail": "Table `public.producto_modificadores` does not have a primary key", "metadata": { "name": "producto_modificadores", "type": "table", "schema": "public" }, "observed_at": "2026-11-24T15:45:19.317Z" }
          ]
        },
        {
          "name": "unused_index",
          "title": "Unused Index",
          "level": "INFO",
          "facing": "EXTERNAL",
          "categories": ["PERFORMANCE"],
          "description": "Detects if an index has never been used and may be a candidate for removal.",
          "remediation": "https://supabase.com/docs/guides/database/database-linter?lint=0005_unused_index",
          "count": 1,
          "findings": [
            { "detail": "Index `idx_order_requests_estado_created` on table `public.order_requests` has not been used", "metadata": { "name": "order_requests", "type": "table", "schema": "public" }, "observed_at": "2026-11-24T15:45:19.317Z" }
          ]
        },
        {
          "name": "multiple_permissive_policies",
          "title": "Multiple Permissive Policies",
          "level": "WARN",
          "facing": "EXTERNAL",
          "categories": ["PERFORMANCE"],
          "description": "Detects if multiple permissive row level security policies are present on a table for the same role and action.",
          "remediation": "https://supabase.com/docs/guides/database/database-linter?lint=0006_multiple_permissive_policies",
          "count": 20,
          "findings": [
            { "detail": "Table `public.categorias` has multiple permissive policies for role `authenticated` for action `SELECT`. Policies include `{\"Categorías visibles para todos\",dev_all_categorias}`" },
            { "detail": "Table `public.clientes` has multiple permissive policies for role `anon` for action `INSERT`. Policies include `{\"Permitir inserción anónima en clientes\",clientes_todo_public}`" },
            { "detail": "Table `public.clientes` has multiple permissive policies for role `anon` for action `SELECT`. Policies include `{\"Permitir selección anónima en clientes\",clientes_todo_public}`" },
            { "detail": "Table `public.clientes` has multiple permissive policies for role `anon` for action `UPDATE`. Policies include `{\"Permitir actualización anónima en clientes\",clientes_todo_public}`" },
            { "detail": "Table `public.clientes` has multiple permissive policies for role `authenticated` for action `DELETE`. Policies include `{clientes_todo_public,dev_all_clientes}`" },
            { "detail": "Table `public.clientes` has multiple permissive policies for role `authenticated` for action `INSERT`. Policies include `{clientes_todo_public,dev_all_clientes}`" },
            { "detail": "Table `public.clientes` has multiple permissive policies for role `authenticated` for action `SELECT`. Policies include `{clientes_todo_public,dev_all_clientes}`" },
            { "detail": "Table `public.clientes` has multiple permissive policies for role `authenticated` for action `UPDATE`. Policies include `{clientes_todo_public,dev_all_clientes}`" },
            { "detail": "Table `public.metodos_pago` has multiple permissive policies for role `authenticated` for action `SELECT`. Policies include `{\"Allow public read-only access to metodos_pago\",dev_all_metodos_pago}`" },
            { "detail": "Table `public.order_request_item_modificadores` has multiple permissive policies for role `anon` for action `INSERT`. Policies include `{\"Permitir inserción anónima en order_request_item_modificadore\",order_request_item_modificadores_todo_public}`" },
            { "detail": "Table `public.order_request_items` has multiple permissive policies for role `anon` for action `INSERT`. Policies include `{\"Permitir inserción anónima en order_request_items\",order_request_items_todo_public}`" },
            { "detail": "Table `public.order_requests` has multiple permissive policies for role `anon` for action `INSERT`. Policies include `{\"Permitir inserción anónima en order_requests\",order_requests_todo_public}`" },
            { "detail": "Table `public.producto_fotos` has multiple permissive policies for role `authenticated` for action `SELECT`. Policies include `{\"Fotos visibles para todos\",producto_fotos_select_authenticated}`" },
            { "detail": "Table `public.producto_variantes` has multiple permissive policies for role `authenticated` for action `SELECT`. Policies include `{\"Variantes visibles para todos\",dev_all_producto_variantes}`" },
            { "detail": "Table `public.productos` has multiple permissive policies for role `authenticated` for action `SELECT`. Policies include `{\"Productos visibles para todos\",dev_all_productos}`" },
            { "detail": "Table `public.tipos_servicio` has multiple permissive policies for role `anon` for action `SELECT`. Policies include `{\"Permitir selección anónima en tipos_servicio\",tipos_servicio_todo_public}`" },
            { "detail": "Table `public.tipos_servicio` has multiple permissive policies for role `authenticated` for action `DELETE`. Policies include `{dev_all_tipos_servicio,tipos_servicio_todo_public}`" },
            { "detail": "Table `public.tipos_servicio` has multiple permissive policies for role `authenticated` for action `INSERT`. Policies include `{dev_all_tipos_servicio,tipos_servicio_todo_public}`" },
            { "detail": "Table `public.tipos_servicio` has multiple permissive policies for role `authenticated` for action `SELECT`. Policies include `{dev_all_tipos_servicio,tipos_servicio_todo_public}`" },
            { "detail": "Table `public.tipos_servicio` has multiple permissive policies for role `authenticated` for action `UPDATE`. Policies include `{dev_all_tipos_servicio,tipos_servicio_todo_public}`" }
          ]
        }
      ]
    },
    "health": { "result": { "lints": [] } }
  }
}
```

</details>
