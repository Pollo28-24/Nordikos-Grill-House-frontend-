-- ======================================================================================
-- TEST SUITE: f2n_cajas_pagos_y_antifraude.test.sql
-- OBJETIVO:   Verificar Fase 2 (Cajas configurables, Turnos obligatorios en todo cobro,
--             Arqueo Ciego inviolable, Split Bill / Pagos Mixtos, Descuentos, PIN de
--             Supervisor aislado en privado.pines_supervisor, libro mayor protegido e
--             invariantes de Advisors 0001/0006/0008/0011).
-- ======================================================================================

BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET search_path TO public, extensions, pg_catalog;

SELECT plan(53);

-- --------------------------------------------------------------------------------------
-- 0. FIXTURES SINTÉTICOS (cliente verificado ...0011 para pruebas de aislamiento)
-- --------------------------------------------------------------------------------------
INSERT INTO auth.users (
  instance_id, id, aud, role, email, encrypted_password,
  email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
  created_at, updated_at, is_sso_user, is_anonymous
)
VALUES (
  '00000000-0000-0000-0000-000000000000'::uuid,
  '00000000-0000-4000-a000-000000000011'::uuid,
  'authenticated',
  'authenticated',
  'cliente.f2n@nordikos-synthetic.test',
  '$2a$10$abcdefghijklmnopqrstuvABCDEFGHIJKLMNOPQRSTUVWXYZ01234',
  now(),
  '{"provider":"email","providers":["email"]}'::jsonb,
  '{"nombre_completo":"Cliente Fase2"}'::jsonb,
  now(),
  now(),
  false,
  false
)
ON CONFLICT (id) DO NOTHING;

CREATE TEMP TABLE _f2n_fx (tag text PRIMARY KEY, id_val bigint);
GRANT ALL ON TABLE _f2n_fx TO authenticated;

-- --------------------------------------------------------------------------------------
-- 1. INVARIANTES ESTRUCTURALES Y ADVISORS (0001, 0006, 0008, 0011)
-- --------------------------------------------------------------------------------------
SELECT is(
  (
    SELECT count(*)::int
    FROM pg_constraint c
    JOIN pg_class tbl ON tbl.oid = c.conrelid
    JOIN pg_namespace nsp ON nsp.oid = tbl.relnamespace
    WHERE c.contype = 'f'
      AND nsp.nspname IN ('public', 'privado')
      AND tbl.relname IN (
        'metodos_pago', 'cajas', 'turnos_caja', 'pagos_pedido',
        'categorias_movimiento_caja', 'movimientos_caja', 'descuentos_pedido',
        'orders', 'pines_supervisor'
      )
      AND NOT EXISTS (
        SELECT 1
        FROM pg_index i
        WHERE i.indrelid = c.conrelid
          AND i.indisvalid
          AND i.indpred IS NULL
          AND (i.indkey::smallint[])[0:(array_length(c.conkey, 1) - 1)] = c.conkey
      )
  ),
  0,
  'F2N-0001: cero FKs sin índice de cobertura en tablas financieras de Fase 2'
);

SELECT is(
  (
    SELECT count(*)::int
    FROM (
      SELECT schemaname, tablename, cmd, role_name
      FROM pg_policies p,
           LATERAL unnest(p.roles) AS role_name
      WHERE schemaname = 'public'
        AND permissive = 'PERMISSIVE'
      GROUP BY 1, 2, 3, 4
      HAVING count(*) > 1
    ) dup
  ),
  0,
  'F2N-0006: cero políticas permisivas duplicadas en esquema public'
);

SELECT is(
  (
    SELECT count(*)::int
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relkind = 'r'
      AND c.relrowsecurity = true
      AND NOT EXISTS (
        SELECT 1 FROM pg_policies p
        WHERE p.schemaname = 'public' AND p.tablename = c.relname
      )
  ),
  0,
  'F2N-0008: cero tablas con RLS habilitada sin política en public'
);

