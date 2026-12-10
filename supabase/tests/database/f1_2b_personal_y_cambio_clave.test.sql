-- ======================================================================================
-- pgTAP TEST SUITE: Fase 1 Bloque 2 — MVP Etapa 2B (perfiles, trigger alta y clave)
-- Archivo: supabase/tests/database/f1_2b_personal_y_cambio_clave.test.sql
-- ======================================================================================

BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET search_path TO public, extensions;

SELECT plan(44);

-- 1. Nuevas columnas e invariantes de esquema (0006=0, 0008=0, 0011=0)
SELECT ok(
  EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'perfiles' AND column_name = 'tipo_cuenta'
  )
  AND EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'perfiles' AND column_name = 'debe_cambiar_clave'
  )
  AND EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'perfiles' AND column_name = 'telefono'
  ),
  'F1-2B-M1: columnas tipo_cuenta, debe_cambiar_clave y telefono presentes en public.perfiles'
);

SELECT is(
  (
    SELECT count(*)::int
    FROM (
      SELECT tablename, cmd, role_name
      FROM pg_policies p, LATERAL unnest(p.roles) AS role_name
      WHERE p.schemaname = 'public' AND p.permissive = 'PERMISSIVE'
      GROUP BY tablename, cmd, role_name
      HAVING count(*) > 1
    ) dups
  ),
  0,
  'F1-2B-M1: cero políticas permisivas duplicadas (0006 = 0)'
);

SELECT is(
  (
    SELECT count(*)::int
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relrowsecurity
      AND NOT EXISTS (SELECT 1 FROM pg_policies p WHERE p.schemaname = 'public' AND p.tablename = c.relname)
  ),
  0,
  'F1-2B-M1: cero tablas con RLS sin políticas (0008 = 0)'
);

SELECT is(
  (
    SELECT count(*)::int
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname IN ('public', 'privado')
      AND p.prokind IN ('f', 'p')
      AND (p.proconfig IS NULL OR NOT ('search_path=""' = ANY(p.proconfig) OR 'search_path=' = ANY(p.proconfig)))
  ),
  0,
  'F1-2B-M1: todas las funciones en public y privado mantienen search_path vacío (0011 = 0)'
);

-- 2. Privilegios: authenticated NO tiene INSERT/UPDATE/DELETE en perfiles ni EXECUTE anon en RPC
SELECT ok(
  NOT has_table_privilege('authenticated', 'public.perfiles', 'INSERT')
  AND NOT has_table_privilege('authenticated', 'public.perfiles', 'UPDATE')
  AND NOT has_table_privilege('authenticated', 'public.perfiles', 'DELETE')
  AND has_table_privilege('authenticated', 'public.perfiles', 'SELECT')
  AND NOT has_table_privilege('anon', 'public.perfiles', 'SELECT')
  AND NOT has_table_privilege('anon', 'public.perfiles', 'INSERT')
  AND NOT has_table_privilege('anon', 'public.perfiles', 'UPDATE')
  AND NOT has_table_privilege('anon', 'public.perfiles', 'DELETE')
  AND NOT has_function_privilege('anon', 'public.completar_primer_cambio_clave_v1()', 'EXECUTE')
  AND has_function_privilege('authenticated', 'public.completar_primer_cambio_clave_v1()', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.revocar_sesiones_usuario_v1(uuid)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.revocar_sesiones_usuario_v1(uuid)', 'EXECUTE')
  AND has_function_privilege('service_role', 'public.revocar_sesiones_usuario_v1(uuid)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.admin_existe_email_perfil_v1(text)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.admin_existe_email_perfil_v1(text)', 'EXECUTE')
  AND has_function_privilege('service_role', 'public.admin_existe_email_perfil_v1(text)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.admin_gestionar_personal_v1(uuid, uuid, text, text, boolean)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.admin_gestionar_personal_v1(uuid, uuid, text, text, boolean)', 'EXECUTE')
  AND has_function_privilege('service_role', 'public.admin_gestionar_personal_v1(uuid, uuid, text, text, boolean)', 'EXECUTE'),
  'F1-2B-M1: escritura directa revocada en public.perfiles a authenticated y RPCs protegidas por rol'
);

-- 3. Admin existente (seed) conserva tipo_cuenta='personal', activo=true, debe_cambiar_clave=false
SELECT is(
  (SELECT rol || ':' || tipo_cuenta || ':' || activo::text || ':' || debe_cambiar_clave::text
   FROM public.perfiles WHERE usuario_id = '00000000-0000-4000-a000-000000000001'),
  'admin:personal:true:false',
  'F1-2B-M1: admin existente conserva acceso operativo intacto tras migración'
);

-- 4. Alta vía panel_admin con rol válido ('mesero') nace atómicamente activo y debe_cambiar_clave=true
INSERT INTO auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at, is_sso_user, is_anonymous
)
VALUES (
  '00000000-0000-0000-0000-000000000000'::uuid,
  '00000000-0000-4000-a000-000000000081'::uuid,
  'authenticated', 'authenticated', 'mesero-panel@nordikos-synthetic.test',
  '$2a$10$abcdefghijklmnopqrstuvABCDEFGHIJKLMNOPQRSTUVWXYZ01234',
  now(),
  '{"provider":"email","providers":["email"],"origen_alta":"panel_admin","rol_inicial":"mesero"}'::jsonb,
  '{"nombre_completo":"Mesero Nuevo","telefono":"9510001122"}'::jsonb,
  now(), now(), false, false
);

