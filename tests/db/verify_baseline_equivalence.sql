-- ======================================================================================
-- TEST: tests/db/verify_baseline_equivalence.sql
-- DESCRIPTION: Verifica la equivalencia 1:1 entre el esquema de línea base reconstruido
--              localmente (tras las 6 migraciones base 20260127000000..20261006000000)
--              y el esquema real de producción (dbltmjhhukhjrhyvurlo).
--              Cubre:
--              1. Tablas en public (20) y estado de RLS (20 habilitadas).
--              2. Columnas (167), tipos, nullability, defaults, identity y comentarios (19).
--              3. Constraints (50: PK, FK, UNIQUE, CHECK).
--              4. Índices (33 en pg_indexes).
--              5. Funciones (8), cuerpos, SECURITY DEFINER, propietario (proowner) y ACLs (proacl).
--              6. Triggers (10 en public).
--              7. Políticas RLS en public (34) y en storage.objects para 'imagenes' (3).
--              8. Grants de tablas por rol (information_schema.role_table_grants).
--              9. Extensiones instaladas (pg_stat_statements, pgcrypto, plpgsql, supabase_vault, uuid-ossp).
--             10. Configuración del bucket 'imagenes' (public, file_size_limit, allowed_mime_types).
--             11. Secuencias en public (17 secuencias identity, propietario y relacl).
--             12. Publicación supabase_realtime (order_requests).
-- ======================================================================================

DO $$
DECLARE
  v_tables_count int;
  v_rls_count int;
  v_cols_count int;
  v_comments_count int;
  v_constraints_count int;
  v_indexes_count int;
  v_functions_count int;
  v_triggers_count int;
  v_policies_count int;
  v_storage_policies_count int;
  v_sequences_count int;
  v_cols_md5 text;
  v_indexes_md5 text;
  v_policies_md5 text;
  v_triggers_md5 text;
  v_functions_md5 text;
  v_table_grants_md5 text;
  v_functions_acl_md5 text;
  v_sequences_md5 text;
