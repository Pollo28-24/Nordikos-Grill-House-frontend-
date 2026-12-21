-- =============================================================================
-- catalogo_pendiente.sql — NO EJECUTADO AUTOMÁTICAMENTE
-- Requiere revisión y criterio del administrador de Nórdikos Grill House.
-- Cada sentencia viene comentada con el ID, el valor actual verificado y la propuesta.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. INCONSISTENCIAS COMERCIALES / DE MARCA (PRIORIDAD ALTA)
-- -----------------------------------------------------------------------------
-- ID 73 | actual: nombre = 'Coca', descripcion = 'PEÑAFIEL' ($30)
-- Propuesta: aclarar si es Coca-Cola o Peñafiel y corregir descripción.
-- UPDATE public.productos SET nombre = 'Coca-Cola', descripcion = 'Refresco Coca-Cola.' WHERE id = 73;

-- ID 90 | actual: nombre = 'Café Americano' ($35), descripcion = 'Café soluble'
-- vs ID 115 | actual: nombre = 'Café soluble' ($25), descripcion = ''
-- Propuesta: diferenciar qué incluye cada uno (tamaño, preparación o grano).
-- UPDATE public.productos SET descripcion = 'Café americano caliente.' WHERE id = 90;

-- ID 72 | actual: nombre = 'Refrescos' ($25), descripcion = 'Refrescos de cola'
-- Propuesta: indicar sabores/marcas disponibles o convertir a variantes.
-- UPDATE public.productos SET descripcion = 'Refrescos embotellados (consulta sabores).' WHERE id = 72;

-- -----------------------------------------------------------------------------
-- 2. CATEGORÍAS AMBIGUAS (OPCIONAL)
-- -----------------------------------------------------------------------------
-- Categoría ID 4 ('Hamburguesas Artesanales') vs ID 5 ('Hamburguesas Especialidad')
-- Propuesta: decidir si se fusionan en 'Hamburguesas' o se mantiene la división con subtítulo claro.
-- UPDATE public.productos SET categoria_id = 4 WHERE categoria_id = 5;
-- UPDATE public.categorias SET visible = false WHERE id = 5;

-- -----------------------------------------------------------------------------
-- 3. ABREVIATURAS Y REDACCIÓN INTERNA (CONFIRMAR ANTES DE CAMBIAR)
-- -----------------------------------------------------------------------------
-- ID 44 | actual: 'Ham. Extra Tocino' -> propuesto: 'Hamburguesa Extra Tocino'
-- UPDATE public.productos SET nombre = 'Hamburguesa Extra Tocino' WHERE id = 44;

-- ID 50 | actual: 'H. Española' -> propuesto: 'Hamburguesa Española'
-- UPDATE public.productos SET nombre = 'Hamburguesa Española' WHERE id = 50;

-- ID 68 | actual: '3 H. Piña Asada más 2 Papas Cheddar' -> propuesto: '3 Hamburguesas Piña Asada + 2 Papas Cheddar'
-- UPDATE public.productos SET nombre = '3 Hamburguesas Piña Asada + 2 Papas Cheddar' WHERE id = 68;

-- ID 69 | actual: '2 H. Norteñas + Nuggets + Papas + Aros' -> propuesto: '2 Hamburguesas Norteñas + Nuggets + Papas + Aros'
-- UPDATE public.productos SET nombre = '2 Hamburguesas Norteñas + Nuggets + Papas + Aros' WHERE id = 69;

-- ID 81 | actual: 'Cervezas Elige' -> propuesto: 'Cervezas'
-- UPDATE public.productos SET nombre = 'Cervezas' WHERE id = 81;

-- ID 106 | actual: 'Jarra agua media' -> propuesto: 'Media jarra de agua'
-- UPDATE public.productos SET nombre = 'Media jarra de agua' WHERE id = 106;

-- ID 109 | actual: 'De aguja de res' -> propuesto: 'Baguette de aguja de res' (confirmar tipo de platillo)
-- UPDATE public.productos SET nombre = 'Baguette de aguja de res' WHERE id = 109;

-- -----------------------------------------------------------------------------
-- 4. FOTO CON ENCUADRE INCORRECTO REPORTADA
-- -----------------------------------------------------------------------------
-- ID 108 | 'Base suero' -> reemplazar imagen en /products (actual muestra una camisa).

-- -----------------------------------------------------------------------------
-- 5. PRODUCTOS VISIBLES SIN FOTO (18 productos — cargar desde /products)
-- -----------------------------------------------------------------------------
-- ID 55  | Papas Cheddar
-- ID 56  | Papas Preparadas
-- ID 73  | Coca
-- ID 77  | Tisana
-- ID 93  | Malteada de Fresa
-- ID 94  | Malteada de Chocolate
-- ID 95  | Vaso de Agua Mineral
-- ID 96  | Jarra de Agua
-- ID 99  | Piña Colada
-- ID 101 | Daiquiri de Fresa Piña
-- ID 103 | Pay de Queso
-- ID 105 | Mezcal
-- ID 106 | Jarra agua media
-- ID 111 | Texana
-- ID 113 | Papas Nórdicas
-- ID 114 | Baguette de Salami
-- ID 115 | Café soluble
-- ID 117 | Botella de agua

-- -----------------------------------------------------------------------------
-- 6. PRODUCTOS CON DESCRIPCIÓN VACÍA O NULL (39 tras limpiar duplicado de ID 88)
-- Completar desde /products si deseas mostrar ingredientes al cliente:
-- IDs: 44, 45, 51, 52, 53, 54, 55, 57, 64, 67, 68, 69, 70, 74, 77, 78, 79,
--      80, 81, 82, 83, 88, 89, 91, 92, 93, 94, 95, 96, 99, 103, 105, 106,
--      109, 114, 115, 116, 117, 118
-- -----------------------------------------------------------------------------

-- -----------------------------------------------------------------------------
-- 7. HORARIOS OFICIALES EN configuracion_operativa (hoy horarios_json = NULL)
-- Ejemplo de formato esperado por privado.esta_abierto_por_horario():
-- UPDATE public.configuracion_operativa
-- SET horarios_json = '{
--   "mon": {"abierto": true,  "apertura": "14:00", "cierre": "22:30"},
--   "tue": {"abierto": false, "apertura": "14:00", "cierre": "22:30"},
--   "wed": {"abierto": true,  "apertura": "14:00", "cierre": "22:30"},
--   "thu": {"abierto": true,  "apertura": "14:00", "cierre": "22:30"},
--   "fri": {"abierto": true,  "apertura": "14:00", "cierre": "23:00"},
--   "sat": {"abierto": true,  "apertura": "13:00", "cierre": "23:00"},
--   "sun": {"abierto": true,  "apertura": "13:00", "cierre": "22:00"}
-- }'::jsonb
-- WHERE sucursal_id = 1;
-- -----------------------------------------------------------------------------
