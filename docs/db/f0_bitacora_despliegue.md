# Bitácora de Despliegue — Fase 0 (Saneamiento, Seguridad Base, RPCs Atómicas e Índices)

> **Proyecto Supabase:** `Nordikos_Grill_House` (`dbltmjhhukhjrhyvurlo`, región `us-east-2`, PostgreSQL `17.6.1.063`)  
> **Plan de referencia:** `docs/db/plan_maestro_escalamiento/01_FASE_0_SANEAMIENTO_ERRORES_BD_RENDIMIENTO_Y_SEGURIDAD_BASE.md`  
> **Fecha de inicio:** 2026-12-04 (CST / `America/Mexico_City`)

---

## Respaldo Pre-Fase 0

- **Archivo:** `backups/20261204_pre_fase0_full_data.sql`
- **Comando:** `npx supabase db dump --remote --data-only -f backups/20261204_pre_fase0_full_data.sql`
- **Tamaño verificado:** `1,030,597` bytes (creado `2026-12-04 18:10:54` CST, previo a cualquier cambio de Fase 0).

---

## Paso 0 — `SEC-01` Variante B (Actualización Operativa Remota, sin migración versionada)

- **Hora de ejecución:** `2026-12-05T00:11:03Z` (`2026-12-04 18:11:03` CST).
- **Acción:** Degradar y desactivar (`rol = 'pendiente'`, `activo = false`) las `4` cuentas activas con dominio desechable sin borrar usuarios (`NO DELETE`) ni modificar las `4` cuentas legítimas (`admin`, `activo = true`) ni `vapahik275@exahut.com` (`pendiente`, `activo = false`).
- **Filas actualizadas verificadas (`4`):**
  1. `8332fc40-b74e-4698-a677-e206116bce12` — `dayas36038@isfew.com` (`admin`/`true` → `pendiente`/`false`)
  2. `bd6d98f8-03db-41ad-aebb-83165cd1a9fb` — `pipaki9209@duoley.com` (`admin`/`true` → `pendiente`/`false`)
  3. `811670e6-befa-4856-9450-c9aab18f3308` — `sileper128@isfew.com` (`admin`/`true` → `pendiente`/`false`)
  4. `d62d974a-c527-476d-912c-332aa3c5c982` — `tejiye3412@exahut.com` (`admin`/`true` → `pendiente`/`false`)
- **Verificación post-ejecución en remoto:**
  - `admins_activos`: `4` (`maelu080@gmail.com`, `mbackhoffhernandez@gmail.com`, `teojomulcomuni@gmail.com`, `utti232005@utvco.edu.mx`)
  - `pendientes_inactivos`: `6` (las 4 degradadas + `vapahik275@exahut.com` + `lyzcaro@hotmail.com`)
  - `desechables_activos`: `0`
  - `registros_auditoria`: `4` eventos `UPDATE` registrados automáticamente por `trg_perfiles_auditoria`.
- **SQL de Rollback (Variante B):**
  ```sql
  UPDATE public.perfiles
  SET rol = 'admin',
      activo = true
  WHERE usuario_id IN (
    '811670e6-befa-4856-9450-c9aab18f3308'::uuid, -- sileper128@isfew.com
    '8332fc40-b74e-4698-a677-e206116bce12'::uuid, -- dayas36038@isfew.com
    'bd6d98f8-03db-41ad-aebb-83165cd1a9fb'::uuid, -- pipaki9209@duoley.com
    'd62d974a-c527-476d-912c-332aa3c5c982'::uuid  -- tejiye3412@exahut.com
  );
  ```

---

## Paso 1 — `F0-M1` (`20261205090000_f0_m1_saneamiento_datos_e_identidades.sql`)

- **Rollback:** `supabase/rollbacks/rollback_f0_m1_saneamiento_datos_e_identidades.sql`
- **Limpieza previa en Storage (vía Storage API):**
  - `npx supabase storage rm --experimental --remote ss:///imagenes/productos/.emptyFolderPlaceholder --yes` (bloqueado por SQL `42501` en `supabase db reset`; ejecutado vía Storage API oficial → `deleted: ["productos/.emptyFolderPlaceholder"]`).
