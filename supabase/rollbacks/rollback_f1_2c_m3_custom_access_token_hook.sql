-- ======================================================================================
-- ROLLBACK IDEMPOTENTE: F1-2C-M3 — Custom Access Token Hook
-- ======================================================================================

BEGIN;

DROP FUNCTION IF EXISTS privado.custom_access_token_hook(jsonb);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'supabase_auth_admin') THEN
    REVOKE USAGE ON SCHEMA privado FROM supabase_auth_admin;
  END IF;
END $$;

COMMIT;
