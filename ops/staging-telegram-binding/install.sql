-- Install only on the separately approved isolated Staging database.
-- No app-role grant or tenant configuration is included in this file.
CREATE TABLE nokmel_private.staging_telegram_target_scope (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  database_name name NOT NULL,
  runtime_role name NOT NULL,
  store_id uuid NOT NULL REFERENCES public.stores(id) ON DELETE RESTRICT,
  storefront_bot_id text NOT NULL CHECK (storefront_bot_id COLLATE pg_catalog."C" ~ '^[1-9][0-9]{0,19}$'),
  merchant_bot_id text NOT NULL CHECK (merchant_bot_id COLLATE pg_catalog."C" ~ '^[1-9][0-9]{0,19}$'),
  CHECK (storefront_bot_id <> merchant_bot_id)
);
REVOKE ALL ON TABLE nokmel_private.staging_telegram_target_scope FROM PUBLIC;

-- Scope is private and supplied only by the protected Staging operator. Retain the same
-- target-row -> claim lock order as the caller. Never clear an externally uncertain bot.
CREATE FUNCTION nokmel_private.set_staging_telegram_target_identity(
  p_mode text, p_store uuid, p_role text, p_target uuid, p_bot text, p_nonce uuid,
  p_generation integer, p_fingerprint text
) RETURNS boolean
LANGUAGE plpgsql VOLATILE STRICT SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $fn$
DECLARE
  v_url text;
  v_hash text;
  v_bot text;
  v_updated integer;
BEGIN
  IF p_mode NOT IN ('bind', 'clear') OR p_role NOT IN ('storefront', 'merchant')
    OR NOT EXISTS (
      SELECT 1 FROM nokmel_private.staging_telegram_target_scope AS scope
      JOIN public.stores AS s ON s.id = scope.store_id AND s.status = 'active'
      WHERE scope.singleton
        AND scope.database_name = pg_catalog.current_database()
        AND scope.runtime_role = SESSION_USER
        AND scope.store_id = p_store
        AND p_bot = CASE p_role WHEN 'storefront' THEN scope.storefront_bot_id ELSE scope.merchant_bot_id END
    ) THEN
    RETURN false;
  END IF;

  IF p_role = 'merchant' THEN
    SELECT b.webhook_url, b.webhook_secret_hash, b.provider_bot_id INTO v_url, v_hash, v_bot
    FROM public.notification_bots AS b
    WHERE b.id = p_target AND b.store_id = p_store AND b.provider = 'telegram'
      AND b.status = 'linking' AND b.generation = p_generation AND b.provider_verified_at IS NULL
    FOR UPDATE OF b;
  ELSE
    SELECT c.webhook_url, c.webhook_secret_hash, c.provider_bot_id INTO v_url, v_hash, v_bot
    FROM public.channel_connections AS c
    WHERE c.id = p_target AND c.store_id = p_store AND c.provider = 'telegram'
      AND c.status = 'linking' AND p_generation = 1 AND c.provider_verified_at IS NULL
    FOR UPDATE OF c;
  END IF;
  IF NOT FOUND OR (p_mode = 'bind' AND v_bot IS NOT NULL AND v_bot <> p_bot)
    OR (p_mode = 'clear' AND v_bot IS DISTINCT FROM p_bot) THEN
    RETURN false;
  END IF;

  PERFORM 1 FROM public.provider_bot_claims AS claim
  WHERE claim.provider = 'telegram' AND claim.provider_bot_id = p_bot
    AND claim.store_id = p_store AND claim.role = p_role AND claim.target_row_id = p_target
    AND claim.claim_nonce = p_nonce AND claim.generation = p_generation
    AND claim.webhook_url = v_url AND claim.webhook_secret_hash = v_hash
    AND claim.config_fingerprint = p_fingerprint AND claim.allow_widget_queries IS FALSE
    AND claim.phase = 'reserved' AND claim.unresolved_external_effect IS FALSE
    AND claim.lease_until > pg_catalog.clock_timestamp()
  FOR UPDATE OF claim;
  IF NOT FOUND THEN
    RETURN false;
  END IF;

  IF p_role = 'merchant' THEN
    UPDATE public.notification_bots
    SET provider_bot_id = CASE p_mode WHEN 'bind' THEN p_bot ELSE NULL END
    WHERE id = p_target AND store_id = p_store;
  ELSE
    UPDATE public.channel_connections
    SET provider_bot_id = CASE p_mode WHEN 'bind' THEN p_bot ELSE NULL END
    WHERE id = p_target AND store_id = p_store;
  END IF;
  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN v_updated = 1;
END
$fn$;
REVOKE ALL ON FUNCTION nokmel_private.set_staging_telegram_target_identity(
  text, uuid, text, uuid, text, uuid, integer, text
) FROM PUBLIC;
