BEGIN;

SELECT plan(14);

-- 1-4: Existencia y privilegios estrictos del Auth Hook
SELECT has_function('privado', 'custom_access_token_hook', ARRAY['jsonb'], 'privado.custom_access_token_hook existe');

SELECT ok(
  has_function_privilege('supabase_auth_admin', 'privado.custom_access_token_hook(jsonb)', 'EXECUTE'),
  'supabase_auth_admin tiene EXECUTE sobre custom_access_token_hook'
);

SELECT ok(
  NOT has_function_privilege('anon', 'privado.custom_access_token_hook(jsonb)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'privado.custom_access_token_hook(jsonb)', 'EXECUTE'),
  'anon y authenticated NO tienen EXECUTE sobre custom_access_token_hook'
);

-- Crear cliente confirmado temporal para probar enriquecimiento completo de claims
INSERT INTO auth.users (
  instance_id, id, aud, role, email, encrypted_password,
  email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
  created_at, updated_at, is_sso_user, is_anonymous
) VALUES (
  '00000000-0000-0000-0000-000000000000'::uuid,
  'bbbbbbbb-0000-4000-b000-000000000001'::uuid,
  'authenticated', 'authenticated',
  'hook.cliente@nordikos-synthetic.test',
  '$2a$10$abcdefghijklmnopqrstuvABCDEFGHIJKLMNOPQRSTUVWXYZ01234',
  now(),
  '{"provider":"email","providers":["email"]}'::jsonb,
  '{"nombre_completo":"Hook Cliente"}'::jsonb,
  now(), now(), false, false
);

-- Ejecutar el hook bajo service_role (también autorizado, dado que postgres no puede hacer SET ROLE supabase_auth_admin)
SET LOCAL ROLE service_role;

-- 4-8: Staff admin conserva los 11+ claims base y recibe app_rol/app_tipo_cuenta/app_activo/app_debe_cambiar_clave
SELECT ok(
  (
    WITH res AS (
      SELECT privado.custom_access_token_hook(jsonb_build_object(
        'user_id', '00000000-0000-4000-a000-000000000001',
        'claims', jsonb_build_object(
          'aud', 'authenticated',
          'exp', 1900000000,
          'iat', 1800000000,
          'sub', '00000000-0000-4000-a000-000000000001',
          'email', 'staff01@nordikos-synthetic.test',
          'phone', '',
          'app_metadata', '{"provider":"email"}'::jsonb,
          'user_metadata', '{}'::jsonb,
          'role', 'authenticated',
          'aal', 'aal1',
          'amr', '[]'::jsonb,
          'session_id', 'sess-1',
          'is_anonymous', false
        )
      ))->'claims' AS c
    )
    SELECT (c ?& ARRAY['aud','exp','iat','sub','email','phone','app_metadata','user_metadata','role','aal','amr','session_id','is_anonymous'])
           AND c->>'app_rol' = 'admin'
           AND c->>'app_tipo_cuenta' = 'personal'
           AND (c->>'app_activo')::boolean = true
           AND (c->>'app_debe_cambiar_clave')::boolean = false
    FROM res
  ),
  'Hook enriquece claims de admin preservando íntegros los claims estándar de GoTrue'
);

SELECT is(
  (privado.custom_access_token_hook(jsonb_build_object(
    'user_id', '00000000-0000-4000-a000-000000000001',
    'claims', '{"aud":"authenticated","app_metadata":{"provider":"email"}}'::jsonb
  ))->'claims'->'app_metadata'->>'provider'),
  'email',
  'Hook preserva claves existentes dentro de app_metadata sin sobrescribirlas'
);

-- 6-8: Cliente autenticado recibe app_rol='cliente', app_tipo_cuenta='cliente', app_cliente_id numérico
SELECT is(
  (privado.custom_access_token_hook(jsonb_build_object(
    'user_id', 'bbbbbbbb-0000-4000-b000-000000000001',
    'claims', '{"aud":"authenticated","role":"authenticated"}'::jsonb
  ))->'claims'->>'app_rol'),
  'cliente',
  'Hook asigna app_rol=cliente para cuenta de cliente activa'
);

SELECT is(
  (privado.custom_access_token_hook(jsonb_build_object(
    'user_id', 'bbbbbbbb-0000-4000-b000-000000000001',
    'claims', '{"aud":"authenticated","role":"authenticated"}'::jsonb
  ))->'claims'->>'app_tipo_cuenta'),
  'cliente',
  'Hook asigna app_tipo_cuenta=cliente para cuenta de cliente activa'
);

SELECT ok(
  ((privado.custom_access_token_hook(jsonb_build_object(
    'user_id', 'bbbbbbbb-0000-4000-b000-000000000001',
    'claims', '{"aud":"authenticated","role":"authenticated"}'::jsonb
  ))->'claims'->>'app_cliente_id')::bigint) > 0,
  'Hook incluye app_cliente_id cuando la cuenta cliente tiene ficha verificada'
);

-- 9: Cuenta pendiente/inactiva recibe app_activo=false
SELECT is(
  ((privado.custom_access_token_hook(jsonb_build_object(
    'user_id', '00000000-0000-4000-a000-000000000006',
    'claims', '{"aud":"authenticated"}'::jsonb
  ))->'claims'->>'app_activo')::boolean),
  false,
  'Hook refleja app_activo=false para usuario pendiente/inactivo'
);

-- 10-12: Fail-open con UUID inexistente, UUID malformado o payload inesperado
SELECT is(
  (privado.custom_access_token_hook('{"user_id":"99999999-0000-4000-a000-000000000000","claims":{"sub":"x"}}'::jsonb)->'claims'->>'sub'),
  'x',
  'Hook es fail-open cuando usuario no tiene fila en perfiles'
);

SELECT is(
  (privado.custom_access_token_hook('{"user_id":"no-es-uuid","claims":{"sub":"y"}}'::jsonb)->'claims'->>'sub'),
  'y',
  'Hook es fail-open cuando user_id no tiene formato UUID válido'
);

SELECT is(
  privado.custom_access_token_hook(NULL),
  NULL::jsonb,
  'Hook es fail-open cuando event es NULL'
);

-- 13-14: Rol anon no puede invocar directamente el hook
RESET ROLE;
SET LOCAL ROLE anon;
SELECT throws_ok(
  $sql$SELECT privado.custom_access_token_hook('{}'::jsonb);$sql$,
  '42501',
  NULL,
  'anon recibe 42501 al intentar ejecutar custom_access_token_hook'
);

SET LOCAL ROLE authenticated;
SELECT throws_ok(
  $sql$SELECT privado.custom_access_token_hook('{}'::jsonb);$sql$,
  '42501',
  NULL,
  'authenticated recibe 42501 al intentar ejecutar custom_access_token_hook'
);

RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
