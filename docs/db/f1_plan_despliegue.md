# Plan de Despliegue a Producción — Fase 1 (Blindaje Inmediato)

- **Proyecto destino (BD):** `Nordikos_Grill_House` (`dbltmjhhukhjrhyvurlo`, PostgreSQL 17.6.1.063, `us-east-2`)
- **Hosting Frontend Web:** **Vercel** (`https://nordikos-grill-house-frontend.vercel.app`, configurado en [vercel.json](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/vercel.json))
- **Repositorio y rama productiva del Frontend:** `origin` (`https://github.com/Pollo28-24/Nordikos-Grill-House-frontend-.git`), rama **`main`** (`origin/main`)
- **App Móvil (Android):** Capacitor 8 en `android/` (sincronizable bajo demanda con `npx cap sync android`)
- **Rama de trabajo BD + Fase 1:** `feat/bd-f1-blindaje`
- **Estado actual:** Paso 5.1 (`migration repair` + `db push --dry-run`) sujeto a Condición A; **push real M1–M4 pendiente de aprobación en PARADA 2b**.

---

## 1. Prerrequisitos Obligatorios Antes de Tocar Producción

1. **Verificación de `supabase/.temp/project-ref`:**
   - Confirmar que `supabase/.temp/project-ref` contiene `dbltmjhhukhjrhyvurlo` (`Nordikos_Grill_House`, organización `gymlkbhtfpqugbrydizi`) y **nunca** `wpwjtbnvfmykdbdeeqap`.
2. **Respaldo Completo de Esquema y Datos de Producción (Bloqueante antes de M1 y M1b):**
   - **Obligatorio** verificar en `backups/` (ruta ignorada por `.gitignore`) los 3 archivos antes de aplicar cualquier cambio que toque historial o datos:
     - `backups/20261124_prod_schema.sql` (DDL productivo: `59,809` bytes).
     - `backups/20261124_prod_catalogs_data.sql` (catálogos sin PII: `40,616` bytes).
     - **`backups/20261124_prod_full_data.sql`** (volcado completo real de producción generado con `--remote` por el propietario: `953,498` bytes, `0` coincidencias de `nordikos-synthetic`, `1,183` filas en `orders`, `51` filas en `clientes`; no regenerar ni sobrescribir).
   - Comprobación obligatoria en PowerShell:
     ```powershell
     (Get-Item backups/20261124_prod_full_data.sql).Length
     (Select-String -Path backups/20261124_prod_full_data.sql -Pattern "nordikos-synthetic").Count
     ```
     *(Si el archivo falta, tiene 0 bytes o parece sintético, ABORTAR inmediatamente).*
3. **Verificación de CLI y Flags (`supabase --help`, CLI v3.4.0):**
   - En Supabase CLI v3.4.0, el destino por defecto es la base **local**; para operar contra producción se requiere **`--remote`**.
   - Flags verificados mediante `npx supabase migration repair --help` y `npx supabase db push --help`:
     - `migration repair`: `--remote`, `--status <applied|reverted>`, `--password <pw>` (opcional si el token scoped de `supabase login` tiene `database_write`).
     - `db push`: `--remote`, `--dry-run`, `--skip-vault` (válido en CLI v3.4.0 para omitir secrets de Vault de `config.jsonc`), `--include-all`, `--password <pw>`.
4. **Re-verificación Pre-Push de Guardas y Conteos (Solo Lectura):**
   - Verificar por `SELECT` contra `dbltmjhhukhjrhyvurlo` que siguen existiendo exactamente:
     - `43` `order_items` con `producto_id` huérfano (`M1` tiene guarda explícita `IF v_total_order_items > 0 AND v_orphan_productos_updated <> 43 THEN RAISE EXCEPTION ...`).
     - `29` `orders` con `motivo_cancelacion` inconsistente y `estado_pedido <> 'cancelado'` (`M1b` tiene guarda explícita `IF v_total_orders > 0 AND v_inconsistent_updated <> 29 THEN RAISE EXCEPTION ...`).
     - `0` filas en `public.operation_queue`.
   - Verificar que `tests/db/compat_old_frontend_vs_post_m4.sql` y `tests/e2e/compat_main_frontend_post_m4.mjs` pasan en local garantizando cero ruptura en la ventana entre `db push` y el despliegue del frontend.

