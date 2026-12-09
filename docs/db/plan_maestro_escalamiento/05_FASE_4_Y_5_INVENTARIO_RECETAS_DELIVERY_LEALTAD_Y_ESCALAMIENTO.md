# 05 — Fase 4 y Fase 5: Inventario, Recetas con Merma, Delivery, Lealtad/Cupones y Escalamiento `1M+`

> **Parte de:** [Plan Maestro de Mejora y Escalamiento](./00_INDICE_Y_AUDITORIA_REAL_BD_VS_PROPUESTA.md) | **Precondición:** [Fase 3 completada](./04_FASE_3_SALONES_MESAS_QR_KDS_COCINA_Y_COLA_IMPRESION.md)  
> **Objetivo de Fase 4 y 5:**
> - **Fase 4 (Rentabilidad Gastronómica):** Pasar del `0%` actual de productos con costo (`73/73` productos, `21/21` variantes y `12/12` modificadores sin `costo`) a un motor completo de **proveedores, insumos con costo promedio ponderado, subproductos, recetas/escandallos con `% de merma` de parrilla, compras, conteos físicos y kardex inmutable (`movimientos_inventario`)**.
> - **Fase 5 (Crecimiento Comercial y Escalamiento):** Incorporar **tarifas dinámicas de envío (`zonas_entrega`)**, **despacho y tracking de `repartidor`**, **libreta `direcciones_cliente`**, **motor de `cupones`**, **programa de `lealtad` inmutable**, **reseñas verificadas (`calificaciones_pedido`)** y arquitectura de **escalamiento a `100k–1M+` órdenes y Multi-Sucursal**.

---

## PARTE I — FASE 4: INVENTARIO, RECETAS DEL GRILL HOUSE Y MARGEN REAL

### 1. Adaptación Crítica al Catálogo Real de Nórdikos (`simple` + `variants` + `modificadores`)

En el blueprint genérico de referencia, `recetas` apuntaba únicamente a `variantes_producto`. **En tu BD real de Nórdikos, `52+` productos son `price_type = 'simple'` (no tienen fila en `producto_variantes`) y `12` extras viven en `modificadores`**.  
Por eso, en nuestro diseño adaptado, una receta (`public.recetas`) soporta exactamente **uno de cuatro destinos excluyentes (`CHECK`)**:
1. `producto_id` (para productos `price_type = 'simple'`, ej. *Vikinga 1/4 de Libra*),
2. `variante_id` (para productos con variantes de gramaje/tamaño),
3. `modificador_id` (para extras, ej. *Tocino Extra* o *Queso Cheddar*),
4. `subproducto_id` (para salsas/aderezos/carne marinada pre-elaborada).

Cada vez que cambia el costo promedio de un insumo al registrar una compra, el sistema recalcula en cascada `recetas.costo_calculado` y sincroniza `productos.costo` / `producto_variantes.costo` / `modificadores.costo`.

---

### 2. Migración `F4-M1` — Proveedores, Insumos, Subproductos y Recetas con Merma

#### Archivo a crear:
- `supabase/migrations/20261209090000_f4_m1_proveedores_insumos_y_recetas.sql`
- `supabase/rollbacks/rollback_f4_m1_proveedores_insumos_y_recetas.sql`

#### SQL Completo y Ejecutable de `F4-M1`:

