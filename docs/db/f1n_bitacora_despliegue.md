# Bitácora de Despliegue — Fase 1 (Plan Maestro): Bloque 1 (`SEC-02`)

> **Proyecto Supabase:** `Nordikos_Grill_House` (`dbltmjhhukhjrhyvurlo`, región `us-east-2`, PostgreSQL `17.6.1.063`)  
> **Rama de trabajo:** `feat/f1-identidad-rbac-sec02`  
> **Plan de referencia:** `docs/db/plan_maestro_escalamiento/02_FASE_1_IDENTIDAD_RBAC_PBAC_CLIENTE_OTP_Y_EDGE_FUNCTIONS.md`  
> **Fecha de ejecución local y saneamiento operativo:** `2026-12-05` / `2026-12-06` (`America/Mexico_City`)  
> **Estado:** Correcciones post-revisión de Claude Code aplicadas y verificadas en Gate local; **`F1-M-A` (`20261206080000`) aplicada en remoto**; PR `#4` mergeado a `main`; **`F1-M-B` (`20261206081500`) RETENIDA en local hasta confirmar deploy `READY` en Vercel Producción**.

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

### Correcciones Post-Revisión de Claude Code (PR `#4`)
- **SQL (`F1-M-A` `20261206080000`):**
  - Validación de `p_propina`: rechazo explícito de `'NaN'::numeric`, `'Infinity'::numeric`, `'-Infinity'::numeric` y `< 0` con `INVALID_TIP` en `actualizar_estado_pago_orden_v1`, `orders_create_v1` (11 args; 7 args delega) y `agregar_items_orden_v1`.
  - `actualizar_estado_pedido_v1` y `actualizar_estado_pedido_masivo_v1`: `mesero`/`cajero` tienen bloqueado cambiar a `'pendiente'` o retroceder órdenes con `estado_pago = 'pagado'` (`ORDER_ALREADY_PAID`); sigue permitido avanzar `'confirmado' -> 'entregado'`.
  - `actualizar_estado_pago_orden_v1` y `actualizar_estado_pago_masivo_v1`: `mesero`/`cajero` tienen bloqueado transicionar `'reembolsado' -> 'pagado'` (`ORDER_REFUNDED`); solo `admin`/`gerente`.
  - Masivas (`actualizar_estado_pago_masivo_v1`, `actualizar_estado_pedido_masivo_v1`): validación con `pg_catalog.cardinality(p_order_ids) > 200` y rechazo de arreglos multidimensionales (`pg_catalog.array_ndims(p_order_ids) <> 1` → `INVALID_ORDER_IDS`).
  - `cancelar_orden_v1`: exige `p_motivo_cancelacion` no vacío (`CANCELLATION_REASON_REQUIRED`).
- **SQL Rollback (`F1-M-B` `rollback_f1n_sec02_rls_y_privilegios_ordenes.sql`):**
  - Hecho idempotente mediante `DROP POLICY IF EXISTS` para `rbac_{select,insert,update}_staff_*`, `rbac_delete_manager_*` y `eventos_pedido_select_staff` antes de recrearlas.
- **Angular:**
  - `src/app/core/repositories/orders.repository.ts`: `persistServiceTypeChange` usa `.select('id')`, falla sin reintentos costosos si afecta `0` filas (RLS o inexistente) y en `executeWithRetry` evita reintentar `42501`/`nonRetryable`.
  - `src/app/core/domain/order/order.types.ts` y `order.policy.ts`: roles alineados a BD (`'admin' | 'gerente' | 'cajero' | 'mesero' | 'cocinero' | 'pendiente'`, eliminando `'supervisor'`/`'administrador'`); `canChangeServiceType` y `canCancelOrder` respetan `estado_pago === 'pagado'` y rol, pasando el rol real desde `OrderDetail` y `OrdersService` (`AuthService`).
  - `src/app/pages/orders/orders-by-service/orders-by-service.ts`: `bulkUpdateStatus` envía únicamente órdenes elegibles y actualiza `this.orders` exclusivamente para los `updated_ids` devueltos por la RPC.
  - `src/app/core/api/orders.api.ts`: eliminado el método muerto `updateOrderItemQuantity`.
  - `src/app/core/utils/order-error.utils.ts`: añadidas traducciones de `ORDER_REFUNDED`, `INVALID_ORDER_IDS` y `CANCELLATION_REASON_REQUIRED`.