---

## 2. Ruta de Despliegue y Rollback del Frontend (Paso 3 -> `main` -> Vercel)

### 2.1 Cómo se despliega la app actualmente
- [vercel.json](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/vercel.json) configura Vercel (`buildCommand: "npm run build"`, `outputDirectory: "dist/Nordikos_Grill_House/browser"`, `framework: "angular"`, rewrite SPA `/(.*) -> /index.csr.html`).
- El proyecto Vercel está conectado al repositorio GitHub `Pollo28-24/Nordikos-Grill-House-frontend-` y dispara el despliegue a producción (`https://nordikos-grill-house-frontend.vercel.app`) desde la rama **`main`**.
- [src/environments/environment.ts](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/src/environments/environment.ts) apunta a `https://dbltmjhhukhjrhyvurlo.supabase.co`.

### 2.2 Estrategia de Promoción Limpia sin Fusionar `feat/bd-f1-blindaje` Completa a `main`
Dado que `feat/bd-f1-blindaje` contiene migraciones SQL, docs de auditoría y scripts de prueba que no deben fusionarse a `main` antes de aprobación, la promoción segura del frontend de **Tramo 1.B** hacia producción se realiza mediante una rama de release dedicada + **Pull Request**:

1. Crear la rama `release/f1-frontend` partiendo de `origin/main` limpio:
   ```powershell
   git fetch origin
   git checkout -b release/f1-frontend origin/main
   ```
2. Aplicar mediante `git cherry-pick` **únicamente los 5 commits del Tramo 1.B** (código frontend + tipos + pruebas unitarias):
   - `9cb8592` — `refactor(requests): usar RPC atomico create_public_order_request_v1` (`orders-requests.api.ts`, `orders-requests.service.ts`)
   - `e9aa925` — `fix(products): eliminar asignacion a columna inexistente imagen_url` (`products.service.ts`)
   - `90b41ce` — `fix(orders): incluir modificador_id al agregar items a una orden` (`orders.service.ts`)
   - `52abe69` — `chore(types): regenerar database.types.ts desde el esquema local` (`database.types.ts`)
   - `5b2249b` — `test(requests): pruebas unitarias de RPC publico y contratos de Fase 1` (`orders-requests.service.spec.ts`)
3. Validar en `release/f1-frontend`:
   - `npx ng test --no-watch --browsers=ChromeHeadless` (`89/89 SUCCESS`)
   - `npm run build`
4. Publicar y abrir **Pull Request (`release/f1-frontend` -> `main`)**:
   ```powershell
   git push -u origin release/f1-frontend
   ```
   - Vercel genera automáticamente un **Preview Deployment** para el PR que permite probar `/menu` y POS contra producción ya migrada con Tramo 1.A (`M1..M4`) antes del merge.
   - Con tu aprobación explícita, fusionar el PR en `main` para disparar el deploy a producción (y, si aplica actualización móvil nativa, correr `npx cap sync android`).
   - *Nota:* Estos 5 commits son 100% compatibles con Tramo 1.A (`M1..M4`) **y** requisito previo indispensable antes de aplicar Tramo 1.C (`M5`).

### 2.3 Rollback del Frontend si Falla tras el Merge
- **Rollback Inmediato (<30 segundos, cero rebuild):** En el Dashboard de Vercel -> `Deployments`, usar **Instant Rollback** sobre el deployment inmediatamente anterior de `main`. Mientras `M5` (Tramo 1.C) no se haya ejecutado, el frontend anterior sigue operando con Tramo 1.A (`M1..M4`).
- **Rollback en Git:** En caso de necesitar mantener historial limpio en `main`, revertir el merge commit del PR (`git revert -m 1 <merge_sha>`) en una rama hotfix + PR a `main`.

---

## 3. Orden de Ejecución en Ventana de Mantenimiento (Runbook Completo)

**Ventana recomendada:** Horario **fuera de servicio** del restaurante (después del cierre o antes de apertura, con POS y `/menu` sin tráfico activo).

