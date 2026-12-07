# Current architecture

Reviewed against main at 122da82 after PR #81. Nokmel is a TypeScript/Next.js modular monolith backed by PostgreSQL and Drizzle. Telegram ingress forwarding is supporting infrastructure.

| Area | Entry and responsibility |
|---|---|
| Merchant dashboard and API | src/app, src/http and src/ui establish trusted scope and present results. |
| Tenancy | src/modules/identity and stores own sessions, memberships and store settings. |
| Commerce | catalog, inventory, checkout, orders and payments under src/modules own publication, reservations, quotes, order transitions and payment verification. |
| Telegram | src/modules/channels owns verified webhook updates, navigation, bot linking and provider sends. |
| Conversations | src/modules/conversations owns persistent scoped threads and jobs. src/modules/channels/conversations owns Telegram pairing, reply anchors and relay. |
| Delivery | src/modules/notifications owns operational intents. Conversation jobs are separate and share the scheduler boundary. |
| Data | src/db/schema.ts and drizzle define the schema. The repository journal reaches 0025. |

Commerce modules stay independent of Telegram and UI. Verify store membership and ownership on scoped operations. Separate webhook deduplication from business operation idempotency. Recalculate checkout totals on the server, preserve order snapshots, and keep payment separate from fulfillment. Persist delivery intent with the transaction and send outside it. Preserve unknown delivery as a distinct outcome. Checkout step, required buyer fields, zone selection, quantity limits, inventory tracking and payment availability are resolved once in `src/modules/checkout/sales-policy.ts`; quote pricing and confirmation share that policy while store and payment settings remain the sources of zones, fees and methods. Delivery keeps its contact phone, address and zone requirements while the customer name is independently required, optional or hidden; the manual-transfer recipient details stay separate. Quotes and orders pin the store's tracking mode; fulfillment and cancellation follow that snapshot rather than the current store setting.

Review tests/architecture.test.mjs for import restrictions. See package.json and Foundation CI for lint, typecheck, unit, PostgreSQL and focused browser commands. Real Telegram Android acceptance calls for device evidence.