SELECT is(
  (
    SELECT count(*)::int
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname IN ('public', 'privado')
      AND p.prokind = 'f'
      AND (
        p.proconfig IS NULL
        OR NOT EXISTS (SELECT 1 FROM unnest(p.proconfig) cfg WHERE cfg LIKE 'search_path=%')
      )
  ),
  0,
  'F2N-0011: todas las funciones en public y privado tienen search_path fijado'
);

SELECT ok(
  NOT has_column_privilege('authenticated', 'public.turnos_caja', 'efectivo_esperado', 'SELECT')
  AND NOT has_column_privilege('authenticated', 'public.turnos_caja', 'total_ventas_efectivo', 'SELECT')
  AND NOT has_column_privilege('authenticated', 'public.turnos_caja', 'diferencia_efectivo', 'SELECT')
  AND NOT has_table_privilege('anon', 'public.turnos_caja', 'SELECT')
  AND NOT has_table_privilege('authenticated', 'privado.pines_supervisor', 'SELECT'),
  'F2N-SEC: authenticated no puede leer efectivo_esperado/totales teóricos en turnos_caja ni privado.pines_supervisor'
);

SELECT ok(
  NOT has_function_privilege('anon', 'public.abrir_turno_caja_v1(bigint, numeric, bigint)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.registrar_pago_orden_v1(bigint, jsonb, bigint)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.cerrar_turno_caja_v1(bigint, numeric, numeric, numeric, jsonb, text)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.configurar_pin_supervisor_v1(text, uuid)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.cancelar_orden_auditada_v1(bigint, text, boolean, uuid, text, bigint)', 'EXECUTE'),
  'F2N-SEC: anon sin permiso EXECUTE sobre ninguna RPC de Fase 2'
);

-- --------------------------------------------------------------------------------------
-- 2. AISLAMIENTO ESTRICTO DE ANON, CLIENTE, COCINERO Y PENDIENTE
-- --------------------------------------------------------------------------------------
SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-a000-000000000011', true);
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-a000-000000000011","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;

SELECT throws_ok($sql$SELECT public.abrir_turno_caja_v1(1, 500)$sql$, '42501', NULL, 'F2N cliente: abrir_turno_caja_v1 bloqueado con 42501');
SELECT throws_ok($sql$SELECT public.registrar_pago_orden_v1(1, '[{"metodo_pago_id":4,"monto":50}]'::jsonb)$sql$, '42501', NULL, 'F2N cliente: registrar_pago_orden_v1 bloqueado con 42501');
SELECT throws_ok($sql$SELECT public.obtener_arqueos_caja_v1()$sql$, '42501', NULL, 'F2N cliente: obtener_arqueos_caja_v1 bloqueado con 42501');
SELECT throws_ok($sql$SELECT public.obtener_resumen_ventas_v1()$sql$, '42501', NULL, 'F2N cliente: obtener_resumen_ventas_v1 bloqueado con 42501');
SELECT is((SELECT count(*)::int FROM public.cajas) + (SELECT count(*)::int FROM public.turnos_caja), 0, 'F2N cliente: 0 filas en cajas y turnos_caja');

SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-a000-000000000005', true);
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-a000-000000000005","role":"authenticated"}', true);
SELECT throws_ok($sql$SELECT public.abrir_turno_caja_v1(1, 500)$sql$, '42501', NULL, 'F2N cocinero: abrir_turno_caja_v1 bloqueado con 42501');
SELECT throws_ok($sql$SELECT public.aplicar_descuento_orden_v1(1, 'cortesia', 'Test', 'Test')$sql$, '42501', NULL, 'F2N cocinero: aplicar_descuento_orden_v1 bloqueado con 42501');

-- --------------------------------------------------------------------------------------
-- 3. PIN DE SUPERVISOR AISLADO Y GESTIÓN DE CAJAS (ADMIN / GERENTE)
-- --------------------------------------------------------------------------------------
SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-a000-000000000002', true);
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-a000-000000000002","role":"authenticated"}', true);

SELECT is(
  public.configurar_pin_supervisor_v1('12')->>'error_code',
  'INVALID_PIN_FORMAT',
  'F2N PIN: rechaza formato menor a 4 dígitos'
);

SELECT is(
  public.configurar_pin_supervisor_v1('4829')->>'status',
  'success',
  'F2N gerente: configura su propio PIN de supervisor en privado.pines_supervisor'
);

