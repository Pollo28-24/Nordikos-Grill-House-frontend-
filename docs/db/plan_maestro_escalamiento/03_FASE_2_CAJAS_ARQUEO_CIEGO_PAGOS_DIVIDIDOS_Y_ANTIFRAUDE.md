# 03 — Fase 2: Cajas Reales, Arqueo Ciego, Pagos Divididos (`Split Bill`) y Candados Antifraude

> **Parte de:** [Plan Maestro de Mejora y Escalamiento](./00_INDICE_Y_AUDITORIA_REAL_BD_VS_PROPUESTA.md) | **Precondición:** Fase 1 cerrada (`main` @ `7573230`, 31 migraciones sincronizadas)  
> **Estado de Reconciliación (`2026-12-08`):** Documento reconciliado con la arquitectura mono-sucursal real desplegada tras Fase 1 (Etapa 2A diferida: sin `public.sucursales`, `public.miembros_sucursal`, `public.permisos_rol` ni `privado.tiene_permiso()`) y con las 4 decisiones operativas aprobadas (**Opción A en todas**).  
> **Objetivo de Fase 2:** Reemplazar la dependencia inoperante de `public.turnos` (`98.9%` `NULL` en `orders`) por un **sistema financiero real de cajas configurables y sesiones (`turnos_caja`)**, habilitar **arqueo ciego inviolable** para el `mesero`/`cajero` cobrador, exigir turno de caja abierto para **todo cobro** (Efectivo, Tarjeta y Transferencia), soportar **cobro único, pagos mixtos y cuentas divididas en N partes (`pagos_pedido`)**, controlar ingresos/retiros de efectivo (`movimientos_caja`), formalizar descuentos (`descuentos_pedido`), blindar con **PIN de supervisor (`privado.pines_supervisor`)** anulaciones/reembolsos/descuentos, y exponer vistas/RPCs financieras exactas en `/cash-register` y `/sales`.

---

## 1. Decisiones Operativas Cerradas (Opción A) y Reconciliación con Fase 1

1. **Operación de Cajas (`cajas` / `turnos_caja`):** Cajas operativas configurables (`CAJA-01` semilla + alta/edición por `admin`/`gerente`). Cada caja física/lógica admite máximo `1` sesión abierta simultánea (`uq_turnos_caja_uno_abierto_por_caja`).
2. **Obligatoriedad de Turno Abierto:** Todo cobro (`registrar_pago_orden_v1` y `cobrar_ordenes_masivo_v1`) exige un `turno_caja` en estado `'abierto'` sin importar el método de pago (`Efectivo`, `Tarjeta` o `Transferencia`). Si quien cobra es `mesero`/`cajero`, debe tener su propio turno abierto (`usuario_apertura_id = auth.uid()`); `admin`/`gerente` pueden operar sobre su turno propio o indicar explícitamente un `p_turno_caja_id` abierto.
3. **Cobro Masivo y Flujo Rápido POS:**
   - `/orders/by-service` conserva el cobro masivo mediante `cobrar_ordenes_masivo_v1` (y `actualizar_estado_pago_masivo_v1`), generando `1` pago en `pagos_pedido` por cada orden pendiente elegible usando su `metodo_pago_id` y el `turno_caja` abierto (omitiendo órdenes con pagos parciales).
   - `/orders/new` agrega botón secundario **"Crear y Cobrar"** que crea la orden y abre automáticamente el modal de cobro/`Split Bill`.
4. **Alcance de *Split Bill* y Descuentos:**
   - Cobro Único (con calculadora de cambio en efectivo y propina), Pago Mixto (múltiples métodos y montos) y División en `N` partes iguales por comensal (`numero_comensal`), acumulando `estado_pago = 'parcial'` hasta cubrir el saldo neto exigible (`neto_consumo`).
   - `descuentos_pedido` (`porcentaje`, `monto_fijo`, `cortesia`) habilitado desde Fase 2 con autorización directa para `admin`/`gerente` o PIN de supervisor para `mesero`/`cajero`.
