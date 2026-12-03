# Pull Request: `feat/bd-f1-blindaje` → `main` — Cierre de Fase 1 (Blindaje Inmediato de Supabase)

## Resumen de la Fase 1

Este PR integra en `main` toda la infraestructura de migraciones, rollbacks, pruebas automatizadas (`pgTAP` + SQL + E2E) y documentación operativa correspondiente a la **Fase 1 — Blindaje Inmediato** de **Nórdicos Grill House** (`dbltmjhhukhjrhyvurlo`, PostgreSQL 17), ejecutada en tres tramos controlados sin tiempo de inactividad:

- **Tramo 1.A (`M1`, `M1b`, `M2`, `M3`, `M4`):** desplegado en producción el `2026-11-25` con respaldo previo (`backups/20261125_HHMM_prod_full_data.sql`).
- **Tramo 1.B (Frontend RPC + cola offline POS):** ya integrado en `main` (`4b0ce17`) mediante PR #1 (`release/f1-frontend`), desplegado en Vercel y empaquetado en el nuevo APK Android.
- **Tramo 1.C (`M5`):** desplegado en producción el `2026-12-02` tras 7 días de observación con gate `T1` en verde (`Δ = 0` en inserts directos, `4/4` solicitudes web por RPC) y respaldo fresco (`backups/20261202_2239_prod_full_data.sql`, `1,019,299` bytes).

---

## Migraciones Aplicadas (`M1..M5`) y Rollbacks Versionados

*(Precedidas por las 6 migraciones de línea base reconciliadas en `supabase_migrations.schema_migrations`: `20260127000000`..`20261006000000`.)*

| Tramo | Versión | Migración SQL | Objetivo principal | Script de Rollback |
| :---: | :--- | :--- | :--- | :--- |
| `1.A` | `20261125003511` | `supabase/migrations/20261125003511_f1_m1_integridad_y_rendimiento.sql` | 18+ índices sobre FKs, PK compuesta en `producto_modificadores`, saneamiento de 43 `order_items.producto_id` huérfanos preservando snapshot, 3 FKs faltantes, limpieza de índices redundantes y drop de `operation_queue`. | `supabase/rollbacks/rollback_f1_m1_integridad_y_rendimiento.sql` |
| `1.A` | `20261125003656` | `supabase/migrations/20261125003656_f1_m1b_normalizar_motivo_cancelacion.sql` | Normalización de `motivo_cancelacion` en 29 órdenes históricas inconsistentes. | `supabase/rollbacks/rollback_f1_m1b_normalizar_motivo_cancelacion.sql` |
| `1.A` | `20261125003807` | `supabase/migrations/20261125003807_f1_m2_funciones_y_rpcs_pos.sql` | `SET search_path = ''` en las 8 funciones, revocación de `EXECUTE` a `anon` en RPCs POS, eliminación de sobrecarga heredada `orders_create_v1(text, jsonb)`, precios reales de modificadores/descuentos en `orders_create_v1` y numeración diaria MX en `accept_order_request` y `generate_request_code`. | `supabase/rollbacks/rollback_f1_m2_funciones_y_rpcs_pos.sql` |
| `1.A` | `20261125055504` | `supabase/migrations/20261125055504_f1_m3_rpc_public_order_request.sql` | Creación del RPC transaccional `create_public_order_request_v1` (`SECURITY DEFINER`, cálculo de precios en servidor, límites anti-abuso y validación de disponibilidad). | `supabase/rollbacks/rollback_f1_m3_rpc_public_order_request.sql` |
| `1.A` | `20261125060253` | `supabase/migrations/20261125060253_f1_m4_realtime_modificadores_anon_y_storage.sql` | Publicación de `public.orders` en `supabase_realtime`, lectura pública `TO anon` de modificadores visibles y política `UPDATE` en `storage.objects` (`imagenes`). | `supabase/rollbacks/rollback_f1_m4_realtime_modificadores_anon_y_storage.sql` |
| `1.C` | `20261125144926` | `supabase/migrations/20261125144926_f1_m5_cierre_rls_y_privilegios.sql` | Eliminación de las 5 políticas `*_todo_public`, cierre de acceso directo `anon` sobre `clientes`/`order_requests*`/`orders*`, política `authenticated` en `order_daily_counter` y `order_requests*`, consolidación de políticas de catálogo disjuntas (`TO anon` vs `TO authenticated`) y revocación de `INSERT/UPDATE/DELETE/TRUNCATE/TRIGGER/REFERENCES` a `anon`. | `supabase/rollbacks/rollback_f1_m5_cierre_rls_y_privilegios.sql` |

---

## Advisors Oficiales de Supabase (`get_advisors`) — Antes vs Después

