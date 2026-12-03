# Plan de Despliegue a Producción — Fase 1 (Blindaje Inmediato)

- **Proyecto destino (BD):** `Nordikos_Grill_House` (`dbltmjhhukhjrhyvurlo`, PostgreSQL 17.6.1.063, `us-east-2`)
- **Hosting Frontend Web:** **Vercel** (`https://nordikos-grill-house-frontend.vercel.app`, configurado en [vercel.json](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/vercel.json))
- **Repositorio y rama productiva del Frontend:** `origin` (`https://github.com/Pollo28-24/Nordikos-Grill-House-frontend-.git`), rama **`main`** (`origin/main`)
- **App Móvil (Android):** Capacitor 8 en `android/` (sincronizable bajo demanda con `npx cap sync android`)
- **Rama de trabajo BD + Fase 1:** `feat/bd-f1-blindaje`
- **Estado actual:**
  - **Paso 5.1 COMPLETADO:** `migration repair --remote --status applied` aplicado únicamente sobre las **6 versiones de línea base** (`20260127000000`..`20261006000000`) y `db push --remote --dry-run --skip-vault` validado mostrando exactamente las 5 migraciones pendientes `M1..M4`.
  - **Pendiente de orden explícita ("GO"):** dump fresco del propietario, `db push --remote --skip-vault` (`M1..M4`), push de `release/f1-frontend` + PR en Vercel y posterior Gate `M5`.

---

## 1. Prerrequisitos Obligatorios Antes de Tocar Producción (`M1..M4`)

1. **Verificación de `supabase/.temp/project-ref`:**
   - Confirmar que `supabase/.temp/project-ref` contiene `dbltmjhhukhjrhyvurlo` (`Nordikos_Grill_House`, organización `gymlkbhtfpqugbrydizi`) y **nunca** `wpwjtbnvfmykdbdeeqap`.
2. **Respaldo Completo Fresco de Esquema y Datos de Producción (Bloqueante antes de M1 y M1b):**
   - Ya se validó `backups/20261124_prod_full_data.sql` (`953,498` bytes, `0` coincidencias de `nordikos-synthetic`, `1,183` filas en `orders`, `51` en `clientes`).
   - **Nota operativa crítica:** En lectura posterior de producción (`dbltmjhhukhjrhyvurlo`), los conteos reales avanzaron a **`1,198` `orders`** (+15 órdenes) y **`3,934` `order_items`** (+61 ítems). Por ello, **justo antes del `db push` real en la ventana de mantenimiento**, el propietario generará un **dump completo fresco con `--remote` y fecha/hora en el nombre** (sin sobrescribir ni regenerar automáticamente el del 24/11).
   - Comprobación obligatoria del dump fresco en PowerShell antes del push:
     ```powershell
     (Get-Item backups/<dump_fresco>.sql).Length
     (Select-String -Path backups/<dump_fresco>.sql -Pattern "nordikos-synthetic").Count
     ```
     *(Si el archivo falta, tiene 0 bytes o parece sintético, ABORTAR inmediatamente).*
3. **Verificación de CLI y Flags (`supabase --help`, CLI v3.4.0):**
   - En Supabase CLI v3.4.0, el destino por defecto es la base **local**; para operar contra producción se requiere **`--remote`**.
   - Flags verificados mediante `migration repair --help` y `db push --help`:
     - `migration repair`: `--remote`, `--status <applied|reverted>`, `--yes`, `--password <pw>` (opcional si la sesión autenticada tiene permisos).
     - `db push`: `--remote`, `--dry-run`, `--skip-vault` (válido en CLI v3.4.0), `--include-all`, `--password <pw>`.
4. **Re-verificación Pre-Push de Guardas y Conteos (Solo Lectura):**
   - Confirmar vía `SELECT` contra `dbltmjhhukhjrhyvurlo` que siguen existiendo exactamente:
     - `43` `order_items` con `producto_id` huérfano (`M1` tiene guarda explícita `IF v_total_order_items > 0 AND v_orphan_productos_updated <> 43 THEN RAISE EXCEPTION ...`).
     - `29` `orders` con `motivo_cancelacion` inconsistente y `estado_pedido <> 'cancelado'` (`M1b` tiene guarda explícita `IF v_total_orders > 0 AND v_inconsistent_updated <> 29 THEN RAISE EXCEPTION ...`).
     - `0` filas en `public.operation_queue`.
   - Verificar que `tests/db/compat_old_frontend_vs_post_m4.sql` y `tests/e2e/compat_main_frontend_post_m4.mjs` pasan en local garantizando cero ruptura en la ventana entre `db push` y el despliegue del frontend.

