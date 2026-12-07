# Bitácora de Despliegue — Fase 1 (Plan Maestro): Bloque 1 (`SEC-02`)

> **Proyecto Supabase:** `Nordikos_Grill_House` (`dbltmjhhukhjrhyvurlo`, región `us-east-2`, PostgreSQL `17.6.1.063`)  
> **Rama de cierre:** `docs/f1-b1-cierre-f1mb` (base `main` en `71b8660`)  
> **Plan de referencia:** `docs/db/plan_maestro_escalamiento/02_FASE_1_IDENTIDAD_RBAC_PBAC_CLIENTE_OTP_Y_EDGE_FUNCTIONS.md`  
> **Fecha de cierre en producción:** `2026-12-06` (`America/Mexico_City`)  
> **Estado:** **Bloque 1 (`SEC-02`) CERRADO en Producción** (`F1-M-A` y `F1-M-B` aplicadas en remoto tras deploy `READY` de Vercel sobre `71b8660`). **Detenido antes del Bloque 2.**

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

## 5. Resultados del Gate Local y Despliegue Completo en Remoto (`F1-M-A` + `F1-M-B`)

- **Rollback verificado en PostgreSQL local (`psql -v ON_ERROR_STOP=1`):**
  - `supabase/rollbacks/rollback_f1n_sec02_rls_y_privilegios_ordenes.sql`: ejecutado **2 veces consecutivas** en local (idempotencia verificada, ambas en **`COMMIT`**).
  - `supabase/rollbacks/rollback_f1n_sec02_rpcs_estado_pago_y_cancelacion.sql`: **`COMMIT`** tras revertir `F1-M-A`.
- **`npx supabase db reset --yes` (tras probar rollbacks):** Exit **`0`** (25 migraciones incluyendo `F1-M-A` y `F1-M-B` + `seed.sql`).
- **`npx supabase test db`:** **PASS (`Files=6, Tests=179`)**, incluyendo [`supabase/tests/database/f1n_sec02_rbac_ordenes.test.sql`](../tests/database/f1n_sec02_rbac_ordenes.test.sql) con `85` aserciones (`NaN`, retroceso `pagado -> pendiente`, `reembolsado -> pagado`, arrays 2D, `> 200`, motivo vacío, `cajero`/`pendiente`/`anon` contra las `6` RPCs nuevas, `UPDATE/INSERT ... RETURNING`, `SELECT` limitado de `cocinero` y flujos sin regresión para `mesero`, `gerente` y `admin`).
- **`npx tsc --noEmit -p tsconfig.spec.json`:** Exit **`0`**.
- **`npx ng test --no-watch --browsers=ChromeHeadless --progress=false`:** **`128 SUCCESS` (`0 FAILED`)**.
- **Precondiciones y backups pre-`F1-M-B` (`2026-12-06`):**
  - Verificado `origin/main` en `71b86609d4d58607da25760860387bb314c2bd60` (`Merge pull request #4`), deploy Vercel en `READY` y `20261206080000` (`F1-M-A`) aplicada en remoto.
  - Generados backups frescos fuera de Git (ignorados por `.gitignore`): `backups/20261206_pre_f1mb.sql` (`1,096,642` bytes, `--data-only`) y `backups/20261206_pre_f1mb_schema.sql` (`166,915` bytes, esquema/RLS/ACL previos a `F1-M-B`).
- **Aplicación remota de `F1-M-B` (`dbltmjhhukhjrhyvurlo`):**
  - `npx supabase db push --remote --dry-run` confirmó únicamente `20261206081500_f1n_sec02_rls_y_privilegios_ordenes.sql`; aplicada con `npx supabase db push --remote --yes`.
  - `npx supabase migration list --remote`: todas las `25` migraciones (`20260127000000` .. `20261206081500`) coinciden local = remoto.
