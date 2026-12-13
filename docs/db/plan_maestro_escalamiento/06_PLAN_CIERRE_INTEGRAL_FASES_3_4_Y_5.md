# 06 — Plan Maestro de Cierre Integral: Lo Ya Completado vs Todo Lo Pendiente (Fases 3, 4 y 5)

> **Proyecto:** Nórdikos Grill House (`dbltmjhhukhjrhyvurlo` — PostgreSQL `17.6`, Angular `20.3.17` Zoneless/Signals + Capacitor `8.3.0` + Tailwind v4)  
> **Corte verificado en `main`:** `96dd1ef` (PR `#21` mergeado el `2026-12-13`, Vercel Producción `READY`)  
> **Propósito de este documento:** Servir como guía única, ejecutable y autocontenida para completar **en orden y sin regresiones** todo lo que falta del Plan Maestro de Escalamiento (`docs/db/plan_maestro_escalamiento/00..05`), adaptando el diseño original al estado **real** de la base de datos y del frontend en producción.

---

## 1. Fotografía Exacta de Dónde Estamos Hoy (`2026-12-13`)

### 1.1 Qué ya está COMPLETADO y DESPLEGADO en Producción

| Bloque | Estado | Qué incluye en vivo hoy (`main` @ `96dd1ef` + Supabase `dbltmjhhukhjrhyvurlo`) | Bitácora / Evidencia |
| :--- | :---: | :--- | :--- |
| **Fase 0** *(Saneamiento, Seguridad Base e Índices)* | **100% Cerrada** | Cuentas desechables desactivadas (`SEC-01`), recálculo histórico, `16` columnas `timestamptz`, `fecha_operativa`, FKs `ON DELETE`, `CHECK`s, revocación `TRUNCATE`/`default_acl`, `costo`/`sku` cerrados para `anon`, triggers *append-only* (`registros_auditoria`, `eventos_pedido`), validador servidor de modificadores, `orders_create_v1` sin huecos, índices y fixes base Angular. | [`f0_bitacora_despliegue.md`](../f0_bitacora_despliegue.md) |
| **Fase 1** *(Identidad, RBAC POS, Clientes OTP, Hook JWT)* | **Cerrada en modo mono-sucursal** | `SEC-02` (RPCs atómicas + RLS granular POS sin `cocinero`), **Etapa 2B** (Edge Functions `crear-cuenta-personal`, `gestionar-personal`, `/staff`, `/auth/change-password`), **Etapa 2C** (cierre `costo`/`sku` para `authenticated`, rol `'cliente'` autoregistrable, Email OTP 6 dígitos, Gmail SMTP, Turnstile, `/mi-cuenta`, `/mi-perfil`, `custom_access_token_hook`, raíz `/` web a `/menu` y APK a `/home`). | [`f1n_bitacora_despliegue.md`](../f1n_bitacora_despliegue.md) |
| **Fase 2** *(Cajas, Arqueo Ciego, Split Bill y Antifraude)* | **100% Cerrada (Opción A)** | `cuentas_financieras`, `cajas` (`CAJA-01`), `turnos_caja` (arqueo ciego estricto por ACL + ledger guard), `pagos_pedido`, `categorias_movimiento_caja`, `movimientos_caja`, `descuentos_pedido`, `privado.pines_supervisor`, cobro obligatorio con turno abierto (`registrar_pago_orden_v1`, `cobrar_ordenes_masivo_v1`), `/cash-register`, PIN POS en `/mi-perfil`, `PaymentCheckoutModal` (mixto/split equitativo), `SupervisorPinModal` y `/sales` financiero exacto. | [`f2n_bitacora_despliegue.md`](../f2n_bitacora_despliegue.md) |
| **Fase 3 — Base de Datos** *(`F3-M1`, `F3-M2a`, `F3-M2b`, `F3-M3`)* | **100% Desplegada** | **`38/38` migraciones** (`20260127000000..20261208120000`), Edge Functions v2 (`'cocinero'` habilitado en backend). Tablas: `configuracion_operativa`, `zonas`, `estaciones_cocina` (`parrilla`, `cocina`, `barra`), `mesas` (10 iniciales `M1..M6`, `T1..T4`, `token_qr >= 128 bits` bloqueado en `SELECT` directo), `configuracion_impresion`, `kds_senales`, `privado.qr_lookup_rate_limit`, evolución de `productos`/`categorias`/`order_items`/`order_requests`/`tickets` (idempotencia `uq_tickets_order_ronda_estacion_tipo`), vista `v_cola_kds` y `14` RPCs nuevas/actualizadas. | [`f3_bitacora_despliegue.md`](../f3_bitacora_despliegue.md) |
| **Fase 3 — Frontend UI-1a + Offline + CRUD Mesas/Zonas** | **100% Mergeada** | `TablesApi`, `TablesService`, `/tables` (`TablesPage`, `OccupiedTableModal`, `TableAdminModal` para `admin`/`gerente` creando/editando mesas y zonas y activando/desactivando mesas), selector de mesa física y comensales en `NewOrderCart` y `OrderDetailSummary` (`cambiar_servicio_o_mesa_orden_v1`), **resiliencia offline POS/APK** (`PosOfflineCacheService` IndexedDB, preservación de sesión/perfil offline en `AuthService`, snapshots de productos/categorías/órdenes/mesas, badge `Sin conexión`), y responsive en `Navbar` (`Gestión` dropdown) y `OrderCard`. | `main` @ `96dd1ef` (PR `#21`) |

### 1.2 Qué quedó DIFERIDO intencionalmente (y cómo afecta el resto del plan)

1. **Etapa 2A (`public.sucursales`, `miembros_sucursal`, `permisos_rol`, `excepciones_permiso_miembro`, `privado.tiene_permiso()`):**
   - **No existen en BD** por decisión expresa (`D1`): el negocio opera hoy un solo local.
   - **Regla obligatoria para Fases 3, 4 y 5:** todas las tablas nuevas siguen usando **`sucursal_id bigint NOT NULL DEFAULT 1 CHECK (sucursal_id >= 1)` SIN FK a `public.sucursales`**, y toda autorización RLS/RPC usa **`privado.tiene_rol(text[])`** y **`privado.es_staff_activo()`**, jamás `privado.tiene_permiso(...)`.
