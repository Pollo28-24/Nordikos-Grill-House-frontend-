# 02 — Plan de Ejecución y Migración de Base de Datos (Supabase)

- **Proyecto:** `Nordikos_Grill_House` (`dbltmjhhukhjrhyvurlo`, PostgreSQL 17.6.1.063)
- **Documentos base:** [00_estado_actual.md](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/docs/db/00_estado_actual.md) y [01_brechas_vs_blueprint.md](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/docs/db/01_brechas_vs_blueprint.md)
- **Fecha:** `2026-11-24`

---

## 1. Re-evaluación de las 4 Fases del Blueprint (Sección 16) y Orden Definitivo

### 1.1 Por qué el orden original del Blueprint (Sección 16) NO es viable tal cual
La Sección 16 del blueprint propone desplegar las 61 tablas en 4 semanas:
1. *Fase 1 original:* Módulo 1 (Identidad/RBAC) + Módulo 2 (Catálogo renombrado y precio movido obligatoriamente a `variantes_producto`) + RLS completo (`10_rls_y_seguridad.sql`).
2. *Fase 2 original:* Módulo 4 (`pedidos` unificado sin `order_requests`) + Módulo 6 (Cajas y `pagos_pedido`).
3. *Fase 3 original:* Módulo 3 completo (14 tablas de inventario con lotes FEFO, subproductos y conteos).
4. *Fase 4 original:* Módulos 5, 7, 8 y 9 completos (Delivery con tracking GPS, Lealtad/Cupones, Cola de impresión de escritorio, CFDI 4.0).

**Problemas de ese orden frente a la realidad descubierta en Fase 0:**
- **Hemorragia de seguridad activa hoy:** Hay 5 tablas con políticas `ALL` para `{public}` (`clientes`, `order_requests*`, `tipos_servicio`), 2 funciones `SECURITY DEFINER` invocables por `anon`, 18 FKs sin índice (con casi 1 millón de `seq_scan` en `order_item_modificadores`), `producto_modificadores` sin PK y `public.orders` fuera de `supabase_realtime`. Esperar un rediseño multi-sucursal para cerrar estas brechas es inaceptable.
- **`10_rls_y_seguridad.sql` en Fase 1 original depende de tablas de las Fases 2, 3 y 4:** El script RLS del blueprint referencia las 61 tablas al mismo tiempo; si se ejecuta en Fase 1 sin existir las tablas de las Fases 2–4, **no compila**.
- **Renombrar `categorias`, `producto_variantes`, `producto_fotos`, `modificador_categorias`, `orders`, `order_items` y eliminar `order_requests` o `productos.precio` rompería toda la app Angular activa (`1,183` órdenes históricas).**
- **37 de las 61 tablas son sobre-ingeniería hoy** para una sola sucursal sin pantallas de inventario industrial, flota propia con GPS en vivo, cupones/lealtad ni facturación CFDI (ver Sección 6 de [01_brechas_vs_blueprint.md](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/docs/db/01_brechas_vs_blueprint.md)).

### 1.2 Nuevo Orden Definitivo Propuesto (4 Fases Pragmáticas + Backlog Diferido)

| Fase Definitiva | Objetivo Central | Cambios Estructurales | Ruptura en Frontend Angular |
| --- | --- | --- | --- |
| **Fase 1 — Blindaje Inmediato ("Quick Wins" de Seguridad, Rendimiento, Integridad y Realtime)** | Cerrar el 100% de vulnerabilidades críticas y alertas de `get_advisors`, sanear datos huérfanos y reparar bugs activos en RPCs y Realtime sin cambiar nombres de tablas. | Índices en las 18 FKs, PK en `producto_modificadores`, FKs faltantes en `order_items`/`order_item_modificadores`, eliminación de políticas `*_todo_public` y duplicadas, `SET search_path = ''`, revocación de `EXECUTE` a `anon` en RPCs POS, nuevo RPC `create_public_order_request_v1`, fix de zona horaria MX y descuentos en RPCs, `orders` en `supabase_realtime`, drop de `operation_queue`. | **Cero ruptura** (1 ajuste opcional en `OrdersRequestsService` para usar el RPC atómico público y 2 fixes de payload en `ProductsService` / `OrdersService`). |
| **Fase 2 — Cimientos Multi-Sucursal, RBAC Real (`privado.*`) y Auditoría** | Preparar la BD para multi-sucursal y reemplazar las políticas `dev_all_*` por control de acceso real por rol y sucursal (`ADR-01`, `ADR-06`, `ADR-07`). | Esquema `privado` + helpers `SECURITY DEFINER`, tablas nuevas `organizaciones`, `sucursales`, `perfiles`, `miembros_sucursal`, `eventos_pedido`, `registros_auditoria`; backfill de los 10 usuarios de `auth.users`; columna `sucursal_id NOT NULL DEFAULT 1` e índices compuestos en las 18 tablas existentes; triggers de auditoría inmutable. | **Cero ruptura** para la sucursal 1 gracias a `DEFAULT 1` y RLS por membresía automática. |
| **Fase 3 — Fortalecimiento Financiero POS, Salones/Mesas, Arqueos de Caja y Analítica** | Evolucionar el POS a control formal de caja, pagos múltiples/divididos, mesas con QR, estados KDS por ítem y reportes de margen (`ADR-04`, `ADR-05`). | Tablas nuevas `zonas`, `mesas`, `cuentas_financieras`, `cajas`, `turnos_caja`, `pagos_pedido`, `categorias_movimiento_caja`, `movimientos_caja`, `descuentos_pedido`; ampliación de `orders` y `order_items` (`subtotal`, `total_descuentos`, `precio_base`, `precio_modificadores`, `costo_unitario`, `nombre_variante`, `estado_cocina`, `fecha_operativa`); vistas `v_resumen_ventas_diarias` y `v_margenes_productos` (`security_invoker = true`). | **Aditivo / retrocompatible:** las columnas actuales de `orders` y `order_items` se mantienen sincronizadas por trigger/RPC mientras el frontend adopta arqueos de caja y pagos múltiples. |
| **Fase 4 — Rentabilidad Grill House: Costeo, Recetas y Kardex de Inventario** | Controlar el costo real y stock de cortes/insumos por receta y merma (`ADR-05`), corrigiendo el bug `BP-01` del blueprint. | Tablas nuevas `estaciones_cocina`, `proveedores`, `categorias_insumos`, `insumos`, `recetas`, `items_receta`, `compras_insumos`, `items_compra_insumo`, `movimientos_inventario`; RPC `descontar_inventario_pedido` (`SECURITY DEFINER` con validación de rol). | **Aditivo:** habilita el nuevo módulo de Inventario/Recetas y alimenta `costo_unitario` real en `v_margenes_productos`. |
| *(Fase 5+ Diferida bajo demanda)* | Solo cuando el negocio abra nuevas líneas operativas. | Lotes FEFO (`lotes_insumo`), `subproductos`, `conteos_fisicos`, `listas_compras`, Delivery de flota (`zonas_entrega`, `rutas_reparto`, `paradas_ruta_reparto`, `ubicaciones_repartidores`), Lealtad/Cupones, CFDI 4.0 (`facturas_electronicas`). | Según roadmap futuro. |