5. **Reconciliación Mono-Sucursal (sin Etapa 2A):**
   - Control de acceso mediante `privado.tiene_rol(text[])` sobre `public.perfiles` y `roleGuard` en Angular.
   - Se incluye `sucursal_id bigint NOT NULL DEFAULT 1 CHECK (sucursal_id >= 1)` sin FK hacia `public.sucursales` (diferida) para compatibilidad futura sin bloquear el despliegue actual.
   - **Seguridad del PIN de supervisor:** Los hashes bcrypt (`extensions.crypt` de `pgcrypto` en esquema `extensions`) viven en `privado.pines_supervisor` (`REVOKE ALL` para `anon` y `authenticated`, RLS habilitada), nunca en `public.perfiles` (donde existe `GRANT SELECT` a `authenticated`). Un RPC `listar_supervisores_autorizadores_v1()` expone solo `{ usuario_id, nombre_completo, rol, tiene_pin }` al modal de POS sin abrir lectura de `perfiles` a `mesero`/`cajero`.
   - **Ceguera estricta de `turnos_caja`:** Las columnas teóricas (`total_ventas_*`, `total_ingresos_manuales`, `total_egresos_manuales`, `total_reembolsos_efectivo`, `efectivo_esperado`, `diferencia_efectivo`, etc.) están revocadas en `GRANT SELECT` para `authenticated` y solo se devuelven al confirmar `cerrar_turno_caja_v1` o en RPCs exclusivas de `admin`/`gerente`.

---

## 2. Modelo de Dominio Financiero y Antifraude

```mermaid
erDiagram
    CUENTAS_FINANCIERAS ||--o{ METODOS_PAGO : "liquida_en"
    CAJAS ||--o{ TURNOS_CAJA : "sesiones"
    PERFILES ||--o| PINES_SUPERVISOR : "privado_hash_pin"
    TURNOS_CAJA ||--o{ PAGOS_PEDIDO : "recibe_cobros"
    TURNOS_CAJA ||--o{ MOVIMIENTOS_CAJA : "ingresos_egresos"
    TURNOS_CAJA ||--o{ ORDERS : "agrupa_ventas"
    ORDERS ||--o{ PAGOS_PEDIDO : "1_o_N_pagos"
    ORDERS ||--o{ DESCUENTOS_PEDIDO : "descuentos_auditados"
```

### Fórmulas Contables Invariantes en `public.orders`:
- `subtotal = SUM(order_items.total WHERE COALESCE(estado, 'activo') <> 'cancelado')`
- `total_descuentos = LEAST(subtotal, SUM(descuentos_pedido.monto WHERE estado = 'activo'))`
- `neto_consumo = GREATEST(0, subtotal - total_descuentos + costo_envio + cargo_servicio + total_impuestos)`
- `total_pagado = GREATEST(0, SUM(cobros aprobados.monto) - SUM(reembolsos aprobados.monto))`
- `propina = COALESCE(SUM(cobros aprobados.propina) - SUM(reembolsos aprobados.propina), orders.propina)` (cuando existen pagos en `pagos_pedido`, la suma de `pagos_pedido` gobierna la propina real cobrada).
- `total = neto_consumo + propina`
- `estado_pago`:
  - `'reembolsado'` si la orden fue cancelada tras tener pago o reembolsada íntegramente.
  - `'pagado'` si `total_pagado >= neto_consumo` (o si `neto_consumo = 0` por cortesía 100% aplicada).
  - `'parcial'` si `0 < total_pagado < neto_consumo`.
  - `'pendiente'` si `total_pagado = 0` y no fue reembolsada.

---

## 3. Migraciones SQL Planificadas (`F2N-M1`, `F2N-M2`, `F2N-M3`)

1. **`20261208090000_f2n_m1_cajas_turnos_pagos_descuentos_y_pines.sql`** (+ rollback idempotente):
   - Tablas `cuentas_financieras`, `cajas`, `turnos_caja`, `pagos_pedido`, `categorias_movimiento_caja`, `movimientos_caja`, `descuentos_pedido` y `privado.pines_supervisor`.
   - Evolución de `public.metodos_pago` (`sucursal_id`, `cuenta_financiera_id`, `disponible_pos`, `disponible_menu_web`, `activo`) enlazando los 3 métodos reales (`4=Efectivo`, `5=Tarjeta`, `6=Transferencia`).
   - Evolución aditiva de `public.orders` (`sucursal_id`, `turno_caja_id`, `subtotal`, `total_descuentos`, `costo_envio`, `cargo_servicio`, `total_impuestos`, `total_pagado`, `creado_por`, `cancelado_por`, `aprobado_cancelacion_por`, `cancelado_en`, nuevo `estado_pago_check` incluyendo `'parcial'`) + backfill limpio (`total_pagado = GREATEST(0, total - COALESCE(propina, 0))`).
   - Enriquecimiento de `public.registros_auditoria` (`rol_actor`, `motivo`).
   - RLS granular InitPlan (`0006=0`, `0008=0`), triggers `append-only` en `pagos_pedido`, `movimientos_caja` y `descuentos_pedido` (o mutación controlada vía RPC), y `GRANT SELECT` estricto por columna en `turnos_caja` ocultando totales teóricos a `authenticated`.

