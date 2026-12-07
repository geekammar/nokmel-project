# Release and migrations

Based on Nokmel Release Policy v2.3 and Foundation CI at cf3c95d.

Reviewed merges to main can trigger Staging after CI. The workflow deploys the merged SHA to a Vercel Preview and verifies the protected QA alias before completing. Production uses a separate Vercel project and data with an explicitly approved SHA. The Staging workflow does not apply migrations or configure Telegram.

The repository journal currently reaches `0025` (delivery customer-name control). Apply and verify `0025` on the approved Staging database before the merged application revision receives traffic; the previous application revision remains schema-compatible during the migration window. The same rule applied to `0023` (store pickup and sales process) and `0024` (optional inventory tracking), which are already part of main.

`0025` adds only `stores.delivery_customer_name_requirement` as `NOT NULL DEFAULT 'required'`. Existing stores, quotes and orders therefore stay required. It does not rewrite existing orders. The pre-`0025` application revision ignores the column and keeps working against the migrated schema. After a store chooses `optional` or `hidden`, however, that older revision still requires a name for new delivery quotes, so application rollback is limited for new checkout under those settings. Existing orders remain processable; roll forward rather than dropping the column. Do not apply it to a shared database from a PR or local session; the owner applies it to Staging as a separate approved step before merging to main.

Before rolling back to an application revision from before `0024`, verify that all stores have tracking enabled, all existing orders are tracked, and no untracked checkout quote can still be confirmed. After the first untracked order is created, an application revision from before `0024` does not understand the pinned mode: shipping, pickup handover, cancellation or return of that order expects a reservation that does not exist. Rolling back the migration itself loses the untracked markers. Recover by restoring the post-`0024` application revision, not by dropping the columns.

Before an authorized shared migration confirm the target environment, database and branch, intended migration set, live ledger, recovery point and compatible rollback SHA. Runtime uses the pooled DATABASE_URL. The explicit migrator uses DATABASE_MIGRATION_URL. Repository migrations and GitHub reports cannot prove the live ledger.

Record the app SHA, deployed SHA, migration ledger, feature flags, bot consent and physical acceptance separately. For the current workflow inspect .github/workflows/ci.yml and scripts/deploy-rebuild-staging.mjs. Treat old Render notes and numbered cutover instructions as historical.
