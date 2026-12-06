# P07 migration manifest

- Migration: `drizzle/0006_natural_dakota_north.sql`
- Created on the P07 branch from the P06 draft head `71c5f2d257cf5f281c5e044e8a1999a4a649ae92`, then merged forward onto the updated P06 draft head `2f65fbd6527aa352ac0677c71af09bbcf6301b2f` after the receipt-recovery and deadline fixes. P06 is based on P05 `52bb48976265ad24bc4e861872b30c2202525237`, P04 `e30912f25209add5a93ad3e3a32c586337572e8c`, P03 `7be5fad25fed3a318184d65d927520561e7ad5bb` and reviewed main `b7179de2e63a5b61162fe692a68a3a866f1ed099`.
- Application status: local disposable databases and CI only. No remote, Staging or Production database was migrated.
- Backfill: none for the new tables. The five added `notification_intents` columns are nullable or defaulted; existing `next_attempt_at` values receive `now()`. Existing `sent` and `unknown` intents are preserved as terminal and are never selected for automatic replay. Existing `pending` intents become eligible for the bounded dispatcher. Existing `failed` intents may retry.
- Cutover: the channel post-commit receipt path and the scheduler call the same claim and lease-token functions in `src/modules/notifications`. There is no second direct send. A migration replay is not needed for buyer intent state because the existing `notification_intents` rows remain the single owner table.
- Rollback: drop `notification_delivery_attempts`, `notification_events`, `notification_targets`, `notification_bot_updates`, `notification_bot_attempts`, `notification_bots` and `scheduler_leases`; drop the five new notification enum types; remove the added `notification_intents` columns and their index and check constraint. No order, payment, merchant or buyer data is dropped by a rollback of the new outbox tables.

## New enums

`notification_bot_status`, `notification_bot_attempt_state`, `notification_target_kind`, `notification_event_status`, `notification_attempt_outcome`.

## New tables

| Table | Purpose | Main constraints |
| --- | --- | --- |
| `notification_bots` | Merchant notification bot credential, provider identity, webhook secret and generation | One bot per store and provider; provider bot ID unique; encrypted token and webhook secret; positive generation |
| `notification_bot_attempts` | Expiring single-use private-chat proof | Unique bot/secret hash; bot/store composite foreign key; one-time confirmation and terminal state |
| `notification_bot_updates` | Webhook dedupe for the notification bot | Primary key `(bot_id, update_id)`; bot/store composite foreign key |
| `notification_targets` | Store recipient target with active generation, separate from Telegram payloads | Unique store/kind; bot/store composite foreign key; positive generation |
| `notification_events` | Versioned transactional outbox for merchant domain events | Unique store/dedupe key; target generation; dispatch index; lease token and attempt checks |
| `notification_delivery_attempts` | Bounded per-event delivery audit | Event/store composite foreign key; positive attempt; outcome enum |
| `scheduler_leases` | One scheduler lease/fencing row for dispatch plus manual-payment expiry | Primary key; nonnegative generation |

## Altered tables

- `notification_intents` adds `next_attempt_at`, `lease_until`, `lease_token`, `lease_owner` and `last_attempt_at`, a dispatch index and a nonnegative lease-token check.

## Sensitive data

No bot token or webhook secret is stored in plaintext. Domain event payloads contain the order number, total and currency only. Sender phone, transfer reference, screenshot bytes and other customer proof are not copied into outbox events, delivery attempts or merchant notification text. Deep links open the existing authenticated, store-scoped order page. Scheduler output contains counts and stable error codes only.

## Verification

`TEST_DATABASE_URL` must point at a disposable loopback PostgreSQL server. `pnpm test:db` creates isolated databases, applies all migrations from a clean state and covers bot uniqueness, webhook conflict, private-chat proof expiry and ambiguity, explicit test, rotation, disconnect, cross-store scope, event dedupe, failed-alert isolation, concurrent and crashed dispatch, ambiguous sends, 429 retry-after, manual recovery, buyer-receipt single ownership, late financial exceptions, expiry/verification races and scheduler expiry. CI uses a disposable PostgreSQL 18 service. This manifest does not authorize a remote migration.