- **`supabase_mcp:get_issues` post-`F1-M-B` (remoto `dbltmjhhukhjrhyvurlo`):**
  - Checks `security`, `performance`, `health` en `complete`; **`0` issues críticos**.
  - Invariantes SQL en vivo: **`0006` (`dup_policies_0006`) = `0`**, **`0008` (`missing_policies_0008`) = `0`**.
  - Avisos esperados sin cambios: `0028 = 1`, `auth_leaked_password_protection = 1`, `0029 = 13`, `0005_unused_index = 17`.
- **Verificación ACL en vivo (`information_schema.column_privileges` / `table_privileges`):**
  - `public.orders` (`authenticated`): privilegio de tabla únicamente `["SELECT"]` (`INSERT`/`DELETE` revocados); `UPDATE` limitado exclusivamente a `["accuracy","direccion_entrega","latitude","longitude","nota_general","numero_mesa","referencias","tipo_servicio_id"]` (sin `total`, `propina`, `estado_pago`, `estado_pedido`, `subtotal`, `fecha_creacion`, `fecha_cierre`, `client_request_id`, etc.).
  - `order_items`, `order_item_modificadores`, `tickets`, `order_requests`, `order_request_items`, `order_request_item_modificadores` (`authenticated`): `0` privilegios de escritura directa (`INSERT`/`UPDATE`/`DELETE`).
- **Validación transaccional en vivo post-`F1-M-B` (remoto dentro de `BEGIN ... ROLLBACK` sin datos residuales):**
  - Flujo POS con sesión `admin` simulada (`ed9c43a2-914a-4bf4-9b01-c009a98d096e`, `SET LOCAL ROLE authenticated`):
    - `orders_create_v1`: `success` (`total: 55`)
    - `actualizar_estado_pago_orden_v1`: `success` (`estado_pago: "pagado"`, `total: 60`, `propina: 5`)
    - `cancelar_orden_v1`: `success` (`estado_pedido: "cancelado"`, `estado_pago: "reembolsado"`)
    - `rechazar_solicitud_pedido_v1`: `success` (`estado: "rejected"`)
    - **`0` errores `42501`** en todo el flujo POS de `admin`.
  - Intento directo `PATCH`/`UPDATE` como rol `mesero` simulado (`0683cfae-3b9e-45b4-be22-b10ecf806467`, `SET LOCAL ROLE authenticated`) sobre orden abierta:
    - `UPDATE public.orders SET total = 1`: rechazado con **`SQLSTATE 42501`** (`permission denied for table orders`).
    - `UPDATE public.orders SET estado_pago = 'pagado'`: rechazado con **`SQLSTATE 42501`** (`permission denied for table orders`).
  - Verificación post-`ROLLBACK`: `0` órdenes sintéticas persistidas, `0` solicitudes sintéticas persistidas, perfil auxiliar intacto (`pendiente:false`) y exactamente `2` admins activos en remoto.

---

## 6. Siguiente Paso Operativo (Detenido antes del Bloque 2)

1. **Bloque 1 (`SEC-02`) cerrado en Producción.** Commit de cierre de bitácora listo en rama `docs/f1-b1-cierre-f1mb` (PR hacia `main`, sin push directo a `main`).
2. **Regla operativa vigente (no romper):** **No crear cuentas `cocinero` hasta tener guard, rutas y KDS propios.** Las cuentas `mesero`/`cajero` ya pueden crearse solo bajo decisión explícita del dueño al quedar `F1-M-B` aplicada en producción.
3. **Detenido aquí antes del Bloque 2** (`miembros_sucursal`, permisos granulares, `cliente_id_actual()` e identidad de cliente) hasta recibir autorización explícita.

---

## 7. Bloque 2 — MVP Etapa 2B: Alta Controlada de Personal y Primer Cambio de Clave (Solo Local / Pendiente de PR)

### 7.1 Decisión de Alcance (Dictamen AppSec / Arquitectónico)
- **Se difieren 2A y 2C** tras evaluar estado real (`1` local operativo, `2` admins activos, mesero cobra):
  - **2A diferida:** `sucursales`, `miembros_sucursal`, `permisos_rol`, `hash_pin_pos` y evolución de las 79 políticas RLS existentes.
  - **2C diferida:** auto-registro `cliente`, Email OTP, Custom Access Token Hook y cierre de `costo`/`sku` sobre `authenticated`.
