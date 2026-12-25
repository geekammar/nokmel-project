# Protected Stage COD permit operator (source only)

**Do not invoke against any hosted database, create a role, or issue a grant for this PR.**
No new service, workflow, registration or automatic action is introduced. The fixed Founder attestation route never holds the operator DB credential.
The tool is not an API route. It never configures Telegram, opens intake, applies a
migration, sends a notification, delivers a product, or charges anyone.

## Free pilot — exact authority and stage of execution

This source replaces a CLI which assumed Render-like local environment variables. The
CLI now **rejects** CI, Render/web/Production application configuration, driver/proxy/TLS
overrides, app DB URLs and the old `NOKMEL_COD_OPERATOR_URL` transport. Reproducing
Stage variables on a laptop is not attestation. There is no web SQL endpoint, arbitrary
query/target, job dispatcher or additional service. Ordinary users/merchants do not run it.

1. **Independent live gates, not software claims:** before any real use, Lead/Founder must
   approve this exact release, separately prove Render Dashboard shows the pinned service
   actually on Free, and identify an **existing**, private, non-root Linux executor under
   owner control with reviewed checkout/dependencies, access restrictions, and an
   independent custodian who releases a credential only for this specific reviewed
   invocation. No executor, funding, role or access is provisioned here. Do not reuse a
   personal uncontrolled shell, an app shell, CI, Telegram, tickets or shared files for
   credentials. If these gates cannot be evidenced, STOP. The runtime can attest to its
   service, SHA and configuration, **not billing tier or human control of the executor**.
2. Confirm applied 0042 and its validated ACLs. The purpose login must connect only to
   `nokmel_staging_clean`, have an explicit finite password validity no more than
   four hours out (for issue not later than the permit expiry), and inherit no authority
   other than CONNECT, private schema USAGE and the one exact EXECUTE capability.
   Per transaction the CLI checks direct end-to-end client TLS/SCRAM binding, actual
   session/DB, sibling database access, memberships, ownership, grant options, MAINTAIN
   on PG17+, privileged parameter rights, and the reviewed SECURITY DEFINER body's hash,
   owner and configuration. The 0042 function independently enforces its existing effective
   privileges, issuer legality and commercial/tenant checks; no preflight supplants them.
   The current operational review found PUBLIC CONNECT on connectable sibling DBs (and
   PUBLIC TEMP on some). With that topology an operator login inherits forbidden rights,
   even if it has no explicit grants of its own. **Live issuance is blocked**; keep this
   check. Revoking a grant on the named login alone cannot cancel one granted to PUBLIC.
   Any sibling-wide privilege redesign requires its own impact review and approval,
   not this PR; do not create a login merely to discover this known blocker.
   Deny is not authority to edit public defaults. The login is capable of invoking its
   one function directly: per-invocation credential custody, and later disabling/ending
   access, are mandatory independent controls; a digest is not authority.
3. The isolated executor and authenticated Founder use **separate sessions**. Prepare a
   fresh owner-only (0700) local exchange directory outside the checkout and a regular
   owner-only JSON manifest (≤4 KiB, no links). Common exact fields:
   `id,store_id,service_id,release_sha,current_sha`. For issue also:
   `owner_id,approved_by,sku_id,zone_id,unit_price_minor,shipping_fee_minor,approved_at,expires_at,
   owner_telegram_id,buyer_telegram_id,enrollment_operation_id`. No private chat text,
   address, phone, password, DB credential, token, user cookie or MFA code goes in the
   manifest. Use real approved Stage actors/item/zone only; do not open public intake.
