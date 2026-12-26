# Release and migrations

Based on Nokmel Release Policy v2.3, as amended by the owner-approved Staging Development Autonomy addendum of 2026-12-10 and the binding Discovery Starter release decision of 2026-12-26. Foundation CI runs on the reviewed PR head. This document is the permanent release and migration authority; current provider inventory, service IDs, deployment observations, and unresolved account checks belong in dated operational reports, not this policy.

Reviewed merges to `main` may trigger the single approved Render Staging deployment path only after all five Foundation CI jobs pass on that exact commit. The owner-approved setup is one stable Free native Node web service with Render Auto-Deploy set to **After CI Checks Pass**, on `main`. Keep it enabled for ordinary compatible changes; do not manually duplicate the automatic deploy. Production is a separate future service and data target; its auto-deploy stays off and each release receives only an explicitly owner-approved SHA. Application deployment never applies migrations or configures Telegram. Do not combine provider auto-deploy with a second GitHub deploy hook/API workflow.

## Binding owner decision: Discovery Starter (2026-12-26)

This is the current authority for all Nokmel agents and sessions during the isolated Staging Discovery MVP. It supersedes conflicting old approval, independent-human-review, manual-deploy and temporary-test-window instructions in historical specifications, runbooks and reports. Technical safeguards and Production restrictions remain in force. It is not a grant by an agent to itself: the owner explicitly authorized the Lead assistant to review and merge or hand the reviewed PR to the owner.

- Goal: validate the product with 2–3 invited merchants, not enterprise readiness. Prefer the existing Render Free and Neon Free services, reuse existing components, avoid new paid resources, infrastructure, billing, multi-store features and unnecessary operational engineering. Do not create tasks merely to prove or repeat already verified evidence unless the affected behavior changed.
- The authorized Lead assistant performs the technical review of the exact PR head (including its own changes when applicable), records findings honestly, and waits for all five Foundation CI jobs to pass. A second independent reviewer, two-review signoff or separate routine owner merge approval is **not required** for Staging-bound main changes. The Lead can merge the reviewed head or give the owner the PR link if the integration cannot merge. Other coding agents prepare changes and tests, not unreviewed merges into main.
- Use the single Render native auto-deploy path after CI passes on the merged main SHA. Verify the live deploy and health SHA. Do not request a separate routine deployment approval, run duplicate deploys, disable auto-deploy as a default, or skip CI. For schema-incompatible revisions, verify/apply prerequisite migrations and scoped grants before merging to auto-deploying main, or explicitly hold deployment/traffic until ready; do not hide migrations in builds.
- The Lead has standing Staging-only operational authorization below. Carry out routine non-destructive operations within scope without re-requesting owner consent; retain platform-enforced authentication and authorization, and ask only for genuinely missing owner input or materially out-of-scope decisions. Do not impersonate the owner, bypass platform controls or disclose secrets.
- Invited Starter merchants create one store and enter their own dashboard directly; the Founder retains invitation, suspension and revocation controls. The ordinary Staging Discovery flow permits self-serve merchant bot linking, public private-chat buyers and ordinary test checkout/COD when the merchant enables intake. No per-merchant, per-buyer or per-order operator allowlist, fixed actor ID, or temporary approval window for normal Discovery operation. Keep the legacy controlled-COD/direct-test tools and their restrictions scoped to their historical mode; they are not prerequisites for ordinary Discovery checkout. Platform manager configuration is a one-time environment operation, not a per-store ceremony. In Discovery only, an eligible owner's explicit Create/Connect action may restore a missing callback to the fixed configured Stage manager after identity and ingress verification, retaining pending updates. The exact existing callback is left unchanged; any foreign callback or failed check is denied. Never repair on status reads, builds, deployments, or startup, and never extend this behavior to Production or legacy test modes.
- Preserve tenant isolation, authentication, Founder MFA, bot ownership and webhook authentication, rate/size limits, checkout invariants, environment isolation, secret custody and an effective stop/revoke path. Verify live functionality rather than claiming acceptance from CI alone. Use synthetic/test orders only on Staging; no Production credentials or real customer records.
- Production remains a distinct, explicitly owner-approved release with separate database/secrets, required security gates and auto-deploy off. Destructive changes, material data-loss risks, new costs or changes beyond the approved MVP scope still require explicit owner approval.

## Permanent release and merge controls

### Managed-bot enrollment migration 0041

`0041` adds persistent, store-scoped managed-bot enrollment and Founder audit actions. It does not enroll/backfill any store. PR/CI and local sessions must not apply this migration to a shared database; apply it only through the protected release sequence below.

#### Protected release sequence for 0041