### Cambios en Angular (`OrdersApi`, `OrdersRepository`, `OrdersService`, `OrdersRequestsApi`, UI)
- `src/app/core/api/orders.api.ts`:
  - Migrados `updateOrderStatus`, `updatePaymentStatus`, `bulkUpdateOrderStatus`, `bulkUpdatePaymentStatus`, `cancelOrder` y añadido `registerPayment` hacia las 5 nuevas RPCs de órdenes.
  - Eliminados `10` métodos muertos de escritura/lectura directa legacy (`insertOrderItem`, `insertOrderItemModifiers`, `getOrderTotal`, `updateOrderTotalAndNote`, `insertTicket`, `cancelOrderItem`, `getActiveOrderItems`, `updateOrderTotal`, `updateOrderNote`, `updateOrderItemQuantity`).
- `src/app/core/repositories/orders.repository.ts`:
  - `persistPaymentRegistration` ahora invoca una sola llamada atómica `registerPayment` (`actualizar_estado_pago_orden_v1`) y usa el `total` calculado en servidor, eliminando la doble escritura directa y la aceptación de `total` del cliente.
  - `persistOrderCancellation` invoca `cancelOrder` (`cancelar_orden_v1`).
  - `persistServiceTypeChange` valida filas afectadas con `.select('id')` y propaga error claro ante `0` filas sin esperar reintentos.
- `src/app/core/api/orders-requests.api.ts`: `rejectOrderRequest` migrado a `rechazar_solicitud_pedido_v1`.
- `src/app/core/utils/order-error.utils.ts`: añadido `unwrapOrderRpcResult` compartido y traducciones para `ORDER_ALREADY_DELIVERED`, `ORDER_ALREADY_CANCELLED`, `ORDER_REFUNDED`, `CANCELLATION_REASON_REQUIRED`, `ORDER_NOT_FOUND`, `INSUFFICIENT_ROLE_FOR_PAYMENT_STATUS`, `INVALID_PAYMENT_STATUS`, `INVALID_ORDER_STATUS`, `USE_CANCEL_ORDER_RPC`, `EMPTY_ORDER_IDS`, `INVALID_ORDER_IDS`, `ORDER_IDS_LIMIT_EXCEEDED`, `REQUEST_NOT_FOUND`, `REQUEST_NOT_PENDING` y `42501`.
- `src/app/pages/orders/order-detail/order-detail.ts` y `orders-by-service.ts`: verificación explícita `if (error) throw error`, filtrado previo de órdenes elegibles y aplicación de estado únicamente sobre `updated_ids`.
- `src/app/core/models/database.types.ts`: tipado de las `6` nuevas RPCs.

---

## 4. Auditoría de RPCs `SECURITY DEFINER` (Advisors `0028` y `0029`)

Todas las funciones en `public` y `privado` tienen `SET search_path TO ''`, y salvo `create_public_order_request_v1`, ninguna otorga `EXECUTE` a `PUBLIC` ni `anon`. **Conteo real de avisos `0029` (`authenticated_security_definer_function_executable`) observado en `get_issues` remoto: `7` previas → `13` tras aplicar `F1-M-A`** (las `7` anteriores más las `6` nuevas RPCs de `F1-M-A`, todas con bloqueo explícito `privado.tiene_rol(...)` + `42501`).

