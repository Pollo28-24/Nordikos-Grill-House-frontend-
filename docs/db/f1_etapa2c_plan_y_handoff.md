# Etapa 2C — Diseño Arquitectónico, Privilegios de Cliente y Handoff

## 1. Estado Base Verificado (`2026-12-07`)
- **`main` actualizado (`11fbc7b`):** Fase 0, Fase 1 Bloque 1 (`SEC-02`) y Bloque 2 MVP Etapa 2B (alta de personal y primer cambio de clave) **desplegados en producción** (`https://nordikos-grill-house-frontend.vercel.app`, proyecto Supabase `dbltmjhhukhjrhyvurlo`).
- **Cuentas en remoto limpias:** exactamente **`2` usuarios reales** en `auth.users` y `public.perfiles` (`maelu080@gmail.com` y `mbackhoffhernandez@gmail.com`, ambos `admin`, `activo = true`). Las `8` cuentas viejas `pendiente` fueron eliminadas limpiamente.
- **Credenciales externas preparadas por el dueño:**
  - Correo técnico de empresa: `nordicosgrillhouse@gmail.com` (App Password creada para SMTP `465`).
  - Cloudflare Turnstile widget `Nordikos Grill House` creado (`Site Key` pública `0x4AAAAAAGkz3xzDuM-honLV`, hostnames `nordikos-grill-house-frontend.vercel.app` y `localhost`; `Secret Key` guardada por el dueño — recomendar rotarla en Cloudflare antes de activarla en producción).
- **Docker Desktop:** activo (`29.9.3`), listo para `supabase db reset` y `supabase test db`.

---

## 2. Brechas Críticas Auditadas y Requerimientos Funcionales del Menú

1. **Menú vacío para cliente autenticado:**
   - Hoy en remoto, las 7 tablas del catálogo (`categorias`, `productos`, `producto_variantes`, `producto_fotos`, `modificador_categorias`, `modificadores`, `producto_modificadores`) tienen `SELECT` para `authenticated` limitado a `(SELECT privado.es_staff_activo())`. Un `cliente` logueado recibiría `0` filas al abrir `/menu`.
2. **`costo` y `sku` aún expuestos a `authenticated`:**
   - En remoto, `authenticated` conserva `SELECT`, `INSERT` y `UPDATE` a nivel columna sobre `costo` y `sku` en `productos`, `producto_variantes` y `modificadores`.
   - En Angular, `ProductsApi.getAllAdmin`, `ProductsApi.getById`, `ProductsApi.insert` (`src/app/core/api/products.api.ts`) y `ModifiersService` (`src/app/core/services/modifiers/modifiers.service.ts`) consultan `'*'` cuando `isAuthenticated === true`.
   - **Obligatorio antes de habilitar clientes:** revocar `SELECT` amplio a `authenticated`, conceder `SELECT` solo sobre `PUBLIC_*_COLS` y exponer lectura/edición de `costo`/`sku` únicamente a `admin`/`gerente` mediante RPC `SECURITY DEFINER`.
3. **Riesgo de takeover / mezcla de órdenes en `create_public_order_request_v1`:**
   - En `supabase/migrations/20261125055504_f1_m3_rpc_public_order_request.sql` (líneas 433–458), la RPC busca por `c.telefono = v_telefono` y ejecuta `UPDATE public.clientes SET nombre, email, direccion`.
   - Sin protección, un pedido anónimo con el teléfono de un cliente registrado podría sobreescribir su correo o inyectar pedidos falsos en su historial.
   - En vivo hoy (`public.clientes`): `58` filas, `23` emails (`23` únicos), `58` teléfonos (`58` únicos) -> `0` duplicados previos.
