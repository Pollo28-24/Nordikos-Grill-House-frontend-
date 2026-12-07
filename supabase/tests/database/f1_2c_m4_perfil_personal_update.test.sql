-- ======================================================================================
-- pgTAP TEST SUITE: Etapa 2C-4 — RPC segura actualizar_mi_perfil_personal_v1
-- Archivo: supabase/tests/database/f1_2c_m4_perfil_personal_update.test.sql
-- ======================================================================================

BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET search_path TO public, extensions;

SELECT plan(15);

-- 1. Invariante 0011=0 y privilegios de función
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
  'F1-2C-M4: todas las funciones mantienen search_path vacío (0011 = 0)'
);

SELECT ok(
  NOT has_function_privilege('anon', 'public.actualizar_mi_perfil_personal_v1(text, text)', 'EXECUTE')
  AND has_function_privilege('authenticated', 'public.actualizar_mi_perfil_personal_v1(text, text)', 'EXECUTE')
  AND has_function_privilege('service_role', 'public.actualizar_mi_perfil_personal_v1(text, text)', 'EXECUTE'),
  'F1-2C-M4: privilegios EXECUTE correctos (anon denegado, authenticated/service_role permitido)'
);

-- Semilla aislada para pruebas
INSERT INTO auth.users (id, instance_id, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, aud, role, created_at, updated_at)
VALUES
  ('a1111111-1111-4111-8111-111111111111', '00000000-0000-0000-0000-000000000000', 'm4_admin@test.local', 'hash', now(), '{"provider":"email","providers":["email"]}', '{"nombre_completo":"Admin Original"}', 'authenticated', 'authenticated', now(), now()),
  ('b2222222-2222-4222-8222-222222222222', '00000000-0000-0000-0000-000000000000', 'm4_mesero@test.local', 'hash', now(), '{"provider":"email","providers":["email"]}', '{"nombre_completo":"Mesero Original"}', 'authenticated', 'authenticated', now(), now()),
  ('c3333333-3333-4333-8333-333333333333', '00000000-0000-0000-0000-000000000000', 'm4_cliente@test.local', 'hash', now(), '{"provider":"email","providers":["email"]}', '{"nombre_completo":"Cliente M4"}', 'authenticated', 'authenticated', now(), now()),
  ('d4444444-4444-4444-8444-444444444444', '00000000-0000-0000-0000-000000000000', 'm4_inactivo@test.local', 'hash', now(), '{"provider":"email","providers":["email"]}', '{"nombre_completo":"Inactivo M4"}', 'authenticated', 'authenticated', now(), now());

INSERT INTO public.perfiles (usuario_id, tipo_cuenta, nombre_completo, email, telefono, rol, activo, debe_cambiar_clave)
VALUES
  ('a1111111-1111-4111-8111-111111111111', 'personal', 'Admin Original', 'm4_admin@test.local', NULL, 'admin', true, false),
  ('b2222222-2222-4222-8222-222222222222', 'personal', 'Mesero Original', 'm4_mesero@test.local', '9510001111', 'mesero', true, false),
  ('c3333333-3333-4333-8333-333333333333', 'cliente', 'Cliente M4', 'm4_cliente@test.local', '9510002222', 'cliente', true, false),
  ('d4444444-4444-4444-8444-444444444444', 'personal', 'Inactivo M4', 'm4_inactivo@test.local', NULL, 'cajero', false, false)
ON CONFLICT (usuario_id) DO UPDATE
SET tipo_cuenta = EXCLUDED.tipo_cuenta,
    nombre_completo = EXCLUDED.nombre_completo,
    email = EXCLUDED.email,
    telefono = EXCLUDED.telefono,
    rol = EXCLUDED.rol,
    activo = EXCLUDED.activo,
    debe_cambiar_clave = EXCLUDED.debe_cambiar_clave;

-- 2. Sin sesión (auth.uid NULL) rechazado con 42501
SELECT set_config('request.jwt.claims', '{}', true);
SELECT set_config('request.jwt.claim.sub', '', true);
SELECT throws_ok(
  $$SELECT public.actualizar_mi_perfil_personal_v1('Hacker', '9511112233')$$,
  '42501',
  NULL,
  'F1-2C-M4: rechaza ejecución sin sesión con 42501'
);

