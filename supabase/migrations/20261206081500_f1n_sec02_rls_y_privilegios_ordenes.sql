-- ======================================================================================
-- MIGRATION: 20261206081500_f1n_sec02_rls_y_privilegios_ordenes.sql
-- DESCRIPTION: Fase 1 (Bloque 1 / SEC-02 - F1-M-B restrictiva):
--   1. Revoca privilegios directos de escritura (INSERT, UPDATE, DELETE) sobre
--      order_items, order_item_modificadores, order_requests, order_request_items y
--      order_request_item_modificadores para el rol authenticated.
--   2. Revoca INSERT y DELETE en public.orders (confirmado 0 usos de .delete() sobre
--      orders en src/), y restringe UPDATE en public.orders únicamente a columnas no
--      financieras ni de estado crítico (nota_general, tipo_servicio_id, numero_mesa,
--      direccion_entrega, referencias, latitude, longitude, accuracy), bloqueando a nivel
--      ACL total, propina, estado_pago, estado_pedido, fecha_cierre, motivo_cancelacion,
--      metodo_pago_id, numero_orden, fecha_creacion, client_request_id, cliente_id y turno_id.
--   3. Restringe UPDATE en public.tickets únicamente a la columna impreso, revocando INSERT y DELETE.
--   4. Sustituye todas las políticas rbac_*_staff_* basadas en privado.es_staff_activo() sobre
--      tablas operativas (orders, order_items, order_item_modificadores, tickets, clientes,
--      order_requests*, eventos_pedido) por políticas granulares con InitPlan (SELECT privado.tiene_rol(...)).
-- PRE-REQUISITO OBLIGATORIO DE DESPLIEGUE REMOTO:
--   El frontend nuevo en main (Vercel READY) y F1-M-A DEBEN estar desplegados antes de
--   aplicar esta migración en remoto. NO empujar hasta confirmación explícita tras deploy READY.
-- ROLLBACK: Ver supabase/rollbacks/rollback_f1n_sec02_rls_y_privilegios_ordenes.sql
-- ======================================================================================

BEGIN;

-- --------------------------------------------------------------------------------------
-- 1. PRIVILEGIOS POR TABLA Y COLUMNA PARA ROLE authenticated
-- --------------------------------------------------------------------------------------

REVOKE INSERT, UPDATE, DELETE ON TABLE public.orders FROM authenticated;
GRANT SELECT ON TABLE public.orders TO authenticated;
GRANT UPDATE (
  nota_general,
  tipo_servicio_id,
  numero_mesa,
  direccion_entrega,
  referencias,
  latitude,
  longitude,
  accuracy
) ON TABLE public.orders TO authenticated;

REVOKE INSERT, UPDATE, DELETE ON TABLE public.order_items FROM authenticated;
GRANT SELECT ON TABLE public.order_items TO authenticated;

REVOKE INSERT, UPDATE, DELETE ON TABLE public.order_item_modificadores FROM authenticated;
GRANT SELECT ON TABLE public.order_item_modificadores TO authenticated;

REVOKE INSERT, UPDATE, DELETE ON TABLE public.tickets FROM authenticated;
GRANT SELECT ON TABLE public.tickets TO authenticated;
GRANT UPDATE (impreso) ON TABLE public.tickets TO authenticated;

REVOKE INSERT, UPDATE, DELETE ON TABLE
  public.order_requests,
  public.order_request_items,
  public.order_request_item_modificadores
FROM authenticated;
GRANT SELECT ON TABLE
  public.order_requests,
  public.order_request_items,
  public.order_request_item_modificadores
TO authenticated;

-- --------------------------------------------------------------------------------------
-- 2. POLÍTICAS RLS GRANULARES POR ROL (InitPlan + 1 política permisiva por tabla/cmd/rol)
-- --------------------------------------------------------------------------------------

-- 2.1 public.orders
DROP POLICY IF EXISTS rbac_select_staff_orders ON public.orders;
DROP POLICY IF EXISTS rbac_insert_staff_orders ON public.orders;
DROP POLICY IF EXISTS rbac_update_staff_orders ON public.orders;
DROP POLICY IF EXISTS rbac_delete_manager_orders ON public.orders;