SELECT is(
  (public.estado_mi_pin_supervisor_v1()->>'tiene_pin')::boolean,
  true,
  'F2N gerente: estado_mi_pin_supervisor_v1 confirma tiene_pin = true sin exponer hash'
);

SELECT throws_ok(
  $sql$SELECT public.configurar_pin_supervisor_v1('9999', '00000000-0000-4000-a000-000000000001'::uuid)$sql$,
  '42501',
  NULL,
  'F2N gerente: no puede modificar el PIN de un admin (42501)'
);

SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-a000-000000000001', true);
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-a000-000000000001","role":"authenticated"}', true);

SELECT is(
  public.gestionar_caja_v1('crear', NULL, 'Caja Barra', 'BARRA-01', true)->>'status',
  'success',
  'F2N admin: puede crear nuevas cajas operativas configurables (BARRA-01)'
);

SELECT is(
  public.gestionar_caja_v1('crear', NULL, 'Caja Duplicada', 'caja-01', true)->>'error_code',
  'CAJA_CODE_DUPLICATE',
  'F2N admin: impide duplicar código de caja (case-insensitive)'
);

-- --------------------------------------------------------------------------------------
-- 4. MESERO (...0004): OBLIGATORIEDAD DE TURNO EN TODO COBRO + APERTURA + SPLIT BILL
-- --------------------------------------------------------------------------------------
SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-a000-000000000004', true);
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-a000-000000000004","role":"authenticated"}', true);

SELECT throws_ok($sql$SELECT public.gestionar_caja_v1('crear', NULL, 'Hack', 'HACK', true)$sql$, '42501', NULL, 'F2N mesero: gestionar_caja_v1 bloqueado con 42501');
SELECT throws_ok($sql$SELECT public.configurar_pin_supervisor_v1('1234')$sql$, '42501', NULL, 'F2N mesero: configurar_pin_supervisor_v1 bloqueado con 42501');
SELECT throws_ok($sql$SELECT public.obtener_arqueos_caja_v1()$sql$, '42501', NULL, 'F2N mesero: obtener_arqueos_caja_v1 bloqueado con 42501');
SELECT throws_ok($sql$SELECT public.obtener_resumen_ventas_v1()$sql$, '42501', NULL, 'F2N mesero: obtener_resumen_ventas_v1 bloqueado con 42501');

SELECT ok(
  (public.listar_supervisores_autorizadores_v1()->>'status') = 'success'
  AND jsonb_array_length(public.listar_supervisores_autorizadores_v1()->'supervisores') >= 1,
  'F2N mesero: listar_supervisores_autorizadores_v1 devuelve supervisores habilitados sin requerir SELECT a perfiles'
);

-- Crear orden de $500 (5x producto 101 @ $100 neto) antes de abrir turno
WITH ord AS (
  SELECT (public.orders_create_v1(
    NULL, 4, 1, NULL, 0,
    '[{"producto_id":101,"cantidad":5}]'::jsonb,
    'f2n-split-order-1', NULL, 'Mesa 7', NULL, NULL
  )->>'order_id')::bigint AS id_val
)
INSERT INTO _f2n_fx (tag, id_val)
SELECT 'split_ord', id_val FROM ord;

-- Opción A: intentar cobrar SIN turno abierto falla incluso con Tarjeta (id=5)
SELECT is(
  public.registrar_pago_orden_v1(
    (SELECT id_val FROM _f2n_fx WHERE tag = 'split_ord'),
    '[{"metodo_pago_id":5,"monto":500,"propina":0}]'::jsonb
  )->>'error_code',
  'SHIFT_REQUIRED',
  'F2N Opción A: cobrar con Tarjeta sin turno de caja abierto devuelve SHIFT_REQUIRED'
);

-- Abrir turno en CAJA-01 con $1,000.00
WITH turno AS (
  SELECT ((public.abrir_turno_caja_v1(1, 1000.00, 1)->'turno_caja')->>'id')::bigint AS id_val
)
INSERT INTO _f2n_fx (tag, id_val)
SELECT 'turno_mesero', id_val FROM turno;

