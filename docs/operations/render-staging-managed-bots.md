# Isolated Render Stage managed Telegram pilot

This protected pilot is opt-in and does not enable production, legacy Vercel routes, a global notification scheduler, direct bot creation, or arbitrary merchant stores. Use only newly created disposable Stage test stores and dedicated Stage manager identities. Do not copy production tokens into Stage. Afnan/other imported stores and any previous Telegram rows are not eligible.

## Preflight and enable

1. On an approved deploy, check Stage health SHA, isolated Neon database/role and ledger through 0040, app login and tenant access. Confirm the separate public ingress is running the reviewed Stage relay and has verified first-hop Telegram source-IP enforcement. Do not use the legacy QA relay.
2. In the Stage dashboard create the new test store using its test owner. Record their UUIDs; explicitly enroll that one store/owner after creation. Use distinct private Telegram owner and buyer test accounts. A different new store requires explicit operator reenrollment; reject automatic access to other stores, even stores owned by the same account.
3. Disable the synthetic Stage conversation mode: set its enabled flag false and remove its fixture-store ID (a present ID also blocks real transport). Keep conversation live delivery and the general notification scheduler disabled. Keep quantity widgets and direct creation disabled.
4. In Render configure the following Stage-only variables (secret values via protected environment settings, never chat, docs or logs):
   - `NOKMEL_STAGING_MANAGED_BOTS_ENABLED=true`
   - `NOKMEL_STAGING_MANAGED_BOTS_SERVICE_ID` = actual Stage Render service ID
   - `NOKMEL_STAGING_MANAGED_BOTS_WEBHOOK_ORIGIN` = independently deployed Stage ingress HTTPS origin
   - `NOKMEL_STAGING_TELEGRAM_EDGE_SECRET` = independent 32+ byte base64url secret, shared only with Stage relay
   - `NOKMEL_STAGING_MANAGED_STORE_ID`, `NOKMEL_STAGING_MANAGED_OWNER_ID` = exact test UUIDs
   - `NOKMEL_STAGING_MANAGED_OWNER_TELEGRAM_ID`, `NOKMEL_STAGING_MANAGED_BUYER_TELEGRAM_ID` = distinct private Telegram actors
   - For each of `NOKMEL_STAGING_STOREFRONT_MANAGER`, `NOKMEL_STAGING_MERCHANT_MANAGER`: `_USERNAME`, `_TOKEN`, `_WEBHOOK_SECRET` = dedicated identities, distinct per manager and from relay secret
   - `TELEGRAM_MANAGED_BOTS_ENABLED=true`, `TELEGRAM_LINKING_APPROVED=true`, `TELEGRAM_NOTIFICATION_BOT_APPROVED=true`
   - Remove the legacy `TELEGRAM_*_MANAGER_TOKEN` variables; they cannot coexist with the pilot. Do not configure off-scope Telegram credentials.
   - Retain the Stage access marker, protected access flag, exact canonical app origin and browser auth pin.
5. In a trusted Stage shell with the approved environment injected, run `pnpm exec tsx --conditions=react-server scripts/register-telegram-managers.ts --diagnose`. Both identities, capabilities and webhook ownership must be healthy. Only after operator approval run `--stage-apply`. This checks both managers' identities, refuses overwriting external webhook ownership, verifies no-proof/wrong-secret rejection and valid direct proof with an empty update, requires public edge rejection of operator traffic, then registers and reads back both exact webhooks without dropping pending updates. No credentials are emitted.
6. In the enrolled store use the existing managed-bot dashboard flows for storefront and notification bot. Open dedicated managers on the pinned owner Telegram account, create each child with suggested username, return to dashboard, open each child and confirm the private proof. Verify each child token identity, provider claim, exact webhook, and dashboard notification test; browse with separate buyer actor. Run isolation negatives with unrelated owner/store, unrelated Telegram actor, old secret, no relay proof, wrong method and scheduler route.

## Limits and rollback

The Stage application pre-binds a child ID only after manager proof and verifies it again under lock before reserving the existing global provider claim; it does not grant runtime UPDATE on provider_bot_id. Exact same-bot retries preserve the immutable ID. Old existing rows, changed bot IDs and manual setup/disconnect are not admitted; an operator must review recovery separately. This pilot supports managed provisioning, basic storefront/test-buyer flow and an owner notification test. The scheduler, conversation transport, widgets and file download remain blocked. Verify end-to-end order notifications separately before claiming release readiness.

Disable managed/link approval and the Stage-specific opt-in first if any boundary fails. Keep provider webhooks unchanged until dedicated operator review; disabled pilot denies ingress and transport. Restore the synthetic conversation fixture only after managed mode is off. Roll back only to an approved exact Stage deployment; do not touch Production, migrate a database, or reuse old credentials on rollback.
