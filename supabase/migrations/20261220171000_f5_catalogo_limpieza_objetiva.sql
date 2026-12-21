-- Migración: 20261220171000_f5_catalogo_limpieza_objetiva.sql
-- Propósito: Aplicar SOLO correcciones objetivas e inequívocas en categorias y productos
-- (espacios finales, MAYÚSCULAS a formato normal, ortografía evidente, descripción duplicada,
-- emoticón y puntos accidentales). Los puntos que requieren criterio humano se dejan en catalogo_pendiente.sql.

BEGIN;

-- 0. Respaldo en esquema privado
CREATE TABLE IF NOT EXISTS privado.backup_20261220_categorias AS
SELECT * FROM public.categorias WHERE id = 6;

CREATE TABLE IF NOT EXISTS privado.backup_20261220_productos AS
SELECT * FROM public.productos
WHERE id IN (
  38,39,40,41,42,43,46,47,48,49,
  55,56,59,60,61,62,67,68,76,77,78,
  88,106,108,109,111,113,114,115,116,118
);

-- 1. Categoría con error evidente de captura
UPDATE public.categorias
SET nombre = 'Baguettes y Grillados'
WHERE id = 6 AND nombre = 'Baguis y Grillados';

-- 2. Nombres objetivos (ortografía, acentos, espacios finales, MAYÚSCULAS)
UPDATE public.productos SET nombre = 'Gran Nórdica Doble' WHERE id = 40;
UPDATE public.productos SET nombre = 'Nórdica Flokis (3 Quesos)' WHERE id = 41;
UPDATE public.productos SET nombre = 'Papas Cheddar' WHERE id = 55;
UPDATE public.productos SET nombre = 'Baguette Mediterráneo' WHERE id = 59;
UPDATE public.productos SET nombre = 'Baguette Boloñés' WHERE id = 61;
UPDATE public.productos SET nombre = 'Choripán Argentino' WHERE id = 62;
UPDATE public.productos SET nombre = '2 Norteñas más Papas Cheddar' WHERE id = 67;
UPDATE public.productos SET nombre = '3 H. Piña Asada más 2 Papas Cheddar' WHERE id = 68;
UPDATE public.productos SET nombre = 'Tisana' WHERE id = 77;
UPDATE public.productos SET nombre = 'Tisana Mineral' WHERE id = 78;
UPDATE public.productos SET nombre = 'Jarra agua media' WHERE id = 106;
UPDATE public.productos SET nombre = 'Base suero' WHERE id = 108;
UPDATE public.productos SET nombre = 'De aguja de res' WHERE id = 109;
UPDATE public.productos SET nombre = 'Texana' WHERE id = 111;
UPDATE public.productos SET nombre = 'Papas Nórdicas' WHERE id = 113;
UPDATE public.productos SET nombre = 'Baguette de Salami' WHERE id = 114;
UPDATE public.productos SET nombre = 'Café soluble' WHERE id = 115;
UPDATE public.productos SET nombre = '3 Clásicas más Nuggets' WHERE id = 116;
UPDATE public.productos SET nombre = 'Combo de 4 Vikingas' WHERE id = 118;

-- 3. Descripciones objetivas (MAYÚSCULAS -> oración, typos, duplicados, emoticones, espacios)
UPDATE public.productos SET descripcion = 'Carne de res, aderezo de la casa, pepinillos, queso fundido y americano en pan artesanal de caja.' WHERE id = 38;
UPDATE public.productos SET descripcion = 'Carne de res, verduras, aderezo de ajo asado, piña asada, pepinillos y queso fundido.' WHERE id = 39;
UPDATE public.productos SET descripcion = 'Doble carne de res, aderezo de la casa, queso americano, pepinillos, queso fundido y cebolla confitada.' WHERE id = 40;
UPDATE public.productos SET descripcion = 'Carne de res, aderezo de ajo asado, salchicha, pepinillos, quesillo, manchego y provolone.' WHERE id = 41;
UPDATE public.productos SET descripcion = 'Carne de res, aderezo de ajo asado, champiñones, pepinillos y queso fundido.' WHERE id = 42;
UPDATE public.productos SET descripcion = 'Carne de res, aderezo de ajo asado, aros de cebolla al tempura, relish de pepinillos y queso fundido.' WHERE id = 43;
UPDATE public.productos SET descripcion = 'Carne de res, aderezo de ajo asado, longaniza norteña, relish de pepinillos, queso fundido, cebollas caramelizadas y chimichurri.' WHERE id = 46;
UPDATE public.productos SET descripcion = 'Carne de res, aderezo de ajo asado, chorizo argentino, relish de pepinillos, queso fundido, cebollas caramelizadas y chimichurri.' WHERE id = 47;
UPDATE public.productos SET descripcion = 'Carne de res 1/4 de libra, aderezo deluxe, salchichón asadero, chimichurri, cheddar, cebollas caramelizadas, BBQ y tocino ahumado.' WHERE id = 48;
UPDATE public.productos SET descripcion = 'Fajitas de pollo crujientes, aderezo deluxe, relish, ensalada de col, queso fundido y pepinillos.' WHERE id = 49;
UPDATE public.productos SET descripcion = 'Con aderezo, cátsup y mostaza.' WHERE id = 56;
UPDATE public.productos SET descripcion = 'Champiñones y pimientos, queso gouda, tomate aglio y parmesano.' WHERE id = 60;
UPDATE public.productos SET descripcion = 'Rica y refrescante.' WHERE id = 76;
UPDATE public.productos SET descripcion = '' WHERE id = 88 AND descripcion = 'Capuchino';
UPDATE public.productos SET descripcion = 'Limón y sal.' WHERE id = 108;
UPDATE public.productos SET descripcion = 'Carne de 1/4 de libra, medallón de cebolla caramelizada, quesos, tocino y BBQ ahumada.' WHERE id = 111;
UPDATE public.productos SET descripcion = 'Con carne, aderezos y queso gratinado.' WHERE id = 113;

COMMIT;