CREATE POLICY rbac_select_orders ON public.orders
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (
    (SELECT privado.tiene_rol(ARRAY['admin', 'gerente', 'cajero', 'mesero']))
    OR (
      (SELECT privado.tiene_rol(ARRAY['cocinero']))
      AND estado_pedido IN ('pendiente', 'confirmado')
    )
  );

CREATE POLICY rbac_insert_orders ON public.orders
  AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK ((SELECT privado.tiene_rol(ARRAY['admin', 'gerente'])));

CREATE POLICY rbac_update_orders ON public.orders
  AS PERMISSIVE FOR UPDATE TO authenticated
  USING (
    (SELECT privado.tiene_rol(ARRAY['admin', 'gerente']))
    OR (
      (SELECT privado.tiene_rol(ARRAY['mesero', 'cajero']))
      AND estado_pedido IN ('pendiente', 'confirmado')
      AND estado_pago = 'pendiente'
    )
  )
  WITH CHECK (
    (SELECT privado.tiene_rol(ARRAY['admin', 'gerente']))
    OR (
      (SELECT privado.tiene_rol(ARRAY['mesero', 'cajero']))
      AND estado_pedido IN ('pendiente', 'confirmado')
      AND estado_pago = 'pendiente'
    )
  );

CREATE POLICY rbac_delete_orders ON public.orders
  AS PERMISSIVE FOR DELETE TO authenticated
  USING ((SELECT privado.tiene_rol(ARRAY['admin', 'gerente'])));

-- 2.2 public.order_items
DROP POLICY IF EXISTS rbac_select_staff_order_items ON public.order_items;
DROP POLICY IF EXISTS rbac_insert_staff_order_items ON public.order_items;
DROP POLICY IF EXISTS rbac_update_staff_order_items ON public.order_items;
DROP POLICY IF EXISTS rbac_delete_manager_order_items ON public.order_items;

CREATE POLICY rbac_select_order_items ON public.order_items
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (
    (SELECT privado.tiene_rol(ARRAY['admin', 'gerente', 'cajero', 'mesero']))
    OR (
      (SELECT privado.tiene_rol(ARRAY['cocinero']))
      AND EXISTS (
        SELECT 1 FROM public.orders o
        WHERE o.id = order_id
          AND o.estado_pedido IN ('pendiente', 'confirmado')
      )
    )
  );

CREATE POLICY rbac_insert_order_items ON public.order_items
  AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK ((SELECT privado.tiene_rol(ARRAY['admin', 'gerente'])));

CREATE POLICY rbac_update_order_items ON public.order_items
  AS PERMISSIVE FOR UPDATE TO authenticated
  USING ((SELECT privado.tiene_rol(ARRAY['admin', 'gerente'])))
  WITH CHECK ((SELECT privado.tiene_rol(ARRAY['admin', 'gerente'])));

CREATE POLICY rbac_delete_order_items ON public.order_items
  AS PERMISSIVE FOR DELETE TO authenticated
  USING ((SELECT privado.tiene_rol(ARRAY['admin', 'gerente'])));

-- 2.3 public.order_item_modificadores
DROP POLICY IF EXISTS rbac_select_staff_order_item_modificadores ON public.order_item_modificadores;
DROP POLICY IF EXISTS rbac_insert_staff_order_item_modificadores ON public.order_item_modificadores;
DROP POLICY IF EXISTS rbac_update_staff_order_item_modificadores ON public.order_item_modificadores;
DROP POLICY IF EXISTS rbac_delete_manager_order_item_modificadores ON public.order_item_modificadores;

CREATE POLICY rbac_select_order_item_modificadores ON public.order_item_modificadores
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (
    (SELECT privado.tiene_rol(ARRAY['admin', 'gerente', 'cajero', 'mesero']))
    OR (
      (SELECT privado.tiene_rol(ARRAY['cocinero']))
      AND EXISTS (
        SELECT 1
        FROM public.order_items oi
        JOIN public.orders o ON o.id = oi.order_id
        WHERE oi.id = order_item_id
          AND o.estado_pedido IN ('pendiente', 'confirmado')
      )
    )
  );

CREATE POLICY rbac_insert_order_item_modificadores ON public.order_item_modificadores
  AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK ((SELECT privado.tiene_rol(ARRAY['admin', 'gerente'])));

