# P03 migration manifest

- Migration: `drizzle/0002_lazy_thunderbolt_ross.sql`
- Created on the P03 branch from the P02 draft branch.
- Application status: local disposable databases only. No remote or Staging database was migrated.
- Backfill: none. All tables are new and no existing row changes shape.
- Rollback: drop the seven new `channel_*` tables and the eight new `channel_*` enum types. No existing table or column is altered.

## New enums

`channel_provider`, `channel_connection_status`, `channel_link_state`, `channel_update_kind`, `channel_update_status`, `channel_view`, `channel_input_state`, `channel_message_kind`, `channel_inquiry_status`.

## New tables

| Table | Purpose | Main constraints |
| --- | --- | --- |
| `channel_connections` | Provider-bound store bot connection | One Telegram connection per store; provider bot ID is unique across stores; composite `(store_id, id)` key |
| `channel_link_attempts` | Short-lived exact link attempts | Unique attempt secret hash per connection; one confirmed candidate per attempt; composite store/connection foreign key |
| `channel_buyers` | Store-scoped internal buyer identity | Provider user ID unique within a connection; composite store/connection foreign key |
| `channel_buyer_sessions` | Routing/input state and active message pointers | One session per buyer; bounded cursor stack stored as JSONB |
| `channel_updates` | Persistent webhook dedupe and delivery state | Primary key `(connection_id, update_id)`; delivery lease and attempt bound |
| `channel_inquiries` | Ask Seller context and delivery state | One inquiry per source update per connection |

## Sensitive data

Bot tokens and webhook secrets are stored encrypted with `CHANNEL_SECRET_KEY` (AES-256-GCM). The webhook secret hash is stored for request verification. Raw tokens, raw webhook secrets and webhook message text are not stored in the update table. No raw credential is returned by the status API.

## Verification

`TEST_DATABASE_URL` must point at a disposable loopback PostgreSQL. `pnpm test:db` creates isolated databases, applies all migrations from a clean state, and exercises the channel flows. CI uses a disposable PostgreSQL 18 service. This does not authorize a remote migration.