1. **Verify the Staging target and migration ledger.** Confirm the environment, the approved database (`nokmel_staging_clean` for the isolated Render Stage), the approved migrator connection (`DATABASE_MIGRATION_URL`, role `nokmel_migrator`) and the live ledger before any write. Step 2 is skipped only if the ledger already shows `0041` applied (idx 41).
2. **Apply `0041` through the approved protected workflow only if not already applied**, using the approved direct migrator connection — never from a PR, CI run or local session.
3. **Apply the reviewed least-privilege runtime grants** below, and only after independently verifying the live identity of the runtime connection. Before any grant operation (this or future), on the actual pooled `DATABASE_URL` connection the Stage application uses, `SELECT current_database(), current_user` must return the approved Staging database (`nokmel_staging_clean`) and the verified runtime role `nokmel_render_staging`; any mismatch stops the grant. Execute the grant on the approved operator/migrator connection.

   ```sql
   GRANT SELECT, INSERT ON TABLE public.managed_bot_enrollments TO nokmel_render_staging;
   GRANT UPDATE (owner_id, telegram_user_id, status, approved_by, approved_at, revoked_at, reviewed_at)
     ON TABLE public.managed_bot_enrollments TO nokmel_render_staging;
   ```

   The runtime must not receive DELETE, TRUNCATE, REFERENCES, TRIGGER, ownership, or any UPDATE outside the seven listed columns.
4. **Verify permissions and migration evidence.** Confirm the ledger row (idx 41) and the effective privileges live: `has_table_privilege('nokmel_render_staging','public.managed_bot_enrollments', …)` for SELECT, INSERT and exactly the seven UPDATE columns, and the absence of everything else.
5. **Merge and deploy only through the approved release path.** The owner or authorized Lead merges the reviewed PR after all five required Foundation CI jobs pass on the exact PR head; the single approved Render Staging deployment path deploys only that reviewed merge.
6. **Verify the deployed SHA** against the reviewed/merged SHA and record it before any acceptance claim.
7. **Complete live managed-bot acceptance** (real Telegram actors using the applicable Discovery acceptance checks below (the legacy seven-gate runbook applies only to its legacy mode)) before claiming Staging acceptance; CI can never substitute for it.

Render automatic deployment must never serve the post-`0041` revision against a database where `0041` and its grants are not yet applied and verified: hold auto-deploy (or otherwise gate traffic) until steps 1–4 are complete. Repository changes, PRs and coding-agent sessions must not change any Render/Neon/provider setting themselves; holding or resuming automatic deployment remains an owner or separately authorized reviewer action.

Enrollment binds a blank Telegram identity only after an authenticated manager challenge; subsequent mismatches fail closed. Do not prepopulate identity from configuration, approve every store, or grant a wildcard. Staging requires isolated deployment/manager configuration. The private test-actor pin applies only to the legacy controlled-test mode, not ordinary Discovery enrollment. Application rollback to a pre-`0041` revision is compatible while no enrollment rows exist; after rows exist, roll forward — dropping `0041` loses enrollment and identity state.

- The owner or authorized Lead merges reviewed PRs after all required Foundation CI checks pass on the exact PR head. Required job names are `verify`, `postgres`, `catalog`, `managed-bot`, and `conversations`. Lead self-review is acceptable for Staging-bound main changes; no independent human review is required. Other coding agents may prepare and push authorized PR changes but have no merge authority.
- Staging automation may deploy only a reviewed merge to `main`, and only after the selected provider confirms all required checks on that exact commit have passed. A failed external status must be investigated against its owning integration; never forge success, suppress application CI failures, or weaken security checks to make a deploy proceed.
- Production auto-deploy remains off. Every Production release requires explicit owner approval of the full 40-character SHA, confirmation that it passed required CI and Staging acceptance, and a recorded prior healthy rollback target.
- Record source SHA, CI run, deploy ID, health response, and effective runtime SHA for each accepted Staging or Production deployment. A missing or mismatched SHA fails acceptance.
- No automatic migration, webhook mutation, credential rotation, or provider-side effect may be hidden in a build, deploy, start, or health-check path.

## Staging development autonomy (binding, 2026-12-10; amended 2026-12-26)

Staging is test-only during Product Discovery and Early MVP. The authorized Lead has standing authorization to perform the following on Staging only, after technical review and the required tests:

- apply reviewed, non-destructive Staging migrations;
- make necessary least-privilege runtime grants;
- run database and browser acceptance and manage isolated Staging test fixtures;
- temporarily isolate and restore Staging webhook paths and repair Staging configuration;
- restart Staging services and verify deployments.

Always verify the exact project, branch, database and target before writing. No routine backup or extra Neon branch is required before an ordinary non-destructive Staging migration. Stop and obtain owner approval for destructive operations or important irreversible data-loss risk. Preserve data and pending Telegram updates; do not delete them without separate approval. Verify the actual deployed SHA and Telegram ingress after a cutover, and record any isolation and the precise restoration action.

The owner or authorized Lead merges reviewed PRs after the required CI. Deployment does not execute migrations. Physical Android acceptance remains separate. Production, destructive operations, important data-loss risks, new paid services, material architecture or product-scope changes and out-of-scope actions require explicit owner approval; routine Staging merges and deployments do not. No Production access, change, deploy, migration, credential or webhook work is authorized by this delegation. Preserve MFA, tenant isolation, Commerce Core and Conversation Core; never weaken tests or security. This addendum supersedes older routine Staging approval and routine recovery-point requirements. Coding agents do not receive this authorization and must not change shared environments.