2. **Unión de mesas (`mesas.unida_a_mesa_id`):** columna e índice no parcial ya existen en `F3-M1`, pero **sin RPCs ni UI** todavía (anotada como sub-entrega opcional futura con manejo de cuentas y cambio de mesa principal).
3. **Rol `'cocinero'` (BD y Edge listos, UI pendiente):**
   - En producción hoy existen **`0` usuarios `'cocinero'`**. **Regla vigente:** prohibido crear o convertir cuentas a `'cocinero'` hasta desplegar `/kds` (**Entregable A4 / UI-4**).
4. **Rol `'repartidor'`:**
   - **Aún NO existe** en `perfiles_rol_check` (`'admin','gerente','cajero','mesero','cocinero','pendiente','cliente'`), ni en `_shared/admin-auth.ts`, ni en `AuthService`. Se habilita en **Fase 5 (`F5-M1`)**.
5. **Deuda operativa / Dashboard:**
   - `362` órdenes históricas abiertas (`2026-07-08..2026-12-06`) en `confirmado + pendiente`: no afectan `/kds` ni `v_cola_kds`, quedan pendientes de depuración administrativa en turno cerrado.
   - `HaveIBeenPwned` (`auth_leaked_password_protection`) pendiente de activar en Supabase Dashboard -> Auth -> Attack Protection.
6. **APK Android (`android/`):**
   - El código Web/Capacitor más reciente (`96dd1ef`, con el fix offline + `/tables`) ya está en `main`, pero `dist/Nordikos_Grill_House/browser` local aún refleja la build previa (`2026-12-07`), por lo que requiere ejecutar `npm run build` → `npx cap sync android` → compilación APK cuando el usuario realice su compilación en su entorno local/Android Studio.

---

## 2. Arquitectura, Invariantes y Reglas de Desarrollo No Negociables

Todo chat o agente que ejecute este plan debe cumplir sin excepciones:

1. **No reinventar infraestructura ya desplegada:** Fase 3 BD (`F3-M1..M3`) ya existe en producción. No recrear `zonas`, `mesas`, `estaciones_cocina`, `configuracion_operativa` ni `configuracion_impresion`.
2. **Flujo Git / Vercel / Supabase:**
   - Prohibido `push` directo a `main`. Siempre rama feature/docs -> PR -> verificar Preview Vercel `READY` (si toca código/config) -> merge -> verificar Producción `READY`.
   - Prohibido `Co-Authored-By` o cualquier atribución de IA en commits y PRs. Usar **Conventional Commits muy detallados**.
   - Nunca commitear `MANUAL_TECNICO_NORDIKOS_GRILL_HOUSE.docx`, `__pycache__/`, `build_full_manual.py`, `build_manual_helpers.py`, ni `backups/`. Conservar intactas las ramas `menu` y `menupdf`.
   - Orden de promoción cuando un bloque trae BD + Edge Functions + Frontend: **Backup remoto en `backups/` → prueba transaccional `ROLLBACK` en remoto → `supabase db push --remote` → deploy Edge Functions (si cambiaron) → merge PR a `main` → bitácora**.
3. **Convenciones Angular (`AGENTS.md`):**
   - Angular 20 Zoneless + Signals (`signal`, `computed`, `effect`, `resource()`). Cero `BehaviorSubject` innecesarios.
   - Guardas `if (isPlatformBrowser(this.platformId))` en toda API de navegador (`localStorage`, `sessionStorage`, `window`, `navigator`, `indexedDB`, Bluetooth).
   - Nunca mutar payloads con `delete`; usar listas blancas/destructuring.
   - Registrar todo nuevo icono Lucide usado en `src/app/app.config.ts` (y en los `TestBed` de specs que usen `LucideAngularModule.pick`).
   - Preservar soporte offline en caché (`PosOfflineCacheService`) y compatibilidad con el APK POS Bluetooth/RawBT.
   - **Prohibido ejecutar `ng build` / `npm run build` o build de Gradle tras editar código.** Verificar siempre con `npx ngc --noEmit -p tsconfig.app.json`, `npx tsc --noEmit -p tsconfig.spec.json` y `npx ng test --no-watch --browsers=ChromeHeadless --progress=false`.
4. **Convenciones PostgreSQL / RLS / Rollback:**
   - Asignación limpia de timestamps de nuevas migraciones: como `20261208120000` es la última aplicada en producción, usar **`20261214*` (o superior cronológica real)** para Fase 4 y **`20261215*` (o superior)** para Fase 5. **(Corregir la reserva antigua `20261209*`/`20261210*` de `05_FASE_4_Y_5.md` para evitar cualquier choque conceptual, aunque `20261208120000` sea menor, usar fechas reales del cierre ordenado `20261214*` / `20261215*`).**
   - Cada migración tiene su rollback idempotente en `supabase/rollbacks/rollback_<nombre>.sql` probado **2 veces consecutivas** (`apply → rollback → rollback → apply → rollback → apply`) con `psql -v ON_ERROR_STOP=1` tras `npx supabase db reset --yes`.
   - Cero alertas en Advisors:
     - `0001`: toda FK nueva con índice B-tree **no parcial**.
     - `0006`: políticas RLS separadas por comando (`SELECT`/`INSERT`/`UPDATE`/`DELETE`), una permisiva por rol/comando, nunca `FOR ALL` junto a `FOR SELECT`.
     - `0008`: toda tabla nueva con RLS habilitado y políticas explícitas.
     - `0011`: toda función con `SET search_path = ''` y calificación `public.` / `privado.` / `pg_catalog.` / `extensions.`.
   - Tablas *ledger/append-only* (`movimientos_inventario`, `movimientos_puntos_lealtad`) protegidas obligatoriamente con `BEFORE UPDATE OR DELETE` ejecutando `privado.bloquear_mutacion_append_only()`.

---

## 3. Mapa Global de Lo Que Falta (12 Entregables Ordenados)

