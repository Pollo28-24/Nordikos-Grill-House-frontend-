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

---

## 4. Auditoría Integral de Cierre BD (`2026-12-19`)

Se ejecutó una revisión profunda de esquema, RLS, privilegios, triggers, vistas, `pg_cron`, RPCs de frontend vs BD, Edge Functions e integridad de datos sobre `dbltmjhhukhjrhyvurlo` frente al Plan Maestro (`Vol. 0..5`):

### 4.1 Correcciones Aplicadas en Producción (`20261219180000_f5_hardening_auditoria_final.sql`)
- **Rama / Migración:** `fix/bd-hardening-auditoria-final` — **`45/45` migraciones sincronizadas (`local === remote`)**.
- **Rollback idempotente:** `supabase/rollbacks/rollback_f5_hardening_auditoria_final.sql`.
- **Suite pgTAP:** `supabase/tests/database/f5_hardening_auditoria_final.test.sql` (`28` aserciones; ejecución local en Docker pendiente cuando Docker Desktop esté activo — verificado en remoto mediante smoke transaccional `BEGIN ... ROLLBACK`).
- **4 defectos detectados y corregidos:**
  1. **Privilegios de escritura en las 4 vistas `v_*` + `pg_default_acl` de `postgres`:** revocados `INSERT`/`UPDATE`/`DELETE`/`TRUNCATE`/`REFERENCES`/`TRIGGER` de `PUBLIC`/`anon`/`authenticated` sobre `v_cola_kds`, `v_margenes_productos`, `v_mi_turno_caja_actual`, `v_resumen_ventas_diarias` (manteniendo solo `SELECT` para `authenticated`/`service_role`), y revocados privilegios por defecto de `postgres` sobre tablas y funciones nuevas en `public` para `PUBLIC`/`anon`/`authenticated`.
  2. **Integridad de documentos de inventario (`compras_insumos`, `items_compra_insumo`, `conteos_fisicos`, `items_conteo_fisico`):** añadido trigger `privado.proteger_documentos_inventario()` + políticas RLS por estado (`borrador`/`abierto`) + bandera local `app.allow_inventory_doc_transition` en `confirmar_compra_insumos_v1` y `cerrar_conteo_fisico_v1` (reseteada a `'off'` antes de retornar). Impide crear compras ya confirmadas o conteos ya cerrados, y bloquea mutar/borrar documentos cerrados o sus líneas (por RLS -> `0` filas para `authenticated`, y `42501` en trigger incluso omitiendo RLS).
  3. **`EXECUTE` de `anon`/`PUBLIC` en `privado.cliente_id_actual()`:** revocado explícitamente; solo `authenticated` y `service_role`.
  4. **Depuración automática de tablas efímeras (`pg_cron`):** creada `privado.limpiar_datos_efimeros_operacion()` (solo `service_role`) y programado job diario **`limpiar-datos-efimeros-diario`** (`15 10 * * *`) para limpiar `privado.qr_lookup_rate_limit` (`> 24 h`) y `public.ubicaciones_repartidores` (`> 30 días`).

### 4.2 Evidencia de Verificación Post-Despliegue (`2026-12-19`)
- **Dry-run transaccional remoto (`BEGIN ... ROLLBACK`):** `DRY_RUN_HARDENING_OK`.
- **Promoción y sincronía:** `npx supabase db push --remote --yes` + `migration list --remote` -> **`45/45` (`20260127000000..20261219180000`)**.
- **Smoke funcional como admin real (`BEGIN ... ROLLBACK`):** `SMOKE_ADMIN_HARDENING_OK` (compra borrador -> confirmar RPC -> `0` filas mutables vía RLS + `42501` en trigger sin RLS; conteo abierto -> cerrar RPC -> `0` filas mutables vía RLS + `42501` en trigger sin RLS).
- **Advisors y estado SQL:**
  - `get_issues`: `security`, `performance`, `health` en `complete`; **`0` críticos**, **`0001 = 0`**, **`0006 = 0`**, **`0008 = 0`**, **`0011 = 0`** (`93` `unused_index` en `INFO`).
  - `cron.job`: `2` jobs activos (`expirar-solicitudes-web`, `limpiar-datos-efimeros-diario`).
  - `56` tablas en `public` y `4` vistas, todas las tablas con RLS activo (`tables_without_rls = 0`); `74/74` RPCs invocadas desde Angular existen en `public`; `orders_cancelado_pagado = 0`, `orders_descuadradas = 0`, `mesas_sin_qr = 0`.
  - Validación Angular (ejecutada sobre `redesign/sistema-interno-mobile` @ `58f2b0f`): `ngc --noEmit = 0`, `tsc --noEmit (spec) = 0`, `ng test = 234 SUCCESS`.

