# Afnan staging transfer inventory

This inventory reads only the old and current databases on the isolated Staging endpoint. The store is fixed to `891e202b-3edc-4f63-b294-dd0c330a5e28` and its expected name is متجر أفنان للعطور. The source ledger must match repository migrations through `0033` and the destination through `0040`.

From the reviewed repository checkout, the Staging operator can run the plan locally with the repository's Node and pnpm versions. Inject `NOKMEL_AFNAN_SOURCE_URL` and `NOKMEL_AFNAN_DESTINATION_URL` from the approved secret manager through the operator's execution environment. Use the direct isolated Staging URLs, each with `sslmode=require` or `verify-full` and `channel_binding=require`. Do not put these URLs in command arguments, files, the repo, or GitHub logs.

```sh
pnpm install --frozen-lockfile
node scripts/ops/staging-afnan/plan.mts plan
```

The report contains counts and collision indicators. It does not print user email, IDs other than the store UUID, provider identifiers, store contents, or database credentials. A successful inventory provides evidence for review. The script accepts only `plan` and cannot transfer, delete, deploy, or change ingress.

## Required transfer review

1. Confirm the exact source snapshot and approved retirement of writers to the old database, including the older Vercel deployment and Telegram ingress. Re-run the plan with writes quiesced before applying anything. Two independent read-only snapshots are suitable for this inventory, not for claiming the transfer has been verified.
2. Review every populated scoped table and its cross-table references. Preserve UUIDs, store settings, categories, media blobs, product and order snapshots, manual payments and evidence, business history, and terminal conversation and delivery history. Preserve legacy bilingual product and order-line fields and leave the additional canonical fields and category display position unset. Validate all non-UUID unique constraints and newly occupied IDs against the same reviewed snapshot.
3. Verify the active owner's exact normalized email and use that already-active non-admin destination identity if confirmed. Rewrite every corresponding user reference while keeping the destination credentials. Represent absent historical actors as disabled non-admin users and preserve the revoked membership. Never transfer any password hashes, sessions, MFA records, invitation tokens, or platform administrator privileges. Treat operation-key candidates as a separate review item because actor identity alone does not prove store ownership.
4. Keep the imported store paused. Retain any bot reference rows required for commerce and conversation history as inert suspended or revoked records with unusable replacements for mandatory secret fields. Preserve historical outcomes with credential fields sanitized. Keep the uncertain provider effect in a restricted reconciliation record with no active claim, and ensure unknown delivery outcomes cannot replay. Do not transfer provider tokens, webhook credentials or URLs, active provider claims, link secrets, or actionable delivery work. Re-linking requires a separate operation.
5. Rehearse an explicit row/column allowlist and FK-ordered transaction on a disposable test database. Compare per-table counts, byte equality for media and payment evidence, rewritten references, business state and order totals, membership, absence of active integrations, and unrelated destination data. An independent post-commit readback and a protected app smoke test must verify the same conditions before retiring the old database. Keep the old database intact on a failed or uncertain check.
