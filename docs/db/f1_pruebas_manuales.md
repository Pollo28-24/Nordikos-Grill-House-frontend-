# Evidencia de Pruebas contra el Stack Local (`http://127.0.0.1:54421`) — Fase 1 (Paso 3.6)

- **Endpoint API local (Kong / PostgREST / Realtime / Auth):** `http://127.0.0.1:54421`
- **Base de datos local:** `postgresql://postgres:postgres@127.0.0.1:54422/postgres` (PostgreSQL 17.12.0.002)
- **Rama verificada:** `feat/bd-f1-blindaje` (migraciones `20260127000000`..`20261125060253`)
- **Nota de seguridad:** Las credenciales de `src/environments/environment.development.ts` se mantuvieron sin commitear conforme a la Prohibición 6 de `AGENTS.md`.

---

## 1. Flujo 1 — Menú Digital Público (`/menu`) como Usuario Anónimo (`role = anon`)

### 1.1 Carga de Catálogo y Modificadores sin Sesión (`QW-05`)
- **Consulta ejecutada por `ProductsApi.getAll()` como `anon`:**
  ```sql
  SELECT *, producto_variantes(*), producto_fotos(*),
         producto_modificadores(modificador_id, modificadores(*, modificador_categorias(*)))
  FROM public.productos
  WHERE visible = true
  ORDER BY orden ASC;
  ```
- **Resultado obtenido:**
  - `visibleProductsCount`: **`5`** productos públicos cargados (el producto `104` con `visible = false` permanece oculto).
  - `prod101Name`: `"Hamburguesa Nórdica Clásica"`.
  - `prod101ModifiersCount`: **`5`** modificadores vinculados devueltos al rol `anon` (ej. `"Carne extra"` dentro de la categoría `"Adicionales"`).
  - **Validación:** Antes de `M4`, `anon` recibía `producto_modificadores: []` por falta de políticas `SELECT TO anon`. Tras `M4`, el modal de personalización de `/menu` recibe todos los modificadores visibles y sus reglas de categoría.

### 1.2 Envío Atómico de Pedido Web vía `create_public_order_request_v1` (`QW-03`)
- **Invocación desde `OrdersRequestsService.submitRequest()` (`anon`):**
  - Ítem 1: `Hamburguesa Nórdica Clásica` (`id: 101`, precio `110.00` - descuento `10.00` = `100.00`) + `Carne extra` (`id: 3`, `+20.00`) + `Tocino` (`id: 7`, `+15.00`) = **`135.00`**.
  - Ítem 2: `Alitas a la Parrilla` (`id: 105`, variante `202` `"12 Piezas"`, precio `175.00` - descuento `15.00`) = **`160.00`**.
- **Respuesta del RPC:**
  ```json
  {
    "status": "success",
    "request_id": 18,
    "request_code": "REQ-20261125-002",
    "total": 295
  }
  ```
- **Validación de privacidad:** La respuesta no incluye `cliente_id`, ni datos previos de `public.clientes`, y no realizó ningún `SELECT`/`INSERT`/`UPDATE` directo desde `anon` hacia `public.clientes`.

---

## 2. Flujo 2 — Buzón de Solicitudes Web (`/orders/requests`) como Usuario Autenticado (`role = authenticated`)

1. **Recepción en Tiempo Real (`supabase_realtime` sobre `public.order_requests`):**
   - El canal WebSocket `pos-requests-inbox` recibió instantáneamente el evento:
     ```json
     {
       "eventType": "INSERT",
       "id": 18,
       "request_code": "REQ-20261125-002",
       "estado": "pending"
     }
     ```
2. **Lectura del Detalle y Aceptación vía `accept_order_request` (`QW-01`, `QW-09`):**
   - `getRequestsQuery` recuperó la solicitud `18` con sus `2` ítems y los `2` modificadores del primer ítem (`modificador_id: 3` y `7`).
   - Al ejecutar `accept_order_request(p_request_id: 18, p_metodo_pago_id: 4, p_turno_id: 1)` con sesión autenticada:
     ```json
     {
       "status": "success",
       "order_id": 111,
       "numero_orden": 4,
       "request_code": "REQ-20261125-002"
     }
     ```
   - El canal WebSocket recibió el evento `UPDATE` con `estado: "accepted"`.
   - El `numero_orden: 4` fue asignado por el trigger `trigger_set_numero_orden` (`get_next_order_number()` en zona `America/Mexico_City`).

---

## 3. Flujo 3 — Toma de Comanda POS (`/orders/new`) y Adición de Ítems (`role = authenticated`)

1. **Creación de Comanda vía `orders_create_v1` (`QW-01`, `QW-09`):**
   - Invocación con `Hamburguesa Vikinga Doble` (`id: 102`, `155.00`) + `Carne extra` (`id: 3`, `+20.00`) + propina `10.00`:
     ```json
     {
       "status": "success",
       "order_id": 112,
       "total": 185
     }
     ```
   - Asignó `numero_orden: 5` consecutivo respecto a la orden `111` (`numero_orden: 4`).
2. **Adición de Ítem con Modificador (`OrdersService.addItemsToOrder` — Paso 3.3):**
   - Se insertó el ítem adicional (`addedItemId: 215`) y su modificador (`id: 105`, `modificador_id: 7`), confirmando que `order_item_modificadores.modificador_id` queda poblado con la referencia `7` (`Tocino`) en lugar de `NULL`.

---

## 4. Flujo 4 — Tablero de Comandas por Servicio (`/orders/by-service`) en Tiempo Real (`QW-10`)

Con `public.orders` agregada a la publicación `supabase_realtime` en `M4`, el canal WebSocket `pos-orders-board` autenticado recibió en vivo las **5 transiciones** producidas durante los flujos 2 y 3:

```json
[
  {
    "eventType": "INSERT",
    "id": 111,
    "numero_orden": 4,
    "estado_pedido": "confirmado",
    "estado_pago": "pendiente"
  },
  {
    "eventType": "INSERT",
    "id": 112,
    "numero_orden": 5,
    "estado_pedido": "pendiente",
    "estado_pago": "pendiente"
  },
  {
    "eventType": "UPDATE",
    "id": 112,
    "numero_orden": 5,
    "estado_pedido": "confirmado",
    "estado_pago": "pendiente"
  },
  {
    "eventType": "UPDATE",
    "id": 112,
    "numero_orden": 5,
    "estado_pedido": "confirmado",
    "estado_pago": "pendiente"
  },
  {
    "eventType": "UPDATE",
    "id": 112,
    "numero_orden": 5,
    "estado_pedido": "entregado",
    "estado_pago": "pagado"
  }
]
```
