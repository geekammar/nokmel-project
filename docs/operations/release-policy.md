# Release and migrations

Based on Nokmel Release Policy v2.3 and Foundation CI at cf3c95d.

Reviewed merges to main can trigger Staging after CI. The workflow deploys the merged SHA to a Vercel Preview and verifies the protected QA alias before completing. Production uses a separate Vercel project and data with an explicitly approved SHA. The Staging workflow does not apply migrations or configure Telegram.

The repository journal reaches `0029` (merchant invitation recipient proof), following `0028` (founder mobile enrollment), `0027` (founder MFA) and `0026` (administrative audit). The [founder MFA runbook](founder-mfa.md) covers migration compatibility, key custody, Vercel alias isolation and founder-session revocation. Apply approved migrations before the corresponding application revision receives traffic.

`0029` adds a recipient-proof table and an audit action. It does not rewrite existing invitations, hashes, expiration, credentials or memberships. New invitations default to 48 hours, with at most one pending invitation per store and normalized email. A fresh Founder session can prepare a verification code for a pending historical invitation without changing its link or expiry. If a historical pair has multiple pending invitations, resolve the extras by revocation or expiry before issuing a replacement. Deliver the code manually in a message separate from the link to the intended email address. Verification is required for every acceptance, including existing accounts, which still authenticate with their current password. Codes expire with the invitation; five failed attempts require replacement. Never capture invite or authentication bodies or replay these screens.

After applying `0029` using the approved migrator, provision the following minimal runtime grants (existing role, per environment, no automatic deployment grants):

```sql
GRANT SELECT, INSERT, DELETE ON TABLE public.invitation_recipient_proofs TO nokmel_runtime;
GRANT UPDATE (failed_attempts) ON TABLE public.invitation_recipient_proofs TO nokmel_runtime;
```

Retain the existing audit-table SELECT/INSERT grants as described in [Founder audit read runbook](founder-audit-read.md). Verify that the runtime can read, insert, delete and update only `failed_attempts` on the proof table; no hash/identity UPDATE, TRUNCATE, ownership or grant option. Verify effective privileges and ledger before enabling traffic. The restricted-role invitation lifecycle test exercises this exact new-table privilege contract.

Cut over with owner approval and drain or isolate every older deployment that can serve invitation routes against the same database, including direct and Preview URLs. Older binaries can still write the schema but can accept an invitation without a code. They are not safe rollback targets with invitation routes enabled. If recovery requires an older revision, keep invitation routes closed until the enforcing revision can be restored.

`0025` adds only `stores.delivery_customer_name_requirement` as `NOT NULL DEFAULT 'required'`. Existing stores, quotes and orders therefore stay required. It does not rewrite existing orders. The pre-`0025` application revision ignores the column and keeps working against the migrated schema. After a store chooses `optional` or `hidden`, however, that older revision still requires a name for new delivery quotes, so application rollback is limited for new checkout under those settings. Existing orders remain processable; roll forward rather than dropping the column. Do not apply it to a shared database from a PR or local session; the owner applies it to Staging as a separate approved step before merging to main.

Before rolling back to an application revision from before `0024`, verify that all stores have tracking enabled, all existing orders are tracked, and no untracked checkout quote can still be confirmed. After the first untracked order is created, an application revision from before `0024` does not understand the pinned mode: shipping, pickup handover, cancellation or return of that order expects a reservation that does not exist. Rolling back the migration itself loses the untracked markers. Recover by restoring the post-`0024` application revision, not by dropping the columns.

Before an authorized shared migration confirm the target environment, database and branch, intended migration set, live ledger, recovery point and compatible rollback SHA. Runtime uses the pooled DATABASE_URL. The explicit migrator uses DATABASE_MIGRATION_URL. Repository migrations and GitHub reports cannot prove the live ledger.

Record the app SHA, deployed SHA, migration ledger, feature flags, bot consent and physical acceptance separately. For the current workflow inspect .github/workflows/ci.yml and scripts/deploy-rebuild-staging.mjs. Treat old Render notes and numbered cutover instructions as historical.
