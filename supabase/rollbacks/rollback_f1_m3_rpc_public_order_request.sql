-- ======================================================================================
-- ROLLBACK: supabase/rollbacks/rollback_f1_m3_rpc_public_order_request.sql
-- DESCRIPTION: Revierte la migración M3 (f1_m3_rpc_public_order_request) eliminando la
--              función public.create_public_order_request_v1.
-- ======================================================================================

BEGIN;

DROP FUNCTION IF EXISTS public.create_public_order_request_v1(jsonb, bigint, text, text, text, text, bigint, jsonb, jsonb);

COMMIT;
