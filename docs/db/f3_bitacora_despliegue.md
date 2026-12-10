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
6. **Rol `'cocinero'` y KDS (`D7` — Opción 1)**: en `F3-M3`, `'cocinero'` queda excluido de `SELECT` directo y Realtime WAL de `public.orders`; KDS escucha señal Realtime (`order_items`/`tickets`) y refetchea por RPC `SECURITY DEFINER` `obtener_cola_kds_v1` sin columnas financieras ni PII. En `mesas`, `token_qr` queda excluido de `SELECT` directo y de la columna-list publicada en `supabase_realtime`.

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
   - **Tests pgTAP (`M2a + M2b`):** `supabase/tests/database/f3n_mesas_qr_kds_e_impresion.test.sql` (`74/74`)
   - **Cambios:** `privado.qr_lookup_rate_limit` + `privado.extraer_bucket_qr()`, `resolver_mesa_por_token_qr` (rate limit > 30 req/min por bucket + mensaje unificado `TABLE_NOT_FOUND`), `create_public_order_request_v1` (conviven 9-arg legacy sin cambios en `f1_tramo_1a` y 10-arg con `p_mesa_token`), `accept_order_request`, `rechazar_solicitud_pedido_v1`, `obtener_qr_mesas_v1` (solo `admin`/`gerente`), `rotar_token_qr_mesa_v1`, `admin_gestionar_mesa_v1`, `cambiar_estado_mesa_manual_v1`, `cambiar_servicio_o_mesa_orden_v1` (bloqueos ascendentes por `mesa_id`), `actualizar_configuracion_operativa_v1`, `registrar_pago_orden_v1` (wrapper 3-arg `p_cerrar_orden=false` + 4-arg), `cobrar_ordenes_masivo_v1`, `actualizar_estado_pedido_v1`, `actualizar_estado_pedido_masivo_v1`, `obtener_cola_kds_v1`, `kds_avanzar_estado_item_v1`, `kds_avanzar_ronda_estacion_v1`, `reclamar_tickets_impresion_v1` (`SKIP LOCKED` + lease), `confirmar_ticket_impreso_v1` (`RawBT` -> `'enviado'`), `reportar_error_impresion_v1`, `reencolar_ticket_impresion_v1`, y membresía `supabase_realtime` para `order_items`, `tickets` y `mesas` (excluyendo `token_qr`).
3. **`F3-M3` (Habilitación de `'cocinero'` + Aislamiento KDS Opción 1):**
   - **Migración:** `supabase/migrations/20261208120000_f3_m3_rol_cocinero_y_aislamiento_kds.sql`
   - **Rollback verbatim:** `supabase/rollbacks/rollback_f3_m3_rol_cocinero_y_aislamiento_kds.sql`
   - **Tests pgTAP (`M3`):** `supabase/tests/database/f3n_cocinero_aislamiento_y_alta.test.sql` (`39/39`) + actualización Opción 1 en `f1_2b_personal_y_cambio_clave.test.sql` y `f1n_sec02_rbac_ordenes.test.sql`.
   - **Cambios:** `privado.manejar_nuevo_usuario_auth()`, `public.admin_gestionar_personal_v1()`, `supabase/functions/_shared/admin-auth.ts`, `crear-cuenta-personal/index.ts`, `gestionar-personal/index.ts`, `AuthService`, `StaffService`, `ManageStaffPage`, helper `privado.es_orden_activa_cocina(bigint)` y políticas `rbac_select_orders` (expulsa `'cocinero'`), `rbac_select_order_items`, `rbac_select_order_item_modificadores` (para señal Realtime sin acceso a `orders`), y `rbac_update_tickets` (quita `'cocinero'` de escritura directa).