---

## 2. Ruta de Despliegue y Rollback del Frontend (Paso 3 -> `main` -> Vercel)

### 2.1 Cómo se despliega la app actualmente
- [vercel.json](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/vercel.json) configura Vercel (`buildCommand: "npm run build"`, `outputDirectory: "dist/Nordikos_Grill_House/browser"`, `framework: "angular"`, rewrite SPA `/(.*) -> /index.csr.html`).
- El proyecto Vercel está conectado al repositorio GitHub `Pollo28-24/Nordikos-Grill-House-frontend-` y dispara el despliegue a producción (`https://nordikos-grill-house-frontend.vercel.app`) desde la rama **`main`** (`origin/main`).
- [src/environments/environment.ts](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/src/environments/environment.ts) apunta directamente a `https://dbltmjhhukhjrhyvurlo.supabase.co` (la base de producción).

### 2.2 Estrategia de Promoción Limpia sin Fusionar `feat/bd-f1-blindaje` a `main`
Dado que `feat/bd-f1-blindaje` contiene migraciones SQL, docs de auditoría y scripts de prueba que no deben fusionarse a `main` todavía, la promoción del frontend de **Tramo 1.B** se realiza mediante una rama de release dedicada + **Pull Request**:

1. Crear en local la rama `release/f1-frontend` partiendo de `origin/main` actualizado:
   ```powershell
   git fetch origin
   git checkout -b release/f1-frontend origin/main
   ```
2. Aplicar mediante `git cherry-pick` **únicamente los 5 commits del Tramo 1.B**:
   - `9cb8592` — `refactor(requests): usar RPC atomico create_public_order_request_v1` (`orders-requests.api.ts`, `orders-requests.service.ts`)
   - `e9aa925` — `fix(products): eliminar asignacion a columna inexistente imagen_url` (`products.service.ts`)
   - `90b41ce` — `fix(orders): incluir modificador_id al agregar items a una orden` (`orders.service.ts`)
   - `52abe69` — `chore(types): regenerar database.types.ts desde el esquema local` (`database.types.ts`)
   - `5b2249b` — `test(requests): pruebas unitarias de RPC publico y contratos de Fase 1` (`orders-requests.service.spec.ts`)
3. Validar en `release/f1-frontend` (sin hacer `push` todavía):
   - `npx ng test --no-watch --browsers=ChromeHeadless` (`89/89 SUCCESS`)
   - `npm run build`
4. **Solo tras el `GO` y haber aplicado `M1..M4` en producción**, publicar la rama y abrir el **Pull Request (`release/f1-frontend` -> `main`)**:
   ```powershell
   git push -u origin release/f1-frontend
   ```
   - Vercel generará un **Preview Deployment** para validar `/menu` y POS contra la BD productiva ya migrada con `M1..M4`. *(No hacer `git push` antes de que `create_public_order_request_v1` exista en producción).*
   - Con tu aprobación explícita, fusionar el PR en `main` para disparar el deploy a producción (y, si aplica actualización Android, ejecutar `npx cap sync android`).

### 2.3 Procedimiento Obligatorio de Pruebas en Vercel Preview y Producción (BD Real)
> [!IMPORTANT]
> **El Preview Deployment de Vercel apunta a la BD REAL de producción (`dbltmjhhukhjrhyvurlo`).**
> Todo pedido enviado en `/menu` o aceptado en `/orders/requests` dentro del Preview crea registros reales en producción (`clientes`, `order_requests`, `order_request_items`, `order_request_item_modificadores`, y si se acepta en POS, `orders`, `order_items`, `tickets` y avanza `order_daily_counter`).