| Orden | Paso | Acción / Comando Exacto | Criterio de Parada (Stop Gate) | Rollback Específico del Paso |
| :---: | --- | --- | --- | --- |
| **1** | **Verificar Backup & Conteos Pre-Push** | Verificar `backups/20261124_prod_full_data.sql` (`953,498` bytes, `0` matches sintéticos, `1,183` orders, `51` clientes), `project-ref = dbltmjhhukhjrhyvurlo` y `SELECT` en prod (`43` huérfanos, `29` cancelaciones inconsistentes, `0` `operation_queue`). | Si falta el dump, parece sintético o algún conteo difiere: **DETENER todo**. | Ninguno (solo lectura). |
| **2** | **Paso 5.1 — `migration repair` de Línea Base** | `npx supabase migration repair --remote --status applied 20260127000000 20261001000001 20261001000002 20261005000001 20261005000002 20261006000000` | Si falla conexión/permisos o `migration list --remote` no muestra exactamente las 6 versiones base aplicadas: **DETENER**. | `npx supabase migration repair --remote --status reverted 20260127000000 20261001000001 20261001000002 20261005000001 20261005000002 20261006000000` |
| **3** | **Paso 5.1 — Previsualización `--dry-run`** | `npx supabase db push --remote --dry-run --skip-vault` | Si lista algo distinto a las **5 migraciones** `M1`, `M1b`, `M2`, `M3`, `M4`: **DETENER**. | Ninguno (`--dry-run` no escribe). |
| **4** | **Paso 5.2 — Push Tramo 1.A (`M1..M4`)** | *(Solo tras OK explícito en Parada 2b)* `npx supabase db push --remote --skip-vault` | Si `M1`/`M1b` aborta (conteo `<> 43` o `<> 29`) o hay error SQL en `M2..M4`: **DETENER**, la transacción fallida revierte sola y no se continúa con frontend. | Ejecutar en orden inverso los scripts de `supabase/rollbacks/` (`M4 -> M3 -> M2 -> M1b -> M1`), restaurar `43`/`29` filas desde `backups/20261124_prod_full_data.sql` + `docs/db/f1_datos_afectados.md`, y `migration repair --remote --status reverted <versiones>`. |
| **5** | **Advisors Oficiales en Producción** | Ejecutar MCP `get_advisors` (`security` y `performance`) sobre `dbltmjhhukhjrhyvurlo`. | Confirmar `0001 = 0`, `0004 = 0`, `0011 = 0` y `0028 = 0` en funciones POS. Si aparece alerta inesperada crítica: **DETENER** antes del frontend. | Rollback del Paso 4 si la alerta proviene de `M1..M4`. |
| **6** | **Smoke Test Solo Lectura en Producción** | `SELECT` verificando: `19` tablas con PK, `0` huérfanos en `order_items`, `43` `producto_id IS NULL` preservando importes, `0` `motivo_cancelacion` inconsistentes, `public.orders` en `supabase_realtime`, conteos intactos. | Si algún invariante falla: **DETENER** y aplicar rollback del Paso 4. | Rollback del Paso 4. |
| **7** | **Despliegue del Frontend (`release/f1-frontend`)** | Abrir PR `release/f1-frontend` -> `main`, validar Preview URL de Vercel y hacer merge aprobado a `main`. | Si falla el build en Vercel o la Preview URL arroja errores de consola/red: **NO hacer merge**. | **Instant Rollback** en Vercel al deployment previo de `main` + `git revert` en `main`. |
| **8** | **⏸ PARADA 3 — Validación Funcional `/menu` y POS** | Probar `/menu` anónimo (carga de modificadores + pedido real por RPC `create_public_order_request_v1`), `/orders/requests` (aceptar), `/orders/new` (crear comanda + añadir ítem con `modificador_id`) y `/orders/by-service` (Realtime en vivo). | Si algo falla en producción: **NO pasar al Paso 6 (`M5`)**. | Instant Rollback del frontend si el bug es UI, o rollback Paso 4 si es BD. |
| **9** | **Paso 6 — Tramo 1.C (`M5`, posterior con tu OK)** | Eliminar políticas `*_todo_public`, `anon` directo a `clientes`/`order_requests*`, consolidar 20 políticas duplicadas (`0006`) y política `order_daily_counter` (`0008`). *(Primero en local -> `--dry-run` -> push)*. | Si en Parada 3 cualquier usuario seguía con cliente viejo o el flujo anónimo dependía de tablas directas: **DETENER**. | Script de rollback específico de `M5` restaurando políticas previas. |

