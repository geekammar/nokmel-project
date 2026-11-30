# Nokmel architecture

## Product and delivery

A merchant owns a store and attaches sales channels. The MVP serves an invited merchant via a mobile-first dashboard and buyers via Telegram. Orders support COD, manual Vodafone Cash, fulfillment tracking and merchant notifications. Later channels reuse the same commerce capabilities. A merchant or buyer agent can read or act through the same use cases with the caller's scope and permissions.

```mermaid
flowchart TD
  Web["Merchant dashboard and PWA"] --> Access["Verified identity and store scope"]
  Telegram["Telegram storefront"] --> CheckoutAdapter["Channel adapter"]
  Meta["WhatsApp and Messenger later"] -.-> CheckoutAdapter
  CheckoutAdapter --> Access
  Agent["Merchant or buyer agent later"] -.-> Tools["Authorized tool invocation"]
  Tools -.-> Access
  Access --> UseCases["Commerce use cases"]
  UseCases --> DB[("PostgreSQL")]
  UseCases --> Outbox["Transactional delivery intents"]
  Outbox --> DB
  Outbox --> Dispatcher["Bounded dispatcher"]
  Dispatcher --> Messages["Buyer receipts and merchant alerts"]
```

A modular Next.js application and one PostgreSQL database are sufficient for the pilot. Use TypeScript, Drizzle and one postgres-js adapter. The CI database is disposable. Remote runtime uses a pooled TLS connection. An explicit migration workflow uses a direct, separately authorized connection and is never run by the application at runtime.

## Code and data boundaries

| Owner | Responsibilities |
| --- | --- |
| app and ui | Validate entry input, establish caller scope, invoke use cases and display results. UI accepts presentation data. |
| identity and stores | Sessions, memberships, invitations, tenant ownership, settings and store authorization. |
| operations | Actor-scoped operation keys and replay records for idempotent writes. |
| catalog and inventory | Product publication, SKU and prices, stock on hand and reservations. |
| media | Store-scoped media metadata, byte/type validation, visibility and the object-store contract. |
| checkout and orders | Prepare and confirm a quote, persist historical snapshots, enforce state transitions. |
| payments and fulfillment | Authoritative payment and fulfillment rules. Each owns its state and authorized transitions. |
| channels | Verify provider requests, resolve channel binding, parse input, render and send. Telegram alone owns message editing and navigation. |
| notifications | Persist delivery intents with domain transactions, retry bounded jobs and audit outcomes. |

Create a module when it owns a real operation. Name each file by responsibility. For example, prepare-checkout.ts calculates and validates a quote while confirm-checkout.ts coordinates the order transaction. Keep policies close to the use cases they serve. Modules communicate through public contracts; app routes, UI clients, agents and provider SDKs stay outside commerce. The import test guards this dependency direction. Extend its checks with new provider packages and enforce public module entry points as the modules arrive.

Tenant-owned rows carry a required store ID. Use composite foreign keys and store-scoped uniqueness where ownership matters. A provider connection maps a verified external account to the store. Resolve external sender within that connection to an internal buyer identity. Future identity merging requires explicit proof. Channel update deduplication is distinct from business command idempotency. Two stores are the minimum for isolation experiments.

The checkout command takes a trusted actor, store, operation key and expected quote revision. The transaction locks authoritative stock rows in a deterministic order, reads active reservations, verifies totals, and writes the order, reserved units and delivery intent together. Cart edits do not reserve stock. Shipment consumes the reservation, pre-shipment cancellation releases it, and both are audited. Orders store immutable price and currency snapshots in integer minor units. Payment verification, fulfillment, and order acceptance have distinct state.

A provider call occurs after the DB transaction. Delivery uses bounded lease/claim, generation or fencing and recorded attempts. An uncertain external send is recorded as unknown; retries cannot be treated as exactly-once delivery. The authoritative result remains available in My Orders and the dashboard.

## P01 identity contract

Implemented in `src/modules/identity` and `src/modules/stores`; UI and route handlers consume only their public entry points.