---

## 2. Lista Priorizada de "Quick Wins" de Seguridad y Rendimiento (Ejecutables en Fase 1)

Estos **10 Quick Wins** atacan directamente los hallazgos de `get_advisors` y las brechas críticas del inventario sin rediseñar el esquema:

| Prioridad | ID | Quick Win | Hallazgo que Resuelve | Impacto |
| :---: | --- | --- | --- | --- |
| **P0** | **QW-01** | **Revocar `EXECUTE` a `anon` y `PUBLIC` en `accept_order_request` y `orders_create_v1`** + validar `auth.uid() IS NOT NULL` dentro del cuerpo de ambas funciones + eliminar la sobrecarga heredada `orders_create_v1(text, jsonb)` (o revocar su ejecución pública). | Advisor `0028_anon_security_definer_function_executable` y `0029` | Impide que usuarios anónimos creen órdenes POS o acepten solicitudes web por `/rest/v1/rpc/...`. |
| **P0** | **QW-02** | **Eliminar las 5 políticas `*_todo_public` (`ALL` para `{public}`)** en `clientes`, `order_requests`, `order_request_items`, `order_request_item_modificadores` y `tipos_servicio`, y revocar `DELETE, TRUNCATE` de `anon` en todas las tablas de `public`. | Fuga crítica de PII de clientes y manipulación anónima de pedidos/catálogos | Blinda datos personales de `clientes` y el buzón de pedidos frente a Internet. |
| **P0** | **QW-03** | **Encapsular el envío de pedidos del Menú Público (`/menu`) en un RPC atómico `create_public_order_request_v1`** (con `SECURITY DEFINER`, `SET search_path = ''`, validación de precios reales desde BD y validación de disponibilidad) y restringir a `anon` en `order_requests*` únicamente a `INSERT` validado (sin `SELECT`, `UPDATE` ni `DELETE` directo sobre `clientes` ni `order_requests`). | Exposición de `clientes` en `findClientByPhone`/`updateClient` desde `anon` y pedidos web no atómicos | Un usuario anónimo ya no puede listar ni sobrescribir clientes por teléfono desde la API REST, y la solicitud + ítems + modificadores se crean en 1 sola transacción ACID. |
| **P0** | **QW-04** | **Fijar `SET search_path = ''` (y calificar tablas con `public.`) en las 8 funciones existentes.** | Advisor `0011_function_search_path_mutable` (8 warnings) | Elimina el vector de secuestro de objetos por `search_path` mutable. |
| **P1** | **QW-05** | **Habilitar lectura pública segura (`TO anon`) para modificadores del Menú Digital y consolidar políticas RLS duplicadas:** agregar `SELECT` `TO anon` en `modificador_categorias (visible = true)`, `modificadores (visible = true)` y `producto_modificadores (true)`, y separar políticas `TO anon` (`SELECT`) vs `TO authenticated` para eliminar las 20 alertas `multiple_permissive_policies`. | Advisor `0006_multiple_permissive_policies` (20 warnings) + bug de modificadores vacíos para `anon` en `/menu` | El Menú Público carga modificadores para comensales anónimos y desaparecen los 20 warnings de rendimiento RLS. |
| **P1** | **QW-06** | **Crear los 18 índices de cobertura sobre Foreign Keys** reportados por `get_advisors`. | Advisor `0001_unindexed_foreign_keys` (18 findings) + `959k` `seq_scan` en `order_item_modificadores` y `294k` en `order_items` | Reduce drásticamente CPU y lecturas secuenciales en cada carga de pedidos y solicitudes. |
| **P1** | **QW-07** | **Agregar Primary Key compuesta `(producto_id, modificador_id)` a `public.producto_modificadores`** (reemplazando el índice único redundante `ux_producto_modificador`) y eliminar el índice único redundante `productos_nombre_categoria_unique` en `productos`. | Advisor `0004_no_primary_key` | Toda tabla de `public` queda con PK formal. |
| **P1** | **QW-08** | **Sanear los 43 `order_items.producto_id` huérfanos (`SET producto_id = NULL`) y declarar las 3 FKs faltantes** (`order_items.producto_id -> productos(id) ON DELETE SET NULL`, `order_items.variante_id -> producto_variantes(id) ON DELETE SET NULL`, `order_item_modificadores.modificador_id -> modificadores(id) ON DELETE SET NULL`) con sus índices. | Integridad referencial rota (`43` huérfanos históricos) | Impide nuevos huérfanos sin perder el snapshot histórico de ventas. |
| **P1** | **QW-09** | **Corregir bugs de negocio en `accept_order_request`, `orders_create_v1` y `generate_request_code`:** 1) En `accept_order_request` delegar `numero_orden` a `get_next_order_number()` (zona horaria `America/Mexico_City`) en vez de `MAX()+1` en UTC; 2) En `orders_create_v1` descontar `COALESCE(descuento, 0)` de producto/variante y leer el precio y disponibilidad real de `public.modificadores`; 3) En `generate_request_code` usar `America/Mexico_City` y `pg_advisory_xact_lock`. | Bugs financieros y de numeración diaria detectados en Fase 0 (`BP-08`) | Coherencia 100% entre precios del carrito Angular y precios persistidos por el RPC. |
| **P2** | **QW-10** | **Agregar `public.orders` a la publicación `supabase_realtime`, eliminar la tabla huérfana `public.operation_queue` (0 filas)**, configurar límites en el bucket `imagenes` (`file_size_limit = 5242880`, `allowed_mime_types = ARRAY['image/jpeg','image/png','image/webp']`) con política `UPDATE` en `storage.objects`, y activar *Leaked Password Protection* en el Dashboard de Auth. | Advisors `0008_rls_enabled_no_policy`, `auth_leaked_password_protection` y Realtime roto en `/orders/by-service` | Tablero de órdenes POS recibe actualizaciones en tiempo real y desaparecen los lints de tablas sin política. |

