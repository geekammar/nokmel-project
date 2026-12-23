# Protected isolated Staging migration 0041 — operations runbook

This is the operations authority for the dedicated protected workflow that inspects and applies reviewed migration `0041_managed_bot_enrollment` and its two least-privilege runtime rights on the isolated Render Stage database. It is operations-only: it changes no application behavior and creates no managed-bot implementation. The application-side contract for `0041` lives in [Release and migrations](release-policy.md) (section added by PR #196, reviewed and Lead-approved but not yet merged).

## Why this workflow exists

The repository already carries protected operators for `0039` and `0040`. Migration `0041` (persistent, store-scoped managed-bot enrollment and Founder audit actions) is the last schema step before the post-0041 application revision (PR #196) may ever serve traffic. The post-0041 revision reads `managed_bot_enrollments` on the Founder store page and managed routes; without the migrated schema and the runtime grants it fails (permission denied). This workflow lets the authorized owner apply exactly the reviewed migration and grants as a separate, independently reviewable, protected step — before PR #196 is merged or deployed.

## Immutable pins (no inputs, no mutable code)

| What | Pinned value |
|---|---|
| Reviewed migration head | `32d8a85e9abb40fc3efcc5d8e9d804647c87e7ea` (exact PR #196 head, Lead code-review APPROVE) |
| Reviewed head tree | `b4b17aa987a741cc15205fa40bf8128513b41747` |
| Reviewed journal SHA-256 | `cbf41b88d5fc4201ce26b094262f19901ebd55844e08e8636a9b677c26d93e2e` |
| `0040_scoped_channel_buyers` (idx 40) | when `1797792010000`, SHA-256 `5e27ad9c6826b437e280dcca4b5d2eb170e507fc183d575a76a0d60ebdfa20be` |
| `0041_managed_bot_enrollment` (idx 41) | when `1797960000000`, SHA-256 `afe41c8309c98578cb47d1c629f9c287faff47689e1fe06da3fa20fd438e0d35` |
| Foundation CI evidence | Run `51255456235`, workflow_id `434929661`, head `32d8a85e9abb40fc3efcc5d8e9d804647c87e7ea`, event `pull_request`, 5/5 jobs |
| Endpoint identity pin | SHA-256 of `[direct-host, "nokmel_staging_clean", "nokmel_migrator", "nokmel_render_staging"]` = `ef49c48c60c81315fdb67a5e52c712db16c68727b4cbc31c30c75096c547abb4` (the same reviewed pin as the Staging inbox operator and the Afnan staging plan) |

The apply run checks out the workflow operator code at the run's immutable `main` SHA and reads migration files **only** from the pinned reviewed head via a second sparse checkout. The operator re-verifies the pinned head, tree, journal fingerprint and every SQL blob hash (`git ls-tree`/`git show`) before connecting. Mutable PR code is never executed with database credentials.

## Isolated Staging target (verify before configuring)

- Neon project: `cool-feather-59248255`
- Neon branch: `br-noisy-rice-bd4ou915`
- Database: `nokmel_staging_clean`
- Migrator role: `nokmel_migrator` (direct `DATABASE_MIGRATION_URL`-style connection, not a pooler)
- Runtime role: `nokmel_render_staging` (the role the Stage application actually connects with)
- Direct endpoint host: Neon `ep-…` compute endpoint for that branch/database, never `-pooler`.

## Owner configuration and approval checklist (one-time)

1. On `main`, create the GitHub environment **`nokmel-staging-migration-0041`** with the same protection rules as `nokmel-staging-migration-0039`/`-0040`: required reviewers = the sole owner account (actor id `194697160`), no admin bypass of environment protections.
2. Add the following environment secrets (values never copied into the repository, chat or logs):
   - `NOKMEL_STAGE_0041_DB_HOST` — exact direct endpoint host.
   - `NOKMEL_STAGE_0041_DB_NAME` — `nokmel_staging_clean`.
   - `NOKMEL_STAGE_0041_MIGRATOR` — `nokmel_migrator`.
   - `NOKMEL_STAGE_0041_RUNTIME_ROLE` — `nokmel_render_staging`.
   - `NOKMEL_STAGE_0041_MIGRATION_URL` — direct migrator credential; the operator requires `postgres(ql)://nokmel_migrator@<host>/nokmel_staging_clean`, a password, exactly the query keys `sslmode` (`require` or `verify-full`) and `channel_binding=require`, no fragment, and enforces TLS verification and channel binding at the client.
3. The operator independently cross-checks the three name secrets against the pinned constants and the host against the endpoint fingerprint; any mismatch stops the run before any write. It never fetches or prints credentials, and it verifies the effective runtime role through its catalog privileges — the runtime credential is never used by this workflow.

## Executing inspect (read-only)

1. The owner dispatches **Isolated Staging migration 0041** from `main` with operation `inspect`.
2. The owner approves the pending deployment in environment `nokmel-staging-migration-0041` (native approval — the run itself re-verifies exactly one approving review from the owner).
3. Read the run log. Expected outcomes: `Isolated Staging 0041 state: 0041-absent` (clean pre-state) or `0041-ready` (already fully applied — never re-run apply in that case). Any other failure is a stop condition: read the guarded message and investigate before any retry. Inspect never writes.

## Executing apply (only after separate authorization)

1. Separate owner/Lead authorization is required; this runbook alone is not authorization.
2. The owner dispatches with operation `apply` from `main` and approves in the environment.
3. The operator, inside one write transaction: locks the ledger table; re-verifies the exact pre-state (ledger 0–40, table absent, identities, no custom default ACLs); applies the pinned reviewed `0041` SQL through the official migrator savepoint; verifies the post-migration state (`0041-ungranted`: table shape, owner, PK/FKs/CHECKs, audit enum labels, ledger row, no grants); then issues exactly `GRANT SELECT, INSERT` and `GRANT UPDATE (owner_id, telegram_user_id, status, approved_by, approved_at, revoked_at, reviewed_at)` to `nokmel_render_staging`; verifies `0041-ready` (exact table ACL, exact column ACLs, no DELETE/TRUNCATE/REFERENCES/TRIGGER/ownership, no grant options, no PUBLIC or inherited rights, `has_table_privilege`/`has_column_privilege` proofs); then re-reads durably in a read-only transaction. A failure at any point rolls the transaction back — no partial application can survive.
4. Record the run ID, the printed state and the deployed SHA separately. Re-running apply from `0041-ready` is a no-op (idempotent).

## Release sequencing and the PR #196 ordering proof

1. This operations PR merges to `main` first (owner merges reviewed PRs after required CI).
2. The owner runs **inspect**, then — under separate authorization — **apply**, and confirms `0041-ready` plus the recorded evidence.
3. Only then does PR #196 get rebased onto the new `main` and re-verified with a fresh exact-head Foundation CI (its head necessarily changes), and only then may the owner merge it.
4. Render automatic deployment must stay held until the migration and grants are verified (`0041-ready`) **and** the post-0041 revision is merged and its deployed SHA verified. If Render auto-deploy is ever turned on, it may only be after these steps; changing that provider setting remains an owner/authorized-reviewer action.

The migration identity is byte-for-byte pinned to the reviewed head (`32d8a85`), independent of either branch, so `main` advancing through this operations PR cannot alter what the workflow applies. PR #196 cannot be published before migration and grants are verified because: it is a Draft; merging requires owner action after fresh exact-head CI; the Stage deploy path only deploys reviewed merges; and the post-0041 revision fails closed against an unprepared database — the workflow evidence (`0041-ready`) is the recorded gate.

## Rollback considerations

- **Application rollback before any enrollment row exists:** a pre-0041 application revision remains schema-compatible with the migrated database; the added table is simply unused.
- **After enrollment rows exist:** roll forward, not back. Dropping `0041` loses durable enrollment and proven-identity state; recover by restoring a post-0041 application revision.
- **Grants:** the two runtime grants may be revoked by an owner-authorized operator step if the pilot is disabled, but the enrollment data itself must be preserved; do not truncate or drop the table without separate owner approval.
- **Ledger:** never hand-edit `drizzle.__drizzle_migrations`. If an out-of-band partial state is suspected (table exists but ledger row missing, or grants missing), do not force apply; inspect reports the exact state and the owner decides the recovery under separate authorization.
- **Preflight rejection of custom default ACLs:** the operator rejects any `pg_default_acl` for the migrator (`r`/`f`/`n`). If the environment legitimately contains such defaults, they must be reviewed and removed/adjusted by an owner-authorized operator before apply; the operator will not proceed otherwise.

## Test evidence (Foundation CI, GitHub-hosted only)

- `tests/unit/staging-0041-operator.test.ts` — byte pin of the reviewed 0041 SQL and 0040 SQL against the operator constants, journal shape/fingerprint rejections, transport rejections (pooler host, wrong database/role, missing password, bad `sslmode`/`channel_binding`, extra parameters, fragments) and the shared endpoint pin.
- `tests/db/staging-0041-operator.test.ts` — against a disposable PostgreSQL: inspect-only leaves no trace; apply reaches `0041-ready` with the exact table/ACL contract; idempotent re-apply; wrong-target, incorrect-ledger, unauthorized-privilege, partial-state and out-of-band-`ungranted` rejections; failure atomicity (injected mid-migration failure rolls everything back).
