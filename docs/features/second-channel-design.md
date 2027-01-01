# M02-A — Second-channel boundary (Discovery design)

Status: proposed design; not an implemented second channel or an approved production integration.
Evidence: M01-E candidate #267, HEAD 7ed93b1809436e1d913deff8053e5c4ddb8f6a06; integration CI and benchmark passed. M02-B begins only after M01 acceptance/merge and uses the then-current main. Scope: three invited merchants, one store each, current Telegram-first pilot. No paid resources, schema migration, public endpoint, live provider calls, or changes to merchant notification bot behavior in M02-A/B.

## Decision and non-goals

Keep one Next.js modular monolith and one PostgreSQL database. A buyer channel is an adapter and an identity namespace, not another store, inventory, checkout, payment or order engine. Reuse existing public module functions and transaction boundaries. No universal chat engine, channel SDK framework, cross-channel customer merging, omnichannel inbox, new scheduler/queue, cache, or duplicated domain logic. Do not add a provider enum value until a real provider and persistence need are chosen. Merchant Assistant remains on its existing Telegram delivery path.

```mermaid
flowchart TD
  T[Existing Telegram ingress] --> TA[Telegram verified adapter]
  S[Second-channel local test harness] --> SA[Simulated verified adapter]
  TA --> ACT[Trusted store and buyer actor]
  SA --> ACT
  ACT --> CC[Existing catalog, checkout, order use cases]
  CC --> DB[(Existing PostgreSQL)]
  CC --> N[Existing notification intent and merchant event]
  N --> R[Scoped original-source buyer route]
  R --> T
  R --> S
  N --> M[Existing Telegram Merchant Assistant]
```
The diagram describes a target separation; S and its route are test-only in M02-B, not registered application runtime providers. Arrows back to T/S mean outbound delivery, not webhook re-entry.

## Current seams and missing pieces

| Seam | Current evidence | Decision |
|---|---|---|
| Commerce actor | `checkout/actor.ts`: `BuyerActor = {storeId,buyerId}`; assertBuyerActor checks UUID shape only | Keep it unchanged; only verified server-side adapters may supply it. Never accept actor from untrusted request. |
| Catalog/checkout | `catalog/index.ts`, `checkout/index.ts`: buyer catalog, cart operations, quote, confirm, order reads | Use public functions; no new generic use-case engine. Keep policy, locking, stock, price snapshots and business idempotency in commerce. |
| Provider and identity | `channelProvider` enum only telegram; `channel_connections` has store/provider uniqueness, global provider/bot uniqueness and Telegram credential/link fields. `channel_buyers` has (connection, bot, user) uniqueness and store/connection FK. | Preserve current Telegram connection and buyer IDs. For real second provider use an immutable provider account identity and independently verified buyer namespace, not phone/username. Review protected SQL `nokmel_private.sync_channel_buyer` (called by buyer-session.ts) and scoped runtime grants before any second-provider persistence. Do not bypass the protected writer. |
| Events/session | `channel_updates.updateId` bigint; `telegramChatId`, callback and proof fields; `channel_buyer_sessions` has integer message IDs, navigation and payment state. | Keep Telegram-specific representations. A real second provider gets its own typed event deduplication/state fields where necessary; external IDs are opaque strings, not numeric casts. |
| Buyer notifications | `notification_intents` store/buyer/order; `channels/notification-transport.ts` currently selects Telegram by store, then matches original buyer/connection/bot. `NotificationTransport` already distinguishes buyer vs merchant. | At real integration, resolve original buyer's immutable source route first, then dispatch through that provider adapter. Never select first active channel or substitute another buyer. Maintain merchant path. |
| Delivery result | `notifications/contracts.ts` has numeric providerMessageId and `notification_intents.deliveryMessageId` integer; delivery completion uses that type | Keep existing numeric Telegram persistence; a real provider with opaque message IDs needs a compatible, additive delivery evidence design. Do not cast arbitrary IDs or silently discard evidence. M02-B may return null numeric ID in a fake transport and record opaque mock ID only in test evidence. This does not validate real persistence. |
| Two-way support | `modules/conversations` owns scoped threads/jobs; `modules/channels/conversations` owns Telegram bindings and route activation | Leave existing behavior alone. Real second-channel inbound support and reply eligibility are later explicit work; no universal inbox in M02. |

Paths above are under src/modules unless referring to src/db/schema.ts or named tables.

## Minimal adapter contract (conceptual, not a new production interface)

Ingress verifies provider authentication and destination account, bounds payload size, validates permitted event types, and binds the event to a server-resolved store and active, owned connection. Check the current activation/ownership before mutations. An external account or event ID supplied by a request is not authority. A second provider's immutable account + scoped external buyer key resolves to an internal UUID distinct from other channels and stores. Keep IDs stable for that bound account; refuse automatic identity transfer on replacement. In ordinary pilot, one person on two channels has two separate buyer identities and carts unless a later explicit safe linking product is approved.