---

## 3. Detalle del Plan de Ejecución por Fase

### Fase 1 — Blindaje Inmediato (Seguridad, Rendimiento, Integridad y Realtime)

#### 3.1.1 Migraciones SQL propuestas (en orden de dependencia)
1. **`20261124120000_baseline_schema_sync.sql`** *(Sincronización de línea base)*
   - Captura mediante `supabase db pull` el esquema base actual y registra las migraciones previas en `supabase_migrations.schema_migrations` para eliminar el drift antes de aplicar cambios nuevos.
2. **`20261124121000_f1_cleanup_and_integrity_fixes.sql`**
   - `DROP TABLE IF EXISTS public.operation_queue;` (0 filas, sin uso en el repo).
   - Limpieza de huérfanos: `UPDATE public.order_items oi SET producto_id = NULL WHERE producto_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.productos p WHERE p.id = oi.producto_id);` (43 filas afectadas, preservando `nombre_producto` y `precio_unitario`).
   - Normalización de las 29 órdenes con `motivo_cancelacion` inconsistente: mueve el texto a `nota_general` (si no estaba) y limpia `motivo_cancelacion = NULL WHERE estado_pedido <> 'cancelado'`.
   - PK en `producto_modificadores`: `ALTER TABLE public.producto_modificadores ALTER COLUMN producto_id SET NOT NULL, ALTER COLUMN modificador_id SET NOT NULL; ALTER TABLE public.producto_modificadores ADD CONSTRAINT producto_modificadores_pkey PRIMARY KEY USING INDEX ux_producto_modificador;`.
   - Adición de las 3 FKs faltantes con `ON DELETE SET NULL` en `order_items(producto_id, variante_id)` y `order_item_modificadores(modificador_id)`.
   - Creación de los **18 índices de FKs** reportados por `0001_unindexed_foreign_keys` + índices de las 3 nuevas FKs (`order_items_producto_id_idx`, `order_items_variante_id_idx`, `order_item_modificadores_modificador_id_idx`).
   - Eliminación del índice duplicado `productos_nombre_categoria_unique` (cubierto por `ux_productos_nombre_categoria`).