SELECT is(
  public.abrir_turno_caja_v1(
    (SELECT id FROM public.cajas WHERE codigo = 'BARRA-01'),
    200.00
  )->>'error_code',
  'USER_ALREADY_HAS_OPEN_SHIFT',
  'F2N mesero: impide abrir un segundo turno simultáneo mientras tenga uno abierto'
);

-- Cajero (...0003) intenta abrir la misma CAJA-01 ya abierta -> CAJA_ALREADY_OPEN
SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-a000-000000000003', true);
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-a000-000000000003","role":"authenticated"}', true);
SELECT is(
  public.abrir_turno_caja_v1(1, 300.00)->>'error_code',
  'CAJA_ALREADY_OPEN',
  'F2N concurrencia: impide abrir CAJA-01 si ya existe una sesión abierta (CAJA_ALREADY_OPEN)'
);

-- Regresa mesero (...0004): verifica blind count en v_mi_turno_caja_actual y obtener_mi_turno_caja_actual_v1
SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-a000-000000000004', true);
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-a000-000000000004","role":"authenticated"}', true);

SELECT throws_ok(
  $sql$SELECT efectivo_esperado FROM public.turnos_caja WHERE id = (SELECT id_val FROM _f2n_fx WHERE tag = 'turno_mesero')$sql$,
  '42501',
  NULL,
  'F2N blind count: SELECT directo de efectivo_esperado en turnos_caja falla con 42501'
);

SELECT ok(
  ((public.obtener_mi_turno_caja_actual_v1()->'mi_turno')->>'id')::bigint = (SELECT id_val FROM _f2n_fx WHERE tag = 'turno_mesero')
  AND NOT ((public.obtener_mi_turno_caja_actual_v1()->'mi_turno') ? 'efectivo_esperado'),
  'F2N blind count: obtener_mi_turno_caja_actual_v1 devuelve turno activo omitiendo efectivo_esperado'
);

-- Cobro 1 (Split Bill parcial): $200 Efectivo recibido con billete de $500 + $20 propina -> cambio $280, estado 'parcial'
WITH p1 AS (
  SELECT public.registrar_pago_orden_v1(
    (SELECT id_val FROM _f2n_fx WHERE tag = 'split_ord'),
    '[{"metodo_pago_id":4,"monto":200,"propina":20,"monto_recibido":500,"numero_comensal":1}]'::jsonb
  ) AS res
)
SELECT ok(
  (SELECT (res->>'status') = 'success'
      AND (res->>'estado_pago') = 'parcial'
      AND (res->>'total_pagado')::numeric = 200.00
      AND (res->>'propina')::numeric = 20.00
      AND (res->>'total')::numeric = 520.00
      AND (res->>'cambio_total')::numeric = 280.00
      AND (res->>'saldo_pendiente')::numeric = 300.00
   FROM p1),
  'F2N Split Bill 1: cobro parcial $200 efectivo + $20 propina calcula cambio $280 y deja estado_pago = parcial'
);

-- Candado antifraude en 'parcial': mesero no puede agregar/ajustar ítems, cancelar ni usar legacy RPC
SELECT is(
  public.agregar_items_orden_v1((SELECT id_val FROM _f2n_fx WHERE tag = 'split_ord'), '[{"producto_id":101,"cantidad":1}]'::jsonb)->>'error_code',
  'ORDER_ALREADY_PAID',
  'F2N antifraude: mesero no puede agregar ítems cuando estado_pago = parcial'
);

SELECT is(
  public.cancelar_orden_v1((SELECT id_val FROM _f2n_fx WHERE tag = 'split_ord'), 'Intento fraude')->>'error_code',
  'ORDER_ALREADY_PAID',
  'F2N antifraude: mesero no puede cancelar orden parcial sin PIN de supervisor'
);

SELECT is(
  public.registrar_pago_orden_v1(
    (SELECT id_val FROM _f2n_fx WHERE tag = 'split_ord'),
    '[{"metodo_pago_id":5,"monto":350,"propina":0}]'::jsonb
  )->>'error_code',
  'OVERPAYMENT_NOT_ALLOWED',
  'F2N validación: rechaza sobrepago mayor al saldo pendiente ($350 > $300)'
);