- **Cambios ejecutados en `dbltmjhhukhjrhyvurlo`:**
  1. `order_id = 62`: `total` recalculado de `2623` a `3748` (`SUM` real de ítems activos).
  2. `order_id = 702`: `total` recalculado de `280` a `140` (`SUM` real de ítems activos).
  3. `order_id = 111`: insertado `1` renglón histórico de ajuste en `order_items` por `$270.00` (`nota = 'Reconciliación F0-M1'`) para preservar cuadre contable sin desglose previo.
  4. `7` órdenes en estado contradictorio `cancelado + pagado` (`65, 199, 209, 897, 967, 1210, 1259`) normalizadas (`6` a `'reembolsado'`, `#209` con `total = 0` a `'pendiente'`).
  5. `3` órdenes semilla históricas (`1, 2, 3`) completadas con `metodo_pago_id = 4` y `tipo_servicio_id = 1`.
  6. `31` solicitudes `order_requests` en `pending` con antigüedad `> 12h` pasadas a `'expired'`.
  7. Cliente duplicado `id = 30` (`maelu080@gmail.com`) fusionado hacia `id = 1` (reasignando orden `#849` y solicitud `#68`, dejando respaldo en `registros_auditoria`; total `clientes` pasa de `56` a `55`).
- **Resultados del Gate `F0-M1`:**
  - `npx supabase db reset --yes`: **OK** (aplicadas todas las migraciones + `seed.sql`).
  - `npx supabase test db`: **PASS** (`Files=5, Tests=64`, incluye `f0_saneamiento_y_seguridad.test.sql` con 5 aserciones).
  - `npx ng test --no-watch --browsers=ChromeHeadless --progress=false`: **110 / 110 SUCCESS**.
  - `supabase_mcp:get_issues`: `0` errores críticos; `0` descuadres, `0` nulos FK, `0` duplicados email, `0` placeholders en Storage.

---

## Paso 2.1 — `F0-M2` (`20261205091500_f0_m2_ddl_timestamptz_fks_y_checks.sql`)

- **Rollback:** `supabase/rollbacks/rollback_f0_m2_ddl_timestamptz_fks_y_checks.sql`
- **Cambios ejecutados en `dbltmjhhukhjrhyvurlo`:**
  1. Convertidas `16` columnas `timestamp without time zone` → `timestamptz` (UTC) en `categorias`, `productos`, `producto_variantes`, `modificador_categorias`, `modificadores`, `producto_modificadores`, `clientes`, `metodos_pago` y `tickets`.
  2. Añadido `clientes.updated_at timestamptz NOT NULL DEFAULT now()` + trigger `trg_updated_at_clientes`.
  3. Añadida columna generada `orders.fecha_operativa date` (`America/Mexico_City`) + índice único parcial `uq_orders_fecha_operativa_numero` (`WHERE numero_orden IS NOT NULL`).
  4. Añadida columna `order_requests.expira_en timestamptz NOT NULL DEFAULT (now() + interval '2 hours')`.
  5. Normalizadas las `7` FKs huérfanas (`confdeltype = 'a'`): `ON DELETE RESTRICT` (`productos.categoria_id`, `modificadores.categoria_id`, `orders.metodo_pago_id`, `orders.tipo_servicio_id`), `ON DELETE SET NULL` (`orders.cliente_id`, `orders.turno_id`), `ON DELETE CASCADE` (`tickets.order_id`).
  6. Añadidos `9` `CHECK` constraints de dominio (`chk_productos_montos_no_negativos`, `chk_producto_variantes_montos_no_negativos`, `chk_modificadores_montos_y_max`, `chk_modificador_categorias_rango_selecciones`, `chk_orders_total_no_negativo`, `chk_order_items_valores_validos`, `chk_order_item_modificadores_valores_validos`, `chk_order_requests_total_no_negativo`, `chk_order_request_items_valores_validos`).
- **Resultados del Gate `F0-M2`:**
  - `npx supabase db reset --yes`: **OK**.
  - `npx supabase test db`: **PASS** (`Files=5, Tests=70`, incluye `6` nuevas aserciones DDL/CHECK/unique en `f0_saneamiento_y_seguridad.test.sql`).
  - `supabase_mcp:get_issues`: `0` errores críticos; `0` columnas `timestamp without time zone`; `0` FKs con `confdeltype = 'a'`.

---