3. **`20261124122000_f1_hardening_functions_and_rpcs.sql`**
   - Agrega `SET search_path = ''` y calificación explícita `public.` a las funciones existentes (`set_updated_at`, `get_next_order_number`, `set_numero_orden_diario`, `confirmar_orden_al_agregar_item`, `generate_request_code`, `orders_create_v1`, `accept_order_request`).
   - En `generate_request_code()`: usa `(CURRENT_TIMESTAMP AT TIME ZONE 'America/Mexico_City')::date` + `pg_advisory_xact_lock(hashtext('order_requests_code:' || v_date_str))` + `MAX()` para evitar colisiones concurrentes.
   - En `accept_order_request(...)`: verifica `IF (SELECT auth.uid()) IS NULL THEN RAISE EXCEPTION 'No autenticado'; END IF;`, delega la asignación de `numero_orden` al trigger `trigger_set_numero_orden` (`RETURNING id, numero_orden INTO v_order_id, v_numero_orden`) eliminando el cálculo duplicado en UTC.
   - En `orders_create_v1(...)`: verifica `(SELECT auth.uid()) IS NOT NULL`, elimina la dependencia de la sobrecarga de 2 parámetros (o la vuelve privada), calcula `v_precio := GREATEST(0, p.precio - COALESCE(p.descuento, 0))` (y equivalente en `producto_variantes`), y resuelve cada modificador contra `public.modificadores` validando `disponible = true`.
   - Crea `public.create_public_order_request_v1(p_client_info jsonb, p_tipo_servicio_id bigint, p_numero_mesa text, p_direccion_entrega text, p_referencias text, p_nota_general text, p_metodo_pago_id bigint, p_location jsonb, p_items jsonb) RETURNS jsonb` (`SECURITY DEFINER`, `SET search_path = ''`): busca/actualiza o inserta en `public.clientes` internamente sin exponer `clientes` a lectura anónima, valida precios reales de productos/variantes/modificadores activos y crea atómicamente `order_requests`, `order_request_items` y `order_request_item_modificadores`, retornando `{ status: 'success', request_id, request_code, total }`.
   - Revoca permisos peligrosos:
     - `REVOKE ALL ON FUNCTION public.accept_order_request(bigint, bigint, bigint) FROM PUBLIC, anon;`
     - `REVOKE ALL ON FUNCTION public.orders_create_v1(bigint, bigint, bigint, bigint, numeric, jsonb, text) FROM PUBLIC, anon;`
     - `REVOKE ALL ON FUNCTION public.orders_create_v1(text, jsonb) FROM PUBLIC, anon, authenticated;`
     - `GRANT EXECUTE ON FUNCTION public.accept_order_request(bigint, bigint, bigint) TO authenticated, service_role;`
     - `GRANT EXECUTE ON FUNCTION public.orders_create_v1(bigint, bigint, bigint, bigint, numeric, jsonb, text) TO authenticated, service_role;`
     - `GRANT EXECUTE ON FUNCTION public.create_public_order_request_v1(jsonb, bigint, text, text, text, text, bigint, jsonb, jsonb) TO anon, authenticated, service_role;`
4. **`20261124123000_f1_rls_and_realtime_fixes.sql`**
   - Revoca privilegios destructivos de `anon`: `REVOKE DELETE, TRUNCATE, TRIGGER, REFERENCES ON ALL TABLES IN SCHEMA public FROM anon;`.
   - Elimina las 5 políticas `*_todo_public` (`clientes_todo_public`, `order_requests_todo_public`, `order_request_items_todo_public`, `order_request_item_modificadores_todo_public`, `tipos_servicio_todo_public`) y las políticas redundantes que causaban los 20 hallazgos de `multiple_permissive_policies`.
   - Define políticas limpias sin solapamiento de roles:
     - Catálogo público (`TO anon` `FOR SELECT`): `categorias (visible = true)`, `productos (visible = true)`, `producto_variantes (true)`, `producto_fotos (true)`, `modificador_categorias (visible = true)`, `modificadores (visible = true)`, `producto_modificadores (true)`, `tipos_servicio (true)`, `metodos_pago (true)`.
     - Buzón público (`TO anon` `FOR INSERT`): durante la transición del frontend (hasta desplegar el uso de `create_public_order_request_v1`), política `INSERT` restringida o transición directa al RPC `create_public_order_request_v1` (cero `SELECT/UPDATE/DELETE` para `anon` en `clientes` y `order_requests*`).
     - Operación autenticada (`TO authenticated`): una única política por acción (`SELECT, INSERT, UPDATE, DELETE`) en las tablas operativas + política `SELECT, INSERT, UPDATE` `TO authenticated` en `order_daily_counter` (resolviendo `0008_rls_enabled_no_policy`).
   - Storage (`bucket = 'imagenes'`): actualiza `file_size_limit = 5242880` (5 MB) y `allowed_mime_types = ARRAY['image/jpeg','image/png','image/webp']`, y agrega política `imagenes_update_authenticated` en `storage.objects`.
   - Realtime: `ALTER PUBLICATION supabase_realtime ADD TABLE public.orders;`.

