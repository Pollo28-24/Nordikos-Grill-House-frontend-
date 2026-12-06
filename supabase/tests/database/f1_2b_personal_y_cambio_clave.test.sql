-- ======================================================================================
-- pgTAP TEST SUITE: Fase 1 Bloque 2 — MVP Etapa 2B (perfiles, trigger alta y clave)
-- Archivo: supabase/tests/database/f1_2b_personal_y_cambio_clave.test.sql
-- ======================================================================================

BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET search_path TO public, extensions;

SELECT plan(26);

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
  AND NOT has_function_privilege('anon', 'public.completar_primer_cambio_clave_v1()', 'EXECUTE')
  AND has_function_privilege('authenticated', 'public.completar_primer_cambio_clave_v1()', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.revocar_sesiones_usuario_v1(uuid)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.revocar_sesiones_usuario_v1(uuid)', 'EXECUTE')
  AND has_function_privilege('service_role', 'public.revocar_sesiones_usuario_v1(uuid)', 'EXECUTE'),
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
      'authenticated', 'authenticated', 'bad-coc@nordikos-synthetic.test',
      '$2a$10$abcdefghijklmnopqrstuvABCDEFGHIJKLMNOPQRSTUVWXYZ01234',
      now(),
      '{"origen_alta":"panel_admin","rol_inicial":"cocinero"}'::jsonb,
      '{"nombre_completo":"Intento Cocinero"}'::jsonb,
      now(), now(), false, false
    );
  $sql$,
  '22023',
  NULL,
  'F1-2B-M1: trigger bloquea crear rol cocinero desde panel_admin (22023)'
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
  'pendiente:personal:false:false',
  'F1-2B-M1: registro sin origen_alta sigue entrando como pendiente/false'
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

-- 8. Admin tampoco tiene UPDATE directo por authenticated sobre perfiles (solo vía Edge Function service_role)
SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-a000-000000000001', true);
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-a000-000000000001","role":"authenticated"}', true);

SELECT throws_ok(
  $sql$UPDATE public.perfiles SET rol = 'cajero' WHERE usuario_id = '00000000-0000-4000-a000-000000000081';$sql$,
  '42501',
  NULL,
  'F1-2B-M1: UPDATE directo incluso de admin authenticated falla con 42501'
);

-- 9. Cuenta pendiente/inactiva (...0084) y anon fallan con 42501 al invocar completar_primer_cambio_clave_v1()
SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-a000-000000000084', true);
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-a000-000000000084","role":"authenticated"}', true);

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

-- 10. Auditoría de UPDATE registra tipo_cuenta cuando cambia vía service_role/postgres
RESET ROLE;
UPDATE public.perfiles
SET tipo_cuenta = 'cliente', rol = 'pendiente', activo = false
WHERE usuario_id = '00000000-0000-4000-a000-000000000084';

SELECT ok(
  EXISTS (
    SELECT 1 FROM public.registros_auditoria
    WHERE tabla = 'perfiles'
      AND registro_id = '00000000-0000-4000-a000-000000000084'
      AND accion = 'UPDATE'
      AND datos_anteriores ->> 'tipo_cuenta' = 'personal'
      AND datos_nuevos ->> 'tipo_cuenta' = 'cliente'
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

SELECT * FROM finish();
ROLLBACK;