## Existing Vercel QA-only firewall restriction

The currently approved Vercel QA host is `https://nokmel-rebuild-qa-ammarjab.vercel.app`. The active Vercel firewall restricts authentication, admin, and invitation routes in both locales to that QA host and denies storefront webhook paths matching `^/api/channels/telegram(/|$)` on every other host. Preserve these current Vercel rules and the separate Telegram ingress. This remains the historical/default restriction for the existing Vercel QA path; the owner-approved Render prelaunch exception below is limited to the isolated development Staging service and does not change the Vercel configuration.

Verify the active Vercel firewall/access-control rules and configured `/api/channels/telegram/:connectionId/webhook` ingress origin during any Vercel transition. Do not delete or weaken the existing authentication/invitation restriction. Repository changes, pull requests, and coding-agent sessions must not change any live firewall, Git integration, or provider setting; that remains an owner or separately authorized reviewer action. Preserve current Vercel ingress until its ownership, active routes, and replacement behavior are verified and the owner separately authorizes a specific cutover.

## Owner-approved isolated prelaunch Staging policy (2026-12-19)

For isolated prelaunch development Staging only, the owner explicitly replaces the formerly mandatory external QA perimeter with the environment-scoped application access gate described in [Render Staging](render-staging.md). One shared high-entropy HTTP Basic credential protects every dynamic route except the non-sensitive `/api/healthz`; the service has no Production credentials or data, no live customer data, and no live payment, Telegram webhook or scheduler traffic. Sensitive responses are not cacheable. The gate is additional to application login, Founder MFA/step-up, merchant authorization, CSRF, session security, tenant checks, invitation controls, webhook validation, scheduler authentication, and abuse controls. It must fail closed if enabled without HTTPS origin or credentials.

This is a deliberately scoped risk acceptance for test-only isolated prelaunch Staging, not an independently trusted network perimeter, not authorization for unrestricted public testing, and not approval for real customer credentials/data or live integrations. Basic credentials can be sent directly to the public Render URL and a shared credential does not identify individual users; a compromised credential or application flaw can expose synthetic Staging data. Host and forwarded-header checks remain defense in depth and can be spoofed by a direct caller. Keep all existing Vercel firewall rules and Telegram ingress unchanged. Production never uses the Staging Basic gate and retains its separate release, data-isolation and security review requirements.

The 2026-12-10 policy requiring an independently verified trusted edge before any sensitive Render traffic remains historically accurate for the earlier proposed QA/traffic scope, but is superseded only for this owner's isolated prelaunch development exception. It continues to apply to Production and any live customer, payment, webhook, scheduler, or non-isolated traffic. Before commercial launch, review whether the shared development gate is still appropriate, replace or retire it under owner review, verify production-grade perimeter and monitoring controls, confirm separate credentials/data, and complete all integration and release acceptance gates.

The Render host check in `src/proxy.ts` continues to require `APP_ORIGIN` for its existing sensitive route families. It is only defense in depth: matching caller-supplied `Host` and forwarded headers can pass it. The Staging Basic gate reduces casual exposure but likewise is not a network perimeter. Do not claim either check blocks direct-origin access.

The F01 baseline journal reaches `0030` (store order intake), following `0029` (merchant invitation recipient proof), `0028` (founder mobile enrollment), `0027` (founder MFA) and `0026` (administrative audit). The [founder MFA runbook](founder-mfa.md) covers migration compatibility, key custody, QA alias isolation and founder-session revocation. Apply reviewed migrations before the corresponding application revision receives traffic. For Staging, the standing authorization above applies; Production remains separately owner-approved.

### 0032 durable provider bot claims

`0032` adds `provider_bot_claims` as a durable global registry keyed by `(provider, provider_bot_id)` without `ON DELETE CASCADE`, runs fail-closed preflight duplicate/legacy-validity checks across `channel_connections` and `notification_bots`, and backfills existing non-null numeric bot identities conservatively:

- **Legacy merchant bots (`notification_bots`):** `allow_widget_queries = false` is evidenced unconditionally across all merchant `setWebhook` code paths (`notification-bot.ts`, `managed-bot-webhook.ts`). `0032` records the exact `config_fingerprint` (`phase = 'completed'` when `provider_verified_at` is set, `'uncertain'` otherwise) with `unresolved_external_effect = true` (never inferring pre-cutover `setWebhook` quiescence from `provider_verified_at` alone). Existing ingress, active delivery, managed token refresh, and exact-config same-bot recovery (reusing existing `webhook_url`, `webhook_secret_hash`, and `webhook_secret_ciphertext` without generating a fresh secret) remain supported; secret-rotating relinks/rotations and incompatible config changes remain blocked fail-closed.
- **Legacy storefront bots (`channel_connections`):** Historical `setWebhook` calls derived `allow_widget_queries` from runtime `TELEGRAM_QUANTITY_WIDGET_ENABLED`, which was not persisted in `0031` PostgreSQL. `0032` refuses to guess `false`: it backfills legacy storefront claims with `allow_widget_queries = NULL`, `config_fingerprint = NULL`, `phase = 'uncertain'`, `unresolved_external_effect = true`, and `last_error_code = 'legacy_storefront_widget_unknown'`. Existing storefront webhook ingress stays active and uninterrupted, while webhook mutations (`managed_bot` refresh, relinks, recoveries, and cross-store transfers) fail closed in quarantine until an authorized operator drains pre-`0032` writers, establishes the connection's true `allow_widget_queries` value, and populates `(allow_widget_queries, config_fingerprint)` with the exact canonical SHA-256 fingerprint (sticky `unresolved_external_effect = true` stays set unless pre-cutover quiescence is also established; lease expiry, identical retry success, `provider_verified_at`, or a URL-only `getWebhookInfo` check never clear uncertainty).

After applying `0032` with the approved migrator (`DATABASE_MIGRATION_URL`), provision the following least-privilege runtime grants (`nokmel_runtime` must not receive `TRUNCATE`, `REFERENCES`, `TRIGGER`, ownership, or `UPDATE` on identity/ownership columns `provider`, `provider_bot_id`, `store_id`, `role`, `target_row_id`, `created_at`):

```sql
GRANT SELECT, INSERT, DELETE ON TABLE public.provider_bot_claims TO nokmel_runtime;
GRANT UPDATE (
  claim_nonce, webhook_url, webhook_secret_hash, allow_widget_queries, config_fingerprint,
  generation, phase, unresolved_external_effect, lease_until, last_error_code, updated_at
) ON TABLE public.provider_bot_claims TO nokmel_runtime;
```

Cutover and rollback constraints:

1. Before applying `0032` or serving traffic that writes Telegram child-bot links, disconnects, managed token refreshes, operational notifications, or assistant readiness reads, inventory and isolate every older non-enforcing deployment and background worker sharing the database (including direct/Preview URLs on any provider, forwarding origins, `/api/stores/:id/channel/*`, `/api/stores/:id/managed-bots/*`, `/api/stores/:id/notifications*`, `/api/channels/**`, and notification schedulers) and drain in-flight child-bot link/disconnect/refresh requests. Older binaries bypass `provider_bot_claims`, `C1` recipient verification, and `C4` readiness evaluation, so a mixed-version write window is unsafe even though schema reads/writes on unmodified columns remain structurally compatible.
2. Preflight checks intentionally fail closed on conflicting `provider_bot_id` values across roles/stores or malformed/incomplete historical claim rows; resolve duplicates explicitly before re-running `0032` rather than arbitrarily picking a winner. Do not assume legacy storefront `allow_widget_queries` without verified runtime config; quarantined historical storefronts retain uninterrupted webhook ingress while mutating/refresh paths stay blocked until resolved.
3. Rollback is NOT unrestricted: once `0032` is applied and `provider_bot_claims` tombstones, leases, or generation-fenced assistant records exist, keep `provider_bot_claims` in place (do not drop or truncate it), preserve pending Telegram updates, and keep affected child-bot link/disconnect/managed-webhook/notification routes isolated until an enforcing revision is restored. See the [Merchant Assistant contract](../features/merchant-assistant.md).

### 0033 other-area shipping

`0033` follows `0032`. Apply the reviewed migration before the enforcing application revision serves delivery checkout. It adds:

- `stores.other_area_shipping_fee_minor` (nullable integer, NULL default): NULL means the store has no other-area coverage; 0 is an explicit free-shipping grant; any positive value is the authoritative fee.
- `other_area_selected boolean NOT NULL DEFAULT false` on `checkout_carts`, `checkout_quotes` and `orders`, plus the check constraints `stores_other_area_fee_nonnegative`, `checkout_carts_other_area_zone`, `checkout_quotes_other_area_zone`, `orders_other_area_zone` (an other-area selection never coexists with a zone id).
- A widened `conversations_context_valid` check so the `shipping` conversation context (an explicit cart-anchored shipping inquiry, never a placed order) is accepted.

Defaults are safe: with no configured fee the Telegram delivery-zone step offers «Other / my area is not listed» only as a shipping inquiry through the existing cart-context conversation mechanism — never a payable quote, order, reservation or payment instructions. A configured fee flows through the server-side quote (`quote.ts`) and confirmation fences (`confirm.ts` re-reads the authoritative fee; changed or removed coverage invalidates pending quotes with `checkout_stale`). Pre-`0033` application revisions ignore the new columns, but new other-area quotes/orders require the migrated schema. Rollback is dropping the four columns and the five added constraints and restoring the narrower `conversations_context_valid`; do not drop after other-area orders exist (roll forward instead). No new runtime grants are required beyond existing stores/checkout/orders privileges; if privileges are column-scoped, verify SELECT/UPDATE of the new store column and SELECT/INSERT/UPDATE of the new cart/quote/order flag. Do not apply it to a shared database from a PR or local coding session; the authorized Lead may apply reviewed non-destructive Staging migrations under the standing authorization; Production remains owner-approved and separate.

