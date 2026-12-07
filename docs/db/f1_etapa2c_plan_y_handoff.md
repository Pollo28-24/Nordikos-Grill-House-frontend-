# Etapa 2C — Diseño Arquitectónico, Diagnóstico Verificado y Handoff

## 1. Estado Base Verificado (`2026-12-07`)
- **Rama `main` (`6d8463f`):** Fase 0, Fase 1 Bloque 1 (`SEC-02`) y Bloque 2 MVP Etapa 2B (alta de personal y primer cambio de clave) **desplegados en producción** (`https://nordikos-grill-house-frontend.vercel.app`, proyecto Supabase `dbltmjhhukhjrhyvurlo`).
- **PR #7 abierto (`docs/f1-b2-cierre-etapa2b` -> `main`):** cierra bitácora de Etapa 2B en `docs/db/f1n_bitacora_despliegue.md`. Mergear a `main` antes de abrir rama de implementación de Etapa 2C.
- **Docker Desktop:** activo (`29.9.3`), listo para `supabase db reset` y `supabase test db`.

---

## 2. Brechas Críticas Auditadas que Motivan el Orden de Etapa 2C

1. **Menú vacío para cliente autenticado:**
   - En remoto, las 7 tablas del catálogo (`categorias`, `productos`, `producto_variantes`, `producto_fotos`, `modificador_categorias`, `modificadores`, `producto_modificadores`) tienen `SELECT` para `authenticated` limitado a `(SELECT privado.es_staff_activo())`. Un usuario con `rol = 'cliente'` no es staff y recibiría `0` filas al abrir `/menu`.
2. **`costo` y `sku` expuestos a `authenticated`:**
   - En remoto, `authenticated` mantiene `SELECT`, `INSERT` y `UPDATE` a nivel columna sobre `costo` y `sku` en `productos`, `producto_variantes` y `modificadores`.
   - En Angular, `ProductsApi.getAllAdmin`, `ProductsApi.getById`, `ProductsApi.insert` (`src/app/core/api/products.api.ts`) y `ModifiersService` (`src/app/core/services/modifiers/modifiers.service.ts`) consultan `'*'` cuando `isAuthenticated` es `true`.
   - **Obligatorio antes de habilitar clientes:** revocar `SELECT` en tabla completa a `authenticated`, conceder `SELECT` solo sobre columnas públicas (`PUBLIC_*_COLS`) y exponer lectura/edición de `costo`/`sku` únicamente a `admin`/`gerente` mediante RPC `SECURITY DEFINER`.
3. **Riesgo de takeover / mezcla de órdenes en `create_public_order_request_v1`:**
   - En `supabase/migrations/20261125055504_f1_m3_rpc_public_order_request.sql` (líneas 433–458), la RPC busca por `c.telefono = v_telefono` y ejecuta `UPDATE public.clientes SET nombre, email, direccion`.
   - Sin protección, un pedido anónimo con el teléfono de un cliente registrado podría sobreescribir su correo o inyectar pedidos falsos en su historial (`/mi-cuenta`).
   - En vivo hoy (`public.clientes`): **`58` filas, `23` emails (`23` únicos), `58` teléfonos (`58` únicos)** -> `0` duplicados previos.
4. **Doble flujo obligatorio en `/menu` (Invitado + Cliente registrado):**
   - **Sin cuenta (invitado):** abre `/menu`, arma carrito y envía orden por `create_public_order_request_v1` hacia `/orders/requests` sin registrarse.
   - **Con cuenta (`rol = 'cliente'`):** ve `/menu` normalmente, puede pedir con sus datos prellenados enlazando `cliente_id = privado.cliente_id_actual()`, ve su historial/estado en `/mi-cuenta`, no ve `costo`/`sku` y queda bloqueado de `/orders`, `/products`, `/sales`, `/staff`, etc.
5. **Coherencia con Etapa 2B (sin Etapa 2A):**
   - El SQL viejo de `02_FASE_1_*.md` consultaba `public.miembros_sucursal` (diferida con 2A). Todo helper o `custom_access_token_hook` en 2C debe leer directo de `public.perfiles`.
   - `public.perfiles` tiene actualmente `perfiles_rol_check` con `('admin', 'gerente', 'cajero', 'mesero', 'cocinero', 'pendiente')`; se debe ampliar para incluir `'cliente'`.

---

## 3. Fases de Implementación Recomendadas para Etapa 2C

Todas con migración aditiva, rollback idempotente ejecutado 2 veces, pgTAP + `ng test` + E2E local y revisión independiente antes de `db push`:

### Sub-etapa 2C-1 — Cierre de `costo`/`sku` y Visibilidad Segura del Menú
- **BD (`F1-2C-M1` + rollback + pgTAP):**
  - `REVOKE SELECT, INSERT, UPDATE` amplios a `authenticated` sobre `productos`, `producto_variantes`, `modificadores`; `GRANT SELECT` solo de columnas públicas a `authenticated`.
  - RPCs `SECURITY DEFINER` (`search_path = ''`, solo `admin`/`gerente`) para consultar/guardar `costo` y `sku` desde administración, manteniendo edición segura.
  - Actualizar políticas `SELECT` de las 7 tablas de catálogo para `authenticated`: `(SELECT privado.es_staff_activo()) OR visible = true` *(y en tablas hijas vía producto visible)*.
