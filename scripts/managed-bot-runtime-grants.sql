-- Production only: repair two missing target-row identity column privileges.
-- Explicit release-operator action; run in a transaction after verifying the
-- Production database, restricted runtime role and approved migration hash.
-- Never grant UPDATE on the durable provider_bot_claims identity.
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
    OR NOT EXISTS (SELECT FROM drizzle.__drizzle_migrations
       WHERE created_at = 1798308000000 AND hash = migration_hash)
    OR (SELECT max(created_at) FROM drizzle.__drizzle_migrations) <> 1798308000000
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
    OR NOT has_table_privilege(r.oid, 'public.channel_connections', 'SELECT')
    OR NOT has_table_privilege(r.oid, 'public.notification_bots', 'SELECT')
    OR NOT has_table_privilege(r.oid, 'public.provider_bot_claims', 'SELECT')
    OR has_table_privilege(r.oid, 'public.channel_connections', 'UPDATE')
    OR has_table_privilege(r.oid, 'public.notification_bots', 'UPDATE')
    OR has_column_privilege(r.oid, 'public.provider_bot_claims', 'provider_bot_id', 'UPDATE')
    THEN RAISE EXCEPTION 'Runtime identity or baseline grants not restricted'; END IF;
  EXECUTE format('GRANT UPDATE (provider_bot_id) ON public.channel_connections, public.notification_bots TO %I', target_runtime);
END
$grant$;