SELECT is(
  (SELECT rol || ':' || tipo_cuenta || ':' || activo::text || ':' || debe_cambiar_clave::text || ':' || COALESCE(telefono, '')
   FROM public.perfiles WHERE usuario_id = '00000000-0000-4000-a000-000000000081'),
  'mesero:personal:true:true:9510001122',
  'F1-2B-M1: trigger panel_admin crea mesero activo con debe_cambiar_clave=true y telefono'
);

SELECT ok(
  EXISTS (
    SELECT 1 FROM public.registros_auditoria
    WHERE tabla = 'perfiles'
      AND registro_id = '00000000-0000-4000-a000-000000000081'
      AND accion = 'INSERT'
      AND datos_nuevos ->> 'tipo_cuenta' = 'personal'
      AND datos_nuevos ->> 'rol' = 'mesero'
  ),
  'F1-2B-M1: trigger de auditoría de perfiles registra tipo_cuenta en INSERT'
);

-- 5. Alta vía panel_admin rechaza 'admin', 'cocinero', 'pendiente' e inválidos (22023)
SELECT throws_ok(
  $sql$
    INSERT INTO auth.users (
      instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
      raw_app_meta_data, raw_user_meta_data, created_at, updated_at, is_sso_user, is_anonymous
    )
    VALUES (
      '00000000-0000-0000-0000-000000000000'::uuid,
      '00000000-0000-4000-a000-000000000082'::uuid,
      'authenticated', 'authenticated', 'bad-admin@nordikos-synthetic.test',
      '$2a$10$abcdefghijklmnopqrstuvABCDEFGHIJKLMNOPQRSTUVWXYZ01234',
      now(),
      '{"origen_alta":"panel_admin","rol_inicial":"admin"}'::jsonb,
      '{"nombre_completo":"Intento Admin"}'::jsonb,
      now(), now(), false, false
    );
  $sql$,
  '22023',
  NULL,
  'F1-2B-M1: trigger bloquea crear rol admin desde panel_admin (22023)'
);

SELECT throws_ok(
  $sql$
    INSERT INTO auth.users (
      instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
      raw_app_meta_data, raw_user_meta_data, created_at, updated_at, is_sso_user, is_anonymous
    )
    VALUES (
      '00000000-0000-0000-0000-000000000000'::uuid,
      '00000000-0000-4000-a000-000000000083'::uuid,
      'authenticated', 'authenticated', 'bad-pend@nordikos-synthetic.test',
      '$2a$10$abcdefghijklmnopqrstuvABCDEFGHIJKLMNOPQRSTUVWXYZ01234',
      now(),
      '{"origen_alta":"panel_admin","rol_inicial":"pendiente"}'::jsonb,
      '{"nombre_completo":"Intento Pendiente"}'::jsonb,
      now(), now(), false, false
    );
  $sql$,
  '22023',
  NULL,
  'F1-2B-M1/F3-M3: trigger bloquea crear rol pendiente desde panel_admin (22023)'
);