---

## 4. Detalle de Paso A (`migration repair`) y Lo Que Escribe en Producción

### 4.1 Comando Exacto
```powershell
npx supabase migration repair --remote --status applied 20260127000000 20261001000001 20261001000002 20261005000001 20261005000002 20261006000000
```

### 4.2 Qué escribe exactamente en Producción (`dbltmjhhukhjrhyvurlo`)
No altera tablas, vistas, funciones ni datos de `public`, `storage` ni `auth`. Crea (si no existe) el esquema de control `supabase_migrations.schema_migrations` e inserta las **6 filas de metadatos**:

```sql
CREATE SCHEMA IF NOT EXISTS supabase_migrations;

CREATE TABLE IF NOT EXISTS supabase_migrations.schema_migrations (
  version text NOT NULL PRIMARY KEY,
  statements text[],
  name text
);

INSERT INTO supabase_migrations.schema_migrations (version, name, statements)
VALUES
  ('20260127000000', 'baseline_schema', NULL),
  ('20261001000001', 'order_pipeline_omnichannel', NULL),
  ('20261001000002', 'add_referencias_and_public_payment_methods', NULL),
  ('20261005000001', 'add_disponible_to_modificadores', NULL),
  ('20261005000002', 'add_rules_to_modificador_categorias', NULL),
  ('20261006000000', 'reconcile_production_baseline_drift', NULL);
```

---

## 5. Compatibilidad del Frontend Viejo (`main`) Contra BD Nueva (`M1..M4`)

Durante la ventana entre el Paso 4 (`db push` de `M1..M4`) y el Paso 7 (deploy de `release/f1-frontend` en Vercel), producción corre el código actual de **`main`** contra el esquema y funciones post-`M4`. Las pruebas ejecutadas (`tests/db/compat_old_frontend_vs_post_m4.sql` y `tests/e2e/compat_main_frontend_post_m4.mjs`) verifican:

1. **Sin llamadas a la sobrecarga eliminada `orders_create_v1(text, jsonb)`:** Grep sobre `main` confirma `0` referencias; la app solo invoca `orders_create_v1` de 7 parámetros y `accept_order_request` de 3 parámetros.
2. **`orders_create_v1` con payload de `main`:**
   - En `main`, `ProductCustomizerModal` ya envía `modificador_id` en cada modificador (`CASO 1`: total viejo `305.00` == total M2 `305.00`).
   - En producción hoy existen `0` productos, `0` variantes y `0` modificadores con `descuento > 0` (por lo que no hay divergencia financiera con órdenes sin descuento; cuando haya descuentos, M2 aplica el mismo descuento que `cart.ts`).
   - Si llegara un payload legacy/offline sin `modificador_id` cuyo `nombre_modificador` coincida con el catálogo activo (`CASO 3`, como ocurre en el 100% de los 73 registros históricos de producción), M2 resuelve ID y precio real desde `public.modificadores` (`190.00 == 190.00`).
   - Si llegara un payload sin `modificador_id` y con un `nombre_modificador` inexistente en catálogo (`CASO 4`) o con `disponible = false` (`CASO 5`), M2 **rechaza explícitamente** con `validation_error / PRODUCT_NOT_AVAILABLE` (**nunca cobra en 0**).
3. **`OrdersService.addItemsToOrder` en `main` (omitiendo `modificador_id`):** Al editar una orden existente, los inserts directos a `order_items` + `order_item_modificadores` sin `modificador_id` continúan funcionando sin error porque `order_item_modificadores_modificador_id_fkey` en M1 es nullable con `ON DELETE SET NULL`.
4. **Flujo anónimo viejo de `/menu` (`OrdersRequestsApi` en `main`):** `findClientByPhone`, `createClient`, `updateClient`, `createOrderRequest` (disparando el trigger `generate_request_code()` ya endurecido con `SET search_path = ''`), `insertRequestItems` y `insertRequestItemModifiers` siguen operando al 100% durante Tramo 1.A (hasta que `M5` cierre las políticas anónimas después de desplegar el frontend nuevo).
