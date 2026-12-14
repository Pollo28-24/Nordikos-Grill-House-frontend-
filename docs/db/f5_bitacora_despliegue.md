# Bitácora de Despliegue — Fase 5: Delivery Dinámico, Repartidores, Cupones, Lealtad, Reseñas y Paginación Keyset

- **Proyecto Supabase:** `Nordikos_Grill_House` (`dbltmjhhukhjrhyvurlo`, `us-east-2`)
- **Rama base de cierre Fase 5:** `main`
- **Entregable C1 (BD + Edge Functions):** PR `#31` mergeado en `ccbc98a`
- **Entregable C2 (Frontend + Documentación):** PR `#32` mergeado en `2a16acf`
- **Promoción Remota y Cierre Operativo:** Verificado en producción (`dbltmjhhukhjrhyvurlo`, `2026-12-14`)

---

## 1. Migraciones y Objetos de Base de Datos (Entregable C1)

| Migración | Rollback Idempotente | Alcance Principal |
| :--- | :--- | :--- |
| `20261215090000_f5_m1_repartidor_zonas_entrega_y_tracking.sql` | `rollback_f5_m1_repartidor_zonas_entrega_y_tracking.sql` | Rol `'repartidor'` en `perfiles_rol_check` + onboarding + RPCs de personal (aislado fuera de `privado.es_staff_activo()`), `configuracion_operativa` (`latitud_local`, `longitud_local` mono-sucursal), `zonas_entrega` (+3 semillas), columnas delivery e índice Keyset en `orders` (`sucursal_id, fecha_creacion DESC, id DESC`), `rutas_reparto`, `ubicaciones_repartidores` (Realtime) y RLS acotado por repartidor. |
| `20261215093000_f5_m2_direcciones_cupones_lealtad_y_resenas.sql` | `rollback_f5_m2_direcciones_cupones_lealtad_y_resenas.sql` | `direcciones_cliente` (única dirección principal por cliente), `cupones` y `canjes_cupon`, columnas promocionales en `order_requests` y `descuentos_pedido`, `programas_lealtad`, `recompensas_lealtad`, `movimientos_puntos_lealtad` *append-only* (`privado.bloquear_mutacion_append_only`) y `calificaciones_pedido`. |
| `20261215100000_f5_m3_rpcs_delivery_cupones_puntos_y_keyset.sql` | `rollback_f5_m3_rpcs_delivery_cupones_puntos_y_keyset.sql` | Cotizador Haversine `cotizar_envio_entrega_v1`, gestión de zonas/cupones/lealtad, integración checkout web (`create_public_order_request_v1` 11 args + wrapper 10 args, `accept_order_request`, `rechazar_solicitud_pedido_v1`), `aplicar_cupon_orden_v1`, triggers idempotentes de acumulación/reversión de puntos, tracking/despacho repartidores (`asignar_repartidor_orden_v1`, `actualizar_estado_entrega_repartidor_v1`, `registrar_ubicacion_repartidor_v1`), reseñas (`calificar_pedido_v1`, `responder_calificacion_v1`) y paginación Keyset `listar_ordenes_cursor_v1`. |

### Verificación Local (C1)
- `npx supabase db reset --yes`: **PASS** (`44` migraciones limpias + `seed.sql`).
- Rollbacks `F5-M3 -> F5-M2 -> F5-M1` ejecutados **2 veces consecutivas** con `psql -v ON_ERROR_STOP=1`: **PASS** (`ROLLBACK_X2_OK`).
- `npx supabase test db`: **17/17 suites, 623/623 subpruebas PASS** (`Advisors 0001/0006/0008/0011 = 0`).
- `src/app/core/models/database.types.ts`: regenerado en UTF-8 sin BOM.

---

## 2. Módulos Frontend y Edge Functions (Entregables C1 + C2)

1. **Edge Functions v3 (`supabase/functions/`):**
   - `_shared/admin-auth.ts`, `crear-cuenta-personal/index.ts`, `gestionar-personal/index.ts`: `'repartidor'` habilitado en `ASSIGNABLE_STAFF_ROLES`.
2. **RBAC y Navegación (`auth.services.ts`, `auth-guard.ts`, `app.routes.ts`, `navbar`):**
   - `KITCHEN_AND_POS_ROLES` protege `/kds`, `/print-station` e `/inventory` excluyendo explícitamente `'repartidor'`.
   - `DELIVERY_ACCESS_ROLES` habilita `/delivery` para POS y repartidores (aterrizaje por defecto del rol `'repartidor'`).
   - `MANAGER_ROLES` habilita `/marketing`.