4. **Flujo dual obligatorio en `/menu` (Invitado vs Cliente con cuenta y sus privilegios reales):**
   - **Modo Invitado (SIN cuenta):** sigue funcionando exactamente igual que hoy (`localStorage` + `create_public_order_request_v1` + modal de confirmación con envío a **WhatsApp** al negocio y listado temporal en `PublicOrdersModal`).
   - **Modo Cliente Registrado (`rol = 'cliente'`):**
     1. **Perfil persistente multi-dispositivo (`/mi-cuenta`):** el cliente visualiza y edita su nombre, teléfono, correo y dirección/referencias habituales (guardado en `public.perfiles` / `public.clientes`, no solo en `localStorage`), **con seguridad:** puede cerrar navegador, abrir otro dispositivo, volver a entrar y todo su perfil e historial siguen disponibles.
     2. **Prellenado inteligente en `PublicCheckout` (Mesa / Llevar / Domicilio):** nombre, teléfono, correo, dirección y referencias frecuentes ya vienen precargados para evitar volver a teclearlos cada vez.
     3. **Ubicación GPS siempre fresca en Domicilio (`delivery`):** **NO** reutilizar automáticamente una ubicación GPS vieja guardada de otro pedido anterior, porque el cliente puede pedir hoy desde su casa y mañana desde otro sitio. En `delivery`, el checkout solicita confirmar/compartir la ubicación actual (botón GPS / enlace de Google Maps) en cada pedido.
     4. **Historial persistente de órdenes reales + botón de WhatsApp en todo momento:** sus `order_requests` y `orders` quedan ligados a `cliente_id = privado.cliente_id_actual()` con actualización de estado en vivo (`pending`, `accepted`/`confirmado`, `listo`, `entregado`, `rejected`, `cancelado`) y botón directo para **enviar o reenviar la comanda a WhatsApp** (`getWhatsAppShareUrl`, igual que el modal actual tras crear el pedido) + **"Volver a pedir"** rápido al carrito.
     5. **Aislamiento estricto y futuro lealtad:** nunca ve `costo`/`sku`, bloqueado de `/orders`, `/products`, `/sales`, `/staff`; esquema preparado con `puntos_disponibles` para futura Fase 5 de lealtad.
5. **Coherencia con Etapa 2B (sin Etapa 2A):**
   - El SQL antiguo de `02_FASE_1_*.md` consultaba `public.miembros_sucursal` (diferida con 2A). Todo helper o `custom_access_token_hook` en 2C lee directo de `public.perfiles`.
   - `perfiles_rol_check` actual solo admite `('admin', 'gerente', 'cajero', 'mesero', 'cocinero', 'pendiente')`; se amplía para incluir `'cliente'`.

---

## 3. Fases de Implementación de Etapa 2C

Todas con migración aditiva, rollback idempotente ejecutado 2 veces, pgTAP + `ng test` + E2E local y revisión independiente antes de `db push`:

### Sub-etapa 2C-1 — Cierre de `costo`/`sku` y Visibilidad Segura del Menú
- **BD (`F1-2C-M1` + rollback + pgTAP):**
  - `REVOKE SELECT, INSERT, UPDATE` amplios a `authenticated` sobre `productos`, `producto_variantes`, `modificadores`; `GRANT SELECT` solo de columnas públicas (`PUBLIC_*_COLS`) a `authenticated`.
  - RPCs `SECURITY DEFINER` (`search_path = ''`, solo `admin`/`gerente`) para consultar/guardar `costo` y `sku` desde administración.
  - Actualizar políticas `SELECT` de las 7 tablas de catálogo para `authenticated`: `(SELECT privado.es_staff_activo()) OR visible = true` *(en tablas hijas vía producto visible)*.
- **Angular:** adaptar `ProductsApi`, `ProductsService` y `ModifiersService` para no depender de `SELECT *` fuera de `admin`/`gerente`.

### Sub-etapa 2C-2 — Rol `cliente`, Anti-Takeover, Email OTP, Recuperación, Turnstile y `/mi-cuenta`
- **BD (`F1-2C-M2` + rollback + pgTAP):**
  - Ampliar `perfiles_rol_check` incluyendo `'cliente'`.
  - Añadir a `public.clientes`: `usuario_id`, `telefono_normalizado`, `puntos_disponibles`, `referencias_habituales` (si aplica), `fecha_nacimiento`, e índices únicos `uq_clientes_telefono_normalizado` y `uq_clientes_email_lower`.
  - `privado.cliente_id_actual()` (`SECURITY DEFINER`, `search_path = ''`).
  - Actualizar `privado.manejar_nuevo_usuario_auth()`: `signUp` público -> `tipo_cuenta = 'cliente', rol = 'cliente', activo = true, debe_cambiar_clave = false`; enlace a `public.clientes` **solo** cuando `NEW.email_confirmed_at IS NOT NULL` sobre fichas huérfanas (`c.usuario_id IS NULL`).
  - Blindar `create_public_order_request_v1` (cliente autenticado enlaza directo por `cliente_id_actual()`; invitado anónimo con teléfono perteneciente a un `usuario_id IS NOT NULL` **nunca** sobreescribe esa ficha ni le inyecta el pedido).
  - Políticas RLS de `clientes`, `order_requests` y `orders` para aislar al `cliente` a sus propias filas + RPC `actualizar_mi_perfil_cliente_v1`.
