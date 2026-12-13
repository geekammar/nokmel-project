CREATE TABLE "provider_bot_claims" (
	"provider" "channel_provider" DEFAULT 'telegram' NOT NULL,
	"provider_bot_id" text NOT NULL,
	"store_id" uuid NOT NULL,
	"role" text NOT NULL,
	"target_row_id" uuid NOT NULL,
	"claim_nonce" uuid NOT NULL,
	"webhook_url" text NOT NULL,
	"webhook_secret_hash" text NOT NULL,
	"allow_widget_queries" boolean DEFAULT false NOT NULL,
	"config_fingerprint" text NOT NULL,
	"generation" integer DEFAULT 1 NOT NULL,
	"phase" text DEFAULT 'reserved' NOT NULL,
	"unresolved_external_effect" boolean DEFAULT false NOT NULL,
	"lease_until" timestamp with time zone NOT NULL,
	"last_error_code" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "provider_bot_claims_provider_provider_bot_id_pk" PRIMARY KEY("provider","provider_bot_id"),
	CONSTRAINT "provider_bot_claims_role" CHECK ("provider_bot_claims"."role" in ('storefront', 'merchant')),
	CONSTRAINT "provider_bot_claims_phase" CHECK ("provider_bot_claims"."phase" in ('reserved', 'mutating', 'completed', 'uncertain')),
	CONSTRAINT "provider_bot_claims_generation_positive" CHECK ("provider_bot_claims"."generation" > 0),
	CONSTRAINT "provider_bot_claims_bot_id_numeric" CHECK ("provider_bot_claims"."provider_bot_id" ~ '^[0-9]{1,20}$')
);
--> statement-breakpoint
CREATE INDEX "provider_bot_claims_store_role_idx" ON "provider_bot_claims" USING btree ("store_id","role");--> statement-breakpoint
CREATE INDEX "provider_bot_claims_target_row_idx" ON "provider_bot_claims" USING btree ("target_row_id");--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "channel_connections"
    WHERE "provider_bot_id" IS NOT NULL
      AND "provider_bot_id" !~ '^[0-9]{1,20}$'
  ) OR EXISTS (
    SELECT 1 FROM "notification_bots"
    WHERE "provider_bot_id" IS NOT NULL
      AND "provider_bot_id" !~ '^[0-9]{1,20}$'
  ) THEN
    RAISE EXCEPTION 'provider_bot_claims_preflight_invalid_bot_id';
  END IF;

  IF EXISTS (
    SELECT 1 FROM "channel_connections"
    WHERE "provider_bot_id" IS NOT NULL
      AND (btrim("webhook_url") = '' OR btrim("webhook_secret_hash") = '')
  ) OR EXISTS (
    SELECT 1 FROM "notification_bots"
    WHERE "provider_bot_id" IS NOT NULL
      AND (btrim("webhook_url") = '' OR btrim("webhook_secret_hash") = '')
  ) THEN
    RAISE EXCEPTION 'provider_bot_claims_preflight_incomplete_claim';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM "channel_connections" c
    JOIN "notification_bots" n
      ON n."provider" = c."provider"
     AND n."provider_bot_id" = c."provider_bot_id"
    WHERE c."provider_bot_id" IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'provider_bot_claims_preflight_cross_role_conflict';
  END IF;
END $$;--> statement-breakpoint
INSERT INTO "provider_bot_claims" (
  "provider",
  "provider_bot_id",
  "store_id",
  "role",
  "target_row_id",
  "claim_nonce",
  "webhook_url",
  "webhook_secret_hash",
  "allow_widget_queries",
  "config_fingerprint",
  "generation",
  "phase",
  "unresolved_external_effect",
  "lease_until",
  "last_error_code",
  "created_at",
  "updated_at"
)
SELECT
  c."provider",
  c."provider_bot_id",
  c."store_id",
  'storefront',
  c."id",
  gen_random_uuid(),
  c."webhook_url",
  c."webhook_secret_hash",
  false,
  encode(
    sha256(
      convert_to(
        c."provider"::text || E'\nstorefront\n' || c."store_id"::text || E'\n' || c."id"::text || E'\n' || c."webhook_url" || E'\n' || c."webhook_secret_hash" || E'\nmessage,callback_query\ndrop_pending=false',
        'UTF8'
      )
    ),
    'hex'
  ),
  1,
  CASE WHEN c."provider_verified_at" IS NOT NULL THEN 'completed' ELSE 'uncertain' END,
  true,
  COALESCE(c."updated_at", now()),
  CASE WHEN c."provider_verified_at" IS NULL THEN 'legacy_unverified' ELSE NULL END,
  c."created_at",
  c."updated_at"
FROM "channel_connections" c
WHERE c."provider_bot_id" IS NOT NULL;--> statement-breakpoint
INSERT INTO "provider_bot_claims" (
  "provider",
  "provider_bot_id",
  "store_id",
  "role",
  "target_row_id",
  "claim_nonce",
  "webhook_url",
  "webhook_secret_hash",
  "allow_widget_queries",
  "config_fingerprint",
  "generation",
  "phase",
  "unresolved_external_effect",
  "lease_until",
  "last_error_code",
  "created_at",
  "updated_at"
)
SELECT
  n."provider",
  n."provider_bot_id",
  n."store_id",
  'merchant',
  n."id",
  gen_random_uuid(),
  n."webhook_url",
  n."webhook_secret_hash",
  false,
  encode(
    sha256(
      convert_to(
        n."provider"::text || E'\nmerchant\n' || n."store_id"::text || E'\n' || n."id"::text || E'\n' || n."webhook_url" || E'\n' || n."webhook_secret_hash" || E'\nmessage,callback_query\ndrop_pending=false',
        'UTF8'
      )
    ),
    'hex'
  ),
  n."generation",
  CASE WHEN n."provider_verified_at" IS NOT NULL THEN 'completed' ELSE 'uncertain' END,
  true,
  COALESCE(n."updated_at", now()),
  CASE WHEN n."provider_verified_at" IS NULL THEN 'legacy_unverified' ELSE NULL END,
  n."created_at",
  n."updated_at"
FROM "notification_bots" n
WHERE n."provider_bot_id" IS NOT NULL;