- **Aprobado e implementado únicamente MVP Etapa 2B** directamente sobre `public.perfiles` sin alterar `perfiles_rol_check` ni ninguna de las políticas RLS operativas existentes.
- **Estado frente a remoto:** **`F1-2B-M1` y Edge Functions NO aplicadas a remoto.** Rama `feat/f1-bloque2-identidad` lista para PR y revisión antes de desplegar.

### 7.2 Cambios Implementados

| Capa | Archivo | Descripción |
| :--- | :--- | :--- |
| Migración BD (`F1-2B-M1`) | [`20261206090000_f1_2b_m1_perfiles_alta_personal_y_cambio_clave.sql`](../../supabase/migrations/20261206090000_f1_2b_m1_perfiles_alta_personal_y_cambio_clave.sql) | Añade `tipo_cuenta` (`personal \| cliente`), `debe_cambiar_clave` (`boolean`) y `telefono` a `public.perfiles`; revoca `INSERT`/`UPDATE`/`DELETE` directo en `perfiles` a `authenticated`/`anon`; actualiza `privado.manejar_nuevo_usuario_auth()` + trigger `al_crear_usuario_auth` (`AFTER INSERT OR UPDATE OF email, raw_user_meta_data, raw_app_meta_data`) para altas atómicas `panel_admin` sin resurrección posterior; expone `completar_primer_cambio_clave_v1()` (`SECURITY DEFINER`, `search_path=''`, `authenticated` + `tipo_cuenta='personal'`) y las RPCs exclusivas `service_role`: `revocar_sesiones_usuario_v1(uuid)`, `admin_existe_email_perfil_v1(text)` (comparación exacta `lower(btrim(email))` sin wildcards `LIKE`) y `admin_gestionar_personal_v1(...)` (transacción atómica con `SELECT ... FOR UPDATE` en orden determinístico sobre admins activos, `UPDATE public.perfiles`, revocación de sesiones e `INSERT` explícito en `registros_auditoria`); amplía auditoría con `tipo_cuenta`. |
| Rollback BD | [`rollback_f1_2b_m1_perfiles_alta_personal_y_cambio_clave.sql`](../../supabase/rollbacks/rollback_f1_2b_m1_perfiles_alta_personal_y_cambio_clave.sql) | Rollback idempotente completo (triggers, las 4 RPCs nuevas, `GRANT`s y columnas). |
| Tests pgTAP | [`f1_2b_personal_y_cambio_clave.test.sql`](../../supabase/tests/database/f1_2b_personal_y_cambio_clave.test.sql) / [`f2_rbac_y_auditoria.test.sql`](../../supabase/tests/database/f2_rbac_y_auditoria.test.sql) | `44` aserciones nuevas (invariantes `0006=0/0008=0/0011=0`, rechazo `admin`/`cocinero`/`pendiente` en `INSERT` y `UPDATE`, flujo GoTrue 2-step + no resurrección, abuso `42501` en `UPDATE/INSERT/DELETE/SELECT`, aislamiento multi-fila y bloqueo `tipo_cuenta='cliente'` en `completar_primer_cambio_clave_v1`, `revocar_sesiones_usuario_v1`, `admin_existe_email_perfil_v1` sin colisión `_`, `admin_gestionar_personal_v1` con rollback atómico ante fallo en auditoría, aislamiento `cocinero` POS) y ajuste `42501` en `f2_rbac_y_auditoria`. |
| Edge Functions & Config | [`admin-auth.ts`](../../supabase/functions/_shared/admin-auth.ts), [`crear-cuenta-personal/index.ts`](../../supabase/functions/crear-cuenta-personal/index.ts), [`gestionar-personal/index.ts`](../../supabase/functions/gestionar-personal/index.ts), [`config.jsonc`](../../supabase/config.jsonc) | Allowlist CORS (`https://nordikos-grill-house-frontend.vercel.app` + `http://localhost:4200` + secreto `ALLOWED_ORIGINS`), verificación criptográfica JWT (`getUser()` + perfil `admin` activo), `"verify_jwt": false` en `config.jsonc` para `OPTIONS` sin `Authorization`, límite `<= 16 KB` en `Content-Length` y lectura de stream (`413 PAYLOAD_TOO_LARGE`), `EMAIL_REGEX` sin `%`/`\\` y comparación exacta vía `admin_existe_email_perfil_v1` (tolerando `_`), contraseña temporal >=16 chars CSPRNG (mostrada 1 vez), compensación `deleteUser` sin huérfanos, rate limit (`20/h`) y mutación atómica vía `admin_gestionar_personal_v1` propagando fallos sin responder `200` con `session_revoked: false`. |
| Frontend Angular | `database.types.ts`, `auth.services.ts`, `auth-guard.ts`, `auth-routing.ts`, `log-in.ts`, `change-password.ts`, `staff.service.ts`, `manage-staff.ts`, `app.routes.ts`, `navbar.ts`, `navbar.html`, `app.config.ts`, `onboarding-guards.spec.ts`, `staff.service.spec.ts` | Señales `isAdmin`, `isPosStaff`, `mustChangePassword`, exclusión `tipo_cuenta === 'cliente'`, fallback `42703`/`PGRST204`, `changePasswordGuard` sin bucles hacia `/auth/change-password`, `takeUntilDestroyed()` en `ChangePasswordComponent`, rutas `/orders/*` restringidas con `roleGuard(POS_ROLES)`, `/staff` (`roleGuard(['admin'])`), traducción de `PAYLOAD_TOO_LARGE`/`MANAGE_STAFF_TRANSACTION_FAILED` y enlace `Personal` solo admin en navbar. |

