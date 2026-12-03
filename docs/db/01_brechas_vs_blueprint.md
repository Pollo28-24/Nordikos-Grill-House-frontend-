# 01 — Análisis de Brechas: Estado Actual vs. Blueprint de Referencia

- **Base de datos auditada:** `Nordikos_Grill_House` (`dbltmjhhukhjrhyvurlo`, PostgreSQL 17.6.1.063) — [00_estado_actual.md](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/docs/db/00_estado_actual.md)
- **Blueprint evaluado:** `Diseno_BD_Supabase_Nordicos_Grill_House.md` (61 tablas, 9 módulos, ADR-01 a ADR-08, secciones 1 a 16)
- **Fecha:** `2026-11-24`

> **Criterio arquitectónico:** El blueprint es un diseño de referencia inspirado en el dominio de OlaClick, **no** un estándar inmutable ni código probado contra la aplicación Angular actual de Nórdicos Grill House. Este documento contrasta ambas realidades y audita críticamente el propio blueprint antes de planificar cualquier migración.

---

## 1. Matriz de Brechas por Módulo y por Tabla (61 tablas del Blueprint + Tablas Actuales)

### Resumen cuantitativo
- **Tablas en el Blueprint:** `61`
  - **`existe` (100% equivalente):** `0` (ninguna tabla actual tiene `sucursal_id` ni la estructura completa del blueprint).
  - **`existe parcial` (equivalente funcional con diferencias de nombre/columnas):** `14` tablas del blueprint mapean a `18` tablas actuales de `public`.
  - **`falta` (no existe en la BD actual):** `47` tablas del blueprint.
- **Tablas actuales sin equivalente directo o con modelo distinto en el Blueprint:**
  - `order_requests`, `order_request_items`, `order_request_item_modificadores` (en el blueprint se colapsan dentro de `pedidos` con `origen = 'menu_digital' | 'mesa_qr'`).
  - `order_daily_counter` (el blueprint la reemplaza por `pg_advisory_xact_lock` + `MAX(numero_diario) + 1`).
  - `tipos_servicio` (el blueprint la reemplaza por un `CHECK (tipo_servicio in (...))` en `pedidos`).
  - `operation_queue` (tabla huérfana de 0 filas con esquema tipo SQLite; debe deprecarse).

---

### Módulo 1 — Identidad, Organización, Sucursales y RBAC/PBAC (6 tablas)

| Tabla en Blueprint | Estado en BD Actual | Tabla Actual Equivalente | Diferencias de Columnas, Tipos y Restricciones |
| --- | --- | --- | --- |
| `organizaciones` | **`falta`** | — | No existe concepto de organización/tenant raíz en la BD actual. |
| `sucursales` | **`falta`** | — | La BD actual es 100% mono-sucursal implícita; configuraciones de negocio viven dispersas en frontend (`ClientOrdersService`, `environment`). |
| `perfiles` | **`falta`** | *(Solo `auth.users` con 10 filas)* | No existe tabla pública de perfiles vinculada 1:1 a `auth.users(id)`. |
| `miembros_sucursal` | **`falta`** | — | No existe membresía por sucursal ni columna `rol` (`admin`, `gerente`, `cajero`, `mesero`, `cocinero`, `repartidor`) ni `hash_pin_pos`. |
| `permisos_rol` | **`falta`** | — | No existe matriz PBAC en BD. |
| `excepciones_permiso_miembro` | **`falta`** | — | No existen overrides de permisos por usuario. |

---

### Módulo 2 — Catálogo, Variantes, Modificadores e Imágenes (8 tablas)

| Tabla en Blueprint | Estado en BD Actual | Tabla Actual Equivalente | Diferencias de Columnas, Tipos y Restricciones |
| --- | --- | --- | --- |
| `estaciones_cocina` | **`falta`** | — | No existe ruteo por estación (`Parrilla`, `Cocina`, `Barra`) en BD. |
| `categorias_productos` | **`existe parcial`** | `public.categorias` (7 filas) | **Nombre distinto.** En BD actual: `nombre` es `varchar UNIQUE` global, `orden` (`int4`), `created_at`/`updated_at` son `timestamp` (sin TZ) nullable. En blueprint: tiene `sucursal_id NOT NULL`, `slug`, `tipo_categoria ('normal','favoritos')`, `posicion`, `eliminado_en` (soft delete) y `timestamptz NOT NULL`. |
| `productos` | **`existe parcial`** | `public.productos` (72 filas) | **Mismo nombre, modelo distinto.** La BD actual guarda `precio`, `costo`, `descuento`, `sku`, `embalaje`, `price_type ('simple','variants')`, `disponible`, `visible`, `orden` directamente en `productos` (68 de 72 son `simple` sin filas en `producto_variantes`). El blueprint mueve precio/costo/sku/stock/disponibilidad obligatoriamente a `variantes_producto`, y agrega en `productos`: `sucursal_id`, `estacion_cocina_id`, `slug`, `mensaje_cliente`, `posicion`, `visible_en_pos`, `visible_en_menu`, `visible_en_delivery`, `destacado`, `control_stock_activo`, `permite_notas`, `tasa_impuesto_pct`, `tiempo_preparacion_min`, `alergenos text[]`, `etiquetas_dieta text[]`, `eliminado_en`. |
| `variantes_producto` | **`existe parcial`** | `public.producto_variantes` (21 filas) | **Nombre distinto.** En BD actual solo existen filas para los 4 productos con `price_type = 'variants'`; usa `numeric(10,2)`, `descuento`, `embalaje`, `disponible boolean`, `timestamp` sin TZ. El blueprint exige al menos 1 variante (`'Estandar'`) para todos los productos, usa `numeric(12,2)`, reemplaza `descuento` por `precio_original`, y agrega `sucursal_id`, `tipo_variante`, `codigo_barras`, `codigo_busqueda`, `costo_manual`, `costo_efectivo`, `modo_costo`, `precio_empaque`, `stock_actual`, `stock_minimo`, `modo_disponibilidad`, `disponible_manual`, `estado_disponibilidad`, `insumos_bajos_conteo`, `insumos_faltantes_conteo`, `posicion`, `eliminado_en`. |
| `imagenes_producto` | **`existe parcial`** | `public.producto_fotos` (50 filas) | **Nombre distinto.** En BD actual solo tiene `(id, producto_id, url)`. El blueprint agrega `sucursal_id`, `ruta_storage`, `url_publica` (en vez de `url`), `posicion`, `es_principal`, `creado_en` y carece de índice en la BD actual sobre `producto_id`. |
| `grupos_modificadores` | **`existe parcial`** | `public.modificador_categorias` (2 filas) | **Nombre distinto.** La BD actual tiene `nombre`, `descripcion`, `visible`, `tipo_seleccion ('RADIO','CHECKBOX','STEPPER')`, `min_selections`, `max_selections`, `obligatorio`, `orden_visual`. El blueprint usa `sucursal_id`, `modo_seleccion ('unica','multiple')`, `min_selecciones`, `max_selecciones`, `permite_repetir_opcion`, `obligatorio`, `posicion`, `eliminado_en` y `CHECK (min_selecciones <= max_selecciones)`, **pero omite `visible` y `descripcion`** que hoy sí usa la app. |
| `modificadores` | **`existe parcial`** | `public.modificadores` (12 filas) | **Mismo nombre.** En BD actual: `categoria_id` (nullable, FK sin `ON DELETE CASCADE` y sin índice), `precio`, `costo`, `descuento`, `sku`, `visible`, `disponible`, `cantidad_maxima`, `timestamp` sin TZ. En blueprint: `sucursal_id NOT NULL`, `grupo_modificador_id NOT NULL`, `precio` y `costo` `numeric(12,2) NOT NULL DEFAULT 0`, `predeterminado`, `posicion`, `insumo_id`, `cantidad_insumo`, `eliminado_en` (omite `descuento` y `sku`). |
| `productos_grupos_modificadores` | **`existe parcial`** *(cambio de cardinalidad)* | `public.producto_modificadores` (143 filas) | **Diferencia estructural crítica:** La BD actual vincula **`producto_id <-> modificador_id` (a nivel ítem individual)** con `cantidad_maxima`, y **no tiene Primary Key** (solo unique index). Además, los **13 productos con modificadores en producción asignan subconjuntos parciales** de una categoría. El blueprint vincula **`producto_id <-> grupo_modificador_id` (a nivel grupo completo)** con PK `(producto_id, grupo_modificador_id)` y `posicion`. |