## Paso 2.2 — `F0-M3` (`20261205093000_f0_m3_seguridad_grants_append_only_y_storage.sql`)

- **Rollback:** `supabase/rollbacks/rollback_f0_m3_seguridad_grants_append_only_y_storage.sql`
- **Nota operativa de despliegue sin corte:** El Bloque 3 (`REVOKE SELECT` sobre columnas `costo`/`sku` para `anon`) queda separado en `F0-M3b` para aplicarse en remoto inmediatamente después de desplegar las listas explícitas de columnas en Vercel (`main`), evitando `42501` en `/menu`.
- **Cambios ejecutados en `dbltmjhhukhjrhyvurlo`:**
  1. Revocados `TRUNCATE, TRIGGER, REFERENCES` de `PUBLIC`, `anon` y `authenticated` en todas las tablas de `public`, más `ALTER DEFAULT PRIVILEGES` endurecido.
  2. Blindaje de `order_daily_counter` (revocados `INSERT, UPDATE, DELETE` directos y políticas de escritura) y `SECURITY DEFINER` con `search_path = ''` + `REVOKE EXECUTE` para clientes en `get_next_order_number()`, `set_numero_orden_diario()`, `confirmar_orden_al_agregar_item()`, `set_updated_at()` y `generate_request_code()`.
  3. Políticas `anon_read_producto_variantes`, `anon_read_producto_fotos` y `anon_read_producto_modificadores` restringidas a productos padre con `visible = true`.
  4. Inmutabilidad real *append-only* mediante trigger `privado.bloquear_mutacion_append_only()` (`BEFORE UPDATE OR DELETE`, `42501`) en `public.registros_auditoria` y `public.eventos_pedido`, y auditoría extendida a `costo`, `modificador_categorias` y `order_items`.
  5. Bucket público `imagenes` configurado con límite de `5 MB` (`5242880` bytes) y `allowed_mime_types` (`image/webp`, `image/jpeg`, `image/png`, `image/avif`).
- **Resultados del Gate `F0-M3`:**
  - `npx supabase db reset --yes`: **OK**.
  - `npx supabase test db`: **PASS** (`Files=5, Tests=76`, incluye `6` nuevas aserciones de privilegios, append-only y Storage en `f0_saneamiento_y_seguridad.test.sql`).
  - `supabase_mcp:get_issues`: `0` errores críticos; `0` privilegios peligrosos `anon/authenticated`; `2` triggers append-only activos.

---

## Paso 2.3 — `F0-M4` (`20261205094500_f0_m4_rpcs_atomicas_modificadores_y_recalculo.sql`)

- **Rollback:** `supabase/rollbacks/rollback_f0_m4_rpcs_atomicas_modificadores_y_recalculo.sql`
- **Cambios ejecutados en `dbltmjhhukhjrhyvurlo`:**
  1. Creado motor central `privado.validar_modificadores_item(p_producto_id, p_modificadores, p_exigir_visibles)` con validación de pertenencia a `producto_modificadores`, disponibilidad/visibilidad, `cantidad_maxima`, obligatoriedad (`obligatorio`), exclusividad `RADIO` y límites `min_selections`/`max_selections`.
  2. Instalado trigger defensivo `trg_recalcular_total_orden_items` (`AFTER UPDATE OF estado, cantidad, total OR DELETE ON public.order_items`) y optimizado `trigger_confirmar_orden` (`WHEN (COALESCE(NEW.estado, 'activo') = 'activo')`).
  3. Refactorizado `public.orders_create_v1` (sobrecarga limpia de 11 argumentos para `nota_general`/`numero_mesa`/`direccion_entrega`/`referencias` + wrapper retrocompatible de 7 argumentos para payloads offline y tests previos): pre-validación completa en memoria antes de `INSERT INTO public.orders` (cero huecos en `order_daily_counter`, `1` evento limpio `'orden_creada'`, `0` falsos `UPDATE` en auditoría, e inserción transaccional del ticket correcto).
  4. Endurecidos `create_public_order_request_v1` (delega modificadores al validador central, lectura única de catálogo y lookup de teléfono por dígitos normalizados) y `accept_order_request` (valida `metodo_pago_id` e inserta ticket).
  5. Creadas RPCs atómicas de edición `agregar_items_orden_v1`, `ajustar_cantidad_item_orden_v1`, `cancelar_item_orden_v1` y función de expiración `privado.expirar_solicitudes_web_vencidas()`.