### 7.3 Verificación Local Ejecutada (Sin tocar remoto)
- **Rollback idempotente (`psql -v ON_ERROR_STOP=1`):** `rollback_f1_2b_m1_perfiles_alta_personal_y_cambio_clave.sql` ejecutado **2 veces consecutivas** (`COMMIT` -> `COMMIT`), además verificado con datos vivos creados por el flujo 2B dejando esquema, `GRANT`s y trigger idénticos a PR #5.
- **`npx supabase db reset --yes`:** Exit **`0`** (`26` migraciones + `seed.sql`).
- **`npx supabase test db`:** **PASS (`Files=7, Tests=223`)**, incluyendo `44` aserciones en `f1_2b_personal_y_cambio_clave.test.sql`.
- **`npx ngc --noEmit -p tsconfig.app.json` y `tsc --noEmit -p tsconfig.spec.json`:** Exit **`0`**.
- **`npx ng test --no-watch --browsers=ChromeHeadless --progress=false`:** **`140 SUCCESS` (`0 FAILED`)**.
- **Suite E2E local contra Edge Functions (`npx supabase functions serve`):** PASS completo (`OPTIONS`/`POST` CORS y `403 FORBIDDEN_ORIGIN`, `401`, `403`, `400` roles prohibidos y `%`, `201` con correo `_` tras `a1b`/`a2b`, `413 PAYLOAD_TOO_LARGE` en body `> 16 KB`, duplicado `409`, onboarding completo, cambio de rol, auto-protección `409`, desactivación + revocación inmediata de `refreshSession`, aborto atómico `500 MANAGE_STAFF_TRANSACTION_FAILED` al fallar auditoría conservando `activo=true` y sesiones, carrera concurrente HTTP + SQL paralelo de 2 admins dejando exactamente `1` admin activo, y compensación `deleteUser` con `0` huérfanos en `crear-cuenta-personal`).