---

### Módulo 3 — Inventario Avanzado, Recetas, Sub-Productos, Lotes, Compras y Reposición (14 tablas)

| Tabla en Blueprint | Estado en BD Actual | Tabla Actual Equivalente | Diferencias |
| --- | --- | --- | --- |
| `proveedores` | **`falta`** | — | No existe gestión de proveedores. |
| `categorias_insumos` | **`falta`** | — | No existe catálogo de categorías de insumos. |
| `insumos` | **`falta`** | — | No existe control de materias primas/insumos. |
| `subproductos` | **`falta`** | — | No existen preparaciones intermedias. |
| `recetas` | **`falta`** | — | No existen escandallos/recetas en BD. |
| `items_receta` | **`falta`** | — | No existe explosión de insumos ni mermas. |
| `compras_insumos` | **`falta`** | — | No existen órdenes de compra ni cuentas por pagar. |
| `items_compra_insumo` | **`falta`** | — | No existe detalle de compras. |
| `lotes_insumo` | **`falta`** | — | No existe control de lotes FEFO ni caducidades. |
| `movimientos_inventario` | **`falta`** | — | No existe kardex inmutable de inventario. |
| `conteos_fisicos` | **`falta`** | — | No existen auditorías de stock físico. |
| `items_conteo_fisico` | **`falta`** | — | No existe detalle de conteo físico. |
| `listas_compras` | **`falta`** | — | No existen listas de reposición. |
| `items_lista_compras` | **`falta`** | — | No existen renglones de listas de compras. |

---

### Módulo 4 — Salones, Mesas, QR, Pedidos POS y Cocina KDS (7 tablas)

| Tabla en Blueprint | Estado en BD Actual | Tabla Actual Equivalente | Diferencias de Columnas, Tipos y Restricciones |
| --- | --- | --- | --- |
| `zonas` | **`falta`** | — | No existen zonas/salones (`Salon Principal`, `Terraza`). |
| `mesas` | **`falta`** | *(Hoy es `numero_mesa varchar(50)` suelto en `orders` y `order_requests`)* | No existe catálogo de mesas, capacidades, layout 2D ni `token_qr` por mesa. |
| `pedidos` | **`existe parcial`** | `public.orders` (1,183 filas) + `public.order_requests` (87 filas) + `public.tipos_servicio` (3 filas) | **Nombre e integración distintos.** La BD actual separa solicitudes web (`order_requests`) de comandas oficiales (`orders`) y usa tabla catálogo `tipos_servicio`. En `orders`: `total` y `propina` son `numeric(10,2)` (sin `subtotal`, `total_descuentos`, `total_impuestos`, `costo_empaque`, `costo_envio`, `total_pagado`), `estado_pedido` solo admite 4 estados (`pendiente`, `confirmado`, `entregado`, `cancelado`), guarda `metodo_pago_id` simple en cabecera y coordenadas GPS planas (`latitude`, `longitude`, `accuracy`, `direccion_entrega`, `referencias`). El blueprint unifica todo en `pedidos` con `sucursal_id`, `fecha_operativa`, `numero_diario NOT NULL`, `codigo_publico`, `origen`, `tipo_servicio` como texto con CHECK, 8 estados de pedido + `estado_entrega`, desglose financiero completo `numeric(12,2)`, snapshots JSONB (`snapshot_cliente`, `snapshot_direccion`) y 7 timestamps de SLA, pero **pierde `client_request_id`** (idempotencia offline del POS actual) y las columnas GPS tipadas. |
| `items_pedido` | **`existe parcial`** | `public.order_items` (3,873 filas) | **Nombre distinto.** En BD actual: `order_id`, `producto_id` (**sin FK**, 43 huérfanos), `variante_id` (**sin FK**), `nombre_producto`, `cantidad`, `precio_unitario` (**incluye base + modificadores sumados**), `total`, `nota`, `estado` (`'activo' \| 'cancelado'` sin CHECK) y sin índice en `order_id`. En blueprint: `sucursal_id`, `pedido_id`, `producto_id` (FK `ON DELETE SET NULL`), `variante_producto_id` (FK `ON DELETE SET NULL`), `estacion_cocina_id`, `nombre_producto`, `nombre_variante`, `precio_unitario` (solo base), `costo_unitario`, `total_unitario_modificadores` (separado), `descuento_linea`, `tasa_impuesto_pct`, `monto_impuesto`, `es_cortesia`, `total_linea GENERATED ALWAYS`, `numero_tiempo`, `numero_comensal`, `estado_cocina` (5 estados KDS) y timestamps de cocina. |
| `modificadores_item_pedido` | **`existe parcial`** | `public.order_item_modificadores` (93 filas) + `public.order_request_item_modificadores` (32 filas) | **Nombre distinto.** En BD actual `order_item_modificadores` no tiene FK sobre `modificador_id` (73 filas son `NULL`), no tiene índice sobre `order_item_id`, ni guarda `nombre_grupo_modificador` ni `costo_unitario`. |
| `descuentos_pedido` | **`falta`** | — | Hoy no existen descuentos aplicables a una orden o línea de orden (solo `productos.descuento` de catálogo). |
| `eventos_pedido` | **`falta`** | — | No existe bitácora append-only de transiciones de estado del pedido. |

---