Para probar de forma trazable e inofensiva durante **Preview** y **Parada 3**:
1. **Usar exclusivamente datos marcados e identificables:**
   - **Nombre del cliente:** `"PRUEBA-F1"` (ej. `"PRUEBA-F1 NO PREPARAR"`).
   - **Teléfono:** número fijo sintético no asignado a ningún cliente real (p. ej. `9510009999`), verificando previamente con `SELECT id FROM public.clientes WHERE telefono = '9510009999'` que devuelve `0` filas (o reutilizando únicamente el registro sintético de prueba previo).
   - **Nota general / dirección:** `"PRUEBA-F1 TECNICA - NO PREPARAR EN COCINA"`.
   - **Canal preferente:** servicio "Para llevar" o "Mesa TEST-F1" en horario fuera de operación, coordinando con caja/cocina para que no impriman ni preparen la prueba.
2. **Registrar cada ID creado en una bitácora de prueba:**
   - Anotar inmediatamente tras la prueba los valores exactos de:
     - `request_id` y `request_code` (devueltos por `/menu` y visibles en `/orders/requests`),
     - `cliente_id` asociado,
     - y, si se prueba aceptación en POS / comanda de prueba, `order_id`, `numero_orden` y `ticket_id`.
3. **Regla estricta de limpieza posterior:**
   - **PROHIBIDO borrar registros de producción automáticamente o sin autorización.**
   - Toda limpieza posterior (por ejemplo eliminar los registros `PRUEBA-F1` de `order_request_*`, `clientes` sintético y/o marcar/limpiar la orden de prueba) requiere **aprobación explícita tuya** indicando los IDs exactos autorizados y respaldados.

### 2.4 Rollback del Frontend si Falla tras el Merge
- **Rollback Inmediato (<30 segundos, cero rebuild):** En el Dashboard de Vercel -> `Deployments`, ejecutar **Instant Rollback** sobre el deployment previo de `main`. Mientras `M5` (Tramo 1.C) no se haya ejecutado, el frontend previo sigue funcionando sobre `M1..M4`.
- **Rollback en Git:** Revertir el merge commit del PR (`git revert -m 1 <merge_sha>`) mediante rama hotfix + PR a `main`.

---

## 3. Orden de Ejecución en Ventana de Mantenimiento (Runbook Completo)

**Ventana recomendada:** Horario **fuera de servicio** del restaurante (después del cierre o antes de apertura, sin tráfico activo en POS ni `/menu`).