### 7.4 Reglas Operativas, CORS y Secuencia de Despliegue 2B
- **Nunca borrar usuarios con historial:** las tablas inmutables `public.registros_auditoria` y `public.eventos_pedido` tienen `ON DELETE SET NULL` hacia `perfiles` + trigger `append-only` (`bloquear_mutacion_append_only`), por lo que eliminar una cuenta que ya generó auditoría o eventos en Postgres falla por diseño. En producción, toda baja de personal debe hacerse exclusivamente vía desactivación (`activo = false`), nunca mediante borrado.
- **CORS y secreto `ALLOWED_ORIGINS`:** el allowlist por defecto permite solo `https://nordikos-grill-house-frontend.vercel.app` y `http://localhost:4200`. Si se necesita probar desde un Preview Deployment de Vercel (`*.vercel.app`), configurar temporalmente el secreto `ALLOWED_ORIGINS` en Supabase Edge Functions con los orígenes autorizados separados por coma (jamás `*`).
- **Secuencia obligatoria de despliegue (sin invertir):**
  1. Merge de PR #6 a `main` -> aplicar `npx supabase db push --remote` y verificar `get_issues`.
  2. Desplegar Edge Functions `crear-cuenta-personal` y `gestionar-personal` con `verify_jwt = false` (`--no-verify-jwt`).
  3. Esperar deploy **`READY` de Producción** en `main` en Vercel (nunca sobre Preview sin `ALLOWED_ORIGINS`).

### 7.5 Pendientes Explícitos Diferidos para Etapas Futuras (`2A` / `2C`)
1. **Cierre de `productos.costo` y `productos.sku` para `authenticated` (Etapa 2C):** antes de revocar `SELECT` en `costo`/`sku` a `authenticated`, refactorear `ProductsApi.getAllAdmin`, `ProductsApi.getById`, `ProductsApi.insert` y `ModifiersService` para usar proyecciones/vistas acordes al rol y no romper administración.
2. **Identidad de clientes y consolidación previa al auth (Etapa 2C):** corregir takeover potencial en `create_public_order_request_v1`, agregar índice único case-insensitive `uq_clientes_email_lower` y validar `email_confirmed_at IS NOT NULL` en el trigger/vinculación antes de enlazar `cliente_id`.
3. **Custom Access Token Hook (Etapa 2C):** envolver en `BEGIN ... EXCEPTION` (fail-open seguro sin bloquear logins), retornar los **11 claims** requeridos, validar en entorno local y documentar rollback rápido en Auth; **nunca ejecutar `DROP FUNCTION` mientras el Hook siga habilitado en configuración Auth**.
4. **Reglas operativas obligatorias:**
   - **No crear cuentas `cocinero`** hasta contar con guard, rutas y vista/Módulo KDS propios.
   - **Exigir `enable_confirmations = true` y proveedor SMTP real configurado** antes de habilitar auto-registro público de cuentas `cliente`.
5. **Etapa 2A (Multi-sucursal / PBAC / PIN POS):** diferida hasta existir necesidad real multi-sucursal (`sucursales`, `miembros_sucursal`, `permisos_rol`, `hash_pin_pos`, evolución de `tiene_rol`/`es_staff_activo` preservando `'admin'` y sin regresionar las 79 políticas actuales).

---

## 8. Despliegue y Verificación en Producción — Bloque 2 (Etapa 2B, PR #6)

### 8.1 Secuencia Ejecutada en Producción (`2026-12-07`)
1. **Merge PR #6 (`feat/f1-bloque2-identidad` -> `main`):** mergeado en commit **`6d8463f`** (`6d8463fa8d18c3960c0e8555a0ea45ad333df8d0`), partiendo del head aprobado `aed6b0c`.
2. **Migración BD en Supabase remoto (`dbltmjhhukhjrhyvurlo`):**
   - Respaldo previo disponible en `backups/20261206_pre_f1mb.sql` y `backups/20261206_pre_f1mb_schema.sql` (Docker Desktop detenido tras reinicio del equipo).
   - `npx supabase db push --remote --yes`: aplicada `20261206090000_f1_2b_m1_perfiles_alta_personal_y_cambio_clave.sql`.
   - `npx supabase migration list --remote`: todas las **`26`** migraciones (`20260127000000` .. `20261206090000`) coinciden local = remoto.
