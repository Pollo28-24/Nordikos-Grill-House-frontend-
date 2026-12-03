# Diseño Técnico de Fase 2 — RBAC Real y Auditoría Inmutable (Local Único)

- **Fecha:** `2026-12-03`
- **Alcance redefinido:** **RBAC real (`privado.*` + `public.perfiles`) + Auditoría inmutable (`eventos_pedido`, `registros_auditoria`) SIN multi-sucursal (`organizaciones`, `sucursales`, `sucursal_id`)**.
- **Rama de implementación (solo local):** `feat/bd-f2-rbac-y-auditoria` (basada en `feat/f1-5-pos-propina-tickets`).
- **Estado productivo base:** `dbltmjhhukhjrhyvurlo` tras cierre de Fase 1 (`M1..M5`), con `10` usuarios en `auth.users` (`8` confirmados, `2` sin confirmar, `1` activo en los últimos 30 días) y todas las tablas operativas todavía gobernadas por políticas `dev_all_*` / `authenticated_all_*`.

---

## 1. Justificación del Recorte de Alcance (Por qué NO multi-sucursal ahora)

En la auditoría de Fase 0 se concluyó que introducir `organizaciones`, `sucursales` y `sucursal_id` en 18+ tablas es sobre-ingeniería para un solo local:
1. Agrega columnas, índices compuestos y lógica de membresía en tablas que hoy tienen una única sucursal física.
2. El riesgo real de seguridad activo hoy en producción es otro: **`/auth/sign-up` es público y cualquier usuario autenticado tiene acceso total (`dev_all_*`)** a `clientes`, `orders`, `productos`, `sales` y RPCs POS, sin trazabilidad de quién modificó precios o canceló comandas.
3. Resolver **RBAC real + Auditoría** ahora cierra esa brecha con riesgo mínimo, cero cambios en queries existentes de pedidos/catálogo, y deja intacta la posibilidad de sumar `sucursal_id DEFAULT 1` en el futuro si se abre una segunda sucursal.

---

## 2. Arquitectura de Identidad y Roles (`F2-M1`)

### 2.1 Esquema `privado` y tabla `public.perfiles`
- Esquema `privado`: `REVOKE ALL ON SCHEMA privado FROM PUBLIC; GRANT USAGE ON SCHEMA privado TO authenticated, service_role;` (fuera del esquema expuesto por PostgREST).
- Tabla `public.perfiles`:
  - `usuario_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE`
  - `nombre_completo text NOT NULL DEFAULT ''`
  - `email text`
  - `rol text NOT NULL DEFAULT 'pendiente' CHECK (rol IN ('admin', 'gerente', 'cajero', 'mesero', 'cocinero', 'pendiente'))`
  - `activo boolean NOT NULL DEFAULT false`
  - `created_at timestamptz NOT NULL DEFAULT now()`
  - `updated_at timestamptz NOT NULL DEFAULT now()`

### 2.2 Cierre de la brecha de `/auth/sign-up` + Backfill sin interrupción
- **Backfill inicial (solo al migrar `F2-M1`):**
  - Usuarios existentes en `auth.users` con `email_confirmed_at IS NOT NULL` (`8` cuentas en producción) → `rol = 'admin'`, `activo = true` (cero bloqueo operativo en caja al desplegar; luego el propietario puede degradar o desactivar las cuentas que no necesiten acceso admin).
  - Usuarios existentes con `email_confirmed_at IS NULL` (`2` cuentas nunca confirmadas) → `rol = 'pendiente'`, `activo = false`.
- **Cuentas nuevas creadas por `/auth/sign-up`:**
  - Trigger `al_crear_usuario_auth` (`AFTER INSERT OR UPDATE OF email, raw_user_meta_data ON auth.users`) ejecuta `privado.manejar_nuevo_usuario_auth()`.
  - Toda cuenta nueva entra **siempre** como **`rol = 'pendiente'`, `activo = false`** → **0 acceso** a tablas operativas y RPCs POS hasta que un `admin` la apruebe y le asigne rol.
- **Protección de bloqueo de último admin:**
  - Trigger `privado.proteger_ultimo_admin()` en `BEFORE UPDATE OR DELETE ON public.perfiles` impide que una sesión de usuario degrade, desactive o borre al último `admin` activo del sistema.

### 2.3 Helpers `SECURITY DEFINER` (`SET search_path = ''`)
- `privado.es_staff_activo()` → `EXISTS (SELECT 1 FROM public.perfiles WHERE usuario_id = (SELECT auth.uid()) AND activo = true AND rol <> 'pendiente')`
- `privado.tiene_rol(p_roles text[])` → `EXISTS (SELECT 1 FROM public.perfiles WHERE usuario_id = (SELECT auth.uid()) AND activo = true AND rol = ANY(p_roles))`

---

## 3. Auditoría Inmutable Append-Only (`F2-M2`)

