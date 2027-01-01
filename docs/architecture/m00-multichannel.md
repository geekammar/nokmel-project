# M00 | Telegram and Messenger architecture decision

2027-01-01 • Proposed for review • Static audit of [main 8d5606229cd13ba251e9407572cb39ff213c9420](https://github.com/geekammar/nokmel-project/tree/8d5606229cd13ba251e9407572cb39ff213c9420). No runtime changes, migration, provider approval or measured latency claimed. Current code takes precedence over the historical milestone in docs/architecture.md.

## Decision and scope

Keep one modular monolith and PostgreSQL. One store can sell via either or both channels with one stock pool, one sales policy, one order history and one dashboard. Start with one active endpoint per store per provider. Merchant Assistant remains a separate Telegram destination. A merchant can operate via dashboard without a Telegram storefront. No automatic cross-channel identity linking, historical inbox import, marketing, new broker, cache or paid service.

## Findings at the pinned revision

Paths below are relative to src/modules unless prefixed by src/.

| Priority | Evidence | Consequence and change |
|---|---|---|
| P0 | src/db/schema.ts:39, channelConnections, channelBuyers and channelUpdates | Provider enum only accepts Telegram. Existing store/provider uniqueness is useful. Bot ciphertext and webhook fields are mandatory, updates assume numeric IDs and Telegram chat. Adding one enum value alone cannot support Pages. |
| P0 | channels/connections.ts:51,64 and channels/buyer-session.ts:24–30 | Generic ID lookup lacks provider predicate while store lock filters Telegram. Buyer sync requires a verified bot and TelegramSender. Scope all provider reads and DB routines before admitting another provider. |
| P0 | founder-read-projections/storefront-readiness.ts:16–25 | Readiness filters Telegram and validates bot username. Trace activation writer and merchant checklist too. A Messenger-only store needs independent proof. |
| P0 | channels/route-browse.ts:546–554 and checkout/confirm.ts:107 onward | Reuse confirmCheckoutTx with replay protection, policy, inventory locks, order insert and notification intent. Do not port this logic into a webhook. |
| P1 | channels/load-view.ts:69–74, channels/view-models.ts, src/db/schema.ts channelBuyerSessions | Reuse product/cart/quote projections. Isolate Telegram presentation evidence, integer message IDs and callback state. Keep shared shipping policy even though telegram_default_zone_id has a legacy name. |
| P1 | channels/webhook.ts:73–84, channels/conversations/relay-worker.ts:65–69, notifications/targets.ts | Current event claims and relay delivery assume Telegram. Reuse merchant target resolution. Separate buyer delivery from merchant alerts. |

## Boundaries

~~~mermaid
flowchart TD
 T[Telegram ingress] --> A[Verified buyer action]
 M[Messenger ingress] --> A
 A --> S[Shopping use cases]
 S --> C[Existing commerce and conversations]
 S --> V[ChannelView]
 V --> TR[Telegram renderer]
 V --> MR[Messenger renderer and send policy]
 C --> O[Existing merchant notification outbox]
 O --> B[Telegram Merchant Assistant]
 C --> D[Merchant dashboard]
~~~

Extract only actions used by both channels, starting with browse and add-to-cart. Each adapter parses its own payload into a typed command. Trusted context carries storeId, connectionId, buyerId, provider, endpoint identity and binding generation derived server-side. Never accept store scope or price from payload. Use existing BuyerActor for commerce. A view returns data and permitted actions. Renderers own message layout, pagination limits and recovery. Keep Telegram edit-first behavior. Messenger sends compact cards with server-validated references. Reject stale mutations and re-render current cart. Recheck order ownership on every receipt action. Keep import restrictions in tests/architecture.test.mjs.

## Data evolution and security

1. Inventory every consumer of channel_provider including notification_bots, provider claims, SQL functions, grants, deletes and worker queries. Freeze Telegram-only consumers with explicit predicates and regression tests. Verify deployed schema and grants separately before a migration. No migration number reserved.
2. Retain channel_connections as common parent and existing composite store keys. Add Messenger Page details keyed by connection and store with unique app/page binding, encrypted Page token, generation and last successful verification. Keep Telegram columns for compatibility. Replace bot-only NOT NULL requirements with validated provider-specific checks in the same protected change. Reject missing Telegram credentials and prevent bot-only tables accepting Messenger. Never synthesize a fake bot. Keep a connection bound to its original endpoint. Page replacement requires a new identity and preserved historical attribution. Revisit existing store/provider uniqueness before permitting replacement. Pilot permits reconnecting the same Page only.
3. Preserve existing buyer UUIDs and order FKs. Generalize the buyer endpoint key currently called provider_bot_id through a typed mapping after checking SQL assumptions. Resolve Messenger buyer by verified connection + Page ID + PSID. Use a scoped Messenger sync routine with minimum grants. Do not weaken Telegram sync. Keep provider IDs opaque strings. Preserve order source as an immutable provider and endpoint reference at creation. Backfill only provable history.
4. Keep Telegram updates intact. Add a small Messenger inbox with unique event key scoped by app/page, processing state and bounded retry. Prefer provider event ID, otherwise use event-specific stable identity and single-use action reference. Never deduplicate by text alone. Serialize mutations per buyer. Use separate checkout key for business replay. Keep last eligible interaction per Page/buyer using original event time and monotonic updates. Keep provider message references outside shared navigation state.
5. OAuth state is short-lived, one-use and bound to store, session and authorized owner. Recheck membership, Page tasks and selected Page on return. Activate after subscription and verified probe. Disconnect increments generation, invalidates credentials and blocks pending jobs. Reauthorize before send. Never cascade-delete buyer history as a disconnect shortcut. Implement scoped deletion and retention for both merchant and buyer.
6. Authenticate webhook challenge and raw POST signature before routing each event in a batch. Ignore echoes, read receipts and unknown pages. Acknowledge after durable acceptance. Use existing scheduler if measured latency permits, with immediate bounded dispatch after commit and durable retry. No provider calls inside checkout transactions. Mark ambiguous delivery unknown and avoid blind replays. Enforce the 24-hour window on each send and retry, including human replies. No eligible event means no send. Never refresh the clock from an outbound action.
7. Store lifecycle and intake remain authoritative. Activation requires existing store/catalog checks and at least one verified usable sales channel. Recheck channel availability independently. Pausing orders preserves browsing and tracking. Dashboard shows source, connection health and reconnect. Telegram receives a minimal alert and authenticated dashboard link. Exclude Messenger message bodies, PSIDs, addresses and payment evidence from Telegram and logs. Audit actual alert templates before enabling.

## Delivery plan and acceptance

| Slice | Deliverable | Required evidence |
|---|---|---|
| M01a | Characterize current Telegram behavior, isolate provider lookups, extract first shared browse action. No DB change. | Telegram fixtures and rendered output unchanged, import tests, baseline timings. |
| M01b | Additive schema and identity changes with Messenger off. | PostgreSQL upgrade from populated Telegram fixture, runtime-role grants, cross-store denial, old/new binary compatibility before activating writes. |
| M02 | Signed ingress and product card on an owned test Page. | Synthetic fixtures plus real role-based text and postback, invalid signature, duplicate, echo, batch and out-of-order delivery. |
| M03 | Browse → cart → delivery or pickup → COD → dashboard → minimal alert. | Two channels race for one unit, exactly one successful sale. Duplicate confirmation returns same order. Test price change, pause/resume, stale action, notification outage and unknown send. |
| M04 | Page consent, disconnect, reconnect, readiness, support and source filters. | Telegram-only, Messenger-only, both, neither. Reject Page collision, revoked role, stale generation, wrong buyer and cross-store reply. Test just before, at and after 24h including retries. |
| M05 | Stable review journey. | Verify public policies, deletion and processors, isolated reviewer access, recording per requested permission, actual app and Page configuration. |
| M06 | Approved invited pilot. | Non-role merchant and buyer only after approval. One store first. Verify kill switch and Telegram continuity. |

## Performance and rollback

Measure baseline and candidate on identical fixtures and runtime. Separate cold starts and provider latency. Run three warm trials of 100 operations each at concurrency 1 and 5 for browse, cart and confirm with unique checkouts. Record p50/p95, query counts, lock waits, error rate, duplicate effects, queue age and webhook acknowledgement. Proposed investigation thresholds: >10% Telegram p95 regression across repeated trials or query count growing per product on a fixed page. No measured results yet. Use bounded pagination and batch reads. Inspect query plans on disposable data before adding indexes. Track provider and outcome without user identifiers.

Default Messenger off. Use a server-side environment switch plus store enablement. Keep staging credentials separate. Run existing five CI jobs on exact head, then synthetic Staging acceptance and real role-based checks. Apply compatible schema and scoped grants before dependent code. Roll back by disabling Messenger actions and sends, fencing jobs and preserving committed orders. Keep additive schema. After Messenger rows exist, roll forward unless the old binary demonstrably handles them safely. No automated provider changes on boot or deploy. Follow docs/operations/release-policy.md.

## Open evidence

Before M01b inspect actual SQL definitions and role privileges, activation writer, notification payloads and all provider enum consumers. Confirm scheduler wake-up latency on Render Free before choosing dispatch cadence. Before M05 verify nokmel.tech policies and actual Meta dashboard requirements. Candidate permissions are pages_show_list, pages_manage_metadata and pages_messaging. Demonstrate each used permission. No public access assumed.

[Meta business verification](https://developers.facebook.com/documentation/development/release/business-verification) · [Messenger testing](https://developers.facebook.com/docs/messenger-platform/getting-started/quick-start/) · [Review requirements](https://developers.facebook.com/docs/app-review/submission-guide/common-mistakes)