### SHIP-V1 shipping & fulfillment consolidation (no migration)

SHIP-V1 (unified Shipping & Fulfillment settings) adds **no new migration** and keeps the repository journal at `0033`. Free and fixed delivery pricing reuse the existing synthetic `flat_rate = true` `store_shipping_zones` row pointed to by `stores.telegram_default_zone_id` (never buyer-selectable); area-based pricing uses regular group rows plus the `other_area_shipping_fee_minor` semantics above; newly created delivery stores get an explicit zero-fee flat-rate row and an explicit zero Other-area fee inside the store-creation transaction. A NULL Other-area fee always keeps its historical meaning (no confirmed coverage / shipping inquiry) and is never inferred as free shipping, so explicit inquiry survives every pricing-mode transition; no existing NULL is backfilled. Group destination-conflict enforcement is application-level (per-store advisory lock) over existing columns and validates the EFFECTIVE destination list (omitted destinations are loaded under the row lock and re-checked), covering every active group regardless of row count. The legacy settings and sales-process routes reject requests that still carry the removed shipping/fulfillment fields with `stale_shipping_mutation` instead of silently succeeding. No new runtime grants are required. Existing stores, quotes, orders and the historical `telegram_default_zone_id` data remain readable and valid; an existing regular-zone default is retained when reading or saving unrelated settings. Only an explicit pricing mode or fee change replaces that default.

### 0031 merchant discovery foundation

`0031` follows the F01 baseline ledger of `0030`. Apply the reviewed migration before serving the new Founder-only routes. It adds research tables, a store-name lookup index and an additive audit extension. It does not backfill profiles or change commerce, sessions or invitation rows. The pre-F02 application remains compatible with the migrated schema before F02 writes are enabled and while discovery audit history is absent.

Once discovery audit entries exist, roll forward with a compatible admin reader. The pre-F02 reader filters by `store_id` alone and lacks the discovery action labels. It would place discovery link/unlink entries in platform scope instead of their historical store's scope. Preserve all audit history. Before enabling F02 writes, isolate older incompatible admin deployments sharing the database, including direct deployment URLs, branch/Preview aliases and custom aliases. Verify the exact approved SHA serving QA and that Founder admin routes remain QA-only. If the enforcing revision is unavailable, keep affected admin traffic closed until a compatible revision is restored.

Review effective grants using the approved migrator/operator connection against the verified target. For A, the runtime needs SELECT/INSERT on `discovery_profiles`, and only the following UPDATE columns (including columns used by profile mutations):

```sql
GRANT SELECT, INSERT ON public.discovery_profiles TO nokmel_runtime;
GRANT UPDATE (
  store_id, display_name, business_name, market, country, category, segment, primary_channel, other_channels,
  weekly_orders_min, weekly_orders_max, catalog_size_min, catalog_size_max, variant_complexity,
  tools, team_size, device_context, payment_workflow, shipping_workflow, recruitment_source,
  primary_problem, reason_for_interest, evidence_context, research_state, interview_date, pilot_state,
  pilot_type, pilot_start_date, pilot_end_date, pilot_review_date, follow_up_date, next_action, archived_at,
  archived_by, updated_by, updated_at, revision
) ON public.discovery_profiles TO nokmel_runtime;
GRANT INSERT ON public.discovery_notes TO nokmel_runtime;
```

The A pilot-history insert uses no `RETURNING`. The evidence trigger checks the profile's locked store association for new manual journey notes and reads existing evidence for corrections or offer references. Provision SELECT alongside INSERT as needed in B/C/D for enabled evidence features. No evidence UPDATE, DELETE, TRUNCATE or ownership. No profile DELETE/TRUNCATE or UPDATE of identity/creation columns. Preserve F01 grants on stores, operations and Founder locks and existing audit SELECT/INSERT; if audit privileges are column-scoped, add SELECT on `discovery_store_id` and INSERT on `discovery_store_id`, `discovery_evidence_id`. No audit UPDATE/DELETE/TRUNCATE.

The authorized Lead verifies exact-head CI and the Stage ledger and privileges under the standing Staging authorization. Verify `/api/admin/merchants` and future localized pages remain under the QA-only rules before enabling access. No deployment workflow applies SQL or grants. [F02 contract](../features/merchant-discovery.md).

### 0030 store order intake cutover

`0030` adds defaulted columns to `stores` (intake enabled, revision 0) and `checkout_quotes` (revision 0). Existing active stores and version-zero intake quotes remain compatible; drafts and suspended stores retain their lifecycle. No cart/order snapshots are rewritten. With existing table-level privileges there are no additional grants. If privileges are column-scoped, verify SELECT of the new columns, UPDATE of the two store columns plus `status` and `updated_at`, and INSERT of the quote revision. Activation checks use existing catalog and connection reads and row locks (PostgreSQL requires UPDATE privilege on at least one column of each locked table). Keep the existing Founder locks, operation-key grants and audit SELECT/INSERT; no audit mutation grants.