- A principal is the authenticated internal user: user ID, email, platform-admin flag, session ID, CSRF token hash and session expiry. It is rebuilt from the hashed opaque session and the active user row on every request.
- Platform-admin checks are server-owned. Merchant access re-reads the membership and store on every authorized use. Reads allow active membership on a draft, active or suspended store. Writes require active membership and an active store; draft is `store_inactive` and suspended is `store_suspended`.
- Merchant identity lives in `users`. It has no chat identifier. External chat recipients will be separate channel records when a channel arrives; no channel, agent or message record exists in P01.
- Invitations are store-scoped, email-bound, single use, revocable and expire in 1–168 hours. Only a SHA-256 token hash is stored. The browser receives the raw token in a URL fragment, never in a server request path, and the login form removes it from the address bar after reading it.
- Sessions are 32-byte opaque tokens stored as SHA-256 hashes with an absolute lifetime bounded to 1–720 hours. CSRF uses a hashed session token plus a double-submit cookie; unsafe public forms also require a same-origin check and a pre-auth double-submit token.
- Account disable is transactional: the user becomes disabled and all sessions are revoked. The next request cannot authenticate. Membership revocation is rechecked before merchant writes.
- Store creation and invitation issuance require a client operation key and replay the recorded result without recording raw invitation tokens.

Open decisions for the owner and reviewer: P01 stops at draft-store onboarding, so store activation and suspension are not exposed as UI actions; membership revocation is enforced by the authorization contract but has no P01 admin screen. Existing accounts join an additional store by proving their current password. Rate limiting keys off the forwarded client address, so the deployment must trust and sanitize that header.

## Future agent contract

A transcript or incoming order message becomes data for an agent. The agent can propose typed use case calls. A tool boundary binds the actual caller and store outside model input, checks scope, risk and confirmation, and dispatches the same commands the UI runs. Sensitive tool actions recheck permissions, revision and exact approved parameters at commit time. Record source, initiator, approver, command and outcome without putting raw customer messages into audit logs. Forwarded or ambiguous orders begin as drafts with provenance. Buyer confirmation comes from the authenticated buyer journey. No agent runtime, voice pipeline or Meta adapter is part of P00.

## UX and brand

Deep Sapphire v2.0 tokens are shared across the bilingual welcome and future dashboard. Arabic uses RTL and IBM Plex Sans Arabic; English uses LTR and Geist. Theme follows system preferences. Telegram uses shop imagery and native controls. One logical active navigation message per chat and persistent order/payment receipts coexist. Home and Back preserve appropriate context, close temporary input controls and never cause a second business write. The P00 header uses a text wordmark until the official asset is cleared for public redistribution.

## P02 merchant catalog, media and inventory contract

Implemented in `src/modules/stores`, `src/modules/catalog`, `src/modules/inventory`, `src/modules/media` and `src/modules/operations`. P02 adds `requireMerchantWorkspaceAccess`, used only by store setup, shipping-zone, category, product, inventory and media operations. It requires an active membership and rejects a suspended store. A draft store may be configured and its products published into the merchant preview; public channel availability still requires the separately reviewed store activation and a channel connection. P01's stricter `requireMerchantAccess` remains in place for its existing writes. The draft-store write extension is an owner/reviewer decision recorded in the phase report.

- Store presentation is explicit: Arabic and English name, greeting, support phone, default locale, EGP pilot currency and an optional store cover. There is no channel credential, token or provider secret in store presentation data.
- Categories are flat and store-scoped. Product and category slugs are unique per store, not globally. A disabled category remains editable but its products are excluded from the buyer projection.
- Every product has one default SKU and one `inventory.on_hand` row. Product edits, publish and archive take an expected product revision. Stale writes return `stale_revision`; archived products cannot be edited but may be explicitly published again.
- The buyer projection (`getBuyerCatalog`) includes only published products in enabled categories with a public product image. The merchant preview calls the same projection and adds merchant-authorized store settings and enabled shipping zones. A draft or archived product cannot enter the projection.
- All P02 writes use an actor-scoped operation key and a database transaction. Inventory updates take the SKU stock row lock. Stock locks are acquired in ascending SKU UUID order; P04 must reuse this contract for multi-SKU orders.
- Product media is uploaded private and store-scoped. Byte signatures and declared content types are validated; SVG and mismatched types are rejected. A product image becomes public only inside the publish transaction, is demoted on archive or replacement, and is read through an authorization check for private media. A store cover becomes public only when explicitly attached to store presentation. Upload activation requires both `MEDIA_UPLOAD_MODE=database-staging` and `MEDIA_STAGING_APPROVED=true`; the database-backed staging provider is not approved for live use, so live uploads remain disabled until the owner/reviewer approves a provider.
- The storage contract is an object-store interface behind the media module. The P02 adapter stores bytes in `media_blobs`; a future approved object-store adapter must preserve the same store-scoped metadata and visibility rules.

