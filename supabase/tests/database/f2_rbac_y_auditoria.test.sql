BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET search_path TO public, extensions;

SELECT plan(21);

-- 1. Cero politicas dev_all_* remanentes en public
SELECT is(
  (SELECT count(*)::int FROM pg_policies WHERE schemaname = 'public' AND policyname LIKE 'dev_all_%'),
  0,
  'No quedan politicas dev_all_* en public'
);

-- 2. Cero alertas 0006 (politicas permisivas duplicadas por tabla/cmd/rol)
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
  'Cero politicas permisivas duplicadas (0006 = 0)'
);

-- 3. Cero tablas con RLS sin politica (0008 = 0)
SELECT is(
  (
    SELECT count(*)::int
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relrowsecurity
      AND NOT EXISTS (SELECT 1 FROM pg_policies p WHERE p.schemaname = 'public' AND p.tablename = c.relname)
  ),
  0,
  'Todas las tablas con RLS tienen politica (0008 = 0)'
);

-- 4. Cero funciones en public o privado con search_path mutable (0011 = 0)
SELECT is(
  (
    SELECT count(*)::int
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname IN ('public', 'privado')
      AND (p.proconfig IS NULL OR NOT ('search_path=""' = ANY(p.proconfig) OR 'search_path=' = ANY(p.proconfig)))
  ),
  0,
  'Todas las funciones en public y privado tienen search_path vacio'
);

-- 5. Cero FKs sin indice en eventos_pedido y registros_auditoria (0001 = 0)
SELECT is(
  (
    SELECT count(*)::int
    FROM pg_constraint con
    JOIN pg_class c ON c.oid = con.conrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relname IN ('eventos_pedido', 'registros_auditoria')
      AND con.contype = 'f'
      AND NOT EXISTS (
        SELECT 1 FROM pg_index i
        WHERE i.indrelid = con.conrelid AND i.indisvalid
          AND (i.indkey::smallint[])[0:array_length(con.conkey, 1)-1] = con.conkey
      )
  ),
  0,
  'Todas las FKs de auditoria tienen indice de cobertura'
);

-- 6. Nuevo usuario público en auth.users entra automáticamente como rol=cliente y activo=true (Etapa 2C)
INSERT INTO auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, raw_user_meta_data, created_at, updated_at, is_sso_user, is_anonymous
)
VALUES (
  '00000000-0000-0000-0000-000000000000'::uuid,
  '00000000-0000-4000-a000-000000000099'::uuid,
  'authenticated', 'authenticated', 'intruder@nordikos-synthetic.test',
  '$2a$10$abcdefghijklmnopqrstuvABCDEFGHIJKLMNOPQRSTUVWXYZ01234',
  now(), '{"name":"Auto Registro"}'::jsonb, now(), now(), false, false
);

SELECT is(
  (SELECT rol || ':' || activo::text FROM public.perfiles WHERE usuario_id = '00000000-0000-4000-a000-000000000099'),
  'cliente:true',
  'Trigger al_crear_usuario_auth asigna rol=cliente y activo=true a auto-registros públicos'
);

-- =========================================================================
-- PRUEBAS COMO USUARIO PENDIENTE / INACTIVO (...0006)
-- =========================================================================
SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-a000-000000000006', true);
SELECT set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-4000-a000-000000000006', 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;

-- 7. Usuario pendiente SI puede leer su propio perfil
SELECT is(
  (SELECT count(*)::int FROM public.perfiles),
  1,
  'Usuario pendiente solo ve su propio perfil'
);

-- 8. Usuario pendiente ve 0 filas en orders y clientes
SELECT is(
  (SELECT (SELECT count(*)::int FROM public.orders) + (SELECT count(*)::int FROM public.clientes)),
  0,
  'Usuario pendiente no puede leer orders ni clientes'
);

-- 9. Usuario pendiente NO puede ejecutar orders_create_v1 (42501)
SELECT throws_ok(
  $sql$SELECT public.orders_create_v1(NULL, 4, 1, NULL, 0, '[{"producto_id":101,"cantidad":1}]'::jsonb, 'f2-pend-order');$sql$,
  '42501',
  NULL,
  'Usuario pendiente bloqueado con 42501 al invocar orders_create_v1'
);

-- 10. Usuario pendiente NO puede ejecutar accept_order_request (42501)
SELECT throws_ok(
  $sql$SELECT public.accept_order_request(1, 4, NULL);$sql$,
  '42501',
  NULL,
  'Usuario pendiente bloqueado con 42501 al invocar accept_order_request'
);

-- =========================================================================
-- PRUEBAS COMO CAJERO (...0003)
-- =========================================================================
SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-a000-000000000003', true);
SELECT set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-4000-a000-000000000003', 'role', 'authenticated')::text, true);

