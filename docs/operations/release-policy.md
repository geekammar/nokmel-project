# Release and migrations

Based on Nokmel Release Policy v2.3 and Foundation CI at cf3c95d.

Reviewed merges to main can trigger Staging after CI. The workflow deploys the merged SHA to a Vercel Preview and verifies the protected QA alias before completing. Production uses a separate Vercel project and data with an explicitly approved SHA. The Staging workflow does not apply migrations or configure Telegram.

The repository journal currently reaches `0023` (store pickup and sales process). Apply and verify `0023` on the approved Staging database before the Batch 03 application revision receives traffic; the previous application revision remains schema-compatible during the migration window.

Before an authorized shared migration confirm the target environment, database and branch, intended migration set, live ledger, recovery point and compatible rollback SHA. Runtime uses the pooled DATABASE_URL. The explicit migrator uses DATABASE_MIGRATION_URL. Repository migrations and GitHub reports cannot prove the live ledger.

Record the app SHA, deployed SHA, migration ledger, feature flags, bot consent and physical acceptance separately. For the current workflow inspect .github/workflows/ci.yml and scripts/deploy-rebuild-staging.mjs. Treat old Render notes and numbered cutover instructions as historical.