| Función (`0028`/`0029`) | Origen | Validación interna tras `F1-M-A` | `anon` / `authenticated` |
| --- | --- | --- | --- |
| `create_public_order_request_v1` | `F0-M4` (`0028`/`0029`) | Endpoint público web intencional; valida catálogo visible, modificadores (`validar_modificadores_item(..., true)`), longitudes, GPS y precios en servidor. *(Bloque 2 añadirá enlace `cliente_id_actual()`).* | `anon = true`, `auth = true` |
| `orders_create_v1` (7 y 11 args) | `F0-M6` → `F1-M-A` (`0029`) | Endurecida a `privado.tiene_rol(ARRAY['admin','gerente','cajero','mesero'])` (`42501` a `cocinero`/`pendiente`), advisory lock de idempotencia, valida `p_turno_id` (`SHIFT_INVALID`), `p_propina` no `NaN`/`Infinity`/`< 0` y precios en servidor. | `anon = false`, `auth = true` |
| `accept_order_request` | `F0-M4` → `F1-M-A` (`0029`) | Endurecida a `tiene_rol(['admin','gerente','cajero','mesero'])`, bloquea fila `FOR UPDATE`, valida `pending`, `metodo_pago_id` y `p_turno_id` (`SHIFT_INVALID`). | `anon = false`, `auth = true` |
| `agregar_items_orden_v1` | `F0-M4` → `F1-M-A` (`0029`) | Endurecida a `tiene_rol(['admin','gerente','cajero','mesero'])`; rechaza `cancelado` (`ORDER_CANCELLED`); en `pagado`/`entregado` exige `admin`/`gerente`; rechaza `p_propina` `NaN`/`Infinity`/`< 0`. | `anon = false`, `auth = true` |
| `ajustar_cantidad_item_orden_v1` | `F0-M6` → `F1-M-A` (`0029`) | Endurecida a `tiene_rol(['admin','gerente','cajero','mesero'])`; rechaza `cancelado`, línea ya cancelada (`ITEM_ALREADY_CANCELLED`), y en `pagado`/`entregado` exige `admin`/`gerente`. | `anon = false`, `auth = true` |
| `cancelar_item_orden_v1` | `F0-M4` → `F1-M-A` (`0029`) | Valida `tiene_rol(['admin','gerente','cajero','mesero'])` y delega a `ajustar_cantidad_item_orden_v1(..., 0, p_motivo)`. | `anon = false`, `auth = true` |
| `actualizar_estado_pago_orden_v1` | Nueva `F1-M-A` (`0029`) | Exige `['admin','gerente','cajero','mesero']`; bloquea `cancelado`, `reembolsado` sin gerencia (`ORDER_REFUNDED`) y `p_propina` `NaN`/`Infinity`/`< 0`; `mesero`/`cajero` solo cobran de `'pendiente' → 'pagado'`; recalcula `total = SUM(activos) + propina` en servidor. | `anon = false`, `auth = true` |
| `actualizar_estado_pago_masivo_v1` | Nueva `F1-M-A` (`0029`) | Misma regla de roles/estados (incluyendo bloqueo `'reembolsado'` sin gerencia) con `ORDER BY id FOR UPDATE`, rechazo de arrays 2D (`INVALID_ORDER_IDS`) y máximo `cardinality <= 200`. | `anon = false`, `auth = true` |
| `actualizar_estado_pedido_v1` | Nueva `F1-M-A` (`0029`) | Exige `['admin','gerente','cajero','mesero']`; bloquea `'cancelado'`, reabrir `'entregado'` o retroceder / poner `'pendiente'` si `estado_pago = 'pagado'` sin `admin`/`gerente` (mantiene avance `'confirmado' -> 'entregado'`). | `anon = false`, `auth = true` |
| `actualizar_estado_pedido_masivo_v1` | Nueva `F1-M-A` (`0029`) | Misma regla con `ORDER BY id FOR UPDATE`, rechazo de arrays 2D (`INVALID_ORDER_IDS`) y límite `cardinality <= 200`. | `anon = false`, `auth = true` |
| `cancelar_orden_v1` | Nueva `F1-M-A` (`0029`) | Exige `['admin','gerente','cajero','mesero']` y motivo no vacío (`CANCELLATION_REASON_REQUIRED`); exige `admin`/`gerente` para `'pagado'`/`'entregado'`; normaliza pago `'pagado' → 'reembolsado'/'pendiente'` (evita `cancelado + pagado`). | `anon = false`, `auth = true` |
| `rechazar_solicitud_pedido_v1` | Nueva `F1-M-A` (`0029`) | Exige `['admin','gerente','cajero','mesero']` y valida estado `pending`. | `anon = false`, `auth = true` |

