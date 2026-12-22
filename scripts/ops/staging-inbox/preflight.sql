SELECT p.prosrc AS source
FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_roles login_role ON login_role.rolname = current_user
WHERE current_database() = $1 AND current_user = $2 AND session_user = current_user
  AND NOT login_role.rolsuper AND NOT login_role.rolcreatedb AND NOT login_role.rolcreaterole
  AND NOT login_role.rolreplication AND NOT login_role.rolbypassrls
  AND NOT EXISTS (SELECT FROM pg_catalog.pg_auth_members m WHERE m.member = login_role.oid)
  AND NOT has_database_privilege(current_user, current_database(), 'CREATE')
  AND NOT has_schema_privilege(current_user, 'public', 'CREATE')
  AND NOT has_schema_privilege(current_user, 'nokmel_private', 'CREATE')
  AND NOT EXISTS (
    SELECT FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname IN ('public','nokmel_private') AND c.relkind IN ('r','p','v','m','f')
      AND (has_table_privilege(current_user,c.oid,'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
        OR has_any_column_privilege(current_user,c.oid,'SELECT, INSERT, UPDATE, REFERENCES'))
  )
  AND NOT EXISTS (
    SELECT FROM pg_catalog.pg_proc f JOIN pg_catalog.pg_namespace ns ON ns.oid = f.pronamespace
    WHERE ns.nspname = 'nokmel_private' AND f.oid <> p.oid
      AND has_function_privilege(current_user, f.oid, 'EXECUTE')
  )
  AND p.oid = to_regprocedure('nokmel_private.seed_staging_inbox_once(boolean)')
  AND p.proowner = (SELECT oid FROM pg_catalog.pg_roles WHERE rolname = $3)
  AND p.proconfig = ARRAY['search_path=pg_catalog, pg_temp'] AND p.prosecdef AND p.proisstrict
  AND has_function_privilege(current_user,p.oid,'EXECUTE')
  AND p.proacl IS NOT NULL
  AND NOT EXISTS (
    SELECT FROM aclexplode(p.proacl) g
    WHERE g.grantee <> p.proowner AND (g.grantee <> login_role.oid OR g.is_grantable)
  );