```sql
BEGIN;

-- 1. Proveedores de proteína, carbón/leña, panadería, bebidas y empaques
CREATE TABLE IF NOT EXISTS public.proveedores (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  sucursal_id bigint NOT NULL DEFAULT 1 REFERENCES public.sucursales(id) ON DELETE CASCADE,
  nombre text NOT NULL,
  razon_social text,
  rfc text,
  contacto_nombre text,
  telefono text,
  email text,
  dias_credito smallint NOT NULL DEFAULT 0 CHECK (dias_credito >= 0),
  notas text,
  activo boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_proveedores_sucursal_activos
  ON public.proveedores (sucursal_id) WHERE activo = true;

-- 2. Categorías de Insumos e Insumos (Materia Prima)
CREATE TABLE IF NOT EXISTS public.categorias_insumos (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  sucursal_id bigint NOT NULL DEFAULT 1 REFERENCES public.sucursales(id) ON DELETE CASCADE,
  nombre text NOT NULL,
  orden integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_categorias_insumos_nombre UNIQUE (sucursal_id, nombre)
);

CREATE TABLE IF NOT EXISTS public.insumos (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  sucursal_id bigint NOT NULL DEFAULT 1 REFERENCES public.sucursales(id) ON DELETE CASCADE,
  categoria_id bigint REFERENCES public.categorias_insumos(id) ON DELETE SET NULL,
  proveedor_preferido_id bigint REFERENCES public.proveedores(id) ON DELETE SET NULL,
  nombre text NOT NULL,
  sku text,
  unidad_medida text NOT NULL CHECK (unidad_medida IN ('g', 'kg', 'ml', 'l', 'pza', 'porcion')),
  stock_actual numeric(14,4) NOT NULL DEFAULT 0,
  stock_minimo numeric(14,4) NOT NULL DEFAULT 0 CHECK (stock_minimo >= 0),
  stock_optimo numeric(14,4) CHECK (stock_optimo IS NULL OR stock_optimo >= 0),
  costo_promedio_ponderado numeric(14,4) NOT NULL DEFAULT 0 CHECK (costo_promedio_ponderado >= 0),
  ultimo_costo_compra numeric(14,4) NOT NULL DEFAULT 0 CHECK (ultimo_costo_compra >= 0),
  merma_estandar_pct numeric(5,2) NOT NULL DEFAULT 0 CHECK (merma_estandar_pct >= 0 AND merma_estandar_pct < 100),
  estado_stock text NOT NULL DEFAULT 'disponible' CHECK (estado_stock IN ('disponible', 'bajo_minimo', 'agotado')),
  activo boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_insumos_sucursal_estado
  ON public.insumos (sucursal_id, estado_stock) WHERE activo = true;
CREATE INDEX IF NOT EXISTS idx_insumos_categoria_id ON public.insumos (categoria_id) WHERE categoria_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_insumos_proveedor_id ON public.insumos (proveedor_preferido_id) WHERE proveedor_preferido_id IS NOT NULL;

-- 3. Subproductos (preparaciones internas: aderezo de la casa, cebolla confitada, blend de res)
CREATE TABLE IF NOT EXISTS public.subproductos (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  sucursal_id bigint NOT NULL DEFAULT 1 REFERENCES public.sucursales(id) ON DELETE CASCADE,
  nombre text NOT NULL,
  unidad_medida text NOT NULL CHECK (unidad_medida IN ('g', 'kg', 'ml', 'l', 'pza', 'porcion')),
  rendimiento_lote numeric(14,4) NOT NULL DEFAULT 1 CHECK (rendimiento_lote > 0),
  stock_actual numeric(14,4) NOT NULL DEFAULT 0,
  stock_minimo numeric(14,4) NOT NULL DEFAULT 0 CHECK (stock_minimo >= 0),
  costo_unitario numeric(14,4) NOT NULL DEFAULT 0 CHECK (costo_unitario >= 0),
  activo boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_subproductos_sucursal ON public.subproductos (sucursal_id) WHERE activo = true;

-- 4. Recetas / Escandallos (compatible con productos simples, variantes, modificadores y subproductos)
CREATE TABLE IF NOT EXISTS public.recetas (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  sucursal_id bigint NOT NULL DEFAULT 1 REFERENCES public.sucursales(id) ON DELETE CASCADE,
  producto_id bigint REFERENCES public.productos(id) ON DELETE CASCADE,
  variante_id bigint REFERENCES public.producto_variantes(id) ON DELETE CASCADE,
  modificador_id bigint REFERENCES public.modificadores(id) ON DELETE CASCADE,
  subproducto_id bigint REFERENCES public.subproductos(id) ON DELETE CASCADE,
  cantidad_rendimiento numeric(14,4) NOT NULL DEFAULT 1 CHECK (cantidad_rendimiento > 0),
  costo_calculado numeric(14,4) NOT NULL DEFAULT 0 CHECK (costo_calculado >= 0),
  notas_preparacion text,
  activo boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_recetas_unico_destino CHECK (
    (producto_id IS NOT NULL)::int
    + (variante_id IS NOT NULL)::int
    + (modificador_id IS NOT NULL)::int
    + (subproducto_id IS NOT NULL)::int = 1
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_recetas_producto ON public.recetas (producto_id) WHERE producto_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_recetas_variante ON public.recetas (variante_id) WHERE variante_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_recetas_modificador ON public.recetas (modificador_id) WHERE modificador_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_recetas_subproducto ON public.recetas (subproducto_id) WHERE subproducto_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_recetas_sucursal ON public.recetas (sucursal_id);

CREATE TABLE IF NOT EXISTS public.items_receta (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  receta_id bigint NOT NULL REFERENCES public.recetas(id) ON DELETE CASCADE,
  insumo_id bigint REFERENCES public.insumos(id) ON DELETE RESTRICT,
  subproducto_componente_id bigint REFERENCES public.subproductos(id) ON DELETE RESTRICT,
  cantidad_neta numeric(14,4) NOT NULL CHECK (cantidad_neta > 0),
  merma_aplicada_pct numeric(5,2) CHECK (merma_aplicada_pct IS NULL OR (merma_aplicada_pct >= 0 AND merma_aplicada_pct < 100)),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_items_receta_componente CHECK (
    (insumo_id IS NOT NULL)::int + (subproducto_componente_id IS NOT NULL)::int = 1
  )
);

CREATE INDEX IF NOT EXISTS idx_items_receta_receta_id ON public.items_receta (receta_id);
CREATE INDEX IF NOT EXISTS idx_items_receta_insumo_id ON public.items_receta (insumo_id) WHERE insumo_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_items_receta_subprod_id ON public.items_receta (subproducto_componente_id) WHERE subproducto_componente_id IS NOT NULL;

-- Bandera de control de inventario en productos
ALTER TABLE public.productos
  ADD COLUMN IF NOT EXISTS controla_inventario boolean NOT NULL DEFAULT false;

ALTER TABLE public.order_item_modificadores
  ADD COLUMN IF NOT EXISTS costo_unitario numeric(12,4) NOT NULL DEFAULT 0 CHECK (costo_unitario >= 0);

COMMIT;
```

