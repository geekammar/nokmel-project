-- Staging operator install only, NOT a schema migration. Run as the approved
-- owner of the exact isolated Stage database after creating the dedicated role.
BEGIN;
DO $guard$
BEGIN
  IF current_database() <> 'nokmel_staging_clean' OR current_user <> 'nokmel_migrator' THEN
    RAISE EXCEPTION 'Refusing a non-Staging bootstrap target';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_roles
    WHERE rolname = 'nokmel_staging_inbox_fixture' AND NOT rolsuper AND NOT rolcreatedb
      AND NOT rolcreaterole AND NOT rolreplication AND NOT rolbypassrls
      AND NOT EXISTS (SELECT 1 FROM pg_auth_members WHERE member = pg_roles.oid)
  ) THEN
    RAISE EXCEPTION 'Dedicated unprivileged fixture role required';
  END IF;
END
$guard$;

CREATE FUNCTION nokmel_private.seed_staging_inbox_once(apply_fixture boolean)
RETURNS text
LANGUAGE plpgsql
STRICT
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $fixture$
DECLARE
  fixture_store constant uuid := '58b86706-ffac-446d-9d2f-c79896bf08df';
  fixture_connection constant uuid := 'efad844e-0068-4644-b269-27bc2e51be67';
  fixture_buyer constant uuid := 'efad844e-0068-4644-b269-27bc2e51be68';
  fixture_thread constant uuid := 'efad844e-0068-4644-b269-27bc2e51be69';
  fixture_message constant uuid := 'efad844e-0068-4644-b269-27bc2e51be6a';
  fake_token constant text := 'not-a-credential:nokmel-synthetic-fixture';
  fake_origin constant text := 'https://nokmel-stage-fixture.invalid/disabled';
  fake_bot constant text := 'nokmel-stage-fixture-v1';
  fake_buyer constant text := 'nokmel-stage-fixture-v1:inbox';
  test_message constant text := 'اختبار نكمل: هل يمكن إضافة تغليف هدية؟';
  fixture_at constant timestamptz := date_trunc('milliseconds', statement_timestamp());
  fixture_owner uuid;
  existing boolean;