```mermaid
flowchart LR
    A0["A0: vercel.json ignore"] --> A1["A1 (UI-1b): QRs Mesas PNG/PDF"]
    A1 --> A2["A2 (UI-2): /menu?mesa QR + Requests"]
    A2 --> A3["A3 (UI-3): Visibilidad Dual + Estaciones"]
    A3 --> A4["A4 (UI-4): /kds + Activación Cocinero"]
    A4 --> A5["A5 (UI-5): Estación Impresora ADR-009"]
    A5 --> B1["B1 (F4 BD): Insumos, Recetas, Kardex"]
    B1 --> B2["B2 (F4 UI): Costos, /inventory, Márgenes"]
    B2 --> C1["C1 (F5 BD+Edge): Delivery, Cupones, Lealtad, Repartidor"]
    C1 --> C2["C2 (F5 UI): /delivery, /marketing, Checkout, Keyset"]
    C2 --> D1["D1: Cierre Operativo, Depuración y APK Final"]
```

> **Orden estricto recomendado:** completar **Bloque A (A0 → A5)** para terminar al 100% la Fase 3 (donde la BD ya está en producción esperando estas pantallas), luego **Bloque B (B1 → B2)** para rentabilidad/inventario (Fase 4), y finalmente **Bloque C (C1 → C2)** + **Bloque D** para delivery/lealtad/escalamiento (Fase 5).

---

## 4. Detalle Técnico y Plan de Ejecución por Entregable

---

### BLOQUE A — Cierre de Fase 3 Frontend (`UI-1b` a `UI-5`)

#### Entregable A0 — `chore/vercel-ignore-build` (Opcional Recomendado al Arranque)
- **Objetivo:** Evitar despliegues innecesarios en Vercel cuando un PR solo modifica `docs/`, `supabase/`, `.github/` o archivos Markdown.
- **Implementación:**
  - Crear/actualizar `vercel.json` en la raíz con `ignoreCommand` (verificando previamente qué configuración trae `vercel.json` o si existe en el repo) que evalúe `git diff --quiet HEAD^ HEAD -- src/ angular.json package.json package-lock.json public/`.
- **Validación:** Probar con un PR solo-docs que el check de Vercel salta cleanly sin romper deploys cuando sí cambia `src/`.

---

#### Entregable A1 (`UI-1b`) — Generación de QRs de Mesas (PNG / PDF), Rotación de Token y Flag Operativa QR
- **Rama sugerida:** `feat/f3-ui-1b-mesas-qr-admin`
- **Dependencias nuevas autorizadas:** `npm install qrcode` + `npm install -D @types/qrcode` (`jspdf` `^4.2.1` ya está instalado en `package.json`).
- **Backend ya listo en Producción (usar sin modificar BD):**
  - `public.obtener_qr_mesas_v1(p_sucursal_id bigint DEFAULT 1)` → exclusiva `admin`/`gerente`, devuelve mesas activas con `token_qr` y `qr_generado_en`.
  - `public.rotar_token_qr_mesa_v1(p_mesa_id bigint)` → rota a nuevo token `>= 128 bits` auditado.
  - `public.configuracion_operativa` + `public.actualizar_configuracion_operativa_v1(...)` → enciende/apaga `pedidos_qr_activos`, `pedidos_web_activos` y `mensaje_cierre_qr`.
- **Archivos a crear/modificar:**
  1. [`src/app/core/models/table.model.ts`](../../src/app/core/models/table.model.ts): agregar DTOs `MesaQrAdminItem` y `ConfiguracionOperativa`.
  2. [`src/app/core/api/tables.api.ts`](../../src/app/core/api/tables.api.ts): agregar `getTablesQrAdmin()`, `rotateTableQrToken(mesaId)`, `getOperationalConfig()`, `updateOperationalConfig(payload)`.
  3. [`src/app/core/services/tables.service.ts`](../../src/app/core/services/tables.service.ts): signals/métodos `qrTables`, `operationalConfig`, `loadQrTables()`, `rotateQrToken(mesaId)`, `toggleQrOrders(...)`. Bloquear si `isBrowserOffline()`.
  4. `src/app/pages/tables/components/table-qr-modal/table-qr-modal.ts` (nuevo componente Standalone):
     - Lista mesas con preview QR generado vía `qrcode.toDataURL(\`\${origin}/menu?mesa=\${item.token_qr}\`)` (`isPlatformBrowser` guard).
     - Botones: **Descargar PNG individual** (mesa con etiqueta `"Mesa M1 · Salón Principal"` en canvas o data URL), **Descargar PDF completo (`jsPDF`)** con cuadrícula imprimible de tarjetas QR listas para recortar/plastificar en las mesas, **Copiar enlace**, y **Rotar QR** con confirmación explícita (advirtiendo que invalida el QR impreso anterior).
     - Switch de **"Aceptando pedidos desde QR en mesa"** conectado a `actualizar_configuracion_operativa_v1`.
  5. [`src/app/pages/tables/tables.ts`](../../src/app/pages/tables/tables.ts) y [`src/app/app.config.ts`](../../src/app/app.config.ts): botón `Códigos QR` visible solo para `isAdminOrManager()` + ícono Lucide (`QrCode` si hace falta, registrado en `app.config.ts` y specs).
- **Pruebas obligatorias (Karma):**
  - `tables.service.spec.ts`: `getTablesQrAdmin`, `rotateQrToken` actualizando token en señal local y bloqueando offline.
  - `tables.spec.ts`: botón `Códigos QR` oculto para `mesero` y visible para `admin`; apertura de `TableQrModal`, render de QR y confirmación de rotación.

---

#### Entregable A2 (`UI-2`) — Menú Público QR (`/menu?mesa=<token>`) y Solicitudes Web con Mesa
- **Rama sugerida:** `feat/f3-ui-2-public-menu-qr`
- **Backend ya listo en Producción:**
  - `public.resolver_mesa_por_token_qr(p_token_qr text)` → devuelve `{ ok, mesa_id, numero, nombre, zona_nombre, qr_activo }` o `{ ok: false, error_code }` (`TABLE_NOT_FOUND` / `QR_RATE_LIMITED` / mensaje genérico).
  - `public.create_public_order_request_v1(..., p_mesa_token text)` (10 args) → valida token en servidor, preserva blindaje anti-takeover e historial cliente vs invitado, encola en `order_requests` con `mesa_id` resuelto.
