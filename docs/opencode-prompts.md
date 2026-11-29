# Nokmel · OpenCode feature groups

P00 is implemented by the architecture owner. Use one phase per OpenCode session once its predecessor is reviewed and merged. P01–P08 are feature delivery. P09 is release qualification. The first complete COD loop arrives after P05.

## Paste into every session

Work in geekammar/nokmel-project. Use deepseek/deepseek-flash when available. Read AGENTS.md if present, docs/architecture.md and docs/delivery-status.md. Verify origin and fetch main. Branch from current reviewed main; report the base revision. Preserve unrelated changes. Implement only the selected phase. Open a single draft PR with exact-head evidence after pushing the feature branch when authorized. Repository architecture decisions belong to Ammar and the reviewer. Stop and report any decision not covered by the design. Do not merge, deploy or apply remote migrations without explicit authority.

Whole-slice criteria: concrete implementation using a real entry point, Arabic/English and phone-sized UI where applicable, scoped reads and writes, server-owned permission checks, explicit transaction boundaries, idempotent retries for writes, bounded pagination, stable errors, no raw credentials or sensitive evidence in logs. Add focused required tests against real disposable PostgreSQL and deterministic provider fixtures. New business files follow a single responsibility. Extend the architecture import check as new packages and modules appear. Do not add speculative Meta/AI/voice code for the MVP. No fake buttons or success states. Use the existing commands and return exact HEAD, CI links, migrations, test evidence, manual acceptance pending, and limitations. Update delivery status without self-approving. Stop at the selected slice.

## Google Drive report required for every phase

Before handing off, write a concise Markdown report named nokmel-<phase>-<short-head>.md. Include the outcome (PASS, PARTIAL or BLOCKED), phase, full base and final HEAD, Draft PR and CI links, behavior implemented, verification commands and results, migration impact and application status, outstanding manual acceptance, and decisions needed. Exclude secrets, tokens and customer data. Report partial and blocked work too.

