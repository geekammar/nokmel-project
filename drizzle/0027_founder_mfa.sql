CREATE TABLE "founder_mfa_challenges" (
	"token_hash" text PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"purpose" text NOT NULL,
	"generation" uuid,
	"preauth_hash" text NOT NULL,
	"password_binding" text NOT NULL,
	"return_path" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "founder_mfa_challenge_purpose" CHECK ("founder_mfa_challenges"."purpose" = 'login' or ("founder_mfa_challenges"."purpose" = 'enrollment' and "founder_mfa_challenges"."generation" is not null))
);
--> statement-breakpoint
CREATE TABLE "founder_mfa_factors" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"generation" uuid NOT NULL,
	"encrypted_seed" text NOT NULL,
	"last_accepted_step" bigint,
	CONSTRAINT "founder_mfa_nonnegative_step" CHECK ("founder_mfa_factors"."last_accepted_step" >= 0)
);
--> statement-breakpoint
CREATE TABLE "founder_recovery_codes" (
	"user_id" uuid NOT NULL,
	"generation" uuid NOT NULL,
	"digest" text NOT NULL,
	CONSTRAINT "founder_recovery_codes_user_id_generation_digest_pk" PRIMARY KEY("user_id","generation","digest")
);
--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "mfa_generation" uuid;--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "mfa_verified_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "founder_mfa_challenges" ADD CONSTRAINT "founder_mfa_challenges_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "founder_mfa_factors" ADD CONSTRAINT "founder_mfa_factors_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "founder_recovery_codes" ADD CONSTRAINT "founder_recovery_codes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "founder_mfa_challenges_user_idx" ON "founder_mfa_challenges" USING btree ("user_id");--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_mfa_evidence_pair" CHECK (("sessions"."mfa_generation" is null) = ("sessions"."mfa_verified_at" is null));