-- 6. Registro público sin origen_alta sigue creando rol='pendiente', activo=false
INSERT INTO auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_user_meta_data, created_at, updated_at, is_sso_user, is_anonymous
)
VALUES (
  '00000000-0000-0000-0000-000000000000'::uuid,
  '00000000-0000-4000-a000-000000000084'::uuid,
  'authenticated', 'authenticated', 'signup-normal@nordikos-synthetic.test',
  '$2a$10$abcdefghijklmnopqrstuvABCDEFGHIJKLMNOPQRSTUVWXYZ01234',
  now(), '{"name":"Registro Publico"}'::jsonb, now(), now(), false, false
);

SELECT is(
  (SELECT rol || ':' || tipo_cuenta || ':' || activo::text || ':' || debe_cambiar_clave::text
   FROM public.perfiles WHERE usuario_id = '00000000-0000-4000-a000-000000000084'),
  'cliente:cliente:true:false',
  'F1-2C-M2: registro público sin origen_alta entra como cliente activo sin cambio de clave'
);

-- 6b. Alta en 2 pasos (como GoTrue auth.admin.createUser INSERT -> UPDATE app_metadata) y no resurrección posterior
INSERT INTO auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at, is_sso_user, is_anonymous
)
VALUES (
  '00000000-0000-0000-0000-000000000000'::uuid,
  '00000000-0000-4000-a000-000000000085'::uuid,
  'authenticated', 'authenticated', 'gotrue-2step@nordikos-synthetic.test',
  '$2a$10$abcdefghijklmnopqrstuvABCDEFGHIJKLMNOPQRSTUVWXYZ01234',
  now(),
  '{"provider":"email","providers":["email"]}'::jsonb,
  '{"nombre_completo":"Dos Pasos GoTrue"}'::jsonb,
  now(), now(), false, false
);

UPDATE auth.users
SET raw_app_meta_data = '{"provider":"email","providers":["email"],"origen_alta":"panel_admin","rol_inicial":"cajero"}'::jsonb
WHERE id = '00000000-0000-4000-a000-000000000085'::uuid;

SELECT is(
  (SELECT rol || ':' || tipo_cuenta || ':' || activo::text || ':' || debe_cambiar_clave::text
   FROM public.perfiles WHERE usuario_id = '00000000-0000-4000-a000-000000000085'),
  'cajero:personal:true:true',
  'F1-2B-M1: transición INSERT -> UPDATE app_metadata (GoTrue) promueve perfil de forma atómica'
);

-- Si el admin luego desactiva y cambia rol, un UPDATE posterior en auth.users NO resucita privilegios
UPDATE public.perfiles
SET activo = false, rol = 'mesero'
WHERE usuario_id = '00000000-0000-4000-a000-000000000085'::uuid;

UPDATE auth.users
SET last_sign_in_at = now(),
    raw_user_meta_data = '{"nombre_completo":"Editado"}'::jsonb,
    raw_app_meta_data = raw_app_meta_data || '{"nota":"relogin"}'::jsonb
WHERE id = '00000000-0000-4000-a000-000000000085'::uuid;

SELECT is(
  (SELECT rol || ':' || activo::text
   FROM public.perfiles WHERE usuario_id = '00000000-0000-4000-a000-000000000085'),
  'mesero:false',
  'F1-2B-M1: UPDATE posterior en auth.users no resucita rol ni estado activo tras edición administrativa'
);

-- 6c. Transición GoTrue INSERT -> UPDATE también rechaza rol_inicial 'admin' y 'cocinero' (22023)
INSERT INTO auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at, is_sso_user, is_anonymous
)
VALUES (
  '00000000-0000-0000-0000-000000000000'::uuid,
  '00000000-0000-4000-a000-000000000086'::uuid,
  'authenticated', 'authenticated', 'gotrue-2step-bad@nordikos-synthetic.test',
  '$2a$10$abcdefghijklmnopqrstuvABCDEFGHIJKLMNOPQRSTUVWXYZ01234',
  now(),
  '{"provider":"email","providers":["email"]}'::jsonb,
  '{"nombre_completo":"Dos Pasos Prohibido"}'::jsonb,
  now(), now(), false, false
);

