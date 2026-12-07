BEGIN;

SELECT plan(34);

-- 1-5: Esquema, constraints e índices de F1-2C-M2
SELECT has_column('public', 'clientes', 'usuario_id', 'clientes.usuario_id existe');
SELECT has_column('public', 'clientes', 'referencias_habituales', 'clientes.referencias_habituales existe');
SELECT has_column('public', 'clientes', 'fecha_nacimiento', 'clientes.fecha_nacimiento existe');
SELECT has_column('public', 'clientes', 'puntos_disponibles', 'clientes.puntos_disponibles existe');
SELECT has_column('public', 'clientes', 'telefono_normalizado', 'clientes.telefono_normalizado existe');

SELECT has_index('public', 'clientes', 'uq_clientes_usuario_id', 'índice único uq_clientes_usuario_id existe');
SELECT has_index('public', 'clientes', 'uq_clientes_email_lower', 'índice único uq_clientes_email_lower existe');
SELECT has_index('public', 'clientes', 'uq_clientes_telefono_cuenta', 'índice único uq_clientes_telefono_cuenta existe');
SELECT has_index('public', 'clientes', 'uq_clientes_telefono_invitado', 'índice único uq_clientes_telefono_invitado existe');
SELECT has_index('public', 'order_requests', 'idx_order_requests_cliente_created', 'índice idx_order_requests_cliente_created existe');
SELECT has_index('public', 'orders', 'idx_orders_cliente_fecha', 'índice idx_orders_cliente_fecha existe');

SELECT has_function('privado', 'cliente_id_actual', ARRAY[]::text[], 'privado.cliente_id_actual existe');
SELECT has_function('public', 'actualizar_mi_perfil_cliente_v1', ARRAY['text', 'text', 'text', 'text', 'date'], 'actualizar_mi_perfil_cliente_v1 existe');

-- Datos de prueba sintéticos aislados en la transacción de pgTAP
DO $$
DECLARE
  v_uid_staff uuid := 'aaaaaaaa-0000-4000-a000-000000000001';
  v_uid_cli_a uuid := 'aaaaaaaa-0000-4000-a000-000000000002';
  v_uid_cli_b uuid := 'aaaaaaaa-0000-4000-a000-000000000003';
  v_uid_unconf uuid := 'aaaaaaaa-0000-4000-a000-000000000004';
  v_orphan_id bigint;
BEGIN
  -- Cliente histórico huérfano previo con email conocido y orden/solicitud histórica
  INSERT INTO public.clientes (nombre, telefono, email, direccion, referencias_habituales)
  VALUES ('Cliente Previo Verificado', '9518887701', 'previo.2c2@nordikos-synthetic.test', 'Calle Previa #10', 'Portón café')
  RETURNING id INTO v_orphan_id;

  INSERT INTO public.order_requests (
    cliente_id, request_code, estado, total, tipo_servicio_id, metodo_pago_id
  ) VALUES (
    v_orphan_id, 'REQ-TEST-2C2-A', 'pending', 135.00, 2, 4
  );

  -- Otro cliente huérfano SOLO con teléfono (sin email) que NO debe ser robado al registrarse con ese teléfono
  INSERT INTO public.clientes (nombre, telefono, email, direccion)
  VALUES ('Victima Telefono Sin Email', '9518887799', NULL, 'Calle Secreta 999');

  -- 1) Alta administrativa por panel_admin debe seguir siendo tipo_cuenta = 'personal'
  INSERT INTO auth.users (
    instance_id, id, aud, role, email, encrypted_password,
    email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
    created_at, updated_at, is_sso_user, is_anonymous
  ) VALUES (
    '00000000-0000-0000-0000-000000000000'::uuid,
    v_uid_staff, 'authenticated', 'authenticated',
    'staff.2c2@nordikos-synthetic.test',
    '$2a$10$abcdefghijklmnopqrstuvABCDEFGHIJKLMNOPQRSTUVWXYZ01234',
    now(),
    '{"provider":"email","providers":["email"],"origen_alta":"panel_admin","rol_inicial":"mesero"}'::jsonb,
    '{"nombre_completo":"Mesero 2C2","telefono":"9518887700"}'::jsonb,
    now(), now(), false, false
  );

  -- 2) Signup público sin confirmar correo: perfil = 'cliente' pero NO vincula cliente huérfano
  INSERT INTO auth.users (
    instance_id, id, aud, role, email, encrypted_password,
    email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
    created_at, updated_at, is_sso_user, is_anonymous
  ) VALUES (
    '00000000-0000-0000-0000-000000000000'::uuid,
    v_uid_unconf, 'authenticated', 'authenticated',
    'previo.2c2@nordikos-synthetic.test',
    '$2a$10$abcdefghijklmnopqrstuvABCDEFGHIJKLMNOPQRSTUVWXYZ01234',
    NULL,
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{"nombre_completo":"Intento Sin Confirmar","telefono":"9518887799"}'::jsonb,
    now(), now(), false, false
  );

  -- 3) Signup público de Cliente A que confirma OTP sobre email previo.2c2...
  --    Primero insertamos a un usuario nuevo A con un correo libre o simulamos confirmación sobre un usuario distinto:
  --    Eliminamos temporalmente v_uid_unconf? No, usemos otro usuario v_uid_cli_a y lo probaremos aparte; primero verificamos v_uid_unconf abajo.