---

### 3. Migración `F4-M2` — Compras, Kardex Inmutable (`movimientos_inventario`) y Conteos Físicos

#### Archivo a crear:
- `supabase/migrations/20261209093000_f4_m2_compras_kardex_y_conteos_fisicos.sql`
- `supabase/rollbacks/rollback_f4_m2_compras_kardex_y_conteos_fisicos.sql`

#### Tablas creadas con RLS y Candado Append-Only:
1. **`public.compras_insumos`** (`id`, `sucursal_id`, `proveedor_id`, `folio_factura`, `fecha_compra`, `estado` [`borrador`, `confirmada`, `anulada`], `subtotal`, `impuestos`, `total`, `registrado_por`, `confirmado_en`) + **`public.items_compra_insumo`** (`compra_id`, `insumo_id`, `cantidad`, `costo_unitario`, `total_linea`).
2. **`public.movimientos_inventario`** (**Libro mayor estrictamente *append-only* protegido por `privado.bloquear_mutacion_append_only()`**):
   - Columnas: `id`, `sucursal_id`, `insumo_id`, `subproducto_id`, `tipo_movimiento` (`'entrada_compra'`, `'salida_venta'`, `'reversa_cancelacion'`, `'merma_operativa'`, `'ajuste_conteo'`, `'produccion_subproducto'`), `cantidad` (`<> 0`), `stock_anterior`, `stock_posterior`, `costo_unitario`, `referencia_tabla`, `referencia_id`, `motivo`, `actor_usuario_id`, `created_at`.
   - Índice de idempotencia parcial: `CREATE UNIQUE INDEX uq_mov_inv_salida_orden_insumo ON public.movimientos_inventario (referencia_tabla, referencia_id, insumo_id, tipo_movimiento) WHERE referencia_tabla = 'orders' AND tipo_movimiento = 'salida_venta';` (garantiza a nivel físico que una orden **jamás** descuente stock dos veces).