SELECT throws_ok(
  $sql$
    UPDATE auth.users
    SET raw_app_meta_data = '{"provider":"email","providers":["email"],"origen_alta":"panel_admin","rol_inicial":"admin"}'::jsonb
    WHERE id = '00000000-0000-4000-a000-000000000086'::uuid;
  $sql$,
  '22023',
  NULL,
  'F1-2B-M1: transición UPDATE app_metadata bloquea rol_inicial admin (22023)'
);

SELECT throws_ok(
  $sql$
    UPDATE auth.users
    SET raw_app_meta_data = '{"provider":"email","providers":["email"],"origen_alta":"panel_admin","rol_inicial":"pendiente"}'::jsonb
    WHERE id = '00000000-0000-4000-a000-000000000086'::uuid;
  $sql$,
  '22023',
  NULL,
  'F1-2B-M1/F3-M3: transición UPDATE app_metadata bloquea rol_inicial pendiente (22023)'
);

-- Dejar un segundo usuario activo con debe_cambiar_clave=true para probar aislamiento multi-fila de completar_primer_cambio_clave_v1
UPDATE public.perfiles
SET activo = true, rol = 'cajero', debe_cambiar_clave = true
WHERE usuario_id = '00000000-0000-4000-a000-000000000085'::uuid;

-- 7. Pruebas de abuso como usuario autenticado (...0081 mesero nuevo)
SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-a000-000000000081', true);
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-a000-000000000081","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;

SELECT throws_ok(
  $sql$UPDATE public.perfiles SET rol = 'admin', activo = true, debe_cambiar_clave = false WHERE usuario_id = '00000000-0000-4000-a000-000000000081';$sql$,
  '42501',
  NULL,
  'F1-2B-M1: usuario autenticado recibe 42501 en UPDATE directo de rol/activo/debe_cambiar_clave'
);

SELECT throws_ok(
  $sql$UPDATE public.perfiles SET debe_cambiar_clave = false WHERE usuario_id = '00000000-0000-4000-a000-000000000081' RETURNING usuario_id;$sql$,
  '42501',
  NULL,
  'F1-2B-M1: UPDATE ... RETURNING directo sobre perfiles.debe_cambiar_clave falla con 42501'
);

SELECT throws_ok(
  $sql$UPDATE public.perfiles SET tipo_cuenta = 'cliente' WHERE usuario_id = '00000000-0000-4000-a000-000000000081';$sql$,
  '42501',
  NULL,
  'F1-2B-M1: UPDATE directo sobre perfiles.tipo_cuenta falla con 42501'
);

SELECT throws_ok(
  $sql$INSERT INTO public.perfiles (usuario_id, rol, activo) VALUES ('00000000-0000-4000-a000-000000000098', 'admin', true);$sql$,
  '42501',
  NULL,
  'F1-2B-M1: INSERT directo en public.perfiles falla con 42501'
);

SELECT throws_ok(
  $sql$DELETE FROM public.perfiles WHERE usuario_id = '00000000-0000-4000-a000-000000000081';$sql$,
  '42501',
  NULL,
  'F1-2B-M1: DELETE directo en public.perfiles como mesero falla con 42501'
);

-- RPC completar_primer_cambio_clave_v1() SÍ apaga debe_cambiar_clave únicamente en su fila
SELECT is(
  public.completar_primer_cambio_clave_v1()->>'status',
  'success',
  'F1-2B-M1: completar_primer_cambio_clave_v1 retorna success para usuario activo'
);

SELECT is(
  (SELECT debe_cambiar_clave FROM public.perfiles WHERE usuario_id = '00000000-0000-4000-a000-000000000081'),
  false,
  'F1-2B-M1: completar_primer_cambio_clave_v1 actualiza debe_cambiar_clave a false'
);

RESET ROLE;
SELECT is(
  (SELECT debe_cambiar_clave FROM public.perfiles WHERE usuario_id = '00000000-0000-4000-a000-000000000085'),
  true,
  'F1-2B-M1: completar_primer_cambio_clave_v1 no altera debe_cambiar_clave de otros usuarios'
);