- **Resultados del Gate `F0-M4`:**
  - `npx supabase db reset --yes`: **OK**.
  - `npx supabase test db`: **PASS** (`Files=5, Tests=83`, incluye `7` nuevas aserciones de modificadores, ausencia de huecos en `order_daily_counter` y RPCs atómicas en `f0_saneamiento_y_seguridad.test.sql`).
  - `supabase_mcp:get_issues`: `0` errores críticos; todas las funciones nuevas con `search_path = ''`.

---

## Paso 2.4 — `F0-M5` (`20261205100000_f0_m5_extensiones_indices_y_rls_initplan.sql`)

- **Rollback:** `supabase/rollbacks/rollback_f0_m5_extensiones_indices_y_rls_initplan.sql`
- **Cambios ejecutados en `dbltmjhhukhjrhyvurlo`:**
  1. Instaladas extensiones `pg_trgm` y `unaccent` en esquema `extensions`, y activada/programada `pg_cron` (`jobid = 1`, `'expirar-solicitudes-web'` cada `*/15 * * * *` → `SELECT privado.expirar_solicitudes_web_vencidas()`, `active = true`).
  2. Creados los `11` índices de alto impacto (`idx_orders_fecha_creacion_desc`, `idx_orders_activos_operacion`, `idx_order_requests_pendientes`, `idx_order_requests_created_at_desc`, `idx_tickets_pendientes_impresion`, `idx_productos_catalogo_orden`, `idx_categorias_catalogo_orden`, `idx_order_items_order_activos`, `idx_clientes_nombre_asc`, `idx_clientes_busqueda_trgm`, `idx_productos_nombre_trgm`), retirando `idx_order_requests_estado_created`.
  3. Envolvimiento `InitPlan` `(SELECT privado.*)` aplicado en `100%` de políticas RLS (`unwrapped_public_policies = 0`, `unwrapped_storage_policies = 0`).
- **Telemetría y Gate `F0-M5`:**
  - `EXPLAIN (ANALYZE, BUFFERS)` de `SELECT id, numero_orden, fecha_creacion, total FROM public.orders ORDER BY fecha_creacion DESC LIMIT 100`: **`Index Scan using idx_orders_fecha_creacion_desc`**, `Actual Total Time: 2.57 ms`, `Execution Time: 3.262 ms` (`35` Shared Hit Blocks + `2` Read Blocks).
  - `npx supabase db reset --yes`: **OK**.
  - `npx supabase test db`: **PASS** (`Files=5, Tests=86`).
  - `supabase_mcp:get_issues`: `0` errores críticos, `11` índices válidos.

---

## Paso 3 — Frontend Angular, Tipos TS, `config.jsonc` y Cierre Local `F0-M3b`

- **Migración de cierre diferido (validada en local, pendiente en remoto post-deploy Vercel):**
  - `supabase/migrations/20261205101500_f0_m3b_restringir_costo_sku_anon.sql`
  - Rollback: `supabase/rollbacks/rollback_f0_m3b_restringir_costo_sku_anon.sql`
  - **Motivo operativo:** Producción Vercel (`nordikos-grill-house-frontend`, commit `84bf3b8` en `main`) ejecutaba `.select('*, ...')` como `anon`. Empujar `REVOKE SELECT ON public.productos FROM anon` antes de desplegar `PUBLIC_PRODUCT_COLS` habría provocado `42501 permission denied` en `/menu`.
  - **Orden de despliegue final:**
    1. Mergear `feat/f0-saneamiento-y-seguridad` → `main` y esperar estado `READY` en Vercel.
    2. Ejecutar `npx supabase db push --remote --yes` para aplicar `20261205101500_f0_m3b_restringir_costo_sku_anon.sql` sin downtime.