### Módulo 5 — Delivery, Zonas de Cobertura y Repartidores (4 tablas)

| Tabla en Blueprint | Estado en BD Actual | Tabla Actual Equivalente | Diferencias |
| --- | --- | --- | --- |
| `zonas_entrega` | **`falta`** | — | No existen tarifas ni polígonos/colonias de envío. |
| `rutas_reparto` | **`falta`** | — | No existe despacho de rutas ni asignación de repartidores. |
| `paradas_ruta_reparto` | **`falta`** | — | No existen paradas de ruta ni evidencia de entrega. |
| `ubicaciones_repartidores` | **`falta`** | — | No existe tracking GPS de repartidores. |

---

### Módulo 6 — Cajas Registradoras, Arqueos, Cuentas y Pagos (7 tablas)

| Tabla en Blueprint | Estado en BD Actual | Tabla Actual Equivalente | Diferencias de Columnas, Tipos y Restricciones |
| --- | --- | --- | --- |
| `cuentas_financieras` | **`falta`** | — | No existen cuentas de tesorería (Efectivo, Banco, Terminal). |
| `metodos_pago` | **`existe parcial`** | `public.metodos_pago` (3 filas) | **Mismo nombre.** En BD actual solo tiene `(id, nombre, tipo IN ('manual','online'), created_at, updated_at)`. En blueprint agrega `sucursal_id`, `cuenta_financiera_id`, `codigo` tipado, `porcentaje_recargo`, `disponible_en_pos`, `disponible_en_menu`, `posicion`, `activo`. |
| `cajas` | **`falta`** | — | No existe catálogo de cajas registradoras físicas. |
| `turnos_caja` | **`existe parcial`** *(conceptual)* | `public.turnos` (3 filas) | **Concepto radicalmente distinto:** En la BD actual `turnos` es un catálogo estático de horarios (`id, nombre, hora_inicio, hora_fin`, ej. Matutino/Vespertino) y `orders.turno_id` está en `NULL` en 1,169 de 1,183 órdenes. En el blueprint `turnos_caja` es la **sesión/arqueo de apertura y cierre de caja con control de efectivo esperado vs. contado**. |
| `pagos_pedido` | **`falta`** | *(Hoy `orders` solo tiene `metodo_pago_id` único y `estado_pago`)* | La BD actual no soporta pagos divididos (split payment), ni registro de monto recibido/cambio, ni referencias de terminal bancaria. |
| `categorias_movimiento_caja` | **`falta`** | — | No existe catálogo de ingresos/egresos de caja chica. |
| `movimientos_caja` | **`falta`** | — | No existe registro de entradas/salidas de efectivo ni traspasos. |

---

### Módulo 7 — Clientes, Direcciones, Lealtad, Cupones y Reseñas (8 tablas)

| Tabla en Blueprint | Estado en BD Actual | Tabla Actual Equivalente | Diferencias de Columnas, Tipos y Restricciones |
| --- | --- | --- | --- |
| `clientes` | **`existe parcial`** | `public.clientes` (51 filas) | **Mismo nombre.** En BD actual: `(id, nombre, telefono, email, direccion, created_at)`, todos nullable salvo `id`, sin `updated_at` ni constraint UNIQUE en `telefono`. En blueprint: `organizacion_id`, `sucursal_principal_id`, `nombre_completo NOT NULL`, `telefono_e164` con índice único parcial por organización, datos fiscales CFDI, métricas desnormalizadas (`puntos_disponibles`, `conteo_pedidos`, `total_gastado`, `ultimo_pedido_en`) y `eliminado_en`, moviendo las direcciones a `direcciones_cliente`. |
| `direcciones_cliente` | **`falta`** | *(Hoy es `clientes.direccion` texto único + `orders.direccion_entrega`/`referencias`/`latitude`/`longitude`)* | No existe libreta de múltiples direcciones por cliente. |
| `programas_lealtad` | **`falta`** | — | No existe motor de puntos. |
| `recompensas_lealtad` | **`falta`** | — | No existen recompensas canjeables. |
| `movimientos_puntos_lealtad` | **`falta`** | — | No existe ledger de puntos. |
| `cupones` | **`falta`** | — | No existen cupones promocionales. |
| `canjes_cupon` | **`falta`** | — | No existe control de redención de cupones. |
| `calificaciones_pedido` | **`falta`** | — | No existen reseñas de pedidos en BD. |

---

### Módulo 8 — Impresión Térmica, Notificaciones y Tiempo Real (4 tablas)

| Tabla en Blueprint | Estado en BD Actual | Tabla Actual Equivalente | Diferencias de Columnas, Tipos y Restricciones |
| --- | --- | --- | --- |
| `configuracion_impresion` | **`falta`** | *(Hoy la preferencia `'rawbt' \| 'bluetooth' \| 'web'` y MAC Bluetooth viven en `localStorage` del dispositivo)* | Según [ADR-008](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/docs/adr/ADR-008-ticket-document-pipeline.md) y [ADR-009](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/docs/adr/ADR-009-ticket-platform-final-architecture.md), la impresión se resuelve en el cliente Angular/Capacitor. |
| `trabajos_impresion` | **`existe parcial`** | `public.tickets` (1,150 filas) | **Nombre distinto.** En BD actual `tickets` solo registra `(id, order_id, tipo IN ('ticket_cocina','ticket_llevar'), impreso, created_at)` sin índice en `order_id` y nunca se actualiza `impreso = true`. El blueprint modela una cola completa con `datos_ticket jsonb`, `estado`, `intentos`, `estacion_cocina_id` y `turno_caja_id`. |
| `notificaciones_sucursal` | **`falta`** | — | No existe bandeja persistente de notificaciones en BD. |
| `suscripciones_push` | **`falta`** | — | No existen tokens Web Push / FCM en BD. |

---

### Módulo 9 — Integraciones Externas, Facturación Electrónica y Auditoría (3 tablas)

| Tabla en Blueprint | Estado en BD Actual | Tabla Actual Equivalente | Diferencias |
| --- | --- | --- | --- |
| `integraciones_externas` | **`falta`** | — | No existen conectores a agregadores/pasarelas en BD. |
| `facturas_electronicas` | **`falta`** | — | No existe facturación CFDI 4.0. |
| `registros_auditoria` | **`falta`** | — | No existe bitácora de auditoría forense en BD. |

---

## 2. Evaluación contra los ADRs del Blueprint (ADR-01 a ADR-08)

