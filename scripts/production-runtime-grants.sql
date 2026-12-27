-- Initial Nokmel Production only. Review/approve exact release SHA and
-- migrations 0000..0043 separately before running this standalone transaction.
-- Run as nokmel_migrator, on the fresh isolated nokmel_production database.
-- Create nokmel_render_production beforehand as a normal SQL login (no inherited
-- roles, no elevated attributes); set its random password privately, not in SQL
-- committed to GitHub. No Stage database/roles, no startup or CI execution.
BEGIN;
DO $guard$
DECLARE r pg_roles%ROWTYPE;
BEGIN
  IF current_database() <> 'nokmel_production' OR current_user <> 'nokmel_migrator'
    OR session_user <> 'nokmel_migrator' THEN RAISE EXCEPTION 'Wrong production database or migrator'; END IF;
  IF (SELECT count(*) FROM drizzle.__drizzle_migrations) <> 44
    OR (SELECT max(created_at) FROM drizzle.__drizzle_migrations) <> 1798221600000
    OR (SELECT count(*) FROM pg_tables WHERE schemaname='public') <> 64
    THEN RAISE EXCEPTION 'Unexpected schema/ledger; verify hashes against exact approved SHA'; END IF;
  IF EXISTS (SELECT FROM public.stores) OR EXISTS (SELECT FROM public.users)
    OR EXISTS (SELECT FROM public.staging_cod_permits) THEN RAISE EXCEPTION 'Not a fresh database'; END IF;
  SELECT * INTO STRICT r FROM pg_roles WHERE rolname='nokmel_render_production';
  IF NOT r.rolcanlogin OR r.rolsuper OR r.rolbypassrls OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication
    OR EXISTS (SELECT FROM pg_auth_members WHERE member=r.oid)
    OR EXISTS (SELECT FROM pg_class c JOIN pg_namespace n ON c.relnamespace=n.oid WHERE n.nspname IN ('public','drizzle','nokmel_private') AND c.relowner=r.oid)
    OR EXISTS (SELECT FROM pg_namespace WHERE nspowner=r.oid)
    OR EXISTS (SELECT FROM pg_database WHERE datdba=r.oid)
    THEN RAISE EXCEPTION 'Runtime role is not restricted'; END IF;
  IF EXISTS (SELECT FROM pg_class c JOIN pg_namespace n ON c.relnamespace=n.oid
    WHERE n.nspname IN ('public','drizzle','nokmel_private') AND c.relkind IN ('r','p','v','m','f')
    AND (has_any_column_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,REFERENCES') OR has_table_privilege(r.oid,c.oid,'DELETE,TRUNCATE,TRIGGER')))
    THEN RAISE EXCEPTION 'Runtime already has relation grants; do not apply to existing role'; END IF;
END
$guard$;

-- No cross-database ACL changes. Remove implicit PUBLIC access on this fresh
-- application database only. No default grants that would include future tables.
REVOKE ALL ON DATABASE nokmel_production FROM PUBLIC;
GRANT CONNECT ON DATABASE nokmel_production TO nokmel_render_production;
GRANT USAGE ON SCHEMA public, nokmel_private TO nokmel_render_production;

-- Explicit allowlist from the validated Staging runtime contract, with no
-- staging-COD mutation grants. Historical tables remain inert.
GRANT INSERT, SELECT ON TABLE
  public."administrative_audit_events",
  public."auth_throttles",
  public."categories",
  public."channel_buyer_sessions",
  public."channel_buyers",
  public."channel_connections",
  public."channel_inquiries",
  public."channel_link_attempts",
  public."channel_updates",
  public."checkout_carts",
  public."checkout_quotes",
  public."commercial_evidence",
  public."conversation_deliveries",
  public."conversation_message_sources",
  public."conversation_messages",
  public."conversation_telegram_bindings",
  public."conversation_telegram_challenges",
  public."conversation_telegram_policies",
  public."conversation_telegram_prompts",
  public."conversations",
  public."discovery_notes",
  public."discovery_profiles",
  public."inventory",
  public."inventory_reservations",
  public."invitations",
  public."managed_bot_attempts",
  public."managed_bot_enrollments",
  public."manual_payment_attempts",
  public."manual_payment_events",
  public."manual_payment_evidence",
  public."manual_payment_reviews",
  public."manual_wallet_settings",
  public."media_assets",
  public."media_blobs",
  public."memberships",
  public."notification_bot_attempts",
  public."notification_bot_updates",
  public."notification_bots",
  public."notification_delivery_attempts",
  public."notification_events",
  public."notification_intents",
  public."notification_targets",
  public."operation_keys",
  public."order_events",
  public."order_lines",
  public."order_number_counters",
  public."orders",
  public."product_skus",
  public."products",
  public."scheduler_leases",
  public."sessions",
  public."store_shipping_zones",
  public."stores",
  public."users",
  public."value_observations"
TO nokmel_render_production;
GRANT DELETE, INSERT, SELECT ON TABLE
  public."checkout_cart_items",
  public."conversation_telegram_messages",
  public."founder_mfa_challenges",
  public."founder_mfa_factors",
  public."founder_recovery_codes",
  public."invitation_recipient_proofs",
  public."manual_payment_evidence_blobs",
  public."provider_bot_claims"
TO nokmel_render_production;
GRANT SELECT ON TABLE
  public."staging_cod_permits"
TO nokmel_render_production;

-- Only the existing column-level UPDATE privileges; no blanket UPDATE.
GRANT UPDATE ("attempts", "blocked_until", "key_hash", "updated_at", "window_started_at") ON TABLE public."auth_throttles" TO nokmel_render_production;
GRANT UPDATE ("display_position", "enabled", "id", "name_ar", "name_en", "revision", "slug", "updated_at") ON TABLE public."categories" TO nokmel_render_production;
GRANT UPDATE ("active_message_id", "active_message_kind", "buyer_id", "cart_editor", "cart_page", "category_id", "checkout_input_update_id", "checkout_quote_id", "checkout_step", "checkout_zone_query", "connection_id", "cursor_stack", "input_state", "language_return_view", "last_order_id", "locale", "navigation_revision", "offers_only", "orders_cursor_stack", "payment_input_update_id", "payment_order_id", "payment_step", "pending_product_id", "product_id", "product_photo_index", "prompt_message_id", "search_query", "simple_view", "updated_at", "view", "view_delivery_until") ON TABLE public."channel_buyer_sessions" TO nokmel_render_production;
GRANT UPDATE ("activated_at", "bot_token_ciphertext", "bot_username", "classic_commands_ready", "id", "linked_by_user_id", "linked_telegram_chat_id", "linked_telegram_user_id", "linked_telegram_username", "provider_verified_at", "status", "updated_at", "webhook_secret_ciphertext", "webhook_secret_hash", "webhook_url") ON TABLE public."channel_connections" TO nokmel_render_production;
GRANT UPDATE ("buyer_id", "buyer_username", "connection_id", "delivered_at", "id", "product_id", "product_name", "provider_message_id", "question", "source_update_id", "status") ON TABLE public."channel_inquiries" TO nokmel_render_production;
GRANT UPDATE ("candidate_chat_id", "candidate_display_name", "candidate_recorded_at", "candidate_telegram_user_id", "candidate_username", "confirmed_at", "confirmed_by_user_id", "connection_id", "expected_telegram_user_id", "expires_at", "id", "managed_provisioning_id", "secret_ciphertext", "secret_hash", "state", "updated_at") ON TABLE public."channel_link_attempts" TO nokmel_render_production;
GRANT UPDATE ("attempts", "buyer_id", "callback_query_id", "connection_id", "kind", "last_error_code", "lease_until", "notice", "payment_evidence_id", "payment_order_id", "payment_proof_file_id", "received_at", "status", "telegram_chat_id", "update_id", "updated_at", "view_revision") ON TABLE public."channel_updates" TO nokmel_render_production;
GRANT UPDATE ("added_unit_price_minor", "cart_id", "quantity", "sku_id", "updated_at") ON TABLE public."checkout_cart_items" TO nokmel_render_production;
GRANT UPDATE ("address_text", "buyer_id", "converted_at", "customer_name", "customer_name_skipped", "customer_phone", "customer_phone_skipped", "id", "other_area_selected", "payment_method", "revision", "status", "updated_at", "zone_id") ON TABLE public."checkout_carts" TO nokmel_render_production;
GRANT UPDATE ("address_text", "buyer_id", "cart_id", "cart_revision", "checkout_key", "confirmed_at", "currency", "customer_name", "customer_name_requirement", "customer_phone", "customer_phone_requirement", "fulfillment_method", "id", "inventory_tracking", "lines", "order_id", "order_intake_revision", "other_area_selected", "payment_expires_at", "payment_instructions_ar", "payment_instructions_en", "payment_method", "payment_recipient_name", "payment_recipient_phone", "pickup_instructions_ar", "pickup_instructions_en", "quantity_limit", "shipping_fee_minor", "status", "subtotal_minor", "total_minor", "updated_at", "version", "zone_id", "zone_name_ar", "zone_name_en") ON TABLE public."checkout_quotes" TO nokmel_render_production;
GRANT UPDATE ("attempts", "claim_token", "conversation_id", "destination", "expires_at", "external_message_id", "failure", "fallback_used", "id", "lease_until", "message_id", "next_attempt_at", "recipient_role", "route_stamp", "started_at", "status") ON TABLE public."conversation_deliveries" TO nokmel_render_production;
GRANT UPDATE ("activation_stamp", "chat_id", "consented_at", "id", "notification_bot_id", "revoked_at", "store_bot_id", "telegram_user_id", "tested_at", "unreachable_at", "user_id", "verified_at") ON TABLE public."conversation_telegram_bindings" TO nokmel_render_production;
GRANT UPDATE ("activation_stamp", "confirmation_hash", "confirmed_at", "expected_telegram_user_id", "expires_at", "id", "notification_bot_id", "observed_at", "observed_chat_id", "observed_telegram_user_id", "owner_user_id", "revoked_at", "store_bot_id", "tested_at", "token_hash") ON TABLE public."conversation_telegram_challenges" TO nokmel_render_production;
GRANT UPDATE ("merchant_relay_disabled_at", "store_bot_fallback_enabled") ON TABLE public."conversation_telegram_policies" TO nokmel_render_production;
GRANT UPDATE ("actor_role", "cancelled_at", "chat_id", "consumed_at", "context", "conversation_id", "endpoint_key", "expires_at", "id", "input_revision", "parent_id", "recipient_binding_id", "telegram_message_id", "telegram_user_id") ON TABLE public."conversation_telegram_prompts" TO nokmel_render_production;
GRANT UPDATE ("buyer_id", "closed_at", "context", "context_id", "context_kind", "id", "last_activity_at", "last_seq", "status", "version") ON TABLE public."conversations" TO nokmel_render_production;
GRANT UPDATE ("archived_at", "archived_by", "business_name", "catalog_size_max", "catalog_size_min", "category", "country", "device_context", "display_name", "evidence_context", "follow_up_date", "interview_date", "market", "next_action", "other_channels", "payment_workflow", "pilot_end_date", "pilot_review_date", "pilot_start_date", "pilot_state", "pilot_type", "primary_channel", "primary_problem", "reason_for_interest", "recruitment_source", "research_state", "revision", "segment", "shipping_workflow", "store_id", "team_size", "tools", "updated_at", "updated_by", "variant_complexity", "weekly_orders_max", "weekly_orders_min") ON TABLE public."discovery_profiles" TO nokmel_render_production;
GRANT UPDATE ("encrypted_seed", "generation", "last_accepted_step", "user_id") ON TABLE public."founder_mfa_factors" TO nokmel_render_production;
GRANT UPDATE ("on_hand", "sku_id", "updated_at") ON TABLE public."inventory" TO nokmel_render_production;
GRANT UPDATE ("expires_at", "id", "order_id", "quantity", "sku_id", "status", "terminal_at") ON TABLE public."inventory_reservations" TO nokmel_render_production;
GRANT UPDATE ("failed_attempts") ON TABLE public."invitation_recipient_proofs" TO nokmel_render_production;
GRANT UPDATE ("accepted_at", "accepted_by", "created_by", "email", "expires_at", "id", "revoked_at", "revoked_by", "token_hash") ON TABLE public."invitations" TO nokmel_render_production;
GRANT UPDATE ("challenge_ciphertext", "challenge_hash", "child_bot_id", "expires_at", "id", "manager_bot_id", "manager_start_update_id", "owner_id", "provisioned_at", "purpose", "revoked_at", "suggested_username", "telegram_user_id", "telegram_username") ON TABLE public."managed_bot_attempts" TO nokmel_render_production;
GRANT UPDATE ("approved_at", "approved_by", "owner_id", "reviewed_at", "revoked_at", "status", "telegram_user_id") ON TABLE public."managed_bot_enrollments" TO nokmel_render_production;
GRANT UPDATE ("buyer_id", "id", "order_id", "sender_phone", "state", "submitted_at", "updated_at") ON TABLE public."manual_payment_attempts" TO nokmel_render_production;
GRANT UPDATE ("enabled", "expiry_hours", "instructions_ar", "instructions_en", "recipient_name", "recipient_phone", "revision", "updated_at") ON TABLE public."manual_wallet_settings" TO nokmel_render_production;
GRANT UPDATE ("byte_size", "content_type", "id", "kind", "original_name", "owner_user_id", "product_id", "product_position", "published_at", "visibility") ON TABLE public."media_assets" TO nokmel_render_production;
GRANT UPDATE ("bot_id", "candidate_chat_id", "candidate_display_name", "candidate_recorded_at", "candidate_telegram_user_id", "candidate_username", "confirmed_at", "confirmed_by_user_id", "expected_telegram_user_id", "expires_at", "id", "managed_provisioning_id", "secret_ciphertext", "secret_hash", "state", "updated_at") ON TABLE public."notification_bot_attempts" TO nokmel_render_production;
GRANT UPDATE ("activated_at", "bot_token_ciphertext", "bot_username", "created_by_user_id", "generation", "id", "last_test_at", "last_test_error_code", "last_test_status", "linked_telegram_chat_id", "linked_telegram_user_id", "linked_telegram_username", "provider_verified_at", "status", "updated_at", "webhook_secret_ciphertext", "webhook_secret_hash", "webhook_url") ON TABLE public."notification_bots" TO nokmel_render_production;
GRANT UPDATE ("aggregate_id", "aggregate_type", "attempts", "dedupe_key", "event_type", "event_version", "id", "last_attempt_at", "last_error_code", "lease_owner", "lease_token", "lease_until", "next_attempt_at", "payload", "sent_at", "status", "target_generation", "target_id", "terminal_at", "updated_at") ON TABLE public."notification_events" TO nokmel_render_production;
GRANT UPDATE ("attempts", "buyer_id", "delivery_message_id", "id", "kind", "last_attempt_at", "last_error_code", "lease_owner", "lease_token", "lease_until", "next_attempt_at", "order_id", "payload", "sent_at", "status", "updated_at") ON TABLE public."notification_intents" TO nokmel_render_production;
GRANT UPDATE ("active", "bot_id", "generation", "id", "kind", "updated_at") ON TABLE public."notification_targets" TO nokmel_render_production;
GRANT UPDATE ("actor_user_id", "key", "operation", "result") ON TABLE public."operation_keys" TO nokmel_render_production;
GRANT UPDATE ("last_number") ON TABLE public."order_number_counters" TO nokmel_render_production;
GRANT UPDATE ("address_text", "buyer_id", "cancellation_reason", "cancelled_at", "carrier", "checkout_key", "cod_follow_up_at", "cod_follow_up_note", "collected_at", "currency", "customer_name", "customer_phone", "delivered_at", "delivery_failed_at", "delivery_failure_reason", "fulfillment_method", "fulfillment_status", "id", "inventory_tracking", "order_number", "other_area_selected", "payment_expires_at", "payment_instructions_ar", "payment_instructions_en", "payment_method", "payment_recipient_name", "payment_recipient_phone", "payment_status", "pickup_instructions_ar", "pickup_instructions_en", "quote_id", "quote_version", "ready_for_pickup_at", "revision", "shipped_at", "shipping_fee_minor", "stock_returned_at", "subtotal_minor", "total_minor", "tracking_number", "updated_at", "zone_id", "zone_name_ar", "zone_name_en") ON TABLE public."orders" TO nokmel_render_production;
GRANT UPDATE ("code", "id", "is_default", "price_minor", "product_id", "updated_at") ON TABLE public."product_skus" TO nokmel_render_production;
GRANT UPDATE ("archived_at", "category_id", "created_by", "description", "description_ar", "description_en", "description_locale", "featured_offer", "id", "name", "name_ar", "name_en", "name_locale", "published_at", "revision", "sale_enabled", "slug", "status", "updated_at") ON TABLE public."products" TO nokmel_render_production;
GRANT UPDATE ("allow_widget_queries", "claim_nonce", "config_fingerprint", "generation", "last_error_code", "lease_until", "phase", "unresolved_external_effect", "updated_at", "webhook_secret_hash", "webhook_url") ON TABLE public."provider_bot_claims" TO nokmel_render_production;
GRANT UPDATE ("generation", "key", "last_finished_at", "last_result", "last_started_at", "lease_until", "owner", "updated_at") ON TABLE public."scheduler_leases" TO nokmel_render_production;
GRANT UPDATE ("csrf_token_hash", "expires_at", "id", "mfa_generation", "mfa_verified_at", "revoked_at", "token_hash", "user_id") ON TABLE public."sessions" TO nokmel_render_production;
GRANT UPDATE ("destinations", "enabled", "fee_minor", "flat_rate", "id", "name_ar", "name_en", "revision", "updated_at") ON TABLE public."store_shipping_zones" TO nokmel_render_production;
GRANT UPDATE ("cash_on_delivery_enabled", "category_layout", "cover_media_id", "created_by", "currency", "default_locale", "delivery_customer_name_requirement", "fulfillment_method", "greeting_ar", "greeting_en", "hidden_storefront_entries", "id", "inquiry_recipient", "inventory_tracking_enabled", "inventory_tracking_reviewed_at", "name", "name_ar", "name_en", "order_intake_enabled", "order_intake_revision", "other_area_shipping_fee_minor", "pickup_customer_name_requirement", "pickup_customer_phone_requirement", "pickup_instructions_ar", "pickup_instructions_en", "quantity_selection_enabled", "settings_revision", "status", "storefront_label_overrides", "storefront_order", "support_phone", "telegram_default_zone_id", "telegram_storefront_mode", "updated_at") ON TABLE public."stores" TO nokmel_render_production;
GRANT UPDATE ("disabled_at", "email", "id", "is_platform_admin", "password_hash", "status", "updated_at") ON TABLE public."users" TO nokmel_render_production;

GRANT EXECUTE ON FUNCTION nokmel_private.lock_channel_buyer(uuid,uuid),
  nokmel_private.lock_membership(uuid,uuid),
  nokmel_private.sync_channel_buyer(uuid,uuid,text,text,text,text,public.store_locale,timestamptz,timestamptz)
TO nokmel_render_production;

DO $check$
BEGIN
  IF has_schema_privilege('nokmel_render_production','public','CREATE')
    OR has_schema_privilege('nokmel_render_production','drizzle','USAGE')
    OR has_schema_privilege('nokmel_render_production','nokmel_private','CREATE')
    OR has_database_privilege('nokmel_render_production',current_database(),'CREATE,TEMP')
    OR has_function_privilege('nokmel_render_production','nokmel_private.stage_cod_operator(text,jsonb,text)','EXECUTE')
    OR has_any_column_privilege('nokmel_render_production','public.staging_cod_permits','INSERT,UPDATE,REFERENCES')
    OR has_table_privilege('nokmel_render_production','public.staging_cod_permits','DELETE,TRUNCATE,TRIGGER')
    OR has_any_column_privilege('nokmel_render_production','public.administrative_audit_events','UPDATE')
    OR has_table_privilege('nokmel_render_production','public.administrative_audit_events','DELETE,TRUNCATE')
    THEN RAISE EXCEPTION 'Unexpected elevated privilege'; END IF;
END
$check$;
COMMIT;

-- After commit verify current_database/current_user and actual provider target with
-- the separate pooled runtime URL. Verify runtime has exactly this ACL inventory
-- and no role memberships; verify migration hashes and no legacy permits.