-- 11. Cajero puede leer productos
SELECT ok(
  (SELECT count(*) FROM public.productos) > 0,
  'Cajero activo puede leer catalogo de productos'
);

-- 12. Cajero NO puede modificar precios de productos (0 filas afectadas por RLS)
UPDATE public.productos SET precio = 1 WHERE id = 101;
SELECT is(
  (SELECT precio::numeric FROM public.productos WHERE id = 101),
  110.00,
  'Cajero no puede alterar precios de public.productos'
);

-- 13. Cajero NO puede auto-escalarse a admin en public.perfiles (42501 tras revocacion F1-2B-M1)
SELECT throws_ok(
  $sql$UPDATE public.perfiles SET rol = 'admin' WHERE usuario_id = '00000000-0000-4000-a000-000000000003';$sql$,
  '42501',
  NULL,
  'Cajero recibe 42501 al intentar UPDATE directo en public.perfiles'
);

-- 14. Cajero NO puede leer registros_auditoria (solo admin/gerente)
SELECT is(
  (SELECT count(*)::int FROM public.registros_auditoria),
  0,
  'Cajero no puede leer public.registros_auditoria'
);

-- 15. Cajero SI puede crear orden via orders_create_v1 y el trigger registra evento en eventos_pedido
SELECT is(
  (public.orders_create_v1(NULL, 4, 1, NULL, 10, '[{"producto_id":101,"cantidad":1}]'::jsonb, 'f2-cajero-order'))->>'status',
  'success',
  'Cajero activo puede crear ordenes via orders_create_v1'
);

SELECT ok(
  EXISTS (
    SELECT 1 FROM public.eventos_pedido ep
    JOIN public.orders o ON o.id = ep.order_id
    WHERE o.client_request_id = 'f2-cajero-order'
      AND ep.tipo_evento = 'orden_creada'
      AND ep.actor_usuario_id = '00000000-0000-4000-a000-000000000003'
  ),
  'Trigger de orders registra evento orden_creada con actor_usuario_id del cajero'
);

-- 17. Cajero NO puede insertar directamente en registros_auditoria (append-only 42501)
SELECT throws_ok(
  $sql$INSERT INTO public.registros_auditoria (tabla, registro_id, accion) VALUES ('orders', '1', 'DELETE');$sql$,
  '42501',
  NULL,
  'INSERT directo en registros_auditoria bloqueado (append-only)'
);

-- =========================================================================
-- PRUEBAS COMO GERENTE (...0002) Y ADMIN (...0001)
-- =========================================================================
SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-a000-000000000002', true);
SELECT set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-4000-a000-000000000002', 'role', 'authenticated')::text, true);

-- 18. Gerente SI puede actualizar precio en productos y el trigger deja rastro en registros_auditoria
UPDATE public.productos SET precio = 115 WHERE id = 101;
SELECT ok(
  EXISTS (
    SELECT 1 FROM public.registros_auditoria
    WHERE tabla = 'productos'
      AND registro_id = '101'
      AND accion = 'UPDATE'
      AND actor_usuario_id = '00000000-0000-4000-a000-000000000002'
  ),
  'Gerente actualiza precio de producto y se registra auditoria inmutable con su actor_usuario_id'
);

-- 19. Gerente NO puede cambiar roles en perfiles (42501 tras revocacion F1-2B-M1)
SELECT throws_ok(
  $sql$UPDATE public.perfiles SET rol = 'cajero', activo = true WHERE usuario_id = '00000000-0000-4000-a000-000000000099';$sql$,
  '42501',
  NULL,
  'Gerente recibe 42501 al intentar modificar roles directamente en public.perfiles'
);

-- 20. Admin tampoco hace UPDATE directo por authenticated (escritura via Edge Function service_role)
SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-a000-000000000001', true);
SELECT set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-4000-a000-000000000001', 'role', 'authenticated')::text, true);
SELECT throws_ok(
  $sql$UPDATE public.perfiles SET rol = 'mesero', activo = true WHERE usuario_id = '00000000-0000-4000-a000-000000000099';$sql$,
  '42501',
  NULL,
  'Admin authenticated recibe 42501 en UPDATE directo de perfiles (gestion delegada a Edge Function)'
);

-- 21. El trigger proteger_ultimo_admin sigue impidiendo desactivar al ultimo admin con auth.uid() presente
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-a000-000000000001', true);
SELECT set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-4000-a000-000000000001', 'role', 'authenticated')::text, true);
SELECT throws_ok(
  $sql$UPDATE public.perfiles SET activo = false WHERE usuario_id = '00000000-0000-4000-a000-000000000001';$sql$,
  'P0001',
  NULL,
  'Trigger proteger_ultimo_admin impide desactivar al ultimo administrador activo'
);

RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
