-- ======================================================================================
-- ROLLBACK: rollback_f2_m2_auditoria_y_eventos_pedido.sql
-- DESCRIPTION: Revierte 20261203111000_f2_m2_auditoria_y_eventos_pedido.sql.
-- ======================================================================================

BEGIN;

DROP TRIGGER IF EXISTS trg_perfiles_auditoria ON public.perfiles;
DROP TRIGGER IF EXISTS trg_modificadores_auditoria ON public.modificadores;
DROP TRIGGER IF EXISTS trg_producto_variantes_auditoria ON public.producto_variantes;
DROP TRIGGER IF EXISTS trg_productos_auditoria ON public.productos;
DROP TRIGGER IF EXISTS trg_orders_audit_eventos ON public.orders;

DROP FUNCTION IF EXISTS privado.registrar_auditoria_perfiles();
DROP FUNCTION IF EXISTS privado.registrar_auditoria_catalogo();
DROP FUNCTION IF EXISTS privado.registrar_evento_y_auditoria_order();
DROP FUNCTION IF EXISTS privado.resolver_actor_usuario_id();

DROP TABLE IF EXISTS public.registros_auditoria;
DROP TABLE IF EXISTS public.eventos_pedido;

COMMIT;
