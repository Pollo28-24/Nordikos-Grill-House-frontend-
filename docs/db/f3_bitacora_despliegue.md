# Bitácora de Diseño y Despliegue — Fase 3 (`Salones, Mesas QR, KDS y Cola de Impresión`)

> **Proyecto:** Nórdikos Grill House (`dbltmjhhukhjrhyvurlo`)  
> **Base de partida:** `main` @ `8afc48f` (PR #18 mergeado; `34/34` migraciones previas sincronizadas hasta `20261208100000`)  
> **Motor verificado:** PostgreSQL `17.6` (`170006`) tanto en producción remota como en contenedor local `supabase_db_Nordikos_Grill_House` (`NULLS NOT DISTINCT` soportado nativamente).

---

## 1. Decisiones y Ajustes Cerrados (Arquitectura Fase 3)

1. **Mono-sucursal compatible (`D1`)**: sin `public.sucursales` ni `privado.tiene_permiso`; se usa `sucursal_id bigint NOT NULL DEFAULT 1 CHECK (sucursal_id >= 1)` y autorización estricta con `privado.tiene_rol(text[])` / `privado.es_staff_activo()`. Flag operativa mínima en `public.configuracion_operativa` (`pedidos_web_activos`, `pedidos_qr_activos`, `mensaje_cierre_qr`).
2. **Saneamiento con corte explícito (`D2`)**: corte único `v_corte := now()` en `F3-M2`; ítems abiertos previos a `v_corte - 12h` pasan a `estado_cocina = 'servido'` sin alterar `orders.estado_pedido` ni montos; tickets previos no impresos pasan a `estado_impresion = 'archivado_historico'`. Despliegue a producción siempre fuera de horario de servicio.
3. **Ruteo por estación, rondas e idempotencia (`D3`)**: estaciones `parrilla`, `cocina` y `barra`; categorías `4,5,6,8 -> parrilla`, `7,10 -> cocina`, `9 -> barra`; el producto sobrescribe categoría. `orders_create_v1` (manteniendo ambas firmas de 7 y 13 args) y `accept_order_request` generan `'ticket_cocina'` por cada estación distinta (`imprime_comanda = true`) en **todos** los tipos de servicio además de preservar `'ticket_llevar'` para `Para llevar`/`Delivery`. Clave única `uq_tickets_order_ronda_estacion_tipo` (`(order_id, ronda, estacion_cocina_id, tipo) NULLS NOT DISTINCT`).
4. **Mesas QR y cierre atómico (`D4`, `D5`)**: múltiples cuentas por mesa; liberación atómica (`SELECT ... FOR UPDATE` sobre `mesas` + recuento de órdenes `pendiente`/`confirmado` en la misma transacción). `registrar_pago_orden_v1` y `cobrar_ordenes_masivo_v1` incorporan `p_cerrar_orden(es) boolean DEFAULT false` para convivir con *"Crear y Cobrar en Caja"* sin marcar `'entregado'` prematuramente. `obtener_qr_mesas_v1` restringida solo a `admin`/`gerente`; `resolver_mesa_por_token_qr` con mensaje genérico único y rate limit (sin prometer timing constante).
5. **Visibilidad dual (`D6`)**: `productos.visible_pos` y `productos.visible_menu_web` manteniendo `visible` deprecada y sincronizada vía `privado.sincronizar_visibilidad_producto()`; blindaje `costo`/`sku` preservado en grants por columna.
6. **Rol `'cocinero'` y KDS (`D7` — Opción 1)**: en `F3-M3`, `'cocinero'` queda excluido de `SELECT` directo y Realtime WAL de `public.orders`, `public.order_items` y `public.order_item_modificadores` (`0` filas); KDS escucha señal Realtime pura (`public.kds_senales` + `public.tickets`, sin precios ni PII) y refetchea por RPC `SECURITY DEFINER` `obtener_cola_kds_v1`. En `mesas`, `token_qr` queda excluido de `SELECT` directo y de la columna-list publicada en `supabase_realtime`.

---

## 2. Máquinas de Estado Formales

### 2.1 `public.order_items.estado_cocina` (todo retroceso registra auditoría en `registros_auditoria` y `eventos_pedido`)

| Estado origen | Estado destino | Roles permitidos | Condición / Notas y Auditoría |
| :--- | :--- | :--- | :--- |
| `pendiente` | `en_preparacion` | `cocinero`, `mesero`, `cajero`, `gerente`, `admin` | Fija `iniciado_en = now()` sin disparar recálculo financiero. |
| `pendiente` | `listo` | `cocinero`, `mesero`, `cajero`, `gerente`, `admin` | Atajo de 1 toque (ej. `barra`); fija `iniciado_en = COALESCE(iniciado_en, now())`, `listo_en = now()`. |
| `en_preparacion` | `listo` | `cocinero`, `mesero`, `cajero`, `gerente`, `admin` | Fija `listo_en = now()`. Retorna `orden_completa_lista` para aviso a mesero. |
| `listo` | `servido` | `cocinero`, `mesero`, `cajero`, `gerente`, `admin` | Estado terminal; fija `servido_en = now()`. |
| `en_preparacion` | `pendiente` *(retroceso)* | `cocinero`, `gerente`, `admin` | Corrección operativa; **registra auditoría obligatoria** en `registros_auditoria` y `eventos_pedido` (`kds_estado_retrocedido`). |
| `listo` | `en_preparacion` *(retroceso)* | `cocinero`, `gerente`, `admin` | Devolución a estación; **registra auditoría obligatoria** en `registros_auditoria` y `eventos_pedido` (`kds_estado_retrocedido`). |
| `pendiente`, `en_preparacion`, `listo` | `cancelado` *(terminal)* | `mesero`, `cajero`, `gerente`, `admin` *(solo vía RPCs de cancelación/ajuste)* | Nunca desde KDS; ejecutado únicamente por `ajustar_cantidad_item_orden_v1(..., 0)`, `cancelar_item_orden_v1`, `cancelar_orden_v1` o `cancelar_orden_auditada_v1` con motivo registrado. |

### 2.2 `public.tickets.estado_impresion`

| Estado origen | Estado destino | Roles / Mecanismo | Regla operativa |
| :--- | :--- | :--- | :--- |
| `pendiente` | `reclamado` | `admin`, `gerente`, `cajero`, `mesero`, `cocinero` (`reclamar_tickets_impresion_v1`) | Bloqueo `FOR UPDATE SKIP LOCKED`, incrementa `intentos_impresion`, fija lease `reclamado_en`. |
| `reclamado` | `pendiente` | Automático al vencer lease (`reclamar_tickets_impresion_v1`) | Recuperación de reclamos huérfanos por desconexión Bluetooth/navegador (>120s). |
| `reclamado` | `impreso` | Bluetooth ACK / Web / Desktop / manual (`confirmar_ticket_impreso_v1`) | Marca `impreso = true`, `impreso_en = now()`. |
| `reclamado` | `enviado` | RawBT (`confirmar_ticket_impreso_v1`) | Despacho optimista sin ACK hardware; conserva `impreso = false`, `enviado_en = now()`, botón **Confirmar / Reimprimir** visible en UI. |
| `reclamado`, `enviado` | `error` | Reporte de fallo (`reportar_error_impresion_v1`) | Registra `ultimo_error`, mantiene `impreso = false`. |
| `enviado` | `impreso` | Confirmación manual POS (`confirmar_ticket_impreso_v1`) | Operador confirma que el ticket físico salió en impresora. |
| `error`, `enviado`, `impreso` | `pendiente` | Botón **Reimprimir** (`reencolar_ticket_impresion_v1`) | Reencola para nueva emisión explícita. |
| `pendiente`, `reclamado`, `error` | `archivado_historico` *(terminal)* | Backfill corte `F3-M2` o cancelación de ítem/orden | Excluido de colas de impresión y contadores pendientes. Nunca reencolable. |

---

## 3. Historial por Migración y Sub-PR

### PR 1 — `F3-M1`: Esquema de Salones, Mesas QR, Estaciones y Visibilidad Dual (Verificado Localmente)

- **Migración:** `supabase/migrations/20261208110000_f3_m1_salones_mesas_estaciones_y_esquema.sql`
- **Rollback idempotente:** `supabase/rollbacks/rollback_f3_m1_salones_mesas_estaciones_y_esquema.sql`
- **Tests pgTAP:** `supabase/tests/database/f3n_esquema_rls_y_grants.test.sql` (`42/42`)
- **Sincronización local:** `supabase/seed.sql` (mapeo condicional de categorías `4..10`; notar que **`seed.sql` no se ejecuta en remoto**) y `src/app/core/models/database.types.ts` (`npm run supabase:types`).
- **Cambios clave:**
  - Nuevas tablas con RLS e índices `0001`: `configuracion_operativa`, `zonas`, `estaciones_cocina`, `mesas` (`token_qr >= 128 bits`), `configuracion_impresion`.
  - Evolución aditiva en `categorias`, `productos` (`visible_pos`, `visible_menu_web`, `estacion_cocina_id`, `tiempo_preparacion_min` + trigger `trg_sincronizar_visibilidad_producto` + auditoría ampliada en `privado.registrar_auditoria_catalogo()`), `orders`, `order_items`, `order_requests`, `tickets` (incluyendo índice único `uq_tickets_order_ronda_estacion_tipo` con `NULLS NOT DISTINCT`).
  - Grants por columna preservando bloqueo de `costo`/`sku` en `productos` y excluyendo `mesas.token_qr` de todo `SELECT` directo (`42501` incluso para `admin` vía PostgREST directo).
  - Seeds iniciales: estaciones `parrilla`, `cocina`, `barra`; mapeo de categorías `4..10`; zonas `Salón Principal` y `Terraza`; 10 mesas iniciales (`M1..M6`, `T1..T4`).
- **Puertas verificadas localmente tras `F3-M1`:**
  - `npx supabase db reset --yes`: **PASS** (`35/35` migraciones + `seed.sql`).
  - Prueba de rollback idempotente (`rollback → rollback → apply → rollback → apply` con `psql -v ON_ERROR_STOP=1`): **PASS** sin errores.
  - `npx supabase test db`: **13/13 archivos, 423/423 tests PASS** (`381` existentes + `42` nuevos en `f3n_esquema_rls_y_grants.test.sql`).
  - `npx ngc --noEmit -p tsconfig.app.json`: exit `0`.
  - `npx tsc --noEmit -p tsconfig.spec.json`: exit `0`.
  - `npx ng test --no-watch --browsers=ChromeHeadless --progress=false`: **161/161 SUCCESS**.
  - Advisors locales y remotos (`0001`, `0006`, `0008`, `0011`): `0` issues en todas las tablas nuevas y modificadas de Fase 3 *(el único `1` en consulta estricta `indpred IS NULL` corresponde tanto en local como en producción remota a `public.clientes.clientes_usuario_id_fkey`, que usa índice único parcial de `F1-2C-M2`; `supabase get_advisors` en remoto reporta `0` errores `0001`)*.

### Bloque BD Completo — `F3-M2a`, `F3-M2b` y `F3-M3` (Verificados Localmente, Pendientes de Promoción)

1. **`F3-M2a` (Saneamiento con corte explícito, helpers atómicos y ruteo de tickets):**
   - **Migración:** `supabase/migrations/20261208113000_f3_m2a_saneamiento_tickets_y_ruteo.sql`
   - **Rollback verbatim:** `supabase/rollbacks/rollback_f3_m2a_saneamiento_tickets_y_ruteo.sql`
   - **Cambios:** `privado.resolver_estacion_producto`, `privado.sincronizar_estado_mesa_orden`, `privado.encolar_tickets_ronda_v1`, `privado.archivar_tickets_ronda_sin_items_v1`, `public.v_cola_kds` (`security_invoker = true`), backfill con corte único `v_corte := now()` y `RAISE EXCEPTION` duro; actualización retrocompatible de `admin_crear_producto_v1`, `admin_actualizar_producto_v1`, `orders_create_v1` (conserva firma 7-arg offline + 13-arg `DEFAULT NULL` solo en args 12..13), `agregar_items_orden_v1` (ronda adicional + `p_batch_request_id`), `ajustar_cantidad_item_orden_v1`, `cancelar_orden_v1`, `cancelar_orden_auditada_v1`.
2. **`F3-M2b` (Mesas atómicas, Menú QR + rate limit, Solicitudes Web, Pagos con cierre opcional, KDS y Cola de Impresión):**
   - **Migración:** `supabase/migrations/20261208114500_f3_m2b_mesas_qr_kds_e_impresion.sql`
   - **Rollback verbatim:** `supabase/rollbacks/rollback_f3_m2b_mesas_qr_kds_e_impresion.sql`
   - **Tests pgTAP (`M2a + M2b`):** `supabase/tests/database/f3n_mesas_qr_kds_e_impresion.test.sql` (`77/77`)
   - **Cambios:** `privado.qr_lookup_rate_limit` + `privado.extraer_bucket_qr()`, `resolver_mesa_por_token_qr` (rate limit > 30 req/min por bucket + mensaje unificado `TABLE_NOT_FOUND`), `create_public_order_request_v1` (conviven 9-arg legacy sin cambios en `f1_tramo_1a` y 10-arg con `p_mesa_token`), `accept_order_request`, `rechazar_solicitud_pedido_v1`, `obtener_qr_mesas_v1` (solo `admin`/`gerente`), `rotar_token_qr_mesa_v1`, `admin_gestionar_mesa_v1`, `cambiar_estado_mesa_manual_v1`, `cambiar_servicio_o_mesa_orden_v1` (bloqueos ascendentes por `mesa_id`), `actualizar_configuracion_operativa_v1`, `registrar_pago_orden_v1` (wrapper 3-arg `p_cerrar_orden=false` + 4-arg), `cobrar_ordenes_masivo_v1`, `actualizar_estado_pedido_v1`, `actualizar_estado_pedido_masivo_v1`, `obtener_cola_kds_v1`, `kds_avanzar_estado_item_v1`, `kds_avanzar_ronda_estacion_v1`, `reclamar_tickets_impresion_v1` (`SKIP LOCKED` + lease), `confirmar_ticket_impreso_v1` (`RawBT` -> `'enviado'`), `reportar_error_impresion_v1`, `reencolar_ticket_impresion_v1`, y membresía `supabase_realtime` para `order_items`, `tickets` y `mesas` (excluyendo `token_qr`).
3. **`F3-M3` (Habilitación de `'cocinero'` + Aislamiento KDS Opción 1 Pura y Señal Realtime `kds_senales`):**
   - **Migración:** `supabase/migrations/20261208120000_f3_m3_rol_cocinero_y_aislamiento_kds.sql`
   - **Rollback verbatim:** `supabase/rollbacks/rollback_f3_m3_rol_cocinero_y_aislamiento_kds.sql`
   - **Tests pgTAP (`M3`):** `supabase/tests/database/f3n_cocinero_aislamiento_y_alta.test.sql` (`54/54`) + actualización Opción 1 en `f1_2b_personal_y_cambio_clave.test.sql` y `f1n_sec02_rbac_ordenes.test.sql`.
   - **Cambios:** `privado.manejar_nuevo_usuario_auth()`, `public.admin_gestionar_personal_v1()`, `supabase/functions/_shared/admin-auth.ts`, `crear-cuenta-personal/index.ts`, `gestionar-personal/index.ts`, `AuthService`, `StaffService`, `ManageStaffPage`, políticas `rbac_select_orders`, `rbac_select_order_items`, `rbac_select_order_item_modificadores` (expulsan `'cocinero'` -> `0` filas en todas ellas), `rbac_select_tickets` (restringe `'cocinero'` a `tipo = 'ticket_cocina'`) y `rbac_update_tickets` (quita `'cocinero'` de escritura directa).
   - **Esquema Realtime puro KDS (`public.kds_senales`) y aislamiento de `tickets`:**
     - Medición previa: evaluar `privado.es_orden_activa_cocina(order_id)` dentro de `rbac_select_order_items` ejecutó `SubPlan 3` por fila (`93` invocaciones en `93` filas locales, `20.364 ms`, `974` buffers) y `public.order_items` en `supabase_realtime` replicaba `precio_unitario` y `total` en WAL.
     - Decisión final aplicada: se eliminó `privado.es_orden_activa_cocina()`, se retiró `public.order_items` de `supabase_realtime`, se cerró `SELECT` de `order_items` y `order_item_modificadores` para `'cocinero'`, se restringió `rbac_select_tickets` y `reclamar_tickets_impresion_v1` para que `'cocinero'` solo vea/reclame `tipo = 'ticket_cocina'` (nunca `'ticket_llevar'` ni `'cuenta'`), y se creó `public.kds_senales (order_id PK, ronda, estacion_cocina_id, tipo_evento, actualizado_en)` alimentada por triggers `SECURITY DEFINER` (`privado.emitir_senal_kds_item()` / `emitir_senal_kds_orden()`). Resultado medido: `EXPLAIN ANALYZE` sobre `kds_senales` = `0.193 ms` (`InitPlan 1`, `5` buffers, `O(1)`) con `0` montos y `0` PII en Realtime.
     - **Retención acotada de `public.kds_senales`:** al usar `order_id` como `PRIMARY KEY` con `ON CONFLICT (order_id) DO UPDATE`, cada orden genera a lo sumo `1` fila (sin histórico por ítem/cambio); además, `privado.emitir_senal_kds_orden()` purga automáticamente las señales `'orden_cerrada'` con `actualizado_en < now() - interval '24 hours'` cada vez que cierra una orden, manteniendo la tabla acotada sin `pg_cron`.
- **Puertas de calidad del Bloque BD completo (`M1..M3`):**
  - `npx supabase db reset --yes`: **PASS** (`38/38` migraciones + `seed.sql`).
  - Pruebas dobles de rollback idempotente (`M1`, `M2a`, `M2b`, `M3`): **PASS** (`exit 0` en todas las vueltas).
  - `npx supabase test db`: **15/15 archivos, 554/554 assertions PASS**.
  - Advisors tras `F3-M3` (`kds_senales`): `f3_0001 = 0`, `public_0006 = 0`, `public_0008 = 0`, `advisor_0011 = 0` (`global_0001_strict = 1` corresponde únicamente a `public.clientes.clientes_usuario_id_fkey` con índice único parcial heredado).
  - **Validación PostgREST real (`HTTP 200`, `0` `PGRST203`):** probadas por nombre de parámetro `create_public_order_request_v1` (4 keys parciales, 9 keys y 10 keys QR), `orders_create_v1` (7/11/13 args), `agregar_items_orden_v1` (4/5 args), `registrar_pago_orden_v1` (2/3/4 args) y `cobrar_ordenes_masivo_v1` (1/3 args).
  - `npm run supabase:types` (`src/app/core/models/database.types.ts`): regenerado y verificado.
  - `npx ngc --noEmit -p tsconfig.app.json`: exit `0`.
  - `npx tsc --noEmit -p tsconfig.spec.json`: exit `0`.
  - `npx ng test --no-watch --browsers=ChromeHeadless --progress=false`: **163/163 SUCCESS** (`161` existentes + `2` nuevos de `cocinero` en `auth-rbac.spec.ts` y `staff.service.spec.ts`).

---

## 3.1 Alcance Real del Rate Limit QR (`privado.qr_lookup_rate_limit`) y Compatibilidad Frontend Actual

### Alcance honesto de `privado.extraer_bucket_qr()` / `resolver_mesa_por_token_qr`
- **Qué clave usa como bucket y qué cuenta:** `privado.extraer_bucket_qr()` lee de `current_setting('request.headers', true)` la primera IP de `x-forwarded-for`, o en su defecto `x-real-ip` / `cf-connecting-ip` (`ip:<primeras_80_chars>`); si no hay cabecera IP usa `request.jwt.claim.sub` (`sub:<uuid>`); y si ambos faltan cae en `'anon:global'`. **Cuenta únicamente consultas fallidas (`TABLE_NOT_FOUND`: token inválido, rotado, vacío o mesa/zona inactiva)** con límite de **`30` fallos por minuto** (`date_trunc('minute', now())`); una vez alcanzado `>= 30` fallos, ese bucket queda bloqueado (`QR_RATE_LIMITED`) el resto del minuto incluso ante reintentos válidos. Cada invocación ejecuta `DELETE FROM privado.qr_lookup_rate_limit WHERE window_start < now() - interval '15 minutes'`, manteniendo la tabla auto-purgada.
- **Qué sí frena:** fuerza bruta / enumeración de tokens inválidos desde una IP o sesión individual, **sin generar falsos positivos bajo el NAT / Wi-Fi compartido del restaurante** cuando múltiples comensales escanean QR reales en paralelo durante el servicio.
- **Qué NO frena (límites reales):**
  1. **Confianza en `x-forwarded-for` según el proxy:** la primera IP de `x-forwarded-for` solo es confiable cuando el proxy inverso de borde (Cloudflare / Vercel / Kong de Supabase) sobrescribe o antepone la IP real; si una petición pudiera alcanzar PostgREST sin un proxy de borde que normalice esa cabecera, un cliente malicioso podría falsificar `x-forwarded-for` y rotar buckets artificialmente.
  2. **Ataques distribuidos / proxy pool:** múltiples IPs reales obtienen buckets independientes de `30` fallos/min cada una.
  3. **Fallback `'anon:global'`:** si en un entorno sin proxy inverso no llegan headers de IP en `anon`, todas las peticiones fallidas anónimas compartirían ese bucket.
  4. **No reemplaza Turnstile:** la creación real del pedido (`create_public_order_request_v1`) sigue exigiendo el flujo Turnstile y validaciones anti-takeover de `F1-2C-M2`.

### Matriz de Compatibilidad — Frontend en Producción (`main`) + APK POS vs BD Fase 3

| Flujo / Caller en Producción (`main`) | Firma / Grant / Política que usa | Compatibilidad tras BD Fase 3 |
| :--- | :--- | :--- |
| `OrdersRequestsService.submitRequest` (`orders-requests.api.ts:48`) | RPC `create_public_order_request_v1` con **9 parámetros nombrados** (`GRANT EXECUTE TO anon, authenticated, service_role`) | **VÁLIDA** (wrapper 9-arg preservado; HTTP 200 sin `PGRST203` en 4, 9 y 10 keys). |
| `OrdersRequestsApi.acceptOrderRequest` (`orders-requests.api.ts:88`) | RPC `accept_order_request(3 args)` (`authenticated, service_role`) | **VÁLIDA** (misma firma; ahora puebla `revisado_por`/`en` y ocupa mesa si `mesa_id` existe). |
| `OrdersRequestsApi.rejectOrderRequest` (`orders-requests.api.ts:96`) | RPC `rechazar_solicitud_pedido_v1(2 args)` (`authenticated, service_role`) | **VÁLIDA** (misma firma; ahora puebla `revisado_por`/`en`). |
| `OrdersService.sendToServer` / cola offline `OrderDatabase` (`orders.service.ts:263`) | RPC `orders_create_v1` con **11 parámetros nombrados** (o firma **7-arg** en APK POS legado) | **VÁLIDA** (7-arg preservada; 11-arg resuelve a 13-arg por `DEFAULT NULL` en args 12..13; HTTP 200 sin `PGRST203`). |
| `OrdersService.addItemsToOrder` (`orders.service.ts:195`) | RPC `agregar_items_orden_v1` con **4 parámetros nombrados** (`DEFAULT NULL` en 5to arg `p_batch_request_id`) | **VÁLIDA** (HTTP 200 sin `PGRST203`; genera `ticket_cocina` ronda `N`). |
| `OrdersRepository.persistItemQuantityAdjustment` / `Cancellation` (`orders.repository.ts:70,106`) | RPCs `ajustar_cantidad_item_orden_v1(4)` y `cancelar_item_orden_v1(3)` | **VÁLIDA** (sincroniza `estado_cocina='cancelado'` y archiva tickets vacíos). |
| `OrdersRepository.persistServiceTypeChange` (`orders.repository.ts:131-165`) | `UPDATE public.orders` sobre columnas `tipo_servicio_id, numero_mesa, direccion_entrega` (`GRANT UPDATE` en `F1N-SEC02` + `rbac_update_orders`; no toca `mesa_id`) | **VÁLIDA con limitación temporal:** NO falla por falta de grant — actualiza `tipo_servicio_id`, `numero_mesa` y `direccion_entrega` sin tocar `orders.mesa_id`, dejando `mesa_id` obsoleto y la mesa anterior en estado `'ocupada'` hasta cerrar la orden o migrar el flujo a `cambiar_servicio_o_mesa_orden_v1`. |
| `OrdersApi.updateOrderStatus` / `bulkUpdateOrderStatus` / `cancelOrder` (`orders.api.ts:76,107,137`) | RPCs `actualizar_estado_pedido_v1`, `actualizar_estado_pedido_masivo_v1`, `cancelar_orden_v1` | **VÁLIDA** (misma firma/grants; ahora sincronizan liberación/ocupación de `mesas`). |
| `CashRegisterApi.registerOrderPayments` (`cash-register.api.ts:193`) | RPC `registrar_pago_orden_v1` con **2 o 3 parámetros nombrados** (`p_cerrar_orden = false` implícito) | **VÁLIDA** (wrapper 3-arg preservado; HTTP 200 en 2, 3 y 4 keys; mantiene `'confirmado'` en *"Crear y Cobrar en Caja"*). |
| `CashRegisterApi.bulkChargeOrders` / `cancelOrderAudited` (`cash-register.api.ts:202,270`) | RPCs `cobrar_ordenes_masivo_v1` (1 o 2 args) y `cancelar_orden_auditada_v1` (6 args) | **VÁLIDA** (`p_cerrar_ordenes DEFAULT false` en masivo; cancelación auditada libera mesa y archiva tickets). |
| `ProductsApi` / `PublicMenu` (`products.api.ts:43,76,179,190`) | `SELECT` público/admin sobre `productos` + `admin_crear_producto_v1` / `admin_actualizar_producto_v1` (`costo`/`sku` bloqueados) | **VÁLIDA** (`visible` heredada sincronizada bidireccionalmente con `visible_menu_web`; políticas Web filtran `visible_menu_web = true`). |
| APK POS Android (`BluetoothPrinterAdapter`, `TicketService`, `SupabaseOrderRepository`) | Lectura de `orders`, `order_items`, `order_item_modificadores`, `pagos_pedido` vía `POS_ROLES` + impresión ESC/POS Bluetooth/PDF/RawBT (0 usos de `.from('tickets')`) | **VÁLIDA** (`POS_ROLES` conservan `SELECT` completo en órdenes/ítems/pagos; `tickets` sigue acumulándose vía RPCs hasta activar panel `Estación Impresora`). |

---

## 4. Orden Obligatorio de Promoción a Producción, Edge Functions y Criterio de Rollback

1. **`supabase/seed.sql` NO se aplica en remoto:** solo corre localmente tras `npx supabase db reset --yes`. Toda semilla requerida en producción (estaciones, mapeo inicial de categorías, zonas/mesas base, `configuracion_operativa` y backfills) viaja exclusivamente dentro de las migraciones idempotentes (`F3-M1` / `F3-M2a` / `F3-M2b` / `F3-M3`).
2. **Ventana fuera de horario de servicio:** indispensable especialmente para `F3-M2a` por el corte único `v_corte := now()` que archiva tickets pendientes históricos y cierra `estado_cocina` anterior a `12h`.
3. **Respaldo fresco obligatorio (`backups/`, NUNCA commitear):** inmediatamente antes de tocar la BD remota:
   - Schema remoto: `npx supabase db dump --remote --file backups/<YYYYMMDD>_pre_f3_schema.sql`
   - Datos remotos: `npx supabase db dump --remote --data-only --use-copy --file backups/<YYYYMMDD>_pre_f3_data.sql`
4. **Verificación transaccional previa en remoto (`BEGIN; ... ROLLBACK;`):** inspeccionar en producción conteos de órdenes activas/tickets históricos, ausencia de conflictos con las nuevas tablas/migraciones y rollback limpio de prueba antes del push real.
5. **Paso A — BD primero (`npx supabase db push --remote`):**
   - `npx supabase db push --remote --dry-run` (confirmar únicamente las 4 migraciones `20261208110000`..`20261208120000`).
   - `npx supabase db push --remote --yes` y `npx supabase migration list --remote` (`38/38` migraciones sincronizadas).
   - Verificación inmediata en remoto: Advisors (`0` críticos; `0001`/`0006`/`0008`/`0011` en limpio sobre objetos Fase 3), smoke transaccional con `ROLLBACK` (`resolver_mesa_por_token_qr`, `create_public_order_request_v1`, `obtener_cola_kds_v1`, `kds_senales`) y retrocompatibilidad con el frontend vigente en `main`.
6. **Paso B — Edge Functions después de `db push` y antes del merge (`crear-cuenta-personal`, `gestionar-personal` y `_shared/admin-auth.ts`):**
   - Desplegar manteniendo `verify_jwt: false` declarado en `supabase/config.jsonc` (`verifyAdminRequest()` valida JWT y rol `'admin'` contra BD):
     - `npx supabase functions deploy crear-cuenta-personal --no-verify-jwt --use-api --yes`
     - `npx supabase functions deploy gestionar-personal --no-verify-jwt --use-api --yes`
   - Cada deploy empaqueta `supabase/functions/_shared/admin-auth.ts` (habilitando `'cocinero'` en `ASSIGNABLE_STAFF_ROLES` una vez que `manejar_nuevo_usuario_auth()` y `admin_gestionar_personal_v1()` ya lo aceptan en BD).
   - **Cómo se revierten Edge Functions:** Supabase NO revierte Edge Functions al hacer `git revert` ni al ejecutar rollbacks SQL; para revertirlas, extraer el código previo desde `main` (`8afc48f`, p. ej. con `git worktree add` temporal limpio) y re-desplegar ambas funciones con `--no-verify-jwt --use-api --yes`.
7. **Paso C — Frontend después (merge PR Bloque BD → `main`):** Vercel compila Preview `READY` (`dpl_*` del PR) y promueve a Producción sobre el esquema y Edge Functions ya activos; validar `smoke` en Producción (`https://nordikos-grill-house-frontend.vercel.app`) y cerrar esta bitácora. Posteriormente, en PR aparte (`chore/vercel-ignore-build`), configurar `vercel.json` (`ignoreCommand`) y avanzar con los sub-PRs de UI (`/tables`, QR público, visibilidad dual, `/kds`, `Estación Impresora`).

### Restricciones Operativas y Punto de No Retorno del Rollback SQL
- **NO crear usuarios con rol `'cocinero'` hasta desplegar `/kds`:** aunque `F3-M3` y las Edge Functions habilitan `'cocinero'` en `/manage-staff`, ese rol recibe `0` filas en `/orders/*` y aún no tiene la pantalla `/kds` desplegada en `main`. Hasta aterrizar el PR de `/kds`, queda prohibido crear o convertir cuentas a `'cocinero'` en producción.
- **Limitación temporal de `persistServiceTypeChange`:** documentada en §3.1 hasta `UI-1a`; **no falla por grant** (ejecuta el `UPDATE` sobre `tipo_servicio_id` / `numero_mesa` / `direccion_entrega` normalmente), pero **no toca `mesa_id`**, dejando `orders.mesa_id` obsoleto y la mesa anterior en `'ocupada'`. Evitar cambiar de `En mesa` a otro servicio (o cambiar de mesa) órdenes vinculadas a una mesa hasta desplegar `UI-1a` (`cambiar_servicio_o_mesa_orden_v1`).
- **Criterio de punto de no retorno para rollback SQL (`rollback_f3_m3`..`rollback_f3_m1`):**
  - *Ventana reversible:* inmediatamente post-despliegue fuera de horario, antes de iniciar servicio real (`0` órdenes nuevas con `mesa_id`, `0` QRs físicos escaneados por comensales y `0` cuentas `'cocinero'` creadas). Ante una falla bloqueante ahí, se revierten Edge Functions a `8afc48f` y se corren los rollbacks en orden inverso (`M3 → M2b → M2a → M1`), o se restaura `backups/<YYYYMMDD>_pre_f3_*.sql`.
  - *Punto de no retorno operativo:* una vez iniciado servicio real con comandas vinculadas a `mesa_id`, QRs en circulación o usuarios `'cocinero'` activos, **está prohibido ejecutar los rollbacks destructivos completos `rollback_f3_*` en caliente** (eliminarían `mesas`, `estaciones_cocina`, `kds_senales` y firmas activas). Ante incidentes posteriores, aplicar **forward-fix** (nueva migración `F3-M4`) o rollback quirúrgico únicamente de la RPC/vista afectada preservando datos y tablas.

---

## 5. Deuda Operativa y Alcance Diferido Registrados

1. **Depuración de `362` órdenes históricas abiertas (`2026-07-08`..`2026-12-06`)**: registradas en producción en `estado_pedido = 'confirmado'` y `estado_pago = 'pendiente'`. Quedan **intactas** en Fase 3; el backfill con corte `v_corte - 12h` evita que contaminen `/kds`. **Dueño pendiente:** Gerencia / Administración de Nórdikos Grill House (saneamiento operativo en turno administrativo fuera de servicio).
2. **Unión de mesas (`mesas.unida_a_mesa_id`)**: columna e índice NO parcial `idx_mesas_unida_a_mesa_id` creados en `F3-M1`; UI y RPCs diferidas para sub-entrega posterior. Casos borde a cubrir cuando se habilite:
   - Cobro/cierre o cancelación de la mesa principal debe evaluar cuentas activas de todas las secundarias unidas y liberar/desvincular en orden ascendente de `mesa_id` bajo `FOR UPDATE`.
   - Cambio de mesa de la principal debe exigir desvincular primero o migrar en bloque.
   - Prohibir uniones transitivas o cíclicas (`A -> B -> C` o `A <-> B`).
3. **Mejora futura propuesta en Caja (`ticket_llevar`)**: actualmente `Para llevar` y `Delivery` siguen generando `'ticket_llevar'` para preservar el flujo actual de caja (`F3-M2` lo acompaña con ruteo por estación `ticket_cocina` sin romper caja). Como mejora futura post-Fase 3, se propone separar perfiles configurables por terminal en `configuracion_impresion` para enrutar `'ticket_llevar'` / `'cuenta'` directamente a impresora de empaque/caja cuando `Estación Impresora` esté adoptada en todas las terminales.

---

## 6. Evidencia Cruda de Promoción y Cierre en Producción (`Bloque BD Fase 3`)

### 6.1 Ensayo Local con Datos Reales (Tramo 1 — `REHEARSAL_TRAMO_1=PASS`, `17.2s`)
- **Dumps de ensayo (excluidos vía `.gitignore` en `backups/`):**
  - `backups/20261210_rehearsal_pre_f3_schema.sql` (`394,977 B`)
  - `backups/20261210_rehearsal_pre_f3_data.sql` (`1,138,288 B`)
- **Estado previo al backfill sobre copia real:**
  - `orders = 1,320` (`2026-02-28..2026-12-09 23:00:46Z`, `sum_total = 392578.00`)
  - `order_items = 4,328` (`4,205` activos, `123` cancelados)
  - `tickets = 1,283` (`486` `ticket_cocina`, `797` `ticket_llevar`, todos con `impreso = false`)
- **Tiempos de migración medidos en ensayo:**
  - `F3-M1`: `416.6 ms` | `F3-M2a`: `967 ms` | `F3-M2b`: `389.8 ms` | `F3-M3`: `302.9 ms`
- **Conteos post-migración y aserciones:**
  - `orders = 1,320` (`sum_total = 392578.00` intacto)
  - `order_items`: `confirmado/servido/activo = 1,190`, `entregado/servido/activo = 2,968`, `entregado/cancelado/cancelado = 91`, `cancelado/cancelado/activo = 47`, `confirmado/cancelado/cancelado = 29`, `cancelado/cancelado/cancelado = 3` (`v_cola_kds = 0`, `null_est = 0`)
  - `tickets`: `486` `ticket_cocina` + `797` `ticket_llevar` = `1,283` en `'archivado_historico'` (`pending_tickets = 0`)
  - `BACKFILL_ASSERTIONS=OK (v_cola_kds=0, pending_tickets=0, null_est=0)`
- **Rollback doble consecutivo (`M3 → M2b → M2a → M1` x2):** `PASS` en ambos ciclos (`post_rb_orders = 1,320`, `post_rb_sum_total = 392578.00`, `post_rb_items = 4,328`, `post_rb_tickets = 1,283`); entorno dev restaurado al cierre (`CLEANUP_LOCAL_DEV_RESET_EXIT=0`).

### 6.2 Despliegue Remoto BD + Edge Functions + Producción Vercel (Tramo 2)
- **Ventana sin actividad verificada:** `new_orders_after_dump = 0`, `new_tickets_after_dump = 0`, `new_requests_after_dump = 0`, `turnos_caja_abiertos = 0`.
- **Respaldo fresco pre-push (protegido en `backups/`, validado con `git check-ignore -v` → `.gitignore:54:backups/`):**
  - `backups/20261210_1505_pre_f3_schema.sql` (`394,977 B`)
  - `backups/20261210_1505_pre_f3_data.sql` (`1,138,288 B`)
- **Pre-check transaccional (`BEGIN; ... ROLLBACK;`):** `pg_version = 17.6`, `remote_migrations_count = 34`, `cocineros_actuales = 0`, `active_db_locks_blocked = 0`.
- **`npx supabase db push --remote --yes` + `npx supabase migration list --remote`:** `38/38` migraciones sincronizadas (`20260127000000..20261208120000`, `local === remote`).
- **Advisors en producción (`dbltmjhhukhjrhyvurlo`) post-push:**
  - Performance: `0` issues `0001` / `0006` (únicamente `53` `unused_index` `INFO`).
  - Security: `0` errores, `0` issues `0008` / `0011`; `auth_leaked_password_protection` (`1` WARN externo preexistente); `authenticated_security_definer_function_executable` (`53` WARN); `anon_security_definer_function_executable` (`3` WARN verificados por `pg_proc` + Advisor JSON):
    1. `public.create_public_order_request_v1(p_client_info jsonb, p_tipo_servicio_id bigint, p_numero_mesa text, p_direccion_entrega text, p_referencias text, p_nota_general text, p_metodo_pago_id bigint, p_location jsonb, p_items jsonb)`
    2. `public.create_public_order_request_v1(p_client_info jsonb, p_tipo_servicio_id bigint, p_numero_mesa text, p_direccion_entrega text, p_referencias text, p_nota_general text, p_metodo_pago_id bigint, p_location jsonb, p_items jsonb, p_mesa_token text)`
    3. `public.resolver_mesa_por_token_qr(p_token_qr text)`
- **Smoke transaccional en remoto (`BEGIN; ... ROLLBACK;`):** `PASS_IN_SUBTX`; conteos finales tras `ROLLBACK`:
  - `orders_total = 1,320`, `tickets_total = 1,283`, `tickets_archivados = 1,283`, `tickets_pendientes = 0`, `v_cola_kds_count = 0`, `kds_senales_count = 0`, `mesas_total = 10`, `mesas_disponibles = 10`, `estaciones = 3`, `cocineros_en_bd = 0`.
- **Edge Functions en producción:**
  - `crear-cuenta-personal`: `version 2`, `ACTIVE`, `verify_jwt: false`.
  - `gestionar-personal`: `version 2`, `ACTIVE`, `verify_jwt: false`.
  - Verificación HTTP viva: `OPTIONS` → `204` (`Access-Control-Allow-Origin: https://nordikos-grill-house-frontend.vercel.app`); `POST` sin token → `401 UNAUTHORIZED`.
- **Promoción PR #19 → `main` y Vercel Producción:**
  - Merge commit en `main`: `993ae05872f70bd911726396aa60d101fa8468ca` (`993ae05`), `feat(db,f3): promote Phase 3 DB block (zones, QR tables, KDS, print queue & cocinero isolation)`.
  - Deployment Producción Vercel: `dpl_A6twnVFDDh4UbGC7Sp5X5PMx4tAu` → **`READY`** (`https://nordikos-grill-house-frontend.vercel.app`).
  - **`cocineros_en_bd = 0` conservado** y **`vercel.json` sin modificaciones** en este paso.

### 6.3 PASO OBLIGATORIO ANTES DE ACTIVAR LA AUTO-IMPRESIÓN (`Estación Impresora`)
> [!CAUTION]
> **Riesgo de impresión masiva acumulada:** Entre el despliegue del Bloque BD (`2026-12-10`) y el futuro despliegue de la UI `Estación Impresora` + activación de `auto_imprimir = true`, todas las comandas operadas en el restaurante irán generando filas nuevas en `public.tickets` con `estado_impresion = 'pendiente'` (y las cajas históricas antiguas de órdenes actuales que reciban nuevos ítems también encolarán tickets `'pendiente'`).
>
> **Regla obligatoria pre-activación:** Antes de habilitar `auto_imprimir = true` en cualquier dispositivo desde la futura pantalla de `Estación Impresora` (o en la migración/acción de arranque previa a prender auto-impresión), **ES OBLIGATORIO**:
> 1. **Archivar en bloque a `'archivado_historico'`** todos los `public.tickets` con `estado_impresion = 'pendiente'` acumulados hasta el corte previo a encender la estación de impresión (con motivo/corte auditado), **o bien** marcarlos explícitamente como ignorados (`'archivado_historico'`) desde una acción administrativa inicial en la UI/RPC antes del primer ciclo de `reclamar_tickets_impresion_v1`.
> 2. Confirmar que el contador de `estado_impresion IN ('pendiente', 'reclamado')` previo al encendido quede en **`0`**, evitando así que la impresora térmica descargue decenas o cientos de comandas atrasadas en ráfaga.


---

## 7. Cierre de Frontend Fase 3 (UI-1a .. UI-5)

Todos los entregables de Frontend correspondientes a Fase 3 quedaron implementados, verificados con suite Karma (`ngc --noEmit`, `tsc --noEmit`, `ChromeHeadless`) y desplegados por PR con Preview Vercel en verde:

| Entregable | Alcance implementado | Estado / Evidencia |
|---|---|---|
| **UI-1a** | `/tables`, CRUD zonas y mesas, selector de mesa en POS (`cart`/`order-detail`), caché offline POS y ajustes responsive en Navbar/OrderCard | Mergeado en `main` (`96dd1ef`) |
| **UI-1b** | QRs descargables en PNG y PDF (`qrcode` + `jspdf`), rotación de token (`rotar_token_qr_mesa_v1`) y switch global QR operativo (`actualizar_configuracion_operativa_v1`) | Mergeado en `main` (PR #24, `f584665`) — Karma `193/193 SUCCESS` |
| **UI-2** | Menú público `/menu?mesa=<token>` vía `sessionStorage`, envío QR bloqueado en `PublicCheckout` (`create_public_order_request_v1` 10 args) y badge `QR · Mesa X` en `/orders/requests` | Mergeado en `main` (PR #25, `83a4d96`) — Karma `197/197 SUCCESS` |
| **UI-3** | Visibilidad dual (`visible_pos` vs `visible_menu_web`) y estaciones de cocina (`parrilla`/`cocina`/`barra` + SLA) en catálogo, POS y `/menu` | Mergeado en `main` (PR #26, `bb30026`) — Karma `201/201 SUCCESS` |
| **UI-4** | Pantalla `/kds` con Realtime en `kds_senales`, `obtener_cola_kds_v1`, SLA, audio WebAudio, aviso de orden lista al POS y ruteo/guards completos para rol `cocinero` | Mergeado en `main` (PR #27, `5cf5818`) — Karma `206/206 SUCCESS` |
| **UI-5** | `TicketQueueService` + `/print-station` (`reclamar_tickets_impresion_v1`, `confirmar_ticket_impreso_v1` con `p_ticket_ids[]` y semántica `enviado`/`impreso`, `reportar_error_impresion_v1`, `reencolar_ticket_impresion_v1`), cabeceras de estación/ronda, bloqueo de `auto_imprimir` mientras existan pendientes históricos (§6.3) y confirmación al imprimir manualmente | Rama `feat/f3-ui-5-estacion-impresora` (cierre de Bloque A) |