- **Reglas obligatorias (`D5`):**
  - Guardar contexto QR en **`sessionStorage`** (`nordikos_qr_mesa_v1`), **NUNCA** en `localStorage` (si el cliente vuelve al día siguiente desde su casa a pedir Delivery no puede quedarse pegada la mesa de ayer).
  - `PublicCheckout` prioriza el QR de sesión sobre `nordikos_checkout_draft`: fija servicio `'En mesa'`, muestra badge `"Mesa X (Zona)"`, bloquea edición libre del número de mesa y ofrece botón explícito **"Cambiar a Para llevar / Delivery"** (que descarta el bloqueo QR de la sesión).
  - Conservar Turnstile, `public_orders_history` y enlace WhatsApp existentes sin regresión.
- **Archivos a crear/modificar:**
  1. `src/app/core/api/orders-requests.api.ts` y `src/app/core/services/orders-requests.service.ts`:
     - Añadir `resolveTableByQrToken(token)` y campo opcional `p_mesa_token` (enviarlo en `submitRequest` solo cuando existe QR activo; si es pedido normal Web seguir llamando con 9 ó 10 args limpio sin `PGRST203`).
     - En `loadRequests`, incluir relación/etiqueta de `mesa_id` y `mesas(numero, nombre)` si RLS/grants de `order_requests` lo exponen al staff.
  2. `src/app/pages/public-menu/public-menu.ts`: leer `ActivatedRoute.queryParamMap.get('mesa')`, invocar `resolveTableByQrToken`, persistir en `sessionStorage` (`isPlatformBrowser`), mostrar banner de bienvenida `"Pidiendo desde Mesa X — Zona"` o mensaje claro si el QR ya venció/rotó o si los pedidos QR están pausados.
  3. `src/app/pages/public-menu/components/public-checkout/`: aplicar prioridad QR -> `'En mesa'` bloqueado + botón de escape a `'Para llevar / Delivery'`.
  4. `src/app/pages/orders/order-requests/`: badge visible **`QR · Mesa X`** en tarjetas de solicitudes originadas en mesa.
- **Pruebas obligatorias (Karma):**
  - `orders-requests.service.spec.ts` + nuevo spec de `PublicMenu`/`PublicCheckout`:
    - `?mesa=valid` guarda en `sessionStorage` (no `localStorage`), fuerza `'En mesa'` sobre draft previo de delivery, y envía `p_mesa_token` al servidor.
    - Token inválido/rotado muestra aviso genérico no bloqueante y permite pedir normalmente como Para llevar/Delivery.
    - Al hacer clic en `"Cambiar a Para llevar / Delivery"`, limpia contexto QR y libera cambio de servicio.

---

#### Entregable A3 (`UI-3`) — Visibilidad Dual (`visible_pos` / `visible_menu_web`) y Estaciones de Cocina en Catálogo/POS
- **Rama sugerida:** `feat/f3-ui-3-visibilidad-estaciones`
- **Backend ya listo en Producción:**
  - `productos`: `visible_pos`, `visible_menu_web`, `estacion_cocina_id`, `tiempo_preparacion_min` (grants por columna ya otorgados, `costo`/`sku` siguen protegidos).
  - `categorias`: `estacion_cocina_default_id`.
  - `estaciones_cocina`: `parrilla`, `cocina`, `barra`.
  - `admin_crear_producto_v1` y `admin_actualizar_producto_v1` actualizados en `F3-M2a` soportando estos parámetros.
- **Archivos a modificar:**
  1. `src/app/core/models/product.model.ts`, `src/app/core/models/category.model.ts`.
  2. `src/app/core/api/products.api.ts`, `src/app/core/services/products.service.ts`:
     - Incluir `visible_pos`, `visible_menu_web`, `estacion_cocina_id`, `tiempo_preparacion_min` en consultas y DTOs admin/público (manteniendo `costo`/`sku` estrictamente en `admin_obtener_costos_catalogo_v1` / RPCs admin).
  3. `src/app/core/api/categories.api.ts` y `src/app/core/services/categories.service.ts`: cargar `estaciones_cocina` activas y mapear/actualizar `estacion_cocina_default_id`.
  4. `src/app/pages/manageProducts/product-form-modal/`:
     - Toggles separados: **"Visible en Menú Web público (`visible_menu_web`)"** y **"Visible en POS interno (`visible_pos`)"** *(permitiendo que los 11 productos internos sigan visibles en POS aunque estén ocultos de internet)*.
     - Selector de **Estación de preparación** (heredada de categoría por defecto o sobrescrita por producto) y campo numérico **SLA estimado (min)**.
  5. `src/app/pages/manageCategories/`: asignar `estacion_cocina_default_id` por categoría.
  6. `src/app/pages/orders/new-order/products/` (`NewOrderProducts`): filtrar por `visible_pos === true`.
  7. `src/app/pages/public-menu/public-menu.ts`: filtrar por `visible_menu_web === true`.
- **Pruebas obligatorias (Karma):**
  - Producto con `visible_menu_web = false` y `visible_pos = true` aparece en `NewOrderProducts` y queda oculto en `PublicMenu`.
  - `ProductFormModal` emite `estacion_cocina_id` y `tiempo_preparacion_min` hacia RPC admin sin exponer ni romper `costo`/`sku`.

---

#### Entregable A4 (`UI-4`) — Pantalla `/kds` por Estación, Realtime `kds_senales` y Activación del Rol `'cocinero'`
- **Rama sugerida:** `feat/f3-ui-4-kds-y-cocinero`
- **Backend ya listo en Producción:**
  - `public.obtener_cola_kds_v1(p_estacion_id bigint DEFAULT NULL)` → devuelve líneas activas ordenadas por SLA/antigüedad con `modificadores`, `mesa_etiqueta`, `ronda`, `numero_orden`, `tiempo_preparacion_min`.
  - `public.kds_avanzar_estado_item_v1(p_order_item_id, p_nuevo_estado)` → retorna `{ ok, order_id, orden_completa_lista }`, audita retrocesos automáticamente y dispara señal `kds_senales`.
  - `public.kds_avanzar_ronda_estacion_v1(p_order_id, p_ronda, p_estacion_id, p_nuevo_estado)` → botón de lote por tarjeta/estación.
  - `public.kds_senales` en `supabase_realtime` (`0.193 ms`, sin precios ni PII).