1. Under the Staging standing authorization, or with explicit owner approval for Production, verify the migration target, exact SQL/ledger and effective runtime privileges. Stop or isolate incompatible order creation before enabling the control commands. Inventory every ingress and deployment sharing the database, including the Telegram storefront webhook `/api/channels/telegram/:connectionId/webhook`, forwarding origins, direct/immutable Preview URLs on every provider, and any workers with order-write access. Drain in-flight old handlers. An alias promotion alone is not isolation. Confirm incompatible endpoints cannot reach an order writer even with legitimate ingress authentication, or remove their access to the database.
2. Apply `0030` as a separately reviewed migration before deploying the enforcing application. Verify exact deploy SHA, isolation and enforcing routes before allowing pause/resume or opening checkout again. A mixed-version window is only schema-compatible; do not rely on intake control in that window. Keep invitation-route cutover guarantees intact.
3. Older versions accept defaulted columns but ignore the switch and revision. After any activation/intake transition, even an older deployment serving a currently resumed store could accept a stale quote. If rolling back the app, keep incompatible quote/confirm handlers isolated and checkout closed until an enforcing revision is restored. Existing operations can continue on compatible paths. Leave the additive columns and audit history in place; dropping or resetting revisions can revalidate an old quote. Staging rollout and enabling control follow the standing Lead authorization; Production retains the owner approval and applicable independent-review requirements.

`0029` adds a recipient-proof table and an audit action. It does not rewrite existing invitations, hashes, expiration, credentials or memberships. New invitations default to 48 hours, with at most one pending invitation per store and normalized email. A fresh Founder session can prepare a verification code for a pending historical invitation without changing its link or expiry. If a historical pair has multiple pending invitations, resolve the extras by revocation or expiry before issuing a replacement. Deliver the code manually in a message separate from the link to the intended email address. Verification is required for every acceptance, including existing accounts, which still authenticate with their current password. Codes expire with the invitation; five failed attempts require replacement. Never capture invite or authentication bodies or replay these screens.

After applying `0029` using the approved migrator, provision the following minimal runtime grants (existing role, per environment, no automatic deployment grants). For Staging, the authorized Lead may make these least-privilege grants under the standing authorization; Production remains owner-approved:

```sql
GRANT SELECT, INSERT, DELETE ON TABLE public.invitation_recipient_proofs TO nokmel_runtime;
GRANT UPDATE (failed_attempts) ON TABLE public.invitation_recipient_proofs TO nokmel_runtime;
```

Retain the existing audit-table SELECT/INSERT grants as described in [Founder audit read runbook](founder-audit-read.md). Verify that the runtime can read, insert, delete and update only `failed_attempts` on the proof table; no hash/identity UPDATE, TRUNCATE, ownership or grant option. Verify effective privileges and ledger before enabling traffic. The restricted-role invitation lifecycle test exercises this exact new-table privilege contract.

Cut over under the Staging standing authorization after Lead technical review, or with explicit owner approval for Production, and drain or isolate every older deployment that can serve invitation routes against the same database, including direct and Preview URLs. Older binaries can still write the schema but can accept an invitation without a code. They are not safe rollback targets with invitation routes enabled. If recovery requires an older revision, keep invitation routes closed until the enforcing revision can be restored.

`0025` adds only `stores.delivery_customer_name_requirement` as `NOT NULL DEFAULT 'required'`. Existing stores, quotes and orders therefore stay required. It does not rewrite existing orders. The pre-`0025` application revision ignores the column and keeps working against the migrated schema. After a store chooses `optional` or `hidden`, however, that older revision still requires a name for new delivery quotes, so application rollback is limited for new checkout under those settings. Existing orders remain processable; roll forward rather than dropping the column. Do not apply it to a shared database from a PR or local coding session. The authorized Lead may apply reviewed non-destructive Staging migrations under the standing authorization; Production remains owner-approved and separate.

Before rolling back to an application revision from before `0024`, verify that all stores have tracking enabled, all existing orders are tracked, and no untracked checkout quote can still be confirmed. After the first untracked order is created, an application revision from before `0024` does not understand the pinned mode: shipping, pickup handover, cancellation or return of that order expects a reservation that does not exist. Rolling back the migration itself loses the untracked markers. Recover by restoring the post-`0024` application revision, not by dropping the columns.

Before a shared migration, confirm the target environment, database and branch, intended migration set, live ledger, compatible rollback SHA and, for Production or any destructive step, the recovery point. Runtime uses the pooled DATABASE_URL. The explicit migrator uses DATABASE_MIGRATION_URL. Repository migrations and GitHub reports cannot prove the live ledger. For Staging, this verification is the authorized Lead's responsibility; Production still requires explicit owner approval.

