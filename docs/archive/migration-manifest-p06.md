# P06 migration manifest

- Migration: `drizzle/0005_fluffy_jimmy_woo.sql`
- Created on the P06 branch from the P05 draft head `52bb48976265ad24bc4e861872b30c2202525237`. P05 is based on P04 `e30912f25209add5a93ad3e3a32c586337572e8c`, P03 `7be5fad25fed3a318184d65d927520561e7ad5bb` and reviewed main `b7179de2e63a5b61162fe692a68a3a866f1ed099`.
- Application status: local disposable databases and CI only. No remote, Staging or Production database was migrated.
- Backfill: none. New tables are empty on application. The added quote and order payment-snapshot columns are nullable except `checkout_quotes.payment_method`, which defaults to `cod` for existing quotes.
- Rollback: drop `manual_payment_events`, `manual_payment_reviews`, `manual_payment_evidence_blobs`, `manual_payment_evidence`, `manual_payment_attempts` and `manual_wallet_settings`; drop the six new payment enum types; drop the added `channel_buyer_sessions`, `channel_updates`, `checkout_carts`, `checkout_quotes` and `orders` columns. The added `checkout_payment_method`, `checkout_payment_status`, `checkout_step` and `notification_intent_kind` values are additive; a strict rollback recreates those enum types because PostgreSQL does not remove individual enum values.

## New enums

`manual_payment_attempt_state`, `manual_payment_evidence_kind`, `manual_payment_review_decision`, `manual_payment_event_source`, `manual_payment_event_action`.

## Altered enum types

- `checkout_payment_method` adds `manual_wallet`.
- `checkout_payment_status` adds `wallet_awaiting_proof`, `wallet_under_review`, `wallet_verified`, `wallet_rejected`, `wallet_expired`, `wallet_cancelled` and `wallet_refund_due`.
- `checkout_step` adds `payment`.
- `notification_intent_kind` adds `wallet_instructions`.

## New tables

| Table | Purpose | Main constraints |
| --- | --- | --- |
| `manual_wallet_settings` | Per-store wallet recipient, instructions, enabled flag and transfer deadline | One row per store; expiry 1–168 hours; nonnegative revision |
| `manual_payment_attempts` | Minimal interrupted-step state for sender phone and proof | One open attempt per `(store_id, order_id)`; composite order foreign key |
| `manual_payment_evidence` | Immutable reference or screenshot proof | One normal and one late evidence row per order; unique submission key per store; reference/screenshot shape check; composite order and attempt foreign keys |
| `manual_payment_evidence_blobs` | Private screenshot bytes behind the payment evidence store contract | Composite evidence/store foreign key; no public media row |
| `manual_payment_reviews` | Merchant decision actor, time, reason and source | One review per evidence row; reviewer user foreign key; composite evidence and order foreign keys |
| `manual_payment_events` | Payment submission, verification, rejection, expiry and late-exception audit | Nullable system actor; bounded order revision; composite order and evidence foreign keys |

## Altered tables

- `checkout_carts` adds nullable `payment_method`.
- `checkout_quotes` adds `payment_method` plus the wallet recipient, instruction and expiry snapshot fields.
- `orders` adds the wallet recipient, instruction and expiry snapshot fields.
- `channel_buyer_sessions` adds `payment_order_id`, `payment_step` and `payment_input_update_id`.
- `channel_updates` adds `payment_order_id`, `payment_evidence_id` and `payment_proof_file_id`.

## Sensitive data

No provider token, password, session token or channel secret is added. Payment evidence is limited to the sender phone, business transfer reference or a private screenshot, the submission time and the merchant review. Screenshot bytes are stored in `manual_payment_evidence_blobs` and are read only through the authenticated store-scoped evidence route; they are never inserted into catalog media or served by the public media route. Telegram chat and provider identifiers remain in channel tables and are not copied into payment or order audit payloads.

## Verification

`TEST_DATABASE_URL` must point at a disposable loopback PostgreSQL server. `pnpm test:db` creates isolated databases, applies all migrations from a clean state, and exercises both proof paths, private evidence reads, same-store and cross-store authorization, duplicate evidence, review/expiry/cancel races, reserve release, late transfer exception and the interruption/resume channel flow. CI uses a disposable PostgreSQL 18 service. This manifest does not authorize a remote migration.