### 4.3 Pendientes Operativos y Diferidos (No Son Bugs de BD)
- **Configuración y datos de negocio (propietario):**
  - Configurar `latitud_local` / `longitud_local` en `/marketing` (`configuracion_operativa` actualmente en `NULL`).
  - Cargar costos/insumos/recetas (`75/75` productos sin `costo` ni `estacion_cocina_id` individual — el ruteo KDS ya opera por `categorias.estacion_cocina_default_id`; `0` insumos/proveedores/recetas).
  - Revisar y cerrar `turnos_caja.id = 6` (`abierto` desde `2026-12-16`), `14` órdenes abiertas (`pendiente`/`confirmado`), `54` ítems en `v_cola_kds`, `26` tickets en `pendiente` y `59` en `enviado` (`impreso = false`), más configurar perfiles en `configuracion_impresion`.
  - *(Histórico pre-Fase 0)* `17` órdenes antiguas (`2026-02-28..2026-03-13`) conservan `numero_orden IS NULL` y `411` órdenes no canceladas siguen con `estado_pago = 'pendiente'`.
- **Ramas / código:** mergear PR de `fix/bd-hardening-auditoria-final`, abrir/mergear PR de `redesign/sistema-interno-mobile` (`7` commits locales) y compilar/sincronizar APK Android final.
- **Diferidos intencionalmente del Plan Maestro:** Etapa 2A multi-sucursal/PBAC (`sucursales`, `miembros_sucursal`, `permisos_rol`, `tiene_permiso()`), RPCs/UI de unión de mesas (`mesas.unida_a_mesa_id`), *Leaked Password Protection* (plan Supabase Pro), y escalamiento `100k–1M+` (`mv_ventas_historicas_diarias`, CFDI 4.0 / pasarelas en `supabase_vault`).

---

## 5. Cierre Oficial de la Mejora de Base de Datos Mono-Sucursal (`2026-12-20`)

Por decisión explícita del propietario, la operación actual se mantiene **mono-sucursal** (`sucursal_id = 1`); con esto queda **oficialmente cerrada la mejora de base de datos de Nórdikos Grill House** sobre `dbltmjhhukhjrhyvurlo`.

### 5.1 Alcance Incorporado en el Cierre (`feat/bd-cierre-final-mesas-y-86`)
- **PR #35 previo mergeado a `origin/main` (`37e648a`):** `20261219180000_f5_hardening_auditoria_final.sql` (hardening de vistas, documentos de inventario, `cliente_id_actual()` y `pg_cron` diario).
- **Migración final:** `supabase/migrations/20261220160000_f5_cierre_unir_mesas_y_disponibilidad_86.sql`
- **Rollback idempotente:** `supabase/rollbacks/rollback_f5_cierre_unir_mesas_y_disponibilidad_86.sql` (verificado `rollback -> rollback -> reapply` en local con `ON_ERROR_STOP=1`).
- **Suites pgTAP actualizadas / añadidas:**
  - `supabase/tests/database/f5_cierre_unir_mesas_y_disponibilidad_86.test.sql` (`30` aserciones).
  - `supabase/tests/database/f5_hardening_auditoria_final.test.sql` (`27` aserciones; CTEs de nivel superior, `ON CONFLICT (bucket_key, window_start) DO NOTHING` y validación explícita `Fix 4a`/`Fix 4b`).
- **Tipos TypeScript regenerados:** `src/app/core/models/database.types.ts` (UTF-8 sin BOM, `--schema graphql_public,public`; diff aditivo únicamente con las 3 RPCs nuevas).