3. **`supabase_mcp:get_issues` post-despliegue:**
   - Checks `security`, `performance`, `health` en `complete`; **`0` issues críticos**.
   - Invariantes: **`0006 = 0`**, **`0008 = 0`**.
   - Avisos esperados: `0028` (`create_public_order_request_v1`), `0029` (`14` RPCs `SECURITY DEFINER` para `authenticated`, incluida `completar_primer_cambio_clave_v1()`), `auth_leaked_password_protection` (desactivado en Auth) y `0005_unused_index` (`17`, info).
4. **Verificación SQL en vivo (solo lectura):**
   - `public.perfiles`: `anon` y `PUBLIC` sin privilegios; `authenticated` con únicamente `SELECT` (tabla y columnas); sin `INSERT`/`UPDATE`/`DELETE` directos.
   - `admin_existe_email_perfil_v1(text)`, `admin_gestionar_personal_v1(...)` y `revocar_sesiones_usuario_v1(uuid)`: `SECURITY DEFINER`, `search_path=""`, `EXECUTE` restringido a `postgres` y `service_role`.
   - `completar_primer_cambio_clave_v1()`: `SECURITY DEFINER`, `search_path=""`, `EXECUTE` para `postgres`, `authenticated` y `service_role` (sin `anon`).
   - Los `2` admins reales (`maelu080@gmail.com` y `mbackhoffhernandez@gmail.com`) verificados con `rol='admin'`, `activo=true`, `tipo_cuenta='personal'` y `debe_cambiar_clave=false`.
5. **Edge Functions en producción:**
   - `npx supabase secrets list`: `[]` (`ALLOWED_ORIGINS` activo con el allowlist por defecto: `https://nordikos-grill-house-frontend.vercel.app` y `http://localhost:4200`).
   - Desplegadas con `--no-verify-jwt --use-api --yes`:
     - `crear-cuenta-personal` (`id: 0a90876b-9dbf-47a6-a6af-69b1d29fee73`, `status: ACTIVE`, `version: 1`, `verify_jwt: false`)
     - `gestionar-personal` (`id: 3bcb8113-4512-4a40-bd07-ff1f4fd30135`, `status: ACTIVE`, `version: 1`, `verify_jwt: false`)
6. **Frontend en Vercel Production:**
   - Deployment `dpl_J2XWVrZCq8GjyeKV3fqMxp2m6EFV` (`main` @ `6d8463f`) en estado **`READY`**, sirviendo bajo `https://nordikos-grill-house-frontend.vercel.app`.

### 8.2 Checklist Verificado en Vivo
- **HTTP/CORS remoto contra `crear-cuenta-personal` y `gestionar-personal`:**
  - `OPTIONS` con `Origin: https://nordikos-grill-house-frontend.vercel.app`: **`204`**, `Access-Control-Allow-Origin: https://nordikos-grill-house-frontend.vercel.app` (no `*`), `Vary: Accept-Encoding, Origin`.
  - `OPTIONS` y `POST` con `Origin: https://evil.example.com`: **`403 FORBIDDEN_ORIGIN`** sin header `Access-Control-Allow-Origin`.
  - `POST` sin `Authorization`: **`401 UNAUTHORIZED`**; `POST` con JWT inválido y body malformado: **`401 INVALID_SESSION`** (`verifyAdminRequest` ejecutado antes de leer/parsear el body); `GET`: **`405 METHOD_NOT_ALLOWED`**.
- **Rutas y renderizado en `https://nordikos-grill-house-frontend.vercel.app` (anónimo):**
  - `/menu`: HTTP `200`, `7` categorías y `62` productos cargados, `0` errores JS/hidratación y `0` errores HTTP >= `400`. *(Nota visual menor: en 1280px la última píldora `Snacks` queda parcialmente recortada al borde derecho del carrusel).*
  - `/auth/log-in`: HTTP `200`, formulario de login renderizado sin errores JS ni de hidratación.
  - `/staff` y `/auth/change-password`: redirigen a `/auth/log-in` con `0` errores JS o HTTP >= `400`.

