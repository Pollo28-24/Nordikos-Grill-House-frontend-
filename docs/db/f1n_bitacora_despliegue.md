# Bitácora de Despliegue — Fase 1 (Plan Maestro): Bloque 1 (`SEC-02`)

> **Proyecto Supabase:** `Nordikos_Grill_House` (`dbltmjhhukhjrhyvurlo`, región `us-east-2`, PostgreSQL `17.6.1.063`)  
> **Rama de trabajo:** `feat/f1-identidad-rbac-sec02`  
> **Plan de referencia:** `docs/db/plan_maestro_escalamiento/02_FASE_1_IDENTIDAD_RBAC_PBAC_CLIENTE_OTP_Y_EDGE_FUNCTIONS.md`  
> **Fecha de ejecución local y saneamiento operativo:** `2026-12-05` (`America/Mexico_City`)  
> **Estado:** Bloque 1 implementado, validado en Gate local y **pendiente de revisión de Claude Code antes de aplicar `F1-M-A` a remoto (`F1-M-B` retenida hasta deploy `READY` en `main`)**.

---

## 1. Saneamiento Operativo de Cuentas y Sesiones (Ejecutado en Remoto)

Antes de implementar `SEC-02`, se ejecutó la depuración aprobada por el dueño sobre `dbltmjhhukhjrhyvurlo` (nota: la tabla real en BD es `public.perfiles`, no `public.usuarios`):

### Acciones aplicadas (`2026-12-05T07:13:39Z`)
1. Degradación y desactivación (`rol = 'pendiente'`, `activo = false`) en `public.perfiles`:
   - `34d27039-a143-446d-b4d2-f63ad369374d` — `teojomulcomuni@gmail.com` (`admin`/`true` → `pendiente`/`false`)
   - `0683cfae-3b9e-45b4-be22-b10ecf806467` — `utti232005@utvco.edu.mx` (`admin`/`true` → `pendiente`/`false`)
2. Eliminación de `4` sesiones activas en `auth.sessions` (con cascada `ON DELETE CASCADE` a `9` registros de `auth.refresh_tokens` verificada en `pg_constraint`):
   - `47e023b1-5284-45de-8687-90a4d6bc06b1` y `87eced8b-bacf-4a11-bb12-f89a4270c43f` (`teojomulcomuni@gmail.com`)
   - `b650e996-c307-46d1-bbe5-997814bad979` (`utti232005@utvco.edu.mx`)
   - `97b3298e-951d-400a-ad49-4be9162db328` (`tejiye3412@exahut.com`)

### Verificación Post-Ejecución en Remoto
| Cuenta | `usuario_id` | Rol / Activo | `auth.sessions` | `auth.refresh_tokens` (activos / total) |
| --- | --- | --- | ---: | ---: |
| `maelu080@gmail.com` | `ed9c43a2-914a-4bf4-9b01-c009a98d096e` | `admin` / `true` | `18` | `17` / `404` |
| `mbackhoffhernandez@gmail.com` | `33a4e52c-0b2a-41be-a958-79576fdf83f7` | `admin` / `true` | `35` | `35` / `349` |
| `teojomulcomuni@gmail.com` | `34d27039-a143-446d-b4d2-f63ad369374d` | `pendiente` / `false` | `0` | `0` / `0` |
| `utti232005@utvco.edu.mx` | `0683cfae-3b9e-45b4-be22-b10ecf806467` | `pendiente` / `false` | `0` | `0` / `0` |
| `tejiye3412@exahut.com` | `d62d974a-c527-476d-912c-332aa3c5c982` | `pendiente` / `false` | `0` | `0` / `0` |
| Otras 5 cuentas (`dayas36038`, `lyzcaro`, `pipaki9209`, `sileper128`, `vapahik275`) | — | `pendiente` / `false` | `0` | `0` / `0` |

- **Resultado:** Exactamente **`2` admins activos** y **`0` sesiones / refresh tokens** en las `8` cuentas restantes.
- **SQL de Rollback (solo perfiles):**
  ```sql
  UPDATE public.perfiles
  SET rol = 'admin', activo = true
  WHERE usuario_id IN (
    '34d27039-a143-446d-b4d2-f63ad369374d'::uuid,
    '0683cfae-3b9e-45b4-be22-b10ecf806467'::uuid
  );
  ```
  *(Limitación: las sesiones borradas de `auth.sessions`/`auth.refresh_tokens` no son restaurables; si se revirtiera el perfil, los usuarios deberían volver a iniciar sesión).*