| Categoría | Advisor | Línea Base (Fase 0) | Post-`M1..M4` | Post-`M5` (Producción) |
| :--- | :--- | :---: | :---: | :---: |
| Security | `0011_function_search_path_mutable` | `8` | `0` | **`0`** |
| Security | `0008_rls_enabled_no_policy` | `2` | `1` | **`0`** |
| Security | `0028_anon_security_definer_function_executable` | `2` *(RPCs POS)* | `1` *(solo RPC público)* | **`1`** *(intencional: `create_public_order_request_v1`)* |
| Security | `0029_authenticated_security_definer_function_executable` | `2` | `3` | **`3`** *(intencional: RPCs POS y público)* |
| Security | `auth_leaked_password_protection` | `1` | `1` | **`1`** *(plan Free en Dashboard GoTrue)* |
| Performance | `0001_unindexed_foreign_keys` | `18` | `0` | **`0`** |
| Performance | `0004_no_primary_key` | `1` | `0` | **`0`** |
| Performance | `0006_multiple_permissive_policies` | `20` | `20` | **`0`** |
| Performance | `0005_unused_index` | `1` | `22` | **`12`** *(INFO; bajó en 7 días de tráfico real)* |

---

## Resultados de Pruebas y Verificación

- **Base de datos local (Docker + Supabase CLI `3.4.0`):**
  - `supabase db reset --yes` (12 migraciones + `supabase/seed.sql`): **PASS**.
  - `supabase db diff`: **`No schema changes found`**.
  - `supabase test db` (`pgTAP`): **`32/32 PASS`** (`f1_tramo_1a.test.sql` + `f1_m5_cierre_rls.test.sql`).
  - `node tests/e2e/verify_post_m5.mjs`: **PASS** (`anon` bloqueado con `42501` en tablas sensibles, `/menu` vía `create_public_order_request_v1` OK, POS autenticado y Realtime WebSocket `order_requests`/`orders` verificados).
  - Rollback de `M5` probado en vivo sobre BD sembrada + `compat_main_frontend_post_m4.mjs`: **PASS**.
- **Producción (`dbltmjhhukhjrhyvurlo`):**
  - Gate `T1` (`2026-12-02 22:18` MX, 7 días post-deploy `main`): `4/4` solicitudes web nuevas por `create_public_order_request_v1`, `Δ = 0` en todos los inserts directos REST y `0` escrituras directas en `edge_logs` (24 h).
  - Smoke test post-`M5` (`2026-12-02 22:53` MX): `12` migraciones aplicadas, `0` políticas `*_todo_public`, `0` privilegios directos de `anon` en tablas sensibles, `0` privilegios prohibidos de `anon`, `create_public_order_request_v1` ejecutable por `anon`, políticas `authenticated` vigentes y conteos intactos (`orders = 1,273`, `order_items = 4,163`, `clientes = 55`, `order_requests = 92`).
  - **Prueba funcional en vivo post-`M5` (`PRUEBA-F1`, `2026-12-02 23:07–23:16` MX): EXITOSA.** Verificado sin PII en producción: solicitud pública `request_id = 102` (`REQ-20261202-001`, `estado = 'accepted'`, total `110`, `cliente_id = 52`) ingresada vía `create_public_order_request_v1` (`anon: 4 → 5`, `Δ = 0` en inserts directos) y aceptada como `order_id = 1289` (`order_item_id = 4167`, total `110`, `cancelado`); orden directa POS `/orders/new` `order_id = 1290` (`order_item_id = 4168`, total `110`, `cancelado`). Ambas órdenes cerraron con total exacto y quedaron canceladas.

---

## Lo que NO cambia en este PR

- **`src/` (Angular frontend):** **0 archivos modificados** respecto a `main` (`4b0ce17`); todo el código de aplicación del Tramo 1.B y cola offline ya fue integrado en PR #1.
- **`android/` (Capacitor Android):** **0 archivos modificados** respecto a `main` (`4b0ce17`).
- **Build de Vercel:** `package.json` incorpora únicamente `"supabase": "^3.4.0"` como `devDependency` (sin scripts `postinstall`, `hasInstallScript: false`); validar en el Vercel Preview generado por este PR.

---

## Pendientes diferidos a Fase 1.5 (ver `docs/db/f1_5_plan.md`)

1. Restricción `CHECK (propina >= 0)` en `public.orders` y validación de `p_propina >= 0` en `orders_create_v1`.
2. Rescate selectivo desde `wip/pos-tickets-modifiers` (`addItemsToOrder`: `variante_id`, `estado: 'activo'` y corrección de `propina` vs `total`) sin sobrescribir el manejo `queued`/`validation_error` de `main`.
3. Desglose de precio base vs modificadores en tickets de cuenta (`TicketDocumentBuilder` + `TicketPrintComponent`) con pruebas unitarias.
4. Decisión explícita sobre los `291` `order_items` históricos con `variante_id IS NULL` (recomendado conservarlos como histórico sin mutar).
5. Redefinición de alcance de **Fase 2** hacia RBAC real + auditoría (evaluando omitir multi-sucursal `sucursal_id` para un solo local).
