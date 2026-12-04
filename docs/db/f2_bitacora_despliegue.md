# Bitácora de Despliegue — Fase 1.5 y Fase 2 (RBAC Real + Auditoría Inmutable)

## 1. Resumen Ejecutivo
- **Proyecto Supabase:** `Nordikos_Grill_House` (`dbltmjhhukhjrhyvurlo`, producción).
- **Ventana de mantenimiento:** `2026-12-04 08:42–08:46 MX` (`14:42–14:46 UTC`), sin servicio activo (`orders_last_30m = 0`; última orden `2026-12-04 04:35:00 UTC`).
- **Respaldo previo verificado:** `backups/20261204_0844_prod_full_data.sql` (`1,028,277` bytes, dump completo `--data-only` incluyendo `auth`, `public` y `storage`).
- **Resultado:** **EXITOSO (`PUSH EXIT: 0`)**, cero pérdida de datos, cero regresiones en advisors de seguridad/rendimiento.

## 2. Verificación Local Previa (Docker + Karma)
- **Fase 1.5 (`feat/f1-5-pos-propina-tickets` @ `2e14387`):**
  - `supabase db reset --yes`: exit `0` (13 migraciones + `seed.sql`).
  - `supabase test db`: `Files=3, Tests=38, Result: PASS`.
  - `supabase db diff`: `No schema changes found`.
  - `ng test --watch=false --browsers=ChromeHeadless`: `105 / 105 SUCCESS`.
- **Fase 2 (`feat/bd-f2-rbac-y-auditoria` @ `7676821`):**
  - `supabase db reset --yes`: exit `0` (16 migraciones + `seed.sql`).
  - `supabase test db`: `Files=4, Tests=59, Result: PASS` (`f1_tramo_1a` 14 + `f1_m5_cierre_rls` 18 + `f1_5_propina` 6 + `f2_rbac_y_auditoria` 21).
  - `supabase db diff`: `No schema changes found`.
  - **Cadena de rollbacks probada en caliente:** `rollback_f2_m3` → `rollback_f2_m2` → `rollback_f2_m1` → `rollback_f1_5_m1` con 0 errores y `32 / 32 PASS` en las suites de M5 post-rollback.
  - `src/app/core/models/database.types.ts` regenerado desde local (`+60` líneas).
  - `ng test --watch=false --browsers=ChromeHeadless`: `110 / 110 SUCCESS`.

## 3. Migraciones Aplicadas en Producción
Comando ejecutado: `npx supabase db push --remote --skip-vault --yes` (previo `--dry-run` exacto):

| Orden | Archivo | Rollback verificado |
|---|---|---|
| 1 | `supabase/migrations/20261203101500_f1_5_m1_propina_no_negativa.sql` | `supabase/rollbacks/rollback_f1_5_m1_propina_no_negativa.sql` |
| 2 | `supabase/migrations/20261203110000_f2_m1_privado_y_perfiles_rbac.sql` | `supabase/rollbacks/rollback_f2_m1_privado_y_perfiles_rbac.sql` |
| 3 | `supabase/migrations/20261203111000_f2_m2_auditoria_y_eventos_pedido.sql` | `supabase/rollbacks/rollback_f2_m2_auditoria_y_eventos_pedido.sql` |
| 4 | `supabase/migrations/20261203112000_f2_m3_politicas_rbac_y_rpcs_staff.sql` | `supabase/rollbacks/rollback_f2_m3_politicas_rbac_y_rpcs_staff.sql` |

## 4. Smoke Test Post-Despliegue (Solo Lectura, Sin PII)

| Métrica | Antes del push | Después del push | Estado |
|---|---:|---:|---|
| `public.orders` | 1,284 | 1,284 | OK |
| `public.order_items` | 4,199 | 4,199 | OK |
| `public.clientes` | 56 | 56 | OK |
| `public.order_requests` | 94 | 94 | OK |
| `orders` con `propina < 0` | 0 | 0 (`CHECK` activo) | OK |
| Esquema `privado` | 0 | 1 | OK |
| `public.perfiles` (`admin` activos) | N/A | 8 | OK |
| `public.perfiles` (`pendiente` inactivos) | N/A | 2 | OK |
| Políticas heredadas `dev_all_*` / `authenticated_all_*` | 19 | 0 | OK |
| Grants directos de `anon` en tablas sensibles | 0 | 0 | OK |
| Grants de escritura de `authenticated` en auditoría | N/A | 0 (append-only) | OK |
| `anon` puede ejecutar `create_public_order_request_v1` | `true` | `true` | OK |
| `anon` puede ejecutar `orders_create_v1` | `false` | `false` | OK |

## 5. Advisors Oficiales de Supabase (Antes vs Después)

| Advisor | Antes | Después | Nota |
|---|---:|---:|---|
| `0006_multiple_permissive_policies` | 0 | 0 | Sin políticas duplicadas |
| `0008_rls_enabled_no_policy` | 0 | 0 | Todas las tablas con RLS cubiertas |
| `0001_unindexed_foreign_keys` | 0 | 0 | Todas las FKs nuevas indexadas |
| `0004_no_primary_key` | 0 | 0 | `perfiles`, `eventos_pedido`, `registros_auditoria` con PK |
| `0011_function_search_path_mutable` | 0 | 0 | Todas las funciones `public` y `privado` con `search_path = ''` |
| `0028` / `0029` (`SECURITY DEFINER` RPCs) | 1 / 3 | 1 / 3 | Intencionales (POS ahora valida `privado.es_staff_activo()`) |
| `auth_leaked_password_protection` | 1 (WARN) | 1 (WARN) | Configuración Auth en Dashboard Supabase |
| `0005_unused_index` (INFO) | 12 | 18 | +6 índices recién creados en `perfiles` y auditoría |

## 6. Registro de Puntas de Ramas Limpiadas (Trazabilidad)
Tras integrar Fase 1.5 y Fase 2 en `main`, se preservan aquí las puntas exactas antes de eliminar ramas temporales (local y `origin`):
- `wip/pos-tickets-modifiers`: `20f8532` (todo su valor funcional — `variante_id`/`estado` en `addItemsToOrder`, `propina` con recálculo de total y desglose de modificadores en tickets/detalle — quedó integrado con pruebas en Fase 1.5).
- `feat/f1-5-pos-propina-tickets`: `2e14387` (integrada en `main` a través de `feat/bd-f2-rbac-y-auditoria`).
- Ramas preservadas sin tocar: `main`, `menu` (`b0ab82a`), `menupdf` (`03d3264`).

## 7. Pendientes Operativos Post-Despliegue
1. Auditar las 8 cuentas confirmadas marcadas como `admin` en `public.perfiles` y asignar el rol operativo correcto (`gerente`, `cajero`, `mesero`, `cocinero` o `activo = false` a cuentas en desuso).
2. Recompilar e instalar el APK Android actualizado en los dispositivos POS cuando se confirme la prueba funcional web (para llevar también al móvil los fixes de `variante_id`, propina, desglose de tickets y guards RBAC).
