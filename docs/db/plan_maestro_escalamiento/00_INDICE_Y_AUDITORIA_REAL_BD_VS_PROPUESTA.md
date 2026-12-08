# 00 — Auditoría Real de Supabase, Contraste con Propuesta y Plan Maestro de Implementación

- **Proyecto Supabase auditado en vivo:** `Nordikos_Grill_House` (`dbltmjhhukhjrhyvurlo`, PostgreSQL `17.6.1.063`, región `us-east-2`)
- **Repositorio Frontend / Móvil auditado:** `c:\Uni_Ar\Proyecto_Nordikos\Nordikos_Grill_House` (Angular `20.3.17` Zoneless + Signals + Capacitor `8.3.0`)
- **Documento fuente comparado:** `c:\Uni_Ar\Proyectos_Personales\olaClick extraccion de datos con REA\Propuesta_Mejora_y_Escalamiento_Nordicos.md` y su referencia `Diseno_BD_Supabase_Nordicos_Grill_House.md`
- **Fecha de verificación en vivo:** `2026-12-04`

---

## 1. Mapa de Documentos de Este Plan Maestro

Debido al nivel quirúrgico de detalle requerido (migraciones SQL completas, saneamiento de datos corruptos, endurecimiento RLS/ACL, Edge Functions, cambios archivo por archivo en Angular y suites de prueba pgTAP + Karma), el plan maestro está dividido en **6 volúmenes enlazados** dentro de `docs/db/plan_maestro_escalamiento/`:

| Volumen | Archivo | Alcance Técnico Exacto |
| :---: | --- | --- |
| **Vol. 0** | [00_INDICE_Y_AUDITORIA_REAL_BD_VS_PROPUESTA.md](./00_INDICE_Y_AUDITORIA_REAL_BD_VS_PROPUESTA.md) *(este archivo)* | Fotografía real verificada en Supabase hoy (`16` migraciones, `22` tablas), choque crítico entre la Propuesta y la Fase 2 ya desplegada, catálogo completo de vulnerabilidades (`SEC-01..07`), bugs funcionales/datos (`BUG-01..08`), decisiones de reconciliación arquitectónica y hoja de ruta global. |
| **Vol. 1** | [01_FASE_0_SANEAMIENTO_ERRORES_BD_RENDIMIENTO_Y_SEGURIDAD_BASE.md](./01_FASE_0_SANEAMIENTO_ERRORES_BD_RENDIMIENTO_Y_SEGURIDAD_BASE.md) | **Saneamiento y Blindaje Inmediato:** reparación de datos corruptos reales, conversión `timestamptz`, `ON DELETE` en FKs, `CHECK`s, revocación de `TRUNCATE`/`default_acl`, ocultamiento de `costo` a `anon`, triggers verdaderamente *append-only*, validación servidor de `modificador_categorias`, refactor atómico de `orders_create_v1` y edición de órdenes, índices de alto impacto (`pg_stat_statements`) y fixes de bugs críticos en Angular (`OrdersService`, `ProductsApi`, `SalesDashboard`, `Navbar`). |
| **Vol. 2** | [02_FASE_1_IDENTIDAD_RBAC_PBAC_CLIENTE_OTP_Y_EDGE_FUNCTIONS.md](./02_FASE_1_IDENTIDAD_RBAC_PBAC_CLIENTE_OTP_Y_EDGE_FUNCTIONS.md) | **Identidad, Roles Reales, Clientes y OTP:** evolución compatible de `public.perfiles` + `sucursales` + `miembros_sucursal` + `permisos_rol` + `excepciones_permiso_miembro`, rol `mesero` cobrador, rol `cliente` autoregistrable sin caer en `/auth/pending-approval`, Custom Access Token Hook, RLS diferenciada por rol y propiedad, Edge Functions `crear-cuenta-personal` y `gestionar-personal` (exclusivas de `admin`) y flujo completo **Email OTP (`{{ .Token }}`)**. |
| **Vol. 3** | [03_FASE_2_CAJAS_ARQUEO_CIEGO_PAGOS_DIVIDIDOS_Y_ANTIFRAUDE.md](./03_FASE_2_CAJAS_ARQUEO_CIEGO_PAGOS_DIVIDIDOS_Y_ANTIFRAUDE.md) | **Control Financiero y Antifraude:** `cuentas_financieras`, `cajas`, `turnos_caja` (reemplazo real de `turnos`), **arqueo ciego** para `mesero`, `pagos_pedido` (*split bill* y pagos mixtos), `movimientos_caja`, `descuentos_pedido`, PIN de supervisor (`gerente`/`admin`) para anular cuentas cobradas, vistas analíticas seguras y módulos UI `/cash-register` + `/sales`. |
| **Vol. 4** | [04_FASE_3_SALONES_MESAS_QR_KDS_COCINA_Y_COLA_IMPRESION.md](./04_FASE_3_SALONES_MESAS_QR_KDS_COCINA_Y_COLA_IMPRESION.md) | **Salón, KDS y Tickets Confiables:** `zonas`, `mesas` con `token_qr`, `estaciones_cocina`, estados KDS por ítem (`order_items`), `configuracion_impresion`, evolución de `tickets` con `SKIP LOCKED` conectada a la plataforma hexagonal de tickets existente (`ADR-008` / `ADR-009`), Realtime extendido y pantallas `/tables` + `/kds`. |
| **Vol. 5** | [05_FASE_4_Y_5_INVENTARIO_RECETAS_DELIVERY_LEALTAD_Y_ESCALAMIENTO.md](./05_FASE_4_Y_5_INVENTARIO_RECETAS_DELIVERY_LEALTAD_Y_ESCALAMIENTO.md) | **Rentabilidad, Delivery y Escalamiento:** costeo, `proveedores`, `insumos`, `subproductos`, `recetas` (por producto, variante o modificador con `% merma`), compras, kardex inmutable (`movimientos_inventario`), conteos físicos, `zonas_entrega`, despacho de `repartidor`, `direcciones_cliente`, `cupones`, lealtad, reseñas y escalamiento a `100k–1M+` órdenes. |