#### 3.1.2 Plan de pruebas y verificación (Fase 1)
- Script SQL de verificación post-migración (`tests/db/f1_verification.sql`):
  1. Verificar que `get_advisors(security)` y `get_advisors(performance)` reporten **0** en `anon_security_definer_function_executable`, `function_search_path_mutable`, `rls_enabled_no_policy`, `multiple_permissive_policies`, `unindexed_foreign_keys` y `no_primary_key`.
  2. Simular rol `anon` (`SET LOCAL ROLE anon;`):
     - `SELECT count(*) FROM public.productos;` -> `> 0` (solo visibles).
     - `SELECT count(*) FROM public.modificadores;` -> `> 0` (solo visibles).
     - `SELECT count(*) FROM public.clientes;` -> `0` filas (PII protegida).
     - `SELECT count(*) FROM public.orders;` -> `0` filas.
     - `SELECT public.accept_order_request(1, 1, null);` -> debe fallar con `permission denied for function accept_order_request`.
  3. Simular rol `authenticated` con `request.jwt.claim.sub`: verificar que `orders_create_v1` y `accept_order_request` funcionen y asignen `numero_orden` consecutivo en zona `America/Mexico_City`.

#### 3.1.3 Criterios de aceptación y Plan de Rollback (Fase 1)
- **Aceptación:** 0 errores en `get_advisors` (salvo configuraciones de dashboard que requieran clic manual), Menú Público `/menu` muestra productos con sus modificadores y envía pedidos con éxito, POS `/orders/new` y `/orders/requests` crean y aceptan órdenes con Realtime activo en `/orders/by-service`.
- **Rollback:** Script inverso transaccional que restaura las políticas anteriores, elimina las 3 FKs nuevas y recrea `operation_queue` vacía si fuera necesario (los índices y `SET search_path` son 100% seguros de conservar).

---

### Fase 2 — Cimientos Multi-Sucursal, RBAC Real (`privado.*`) y Auditoría

#### 3.2.1 Migraciones SQL propuestas
1. **`20261201120000_f2_private_schema_and_tenancy_rbac.sql`**
   - Crea el esquema `privado` (`REVOKE ALL ON SCHEMA privado FROM PUBLIC; GRANT USAGE ON SCHEMA privado TO authenticated, service_role;`).
   - Crea `public.organizaciones`, `public.sucursales`, `public.perfiles` y `public.miembros_sucursal` según el Módulo 1 del blueprint.
   - Crea el trigger `al_crear_usuario_auth` (`AFTER INSERT OR UPDATE OF email, phone ON auth.users`) ejecutando `privado.manejar_nuevo_usuario_auth()` (corregido para leer `raw_user_meta_data->>'name'` y `'full_name'`, fix `BP-12`).
   - **Semilla y Backfill automático:**
     - Inserta Organización `1` (`'Nórdicos Grill House'`, `slug: 'nordikos-grill-house'`) y Sucursal `1` (`'Nórdicos Matriz'`, `slug: 'matriz'`, `token: 'nordikos-matriz'`, `zona_horaria: 'America/Mexico_City'`).
     - Inserta en `public.perfiles` y en `public.miembros_sucursal` (con `rol = 'admin'`, `sucursal_id = 1`, `activo = true`) a los **10 usuarios actuales de `auth.users`** para garantizar cero bloqueo al activar RBAC.
   - Crea las funciones `SECURITY DEFINER` con `SET search_path = ''` en `privado`: `privado.sucursales_del_usuario()`, `privado.organizaciones_del_usuario()`, `privado.tiene_rol_en_sucursal(bigint, text[])`.
2. **`20261201121500_f2_add_sucursal_id_to_existing_tables.sql`**
   - Agrega `sucursal_id bigint NOT NULL DEFAULT 1 REFERENCES public.sucursales(id) ON DELETE RESTRICT` a: `categorias`, `productos`, `producto_variantes`, `producto_fotos`, `modificador_categorias`, `modificadores`, `metodos_pago`, `tipos_servicio`, `turnos`, `orders`, `order_items`, `order_requests`, `tickets`, y ` (sucursal_id, fecha)` como PK de `order_daily_counter`.
   - Agrega `organizacion_id bigint NOT NULL DEFAULT 1 REFERENCES public.organizaciones(id)` y `sucursal_principal_id bigint DEFAULT 1 REFERENCES public.sucursales(id)` a `clientes`.
   - Reemplaza constraints `UNIQUE` globales por constraints multi-sucursal: `(sucursal_id, nombre)` en `categorias`, `(sucursal_id, lower(nombre))` en `modificador_categorias`, `(sucursal_id, lower(nombre), categoria_id)` en `modificadores` y `productos`.
   - Convierte columnas `timestamp without time zone` (`created_at`, `updated_at`) a `timestamptz` en las tablas de catálogo y tickets.
3. **`20261201123000_f2_audit_ledgers_and_rbac_policies.sql`**
   - Crea las tablas append-only `public.eventos_pedido` y `public.registros_auditoria` con índices completos (incluyendo índice en `actor_usuario_id`, fix `BP-09`).
   - Crea triggers `SECURITY DEFINER` en `orders` para registrar automáticamente en `eventos_pedido` todo cambio de `estado_pedido`, `estado_pago` o cancelación, y en `registros_auditoria` cambios de precios o anulaciones (sin abrir `INSERT` directo desde PostgREST, fix `BP-02`).
   - Reemplaza las políticas `dev_all_*` por políticas RBAC reales por tabla usando `privado.sucursales_del_usuario()` y `privado.tiene_rol_en_sucursal(...)` (Catálogo editable por `admin`/`gerente`; Pedidos/Solicitudes operables por `admin`/`gerente`/`cajero`/`mesero`/`cocinero`; `DELETE` permitido a gerencia en `producto_fotos` y `producto_modificadores`, fix `BP-10`).