3. **`public.conteos_fisicos`** + **`public.items_conteo_fisico`** (`cantidad_sistema`, `cantidad_contada`, `diferencia` generada y `impacto_monetario` generado).

---

### 4. Migración `F4-M3` — RPCs de Costeo, Descuento Anti-Deadlock y Vista `v_margenes_productos`

#### Archivo a crear:
- `supabase/migrations/20261209100000_f4_m3_rpcs_inventario_y_vista_margenes.sql`
- `supabase/rollbacks/rollback_f4_m3_rpcs_inventario_y_vista_margenes.sql`

#### Lógica Exacta de las RPCs y Vista de Fase 4:
1. **`public.confirmar_compra_insumos(p_compra_id bigint)`** (`inventario:gestionar`):
   - Bloquea `insumos` en `ORDER BY insumo_id ASC FOR UPDATE`.
   - Calcula nuevo **Costo Promedio Ponderado (CPP)**:
     `nuevo_cpp = ((GREATEST(stock_actual, 0) * costo_promedio_ponderado) + (cantidad_comprada * costo_compra)) / NULLIF(GREATEST(stock_actual, 0) + cantidad_comprada, 0)`.
   - Inserta renglón `'entrada_compra'` en `movimientos_inventario` y dispara recálculo automático de `recetas.costo_calculado` y `productos.costo` / `producto_variantes.costo` / `modificadores.costo`.
2. **`public.descontar_inventario_orden(p_order_id bigint)`** (invocada automáticamente al confirmar orden, idempotente):
   - Explota recetas de `order_items` (`variante_id` si existe, si no `producto_id`) + recetas de `order_item_modificadores` aplicando factor de merma `cantidad_bruta = (cantidad_neta / rendimiento) / (1 - (merma_pct / 100.0))`.
   - Bloquea los `insumos` afectados en estricto **`ORDER BY insumo_id ASC FOR UPDATE`** (elimina `100%` el riesgo de *deadlocks* cuando 2 meseros cobran al mismo segundo platillos que comparten pan brioche o carne!).
   - Actualiza `insumos.stock_actual` y `estado_stock` (`'bajo_minimo'` / `'agotado'`), e inserta en `movimientos_inventario`.
3. **`public.registrar_merma_cocina(p_insumo_id bigint, p_cantidad numeric, p_motivo text)`** (`inventario:merma` — habilitado también para `cocinero`):
   - Permite reportar carne quemada o producto caducado con motivo obligatorio y traza en auditoría.
4. **`public.v_margenes_productos` (`WITH (security_invoker = true)`):**
   - Cruza `order_items` activos de órdenes no canceladas (`total`, `costo_unitario * cantidad`) agrupando por `fecha_operativa`, `producto_id`, `variante_id` y `nombre_producto`, calculando `ingreso_neto`, `costo_ventas`, `utilidad_bruta` y `margen_bruto_pct`. Protegida para que solo `admin` y `gerente` puedan consultarla.

---

## PARTE II — FASE 5: DELIVERY, LEALTAD, CUPONES, RESEÑAS Y ESCALAMIENTO

### 5. Migración `F5-M1` — Zonas de Entrega, Despacho de Repartidores y Tracking GPS

#### Archivo a crear:
- `supabase/migrations/20261210090000_f5_m1_zonas_entrega_rutas_y_ubicaciones.sql`
- `supabase/rollbacks/rollback_f5_m1_zonas_entrega_rutas_y_ubicaciones.sql`

#### Tablas, Columnas y RPCs de Delivery:
1. **`public.zonas_entrega`:**
   - `id`, `sucursal_id`, `nombre` (ej. `'Zona 1 (0–3 km)'`, `'Zona 2 (3–6 km)'`), `radio_min_km numeric(6,2)`, `radio_max_km numeric(6,2)`, `costo_envio numeric(12,2)`, `pedido_minimo numeric(12,2)`, `envio_gratis_desde numeric(12,2)`, `tiempo_estimado_min smallint`, `poligono_geojson jsonb`, `activo boolean`.
