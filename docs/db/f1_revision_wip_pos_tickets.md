# Revisión Técnica de la Rama `wip/pos-tickets-modifiers` (`20f8532`)

- **Fecha de análisis:** `2026-12-02`
- **Rama auditada (sin modificar):** `wip/pos-tickets-modifiers` (`20f85325cadc8f7958d4205269d7d45187eee837`, creada el `2026-11-21` sobre `db97a79`, antes de los 10 commits de Fase 1 mergeados en `main` `4b0ce17`).
- **Base de referencia productiva:** `dbltmjhhukhjrhyvurlo` (post-`M1..M4`, `1,273` órdenes, `4,163` `order_items`).
- **Regla de esta revisión:** análisis de solo lectura y propuesta de integración en commits pequeños con pruebas; **NO** se aplica ningún cambio sobre `wip/pos-tickets-modifiers` ni sobre `main` todavía.

---

## 1. Resumen Ejecutivo

`wip/pos-tickets-modifiers` (`20f8532`) toca **6 archivos** del POS, detalle de orden y tickets. Contiene **dos correcciones válidas y útiles** (propagación de `variante_id` en `addItemsToOrder` y desglose visual de precio base vs modificadores en tickets/detalle), **un ajuste monetario sensible** (`propina` en `createNewOrder`) y **conflictos directos** contra los cambios de Fase 1 ya mergeados en `main` (`4b0ce17`).

**Conclusión clave:** **NO** debe hacerse `git merge` ni `git cherry-pick` directo de `20f8532` sobre `main`, porque sobrescribiría el manejo de `validation_error`, el estado `queued` offline y el saneamiento de `modificador_id` introducidos en Fase 1 (`557bbb6`, `6720ccc`, `49c634e`). Debe integrarse de forma selectiva en una rama nueva desde `main`, en commits pequeños independientes y con pruebas unitarias propias.

---

## 2. Investigación Forense: ¿Explica `addItemsToOrder()` los 291 `order_items` con `variante_id` en `NULL`?

### 2.1 Evidencia directa en producción (`dbltmjhhukhjrhyvurlo`)

Sobre los 4 productos configurados con `price_type = 'variants'` (`id = 51` *Alitas*, `78` *Tizana Mineral*, `79` *Sodas Italianas*, `81` *Cervezas Elige*):