*(Los triggers y helpers internos `bloquear_mutacion_append_only`, `expirar_solicitudes_web_vencidas`, `manejar_nuevo_usuario_auth`, `proteger_ultimo_admin`, `registrar_auditoria_*`, `resolver_actor_usuario_id`, `validar_modificadores_item`, `get_next_order_number`, `set_numero_orden_diario`, `recalcular_total_orden_desde_items` tienen `search_path = ''` y `EXECUTE` revocado para `PUBLIC`, `anon` y `authenticated`.)*

---

## 5. Resultados del Gate Local y Estado Remoto (`F1-M-A` Aplicada / `F1-M-B` Retenida)

- **Rollback verificado en PostgreSQL local (`psql -v ON_ERROR_STOP=1`):**
  - `supabase/rollbacks/rollback_f1n_sec02_rls_y_privilegios_ordenes.sql`: ejecutado **2 veces consecutivas** en local (idempotencia verificada, ambas en **`COMMIT`**).
  - `supabase/rollbacks/rollback_f1n_sec02_rpcs_estado_pago_y_cancelacion.sql`: **`COMMIT`** tras revertir `F1-M-A`.
- **`npx supabase db reset --yes` (tras probar rollbacks):** Exit **`0`** (25 migraciones incluyendo `F1-M-A` y `F1-M-B` + `seed.sql`).
- **`npx supabase test db`:** **PASS (`Files=6, Tests=179`)**, incluyendo [`supabase/tests/database/f1n_sec02_rbac_ordenes.test.sql`](../tests/database/f1n_sec02_rbac_ordenes.test.sql) con `85` aserciones (`NaN`, retroceso `pagado -> pendiente`, `reembolsado -> pagado`, arrays 2D, `> 200`, motivo vacío, `cajero`/`pendiente`/`anon` contra las `6` RPCs nuevas, `UPDATE/INSERT ... RETURNING`, `SELECT` limitado de `cocinero` y flujos sin regresión para `mesero`, `gerente` y `admin`).
- **`npx tsc --noEmit -p tsconfig.spec.json`:** Exit **`0`**.
- **`npx ng test --no-watch --browsers=ChromeHeadless --progress=false`:** **`128 SUCCESS` (`0 FAILED`)**.
- **Aplicación remota (`dbltmjhhukhjrhyvurlo`):**
  - `20261206080000_f1n_sec02_rpcs_estado_pago_y_cancelacion.sql` (`F1-M-A`): **APLICADA** (`npx supabase migration list --remote`).
  - `20261206081500_f1n_sec02_rls_y_privilegios_ordenes.sql` (`F1-M-B`): **RETENIDA en local** (`"remote": ""`).
- **`supabase_mcp:get_issues` post-`F1-M-A` (remoto `dbltmjhhukhjrhyvurlo`):** `0` issues críticos (`security`, `performance`, `health` en `complete`). Avisos reales: `0028 = 1`, `auth_leaked_password_protection = 1`, **`0029 = 13`** (subió de `7` a `13` por las 6 nuevas RPCs protegidas de `F1-M-A`), `0005_unused_index = 17`.

---

## 6. Siguiente Paso Operativo

1. Esperar deploy **`READY`** en Vercel Producción tras el merge del PR `#4` (`feat/f1-identidad-rbac-sec02` → `main`).
2. Con confirmación explícita del dueño sobre el deploy `READY`: empujar **`F1-M-B`** (`20261206081500_f1n_sec02_rls_y_privilegios_ordenes.sql`) a remoto (`dbltmjhhukhjrhyvurlo`) y volver a verificar `get_issues`.
3. **Regla operativa vigente (no romper):** **No crear cuentas `cocinero` hasta tener guard, rutas y KDS propios**, y no crear otras cuentas operativas hasta completar la aplicación remota de `F1-M-B`. No avanzar al Bloque 2 sin autorización explícita.