| Orden | Paso | Acción / Comando Exacto | Criterio de Parada (Stop Gate) | Rollback Específico del Paso |
| :---: | --- | --- | --- | --- |
| **1** | **Verificar Backup Fresco & Conteos Pre-Push** | Propietario genera dump fresco `--remote` con fecha/hora (`backups/<dump_fresco>.sql`); verificar `project-ref = dbltmjhhukhjrhyvurlo`, tamaño > 0, `0` matches `nordikos-synthetic`, y `SELECT` en prod (`43` huérfanos, `29` cancelaciones inconsistentes, `0` `operation_queue`). | Si falta el dump fresco, parece sintético o algún conteo clave difiere (`<> 43` / `<> 29`): **DETENER todo**. | Ninguno (solo lectura). |
| **2** | **Paso 5.1 — `migration repair` de Línea Base** | **[COMPLETADO]** `node node_modules/supabase/dist/supabase.js migration repair --remote --status applied 20260127000000 20261001000001 20261001000002 20261005000001 20261005000002 20261006000000 --yes`. | Confirmado `remote` = las 6 versiones base en `migration list --remote`. | `node node_modules/supabase/dist/supabase.js migration repair --remote --status reverted 20260127000000 20261001000001 20261001000002 20261005000001 20261005000002 20261006000000 --yes`. |
| **3** | **Paso 5.1 — Previsualización `--dry-run`** | **[COMPLETADO]** `node node_modules/supabase/dist/supabase.js db push --remote --dry-run --skip-vault`. | Confirmado que lista únicamente las **5 migraciones** `M1`, `M1b`, `M2`, `M3`, `M4`. | Ninguno (`--dry-run` no escribe). |
| **4** | **Paso 5.2 — Push Tramo 1.A (`M1..M4`)** | *(Solo tras tu `GO` explícito + dump fresco)* `node node_modules/supabase/dist/supabase.js db push --remote --skip-vault`. | Si `M1`/`M1b` aborta (conteo `<> 43` o `<> 29`) o hay error SQL en `M2..M4`: **DETENER**, la transacción revierte sola y no se despliega frontend. | Ejecutar en orden inverso los scripts de `supabase/rollbacks/` (`M4 -> M3 -> M2 -> M1b -> M1`), restaurar `43`/`29` filas desde `backups/<dump_fresco>.sql` + `docs/db/f1_datos_afectados.md`, y `migration repair --remote --status reverted <versiones>`. |
| **5** | **Advisors Oficiales en Producción** | Ejecutar MCP `get_advisors` (`security` y `performance`) sobre `dbltmjhhukhjrhyvurlo`. | Confirmar `0001 = 0`, `0004 = 0`, `0011 = 0` y `0028 = 0` en funciones POS (**aceptando `0028` únicamente en `create_public_order_request_v1` como excepción intencional**). Si aparece alerta crítica inesperada: **DETENER**. | Rollback del Paso 4 si la alerta proviene de `M1..M4`. |
| **6** | **Smoke Test Solo Lectura en Producción** | `SELECT` verificando: `19` tablas con PK, `0` huérfanos en `order_items`, `43` `producto_id IS NULL` preservando importes, `0` `motivo_cancelacion` inconsistentes, `public.orders` en `supabase_realtime`, conteos intactos. | Si algún invariante falla: **DETENER** y aplicar rollback del Paso 4. | Rollback del Paso 4. |
| **7** | **Despliegue del Frontend (`release/f1-frontend`)** | `git push -u origin release/f1-frontend`, abrir PR a `main`, validar **Preview URL** siguiendo Sección 2.3 (datos `PRUEBA-F1`), y tras tu aprobación fusionar PR a `main`. | Si falla el build en Vercel o la Preview URL arroja errores de consola/red: **NO hacer merge**. | **Instant Rollback** en Vercel al deployment previo de `main` + `git revert` en `main`. |
| **8** | **⏸ PARADA 3 — Validación Funcional `/menu` y POS + Snapshot `T0`** | Probar `/menu` anónimo (`PRUEBA-F1` por RPC `create_public_order_request_v1`), `/orders/requests` (aceptar), `/orders/new` (`modificador_id`) y `/orders/by-service` (Realtime). Anotar IDs creados y tomar **snapshot `T0` de `pg_stat_statements`** para el Gate `M5`. | Si algo falla en producción: **NO pasar al Paso 9 (`M5`)**. | Instant Rollback del frontend si el bug es UI, o rollback Paso 4 si es BD. |
| **9** | **Paso 6 — Gate Obligatorio + Tramo 1.C (`M5`)** | Cumplir **Sección 3.1 (24–48 h + verificación `pg_stat_statements` = 0 inserts directos)**; **solo con aprobación explícita tuya**, ejecutar `M5` para retirar políticas `*_todo_public`, acceso `anon` directo a `clientes`/`order_requests*`, duplicados `0006` y política `order_daily_counter` (`0008`). *(Primero en local -> `--dry-run` -> push)*. | Si en las 24–48 h todavía hay tráfico por inserts directos o dudas de caché vieja: **DETENER** y posponer `M5`. | Script de rollback específico de `M5` restaurando políticas previas. |

---

### 3.1 Gate Obligatorio Previo a `M5` (Tramo 1.C)

`M5` corta definitivamente las políticas permisivas `anon` sobre `clientes`, `order_requests`, `order_request_items` y `order_request_item_modificadores`. Cualquier navegador o app que siga ejecutando el bundle JavaScript anterior a `release/f1-frontend` fallaría al enviar pedidos desde `/menu`. Por ello, **M5 queda bloqueado hasta cumplir los 4 requisitos siguientes y recibir tu aprobación explícita:**

