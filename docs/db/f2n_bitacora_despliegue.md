# Bitácora de Implementación y Despliegue — Fase 2: Cajas, Arqueo Ciego, Split Bill y Antifraude

**Rama de implementación:** `feat/f2-cajas-arqueo-split-bill` → **PR `#16` mergeado a `main`** (`9e2dfaa`, base previa `7573230`)  
**Proyecto Supabase:** `Nordikos_Grill_House` (`dbltmjhhukhjrhyvurlo`)  
**Producción Vercel:** `dpl_9xP6pUMizrVcpRyxC1j6pAgWMJwY` (**`READY`** en `https://nordikos-grill-house-frontend.vercel.app`)  
**Fecha de cierre en producción:** 2026-12-09  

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
- `backups/20261209_pre_f2_schema.sql` (242,080 bytes — respaldo fresco inmediatamente anterior a `db push`, código 0)
- `backups/20261209_pre_f2_data.sql` (1,030,868 bytes — respaldo fresco con `1,319` órdenes hasta `2026-12-09 04:55:06Z`, código 0)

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

## 4. Promoción y Verificación en Producción (Completadas 2026-12-09)

1. **GitHub PR `#16` + Preview Vercel**:
   - Rama `feat/f2-cajas-arqueo-split-bill` subida y validada en Preview (`dpl_3As2rDvUpgvbC9ZfCwqdBGD25vfE` → `READY`).
   - PR `#16` mergeado a `main` (`9e2dfaad33def5b568dc07583e59087a1c4f04e8`).
2. **Supabase Producción (`dbltmjhhukhjrhyvurlo`)**:
   - `npx supabase db push --remote --dry-run` confirmó exactamente las 3 migraciones pendientes (`20261208090000`, `20261208093000`, `20261208100000`).
   - `npx supabase db push --remote --yes`: aplicado en limpio; `npx supabase migration list --remote` confirma **`34/34` migraciones sincronizadas**.
   - **Advisors (`supabase_mcp:get_advisors` `security` y `performance`)**: `0` issues críticos/error; `0001_unindexed_foreign_keys = 0`, `0006 = 0`, `0008 = 0`, `0011 = 0` (avisos esperados: `0028 = 1`, `0029 = 37`, `auth_leaked_password_protection = 1`, `0005_unused_index = 43` en tablas/índices recién creados).
   - **Semillas e invariantes en vivo**: `cajas = 1` (`CAJA-01`), `cuentas_financieras = 3`, `categorias_movimiento_caja = 4`, `orders` con backfill `subtotal > 0` (`1,312`), `auth_can_select_pines = false`, `anon_can_select_turnos_caja = false`, `auth_can_insert_pagos = false`.
   - **Smoke transaccional en producción (subtransacción revertida sin datos residuales)**: `estado_mi_pin_supervisor_v1` → `abrir_turno_caja_v1` → `orders_create_v1` → `registrar_pago_orden_v1` (`cambio_total: 10`) → `cerrar_turno_caja_v1` (`cerrado_ok`); conteo posterior inalterado (`orders = 1319`, `turnos_caja = 0`).
3. **Vercel Producción**:
   - Deployment `dpl_9xP6pUMizrVcpRyxC1j6pAgWMJwY` (`main` @ `9e2dfaa`) en estado **`READY`** bajo `https://nordikos-grill-house-frontend.vercel.app`.

---

## 5. Acciones Operativas del Dueño y Siguiente Fase (Fase 3)

- **Operación inicial recomendada en Producción:**
  1. Entrar como `admin` a `/mi-perfil` → **Seguridad** y configurar el **PIN POS** de 4 a 6 dígitos.
  2. Entrar a `/cash-register` y abrir `CAJA-01` antes del primer cobro en POS (`Opción A` activa en todos los canales).
  3. **APK Android (cuando se requiera actualizar dispositivo físico):** ejecutar `npm run build`, `npx cap sync android` y compilar el nuevo APK desde `android/`.
- **Qué sigue en el roadmap (`docs/db/plan_maestro_escalamiento/04_FASE_3_SALONES_MESAS_QR_KDS_COCINA_Y_COLA_IMPRESION.md`):**
  - **Fase 3 (Salones, Mesas QR, KDS y Cola de Impresión)**: tablas `zonas`, `mesas` con `token_qr`, `estaciones_cocina` (`Parrilla`, `Cocina Caliente`, `Barra`), estados KDS por `order_items`, cola transaccional en `public.tickets` (`FOR UPDATE SKIP LOCKED` + `supabase_realtime`) conectada a `TicketService` (`impreso = true`), y vistas `/tables` + `/kds`.
