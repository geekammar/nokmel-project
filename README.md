# Nokmel | نكمل

Nokmel is a commerce workspace for merchants selling through chat. Its first release pairs a merchant dashboard with a Telegram storefront. The foundation provides a localized welcome page, brand primitives, an isolated transactional PostgreSQL adapter and CI.

## Run locally

The Node release is in .node-version and pnpm is pinned in package.json.

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Open http://localhost:3000. Arabic is the default and English is at /en. The welcome page and GET /api/healthz start without credentials. The health route reports liveness and the deployment SHA when configured.

## Identity and invitations

P01 adds invited merchant onboarding. There is no public signup. A platform admin creates a draft store, issues a single-use invitation and shares the generated link. Invitation tokens live in the URL fragment, are hashed at rest and expire within seven days. Sessions are opaque, hashed at rest, revocable and set in secure cookies in production.

## Merchant setup and catalog

P02 adds bilingual store setup, a store cover, support phone, EGP pilot currency, flat categories, pilot shipping zones and fees, and product drafts with one default SKU and on-hand stock. Products publish, archive and edit through revision checks. The merchant preview is at `/[locale]/app/stores/[storeId]/preview` and uses the same published-product projection intended for buyers. Channel credentials are not part of store presentation data.

Product images remain private until the product is published. Store covers become public only when explicitly attached. Upload activation is gated by `MEDIA_UPLOAD_MODE=database-staging` and `MEDIA_STAGING_APPROVED=true`; the database-backed staging provider is not approved for live use. No checkout or channel write is part of P02.

Apply migrations, then bootstrap the first platform admin once:

```sh
DATABASE_MIGRATION_URL=postgresql://... pnpm db:migrate
BOOTSTRAP_ADMIN_EMAIL=admin@example.com pnpm admin:bootstrap < /secure/path/password
```

The bootstrap command refuses to run after a platform admin exists. Pass the password on stdin or in BOOTSTRAP_ADMIN_PASSWORD; the script never prints it.

## Managed Telegram store bot

P03 adds a provider-bound Telegram connection per store. A merchant enters a BotFather token, the server verifies the bot with `getMe` and sets a secret webhook. The bot deep link carries a short attempt token. A private Telegram start records a candidate only; the connection stays inactive until the authenticated merchant confirms once. The confirmation transaction rechecks expiry, ambiguity, bot identity and the exact attempt.

Buyer browse uses the same published-product projection as the merchant preview: categories, search, cursor pagination, product images, Arabic/English switching, Home/Back and a private Ask Seller question forwarded to the linked merchant chat. Store browse requires an active store. Store activation is still an owner/reviewer decision outside this phase.

Set `CHANNEL_SECRET_KEY` (32 bytes) and keep `TELEGRAM_LINKING_APPROVED=false` until Staging fixtures are approved. Without approval the dashboard shows a disabled notice and the start route returns `linking_disabled`; no live Telegram call is made by CI or tests. `APP_ORIGIN` must be the public HTTPS origin because Telegram fetches public product images from `/api/media/:id`.

The webhook is `POST /api/channels/telegram/:connectionId/webhook`. It verifies the Telegram secret header before parsing a bounded body, accepts private chats only and deduplicates every `update_id` per connection. The P03 database tests use deterministic provider fixtures and a disposable PostgreSQL. No order, payment, notification-bot or Meta adapter is part of P03.

## Transactional COD checkout

P04 adds a server cart and one exact COD review inside the Telegram storefront. The buyer adds published products, edits quantities, enters a validated name, phone and address, chooses an enabled shipping zone and confirms once. Preparing a review snapshots the product names, SKU codes, unit prices, quantities, zone, fee and totals into a quote with a distinct checkout key. Confirmation locks the quote, cart, products, SKUs, zone and inventory rows, rejects stale prices or fees, reserves stock by deterministic SKU locks, and writes the order, COD pending state, order lines and receipt intent in one transaction.

The checkout key is separate from the Telegram update ID. Replaying a lost confirmation returns the same order and order number. My Orders is bounded, cursor-paginated and scoped to the buyer and store. The Telegram receipt is durable and sent after the business transaction; a failed send never rolls back the order and the update retry recovers it. The temporary review keyboard is replaced when the storefront returns Home.

