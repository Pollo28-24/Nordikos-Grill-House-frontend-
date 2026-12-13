# Bitácora de Despliegue — Fase 4 (Inventario, Recetas con Merma, Compras CPP, Kardex y Costeo Real)

> **Modo arquitectónico:** Mono-sucursal (`sucursal_id bigint NOT NULL DEFAULT 1 CHECK (sucursal_id >= 1)` sin FK a `public.sucursales`; autorización por `privado.tiene_rol(...)`), preservando diferida `Etapa 2A`.

---

## 1. Entregable B1 (`F4-BD`) — Migraciones, Rollbacks y pgTAP

- **Rama / PR:** `feat/f4-bd-inventario-recetas-costeo` → PR `#29` (`05fd209` en `main`).
- **Migraciones creadas:**
  1. `supabase/migrations/20261214090000_f4_m1_proveedores_insumos_y_recetas.sql`
     - Tablas: `proveedores`, `categorias_insumos` (seed de 7 categorías), `insumos`, `subproductos`, `recetas` (destinos excluyentes `producto_id | variante_id | modificador_id | subproducto_id`), `items_receta`.
     - Evolución aditiva: `productos.controla_inventario`, `order_items.costo_unitario`, `order_item_modificadores.costo_unitario` (manteniendo blindaje de `productos.costo` / `productos.sku`).
  2. `supabase/migrations/20261214093000_f4_m2_compras_kardex_y_conteos_fisicos.sql`
     - Tablas: `compras_insumos`, `items_compra_insumo`, `movimientos_inventario` (candado *append-only* `privado.bloquear_mutacion_append_only()` + índice de idempotencia parcial `uq_mov_inv_idempotency_key`), `conteos_fisicos`, `items_conteo_fisico`.
  3. `supabase/migrations/20261214100000_f4_m3_rpcs_inventario_y_vista_margenes.sql`
     - Motor de Costeo CPP y recálculo en cascada (`subproductos` -> `recetas` -> `productos.costo` / `producto_variantes.costo` / `modificadores.costo`).
     - Descuento e idempotencia anti-deadlock (`ORDER BY insumo_id ASC FOR UPDATE`) enganchado a `privado.encolar_tickets_ronda_v1` + triggers de ajuste/cancelación de órdenes.
     - Snapshots automáticos de `costo_unitario` en `order_items` / `order_item_modificadores`.
     - RPCs públicas: `confirmar_compra_insumos_v1`, `descontar_inventario_orden_v1`, `reversar_inventario_cancelacion_v1`, `obtener_insumos_merma_v1`, `registrar_merma_cocina_v1`, `cerrar_conteo_fisico_v1`, `guardar_receta_v1`, `obtener_margenes_productos_v1` y vista `public.v_margenes_productos` (`security_invoker = true`).
- **Rollbacks idempotentes (`psql -v ON_ERROR_STOP=1`):**
  - `supabase/rollbacks/rollback_f4_m1_proveedores_insumos_y_recetas.sql`
  - `supabase/rollbacks/rollback_f4_m2_compras_kardex_y_conteos_fisicos.sql`
  - `supabase/rollbacks/rollback_f4_m3_rpcs_inventario_y_vista_margenes.sql`
- **Verificación local:**
  - `npx supabase db reset --yes`: OK
  - Rollbacks `F4-M3 -> F4-M2 -> F4-M1` ejecutados **2 veces consecutivas** con `psql -v ON_ERROR_STOP=1`: OK
  - `npx supabase test db`: **16/16 suites, 588/588 tests PASS** (`554` base + `34` nuevos en `f4_inventario_y_recetas.test.sql`).
  - Advisors `0001 = 0`, `0006 = 0`, `0008 = 0`, `0011 = 0` e InitPlan verificados.
  - `src/app/core/models/database.types.ts` regenerado (UTF-8 sin BOM).

---

## 2. Entregable B2 (`F4-UI`) — Catálogo, `/inventory` y `/sales`

- **Rama:** `feat/f4-ui-inventario-costeo`.
- **Alcance Angular implementado:**
  1. Indicadores en vivo de **Utilidad y % Margen Bruto** (`computeMarginMetrics`) en `/products` (`ProductFormModal` simple + variantes) y `/manageModifiers/items`, más selección explícita sin `costo_unitario` en `OrdersApi.getOrderById`.
  2. Nuevo módulo `/inventory` (`InventoryApi`, `InventoryService` con snapshot de lectura offline vía `PosOfflineCacheService` y degradación no bloqueante `schemaPending` previa al push remoto):
     - Vista completa para `admin`/`gerente`: **Insumos y Alertas**, **Proveedores**, **Recetas / Merma** (escandallos con subproductos y `% merma`), **Compras CPP**, **Mermas Operativas**, **Conteo Físico** y **Kardex**.
     - Vista acotada para `cocinero` / POS: únicamente **Registro de Merma Operativa** mediante `obtener_insumos_merma_v1` y `registrar_merma_cocina_v1` (cero exposición de costos).
  3. En `/sales` (`SalesDashboard`): sección **Rentabilidad Real y Márgenes (Fase 4)** con KPIs de Ingreso Neto, Costo de Ventas, Utilidad Bruta, Margen `%` y ranking de platillos.
  4. Navegación actualizada en `Navbar` (`Gestión -> Inventario`) y acceso rápido `Merma` desde `/kds`.

---

## 3. Protocolo Pendiente de Promoción Remota (`dbltmjhhukhjrhyvurlo`)

> **Estado remoto actual:** pendiente de ventana sin servicio activo o confirmación explícita para ejecutar `db push --remote`.

Antes de promover `F4-M1..M3` a producción:
1. Confirmar horario sin servicio activo en restaurante.
2. Tomar respaldo fresco (`schema` + `data`) en `backups/` mediante `pg_dump` / `npx supabase db dump`.
3. Ejecutar verificación transaccional `BEGIN ... ROLLBACK` sobre el script `F4-M1..M3` en remoto.
4. Ejecutar `npx supabase db push --remote` y verificar Advisors `0001/0006/0008/0011 = 0` + prueba funcional en `/inventory` y `/sales`.