2. **`20261208093000_f2n_m2_rpcs_caja_split_bill_y_antifraude.sql`** (+ rollback idempotente):
   - Seguridad PIN: `configurar_pin_supervisor_v1`, `estado_mi_pin_supervisor_v1`, `listar_supervisores_autorizadores_v1`, `privado.verificar_autorizacion_supervisor` (con lockout por intentos fallidos y auditoría persistente sin rollback silencioso).
   - Cajas y turnos: `gestionar_caja_v1`, `abrir_turno_caja_v1`, `registrar_movimiento_caja_v1`, `cerrar_turno_caja_v1`.
   - Cobros, descuentos y cancelaciones: `registrar_pago_orden_v1`, `cobrar_ordenes_masivo_v1`, `anular_pago_pedido_v1`, `aplicar_descuento_orden_v1`, `anular_descuento_orden_v1`, `cancelar_orden_auditada_v1`.
   - Reconciliación de funciones existentes: `recalcular_total_orden_desde_items()`, `orders_create_v1`, `accept_order_request`, `agregar_items_orden_v1`, `ajustar_cantidad_item_orden_v1`, `actualizar_estado_pago_orden_v1`, `actualizar_estado_pago_masivo_v1`, `cancelar_orden_v1` (bloqueo estricto en `'parcial'`/`'pagado'` para no supervisores, mantenimiento de `subtotal`/`total_descuentos`/`total_pagado`).

3. **`20261208100000_f2n_m3_vistas_y_consultas_financieras_seguras.sql`** (+ rollback idempotente):
   - Vista `v_mi_turno_caja_actual` (`security_invoker = true`, sin columnas ciegas) y `obtener_mi_turno_caja_actual_v1()`.
   - Vistas `v_resumen_ventas_diarias` y `v_arqueos_caja` + RPCs `obtener_resumen_ventas_v1(p_start, p_end)`, `obtener_arqueos_caja_v1(p_start, p_end, p_limit)` y `obtener_detalle_financiero_orden_v1(p_order_id)` para alimentar `/sales`, `/cash-register` y `/orders/:id` respetando `privado.tiene_rol(...)` y `0` exposición de arqueo abierto a `mesero`/`cajero`.

---

## 4. Evolución del Frontend Angular + Capacitor

1. **Servicios y Estado:** `CashRegisterApi`, `CashRegisterService` (signals reactivos de turno activo, cajas, movimientos, autorizadores e historial), actualización de `OrdersApi`, `OrdersRepository`, `OrdersService`, `OrderPolicy`, `OrderAggregate`, `OrderErrorUtils` y `database.types.ts`.
2. **Módulo `/cash-register`:** Apertura de caja, ingresos/retiros (con `SupervisorPinModal` si la categoría lo exige), arqueo ciego con calculadora interactiva de denominaciones MXN, resumen de corte post-cierre, pestaña de historial de arqueos y gestión de cajas (`admin`/`gerente`).
3. **Cobro Split Bill y PIN en POS:**
   - `PaymentCheckoutModal` conectado a `OrderDetail` y al flujo **"Crear y Cobrar"** de `NewOrderCart`.
   - `SupervisorPinModal` conectado a cancelaciones auditadas de órdenes cobradas/parciales/entregadas, descuentos/cortesías, anulación de pagos y egresos restringidos.
   - Sección de configuración de PIN de autorización POS dentro de `/mi-perfil` para `admin` y `gerente`.
   - Indicador en vivo del turno de caja en `Navbar` y acceso en `Home`.
4. **Dashboard Financiero (`/sales`) y Tickets (`features/tickets/`):**
   - `SalesDashboard` conectado a `obtener_resumen_ventas_v1` (ingresos cobrados reales, descuentos, reembolsos, desglose por método de pago desde `pagos_pedido` y diferencias de arqueos).
   - `TicketDocumentBuilder` y `SupabaseOrderRepository` extendidos para mostrar subtotal, descuentos, desglose de pagos registrados y cambio entregado.

---

## 5. Criterios de Verificación (`Done`)

1. Rollbacks idempotentes ejecutados 2 veces consecutivas con `COMMIT`, seguidos de `npx supabase db reset --yes`.
2. Suite pgTAP completa (`npx supabase test db`), incluyendo `f2n_cajas_pagos_y_antifraude.test.sql`, verificando `100% PASS`, `0` fugas de `efectivo_esperado` o `hash_pin`, y Advisors (`0` críticos, `0001=0`, `0006=0`, `0008=0`, `0011=0`).
3. Gate Angular (`npx ngc --noEmit -p tsconfig.app.json`, `npx tsc --noEmit -p tsconfig.spec.json`, `npx ng test --no-watch --browsers=ChromeHeadless --progress=false` `100% PASS`).