-- 8. Admin tampoco tiene UPDATE ni DELETE directo por authenticated sobre perfiles (solo vía Edge Function service_role)
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-a000-000000000001', true);
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-a000-000000000001","role":"authenticated"}', true);

SELECT throws_ok(
  $sql$UPDATE public.perfiles SET rol = 'cajero' WHERE usuario_id = '00000000-0000-4000-a000-000000000081';$sql$,
  '42501',
  NULL,
  'F1-2B-M1: UPDATE directo incluso de admin authenticated falla con 42501'
);

SELECT throws_ok(
  $sql$DELETE FROM public.perfiles WHERE usuario_id = '00000000-0000-4000-a000-000000000081';$sql$,
  '42501',
  NULL,
  'F1-2B-M1: DELETE directo incluso de admin authenticated falla con 42501'
);

-- 9. Cuenta pendiente/inactiva (...0006) y anon fallan con 42501 al invocar completar_primer_cambio_clave_v1()
SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-a000-000000000006', true);
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-a000-000000000006","role":"authenticated"}', true);

SELECT throws_ok(
  $sql$SELECT public.completar_primer_cambio_clave_v1();$sql$,
  '42501',
  NULL,
  'F1-2B-M1: cuenta pendiente/inactiva recibe 42501 en completar_primer_cambio_clave_v1()'
);

RESET ROLE;
SELECT set_config('request.jwt.claim.sub', '', true);
SELECT set_config('request.jwt.claims', '{}', true);
SET LOCAL ROLE anon;

SELECT throws_ok(
  $sql$SELECT public.completar_primer_cambio_clave_v1();$sql$,
  '42501',
  NULL,
  'F1-2B-M1: anon recibe 42501 en completar_primer_cambio_clave_v1()'
);

SELECT throws_ok(
  $sql$SELECT count(*) FROM public.perfiles;$sql$,
  '42501',
  NULL,
  'F1-2B-M1: anon recibe 42501 al intentar SELECT directo sobre public.perfiles'
);

SELECT throws_ok(
  $sql$DELETE FROM public.perfiles WHERE usuario_id = '00000000-0000-4000-a000-000000000081';$sql$,
  '42501',
  NULL,
  'F1-2B-M1: anon recibe 42501 al intentar DELETE directo sobre public.perfiles'
);

-- 9b. completar_primer_cambio_clave_v1 también rechaza cuentas con tipo_cuenta = 'cliente'
RESET ROLE;
UPDATE public.perfiles
SET tipo_cuenta = 'cliente', rol = 'mesero', activo = true
WHERE usuario_id = '00000000-0000-4000-a000-000000000084';

SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-a000-000000000084', true);
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-a000-000000000084","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;

SELECT throws_ok(
  $sql$SELECT public.completar_primer_cambio_clave_v1();$sql$,
  '42501',
  NULL,
  'F1-2B-M1: cuenta tipo_cuenta=cliente recibe 42501 en completar_primer_cambio_clave_v1()'
);

-- 10. Auditoría de UPDATE registra tipo_cuenta cuando cambia vía service_role/postgres
RESET ROLE;
UPDATE public.perfiles
SET tipo_cuenta = 'personal', rol = 'pendiente', activo = false
WHERE usuario_id = '00000000-0000-4000-a000-000000000084';

SELECT ok(
  EXISTS (
    SELECT 1 FROM public.registros_auditoria
    WHERE tabla = 'perfiles'
      AND registro_id = '00000000-0000-4000-a000-000000000084'
      AND accion = 'UPDATE'
      AND datos_anteriores ->> 'tipo_cuenta' = 'cliente'
      AND datos_nuevos ->> 'tipo_cuenta' = 'personal'
  ),
  'F1-2B-M1: trigger de auditoría registra cambios de tipo_cuenta en UPDATE'
);

-- 11. Verificación de aislamiento cocinero (...0005) frente a tablas POS y RPCs
SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-a000-000000000005', true);
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-a000-000000000005","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;

SELECT is(
  (SELECT count(*)::int FROM public.clientes),
  0,
  'F1-2B-M1: cocinero sigue sin leer cartera de clientes'
);