### 5.2 Nuevas RPCs Listas para Integrar desde el Chat de Diseño
| Función | ACL / Seguridad | Propósito |
| :--- | :--- | :--- |
| `public.unir_mesas_v1(p_mesa_principal_id, p_mesa_secundaria_id)` | `SECURITY DEFINER`, `search_path = ''`, solo `authenticated`/`service_role` | Une mesa secundaria a principal con bloqueo `ORDER BY id ASC FOR UPDATE`, prevención de ciclos, validación de órdenes activas en secundaria y registro en `registros_auditoria`. |
| `public.separar_mesa_v1(p_mesa_id)` | `SECURITY DEFINER`, `search_path = ''`, solo `authenticated`/`service_role` | Separa mesa secundaria o libera las hijas desde la principal con registro en `registros_auditoria`. |
| `public.cambiar_disponibilidad_item_catalogo_v1(p_entidad, p_id, p_disponible)` | `SECURITY DEFINER`, `search_path = ''`, solo `authenticated`/`service_role` | Control rápido «86» (disponibilidad operativa) para roles `admin`/`gerente`/`cajero`/`mesero`/`cocinero`. |
| `public.resolver_mesa_por_token_qr(p_token_qr)` *(extendida)* | `SECURITY DEFINER`, `search_path = ''`, `anon`/`authenticated`/`service_role` | Conserva compatibilidad previa y añade dentro de `mesa`: `unida_a_mesa_id`, `mesa_principal_id` y `mesa_principal_numero`. |
| `privado.sincronizar_estado_mesa_orden(p_mesa_id)` *(actualizada)* | `SECURITY DEFINER`, `search_path = ''`, solo `postgres` | Propaga `'ocupada'`/`orden_actual_id` a mesas unidas y desacopla automáticamente hijas al volver la principal a `'disponible'`. |
| `public.cambiar_estado_mesa_manual_v1(p_mesa_id, p_estado)` *(actualizada)* | `SECURITY DEFINER`, `search_path = ''`, `authenticated`/`service_role` | Valida `TABLE_IS_MERGED` y `TABLE_HAS_MERGED_CHILDREN` ante cambios manuales. |

### 5.3 Resultados del Gate y Verificación Remota
- **Local pgTAP (`npx supabase test db`):** **`19/19` archivos, `680/680` subpruebas PASS** (`f5_hardening_auditoria_final.test.sql`: `27/27`, `f5_cierre_unir_mesas_y_disponibilidad_86.test.sql`: `30/30`).
- **Typecheck read-only Angular / TS (sin compilación):** `npx ngc --noEmit -p tsconfig.app.json` -> **`0`**, `npx tsc --noEmit -p tsconfig.spec.json` -> **`0`**.
- **Migraciones remotas (`dbltmjhhukhjrhyvurlo`):** **`46/46` sincronizadas** (`local === remote`, `20260127000000..20261220160000`).
- **Advisors remotos (`get_issues` + SQL):** **`0` críticos/ERROR**, **`0006 = 0`**, **`0008 = 0`**, **`0011 = 0`** (`anon_security_definer_function_executable = 6`, `authenticated_security_definer_function_executable = 83` [80 previas + 3 nuevas], `auth_leaked_password_protection = 1` [plan Pro], `unused_index = 90` en `INFO`).
- **Smoke transaccional remoto (`BEGIN ... ROLLBACK` como admin real `ed9c43a2-914a-4bf4-9b01-c009a98d096e`):** **`SMOKE_CIERRE_OK`** (`unir_mesas_v1` -> `resolver_mesa_por_token_qr` en mesa secundaria devolviendo `mesa_principal_id` -> `separar_mesa_v1` -> `cambiar_disponibilidad_item_catalogo_v1('producto', id, false/true)`).

### 5.4 Alcance Diferido, Pendientes Operativos y Nota de Higiene Git
- **Diferido intencionalmente (no bloquea operación actual):**
  - **Etapa 2A multi-sucursal / PBAC:** `sucursales`, `miembros_sucursal`, `permisos_rol`, `tiene_permiso()` (se abrirá solo cuando exista una segunda sucursal real).
  - **Leaked Password Protection:** requiere plan Supabase Pro.
  - **Escalamiento `100k–1M+`:** `mv_ventas_historicas_diarias`, CFDI 4.0 / pasarelas en `supabase_vault`.
- **Pendientes operativos en UI (datos del propietario, no bugs de BD):**
  - Configurar `latitud_local` / `longitud_local` en `/marketing`.
  - Cargar costos, insumos, proveedores y recetas (`75/75` productos sin `costo` ni `estacion_cocina_id` individual; el ruteo KDS ya opera por categoría).
  - Realizar arqueo y cierre de `turnos_caja.id = 6`, depurar órdenes/ítems KDS/tickets pendientes de prueba y configurar `configuracion_impresion`.
- **Nota de compilación y ramas UI:**
  - **No se ejecutó ningún build** (`ng build`, `npm run build`, `cap sync` ni Gradle), ni se compiló el APK.
  - El commit local no pusheado `d47fff2` en `main` local (`feat(ui): redesign internal POS and admin system mobile-first (Obsidian Hearth)`) y la rama `redesign/sistema-interno-mobile` se preservaron **intactos** y fuera de este PR para continuarlos en el chat de diseño.