CREATE POLICY rbac_update_order_item_modificadores ON public.order_item_modificadores
  AS PERMISSIVE FOR UPDATE TO authenticated
  USING ((SELECT privado.tiene_rol(ARRAY['admin', 'gerente'])))
  WITH CHECK ((SELECT privado.tiene_rol(ARRAY['admin', 'gerente'])));

CREATE POLICY rbac_delete_order_item_modificadores ON public.order_item_modificadores
  AS PERMISSIVE FOR DELETE TO authenticated
  USING ((SELECT privado.tiene_rol(ARRAY['admin', 'gerente'])));

-- 2.4 public.tickets
DROP POLICY IF EXISTS rbac_select_staff_tickets ON public.tickets;
DROP POLICY IF EXISTS rbac_insert_staff_tickets ON public.tickets;
DROP POLICY IF EXISTS rbac_update_staff_tickets ON public.tickets;
DROP POLICY IF EXISTS rbac_delete_manager_tickets ON public.tickets;

CREATE POLICY rbac_select_tickets ON public.tickets
  AS PERMISSIVE FOR SELECT TO authenticated
  USING ((SELECT privado.tiene_rol(ARRAY['admin', 'gerente', 'cajero', 'mesero', 'cocinero'])));

CREATE POLICY rbac_insert_tickets ON public.tickets
  AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK ((SELECT privado.tiene_rol(ARRAY['admin', 'gerente'])));

CREATE POLICY rbac_update_tickets ON public.tickets
  AS PERMISSIVE FOR UPDATE TO authenticated
  USING ((SELECT privado.tiene_rol(ARRAY['admin', 'gerente', 'cajero', 'mesero', 'cocinero'])))
  WITH CHECK ((SELECT privado.tiene_rol(ARRAY['admin', 'gerente', 'cajero', 'mesero', 'cocinero'])));

CREATE POLICY rbac_delete_tickets ON public.tickets
  AS PERMISSIVE FOR DELETE TO authenticated
  USING ((SELECT privado.tiene_rol(ARRAY['admin', 'gerente'])));

-- 2.5 public.clientes (cocinero sin acceso a PII)
DROP POLICY IF EXISTS rbac_select_staff_clientes ON public.clientes;
DROP POLICY IF EXISTS rbac_insert_staff_clientes ON public.clientes;
DROP POLICY IF EXISTS rbac_update_staff_clientes ON public.clientes;
DROP POLICY IF EXISTS rbac_delete_manager_clientes ON public.clientes;

CREATE POLICY rbac_select_clientes ON public.clientes
  AS PERMISSIVE FOR SELECT TO authenticated
  USING ((SELECT privado.tiene_rol(ARRAY['admin', 'gerente', 'cajero', 'mesero'])));

CREATE POLICY rbac_insert_clientes ON public.clientes
  AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK ((SELECT privado.tiene_rol(ARRAY['admin', 'gerente', 'cajero', 'mesero'])));

CREATE POLICY rbac_update_clientes ON public.clientes
  AS PERMISSIVE FOR UPDATE TO authenticated
  USING ((SELECT privado.tiene_rol(ARRAY['admin', 'gerente', 'cajero', 'mesero'])))
  WITH CHECK ((SELECT privado.tiene_rol(ARRAY['admin', 'gerente', 'cajero', 'mesero'])));

CREATE POLICY rbac_delete_clientes ON public.clientes
  AS PERMISSIVE FOR DELETE TO authenticated
  USING ((SELECT privado.tiene_rol(ARRAY['admin', 'gerente'])));

-- 2.6 public.order_requests y tablas hijas (cocinero sin acceso; escritura solo vía RPCs)
DROP POLICY IF EXISTS rbac_select_staff_order_requests ON public.order_requests;
DROP POLICY IF EXISTS rbac_insert_staff_order_requests ON public.order_requests;
DROP POLICY IF EXISTS rbac_update_staff_order_requests ON public.order_requests;
DROP POLICY IF EXISTS rbac_delete_manager_order_requests ON public.order_requests;

CREATE POLICY rbac_select_order_requests ON public.order_requests
  AS PERMISSIVE FOR SELECT TO authenticated
  USING ((SELECT privado.tiene_rol(ARRAY['admin', 'gerente', 'cajero', 'mesero'])));

