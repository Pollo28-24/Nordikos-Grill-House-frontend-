# Bitácora de Despliegue — Fase 5: Delivery Dinámico, Repartidores, Cupones, Lealtad, Reseñas y Paginación Keyset

- **Proyecto Supabase:** `Nordikos_Grill_House` (`dbltmjhhukhjrhyvurlo`, `us-east-2`)
- **Rama base de cierre Fase 5:** `main`
- **Entregable C1 (BD + Edge Functions):** PR `#31` mergeado en `ccbc98a`
- **Entregable C2 (Frontend + Documentación):** rama `feat/f5-ui-delivery-marketing-lealtad`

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

## 3. Runbook de Promoción Remota (Ventana Sin Servicio Activo) y Bloque D

> **Importante:** Las migraciones F4 (`20261214*`) y F5 (`20261215*`) más Edge Functions v3 se promueven **juntas** únicamente fuera de horario operativo tras confirmación explícita del propietario:

1. **Respaldo fresco completo previo (`backups/`):**
   - Dump de esquema y datos reales de `dbltmjhhukhjrhyvurlo` antes de cualquier DDL remoto.
2. **Verificación transaccional en remoto (`BEGIN ... ROLLBACK`):**
   - Validar ausencia de conflictos en catálogos o datos antes del push.
3. **Promoción BD y Edge Functions v3:**
   - `npx supabase db push --remote` (promueve `F4-M1..M3` + `F5-M1..M3`, 6 migraciones nuevas).
   - `npx supabase functions deploy crear-cuenta-personal gestionar-personal --project-ref dbltmjhhukhjrhyvurlo --no-verify-jwt`.
   - Verificar **Advisors** (`get_advisors` / `0001`, `0006`, `0008`, `0011` = `0`).
4. **Cierre Operativo Manual (Bloque D):**
   - Depuración acordada de las 362 órdenes históricas abiertas (`2026-07..12`).
   - Configurar `latitud_local` / `longitud_local` desde `/marketing` antes de habilitar cotización en vivo.
   - *(Opcional en plan Supabase Pro)* Activar *HaveIBeenPwned (Leaked Password Protection)* en Supabase Dashboard.
   - Generar APK Android final (`npm run build && npx cap sync android && ./gradlew assembleRelease`).