SELECT is(
  (SELECT count(*)::int FROM public.registros_auditoria),
  0,
  'F1-2B-M1: cocinero sigue sin leer registros_auditoria'
);

SELECT throws_ok(
  $sql$SELECT public.orders_create_v1(NULL, 4, 1, NULL, 0, '[{"producto_id":101,"cantidad":1}]'::jsonb, 'f1-2b-coc-fail');$sql$,
  '42501',
  NULL,
  'F1-2B-M1: cocinero sigue bloqueado con 42501 en RPCs POS'
);

RESET ROLE;
SELECT set_config('request.jwt.claim.sub', '', true);
SELECT set_config('request.jwt.claims', '{}', true);

-- 12. revocar_sesiones_usuario_v1: borra solo sesiones/refresh tokens del usuario destino y rechaza NULL
INSERT INTO auth.sessions (id, user_id, created_at, updated_at)
VALUES
  ('11111111-1111-4111-8111-111111111181'::uuid, '00000000-0000-4000-a000-000000000081'::uuid, now(), now()),
  ('11111111-1111-4111-8111-111111111103'::uuid, '00000000-0000-4000-a000-000000000003'::uuid, now(), now());

INSERT INTO auth.refresh_tokens (instance_id, token, user_id, revoked, created_at, updated_at, session_id)
VALUES
  ('00000000-0000-0000-0000-000000000000'::uuid, 'tok-rev-0081', '00000000-0000-4000-a000-000000000081', false, now(), now(), '11111111-1111-4111-8111-111111111181'::uuid),
  ('00000000-0000-0000-0000-000000000000'::uuid, 'tok-keep-0003', '00000000-0000-4000-a000-000000000003', false, now(), now(), '11111111-1111-4111-8111-111111111103'::uuid);

SET LOCAL ROLE service_role;
SELECT is(
  public.revocar_sesiones_usuario_v1('00000000-0000-4000-a000-000000000081'::uuid)->>'deleted_sessions',
  '1',
  'F1-2B-M1: revocar_sesiones_usuario_v1 revoca la sesión del usuario destino como service_role'
);

RESET ROLE;
SELECT ok(
  (SELECT count(*) FROM auth.sessions WHERE user_id = '00000000-0000-4000-a000-000000000081'::uuid) = 0
  AND (SELECT count(*) FROM auth.refresh_tokens WHERE user_id = '00000000-0000-4000-a000-000000000081') = 0
  AND (SELECT count(*) FROM auth.sessions WHERE user_id = '00000000-0000-4000-a000-000000000003'::uuid) = 1
  AND (SELECT count(*) FROM auth.refresh_tokens WHERE user_id = '00000000-0000-4000-a000-000000000003') = 1,
  'F1-2B-M1: revocar_sesiones_usuario_v1 borra únicamente sesiones y tokens del destino sin tocar otros usuarios'
);

SELECT throws_ok(
  $sql$SELECT public.revocar_sesiones_usuario_v1(NULL);$sql$,
  '22023',
  NULL,
  'F1-2B-M1: revocar_sesiones_usuario_v1 rechaza NULL con 22023'
);

-- 13. admin_existe_email_perfil_v1: exacta case-insensitive, tolera '_' y no colisiona con wildcard LIKE
INSERT INTO auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at, is_sso_user, is_anonymous
)
VALUES
  ('00000000-0000-0000-0000-000000000000'::uuid, '00000000-0000-4000-a000-000000000087'::uuid, 'authenticated', 'authenticated', 'a1b@nordikos-synthetic.test', '$2a$10$abcdefghijklmnopqrstuvABCDEFGHIJKLMNOPQRSTUVWXYZ01234', now(), '{"origen_alta":"panel_admin","rol_inicial":"mesero"}'::jsonb, '{"nombre_completo":"A1B"}'::jsonb, now(), now(), false, false),
  ('00000000-0000-0000-0000-000000000000'::uuid, '00000000-0000-4000-a000-000000000088'::uuid, 'authenticated', 'authenticated', 'a2b@nordikos-synthetic.test', '$2a$10$abcdefghijklmnopqrstuvABCDEFGHIJKLMNOPQRSTUVWXYZ01234', now(), '{"origen_alta":"panel_admin","rol_inicial":"mesero"}'::jsonb, '{"nombre_completo":"A2B"}'::jsonb, now(), now(), false, false);