## Inventory reservation contract (specified now, rows in P04)

- `inventory.on_hand` is physical units in stock. It is not reduced when a cart or quote is prepared.
- A reservation row is order-owned and store-scoped: reservation ID, store ID, order ID, SKU ID, quantity, status (`active`, `consumed`, `released`), creation time, optional expiry, and terminal timestamp. It has a composite store/SKU foreign key and uniqueness on `(order_id, sku_id)`.
- The first writer is the P04 order-confirmation transaction. It locks every affected SKU row in ascending UUID order, sums active reservations, verifies `on_hand - active reservations >= requested`, and inserts reservation rows with the order, COD state and receipt intent in one transaction.
- Shipment consumes a reservation by marking it consumed and reducing `on_hand` in the same transaction. Pre-shipment cancellation marks it released without changing `on_hand`. A physically returned restock is a separate explicit action. Replaying an order operation key returns the same order and does not duplicate reservations.
- P02 does not create reservation rows or add checkout behavior.

## P02 open decisions

Store activation and suspension UI remain outside P02. The staging media provider is not approved for live uploads. The pilot currency is EGP only. Product archive is reversible only through an explicit publish action; editing an archived product requires publishing it first. P03 adds the provider-bound storefront connection, but public buyer browse still requires the separately owned store activation.

## P03 managed store bot and browse contract

Implemented in `src/modules/channels`; provider-bound linking and channel state stay outside commerce. Routes and the merchant page consume only the module entry point. Commerce modules never import the channel module, and the import test enforces that direction.

- A `channel_connections` row binds one provider and bot identity to one store. A provider bot ID is unique across stores. The bot token and webhook secret are encrypted at rest with `CHANNEL_SECRET_KEY` (AES-256-GCM); only the webhook secret hash is used for request verification. No raw token or secret is returned by the status API.
- Linking is an exact attempt. The server verifies the bot with `getMe` and installs the secret webhook before the attempt becomes available. A private `/start` carrying the short attempt token records a provider candidate, but never activates the connection. Merchant confirmation is a separate authenticated transaction that locks the attempt and connection and rechecks expiry, candidate ambiguity, verified bot identity and the exact attempt. A provider success followed by a database failure can be retried with the same operation key; the provider calls are idempotent for this flow.
- An attempt expires in ten minutes. A second Telegram account using the same attempt marks it ambiguous. Confirmed attempts are one-time; terminal attempts clear the encrypted attempt secret.
- `channel_buyers` holds the store-scoped internal buyer ID. Provider user IDs are unique within a connection and are stored only in channel tables. Channel sessions hold locale, routing view, cursor stack and input state separately from the renderer.
- The webhook verifies the `X-Telegram-Bot-Api-Secret-Token` header before JSON parsing, reads a bounded body, accepts private chats only and stores a persistent dedupe row keyed by `(connection_id, update_id)`. A delivery lease and attempt bound prevent unbounded retries. A provider send with an uncertain outcome is recorded as failed/unknown; it is never reported as success and is not treated as exactly-once delivery.
- Buyer browse uses `getBuyerCatalog`, `getBuyerProduct`, `listBuyerCategories` and `getBuyerCategory` from the catalog module. The channel owns home, result-list, product and navigation view models plus the Telegram renderer. Category, search, cursor pagination, locale switching, Home/Back and Ask Seller are channel actions. Ask Seller forwards a validated question, buyer username and product context to the linked merchant chat and records delivery state; it is not the P07 notification bot.
- The active navigation message is reconciled by message ID and content kind. A deleted active message is replaced, and stale callback data is rejected without changing routing state.
- Bot browse requires an active store. Store activation remains outside P02/P03, so P03 tests use a disposable fixture that marks the store active. No live linking is enabled until approved Staging fixtures exist.

