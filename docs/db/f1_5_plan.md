# Plan de Fase 1.5 — Endurecimiento de Propina, Edición de Órdenes y Desglose de Tickets

- **Estado:** Propuesta técnica lista para revisión (**sin ejecutar**).
- **Precondición:** Cierre administrativo de Fase 1 (prueba funcional post-`M5` confirmada y PR `feat/bd-f1-blindaje` → `main` mergeado).
- **Rama sugerida al ejecutar:** rama nueva creada desde `main` actualizado (p. ej. `feat/f1-5-pos-propina-tickets`), sin modificar directamente `wip/pos-tickets-modifiers` hasta validar e integrar sus partes útiles.
- **Referencias:** `docs/db/f1_revision_wip_pos_tickets.md` y rama preservada `wip/pos-tickets-modifiers` (`20f8532`).

---

## Objetivo

Resolver tres brechas puntuales detectadas durante la auditoría de Fase 1 y la revisión de `wip/pos-tickets-modifiers` que involucran **dinero, integridad de variantes y presentación de cobro**, antes de rediseñar e iniciar la **Fase 2** (RBAC real + auditoría).

---

## Paquete A — `CHECK (propina >= 0)` y validación de `p_propina` en `orders_create_v1`

### Verificación previa en producción (`dbltmjhhukhjrhyvurlo`, `2026-12-02 22:56` MX)
- `SELECT count(*) FROM public.orders WHERE propina < 0;` → **`0` filas**.
- `SELECT count(*) FROM public.orders WHERE propina IS NULL;` → **`0` filas**.
- `public.orders` actualmente solo tiene `CHECK` sobre `estado_pedido` y `estado_pago`; `orders_create_v1` suma `COALESCE(p_propina, 0)` a `orders.total` sin rechazar valores negativos.

### Commit 1 (BD) — `db(orders): validar propina no negativa en tabla orders y orders_create_v1`
- **Migración SQL (`supabase/migrations/<timestamp>_f1_5_m1_propina_no_negativa.sql`):**
  1. Validar en bloque `DO $$` que no existan filas con `propina < 0` (abortar si apareciera alguna).
  2. Agregar `ALTER TABLE public.orders ADD CONSTRAINT orders_propina_non_negative_check CHECK (propina >= 0);` (y mantener `DEFAULT 0`).
  3. Actualizar `public.orders_create_v1(...)` (conservando `SECURITY DEFINER`, `SET search_path = ''`, autenticación `auth.uid()`, idempotencia y cálculo server-side de `M2`) para rechazar `p_propina < 0` devolviendo `jsonb_build_object('status', 'validation_error', 'error_code', 'INVALID_TIP')` (o `RAISE EXCEPTION`, alineado con el manejo de `validation_error` del POS — recomendado `validation_error` + `INVALID_TIP` para no atascar la cola offline).
- **Rollback (`supabase/rollbacks/rollback_f1_5_m1_propina_no_negativa.sql`):**
  - `ALTER TABLE public.orders DROP CONSTRAINT IF EXISTS orders_propina_non_negative_check;` y restaurar la definición exacta de `orders_create_v1` de `M2`.
- **Pruebas:**
  - Ampliar `pgTAP` (`supabase/tests/database/f1_5_propina.test.sql`): (1) `INSERT`/`UPDATE` directo con `propina = -1` falla por `23514` (`check_violation`); (2) `orders_create_v1` con `p_propina = -10` devuelve `validation_error` (`INVALID_TIP`) sin crear orden; (3) `orders_create_v1` con `p_propina = 0`, `NULL` y `25` persiste correctamente `total = items + propina`.
  - Verificar `supabase db reset`, `supabase db diff` y `supabase test db`.

---

## Paquete B — Fix de `addItemsToOrder` (`variante_id`, `estado`) y bug de `propina` vs `total`

### Problemas confirmados en `main` (`src/app/core/services/orders.service.ts`)
1. `addItemsToOrder()` (líneas 180–183) omite `variante_id` y `estado` al llamar `this.api.insertOrderItem(...)`; al agregar un producto con variantes a una orden existente, se inserta `variante_id = NULL`.
2. `addItemsToOrder()` (líneas 213–217) lee solo `total` (`getOrderTotal`) y calcula `newTotal = Number(orderData.total || 0) + addedTotal`, luego llama `updateOrderTotalAndNote(orderId, newTotal, nota_general, propina)`: si `propina` cambió durante la edición, `orders.propina` se actualiza pero `orders.total` no incorpora la diferencia, descuadrando `orders.total !== SUM(order_items.total) + orders.propina`.
3. En `cart.ts`, `onPropinaInput()` no acota negativos con `Math.max(0, value)`.