---

## 2. Hallazgo Crítico #0: Desfase entre la Propuesta y el Estado Vivo de Supabase (`dbltmjhhukhjrhyvurlo`)

Al auditar directamente el servidor productivo `dbltmjhhukhjrhyvurlo` antes de planificar, se comprobó que **`Propuesta_Mejora_y_Escalamiento_Nordicos.md` fue escrita contra una foto anterior de la BD (12 migraciones hasta `20261125144926_f1_m5`)**, mientras que **hoy (`2026-12-04 14:45 UTC`) ya están aplicadas 16 migraciones en producción**, incluyendo **Fase 1.5** y una **Fase 2 local mono-sucursal**:

| Aspecto | Lo que asumía `Propuesta_Mejora_y_Escalamiento_Nordicos.md` | Lo que REALMENTE existe HOY en `dbltmjhhukhjrhyvurlo` | Qué pasaría si se ejecutara la Propuesta sin adaptar |
| --- | --- | --- | --- |
| **Migraciones aplicadas** | `12` migraciones (hasta `20261125144926_f1_m5`) | **`16` migraciones** (`+ 20261203101500_f1_5_m1`, `20261203110000_f2_m1`, `20261203111000_f2_m2`, `20261203112000_f2_m3`). | Colisión directa de objetos DDL en `public` y `privado`. |
| **Esquema `privado`** | No existía | **Ya existe** con 9 funciones (`es_staff_activo()`, `tiene_rol(text[])`, `manejar_nuevo_usuario_auth()`, `proteger_ultimo_admin()`, `resolver_actor_usuario_id()`, `registrar_auditoria_catalogo()`, `registrar_auditoria_perfiles()`, `registrar_evento_y_auditoria_order()`, `set_perfiles_updated_at()`). | Sobrescritura incompatible de firmas (`tiene_rol(text[])` vs `tiene_rol(text[], bigint)`), rompiendo 90+ políticas RLS activas. |
| **Tabla `public.perfiles`** | No existía; proponía crearla con `tipo_cuenta`, `creado_en`, `actualizado_en` y sin columna `rol` (moviendo `rol = 'administrador'` a `miembros_sucursal`). | **Ya existe con 10 filas** y columnas `(usuario_id, nombre_completo, email, rol, activo, created_at, updated_at)` donde `rol IN ('admin','gerente','cajero','mesero','cocinero','pendiente')`. Además `AuthService` y `auth-guard.ts` en Angular ya dependen de `perfiles.rol = 'admin'`. | **Ruptura total inmediata de Login, Guards y RLS en producción** si se cambia `'admin'` por `'administrador'` o se quita `perfiles.rol`. |
| **Tablas de Auditoría** | No existían; proponía `registros_auditoria` con `tabla_objetivo`, `rol`, `motivo`, `creado_en`. | **Ya existen `public.eventos_pedido` y `public.registros_auditoria`** con columnas `(id, tabla, registro_id, accion, actor_usuario_id, datos_anteriores, datos_nuevos, created_at)` y triggers activos en `orders`, `productos`, `producto_variantes`, `modificadores` y `perfiles`. | Error `relation already exists` o pérdida de compatibilidad con `database.types.ts` ya generado en commit `7676821`. |
| **Políticas `dev_all_*`** | Seguían activas las 14 `dev_all_*` y 4 `authenticated_all_*`. | **Ya fueron eliminadas en `f2_m3`** y sustituidas por `94` políticas `rbac_*`, `perfiles_*`, `anon_read_*` e `imagenes_*`. | `DROP POLICY` inocuo, pero las nuevas políticas duplicarían políticas permisivas disparando alerta `0006_multiple_permissive_policies`. |
| **`orders.propina >= 0`** | No existía `CHECK` ni validación en RPC. | **Ya existe `orders_propina_non_negative_check`** y validación `INVALID_TIP` en `orders_create_v1`. | Redundancia si no se usa `ADD CONSTRAINT IF NOT EXISTS` / validación idempotente. |
| **Impresión de Tickets** | Asumía ausencia de motor de impresión y sugería agente externo desde cero. | El frontend Angular/Capacitor **ya posee un motor hexagonal completo (`ADR-008` y `ADR-009`)** en `src/app/features/tickets/` (Bluetooth ESC/POS CP850, RawBT, PDF Share, Web Print), pero desconectado del estado `tickets.impreso` en BD. | Duplicar infraestructura en vez de conectar la cola de BD con los puertos/adaptadores ya probados (82 tests). |