## P03 open decisions

P03 is a draft stacked on reviewed main `b7179de` after P01 and P02 merged. Store activation and suspension UI remain outside P03; browse is gated on an active store and tests use a disposable activation fixture. Bot credential key rotation, KMS-backed key management, reconnect/disconnect and owner-only linking policy are not implemented. Any active member with workspace write access can start or confirm a link. Live Telegram linking and manual bot acceptance remain pending approved Staging fixtures. Ask Seller delivery is at-least-once for uncertain external sends and has no merchant inbox screen; durable merchant notifications remain P07.

## P04 transactional COD checkout contract

Implemented in `src/modules/checkout`, with reservation writes in `src/modules/inventory` and durable delivery intents in `src/modules/notifications`. Routes and the channel adapter consume public entry points. Commerce modules never import the channel module, and the import test includes the new modules.

- A server cart is store-scoped and buyer-scoped. One open cart exists per buyer and store. Quantity changes are absolute values, so a retried action does not increment twice. The cart stores a validated customer name, phone, delivery address and enabled shipping zone. Cart edits bump a cart revision.
- Preparing a quote requires an active store, a non-empty cart, complete details, published products in enabled categories and an enabled store-scoped zone. The quote snapshots the exact line names, SKU codes, unit prices, quantities, zone, shipping fee and totals in integer minor units. A new review supersedes older pending quotes and allocates a new quote version and a 24-character checkout key. The checkout key is distinct from the channel update ID and is the business idempotency key.
- Confirmation takes the trusted store-scoped buyer actor, store, checkout key and expected quote version. The transaction locks the cart, quote, affected product rows, SKU rows, shipping zone and inventory rows in deterministic ascending SKU order. It verifies the quote is pending, the version and cart revision match, the current product and category are sellable, the current SKU price equals the quoted price, the zone is enabled and its fee equals the quoted fee, the exact totals match, and `on_hand - active reservations` covers every line. Any price, fee, cart or version change returns `checkout_stale`; insufficient stock returns `out_of_stock`.
- The same transaction inserts the order header with immutable customer/total snapshots, order lines, active reservations, a pending order receipt intent, marks the quote confirmed and converts the cart. Replaying the checkout key returns the same order and order number. A later database failure rolls all of these writes back together.
- No provider or network call occurs inside the confirmation transaction. Telegram sends the durable receipt after commit from the persisted intent. If the send fails, the order remains authoritative in My Orders and the update retry reuses the same order. The receipt is a separate persistent message; the temporary review keyboard is replaced when the active message returns Home. Receipt Home/My Orders links are safe durable navigation and do not depend on the current menu revision.
- My Orders is scoped to the trusted buyer and store, ordered by `(created_at, id)` and cursor-paginated with a bounded page size. Current COD pending state is derived from the stored payment and fulfillment status.
- The Telegram adapter maps cart, quantity, checkout step, zone, review and one explicit COD confirmation to the same use cases. Checkout confirmation bypasses navigation-revision rejection but is protected by the buyer-scoped checkout key, exact version, quote state and idempotent replay. Other stale navigation remains rejected.

P04 open decisions and limitations:

- P04 uses the store-scoped internal buyer ID resolved by the channel as the opaque commerce actor. It does not add a second buyer table. A future agent or web buyer entry point must resolve the same trusted buyer identity and store before calling these use cases.
- Store activation remains an owner/reviewer fixture outside P02–P04. Checkout requires an active store, and tests use a disposable activation fixture.
- Quote expiry, cart abandonment cleanup, order cancellation, fulfillment transitions, payment verification and merchant notification delivery remain outside P04. The receipt intent is durable but is sent by the channel after commit; the bounded outbox dispatcher remains P07. Receipt sending is at-least-once for an ambiguous transport result, so a duplicate receipt is possible while My Orders remains authoritative.
- My Orders is a bounded list with current status. It has no order-detail screen and no merchant-side order operations.

## P05 merchant order operations contract

