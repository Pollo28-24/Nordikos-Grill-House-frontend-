# Bitácora de Despliegue a Producción — Fase 1, Tramo 1.A (`M1..M4`)

- **Proyecto:** `Nordikos_Grill_House` (`dbltmjhhukhjrhyvurlo`, PostgreSQL `17.6.1.063`, `us-east-2`)
- **Fecha y hora de ejecución:** `2026-11-25` `01:02`–`01:06` (`America/Mexico_City`, UTC-6) / `07:04`–`07:05` UTC
- **Ventana operativa:** Fuera de horario de servicio (`public.turnos` con franjas `Mañana` `08:00:00–14:00:00`, `Tarde` `14:00:00–20:00:00` y `Noche` `20:00:00–23:59:00`; sin turno abierto)
- **Alcance ejecutado:** Paso 5.2 — `M1`, `M1b`, `M2`, `M3` y `M4` (Tramo 1.A). Quedan pendientes por aprobación separada el despliegue del frontend (`release/f1-frontend`) y Tramo 1.C (`M5`).
- **Privacidad:** Registro sin datos personales (cero PII).

---

## 1. Verificación de Destino y Backup Pre-Push

- **`supabase/.temp/project-ref`:** `dbltmjhhukhjrhyvurlo`
- **Archivo de respaldo completo verificado:** `backups/20261125_HHMM_prod_full_data.sql`
  - **Tamaño:** `964,546` bytes (`8,643` líneas)
  - **Coincidencias de `"nordikos-synthetic"`:** `0`
  - **Conteos verificados en el respaldo (`check_dump_stats.mjs`):**
    - `orders`: `1,198` (`>= 1,198`)
    - `order_items`: `3,934`
    - `order_item_modificadores`: `93`
    - `clientes`: `51`
    - `order_requests`: `87`
    - `order_request_items`: `229`
    - `order_request_item_modificadores`: `32`
    - `tickets`: `1,165`
    - Catálogos y otros: `productos = 72`, `producto_variantes = 21`, `producto_fotos = 50`, `producto_modificadores = 143`, `modificadores = 12`, `modificador_categorias = 2`, `categorias = 7`, `metodos_pago = 3`, `tipos_servicio = 3`, `turnos = 3`, `order_daily_counter = 131`.

---

## 2. Precondiciones Verificadas en Producción (Solo Lectura, Pre-Push)

| Precondición consultada en `dbltmjhhukhjrhyvurlo` | Resultado observado | Esperado |
| --- | :---: | :---: |
| Huérfanos en `order_items.producto_id` | `43` | `43` (guarda `M1`) |
| Huérfanos en `order_items.variante_id` | `0` | `0` |
| Huérfanos en `order_item_modificadores.modificador_id` | `0` | `0` |
| `orders` con `motivo_cancelacion` inconsistente (`estado_pedido <> 'cancelado'`) | `29` | `29` (guarda `M1b`) |
| Filas en `public.operation_queue` | `0` | `0` |
| `orders` / `order_items` / `order_item_modificadores` | `1,198` / `3,934` / `93` | Coincidente con respaldo fresco |
| `clientes` / `order_requests` | `51` / `87` | Coincidente con respaldo fresco |

---

## 3. Salida de `db push --remote --skip-vault` (`M1..M4`)

*(Previamente se había completado en Paso 5.1 el `migration repair --remote --status applied` para las 6 migraciones de línea base `20260127000000`..`20261006000000`).*

```text
Target: project Nordikos_Grill_House (dbltmjhhukhjrhyvurlo) · production
Initialising login role...
Confirmed by --yes: Apply 5 migrations on project Nordikos_Grill_House (dbltmjhhukhjrhyvurlo) · production
Applying migration 20261125003511_f1_m1_integridad_y_rendimiento.sql...
Applying migration 20261125003656_f1_m1b_normalizar_motivo_cancelacion.sql...
Applying migration 20261125003807_f1_m2_funciones_y_rpcs_pos.sql...
Applying migration 20261125055504_f1_m3_rpc_public_order_request.sql...
Applying migration 20261125060253_f1_m4_realtime_modificadores_anon_y_storage.sql...
{"upToDate":false,"dryRun":false,"migrations":["20261125003511_f1_m1_integridad_y_rendimiento.sql","20261125003656_f1_m1b_normalizar_motivo_cancelacion.sql","20261125003807_f1_m2_funciones_y_rpcs_pos.sql","20261125055504_f1_m3_rpc_public_order_request.sql","20261125060253_f1_m4_realtime_modificadores_anon_y_storage.sql"],"seeds":[],"roles":[],"message":"Finished supabase db push.","target":{"kind":"linked","project_ref":"dbltmjhhukhjrhyvurlo","project_name":"Nordikos_Grill_House","environment":"production"}}
```