#### 3.2.2 Estrategia de datos, pruebas, aceptación y rollback (Fase 2)
- **Datos existentes:** Al definir `DEFAULT 1` en `sucursal_id` y `organizacion_id`, el 100% de las filas actuales queda asignado a la Sucursal Matriz `1`, y las consultas del frontend Angular que aún no envían `sucursal_id` en sus `INSERT` continúan funcionando sin cambios.
- **Pruebas:** Script SQL probando aislamiento entre Sucursal 1 y una Sucursal 2 de prueba (un cajero de Sucursal 2 no ve ni puede editar pedidos/productos de Sucursal 1; un mesero no puede cambiar precios de `productos`; un cliente no puede hacer `INSERT` directo en `registros_auditoria`).
- **Rollback:** Restaurar políticas `authenticated` simples de Fase 1, eliminar triggers de auditoría, quitar `sucursal_id` y dropear las 6 tablas nuevas + esquema `privado`.

---

### Fase 3 — Fortalecimiento Financiero POS, Mesas/Salones, Arqueos de Caja y Analítica

#### 3.3.1 Migraciones SQL propuestas
1. **`20261208120000_f3_zonas_mesas_and_order_financial_breakdown.sql`**
   - Crea `public.zonas` y `public.mesas` (con `token_qr` único e índices).
   - Extiende `public.orders` (manteniendo todas las columnas actuales): agrega `fecha_operativa date NOT NULL DEFAULT ((now() AT TIME ZONE 'America/Mexico_City')::date)`, `codigo_publico text UNIQUE DEFAULT upper(encode(extensions.gen_random_bytes(5), 'hex'))`, `origen text NOT NULL DEFAULT 'pos'`, `mesa_id bigint REFERENCES public.mesas(id) ON DELETE SET NULL`, `turno_caja_id bigint`, `responsable_usuario_id uuid REFERENCES public.perfiles(usuario_id) ON DELETE SET NULL`, `subtotal numeric(12,2) NOT NULL DEFAULT 0`, `total_descuentos numeric(12,2) NOT NULL DEFAULT 0`, `total_impuestos numeric(12,2) NOT NULL DEFAULT 0`, `costo_empaque numeric(12,2) NOT NULL DEFAULT 0`, `costo_envio numeric(12,2) NOT NULL DEFAULT 0`, `total_pagado numeric(12,2) NOT NULL DEFAULT 0`, `tasa_impuesto_pct numeric(5,2) NOT NULL DEFAULT 16.00`, `precios_incluyen_impuesto boolean NOT NULL DEFAULT true`.
   - Backfill de `orders`: `fecha_operativa = (fecha_creacion AT TIME ZONE 'America/Mexico_City')::date`, `origen = CASE WHEN client_request_id LIKE 'REQ-%' THEN 'menu_digital' ELSE 'pos' END`, `subtotal = GREATEST(0, total - COALESCE(propina, 0))`, `total_pagado = CASE WHEN estado_pago = 'pagado' THEN total ELSE 0 END`.
   - Extiende `public.order_items`: agrega `nombre_variante text NOT NULL DEFAULT 'Estandar'`, `precio_base numeric(12,2)`, `total_unitario_modificadores numeric(12,2) NOT NULL DEFAULT 0`, `costo_unitario numeric(12,2) NOT NULL DEFAULT 0`, `descuento_linea numeric(12,2) NOT NULL DEFAULT 0`, `es_cortesia boolean NOT NULL DEFAULT false`, `numero_tiempo smallint NOT NULL DEFAULT 1`, `numero_comensal smallint`, `estado_cocina text NOT NULL DEFAULT 'pendiente' CHECK (estado_cocina IN ('pendiente','preparando','listo','servido','cancelado'))`, y `nombre_grupo_modificador text`, `costo_unitario numeric(12,2) NOT NULL DEFAULT 0` en `order_item_modificadores`.
   - Backfill de `order_items`: calcula `total_unitario_modificadores` sumando `order_item_modificadores`, `precio_base = GREATEST(0, precio_unitario - total_unitario_modificadores)` y `estado_cocina = CASE WHEN estado = 'cancelado' THEN 'cancelado' ELSE 'servido' END`.
2. **`20261208122000_f3_cajas_turnos_pagos_descuentos.sql`**
   - Crea `public.cuentas_financieras`, `public.cajas`, `public.turnos_caja` (con índice parcial `uq_turnos_caja_uno_abierto_por_caja` **más** índice de cobertura `idx_turnos_caja_caja_id`, fix `BP-09`), `public.pagos_pedido`, `public.categorias_movimiento_caja`, `public.movimientos_caja` y `public.descuentos_pedido`.
   - Agrega FK `orders.turno_caja_id -> turnos_caja(id) ON DELETE SET NULL` con su índice.
   - Backfill de `pagos_pedido`: genera 1 registro en `pagos_pedido` para cada una de las `849` órdenes históricas con `estado_pago = 'pagado'` y `metodo_pago_id IS NOT NULL`, garantizando consistencia contable hacia atrás.
   - Implementa `public.recalcular_totales_pedido(p_order_id bigint)` corrigiendo los bugs **`BP-04`** (si `precios_incluyen_impuesto = true`, no suma `total_impuestos` encima de `v_subtotal`) y **`BP-05`** (sincronización consistente de `propina` y `total_pagado`), y actualiza `orders_create_v1` y `accept_order_request` para poblar los nuevos snapshots (`precio_base`, `total_unitario_modificadores`, `costo_unitario`, `nombre_variante`).