-- Cobro 2 (Split Bill liquidación): $300 Tarjeta + $30 propina -> estado 'pagado'
WITH p2 AS (
  SELECT public.registrar_pago_orden_v1(
    (SELECT id_val FROM _f2n_fx WHERE tag = 'split_ord'),
    '[{"metodo_pago_id":5,"monto":300,"propina":30,"numero_comensal":2,"referencia_externa":"AUTH-9981"}]'::jsonb
  ) AS res
)
SELECT ok(
  (SELECT (res->>'status') = 'success'
      AND (res->>'estado_pago') = 'pagado'
      AND (res->>'total_pagado')::numeric = 500.00
      AND (res->>'propina')::numeric = 50.00
      AND (res->>'total')::numeric = 550.00
      AND (res->>'saldo_pendiente')::numeric = 0.00
   FROM p2),
  'F2N Split Bill 2: segundo pago $300 tarjeta + $30 propina liquida orden a pagado (total_pagado=500, propina=50)'
);

-- Libro mayor protegido: mesero no puede DELETE ni UPDATE directo en pagos_pedido
SELECT throws_ok(
  $sql$DELETE FROM public.pagos_pedido WHERE order_id = (SELECT id_val FROM _f2n_fx WHERE tag = 'split_ord')$sql$,
  '42501',
  NULL,
  'F2N ledger: DELETE directo sobre pagos_pedido falla con 42501'
);

-- --------------------------------------------------------------------------------------
-- 5. MOVIMIENTOS DE CAJA, DESCUENTOS CON PIN Y LOCKOUT + ARQUEO CIEGO CON FALTANTE
-- --------------------------------------------------------------------------------------
-- Gasto menor permitido sin supervisor (-$50 hielos)
SELECT is(
  public.registrar_movimiento_caja_v1(
    (SELECT id_val FROM _f2n_fx WHERE tag = 'turno_mesero'),
    (SELECT id FROM public.categorias_movimiento_caja WHERE nombre LIKE 'Insumo urgente%' LIMIT 1),
    50.00,
    'Bolsa de hielo urgente'
  )->>'status',
  'success',
  'F2N movimientos: egreso operativo sin autorización requerida se registra correctamente'
);

-- Retiro restringido sin PIN -> SUPERVISOR_REQUIRED
SELECT is(
  public.registrar_movimiento_caja_v1(
    (SELECT id_val FROM _f2n_fx WHERE tag = 'turno_mesero'),
    (SELECT id FROM public.categorias_movimiento_caja WHERE requiere_autorizacion_gerente = true LIMIT 1),
    100.00,
    'Retiro parcial prueba'
  )->>'error_code',
  'SUPERVISOR_REQUIRED',
  'F2N movimientos: retiro restringido exige autorización de supervisor'
);

-- Crear segunda orden abierta de $200 para probar descuento y PIN inválido persistido en auditoría
WITH ord2 AS (
  SELECT (public.orders_create_v1(
    NULL, 4, 1, NULL, 0,
    '[{"producto_id":101,"cantidad":2}]'::jsonb,
    'f2n-desc-order-2', NULL, 'Mesa 8', NULL, NULL
  )->>'order_id')::bigint AS id_val
)
INSERT INTO _f2n_fx (tag, id_val)
SELECT 'desc_ord', id_val FROM ord2;

-- PIN inválido devuelve error Y persiste intento en registros_auditoria (auditado como admin)
SELECT is(
  public.aplicar_descuento_orden_v1(
    (SELECT id_val FROM _f2n_fx WHERE tag = 'desc_ord'),
    'monto_fijo',
    'Cortesía prueba',
    'Error de prueba PIN',
    50.00,
    '00000000-0000-4000-a000-000000000002'::uuid,
    '0000'
  )->>'error_code',
  'INVALID_SUPERVISOR_PIN',
  'F2N PIN: intento con PIN erróneo devuelve INVALID_SUPERVISOR_PIN'
);