---

## 2. Hallazgos Previos vs Plan Maestro y Código Vivo

1. **Orden real entre Bloque 1 y Bloque 2:** En el Plan Maestro (`02_FASE_1`), `F1N-M4` asume la existencia de `miembros_sucursal`, `privado.tiene_permiso()` y `privado.cliente_id_actual()` (Bloque 2). Dado que en la BD viva actual solo existe `public.perfiles` con `privado.es_staff_activo()` y `privado.tiene_rol(text[])`, **Bloque 1 implementó `SEC-02` directamente sobre `privado.tiene_rol(...)`**, compatible con `seed.sql` y listo para evolucionar internamente en el Bloque 2 sin reabrir brechas.
2. **Verificación de `DELETE` sobre `orders` en `src/`:** Se buscó en todo `src/` (`.delete(` y `deleteOrder`) y se confirmó que **ninguna pantalla ni API hace `DELETE` remoto en `orders`**, `order_items`, `order_item_modificadores`, `tickets` ni `order_requests*` (el único `.delete('orders', id)` es IndexedDB offline local). Por ello **`F1-M-B` revoca también `DELETE` de `authenticated` en todas esas tablas**.
3. **Políticas previas con solo `privado.es_staff_activo()`:** Verificado en `pg_policies` que `orders`, `order_items`, `order_item_modificadores`, `tickets`, `clientes`, `order_requests`, `order_request_items`, `order_request_item_modificadores` y `eventos_pedido` permitían lectura/escritura indiscriminada a cualquier rol dentro de `es_staff_activo()` (incluyendo `cocinero` y `UPDATE` directo de `orders.total`/`propina`/`estado_pago`).

---

## 3. Diseño en Dos Migraciones (Cero Cortes)

| Migración | Naturaleza | Archivo / Rollback | Cuándo aplicar a remoto |
| --- | --- | --- | --- |
| **`F1-M-A`** | Aditiva (RPCs nuevas + endurecimiento de las 5 existentes) | `supabase/migrations/20261206080000_f1n_sec02_rpcs_estado_pago_y_cancelacion.sql`<br>`supabase/rollbacks/rollback_f1n_sec02_rpcs_estado_pago_y_cancelacion.sql` | **Tras revisión aprobada de Claude Code y antes de `F1-M-B`**. |
| **`F1-M-B`** | Restrictiva (`REVOKE`/`GRANT` columna y tabla + RLS por rol) | `supabase/migrations/20261206081500_f1n_sec02_rls_y_privilegios_ordenes.sql`<br>`supabase/rollbacks/rollback_f1n_sec02_rls_y_privilegios_ordenes.sql` | **RETENIDA en local.** Empujar **solo después** de mergear el PR y confirmar deploy `READY` en `main` (Vercel) + confirmación del dueño. |

### Cambios en Angular (`OrdersApi`, `OrdersRepository`, `OrdersService`, `OrdersRequestsApi`, UI)
- `src/app/core/api/orders.api.ts`:
  - Migrados `updateOrderStatus`, `updatePaymentStatus`, `bulkUpdateOrderStatus`, `bulkUpdatePaymentStatus`, `cancelOrder` y añadido `registerPayment` hacia las 5 nuevas RPCs de órdenes.
  - Eliminados `10` métodos muertos de escritura/lectura directa legacy (`insertOrderItem`, `insertOrderItemModifiers`, `getOrderTotal`, `updateOrderTotalAndNote`, `insertTicket`, `cancelOrderItem`, `getActiveOrderItems`, `updateOrderTotal`, `updateOrderNote`, `updateOrderItemQuantity`).
- `src/app/core/repositories/orders.repository.ts`:
  - `persistPaymentRegistration` ahora invoca una sola llamada atómica `registerPayment` (`actualizar_estado_pago_orden_v1`) y usa el `total` calculado en servidor, eliminando la doble escritura directa y la aceptación de `total` del cliente.
  - `persistOrderCancellation` invoca `cancelOrder` (`cancelar_orden_v1`).