- **Reglas obligatorias (`D7` — Opción 1 Pura):**
  - El usuario `'cocinero'` recibe `0` filas en `orders` y `order_items`: **NUNCA** consultar `.from('orders')` ni `.from('order_items')` desde `/kds`; usar exclusivamente `obtener_cola_kds_v1` + señal `public.kds_senales` con debounce (~200–300 ms).
  - En `AuthService` / `app.routes.ts` / `Navbar` / `Home`:
    - `'cocinero'` solo puede entrar a `/kds`, `/mi-perfil` y `/home` (o redirección post-login directa hacia `/kds`).
    - Bloqueado en `/tables`, `/orders/*`, `/cash-register`, `/products`, `/categories`, `/manageModifiers/*`, `/sales`, `/staff`.
    - En `Navbar`: ocultar enlaces de caja/órdenes/solicitudes para `'cocinero'` y no disparar `requestsService` ni `cashRegisterService` si `!isPosStaff()` (verificar que hoy ya tiene `if (... && this.authService.isPosStaff())`).
- **Archivos a crear/modificar:**
  1. `src/app/core/models/kds.model.ts` y `src/app/core/api/kds.api.ts`.
  2. `src/app/core/services/kds.service.ts`:
     - Señales `items`, `stations`, `selectedStationId`, `soundEnabled`, `error`, `loading`.
     - Suscripción Realtime a `public.kds_senales` (`isPlatformBrowser` guard) -> refetch `obtener_cola_kds_v1`.
     - Alerta sonora Web Audio API (sin depender de archivos mp3 externos o fallback seguro en `isPlatformBrowser`) cuando aumenta o entra nueva ronda pendiente.
     - Listener global opcional para meseros/POS (cuando `isPosStaff()` está activo en app): al llegar `tipo_evento = 'orden_lista'` en `kds_senales`, disparar `ToastService` `"Orden #X lista en cocina para servir"`!
  3. `src/app/pages/kds/kds-board.ts` (ruta `/kds`, `roleGuard(ACTIVE_STAFF_ROLES)`):
     - Pestañas por estación (`Todas`, `Parrilla y Carbón`, `Cocina y Guarniciones`, `Barra y Bebidas`).
     - Tarjetas agrupadas por `(order_id, ronda, estacion)`: badge SLA con color dinámico usando `tiempo_preparacion_min` del producto (si es `null`, default `< 10 min` normal, `10–18 min` ámbar, `> 18 min` rojo urgente).
     - Acciones táctiles grandes: **Iniciar** (`en_preparacion`), **Listo** (`listo`), **Servido** (`servido`), botón por grupo completo (**Marcar ronda lista**), y botón secundario de corrección (**Devolver a pendiente / preparación**, solo visible para roles permitidos).
  4. `src/app/app.routes.ts`, `src/app/shared/components/navbar/navbar.html`, `src/app/pages/home/home.html` & `home.ts`, `src/app/pages/auth/log-in/`: agregar `/kds`, navegación directa y redirección post-login para `'cocinero'`.
- **Hito operativo post-deploy A4:** recién tras confirmar PR mergeado y Vercel Producción `READY`, queda levantada la prohibición y ya se pueden crear cuentas `'cocinero'` reales desde `/staff`!
- **Pruebas obligatorias (Karma):**
  - Guard/RBAC spec: `'cocinero'` accede a `/kds` y `/mi-perfil`, rechazado de `/orders`, `/tables`, `/cash-register`, `/sales`, `/products`, `/staff`.
  - `kds.service.spec.ts` + `kds-board.spec.ts`: agrupación por orden/ronda, cálculo SLA, transición `pendiente -> en_preparacion -> listo` invocando RPC correcta, señal Realtime dispara refetch sin consultar `orders` directamente.

---

#### Entregable A5 (`UI-5`) — Estación Auto-Impresora, Cola `SKIP LOCKED` y Cierre de Fase 3
- **Rama sugerida:** `feat/f3-ui-5-estacion-impresora`
- **Backend ya listo en Producción:**
  - `public.configuracion_impresion`
  - `public.reclamar_tickets_impresion_v1(p_estacion_cocina_id bigint DEFAULT NULL, p_limite integer DEFAULT 5)` (`FOR UPDATE SKIP LOCKED` + lease 120s)
  - `public.confirmar_ticket_impreso_v1(p_ticket_id bigint, p_transporte text, p_impreso boolean DEFAULT true)` (`RawBT` -> `'enviado'`; `Bluetooth`/`Web`/manual -> `'impreso'`)
  - `public.reportar_error_impresion_v1(p_ticket_id bigint, p_error text)`
  - `public.reencolar_ticket_impresion_v1(p_ticket_id bigint)`
- **PASO CRÍTICO DE SEGURIDAD ANTES DE PRENDER `auto_imprimir = true`:**
  > Entre el deploy del Bloque BD (`2026-12-10`) y el encendido de A5, toda orden creada generó tickets `estado_impresion = 'pendiente'`. **ES OBLIGATORIO** proveer en UI / RPC administrativa una acción previa **"Archivar tickets pendientes acumulados"** (que pase a `'archivado_historico'` los previos a `now()` y verifique `pendientes = 0`) antes de permitir activar el primer switch de `auto_imprimir = true`, evitando que una impresora térmica descargue decenas de comandas atrasadas en ráfaga.