Implemented in `src/modules/orders`, with reservation consumption, release and restock in `src/modules/inventory`. The merchant pages and the command route consume only the module entry point. Commands take a trusted `Principal`, trusted store ID, operation key, expected order revision and a typed command; they do not import the UI or channel modules.

- Merchant reads are store-scoped and bounded. The order list is ordered by `(created_at, id)` with a bounded cursor page; the detail page loads at most 100 lines and 100 audit events. A read requires an active membership and allows a suspended store. A write requires an active membership and an active store, so a suspended store can review existing orders but cannot advance them.
- The canonical fulfillment states are `pending`, `accepted`, `preparing`, `shipped`, `delivered`, `collected`, `delivery_failed`, `cancelled` and `returned`. Payment remains `cod_pending` until `collect` records `cod_collected`; pre-shipment cancellation and a physical return record `cod_cancelled`. The central transition table owns every allowed from/to state.
- One derived next action is reported with a stable reason. Acceptance, preparation, shipment, delivery and COD collection follow the state order. A failed delivery reports retry delivery. A shipped order reports delivery confirmation. A delivered order reports COD collection. Terminal orders report no action.
- `Needs Attention` is derived from canonical state, not a stored flag. The current rule surfaces orders awaiting acceptance, orders with a failed delivery, and delivered orders whose COD is still pending. Accepted, preparing and shipped orders remain in the full list with their next action but are not duplicated into the attention section. The owner/reviewer must confirm this priority subset.
- Address corrections are allowed before shipping only (`pending`, `accepted`, `preparing`). They do not change historical line names, prices, fees or totals. Each correction records the initiating actor, source, before and after address in `order_events`.
- `ship` locks the order and affected stock rows in ascending SKU order, consumes the order-owned active reservations and reduces `on_hand` in the same transaction. Retrying shipment after a failed delivery does not reduce stock a second time. The optional carrier and tracking reference are stored on the order.
- Pre-shipment `cancel` requires a reason, locks the order and marks every active reservation released exactly once without changing `on_hand`. A ship/cancel race has one order-version winner; the loser receives `stale_revision`. Post-shipment cancellation is not allowed.
- `deliver` records delivery and leaves COD pending. `collect` records COD collection. `fail_delivery` requires a reason and keeps stock reduced; `cod_follow_up` records a bounded note without changing state. `return_stock` is a separate explicit command used only after goods are physically returned; it restocks the order lines once and closes the order as `returned`.
- Every command is idempotent by merchant actor, operation and operation key. Replaying a lost response returns the same order and does not duplicate stock, reservation, payment or audit effects. A changed expected revision returns `stale_revision`.
- `order_events` records the initiating actor, operation source (`merchant_dashboard` or `merchant_tool`), command, from/to states, resulting order revision, before/after address when applicable, a bounded reason or note, and a minimal result payload. It stores no raw customer transcript, session token or provider credential.
- Notification destinations remain outside merchant identity and order rows. P05 adds no merchant notification bot, outbox delivery or chat identifier; those remain P07.

P05 open decisions and limitations:

- P05 is stacked on the unmerged P04 draft branch because it needs the P04 order, reservation and merchant identity contracts. The P03/P04/P05 merge order is an owner/reviewer decision.
- The `Needs Attention` priority subset and the allowed terminal `returned` action are recorded above for owner/reviewer confirmation. Returning stock after a delivered order is allowed only while it is not collected; there is no refund, exchange or post-collection return flow.
- There is no post-shipment cancellation, partial shipment, partial return, carrier integration, tracking edit after shipment, order search/filter or bulk operation. Carrier and tracking are optional text values captured by the ship command.
- Payment verification, wallet evidence, refunds, merchant notifications, notification destinations and the bounded outbox dispatcher remain outside P05. Manual acceptance of the Arabic/English phone-sized merchant screens is pending.

## P06 manual Vodafone Cash contract

Implemented in `src/modules/payments`, with checkout payment selection in `src/modules/checkout`, the shipping gate and next action in `src/modules/orders`, and the buyer proof flow in `src/modules/channels`. Routes and UI consume public entry points; the payments module never imports the channel module.