- **Angular & Auth:**
  - Integración **Cloudflare Turnstile** (`Site Key: 0x4AAAAAAGkz3xzDuM-honLV`) en `/auth/sign-up`, `/auth/forgot-password` (y `/auth/log-in` si Captcha Protection aplica a login en Supabase Auth). *(Verificar comportamiento exacto de `signInWithPassword` con Turnstile antes de encender `Enable Captcha protection`!)*.
  - `/auth/sign-up` (cliente con Turnstile -> `/auth/verify-otp`), `/auth/verify-otp`, `/auth/forgot-password` ("¿Olvidaste tu contraseña?"), cambio voluntario de contraseña (`reauthenticate()` + OTP o contraseña actual), `/mi-cuenta` (perfil persistente, historial real multi-dispositivo, seguimiento de estado, reenviar comanda por **WhatsApp**, volver a pedir), y `PublicCheckout` con prellenado de perfil cliente **sin reciclar GPS viejo en delivery**.
  - Activar en Dashboard (solo **después** de desplegar 2C-2): **Gmail SMTP (`smtp.gmail.com:465`)** con `nordicosgrillhouse@gmail.com`, `Allow new users to sign up = ON`, `Email OTP = ON` (`600` s), plantillas `{{ .Token }}`, y `Attack Protection -> Turnstile = ON` (rotando Secret Key antes).

### Sub-etapa 2C-3 — Custom Access Token Hook (Opcional independiente)
- Función `privado.custom_access_token_hook(event jsonb)` leyendo `public.perfiles` con bloque `EXCEPTION WHEN OTHERS` (fail-open), preservando los 11 claims obligatorios y añadiendo `app_rol` / `app_tipo_cuenta`.
- Prueba local obligatoria + protocolo explícito de desactivación en Dashboard antes de cualquier `DROP FUNCTION`.

---

## 4. Mapa Global del Proyecto: Dónde Estamos y Qué Sigue Después de Etapa 2C

Referencia maestra: `docs/db/plan_maestro_escalamiento/00_INDICE_Y_AUDITORIA_REAL_BD_VS_PROPUESTA.md`.

- **Fase 0 — Saneamiento, Seguridad Base e Índices:** **COMPLETADA EN PRODUCCIÓN** (`F0-M1..M5` / `F0-M3b`).
- **Fase 1 — Identidad y Seguridad Operativa:**
  - **Bloque 1 (`SEC-02` órdenes/pagos/RLS granular POS):** **COMPLETADO EN PRODUCCIÓN** (`F1-M-A`, `F1-M-B`).
  - **Bloque 2 — Etapa 2A (Multi-sucursal / `miembros_sucursal` / PBAC / PIN):** **DIFERIDA SIN DEUDA** (1 solo local actualmente).
  - **Bloque 2 — Etapa 2B (Alta controlada de personal + primer cambio de clave):** **COMPLETADA EN PRODUCCIÓN** (`F1-2B-M1`, Edge Functions, `/staff`, `/auth/change-password`).
  - **Bloque 2 — Etapa 2C (ESTE BLOQUE — `costo`/`sku`, rol `cliente`, OTP/SMTP/Turnstile, menú dual + `/mi-cuenta`):** **EN CURSO**.

**¿Qué procede una vez terminada y desplegada la Etapa 2C?**
1. **Fase 2 — Cajas Reales, Arqueo Ciego y Antifraude (`03_FASE_2_...md`):**
   - `cuentas_financieras`, `cajas`, `turnos_caja` (reemplazo real de `turnos`), **arqueo ciego** para mesero/cajero, `pagos_pedido` (split bill / pagos divididos), `movimientos_caja`, `descuentos_pedido`, **PIN supervisor** (`gerente`/`admin`) para anular órdenes ya cobradas, y nuevo `/cash-register` + `/sales` financiero exacto.