4. In the reviewed/clean checkout matching the actual deployed SHA: 
   invoke the managed, pinned Node 24 directly with `--conditions=react-server --import tsx scripts/ops/staging-cod/permit.mts MODE MANIFEST_PATH PRIVATE_DIR`. The custodian launches a clean environment: only `NODE_ENV=production`, trusted `PATH`/`HOME`, optional `LANG`/`LC_ALL`/`TZ`, and for action only the approved digest. No inherited npm wrapper, CI/Render/app key, Node preload/module paths, Git or loader overrides.
   Choose `plan-issue` or `plan-revoke` first (no approved digest). The CLI creates
   `request.json` (0600) with a fresh unpredictable challenge kept by this process.
   In the existing Stage Founder console for the exact store, open **COD operator**.
   Upload this private request, check each displayed field, mode, challenge/digest and
   action, step up MFA, then explicitly type the operation-specific confirmation. A login
   or MFA alone does not approve a COD request. Pass **only** the private receipt back
   to `receipt.json` (0600) in the same isolated directory, within 60 seconds.
   Transfer neither a Founder session nor its CSRF/MFA proof to the executor. A stale
   receipt, wrong host or a different process after a Free restart means start a new
   read-only plan; do not weaken the guard.
5. The CLI checks the current SHA via pinned HTTPS health, then fetches only the
   ephemeral public key from that same pinned Stage origin (no redirects, cookies or
   caching). A POST can sign **only** a bounded, manually confirmed request on that
   Stage, after a locked current Founder/session/fresh-factor check. Only the canonical
   challenge and public key can be read without the Founder; no actor/selector/digest,
   secret or row is returned. The process-local Ed25519 key is different for issue vs
   cleanup and changes with the deployment and, for issue, the actual direct window,
   configured permit ID, approved actors and service context. On restarts/load-balancing,
   missing/expired scope or any mismatch, reject. Proofs bind the operation, exact
   manifest, expiry, caller-generated challenge and (when mutating) DB-approved digest.
6. The custodian releases the **dedicated** short-lived credential only after checking
   the current decision, through a prearranged private **anonymous Linux pipe on FD 3**
   for this invocation. The executor does not read it until it verifies the fresh Stage
   receipt. Do not paste a URI into shell/chat, pass it on argv, store it in a web/build
   variable or use a broad credential. The CLI rechecks canonical HTTPS key/SHA,
   challenge, time and scope immediately before the fixed DB function. No hosting
   upgrade/shell, Render key, cloud key store, GitHub secret, app credential, or SQL
   grant change is made by this code. Unproved/absent previously approved custody
   remains a live **NO-GO**.
7. A successful plan prints only state and the DB's digest. The Lead/Founder must
   separately approve **that exact plan digest**. A distinct invocation for `issue`
   or `revoke` supplies `NOKMEL_COD_APPROVED_DIGEST` (not secret), uses a new private
   directory/challenge, a fresh confirmed receipt, and a separately released pipe.
   Plan signatures cannot mutate; receipts from another invocation cannot be reused.
   The SQL routine checks the exact digest against current DB evidence and consumes
   no more than the original one-row approval. A separate verified read-only
   transaction must observe the expected settled state and same digest. On any
   failure/unknown commit, **never retry a write**: re-plan read-only, review
   evidence and escalate. Keep only minimal redacted audit evidence; clear exchange
   files under owner custody and retire access. Expired/consumed/revoked permits
   cannot be rearmed. Normal cancellation releases reserved stock; never ship or collect.
8. Closing the window disables new Telegram/COD acceptance, independently of cleanup.
   For emergency/historical revoke, plan and then approve a new `revoke` against the
   original permit/store/service/release and *current* Stage SHA. A new finite login
   may require separate authorization; never auto-renew it. Cleanup is restrictive:
   it remains available when flags are off or the original window expired, cannot
   issue another permit, open intake or erase the audit record. Finish the separate
   manager cleanup per the direct-test runbook. No acceptance proof without real,
   separately authorized actions and readbacks.

### Connection proof

The CLI uses the same [per-transaction verified client boundary](staging-0042-migration.md#transport-attestation-and-redacted-failures)
as the migration operator. Live service health/SHA, direct endpoint, dedicated operator role,
database, exact manifest/window, out-of-band approval digest and separate readback remain required.
A passing local TLS test does not authorize or prove hosted permit issuance.