- **Archivos a crear/modificar:**
  1. `src/app/features/tickets/domain/policies/kitchen-order.policy.ts` (o `ticket.policy.ts`, verificar archivo exacto): adaptar encabezado dinámico por estación (`*** PARRILLA Y CARBÓN ***`, `*** BARRA ***`, etiqueta `ADICIONAL · RONDA 2` según `ronda > 1`).
  2. [`src/app/features/tickets/infrastructure/repositories/supabase-order.repository.ts`](../../src/app/features/tickets/infrastructure/repositories/supabase-order.repository.ts): soportar filtro opcional por `itemIds: number[]` / `estacion_cocina_id` (`payload_resumen.order_item_ids`) manteniendo 100% compatible el flujo actual para ticket completo / cliente (`Bluetooth`, `RawBT`, `PDF Share`, `Web`).
  3. [`src/app/features/tickets/components/ticket-print.component.ts`](../../src/app/features/tickets/components/ticket-print.component.ts): al imprimir manualmente una comanda/ticket con éxito, invocar `confirmar_ticket_impreso_v1` sobre los tickets activos de esa orden con `await` y manejo de error no bloqueante.
  4. `src/app/features/tickets/services/ticket-queue.service.ts` (nuevo):
     - Protegido con `isPlatformBrowser(this.platformId)`.
     - Escucha `supabase_realtime` en `public.tickets` (+ polling respaldo opcional lento solo si estación activa).
     - Reclama en lote con `reclamar_tickets_impresion_v1` -> construye `PrintableOrder` filtrado por `order_item_ids` -> imprime usando `TicketService` (con ancho `58mm`/`80mm` y copias de `configuracion_impresion`) -> marca `'impreso'` (Bluetooth/Web) o `'enviado'` (RawBT) o reporta `'error'`.
  5. Panel UI **"Estación Impresora"** (en `/cash-register` o ruta dedicada `/print-station` accesible para `admin`/`gerente`/`cajero`/`cocinero` según rol):
     - Configuración de impresoras por estación (`configuracion_impresion`: Bluetooth/RawBT/Web, 58/80mm, copias, activar auto-impresión).
     - Monitor en vivo de cola (`pendiente`, `reclamado`, `enviado`, `error`) con botones **Confirmar impreso** (para tickets `'enviado'` optimistas de RawBT) y **Reimprimir** (`reencolar_ticket_impresion_v1`).
     - Botón administrativo obligatorio de primer arranque: **Archivar pendientes anteriores**.
- **Cierre de Fase 3:** actualizar [`docs/db/f3_bitacora_despliegue.md`](../f3_bitacora_despliegue.md) con el cierre completo UI-1a..UI-5.

---

### BLOQUE B — Fase 4 Completa: Inventario, Recetas con Merma, Compras, Kardex y Costeo Real

> **Referencia base:** [`05_FASE_4_Y_5_INVENTARIO_RECETAS_DELIVERY_LEALTAD_Y_ESCALAMIENTO.md`](./05_FASE_4_Y_5_INVENTARIO_RECETAS_DELIVERY_LEALTAD_Y_ESCALAMIENTO.md)  
> **Adaptación crítica obligatoria antes de escribir SQL de Fase 4:** el borrador `05` asume `REFERENCES public.sucursales(id)` y `privado.tiene_permiso(...)`. Como `Etapa 2A` está diferida, **todo DDL de Fase 4 DEBE usar `sucursal_id bigint NOT NULL DEFAULT 1 CHECK (sucursal_id >= 1)` sin FK a `sucursales` y `privado.tiene_rol(...)` / `privado.es_staff_activo()`**, manteniendo el mismo patrón probado de Fases 2 y 3.

#### Entregable B1 (`F4-BD`) — Migraciones `F4-M1`, `F4-M2` y `F4-M3` + Rollbacks + pgTAP
- **Timestamps propuestos (post-`20261208120000`):**
  - `supabase/migrations/20261214090000_f4_m1_proveedores_insumos_y_recetas.sql`
  - `supabase/migrations/20261214093000_f4_m2_compras_kardex_y_conteos_fisicos.sql`
  - `supabase/migrations/20261214100000_f4_m3_rpcs_inventario_y_vista_margenes.sql`
  - Sus 3 rollbacks idempotentes exactos en `supabase/rollbacks/`.
- **Alcance SQL exacto (endurecido respecto a `05_FASE_4_Y_5.md`):**
  1. **`F4-M1`:**
     - `proveedores`, `categorias_insumos`, `insumos` (`unidad_medida` `'g'|'kg'|'ml'|'l'|'pza'|'porcion'`, `stock_actual`, `stock_minimo`, `stock_optimo`, `costo_promedio_ponderado`, `ultimo_costo_compra`, `merma_estandar_pct`, `estado_stock`), `subproductos`, `recetas` (`chk_recetas_unico_destino` para `producto_id` | `variante_id` | `modificador_id` | `subproducto_id` + índices únicos NO parciales donde aplique o parciales coherentes con `0001`), `items_receta`.
     - Evolución aditiva: `productos.controla_inventario boolean NOT NULL DEFAULT false`, `order_item_modificadores.costo_unitario numeric(12,4) NOT NULL DEFAULT 0`. *(Nota: `order_items.costo_unitario` ya o revisar si falta añadirlo en `F4-M1`: hoy en `F3-M1` NO se agregó `order_items.costo_unitario`, así que añadir `ADD COLUMN IF NOT EXISTS costo_unitario numeric(12,4) NOT NULL DEFAULT 0 CHECK (costo_unitario >= 0)` en `order_items`!).*
     - Triggers `set_updated_at()` en todas las tablas con `updated_at`; índices B-tree NO parciales en todas las FKs (`0001 = 0`); RLS por comando (`SELECT` para staff operativo según necesidad sin filtrar costos sensibles a `'cocinero'` si se restringe, escritura solo `admin`/`gerente`).
  2. **`F4-M2`:**
     - `compras_insumos`, `items_compra_insumo`, `movimientos_inventario` (**candado obligatorio `privado.bloquear_mutacion_append_only()` en `BEFORE UPDATE OR DELETE`** + índice único parcial `uq_mov_inv_salida_orden_insumo` contra doble descuento + índice único inverso para reversas), `conteos_fisicos`, `items_conteo_fisico`.
  3. **`F4-M3`:**
     - `confirmar_compra_insumos_v1(p_compra_id bigint)` (`admin`/`gerente`): lock ascendente `ORDER BY insumo_id ASC FOR UPDATE`, actualiza CPP y recalcula en cascada `recetas.costo_calculado` -> `productos.costo` / `producto_variantes.costo` / `modificadores.costo`.
     - `descontar_inventario_orden_v1(p_order_id bigint)` + `reversar_inventario_cancelacion_v1(p_order_id bigint)` (idempotentes, orden estricto `ORDER BY insumo_id ASC FOR UPDATE` anti-deadlocks, aplicando `merma`, integradas en `orders_create_v1`, `accept_order_request`, `agregar_items_orden_v1`, `ajustar_cantidad_item_orden_v1`, `cancelar_orden_v1`, `cancelar_orden_auditada_v1` — ¡preservar TODAS las sobrecargas existentes sin romper `PGRST203` ni llamadas offline!).
     - Además, poblar snapshot de `order_items.costo_unitario` y `order_item_modificadores.costo_unitario` en servidor al momento de crear/agregar ítems (`admin`/`gerente` ven margen real histórico aunque mañana suba el precio de la carne).
     - `registrar_merma_cocina_v1(p_insumo_id bigint, p_cantidad numeric, p_motivo text)` (permitida también a `'cocinero'` con motivo obligatorio).
     - `cerrar_conteo_fisico_v1(p_conteo_id bigint)` (`admin`/`gerente`).
     - Vista `public.v_margenes_productos` (`WITH (security_invoker = true)`) protegida exclusivamente para `admin`/`gerente` (RPC `obtener_margenes_productos_v1` si se requiere mayor aislamiento de columnas/costos frente a `mesero`/`cajero`).