Upload to the existing Nokmel Agent Handoff folder (https://drive.google.com/drive/folders/1r9TU89yg10qLDqRqrtmT3vTqmXlbs1z7) using the configured Agent Handoff CLI or rclone gdrive remote. Resolve the folder by ID. Verify the uploaded file matches the local report by checksum or byte-for-byte readback, and obtain its direct file link. Use the folder's existing access permissions. If upload or verification fails, retry through a configured route, keep the local report and state the exact blocker instead of reporting an unverified link. End with the verified Drive report URL, Draft PR URL if opened, final HEAD and outcome. On reruns with a different HEAD, upload a report labeled with that HEAD.

## Review and dependency gate

Start P04 only after P03 is merged and the reviewer confirms the Telegram integration contract. Use the latest reviewed main and verify it contains the predecessor. If it does not, report BLOCKED in Drive and avoid starting another stacked PR. Browser emulation and provider fixtures are engineering checks. Record real Staging linking and device acceptance separately. Never enable remote linking, media uploads or migrations as part of this gate without owner approval.

## Phase prompts

### P01 — Tenant identity and invite onboarding

Implement users, store, membership, invitations and revocable opaque sessions. Platform admin creates draft store and issues/revokes invitations. Token bounded by TTL, single-use and hashed at rest, no leak via logs or onward navigation. Password hashing Argon2id, bounded input and abuse controls, secure cookies, CSRF/origin checks, logout and revoke upon account disable. Consume invite and establish account/membership atomically. Add explicit first-admin bootstrap tested on disposable DB. No public signup. Guard all handlers server-side. Prove expired/revoked/replayed invitation, two concurrent accepts, role boundary, cross-store access, suspended store read-only, session invalidation and clean migration setup.

**Architecture and acceptance.** Define a minimal internal principal and merchant authorization contract. Merchant identity and an external chat recipient are separate records. Verify that a revoked or suspended membership loses write access before any new request. Expose only the merchant/admin screens needed for the invite journey.

### P02 — Merchant setup, catalog and inventory

Implement merchant setup fields, AR/EN, currency, support and pilot shipping zones/fees. Flat categories, one default SKU, draft/explicit publish/archive, price/stock/edit with revision checks, buyer projection used by preview. Implement canonical scoped product/media/storage contracts; validate byte/type, owner and visibility, publish only intended public product media. Approve Staging provider before live upload activation. Add inventory on_hand with canonical stock locks. Specify the reservation contract now and implement reservation rows with the first order writer in P04. Prove same slugs across stores, denied foreign ownership, no draft leakage, disabled categories, validation, stale edits and mobile save/publish without losing inputs. No checkout or remote bot writes.

**Architecture and acceptance.** Make the merchant preview usable on mobile before bot connection; short AR/EN forms with retained invalid inputs. Create explicit shop name, cover, greeting, support and locale fields as required by the existing journey. Keep channel credentials out of store presentation data. Submit a migration manifest and two-tenant publication screenshots.

### P03 — Managed Store Bot and browse

Implement exact-attempt managed bot linking with verified Telegram user and bot identity, short expiry and one-time merchant confirmation. Provider candidate alone cannot bind. Prove retry/recovery for provider success followed by DB failure and recheck expiry/ambiguity inside write. Verify secret before parsing bounded webhook, private chat, persistent dedupe per bot. Separate routing/input state, renderer and active-message reconcile. Implement browse, product images, category/search pagination, locale switch, Home/Back and Ask Seller with validated username and context. Test stale keyboard, wrong bot/secret, two merchants, expired attempts, switching text/media, deleted message, ambiguous transport and restart. Live linking only with approved Staging fixtures.

**Architecture and acceptance.** Implement a real provider-bound ChannelConnection and a store-scoped internal buyer ID. Deduplicate provider IDs within the connection. Expose one common catalog projection and channel-owned view models for home, result list, product and navigation. Any channel-specific identifiers stay outside commerce. No mock Meta adapters. Review bot setup and return navigation with test fixtures before seeking live acceptance.

**Approved Pilot publication policy.** Start stores in draft while owners prepare the catalog and bot. Automatically open to buyers only when the existing setup/publication readiness checks pass and the Managed Bot binding is verified and active. Keep the readiness predicate explicit and test setup and bot completion in either order. Only an authorized store owner may link or disconnect the bot; enforce server-side. Super admins can pause and resume a store. A manual pause survives relinking or setup changes; resume restores public access only if the store is still ready. Block new buyer activity that would create orders while paused or disconnected, and preserve merchant access to existing orders. Subscription expiry and billing are outside P03. Keep the live flag off until Staging acceptance is approved.

### P04 — Transactional COD checkout

Reuse the verified channel-to-internal-buyer binding and the published catalog projection. Reject inactive stores and non-sellable products at quote creation and at confirmation. Persist the active message revision separately from the quote revision. Add server cart and review with validated name/phone/address/zone and editable steps. One COD review and one explicit confirmation. Validate quote/version under lock, generate historical lines/totals, reserve by deterministic SKU locks and create order/COD pending/receipt intent atomically. Distinct checkout idempotency key, replay recovers same reference. My Orders bounded and scoped to buyer with clear current status. Keep durable receipt, remove temporary keyboard and return to current storefront safely. Prove two buyers for the last unit, stale price and shipping fee, replay with different update IDs, tx rollback, wrong buyer, failure after successful business commit, and persistent receipt plus Home after COD.

**Architecture and acceptance.** Prove the use case independently of Telegram: create and confirm a valid quote in a pure PostgreSQL integration test with an internal actor, then separately assert Telegram action mapping. Persist trusted actor/store, approved exact quote version and operation key. Retry a lost response and show the same order number. Assert no network call is made inside the transaction.

### P05 — Merchant order operations

Build Orders details/list and Needs Attention derived from canonical data. Central rules for accept, prepare, ship, deliver, collect and pre-shipment cancel with reason. Address corrections before shipping with before/after audit. Store optional carrier and tracking, failed delivery and COD follow-up. Shipping reduces stock and consumes reservation atomically; cancel releases exactly once. Restock only through explicit physically-returned stock action. Idempotent commands and expected order versions. Report one actionable next step, with reason. Verify ship/cancel race, double submission, unauthorized states, cross-store URL, stable historical totals, and end-to-end COD from setup through fulfillment or cancellation.

**Architecture and acceptance.** Use typed commands with stable error codes, trusted actor and store, operation key and expected version. Persist the initiating actor, operation source and result without raw customer transcripts. Commands must be callable by a future tool boundary without UI or Telegram coupling. Keep notification destinations separate from merchant identity.

### P06 — Vodafone Cash

Implement per-store manual wallet configuration and explicit instructions for the order amount and recipient. Ask for sender phone, then either reference or screenshot. Handle Telegram messages privately and retain minimal data; private object storage, authorized access, cleanup on partial upload failure. Keep a durable submission acknowledgement with Return action. Authorize merchant review and record actor/time/reason; screenshot alone never marks paid. Ship only after verified transfer. Rejection and unpaid expiry release reserve where applicable; late proof creates financial exception without reopening order. Test both proof paths, wrong buyer/order/store, duplicate evidence, review/expiry/cancel races, private media authorization and late transfer. Expose expiry invocation contract for P07.

**Architecture and acceptance.** Keep manual payment evidence separate from verified payment. Use the same payment and order APIs later payment providers can call. Keep payment evidence on a separately authorized private delivery route; do not reuse the public catalog-media path. Cover an interrupted transfer evidence step and resume with exact order context. Display a durable Arabic/English acknowledgement and show the merchant the next action.

### P07 — Notification Bot and real delivery

Implement encrypted token setup, getMe, uniqueness, existing webhook conflict protection, expiring single-use private-chat proof, explicit test, rotate/disconnect. Deliver real order-placed, transfer-review and verified-payment events via the transactional outbox along with buyer receipts. Include authenticated scoped merchant deep links and minimal payload. Implement bounded dispatcher, DB lease/fencing, check active generation, failure and unknown states, retry_after, retries, manual recovery and observability. Queue expiry work using the same scheduler boundary. Verify exact Vercel plan/scheduler cadence before enabling. Test concurrency, crash, ambiguous send, 429, bot rotation, cross-store and actual merchant Telegram receipt from fresh Staging order with approval. Merchant bot is notification-only.

**Architecture and acceptance.** Persist versioned domain event types and recipient targets separately from Telegram payloads. The dispatcher translates events through the selected transport. Preserve a clean seam for future agent tasks without a job engine or agent runtime. Demonstrate that a failed merchant alert cannot unwind a confirmed order.

### P08 — Merchant PWA and mobile UX

Use approved app icons, manifest, HTTPS, same permissions and deep-link handling. Cache only versioned public static assets if a service worker is necessary. No caching authenticated pages or private media and no queued offline writes. Test install and update, logout/switch and back navigation, network loss and forms without draft loss. Verify RTL and LTR at phone/desktop sizes. Write independent physical Android Browser/Standalone acceptance for product publish, accept, review transfer, ship and notification deep link. Report device evidence separately from emulation. Do not claim physical PASS without it.

**Architecture and acceptance.** Use Deep Sapphire tokens, IBM Plex Sans Arabic and Geist. Verify theme, logical layouts, touch targets and focus in both languages. Only use cleared official icons. Include a link from order alerts opening the matching order after sign-in and preserving authorized route context.

### P08 Telegram presentation acceptance

Implement the approved UX v1.1 pre-launch surfaces after native checkout is stable: Rich product card, Rich order review, and a private Widget product configurator for quantity/options and explicit Add to cart. Verify current official Bot API contracts and real supported and fallback clients before enabling. All rendering stays inside the Telegram adapter behind a small capability gate. Keep a complete native product, cart, checkout, and receipt path plus a native recovery command. Bind callbacks and widget queries to verified store, bot, chat, buyer, message and revision. Keep private information out of widget state. Both surfaces use the same cart/checkout commands and operation keys. Prove there is no duplicate cart mutation or order on replay or uncertain delivery, and no loss of context when switching renderers. Report exact-SHA live evidence separately. Cart and timeline widgets are optional. Mini App remains deferred.

### P09 — Release rehearsal

Verify exact current main SHA and all required CI results, Alice projects and plan, Neon target and recovery window, credentials and bot isolation, staging health SHA, migration compatibility and rollback/recovery rehearsal. With approval deploy Staging pinned SHA and run independent Muse tests across two stores/two bots with COD, wallet reference/screenshot, stale callbacks, security and inventory invariants, notification failure/recovery and physical Android PWA. Record pass/fail evidence and blockers, including the approved Rich surfaces and Widget configurator in real Telegram and the complete native fallback. Define first merchants/market/currency and pilot measurement. Produce a release decision. Production migration, domain promotion and rollout each follow Ammar's explicit authorization. Confirm a recovery point, migration ledger, health SHA and smoke before activating eligible merchants. Do not change legacy infrastructure.

**Architecture and acceptance.** Use the repository delivery log as the release evidence index. Prove separate Staging/Production service identities, current permissions, and valid owner approvals before any migration or activation. Record real-device evidence separately from desktop/browser acceptance.