END $$;

-- 14: Staff panel_admin sigue creando personal activo con debe_cambiar_clave = true y SIN fila en clientes
SELECT results_eq(
  $$SELECT tipo_cuenta, rol, activo, debe_cambiar_clave FROM public.perfiles WHERE usuario_id = 'aaaaaaaa-0000-4000-a000-000000000001'$$,
  $$VALUES ('personal'::text, 'mesero'::text, true, true)$$,
  'Alta panel_admin sigue creando personal con onboarding obligatorio'
);

SELECT is(
  (SELECT count(*)::int FROM public.clientes WHERE usuario_id = 'aaaaaaaa-0000-4000-a000-000000000001'),
  0,
  'Alta panel_admin no crea registro en clientes'
);

-- 16-17: Cuenta pública sin confirmar correo queda cliente en perfiles PERO NO roba el cliente huérfano previo
SELECT results_eq(
  $$SELECT tipo_cuenta, rol, activo, debe_cambiar_clave FROM public.perfiles WHERE usuario_id = 'aaaaaaaa-0000-4000-a000-000000000004'$$,
  $$VALUES ('cliente'::text, 'cliente'::text, true, false)$$,
  'Signup público nace como rol cliente sin cambio obligatorio de clave'
);

SELECT is(
  (SELECT usuario_id FROM public.clientes WHERE lower(email) = 'previo.2c2@nordikos-synthetic.test'),
  NULL::uuid,
  'Anti-takeover: correo sin confirmar NO vincula fila previa de public.clientes'
);

-- 18-19: Confirmar OTP de v_uid_unconf vincula el cliente previo por email y NO vincula al de teléfono ajeno
UPDATE auth.users
SET email_confirmed_at = now()
WHERE id = 'aaaaaaaa-0000-4000-a000-000000000004';

SELECT is(
  (SELECT usuario_id FROM public.clientes WHERE lower(email) = 'previo.2c2@nordikos-synthetic.test'),
  'aaaaaaaa-0000-4000-a000-000000000004'::uuid,
  'Al confirmar email_confirmed_at se vincula automáticamente fila previa con mismo email'
);

SELECT is(
  (SELECT usuario_id FROM public.clientes WHERE telefono_normalizado = '9518887799'),
  NULL::uuid,
  'Anti-takeover: aunque v_uid_unconf puso teléfono 9518887799 en metadata, NO roba la ficha de otro cliente'
);

-- Crear Cliente B confirmado intentando registrarse con el teléfono de la víctima (sin email) -> crea SU PROPIA ficha, NO roba
DO $$
BEGIN
  INSERT INTO auth.users (
    instance_id, id, aud, role, email, encrypted_password,
    email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
    created_at, updated_at, is_sso_user, is_anonymous
  ) VALUES (
    '00000000-0000-0000-0000-000000000000'::uuid,
    'aaaaaaaa-0000-4000-a000-000000000003'::uuid,
    'authenticated', 'authenticated',
    'cliente.b.2c2@nordikos-synthetic.test',
    '$2a$10$abcdefghijklmnopqrstuvABCDEFGHIJKLMNOPQRSTUVWXYZ01234',
    now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{"nombre_completo":"Cliente B","telefono":"9518887799"}'::jsonb,
    now(), now(), false, false
  );
