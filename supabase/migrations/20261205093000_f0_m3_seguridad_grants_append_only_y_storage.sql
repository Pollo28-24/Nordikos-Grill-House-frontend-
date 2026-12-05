-- ======================================================================================
-- MIGRACIÓN: F0-M3 — Endurecimiento de Privilegios, Append-Only Real, Políticas anon y Storage
-- DESCRIPCIÓN:
--   1. Revoca TRUNCATE, TRIGGER, REFERENCES a PUBLIC/anon/authenticated en public y
--      endurece ALTER DEFAULT PRIVILEGES para futuros objetos de public.
--   2. Blinda order_daily_counter y funciones internas/trigger (SECURITY DEFINER en
--      get_next_order_number y set_numero_orden_diario con REVOKE EXECUTE a roles cliente).
--   3. Restringe lectura anon de producto_variantes, producto_fotos y producto_modificadores
--      únicamente a productos con visible = true.
--   4. Instala triggers append-only reales en registros_auditoria y eventos_pedido, y
--      extiende auditoría a costo, modificador_categorias y order_items.
--   5. Limita el bucket público 'imagenes' a 5 MB y MIME types de imagen permitidos.
--   Nota: La restricción column-level de costo/sku para anon se aplica en F0-M3b una vez
--         desplegado el frontend Angular con listas explícitas de columnas.
-- ======================================================================================

BEGIN;

-- 1. Revocar privilegios peligrosos (TRUNCATE, TRIGGER, REFERENCES) y asegurar default privileges
REVOKE TRUNCATE, TRIGGER, REFERENCES ON ALL TABLES IN SCHEMA public FROM PUBLIC, anon, authenticated;

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE TRUNCATE, TRIGGER, REFERENCES, DELETE ON TABLES FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC, anon;

-- 2. Blindar order_daily_counter y funciones trigger/internas
REVOKE INSERT, UPDATE, DELETE ON TABLE public.order_daily_counter FROM PUBLIC, anon, authenticated;
DROP POLICY IF EXISTS rbac_insert_staff_order_daily_counter ON public.order_daily_counter;
DROP POLICY IF EXISTS rbac_update_staff_order_daily_counter ON public.order_daily_counter;
DROP POLICY IF EXISTS rbac_delete_manager_order_daily_counter ON public.order_daily_counter;

CREATE OR REPLACE FUNCTION public.get_next_order_number()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  current_date_local date;
  next_value integer;
BEGIN
  current_date_local := (CURRENT_TIMESTAMP AT TIME ZONE 'America/Mexico_City')::date;

  LOOP
    UPDATE public.order_daily_counter
    SET last_value = last_value + 1
    WHERE fecha = current_date_local
    RETURNING last_value INTO next_value;

    IF FOUND THEN
      RETURN next_value;
    END IF;

    BEGIN
      INSERT INTO public.order_daily_counter (fecha, last_value)
      VALUES (current_date_local, 1)
      RETURNING last_value INTO next_value;
      RETURN next_value;
    EXCEPTION WHEN unique_violation THEN
      NULL; -- Reintento atómico en concurrencia
    END;
  END LOOP;
END;
$function$;

CREATE OR REPLACE FUNCTION public.set_numero_orden_diario()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  IF NEW.numero_orden IS NULL THEN
    NEW.numero_orden := public.get_next_order_number();
  END IF;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.get_next_order_number() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.set_numero_orden_diario() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.confirmar_orden_al_agregar_item() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.set_updated_at() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.generate_request_code() FROM PUBLIC, anon, authenticated;

-- 3. Restringir lectura anon de variantes, fotos y vínculos solo a productos visibles
DROP POLICY IF EXISTS anon_read_producto_variantes ON public.producto_variantes;
CREATE POLICY anon_read_producto_variantes
  ON public.producto_variantes
  AS PERMISSIVE FOR SELECT TO anon
  USING (
    EXISTS (
      SELECT 1 FROM public.productos p
      WHERE p.id = producto_variantes.producto_id AND p.visible = true
    )
  );

DROP POLICY IF EXISTS anon_read_producto_fotos ON public.producto_fotos;
CREATE POLICY anon_read_producto_fotos
  ON public.producto_fotos
  AS PERMISSIVE FOR SELECT TO anon
  USING (
    EXISTS (
      SELECT 1 FROM public.productos p
      WHERE p.id = producto_fotos.producto_id AND p.visible = true
    )
  );

DROP POLICY IF EXISTS anon_read_producto_modificadores ON public.producto_modificadores;
CREATE POLICY anon_read_producto_modificadores
  ON public.producto_modificadores
  AS PERMISSIVE FOR SELECT TO anon
  USING (
    EXISTS (
      SELECT 1 FROM public.productos p
      WHERE p.id = producto_modificadores.producto_id AND p.visible = true
    )
  );