SET LOCAL ROLE service_role;
SELECT is(
  public.admin_existe_email_perfil_v1('a_b@nordikos-synthetic.test'),
  false,
  'F1-2B-M1: admin_existe_email_perfil_v1 tolera "_" sin falsa colisión contra a1b/a2b'
);

SELECT is(
  public.admin_existe_email_perfil_v1('  A1B@NORDIKOS-SYNTHETIC.TEST  '),
  true,
  'F1-2B-M1: admin_existe_email_perfil_v1 detecta duplicado exacto case-insensitive'
);

-- 14. admin_gestionar_personal_v1: protección último admin / self y rollback atómico ante fallo en auditoría
SELECT is(
  public.admin_gestionar_personal_v1(
    '00000000-0000-4000-a000-000000000001'::uuid,
    '00000000-0000-4000-a000-000000000001'::uuid,
    'cambiar_estado',
    NULL,
    false
  )->>'error_code',
  'SELF_DEACTIVATION_FORBIDDEN',
  'F1-2B-M1: admin_gestionar_personal_v1 bloquea autodesactivación'
);

SELECT is(
  public.admin_gestionar_personal_v1(
    '00000000-0000-4000-a000-000000000001'::uuid,
    '00000000-0000-4000-a000-000000000081'::uuid,
    'cambiar_rol',
    'cajero',
    NULL
  )->'usuario'->>'rol',
  'cajero',
  'F1-2B-M1: admin_gestionar_personal_v1 cambia rol del empleado'
);

SELECT ok(
  EXISTS (
    SELECT 1 FROM public.registros_auditoria
    WHERE tabla = 'perfiles'
      AND registro_id = '00000000-0000-4000-a000-000000000081'
      AND accion = 'UPDATE'
      AND actor_usuario_id = '00000000-0000-4000-a000-000000000001'::uuid
      AND datos_nuevos ->> 'accion_admin' = 'cambiar_rol'
  ),
  'F1-2B-M1: admin_gestionar_personal_v1 registra auditoría con actor explícito'
);

RESET ROLE;
INSERT INTO auth.sessions (id, user_id, created_at, updated_at)
VALUES ('11111111-1111-4111-8111-111111111182'::uuid, '00000000-0000-4000-a000-000000000081'::uuid, now(), now());

CREATE OR REPLACE FUNCTION pg_temp.fail_audit_on_0081()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.tabla = 'perfiles' AND NEW.accion = 'UPDATE' AND NEW.registro_id = '00000000-0000-4000-a000-000000000081' THEN
    RAISE EXCEPTION 'Simulated audit failure for atomic rollback test' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_tmp_fail_audit_0081 ON public.registros_auditoria;
CREATE TRIGGER trg_tmp_fail_audit_0081
  BEFORE INSERT ON public.registros_auditoria
  FOR EACH ROW EXECUTE FUNCTION pg_temp.fail_audit_on_0081();

SET LOCAL ROLE service_role;
SELECT throws_ok(
  $sql$SELECT public.admin_gestionar_personal_v1('00000000-0000-4000-a000-000000000001'::uuid, '00000000-0000-4000-a000-000000000081'::uuid, 'cambiar_estado', NULL, false);$sql$,
  'P0001',
  NULL,
  'F1-2B-M1: admin_gestionar_personal_v1 aborta si falla el registro en registros_auditoria'
);

RESET ROLE;
DROP TRIGGER IF EXISTS trg_tmp_fail_audit_0081 ON public.registros_auditoria;

SELECT ok(
  (SELECT activo FROM public.perfiles WHERE usuario_id = '00000000-0000-4000-a000-000000000081'::uuid) = true
  AND (SELECT count(*) FROM auth.sessions WHERE user_id = '00000000-0000-4000-a000-000000000081'::uuid) = 1,
  'F1-2B-M1: al abortar auditoría, perfiles conserva activo=true y auth.sessions sigue intacta'
);

SELECT * FROM finish();
ROLLBACK;
