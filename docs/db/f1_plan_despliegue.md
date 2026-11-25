# Plan de Despliegue a Producción — Fase 1 (Blindaje Inmediato)

- **Proyecto destino:** `Nordikos_Grill_House` (`dbltmjhhukhjrhyvurlo`, PostgreSQL 17.6.1.063, `us-east-2`)
- **Rama de trabajo:** `feat/bd-f1-blindaje`
- **Estado de este plan:** **PENDIENTE DE APROBACIÓN EN PARADA 2** *(PROHIBIDO ejecutar comandos con `--remote` / `--linked` antes de autorización explícita del usuario)*.

---

## 1. Prerrequisitos Obligatorios Antes de Tocar Producción

1. **Verificación de `supabase/.temp/project-ref`:**
   - Confirmar que `supabase/.temp/project-ref` contiene `dbltmjhhukhjrhyvurlo` (`Nordikos_Grill_House`, organización `gymlkbhtfpqugbrydizi`) y **nunca** `wpwjtbnvfmykdbdeeqap`.
2. **Respaldo Completo de Esquema y Datos de Producción (Bloqueante antes de M1 y M1b):**
   - **Obligatorio** verificar que existen en `backups/` (ruta ignorada por `.gitignore`) los 3 archivos de respaldo antes de aplicar cualquier migración que modifique datos (`M1` pone `producto_id = NULL` en 43 `order_items` huérfanos; `M1b` mueve `motivo_cancelacion` a `nota_general` en 29 `orders` no canceladas):
     - `backups/20261124_prod_schema.sql` (DDL completo productivo).
     - `backups/20261124_prod_catalogs_data.sql` (datos de catálogos sin PII).
     - **`backups/20261124_prod_full_data.sql`** (volcado completo de datos de producción generado directamente por el propietario del proyecto; no debe regenerarse ni sobrescribirse sin orden explícita).
   - Comprobación en PowerShell antes del despliegue:
     ```powershell
     Get-Item backups/20261124_prod_schema.sql, backups/20261124_prod_catalogs_data.sql, backups/20261124_prod_full_data.sql | Select-Object Name, Length, LastWriteTime
     ```
     *(Si `backups/20261124_prod_full_data.sql` no existe o tiene longitud 0, ABORTAR el despliegue).*
3. **Re-verificación de Paridad Pre-Push (Solo Lectura):**
   - Ejecutar `tests/db/verify_baseline_equivalence.sql` contra producción en modo `SELECT` para confirmar que las 8 huellas MD5 y los conteos de filas afectadas (`43` huérfanos en `order_items`, `29` órdenes con `motivo_cancelacion` inconsistente, `0` filas en `operation_queue`) no han cambiado desde la auditoría.

---

## 2. Paso A — Sincronización del Historial de Línea Base (`migration repair`)

### 2.1 Por qué es necesario
En producción (`dbltmjhhukhjrhyvurlo`), las 20 tablas, funciones y políticas de las 6 migraciones de línea base (`20260127000000` a `20261006000000`) **ya existen**, pero fueron creadas desde el SQL Editor del Dashboard, por lo que el esquema `supabase_migrations` no existe en producción (`list_migrations` devuelve `[]`).

Si se ejecutara `supabase db push --remote` directamente sin reparar el historial, la CLI intentaría re-ejecutar las 6 migraciones base sobre objetos ya existentes. Por ello, las **6 migraciones de línea base** deben marcarse primero como `applied` en la tabla de historial remota.

### 2.2 Comando Exacto (en Supabase CLI v3.4.0, donde el default es local y `--remote` apunta al proyecto vinculado)
```powershell
npx supabase migration repair --remote --status applied 20260127000000 20261001000001 20261001000002 20261005000001 20261005000002 20261006000000
```

### 2.3 ¿Qué escribe exactamente este comando en Producción?
No ejecuta ningún DDL ni DML sobre el esquema `public`, `storage` ni `auth`. Únicamente inicializa (si no existe) y escribe en la tabla de metadatos `supabase_migrations.schema_migrations`:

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

### 2.4 Verificación inmediata tras `migration repair`
```powershell
npx supabase migration list --remote
```
- **Resultado esperado:** Las 6 versiones base (`20260127000000` .. `20261006000000`) aparecen sincronizadas en `Local` y `Remote`, mientras que únicamente las migraciones nuevas de Fase 1 (`M1`, `M1b`, `M2`, `M3`, `M4`, etc.) aparecen pendientes en la columna `Remote`.

---

## 3. Paso B — Previsualización (`--dry-run`) y Aplicación de Migraciones de Fase 1 (`db push --remote`)

1. **Simulación en seco (`--dry-run`, cero escrituras):**
   ```powershell
   npx supabase db push --remote --dry-run --skip-vault
   ```
   - Confirmar que la lista de migraciones que la CLI planea aplicar contiene **únicamente** las migraciones nuevas de Fase 1 (y ninguna de las 6 migraciones base).
2. **Aplicación de Tramo 1.A (`M1`, `M1b`, `M2`, `M3`, `M4`):**
   ```powershell
   npx supabase db push --remote --skip-vault
   ```
3. **Verificación Post-Push en Producción:**
   - Ejecutar las consultas de verificación de `tests/db/` y `get_advisors(security)` / `get_advisors(performance)`.
   - Verificar los 43 `order_items` saneados y las 29 `orders` normalizadas contra los IDs documentados en `docs/db/f1_datos_afectados.md`.

---

## 4. Procedimiento de Rollback en Producción

### 4.1 Rollback del Paso A (`migration repair` de las 6 migraciones base)
Si se desea revertir únicamente el registro de historial de las 6 migraciones base antes de aplicar cambios:
```powershell
npx supabase migration repair --remote --status reverted 20260127000000 20261001000001 20261001000002 20261005000001 20261005000002 20261006000000
```
*(Esto ejecuta `DELETE FROM supabase_migrations.schema_migrations WHERE version IN (...)` sin tocar ningún objeto de `public`).*

### 4.2 Rollback del Paso B (Migraciones de Fase 1: `M1`, `M1b`, `M2`, `M3`, `M4`)
Cada migración de Fase 1 cuenta con su script de reversión transaccional en `supabase/rollbacks/`:
1. **Reversión de esquema/objetos (`M4` -> `M3` -> `M2` -> `M1b` -> `M1`):**
   - Ejecutar en orden inverso los scripts de `supabase/rollbacks/` y marcar sus versiones como `reverted` con `npx supabase migration repair --remote --status reverted <version>`.
2. **Restauración exacta de datos modificados por `M1` (43 `order_items`) y `M1b` (29 `orders`):**
   - Los IDs y valores previos (`producto_id` huérfano original en `M1`, o separación de `motivo_cancelacion` en `M1b`) están respaldados en `docs/db/f1_datos_afectados.md` y en el dump completo `backups/20261124_prod_full_data.sql`.
   - En note de `M1`: para restaurar los `producto_id` huérfanos originales si fuera necesario, primero se debe hacer `ALTER TABLE public.order_items DROP CONSTRAINT IF EXISTS order_items_producto_id_fkey;` y luego ejecutar el `UPDATE` inverso incluido en `supabase/rollbacks/`.