### Commit 2 (Frontend POS) — `fix(orders): persistir variante_id y corregir recalculo de total con propina al editar orden`
- **Rescate selectivo desde `wip/pos-tickets-modifiers` (`20f8532`) SIN tocar `parsedModId`, `queued` ni `validation_error`:**
  - `orders.service.ts` (`addItemsToOrder`):
    - Incluir `variante_id: item.variante_id ?? null` y `estado: 'activo'` en `insertOrderItem(...)`.
    - Normalizar `cantidad: Math.max(1, Number(m.cantidad) || 1)` conservando intacto el parseo seguro `parsedModId` de `main` (`557bbb6`).
    - Corregir recálculo de `total`: consultar ítems activos (`getActiveOrderItems(orderId)`) y calcular `newTotal = activeItemsSum + Math.max(0, Number(propina) || 0)` (mismo patrón autoritativo que ya usa `cancelItemFromOrder` en líneas 264–268), eliminando cualquier deriva por edición repetida o cambio de propina.
  - `cart.ts`:
    - Acotar `onPropinaInput()` con `Math.max(0, Number(value) || 0)`.
    - Mapear `INVALID_TIP` en `src/app/core/utils/order-error.utils.ts` (`translateOrderCreateError`).
    - *(Decisión de producto antes de cambiar `propina: 0` en `createNewOrder()`):* hoy `cart.html` línea 191 tiene el campo de propina comentado intencionalmente (`"se gestiona al cobrar en detalle"`). Solo cambiar `propina: 0` → `Math.max(0, Number(this.propina()) || 0)` en `createNewOrder()` si negocio confirma habilitar propina al crear comanda; en todo caso mantener intactas las ramas `queued` y `validation_error` de `main`.
- **Pruebas unitarias (`orders-offline-pos.spec.ts` / nuevo `orders-edit.spec.ts`):**
  - `addItemsToOrder()` envía `variante_id`, `estado: 'activo'` y `modificador_id` saneado (`parsedModId`).
  - `addItemsToOrder()` recalcula `orders.total = suma(items activos) + propina` incluso cuando `propina` cambia (y acota propina negativa a `0`).
  - `translateOrderCreateError('INVALID_TIP')` retorna mensaje legible para el cajero.
  - Regresión: los tests existentes de `queued` y `validation_error` siguen `100% PASS`.

---

## Paquete C — Desglose de precio base vs modificadores en el ticket de cuenta

### Commit 3 (Tickets) — `refactor(tickets): desglosar precio base y modificadores en ticket de cuenta`
- **Implementación:**
  - Crear un helper puro compartido (p. ej. `src/app/features/tickets/domain/utils/item-price-breakdown.utils.ts`) con la fórmula verificada contra `M2`:
    - `modTotal = itemQty * modQty * modUnitPrice`
    - `baseProductTotal = Math.max(0, lineTotal - totalModsCost)`
    - `baseUnitPrice = itemQty > 0 ? baseProductTotal / itemQty : itemUnitPrice`
  - Usarlo tanto en `TicketDocumentBuilder` (`ticket-document.builder.ts`) como en `TicketPrintComponent` (`ticket-print.component.ts` / `.html`), eliminando duplicación.
  - Ajustar `subtotalCalculado` en `TicketDocumentBuilder` a `SUM(p.total + SUM(m.total))` para garantizar que `subtotalCalculado` coincida con el total de ítems.
- **Pruebas unitarias:**
  - Ampliar `src/app/features/tickets/tests/domain/ticket-document.builder.spec.ts` y specs de renderers (`html-ticket.renderer.spec.ts`, `pdf-ticket.renderer.spec.ts`, `escpos.encoder.spec.ts`):
    1. Ítem `cantidad = 1` con 1 modificador (`MOCK_HAMBURGER_ORDER`: total línea `190`, mod `40` → base `150`, subtotal `190`, propina `25`, total `215`).
    2. Ítem `cantidad = 2` con 2 modificadores (`mod.cantidad = 1` y `mod.cantidad = 2`) verificando que no haya doble cobro visual y que la suma de líneas base + modificadores iguale `subtotal`.
    3. Ítem con descuento donde `lineTotal < totalModsCost` (borde defensivo: `baseProductTotal === 0`, nunca negativo).
    4. Comanda de cocina (`KitchenOrderPolicy`): precios siguen ocultos y cantidades de modificadores se muestran sin confusión.

