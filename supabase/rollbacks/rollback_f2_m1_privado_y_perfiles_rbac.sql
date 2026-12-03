-- ======================================================================================
-- ROLLBACK: rollback_f2_m1_privado_y_perfiles_rbac.sql
-- DESCRIPTION: Revierte 20261203110000_f2_m1_privado_y_perfiles_rbac.sql
--              (ejecutar DESPUES de rollback_f2_m3 y rollback_f2_m2).
-- ======================================================================================

BEGIN;

DROP TRIGGER IF EXISTS al_crear_usuario_auth ON auth.users;
DROP TRIGGER IF EXISTS trg_perfiles_proteger_ultimo_admin ON public.perfiles;
DROP TRIGGER IF EXISTS trg_perfiles_updated_at ON public.perfiles;

DROP TABLE IF EXISTS public.perfiles;

DROP FUNCTION IF EXISTS privado.tiene_rol(text[]);
DROP FUNCTION IF EXISTS privado.es_staff_activo();
DROP FUNCTION IF EXISTS privado.manejar_nuevo_usuario_auth();
DROP FUNCTION IF EXISTS privado.proteger_ultimo_admin();
DROP FUNCTION IF EXISTS privado.set_perfiles_updated_at();

DROP SCHEMA IF EXISTS privado;

COMMIT;