---

## 4. Comparativa de Advisors Oficiales (`get_advisors` vía MCP)

Comparación entre la línea base de Fase 0 (`2026-11-24T15:45:16Z–15:45:19Z` en [00_estado_actual.md](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/docs/db/00_estado_actual.md#L619-L710)) y la lectura oficial post-push (`2026-11-25T07:04:48Z–07:04:50Z`):

| Código / Regla | Tipo | Nivel | Fase 0 (Base) | Post-Push (`M1..M4`) | Observaciones |
| --- | --- | :---: | :---: | :---: | --- |
| `0011_function_search_path_mutable` | Security | WARN | `8` | `0` | Resuelto en `M2` (`SET search_path = ''` en todas las funciones `public`). |
| `0028_anon_security_definer_function_executable` | Security | WARN | `2` | `1` | `0` en funciones POS (`accept_order_request`, `orders_create_v1` revocadas a `anon` en `M2`). Queda `1` intencional en `create_public_order_request_v1` (`M3`) con deuda anti-spam registrada para Fase 2. |
| `0029_authenticated_security_definer_function_executable` | Security | WARN | `2` | `3` | `accept_order_request`, `orders_create_v1` y `create_public_order_request_v1` ejecutables por `authenticated`. |
| `auth_leaked_password_protection` | Security | WARN | `1` | `1` | Configuración en Supabase Auth (HaveIBeenPwned). |
| `0008_rls_enabled_no_policy` | Security | INFO | `2` | `1` | Eliminada `operation_queue` (`M1`); resta `order_daily_counter` para Tramo 1.C (`M5`). |
| `0001_unindexed_foreign_keys` | Performance | INFO | `18` | `0` | Resuelto en `M1` (las `24` FKs en `public` tienen índice de cobertura). |
| `0004_no_primary_key` | Performance | INFO | `1` | `0` | Resuelto en `M1` (`19/19` tablas de `public` con PK). |
| `0006_multiple_permissive_policies` | Performance | WARN | `20` | `20` | `0` alertas nuevas agregadas por las 3 políticas `TO anon` de `M4`. Las 20 previas se consolidan en Tramo 1.C (`M5`). |
| `0005_unused_index` | Performance | INFO | `1` | `22` | `idx_order_requests_estado_created` + los 21 índices de FK recién creados en `M1` (`0` escaneos al momento del despliegue). |

---

## 5. Smoke Test de Solo Lectura (Post-Push)

| Verificación en producción (`dbltmjhhukhjrhyvurlo`) | Valor observado | Estado |
| --- | --- | :---: |
| Tablas en `public` y cobertura PK | `public_tables_count = 19`, `tables_with_pk_count = 19`, `tables_without_pk_count = 0` | Pasa |
| Eliminación de `operation_queue` y FKs totales | `operation_queue_exists = 0`, `public_fk_count = 24` | Pasa |
| Cero huérfanos en las FKs nuevas | `orphan_order_items_producto_count = 0`, `orphan_order_items_variante_count = 0`, `orphan_oim_modificador_count = 0` | Pasa |
| Preservación de los 43 ítems saneados con snapshot | `null_producto_id_items_count = 43`, `null_producto_id_items_with_snapshot_count = 43` | Pasa |
| Normalización de `motivo_cancelacion` (`M1b`) | `inconsistent_motivo_cancelacion_count = 0`, `genuine_cancelados_with_motivo_count = 16` | Pasa |
| Realtime (`M4`), Storage (`M4`) y lectura `anon` de modificadores | `realtime_tables = "order_requests, orders"`, `storage_update_policy_count = 1`, `m4_anon_modifier_policies_count = 3` | Pasa |
| Permisos `anon` en funciones POS (`M2`) | `anon_can_exec_accept_order_request = false`, `anon_can_exec_orders_create_v1 = false`, `anon_can_exec_get_next_order_number = false`, `orders_create_v1_overloads_count = 1` | Pasa |
| Existencia y permiso `anon` de `create_public_order_request_v1` (`M3`) | `has_create_public_order_request_v1 = 1`, `anon_can_exec_create_public_order_request_v1 = true` | Pasa |
| Integridad de conteos frente a precondiciones | `orders = 1,198`, `order_items = 3,934`, `order_item_modificadores = 93`, `clientes = 51`, `order_requests = 87` | Pasa |

---

## 6. Estado Final de las 11 Migraciones en Producción (`list_migrations`)

| Orden | Versión | Nombre | Rol en Fase 1 | Estado |
| :---: | --- | --- | --- | :---: |
| 1 | `20260127000000` | `baseline_schema` | Línea base (Paso 5.1) | Aplicada |
| 2 | `20261001000001` | `order_pipeline_omnichannel` | Línea base (Paso 5.1) | Aplicada |
| 3 | `20261001000002` | `add_referencias_and_public_payment_methods` | Línea base (Paso 5.1) | Aplicada |
| 4 | `20261005000001` | `add_disponible_to_modificadores` | Línea base (Paso 5.1) | Aplicada |
| 5 | `20261005000002` | `add_rules_to_modificador_categorias` | Línea base (Paso 5.1) | Aplicada |
| 6 | `20261006000000` | `reconcile_production_baseline_drift` | Línea base (Paso 5.1) | Aplicada |
| 7 | `20261125003511` | `f1_m1_integridad_y_rendimiento` | Tramo 1.A — `M1` | Aplicada |
| 8 | `20261125003656` | `f1_m1b_normalizar_motivo_cancelacion` | Tramo 1.A — `M1b` | Aplicada |
| 9 | `20261125003807` | `f1_m2_funciones_y_rpcs_pos` | Tramo 1.A — `M2` | Aplicada |
| 10 | `20261125055504` | `f1_m3_rpc_public_order_request` | Tramo 1.A — `M3` | Aplicada |
| 11 | `20261125060253` | `f1_m4_realtime_modificadores_anon_y_storage` | Tramo 1.A — `M4` | Aplicada |


---

## 7. Snapshot `T0` de `pg_stat_statements` (Línea Base Pre-Frontend / Gate `M5`)

- **Fecha y hora de captura (`T0`):** `2026-11-25 08:45:49.499279` (`America/Mexico_City`, UTC-6) / `2026-11-25 14:45:49.499279 UTC`
- **Conteos agregados en tablas afectadas (`T0`, sin PII):**
  - `public.order_requests`: `87`
  - `public.order_request_items`: `229`
  - `public.order_request_item_modificadores`: `32`
  - `public.clientes`: `51`

### 7.1 Resumen por Origen en `pg_stat_statements` (`T0`)

| Categoría PostgREST (`WITH pgrst_source`) | Llamadas `anon` | Llamadas `authenticated` | Total `T0` |
| --- | :---: | :---: | :---: |
| `RPC_create_public_order_request_v1` | `0` | `0` | **`0`** |
| `DIRECT_INSERT_order_requests` | `68` | `19` | **`87`** |
| `DIRECT_INSERT_order_request_items` | `68` | `18` | **`86`** |
| `DIRECT_INSERT_order_request_item_modificadores` | `0` | `5` | **`5`** |
| `DIRECT_INSERT_clientes` | `49` | `2` | **`51`** |
| `DIRECT_UPDATE_clientes` *(consulta complementaria `anon`)* | `3` | `—` | **`3`** |

*(Nota: Las llamadas históricas registradas con `db_role = authenticated` corresponden a sesiones en el mismo navegador con sesión POS iniciada al usar `/menu` antes del cambio al RPC).*

### 7.2 Detalle por `queryid` y Rol en `T0`

| Categoría | `queryid` | Rol DB | `total_calls` | `total_rows` |
| --- | --- | --- | :---: | :---: |
| `DIRECT_INSERT_order_requests` | `-7996463414351277437` | `anon` | `40` | `40` |
| `DIRECT_INSERT_order_requests` | `-7996463414351277437` | `authenticated` | `15` | `15` |
| `DIRECT_INSERT_order_requests` | `8499346665752975215` | `anon` | `15` | `15` |
| `DIRECT_INSERT_order_requests` | `-6558685618070453996` | `anon` | `12` | `12` |
| `DIRECT_INSERT_order_requests` | `-6558685618070453996` | `authenticated` | `3` | `3` |
| `DIRECT_INSERT_order_requests` | `806874606402369439` | `anon` | `1` | `1` |
| `DIRECT_INSERT_order_requests` | `-2518731952512641119` | `authenticated` | `1` | `1` |
| `DIRECT_INSERT_order_request_items` | `-9203594395007219570` | `anon` | `67` | `67` |
| `DIRECT_INSERT_order_request_items` | `-9203594395007219570` | `authenticated` | `18` | `18` |
| `DIRECT_INSERT_order_request_items` | `-704602061682931132` | `anon` | `1` | `1` |
| `DIRECT_INSERT_order_request_item_modificadores` | `6299093558847693368` | `authenticated` | `5` | `5` |
| `DIRECT_INSERT_clientes` | `4376680461484868091` | `anon` | `25` | `25` |
| `DIRECT_INSERT_clientes` | `-2688719225155895262` | `anon` | `15` | `15` |
| `DIRECT_INSERT_clientes` | `-2688719225155895262` | `authenticated` | `1` | `1` |
| `DIRECT_INSERT_clientes` | `-3754017473109917498` | `anon` | `5` | `5` |
| `DIRECT_INSERT_clientes` | `-3754017473109917498` | `authenticated` | `1` | `1` |
| `DIRECT_INSERT_clientes` | `-817732142758929690` | `anon` | `4` | `4` |
| `DIRECT_UPDATE_clientes` | `7665759755339600560` | `anon` | `2` | `2` |
| `DIRECT_UPDATE_clientes` | `-4583406461768632476` | `anon` | `1` | `1` |
| `RPC_create_public_order_request_v1` | `—` | `anon` / `authenticated` | `0` | `0` |


---

## 8. Prueba en Preview, Merge de PR #1 y Snapshot `T0_prod` (Post-Deploy `main`)

### 8.1 Evidencia de Prueba en Vivo sobre Vercel Preview (sin PII)

- **Fecha de ejecución:** `2026-11-25` (`~11:41–11:42` `America/Mexico_City`, UTC-6) sobre el despliegue Preview de `release/f1-frontend` (`51d1175`).
- **Registros marcados generados en producción (`dbltmjhhukhjrhyvurlo`):**
  - Solicitud pública: `request_id = 97` (`REQ-20261125-001`), `cliente_id = 52`, `estado = 'accepted'`, `total = 215` (creada a las `2026-11-25T11:41:17.438779` MX).
  - Líneas de solicitud (`order_request_items`): `id = 231` (`producto_id = 44`, `Ham. Extra Tocino`, `$90`) e `id = 232` (`producto_id = 39`, `Con Piña Asada`, `$125`).
  - Modificadores de solicitud (`order_request_item_modificadores`, sobre `request_item_id = 232`): `id = 34` (`modificador_id = 3`, `Carne extra`, `$20`) e `id = 35` (`modificador_id = 7`, `Tocino`, `$15`).
  - Comanda convertida vía POS (`accept_order_request`) y cancelada: `order_id = 1214` (`numero_orden = 1`), `estado_pedido = 'cancelado'`, `estado_pago = 'pendiente'`, `total = 215`, `order_items` (`id = 3938, 3939`), `order_item_modificadores` (`id = 95, 96`), `tickets` asociados: `0`.
- **Confirmación de ruta RPC en `pg_stat_statements`:**
  - `RPC_create_public_order_request_v1` (`queryid = 3368432741707992540`, `db_role = authenticated`): pasó de **`0`** (`T0`) a **`1`** llamada.
  - Inserts directos REST (`DIRECT_INSERT_order_requests = 87`, `DIRECT_INSERT_order_request_items = 86`, `DIRECT_INSERT_order_request_item_modificadores = 5`, `DIRECT_INSERT_clientes = 51`): **`Δ = 0`** tras la prueba.

### 8.2 Pull Request #1 y Despliegue a Producción (`main`)

- **Pull Request:** [`#1`](https://github.com/Pollo28-24/Nordikos-Grill-House-frontend-/pull/1) (`release/f1-frontend` `51d1175` → `main`), estado `MERGED`.
- **Checks de PR previos al merge:** `Vercel` (`pass`), `Vercel Preview Comments` (`pass`).
- **Fecha/hora de merge en GitHub:** `2026-11-25T17:50:15Z` (`2026-11-25 11:50:15 America/Mexico_City`, UTC-6).
- **Commit de merge en `origin/main`:** `4b0ce1744dfe501b4f482b8a797a68f53d1d524b` (`4b0ce17`), preservando los 10 commits atómicos de `release/f1-frontend` (`b4e1262..51d1175`).
- **Despliegue de producción en Vercel (`main`):** `success` (`Deployment has completed`) a las `2026-11-25T17:51:05Z` (`2026-11-25 11:51:05 America/Mexico_City`) — [deployment `9w8TrXdfpmrsPYmGNZenVjuJkZX1`](https://vercel.com/maelu080-2709s-projects/nordikos-grill-house-frontend/9w8TrXdfpmrsPYmGNZenVjuJkZX1).

### 8.3 Snapshot `T0_prod` y Gate Obligatorio Previo a `M5`

- **Captura `T0_prod` (post-deploy `main`):** `2026-11-25 11:52:23.433737` (`America/Mexico_City`, UTC-6) / `2026-11-25 17:52:23.433737 UTC`.
- **Conteos agregados en `T0_prod` (sin PII):**
  - `public.order_requests`: `88` *(incluye `request_id = 97`)*
  - `public.order_request_items`: `231` *(incluye `id = 231, 232`)*
  - `public.order_request_item_modificadores`: `34` *(incluye `id = 34, 35`)*
  - `public.clientes`: `52` *(incluye `cliente_id = 52`)*
  - `public.orders`: `1199` *(incluye `order_id = 1214` cancelada)*
  - `public.order_items`: `3936` *(incluye `id = 3938, 3939`)*

| Categoría PostgREST (`WITH pgrst_source`) | `anon` | `authenticated` | Total `T0_prod` |
| --- | :---: | :---: | :---: |
| `RPC_create_public_order_request_v1` | `0` | `1` | **`1`** |
| `DIRECT_INSERT_order_requests` | `68` | `19` | **`87`** |
| `DIRECT_INSERT_order_request_items` | `68` | `18` | **`86`** |
| `DIRECT_INSERT_order_request_item_modificadores` | `0` | `5` | **`5`** |
| `DIRECT_INSERT_clientes` | `49` | `2` | **`51`** |
| `DIRECT_UPDATE_clientes` | `3` | `8` | **`11`** |

- **Condiciones pendientes antes de autorizar `M5` (Tramo 1.C — aún NO aplicada):**
  1. **Capacitor Android:** actualizar `main` local (`git checkout main && git pull`), ejecutar `npm run build && npx cap sync android`, generar e instalar la nueva APK en los dispositivos/tablets de caja.
  2. **Ventana mínima de observación (24–48 h):** contar desde `2026-11-25 11:51 MX` (mínimo `2026-11-26 11:51 MX` / recomendado `2026-11-27 11:51 MX`) y verificar un nuevo snapshot `T1` contra `T0_prod` con **`Δ = 0`** en los `DIRECT_INSERT_*` (`anon` y `authenticated`).
  3. **Aprobación explícita del propietario:** autorizar (si se desea) la limpieza controlada de los registros de prueba (`request_id = 97`, `order_id = 1214`, `cliente_id = 52`) y aprobar el push de `M5` en ventana de mantenimiento.


---

## 9. Snapshot `T1` (7 Días Post-Deploy `main`), Advisors Vigentes y Recompilación APK

### 9.1 Comparativa `T1` vs `T0_prod` (Gate Técnico `M5`: **APROBADO**)

- **Captura `T1`:** `2026-12-02 22:18:48.183999` (`America/Mexico_City`, UTC-6) / `2026-12-03 04:18:48.183999 UTC` (**~7 días y 10 horas** tras el deploy de `main` en Vercel).
- **Orden de prueba marcada (`order_id = 1214` / `request_id = 97`):** confirmada como `estado_pedido = 'cancelado'` (`motivo_cancelacion = 'Sin motivo especificado'`, `tickets = 0`); el propietario decidió mantenerla cancelada sin borrado físico.
- **Turnos abiertos al momento del chequeo:** `0` (`public.turnos WHERE hora_fin IS NULL`).
- **Conteos agregados en `T1` (sin PII):**
  - `public.order_requests`: `92` (`+4` desde `T0_prod`; último pedido recibido `2026-12-01 19:58:13` MX)
  - `public.order_request_items`: `241` (`+10` desde `T0_prod`)
  - `public.order_request_item_modificadores`: `52` (`+18` desde `T0_prod`)
  - `public.clientes`: `55` (`+3` desde `T0_prod`)
  - `public.orders`: `1273` (`+74` órdenes posteriores a `1214`)
  - `public.order_items`: `4163` (`+227` desde `T0_prod`)

| Categoría PostgREST (`WITH pgrst_source`) | `anon` (`T1`) | `authenticated` (`T1`) | Total `T1` | Delta `Δ = T1 - T0_prod` | Resultado |
| --- | :---: | :---: | :---: | :---: | --- |
| `RPC_create_public_order_request_v1` | `4` *(antes `0`)* | `1` *(antes `1`)* | **`5`** | **`+4`** | **100% de pedidos nuevos (`4/4`) por RPC** |
| `DIRECT_INSERT_order_requests` | `68` | `19` | **`87`** | **`0`** | Cero inserts directos |
| `DIRECT_INSERT_order_request_items` | `68` | `18` | **`86`** | **`0`** | Cero inserts directos |
| `DIRECT_INSERT_order_request_item_modificadores` | `0` | `5` | **`5`** | **`0`** | Cero inserts directos |
| `DIRECT_INSERT_clientes` | `49` | `2` | **`51`** | **`0`** | Cero inserts directos |
| `DIRECT_UPDATE_clientes` | `3` | `8` | **`11`** | **`0`** | Cero updates directos |

- **Verificación complementaria en `edge_logs` (últimas 24 h):** `direct_rest_writes_24h = 0` (`POST/PATCH/PUT/DELETE` a `/rest/v1/order_requests*` o `/rest/v1/clientes`).

### 9.2 Advisors Oficiales Vigentes en Producción (Previo a `M5`)

- **Security (`get_advisors`):**
  - `0011_function_search_path_mutable`: `0`
  - `0008_rls_enabled_no_policy`: `1` (`public.order_daily_counter` — se resuelve en `M5`)
  - `0028_anon_security_definer_function_executable`: `1` (`create_public_order_request_v1` — intencional)
  - `0029_authenticated_security_definer_function_executable`: `3` (`accept_order_request`, `orders_create_v1`, `create_public_order_request_v1` — intencional POS/web)
  - `auth_leaked_password_protection`: `1` *(pendiente de activar en Dashboard GoTrue)*
- **Performance (`get_advisors`):**
  - `0001_unindexed_foreign_keys`: `0` | `0004_no_primary_key`: `0`
  - `0006_multiple_permissive_policies`: `20` *(se eliminan con `M5`)*
  - `0005_unused_index`: `12` *(bajó de `22` a `12` tras 7 días de tráfico real)*

### 9.3 Recompilación de APK Android y Requisitos Pendientes para `M5`

- **APK compilada en `main` (`4b0ce17`):** `android/app/build/outputs/apk/debug/app-debug.apk` (`12,408,629` bytes, `2026-12-02 22:23:03` MX), verificada internamente por SHA-256 (`assets/public/index.html = 21ADA3D5...`, `assets/public/chunk-TJOLOOYA.js = 5EF41FD5...`, coincidente 100% con `dist/Nordikos_Grill_House/browser`).
- **Pendiente inmediato antes de ejecutar `M5` en producción (`dbltmjhhukhjrhyvurlo`):**
  1. Instalar el nuevo `app-debug.apk` en los dispositivos/tablets Android del restaurante.
  2. Generar un dump fresco de producción previo al mantenimiento (el backup vigente `20261125_HHMM_prod_full_data.sql` tiene `1,198` órdenes frente a `1,273` actuales).
  3. Confirmación explícita del propietario para ejecutar `supabase db push --remote` (`M5`), verificar advisors/smoke test y cerrar Fase 1 con PR `feat/bd-f1-blindaje` → `main`.


---

## 10. Registro de Puntas de Ramas Previo a Limpieza y Revisión de `supabase` CLI

### 10.1 Puntas de Ramas Autorizadas para Limpieza (Respaldo de Restauración)

Registradas **antes** de eliminar cada rama, para poder restaurarlas con `git branch <nombre> <sha>` en caso necesario:

| Rama | Ámbito a limpiar | SHA completo de la punta | Último commit | Evidencia de contención |
| :--- | :--- | :--- | :--- | :--- |
| `feat/bd-f0-auditoria` | Solo local | `6db42f7ef3a099cffb80bacf4cd41f5a6d7d0f08` | `docs(db): plan de ejecucion y migracion incremental en 4 fases` | Ancestro contenido en `origin/feat/bd-f1-blindaje` |
| `feat/bd-fortalecimiento-supabase` | Solo local | `ccf01691aebd74d70d3832cf0c36ad4766eb4daf` | `docs(db): integrar auditoria y plan de migracion de Fase 0` | Todos sus commits (`bf68de5`, `9c630a7`, `6db42f7`) contenidos en `origin/feat/bd-f1-blindaje` (`git cherry` vacío) |
| `release/f1-frontend` | Local y `origin` | `51d1175a43fca996239218fb897cacbcde81b43e` | `test(orders): pruebas unitarias de cola offline y errores POS` | Mergeada en `main` (`4b0ce17`) vía PR #1 (`git cherry main release/f1-frontend` vacío) |
| `mejoras` | Local y `origin` | `4c4bd2c2c8c145066e59dbd5aa1410433de84eef` | `fix(deploy): cancelar orden persistente aunque la orden ya este completada y pagada` | Ancestro directo de `main` (`git cherry main mejoras` vacío) |

- **Ramas preservadas sin tocar:** `main`, `feat/bd-f1-blindaje`, `wip/pos-tickets-modifiers` (`20f8532`), `menu` (`b0ab82a`) y `menupdf` (`03d3264`).

### 10.2 Revisión de `supabase@3.4.0` como `devDependency` en Vercel

- Inspección directa de `node_modules/supabase/package.json` y `package-lock.json`: `supabase@3.4.0` y los 8 paquetes `@supabase/cli-*` tienen **`hasInstallScript: false`** (sin script `postinstall` ni descarga desde GitHub Releases; distribuye binarios precompilados como `optionalDependencies` nativas en npm).
- `vercel.json` ejecuta `npm run build` (`ng build`), sin invocar la CLI de Supabase durante el build.
- **Mitigación recomendada:** fijar `"supabase": "3.4.0"` (versión exacta sin `^`) o, si se desea evitar descargar `@supabase/cli-linux-x64` en Vercel, retirarlo de `devDependencies` y ejecutar `npx supabase@3.4.0` bajo demanda en local.


---

## 11. Despliegue de `M5` (Tramo 1.C) en Producción y Cierre Técnico

### 11.1 Ventana, Respaldo y Ejecución del Push (`2026-12-02`)

- **Proyecto destino:** `dbltmjhhukhjrhyvurlo` (`Nordikos_Grill_House`, producción; integración GitHub desconectada en Supabase Dashboard).
- **Backup previo utilizado:** `backups/20261202_2239_prod_full_data.sql` (`1,019,299` bytes, `0` coincidencias de `nordikos-synthetic`, `orders >= 1,273`, `order_items = 4,163`, `clientes = 55`).
- **Precondiciones verificadas (`2026-12-02 22:51:42` MX):** `open_turnos_count = 0`, `orders = 1,273`, `order_items = 4,163`, `clientes = 55`, `order_requests = 92`, gate `pg_stat_statements` con `Δ = 0` en todos los inserts directos (`RPC_create_public_order_request_v1 = 5`: `4` `anon` + `1` `authenticated`).
- **Validación `--dry-run`:** `db push --remote --dry-run --skip-vault` listó únicamente `20261125144926_f1_m5_cierre_rls_y_privilegios.sql` (`DRY_RUN_EXIT=0`).
- **Salida del push (`2026-12-02 ~22:52:57` MX / `2026-12-03 04:52:57 UTC`):**
  ```text
  Applying migration 20261125144926_f1_m5_cierre_rls_y_privilegios.sql...
  {"upToDate":false,"dryRun":false,"migrations":["20261125144926_f1_m5_cierre_rls_y_privilegios.sql"],"seeds":[],"roles":[],"message":"Finished supabase db push.","target":{"kind":"linked","project_ref":"dbltmjhhukhjrhyvurlo","project_name":"Nordikos_Grill_House","environment":"production"}}
  PUSH_EXIT=0
  ```
- **Comando de rollback verificado (sin ejecutar):**
  ```powershell
  npx supabase db query --remote --file supabase/rollbacks/rollback_f1_m5_cierre_rls_y_privilegios.sql --yes
  npx supabase migration repair --remote --status reverted 20261125144926 --yes
  ```

### 11.2 Advisors Oficiales (`get_advisors`) — Antes vs Después de `M5`

| Categoría | Advisor | Pre-`M5` (`T1`) | Post-`M5` (`2026-12-02 22:53` MX) |
| :--- | :--- | :---: | :---: |
| Security | `0008_rls_enabled_no_policy` | `1` | **`0`** |
| Security | `0011_function_search_path_mutable` | `0` | **`0`** |
| Security | `0028_anon_security_definer_function_executable` | `1` | **`1`** *(intencional: `create_public_order_request_v1`)* |
| Security | `0029_authenticated_security_definer_function_executable` | `3` | **`3`** *(intencional: RPCs POS y público)* |
| Security | `auth_leaked_password_protection` | `1` | **`1`** *(Dashboard GoTrue, plan Free)* |
| Performance | `0006_multiple_permissive_policies` | `20` | **`0`** |
| Performance | `0001_unindexed_foreign_keys` | `0` | **`0`** |
| Performance | `0004_no_primary_key` | `0` | **`0`** |
| Performance | `0005_unused_index` | `12` | **`12`** *(INFO)* |

### 11.3 Smoke Test Post-`M5` (Solo Lectura, `2026-12-02 22:53:08` MX)

- **Migraciones aplicadas:** `12` (`20261125144926` registrada como aplicada).
- **Políticas `*_todo_public` remanentes:** `0`.
- **Privilegios directos de `anon` en tablas sensibles (`clientes`, `order_requests*`, `orders*`, `tickets`, `turnos`, `order_daily_counter`):** `0`.
- **Privilegios prohibidos de `anon` en todo `public` (`INSERT`, `UPDATE`, `DELETE`, `TRUNCATE`, `TRIGGER`, `REFERENCES`):** `0`.
- **Tablas con `SELECT` permitido a `anon`:** únicamente las `9` del catálogo público (`categorias`, `metodos_pago`, `modificador_categorias`, `modificadores`, `producto_fotos`, `producto_modificadores`, `producto_variantes`, `productos`, `tipos_servicio`).
- **`EXECUTE` en funciones:** `anon` conserva `create_public_order_request_v1 = true`, y tiene `false` en `orders_create_v1`, `accept_order_request` y `get_next_order_number`; `authenticated` mantiene `true` en `orders_create_v1` y `accept_order_request`.
- **Políticas `authenticated` verificadas:** `dev_all_orders`, `dev_all_clientes`, `authenticated_all_order_requests`, `authenticated_all_order_request_items`, `authenticated_all_order_request_item_modificadores`, `authenticated_all_order_daily_counter`.
- **Conteos sin disminución:** `orders = 1,273`, `order_items = 4,163`, `clientes = 55`, `order_requests = 92`.

### 11.4 Prueba Funcional Post-`M5` (`PRUEBA-F1`) — **EXITOSA**

- **Fecha/hora de verificación en producción (`dbltmjhhukhjrhyvurlo`, solo lectura, sin PII):** `2026-12-02 23:16:06` MX (`2026-12-03 05:16:06 UTC`).
- **Cliente sintético reutilizado:** `cliente_id = 52` *(sin crear duplicados; `clientes = 55`)*.
- **Flujo 1 — `/menu` anónimo (`anon`) → `create_public_order_request_v1` → POS `accept_order_request` → cancelación:**
  - `order_requests`: `id = 102` (`REQ-20261202-001`), `estado = 'accepted'`, `total = 110`, `cliente_id = 52`, `2026-12-02 23:07:58` MX.
  - Confirmado en `pg_stat_statements`: `RPC_create_public_order_request_v1` (`anon`) pasó de `4` a **`5`** (`Δ = +1`), y **`Δ = 0`** en todos los `DIRECT_INSERT_*` REST.
  - `orders`: `id = 1289` (`numero_orden = 2`, `from_request = true`), `estado_pedido = 'cancelado'`, `estado_pago = 'pendiente'`, `total = 110` (`order_item_id = 4167`: `producto_id = 41`, base `90` + `2` modificadores por `20` = `110`), `2026-12-02 23:08:22` MX.
- **Flujo 2 — POS directo `/orders/new` (`authenticated`) → `orders_create_v1` → cancelación:**
  - `orders`: `id = 1290` (`numero_orden = 3`, `from_request = false`, `cliente_id = NULL`), `estado_pedido = 'cancelado'`, `estado_pago = 'pendiente'`, `total = 110`, `propina = 0` (`order_item_id = 4168`: `producto_id = 39`, base `90` + `2` modificadores por `20` = `110`), `2026-12-02 23:14:48` MX.
- **Resultado:** **OK.** Solicitud pública ingresó exclusivamente por `create_public_order_request_v1`, Realtime entregó el evento en vivo en el POS, ambas órdenes (`1289` y `1290`) cerraron con total exacto (`110`) y quedaron canceladas (`estado_pedido = 'cancelado'`). Conteos finales: `orders = 1,275`, `order_items = 4,165`, `clientes = 55`, `order_requests = 93`.