3. **Páginas y Flujos Integrados:**
   - **`/delivery`**: tablero móvil para repartidores (ruta asignada, Google Maps, salida/entrega/incidencia y ping GPS) + despacho POS.
   - **`/marketing`**: coordenadas del local, zonas Haversine + cotizador de prueba, cupones promocionales, configuración del club de lealtad/recompensas y moderación/respuesta de reseñas.
   - **Checkout público (`/menu`)**: chips de direcciones guardadas para cliente autenticado, cotización automática Haversine al capturar GPS, validación de cupón promocional y envío compatible 10/11 args.
   - **Portal del cliente (`/mi-cuenta`)**: pestañas `Direcciones` y `Club & Puntos` + calificación verificada `1–5 ★` en órdenes entregadas.
   - **POS (`/orders/:id` y `/orders/by-service`)**: aplicación rápida de cupón, despacho de repartidor en órdenes Delivery y paginación Keyset (`listar_ordenes_cursor_v1`).
   - Degradación elegante `schemaPending` activa en todo el frontend mientras `dbltmjhhukhjrhyvurlo` aguarda la promoción en ventana sin servicio.

---

## 3. Evidencia de Promoción Remota y Cierre Operativo (Ventana Sin Servicio Activo — `2026-12-14`)

1. **Respaldo fresco pre-promoción (`backups/`, excluido de Git):**
   - `backups/20261214_pre_f4_f5_schema.sql` (`502,746` bytes)
   - `backups/20261214_pre_f4_f5_data.sql` (`1,476,913` bytes)
2. **Depuración operativa ejecutada ANTES de promover F4/F5 (`BEGIN ... COMMIT`):**
   - `377` órdenes históricas abiertas (`confirmado`) marcadas como `estado_pedido = 'entregado'` sin alterar `estado_pago` ni montos (`1,381` órdenes, `$409,357.00` intactos).
   - `177` ítems activos (`126` + `51`) marcados como `estado_cocina = 'servido'` (`v_cola_kds = 0`, `orders_abiertas = 0`, `mesas_no_disponibles = 0`).
   - `158` tickets en `'pendiente'` archivados como `'archivado_historico'` (`tickets_pendientes = 0`).
   - `turnos_caja.id = 5` (abierto desde `2026-12-13`, `efectivo_esperado = 4659.00`) conservado abierto intencionalmente para arqueo físico del operador en `/cash-register`.
3. **Verificación transaccional y promoción BD (`F4-M1..M3` + `F5-M1..M3`):**
   - Dry-run transaccional `BEGIN ... ROLLBACK` remoto: **`DRY_RUN_F4_F5_OK`** (`categorias_insumos = 7`, `zonas_entrega = 3`, `programas_lealtad = 1`), seguido de rollback limpio verificado.
   - `npx supabase db push --remote --yes` + `npx supabase migration list --remote`: **`44/44` migraciones sincronizadas (`local === remote`, `20260127000000..20261215100000`)**.
4. **Edge Functions v3 promovidas y verificadas en producción:**
   - `crear-cuenta-personal`: `version 3`, `ACTIVE`, `verify_jwt: false` (`OPTIONS` -> `204` con `Access-Control-Allow-Origin: https://nordikos-grill-house-frontend.vercel.app`, `POST` sin token -> `401`).
   - `gestionar-personal`: `version 3`, `ACTIVE`, `verify_jwt: false` (`OPTIONS` -> `204`, `POST` sin token -> `401`).
5. **Advisors, smoke remoto y producción Vercel:**
   - Advisors Performance: **`0` issues `0001` / `0006`**, `0` `ERROR`/`WARN` (`unused_index` en `INFO`).
   - Advisors Security: **`0` `ERROR`**, **`0` `0008` / `0011`** (`auth_leaked_password_protection` en `WARN` bloqueado por plan Supabase FREE; `6` RPCs `anon` y `80` RPCs `authenticated` `SECURITY DEFINER` esperadas/auditadas).
   - Smoke remoto (`BEGIN ... ROLLBACK`): `zonas_entrega = 3`, `programas_lealtad = 1`, `perfiles_rol_check` incluye `'repartidor'`, `create_public_order_request_v1` (9/10/11 args), `listar_ordenes_cursor_v1` y `cotizar_envio_entrega_v1` (`LOCAL_COORDS_NOT_CONFIGURED`) verificadas; Producción Vercel **`HTTP 200`**.
6. **Auditoría de ramas Git y acciones manuales del propietario:**
   - Ramas activas conservadas exclusivamente: `main`, `menu` y `menupdf` (cero ramas de trabajo pendientes por mergear).
   - **Acciones finales en interfaz del propietario:** (1) configurar `latitud_local` / `longitud_local` en `/marketing`, (2) realizar arqueo físico y cerrar `turno_caja id = 5` en `/cash-register`, (3) revisar visualmente las pantallas en Producción Web y, tras aprobar las interfaces, (4) compilar/firmar el APK Android final (`npm run build && npx cap sync android && ./gradlew assembleRelease`).
   - *(Opcional futuro en plan Supabase Pro)* Activar *HaveIBeenPwned (Leaked Password Protection)* en Supabase Dashboard.