- A store has one optional manual wallet configuration: enabled flag, recipient name and wallet phone, Arabic and English instructions, transfer deadline of 1–168 hours and an optimistic revision. Updates require an active membership, an operation key and the expected revision. The configuration is a payment concern, not storefront presentation.
- When the wallet is enabled, checkout adds an explicit payment choice before review. The quote snapshots the chosen method plus the wallet recipient, instructions and deadline. Confirmation rejects a stale or disabled wallet selection and copies the snapshot into the order; later wallet-config changes do not rewrite an existing order.
- A manual wallet order starts at `wallet_awaiting_proof`; COD remains `cod_pending`. The order records a payment method separate from fulfillment. Sending proof moves the order to `wallet_under_review`; only an explicit merchant review can set `wallet_verified`.
- The buyer supplies the sender phone, then either a business transfer reference or a private screenshot. The channel persists an open attempt so an interruption resumes the same order and phone context. Chat messages remain private-only. Screenshot bytes are bounded, signature-checked and stored through a payment evidence store; the database adapter keeps them in `manual_payment_evidence_blobs`. Metadata and bytes share one transaction, and a failed put is removed/rolled back so no partial evidence remains.
- Evidence and review are separate records. The evidence row is immutable. A review records the merchant actor, source, decision, time and required reason. A screenshot or reference never marks an order paid. The buyer receives a durable acknowledgement with a Return action; the acknowledgement states that the transfer is still awaiting merchant review.
- Payment evidence is read only through `/api/stores/:storeId/payment-evidence/:evidenceId`, which rechecks an active membership and store scope. It does not reuse the catalog media table or public media route.
- Shipping a manual wallet order requires `wallet_verified`; the same check is enforced inside the order command transaction. Pre-shipment cancellation of an unpaid wallet order without submitted proof records `wallet_cancelled` and releases the reservation once. While proof is under review the ordinary cancel path is rejected with `payment_review_required`; the merchant must reject the transfer, which records the reason and releases the reservation. A verified transfer cannot use the ordinary cancel path; a physical return after a verified transfer records `wallet_refund_due` because refunds remain outside P06.
- Rejection requires a reason, cancels a pre-shipment order and releases its reservation. Unpaid expiry uses `expireManualPayments(db, { now, limit })` or `pnpm payments:expire`: it locks a bounded batch, rechecks state, releases active reservations, closes the order as cancelled and records a system payment event. The function is idempotent and is the P07 scheduler invocation contract.
- A proof submitted after rejection, expiry or pre-proof cancellation is stored once as late evidence and creates an open financial exception. It does not reopen the order, change the terminal payment status, reserve stock or make the order shippable. Reviewing a late proof records the financial decision and closes the exception only.
- `Next Action` and Needs Attention include transfer review, unpaid waiting, payment expiry/rejection and open late exceptions. Order pages show the wallet snapshot, sender phone, reference or private screenshot link and the recorded review.

P06 open decisions and limitations:

- P06 is stacked on the unmerged P05 draft head because it needs P05 order commands and P04 checkout. The P03/P04/P05/P06 merge order is an owner/reviewer decision.
- The evidence adapter is database-backed private storage for this phase. A future approved object-store adapter must preserve the same store-scoped authorization, bounded type/size validation, transactional metadata and failed-upload cleanup.
- There is no OCR, automatic transfer matching, refund execution, post-review evidence replacement or retention scheduler. Proof retention and erasure policy, refund handling for `wallet_refund_due`, and verified-transfer cancellation are owner/reviewer decisions.
- Manual acceptance of the Arabic/English phone-sized wallet configuration, transfer proof and review screens is pending. Live use still requires an active store and the existing activation decision outside P02–P06.

## P07 merchant notification bot and delivery contract

Implemented in `src/modules/notifications` for the transport-neutral outbox, dispatcher and scheduler boundary, with the Telegram notification bot and transport adapter in `src/modules/channels`. Commerce modules enqueue versioned domain events inside their existing transactions; they never resolve a chat, bot token or Telegram payload. `tests/architecture.test.mjs` guards that direction.