1. **Espera mínima obligatoria:** **24 a 48 horas** corridas desde el merge/deploy del frontend nuevo en `main` (`Vercel` Production).
2. **Verificación de Service Worker, PWA, Caché HTTP y App Capacitor/Android en el repositorio:**
   - **Service Worker / Web (Vercel):** el proyecto **no instala ni registra Service Worker** (`@angular/service-worker`, `ngsw-config.json` y `provideServiceWorker` están ausentes en [package.json](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/package.json), [angular.json](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/angular.json) y [app.config.ts](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/src/app/app.config.ts); [public/manifest.webmanifest](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/public/manifest.webmanifest) solo aporta metadatos de ícono/manifest). Además, `angular.json` usa `"outputHashing": "all"` y [vercel.json](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/vercel.json) no fija caché larga sobre `index.csr.html`. El riesgo residual web corresponde únicamente a pestañas móviles de `/menu` o sesiones POS abiertas sin recargar antes del deploy en Vercel.
   - **App Nativa Capacitor / Android (Hallazgo verificado):**
     - **Existencia y configuración:** sí existe proyecto Android nativo en [android/](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/android/app/build.gradle) (`applicationId "com.nordikos.app"`, `appName "Nordicos"`, `versionCode 1`, `versionName "1.0"`) junto con [capacitor.config.ts](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/capacitor.config.ts) (`webDir: 'dist/Nordikos_Grill_House/browser'`).
     - **Cómo sirve el bundle JS:** en producción `capacitor.config.ts` **omite `server.url`** (confirmado en `android/app/src/main/assets/capacitor.config.json`), por lo que el APK **empaqueta localmente el bundle estático de Angular** para operar offline e imprimir vía Bluetooth ESC/POS. No se actualiza automáticamente cuando Vercel despliega `main`.
     - **Cómo se distribuye y actualizan instalaciones existentes:** no hay `.github/workflows` ni plugin OTA (`@capgo/capacitor-updater`, Appflow o tienda Play automatizada; `*.apk` está en `android/.gitignore`). La distribución es manual: compilar en local (`npm run build && npx cap sync android`), generar el `.apk` desde Android Studio / `./gradlew assembleDebug` (o `assembleRelease` firmado) y reinstalarlo manualmente en cada dispositivo Android del restaurante.
     - **Impacto frente a `M5`:** la ruta inicial del APK (`'' -> '/home'`) usa `privateGuard` (`authenticated` para POS), mientras los comensales usan `/menu` por web en Vercel (`anon`). No obstante, cualquier instalación Android con JS viejo que accediera a `/menu` sin sesión (`anon`) **se rompería con `M5`** al cortarse los inserts directos en `clientes`/`order_requests*`, además de no contar con los fixes del Tramo 1.B ni la corrección de cola offline. Por tanto, al aprobar `main`, **recompilar y reinstalar los APK existentes** antes de autorizar `M5`.
     - **Procedimiento seguro para actualizar el APK sin perder la cola offline (`IndexedDB`):**
       1. **Verificación previa de cola offline en cada dispositivo (OBLIGATORIA antes de instalar):**
          - Conectar la tablet/celular a Internet y abrir la app POS con sesión activa durante al menos `10–15 segundos` para disparar `OrdersService.syncQueue()` (evento `online` + disparo automático a los `3 s` del arranque).
          - Si el dispositivo puede conectarse por USB con depuración habilitada, abrir en Chrome de escritorio `chrome://inspect/#devices` → inspeccionar el WebView de `com.nordikos.app` → pestaña **Application → IndexedDB → `nordikos-orders-db` → `orders`** y confirmar que **no existan registros en `status: 'pending'` ni `'failed'`** sin atender.
          - Si no hay USB disponible, confirmar en `/orders/by-service` que las últimas comandas tomadas en ese dispositivo ya figuren sincronizadas en Supabase antes de actualizar.
       2. **Actualización sobre la instalación existente conservando datos (`adb install -r`):**
          - Android solo permite actualizar *in-place* sin borrar datos (`IndexedDB`, `localStorage`, sesión) si el nuevo APK está **firmado exactamente con la misma clave** que el APK ya instalado (`~/.android/debug.keystore` del mismo equipo/usuario en builds `debug`, o el mismo keystore corporativo en `release`).
          - Verificar dispositivo conectado e instalar encima sin desinstalar:
            ```powershell
            adb devices
            adb install -r android/app/build/outputs/apk/debug/app-debug.apk
            ```
            *(O instalar el APK directamente desde el explorador de archivos de Android aceptando **"Actualizar"**; si la firma coincide, conserva `IndexedDB`).*
       3. **Qué hacer si Android rechaza la firma (`INSTALL_FAILED_UPDATE_INCOMPATIBLE` o "La app no se instaló porque el paquete entra en conflicto"):**
          - **NO desinstalar de inmediato:** desinstalar borra permanentemente el almacenamiento privado de la app (`IndexedDB` `nordikos-orders-db`) y se perdería cualquier orden offline no sincronizada.
          - Primero abrir la app vieja con red activa para vaciar/sincronizar la cola pendiente; si hubiera registros en `'failed'` que no suben solos, inspeccionarlos y respaldarlos vía `chrome://inspect` (`IndexedDB -> nordikos-orders-db -> orders`) o capturarlos manualmente en caja.
          - Solo cuando quede confirmado **`0` órdenes pendientes** en el dispositivo, desinstalar la versión vieja (`adb uninstall com.nordikos.app`) e instalar la nueva (`adb install android/app/build/outputs/apk/debug/app-debug.apk`).
          - **Mitigación estructural recomendada:** migrar la distribución interna a un **keystore `release` dedicado y respaldado** (fuera de Git) para evitar conflictos de firma entre máquinas distintas.