The checkout use case is independent of Telegram. `tests/db/checkout.test.ts` creates and confirms quotes with internal buyer actors against disposable PostgreSQL, including last-unit contention, stale price/fee, replay, wrong buyer, rollback and bounded My Orders. `tests/db/channels.test.ts` separately asserts the Telegram action mapping, receipt and replay behavior.

Apply migrations only through the explicit `db:migrate` command. P04 migration application is local and CI-disposable only; no remote database was migrated. P04 is stacked on the P03 draft branch and is not self-approved.

## Merchant order operations

P05 adds a merchant Orders list and detail page at `/[locale]/app/stores/[storeId]/orders`. The list is cursor-paginated and shows one derived next action with a reason. Needs Attention is derived from canonical state rather than a stored flag. Store-scoped reads allow a suspended store to review existing orders; writes require an active store and active membership.

The central fulfillment rules accept, prepare, ship, deliver, collect and cancel before shipment. A pre-shipment cancellation requires a reason and releases the order reservation exactly once without changing on-hand stock. Shipment consumes the reservation and reduces on-hand stock in one transaction under deterministic SKU locks; retrying a failed delivery does not reduce stock again. A failed delivery and COD follow-up are recorded separately. Restocking happens only through an explicit physical-return action. Address corrections are allowed before shipping and record before/after values in `order_events`.

Every command takes the trusted merchant principal and store, a typed command, an operation key and the expected order revision. The route at `POST /api/stores/:storeId/orders/:orderId/commands` is a thin adapter over `executeOrderCommand`; a future tool boundary can call the same use case with source `merchant_tool` without the UI or Telegram. `order_events` stores the initiating actor, source, command, resulting revision and minimal result without raw customer transcripts or provider credentials. Notification destinations remain outside merchant identity and order rows.

The P05 database tests run an end-to-end COD order from checkout through accept, prepare, address correction, ship, deliver and collect, plus cancellation, ship/cancel races, replayed shipment, unauthorized and cross-store access, stable totals, physical returns and bounded pages. The phone-sized Arabic/English browser acceptance runs in the seeded catalog project. Migration `drizzle/0004_daily_george_stacy.sql` is applied locally and in CI only; no remote database was migrated. P05 is stacked on the unmerged P04 draft branch and is not self-approved.

## Manual Vodafone Cash

P06 adds a per-store Vodafone Cash setting on the store page: enabled flag, recipient name and wallet phone, Arabic/English instructions and a 1–168 hour transfer deadline. When enabled, Telegram checkout shows an explicit COD or Vodafone Cash choice. A wallet order snapshots the recipient, amount and deadline; later configuration edits do not rewrite it.

The buyer is asked for the sender phone, then may send a transfer reference or a private screenshot. The evidence is stored separately from the payment decision. A screenshot never marks an order paid. The merchant order page shows the evidence and requires an explicit verify or reject decision with a reason; actor, time, source and reason are recorded. Shipping a wallet order is rejected until the transfer is verified. Rejection and unpaid expiry cancel pre-shipment orders and release their stock reservation exactly once. Proof after closure is recorded as a late financial exception without reopening the order.

Screenshots are read only through the authenticated store-scoped `/api/stores/:storeId/payment-evidence/:evidenceId` route, never the public catalog media route. A partial evidence write is removed or rolled back. The bounded expiry contract for P07 is `expireManualPayments(db, { now, limit })`; the CLI wrapper is:

```sh
DATABASE_URL=postgresql://... pnpm payments:expire
```

`tests/db/payments.test.ts` and `tests/db/payments-routes.test.ts` cover both proof paths, private evidence authorization, wrong buyer/order/store, duplicate evidence, review/expiry/cancel races, interruption/resume, reserve release and late transfer exceptions. `tests/db/channels.test.ts` separately asserts the Telegram proof flow and durable acknowledgement. Migration `drizzle/0005_fluffy_jimmy_woo.sql` is applied locally and in CI only; no remote database was migrated. P06 is stacked on the unmerged P05 draft head and is not self-approved.

## Merchant notification bot

P07 adds a separate Telegram notification bot for merchant alerts. It is notification-only and does not accept orders or change the store. Setup verifies the bot with `getMe`, rejects a bot already used by another store or channel, rejects an existing different webhook, and installs a secret webhook. A ten-minute single-use private-chat proof is confirmed once by an authorized merchant. The token and webhook secret are encrypted with `CHANNEL_SECRET_KEY`; the status API never returns them. Rotation starts a new generation and pauses the old target until the new chat is confirmed. Disconnect revokes the bot and retires the target. An explicit test message reports only the real provider result.

