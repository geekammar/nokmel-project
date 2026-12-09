ALTER TABLE "founder_mfa_challenges" DROP CONSTRAINT "founder_mfa_challenge_purpose";--> statement-breakpoint
ALTER TABLE "founder_mfa_challenges" ADD COLUMN "encrypted_seed" text;--> statement-breakpoint
ALTER TABLE "founder_mfa_challenges" ADD CONSTRAINT "founder_mfa_challenge_purpose" CHECK (
    ("founder_mfa_challenges"."purpose" = 'login' and "founder_mfa_challenges"."encrypted_seed" is null)
    or ("founder_mfa_challenges"."purpose" = 'enrollment' and "founder_mfa_challenges"."generation" is not null and "founder_mfa_challenges"."encrypted_seed" is null)
    or ("founder_mfa_challenges"."purpose" = 'activation' and "founder_mfa_challenges"."generation" is null and "founder_mfa_challenges"."encrypted_seed" is null and "founder_mfa_challenges"."preauth_hash" = '')
    or ("founder_mfa_challenges"."purpose" = 'initial_enrollment' and "founder_mfa_challenges"."generation" is not null and "founder_mfa_challenges"."encrypted_seed" is not null)
  );