- **`public.eventos_pedido`:** historial cronológico por comanda (`order_id`, `tipo_evento`, `estado_anterior`, `estado_nuevo`, `actor_usuario_id`, `detalles jsonb`, `created_at`) con índices en `order_id`, `actor_usuario_id` y `created_at DESC`.
- **`public.registros_auditoria`:** bitácora transversal (`tabla`, `registro_id`, `accion`, `actor_usuario_id`, `datos_anteriores`, `datos_nuevos`, `created_at`) con índices en `(tabla, created_at DESC)` y `actor_usuario_id`.
- **Blindaje append-only:** `REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.eventos_pedido, public.registros_auditoria FROM PUBLIC, anon, authenticated;` — solo triggers `SECURITY DEFINER` pueden insertar. Nadie puede borrar ni falsificar registros desde la API REST.
- **Triggers automáticos:**
  - `public.orders` (`AFTER INSERT OR UPDATE`): registra creación, cambios de `estado_pedido`, `estado_pago`, `total`, `propina` y cancelaciones en `eventos_pedido`, y cancelaciones / cambios monetarios en `registros_auditoria`.
  - `public.productos`, `public.producto_variantes`, `public.modificadores` (`AFTER UPDATE OR DELETE`): audita cambios de `precio`, `descuento`, `disponible`, `visible` y borrados.
  - `public.perfiles` (`AFTER INSERT OR UPDATE OR DELETE`): audita altas, cambios de `rol` y activación/desactivación de usuarios.

---

## 4. Matriz de Permisos RLS (`F2-M3`)

*(Una única política permisiva por `(tabla, rol, acción)` para mantener `0006_multiple_permissive_policies = 0` y `0008_rls_enabled_no_policy = 0`.)*

| Grupo de Tablas / Recursos | `anon` | `pendiente` / inactivo | `cajero` / `mesero` / `cocinero` | `gerente` | `admin` |
| :--- | :---: | :---: | :---: | :---: | :---: |
| Catálogo (`categorias`, `productos`, `producto_variantes`, `producto_fotos`, `modificador_categorias`, `modificadores`, `producto_modificadores`, `metodos_pago`, `tipos_servicio`, `turnos`) | `SELECT` *(9 tablas visibles)* | Sin acceso | `SELECT` | `SELECT / INSERT / UPDATE / DELETE` | `SELECT / INSERT / UPDATE / DELETE` |
| Operación POS (`orders`, `order_items`, `order_item_modificadores`, `order_requests*`, `tickets`, `clientes`, `order_daily_counter`) | Sin acceso directo | Sin acceso | `SELECT / INSERT / UPDATE` | `SELECT / INSERT / UPDATE / DELETE` | `SELECT / INSERT / UPDATE / DELETE` |
| `public.perfiles` | Sin acceso | `SELECT` propio | `SELECT` propio | `SELECT` todos | `SELECT / INSERT / UPDATE / DELETE` |
| `public.eventos_pedido` | Sin acceso | Sin acceso | `SELECT` | `SELECT` | `SELECT` |
| `public.registros_auditoria` | Sin acceso | Sin acceso | Sin acceso | `SELECT` | `SELECT` |
| RPC `create_public_order_request_v1` | `EXECUTE` | `EXECUTE` *(vía `/menu`)* | `EXECUTE` | `EXECUTE` | `EXECUTE` |
| RPCs POS (`orders_create_v1`, `accept_order_request`) | Denegado | Denegado (`42501`) | `EXECUTE` | `EXECUTE` | `EXECUTE` |
| Storage `imagenes` (`storage.objects`) | `SELECT` | `SELECT` | `SELECT` | `SELECT / INSERT / UPDATE / DELETE` | `SELECT / INSERT / UPDATE / DELETE` |

---

## 5. Impacto en Frontend Angular

1. **`AuthService` (`src/app/auth/data-access/auth.services.ts`):** carga `public.perfiles` para el usuario autenticado en `init()` y `onAuthStateChange`, expone signals `profile`, `role`, `isActiveStaff`, `isAdminOrManager`, `hasRole(roles)`. Incluye fallback defensivo si `public.perfiles` aún no existe (`42P01`/`PGRST205`) para compatibilidad durante despliegues escalonados.
2. **Guards (`src/app/shared/guards/auth-guard.ts`):**
   - `privateGuard`: exige sesión + `isActiveStaff()`; cuentas `pendiente`/inactivas son redirigidas a `/auth/pending-approval`.
   - `roleGuard(allowedRoles)`: protege `/products`, `/categories`, `/manageModifiers/*` y `/sales` para `['admin', 'gerente']`.
3. **Pantalla `/auth/pending-approval`:** informa claramente al usuario recién registrado que su cuenta espera aprobación de un administrador y permite recargar estado o cerrar sesión.
4. **`Navbar`:** oculta enlaces administrativos si `!isAdminOrManager()` y solo consulta solicitudes/Realtime si `isActiveStaff()`.

---

## 6. Orden de Despliegue y Rollback

1. **Migraciones locales (`feat/bd-f2-rbac-y-auditoria`):**
   - `20261203110000_f2_m1_privado_y_perfiles_rbac.sql` + `rollback_f2_m1_privado_y_perfiles_rbac.sql`
   - `20261203111000_f2_m2_auditoria_y_eventos_pedido.sql` + `rollback_f2_m2_auditoria_y_eventos_pedido.sql`
   - `20261203112000_f2_m3_politicas_rbac_y_rpcs_staff.sql` + `rollback_f2_m3_politicas_rbac_y_rpcs_staff.sql`
2. **Antes de promover a producción:**
   - Auditar qué cuentas de las `8` confirmadas en `auth.users` deben quedar como `admin` vs `gerente`/`cajero` o `inactivo`.
   - Generar backup fresco `--remote` de producción.
   - Ejecutar `M1..M3` en ventana sin turno abierto, validar `get_advisors` (`0006=0`, `0008=0`, `0001=0`, `0011=0`) y smoke test con cuenta `admin` + cuenta `pendiente`.
3. **Rollback ordenado:** ejecutar `rollback_f2_m3` → `rollback_f2_m2` → `rollback_f2_m1` y `supabase migration repair --status reverted` sobre las 3 versiones.