- **Tests pgTAP nuevos (`supabase/tests/database/f4_inventario_y_recetas.test.sql`):**
  - CPP correcto tras 2 compras a distintos precios y propagación a `productos.costo`.
  - Descuento por orden con producto simple + variante + modificador + `% merma`, e idempotencia al llamar `descontar_inventario_orden_v1` 2 veces.
  - Orden concurrente compartiendo insumo sin deadlock (`ORDER BY insumo_id ASC FOR UPDATE`).
  - Bloqueo *append-only* (`42501`) en `UPDATE`/`DELETE` de `movimientos_inventario`.
  - Aislamiento de permisos: `cocinero` puede registrar merma con motivo, pero recibe `42501` en `confirmar_compra_insumos_v1`, `v_margenes_productos` y `cerrar_conteo_fisico_v1`.
- **Promoción:** ensayo real sobre dump fresco de producción, rollbacks x2, Advisors `0`, `db push --remote`, `supabase:types`.

---

#### Entregable B2 (`F4-UI`) — Costeo en Catálogo, Módulo `/inventory` y Márgenes en `/sales`
- **Rama sugerida:** `feat/f4-ui-inventario-costeo`
- **Cambios Angular:**
  1. **Costeo rápido en catálogo existente:**
     - `ProductFormModal` (`/products`) y `/manageModifiers/items`: habilitar captura/visualización de `costo` y `% margen bruto` en vivo para `admin`/`gerente` (conectado a `admin_obtener_costos_catalogo_v1`, `admin_crear_producto_v1`, `admin_actualizar_producto_v1`, `admin_guardar_modificador_v1` — sin reabrir `costo` en `SELECT` de tabla).
  2. **Nuevo módulo `/inventory` (`roleGuard(MANAGER_ROLES)` más sub-acción mermas para cocina/POS según permiso):**
     - `InventoryApi`, `InventoryService` (con snapshots offline de lectura vía `PosOfflineCacheService` y bloqueo explícito de escritura sin red).
     - Pestañas responsive (mobile + desktop): **Insumos y Alertas (`bajo_minimo`/`agotado`)**, **Proveedores**, **Recetas / Escandallos** (constructor con `% merma` para simple/variante/modificador/subproducto), **Compras** (`borrador -> confirmada`), **Mermas Operativas** y **Conteo Físico**.
  3. **Rentabilidad en `/sales` (`SalesDashboard`):** nueva tarjeta KPI **Costo de Ventas, Utilidad Bruta y Margen `%`** + ranking de platillos más/menos rentables.
  4. **Navbar (`Gestión` dropdown):** agregar enlace `Inventario` para `isAdminOrManager()`.
- **Cierre de Fase 4:** crear `docs/db/f4_bitacora_despliegue.md`.

---

### BLOQUE C — Fase 5 Completa: Delivery, Repartidores, Cupones, Lealtad, Reseñas y Escalamiento `1M+`

#### Entregable C1 (`F5-BD+Edge`) — Migraciones `F5-M1`, `F5-M2` y `F5-M3` + Edge Functions (`repartidor`) + pgTAP
- **Timestamps propuestos:**
  - `supabase/migrations/20261215090000_f5_m1_repartidor_zonas_entrega_y_tracking.sql`
  - `supabase/migrations/20261215093000_f5_m2_direcciones_cupones_lealtad_y_resenas.sql`
  - `supabase/migrations/20261215100000_f5_m3_rpcs_delivery_cupones_puntos_y_keyset.sql`
  - Sus 3 rollbacks idempotentes exactos en `supabase/rollbacks/`.
- **Alcance exacto:**
  1. **Habilitación del rol `'repartidor'` en BD y Edge Functions:**
     - Ampliar `perfiles_rol_check` para incluir `'repartidor'` (`('admin','gerente','cajero','mesero','cocinero','repartidor','pendiente','cliente')`).
     - Actualizar `privado.manejar_nuevo_usuario_auth()`, `admin_gestionar_personal_v1()` y `supabase/functions/_shared/admin-auth.ts` (`ASSIGNABLE_STAFF_ROLES` suma `'repartidor'`).
     - Actualizar RLS de `orders` para permitir al `'repartidor'` ver **únicamente** órdenes asignadas (`tipo_servicio_id = 3` AND `repartidor_id = (SELECT auth.uid())`) y cero acceso a cajas, arqueos, costos, catálogo admin o tablas de otros clientes.
  2. **Coordenadas del local + Delivery (`F5-M1`):**
     - En `public.configuracion_operativa` (mono-sucursal compatible): agregar `latitud_local numeric(9,6)`, `longitud_local numeric(9,6)`. *(Si se habilita Etapa 2A multi-sucursal, leer de `sucursales`).*
     - Tablas `zonas_entrega`, `rutas_reparto`, `ubicaciones_repartidores` (publicar en `supabase_realtime` solo lectura filtrada por orden/staff autorizado).
     - Evolución `orders` / `order_requests`: `zona_entrega_id`, `repartidor_id`, `estado_entrega`, `despachado_en`, `entregado_repartidor_en`, `costo_envio_estimado`.
  3. **Libreta de direcciones, cupones, lealtad y reseñas (`F5-M2`):**
     - `direcciones_cliente` (RLS aislado a `cliente_id = (SELECT privado.cliente_id_actual()) OR staff`).
     - `cupones` (índice único `UPPER(btrim(codigo))`) + `canjes_cupon` (límite global y por cliente).
     - `programas_lealtad`, `recompensas_lealtad`, `movimientos_puntos_lealtad` (**candado obligatorio `privado.bloquear_mutacion_append_only()`** manteniendo sincronizado `clientes.puntos_disponibles` creado en `F1-2C-M2`).
     - `calificaciones_pedido` (`UNIQUE (order_id)`, calificación 1..5 solo para órdenes entregadas propias del cliente).
  4. **RPCs y Escalamiento Keyset (`F5-M3`):**
     - `cotizar_envio_entrega_v1(p_latitud, p_longitud, p_subtotal)` (Haversine contra coordenadas del local, evalúa `envio_gratis_desde` y `pedido_minimo`).
     - `validar_cupon_v1(p_codigo, p_subtotal, p_tipo_servicio_id)` + integración atómica con lock `FOR UPDATE` en `cupones` dentro de `create_public_order_request_v1` y `orders_create_v1`.
     - Trigger / RPC idempotente de acumulación de puntos al pasar una orden a `'pagado'` (y asiento inverso `'reversa_reembolso'` ante reembolso).
     - `asignar_repartidor_orden_v1`, `actualizar_estado_entrega_repartidor_v1` (incluyendo cobro contraentrega enlazado al turno de caja si aplica regla de negocio definida previamente), `registrar_ubicacion_repartidor_v1`.
     - Escalamiento BD: índice compuesto `(fecha_creacion DESC, id DESC)` + RPC/query **Keyset Pagination** `listar_ordenes_cursor_v1(p_cursor_fecha, p_cursor_id, p_limit, filtros...)` para latencia constante `< 5 ms` sin `OFFSET`.
