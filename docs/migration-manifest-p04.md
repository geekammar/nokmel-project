# P04 migration manifest

- Migration: `drizzle/0003_flowery_madame_masque.sql`
- Created on the P04 branch from the P03 draft branch (P03 is itself based on reviewed main `b7179de`).
- Application status: local disposable databases and CI only. No remote, Staging or Production database was migrated.
- Backfill: none. Every new table is empty on application.
- Rollback: drop `notification_intents`, `inventory_reservations`, `order_lines`, `orders`, `order_number_counters`, `checkout_quotes`, `checkout_cart_items` and `checkout_carts`, then drop the nine new checkout/notification enum types and remove the five new `channel_buyer_sessions` columns. The added `channel_view` and `channel_input_state` enum values are additive; a strict rollback recreates those two enum types because PostgreSQL does not remove individual enum values.

## New enums

`checkout_cart_status`, `checkout_quote_status`, `checkout_payment_method`, `checkout_payment_status`, `checkout_fulfillment_status`, `checkout_step`, `inventory_reservation_status`, `notification_intent_kind`, `notification_intent_status`.

## Altered enum types

- `channel_view` adds `cart`, `checkout` and `orders`.
- `channel_input_state` adds `checkout`.

## New tables

| Table | Purpose | Main constraints |
| --- | --- | --- |
| `checkout_carts` | Store-scoped server cart and validated checkout details | One open cart per `(store_id, buyer_id)`; composite `(store_id, id)` key; store-scoped zone foreign key |
| `checkout_cart_items` | Cart lines with absolute quantities | Primary key `(cart_id, sku_id)`; quantity 1–99; composite cart and SKU foreign keys |
| `checkout_quotes` | Exact reviewed quote snapshot and checkout idempotency key | Unique `(cart_id, version)`; unique `(store_id, checkout_key)`; integer-minor totals; historical line snapshot in JSONB |
| `order_number_counters` | Store-scoped order reference allocation | One row per store; first reference starts at 1000 |
| `orders` | COD order header with immutable customer, zone and total snapshot | Unique `(store_id, order_number)`; unique `(store_id, buyer_id, checkout_key)`; quote version and exact quote foreign key |
| `order_lines` | Historical order lines | Unique `(order_id, sku_id)`; price and quantity checks; composite order, SKU and product foreign keys |
| `inventory_reservations` | Order-owned stock reservations | Unique `(order_id, sku_id)`; active/consumed/released state; composite order and SKU foreign keys |
| `notification_intents` | Durable order receipt intent created in the order transaction | Unique `(order_id, kind)`; minimal payload with no phone or address |

## Altered table

`channel_buyer_sessions` adds `checkout_step`, `checkout_quote_id`, `checkout_input_update_id`, `last_order_id` and `orders_cursor_stack`. The quote and order IDs are navigation references, not foreign keys; commerce owns the referenced rows and the channel clears the references on navigation.

## Sensitive data

No provider token, password, session token or channel secret is added. Customer name, phone and address are business data required to fulfil an order and are stored in the cart, quote snapshot and order header. The receipt intent payload contains only the order number, total, currency and status. Telegram chat and provider identifiers remain outside commerce tables.

## Verification

`TEST_DATABASE_URL` must point at a disposable loopback PostgreSQL instance. `pnpm test:db` creates isolated databases, applies all migrations from a clean state, and exercises quote preparation, locked confirmation, reservations, replay, rollback, My Orders and the Telegram checkout adapter. CI uses a disposable PostgreSQL 18 service. This manifest does not authorize a remote migration.
