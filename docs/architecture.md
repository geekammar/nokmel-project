# Current architecture

Reviewed against merged main `071c89362ce542dcbd77d6b37409554e9a9fb424` after PR #124 (2026-12-13). Nokmel is a TypeScript/Next.js modular monolith backed by PostgreSQL and Drizzle. Telegram ingress forwarding is supporting infrastructure.

| Area | Entry and responsibility |
|---|---|
| Merchant dashboard and API | src/app, src/http and src/ui establish trusted scope and present results. |
| Tenancy | src/modules/identity and stores own sessions, memberships and store settings. |
| Commerce | catalog, inventory, checkout, orders and payments under src/modules own publication, reservations, quotes, order transitions and payment verification. |
| Telegram | src/modules/channels owns verified webhook updates, navigation, bot linking and provider sends. |
| Conversations | src/modules/conversations owns persistent scoped threads and jobs. src/modules/channels/conversations owns Telegram pairing, reply anchors and relay. |
| Merchant discovery | src/modules/merchant-discovery owns Founder-only prospect profiles, directory and attention projections, journey evidence, value observations, notes and commercial evidence. Adapters live under src/app/api/admin/merchants; pages under /[locale]/admin/merchants. Discovery never creates stores, memberships or invitations. |
| Delivery | src/modules/notifications owns operational intents. Conversation jobs are separate and share the scheduler boundary. |
| Data | src/db/schema.ts and drizzle define the schema. The repository journal reaches 0031. |

Commerce modules stay independent of Telegram and UI. Verify store membership and ownership on scoped operations. Separate webhook deduplication from business operation idempotency. Recalculate checkout totals on the server, preserve order snapshots, and keep payment separate from fulfillment. Persist delivery intent with the transaction and send outside it. Preserve unknown delivery as a distinct outcome. Checkout step, required buyer fields, zone selection, quantity limits, inventory tracking and payment availability are resolved once in `src/modules/checkout/sales-policy.ts`; quote pricing and confirmation share that policy while store and payment settings remain the sources of zones, fees and methods. Delivery keeps its contact phone, address and zone requirements while the customer name is independently required, optional or hidden; the manual-transfer recipient details stay separate. Quotes and orders pin the store's tracking mode; fulfillment and cancellation follow that snapshot rather than the current store setting.

Review tests/architecture.test.mjs for import restrictions. See package.json and Foundation CI for lint, typecheck, unit, PostgreSQL and focused browser commands. Real Telegram Android acceptance calls for device evidence.

### Founder store control (F01-C / F01-R03)

`GET /api/admin/stores/:storeId/control` reads lifecycle, configured intake, effective `acceptingNewOrders`, and `orderIntakeRevision` from one store row. `POST` takes `{ command: "activate" | "pause" | "resume", expectedRevision: number, operationKey: UUID }`. Writes require same-origin, session CSRF and five-minute Founder MFA rechecked in the transaction. Activation is draft → active and reuses the storefront identity, visible catalog and verified buyer-link checklist. A configured bot and an observed working bot remain separate facts. Pause and resume apply only to active stores; suspended lifecycle remains security containment. Merchant settings and merchant-account status do not control this policy.

Writes compare the expected revision under the store lock. Real changes increment it; same-state requests at the current revision leave it unchanged. The per-Founder operation key binds the entire command, target and expected revision; a retry returns the original committed snapshot. Refresh via GET for present state. Successful transitions are audited atomically. F01-E implements the Console controls, localized confirmation, step-up reuse, stale/conflict refresh, Support Lite rendering and the scoped audit views. Those views are server-rendered from the existing read projections; F01-E adds no audit API endpoint, no unscoped audit query and no schema change.

Support Lite reports a processed storefront update as handled with success unverified. The update timestamp is retained, but receipt or internal handling cannot confirm rendering or delivery. Confirmation requires a recent notification test or delivery recorded as sent for the current connection.

The only order insert is reached via `confirmCheckoutTx`, including Telegram's shared Classic/Smart confirmation callback. Confirmation looks up committed checkout-key replay first, then locks the store `FOR SHARE` before wallet, cart, quote and inventory. New quotes also hold a store `FOR SHARE` lock through write; quote creation does not introduce a wallet row lock when invoked after a cart input in the same callback. Cart writers acquire store share before their advisory/cart locks, so edit-then-quote follows the same ordering. Founder control acquires `FOR NO KEY UPDATE` on the same store (conflicts with `FOR SHARE`, permits foreign-key key-share checks). Store settings already lock the store before zone/wallet changes. Founder control does not acquire commerce row locks; draft activation also locks its verified connection and visible-catalog witnesses. The lock winner commits first: a pause prevents every new-order side effect, and a committed order remains valid and replayable after pause. Intake revisions fence pre-transition quotes across resume. Catalog, cart, existing payments/fulfillment, tracking, conversations, and operational notification flows do not use intake as an authorization condition.


### Founder Console, PWA and Merchant Assistant

F01/F02 Founder console contracts and the F02 UX redesign are implemented on the current baseline; Founder access remains server-authorized and guarded by MFA/CSRF, tenant scope, revisions, operation keys and audit. See the feature contract and [current status](project-status.md) before changing this area.

The merchant dashboard PWA is a planned install surface for the same authenticated Next.js application. Keep browser access fully supported, preserve store-scoped authorization and safe deep links, and avoid sensitive response caching, offline business writes, Web Push and a second backend in Starter. Installability and session/deep-link behavior require physical Android acceptance.

The Starter Merchant Assistant is based on the existing merchant notification bot and conversation capabilities. Start from the current implementation, keep the dashboard canonical for commerce operations, and do not add LLM-driven or autonomous commerce mutations without a separate reviewed product decision. F03/F04 analytics and measurement automation remain deferred until post-pilot evidence.
