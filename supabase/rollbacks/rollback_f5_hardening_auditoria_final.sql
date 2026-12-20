-- ======================================================================================
-- ROLLBACK: rollback_f5_hardening_auditoria_final.sql
-- DESCRIPCIÓN: Revierte de forma idempotente 20261219180000_f5_hardening_auditoria_final.sql
--              sin reintroducir privilegios inseguros de escritura en vistas v_*.
-- ======================================================================================

BEGIN;

-- 1. Desprogramar job pg_cron y eliminar función de limpieza efímera
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.unschedule(jobid)
    FROM cron.job
    WHERE jobname = 'limpiar-datos-efimeros-diario';
  END IF;
END;
$$;

DROP FUNCTION IF EXISTS privado.limpiar_datos_efimeros_operacion();

-- 2. Eliminar triggers y función de guardia de documentos de inventario
DROP TRIGGER IF EXISTS trg_compras_insumos_doc_guard ON public.compras_insumos;
DROP TRIGGER IF EXISTS trg_items_compra_insumo_doc_guard ON public.items_compra_insumo;
DROP TRIGGER IF EXISTS trg_conteos_fisicos_doc_guard ON public.conteos_fisicos;
DROP TRIGGER IF EXISTS trg_items_conteo_fisico_doc_guard ON public.items_conteo_fisico;
DROP FUNCTION IF EXISTS privado.proteger_documentos_inventario();

-- 3. Restaurar políticas RLS originales de F4-M2 en documentos de inventario
DO $$
DECLARE
  v_tbl text;
BEGIN
  FOREACH v_tbl IN ARRAY ARRAY[
    'compras_insumos',
    'items_compra_insumo',
    'conteos_fisicos',
    'items_conteo_fisico'
  ]
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS rbac_insert_manager_%I ON public.%I;', v_tbl, v_tbl);
    EXECUTE format(
      'CREATE POLICY rbac_insert_manager_%I ON public.%I AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK ((SELECT privado.tiene_rol(ARRAY[''admin'', ''gerente''])));',
      v_tbl, v_tbl
    );

    EXECUTE format('DROP POLICY IF EXISTS rbac_update_manager_%I ON public.%I;', v_tbl, v_tbl);
    EXECUTE format(
      'CREATE POLICY rbac_update_manager_%I ON public.%I AS PERMISSIVE FOR UPDATE TO authenticated USING ((SELECT privado.tiene_rol(ARRAY[''admin'', ''gerente'']))) WITH CHECK ((SELECT privado.tiene_rol(ARRAY[''admin'', ''gerente''])));',
      v_tbl, v_tbl
    );

    EXECUTE format('DROP POLICY IF EXISTS rbac_delete_manager_%I ON public.%I;', v_tbl, v_tbl);
    EXECUTE format(
      'CREATE POLICY rbac_delete_manager_%I ON public.%I AS PERMISSIVE FOR DELETE TO authenticated USING ((SELECT privado.tiene_rol(ARRAY[''admin'', ''gerente''])));',
      v_tbl, v_tbl
    );
  END LOOP;
END;
$$;

-- 4. Asegurar SELECT en vistas v_* (sin reintroducir INSERT/UPDATE inseguros)
GRANT SELECT
  ON TABLE
    public.v_cola_kds,
    public.v_margenes_productos,
    public.v_mi_turno_caja_actual,
    public.v_resumen_ventas_diarias
  TO authenticated, service_role;

COMMIT;