- **Tests pgTAP (`supabase/tests/database/f5_delivery_cupones_y_lealtad.test.sql`):**
  - Cotización Haversine + envío gratis; sobreuso concurrente de cupón bloqueado (`FOR UPDATE`); puntos *append-only* y reversa al reembolsar; reseña única solo si el pedido pertenece al cliente y fue entregado; aislamiento estricto de `'repartidor'` (no ve órdenes de mesa ni finanzas globales).

---

#### Entregable C2 (`F5-UI`) — Panel `/delivery`, `/marketing`, Checkout Avanzado y Paginación Keyset
- **Rama sugerida:** `feat/f5-ui-delivery-marketing-keyset`
- **Cambios Angular:**
  1. **`AuthService` & Guards:** agregar `'repartidor'` a `UserRole` / `AssignableStaffRole` / `ACTIVE_STAFF_ROLES` / `USER_ROLE_LABELS`, crear `DELIVERY_ROLES` (separado de `POS_ROLES` para que un repartidor no abra caja ni tome mesas en salón) y habilitar descarga de órdenes asignadas en modo offline (APK repartidor).
  2. **`/delivery` (`RiderDashboard`):** pedidos asignados, botón 1-tap Google Maps/Waze, flujo `asignado -> en_camino -> en_domicilio -> entregado`, tracking GPS opcional (`navigator.geolocation.watchPosition` protegido con `isPlatformBrowser`) y registro de pago contraentrega.
  3. **`/marketing` (`admin`/`gerente`):** CRUD de zonas de entrega + coordenadas del local, cupones promocionales, configuración del programa de lealtad/recompensas y vista/respuesta de reseñas.
  4. **`PublicCheckout` + `/mi-cuenta`:** selector de direcciones guardadas (`direcciones_cliente`, manteniendo confirmación GPS fresca en delivery), cotizador automático de envío, campo código de cupón, consulta/canje de puntos de lealtad y calificación 1–5 estrellas en pedidos entregados.
  5. **`OrdersApi.getOrdersQuery()` / `/orders/by-service`:** reemplazar límites/offset planos por paginación **Keyset cursor** cargando páginas incrementales sin truncar silenciosamente a 100 filas.
- **Cierre de Fase 5:** crear `docs/db/f5_bitacora_despliegue.md`.

---

### BLOQUE D — Tareas Transversales Operativas y Escalamiento Posterior (`100k+`)

1. **Depuración de `362` órdenes históricas abiertas (`2026-07-08..2026-12-06`):** revisión con Gerencia fuera de horario para decidir cierre/cancelación auditada masiva y limpiar el tablero `/orders/by-service`.
2. **Supabase Auth Dashboard:** habilitar **`Leaked Password Protection` (`HaveIBeenPwned`)**.
3. **Unión de mesas (`mesas.unida_a_mesa_id`):** implementar solo si el salón requiere fusionar cuentas entre mesas físicas (respetando locking ascendente por `mesa_id` y prohibición de ciclos descritos en `f3_bitacora_despliegue.md` §5.2).
4. **Activación futura de `Etapa 2A` (`sucursales`, `miembros_sucursal`, PBAC) y vista materializada `mv_ventas_historicas_diarias` (`pg_cron`):** diferidas únicamente hasta que Nórdikos abra Sucursal #2 o supere `100,000` órdenes históricas.
5. **Compilación final de APK Android POS/Repartidor/Impresión:** tras cerrar cada bloque con interfaz móvil, compilar con `npm run build` → `npx cap sync android` → Android Studio / Gradle.

---

## 5. Checklist Rápido de Puertas de Calidad (Obligatorio Antes de Mergear Cada Bloque)

1. **Si incluye SQL (`supabase/migrations/`):**
   - `npx supabase db reset --yes` exitoso sin errores.
   - Rollback idempotente probado **2 veces consecutivas** con `psql -v ON_ERROR_STOP=1`.
   - `npx supabase test db` completo (`554/554` base + nuevos tests pgTAP en verde).
   - Advisors remotos/locales con **`0001 = 0`**, **`0006 = 0`**, **`0008 = 0`**, **`0011 = 0`** sobre todos los objetos tocados.
   - `npm run supabase:types` regenerado.
   - Respaldo fresco (`schema` + `data`) en `backups/` inmediatamente antes de `npx supabase db push --remote`, verificación transaccional `BEGIN ... ROLLBACK` y actualización de bitácora.
2. **Frontend (`src/`):**
   - `npx ngc --noEmit -p tsconfig.app.json` = exit `0`.
   - `npx tsc --noEmit -p tsconfig.spec.json` = exit `0`.
   - `npx ng test --no-watch --browsers=ChromeHeadless --progress=false` = `100% SUCCESS`.
   - **Prohibido ejecutar `ng build` / `npm run build` localmente tras editar código**; validar el build en Vercel Preview (`READY`) antes de mergear el PR a `main`, y luego confirmar Vercel Producción `READY`.