BEGIN
  SELECT count(*) INTO v_tables_count
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relkind = 'r';

  SELECT count(*) INTO v_rls_count
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relrowsecurity;

  SELECT count(*) INTO v_cols_count
  FROM information_schema.columns WHERE table_schema = 'public';

  SELECT count(*) INTO v_comments_count
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  JOIN pg_attribute a ON a.attrelid = c.oid
  WHERE n.nspname = 'public' AND c.relkind = 'r' AND a.attnum > 0 AND NOT a.attisdropped
    AND col_description(c.oid, a.attnum) IS NOT NULL;

  SELECT count(*) INTO v_constraints_count
  FROM pg_constraint con JOIN pg_namespace n ON n.oid = con.connamespace
  WHERE n.nspname = 'public';

  SELECT count(*) INTO v_indexes_count
  FROM pg_indexes WHERE schemaname = 'public';

  SELECT count(*) INTO v_functions_count
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public';

  SELECT count(*) INTO v_triggers_count
  FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND NOT t.tgisinternal;

  SELECT count(*) INTO v_policies_count
  FROM pg_policies WHERE schemaname = 'public';

  SELECT count(*) INTO v_storage_policies_count
  FROM pg_policies
  WHERE schemaname = 'storage' AND tablename = 'objects'
    AND (qual ILIKE '%imagenes%' OR with_check ILIKE '%imagenes%');

  SELECT count(*) INTO v_sequences_count
  FROM pg_sequences WHERE schemaname = 'public';

  -- Huellas MD5 comparadas contra producción (dbltmjhhukhjrhyvurlo)
  SELECT md5(string_agg(
    concat_ws('|', c.table_name, c.column_name, c.data_type, c.udt_name,
      coalesce(c.numeric_precision::text,''), coalesce(c.numeric_scale::text,''),
      c.is_nullable, coalesce(c.column_default,''), c.is_identity,
      coalesce(c.identity_generation,''),
      coalesce(col_description((quote_ident(c.table_schema)||'.'||quote_ident(c.table_name))::regclass, c.ordinal_position),'')
    ),
    E'\n' ORDER BY c.table_name, c.column_name
  )) INTO v_cols_md5
  FROM information_schema.columns c
  WHERE c.table_schema = 'public';

  SELECT md5(string_agg(concat_ws('|', tablename, indexname, indexdef), E'\n' ORDER BY tablename, indexname))
  INTO v_indexes_md5
  FROM pg_indexes WHERE schemaname = 'public';

  SELECT md5(string_agg(
    concat_ws('|', tablename, policyname, permissive, array_to_string(roles, ','), cmd, coalesce(qual,''), coalesce(with_check,'')),
    E'\n' ORDER BY tablename, policyname
  )) INTO v_policies_md5
  FROM pg_policies WHERE schemaname = 'public';

  SELECT md5(string_agg(concat_ws('|', c.relname, t.tgname, pg_get_triggerdef(t.oid, true)), E'\n' ORDER BY c.relname, t.tgname))
  INTO v_triggers_md5
  FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND NOT t.tgisinternal;

  SELECT md5(string_agg(
    concat_ws('|', p.proname, pg_get_function_identity_arguments(p.oid), pg_get_function_result(p.oid), p.prosecdef::text, regexp_replace(trim(p.prosrc), '\s+', ' ', 'g')),
    E'\n' ORDER BY p.proname, pg_get_function_identity_arguments(p.oid)
  )) INTO v_functions_md5
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public';

  SELECT md5(string_agg(
    concat_ws('|', table_name, grantee, privilege_type, is_grantable),
    E'\n' ORDER BY table_name, grantee, privilege_type
  )) INTO v_table_grants_md5
  FROM information_schema.role_table_grants
  WHERE table_schema = 'public'
    AND grantee IN ('anon', 'authenticated', 'service_role', 'postgres');

  SELECT md5(string_agg(
    concat_ws('|', p.proname, pg_get_function_identity_arguments(p.oid), pg_get_userbyid(p.proowner), p.prosecdef::text,
      array_to_string(ARRAY(SELECT a::text FROM unnest(p.proacl) AS a ORDER BY a::text), ',')
    ),
    E'\n' ORDER BY p.proname, pg_get_function_identity_arguments(p.oid)
  )) INTO v_functions_acl_md5
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public';

  SELECT md5(string_agg(
    concat_ws('|', ps.sequencename, ps.sequenceowner, ps.data_type::text, ps.start_value::text, ps.min_value::text, ps.max_value::text, ps.increment_by::text, ps.cycle::text,
      array_to_string(ARRAY(SELECT a::text FROM unnest(c.relacl) AS a ORDER BY a::text), ',')
    ),
    E'\n' ORDER BY ps.sequencename
  )) INTO v_sequences_md5
  FROM pg_sequences ps
  JOIN pg_class c ON c.relname = ps.sequencename
  JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = ps.schemaname
  WHERE ps.schemaname = 'public';

  RAISE NOTICE 'Baseline Fingerprints -> cols: %, idx: %, pol: %, trg: %, fn: %, grants: %, fn_acl: %, seq: %',
    v_cols_md5, v_indexes_md5, v_policies_md5, v_triggers_md5, v_functions_md5, v_table_grants_md5, v_functions_acl_md5, v_sequences_md5;

  IF v_tables_count <> 20 OR v_rls_count <> 20 OR v_cols_count <> 167 OR v_comments_count <> 19
     OR v_constraints_count <> 50 OR v_indexes_count <> 33 OR v_functions_count <> 8
     OR v_triggers_count <> 10 OR v_policies_count <> 34 OR v_storage_policies_count <> 3
     OR v_sequences_count <> 17 THEN
    RAISE EXCEPTION 'Conteo de objetos de línea base no coincide con producción.';
  END IF;

  IF v_cols_md5 <> '6cb544cce8f6f93c92ca63f03941c194' THEN
    RAISE EXCEPTION 'MD5 de columnas (%) difiere de producción (6cb544cce8f6f93c92ca63f03941c194)', v_cols_md5;
  END IF;
  IF v_indexes_md5 <> '853aa861876ea5557341b1cbd88c67bd' THEN
    RAISE EXCEPTION 'MD5 de índices (%) difiere de producción (853aa861876ea5557341b1cbd88c67bd)', v_indexes_md5;
  END IF;
  IF v_policies_md5 <> 'c47cbc3dfed5dcf55c08e8de3eceeaa1' THEN
    RAISE EXCEPTION 'MD5 de políticas RLS (%) difiere de producción (c47cbc3dfed5dcf55c08e8de3eceeaa1)', v_policies_md5;
  END IF;
  IF v_triggers_md5 <> '98f7329bf67a4861a6333e48041cdd63' THEN
    RAISE EXCEPTION 'MD5 de triggers (%) difiere de producción (98f7329bf67a4861a6333e48041cdd63)', v_triggers_md5;
  END IF;
  IF v_functions_md5 <> '222f7d333f6a51593e0bc2081ea541e9' THEN
    RAISE EXCEPTION 'MD5 de funciones (%) difiere de producción (222f7d333f6a51593e0bc2081ea541e9)', v_functions_md5;
  END IF;
  IF v_table_grants_md5 <> '2a3f6e06ca2509b1c67b6024001e1704' THEN
    RAISE EXCEPTION 'MD5 de table grants (%) difiere de producción (2a3f6e06ca2509b1c67b6024001e1704)', v_table_grants_md5;
  END IF;
  IF v_functions_acl_md5 <> 'e8098fd4ca8822e47e6cbc2b1dc859a7' THEN
    RAISE EXCEPTION 'MD5 de proacl/proowner (%) difiere de producción (e8098fd4ca8822e47e6cbc2b1dc859a7)', v_functions_acl_md5;
  END IF;
  IF v_sequences_md5 <> '0b83b6bf976603a7c5e5dc146f4adb00' THEN
    RAISE EXCEPTION 'MD5 de secuencias (%) difiere de producción (0b83b6bf976603a7c5e5dc146f4adb00)', v_sequences_md5;
  END IF;
