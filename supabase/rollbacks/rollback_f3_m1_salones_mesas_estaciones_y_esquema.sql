-- ======================================================================================
-- ROLLBACK: supabase/rollbacks/rollback_f3_m1_salones_mesas_estaciones_y_esquema.sql
-- DESCRIPCIÓN: Revierte de forma 100% idempotente 20261208110000_f3_m1_... y restaura
--              con exactitud índices, políticas RLS y función privado.registrar_auditoria_catalogo().
-- ======================================================================================

BEGIN;

-- 1. Restaurar políticas RLS de catálogo web previas (visible = true) antes de dropear visible_menu_web
DROP POLICY IF EXISTS anon_read_visible_productos ON public.productos;
CREATE POLICY anon_read_visible_productos
  ON public.productos
  AS PERMISSIVE FOR SELECT TO anon
  USING (visible = true);

DROP POLICY IF EXISTS rbac_select_catalogo_productos ON public.productos;
CREATE POLICY rbac_select_catalogo_productos
  ON public.productos
  AS PERMISSIVE FOR SELECT TO authenticated
  USING ((SELECT privado.es_staff_activo()) OR (visible = true));

DROP POLICY IF EXISTS anon_read_producto_variantes ON public.producto_variantes;
CREATE POLICY anon_read_producto_variantes
  ON public.producto_variantes
  AS PERMISSIVE FOR SELECT TO anon
  USING (
    EXISTS (
      SELECT 1 FROM public.productos p
      WHERE p.id = producto_variantes.producto_id
        AND p.visible = true
    )
  );

DROP POLICY IF EXISTS rbac_select_catalogo_producto_variantes ON public.producto_variantes;
CREATE POLICY rbac_select_catalogo_producto_variantes
  ON public.producto_variantes
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (
    (SELECT privado.es_staff_activo())
    OR EXISTS (
      SELECT 1 FROM public.productos p
      WHERE p.id = producto_variantes.producto_id
        AND p.visible = true
    )
  );

DROP POLICY IF EXISTS anon_read_producto_fotos ON public.producto_fotos;
CREATE POLICY anon_read_producto_fotos
  ON public.producto_fotos
  AS PERMISSIVE FOR SELECT TO anon
  USING (
    EXISTS (
      SELECT 1 FROM public.productos p
      WHERE p.id = producto_fotos.producto_id
        AND p.visible = true
    )
  );

DROP POLICY IF EXISTS rbac_select_catalogo_producto_fotos ON public.producto_fotos;
CREATE POLICY rbac_select_catalogo_producto_fotos
  ON public.producto_fotos
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (
    (SELECT privado.es_staff_activo())
    OR EXISTS (
      SELECT 1 FROM public.productos p
      WHERE p.id = producto_fotos.producto_id
        AND p.visible = true
    )
  );

DROP POLICY IF EXISTS anon_read_producto_modificadores ON public.producto_modificadores;
CREATE POLICY anon_read_producto_modificadores
  ON public.producto_modificadores
  AS PERMISSIVE FOR SELECT TO anon
  USING (
    EXISTS (
      SELECT 1 FROM public.productos p
      WHERE p.id = producto_modificadores.producto_id
        AND p.visible = true
    )
  );

DROP POLICY IF EXISTS rbac_select_catalogo_producto_modificadores ON public.producto_modificadores;
CREATE POLICY rbac_select_catalogo_producto_modificadores
  ON public.producto_modificadores
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (
    (SELECT privado.es_staff_activo())
    OR EXISTS (
      SELECT 1 FROM public.productos p
      WHERE p.id = producto_modificadores.producto_id
        AND p.visible = true
    )
  );

-- 2. Restaurar índice original idx_productos_catalogo_orden antes de dropear visible_menu_web
DROP INDEX IF EXISTS public.idx_productos_catalogo_orden;
CREATE INDEX IF NOT EXISTS idx_productos_catalogo_orden
  ON public.productos USING btree (orden, nombre)
  INCLUDE (categoria_id, precio, descuento, price_type, disponible)
  WHERE (visible = true);

-- 3. Restaurar privado.registrar_auditoria_catalogo() al cuerpo exacto previo (F0-M3)
CREATE OR REPLACE FUNCTION privado.registrar_auditoria_catalogo()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_actor uuid := privado.resolver_actor_usuario_id();
  v_old_json jsonb;
  v_new_json jsonb;
BEGIN
  IF TG_OP = 'DELETE' THEN
    INSERT INTO public.registros_auditoria (tabla, registro_id, accion, actor_usuario_id, datos_anteriores, datos_nuevos)
    VALUES (TG_TABLE_NAME, OLD.id::text, 'DELETE', v_actor, to_jsonb(OLD), NULL);
    RETURN OLD;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    v_old_json := to_jsonb(OLD);
    v_new_json := to_jsonb(NEW);

    IF (v_old_json->>'precio') IS DISTINCT FROM (v_new_json->>'precio')
       OR (v_old_json->>'costo') IS DISTINCT FROM (v_new_json->>'costo')
       OR (v_old_json->>'descuento') IS DISTINCT FROM (v_new_json->>'descuento')
       OR (v_old_json->>'disponible') IS DISTINCT FROM (v_new_json->>'disponible')
       OR (v_old_json->>'visible') IS DISTINCT FROM (v_new_json->>'visible')
       OR (v_old_json->>'obligatorio') IS DISTINCT FROM (v_new_json->>'obligatorio')
       OR (v_old_json->>'min_selections') IS DISTINCT FROM (v_new_json->>'min_selections')
       OR (v_old_json->>'max_selections') IS DISTINCT FROM (v_new_json->>'max_selections') THEN
      INSERT INTO public.registros_auditoria (tabla, registro_id, accion, actor_usuario_id, datos_anteriores, datos_nuevos)
      VALUES (TG_TABLE_NAME, NEW.id::text, 'UPDATE', v_actor, v_old_json, v_new_json);
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION privado.registrar_auditoria_catalogo() FROM PUBLIC, anon, authenticated;