- `src/app/core/api/orders-requests.api.ts`: `rejectOrderRequest` migrado a `rechazar_solicitud_pedido_v1`.
- `src/app/core/utils/order-error.utils.ts`: añadido `unwrapOrderRpcResult` compartido y traducciones para `ORDER_ALREADY_DELIVERED`, `ORDER_ALREADY_CANCELLED`, `ORDER_NOT_FOUND`, `INSUFFICIENT_ROLE_FOR_PAYMENT_STATUS`, `INVALID_PAYMENT_STATUS`, `INVALID_ORDER_STATUS`, `USE_CANCEL_ORDER_RPC`, `EMPTY_ORDER_IDS`, `ORDER_IDS_LIMIT_EXCEEDED`, `REQUEST_NOT_FOUND`, `REQUEST_NOT_PENDING` y `42501`.
- `src/app/pages/orders/order-detail/order-detail.ts` y `orders-by-service.ts`: verificación explícita `if (error) throw error` y propagación real del mensaje traducido al usuario.
- `src/app/core/models/database.types.ts`: tipado de las `6` nuevas RPCs.

---

## 4. Auditoría de RPCs `SECURITY DEFINER` (Advisors `0028` y `0029`)

Todas las funciones en `public` y `privado` tienen `SET search_path TO ''`, y salvo `create_public_order_request_v1`, ninguna otorga `EXECUTE` a `PUBLIC` ni `anon`.

| Función (`0028`/`0029`) | Origen | Validación interna tras `F1-M-A` | `anon` / `authenticated` |
| --- | --- | --- | --- |
| `create_public_order_request_v1` | `F0-M4` (`0028`/`0029`) | Endpoint público web intencional; valida catálogo visible, modificadores (`validar_modificadores_item(..., true)`), longitudes, GPS y precios en servidor. *(Bloque 2 añadirá enlace `cliente_id_actual()`).* | `anon = true`, `auth = true` |
| `orders_create_v1` (7 y 11 args) | `F0-M6` → `F1-M-A` (`0029`) | Endurecida a `privado.tiene_rol(ARRAY['admin','gerente','cajero','mesero'])` (`42501` a `cocinero`/`pendiente`), advisory lock de idempotencia, valida `p_turno_id` (`SHIFT_INVALID`) y precios en servidor. | `anon = false`, `auth = true` |
| `accept_order_request` | `F0-M4` → `F1-M-A` (`0029`) | Endurecida a `tiene_rol(['admin','gerente','cajero','mesero'])`, bloquea fila `FOR UPDATE`, valida `pending`, `metodo_pago_id` y `p_turno_id` (`SHIFT_INVALID`). | `anon = false`, `auth = true` |
| `agregar_items_orden_v1` | `F0-M4` → `F1-M-A` (`0029`) | Endurecida a `tiene_rol(['admin','gerente','cajero','mesero'])`; rechaza `cancelado` (`ORDER_CANCELLED`); en `pagado`/`entregado` exige `admin`/`gerente`; valida `p_propina >= 0`. | `anon = false`, `auth = true` |
| `ajustar_cantidad_item_orden_v1` | `F0-M6` → `F1-M-A` (`0029`) | Endurecida a `tiene_rol(['admin','gerente','cajero','mesero'])`; rechaza `cancelado`, línea ya cancelada (`ITEM_ALREADY_CANCELLED`), y en `pagado`/`entregado` exige `admin`/`gerente`. | `anon = false`, `auth = true` |
| `cancelar_item_orden_v1` | `F0-M4` → `F1-M-A` (`0029`) | Valida `tiene_rol(['admin','gerente','cajero','mesero'])` y delega a `ajustar_cantidad_item_orden_v1(..., 0, p_motivo)`. | `anon = false`, `auth = true` |
| `actualizar_estado_pago_orden_v1` | Nueva `F1-M-A` (`0029`) | Exige `['admin','gerente','cajero','mesero']`; bloquea `cancelado`; `mesero`/`cajero` solo cobran de `'pendiente' → 'pagado'`; recalcula `total = SUM(activos) + propina` en servidor. | `anon = false`, `auth = true` |
| `actualizar_estado_pago_masivo_v1` | Nueva `F1-M-A` (`0029`) | Misma regla de roles/estados con bloqueo ordenado (`ORDER BY id FOR UPDATE`, máximo 200 IDs). | `anon = false`, `auth = true` |
| `actualizar_estado_pedido_v1` | Nueva `F1-M-A` (`0029`) | Exige `['admin','gerente','cajero','mesero']`; solo permite `'pendiente'`, `'confirmado'`, `'entregado'`; prohíbe reabrir `'entregado'` sin `admin`/`gerente`; bloquea `'cancelado'`. | `anon = false`, `auth = true` |
| `actualizar_estado_pedido_masivo_v1` | Nueva `F1-M-A` (`0029`) | Misma regla con bloqueo ordenado (`FOR UPDATE`) y límite de 200 IDs. | `anon = false`, `auth = true` |
| `cancelar_orden_v1` | Nueva `F1-M-A` (`0029`) | Exige `['admin','gerente','cajero','mesero']`; exige `admin`/`gerente` para órdenes `'pagado'` o `'entregado'`; si estaba `'pagado'`, normaliza automáticamente a `'reembolsado'`/`'pendiente'` (evita `cancelado + pagado`). | `anon = false`, `auth = true` |
| `rechazar_solicitud_pedido_v1` | Nueva `F1-M-A` (`0029`) | Exige `['admin','gerente','cajero','mesero']` y valida estado `pending`. | `anon = false`, `auth = true` |

