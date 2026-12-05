-- ======================================================================================
-- MIGRACIÓN: F0-M1 — Saneamiento Auditado de Datos Reales e Identidades
-- DESCRIPCIÓN:
--   1. Desactiva cuentas con dominio desechable que permanecían activas como admin
--      (idempotente respecto al Paso 0 operativo en remoto).
--   2. Recalcula totales descuadrados en órdenes no canceladas (#62 y #702) y
--      reconcilia orden histórica sin renglones (#111) para mantener cuadre 1:1.
--   3. Normaliza órdenes en estado contradictorio 'cancelado' + 'pagado' hacia
--      'reembolsado' (o 'pendiente' si total = 0).
--   4. Completa metodo_pago_id = 4 y tipo_servicio_id = 1 en las 3 órdenes semilla
--      históricas que tenían NULL.
--   5. Expira solicitudes web 'pending' huérfanas con antigüedad > 12 horas.
--   6. Fusiona clientes duplicados por email normalizado conservando el ID menor.
--   7. Elimina placeholder vacío 'productos/.emptyFolderPlaceholder' en Storage.
-- ======================================================================================

BEGIN;

-- 1. Desactivar cuentas temporales/desechables si aún hubiera alguna activa o con rol distinto a 'pendiente'
UPDATE public.perfiles
SET rol = 'pendiente',
    activo = false
WHERE (rol <> 'pendiente' OR activo IS DISTINCT FROM false)
  AND (
    lower(COALESCE(email, '')) LIKE '%@isfew.com'
    OR lower(COALESCE(email, '')) LIKE '%@exahut.com'
    OR lower(COALESCE(email, '')) LIKE '%@duoley.com'
  );

-- 2. Reparar totales descuadrados en órdenes no canceladas que sí tienen ítems activos (#62 y #702)
WITH ordenes_descuadradas AS (
  SELECT o.id,
         o.total AS total_anterior,
         COALESCE(SUM(oi.total) FILTER (WHERE COALESCE(oi.estado, 'activo') <> 'cancelado'), 0) + COALESCE(o.propina, 0) AS total_correcto
  FROM public.orders o
  JOIN public.order_items oi ON oi.order_id = o.id
  WHERE o.estado_pedido <> 'cancelado'
  GROUP BY o.id
  HAVING abs(COALESCE(o.total, 0) - (COALESCE(SUM(oi.total) FILTER (WHERE COALESCE(oi.estado, 'activo') <> 'cancelado'), 0) + COALESCE(o.propina, 0))) > 0.01
)
UPDATE public.orders o
SET total = od.total_correcto
FROM ordenes_descuadradas od
WHERE o.id = od.id;

-- Para orden #111 (histórica cerrada sin renglones pero cobrada por $270): insertar línea histórica de cuadre si sigue huérfana
INSERT INTO public.order_items (order_id, producto_id, variante_id, nombre_producto, cantidad, precio_unitario, total, nota, estado)
SELECT 111,
       NULL,
       NULL,
       'Ajuste histórico de migración (orden sin desglose)',
       1,
       o.total - COALESCE(o.propina, 0),
       o.total - COALESCE(o.propina, 0),
       'Reconciliación F0-M1',
       'activo'
FROM public.orders o
WHERE o.id = 111
  AND o.total > 0
  AND o.client_request_id = 'REQ-20260615-002'
  AND NOT EXISTS (SELECT 1 FROM public.order_items oi WHERE oi.order_id = 111);

-- 3. Corregir estado contradictorio 'cancelado' + 'pagado' -> 'reembolsado' (o 'pendiente' si total = 0)
UPDATE public.orders
SET estado_pago = CASE WHEN COALESCE(total, 0) > 0 THEN 'reembolsado' ELSE 'pendiente' END
WHERE estado_pedido = 'cancelado'
  AND estado_pago = 'pagado';

-- 4. Completar metodo_pago_id y tipo_servicio_id en órdenes históricas sin método/servicio
UPDATE public.orders
SET metodo_pago_id = COALESCE(metodo_pago_id, 4),
    tipo_servicio_id = COALESCE(tipo_servicio_id, 1)
WHERE (metodo_pago_id IS NULL OR tipo_servicio_id IS NULL)
  AND EXISTS (SELECT 1 FROM public.metodos_pago WHERE id = 4)
  AND EXISTS (SELECT 1 FROM public.tipos_servicio WHERE id = 1);

-- 5. Expirar solicitudes web antiguas colgadas en 'pending' (> 12 horas)
UPDATE public.order_requests
SET estado = 'expired',
    motivo_rechazo = COALESCE(motivo_rechazo, 'Expirada automáticamente por antigüedad (> 12h) en saneamiento F0-M1')
WHERE estado = 'pending'
  AND created_at < (now() - interval '12 hours');

-- 6. Fusionar duplicados de email en public.clientes conservando el ID más antiguo (ej. 30 -> 1)
DO $$
DECLARE
  r record;
  v_keep_id bigint;
  v_dup_id bigint;
BEGIN
  FOR r IN
    SELECT lower(pg_catalog.btrim(email)) AS email_norm,
           array_agg(id ORDER BY id ASC) AS ids
    FROM public.clientes
    WHERE email IS NOT NULL AND pg_catalog.btrim(email) <> ''
    GROUP BY 1
    HAVING count(*) > 1
  LOOP
    v_keep_id := r.ids[1];
    FOREACH v_dup_id IN ARRAY r.ids[2:array_length(r.ids, 1)] LOOP
      UPDATE public.orders SET cliente_id = v_keep_id WHERE cliente_id = v_dup_id;
      UPDATE public.order_requests SET cliente_id = v_keep_id WHERE cliente_id = v_dup_id;

      INSERT INTO public.registros_auditoria (tabla, registro_id, accion, actor_usuario_id, datos_anteriores, datos_nuevos)
      SELECT 'clientes', v_dup_id::text, 'DELETE', NULL, to_jsonb(c), jsonb_build_object('merged_into_cliente_id', v_keep_id)
      FROM public.clientes c WHERE c.id = v_dup_id;

      DELETE FROM public.clientes WHERE id = v_dup_id;
    END LOOP;
  END LOOP;
END $$;

-- 7. Nota operativa Storage: Supabase prohíbe DELETE directo sobre storage.objects (SQLSTATE 42501);
--    el placeholder 'productos/.emptyFolderPlaceholder' se limpia vía Storage API / CLI operativo.

COMMIT;