3. **`20261208124000_f3_analytical_views_security_invoker.sql`**
   - Crea las vistas `public.v_resumen_ventas_diarias` y `public.v_margenes_productos` con **`WITH (security_invoker = true)`** sobre `public.orders` y `public.order_items`.
   - Publica `public.order_items` y `public.turnos_caja` en `supabase_realtime`.

#### 3.3.2 Pruebas, aceptación y rollback (Fase 3)
- **Pruebas:** Verificar que la suma de `v_resumen_ventas_diarias.venta_neta_total` coincida al centavo con `SELECT SUM(total) FROM public.orders WHERE estado_pedido <> 'cancelado'`, que no se cobre doble IVA cuando `precios_incluyen_impuesto = true`, y que `uq_turnos_caja_uno_abierto_por_caja` rechace abrir dos turnos simultáneos en la misma caja.
- **Rollback:** Dropear vistas analíticas, quitar `orders.turno_caja_id`, dropear las 9 tablas nuevas de Fase 3 y eliminar las columnas adicionales de `orders`/`order_items`.

---

### Fase 4 — Rentabilidad Grill House: Costeo, Recetas y Kardex de Inventario

#### 3.4.1 Migraciones SQL propuestas
1. **`20261215120000_f4_estaciones_proveedores_insumos_recetas.sql`**
   - Crea `public.estaciones_cocina`, `public.proveedores`, `public.categorias_insumos`, `public.insumos`, `public.recetas`, `public.items_receta`, `public.compras_insumos`, `public.items_compra_insumo` y `public.movimientos_inventario` (con políticas RLS solo `SELECT` en el kardex e índices en todas las FKs incluyendo `creado_por`).
   - Agrega `estacion_cocina_id` y `control_stock_activo` a `public.productos`, e `insumo_id`, `cantidad_insumo` a `public.modificadores`.
2. **`20261215122000_f4_inventory_deduction_and_recipe_costing.sql`**
   - Crea `public.descontar_inventario_pedido(p_order_id bigint)` como **`SECURITY DEFINER`** con `SET search_path = ''` y verificación explícita `privado.tiene_rol_en_sucursal(...)` (corrigiendo el bug crítico **`BP-01`** del blueprint), bloqueando filas de `insumos` en orden `id ASC` (`FOR UPDATE`) para evitar deadlocks.
   - Crea función/trigger de actualización automática del costo de receta (`recetas.costo_calculado` -> `productos.costo` / `producto_variantes.costo`) al registrar compras en `items_compra_insumo`.

#### 3.4.2 Pruebas, aceptación y rollback (Fase 4)
- **Pruebas:** Confirmar un pedido de un corte con receta y modificador con insumo ejecutando la operación con rol `cajero`; verificar que `insumos.stock_actual` disminuya, se registre la fila inmutable en `movimientos_inventario`, que una segunda llamada al mismo `p_order_id` sea idempotente (0 movimientos duplicados), y que la cancelación del pedido revierta el stock con `entrada_cancelacion_pedido`.
- **Rollback:** Dropear `descontar_inventario_pedido`, quitar columnas `estacion_cocina_id`/`insumo_id` y dropear las 9 tablas nuevas de inventario.

---

## 4. Estrategia de Entorno Seguro (Local con Docker / Branching)

### 4.1 Diagnóstico del entorno actual en tu máquina
Durante la Fase 0 verifiqué las herramientas instaladas en tu estación de trabajo:
- **Docker:** **Instalado y disponible** (`Docker version 29.2.1, build a5c7197`).
- **Supabase CLI:** **No instalado** (ni globalmente ni en `devDependencies` de [package.json](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/package.json)).
- **Configuración local Supabase:** No existe `supabase/config.toml` (solo la carpeta `supabase/migrations/` con 4 archivos).
- **Supabase Cloud Branching:** `list_branches` devolvió `[]` (no hay ramas de desarrollo activas en Supabase).

### 4.2 Flujo recomendado para probar TODO antes de tocar Producción

Dado que **ya tenés Docker 29.2.1 instalado**, la estrategia más segura, rápida y sin costo adicional es usar **Supabase Local Development (`supabase start`)** combinado opcionalmente con una rama efímera de Supabase Cloud si tu organización tiene plan Pro:

1. **Instalar Supabase CLI como dependencia de desarrollo del repositorio:**
   ```powershell
   npm install --save-dev supabase
   ```
2. **Inicializar configuración local y vincular el proyecto:**
   ```powershell
   npx supabase init
   npx supabase login
   npx supabase link --project-ref dbltmjhhukhjrhyvurlo
   ```
3. **Sincronizar el esquema productivo actual y reparar el historial de migraciones (eliminar el drift):**
   - Marcar o consolidar el estado actual con:
     ```powershell
     npx supabase db pull baseline_schema
     ```
   - Esto descarga el esquema real de `dbltmjhhukhjrhyvurlo` a `supabase/migrations/<timestamp>_baseline_schema.sql` y registra la versión en `supabase_migrations.schema_migrations`.