- Total histórico de `order_items` de esos 4 productos: **`323`**.
- Con `variante_id IS NULL`: **`291`** (`32` con `variante_id IS NOT NULL`).
- Distribución temporal de los `291` registros con `variante_id IS NULL`:
  - **`2026-04` a `2026-09`:** **`241` filas** (`100%` `NULL`, `0` con `variante_id`) — periodo histórico anterior a la adopción efectiva del flujo con `variante_id` en el pipeline de octubre (`2026-10`).
  - **`2026-10`:** **`34` filas** `NULL` vs `5` con `variante_id` (`1` de ellas proveniente de `REQ-%`).
  - **`2026-11` (previo a `M2`):** **`16` filas** `NULL` vs `25` con `variante_id`.
  - **`2026-11-25` a `2026-12-02` (post-`M2` y post-PR #1):** **`0` filas `NULL`** vs `2` en diciembre con `variante_id` poblado.
- En los `50` casos de `2026-10` y `2026-11`:
  - **`50/50`** tienen `nombre_producto LIKE '% - %'` (p. ej. `"Alitas - ..."`, con precio `$90` pese a que `productos.precio = 0` en *Alitas*), lo que demuestra que el usuario sí eligió una variante.
  - Desglose estructural sobre los `291`: `47` fueron el primer ítem de la orden (`id = min(id)`), `244` fueron ítems posteriores, pero **solo `1` fila** ocurrió en una orden que también tenía otro ítem con `variante_id IS NOT NULL`, y `9` provinieron de solicitudes web `REQ-%`.

### 2.2 Veredicto técnico sobre `variante_id` y `estado` en `addItemsToOrder()`

1. **¿Explica `addItemsToOrder()` los 291 registros históricos?** **Parcialmente, pero NO como causa principal del acumulado histórico.** La gran mayoría (`241` de `291`) corresponde a ventas de abril–septiembre de 2026 previas al soporte completo de variantes en el flujo productivo, y las `50` de octubre–noviembre incluyen también ejecuciones desde clientes/bundles anteriores antes de `M2` (`0` ocurrencias desde `2026-11-25`).
2. **¿Es un bug real activo hoy en `main`?** **SÍ.** En `src/app/core/services/orders.service.ts` (`addItemsToOrder()`, líneas 180–183 de `main`), el `insertOrderItem(...)` **omite `variante_id`**. Cada vez que un cajero edita una orden existente y agrega un producto con variantes (*Alitas*, *Tizana*, *Sodas Italianas*, *Cervezas*), la BD inserta `variante_id = NULL` aunque el ítem del carrito sí lo traiga.
3. **Sobre `estado: 'activo'`:** hoy en `public.order_items` (`4,163` filas), **`4,048`** son `'activo'` y **`115`** `'cancelado'` (`0` `NULL`) porque la columna tiene valor por defecto `'activo'`; explicitarlo en `addItemsToOrder()` es benigno pero no crítico.
4. **Cuidado adicional en `addItemsToOrder()`:** `main` (`557bbb6`) ya endureció el parseo de `modificador_id` con validación `Number.isFinite(...)`. El cambio de `20f8532` usa `m.modificador_id ?? m.id ?? null` sin esa guarda, por lo que **debe conservarse el parseo seguro de `main`**, tomando de `20f8532` solo `variante_id: item.variante_id ?? null`, `estado: 'activo'` y `cantidad: Number(m.cantidad) || 1`.

---

## 3. Análisis de `propina` frente a `orders_create_v1` (tras `M2`)

### 3.1 Firma y cálculo actual en `M2` (`20261125003807_f1_m2_funciones_y_rpcs_pos.sql`)

- **Firma:**
  ```sql
  public.orders_create_v1(
    p_cliente_id bigint,
    p_metodo_pago_id bigint,
    p_tipo_servicio_id bigint,
    p_turno_id bigint,
    p_propina numeric,
    p_items jsonb,
    p_client_request_id text
  )
  ```
- **Inserción y cálculo del total:**
  - Al crear la cabecera: `propina = COALESCE(p_propina, 0)`.
  - Al cerrar el cálculo: `UPDATE public.orders SET total = v_items_total + COALESCE(p_propina, 0), estado_pedido = 'confirmado' WHERE id = v_order_id;`.
  - Respuesta JSON: `'total', v_items_total + COALESCE(p_propina, 0)`.

### 3.2 Hallazgos y riesgos monetarios detectados

1. **En producción hay `0` órdenes con `propina > 0` actualmente:** en `src/app/pages/orders/new-order/cart/cart.ts` línea 251, `createNewOrder()` envía `propina: 0` fijo, y en `cart.html` línea 191 el campo de propina está comentado (`"PROPINA: Desactivada temporalmente en carrito (se gestiona al cobrar en detalle)"`).
2. **Ausencia de validación de no-negatividad en BD y en el setter del carrito:**
   - `public.orders` solo tiene restricciones `CHECK` sobre `estado_pedido` y `estado_pago`; **no tiene `CHECK (propina >= 0)`**, y `orders_create_v1` en `M2` tampoco rechaza `p_propina < 0`.
   - En `cart.ts`, `onPropinaInput()` hace `this.propina.set(isNaN(value) ? 0 : value)` sin acotar con `Math.max(0, value)` (depende solo de `Validators.min(0)` del formulario). Si llegara una propina negativa al RPC, reduciría `orders.total`.
3. **Bug latente en `addItemsToOrder()` al editar una orden con propina:**
   - En `orders.service.ts` líneas 216–217 (`main`), `newTotal = Number(orderData.total || 0) + addedTotal`, y luego `updateOrderTotalAndNote(orderId, newTotal, nota_general, propina)`. Si la propina cambia al editar una orden existente, sobrescribe `orders.propina` sin ajustar el delta en `orders.total`, descuadrando `orders.total` respecto a `SUM(order_items.total) + propina`.
4. **Impacto en `itemsToSave` de `cart.ts` (`20f8532`):**
   - `orders_create_v1` (M2) recalcula precios desde `productos`/`producto_variantes`/`modificadores`, por lo que `precio_unitario` y `total` enviados desde el cliente no alteran el cobro en servidor, pero normalizarlos en `itemsToSave` evita guardar totales desactualizados en IndexedDB cuando el POS trabaja sin conexión.

---

## 4. Análisis Archivo por Archivo de `wip/pos-tickets-modifiers` (`20f8532`)

| Archivo en `20f8532` | Cambio concreto | Riesgo | Diagnóstico y veredicto |
| :--- | :--- | :---: | :--- |
| `src/app/core/services/orders.service.ts` | Agrega `variante_id: item.variante_id ?? null`, `estado: 'activo'` y `cantidad: m.cantidad \|\| 1` en `addItemsToOrder()`. | **Medio** *(conflicto con Fase 1 si se aplica entero)* | **Rescatar parcialmente.** Corrige bug real de `variante_id` omitido al editar órdenes. Mantener intactos `parsedModId`, `validation_error` y estado `queued` de `main`. |
| `src/app/pages/orders/new-order/cart/cart.ts` | En `createNewOrder()`: arma `itemsToSave` (`unitPrice`, `lineTotal`) y cambia `propina: 0` por `propina: this.propina() \|\| 0`. | **Alto** *(dinero + conflicto directo con manejo `queued`/`validation_error` de `main`)* | **Rescatar solo con guardas.** Sanitizar `Math.max(0, Number(this.propina()) \|\| 0)` y alinear con regla de negocio de propina en carrito vs cobro en detalle (hoy input comentado en `cart.html`). Nunca pisar el manejo de `queued`/`validation_error` de `main`. |
| `src/app/features/tickets/domain/builders/ticket-document.builder.ts` | Calcula `modTotal = itemQty * modQty * modUnitPrice`, `baseProductTotal = Math.max(0, lineTotal - totalModsCost)` y suma `p.total + modsSum` en `subtotalCalculado`. | **Medio–Alto** *(dinero visible en ticket de cuenta)* | **Rescatar con verificación de tests y borde `cantidad > 1`.** Coincide con el almacenamiento real de `M2` (`order_item_modificadores.cantidad` es por unidad de producto y `order_items.total` ya incluye modificadores; existen `3` ítems históricos con `cantidad > 1` y modificadores). Revisar `ticket-document.builder.spec.ts` y renderers HTML/PDF/ESC-POS para asegurar que no se rompan aserciones ni se duplique la multiplicación de `mod.quantity` en el texto impreso. |
| `src/app/features/tickets/components/ticket-print.component.ts` y `.html` | Agrega `getItemBaseTotal(item)` y multiplica precio del modificador por `(mod.cantidad \|\| 1) * (item.cantidad \|\| 1)` en vista de cuenta. | **Medio** *(duplicación de lógica con `TicketDocumentBuilder`)* | **Rescatar y unificar.** Resuelve la misma confusión visual en el componente legacy de impresión, pero conviene extraer un helper puro compartido con `TicketDocumentBuilder` para evitar que dos pantallas diverjan en redondeos o desgloses. |
| `src/app/pages/orders/order-detail/components/order-detail-items/order-detail-items.ts` | Muestra `(+$XX.XX)` en cada badge de modificador, usa `item.total ?? (item.precio_unitario * item.cantidad)` y formatea `precio_unitario` con `number:'1.2-2'`. | **Bajo** *(solo presentación)* | **Rescatar.** Mejora claridad para el cajero. Verificar si para `cantidad > 1` el badge de modificador debe indicar precio unitario o subtotal multiplicado por `item.cantidad`. |

---

## 5. Plan de Integración Propuesto (Commits Pequeños y Independientes de `M5`)

*(Ejecutar **después** de cerrar Fase 1 / `M5`, en una rama nueva creada desde `main`, p. ej. `fix/pos-variants-and-ticket-modifiers`; sin modificar ni borrar `wip/pos-tickets-modifiers` hasta confirmar que todo fue integrado y validado.)*

1. **Commit 1 — `fix(orders): persistir variante_id y cantidad normalizada en addItemsToOrder`**
   - Actualizar únicamente `addItemsToOrder()` en `orders.service.ts` para incluir `variante_id: item.variante_id ?? null`, `estado: 'activo'` y `cantidad: Number(m.cantidad) || 1`, preservando `parsedModId` y la lógica offline de `main`.
   - **Pruebas unitarias:** spec verificando payload de `insertOrderItem` con y sin `variante_id`, y `insertOrderItemModifiers` con `modificador_id` válido/nulo y `cantidad` default `1`.
2. **Commit 2 — `refactor(tickets): extraer calculo de desglose base y modificadores para tickets`**
   - Crear un helper puro compartido (p. ej. `calculateOrderItemPriceBreakdown`) y aplicarlo en `TicketDocumentBuilder` y `TicketPrintComponent`.
   - **Pruebas unitarias:** ampliar `ticket-document.builder.spec.ts`, `escpos.encoder.spec.ts`, `html-ticket.renderer.spec.ts` y `pdf-ticket.renderer.spec.ts` cubriendo: (a) `cantidad = 1` con 1 y 2 modificadores, (b) `cantidad > 1` con modificadores (`mod.cantidad = 1` y `> 1`), (c) ítem con descuento donde `baseProductTotal` no debe ser negativo, (d) invariante `SUM(baseProductTotal + modsTotal) === subtotalCalculado` y `subtotalCalculado + propina === order.total`.
3. **Commit 3 — `feat(orders): mostrar precio de modificadores y total de linea en detalle de orden`**
   - Aplicar los ajustes de presentación en `order-detail-items.ts` (mostrando `item.total ?? (item.precio_unitario * item.cantidad)`, formato `1.2-2` y badge de precio en modificadores con aclaración clara cuando `cantidad > 1`).
   - **Pruebas unitarias:** spec del componente con ítem simple, ítem con modificadores y `cantidad > 1`, e ítem cancelado.
4. **Commit 4 — `fix(orders): sanitizar propina y alinear calculo de total en carrito y edicion`** *(solo si negocio confirma habilitar propina en creación de orden)*
   - Pasar `propina: Math.max(0, Number(this.propina()) || 0)` y `itemsToSave` en `createNewOrder()` de `cart.ts`, corregir `onPropinaInput()` para impedir negativos, y corregir el recálculo de `newTotal` en `addItemsToOrder()` cuando cambia la propina.
   - Evaluar en Fase 2/3 agregar `CHECK (propina >= 0)` en `public.orders` y validación explícita `p_propina < 0` en `orders_create_v1`.
   - **Pruebas unitarias:** specs de `NewOrderCart` y `OrdersService` cubriendo `propina = 0`, `propina > 0`, intento de `propina < 0` y preservación de `queued`/`validation_error`.
5. **Cierre:** verificar `npx ng test --no-watch --browsers=ChromeHeadless` y `npm run build` en verde, abrir PR hacia `main`, y recién después eliminar `wip/pos-tickets-modifiers`.