- **Cambios en Angular + configuración:**
  - `src/app/core/models/database.types.ts`: regenerado con nuevas tablas/columnas (`fecha_operativa`, `expira_en`, `clientes.updated_at`) y RPCs (`orders_create_v1` 7/11 args, `agregar_items_orden_v1`, `ajustar_cantidad_item_orden_v1`, `cancelar_item_orden_v1`).
  - `src/app/core/api/products.api.ts`, `products.service.ts` y `modifiers.service.ts`: exportadas listas explícitas públicas sin `costo`/`sku` (`PUBLIC_PRODUCT_COLS`, `PUBLIC_VARIANT_COLS`, `PUBLIC_MODIFIER_COLS`) para `anon` y `getAllAdmin()` para staff autenticado; `hasHistoricalVariantUsage()` consulta ahora `order_items` y `order_request_items` en paralelo.
  - `src/app/core/api/orders.api.ts`, `orders.service.ts`, `orders.repository.ts`, `order.model.ts`, `order-error.utils.ts`: eliminados `insertTicket` (con bug invertido) y `updateOrderNote` post-creación; edición de órdenes migrada 100% a `rpcAddItemsToOrderV1`, `rpcAdjustOrderItemQuantityV1` y `rpcCancelOrderItemV1`; `getOrdersQuery` ampliado a `limit = 200` por defecto.
  - `src/app/pages/orders/new-order/cart/cart.ts` y `cart.html`: controles condicionales de `numero_mesa` (En mesa) y `direccion_entrega` / `referencias` (Delivery).
  - `src/app/shared/components/navbar/navbar.ts`: `loadRequests('pending')`.
  - `src/app/pages/orders/orders-by-service/orders-by-service.ts` y `src/app/auth/features/log-in/log-in.ts`: protección SSR (`isPlatformBrowser` / guard `window` & `localStorage`).
  - `src/app/pages/sales-dashboard/sales-dashboard.ts`, `sales-dashboard.html`, `sales-kpis.ts`: rango inicial `'today'`, fechas calculadas explícitamente en `America/Mexico_City`, ingresos cobrados reales filtrando `estado_pago === 'pagado'`, y métrica separada de propinas y cuentas por cobrar (`estado_pago === 'pendiente'`).
  - `supabase/config.jsonc`: `site_url = http://localhost:4200`, `additional_redirect_urls` (`http://localhost:4200/**`, `https://nordikos.vercel.app/**`), `minimum_password_length = 8`, `otp_expiry = 600`.
- **Resultados Gate Final Completo:**
  - `npx supabase db reset --yes`: **OK** (todas las migraciones F1..F2 + `F0-M1`..`F0-M5` + `F0-M3b` + `seed.sql`).
  - `npx supabase test db`: **PASS** (`Files=5, Tests=88`, `29` aserciones en `f0_saneamiento_y_seguridad.test.sql` incluyendo `42501` en `SELECT costo` para `anon`).
  - `npx ng test --no-watch --browsers=ChromeHeadless --progress=false`: **113 / 113 SUCCESS**.
  - Auditoría final en vivo (`dbltmjhhukhjrhyvurlo`): `0` descuadres en órdenes, `0` órdenes `cancelado+pagado`, `0` nulos FK servicio/pago, `0` cuentas desechables activas, `0` duplicados email, `0` `timestamp without time zone`, `0` FKs sin `ON DELETE`, `0` RLS sin `InitPlan`, `pg_cron` activo (`expirar-solicitudes-web`), `auth_leaked_password_protection` pendiente de habilitar en Auth Dashboard.

---

## Paso 4 — Cierre de Auditoría Fase 0 (`F0-M6`, Angular SPA reactivo y Notas Operativas)

- **Migración de cierre `F0-M6` (`20261205101000_f0_m6_cierre_validaciones_rpcs_y_concurrencia.sql`):**
  - **Rollback:** `supabase/rollbacks/rollback_f0_m6_cierre_validaciones_rpcs_y_concurrencia.sql` (revierte in-place las 3 funciones exactamente a su versión de `F0-M4`).
  - **Cambios incluidos:**
    1. `public.ajustar_cantidad_item_orden_v1`: rechaza órdenes con `estado_pedido = 'cancelado'` (`ORDER_CANCELLED`), rechaza líneas ya canceladas con `estado = 'cancelado'` (`ITEM_ALREADY_CANCELLED`) y reinicia `app.item_reason` en cada llamada usando `COALESCE(..., '')`.
    2. `public.orders_create_v1` (11 args): adquiere `pg_advisory_xact_lock(hashtext('orders_req:' || p_client_request_id))` antes del `SELECT` de idempotencia cuando `p_client_request_id` no es vacío, eliminando colisiones `23505` en peticiones concurrentes idénticas.
    3. `privado.validar_modificadores_item`: acumula cantidades por `modificador_id` antes de validar contra `cantidad_maxima` (`MODIFIER_MAX_EXCEEDED`) y consolida duplicados válidos en una sola línea.
  - **Tests pgTAP añadidos:** `6` aserciones nuevas (`F0-M6.30`..`F0-M6.35`, total `35` aserciones en `f0_saneamiento_y_seguridad.test.sql`).