2. **Evolución de `public.orders` y `public.order_requests`:**
   - En `orders`: `zona_entrega_id bigint`, `repartidor_id uuid REFERENCES public.perfiles(usuario_id) ON DELETE SET NULL`, `estado_entrega text CHECK (estado_entrega IN ('pendiente_asignacion', 'asignado', 'en_camino', 'en_domicilio', 'entregado', 'incidencia'))`, `despachado_en timestamptz`, `entregado_repartidor_en timestamptz`.
   - En `order_requests`: `zona_entrega_id bigint`, `costo_envio_estimado numeric(12,2) DEFAULT 0`.
   - En RLS de `orders` (`F1N-M4`): se activa la cláusula `OR ((SELECT privado.tiene_rol(ARRAY['repartidor'])) AND repartidor_id = (SELECT auth.uid()))`.
3. **`public.rutas_reparto`** + **`public.ubicaciones_repartidores`** (con publicación en `supabase_realtime` para mapa en vivo).
4. **RPC Pública `public.cotizar_envio_entrega(p_latitud numeric, p_longitud numeric, p_subtotal numeric DEFAULT 0)`:**
   - Calcula distancia exacta Haversine en kilómetros contra `(sucursales.latitud, sucursales.longitud)` de la Matriz, busca el tramo activo en `zonas_entrega`, evalúa `envio_gratis_desde` y `pedido_minimo`, y devuelve `{ cubierto: boolean, zona_id, zona_nombre, distancia_km, costo_envio, tiempo_estimado_min }`.

---

### 6. Migración `F5-M2` y `F5-M3` — Libreta de Direcciones, Cupones, Lealtad y Reseñas

#### Archivos a crear:
- `supabase/migrations/20261210093000_f5_m2_direcciones_cupones_lealtad_y_resenas.sql`
- `supabase/migrations/20261210100000_f5_m3_rpcs_delivery_cupones_y_puntos.sql`

#### Modelo y Reglas de Negocio:
1. **`public.direcciones_cliente`:**
   - `id`, `cliente_id`, `etiqueta` (`'Casa'`, `'Trabajo'`, `'Otro'`), `direccion`, `referencias`, `latitud`, `longitud`, `es_predeterminada`, con RLS `cliente_id = (SELECT privado.cliente_id_actual()) OR (SELECT privado.tiene_permiso('clientes:gestionar'))`.
2. **`public.cupones`** + **`public.canjes_cupon`:**
   - Tipos `'porcentaje'`, `'monto_fijo'` y `'envio_gratis'`, con `monto_minimo_pedido`, `tope_descuento`, `usos_maximos_globales`, `usos_maximos_por_cliente`, `vigente_desde`, `vigente_hasta`, e índice único `UPPER(pg_catalog.btrim(codigo))`.
   - RPC `public.validar_cupon(p_codigo text, p_subtotal numeric, p_tipo_servicio_id bigint)` invocable desde `/menu` y POS, e integración atómica dentro de `create_public_order_request_v1` y `orders_create_v1` (bloqueando `cupones FOR UPDATE` para impedir sobreuso por condición de carrera).
3. **`public.programas_lealtad`**, **`public.recompensas_lealtad`** y **`public.movimientos_puntos_lealtad`** (*append-only* con `privado.bloquear_mutacion_append_only()`):
   - Al pasar una orden con `cliente_id IS NOT NULL` a `estado_pago = 'pagado'`, acumula puntos automáticamente (idempotente por `order_id`) y actualiza `clientes.puntos_disponibles`; si la orden se reembolsa, genera asiento inverso `'reversa_reembolso'`.
4. **`public.calificaciones_pedido`:**
   - Un `cliente` autenticado solo puede calificar (`1..5` estrellas en comida, servicio y entrega + comentario) órdenes propias entregadas, máximo 1 reseña por `order_id` (`UNIQUE (order_id)`).

---

