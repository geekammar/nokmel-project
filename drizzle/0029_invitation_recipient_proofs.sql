ALTER TYPE "public"."administrative_audit_action" ADD VALUE 'invitation.prepare_recipient' BEFORE 'invitation.verify_recipient';
--> statement-breakpoint
CREATE TABLE "invitation_recipient_proofs" (
	"invitation_id" uuid PRIMARY KEY NOT NULL,
	"code_hash" text NOT NULL,
	"failed_attempts" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
ALTER TABLE "invitation_recipient_proofs" ADD CONSTRAINT "invitation_recipient_proofs_invitation_id_invitations_id_fk" FOREIGN KEY ("invitation_id") REFERENCES "public"."invitations"("id") ON DELETE cascade ON UPDATE no action;