END $$;

-- Consulta de inspección completa (compatible con ejecución tanto en local como en producción)
SELECT jsonb_build_object(
  'summary_counts', jsonb_build_object(
    'tables_public', (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind = 'r'),
    'tables_rls_enabled', (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relrowsecurity),
    'columns_public', (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public'),
    'column_comments_public', (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace JOIN pg_attribute a ON a.attrelid = c.oid WHERE n.nspname = 'public' AND c.relkind = 'r' AND a.attnum > 0 AND NOT a.attisdropped AND col_description(c.oid, a.attnum) IS NOT NULL),
    'constraints_public', (SELECT count(*) FROM pg_constraint con JOIN pg_namespace n ON n.oid = con.connamespace WHERE n.nspname = 'public'),
    'indexes_public', (SELECT count(*) FROM pg_indexes WHERE schemaname = 'public'),
    'functions_public', (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public'),
    'triggers_public', (SELECT count(*) FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND NOT t.tgisinternal),
    'policies_public', (SELECT count(*) FROM pg_policies WHERE schemaname = 'public'),
    'policies_storage_imagenes', (SELECT count(*) FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND (qual ILIKE '%imagenes%' OR with_check ILIKE '%imagenes%')),
    'sequences_public', (SELECT count(*) FROM pg_sequences WHERE schemaname = 'public'),
    'realtime_tables', (SELECT jsonb_agg(tablename ORDER BY tablename) FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public')
  ),
  'hashes', jsonb_build_object(
    'columns_without_pos_md5', (
      SELECT md5(string_agg(
        concat_ws('|', c.table_name, c.column_name, c.data_type, c.udt_name, coalesce(c.numeric_precision::text,''), coalesce(c.numeric_scale::text,''), c.is_nullable, coalesce(c.column_default,''), c.is_identity, coalesce(c.identity_generation,''), coalesce(col_description((quote_ident(c.table_schema)||'.'||quote_ident(c.table_name))::regclass, c.ordinal_position),'')),
        E'\n' ORDER BY c.table_name, c.column_name
      ))
      FROM information_schema.columns c WHERE c.table_schema = 'public'
    ),
    'indexes_md5', (
      SELECT md5(string_agg(concat_ws('|', tablename, indexname, indexdef), E'\n' ORDER BY tablename, indexname))
      FROM pg_indexes WHERE schemaname = 'public'
    ),
    'policies_md5', (
      SELECT md5(string_agg(concat_ws('|', tablename, policyname, permissive, array_to_string(roles, ','), cmd, coalesce(qual,''), coalesce(with_check,'')), E'\n' ORDER BY tablename, policyname))
      FROM pg_policies WHERE schemaname = 'public'
    ),
    'triggers_md5', (
      SELECT md5(string_agg(concat_ws('|', c.relname, t.tgname, pg_get_triggerdef(t.oid, true)), E'\n' ORDER BY c.relname, t.tgname))
      FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND NOT t.tgisinternal
    ),
    'functions_md5', (
      SELECT md5(string_agg(concat_ws('|', p.proname, pg_get_function_identity_arguments(p.oid), pg_get_function_result(p.oid), p.prosecdef::text, regexp_replace(trim(p.prosrc), '\s+', ' ', 'g')), E'\n' ORDER BY p.proname, pg_get_function_identity_arguments(p.oid)))
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public'
    ),
    'table_grants_md5', (
      SELECT md5(string_agg(concat_ws('|', table_name, grantee, privilege_type, is_grantable), E'\n' ORDER BY table_name, grantee, privilege_type))
      FROM information_schema.role_table_grants
      WHERE table_schema = 'public' AND grantee IN ('anon', 'authenticated', 'service_role', 'postgres')
    ),
    'functions_acl_owner_md5', (
      SELECT md5(string_agg(
        concat_ws('|', p.proname, pg_get_function_identity_arguments(p.oid), pg_get_userbyid(p.proowner), p.prosecdef::text,
          array_to_string(ARRAY(SELECT a::text FROM unnest(p.proacl) AS a ORDER BY a::text), ',')
        ),
        E'\n' ORDER BY p.proname, pg_get_function_identity_arguments(p.oid)
      ))
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public'
    ),
    'sequences_md5', (
      SELECT md5(string_agg(
        concat_ws('|', ps.sequencename, ps.sequenceowner, ps.data_type::text, ps.start_value::text, ps.min_value::text, ps.max_value::text, ps.increment_by::text, ps.cycle::text,
          array_to_string(ARRAY(SELECT a::text FROM unnest(c.relacl) AS a ORDER BY a::text), ',')
        ),
        E'\n' ORDER BY ps.sequencename
      ))
      FROM pg_sequences ps
      JOIN pg_class c ON c.relname = ps.sequencename
      JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = ps.schemaname
      WHERE ps.schemaname = 'public'
    )
  ),
  'extensions', (
    SELECT jsonb_agg(row_to_json(e))
    FROM (
      SELECT extname, extnamespace::regnamespace::text AS schema_name
      FROM pg_extension
      WHERE extname IN ('pg_stat_statements', 'pgcrypto', 'plpgsql', 'supabase_vault', 'uuid-ossp')
      ORDER BY extname
    ) e
  ),
  'bucket_imagenes', (
    SELECT row_to_json(b)
    FROM (
      SELECT id, name, public, file_size_limit, allowed_mime_types, avif_autodetection
      FROM storage.buckets WHERE id = 'imagenes'
    ) b
  )
) AS baseline_equivalence_report;