BEGIN
  IF current_database() <> 'nokmel_staging_clean' OR session_user <> 'nokmel_staging_inbox_fixture'
     OR current_user <> 'nokmel_migrator' OR pg_is_in_recovery()
     OR (apply_fixture AND current_setting('transaction_read_only') <> 'off') THEN
    RAISE EXCEPTION 'Wrong inbox fixture execution identity';
  END IF;

  -- No effects during plan. A write locks the exact store; the protected
  -- runner also serializes plan/apply with the existing migration jobs.
  IF apply_fixture THEN
    PERFORM 1 FROM public.stores WHERE id = fixture_store FOR UPDATE;
  END IF;
  SELECT m.user_id INTO fixture_owner FROM public.memberships m
    JOIN public.users u ON u.id = m.user_id
    JOIN public.stores s ON s.id = m.store_id
    WHERE s.id = fixture_store AND s.name_ar = 'روح وريحان للعطور' AND s.status = 'active'
      AND m.role = 'owner' AND m.status = 'active' AND u.status = 'active'
    ORDER BY m.user_id LIMIT 1;
  IF fixture_owner IS NULL THEN
    RAISE EXCEPTION 'Exact active fixture store and owner required';
  END IF;

  IF EXISTS (SELECT 1 FROM public.channel_connections WHERE store_id = fixture_store AND
     (id <> fixture_connection OR provider <> 'telegram' OR status <> 'suspended' OR
      provider_bot_id IS NOT NULL OR bot_username IS NOT NULL OR provider_verified_at IS NOT NULL OR
      classic_commands_ready OR activated_at IS NOT NULL OR linked_telegram_user_id IS NOT NULL OR
      linked_telegram_chat_id IS NOT NULL OR linked_telegram_username IS NOT NULL OR
      bot_token_ciphertext <> fake_token OR webhook_secret_hash <> fake_token OR
      webhook_secret_ciphertext <> fake_token OR webhook_url <> fake_origin))
     OR EXISTS (SELECT 1 FROM public.channel_buyers WHERE store_id = fixture_store AND
       (id <> fixture_buyer OR connection_id <> fixture_connection OR provider_bot_id <> fake_bot OR
        provider_user_id <> fake_buyer OR username IS NOT NULL))
     OR EXISTS (SELECT 1 FROM public.conversations WHERE store_id = fixture_store AND
       (id <> fixture_thread OR buyer_id <> fixture_buyer OR context_kind <> 'store'))
     OR EXISTS (SELECT 1 FROM public.channel_link_attempts WHERE store_id = fixture_store)
     OR EXISTS (SELECT 1 FROM public.channel_updates WHERE store_id = fixture_store)
     OR EXISTS (SELECT 1 FROM public.notification_bots WHERE store_id = fixture_store)
     OR EXISTS (SELECT 1 FROM public.notification_targets WHERE store_id = fixture_store)
     OR EXISTS (SELECT 1 FROM public.notification_events WHERE store_id = fixture_store)
     OR EXISTS (SELECT 1 FROM public.notification_intents WHERE store_id = fixture_store)
     OR EXISTS (SELECT 1 FROM public.conversation_telegram_bindings WHERE store_id = fixture_store)
     OR EXISTS (SELECT 1 FROM public.conversation_deliveries WHERE store_id = fixture_store AND
       (status <> 'failed' OR destination IS NOT NULL OR route_stamp IS NOT NULL OR attempts <> 0))
  THEN
    RAISE EXCEPTION 'Fixture store has unexpected provider, conversation or delivery state';
  END IF;

  SELECT EXISTS (SELECT 1 FROM public.conversations WHERE id = fixture_thread AND store_id = fixture_store)
    INTO existing;
  IF existing THEN
    IF NOT EXISTS (SELECT 1 FROM public.conversation_messages m
      JOIN public.conversation_deliveries d ON (d.store_id, d.conversation_id, d.message_id) =
        (m.store_id, m.conversation_id, m.id)
      WHERE m.store_id = fixture_store AND m.conversation_id = fixture_thread AND m.id = fixture_message
        AND m.seq = 1 AND m.sender_role = 'buyer' AND m.sender_buyer_id = fixture_buyer
        AND m.text = test_message AND d.recipient_role = 'merchant' AND d.failure = 'no_route')
    THEN RAISE EXCEPTION 'Fixture history is incomplete'; END IF;
    RETURN 'already-seeded';
  END IF;

  IF EXISTS (SELECT 1 FROM public.channel_connections WHERE store_id = fixture_store)
    OR EXISTS (SELECT 1 FROM public.channel_buyers WHERE store_id = fixture_store) THEN
    RAISE EXCEPTION 'Fixture history is incomplete';
  END IF;
  IF NOT apply_fixture THEN RETURN 'ready'; END IF;

  INSERT INTO public.channel_connections (id, store_id, status, bot_token_ciphertext, webhook_secret_hash,
    webhook_secret_ciphertext, webhook_url, linked_by_user_id)
  VALUES (fixture_connection, fixture_store, 'suspended', fake_token, fake_token, fake_token, fake_origin, fixture_owner);
  INSERT INTO public.channel_buyers (id, store_id, connection_id, provider_bot_id, provider_user_id, display_name, locale)
  VALUES (fixture_buyer, fixture_store, fixture_connection, fake_bot, fake_buyer, 'مشتري نكمل التجريبي', 'ar');
  INSERT INTO public.conversations
    (id, store_id, buyer_id, context_kind, context, status, version, last_seq, last_activity_at)
  VALUES (fixture_thread, fixture_store, fixture_buyer, 'store', '{"kind":"store"}'::jsonb,
    'waiting_for_merchant', 1, 1, fixture_at);
  INSERT INTO public.conversation_messages
    (id, store_id, conversation_id, seq, sender_role, sender_buyer_id, text, fingerprint, created_at)
  VALUES (fixture_message, fixture_store, fixture_thread, 1, 'buyer', fixture_buyer, test_message,
    encode(sha256(convert_to('nokmel-stage-inbox-v2-message:' || fixture_message::text, 'UTF8')), 'hex'), fixture_at);
  INSERT INTO public.conversation_message_sources (store_id, key, conversation_id, message_id) VALUES
    (fixture_store, encode(sha256(convert_to('nokmel-stage-inbox-v2-source:' || fixture_message::text, 'UTF8')), 'hex'),
      fixture_thread, fixture_message);
  INSERT INTO public.conversation_deliveries
    (store_id, conversation_id, message_id, recipient_role, status, failure, next_attempt_at, expires_at)
  VALUES (fixture_store, fixture_thread, fixture_message, 'merchant', 'failed', 'no_route',
    fixture_at, fixture_at + interval '1 hour');
  RETURN 'seeded';
END
$fixture$;

REVOKE ALL ON FUNCTION nokmel_private.seed_staging_inbox_once(boolean) FROM PUBLIC;
GRANT USAGE ON SCHEMA nokmel_private TO nokmel_staging_inbox_fixture;
GRANT EXECUTE ON FUNCTION nokmel_private.seed_staging_inbox_once(boolean) TO nokmel_staging_inbox_fixture;
COMMIT;