-- 3. Cliente e inactivo rechazados con 42501
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'c3333333-3333-4333-8333-333333333333', true);
SELECT throws_ok(
  $$SELECT public.actualizar_mi_perfil_personal_v1('Cliente Hack', '9511112233')$$,
  '42501',
  NULL,
  'F1-2C-M4: cuenta tipo cliente es rechazada con 42501'
);

SELECT set_config('request.jwt.claim.sub', 'd4444444-4444-4444-8444-444444444444', true);
SELECT throws_ok(
  $$SELECT public.actualizar_mi_perfil_personal_v1('Inactivo Hack', '9511112233')$$,
  '42501',
  NULL,
  'F1-2C-M4: personal inactivo es rechazado con 42501'
);

-- 4. Validaciones de entrada para staff activo (admin)
SELECT set_config('request.jwt.claim.sub', 'a1111111-1111-4111-8111-111111111111', true);

SELECT is(
  (public.actualizar_mi_perfil_personal_v1('A', '9511112233'))->>'error_code',
  'INVALID_NAME',
  'F1-2C-M4: rechaza nombre de 1 carácter con INVALID_NAME'
);

SELECT is(
  (public.actualizar_mi_perfil_personal_v1('Uriel Hernández', 'abc'))->>'error_code',
  'INVALID_PHONE',
  'F1-2C-M4: rechaza teléfono con formato inválido'
);

-- 5. Actualización válida agregando teléfono donde antes era NULL
SELECT is(
  (public.actualizar_mi_perfil_personal_v1('  Uriel Hernández  ', '  951 123 4567  '))->>'status',
  'success',
  'F1-2C-M4: admin activo puede actualizar nombre y agregar teléfono'
);

RESET ROLE;

SELECT results_eq(
  $$SELECT nombre_completo, telefono, rol, activo FROM public.perfiles WHERE usuario_id = 'a1111111-1111-4111-8111-111111111111'$$,
  $$VALUES ('Uriel Hernández'::text, '951 123 4567'::text, 'admin'::text, true)$$,
  'F1-2C-M4: nombre y teléfono persistidos preservando rol=admin y activo=true'
);

-- 6. Limpiar teléfono con NULL o cadena vacía funciona
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'a1111111-1111-4111-8111-111111111111', true);

SELECT is(
  (public.actualizar_mi_perfil_personal_v1('Uriel Nórdikos', ''))->>'status',
  'success',
  'F1-2C-M4: permite limpiar teléfono pasando cadena vacía'
);

RESET ROLE;

SELECT is(
  (SELECT telefono FROM public.perfiles WHERE usuario_id = 'a1111111-1111-4111-8111-111111111111'),
  NULL,
  'F1-2C-M4: teléfono quedó en NULL tras limpieza explícita'
);

-- 7. Personal activo (mesero) puede editar su propio perfil sin alterar al admin ni perder update revoke
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'b2222222-2222-4222-8222-222222222222', true);

SELECT is(
  (public.actualizar_mi_perfil_personal_v1('Carlos Mesero', '+52 951 555 0101'))->>'status',
  'success',
  'F1-2C-M4: mesero activo puede editar su propio nombre y teléfono'
);

SELECT throws_ok(
  $$UPDATE public.perfiles SET rol = 'admin' WHERE usuario_id = 'b2222222-2222-4222-8222-222222222222'$$,
  '42501',
  NULL,
  'F1-2C-M4: UPDATE directo sobre public.perfiles sigue bloqueado con 42501'
);

RESET ROLE;

SELECT results_eq(
  $$SELECT nombre_completo, telefono, rol FROM public.perfiles WHERE usuario_id = 'b2222222-2222-4222-8222-222222222222'$$,
  $$VALUES ('Carlos Mesero'::text, '+52 951 555 0101'::text, 'mesero'::text)$$,
  'F1-2C-M4: mesero actualizado preservando su rol original'
);

SELECT is(
  (SELECT nombre_completo FROM public.perfiles WHERE usuario_id = 'a1111111-1111-4111-8111-111111111111'),
  'Uriel Nórdikos',
  'F1-2C-M4: el mesero no alteró la fila del administrador'
);

SELECT * FROM finish();
ROLLBACK;