### 8.3 Pendiente de Smoke Test Autenticado por el Propietario
*(No ejecutado automáticamente por requerir credenciales reales de los administradores y mantener intactas sus sesiones):*
1. Ingresar a `https://nordikos-grill-house-frontend.vercel.app/auth/log-in` con cuenta admin y confirmar acceso normal (sin redirección a `/auth/change-password`) y visibilidad de **Personal** (`/staff`).
2. Crear 1 cuenta de prueba con rol `mesero`, copiar la contraseña temporal de un solo uso y probar en incógnito: redirección obligatoria a `/auth/change-password`, bloqueo hacia `/orders` y `/staff` antes de cambiar contraseña, y acceso al POS tras completarla.
3. Desactivar (`activo = false`) la cuenta de prueba desde `/staff` (sin intentar borrarla, ya que `registros_auditoria` es append-only) y confirmar revocación inmediata de su sesión.
4. Evaluar activación de **Leaked Password Protection** en Supabase Dashboard (`Authentication -> Sign In / Providers / Password Security`).


---

## 9. Etapa 2C — Cliente Autoregistrable, Cierre de `costo`/`sku`, Turnstile, Email OTP, `/mi-cuenta` y Hook JWT

### 9.1 Sub-etapa 2C-1 — Cierre de `costo`/`sku` y RLS de Catálogo (Desplegado en PR #10)
- **Migraciones:**
  - `20261207100000_f1_2c_m1a_rpcs_catalogo_admin_costo_sku.sql` (`admin_obtener_costos_catalogo_v1`, `admin_crear_producto_v1`, `admin_actualizar_producto_v1`, `admin_guardar_modificador_v1`). Aplicada en remoto antes de fusionar PR #10 para despliegue zero-downtime.
  - `20261207101500_f1_2c_m1b_cierre_costo_sku_y_rls_catalogo.sql` (grants por columna omitiendo `costo`/`sku` en `productos`, `producto_variantes` y `modificadores` para `authenticated`; RLS `SELECT` para catálogo y lookup checkout `metodos_pago`/`tipos_servicio` con `(SELECT privado.es_staff_activo()) OR visible`). Aplicada tras confirmar `READY` de `dpl_35npGFaDUmE64FyJR7XYLaYAQ3mK` en Vercel (`main` @ `d73c9c8`).
- **Frontend:** refactors en `ProductsApi`, `ProductsService`, `ModifiersService`, `CategoriesApi`, `CategoriesService` (eliminando `SELECT *` y `productos(count)` reemplazado por `productos(id)`).
- **Verificación Remota:** `0` fugas en `column_privileges`, `SELECT costo` bloqueado con `42501`, `admin_obtener_costos_catalogo_v1` bloqueado para no-staff con `42501`, y lectura completa (`73` productos) para `admin`.

### 9.2 Sub-etapas 2C-2 y 2C-3 — Identidad Cliente, Flujo Dual `/menu`, Turnstile, Email OTP, `/mi-cuenta` y Auth Hook
- **Base de Datos:**
  - `20261207120000_f1_2c_m2_cliente_autoregistro_linking_y_rls.sql`: rol `'cliente'` en `perfiles_rol_check`; extensión aditiva de `public.clientes` (`usuario_id`, `referencias_habituales`, `fecha_nacimiento`, `puntos_disponibles`, `telefono_normalizado`, índices únicos parciales e índices en `order_requests`/`orders`); `privado.cliente_id_actual()` y `privado.vincular_cliente_verificado(...)` (vinculación únicamente tras `email_confirmed_at IS NOT NULL` y coincidencia verificada de correo); trigger `al_crear_usuario_auth` soportando alta pública de clientes + transición `panel_admin` intacta; endurecimiento anti-takeover en `create_public_order_request_v1`; RPC `actualizar_mi_perfil_cliente_v1`; y RLS `SELECT` propio con InitPlan (1 permisiva por tabla/cmd) en `clientes`, `order_requests*`, `orders*`.
  - `20261207133000_f1_2c_m3_custom_access_token_hook.sql`: función fail-open `privado.custom_access_token_hook(event jsonb)` leyendo `public.perfiles` y preservando íntegros los claims estándar de GoTrue (`supabase_auth_admin` + `service_role` únicamente).
  - `20261207150000_f1_2c_m4_perfil_personal_update_rpc.sql`: RPC segura `actualizar_mi_perfil_personal_v1(p_nombre_completo, p_telefono)` para edición de datos personales propios del staff activo sin reabrir `UPDATE` directo sobre `public.perfiles` ni exponer `rol`/`activo`.
  - Rollbacks idempotentes probados 2 veces seguidas con `COMMIT` para `M1a`, `M1b`, `M2`, `M3` y `M4`.