-- Con PIN válido del gerente ('4829') aplica descuento de $50 -> neto $150
WITH desc_ok AS (
  SELECT public.aplicar_descuento_orden_v1(
    (SELECT id_val FROM _f2n_fx WHERE tag = 'desc_ord'),
    'monto_fijo',
    'Cortesía parrilla',
    'Demora en tiempo de salida',
    50.00,
    '00000000-0000-4000-a000-000000000002'::uuid,
    '4829'
  ) AS res
)
SELECT ok(
  (SELECT (res->>'status') = 'success'
      AND (res->>'total_descuentos')::numeric = 50.00
      AND (res->>'total')::numeric = 150.00
   FROM desc_ok),
  'F2N descuentos: mesero con PIN válido de gerente aplica descuento $50 (total pasa a $150)'
);

-- Verificar que un descuento aplicado sobrevive a la edición de ítems (trigger recalculador)
SELECT is(
  (public.agregar_items_orden_v1(
    (SELECT id_val FROM _f2n_fx WHERE tag = 'desc_ord'),
    '[{"producto_id":101,"cantidad":1}]'::jsonb
  )->>'total')::numeric,
  250.00::numeric,
  'F2N trigger recálculo: agregar ítem ($100) preserva descuento previo ($300 - $50 = $250)'
);

-- Cancelar orden pagada con PIN de gerente ('4829') y reembolso en efectivo -> actualiza turno abierto
WITH canc_ok AS (
  SELECT public.cancelar_orden_auditada_v1(
    (SELECT id_val FROM _f2n_fx WHERE tag = 'split_ord'),
    'Cliente canceló por corte de luz',
    true,
    '00000000-0000-4000-a000-000000000002'::uuid,
    '4829',
    NULL
  ) AS res
)
SELECT ok(
  (SELECT (res->>'status') = 'success'
      AND (res->>'estado_pedido') = 'cancelado'
      AND (res->>'estado_pago') = 'reembolsado'
      AND (res->>'reembolso_efectivo')::numeric = 500.00
   FROM canc_ok),
  'F2N cancelación auditada: mesero con PIN de gerente cancela orden pagada y registra reembolso $500'
);

-- Cierre ciego del turno:
-- Esperado = Apertura($1000) + VentasEf($200) - Gasto($50) - ReembolsoEf($500) = $650.00
-- Mesero declara $600.00 -> debe quedar en 'cerrado_faltante' con diferencia -50.00
WITH cierre AS (
  SELECT (public.cerrar_turno_caja_v1(
    (SELECT id_val FROM _f2n_fx WHERE tag = 'turno_mesero'),
    600.00,
    300.00,
    0.00,
    '{"500": 1, "100": 1}'::jsonb,
    'Faltante de prueba controlado'
  )->'corte') AS res
)
SELECT ok(
  (SELECT (res->>'estado') = 'cerrado_faltante'
      AND (res->>'efectivo_esperado')::numeric = 650.00
      AND (res->>'efectivo_contado')::numeric = 600.00
      AND (res->>'diferencia_efectivo')::numeric = -50.00
      AND (res->>'total_reembolsos_efectivo')::numeric = 500.00
      AND (res->>'total_egresos_manuales')::numeric = 50.00
   FROM cierre),
  'F2N arqueo ciego: cierre recalcula $650 esperado vs $600 contado y sella cerrado_faltante (-50.00)'
);

-- Cierre duplicado -> SHIFT_ALREADY_CLOSED
SELECT is(
  public.cerrar_turno_caja_v1((SELECT id_val FROM _f2n_fx WHERE tag = 'turno_mesero'), 600.00)->>'error_code',
  'SHIFT_ALREADY_CLOSED',
  'F2N cierre: impide cerrar dos veces el mismo turno'
);

-- --------------------------------------------------------------------------------------
-- 6. VERIFICACIÓN GERENCIAL DE AUDITORÍA, ARQUEOS, VENTAS Y DETALLE FINANCIERO
-- --------------------------------------------------------------------------------------
SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-a000-000000000002', true);
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-a000-000000000002","role":"authenticated"}', true);

SELECT ok(
  (SELECT count(*)::int FROM public.registros_auditoria WHERE tabla = 'pines_supervisor' AND motivo LIKE '%PIN de supervisor incorrecto%') >= 1,
  'F2N auditoría: intento fallido de PIN quedó persistido en registros_auditoria (sin rollback silencioso)'
);

