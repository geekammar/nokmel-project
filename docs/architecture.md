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

A modular Next.js application and one PostgreSQL database are sufficient for the pilot. Use TypeScript, Drizzle and one postgres-js adapter. The CI database is disposable. Remote runtime uses a pooled TLS connection. A future explicit migration workflow uses a direct, separately authorized connection.

## Code and data boundaries

| Owner | Responsibilities |
| --- | --- |
| app and ui | Validate entry input, establish caller scope, invoke use cases and display results. UI accepts presentation data. |
| identity and stores | Sessions, memberships, invitations, tenant ownership, settings and store authorization. |
| catalog and inventory | Product publication, SKU and prices, stock on hand and reservations. |
| checkout and orders | Prepare and confirm a quote, persist historical snapshots, enforce state transitions. |
| payments and fulfillment | Authoritative payment and fulfillment rules. Each owns its state and authorized transitions. |
| channels | Verify provider requests, resolve channel binding, parse input, render and send. Telegram alone owns message editing and navigation. |
| notifications | Persist delivery intents with domain transactions, retry bounded jobs and audit outcomes. |

Create a module when it owns a real operation. Name each file by responsibility. For example, prepare-checkout.ts calculates and validates a quote while confirm-checkout.ts coordinates the order transaction. Keep policies close to the use cases they serve. Modules communicate through public contracts; app routes, UI clients, agents and provider SDKs stay outside commerce. The import test guards this dependency direction. Extend its checks with new provider packages and enforce public module entry points as the modules arrive.

Tenant-owned rows carry a required store ID. Use composite foreign keys and store-scoped uniqueness where ownership matters. A provider connection maps a verified external account to the store. Resolve external sender within that connection to an internal buyer identity. Future identity merging requires explicit proof. Channel update deduplication is distinct from business command idempotency. Two stores are the minimum for isolation experiments.

The checkout command takes a trusted actor, store, operation key and expected quote revision. The transaction locks authoritative stock rows in a deterministic order, reads active reservations, verifies totals, and writes the order, reserved units and delivery intent together. Cart edits do not reserve stock. Shipment consumes the reservation, pre-shipment cancellation releases it, and both are audited. Orders store immutable price and currency snapshots in integer minor units. Payment verification, fulfillment, and order acceptance have distinct state.

A provider call occurs after the DB transaction. Delivery uses bounded lease/claim, generation or fencing and recorded attempts. An uncertain external send is recorded as unknown; retries cannot be treated as exactly-once delivery. The authoritative result remains available in My Orders and the dashboard.

## Future agent contract

A transcript or incoming order message becomes data for an agent. The agent can propose typed use case calls. A tool boundary binds the actual caller and store outside model input, checks scope, risk and confirmation, and dispatches the same commands the UI runs. Sensitive tool actions recheck permissions, revision and exact approved parameters at commit time. Record source, initiator, approver, command and outcome without putting raw customer messages into audit logs. Forwarded or ambiguous orders begin as drafts with provenance. Buyer confirmation comes from the authenticated buyer journey. No agent runtime, voice pipeline or Meta adapter is part of P00.

## UX and brand

Deep Sapphire v2.0 tokens are shared across the bilingual welcome and future dashboard. Arabic uses RTL and IBM Plex Sans Arabic; English uses LTR and Geist. Theme follows system preferences. Telegram uses shop imagery and native controls. One logical active navigation message per chat and persistent order/payment receipts coexist. Home and Back preserve appropriate context, close temporary input controls and never cause a second business write. The P00 header uses a text wordmark until the official asset is cleared for public redistribution.