- **Puertas de calidad del Bloque BD completo (`M1..M3`):**
  - `npx supabase db reset --yes`: **PASS** (`38/38` migraciones + `seed.sql`).
  - Pruebas dobles de rollback idempotente (`M1`, `M2a`, `M2b`, `M3`): **PASS** (`exit 0` en todas las vueltas).
  - `npx supabase test db`: **15/15 archivos, 536/536 assertions PASS**.
  - Advisors tras `F3-M3`: `f3_0001 = 0`, `public_0006 = 0`, `public_0008 = 0`, `advisor_0011 = 0` (`global_0001_strict = 1` corresponde únicamente a `public.clientes.clientes_usuario_id_fkey` con índice único parcial heredado).
  - `npm run supabase:types` (`src/app/core/models/database.types.ts`): regenerado y verificado.
  - `npx ngc --noEmit -p tsconfig.app.json`: exit `0`.
  - `npx tsc --noEmit -p tsconfig.spec.json`: exit `0`.
  - `npx ng test --no-watch --browsers=ChromeHeadless --progress=false`: **163/163 SUCCESS** (`161` existentes + `2` nuevos de `cocinero` en `auth-rbac.spec.ts` y `staff.service.spec.ts`).

---

## 4. Orden Obligatorio de Promoción a Producción

1. **`supabase/seed.sql` NO se aplica en remoto:** solo corre localmente tras `npx supabase db reset --yes`. Toda semilla requerida en producción (estaciones, mapeo inicial de categorías, zonas/mesas base, `configuracion_operativa` y backfills) viaja exclusivamente dentro de las migraciones idempotentes (`F3-M1` / `F3-M2`).
2. **Ventana fuera de horario de servicio:** indispensable especialmente para `F3-M2` por el corte único `v_corte := now()` que archiva tickets pendientes históricos y cierra `estado_cocina` anterior a `12h`.
3. **Respaldo fresco obligatorio:** generar `schema` + `data` de producción en `backups/` (sin commitear) inmediatamente antes de tocar la BD remota.
4. **Verificación transaccional en remoto (`BEGIN; ... ROLLBACK;`)**: validar compatibilidad contra los datos productivos reales antes del push.
5. **BD primero (`npx supabase db push --remote`):** promover el bloque SQL (`F3-M1` + `F3-M2a/M2b` + `F3-M3`) manteniendo retrocompatibilidad con `DEFAULT` en las RPCs (`orders_create_v1` 7/13 args, `agregar_items_orden_v1`, `create_public_order_request_v1`) mientras conviva el frontend previo.
6. **Frontend después (merge PR → `main`):** Vercel compila Preview `READY` y promueve a Producción sobre el esquema y RPCs ya activos; validar `smoke` en Producción y cerrar esta bitácora.

---

## 5. Deuda Operativa y Alcance Diferido Registrados

1. **Depuración de `362` órdenes históricas abiertas (`2026-07-08`..`2026-12-06`)**: registradas en producción en `estado_pedido = 'confirmado'` y `estado_pago = 'pendiente'`. Quedan **intactas** en Fase 3; el backfill con corte `v_corte - 12h` evita que contaminen `/kds`. **Dueño pendiente:** Gerencia / Administración de Nórdikos Grill House (saneamiento operativo en turno administrativo fuera de servicio).
2. **Unión de mesas (`mesas.unida_a_mesa_id`)**: columna e índice NO parcial `idx_mesas_unida_a_mesa_id` creados en `F3-M1`; UI y RPCs diferidas para sub-entrega posterior. Casos borde a cubrir cuando se habilite:
   - Cobro/cierre o cancelación de la mesa principal debe evaluar cuentas activas de todas las secundarias unidas y liberar/desvincular en orden ascendente de `mesa_id` bajo `FOR UPDATE`.
   - Cambio de mesa de la principal debe exigir desvincular primero o migrar en bloque.
   - Prohibir uniones transitivas o cíclicas (`A -> B -> C` o `A <-> B`).
3. **Mejora futura propuesta en Caja (`ticket_llevar`)**: actualmente `Para llevar` y `Delivery` siguen generando `'ticket_llevar'` para preservar el flujo actual de caja (`F3-M2` lo acompaña con ruteo por estación `ticket_cocina` sin romper caja). Como mejora futura post-Fase 3, se propone separar perfiles configurables por terminal en `configuracion_impresion` para enrutar `'ticket_llevar'` / `'cuenta'` directamente a impresora de empaque/caja cuando `Estación Impresora` esté adoptada en todas las terminales.