SELECT ok(
  (public.obtener_arqueos_caja_v1()->>'status') = 'success'
  AND jsonb_array_length(public.obtener_arqueos_caja_v1()->'arqueos') >= 1,
  'F2N gerente: obtener_arqueos_caja_v1 expone el historial completo de arqueos'
);

SELECT ok(
  (public.obtener_resumen_ventas_v1()->>'status') = 'success'
  AND ((public.obtener_resumen_ventas_v1()->'resumen_arqueos')->>'faltantes_count')::int >= 1,
  'F2N gerente: obtener_resumen_ventas_v1 consolida KPIs, métodos de pago y faltantes de arqueo'
);

SELECT ok(
  (public.obtener_detalle_financiero_orden_v1((SELECT id_val FROM _f2n_fx WHERE tag = 'split_ord'))->>'status') = 'success'
  AND jsonb_array_length(public.obtener_detalle_financiero_orden_v1((SELECT id_val FROM _f2n_fx WHERE tag = 'split_ord'))->'pagos') >= 3,
  'F2N detalle financiero: devuelve pagos de cobro + reembolsos ligados a la orden'
);

-- --------------------------------------------------------------------------------------
-- 7. PRUEBA DE LOCKOUT DE PIN TRAS 5 INTENTOS FALLIDOS
-- --------------------------------------------------------------------------------------
SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-a000-000000000004', true);
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-a000-000000000004","role":"authenticated"}', true);

-- Con el contador en 0 tras los usos válidos previos, 5 intentos fallidos consecutivos disparan SUPERVISOR_PIN_LOCKED
SELECT is(public.aplicar_descuento_orden_v1((SELECT id_val FROM _f2n_fx WHERE tag = 'desc_ord'), 'monto_fijo', 'L1', 'Test', 10, '00000000-0000-4000-a000-000000000002'::uuid, '0001')->>'error_code', 'INVALID_SUPERVISOR_PIN', 'F2N lockout intento 1');
SELECT is(public.aplicar_descuento_orden_v1((SELECT id_val FROM _f2n_fx WHERE tag = 'desc_ord'), 'monto_fijo', 'L2', 'Test', 10, '00000000-0000-4000-a000-000000000002'::uuid, '0002')->>'error_code', 'INVALID_SUPERVISOR_PIN', 'F2N lockout intento 2');
SELECT is(public.aplicar_descuento_orden_v1((SELECT id_val FROM _f2n_fx WHERE tag = 'desc_ord'), 'monto_fijo', 'L3', 'Test', 10, '00000000-0000-4000-a000-000000000002'::uuid, '0003')->>'error_code', 'INVALID_SUPERVISOR_PIN', 'F2N lockout intento 3');
SELECT is(public.aplicar_descuento_orden_v1((SELECT id_val FROM _f2n_fx WHERE tag = 'desc_ord'), 'monto_fijo', 'L4', 'Test', 10, '00000000-0000-4000-a000-000000000002'::uuid, '0004')->>'error_code', 'INVALID_SUPERVISOR_PIN', 'F2N lockout intento 4');
SELECT is(public.aplicar_descuento_orden_v1((SELECT id_val FROM _f2n_fx WHERE tag = 'desc_ord'), 'monto_fijo', 'L5', 'Test', 10, '00000000-0000-4000-a000-000000000002'::uuid, '0005')->>'error_code', 'INVALID_SUPERVISOR_PIN', 'F2N lockout intento 5 activa bloqueo');
SELECT is(
  public.aplicar_descuento_orden_v1((SELECT id_val FROM _f2n_fx WHERE tag = 'desc_ord'), 'monto_fijo', 'L6', 'Test', 10, '00000000-0000-4000-a000-000000000002'::uuid, '4829')->>'error_code',
  'SUPERVISOR_PIN_LOCKED',
  'F2N lockout: bloquea incluso el PIN correcto durante la ventana de seguridad tras 5 fallos'
);

RESET ROLE;
SELECT * FROM finish();
ROLLBACK;
