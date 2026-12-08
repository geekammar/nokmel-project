CREATE TYPE "public"."administrative_audit_action" AS ENUM('founder.mfa.enroll', 'founder.mfa.verify', 'founder.mfa.recover', 'founder.sessions.revoke', 'merchant.account.disable', 'invitation.issue', 'invitation.reissue', 'invitation.revoke', 'invitation.verify_recipient', 'invitation.accept', 'store.create', 'store.activate', 'store.orders.pause', 'store.orders.resume');--> statement-breakpoint
CREATE TYPE "public"."administrative_audit_outcome" AS ENUM('succeeded');--> statement-breakpoint
CREATE TYPE "public"."administrative_audit_reason" AS ENUM('routine', 'operator_request', 'security', 'recovery');--> statement-breakpoint
CREATE TABLE "administrative_audit_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_user_id" uuid NOT NULL,
	"action" "administrative_audit_action" NOT NULL,
	"target_id" uuid NOT NULL,
	"store_id" uuid,
	"outcome" "administrative_audit_outcome" NOT NULL,
	"reason" "administrative_audit_reason" NOT NULL,
	"correlation_id" uuid,
	"operation_id" uuid,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	"invitation_role" "membership_role",
	"previous_invitation_id" uuid,
	CONSTRAINT "administrative_audit_scope" CHECK (
      case
        when "administrative_audit_events"."action"::text like 'invitation.%' then "administrative_audit_events"."store_id" is not null
        when "administrative_audit_events"."action"::text like 'store.%' then "administrative_audit_events"."store_id" is not null and "administrative_audit_events"."store_id" = "administrative_audit_events"."target_id"
        else "administrative_audit_events"."store_id" is null
      end
    ),
	CONSTRAINT "administrative_audit_invitation_changes" CHECK (
      ("administrative_audit_events"."invitation_role" is not null) = ("administrative_audit_events"."action" in ('invitation.issue', 'invitation.reissue'))
      and ("administrative_audit_events"."previous_invitation_id" is not null) = ("administrative_audit_events"."action" = 'invitation.reissue')
      and "administrative_audit_events"."previous_invitation_id" is distinct from "administrative_audit_events"."target_id"
    ),
	CONSTRAINT "administrative_audit_operation_required" CHECK (
      "administrative_audit_events"."operation_id" is not null
      or ("administrative_audit_events"."action"::text not like 'store.%' and "administrative_audit_events"."action" not in ('invitation.issue', 'invitation.reissue'))
    )
);
--> statement-breakpoint
CREATE UNIQUE INDEX "administrative_audit_operation_unique" ON "administrative_audit_events" USING btree ("actor_user_id","action","operation_id");