- **Frontend Angular:**
  - Cloudflare Turnstile (`0x4AAAAAAGkz3xzDuM-honLV`) vía `TurnstileWidgetComponent` (SSR-safe, alineado al ancho limpio del formulario sin doble borde y diagnóstico legible ante `110200`/Brave Shields) en `/auth/log-in`, `/auth/sign-up`, `/auth/forgot-password` y reenvío de `/auth/verify-otp`; homologado logo circular oficial (`logo 2 nordicos.jpg`), política de clave consistente y preservación de `returnUrl` en `/auth/sign-up` y `/auth/log-in`.
  - Redirección inteligente en ruta raíz `/` y comodín `**` (`rootRedirectFn` con `@capacitor/core`): en Web/Vercel dirige directo a `/menu` para clientes/invitados (manteniendo QRs existentes intactos) y a `/home` para staff activo; en APK Android mantiene inicio hacia el sistema interno POS/Login; logo del navbar POS fijado a `/home`.
  - Flujos completos Email OTP (`verifyOtp` `signup`/`recovery`), recuperación de clave sin magic-links obligatorios (`/auth/forgot-password`), cambio voluntario con `reauthenticate()`, y `customerGuard` para `/mi-cuenta`.
  - Portal `/mi-cuenta` + flujo dual en `/menu` (con botones visibles de `Iniciar sesión` / `Crear cuenta` en desktop/móvil y banner bajo el hero, historial cliente multidispositivo unificado también dentro de `PublicCart`, y botones responsivos móvil-first en `/mi-cuenta` y `/staff`). Pedidos rápidos como invitado 100% intactos (descartando cualquier GPS viejo guardado en perfil/borrador), prellenado multi-dispositivo desde cuenta `cliente`, confirmación obligatoria de ubicación actual fresca o modo manual en delivery, historial persistente en tiempo real (solicitud + orden aceptada), compartir/enviar comanda por WhatsApp y botón reordenar contra stock y precios vigentes.
  - Perfil interno `/mi-perfil` (`privateGuard`) rediseñado con barra superior fija (`Volver al inicio`), hero de identidad y pestañas modernas (`Datos personales` editables vía `actualizar_mi_perfil_personal_v1` + mapa de permisos de rol, y `Seguridad y clave` con botón responsivo ancho completo en móvil) accesible desde el navbar para personal activo (`admin`, `gerente`, `cajero`, `mesero`, `cocinero`) y sección Seguridad de `/mi-cuenta` homologada con verificación de `contraseña actual` + nueva clave + Turnstile (y fallback automático a código OTP `nonce` si `Secure password change` está activo en GoTrue). Recuperación `/auth/forgot-password` por código OTP en 3 pasos con inicio de sesión automático al guardar la nueva clave.
- **Dashboard Supabase y Móvil (Cierre Etapa 2C):**
  - Confirmados en producción `Turnstile by Cloudflare` (`Attack Protection`), `privado.custom_access_token_hook` (`Auth Hooks`), `Gmail SMTP` (`smtp.gmail.com:465`), plantillas HTML de marca y compilación actualizada del APK Android (`app-debug.apk`).

### 9.3 Próximo Hito de la Hoja de Ruta
- **Siguiente etapa del proyecto:** **Fase 2 — Cajas, Arqueo Ciego y Split Bill**.