- **Correcciones Angular:**
  - `src/app/core/services/products.service.ts` y `src/app/core/services/modifiers/modifiers.service.ts`: `resource({ params, loader })` enlazados reactivamente al estado autenticado de `AuthService` para recargar automáticamente el catálogo admin (`costo`, `sku`, ocultos) tras login SPA sin depender de recarga manual. Adicionalmente, `src/app/pages/manageProducts/products/products.ts` implementa `OnInit` con `this.productsService.reload()`.
  - `src/app/pages/orders/new-order/cart/cart.ts` y `src/app/core/utils/order-error.utils.ts`: `updateExistingOrder` muestra el mensaje traducido real lanzado por `OrdersService.addItemsToOrder` en toast y banner `[role="alert"]`, y se agrega el código `ITEM_ALREADY_CANCELLED`.
- **Limitaciones conocidas de Rollbacks (registro de auditoría):**
  - **`rollback_f0_m1_saneamiento_datos_e_identidades.sql`:** Elimina la línea sintética histórica en la orden `#111`; si se ejecuta mientras `F0-M4` esté activo, `trg_recalcular_total_orden_items` sobrescribirá `orders.id = 111` `total` a `0.00` en lugar de mantener `270.00`. Además, restaurar `cliente_id = 30` deja intacto el asiento de `registros_auditoria` (`id = 14`) por la inmutabilidad *append-only* de `F0-M3`. Debe ejecutarse en orden inverso (`M5 -> M4 -> ... -> M1`) o reajustando manualmente `#111` tras deshabilitar el trigger.
  - **`rollback_f0_m4_rpcs_atomicas_modificadores_y_recalculo.sql`:** Hace `DROP FUNCTION` de `orders_create_v1` (7 y 11 args) y las RPCs atómicas sin re-aplicar inline las definiciones de `F2-M3`; ejecutarlo en aislamiento sin re-aplicar `20261203112000_f2_m3_politicas_rbac_y_rpcs_staff.sql` ni revertir Angular `f7f3b02` deja inoperante `/orders/new`.
- **Deuda de Seguridad diferida explícitamente a Fase 1 (`SEC-02`):**
  - **Estado:** Las políticas `rbac_update_staff_orders`, `rbac_insert_staff_orders`, `rbac_update_staff_order_items` y `rbac_insert_staff_order_items` siguen permitiendo escritura directa vía PostgREST a cualquier rol en `es_staff_activo()`.
  - **Ubicación:** Queda como **primera tarea obligatoria de la Fase 1** (`SEC-02`: restringir mutaciones directas de columnas financieras/estado en `orders` y `order_items` por rol y migrar `updateOrderStatus` / `updatePaymentStatus` a RPCs).
  - **REGLA OPERATIVA OBLIGATORIA:** **NO crear cuentas con rol `mesero` ni `cocinero` hasta cerrar `SEC-02` en Fase 1.**
- **Tickets duplicados/invertidos detectados en la ventana (`orders #1300..#1317`, `2026-12-05T01:02Z`–`05:26Z`):**
  - `18` órdenes afectadas (`36` tickets `1247..1282`, todos `impreso = false`). Pendiente de aprobación del dueño antes de ejecutar limpieza (`DELETE` de los `18` invertidos previo respaldo).