2. **Fase 3 — Salones, Mesas QR, KDS Cocina y Cola de Impresión (`04_FASE_3_...md`):**
   - `zonas`, `mesas` con `token_qr`, `estaciones_cocina`, estados KDS en `order_items`, cola de `tickets` (`SKIP LOCKED`) conectada a la app Android/Bluetooth (`ADR-008`/`ADR-009`), pantallas `/tables` y `/kds` *(recién aquí habilitar cuentas `cocinero`)*.
3. **Fase 4 — Inventario, Recetas, Compras y Costeo Real (`05_FASE_4_Y_5_...md`):**
   - `proveedores`, `insumos`, `subproductos`, `recetas` con `% merma`, kardex `movimientos_inventario`, conteos físicos, módulo `/inventory` y márgenes reales en `/sales`.
4. **Fase 5 — Delivery Avanzado, Repartidores, Cupones y Lealtad (`05_FASE_4_Y_5_...md`):**
   - `zonas_entrega`, rol `repartidor` (`/delivery`), libreta de múltiples direcciones del cliente, cupones, **programa de puntos/lealtad** (usando `puntos_disponibles`), reseñas y escalamiento.

---

## 5. Prompt Autocontenido para Iniciar Etapa 2C en un Chat Nuevo

> Copiar y pegar este bloque completo al abrir una ventana nueva:

```text
Continuamos en Nórdikos Grill House con la Fase 1 — Etapa 2C (cliente autoregistrable, Email OTP, recuperación de clave, Turnstile, cierre de costo/sku para authenticated, menú dual invitado/cliente y /mi-cuenta).

Lee primero:
- AGENTS.md
- docs/operacion/registro_cuentas_y_servicios.md
- docs/db/f1_etapa2c_plan_y_handoff.md
- docs/db/f1n_bitacora_despliegue.md (Secciones 7 y 8)

Reglas obligatorias:
- Nunca correr `ng build` localmente (`ngc --noEmit`, `tsc --noEmit` y `ng test` sí).
- Nunca agregar Co-Authored-By ni atribución de IA a commits.
- Trabajar por ramas + PR (sin push directo a main), con migración aditiva + rollback idempotente probado 2 veces + pgTAP + gate local completo antes de aplicar a remoto.
- Correo técnico creado: nordicosgrillhouse@gmail.com (App Password ya generada; usaremos Gmail SMTP 465 + Cloudflare Turnstile Site Key 0x4AAAAAAGkz3xzDuM-honLV, sin Google OAuth). Recordar al dueño rotar la Secret Key de Turnstile antes de activarla en Supabase Auth Attack Protection, y NUNCA prender Captcha Protection antes de desplegar Turnstile en login/signup/recovery de Angular.
- En remoto ya quedaron limpias las 8 cuentas `pendiente`: solo quedan los 2 admins reales (maelu080@gmail.com y mbackhoffhernandez@gmail.com).
- Flujo /menu obligatorio: mantener intacto el pedido rápido como invitado SIN cuenta; y para el cliente CON cuenta (`rol = 'cliente'`), darle perfil persistente multi-dispositivo, prellenado de datos personales/dirección/referencias en checkout (pidiendo SIEMPRE confirmar/capturar ubicación GPS actual fresca en delivery), historial real persistente entre sesiones/dispositivos con botón para enviar/compartir la comanda por WhatsApp, seguimiento de estado y reordenar, todo sin exponer costo/sku ni abrir el POS.
- Al cerrar Etapa 2C, actualizar docs/operacion/registro_cuentas_y_servicios.md, docs/db/f1n_bitacora_despliegue.md y dejar claro que el siguiente paso en la hoja de ruta del proyecto es Fase 2 (Cajas, Arqueo Ciego y Split Bill).

Verifica git status / main y arranquemos con el diseño detallado e implementación de la Sub-etapa 2C-1 (cierre de costo/sku + RLS de catálogo para cliente).
```