| ADR | Regla del Blueprint | ¿Cumple hoy la BD Real? | Evidencia Técnica y Diagnóstico |
| --- | --- | --- | --- |
| **ADR-01: Topología (Monolito Modular con FKs y esquema `privado`)** | Una sola BD PostgreSQL con integridad referencial ACID y esquema `privado` no expuesto para helpers `SECURITY DEFINER`. | **Cumple parcial (40%)** | Todo vive en una sola instancia PostgreSQL 17, **pero** no existe el esquema `privado`, las funciones `SECURITY DEFINER` están expuestas en `public`, y faltan FKs críticas en `order_items(producto_id, variante_id)` y `order_item_modificadores(modificador_id)` (lo que ya produjo 43 ítems con `producto_id` huérfano). |
| **ADR-02: Convención de Idioma (`snake_case` español ASCII)** | 100% español `snake_case` ASCII sin tildes ni `ñ`, sin mezclar inglés. | **No cumple (Spanglish)** | Se mezclan tablas y columnas en inglés y español: `orders`, `order_items`, `order_requests`, `order_daily_counter`, `operation_queue`, `client_request_id`, `request_code`, `price_type ('simple','variants')`, `min_selections`, `max_selections`, `latitude`, `longitude`, `accuracy`, `created_at`, `updated_at`, `accepted_at`, `estado IN ('pending','accepted','rejected','expired')` junto con `productos`, `categorias`, `modificadores`, `estado_pedido IN ('pendiente','confirmado','entregado','cancelado')`. |
| **ADR-03: Estrategia de Primary Keys (`bigint identity` + códigos opacos)** | `bigint generated always as identity` en tablas de negocio + código público opaco para URLs. | **Cumple alto (85%)** | 17 de 20 tablas en `public` ya usan `bigint GENERATED ALWAYS AS IDENTITY` y `order_requests` usa `request_code`. **Incumplimientos:** `producto_modificadores` **no tiene Primary Key**; `operation_queue` usa `integer` manual sin identity; `orders` no tiene `codigo_publico` opaco. |
| **ADR-04: Precisión Monetaria y Cantidades (`numeric`, cero `float`)** | `numeric(12,2)` para dinero y `numeric(14,4)` para inventario; prohibido `float`. | **Cumple parcial (75%)** | No se usa `float`/`double precision` en ninguna tabla (positivo). Sin embargo, `productos`, `producto_variantes`, `modificadores`, `orders`, `order_items` y `order_item_modificadores` usan `numeric(10,2)`, mientras que `order_requests.total`, `order_request_items.precio_unitario/total` y `order_request_item_modificadores.precio_unitario` usan **`numeric` sin precisión ni escala declaradas**, y no existen `CHECK (precio >= 0)` en ninguna columna monetaria. |
| **ADR-05: Inmutabilidad Financiera e Inventario (Snapshots + Ledgers)** | Snapshots inmutables de nombre/precio/costo en líneas de pedido + libros mayores append-only. | **Cumple parcial (50%)** | `order_items`, `order_item_modificadores`, `order_request_items` y `order_request_item_modificadores` **sí guardan snapshot** de `nombre_producto`/`nombre_modificador` y `precio_unitario`. **Incumplimientos:** 1) No guardan snapshot de `costo_unitario` ni `nombre_variante` ni separan `precio_base` de `total_unitario_modificadores` en `order_items`; 2) No existe ningún ledger append-only (`eventos_pedido`, `registros_auditoria`, `movimientos_inventario`). |
| **ADR-06: Multi-Sucursal Nativo (`sucursal_id`)** | Toda tabla operativa incluye `sucursal_id` con RLS e índices compuestos. | **No cumple (0%)** | **Ninguna** de las 20 tablas actuales tiene `sucursal_id` ni `organizacion_id`. Además, `categorias.nombre` y `ux_modificador_categoria_nombre` son `UNIQUE` globales, lo que impediría tener dos sucursales con categorías del mismo nombre. |
| **ADR-07: Seguridad Real en BD (RLS + `security_invoker`)** | RLS estricto por rol/sucursal, cero `{public}` en datos privados, `SECURITY DEFINER` en `privado` con `search_path = ''`. | **No cumple (Crítico)** | Aunque `rls_enabled = true` en las 20 tablas, hay 5 tablas con política `ALL` para `{public}` (`clientes`, `order_requests*`, `tipos_servicio`), 12 tablas con `dev_all_*` (`ALL` para cualquier `authenticated`), 2 tablas sin políticas, 20 advertencias `multiple_permissive_policies`, 8 funciones con `search_path` mutable y 2 funciones `SECURITY DEFINER` ejecutables por `anon`. |
| **ADR-08: Tiempo Real Nativo (`supabase_realtime`)** | Publicación selectiva en `supabase_realtime` protegida por RLS. | **Cumple parcial (25%)** | Solo `public.order_requests` está en `supabase_realtime` (y al tener política `order_requests_todo_public`, cualquier cliente `anon` podría suscribirse al stream de solicitudes). `public.orders` **no está en la publicación**, aunque `OrdersService` en Angular intenta suscribirse a ella. |

---

## 3. Conflictos de Nombres y Estrategia de Migración sin Romper el Código

Cambiar de golpe los nombres de las tablas y columnas actuales a los del blueprint rompería el 100% de los servicios Angular ([categories.api.ts](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/src/app/core/api/categories.api.ts), [products.api.ts](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/src/app/core/api/products.api.ts), [orders.api.ts](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/src/app/core/api/orders.api.ts), [orders-requests.api.ts](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/src/app/core/api/orders-requests.api.ts), [modifiers.service.ts](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/src/app/core/services/modifiers/modifiers.service.ts), [supabase-order.repository.ts](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/src/app/features/tickets/infrastructure/repositories/supabase-order.repository.ts)).

### 3.1 Mapa de conflictos de identificadores principales

| Concepto | Nombre Actual (BD y Código Angular) | Nombre en Blueprint | Conflicto Principal |
| --- | --- | --- | --- |
| Categorías de menú | `categorias` (`orden`, `created_at`, `updated_at`) | `categorias_productos` (`posicion`, `creado_en`, `actualizado_en`) | Nombre de tabla y columnas de orden/auditoría. |
| Variantes | `producto_variantes` (`descuento`, `disponible`) | `variantes_producto` (`precio_original`, `estado_disponibilidad`) | Nombre invertido y modelo de precios/variante obligatoria. |
| Fotos de producto | `producto_fotos` (`url`) | `imagenes_producto` (`url_publica`, `ruta_storage`) | Nombre de tabla y columna URL; bucket `imagenes` vs `medios-productos`. |
| Grupos de modificadores | `modificador_categorias` (`tipo_seleccion`, `min_selections`, `max_selections`, `orden_visual`) | `grupos_modificadores` (`modo_seleccion`, `min_selecciones`, `max_selecciones`, `posicion`) | Nombre de tabla, columnas en inglés y valores del CHECK (`RADIO/CHECKBOX/STEPPER` vs `unica/multiple`). |
| Relación Producto–Modificador | `producto_modificadores` (`producto_id, modificador_id`) | `productos_grupos_modificadores` (`producto_id, grupo_modificador_id`) | **Cambio de granularidad:** hoy es por modificador individual; el blueprint es por grupo. |
| Comandas POS | `orders` (`numero_orden`, `fecha_creacion`, `fecha_cierre`, `estado_pedido`, `nota_general`) | `pedidos` (`numero_diario`, `creado_en`, `completado_en`, `estado`, `notas`) | Nombre en inglés y catálogo `tipos_servicio` vs string. |
| Líneas de comanda | `order_items` (`order_id`, `variante_id`, `total`, `nota`, `estado`) | `items_pedido` (`pedido_id`, `variante_producto_id`, `total_linea`, `notas`, `estado_cocina`) | Nombre en inglés y cálculo de `precio_unitario` (con vs sin modificadores). |
| Modificadores de línea | `order_item_modificadores` (`order_item_id`) | `modificadores_item_pedido` (`item_pedido_id`, `nombre_grupo_modificador`) | Nombre en inglés. |
| Solicitudes web | `order_requests`, `order_request_items`, `order_request_item_modificadores` | *(No existen: unificadas en `pedidos`)* | La app tiene toda una vista `/orders/requests` y RPC `accept_order_request` dedicados a este buzón separado. |
| Tickets | `tickets` (`order_id`, `tipo`, `impreso`) | `trabajos_impresion` (`pedido_id`, `tipo_ticket`, `estado`, `datos_ticket`) | Nombre y estructura. |
| Turnos | `turnos` (catálogo de horarios) | `turnos_caja` (sesiones de arqueo de caja) | Semántica incompatible. |