- **Gate Final Completo y Despliegue `F0-M6` en remoto:**
  - `npx supabase db reset --yes`: **OK** (`20260127`..`F0-M5` + `F0-M6` + `F0-M3b` + `seed.sql`).
  - `npx supabase test db`: **PASS** (`Files=5, Tests=94`, `35` aserciones en `f0_saneamiento_y_seguridad.test.sql`).
  - `npx ng test --no-watch --browsers=ChromeHeadless --progress=false`: **PASS** (`115 / 115 SUCCESS`).
  - **Despliegue selectivo remoto:** `npx supabase db push --remote --yes` aplicó `20261205101000_f0_m6_cierre_validaciones_rpcs_y_concurrencia.sql` sobre `dbltmjhhukhjrhyvurlo` reteniendo `20261205101500_f0_m3b_restringir_costo_sku_anon.sql` en local hasta confirmar `READY` de Vercel en `main`.
  - `supabase_mcp:get_issues`: `0` issues críticos; solo advertencias esperadas `0028`/`0029` (`SECURITY DEFINER` RPCs públicas/staff) y `auth_leaked_password_protection` pendiente en Auth Dashboard.

---

### Paso 5 — Cierre de Fase 0 en producción: merge PR #3, limpieza de tickets, `F0-M3b` y fix de `CategoriesApi` (`2026-12-05`)

- **Merge y deploy inicial de PR #3 (`feat/f0-saneamiento-y-seguridad` -> `main`)**:
  - Commit de merge: `c63c6a4421dec9a02539add8f58d4f28c21f0d0a`.
  - Deployment de Producción en Vercel: `dpl_7i1FdMNyad83dzpJrzXvgZHsdPos` (`READY`) en `https://nordikos-grill-house-frontend.vercel.app`.
- **Respaldo previo y limpieza de tickets duplicados (`#1300..#1317`)**:
  - Respaldo fresco generado: `backups/20261205_post_vercel_pre_cleanup.sql` (`1,096,528` bytes, `npx supabase db dump --remote --data-only`).
  - Pre-verificación en BD remota: `max_order_id = 1317`, `max_ticket_id = 1282`, `0` órdenes posteriores a `#1317`, `18` tickets duplicados/invertidos en `#1300..#1317`.
  - `DELETE` ejecutado sobre los `18` tickets invertidos (`1248, 1250, 1252, 1254, 1256, 1258, 1260, 1261, 1264, 1266, 1268, 1270, 1272, 1274, 1276, 1277, 1280, 1282`). Post-verificación: `18` tickets en `#1300..#1317`, `0` invertidos y `0` órdenes duplicadas globales.
- **Despliegue de `F0-M3b` y verificación de privilegios**:
  - Migración `20261205101500_f0_m3b_restringir_costo_sku_anon.sql` aplicada en remoto (`local === remote` en las 23 migraciones).
  - Privilegios verificados para `anon`: sin `SELECT` a nivel de tabla ni sobre `costo`/`sku` en `productos`, `producto_variantes` y `modificadores`; lectura permitida en columnas públicas.
- **Hotfix detectado en verificación en vivo de `/menu` como `anon`**:
  - Tras aplicar `F0-M3b`, `GET /rest/v1/categorias?select=*,productos(count)` devolvió HTTP `401` (`42501 permission denied for table productos`) porque PostgREST exige `SELECT` de tabla para resolver `productos(count)`.
  - Corrección aplicada en [`src/app/core/api/categories.api.ts`](../src/app/core/api/categories.api.ts) (`getAll()` sin embed para `anon` y `getAllAdmin()` con `productos(count)` para personal autenticado), [`src/app/core/services/categories.service.ts`](../src/app/core/services/categories.service.ts) (selección reactiva según sesión vía `AuthService`) y [`src/app/core/services/categories.service.spec.ts`](../src/app/core/services/categories.service.spec.ts) (`4` pruebas unitarias nuevas).
- **Verificación de cierre**:
  - `npx ng test --no-watch --browsers=ChromeHeadless --progress=false`: `119 SUCCESS` (`0 FAILED`).
  - `supabase_mcp:get_issues`: `0` issues críticos (solo advertencias esperadas `0028`/`0029` y `auth_leaked_password_protection`).
  - Verificación en vivo pendiente de reconfirmar sobre `https://nordikos-grill-house-frontend.vercel.app/menu` tras despliegue del commit de cierre en `main`.
- **Estado de cierre**: **Fase 0 completada. Detenido antes de Fase 1.** Recordatorio operativo vigente: `SEC-02` (RLS granular de `orders`/`order_items` por rol) queda como primera tarea de Fase 1; no crear cuentas `mesero` ni `cocinero` en remoto hasta cerrarlo.
