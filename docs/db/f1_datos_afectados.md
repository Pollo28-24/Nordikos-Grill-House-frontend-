# Registro de IDs de Datos Afectados — Fase 1 (Cero PII)

- **Proyecto:** `Nordikos_Grill_House` (`dbltmjhhukhjrhyvurlo`)
- **Fecha de verificación pre-migración:** `2026-11-24`
- **Política de privacidad:** Este documento contiene **exclusivamente identificadores numéricos (`id`, `order_id`, `producto_id`) y estados operativos**. No incluye nombres, teléfonos, direcciones ni textos libres de clientes.

---

## 1. Migración M1 — `public.order_items` con `producto_id` huérfano (`SET producto_id = NULL`)

### 1.1 Consulta de diagnóstico (Solo Lectura)
```sql
SELECT oi.id AS order_item_id, oi.order_id, oi.producto_id AS orphan_producto_id
FROM public.order_items oi
WHERE oi.producto_id IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM public.productos p WHERE p.id = oi.producto_id)
ORDER BY oi.id;
```

### 1.2 Conteo verificado
- **Producción (`dbltmjhhukhjrhyvurlo`):** **`43` filas** (coincide 100% con `00_estado_actual.md`).
- **Entorno Local (`supabase/seed.sql`):** **`43` filas** (`order_item_id` del `1` al `43`, con `orphan_producto_id = 9999`).
- **Huérfanos en `order_items.variante_id`:** `0` filas en producción y `0` en local.
- **Huérfanos en `order_item_modificadores.modificador_id`:** `0` filas en producción y `0` en local.

### 1.3 Tabla completa de los 43 IDs en Producción (para auditoría y rollback exacto)

| # | `order_item_id` | `order_id` | `orphan_producto_id` (antes de M1) | `producto_id` (después de M1) |
| :---: | :---: | :---: | :---: | :---: |
| 1 | `1` | `4` | `30` | `NULL` |
| 2 | `2` | `4` | `10` | `NULL` |
| 3 | `3` | `4` | `21` | `NULL` |
| 4 | `4` | `5` | `30` | `NULL` |
| 5 | `5` | `5` | `10` | `NULL` |
| 6 | `6` | `5` | `21` | `NULL` |
| 7 | `7` | `5` | `2` | `NULL` |
| 8 | `8` | `5` | `2` | `NULL` |
| 9 | `9` | `6` | `35` | `NULL` |
| 10 | `10` | `6` | `3` | `NULL` |
| 11 | `11` | `7` | `1` | `NULL` |
| 12 | `12` | `8` | `1` | `NULL` |
| 13 | `13` | `8` | `2` | `NULL` |
| 14 | `14` | `9` | `21` | `NULL` |
| 15 | `15` | `10` | `10` | `NULL` |
| 16 | `16` | `26` | `21` | `NULL` |
| 17 | `17` | `27` | `21` | `NULL` |
| 18 | `18` | `28` | `1` | `NULL` |
| 19 | `19` | `29` | `36` | `NULL` |
| 20 | `20` | `30` | `10` | `NULL` |
| 21 | `21` | `31` | `1` | `NULL` |
| 22 | `22` | `32` | `10` | `NULL` |
| 23 | `26` | `32` | `30` | `NULL` |
| 24 | `27` | `32` | `30` | `NULL` |
| 25 | `28` | `31` | `1` | `NULL` |
| 26 | `29` | `33` | `1` | `NULL` |
| 27 | `30` | `33` | `36` | `NULL` |
| 28 | `31` | `33` | `37` | `NULL` |
| 29 | `32` | `34` | `10` | `NULL` |
| 30 | `33` | `35` | `71` | `NULL` |
| 31 | `37` | `37` | `71` | `NULL` |
| 32 | `39` | `39` | `71` | `NULL` |
| 33 | `49` | `44` | `71` | `NULL` |
| 34 | `70` | `53` | `71` | `NULL` |
| 35 | `75` | `56` | `58` | `NULL` |
| 36 | `80` | `57` | `71` | `NULL` |
| 37 | `84` | `58` | `71` | `NULL` |
| 38 | `86` | `59` | `71` | `NULL` |
| 39 | `112` | `62` | `71` | `NULL` |
| 40 | `113` | `63` | `71` | `NULL` |
| 41 | `129` | `65` | `58` | `NULL` |
| 42 | `1141` | `358` | `97` | `NULL` |
| 43 | `1634` | `506` | `97` | `NULL` |

