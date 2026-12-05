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