*(Los triggers y helpers internos `bloquear_mutacion_append_only`, `expirar_solicitudes_web_vencidas`, `manejar_nuevo_usuario_auth`, `proteger_ultimo_admin`, `registrar_auditoria_*`, `resolver_actor_usuario_id`, `validar_modificadores_item`, `get_next_order_number`, `set_numero_orden_diario`, `recalcular_total_orden_desde_items` tienen `search_path = ''` y `EXECUTE` revocado para `PUBLIC`, `anon` y `authenticated`.)*

---

## 5. Resultados del Gate Local y Verificación de Rollbacks

- **Rollback verificado en PostgreSQL local (`psql -v ON_ERROR_STOP=1`):**
  - `supabase/rollbacks/rollback_f1n_sec02_rls_y_privilegios_ordenes.sql`: **`ROLLBACK_M_B_OK` (`COMMIT`)**
  - `supabase/rollbacks/rollback_f1n_sec02_rpcs_estado_pago_y_cancelacion.sql`: **`ROLLBACK_M_A_OK` (`COMMIT`)**
- **`npx supabase db reset --yes` (tras probar rollbacks):** Exit **`0`** (25 migraciones incluyendo `F1-M-A` y `F1-M-B` + `seed.sql`).
- **`npx supabase test db`:** **PASS (`Files=6, Tests=147`)**, incluyendo [`supabase/tests/database/f1n_sec02_rbac_ordenes.test.sql`](../tests/database/f1n_sec02_rbac_ordenes.test.sql) con `53` aserciones de abuso (incluyendo `UPDATE/INSERT ... RETURNING` como `mesero` y `cocinero`, `SELECT` limitado de `cocinero`, fallos en `'pagado'`/`'entregado'`/`'cancelado'` y flujos completos sin regresión para `mesero`, `gerente` y `admin`).
- **`npx ng test --no-watch --browsers=ChromeHeadless --progress=false`:** **`122 SUCCESS` (`0 FAILED`)**.
- **`supabase_mcp:get_issues` (remoto `dbltmjhhukhjrhyvurlo`):** `0` issues críticos (`security`, `performance`, `health` en `complete`). Solo avisos esperados `0028`/`0029`, `auth_leaked_password_protection` (pendiente en Auth Dashboard) e `info` `0005_unused_index` (17 índices de `F0-M5`).

---

## 6. Siguiente Paso Operativo (Detenido aquí)

1. Revisión de este PR (`feat/f1-identidad-rbac-sec02` → `main`) por Claude Code.
2. Tras aprobación: aplicar **solo `F1-M-A`** en remoto, mergear PR y verificar deploy **`READY`** en Vercel Producción.
3. Con confirmación del dueño: empujar **`F1-M-B`** a remoto (`dbltmjhhukhjrhyvurlo`).
4. **Regla operativa vigente:** No crear cuentas `mesero` ni `cocinero` hasta completar el paso 3. No avanzar al Bloque 2 sin autorización explícita.
