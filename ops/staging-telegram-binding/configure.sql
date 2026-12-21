-- Only in the same trusted Staging operator transaction as install.sql.
-- Supply explicit, separately attested stage_db, stage_runtime, pilot_store, storefront_bot, merchant_bot psql variables.
-- psql performs SQL identifier/value quoting here. No password or bot token is used in SQL.
CREATE TEMP TABLE nokmel_tg_scope_args ON COMMIT DROP AS
SELECT :'stage_db'::name AS database_name, :'stage_runtime'::name AS runtime_role,
  :'pilot_store'::uuid AS store_id, :'storefront_bot'::text AS storefront_bot_id,
  :'merchant_bot'::text AS merchant_bot_id;

DO $operator$
DECLARE args pg_temp.nokmel_tg_scope_args%ROWTYPE;
BEGIN
  SELECT * INTO STRICT args FROM pg_temp.nokmel_tg_scope_args;
  IF args.database_name <> pg_catalog.current_database()
    OR args.runtime_role = SESSION_USER
    OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles AS r
      WHERE r.rolname = args.runtime_role AND r.rolcanlogin AND NOT r.rolsuper AND NOT r.rolcreaterole)
    OR NOT EXISTS (SELECT 1 FROM public.stores AS s WHERE s.id = args.store_id AND s.status = 'active')
    OR EXISTS (SELECT 1 FROM public.channel_connections AS c WHERE c.store_id = args.store_id
      OR c.provider_bot_id IN (args.storefront_bot_id, args.merchant_bot_id))
    OR EXISTS (SELECT 1 FROM public.notification_bots AS b WHERE b.store_id = args.store_id
      OR b.provider_bot_id IN (args.storefront_bot_id, args.merchant_bot_id))
    OR EXISTS (SELECT 1 FROM public.provider_bot_claims AS c WHERE c.store_id = args.store_id
      OR c.provider_bot_id IN (args.storefront_bot_id, args.merchant_bot_id))
    OR pg_catalog.has_column_privilege(args.runtime_role, 'public.channel_connections', 'provider_bot_id', 'UPDATE')
    OR pg_catalog.has_column_privilege(args.runtime_role, 'public.notification_bots', 'provider_bot_id', 'UPDATE')
    OR pg_catalog.has_schema_privilege(args.runtime_role, 'nokmel_private', 'CREATE')
    OR pg_catalog.has_table_privilege(args.runtime_role, 'nokmel_private.staging_telegram_target_scope',
      'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
    OR pg_catalog.has_any_column_privilege(args.runtime_role, 'nokmel_private.staging_telegram_target_scope',
      'SELECT,INSERT,UPDATE,REFERENCES') THEN
    RAISE EXCEPTION 'Staging Telegram binding scope did not satisfy the approved baseline';
  END IF;

  INSERT INTO nokmel_private.staging_telegram_target_scope (
    database_name, runtime_role, store_id, storefront_bot_id, merchant_bot_id
  ) VALUES (args.database_name, args.runtime_role, args.store_id, args.storefront_bot_id, args.merchant_bot_id);
END
$operator$;

GRANT USAGE ON SCHEMA nokmel_private TO :"stage_runtime";
GRANT EXECUTE ON FUNCTION nokmel_private.set_staging_telegram_target_identity(
  text, uuid, text, uuid, text, uuid, integer, text
) TO :"stage_runtime";