Use the existing BuyerActor and the existing checkout/catalog APIs. The adapter handles navigation and translation of buyer actions; server policies determine eligibility, available payment methods, quantities, zones, totals, and allowed actions. The adapter must not invent an order total or bypass intake. For mutable actions, verified event deduplication and business operation idempotency are separate: a repeat of the same event returns the prior result without a second mutation; a different event replaying the same checkout key returns the original confirmed order. Reject conflicting payload reuse, stale actions, cross-account events, and unrecognized commands.

Outbound delivery is based on the original store + order + internal buyer. A real adapter resolves the active source binding and rechecks destination ownership/activation and provider-specific messaging eligibility immediately before send. No cross-channel fallback and no send while revoked, blocked, missing, or policy-ineligible. Keep sent / retryable rejection / terminal rejection / unknown separate. Unknown external outcome is not an automatic retry. A final DB read cannot make external sends atomic with provider-side reconnects; retain this residual race explicitly. Keep provider-bound network calls outside the commerce transaction. Provider-specific capabilities (e.g. editing a message, sending buttons, attachments, messaging windows) belong to each adapter and only matter for actual flows; no speculative capability registry.

## M02-B — executable local proof, deliberately not a real provider

1. Test-only second adapter in tests (no source runtime provider registration, network, new persistent tables, or env flags). Use a disposable PostgreSQL fixture from the existing test harness. Maintain an in-memory trusted mapping of fixture account/buyer pairs to stable internal UUIDs and store; deterministic fixture setup is allowed. An event envelope has an opaque string event ID, authenticated fixture account identity, buyer key, and a discriminated minimal action. Bind fixture credentials in the test harness, never caller-supplied store/buyer UUIDs. This models, not proves, real webhook verification and persistent identity/event replay safety.
2. Use real catalog, add/set cart, quote, confirm, order-read public APIs. Drive a COD purchase using existing store policy, with real fixture product, shipping/field selection and current intake enabled. Use existing tests' setup pattern and no direct commerce writes except initial fixtures. Keep use-case transactions as-is. Use same-store distinct buyer identities representing each channel, plus three-store isolation. If the existing checkout policy cannot be used without a bypass, stop and report the blocker; do not weaken it.
3. For receipt, exercise the existing notification dispatch contract with a fake scoped transport and capture an opaque mock message reference outside production state. Allow numeric providerMessageId null only when the simulated send succeeded, and demonstrate no route fallback; this is not a real provider delivery audit. Validate old intent still targets its original fixture after mapping/activation changed: fail closed; do not send. Do not dispatch merchant live notifications; verify the existing merchant event is enqueued once.
4. Required tests: valid catalog/cart/quote/COD order and snapshot; cross-tenant/account event denied and same external IDs across three stores remain isolated; independent carts for the same supposed user on two channels; duplicate event and checkout replay produce one mutation/order/reservation/intent; contested last unit across different channels uses existing stock invariant (one success); stale quote and intake pause rejected; source-bound receipt path, revoked/replaced route denied, ambiguous delivery not retried automatically. Check no runtime fake provider registration, no migration, no live API, no architecture-test relaxations. Run focused DB tests plus existing architecture and Foundation CI checks on actual candidate. Use test-owned fixtures only. In-memory event replay cannot prove concurrent/restart durability: explicitly record that limitation.
5. M02-C review whether production domain code needed any change. If an actual seam is missing, document smallest reason and review before extracting code; do not implement blanket abstraction. Remove disposable scaffolding that is not useful as a lasting regression test.

## Gate for real provider design and implementation (not authorized here)

Obtain pilot evidence: which merchants need which channel, why Telegram is a blocker, measured lost buying opportunities/workload, willingness to test, verification access, platform permissions/policies and no unapproved cost. Reassess provider official docs when selected, not now. Select only one additional provider; validate onboarding/revoke, account claim uniqueness, credential encryption/rotation, signed webhook authenticity, event replay across restarts, scoped storage/grants, outbound eligibility and opaque provider message references. Design the smallest additive schema and rollback/compatibility path with existing Telegram data intact; keep original account identity immutable and require explicit reconnect semantics. Confirm route uses order's original source and merchant notifications unchanged. Review all affected journey/UI flows and acceptance, staging-only test first, and separately obtain exact-SHA Production approval. Do not view successful M02-B as real channel readiness.

## Performance and Discovery guardrail

M01-E measured 3,000 synthetic operations with 0 errors and 13 Drizzle calls per fresh add versus 17 baseline; one concurrent round was slow. Not a production SLA; no new cache/index/lock design without evidence. M02-B adds no hot-path layer in the deployed app and no external request to checkout. Test only the changed behavior; measure real pilot latency, successful purchases, recurring usage, manual merchant work and demand before paying the cost of a second integration. Default decision if evidence is absent: keep Telegram pilot and defer real provider implementation.