Record the app SHA, deployed SHA, migration ledger, feature flags, bot consent, provider acceptance, and physical Android acceptance separately. For current automated checks inspect `.github/workflows/ci.yml`; provider-specific inventory, service IDs, and cutover notes belong in owner-reviewed dated deployment evidence, not permanent policy.

### 0034: product original content, expansion only

Adds nullable `products.name`, `description`, `name_locale`, and `description_locale` with per-field presence/length checks. No data rewrite, writer switch, new mandatory input, legacy constraint removal, or snapshot change. The 0034 Drizzle snapshot also reflects the shipping-context constraint already applied by 0033; 0034 SQL does not touch conversations. Applying SQL is a separately approved rollout step, **not** part of merging this PR. Runtime Drizzle table definitions intentionally remain identical to the previous application so either ledger can serve it (an ORM insert lists all declared columns). The new snapshot is the migration target, not permission to regenerate a reverse diff. Do not generate another migration until the next application PR introduces the matching runtime fields and verifies the expected ledger.

This is not permission to enable a canonical-only writer. The old name columns remain NOT NULL intentionally. Before activating that writer, review a second migration permitting canonical-only inserts, ensure every catalog/search/checkout/order/conversation reader understands the transition, and gate old deployments from incompatible writes. Orders and quote snapshots must stay immutable. Verify staging target, ledger, privileges and rollback build separately. Before activation, old application code is compatible with the expanded schema; roll back the app and leave the additive columns in place.

Classification checks the exact stored bytes of each Arabic/English pair separately. An identical pair still needs a reliable language decision; a single nonempty slot suggests its locale but does not prove it. Two distinct nonempty values (including differences only in whitespace or Unicode composition) are ambiguous. No classifier output includes text or changes a row. Do not inspect shared products, backfill, log raw content, drop columns or rewrite historical ecommerce data here. Historical decisions, resumable backfill, cutover and any final contraction need separate review and owner approval.

### 0035–0036: gated merchant original-content writer and snapshot readers

Do **not** merge the application cutover onto a branch that auto-deploys until the authorized Lead verifies the correct isolated Staging target already has the reviewed 0034–0036 ledger, runtime grants and healthy rollback target. These SQL files are not executed by the application or CI against shared databases. Never drop or rewrite existing names or order/quote/conversation snapshots. Production, Telegram cutover and a backfill are not authorized by merging. Do not activate a writer with any old app, worker or webhook still able to read or mutate incompatible rows.

0035 permits a canonical product plus its name locale without duplicated legacy names. A legacy row still needs both old name slots; no UPDATE/DELETE is included. Original names and descriptions are resolved independently. Unresolved legacy text remains in its original slots and can be displayed/searched as before. A canonical field is authoritative wherever populated; an empty optional original description never fabricates a translation. Old translated text requires explicit owner reconciliation before content replacement; do not guess or use the UI language. Price, stock, existing links and publication remain separate. Domain-specific instructions and tests cover historic and new snapshots in 0036. Retain markerless historic JSON/rows for the original retention period.

Readiness: verify table-level or least-privilege column SELECT/INSERT/UPDATE for product originals and SELECT/INSERT for original order snapshots; no new ownership, schema, delete or truncate grants. Rehearse authorized manual Grant/SQL on a disposable database and compare canonical/legacy round trips through both AR/EN dashboard and storefront, quote and order lines. After the first canonical-only write, the pre-cutover app cannot be a live rollback target for affected rows. Stop/gate incompatible traffic and roll forward with a compatible reader/writer; do not swap only a domain alias. No synthetic fallback/mirroring or deleting customer products to enable a rollback.

### 0039: transactional merchant membership locks

Apply the reviewed append-only migration before releasing code that uses the
new function. It changes no membership rows and does not enable any service.
The definer is a trusted migration role, never the application role. Require
the function and schema to be owned by the approved migrator and have no
PUBLIC access. Only the environment's verified runtime (already permitted to
read memberships) receives schema USAGE and function EXECUTE via the approved
operator; replace the placeholder with that verified role:

```sql
GRANT USAGE ON SCHEMA nokmel_private TO <runtime_role>;
GRANT EXECUTE ON FUNCTION nokmel_private.lock_membership(uuid, uuid) TO <runtime_role>;
```

Verify the exact target and ledger hash. The trusted definer must have SELECT
and the privilege needed for a membership FOR SHARE (ownership or at least
one UPDATE column); never supply that privilege to the runtime. Inspect the
effective schema/function ACLs including inherited roles and any custom
default grants. No other role besides the trusted owner and approved runtime
should have usage/execute; PUBLIC must have neither. Verify SECURITY DEFINER,
the fixed search_path, no runtime schema CREATE or grant option, and no
any-column UPDATE on memberships for the runtime. Exercise a scoped order
command, reply and managed owner check using isolated synthetic data; reject
cross-store, viewer writes and revoked membership. Missing privileges block
rollout: never widen table grants or remove row locks. This does not grant any
channel buyer updates, approve live integrations, or authorize Production.
Rollback application code only; the previous version still has the known
restricted-role write limitation. Keep the additive helper until no callers
remain; no destructive rollback is needed.

