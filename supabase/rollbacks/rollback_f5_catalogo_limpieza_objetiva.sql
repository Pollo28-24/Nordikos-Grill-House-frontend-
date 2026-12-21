-- Rollback idempotente para 20261220171000_f5_catalogo_limpieza_objetiva.sql
-- Restaura categorias y productos desde las tablas de respaldo en esquema privado.

BEGIN;

DO $$
BEGIN
  IF to_regclass('privado.backup_20261220_categorias') IS NOT NULL THEN
    UPDATE public.categorias c
    SET nombre = b.nombre
    FROM privado.backup_20261220_categorias b
    WHERE c.id = b.id;
  END IF;

  IF to_regclass('privado.backup_20261220_productos') IS NOT NULL THEN
    UPDATE public.productos p
    SET nombre = b.nombre,
        descripcion = b.descripcion
    FROM privado.backup_20261220_productos b
    WHERE p.id = b.id;
  END IF;
END $$;

COMMIT;