*(Nota: En las 43 filas se preservan intactos los snapshots históricos `nombre_producto`, `cantidad`, `precio_unitario` y `total`).*

---

## 2. Migración M1 — Verificación de `public.operation_queue` y `public.producto_modificadores`

- **`public.operation_queue`:**
  - Filas en producción: **`0`**
  - Filas en local: **`0`**
  - Referencias en `src/` o `supabase/`: **`0`**
- **`public.producto_modificadores`:**
  - Filas totales en producción: **`143`**
  - Filas con `producto_id IS NULL OR modificador_id IS NULL`: **`0`**
  - Pares `(producto_id, modificador_id)` duplicados: **`0`**

---

## 3. Migración M1b — `public.orders` con `motivo_cancelacion` inconsistente (`estado_pedido <> 'cancelado'`)

### 3.1 Consulta de diagnóstico previa (Solo Lectura, sin PII)
```sql
SELECT
  o.id AS order_id,
  o.numero_orden,
  o.estado_pedido,
  o.estado_pago,
  (o.nota_general IS NOT NULL AND btrim(o.nota_general) <> '') AS tiene_nota_general_previa
FROM public.orders o
WHERE o.motivo_cancelacion IS NOT NULL
  AND btrim(o.motivo_cancelacion) <> ''
  AND o.estado_pedido <> 'cancelado'
ORDER BY o.id;
```

### 3.2 Conteo verificado
- **Producción (`dbltmjhhukhjrhyvurlo`):** **`29` filas** (coincide 100% con `00_estado_actual.md`).
- **Entorno Local (`supabase/seed.sql`):** **`29` filas** (`order_id` del `1` al `29`, con `tiene_nota_general_previa = true` en `1..10` y `false` en `11..29`; más `5` órdenes genuinamente canceladas `30..34` que NO se tocan).

### 3.3 Tabla completa de los 29 IDs en Producción