4. **Levantar el clon local en Docker y probar cada fase:**
   ```powershell
   npx supabase start
   npx supabase db reset
   ```
   - `supabase db reset` levanta un PostgreSQL 17 limpio en Docker, aplica todas las migraciones desde cero y permite apuntar `src/environments/environment.development.ts` a `http://127.0.0.1:54321` para probar el frontend Angular (`ng serve`) y correr los scripts de verificación SQL sin tocar un solo byte de producción.
5. **Promoción controlada a Producción:**
   - Solo cuando `npx supabase db reset`, las pruebas SQL y las pruebas de Karma (`npx ng test --no-watch --browsers=ChromeHeadless`) pasen al 100% en local:
     ```powershell
     npx supabase db push --dry-run
     npx supabase db push
     ```

### 4.3 ¿Qué necesito que hagas vos para habilitarlo?
1. Confirmar si autorizás instalar `supabase` como `devDependency` (`npm install -D supabase`) o si preferís usar una rama de Supabase Cloud (`create_branch` vía MCP, lo cual requiere cuenta con plan Pro y confirmación de costo en Supabase).
2. En el Dashboard de Supabase (`Authentication -> Emails / Security -> Password Security`), activar la casilla **"Prevent use of leaked passwords (HaveIBeenPwned)"** para resolver el warning `auth_leaked_password_protection` (ese ajuste es de configuración de GoTrue en el Dashboard, no de SQL).

---

## 5. Impacto en el Código de la App Angular por Fase

| Fase | Generación de Tipos TypeScript | Archivos de `src/app/` a Ajustar | Nivel de Esfuerzo |
| --- | --- | --- | --- |
| **Fase 1 (Blindaje y Quick Wins)** | Configurar script `"supabase:types": "supabase gen types typescript --local > src/app/core/models/database.types.ts"` en [package.json](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/package.json). | 1. [orders-requests.api.ts](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/src/app/core/api/orders-requests.api.ts) y [orders-requests.service.ts](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/src/app/core/services/orders-requests.service.ts): reemplazar las 4 llamadas REST anónimas (`findClientByPhone`, `createClient`/`updateClient`, `createOrderRequest`, `insertRequestItems`, `insertRequestItemModifiers`) por 1 sola llamada a `this.supabase.rpc('create_public_order_request_v1', ...)`.\n2. [products.service.ts](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/src/app/core/services/products.service.ts#L344-L346): eliminar la asignación a la columna inexistente `(productToUpdate as any).imagen_url = newImagenUrl`.\n3. [orders.service.ts](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/src/app/core/services/orders.service.ts#L185): incluir `modificador_id: m.modificador_id ?? null` en `addItemsToOrder()`. | **Bajo** (3 archivos puntuales; cero cambios de componentes UI). |
| **Fase 2 (Multi-Sucursal y RBAC)** | Regenerar `database.types.ts` (incluye `organizaciones`, `sucursales`, `perfiles`, `miembros_sucursal`, `sucursal_id`). | 1. [auth.services.ts](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/src/app/auth/data-access/auth.services.ts): exponer signal con el perfil y `rol` del usuario autenticado desde `miembros_sucursal`.\n2. [auth-guard.ts](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/src/app/shared/guards/auth-guard.ts): opcionalmente restringir rutas administrativas (`/products`, `/categories`, `/manageModifiers`, `/sales`) a roles `admin` y `gerente`. *(Las queries existentes siguen funcionando sin cambio gracias a `sucursal_id DEFAULT 1`).* | **Bajo–Medio** (solo lectura de rol en sesión; APIs existentes compatibles). |
| **Fase 3 (Finanzas POS, Mesas y Caja)** | Regenerar `database.types.ts` (incluye `zonas`, `mesas`, `cajas`, `turnos_caja`, `pagos_pedido`, `v_resumen_ventas_diarias`, `v_margenes_productos`). | 1. [sales-dashboard.ts](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/src/app/pages/sales-dashboard/sales-dashboard.ts): consultar `v_resumen_ventas_diarias` y `v_margenes_productos` en vez de descargar todas las órdenes crudas al navegador.\n2. [orders.repository.ts](file:///c:/Uni_Ar/Proyecto_Nordikos/Nordikos_Grill_House/src/app/core/repositories/orders.repository.ts): al registrar un pago en `persistPaymentRegistration()`, insertar en `pagos_pedido` (o invocar RPC de cobro) además de actualizar `orders`.\n3. Nuevos componentes UI para apertura/arqueo de `turnos_caja` y selector de `mesas`. | **Medio** (optimiza `/sales` y habilita UI de arqueo de caja). |
| **Fase 4 (Inventario, Recetas y Costeo)** | Regenerar `database.types.ts` (incluye `insumos`, `recetas`, `items_receta`, `compras_insumos`, `movimientos_inventario`). | Nuevas páginas privadas para gestión de Insumos, Recetas por producto/variante y Compras; integración de `descontar_inventario_pedido` al confirmar/entregar comanda. | **Alto** (nuevo módulo funcional de Backoffice). |