> **Conclusión arquitectónica clave:** Todo el plan en los Volúmenes 1 a 5 toma como punto de partida **la BD real de 16 migraciones (`f2_m3`) y el código Angular actual (`84bf3b8`)**, evolucionando de forma **100% aditiva y compatible** sin romper una sola consulta existente.

---

## 3. Fotografía Cuantitativa Exacta de `dbltmjhhukhjrhyvurlo` (`2026-12-04`)

| Categoría | Estado Real Verificado Hoy | Evidencia y Diagnóstico |
| --- | --- | --- |
| **Tablas en `public`** | **22 tablas** (todas con `rls_enabled = true`) | 19 originales + `perfiles` (`10` filas), `eventos_pedido` (`0` filas), `registros_auditoria` (`0` filas). |
| **Usuarios (`auth.users` / `perfiles`)** | **`10` cuentas** (`0` sin perfil) | **`8` con `rol = 'admin'` y `activo = true`** (incluyendo **4 correos desechables de prueba**); **`2` con `rol = 'pendiente'` y `activo = false`** (`vapahik275@exahut.com`, `lyzcaro@hotmail.com`). `0` factores MFA. |
| **Catálogo** | `7` categorías, `73` productos, `21` variantes, `50` fotos, `2` grupos mod., `12` modificadores, `143` vínculos | **`100%` sin `costo` (`73/73`, `21/21`, `12/12`)**. `0` productos sin categoría, `0` descuentos mayores al precio. |
| **Clientes (`clientes`)** | **`56` registros** | `0` teléfonos duplicados por dígitos; **`1` email duplicado** (`maelu080@gmail.com` en `id = 1` [15 órdenes, 22 solicitudes] e `id = 30` [1 orden, 1 solicitud]). |
| **Órdenes (`orders` / `order_items`)** | **`1,284` órdenes** / **`4,199` ítems** / **`114` mods** | `1,270` (`98.9%`) con `turno_id IS NULL`; `361` en `confirmado + pendiente`; `20` en `entregado + pendiente`; **`7` en `cancelado + pagado`**; **`3` con `total` corrupto vs suma de ítems (`ids: 62, 111, 702`)**; `116` ítems cancelados en `104` órdenes; `17` sin `numero_orden`; `3` sin `metodo_pago_id`/`tipo_servicio_id`. |
| **Solicitudes Web (`order_requests`)** | **`94` solicitudes** (`244` ítems, `54` mods) | `56` `accepted`, `7` `rejected`, **`31` estancadas en `pending`** (desde `2026-07-17`), `0` `expired`. |
| **Tickets (`tickets`)** | **`1,246` registros** | **`1,246 / 1,246` (`100%`) con `impreso = false`** (`776` `ticket_llevar`, `470` `ticket_cocina`, con tipo invertido por bug en frontend). |
| **Storage (`imagenes`)** | `1` bucket público, **`51` objetos** | `50` enlazados en `producto_fotos` + `1` huérfano (`productos/.emptyFolderPlaceholder`, `size: 0`, `application/octet-stream`). `file_size_limit: null`, `allowed_mime_types: null`. |
| **Advisors Supabase (`get_issues`)** | `3` warnings de seguridad, `17` info | `auth_leaked_password_protection` deshabilitado; `0028` (`1` RPC `anon` `SECURITY DEFINER`); `0029` (`3` RPCs `authenticated` `SECURITY DEFINER`); `0005` (`17` índices con `0` scans). |
| **Extensiones activas** | `plpgsql`, `pgcrypto`, `pg_stat_statements`, `uuid-ossp`, `supabase_vault` | Faltan instalar `pg_trgm`, `unaccent` y `pg_cron`. |

---

## 4. Registro Completo de Errores, Vulnerabilidades y Bugs Encontrados (BD + Frontend)

### 4.1 Vulnerabilidades de Seguridad Activas Hoy (Post-Fase 2)

