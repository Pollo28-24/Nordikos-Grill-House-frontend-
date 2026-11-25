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