### 3.2 Alternativas evaluadas y estrategia recomendada (Expand & Contract)

1. **Alternativa A — Renombrado "Big Bang" a 100% nombres del Blueprint:**
   - *Trade-off:* Rompe instantáneamente todas las consultas PostgREST, joins embebidos (`.select('*, producto_variantes(*), producto_fotos(*)')`), Realtime (`table: 'order_requests'`) y RPCs (`orders_create_v1`, `accept_order_request`). Las vistas de compatibilidad en PostgreSQL **no soportan joins automáticos de PostgREST sin FKs declaradas ni Realtime Postgres Changes** (Realtime solo emite eventos de tablas físicas, nunca de vistas). **Descartada para ejecución de un solo paso.**
2. **Alternativa B (Recomendada) — Evolución Incremental In-Place ("Preservar contratos activos + Tablas nuevas en español snake_case"):**
   - **Regla 1 (No renombrar por cosmética lo que ya está en producción):** Mantener los nombres de las tablas operativas existentes que la app Angular ya consume (`categorias`, `productos`, `producto_variantes`, `producto_fotos`, `modificador_categorias`, `modificadores`, `producto_modificadores`, `clientes`, `metodos_pago`, `tipos_servicio`, `turnos`, `orders`, `order_items`, `order_item_modificadores`, `order_requests`, `order_request_items`, `order_request_item_modificadores`, `tickets`) y el bucket `imagenes`.
   - **Regla 2 (Fortalecer in-place con columnas y garantías del Blueprint):** Agregar a las tablas existentes `sucursal_id` (con default a la sucursal matriz `1`), `costo_unitario`, `precio_base`, `precio_modificadores`, `subtotal`, `total_descuentos`, `updated_at`/`timestamptz`, PK en `producto_modificadores`, FKs con `ON DELETE SET NULL` e índices faltantes.
   - **Regla 3 (Módulos nuevos 100% en español `snake_case` según el Blueprint):** Todas las tablas nuevas que se agreguen (`organizaciones`, `sucursales`, `perfiles`, `miembros_sucursal`, `zonas`, `mesas`, `cajas`, `turnos_caja`, `pagos_pedido`, `movimientos_caja`, `eventos_pedido`, `registros_auditoria`, `insumos`, `recetas`, `items_receta`, `movimientos_inventario`, etc.) nacen con los nombres exactos del blueprint en español `snake_case` ASCII.
   - **Regla 4 (Mantener el buzón `order_requests` separado de `orders`):** En un restaurante real, mantener las solicitudes web no autenticadas (`order_requests`) físicamente separadas de las comandas oficiales de cocina/caja (`orders`) es **superior y más seguro** que el diseño del blueprint: evita que bots o pedidos rechazados ensucien la numeración diaria (`numero_orden`), las métricas financieras y el tablero KDS antes de que el cajero los acepte con `accept_order_request`.

---

## 4. Riesgos Reales de Migrar Datos Existentes (Evidencia de la BD Productiva)

Cualquier migración DDL fallará o corromperá datos si no atiende primero estos **10 hallazgos empíricos** detectados en los datos actuales:

1. **`43` filas huérfanas en `order_items.producto_id` (`oi_prod_huerfano = 43`):**
   - Existen 43 líneas de venta históricas cuyo `producto_id` apunta a productos que ya fueron borrados de `public.productos` (ocurrió porque `CategoriesService.deleteCategory` y `ProductsService.delete` borran productos físicamente y `order_items.producto_id` no tenía FK).
   - **Mitigación obligatoria antes de crear la FK:** Ejecutar `UPDATE public.order_items oi SET producto_id = NULL WHERE producto_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.productos p WHERE p.id = oi.producto_id);` (el snapshot `nombre_producto` y `precio_unitario` ya preserva la historia) y definir la FK como `ON DELETE SET NULL`, además de impedir borrado físico futuro en `productos` cuando tengan historial (usando `eliminado_en` / soft delete).
2. **`73` de `93` filas en `order_item_modificadores` con `modificador_id IS NULL`:**
   - Porque `OrdersService.addItemsToOrder` (`src/app/core/services/orders.service.ts:185`) inserta modificadores sin pasar `modificador_id`!
   - **Mitigación:** `modificador_id` debe permanecer **nullable** (`ON DELETE SET NULL`) y corregirse `OrdersService.addItemsToOrder` para que envíe `modificador_id`.
3. **`291` filas en `order_items` de productos con variantes que tienen `variante_id IS NULL` (`oi_variants_sin_var_id = 291`):**
   - Son ventas anteriores al `2026-10-01` (cuando se añadió la columna `variante_id`).
   - **Mitigación:** No se puede imponer `variante_id NOT NULL` en `order_items`.
4. **`13` de `13` productos con modificadores usan asignación parcial por ítem (`pares_producto_cat_parciales = 13`):**
   - Ningún producto con modificadores usa todos los modificadores de su `modificador_categorias`.
   - **Mitigación:** **NO reemplazar** `producto_modificadores (producto_id, modificador_id)` por `productos_grupos_modificadores (producto_id, grupo_modificador_id)`. Mantener `producto_modificadores` agregándole `PRIMARY KEY (producto_id, modificador_id)` (previo `ALTER COLUMN producto_id SET NOT NULL, ALTER COLUMN modificador_id SET NOT NULL`, verificado que hoy hay `0` nulos y `0` duplicados).