| ID | Severidad | Componente | Descripción Técnica Exacta del Problema | Solución Planificada |
| :---: | :---: | --- | --- | --- |
| **SEC-01** | **CRÍTICA** | `public.perfiles` / `auth.users` | El backfill de `f2_m1` convirtió automáticamente a las **8 cuentas con email confirmado en `rol = 'admin', activo = true`**. Cuatro de ellas son correos temporales/desechables (`dayas36038@isfew.com`, `sileper128@isfew.com`, `tejiye3412@exahut.com`, `pipaki9209@duoley.com`) y hay cuentas de marzo sin actividad reciente con privilegio total de administrador. | Script de remediación en **Fase 0 (`F0-M1`)** para desactivar de inmediato cuentas desechables (`activo = false, rol = 'pendiente'`) y reasignar roles operativos reales en **Fase 1**. |
| **SEC-02** | **CRÍTICA** | RLS `f2_m3` (`rbac_*_staff_*`) | Las 9 tablas operativas (`orders`, `order_items`, `order_item_modificadores`, `clientes`, `tickets`, `order_requests*`, `order_daily_counter`) permiten `SELECT`, `INSERT` y `UPDATE` a **cualquier `privado.es_staff_activo()`**. Un **`cocinero`** puede editar totales/pagos de `orders` o leer todos los `clientes`; un **`mesero`** puede reducir `orders.total` tras cobrar en efectivo, cancelar una orden ya pagada sin reembolso ni autorización, insertar `order_items` con precio `$0`, o alterar `order_daily_counter`. | En **Fase 0 (`F0-M3`/`F0-M4`)** bloquear escritura directa en `order_daily_counter` y mover mutaciones de ítems/totales a RPCs atómicas; en **Fase 1 (`F1N-M4`)** y **Fase 2 (`F2N-M2`)** aplicar RLS estricta por rol y candado sobre órdenes pagadas. |
| **SEC-03** | **ALTA** | `role_table_grants` + `pg_default_acl` + `routine_privileges` | 1) `authenticated` conserva `GRANT TRUNCATE, TRIGGER, REFERENCES, DELETE` en 20 de 22 tablas. 2) `pg_default_acl` en `public` sigue otorgando `ALL` y `EXECUTE` por defecto a `anon` y `authenticated` en objetos nuevos. 3) `PUBLIC` y `anon` tienen `EXECUTE` en funciones trigger (`set_numero_orden_diario`, `confirmar_orden_al_agregar_item`, `set_updated_at`, `generate_request_code`), y `authenticated` tiene `EXECUTE` en `get_next_order_number()` pudiendo inflar el consecutivo diario. | En **Fase 0 (`F0-M3`)**: `REVOKE TRUNCATE, TRIGGER, REFERENCES`, `ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL`, y `REVOKE EXECUTE` en funciones internas/trigger. |
| **SEC-04** | **ALTA** | `productos`, `producto_variantes`, `modificadores` (`anon` y staff) | 1) `anon` tiene `SELECT` sobre todas las columnas de catálogo, permitiendo consultar `costo` y `sku` desde `/rest/v1/productos?select=id,nombre,costo`. 2) La política `anon_read_producto_variantes` tiene `USING (true)`, exponiendo variantes (y sus costos) incluso de productos con `visible = false`. 3) `mesero`, `cocinero` y `repartidor` también pueden leer `costo`. | En **Fase 0 (`F0-M3`)**: restringir privilegios de columna `SELECT` para `anon` (excluyendo `costo` y `sku`) y exigir en `anon_read_producto_variantes` y `anon_read_producto_fotos` que el producto padre tenga `visible = true`. |
| **SEC-05** | **ALTA** | `eventos_pedido` y `registros_auditoria` | Pese al commit `44e35f8`, **no existe ningún trigger `BEFORE UPDATE OR DELETE`** que bloquee mutaciones o borrados accidentales/maliciosos sobre las tablas de auditoría. Además, `registrar_auditoria_catalogo()` ignora cambios en `costo`, no audita `modificador_categorias`, y no se auditan cancelaciones de `order_items`. | En **Fase 0 (`F0-M3`)**: crear `privado.bloquear_mutacion_append_only()` en ambas tablas (y futuras tablas libro mayor), auditar `costo`, `modificador_categorias` y cambios en `order_items`. |
| **SEC-06** | **ALTA** | `/auth/sign-up`, `log-in.ts` y flujo `cliente` vs `personal` | 1) `/auth/sign-up` es público con placeholder `"Empleado"`; si se abre autoregistro de clientes con el trigger actual, los clientes caen en `rol = 'pendiente', activo = false` y quedan bloqueados en `/auth/pending-approval`. 2) `log-in.ts` accede a `localStorage` y `navigator` sin `isPlatformBrowser()` (violando regla SSR de `AGENTS.md`) y valida `minLength(6)` vs `8` en registro. | En **Fase 0** corregir SSR y validación en `log-in.ts`; en **Fase 1** separar `tipo_cuenta` (`'cliente'` autoregistrable con OTP vs `'personal'` creado exclusivamente por `admin` vía Edge Function `crear-cuenta-personal`). |
| **SEC-07** | **MEDIA** | Supabase Auth, `config.jsonc` y Storage `imagenes` | 1) `auth_leaked_password_protection` deshabilitado en Dashboard. 2) Bucket `imagenes` sin `file_size_limit` ni `allowed_mime_types` (permite subir HTML/binarios pesados). 3) `supabase/config.jsonc` tiene `site_url = :3000` (debe ser `:4200`), `enable_confirmations = false`, `secure_password_change = false` y `otp_expiry = 3600`. | En **Fase 0 (`F0-M3`)** limitar bucket `imagenes` a `5 MB` y `['image/webp','image/jpeg','image/png','image/avif']` y alinear `config.jsonc`; en **Fase 1** activar `HaveIBeenPwned`, plantillas OTP y `secure_password_change`. |

