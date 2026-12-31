-- Incremental ACL for migration 0044. Run ONLY in an explicitly approved
-- release transaction, as the verified migrator after the schema migration.
-- The caller must set the four transaction-local settings from the approved
-- target and exact release artifact. No embedded environment identifiers.
DO $grant$
DECLARE
  target_db text := current_setting('nokmel.release_database', true);
  target_migrator text := current_setting('nokmel.release_migrator', true);
  target_runtime text := current_setting('nokmel.release_runtime', true);
  migration_hash text := current_setting('nokmel.release_migration_hash', true);
  r pg_roles%ROWTYPE;
BEGIN
  IF coalesce(target_db, '') = '' OR coalesce(target_migrator, '') = ''
    OR coalesce(target_runtime, '') = '' OR target_migrator = target_runtime
    OR current_database() <> target_db OR current_user <> target_migrator
    OR session_user <> target_migrator
    THEN RAISE EXCEPTION 'Wrong or unspecified release target'; END IF;
  IF coalesce(migration_hash, '') !~ '^[0-9a-f]{64}$'
    OR (SELECT count(*) FROM drizzle.__drizzle_migrations) <> 45
    OR (SELECT max(created_at) FROM drizzle.__drizzle_migrations) <> 1798308000000
    OR NOT EXISTS (SELECT FROM drizzle.__drizzle_migrations
       WHERE created_at = 1798308000000 AND hash = migration_hash)
    OR (SELECT count(*) FROM pg_tables WHERE schemaname = 'public') <> 66
    THEN RAISE EXCEPTION 'Unexpected schema or approved migration hash'; END IF;

  SELECT * INTO STRICT r FROM pg_roles WHERE rolname = target_runtime;
  IF NOT r.rolcanlogin OR r.rolsuper OR r.rolbypassrls OR r.rolcreaterole
    OR r.rolcreatedb OR r.rolreplication
    OR EXISTS (SELECT FROM pg_auth_members WHERE member = r.oid)
    OR EXISTS (SELECT FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE c.relowner = r.oid AND n.nspname NOT IN ('pg_catalog', 'information_schema'))
    OR EXISTS (SELECT FROM pg_namespace WHERE nspowner = r.oid)
    OR EXISTS (SELECT FROM pg_database WHERE datdba = r.oid)
    OR has_schema_privilege(r.oid, 'public', 'CREATE')
    OR has_schema_privilege(r.oid, 'drizzle', 'USAGE')
    OR NOT has_table_privilege(r.oid, 'public.stores', 'SELECT')
    OR NOT has_table_privilege(r.oid, 'public.products', 'SELECT')
    THEN RAISE EXCEPTION 'Runtime identity or baseline grants not restricted'; END IF;

  IF EXISTS (SELECT FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname IN ('product_delivery_content', 'order_delivery_snapshots')
    AND (has_table_privilege(r.oid, c.oid, 'UPDATE,DELETE,TRUNCATE,TRIGGER,REFERENCES')
         OR has_any_column_privilege(r.oid, c.oid, 'SELECT WITH GRANT OPTION,INSERT WITH GRANT OPTION,UPDATE WITH GRANT OPTION,REFERENCES')
         OR has_table_privilege(r.oid, c.oid, 'SELECT WITH GRANT OPTION,INSERT WITH GRANT OPTION')))
    THEN RAISE EXCEPTION 'Unexpected elevated delivery privileges'; END IF;
  IF EXISTS (SELECT FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND a.attnum > 0 AND NOT a.attisdropped
      AND ((c.relname = 'order_delivery_snapshots' AND a.attname <> 'released_at')
        OR (c.relname = 'product_delivery_content' AND a.attname NOT IN
          ('message', 'url', 'file_name', 'file_bytes', 'revision', 'updated_at')))
      AND has_column_privilege(r.oid, c.oid, a.attnum, 'UPDATE'))
    THEN RAISE EXCEPTION 'Unexpected delivery column grants'; END IF;

  EXECUTE format('GRANT SELECT, INSERT ON public.product_delivery_content, public.order_delivery_snapshots TO %I', target_runtime);
  EXECUTE format('GRANT UPDATE (automatic_delivery) ON public.products TO %I', target_runtime);
  EXECUTE format('GRANT UPDATE (automatic_delivery_default) ON public.stores TO %I', target_runtime);
  EXECUTE format('GRANT UPDATE (message, url, file_name, file_bytes, revision, updated_at) ON public.product_delivery_content TO %I', target_runtime);
  EXECUTE format('GRANT UPDATE (released_at) ON public.order_delivery_snapshots TO %I', target_runtime);
END
$grant$;
