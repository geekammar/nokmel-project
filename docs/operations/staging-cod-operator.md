# Protected Stage COD permit operator (source only)

**Do not invoke against any hosted database, create a role, or issue a grant for this PR.**
No new service, workflow, registration, network callback or automatic action is introduced.
The tool is not an API route. It never configures Telegram, opens intake, applies a
migration, sends a notification, delivers a product, or charges anyone.

## Separation of authority

* Founder uses the normal authenticated Staging console and its existing fresh-MFA
  procedure. Confirm the existing enrollment audit operation belongs to the actual store
  and current Founder. The DB function checks the recorded approval/restore has not
  been superseded, the same Founder is currently active, and a matching non-revoked,
  unexpired session is stepped up in the current factor generation within five minutes.
  It reads no session/CSRF token hashes, encrypted factors or recovery secrets.
  This corroborates enrollment and fresh MFA; it is **not proof of a human approving
  this particular COD digest**. A digest detects a changed plan or state; it is not a signature or proof of two-person authorization. Release/use of the dedicated login must be controlled by the independently reviewed, actual human decision. That independent decision is mandatory in the protected
  Lead/Founder approval lane. Do not export cookies, credentials or MFA codes to the CLI.
* One narrowly scoped, explicitly authorized login named `nokmel_stage_cod_operator`
  on the exact Stage clean DB is required. A new credential/role is **not** created by
  the PR. Only this login may execute `nokmel_private.stage_cod_operator(text,jsonb,text)`.
  It needs CONNECT, private schema USAGE, and EXECUTE without grant option on that one
  function. NO app-table/column/sequence rights, role memberships in either direction,
  schema CREATE, DB CREATE/TEMP, privileged role attributes, other user-defined routine
  execution, or object ownership. The stored routine checks effective privileges on
  every plan/apply, including PUBLIC/inherited privileges. Unresolved PUBLIC TEMP or
  any other disallowed privilege is a **BLOCKER**, not authorization to edit database-wide defaults.
  Under a later authorized protected rollout, verify function body/owner/ACL and the
  restricted runtime ACL in [0042](staging-cod-permit-migration.md). Never substitute
  a runtime/migrator/Production/Neon-admin credential or copy credentials to CI.
* Only the separate trusted Render Stage operator environment may receive an operator
  credential, ephemeral for that invocation, **not** a variable available to the web
  application, its build, employees' devices or GitHub Actions. If that isolation or
  an approved way to run this on the Free plan is unavailable, STOP. Protected
  environment access, assurance the login has no disallowed effective access to sibling databases (do not assume absence of CONNECT from this check of the pinned DB), and a matching human approval record are operational gates, not
  facts this source can establish. No billing or plan change is implied.
* Caller identity, DB, TLS/channel binding, exact validated direct Neon host, canonical
  Render service + origin + current deployed health SHA and protected Stage app flags
  are checked. Issue-time DB evidence checks: active store with intake closed and
  tracked COD delivery, current membership and enrollment, two distinct pinned
  Telegram actors, canonical verified webhook ownership claims, both exact managed
  attempts and privately confirmed links, last successful assistant notification
  test/target generation, existing enabled SKU, exact price/zone/fee and unreserved
  stock. No provider request is made. Approval binds immutable evidence plus manager
  claims and linkage revisions. Any missing row, ambiguous binding, changed digest or
  expired window fails closed.

## Separately authorized future use

1. The operator reviews a private nonsecret JSON manifest (ordinary local file, bounded
   4 KiB, not writable by group/world); no real manifest is shipped with this PR. Common
   keys are `id` (the permanent approved permit UUID), `store_id`, `service_id`,
   `release_sha` (original pilot release) and `current_sha` (expected deployed binary).
   For issue also include `owner_id, approved_by, sku_id, zone_id, unit_price_minor,
   shipping_fee_minor, approved_at, expires_at, owner_telegram_id, buyer_telegram_id,
   enrollment_operation_id`. Times are UTC ISO strings with milliseconds, no more than
   four hours, entirely within the approved direct window. Quantity is always 1. No
   private chat message, delivery address, session ID, phone number, token or key is
   accepted. Actor IDs and commercial selectors stay inside the trusted lane.
2. From the reviewed SHA in that lane use the repository's existing Node 24/pnpm/tsx
   installation: `pnpm exec tsx --conditions=react-server scripts/ops/staging-cod/permit.mts plan-issue PATH`.
   The secret manager supplies `NOKMEL_COD_OPERATOR_URL` for this process only; never
   supply it as an argument, log it, or echo it for diagnostics. Do not use runtime env
   files or ordinary CI. Plan runs SERIALIZABLE READ ONLY and prints just the resulting
   state and SHA-256 digest.
3. Founder/Lead must approve **the exact manifest and plan digest** out of band, with the
   current proof and window, before a separate operator can proceed. No automatic plan→apply.
   On that later invocation, in the same trusted lane, supply the approved digest as
   `NOKMEL_COD_APPROVED_DIGEST` and mode `issue`. No prior approval of design/PR suffices.
   The procedure recomputes the digest from a fresh SERIALIZABLE snapshot and either
   inserts the exact unused row, reads back the same unused issuance, or refuses.
   Re-read in a separate read-only transaction. If a connection is lost after commit,
   status is uncertain; never blindly issue again or manufacture a new UUID. A bound,
   revoked or already consumed permit cannot be replaced.
4. Revocation uses a **new** minimal manifest with only the common keys, and distinct
   `plan-revoke` → separately approved `revoke` steps. It matches the permanent row,
   service and original release even after expiry, app upgrade, direct flags disabled
   or loss of the enrollment; it does not rely on stock or child status. A concurrent
   change to the historical binding or an unexpected deployed SHA invalidates the digest.
   Read back `already_revoked`. Revoke/cancel never rearm. If the service itself is
   inaccessible, expiry still prevents use; retain evidence and escalate, do not bypass
   the target, database or approval checks. Clean up the operator credential afterward.

### Connection proof

The CLI uses the same [per-transaction verified client boundary](staging-0042-migration.md#transport-attestation-and-redacted-failures)
as the migration operator. Live service health/SHA, direct endpoint, dedicated operator role,
database, exact manifest/window, out-of-band approval digest and separate readback remain required.
A passing local TLS test does not authorize or prove hosted permit issuance.
