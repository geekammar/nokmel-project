# P05 migration manifest

- Migration: `drizzle/0004_daily_george_stacy.sql`
- Created on the P05 branch from the P04 draft head `e30912f25209add5a93ad3e3a32c586337572e8c`. P04 is based on P03 `7be5fad25fed3a318184d65d927520561e7ad5bb`, which is based on reviewed main `b7179de2e63a5b61162fe692a68a3a866f1ed099`.
- Application status: local disposable databases and CI only. No remote, Staging or Production database was migrated.
- Backfill: none. The new `order_events` table is empty on application and the added `orders` columns are nullable.
- Rollback: drop `order_events`, drop the `order_command` and `order_operation_source` enum types, drop the twelve added `orders` columns, and drop the two added order indexes. The new `checkout_fulfillment_status` and `checkout_payment_status` values are additive; a strict rollback recreates those enum types because PostgreSQL does not remove individual enum values.

## New enums

`order_command` and `order_operation_source`.

## Altered enum types

- `checkout_fulfillment_status` adds `accepted`, `preparing`, `shipped`, `delivered`, `collected`, `delivery_failed`, `cancelled` and `returned`.
- `checkout_payment_status` adds `cod_collected` and `cod_cancelled`.

## New table

| Table | Purpose | Main constraints |
| --- | --- | --- |
| `order_events` | Merchant order command audit and replay evidence | Unique `(order_id, order_revision)`; positive revision check; actor user foreign key; composite `(order_id, store_id)` order foreign key; bounded text reason/note and explicit before/after address columns |

## Altered table

`orders` adds optional `carrier`, `tracking_number`, `cancellation_reason`, `cancelled_at`, `shipped_at`, `delivered_at`, `collected_at`, `delivery_failed_at`, `delivery_failure_reason`, `cod_follow_up_at`, `cod_follow_up_note` and `stock_returned_at`. It adds `orders_store_created_idx` and `orders_store_fulfillment_created_idx` for store-scoped bounded list and attention reads. Historical line, price, fee and total columns are unchanged.

## Sensitive data

No provider token, password, session token, channel secret or customer transcript is added. Customer name, phone and address remain order fulfilment data; address corrections duplicate the before/after address into the audited event as required. Carrier and tracking values are optional business references. Telegram chat and provider identifiers remain outside commerce tables and order rows.

## Verification

`TEST_DATABASE_URL` must point at a disposable loopback PostgreSQL server. `pnpm test:db` creates isolated databases, applies all migrations from a clean state, and exercises the merchant command lifecycle, audit, replay, race, authorization, stable totals and physical return behavior. CI uses a disposable PostgreSQL 18 service. The phone-sized order UI is exercised by the seeded catalog browser project. This manifest does not authorize a remote migration.
