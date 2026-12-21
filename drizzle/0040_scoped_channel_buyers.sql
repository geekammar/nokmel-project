-- Keep the runtime unable to UPDATE any buyer column. These two capabilities
-- preserve the existing buyer lock and narrowly scoped identity metadata sync.
CREATE FUNCTION nokmel_private.lock_channel_buyer(p_store uuid, p_buyer uuid)
RETURNS TABLE (id uuid, connection_id uuid, provider_bot_id text, provider_user_id text,
  display_name text, locale public.store_locale)
LANGUAGE sql VOLATILE STRICT SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $fn$
  SELECT b.id, b.connection_id, b.provider_bot_id, b.provider_user_id, b.display_name, b.locale
  FROM public.channel_buyers AS b
  WHERE b.store_id = p_store AND b.id = p_buyer
  FOR SHARE OF b
$fn$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION nokmel_private.lock_channel_buyer(uuid, uuid) FROM PUBLIC;
--> statement-breakpoint
CREATE FUNCTION nokmel_private.sync_channel_buyer(p_store uuid, p_connection uuid, p_bot text, p_user text,
  p_username text, p_display_name text, p_locale public.store_locale, p_seen timestamptz, p_activated_at timestamptz)
RETURNS TABLE (id uuid, connection_id uuid, username text)
LANGUAGE sql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $fn$
  WITH exact_store AS MATERIALIZED (
    SELECT s.id FROM public.stores AS s WHERE s.id = p_store AND s.status = 'active'
    FOR SHARE OF s
  ), exact_connection AS MATERIALIZED (
    SELECT c.id, c.store_id
    FROM public.channel_connections AS c
    JOIN exact_store AS s ON s.id = c.store_id
    WHERE c.store_id = p_store AND c.id = p_connection AND c.provider = 'telegram'
      AND c.provider_bot_id = p_bot AND c.status = 'active'
      AND c.activated_at IS NOT DISTINCT FROM p_activated_at
      AND p_bot COLLATE pg_catalog."C" ~ '^[1-9][0-9]{0,19}$' AND p_user COLLATE pg_catalog."C" ~ '^[1-9][0-9]{0,19}$'
      AND (p_username IS NULL OR p_username COLLATE pg_catalog."C" ~ '^[a-z][a-z0-9_]{4,31}$')
      AND (p_display_name IS NULL OR (pg_catalog.char_length(p_display_name) BETWEEN 1 AND 128
        AND p_display_name COLLATE pg_catalog."C" !~ '[[:cntrl:]]'))
      AND p_locale IS NOT NULL AND p_seen IS NOT NULL
    FOR SHARE OF c
  )
  INSERT INTO public.channel_buyers AS b (
    store_id, connection_id, provider_bot_id, provider_user_id, username, display_name, locale, created_at, last_seen_at
  )
  SELECT c.store_id, c.id, p_bot, p_user, p_username, p_display_name, p_locale, p_seen, p_seen
  FROM exact_connection AS c
  ON CONFLICT (connection_id, provider_bot_id, provider_user_id) DO UPDATE
  SET username = EXCLUDED.username, display_name = EXCLUDED.display_name, last_seen_at = EXCLUDED.last_seen_at
  WHERE b.store_id = EXCLUDED.store_id
  RETURNING b.id, b.connection_id, b.username
$fn$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION nokmel_private.sync_channel_buyer(
  uuid, uuid, text, text, text, text, public.store_locale, timestamptz, timestamptz
) FROM PUBLIC;