3. **Verificación en BD (solo lectura) de uso exclusivo del RPC vs inserts directos:**
   - Verificado en producción que `track_functions = 'none'` (por lo que `pg_stat_user_functions` marca `0`), pero **`pg_stat_statements` sí está habilitada** (`has_pg_stat_statements = 1`) y distingue de forma exacta las consultas PostgREST directas del código viejo (`INSERT INTO "public"."order_requests"` / `"order_request_items"`) respecto al RPC nuevo (`create_public_order_request_v1`):
   ```sql
   -- Tomar snapshot T0 justo tras deploy en main (fin de Parada 3)
   -- y volver a consultar en T1 (T0 + 24 a 48 h):
   SELECT
     queryid,
     calls,
     CASE
       WHEN query ~* 'create_public_order_request_v1' THEN 'RPC_NUEVO'
       WHEN query ~* 'INSERT INTO "public"\."order_requests"' THEN 'REST_DIRECTO_VIEJO_ORDER_REQUESTS'
       WHEN query ~* 'INSERT INTO "public"\."order_request_items"' THEN 'REST_DIRECTO_VIEJO_ITEMS'
       ELSE 'OTRO'
     END AS origen,
     left(query, 140) AS query_prefix
   FROM pg_stat_statements
   WHERE query ~* 'pgrst_source.*(create_public_order_request_v1|INSERT INTO "public"\."order_request)'
     AND query NOT LIKE '%pg_stat_statements%'
   ORDER BY origen, calls DESC;
   ```
   - **Criterio de aprobación del gate (`Δ = T1 - T0`):**
     - `Δ calls` en `REST_DIRECTO_VIEJO_ORDER_REQUESTS` y `REST_DIRECTO_VIEJO_ITEMS` = **`0`**.
     - `Δ calls` en `RPC_NUEVO` > `0` (o coherente con `COUNT(*) FROM public.order_requests WHERE created_at >= <T0>`).
     - Como verificación complementaria en Supabase Logs Explorer / `query_logs`, confirmar `0` peticiones `POST /rest/v1/order_requests` o `/rest/v1/clientes` con rol `anon` después de `T0`.
4. **Aprobación explícita tuya:** sin tu OK expreso tras revisar la comparativa `T1 vs T0`, **no se ejecuta `M5`**.

---

## 4. Detalle de Paso 5.1 (`migration repair`) y Advisors (`0028` / Fase 2)

### 4.1 Qué escribió `migration repair` en Producción (`dbltmjhhukhjrhyvurlo`)
Verificado ya ejecutado y comprobado por MCP: no alteró tablas, vistas, funciones ni datos de `public`, `storage` ni `auth`. Creó `supabase_migrations.schema_migrations` e insertó únicamente las **6 filas de metadatos**:

```sql
INSERT INTO supabase_migrations.schema_migrations (version, name, statements)
VALUES
  ('20260127000000', 'baseline_schema', NULL),
  ('20261001000001', 'order_pipeline_omnichannel', NULL),
  ('20261001000002', 'add_referencias_and_public_payment_methods', NULL),
  ('20261005000001', 'add_disponible_to_modificadores', NULL),
  ('20261005000002', 'add_rules_to_modificador_categorias', NULL),
  ('20261006000000', 'reconcile_production_baseline_drift', NULL);
```

### 4.2 Aclaración sobre Advisors Locales vs Oficiales y Excepción `0028` (Pendiente Fase 2)
- Los conteos de advisors reportados en local durante PARADA 2 se calcularon con **consultas SQL custom sobre `pg_catalog`** en [tests/db/f1_verification.sql](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/tests/db/f1_verification.sql) y [supabase/tests/database/f1_tramo_1a.test.sql](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/supabase/tests/database/f1_tramo_1a.test.sql) (`pg_class`, `pg_constraint`, `pg_index`, `pg_proc.proconfig`, `has_function_privilege`), no con `get_advisors` oficial de Supabase Cloud (que se ejecutará sobre producción en el Paso 5).
- **Excepción intencional en Advisor `0028`:** `public.create_public_order_request_v1` es `SECURITY DEFINER` con `GRANT EXECUTE TO anon`, por diseño, para encapsular el alta/actualización de clientes y cálculo de totales sin exponer PII ni permitir escrituras directas en tablas. **Seguirá apareciendo como alerta `0028` en Supabase Cloud y se documenta como excepción intencional aceptada en Fase 1.**
- **Pendiente obligatorio para Fase 2:** incorporar protección **anti-spam / anti-bot** delante de `create_public_order_request_v1` (p. ej. Edge Function con verificación Cloudflare Turnstile / hCaptcha y rate limiting por IP/huella antes de invocar el RPC) para mitigar abuso automatizado del endpoint público anónimo.

---

## 5. Compatibilidad `main` -> BD (`M1..M4`) y Comportamiento de Cola Offline POS

### 5.1 Resumen de compatibilidad durante la transición (`main` -> `M1..M4`)
Las pruebas [tests/db/compat_old_frontend_vs_post_m4.sql](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/tests/db/compat_old_frontend_vs_post_m4.sql) y [tests/e2e/compat_main_frontend_post_m4.mjs](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/tests/e2e/compat_main_frontend_post_m4.mjs) verifican:
1. **Cero llamadas en `main` a `orders_create_v1(text, jsonb)`:** la app solo invoca `orders_create_v1` (7 parámetros) y `accept_order_request` (3 parámetros).
2. **`orders_create_v1` con payload de `main`:** `ProductCustomizerModal` envía `modificador_id` (`CASO 1`: `305.00 == 305.00`); hoy hay `0` ítems/modificadores con `descuento > 0` en prod; `100%` de los 73 modificadores históricos sin ID coinciden con catálogo (`CASO 3`: `190.00 == 190.00`); si llega un nombre inexistente (`CASO 4`) o `disponible = false` (`CASO 5`), `M2` **rechaza explícitamente** con `validation_error / PRODUCT_NOT_AVAILABLE` (**decisión confirmada: nunca cobrar \$0**).
3. **`OrdersService.addItemsToOrder` en `main`:** sigue funcionando tras `M1` porque `order_item_modificadores_modificador_id_fkey` admite `NULL`.
4. **Flujo anónimo viejo de `/menu` en `main`:** sigue operativo durante Tramo 1.A (incluido trigger `generate_request_code()` con `SET search_path = ''`) hasta `M5`.

### 5.2 Comportamiento auditado de Cola Offline y Manejo de Errores RPC en POS (`main` y `release/f1-frontend`)
Auditoria directa sobre [OrdersService](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/src/app/core/services/orders.service.ts), [OrderDatabase](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/src/app/core/services/order-db.service.ts), [NewOrderCart](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/src/app/pages/orders/new-order/cart/cart.ts) y [OrderRequests](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/src/app/pages/orders/order-requests/order-requests.ts):