-- 4. Quitar trigger y función de sincronización de visibilidad en productos
DROP TRIGGER IF EXISTS trg_sincronizar_visibilidad_producto ON public.productos;
DROP FUNCTION IF EXISTS privado.sincronizar_visibilidad_producto();
COMMENT ON COLUMN public.productos.visible IS NULL;

-- 5. Revertir columnas, índices y constraints en public.tickets
DROP TRIGGER IF EXISTS trg_updated_at_tickets ON public.tickets;
DROP INDEX IF EXISTS public.uq_tickets_order_ronda_estacion_tipo;
DROP INDEX IF EXISTS public.idx_tickets_cola_estado;
DROP INDEX IF EXISTS public.idx_tickets_reclamado_por;
DROP INDEX IF EXISTS public.idx_tickets_estacion_cocina_id;

ALTER TABLE public.tickets
  DROP CONSTRAINT IF EXISTS chk_tickets_transporte_usado,
  DROP CONSTRAINT IF EXISTS chk_tickets_intentos_impresion,
  DROP CONSTRAINT IF EXISTS chk_tickets_estado_impresion,
  DROP CONSTRAINT IF EXISTS chk_tickets_ronda,
  DROP CONSTRAINT IF EXISTS chk_tickets_tipo,
  DROP COLUMN IF EXISTS updated_at,
  DROP COLUMN IF EXISTS payload_resumen,
  DROP COLUMN IF EXISTS transporte_usado,
  DROP COLUMN IF EXISTS ultimo_error,
  DROP COLUMN IF EXISTS intentos_impresion,
  DROP COLUMN IF EXISTS impreso_en,
  DROP COLUMN IF EXISTS enviado_en,
  DROP COLUMN IF EXISTS reclamado_por,
  DROP COLUMN IF EXISTS reclamado_en,
  DROP COLUMN IF EXISTS estado_impresion,
  DROP COLUMN IF EXISTS ronda,
  DROP COLUMN IF EXISTS estacion_cocina_id;

-- 6. Revertir columnas e índices en public.order_requests
DROP INDEX IF EXISTS public.idx_order_requests_revisado_por;
DROP INDEX IF EXISTS public.idx_order_requests_mesa_id;
ALTER TABLE public.order_requests
  DROP COLUMN IF EXISTS revisado_en,
  DROP COLUMN IF EXISTS revisado_por,
  DROP COLUMN IF EXISTS origen_qr,
  DROP COLUMN IF EXISTS mesa_id;

-- 7. Revertir columnas, índices y constraints en public.order_items
DROP INDEX IF EXISTS public.idx_order_items_order_batch;
DROP INDEX IF EXISTS public.idx_order_items_kds_cola;
DROP INDEX IF EXISTS public.idx_order_items_cancelado_por;
DROP INDEX IF EXISTS public.idx_order_items_estacion_cocina_id;
ALTER TABLE public.order_items
  DROP CONSTRAINT IF EXISTS chk_order_items_estado_cocina,
  DROP CONSTRAINT IF EXISTS chk_order_items_ronda,
  DROP COLUMN IF EXISTS motivo_cancelacion,
  DROP COLUMN IF EXISTS cancelado_por,
  DROP COLUMN IF EXISTS cancelado_en,
  DROP COLUMN IF EXISTS servido_en,
  DROP COLUMN IF EXISTS listo_en,
  DROP COLUMN IF EXISTS iniciado_en,
  DROP COLUMN IF EXISTS estado_cocina,
  DROP COLUMN IF EXISTS batch_request_id,
  DROP COLUMN IF EXISTS ronda,
  DROP COLUMN IF EXISTS estacion_cocina_id;

-- 8. Revertir columnas, índices y constraints en public.orders
DROP INDEX IF EXISTS public.idx_orders_mesa_activas;
DROP INDEX IF EXISTS public.idx_orders_mesa_id;
ALTER TABLE public.orders
  DROP CONSTRAINT IF EXISTS chk_orders_ronda_actual,
  DROP CONSTRAINT IF EXISTS chk_orders_numero_comensales,
  DROP COLUMN IF EXISTS ronda_actual,
  DROP COLUMN IF EXISTS numero_comensales,
  DROP COLUMN IF EXISTS mesa_id;

-- 9. Revertir columnas, índices y constraints en public.productos y public.categorias
DROP INDEX IF EXISTS public.idx_productos_estacion_cocina_id;
ALTER TABLE public.productos
  DROP CONSTRAINT IF EXISTS chk_productos_tiempo_preparacion_min,
  DROP COLUMN IF EXISTS tiempo_preparacion_min,
  DROP COLUMN IF EXISTS visible_menu_web,
  DROP COLUMN IF EXISTS visible_pos,
  DROP COLUMN IF EXISTS estacion_cocina_id;

DROP INDEX IF EXISTS public.idx_categorias_estacion_cocina_default_id;
ALTER TABLE public.categorias
  DROP COLUMN IF EXISTS estacion_cocina_default_id;

-- 10. Eliminar tablas nuevas en orden inverso de dependencias
DROP TABLE IF EXISTS public.configuracion_impresion;
DROP TABLE IF EXISTS public.mesas;
DROP TABLE IF EXISTS public.estaciones_cocina;
DROP TABLE IF EXISTS public.zonas;
DROP TABLE IF EXISTS public.configuracion_operativa;

COMMIT;
