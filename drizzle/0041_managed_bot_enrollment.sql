CREATE TABLE "managed_bot_enrollments" (
	"store_id" uuid PRIMARY KEY NOT NULL REFERENCES "stores"("id") ON DELETE CASCADE,
	"owner_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT,
	"telegram_user_id" text,
	"status" text NOT NULL,
	"approved_by" uuid NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT,
	"approved_at" timestamptz NOT NULL,
	"revoked_at" timestamptz,
	"reviewed_at" timestamptz NOT NULL,
	CONSTRAINT "managed_bot_enrollments_status" CHECK ("status" in ('active', 'revoked')),
	CONSTRAINT "managed_bot_enrollments_telegram_id" CHECK ("telegram_user_id" is null or "telegram_user_id" COLLATE pg_catalog."C" ~ '^[1-9][0-9]{0,19}$'),
	CONSTRAINT "managed_bot_enrollments_revoked_state" CHECK (("status" = 'revoked') = ("revoked_at" is not null))
);
--> statement-breakpoint
ALTER TYPE "public"."administrative_audit_action" ADD VALUE 'store.managed_bots.approve';
--> statement-breakpoint
ALTER TYPE "public"."administrative_audit_action" ADD VALUE 'store.managed_bots.revoke';
--> statement-breakpoint
ALTER TYPE "public"."administrative_audit_action" ADD VALUE 'store.managed_bots.restore';
--> statement-breakpoint
-- Runtime needs read access for fail-closed authorization, no direct writes.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON "managed_bot_enrollments" FROM PUBLIC;