END $$;

SELECT is(
  (SELECT count(*)::int FROM public.clientes WHERE usuario_id = 'aaaaaaaa-0000-4000-a000-000000000003'),
  1,
  'Cliente B obtiene su propia ficha verificada sin colisionar ni robar fila huérfana por teléfono'
);

SELECT is(
  (SELECT nombre::text FROM public.clientes WHERE telefono_normalizado = '9518887799' AND usuario_id IS NULL),
  'Victima Telefono Sin Email',
  'La ficha huérfana previa sin email permanece intacta (usuario_id IS NULL)'
);

-- Sembrar órdenes aceptadas para ambos clientes para probar aislamiento RLS
DO $$
DECLARE
  v_cli_a bigint;
  v_cli_b bigint;
  v_ord_a bigint;
  v_ord_b bigint;
  v_item_a bigint;
  v_item_b bigint;
  v_req_b bigint;
  v_req_item_b bigint;
BEGIN
  SELECT id INTO v_cli_a FROM public.clientes WHERE usuario_id = 'aaaaaaaa-0000-4000-a000-000000000004';
  SELECT id INTO v_cli_b FROM public.clientes WHERE usuario_id = 'aaaaaaaa-0000-4000-a000-000000000003';

  INSERT INTO public.order_requests (cliente_id, request_code, estado, total, tipo_servicio_id, metodo_pago_id)
  VALUES (v_cli_b, 'REQ-TEST-2C2-B', 'pending', 155.00, 1, 5)
  RETURNING id INTO v_req_b;

  INSERT INTO public.order_request_items (request_id, producto_id, nombre_producto, cantidad, precio_unitario, total)
  VALUES (v_req_b, 102, 'Hamburguesa Vikinga Doble', 1, 155.00, 155.00)
  RETURNING id INTO v_req_item_b;

  INSERT INTO public.order_request_item_modificadores (request_item_id, modificador_id, nombre_modificador, cantidad, precio_unitario)
  VALUES (v_req_item_b, 3, 'Carne extra', 1, 20.00);

  INSERT INTO public.orders (cliente_id, total, estado_pedido, estado_pago, metodo_pago_id, tipo_servicio_id, client_request_id)
  VALUES (v_cli_a, 135.00, 'entregado', 'pagado', 4, 2, 'REQ-TEST-2C2-A')
  RETURNING id INTO v_ord_a;

  INSERT INTO public.order_items (order_id, producto_id, nombre_producto, cantidad, precio_unitario, total)
  VALUES (v_ord_a, 101, 'Hamburguesa Nórdica Clásica', 1, 135.00, 135.00)
  RETURNING id INTO v_item_a;

  INSERT INTO public.order_item_modificadores (order_item_id, modificador_id, nombre_modificador, cantidad, precio_unitario)
  VALUES (v_item_a, 3, 'Carne extra', 1, 20.00);

  INSERT INTO public.orders (cliente_id, total, estado_pedido, estado_pago, metodo_pago_id, tipo_servicio_id, client_request_id)
  VALUES (v_cli_b, 155.00, 'confirmado', 'pendiente', 5, 1, 'REQ-TEST-2C2-B')
  RETURNING id INTO v_ord_b;

  INSERT INTO public.order_items (order_id, producto_id, nombre_producto, cantidad, precio_unitario, total)
  VALUES (v_ord_b, 102, 'Hamburguesa Vikinga Doble', 1, 155.00, 155.00)
  RETURNING id INTO v_item_b;
END $$;

-- Contexto Cliente A (authenticated con rol = 'cliente')
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'aaaaaaaa-0000-4000-a000-000000000004', true);
SELECT set_config('request.jwt.claim.role', 'authenticated', true);

-- 22-27: Separación estricta staff vs cliente + aislamiento RLS SELECT de Cliente A
SELECT is(privado.es_staff_activo(), false, 'Cliente NO pasa privado.es_staff_activo()');
SELECT is(privado.tiene_rol(ARRAY['admin', 'gerente', 'cajero', 'mesero', 'cocinero']), false, 'Cliente NO pasa privado.tiene_rol de staff');