- **Angular:** adaptar `ProductsApi`, `ProductsService` y `ModifiersService` para nunca depender de `SELECT *` con `costo`/`sku` fuera del flujo admin/gerente.

### Sub-etapa 2C-2 — Rol `cliente`, Anti-Takeover, Email OTP, Recuperación y Turnstile
- **BD (`F1-2C-M2` + rollback + pgTAP):**
  - Ampliar `perfiles_rol_check` para incluir `'cliente'`.
  - Añadir a `public.clientes`: `usuario_id`, `telefono_normalizado` (generada), `puntos_disponibles`, índices únicos parciales `uq_clientes_telefono_normalizado` y `uq_clientes_email_lower`.
  - `privado.cliente_id_actual()` (`SECURITY DEFINER`, `search_path = ''`).
  - Actualizar `privado.manejar_nuevo_usuario_auth()` (`al_crear_usuario_auth`): `signUp` público -> `tipo_cuenta = 'cliente', rol = 'cliente', activo = true, debe_cambiar_clave = false`; enlace a `public.clientes` **solo** cuando `NEW.email_confirmed_at IS NOT NULL` y `c.usuario_id IS NULL`.
  - Blindar `create_public_order_request_v1` (enlazado directo por `cliente_id_actual()` si es cliente autenticado; impedir sobreescritura/takeover cuando el invitado usa un teléfono ya vinculado a `usuario_id IS NOT NULL`).
  - Políticas RLS de `clientes`, `order_requests` y `orders` para aislar al `cliente` a sus propias filas + RPC segura `actualizar_mi_perfil_cliente_v1`.
- **Angular & Auth:**
  - Integración de **Cloudflare Turnstile** (`environment` + widget en `/auth/sign-up`, `/auth/forgot-password`, OTP/login según configuración Supabase).
  - `/auth/sign-up` (cliente con Turnstile -> `/auth/verify-otp`), `/auth/verify-otp` (`signup` / `recovery` + reenvío 60s), `/auth/forgot-password` ("¿Olvidaste tu contraseña?"), cambio voluntario de clave (`reauthenticate()` + nonce o formulario dedicado), `/mi-cuenta` y prellenado opcional en `PublicCheckout` manteniendo pedido como invitado.
  - Configurar en Dashboard (solo **después** de desplegar 2C-2): **Gmail SMTP (`smtp.gmail.com:465`)** con `nordicosgrillhouse@gmail.com`, `Allow new users to sign up = ON`, `Email OTP = ON` (`600` s), plantillas `{{ .Token }}`, y `Attack Protection -> Turnstile = ON`.

### Sub-etapa 2C-3 — Custom Access Token Hook (Opcional independiente)
- Función `privado.custom_access_token_hook(event jsonb)` consultando `public.perfiles` con bloque `EXCEPTION WHEN OTHERS` (fail-open), preservando los 11 claims obligatorios y añadiendo `app_rol` / `app_tipo_cuenta`.
- Prueba local obligatoria (admin, staff, cliente, desactivado, refresh) + protocolo explícito de desactivación en Dashboard antes de cualquier `DROP FUNCTION`.

---

## 4. Prompt Autocontenido para Iniciar Etapa 2C en un Chat Nuevo

> Copiar y pegar este bloque al abrir una ventana nueva de Antigravity/Claude Code una vez mergeado PR #7 y creados los recursos en Google/Cloudflare:

```text
Continuamos en Nórdikos Grill House con la Fase 1 — Etapa 2C (cliente autoregistrable, Email OTP, recuperación de clave, Turnstile, cierre de costo/sku para authenticated y menú dual invitado/cliente).

Lee primero:
- AGENTS.md
- docs/operacion/registro_cuentas_y_servicios.md
- docs/db/f1_etapa2c_plan_y_handoff.md
- docs/db/f1n_bitacora_despliegue.md (Secciones 7 y 8)

Reglas obligatorias:
- Nunca correr `ng build` localmente (`ngc --noEmit`, `tsc --noEmit` y `ng test` sí).
- Nunca agregar Co-Authored-By ni atribución de IA a commits.
- Trabajar por ramas + PR (sin push directo a main), con migración aditiva + rollback idempotente probado 2 veces + pgTAP + gate local completo antes de aplicar a remoto.
- Correo técnico creado por el propietario: nordicosgrillhouse@gmail.com (sin Google OAuth por ahora; usaremos Gmail SMTP 465 + Cloudflare Turnstile gratis sin dominio propio).
- Mantener SIEMPRE operativos ambos flujos en /menu: pedido rápido como invitado SIN cuenta y pedido como cliente CON cuenta (sin exponer costo/sku ni abrir acceso al POS).
- Actualizar docs/operacion/registro_cuentas_y_servicios.md y docs/db/f1n_bitacora_despliegue.md conforme avancemos.

Confirma primero en vivo que main tiene el último merge (PR #7), revisa si ya te indico limpiar las cuentas `pendiente` viejas de Supabase Auth y arranquemos con el diseño detallado e implementación de la Sub-etapa 2C-1 (cierre de costo/sku + RLS de catálogo para cliente).
```
