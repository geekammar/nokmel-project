# Isolated Staging direct-test Telegram ingress — activation and rollback runbook

Status: **temporary, opt-in pilot** for the reduced-defense Staging exception implemented in `audit/tg-direct-security-20261223` (PR #202, merged as `819c7d8`). The operational completion tooling lives in `feat/tg-direct-operational-completion`.

Every step is labeled:

- **READ-ONLY** — safe to run at any time; verifies configuration and provider state, never writes.
- **OWNER** — requires explicit Lead/owner approval; mutates shared Staging state or registers physical Telegram webhooks.

Do not run any `--stage-apply` step from a PR branch, CI, or an agent session without the owner's explicit approval. No production access, no shared configuration changes, no migrations, and no new paid resources.

## 1. Scope and invariants

- Applies only to the protected isolated Render Stage service (app-auth browser gate, `NOKMEL_DEPLOYMENT_ENV=staging`).
- The direct-test window is bounded: `NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_APPROVED=true` plus strict UTC ISO `NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_APPROVED_AT` and `NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_EXPIRES_AT`. The total interval is at most four hours; approval precedes process start. Future-dated approval cannot arm a running process later. Do not schedule approvals in the future. After expiry the runtime denies all Telegram ingress (direct and relay) until the variables are cleaned.
- Pins exactly one store/owner pair (`NOKMEL_STAGING_MANAGED_STORE_ID`, `NOKMEL_STAGING_MANAGED_OWNER_ID`) and the two private Telegram actors.
- Direct mode removes the relay first-hop source-IP trust boundary; the application instead enforces: exact route/host/HTTPS admission, purpose-bound manager secret headers, DB-bound child webhook secrets, pinned store/owner, enrollment checks, bounded body and admission limits.

### Identity allocation (configuration contract, not approval to activate)

Only the existing protected Render Stage service `srv-dcj6akuc6qcc73af6skg` at the exact app origin `https://nokmel-rnd02c-staging.onrender.com` owns this fixed pair. Storefront: `@Nokmelxyz_bot` / `9140192605`; Merchant Assistant: `@Nokmelnotif_bot` / `9114498103`. These public IDs are independent identity pins, not authorization or credentials. Stage validates each configured normalized username and token's bot ID against its purpose before constructing either manager. Older `TELEGRAM_*_MANAGER_*` keys, foreign manager configuration, duplicate identities or webhook secrets, and an incorrect service fail closed. Both usernames and numeric IDs are permanently excluded from child claims, including recovery and manual links. Persisted child records whose ID or normalized username names a manager are quarantined, not erased: they cannot issue child/pairing links, dispatch conversation traffic or enter a child webhook. The provider client distinguishes manager diagnostics/operations from child calls, even if a stale child token survives. No database migration/backfill is involved.

Other deployments do not inherit a manager name, token, or secret. An enabled production deployment would require two **different**, separately reviewed bot identities explicitly configured under `NOKMEL_PRODUCTION_{STOREFRONT,MERCHANT}_MANAGER_{ID,USERNAME,TOKEN,WEBHOOK_SECRET}`. This change does not authorize configuring or accessing Production. Isolated tests use `NOKMEL_DEPLOYMENT_ENV=test` with the separate `NOKMEL_TEST_*` family; that family is unavailable to deployed production runtimes. Never copy credentials between families. Provide Stage credentials only via approved protected storage; no tokens, webhook secrets, or session data in CI, logs, issues or chat.

Before any separate live authorization the operator must confirm, via the relevant custodian, that old consumers no longer control these two IDs; older deployed builds do not inherit this code change. Verify bot identity, capability and existing webhook ownership through the trusted approved Stage lane. An unset webhook is pending; external or uncertain ownership is a stop. Do not overwrite or drop pending updates. Gate and record the store scope separately; this identity change does **not** approve a store, an exception window, provider registration or an infrastructure charge.

### Existing Rooh store is an exception only with its own approvals

The normal [managed-bot relay runbook](render-staging-managed-bots.md) remains limited to newly created disposable test stores. Do not repin that path or use an existing merchant store under its authority. For existing Rooh on **direct-test only** (`58b86706-ffac-446d-9d2f-c79896bf08df`), see the separate [controlled COD plan](staging-controlled-cod-acceptance.md) and [0042 protected release gates](staging-cod-permit-migration.md). A Draft PR, a deployed app, a valid enrollment or a successful dashboard notification test is not authorization for a real COD. Keep persisted and effective store order intake **false**; never resume it temporarily. Without separately approved DDL, selective grants, trusted operator, private actors and a verified, unspent permit, do not request a Rooh COD at all.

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

# Offline disabled-state verification (to run AFTER deactivation; no network):
pnpm exec tsx --conditions=react-server scripts/telegram-direct-preflight.ts --expect-disabled
```

A preflight `FAIL` means ingress is currently denied or would fail its probes. Fix the configuration before any activation step. In direct-test mode also confirm:

- `mode=direct-test`, `directActive=true`, a valid `direct_expiry_valid` window.
- Both manager secrets pass shape/distinct checks and never equal the edge secret.
- Synthetic conversation mode is inactive, quantity widget is off, and legacy `TELEGRAM_*_MANAGER_TOKEN` variables are absent.

Provider notes: `--provider` performs **zero** Telegram network calls unless the environment is an approved, resolved Stage-managed scope; it never reads legacy or Production manager credentials. Its result distinguishes `configuration-only PASS` from `provider-verified PASS`; identity mismatch, missing capability, external webhook ownership or unknown provider state is a FAIL. An `unset` webhook is reported as pending registration, not PASS.

## 3. Activation (OWNER — explicit owner approval required for every step)

1. **OWNER** In Render, on the isolated Stage service only, set the Stage variables:
   - `NOKMEL_STAGING_MANAGED_BOTS_ENABLED=true`
   - `NOKMEL_STAGING_MANAGED_BOTS_SERVICE_ID` = the actual Stage service ID
   - `NOKMEL_STAGING_MANAGED_BOTS_WEBHOOK_ORIGIN` = `APP_ORIGIN` (direct mode requires equality; relay requires a separate origin)
   - `NOKMEL_STAGING_TELEGRAM_INGRESS_MODE=direct-test`
   - `NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_APPROVED=true`
   - `NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_APPROVED_AT` = current owner approval time in canonical UTC ISO format (e.g. `new Date().toISOString()`), before the new runtime starts
   - `NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_EXPIRES_AT` = canonical UTC ISO timestamp, no later than four hours after APPROVED_AT
   - `NOKMEL_STAGING_MANAGED_STORE_ID`, `NOKMEL_STAGING_MANAGED_OWNER_ID` = the exact test store/owner UUIDs
   - `NOKMEL_STAGING_MANAGED_OWNER_TELEGRAM_ID`, `NOKMEL_STAGING_MANAGED_BUYER_TELEGRAM_ID` = distinct private actors
   - Both `NOKMEL_STAGING_{STOREFRONT,MERCHANT}_MANAGER_{USERNAME,TOKEN,WEBHOOK_SECRET}` with dedicated identities and distinct 43–86 char secrets
   - `TELEGRAM_MANAGED_BOTS_ENABLED=true`; keep the browser app-auth pin and canonical origin as-is
   - Remove the legacy `TELEGRAM_*_MANAGER_TOKEN` variables
2. Require `configuration-only PASS`, then provider identity/capability and ownership checks with no failures. Before registration, unset webhooks may report pending registration; this is readiness only, not provider-verified PASS. Run `--stage-preflight` on the exact deployed runtime.
3. **OWNER** Register the manager webhooks (physical Telegram webhook registration):
   ```bash
   pnpm exec tsx --conditions=react-server scripts/register-telegram-managers.ts --stage-apply
   ```
   The script refuses overwriting externally owned webhooks, verifies both manager identities/capabilities, proves wrong-secret/missing-secret rejection and valid-secret admission through the app boundary, then registers and reads back both exact webhooks without dropping pending updates. Re-run `--provider`; require `provider-verified PASS` before proceeding.
4. **OWNER** Enroll the pinned test store from the Founder store page (fresh-MFA platform-admin approval). Enrollment is database-scoped and persistent; it is never implied by the environment pins.
5. **OWNER** Provision both child purposes through the dashboard (manager proof, child creation, confirmation). Verify each child's token identity, provider claim, exact webhook and the dashboard notification test; browse with the separate buyer actor. Only if the separate COD-specific scope and applicable gates are approved, confirm exactly one order and its alert. For existing Rooh the single 0042 permit and closed-intake rules above are mandatory; otherwise stop at browsing and the independent notification test.
6. **OWNER** Run the isolation negatives: unrelated store/owner, unrelated Telegram actor, old secrets, wrong purpose secret, wrong method/query, oversized body, duplicate/replayed updates. Record the deployed SHA and the exact window separately.

## 4. Stop conditions (immediate disable first)

Any of the following is a stop condition: a wrong tenant/actor is admitted, a global claim conflict, external webhook ownership, an uncertain provider mutation, expiry behavior misreported, or any evidence that Production or another shared environment received these variables.

## 5. Rollback and deactivation

Order matters: **disable ingress first, verify denial on the deployed runtime, then clean up.** The active-mode preflight is intentionally NOT the disabled-state check: after deactivation it reports FAILs by design, so it must not be used to verify the disabled state.

1. **OWNER** (Immediate deactivation, no Telegram calls) Remove or correct on the Stage service:
   - `NOKMEL_STAGING_TELEGRAM_INGRESS_MODE`, `NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_APPROVED`, `NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_APPROVED_AT`, `NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_EXPIRES_AT`
   - Set both `NOKMEL_STAGING_MANAGED_BOTS_ENABLED=false` and `TELEGRAM_MANAGED_BOTS_ENABLED=false`, and keep all direct variables removed. Any later relay restoration is a separate approved operation after disabled-state proof and cleanup.
2. **OWNER** Verify denial on the deployed runtime. With a valid-format secret, a wrong secret, and no secret, POST an inert `{update_id: 0}` to any Telegram webhook path on the deployed Stage app. Expected: **404** (`staging_integration_disabled`, hidden) or **503** (`staging_access_unavailable`) — never 200. A 200 while disabled is a stop condition.
3. **READ-ONLY** Offline disabled-state verification:
   ```bash
   pnpm exec tsx --conditions=react-server scripts/telegram-direct-preflight.ts --expect-disabled
   ```
   `disabled-state PASS` requires: the pinned protected Stage environment, no direct-test variables armed, no managed-bot enrollment scope resolves, and both managed flags are explicitly false. This is environment-only proof; it never replaces deployed runtime denial. Run this — not the active-mode preflight — after deactivation.
4. **OWNER** Manager webhooks: `register-telegram-managers.ts` can only register and verify the exact expected webhook URL and always refuses to overwrite an externally owned webhook. **It cannot de-register or re-point a webhook.** Any external webhook cleanup (`deleteWebhook` or re-pointing) is a separately approved owner operation performed manually through the Telegram Bot API — never by this script, never automatic, never dropping pending updates.
5. **OWNER** Enrollment/claims: revocation uses the Founder store page only. Do not hand-edit `managed_bot_attempts`, `provider_bot_claims`, or enrollment rows. Recover by restoring an approved exact Stage deployment revision, not by clearing database claims.
6. **READ-ONLY** Re-run `--expect-disabled` and record the rollback SHA and the runtime denial evidence.

### Partial manager-registration failure and recovery

`--stage-apply` registers the two managers sequentially and verifies each manager's identity, capability and webhook ownership before writing. If the first manager is registered and the second fails (provider error, external ownership, or a failed ingress probe), the run is left partially registered. Recovery:

1. Do **not** attempt manual overwrites or deletions; the script refuses external ownership and any manual change risks unrelated webhooks.
2. Fix the blocking condition, then re-run the same `--stage-apply` command. The already-registered manager re-passes its ownership check (same expected URL) and may be registered again at that same exact URL, and the remaining manager is completed.
3. If the second manager's webhook is externally owned, stop and investigate before any further registration; that URL belongs to another service.
4. Keep pending Telegram updates intact throughout; the script never drops updates.

### Rolling back the identity migration

Disable admission first and verify the hosted denial plus disabled-state preflight as above. Keep the two Stage manager identities quarantined from old builds: do not restore old generic manager credentials or enable legacy providers when reverting the application. Provider cleanup is separate, owner-authorized and verified, with pending updates preserved. Keep enrollment, claims, orders and audit history intact. A code rollback does not undo provider-side changes.

## 6. Verification evidence

- Unit regressions: `pnpm test -- tests/unit/staging-telegram-direct.test.ts tests/unit/staging-telegram-direct-regression.test.ts tests/unit/telegram-direct-preflight.test.ts`
- Database regressions: `pnpm test:db -- tests/db/staging-telegram-direct.test.ts`
- The five Foundation CI jobs (verify, postgres, catalog, managed-bot, conversations) run on the PR head SHA.

Telegram live acceptance and Android physical acceptance remain owner-led field gates and are not marked PASS here.

## Render Free: bounded Founder manager operations (code only; default OFF)

This is an alternative **only for the two pinned manager callbacks**. It is not
a shell, an environment editor, or an issuer for COD. No approval, flag, secret,
window, enrollment, child, order or provider change follows from merging or
deploying this code. Keep direct ingress disabled until separately authorized.
The existing CLI remains unchanged. No token is ever accepted by the browser.

After approval, configure only the canonical Stage service using protected
Stage storage. Independently pin the exact deployed `RENDER_GIT_COMMIT` in
`NOKMEL_STAGING_MANAGER_OPERATOR_SHA`, the actual Founder and current Rooh
owner UUIDs in `NOKMEL_STAGING_MANAGER_OPERATOR_FOUNDER_ID` and
`NOKMEL_STAGING_MANAGER_OPERATOR_OWNER_ID`, and the separately reviewed
`NOKMEL_STAGING_MANAGER_OPERATOR_MODE=register` **or** `cleanup`.
`NOKMEL_STAGING_MANAGER_OPERATOR_APPROVED_AT` and
`NOKMEL_STAGING_MANAGER_OPERATOR_EXPIRES_AT` are strict UTC ISO timestamps:
approval precedes process startup, expiry is at most four hours after approval.
Removal of the opt-in or expiration denies *all* operator actions.
The separate registration window must fit entirely inside the approved direct
window. Do not combine registration and cleanup into a wildcard approval.
Never use the legacy relay, CI, local or another hosting environment for this API.

On the existing Founder store page for Rooh, fresh-MFA Founder only:
**Inspect** both identities / purpose-specific ownership and the selected state
(no mutation), then **Prepare**, review exact ID, purpose, callback, release,
expiry and digest, and type the displayed confirmation for **one** selected
manager. Same-origin, CSRF, the actual active Founder/session/factor, active
Rooh, its current owner and intake=false are rechecked on the server. The
one-use random nonce expires in at most two minutes and is bound to this
session, boot, window, mode, purpose and digest. Registration is allowed *only*
from unset/zero pending after the expected wrong/missing/valid-secret probes.
First register and read back one manager, then explicitly approve the other.
A matching URL is an ownership signal, not proof Telegram currently knows a
particular secret or that a real message has been delivered.

**Cleanup:** disable both managed flags explicitly, remove the direct variables
and COD selector, retain only the correct Stage identity configuration for
the dedicated cleanup, and deploy with its separately approved bounded
cleanup opt-in. The selected manager route must return the real disabled application
response (404/503) to valid, missing and wrong headers. The same protected
Founder flow can then remove only its exactly owned callback, always with
`drop_pending_updates=false`; require readback of unset. A backlog does not
block removal: report independent pending counts before/after without assuming
no intervening arrivals or retention beyond Telegram’s own policy. A foreign
or unreachable sibling does not block this per-purpose cleanup and is never
mutated; stop on any ambiguity about the selected manager itself.
Neither child callbacks nor any other bot are changed. Remove the operator
opt-in afterward and verify the normal disabled gate on the deployed SHA.
Any child cleanup needs its own established ownership-verification lane.

A durable intent in the existing `operation_keys` is committed before the
provider write. A timeout, crash, failed readback or incomplete second change
does **not** release it: inspect the provider/intent before reconciliation;
do not retry, grant a new window automatically, delete a marker, or send
updates to a former consumer. The provider API is not compare-and-swap:
require exclusive custody/external writers frozen throughout the window.
The verified result records only public scope, a digest, time and bounded
provider status/count, never the bot token, webhook secret, payload or raw
upstream error. Keep the store history and order intake unchanged.

A non-mutating **Status and history** action on the same protected Rooh
Founder page remains available after the operational opt-in is removed. It
returns only the fixed manager identity, most recent recorded attempt for
this Founder and purpose (or no record), its outcome/time/release and safe
queue counts. This is **historical provider evidence**, not a new call to
Telegram. On the exact disabled runtime it also checks the local policy,
absence of operator settings, canonical no-store health SHA and the real
application denial with missing/inert valid-format headers. If those hosted
reads fail, the report says unverified, not PASS. The in-window cleanup
probes additionally require denial with the actual selected manager secret.
Freeze configuration/deploys/external writers throughout each operation;
the registrar checks canonical hosted health against the bound SHA before
the plan/write and again before acknowledging verified readback.

### Rooh child cleanup on the same Founder surface (cleanup only, requires a separate approval)

The manager `cleanup` mode still operates on **managers only**. The additional,
mutually exclusive `child-cleanup` mode has no child registration, relink,
disconnect, token replacement, new bot or order operation. Never open a live
provisioning window unless the complete closure sequence for that release was
reviewed and each approval custodian is available. The source window must use
the protected Founder manager registrar in this same release, not the legacy CLI.
Provision children only **after** each corresponding verified registration and
inside that registrar's time bounds. The managed attempt, link and claim must be recorded, including the claim's last update, inside that original interval, not merely the potentially longer direct ingress window. Reserve time for provider completion; stop early if it will not fit. Even one ambiguous or late claim remains blocked for custodian reconciliation, never guessed. Wait out any partial mutation lease and freeze writers before deletion. Use only the pinned owner and buyer. Keep
the two source UTC values in the privately approved operating record.

1. Stop activity, keep public order intake false. Remove direct ingress/COD
   selectors, all direct-test approval keys, set **both** managed flags false.
   Preserve local bot rows, ongoing enrollment, existing owner/actor pins,
   claims, history and protected Stage secrets. No unlink or revocation first.
   Close the shopper/merchant flow; no other writer may touch configurations.
2. With new, separate UTC approval for closure, deploy the same Stage SHA
   using `NOKMEL_STAGING_MANAGER_OPERATOR_MODE=child-cleanup`. Use the normal
   Founder/owner, SHA, interval and Stage pins. Additionally set
   `NOKMEL_STAGING_MANAGER_OPERATOR_SOURCE_APPROVED_AT` and
   `NOKMEL_STAGING_MANAGER_OPERATOR_SOURCE_EXPIRES_AT` to the **exact original
   manager registration approval interval**. These are not a renewed ingress
   window. Gate operates after source expiry only with currently valid cleanup
   approval (early closure is allowed). Do not copy secrets to the browser.
3. Fresh Founder MFA → select one purpose → Inspect → Prepare. Confirm the
   displayed child ID and canonical callback, release, window, digest and
   explicit typed confirmation for precisely this child. The server derives
   the target from the manager's verified operation receipt, the same-window
   Rooh managed attempt, same actor/enrollment/linked owner, link row, persisted
   provider claim/generation, URL and encrypted child credentials. Multiple
   candidates, revoked/missing evidence, a foreign URL, or a manager identity
   stop with no deletion. A partially provisioned child can be inspected only
   with its already-admitted claim and corresponding durable target; a bare
   Telegram ID, orphan, or just a reserved claim is **not enough**.
4. The deployed child route must deny real/missing/wrong header probes while
   disabled. Verify provider child identity and owned URL before removing the
   hook, with `drop_pending_updates=false`, and require empty URL in independent
   readback. Counts are samples. Already unset needs no write. A timeout or
   uncertain effect leaves a durable, no-retry intent; reconcile read-only
   before any subsequent separately approved action. Keep the bot itself,
   the DB history and credentials intact. No credential is emitted. Verified
   removal is not verification of real delivery or COD acceptance.
5. Repeat for the other *bound child*, then disarm child cleanup, use the
   separately approved `cleanup` window for the two managers, and remove all
   operator/source settings. Verify final hosted denial/disarmed state.
   No automatic re-enrollment, reopening, re-registration or reuse of a former
   window. If no children are in scope, skip this entire child window.