1. **Envío inmediato en línea (`createNewOrder()` -> `OrdersService.createOrder()`):**
   - Primero guarda el DTO en IndexedDB (`nordikos-orders-db`) con `status: 'pending'`.
   - Si `M2` responde `{ status: 'validation_error', error_code: 'PRODUCT_NOT_AVAILABLE' }` (HTTP 200 de PostgREST, `error = null`), `createOrder()` **no** llama `markSynced` ni `markFailed` ni elimina la entrada de IndexedDB: el registro queda atrapado en `'pending'` y la función devuelve `res` al carrito.
   - `NewOrderCart.createNewOrder()` cae al `else` y muestra al cajero únicamente un toast genérico **`'Error al crear la orden'`** (no especifica que un producto o modificador está agotado, aunque al menos no limpia el carrito). Al recargar la app (+3 s) o cambiar conectividad, `syncQueue()` volverá a intentar esa orden en segundo plano.
2. **Guardado offline y reintento al reconectar (`syncQueue()`):**
   - Si no hay red o falla el transporte al enviar, `createOrder()` guarda `this.error.set('Se guardó offline...')`, pero **ningún componente en `src/` lee la señal `ordersService.error()`** (comprobado por `git grep`), y además retorna `{ status: 'success', order_id: 0, total: 0 }`, provocando que el carrito muestre toast verde `"Orden #0 creada"`, limpie el carrito y navegue a `/orders/0`.
   - Al volver la red (`window` evento `'online'`) o a los `3000 ms` tras abrir/recargar la app, `syncQueue()` consulta `OrderDatabase.getPending()` —que filtra **`o.status !== 'synced'`** (reintenta tanto `'pending'` como `'failed'`)— y llama `sendToServer(order.payload)`.
   - Cuando `M2` rechaza con `validation_error / PRODUCT_NOT_AVAILABLE`, `sendToServer()` no lanza excepción, el `if (res?.status === 'success' || res?.status === 'conflict')` da `false`, y **no existe rama `else`**:
     - **¿Error visible al cajero?** **NO** (rechazo 100% silencioso: no hay toast, ni banner, ni `logger.error`).
     - **¿Reintento infinito?** No es bucle en caliente de CPU, pero **sí reintenta indefinidamente en cada evento `'online'` y cada recarga/F5 de la app**, porque nunca pasa a `'synced'` (y aunque pasara a `'failed'`, `getPending()` también devuelve `'failed'`).
     - **¿Se pierde la orden?** En IndexedDB queda atascada, pero **operativamente para el cajero sí se pierde del servicio**: el POS ya había confirmado falsamente `"Orden #0 creada"` y vaciado el carrito, y la orden nunca llega a cocina ni avisa al operador.
3. **Aceptación de solicitudes web (`OrderRequests` -> `OrdersRequestsService.acceptRequest()`):**
   - Sí captura `res.error` y lo muestra en toast al cajero (`this.toastService.show(res.error || 'Error al aceptar la solicitud', 'error')`).
4. **Fix mínimo propuesto (pendiente como commit separado, sin aplicar aún):**
   - `OrderDatabase.getPending()`: filtrar únicamente `o.status === 'pending'` (no reintentar `'failed'` automáticamente).
   - `OrdersService.createOrder()` y `syncQueue()`: mapear `res.error_code` (`PRODUCT_NOT_AVAILABLE`, `PAYMENT_METHOD_INVALID`, `SERVICE_TYPE_INVALID`, `SHIFT_INVALID`) a mensajes claros; eliminar o marcar `'failed'` en IndexedDB ante `validation_error` (en envío online inmediato borrar de la cola para que el cajero corrija el carrito en vivo; en `syncQueue()` marcar `'failed'`, loggear y avisar visiblemente por `ToastService`/alerta UI al cajero); evitar retornar falsamente `status: 'success'` cuando la orden quedó solo en cola offline.
   - `NewOrderCart.createNewOrder()`: mostrar el detalle traducido de `error_code` en lugar del genérico `'Error al crear la orden'`.