- A store may have one merchant notification bot. It is separate from the storefront bot. Setup verifies `getMe`, rejects a provider bot already used by any store or notification channel, rejects a differing existing webhook and installs the notification webhook before a short attempt becomes usable.
- The bot token and webhook secret are encrypted at rest with `CHANNEL_SECRET_KEY`; status reads never return either value. A private `/start` carrying the attempt token records a candidate only. Confirmation is a separate authenticated write that locks the attempt and bot, rechecks expiry, ambiguity, provider identity and exact attempt. An attempt expires in ten minutes and is single use. Rotation starts a new generation and pauses the old target until the new private chat is confirmed. Disconnect revokes the bot, retires the target and clears the usable token.
- Transactional enqueue is a named public contract at `src/modules/notifications/enqueue.ts`; receipt intent helpers remain at `src/modules/notifications/delivery-intents.ts`. Commerce use cases import those contracts without loading the scheduler, dispatcher or observability graph. The module index re-exports both. The import check allows only these two declared notification subpaths.
- Merchant domain events are queued only while an active notification target exists. A store with no confirmed notification bot, or one whose target is paused during rotation, does not accumulate undeliverable backlog. `notification_targets` persist the recipient kind, bot and active generation separately from domain events. `notification_events` persist event type, event version, stable dedupe key, aggregate identity, minimal domain payload and the exact target generation. Telegram text, keyboards, bot tokens and chat resolution live only in the channel transport.
- `order.placed` is written with the order, reservations and buyer receipt intents. A non-late manual transfer submission writes `payment.transfer_review`; a non-late explicit verification writes `payment.verified`. Late financial exceptions write no normal merchant alert. Replays of checkout, submission or review keep the same dedupe key and do not duplicate delivery.
- The bounded dispatcher claims at most a fixed batch with row locks, a lease, a monotonic per-event lease token and a target-generation check. A stale lease may be reclaimed after a crash; a stale worker cannot complete a newer claim. Sent rows cannot be replayed. Ambiguous provider sends become `unknown` and are never retried automatically. Transient failures retry with bounded exponential backoff; a provider `retry_after` is persisted. Terminal failures require explicit store-authorized recovery. Each event attempt is recorded for observability.
- Buyer receipt intents remain `pending`, `sent`, `unknown` or `failed`. The channel's post-commit path and the scheduler use the same claim/fencing functions, so an intent has one delivery owner and cannot be sent twice. Existing `sent` and `unknown` rows are terminal; the migration does not replay them. `failed` rows may retry and `pending` rows become eligible. Unknown buyer receipts are never replayed automatically and My Orders remains authoritative.
- Merchant deep links open the existing authenticated, store-scoped order page. Event payloads contain the order number, total and currency only; they never contain sender phone, transfer reference, screenshot bytes or other customer proof.
- `runNotificationScheduler` owns one scheduler lease and runs both the bounded dispatcher and the existing bounded `expireManualPayments` contract. Expiry also runs lazily when a buyer submits proof after the deadline and review is refused after the deadline, so enforcement does not depend on scheduler timing. The scheduled entry point is `POST/GET /api/internal/notifications/scheduler` with a bearer `CRON_SECRET`, and `pnpm notifications:run`. Both remain disabled unless `NOTIFICATION_SCHEDULER_APPROVED=true`.
- The scheduler boundary is a scheduler lease, not a job engine or agent runtime. The transport interface and persisted versioned events are the seam a future authorized agent notification could use without adding commerce dependencies to the channel adapter.

P07 open decisions and limitations:

- P07 is stacked on the unmerged P06 draft head because it needs P03–P06. The updated phase prompt says P07 onward must build from reviewed main after P03–P06 land and must not extend the current draft stack without explicit review. This phase is therefore blocked from merge until the owner explicitly accepts the stacked approach; the P03–P07 merge order remains an owner/reviewer decision.
- The exact Vercel plan and cron cadence were not verified in this environment. Do not enable the scheduler approval flag, cron configuration or live notification bot until the owner confirms the plan, cadence and `CRON_SECRET` storage. No live Staging bot was linked and no real merchant Telegram message was sent from a fresh Staging order.
- Rotation pauses merchant alerts until the new private chat is confirmed. A failed rotation leaves the bot linking with its target retired; the merchant must complete or retry the setup. There is no UI to recover unknown buyer receipts; My Orders remains the authoritative buyer surface.
- The merchant notification bot is notification-only. It ignores non-proof input after activation, has no command surface and cannot change an order.
