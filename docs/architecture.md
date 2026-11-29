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

P03 is stacked on the P02 draft branch because reviewed main does not yet contain P01/P02. Store activation and suspension UI remain outside P03; browse is gated on an active store and tests use a disposable activation fixture. Bot credential key rotation, KMS-backed key management, reconnect/disconnect and owner-only linking policy are not implemented. Any active member with workspace write access can start or confirm a link. Live Telegram linking and manual bot acceptance remain pending approved Staging fixtures. Ask Seller delivery is at-least-once for uncertain external sends and has no merchant inbox screen; durable merchant notifications remain P07.
