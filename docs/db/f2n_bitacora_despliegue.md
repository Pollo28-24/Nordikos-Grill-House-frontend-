# Bitácora de Implementación y Despliegue — Fase 2: Cajas, Arqueo Ciego, Split Bill y Antifraude

**Rama de trabajo:** `feat/f2-cajas-arqueo-split-bill` (creada desde `main` @ `7573230`)  
**Proyecto Supabase:** `Nordikos_Grill_House` (`dbltmjhhukhjrhyvurlo`)  
**Fecha de corte:** 2026-12-08  

---

## 1. Decisiones de Arquitectura Aplicadas (Opción A)

1. **Cajas Operativas Configurables (`public.cajas` + `public.turnos_caja`)**
   - Seed base con `CAJA-01` (`Caja Principal`) y alta/edición/activación desde UI gerencial vía `gestionar_caja_v1` (p. ej. `BARRA-01`).
   - Índice único parcial (`idx_turnos_caja_un_abierto_por_caja`) que impide más de un turno `'abierto'` simultáneo por `caja_id`, y restricción por operador activo para no abrir dos turnos propios a la vez.

2. **Obligatoriedad de Turno de Caja Abierto en Todo Cobro (`registrar_pago_orden_v1` y `cobrar_ordenes_masivo_v1`)**
   - Aplica indistintamente a **Efectivo**, **Tarjeta** y **Transferencia**.
   - `mesero` y `cajero` solo pueden imputar cobros a su propio `turno_caja` abierto (`SHIFT_REQUIRED` / `SHIFT_NOT_OWNED`).
   - `admin` y `gerente` pueden usar su turno propio, indicar `p_turno_caja_id` o resolver automáticamente cuando exista exactamente un turno abierto en la sucursal (`SHIFT_SELECTION_REQUIRED` si existen múltiples).

3. **Cobro Masivo en Comandas y Flujo Rápido POS**
   - Se conserva el cobro masivo en `/orders/by-service` conectado a `cobrar_ordenes_masivo_v1` (emite 1 fila en `pagos_pedido` por cada orden pendiente elegible y omite órdenes `'parcial'` para liquidarlas desde `/orders/:id`).
   - Botón opcional **"Crear y Cobrar en Caja"** en `/orders/new` (`NewOrderCart`) que crea/actualiza la orden y navega a `/orders/:id?openPayment=1` para abrir `PaymentCheckoutModal` de inmediato.

4. **Split Bill Equitativo, Pago Mixto, Descuentos y Antifraude**
   - Pagos múltiples acumulan `orders.total_pagado` (estado `'parcial'` hasta cubrir `neto_consumo = MAX(0, subtotal - total_descuentos)`).
   - `orders.propina` se reconcilia con la suma de propinas en `pagos_pedido`.
   - Descuentos y cortesías (`descuentos_pedido`), anulación de pagos/descuentos, egresos sensibles de caja y cancelación/reembolso de órdenes pagadas/parciales/entregadas quedan auditados en `registros_auditoria` y protegidos por PIN aislado en `privado.pines_supervisor` (`extensions.crypt` + lockout a los 5 intentos fallidos por 5 minutos).

---

## 2. Inventario de Migraciones y Rollbacks

| Orden | Archivo | Rollback Idempotente | Estado Local |
|------:|---------|----------------------|--------------|
| 32 | `supabase/migrations/20261208090000_f2n_m1_cajas_turnos_pagos_descuentos_y_pines.sql` | `supabase/rollbacks/rollback_f2n_m1_cajas_turnos_pagos_descuentos_y_pines.sql` | Aplicado y revertido x2 (`COMMIT`) |
| 33 | `supabase/migrations/20261208093000_f2n_m2_rpcs_caja_split_bill_y_antifraude.sql` | `supabase/rollbacks/rollback_f2n_m2_rpcs_caja_split_bill_y_antifraude.sql` | Aplicado y revertido x2 (`COMMIT`) |
| 34 | `supabase/migrations/20261208100000_f2n_m3_vistas_y_consultas_financieras_seguras.sql` | `supabase/rollbacks/rollback_f2n_m3_vistas_y_consultas_financieras_seguras.sql` | Aplicado y revertido x2 (`COMMIT`) |

### Respaldos Remotos Pre-Fase 2 (no versionados en Git)
- `backups/20261208_pre_f2_schema.sql` (242,080 bytes — código 0)
- `backups/20261208_pre_f2_data.sql` (988,829 bytes — código 0)

---

## 3. Puertas de Verificación Ejecutadas

- **`npx supabase db reset --yes`**: 34/34 migraciones + `seed.sql` aplicados limpiamente.
- **`psql` Rollback Idempotency (x2 consecutivos)**: `rollback_f2n_m3`, `rollback_f2n_m2` y `rollback_f2n_m1` finalizaron en `COMMIT` en ambas pasadas con `-v ON_ERROR_STOP=1`.
- **`npx supabase test db` (`pgTAP`)**: `12/12` archivos, **`381/381 PASS`** (`f2n_cajas_pagos_y_antifraude.test.sql`: 53/53 PASS, `f1n_sec02_rbac_ordenes.test.sql`: 86/86 PASS).
- **`npm run supabase:types`**: `database.types.ts` regenerado con las tablas, vistas y 17 RPCs nuevas (`exit 0`).
- **`npx ngc --noEmit -p tsconfig.app.json`**: `exit 0`.
- **`npx tsc --noEmit -p tsconfig.spec.json`**: `exit 0`.
- **`npx ng test --no-watch --browsers=ChromeHeadless --progress=false`**: **`158/158 SUCCESS`** (sin fallos ni pruebas omitidas).

---

## 4. Pasos de Promoción Remota (Pendientes tras PR)

1. Abrir Pull Request desde `feat/f2-cajas-arqueo-split-bill` hacia `main` y revisar Preview de Vercel.
2. En el proyecto vinculado `dbltmjhhukhjrhyvurlo`: ejecutar `npx supabase db push --remote` para aplicar las migraciones `F2N-M1`, `F2N-M2` y `F2N-M3` en producción (respaldado previamente en `backups/20261208_pre_f2_*`).
3. Ejecutar validación de seguridad Supabase Advisors (`0001/0006/0008/0011` en 0 issues).
4. Mergear PR a `main` y confirmar que el primer `admin`/`gerente` configure su **PIN POS** desde `/mi-perfil` → **Seguridad** y abra `CAJA-01` desde `/cash-register`.