### Commit 4 (Opcional UI detalle) — `feat(orders): mostrar costo de modificadores y total de linea en detalle de orden`
- Integrar los ajustes visuales de `order-detail-items.ts` de `20f8532` (`item.total ?? (item.precio_unitario * item.cantidad)`, formato `1.2-2` y badge con precio de modificador), con prueba unitaria para `cantidad = 1`, `cantidad > 1` e ítem cancelado.

---

## Paquete D — Evaluación: ¿Limpiar a mano los 291 `order_items` históricos con `variante_id` `NULL` o dejarlos como histórico?

### Evidencia forense en producción (`dbltmjhhukhjrhyvurlo`, `2026-12-02 22:56` MX)
- Total de `order_items` de productos con variantes (`id = 51, 78, 79, 81`) con `variante_id IS NULL`: **`291`**.
  - `241` filas entre `2026-04` y `2026-09` (previo a la operación regular con `variante_id`).
  - `50` filas en `2026-10` y `2026-11`; **`0` filas** desde el `2026-11-25` (post-`M2`).
- Prueba de factibilidad de backfill por nombre exacto (`lower(btrim(oi.nombre_producto)) = lower(btrim(p.nombre || ' - ' || pv.nombre))`):
  - **`287` de `291`** tienen coincidencia **única y exacta** (`ambiguous_match_rows = 0`).
  - **`4` de `291`** no tienen coincidencia exacta (`zero_match_rows = 4`, sin formato `' - '` o variante renombrada/eliminada).

### Opciones y tradeoffs

| Opción | Qué implica | Ventajas | Desventajas / Riesgos |
| :--- | :--- | :--- | :--- |
| **Opción 1 (Recomendada): Dejar los `291` registros intactos como histórico** | No ejecutar `UPDATE` sobre `order_items` históricos de órdenes ya cerradas. Corregir únicamente la causa hacia adelante (`addItemsToOrder()` en Paquete B). | Cero riesgo de alterar contabilidad o registros históricos de órdenes cerradas; respeta el principio de snapshot inmutable (`nombre_producto` y `precio_unitario` ya preservan qué se vendió y a qué precio); no deja un parche incompleto (`287/291` vs `4` huérfanos sin match). | Un reporte futuro que agrupe estrictamente por `GROUP BY variante_id` dejaría fuera esas `291` ventas previas a `2026-11-25` (salvo que agrupe por `COALESCE(pv.nombre, oi.nombre_producto)`). |
| **Opción 2 (Alternativa diferida a Fase 3): Backfill determinístico solo sobre los `287` con match exacto 1:1** | Migración idempotente con tabla de auditoría previa que actualice `variante_id` únicamente en las `287` filas con coincidencia única de nombre y producto, dejando `4` filas en `NULL`. | Mejora trazabilidad por FK `variante_id` para reportes analíticos históricos (`v_margenes_productos` en Fase 3). | Modifica registros de órdenes históricas cerradas; si una variante fue renombrada o reutilizada desde abril–septiembre, el vínculo a la fila actual de `producto_variantes` es inferido, no capturado al momento de la venta. |

**Recomendación:** adoptar la **Opción 1** ahora (dejar los `291` registros como histórico y evitar mutaciones innecesarias sobre ventas cerradas) y reevaluar la **Opción 2** únicamente si en Fase 3 los reportes de márgenes por variante realmente requieren esa serie histórica anterior a noviembre de 2026.

---

## Criterio de cierre de Fase 1.5
1. `supabase db reset`, `supabase db diff` y `supabase test db` (pgTAP) en verde en local.
2. `npx ng test --no-watch --browsers=ChromeHeadless` en verde con los nuevos specs de `addItemsToOrder`, `propina` y `TicketDocumentBuilder`.
3. Despliegue controlado de la migración de propina + PR a `main`, verificación en Vercel y recompilación/reinstalación segura del APK.
4. Una vez integrado y verificado en `main`, eliminar la rama `wip/pos-tickets-modifiers` (dejando su SHA `20f8532` anotado en bitácora).