### 7. Archivos del Frontend Angular a Crear y Modificar en Fases 4 y 5

1. **Costeo en Catálogo Actual (Fase 4 — Rápido de activar desde el día 1 de Fase 4):**
   - [product-form-modal.ts](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/src/app/pages/manageProducts/product-form-modal/product-form-modal.ts) y `.html`: habilitar input `costo` en producto simple y en cada fila de variante (mostrando en vivo el `% de margen bruto` al gerente/admin) y selector de `estacion_cocina_id`.
   - [items.ts](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/src/app/pages/manageModifiers/items/items.ts) y `.html`: habilitar input `costo` en modificadores.
2. **Nuevo Módulo Backoffice `/inventory` (Fase 4 — protegido con `roleGuard(['admin', 'gerente'])`):**
   - `src/app/pages/inventory/`: pestañas **Insumos y Alertas de Stock**, **Recetas / Escandallos** (constructor visual de ingredientes + `% merma` por producto/variante/modificador), **Compras a Proveedores**, **Registro de Mermas** y **Conteo Físico Semanal**.
   - En `/sales` (`SalesDashboard`): nueva tarjeta KPI **Utilidad Bruta y Margen `%`** alimentada por `v_margenes_productos`.
3. **Nuevos Flujos Delivery, Checkout y Marketing (Fase 5):**
   - `src/app/pages/delivery/rider-dashboard.ts` (ruta `/delivery` para rol `repartidor` y despachador): pedidos asignados, botón 1-tap a navegación Google Maps/Waze, cambio de estado (`En camino` -> `Entregado`), registro de cobro contraentrega y emisión opcional de ubicación `navigator.geolocation.watchPosition` (envuelta en `isPlatformBrowser`).
   - `src/app/pages/marketing/` (ruta `/marketing` para `admin`/`gerente`): CRUD de `zonas_entrega`, `cupones`, configuración de `programas_lealtad` y moderación/respuesta de `calificaciones_pedido`.
   - [public-checkout.ts](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/src/app/pages/public-menu/components/public-checkout/public-checkout.ts):
     - Si `authService.isCustomer()`, selector de direcciones guardadas (`direcciones_cliente`).
     - Al capturar GPS en modo `delivery`, llamada automática a `cotizar_envio_entrega` sumando `costo_envio` al resumen del pedido.
     - Campo de código promocional conectado a `validar_cupon`.

---

## PARTE III — ESTRATEGIA DE ESCALAMIENTO (`10k -> 100k -> 1M+` ÓRDENES)

1. **Paginación *Keyset* (Cursores) en lugar de `OFFSET`:**
   - En `OrdersApi.getOrdersQuery()`, reemplazar paginación por offset por cursor `(fecha_creacion, id) < (p_cursor_fecha, p_cursor_id) ORDER BY fecha_creacion DESC, id DESC LIMIT 50`. Mantiene latencia constante `< 3 ms` con `1,000,000` de órdenes.
2. **Vista Materializada Histórica Nocturna (`mv_ventas_historicas_diarias`):**
   - Al superar `100,000` órdenes, crear vista materializada con índice único `(sucursal_id, fecha_operativa, tipo_servicio_id)` refrescada a las `04:00 AM America/Mexico_City` con `REFRESH MATERIALIZED VIEW CONCURRENTLY` vía `pg_cron`.
3. **Activación Multi-Sucursal y Facturación CFDI 4.0 (cuando Nórdikos abra Sucursal #2):**
   - Todas las tablas creadas desde Fase 1 ya incluyen `sucursal_id` con índices compuestos y membresía en `miembros_sucursal`. Abrir una segunda sucursal solo requiere insertar la fila `id = 2` en `public.sucursales`, asignar personal en `miembros_sucursal` y agregar el selector de sucursal activa en el `Navbar`.
   - Para timbrado CFDI 4.0 (`facturas_electronicas`) o pasarelas en línea (`MercadoPago` / `Stripe`), almacenar las llaves privadas exclusivamente en **`vault.secrets`** y consumirlas desde Edge Functions con verificación de firma HMAC.
