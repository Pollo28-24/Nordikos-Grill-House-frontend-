-- ======================================================================================
-- ROLLBACK IDEMPOTENTE: rollback_f1_2c_m4_perfil_personal_update_rpc.sql
-- Revierte 20261207150000_f1_2c_m4_perfil_personal_update_rpc.sql de forma idempotente.
-- ======================================================================================

BEGIN;

DROP FUNCTION IF EXISTS public.actualizar_mi_perfil_personal_v1(text, text);

COMMIT;