### 0040: verified buyer locks and storefront profile sync

Apply separately after exact reviewed 0039. This migration only adds two private
functions; it rewrites no rows and does not enable any provider. The 0039
operator and its hashes are unchanged and deliberately do not apply 0040.
Before allowing a newer writer, independently verify the exact ledger, trusted
function owner, fixed search path and reviewed scoped SQL. Verify the trusted
definer can SELECT and lock stores/connections and SELECT, INSERT, UPDATE and
lock channel_buyers (normally by verified ownership), independently of runtime
rights. Inspect explicit,
effective and default ACLs; no PUBLIC access or inherited grant, no schema
CREATE or grant option for the runtime. Retain the existing private schema
USAGE. With the reviewed environment-specific role substituted, grant only:

```sql
GRANT EXECUTE ON FUNCTION nokmel_private.lock_channel_buyer(uuid, uuid) TO <runtime_role>;
GRANT EXECUTE ON FUNCTION nokmel_private.sync_channel_buyer(
  uuid, uuid, text, text, text, text, public.store_locale, timestamptz, timestamptz
) TO <runtime_role>;
```

Do not grant table-level or column-level UPDATE on memberships or channel_buyers.
The trusted owner locks an exact store/buyer row. The sync additionally fences
the active store, storefront connection, provider bot and the activation observed
by verified ingress; on conflict only username, display name and last-seen time
change. Keep webhook authentication, exact chat proof, route stamps, provider
transport fencing and sale/session invariants applied by the app. If the row
no longer matches, fail closed. Exercise the scoped receipt and reply paths
with restricted roles and fixture providers before any separately approved
isolated live test. Protected synthetic staging remains no-egress, and nothing
here authorizes real Telegram, applying a live migration, or Production rollout.

## Historical proposal: temporary direct-test Staging Telegram exception (legacy mode only)

A bounded, reduced-defense direct-ingress exception for the isolated Render Stage Telegram pilot is **proposed only** in [release-policy-amendment-proposal-tg-direct-test.md](release-policy-amendment-proposal-tg-direct-test.md), with its activation/rollback steps in [staging-telegram-direct-test-runbook.md](staging-telegram-direct-test-runbook.md). It remains a legacy controlled-test design, not the current approved ordinary Discovery Starter ingress policy; it grants no additional authorization.


### Historical controlled COD migration 0042 — legacy mode only

The [controlled COD acceptance design](staging-controlled-cod-acceptance.md) for the one expressly named existing Stage store is not the disposable-store relay policy and does not amend general order intake. It requires a separately approved **direct-test** window, protected [0042 migration and grants](staging-cod-permit-migration.md), an approved trusted operator, and independent approval of one retained test order; none is implied by merging a Draft or by Foundation CI. Do not run the 0041 workflow against 0042, add secrets to CI, or temporarily resume the store. No Production/relay exception is authorized.


## Discovery Starter pilot — implementation and rollout checklist

The owner selected a small discovery pilot (2–3 invited merchants), emphasizing simplicity, lowest possible cost, and speed of product validation. No multi-store management for newly enrolled Starter accounts, billing platform, new infrastructure or scale work is required. Existing historical data is not deleted. Stage remains isolated from Production.

The owner-approved Discovery mode is authorized for the existing exact Render Staging service only, with the normal invitation/identity, tenant and store intake checks. It uses purpose-specific manager and child webhook secrets, strict direct-request limits, and database-bound owner/child/buyer identities; it is **not** a network perimeter. Platform manager configuration uses the current supported environment-specific setup and exact provider destination checks; it is not a recurring Founder registration or MFA ceremony for each store; never overwrite a foreign URL, never discard pending updates. Remove the temporary operator settings after registration; this does not expire the normal merchant runtime. No fixed buyer, merchant or per-store live test window is required. Invitees link their own bots in the merchant dashboard. Public private-chat buyers use normal store checkout, not the legacy single controlled COD permit. Order alerts reuse the exact committed event and current verified merchant recipient; no new scheduler or worker. Historical controlled orders remain subject to their original guards.

Before Stage rollout: review exact-head CI, existing migration ledger and required migration order (including 0043 if pending), confirm no incompatible shared writers, cleanly isolate the manager credentials and prove exact provider destinations. Verify the deployed SHA, both webhook identities and negative ingress probes, then remove the one-time setup settings. Keep intake closed until a merchant has configured and tested their store; open it through the existing authorized control. Test linking both child bots, public buyer browsing and a synthetic purchase/receipt/merchant alert, with duplicate and cross-tenant rejection. The existing disable switches and revocation checks remain available. No additional paid service or Production rollout is authorized by this PR. All merges and deployment changes follow the binding 2026-12-26 release decision above.