Merchant alerts use a versioned transactional outbox. `order.placed` is written with the order, stock reservation and buyer receipt intents. A non-late transfer proof writes `payment.transfer_review`; a non-late explicit verification writes `payment.verified`. Replays keep stable dedupe keys. Late financial exceptions do not emit normal verification alerts. Event payloads contain only the order number, total and currency; payment evidence and sender phone are never copied into Telegram text or logs. Telegram rendering and the authenticated store-scoped deep link live in the channel transport.

The bounded dispatcher uses row locks, a lease, a monotonic lease token and a target-generation check. Sent events are never replayed; ambiguous sends become `unknown` and are not retried automatically; transient failures retry with bounded backoff and honor `retry_after`; terminal failures require explicit store-authorized recovery. Buyer receipt intents use the same claim/fencing path from both the post-commit channel flow and the scheduler, so there is one delivery owner. Existing `sent` and `unknown` intents stay terminal; `pending` intents become eligible and `failed` intents may retry. My Orders remains authoritative.

The shared scheduler boundary runs the dispatcher and the existing bounded `expireManualPayments` contract. Deadline enforcement also happens lazily when a buyer submits proof after the deadline and when review is attempted after it. The scheduler is exposed at `POST/GET /api/internal/notifications/scheduler` with `Authorization: Bearer $CRON_SECRET` and through:

```sh
NOTIFICATION_SCHEDULER_APPROVED=true APP_ORIGIN=https://... DATABASE_URL=postgresql://... pnpm notifications:run
```

Do not set `TELEGRAM_NOTIFICATION_BOT_APPROVED` or `NOTIFICATION_SCHEDULER_APPROVED` until an approved Staging notification bot exists and the exact Vercel plan and cron cadence are verified. No live Staging bot was linked and no real Staging merchant message was sent in this phase. `tests/db/notifications.test.ts` covers bot setup and proof, test, rotation, disconnect, cross-store scope, transactional order alerts, failed-alert isolation, concurrent and crashed dispatch, ambiguous sends, 429 retry-after, recovery, buyer receipt ownership, late financial exceptions, expiry/verification races and scheduler expiry. Migration `drizzle/0006_natural_dakota_north.sql` is applied locally and in CI only; no remote database was migrated. P07 is stacked on the unmerged P06 draft head and is not self-approved. The updated P07-onward gate requires explicit owner review before extending the draft stack; this draft is submitted for that decision.

## Telegram Managed Bots

With the Staging Managed Bots gate enabled, a store owner can create a storefront bot and a separate merchant notification bot from the workspace. The owner approves creation and proves the private chat in Telegram. Nokmel retrieves the child tokens through the two managers. See the [Staging setup and acceptance runbook](docs/staging-managed-bots.md).

## Verify

```sh
pnpm lint
pnpm typecheck
pnpm test
pnpm build
pnpm exec playwright install chromium
pnpm test:browser
pnpm audit
```

Point TEST_DATABASE_URL at a disposable PostgreSQL 18 instance on loopback and run pnpm test:db. The database tests create and drop isolated databases on that server, including a clean migration run. GitHub Actions starts an isolated database for this check.

The mobile catalog browser test uses a separately seeded disposable database. Create an empty database, apply migrations, seed the two tenants, then run the catalog project:

```sh
DATABASE_MIGRATION_URL=postgresql://.../nokmel_e2e pnpm db:migrate
E2E_DATABASE_URL=postgresql://.../nokmel_e2e pnpm e2e:seed
E2E_DATABASE_URL=postgresql://.../nokmel_e2e pnpm test:browser:catalog
```

The script refuses a non-empty database. Screenshots land in `docs/evidence/p02/`.

DATABASE_URL is reserved for a pooled runtime connection with a least-privilege role and verified TLS. Use the direct DATABASE_MIGRATION_URL only for the explicit migration and bootstrap commands. Set APP_ORIGIN to the public origin so invite links and origin checks use the deployed host.

See [architecture](docs/architecture.md), [feature group prompts](docs/opencode-prompts.md) and [delivery status](docs/delivery-status.md).