### 4.2 Bugs Funcionales, Transaccionales y de Datos Detectados (BD + Angular)

| ID | Severidad | Ubicación Exacta | Causa Raíz Verificada | Impacto Real Observado |
| :---: | :---: | --- | --- | --- |
| **BUG-01** | **CRÍTICA** | [orders.service.ts](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/src/app/core/services/orders.service.ts#L175-L225) y [orders.repository.ts](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/src/app/core/repositories/orders.repository.ts#L60-L108) | `addItemsToOrder`, `persistItemQuantityAdjustment` y `persistItemCancellation` ejecutan múltiples llamadas HTTP separadas desde el cliente (`INSERT/UPDATE order_items` con precio calculado en navegador + `UPDATE orders SET total`) sin transacción ni trigger en BD. | **3 órdenes reales descuadradas en producción:** `#702` (`total = $280` vs ítems activos `$140`), `#111` (`total = $270` con `0` ítems), `#62` (`total = $2,623` vs ítems activos `$3,748`). |
| **BUG-02** | **CRÍTICA** | `orders_create_v1` y `create_public_order_request_v1` | Ninguna RPC consulta `modificador_categorias` (`RADIO`, `obligatorio`, `min_selections`, `max_selections`). Además, `orders_create_v1` consulta `public.modificadores` **sin `JOIN public.producto_modificadores`**, aceptando cualquier modificador ajeno al producto. | Un request manipulado o un cliente desactualizado puede omitir selecciones obligatorias (ej. término de cocción), violar `RADIO` o agregar extras no permitidos al platillo. |
| **BUG-03** | **ALTA** | `orders_create_v1` + `trg_orders_audit_eventos` + [orders.service.ts](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/src/app/core/services/orders.service.ts#L281-L292) | 1) `orders_create_v1` inserta `orders` con `total=0, estado_pedido='pendiente'` antes de validar ítems; si falla un ítem ejecuta `DELETE`, quemando folios diarios. 2) `trigger_confirmar_orden` actualiza `orders` en cada ítem y el paso 6 vuelve a actualizar `total`, **provocando 3 filas en `eventos_pedido` y 1 fila espuria `UPDATE (0 -> total)` en `registros_auditoria` por cada orden nueva**. 3) `nota_general` se guarda en una 2da petición separada y POS no envía `numero_mesa` ni `direccion_entrega`. | Basura en tablas de auditoría recién creadas, huecos de numeración diaria, pérdida potencial de `nota_general` en red inestable y comandas POS sin mesa/dirección estructurada. |
| **BUG-04** | **ALTA** | [orders.service.ts](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/src/app/core/services/orders.service.ts#L146-L150) + `accept_order_request` | Línea 148 evalúa `dto.tipo_servicio_id === 1 ? 'ticket_llevar' : 'ticket_cocina'`, pero en `public.tipos_servicio` **`1 = 'En mesa'`** y **`2 = 'Para llevar'`** (¡están invertidos!). Además `accept_order_request` no crea registro en `tickets` y `TicketService` jamás actualiza `tickets.impreso = true`. | **`1,246 / 1,246` tickets (`100%`) figuran con `impreso = false`** y con el tipo semántico invertido entre salón y llevar. |
| **BUG-05** | **ALTA** | [products.api.ts](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/src/app/core/api/products.api.ts#L105-L115) | `hasHistoricalVariantUsage()` cuenta solo en `order_request_items` (`244` filas web) e **ignora `order_items` (`4,199` filas POS)**. | Permite eliminar variantes en `/products` que sí tienen ventas históricas en POS (dejando `variante_id = NULL` por `ON DELETE SET NULL`). |
| **BUG-06** | **ALTA** | [sales-dashboard.ts](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/src/app/pages/sales-dashboard/sales-dashboard.ts#L30-L158) y [orders.api.ts](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/src/app/core/api/orders.api.ts#L20-L22) | 1) El rango inicial `'all'` llama `getOrdersQuery()` sin fechas, que aplica `.limit(100)` — ¡mostrando KPIs de solo 100 órdenes como si fueran todas las ventas históricas! 2) Suma órdenes con `estado_pago = 'pendiente'` (`361` órdenes) como ingreso cobrado. 3) Calcula `today` con la zona horaria del dispositivo cliente en vez de `America/Mexico_City`. | Reportes financieros inexactos en `/sales` para toma de decisiones gerenciales. |
| **BUG-07** | **MEDIA** | [navbar.ts](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/src/app/shared/components/navbar/navbar.ts#L45-L48) + Deuda de datos históricos | 1) `Navbar` llama `loadRequests()` sin parámetro `'pending'`, trayendo todas las solicitudes históricas con sus joins en cada carga y evitando el uso del índice por estado. 2) Persisten `7` órdenes `cancelado + pagado`, `31` `order_requests` en `pending` desde julio, `17` órdenes sin `numero_orden`, `3` sin método/servicio (`total=0`), `1` cliente duplicado (`id=1` y `30`), `16` columnas `timestamp` sin zona horaria y `7` FKs sin `ON DELETE`. | Consumo innecesario de red/buffers, riesgo de errores al borrar catálogos y desfases horarios en cierres nocturnos (20:00–23:59 MX cruza a día siguiente en UTC). |
| **BUG-08** | **ALTA** | Índices en `public.orders`, `order_requests`, `productos`, `clientes` | `pg_stat_statements` muestra `165` llamadas a `orders` con **`300.49 ms` promedio (`41,976.5` bloques/llamada)** y `280` llamadas con **`74.22 ms` (`9,973.9` bloques)** porque no existe índice con `fecha_creacion DESC` como columna líder, ni índices parciales para activos/pendientes, ni `pg_trgm` para búsqueda de clientes/productos. | Degradación severa conforme la tabla supere `10,000+` órdenes. |

---

## 5. Decisiones de Reconciliación Arquitectónica (Con Alternativas y Tradeoffs)

### Decisión 1: Evolución del Modelo de Identidad (`perfiles` actual vs `miembros_sucursal` + `cliente`)
- **Opción A (Reemplazo destructivo según texto literal de la Propuesta):** Renombrar `'admin'` a `'administrador'`, quitar `rol` de `perfiles` y mover todo a `miembros_sucursal`.
  - *Desventaja:* Rompe las 94 políticas RLS recién desplegadas hoy, rompe `AuthService` (`UserRole`), `MANAGER_ROLES`, `auth-guard.ts` y los 110 tests de Karma.
- **Opción B (RECOMENDADA — Evolución Aditiva Unificada):**
  - Conservar `'admin'` como identificador técnico en BD/TypeScript (mostrando `"Administrador"` en la interfaz), ampliar `perfiles.rol` para incluir `'repartidor'` y `'cliente'`, y añadir `perfiles.tipo_cuenta ('personal' | 'cliente')`, `telefono` y `debe_cambiar_clave`.
  - Incorporar `public.sucursales` (con fila semilla `id = 1` para Matriz), `public.miembros_sucursal`, `public.permisos_rol` y `public.excepciones_permiso_miembro`, manteniendo un trigger de sincronía `miembros_sucursal <-> perfiles` para la sucursal principal.
  - *Ventaja:* **Cero rupturas** con lo desplegado hoy, revocación instantánea en BD, Custom Access Token Hook limpio en JWT, soporte completo de PBAC granular (para `mesero` cobrador y excepciones por empleado) y listo para multi-sucursal mañana.

### Decisión 2: Autoregistro Público de `cliente` vs Alta Exclusiva de `personal` por `admin`
- **Problema:** Si `/auth/sign-up` sigue creando cuentas `pendiente`, los comensales no pueden usar su cuenta; si crea staff activo, cualquiera entra al POS.
- **Solución:**
  1. Todo usuario registrado vía `supabase.auth.signUp()` (flujo público web + verificación **Email OTP de 6 dígitos**) recibe automáticamente en el trigger `privado.manejar_nuevo_usuario_auth()` `tipo_cuenta = 'cliente'`, `rol = 'cliente'`, `activo = true`, y al confirmar su correo OTP se vincula de forma segura a `public.clientes.usuario_id` (sin permitir jamás reclamar fichas de otro `usuario_id`).
  2. El personal del restaurante (`admin`, `gerente`, `mesero`, `cajero`, `cocinero`, `repartidor`) **SOLO** puede ser creado desde el panel `/staff` invocando la Edge Function `crear-cuenta-personal`, que valida con BD que el solicitante sea `rol = 'admin'` activo, usa `auth.admin.createUser` con `app_metadata: { origen_alta: 'panel_admin' }` e inserta en `perfiles` (`tipo_cuenta = 'personal'`), `miembros_sucursal` y `registros_auditoria`.
  3. Los guards de Angular se dividen claramente: `privateGuard` (exclusivo `isActiveStaff()` -> POS/Backoffice) y `customerGuard` (clientes autenticados -> `/mi-cuenta`, historial en vivo, direcciones y puntos). Un `cliente` autenticado que intente navegar a `/home` o `/orders` es redirigido limpiamente a `/menu` (nunca a `/auth/pending-approval`), y en BD `privado.es_staff_activo()` devuelve `false` para todo `tipo_cuenta = 'cliente'`.

### Decisión 3: Rol `mesero` con Toma de Orden + Edición + Cobro y Candado Antifraude
- En Nórdikos el `mesero` toma el pedido, ajusta la comanda mientras está abierta y cobra al comensal.
- **Cómo evitamos el fraude clásico (cancelar platillos o bajar el total después de cobrar en efectivo):**
  1. Toda edición de ítems (`agregar_items_orden_v1`, `ajustar_cantidad_item_orden_v1`, `cancelar_item_orden_v1`) se ejecuta en servidor verificando `orders.estado_pago = 'pendiente'`.
  2. Una vez que `orders.estado_pago IN ('parcial', 'pagado')` (o existe al menos un cobro en `pagos_pedido`), **el `mesero` queda bloqueado por RPC y RLS para cancelar ítems, cancelar la orden o reducir importes**; requiere intervención o **PIN de supervisor** validado en servidor (`privado.verificar_pin_supervisor`) de un `gerente` o `admin` mediante `cancelar_orden_auditada`.
  3. El cierre de `turnos_caja` del `mesero` aplica **arqueo ciego**: el mesero ingresa `efectivo_contado` y desglose de billetes/monedas **sin que la API le exponga antes `efectivo_esperado`**; la diferencia (`sobrante` / `faltante`) se calcula y sella en `turnos_caja` y `registros_auditoria` al ejecutar `cerrar_turno_caja`.

### Decisión 4: Conservar Nombres de Tablas Vivas + Nuevas Tablas 100% en Español ASCII
- Se mantienen intactos los nombres de las **22 tablas actuales** (`orders`, `order_items`, `order_requests`, `productos`, `clientes`, `tickets`, `perfiles`, `eventos_pedido`, `registros_auditoria`, etc.) para no romper el repositorio ni el modo offline IndexedDB (`OrderDatabase`).
- Todas las **tablas, columnas, vistas y RPCs nuevas** se nombran en **español `snake_case` ASCII** sin `ñ` ni tildes (`turnos_caja`, `pagos_pedido`, `estaciones_cocina`, `insumos`, `recetas`, `zonas_entrega`, etc.).

---

## 6. Secuencia Maestra de Implementación por Fases y Migraciones

```mermaid
flowchart TD
    F0["Fase 0 (Vol. 1): Saneamiento de Datos, Bugs Críticos, Seguridad Base e Índices"]
    F1["Fase 1 (Vol. 2): RBAC/PBAC Completo, Rol Cliente, Email OTP y Edge Functions Admin"]
    F2["Fase 2 (Vol. 3): Cajas Reales, Arqueo Ciego, Split Bill y Candados Antifraude"]
    F3["Fase 3 (Vol. 4): Zonas, Mesas QR, KDS por Estación y Cola de Impresión Realtime"]
    F4["Fase 4 (Vol. 5): Costos, Proveedores, Insumos, Recetas con Merma y Kardex"]
    F5["Fase 5 (Vol. 5): Zonas de Entrega, Repartidores, Direcciones, Cupones y Lealtad"]

    F0 --> F1 --> F2 --> F3 --> F4 --> F5
```

| Fase | Migraciones SQL Planificadas | Impacto en Base de Datos | Impacto en Frontend Angular / Edge |
| :---: | --- | --- | --- |
| **Fase 0** *(Inmediata)* | `F0_m1_saneamiento_datos_e_identidades.sql`<br>`F0_m2_ddl_timestamptz_fks_y_checks.sql`<br>`F0_m3_seguridad_grants_columnas_append_only_storage.sql`<br>`F0_m4_rpcs_atomicas_modificadores_y_recalculo.sql`<br>`F0_m5_extensiones_indices_y_rls_initplan.sql` | 0 datos corruptos, 0 fugas de `costo`, 0 `TRUNCATE`, auditoría inmutable real, validación servidor de modificadores, `orders` rápida (`< 5 ms`). | Fix de mutaciones POS a RPCs, fix `tickets` invertido, fix `hasHistoricalVariantUsage`, fix KPIs `/sales`, fix filtro `pending` en `Navbar`, SSR en `log-in.ts`. |
| **Fase 1** | `F1N_m1_sucursales_perfiles_miembros_y_pbac.sql`<br>`F1N_m2_clientes_auth_link_y_triggers_otp.sql`<br>`F1N_m3_helpers_privado_y_custom_access_token_hook.sql`<br>`F1N_m4_rls_granular_por_rol_y_cliente.sql` | Separación estricta `personal` vs `cliente`, permisos PBAC por rol + excepciones, Hook JWT, cliente aislado a sus filas, cocinero/repartidor acotados. | Edge Functions `crear-cuenta-personal` y `gestionar-personal`; pantallas OTP (`/auth/verify-otp`, `/auth/forgot-password`, `/auth/change-password`), `/staff` (solo `admin`) y `/mi-cuenta` (`cliente`). |
| **Fase 2** | `F2N_m1_cajas_turnos_caja_pagos_y_movimientos.sql`<br>`F2N_m2_descuentos_pin_supervisor_y_rpcs_caja.sql`<br>`F2N_m3_vistas_ventas_y_arqueos_seguros.sql` | `turnos_caja` con arqueo ciego, `pagos_pedido` (*split bill* + reembolsos), `movimientos_caja`, `descuentos_pedido`, PIN supervisor y vistas financieras. | Módulo `/cash-register` (apertura, ingresos/retiros, arqueo ciego), cobro dividido en POS/detalle, modal de PIN gerente para anulaciones y nuevo `/sales`. |
| **Fase 3** | `F3_m1_zonas_mesas_qr_y_estaciones_cocina.sql`<br>`F3_m2_kds_order_items_y_cola_tickets.sql`<br>`F3_m3_rpcs_salon_kds_impresion_y_realtime.sql` | `zonas`, `mesas` (`token_qr`), `estaciones_cocina`, tiempos KDS en `order_items`, cola `tickets` con `SKIP LOCKED` y Realtime en 6 tablas. | Mapa de mesas `/tables`, pantalla `/kds` por estación (`Parrilla`/`Barra`), auto-mesa por QR en `/menu` y enlace `TicketService` <-> `public.tickets`. |
| **Fase 4** | `F4_m1_proveedores_insumos_y_recetas.sql`<br>`F4_m2_compras_kardex_y_conteos_fisicos.sql`<br>`F4_m3_rpcs_inventario_y_vista_margenes.sql` | Costeo teórico automático con `% merma`, kardex `movimientos_inventario` *append-only*, descuento idempotente sin *deadlocks* y `v_margenes_productos`. | Captura de `costo` en `/products` y `/manageModifiers`, nuevo módulo `/inventory` (insumos, recetas, compras, mermas, conteo físico) y márgenes en `/sales`. |
| **Fase 5** | `F5_m1_zonas_entrega_rutas_y_ubicaciones.sql`<br>`F5_m2_direcciones_cupones_lealtad_y_resenas.sql`<br>`F5_m3_rpcs_delivery_cupones_y_puntos.sql` | Tarifas de envío automáticas, tracking de `repartidor`, libreta `direcciones_cliente`, motor de `cupones`, puntos de lealtad *append-only* y reseñas. | Vista de repartidor `/delivery`, módulo `/marketing` (cupones/lealtad/reseñas), selector de direcciones, tarifa de envío y cupones en `/menu` y POS. |

---

## 7. Protocolo Obligatorio de Ejecución para Cada Fase

Para que cada fase se implemente sin regresiones ni tiempo muerto en el restaurante:

1. **Respaldo previo obligatorio** antes de tocar `dbltmjhhukhjrhyvurlo` (en ventana sin servicio activo):
   - Dump completo de esquema y datos en `backups/YYYYMMDD_HHMM_pre_faseX.sql`.
2. **Ciclo Local Determinista (Docker + Supabase CLI):**
   - Crear migración en `supabase/migrations/<timestamp>_<nombre>.sql` y su script inverso exacto en `supabase/rollbacks/rollback_<nombre>.sql`.
   - Ejecutar `npx supabase db reset --yes` -> validar aplicación limpia desde cero + `seed.sql`.
   - Ejecutar `npx supabase test db` -> todos los tests pgTAP en verde.
   - Regenerar tipos TypeScript con `npm run supabase:types` (`src/app/core/models/database.types.ts`).
3. **Verificación de Seguridad y Performance (`Supabase Advisors`):**
   - Verificar con `get_issues` tras cada fase: `0` alertas críticas, `0001_unindexed_foreign_keys = 0`, `0006_multiple_permissive_policies = 0`, `0008_rls_enabled_no_policy = 0`, `0011_function_search_path_mutable = 0`.
4. **Pruebas Unitarias Frontend y Sincronización Móvil:**
   - Ejecutar `npx ng test --no-watch --browsers=ChromeHeadless` verificando `100% PASS` (respetando reglas estrictas de `AGENTS.md`: Zoneless + Signals, guardas `isPlatformBrowser`, inmutabilidad sin `delete`, snapshots de precio/nombre y `disponible: boolean` en mocks).
   - Al cerrar fase con cambios UI/POS: `npx cap sync android` para mantener alineada la app Android nativa de salón/impresión Bluetooth.

> Continuá en **[01_FASE_0_SANEAMIENTO_ERRORES_BD_RENDIMIENTO_Y_SEGURIDAD_BASE.md](./01_FASE_0_SANEAMIENTO_ERRORES_BD_RENDIMIENTO_Y_SEGURIDAD_BASE.md)** para el detalle completo de código SQL y Angular de la Fase 0.
