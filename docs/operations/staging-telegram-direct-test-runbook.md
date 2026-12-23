# Isolated Staging direct-test Telegram ingress — activation and rollback runbook

Status: **temporary, opt-in pilot** for the reduced-defense Staging exception implemented in `audit/tg-direct-security-20261223` (PR #202, merged as `819c7d8`). The operational completion tooling lives in `feat/tg-direct-operational-completion`.

Every step is labeled:

- **READ-ONLY** — safe to run at any time; verifies configuration and provider state, never writes.
- **OWNER** — requires explicit Lead/owner approval; mutates shared Staging state or registers physical Telegram webhooks.

Do not run any `--stage-apply` step from a PR branch, CI, or an agent session without the owner's explicit approval. No production access, no shared configuration changes, no migrations, and no new paid resources.

## 1. Scope and invariants

- Applies only to the protected isolated Render Stage service (app-auth browser gate, `NOKMEL_DEPLOYMENT_ENV=staging`).
- The direct-test window is bounded: `NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_APPROVED=true` plus an `NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_EXPIRES_AT` at most 4 hours ahead. After expiry the runtime denies all Telegram ingress (direct and relay) until the variables are cleaned.
- Pins exactly one store/owner pair (`NOKMEL_STAGING_MANAGED_STORE_ID`, `NOKMEL_STAGING_MANAGED_OWNER_ID`) and the two private Telegram actors.
- Direct mode removes the relay first-hop source-IP trust boundary; the application instead enforces: exact route/host/HTTPS admission, purpose-bound manager secret headers, DB-bound child webhook secrets, pinned store/owner, enrollment checks, bounded body and admission limits.

## 2. Preflight (READ-ONLY)

Run from a trusted shell with the Stage environment injected. No credentials are printed.

```bash
# Environment-only configuration, expiry and cross-check preflight:
pnpm exec tsx --conditions=react-server scripts/telegram-direct-preflight.ts

# Same checks plus live Telegram identity/capability and webhook ownership:
pnpm exec tsx --conditions=react-server scripts/telegram-direct-preflight.ts --provider

# Existing read-only manager diagnostics:
pnpm exec tsx --conditions=react-server scripts/register-telegram-managers.ts --diagnose

# Dry-run of the exact ingress probes and registration plan (no webhook writes):
pnpm exec tsx --conditions=react-server scripts/register-telegram-managers.ts --stage-preflight
```

A preflight `FAIL` means ingress is currently denied or would fail its probes. Fix the configuration before any activation step. In direct-test mode also confirm:

- `mode=direct-test`, `directActive=true`, a valid `direct_expiry_valid` window.
- Both manager secrets pass shape/distinct checks and never equal the edge secret.
- Synthetic conversation mode is inactive, quantity widget is off, and legacy `TELEGRAM_*_MANAGER_TOKEN` variables are absent.

## 3. Activation (OWNER — explicit owner approval required for every step)

1. **OWNER** In Render, on the isolated Stage service only, set the Stage variables:
   - `NOKMEL_STAGING_MANAGED_BOTS_ENABLED=true`
   - `NOKMEL_STAGING_MANAGED_BOTS_SERVICE_ID` = the actual Stage service ID
   - `NOKMEL_STAGING_MANAGED_BOTS_WEBHOOK_ORIGIN` = `APP_ORIGIN` (direct mode requires equality; relay requires a separate origin)
   - `NOKMEL_STAGING_TELEGRAM_INGRESS_MODE=direct-test`
   - `NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_APPROVED=true`
   - `NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_EXPIRES_AT` = ISO timestamp, at most 4 hours ahead
   - `NOKMEL_STAGING_MANAGED_STORE_ID`, `NOKMEL_STAGING_MANAGED_OWNER_ID` = the exact test store/owner UUIDs
   - `NOKMEL_STAGING_MANAGED_OWNER_TELEGRAM_ID`, `NOKMEL_STAGING_MANAGED_BUYER_TELEGRAM_ID` = distinct private actors
   - Both `NOKMEL_STAGING_{STOREFRONT,MERCHANT}_MANAGER_{USERNAME,TOKEN,WEBHOOK_SECRET}` with dedicated identities and distinct 43–86 char secrets
   - `TELEGRAM_MANAGED_BOTS_ENABLED=true`; keep the browser app-auth pin and canonical origin as-is
   - Remove the legacy `TELEGRAM_*_MANAGER_TOKEN` variables
2. Re-run the READ-ONLY preflight until it reports `result=PASS`.
3. **OWNER** Register the manager webhooks (physical Telegram webhook registration):
   ```bash
   pnpm exec tsx --conditions=react-server scripts/register-telegram-managers.ts --stage-apply
   ```
   The script refuses overwriting externally owned webhooks, verifies both manager identities/capabilities, proves wrong-secret/missing-secret rejection and valid-secret admission through the app boundary, then registers and reads back both exact webhooks without dropping pending updates.
4. **OWNER** Enroll the pinned test store from the Founder store page (fresh-MFA platform-admin approval). Enrollment is database-scoped and persistent; it is never implied by the environment pins.
5. **OWNER** Provision both child purposes through the dashboard (manager proof, child creation, confirmation). Verify each child's token identity, provider claim, exact webhook and the dashboard notification test; browse with the separate buyer actor and confirm exactly one COD order alert.
6. **OWNER** Run the isolation negatives: unrelated store/owner, unrelated Telegram actor, old secrets, wrong purpose secret, wrong method/query, oversized body, duplicate/replayed updates. Record the deployed SHA and the exact window separately.

## 4. Stop conditions (immediate disable first)

Any of the following is a stop condition: a wrong tenant/actor is admitted, a global claim conflict, external webhook ownership, an uncertain provider mutation, expiry behavior misreported, or any evidence that Production or another shared environment received these variables.

## 5. Rollback and deactivation

Order matters: remove the direct exception first, then restore or fully disable the relay.

1. **OWNER** (Immediate deactivation, no Telegram calls) Remove or correct on the Stage service:
   - `NOKMEL_STAGING_TELEGRAM_INGRESS_MODE`, `NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_APPROVED`, `NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_EXPIRES_AT`
   - If returning to relay: restore the separate `NOKMEL_STAGING_MANAGED_BOTS_WEBHOOK_ORIGIN` and `NOKMEL_STAGING_TELEGRAM_EDGE_SECRET` and clear the store/owner pins (optional legacy pins).
   - If fully disabling: set `NOKMEL_STAGING_MANAGED_BOTS_ENABLED=false` and keep direct variables removed.
2. Verify with the READ-ONLY preflight: `mode=relay` (or `unconfigured` when fully disabled) and no FAIL findings.
3. **OWNER** Manager webhooks: the owner may de-register or re-point them through `register-telegram-managers.ts --stage-apply` under the restored relay configuration. Never overwrite a webhook owned by another service and never drop pending updates; if uncertain, leave webhooks unchanged — a disabled pilot denies ingress and transport regardless.
4. **OWNER** Enrollment/claims: revocation uses the Founder store page only. Do not hand-edit `managed_bot_attempts`, `provider_bot_claims`, or enrollment rows. Recover by restoring an approved exact Stage deployment revision, not by clearing database claims.
5. Re-run the READ-ONLY preflight and record the rollback SHA.

## 6. Verification evidence

- Unit regressions: `pnpm test -- tests/unit/staging-telegram-direct.test.ts tests/unit/staging-telegram-direct-regression.test.ts`
- Database regressions: `pnpm test:db -- tests/db/staging-telegram-direct.test.ts`
- The five Foundation CI jobs (verify, postgres, catalog, managed-bot, conversations) run on the PR head SHA.

Telegram live acceptance and Android physical acceptance remain owner-led field gates and are not marked PASS here.