| # | `order_id` | `numero_orden` | `estado_pedido` | `estado_pago` | `tiene_nota_general_previa` | Acción de M1b |
| :---: | :---: | :---: | :---: | :---: | :---: | --- |
| 1 | `67` | `2` | `entregado` | `pendiente` | `true` | Concatena/conserva en `nota_general` y limpia `motivo_cancelacion = NULL` |
| 2 | `70` | `1` | `entregado` | `pagado` | `false` | Mueve `motivo_cancelacion` -> `nota_general` y limpia `motivo_cancelacion = NULL` |
| 3 | `82` | `1` | `entregado` | `pagado` | `false` | Mueve `motivo_cancelacion` -> `nota_general` y limpia `motivo_cancelacion = NULL` |
| 4 | `83` | `2` | `entregado` | `pagado` | `false` | Mueve `motivo_cancelacion` -> `nota_general` y limpia `motivo_cancelacion = NULL` |
| 5 | `110` | `2` | `entregado` | `pagado` | `true` | Concatena/conserva en `nota_general` y limpia `motivo_cancelacion = NULL` |
| 6 | `111` | `4` | `entregado` | `pagado` | `true` | Concatena/conserva en `nota_general` y limpia `motivo_cancelacion = NULL` |
| 7 | `112` | `6` | `entregado` | `pagado` | `true` | Concatena/conserva en `nota_general` y limpia `motivo_cancelacion = NULL` |
| 8 | `113` | `8` | `entregado` | `pagado` | `true` | Concatena/conserva en `nota_general` y limpia `motivo_cancelacion = NULL` |
| 9 | `114` | `10` | `entregado` | `pagado` | `true` | Concatena/conserva en `nota_general` y limpia `motivo_cancelacion = NULL` |
| 10 | `121` | `1` | `entregado` | `pagado` | `false` | Mueve `motivo_cancelacion` -> `nota_general` y limpia `motivo_cancelacion = NULL` |
| 11 | `122` | `2` | `entregado` | `pagado` | `false` | Mueve `motivo_cancelacion` -> `nota_general` y limpia `motivo_cancelacion = NULL` |
| 12 | `125` | `5` | `entregado` | `pagado` | `false` | Mueve `motivo_cancelacion` -> `nota_general` y limpia `motivo_cancelacion = NULL` |
| 13 | `128` | `8` | `entregado` | `pagado` | `false` | Mueve `motivo_cancelacion` -> `nota_general` y limpia `motivo_cancelacion = NULL` |
| 14 | `144` | `1` | `entregado` | `pagado` | `false` | Mueve `motivo_cancelacion` -> `nota_general` y limpia `motivo_cancelacion = NULL` |
| 15 | `150` | `4` | `entregado` | `pagado` | `false` | Mueve `motivo_cancelacion` -> `nota_general` y limpia `motivo_cancelacion = NULL` |
| 16 | `151` | `5` | `entregado` | `pagado` | `false` | Mueve `motivo_cancelacion` -> `nota_general` y limpia `motivo_cancelacion = NULL` |
| 17 | `166` | `1` | `entregado` | `pagado` | `true` | Concatena/conserva en `nota_general` y limpia `motivo_cancelacion = NULL` |
| 18 | `167` | `2` | `entregado` | `pagado` | `true` | Concatena/conserva en `nota_general` y limpia `motivo_cancelacion = NULL` |
| 19 | `168` | `3` | `entregado` | `pagado` | `true` | Concatena/conserva en `nota_general` y limpia `motivo_cancelacion = NULL` |
| 20 | `169` | `4` | `entregado` | `pagado` | `true` | Concatena/conserva en `nota_general` y limpia `motivo_cancelacion = NULL` |
| 21 | `170` | `5` | `entregado` | `pagado` | `false` | Mueve `motivo_cancelacion` -> `nota_general` y limpia `motivo_cancelacion = NULL` |
| 22 | `172` | `7` | `entregado` | `pagado` | `false` | Mueve `motivo_cancelacion` -> `nota_general` y limpia `motivo_cancelacion = NULL` |
| 23 | `181` | `9` | `entregado` | `pagado` | `false` | Mueve `motivo_cancelacion` -> `nota_general` y limpia `motivo_cancelacion = NULL` |
| 24 | `538` | `1` | `entregado` | `pagado` | `false` | Mueve `motivo_cancelacion` -> `nota_general` y limpia `motivo_cancelacion = NULL` |
| 25 | `707` | `7` | `entregado` | `pagado` | `false` | Mueve `motivo_cancelacion` -> `nota_general` y limpia `motivo_cancelacion = NULL` |
| 26 | `708` | `8` | `entregado` | `pagado` | `false` | Mueve `motivo_cancelacion` -> `nota_general` y limpia `motivo_cancelacion = NULL` |
| 27 | `719` | `1` | `entregado` | `pagado` | `true` | Concatena/conserva en `nota_general` y limpia `motivo_cancelacion = NULL` |
| 28 | `822` | `2` | `entregado` | `pagado` | `true` | Concatena/conserva en `nota_general` y limpia `motivo_cancelacion = NULL` |
| 29 | `856` | `5` | `entregado` | `pagado` | `false` | Mueve `motivo_cancelacion` -> `nota_general` y limpia `motivo_cancelacion = NULL` |