SELECT throws_ok(
  $$SELECT public.admin_obtener_costos_catalogo_v1()$$,
  '42501',
  NULL,
  'Cliente NO puede ejecutar admin_obtener_costos_catalogo_v1'
);

SELECT is(
  (SELECT count(*)::int FROM public.clientes),
  1,
  'Cliente A solo ve su propia fila en public.clientes'
);

SELECT results_eq(
  $$SELECT request_code::text FROM public.order_requests ORDER BY request_code$$,
  $$VALUES ('REQ-TEST-2C2-A'::text)$$,
  'Cliente A solo ve su propia solicitud en order_requests'
);

SELECT results_eq(
  $$SELECT client_request_id::text FROM public.orders ORDER BY id$$,
  $$VALUES ('REQ-TEST-2C2-A'::text)$$,
  'Cliente A solo ve su propia orden en orders (cero órdenes ajenas)'
);

-- 28: Cliente A edita su perfil vía RPC actualizar_mi_perfil_cliente_v1 y NO sobrescribe su dirección en create_public_order_request_v1
SELECT is(
  (public.actualizar_mi_perfil_cliente_v1('Cliente A Editado', '9517771122', 'Av. Habitual #100', 'Frente al parque', DATE '1995-05-15'))->>'status',
  'success',
  'Cliente A actualiza su perfil vía RPC seguro'
);

SELECT is(
  (public.actualizar_mi_perfil_cliente_v1('Cliente A Duplicado', '9518887799', 'Otra', NULL, NULL))->>'error_code',
  'PHONE_ALREADY_REGISTERED',
  'actualizar_mi_perfil_cliente_v1 rechaza teléfono perteneciente a otra cuenta registrada (Cliente B)'
);

-- Cliente A hace pedido delivery con dirección temporal y GPS fresco -> NO sobrescribe su dirección habitual ni guarda lat/lng en clientes
SELECT is(
  (public.create_public_order_request_v1(
    '{"nombre":"Cliente A Editado","telefono":"9517771122"}'::jsonb,
    3, NULL, 'Oficina Temporal #5', 'Piso 2', NULL, 4,
    '{"latitude":17.07111,"longitude":-96.71222,"accuracy":8}'::jsonb,
    '[{"producto_id":101,"cantidad":1}]'::jsonb
  ))->>'status',
  'success',
  'Cliente A crea solicitud autenticado vinculada a su cliente_id'
);

RESET ROLE;

SELECT is(
  (SELECT direccion FROM public.clientes WHERE usuario_id = 'aaaaaaaa-0000-4000-a000-000000000004'),
  'Av. Habitual #100',
  'create_public_order_request_v1 preserva dirección habitual existente de cliente autenticado'
);

SELECT is(
  (SELECT count(*)::int FROM public.order_requests WHERE cliente_id = (SELECT id FROM public.clientes WHERE usuario_id = 'aaaaaaaa-0000-4000-a000-000000000004') AND latitude = 17.07111),
  1,
  'GPS capturado en delivery se guarda en order_requests asociado al cliente_id autenticado'
);

-- 33: Invitado anónimo con el mismo teléfono de una cuenta registrada NO contamina la cuenta ni falla con 23505
SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claim.sub', '', true);
SELECT set_config('request.jwt.claim.role', 'anon', true);

SELECT is(
  (public.create_public_order_request_v1(
    '{"nombre":"Invitado Mismo Tel","telefono":"9517771122","email":"previo.2c2@nordikos-synthetic.test"}'::jsonb,
    2, NULL, NULL, NULL, NULL, 4, NULL,
    '[{"producto_id":101,"cantidad":1}]'::jsonb
  ))->>'status',
  'success',
  'Invitado anon con teléfono/correo de cuenta registrada crea pedido aislado sin 23505'
);

RESET ROLE;

SELECT is(
  (SELECT count(*)::int FROM public.order_requests WHERE cliente_id = (SELECT id FROM public.clientes WHERE usuario_id = 'aaaaaaaa-0000-4000-a000-000000000004')),
  2,
  'Pedido del invitado anon NO entra al historial ni altera la cuenta registrada (sigue con exactamente sus 2 solicitudes)'
);

SELECT * FROM finish();
ROLLBACK;