5. **`68` de `72` productos son `price_type = 'simple'` sin filas en `producto_variantes`:**
   - Si se adoptara el modelo del blueprint donde `productos` pierde `precio` y todo pasa a `variantes_producto`, se romperían `ProductsService`, `PricingEngine`, `NewOrderCart` y `orders_create_v1`.
   - **Mitigación:** Mantener el esquema dual (`price_type IN ('simple', 'variants')` con `precio` en `productos` y variantes opcionales en `producto_variantes`), agregando un `CHECK` que garantice `price_type = 'variants' OR precio IS NOT NULL` (hoy hay `0` productos `simple` sin precio).
6. **`1,133` órdenes con `cliente_id IS NULL`, `1,169` con `turno_id IS NULL`, `3` con `metodo_pago_id IS NULL`, `3` con `tipo_servicio_id IS NULL` y `17` con `numero_orden IS NULL`:**
   - **Mitigación:** Ninguna de esas columnas en `orders` puede pasarse a `NOT NULL` sin backfill previo. Para las 17 órdenes sin `numero_orden` y las 3 sin `metodo_pago_id`/`tipo_servicio_id`, se puede hacer backfill determinista o usar `CHECK (...) NOT VALID` para exigir `NOT NULL` solo a filas nuevas.
7. **`29` órdenes con `motivo_cancelacion` poblado pero `estado_pedido <> 'cancelado'` (`cancel_motivo_sin_estado = 29`):**
   - **Mitigación:** Antes de agregar un constraint de coherencia, auditar/limpiar esos 29 registros o restringir la validación con `NOT VALID`.
8. **`5` colisiones de `(fecha_creacion::date, numero_orden)` en UTC vs `0` en `America/Mexico_City`:**
   - `get_next_order_number()` corta el día en `America/Mexico_City`, pero `accept_order_request()` corta el día con `CURRENT_DATE` (UTC).
   - **Mitigación:** Si se agrega una columna `fecha_operativa` y un constraint `UNIQUE (sucursal_id, fecha_operativa, numero_orden)`, el backfill de `fecha_operativa` **DEBE** calcularse como `(fecha_creacion AT TIME ZONE 'America/Mexico_City')::date` (donde hay `0` duplicados) y nunca en UTC.
9. **Columnas `timestamp without time zone` en 10 tablas actuales:**
   - `categorias`, `productos`, `producto_variantes`, `modificador_categorias`, `modificadores`, `producto_modificadores`, `clientes`, `metodos_pago` y `tickets` usan `timestamp` sin zona horaria.
   - **Mitigación:** Convertir a `timestamptz` interpretando los valores almacenados en UTC (`USING created_at AT TIME ZONE 'UTC'`), que es compatible con el formato ISO que consume Angular.
10. **`10` usuarios existentes en `auth.users` sin perfil ni rol:**
    - Si se activan políticas RLS que exijan existir en `perfiles` y `miembros_sucursal` antes de poblar ambas tablas con los 10 usuarios actuales, **todos los usuarios del POS quedarían bloqueados inmediatamente después de la migración**.
    - **Mitigación:** La misma migración que crea `organizaciones`, `sucursales`, `perfiles` y `miembros_sucursal` debe insertar la organización/sucursal matriz y hacer backfill automático de los 10 `auth.users` actuales como miembros activos antes de activar las políticas RLS basadas en `privado.sucursales_del_usuario()`.

---

## 5. Errores, Bugs e Inconsistencias Detectados EN EL PROPIO BLUEPRINT

Al auditar línea por línea `Diseno_BD_Supabase_Nordicos_Grill_House.md`, se detectaron **15 defectos técnicos** que no deben copiarse a ciegas:

| # | Severidad | Ubicación en Blueprint (Sección y Líneas) | Descripción Técnica del Error / Inconsistencia en el Blueprint | Corrección Requerida |
| --- | --- | --- | --- | --- |
| **BP-01** | **CRÍTICA (Fallo en ejecución)** | **Sección 14.4, líneas 2482–2661** vs **Sección 13.5, líneas 2093–2121** | `public.descontar_inventario_pedido(p_pedido_id)` está declarada como **`SECURITY INVOKER`** (línea 2485) y ejecuta `UPDATE public.insumos` (2568), `UPDATE public.subproductos` (2604) y `UPDATE public.variantes_producto` (2643). Pero en la Sección 13.5, las políticas `*_actualizar_gerencia` de esas 3 tablas **solo permiten `UPDATE` a `admin` y `gerente`**. Cuando un `cajero`, `mesero` o `cocinero` procese un pedido, el `UPDATE` será rechazado o actualizará `0` filas silenciosamente por RLS, pero sí insertará el movimiento en `movimientos_inventario`, **descuadrando el stock respecto al kardex**. | Mover o ejecutar el descuento de inventario dentro de una función `SECURITY DEFINER` con `SET search_path = ''` que valide internamente `privado.tiene_rol_en_sucursal(v_sucursal_id, array['admin','gerente','cajero','mesero','cocinero'])`. |
| **BP-02** | **CRÍTICA (Fraude / Integridad)** | **Sección 13.6, líneas 2329–2350** (`tablas_libro_mayor`) | Crea políticas `FOR INSERT TO authenticated WITH CHECK (sucursal_id = any((select privado.sucursales_del_usuario())))` sobre `movimientos_inventario`, `movimientos_puntos_lealtad`, `eventos_pedido` y `registros_auditoria`. Cualquier empleado autenticado (ej. un repartidor o mesero desde DevTools) puede hacer `POST /rest/v1/movimientos_puntos_lealtad` o `registros_auditoria` e inyectar entradas falsas en los libros mayores supuestamente inmutables. | **No crear políticas `INSERT` para clientes en tablas ledger/auditoría**; solo permitir `SELECT` por RLS (según rol) y realizar los `INSERT` exclusivamente desde triggers o funciones `SECURITY DEFINER`. |
| **BP-03** | **CRÍTICA (Escalación de privilegios)** | **Sección 13.6, líneas 2276–2304** (`tablas_operativas`) | El bucle otorga `INSERT` y `UPDATE` a **cualquier rol de la sucursal** (`sucursal_id = any(...)`) sobre `facturas_electronicas`, `descuentos_pedido`, `canjes_cupon`, `rutas_reparto` y `calificaciones_pedido`. Un cocinero o repartidor puede modificar facturas CFDI, alterar descuentos de cualquier pedido o editar respuestas gerenciales a reseñas. | Separar políticas por tabla aplicando `privado.tiene_rol_en_sucursal(...)` o `privado.tiene_permiso(...)` según la matriz RBAC/PBAC del Módulo 1. |
| **BP-04** | **CRÍTICA (Bug financiero: doble IVA)** | **Sección 14.3, líneas 2458–2462** vs **Sección 7, líneas 951–952** | En `pedidos`, `precios_incluyen_impuesto` tiene `DEFAULT true` (como se opera en México). Sin embargo, `recalcular_totales_pedido` calcula `v_total := greatest(0, v_subtotal - v_descuentos + v_pedido.total_impuestos + ...)`, **sumando `total_impuestos` encima de `v_subtotal` sin verificar `IF NOT v_pedido.precios_incluyen_impuesto`**, cobrando el impuesto dos veces. Además, nunca recalcula `total_impuestos` cuando cambian los ítems. | Si `precios_incluyen_impuesto = true`, el impuesto ya está incluido en `v_subtotal` (solo se desglosa informativamente) y no debe sumarse de nuevo al `total`. |
| **BP-05** | **ALTA (Bug financiero en propinas y estado de pago)** | **Sección 14.3, líneas 2452–2468** vs **Sección 9, líneas 1357–1358** | `pagos_pedido` separa `monto` y `propina`, pero `recalcular_totales_pedido` suma en `v_total` a `v_pedido.propina` (línea 2461) mientras calcula `v_pagado := sum(monto)` de `pagos_pedido` (línea 2452, ignorando `pagos_pedido.propina`). Si un pedido tiene propina (`v_pedido.propina > 0`) y `pagos_pedido.monto` registra solo el consumo sin propina, `v_pagado < v_total` y el pedido queda eternamente en `estado_pago = 'parcial'`. | Definir una regla única: o `pagos_pedido.monto` es el total cobrado sin incluir propina y se compara contra `v_total - v_pedido.propina`, o `v_pagado` suma `monto + propina` y sincroniza `pedidos.propina`. |
| **BP-06** | **ALTA (Rompe Menú Público web/QR)** | **Sección 13.4, líneas 2048–2088** y **Sección 13.6** | El blueprint define políticas `TO anon` para leer productos/categorías, pero **1)** olvida crear política `TO anon` `SELECT` sobre `public.metodos_pago` (a pesar de tener `disponible_en_menu` en línea 1261), y **2)** no incluye ninguna tabla, política ni RPC para que un cliente anónimo (`anon`) en `/menu` pueda enviar su pedido/solicitud de pedido. | Mantener el buzón `order_requests` (o exponer un único RPC atómico `crear_solicitud_pedido_publico` con validaciones y rate-limit) y agregar política `TO anon` `SELECT` en `metodos_pago WHERE activo = true AND disponible_en_menu = true`. |
| **BP-07** | **ALTA (Fuga de costos y márgenes a `anon`)** | **Sección 13.4, líneas 2054–2077** vs **Sección 5, líneas 409–410 y 485** | Las políticas `TO anon` permiten `SELECT` directo sobre `variantes_producto` (`USING (eliminado_en is null)`, ¡incluso de productos con `visible = false`!) y `modificadores`. Como RLS en PostgreSQL filtra filas y no columnas, cualquier usuario anónimo o competidor puede consultar `costo_manual`, `costo_efectivo`, `stock_actual` y `modificadores.costo`. | En `variantes_producto` filtrar que el producto padre tenga `visible = true AND eliminado_en IS NULL`, y ocultar columnas de costo/stock a `anon` (mediante `REVOKE SELECT` + `GRANT SELECT (columnas_publicas) ON ... TO anon` o vista pública). |
| **BP-08** | **ALTA (Bug de zona horaria UTC vs México)** | **Sección 7, línea 912**, **Sección 6, línea 676** y **Sección 14.2, línea 2391** | Usa `fecha_operativa date not null default current_date` y `p_fecha_operativa date default current_date`. En Supabase el servidor corre en `UTC`; a partir de las 18:00 hrs de Ciudad de México (`America/Mexico_City`, UTC-6), `current_date` salta al día siguiente, reiniciando la numeración diaria de comandas `#1, #2...` en pleno turno de cena. | Calcular siempre la fecha operativa con la zona horaria de la sucursal: `(now() AT TIME ZONE 'America/Mexico_City')::date`. |
| **BP-09** | **ALTA (20 FKs sin índice en el propio Blueprint)** | **Secciones 4, 6, 7, 8, 9, 10, 11, 12** (líneas 297, 761, 788, 821, 969, 1032, 1038, 1082, 1100, 1174, 1296, 1298, 1373, 1374, 1412, 1413, 1557, 1584, 1639, 1695, 1807) | Aunque la Sección 15.3 (línea 2731) exige "cero alertas de seguridad/índices" en `get_advisors`, el blueprint omite el índice de cobertura en **20 columnas con FK** hacia `perfiles(usuario_id)` (`otorgado_por`, `creado_por`, `contado_por`, `cancelado_por`, `actor_usuario_id`, `cerrado_por`, `respondido_por`, `emitida_por`) y en `turnos_caja.caja_id` (donde solo crea un índice parcial `WHERE estado_cierre = 'abierto'`, el cual no es considerado covering index general por el linter `0001_unindexed_foreign_keys`). | Crear índices B-tree (o evitar FKs duras en columnas de auditoría secundaria si no se indexan) y crear `CREATE INDEX idx_turnos_caja_caja_id ON public.turnos_caja(caja_id);`. |
| **BP-10** | **MEDIA (`FOR ALL` habilita `DELETE` físico no deseado e impide borrar fotos)** | **Sección 13.5, líneas 2093–2121** y **Sección 13.6, líneas 2221–2274** | 1) En `tablas_gerencia` (13.5) solo crea políticas `SELECT`, `INSERT` y `UPDATE` (sin `DELETE`), lo cual es correcto para tablas con `eliminado_en`, **pero incluye `imagenes_producto`** (que NO tiene `eliminado_en`), impidiendo que un admin borre fotos de productos. 2) En 13.6 usa `FOR ALL` en `modificadores_item_pedido` e `items_compra_insumo`, permitiendo `DELETE` físico directo de líneas de pedidos/compras cerradas sin recalcular totales. | Separar `SELECT`, `INSERT`, `UPDATE`, `DELETE` explícitamente; permitir `DELETE` a gerencia en `imagenes_producto`/`producto_fotos` y `producto_modificadores`, y prohibir `DELETE` directo en tablas de pedidos/compras. |
| **BP-11** | **MEDIA (Inyección cross-tenant en FKs)** | **Secciones 5, 6, 7, 9** (todas las FKs entre tablas con `sucursal_id`) | Las FKs apuntan solo a `(id)` simple (ej. `pedidos.mesa_id -> mesas(id)`, `pedidos.turno_caja_id -> turnos_caja(id)`, `productos.categoria_id -> categorias_productos(id)`). Un usuario miembro de Sucursal 1 podría insertar un pedido en Sucursal 1 referenciando una `mesa_id` o `turno_caja_id` de Sucursal 2. | Usar FKs compuestas `(sucursal_id, ...)` donde aplique o validar pertenencia a la misma `sucursal_id` en los RPCs/triggers transaccionales. |
| **BP-12** | **MEDIA (Trigger `manejar_nuevo_usuario_auth` desincronizado con `AuthService`)** | **Sección 14.1, líneas 2363–2386** y **Sección 13.3, líneas 1971–1975** | 1) Extrae `new.raw_user_meta_data ->> 'full_name'` (línea 2374), pero [auth.services.ts](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/src/app/auth/data-access/auth.services.ts#L98) envía `data: { name: credentials.name }`. 2) El trigger es solo `AFTER INSERT` (si el usuario cambia email en `auth.users`, `perfiles.correo` queda desactualizado). 3) La política `perfiles_actualizar_propio` (línea 1971) permite al propio usuario hacer `UPDATE` de `activo` o `correo`. | Leer `coalesce(new.raw_user_meta_data ->> 'name', new.raw_user_meta_data ->> 'full_name', ...)` y restringir que un usuario no pueda auto-modificar `activo` en `perfiles`. |
| **BP-13** | **MEDIA (`descontar_inventario_pedido` ignora lotes FEFO y subproductos con receta)** | **Sección 14.4, líneas 2482–2661** vs **Sección 6, líneas 716–740** | El Módulo 3 define `lotes_insumo` con índice FEFO (`idx_lotes_insumo_fefo`), pero `descontar_inventario_pedido` jamás descuenta de `lotes_insumo` (deja `lote_id = NULL` siempre) ni descuenta insumos si un subproducto no tiene stock pre-producido. | Si se difiere `lotes_insumo`, no crear la tabla aún; cuando se implemente, el descuento debe consumir lotes activos por orden de `fecha_caducidad NULLS LAST`. |
| **BP-14** | **BAJA (Funciones huérfanas sin triggers ni RPC de creación de pedido)** | **Sección 14.2, 14.3 y 14.4, líneas 2389–2661** | Define `siguiente_numero_diario_pedido`, `recalcular_totales_pedido` y `descontar_inventario_pedido`, pero **no define ningún trigger ni RPC de creación/aceptación de pedido** que las invoque (mientras que la BD actual sí depende de `orders_create_v1`, `accept_order_request` y `trigger_set_numero_orden`). | Mantener y fortalecer `orders_create_v1` y `accept_order_request` ( más nuevo RPC para solicitudes públicas) integrando ahí el cálculo de totales y numeración diaria. |
| **BP-15** | **BAJA (Bucket `medios-productos` rompe Storage actual)** | **Sección 5, línea 445** y **Sección 15.2, línea 2725** | Propone el bucket `medios-productos`, pero el proyecto ya opera en producción con el bucket `imagenes` (51 objetos, 50 filas en `producto_fotos` y 10 URLs hardcodeadas en la landing page). | Conservar el bucket `imagenes` y endurecer sus políticas RLS, límites de tamaño (`5 MB`) y MIME types (`image/webp`, `image/png`, `image/jpeg`). |

---

## 6. Qué del Blueprint es Sobre-Ingeniería Hoy (1 Sucursal) y se Debe Diferir

Nórdicos Grill House opera actualmente **1 sucursal física**, sin módulo de inventario en el frontend, con impresión térmica ya resuelta en cliente (Bluetooth/RawBT/PDF/Web según [ADR-008](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/docs/adr/ADR-008-ticket-document-pipeline.md) y [ADR-009](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/docs/adr/ADR-009-ticket-platform-final-architecture.md)) y con entregas a domicilio coordinadas vía WhatsApp + link de Google Maps.

Crear 61 tablas hoy añadiría complejidad innecesaria, decenas de políticas RLS vacías y fricción de mantenimiento. Se recomienda **diferir 37 tablas** y concentrarse en las **~24 tablas de impacto real inmediato y mediano plazo**:

| Módulo / Subsistema del Blueprint | Tablas a Diferir (No crear todavía) | Justificación Pragmática |
| --- | --- | --- |
| **PBAC granular con excepciones** (Módulo 1 parcial) | `permisos_rol`, `excepciones_permiso_miembro` (2 tablas) | Con ~10 usuarios en una sucursal, **RBAC por rol en `miembros_sucursal`** (`admin`, `gerente`, `cajero`, `mesero`, `cocinero`, `repartidor`) con helper `privado.tiene_rol_en_sucursal()` cubre el 100% de las necesidades sin joins de excepciones por cada query. |
| **Inventario industrial con lotes FEFO, subproductos, conteos y listas de compras** (Módulo 3 completo o parcial) | `proveedores`, `categorias_insumos`, `insumos`, `subproductos`, `recetas`, `items_receta`, `compras_insumos`, `items_compra_insumo`, `lotes_insumo`, `movimientos_inventario`, `conteos_fisicos`, `items_conteo_fisico`, `listas_compras`, `items_lista_compras` (14 tablas — *o iniciar en Fase 3 solo con 4 tablas núcleo: `insumos`, `recetas`, `items_receta`, `movimientos_inventario`*) | No existe ninguna pantalla en Angular para capturar compras, lotes, subproductos ni conteos físicos. Hoy `productos`, `producto_variantes` y `modificadores` ni siquiera tienen el campo `costo` poblado (`0` filas con `costo > 0`). Primero debe usarse `costo` directo en producto/variante y control de `disponible`, e introducir recetas básicas recién cuando haya operación de costos en el admin. |
| **Logística avanzada de flotas y tracking GPS en vivo de repartidores** (Módulo 5 completo) | `zonas_entrega`, `rutas_reparto`, `paradas_ruta_reparto`, `ubicaciones_repartidores` (4 tablas) | El restaurante no tiene una app nativa de repartidor emitiendo telemetría GPS cada 5 segundos ni despachador multi-parada; hoy resuelve delivery con las coordenadas GPS del cliente (`latitude`, `longitude`, `accuracy`, `referencias`) y envío de ficha por WhatsApp. |
| **Marketing, Lealtad, Cupones y Reseñas Google** (Módulo 7 parcial) | `direcciones_cliente`, `programas_lealtad`, `recompensas_lealtad`, `movimientos_puntos_lealtad`, `cupones`, `canjes_cupon`, `calificaciones_pedido` (7 tablas) | Sin interfaz de lealtad ni checkout con motor de cupones, estas 7 tablas quedarían en `0` filas. Basta con fortalecer `clientes` hoy. |
| **Cola remota de impresión de escritorio y Push Notifications** (Módulo 8 parcial) | `configuracion_impresion`, `notificaciones_sucursal`, `suscripciones_push` (3 tablas) y mantener `tickets` simple en lugar de `trabajos_impresion` complejo | ADR-008 y ADR-009 ya implementaron impresión directa Web/Bluetooth/RawBT/PDF en el cliente Angular/Capacitor sin servidor de impresión intermedio. |
| **Integraciones de agregadores (UberEats/Rappi/iFood) y Timbrado CFDI 4.0** (Módulo 9 parcial) | `integraciones_externas`, `facturas_electronicas` (2 tablas) *(Sí conservar `registros_auditoria` y `eventos_pedido`)* | No existen webhooks ni Edge Functions de timbrado SAT ni contratos con agregadores conectados al POS. |