CREATE POLICY rbac_insert_order_requests ON public.order_requests
  AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK ((SELECT privado.tiene_rol(ARRAY['admin', 'gerente'])));

CREATE POLICY rbac_update_order_requests ON public.order_requests
  AS PERMISSIVE FOR UPDATE TO authenticated
  USING ((SELECT privado.tiene_rol(ARRAY['admin', 'gerente'])))
  WITH CHECK ((SELECT privado.tiene_rol(ARRAY['admin', 'gerente'])));

CREATE POLICY rbac_delete_order_requests ON public.order_requests
  AS PERMISSIVE FOR DELETE TO authenticated
  USING ((SELECT privado.tiene_rol(ARRAY['admin', 'gerente'])));

DROP POLICY IF EXISTS rbac_select_staff_order_request_items ON public.order_request_items;
DROP POLICY IF EXISTS rbac_insert_staff_order_request_items ON public.order_request_items;
DROP POLICY IF EXISTS rbac_update_staff_order_request_items ON public.order_request_items;
DROP POLICY IF EXISTS rbac_delete_manager_order_request_items ON public.order_request_items;

CREATE POLICY rbac_select_order_request_items ON public.order_request_items
  AS PERMISSIVE FOR SELECT TO authenticated
  USING ((SELECT privado.tiene_rol(ARRAY['admin', 'gerente', 'cajero', 'mesero'])));

CREATE POLICY rbac_insert_order_request_items ON public.order_request_items
  AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK ((SELECT privado.tiene_rol(ARRAY['admin', 'gerente'])));

CREATE POLICY rbac_update_order_request_items ON public.order_request_items
  AS PERMISSIVE FOR UPDATE TO authenticated
  USING ((SELECT privado.tiene_rol(ARRAY['admin', 'gerente'])))
  WITH CHECK ((SELECT privado.tiene_rol(ARRAY['admin', 'gerente'])));

CREATE POLICY rbac_delete_order_request_items ON public.order_request_items
  AS PERMISSIVE FOR DELETE TO authenticated
  USING ((SELECT privado.tiene_rol(ARRAY['admin', 'gerente'])));

DROP POLICY IF EXISTS rbac_select_staff_order_request_item_modificadores ON public.order_request_item_modificadores;
DROP POLICY IF EXISTS rbac_insert_staff_order_request_item_modificadores ON public.order_request_item_modificadores;
DROP POLICY IF EXISTS rbac_update_staff_order_request_item_modificadores ON public.order_request_item_modificadores;
DROP POLICY IF EXISTS rbac_delete_manager_order_request_item_modificadores ON public.order_request_item_modificadores;

CREATE POLICY rbac_select_order_request_item_modificadores ON public.order_request_item_modificadores
  AS PERMISSIVE FOR SELECT TO authenticated
  USING ((SELECT privado.tiene_rol(ARRAY['admin', 'gerente', 'cajero', 'mesero'])));

CREATE POLICY rbac_insert_order_request_item_modificadores ON public.order_request_item_modificadores
  AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK ((SELECT privado.tiene_rol(ARRAY['admin', 'gerente'])));

CREATE POLICY rbac_update_order_request_item_modificadores ON public.order_request_item_modificadores
  AS PERMISSIVE FOR UPDATE TO authenticated
  USING ((SELECT privado.tiene_rol(ARRAY['admin', 'gerente'])))
  WITH CHECK ((SELECT privado.tiene_rol(ARRAY['admin', 'gerente'])));

CREATE POLICY rbac_delete_order_request_item_modificadores ON public.order_request_item_modificadores
  AS PERMISSIVE FOR DELETE TO authenticated
  USING ((SELECT privado.tiene_rol(ARRAY['admin', 'gerente'])));

-- 2.7 public.eventos_pedido (lectura restringida a POS/supervisores)
DROP POLICY IF EXISTS eventos_pedido_select_staff ON public.eventos_pedido;
CREATE POLICY eventos_pedido_select_pos ON public.eventos_pedido
  AS PERMISSIVE FOR SELECT TO authenticated
  USING ((SELECT privado.tiene_rol(ARRAY['admin', 'gerente', 'cajero', 'mesero'])));

COMMIT;