-- 4. Garantía APPEND-ONLY real sobre bitácoras de eventos y auditoría
CREATE OR REPLACE FUNCTION privado.bloquear_mutacion_append_only()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  -- Única excepción: borrado en cascada de eventos_pedido cuando la orden padre ya fue eliminada
  IF TG_OP = 'DELETE' AND TG_TABLE_NAME = 'eventos_pedido' THEN
    IF NOT EXISTS (SELECT 1 FROM public.orders o WHERE o.id = OLD.order_id) THEN
      RETURN OLD;
    END IF;
  END IF;

  RAISE EXCEPTION 'La tabla %.% es inmutable (append-only): operación % prohibida.',
    TG_TABLE_SCHEMA, TG_TABLE_NAME, TG_OP
    USING ERRCODE = '42501';
END;
$function$;

REVOKE ALL ON FUNCTION privado.bloquear_mutacion_append_only() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_registros_auditoria_append_only ON public.registros_auditoria;
CREATE TRIGGER trg_registros_auditoria_append_only
  BEFORE UPDATE OR DELETE ON public.registros_auditoria
  FOR EACH ROW EXECUTE FUNCTION privado.bloquear_mutacion_append_only();

DROP TRIGGER IF EXISTS trg_eventos_pedido_append_only ON public.eventos_pedido;
CREATE TRIGGER trg_eventos_pedido_append_only
  BEFORE UPDATE OR DELETE ON public.eventos_pedido
  FOR EACH ROW EXECUTE FUNCTION privado.bloquear_mutacion_append_only();

-- Extender auditoría de catálogo para incluir 'costo' y auditar modificador_categorias y order_items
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

DROP TRIGGER IF EXISTS trg_modificador_categorias_auditoria ON public.modificador_categorias;
CREATE TRIGGER trg_modificador_categorias_auditoria
  AFTER UPDATE OR DELETE ON public.modificador_categorias
  FOR EACH ROW EXECUTE FUNCTION privado.registrar_auditoria_catalogo();

CREATE OR REPLACE FUNCTION privado.registrar_auditoria_order_items()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_actor uuid := privado.resolver_actor_usuario_id();
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.estado IS DISTINCT FROM OLD.estado
       OR NEW.cantidad IS DISTINCT FROM OLD.cantidad
       OR NEW.total IS DISTINCT FROM OLD.total THEN
      INSERT INTO public.eventos_pedido (order_id, tipo_evento, estado_anterior, estado_nuevo, actor_usuario_id, detalles)
      VALUES (
        NEW.order_id,
        CASE WHEN NEW.estado = 'cancelado' AND OLD.estado IS DISTINCT FROM 'cancelado' THEN 'item_cancelado' ELSE 'item_ajustado' END,
        OLD.estado,
        NEW.estado,
        v_actor,
        jsonb_build_object(
          'order_item_id', NEW.id,
          'nombre_producto', NEW.nombre_producto,
          'cantidad_anterior', OLD.cantidad,
          'cantidad_nueva', NEW.cantidad,
          'total_anterior', OLD.total,
          'total_nuevo', NEW.total
        )
      );

      IF NEW.estado = 'cancelado' AND OLD.estado IS DISTINCT FROM 'cancelado' THEN
        INSERT INTO public.registros_auditoria (tabla, registro_id, accion, actor_usuario_id, datos_anteriores, datos_nuevos)
        VALUES ('order_items', NEW.id::text, 'UPDATE', v_actor, to_jsonb(OLD), to_jsonb(NEW));
      END IF;
    END IF;
    RETURN NEW;
  ELSIF TG_OP = 'DELETE' THEN
    INSERT INTO public.registros_auditoria (tabla, registro_id, accion, actor_usuario_id, datos_anteriores, datos_nuevos)
    VALUES ('order_items', OLD.id::text, 'DELETE', v_actor, to_jsonb(OLD), NULL);
    RETURN OLD;
  END IF;
  RETURN NULL;
END;
$function$;

REVOKE ALL ON FUNCTION privado.registrar_auditoria_order_items() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_order_items_auditoria ON public.order_items;
CREATE TRIGGER trg_order_items_auditoria
  AFTER UPDATE OR DELETE ON public.order_items
  FOR EACH ROW EXECUTE FUNCTION privado.registrar_auditoria_order_items();

-- 5. Endurecer límites del bucket público 'imagenes' (5 MB y solo imágenes seguras)
UPDATE storage.buckets
SET file_size_limit = 5242880,
    allowed_mime_types = ARRAY['image/webp', 'image/jpeg', 'image/png', 'image/avif']
WHERE id = 'imagenes';

COMMIT;
