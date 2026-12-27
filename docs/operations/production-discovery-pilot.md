# Production discovery pilot — proposed, not release authorization

Goal: test whether 2–3 invited merchants can create stores, receive actual COD
orders and see enough value to pay. Keep one separate Render native Node Starter
web service and one isolated Neon Free production data target, subject to current
provider capacity/limits and owner approval. Retain the existing Free Staging
service and test data (including روح وريحان). No new worker, object-storage
subscription, scaling service or staging-to-production data copy. Never use
production credentials in CI or Staging.

## Minimal deployment configuration

Configure one standalone service in the Render Dashboard (no `render.yaml`
auto-sync, matching [Render Staging](render-staging.md)):

- **Render workspace & plan:** Hobby workspace ($0/mo, 5 GB/mo included outbound
  bandwidth; $0.15/GB overage) + one **Starter** native Node web service
  ($7/mo, 0.5 vCPU, 512 MB RAM, always-on). Confirm actual account pricing and
  spend limits before provisioning.
- **Runtime:** `.node-version` (`24.22.3`), `packageManager` (`pnpm@11.25.0`).
- **Build:** `corepack enable && corepack prepare pnpm@11.25.0 --activate && pnpm install --frozen-lockfile --prod=false && pnpm build`
- **Start:** `pnpm start --hostname 0.0.0.0 --port $PORT`
- **Health check:** `/api/healthz`
- **Auto-deploy / previews:** Off (`autoDeploy: false`); Preview environments,
  workers, cron services, Docker image, and Render Postgres all disabled.
- **Database:** One isolated **Neon Free** project (current published limits:
  1 GB storage/project, 100 CU-hours/mo, 5 GB/mo public transfer/project,
  5-minute scale-to-zero; confirm in owner account before provisioning). Runtime
  uses the pooled `DATABASE_URL` with a least-privilege role (`src/db/create-database.ts`
  already sets `max: 3`, `prepare: false`, and `ssl: { rejectUnauthorized: true }`
  outside local development). Keep `DATABASE_MIGRATION_URL` out of the web service.

### Production environment checklist (non-secret values; secrets only in Render)

```text
NODE_ENV=production
NOKMEL_DEPLOYMENT_ENV=production
NOKMEL_STAGING_ACCESS_ENABLED=false
NOKMEL_ROUTE_PROTECTION=canonical-host
APP_ORIGIN=https://<production-service-or-domain>
DATABASE_URL=<pooled Neon Production runtime URL>
CHANNEL_SECRET_KEY=<fresh 32-byte base64 key, separate from Staging>
SESSION_TTL_HOURS=168

# Keep disabled until separately accepted
MEDIA_UPLOAD_MODE=
MEDIA_STAGING_APPROVED=false
MEDIA_PRODUCTION_PILOT_APPROVED=false
TELEGRAM_LINKING_APPROVED=false
TELEGRAM_MANAGED_BOTS_ENABLED=false
TELEGRAM_NOTIFICATION_BOT_APPROVED=false
TELEGRAM_DIRECT_CREATION_ENABLED=false
TELEGRAM_QUANTITY_WIDGET_ENABLED=false
TELEGRAM_RICH_STOREFRONT_ENABLED=false
NOTIFICATION_SCHEDULER_APPROVED=false
CONVERSATIONS_ENABLED=false
```

Remove **all** `NOKMEL_STAGING_*` variables (except `NOKMEL_STAGING_ACCESS_ENABLED=false`)
and never set the retired `TELEGRAM_*_MANAGER_*` family — `managed-bot-config.ts`
fails closed with `503` if any foreign manager variable or Stage marker is present.

## Media

Reuse the transactional PostgreSQL media asset/blob storage and existing image
validation, tenant authorization, publication visibility, idempotency and CSRF.
No new migration or service. Disabled by default. On the reviewed and approved
Production service only, use the following non-secret settings after verified
environment isolation:

- `NOKMEL_DEPLOYMENT_ENV=production`
- `NOKMEL_STAGING_ACCESS_ENABLED=false`; no other `NOKMEL_STAGING_*` variables.
- `APP_ORIGIN` must not equal the Staging origin.
- `MEDIA_UPLOAD_MODE=database-production-pilot`
- `MEDIA_STAGING_APPROVED=false`
- `MEDIA_PRODUCTION_PILOT_APPROVED=true`
- `NOKMEL_PRODUCTION_MEDIA_SERVICE_ID=<actual separate Render service ID>`

Keep existing 2 MB per upload and product image limits. Pilot budget: 200
assets / 50,000,000 payload bytes per store, 600 assets / 150,000,000 payload
bytes across the database (15% of Neon Free's 1 GB storage), including unattached
images. This is not a hard database-disk or billing cap: database overhead,
indexes, WAL/history, other data, transfer, and compute usage are additional.
Because `/api/media/[mediaId]` serves `Cache-Control: private, no-store`, every
image view counts against both Neon Free's 5 GB/mo public transfer and Render
Hobby's 5 GB/mo outbound bandwidth. Check actual provider usage before launch
and weekly (or after any anomaly); pause onboarding/upload before reaching the
free limit. Invited merchants with ordinary store write access need no per-store environment setting. Old assets continue to count.
Disable new writes by setting `MEDIA_PRODUCTION_PILOT_APPROVED=false`. Existing
authorized image reads remain available. No automatic deletion of customer data.

## Release sequence (all live actions separately authorized)

1. Finish ordinary Discovery Staging acceptance: both bot links, a synthetic order and its merchant alert, including transfer-proof flow and inbox. Legacy controlled COD windows are not a prerequisite. No duplicate testing of already accepted PWA flows.
2. Review the exact pilot PR and integrated main SHA; all five Foundation CI
   jobs must pass. Complete staging acceptance on the release candidate.
3. Review production security, ingress and the policy below **before** paying
   or provisioning. Confirm free-tier capacity for independent staging and
   production data and the actual Starter recurring price in the owner account.
4. Create a clean and separate Production database and runtime/migrator roles;
   apply reviewed migrations (excluding unapproved Stage-only work until merged)
   with verified least-privilege grants, and a separate service with auto-deploy
   off. Keep order intake, Telegram, optional integrations, image writes and
   schedulers disabled until their own acceptance. Runtime uses `DATABASE_URL`,
   not `DATABASE_MIGRATION_URL`; migrator credentials are not runtime credentials.
   Use a new `CHANNEL_SECRET_KEY` and distinct production secrets. Bootstrap
   Founder and verify MFA/recovery.
5. Deploy only the approved full SHA; verify build SHA, health, DB identity,
   isolation, no secrets in logs, and rollback target. Invite only the 2–3 real
   test merchants through existing founder/invitation flows; verify isolation.
6. Only after the required perimeter and actual Telegram identity/control
   acceptance, provision distinct Production manager IDs/tokens/webhook secrets
   (`NOKMEL_PRODUCTION_STOREFRONT_MANAGER_*` and
   `NOKMEL_PRODUCTION_MERCHANT_MANAGER_*`). Never reuse Stage managers
   (`@Nokmelxyz_bot` / `@Nokmelnotif_bot`). Current manager config requires a
   distinct HTTPS `TELEGRAM_WEBHOOK_ORIGIN` from `APP_ORIGIN`. Keep real order
   intake closed until merchant-specific acceptance; use existing COD and manual wallet transfer flows only after acceptance; no new payment integration.
7. Verify a single merchant flow and actual order, then invite the remaining
   merchants. Use existing dashboards and a simple manual pilot log: invitation,
   store completion, first real order, feedback, willingness to pay. No new
   analytics or subscriptions. Monitor service health/DB capacity and stop
   intake when needed. Record the actual recurring cost.

## Open Lead decision: trusted ingress and Production-only blockers

The binding [release policy](release-policy.md) still requires an independently
verified trusted edge for Production and real customer/webhook traffic. Direct
Render Starter is public (Render Inbound IP Rules require Scale/Enterprise);
host checks, HTTPS, login and webhook secrets alone do not constitute that edge.
The Stage-only exception does not extend to Production.

Zero/minimal incremental-cost ingress options for Lead decision:

| Option | Incremental cost | Trade-off |
|---|---|---|
| **A. Reuse existing `telegram-ingress/relay.mjs` (Vercel)** | $0 on Hobby / existing plan; check ToS | Already implemented in-repo (`telegram-ingress/relay.mjs`) with Telegram IPv4 filtering (`149.154.160.0/20`, `91.108.4.0/22`), exact path/header/64 KB checks, and edge-proof header. Needs a dedicated Production mode/env namespace (currently supports only Staging and legacy QA bypass), a separate Production project (never weaken QA firewall), and owner confirmation that Vercel plan/ToS permits commercial pilot traffic (Vercel Hobby is non-commercial). Render Starter's `*.onrender.com` origin remains publicly reachable unless upgraded to Scale, so edge proof is defense-in-depth, not a network perimeter. |
| **B. Port `relay.mjs` to Cloudflare Worker Free** | $0/mo (100k req/day Free) | Same IPv4 filtering + separate `TELEGRAM_WEBHOOK_ORIGIN` + edge-proof header as Option A without Vercel Hobby commercial-ToS friction. Requires owner approval for one free Worker (and DNS/route). Render Starter origin caveat still applies. |
| **C. Direct-to-Render Starter (no relay)** | $0/mo, no extra component | Simplest architecture, but requires an explicit Lead amendment to [release-policy.md](release-policy.md), an approved opt-in in `src/modules/channels/managed-bot-config.ts` (currently hard-requires `TELEGRAM_WEBHOOK_ORIGIN !== APP_ORIGIN`), and extending `src/http/staging-telegram-direct.ts` strict body/deadline/concurrency checks to Production. |

Additional Production-only blockers identified (independent of Stage COD / PR #217):

- **Merchant `order.placed` alerts without a scheduler:** `scheduleStagingOrderPlacedAlert()`
  in `src/modules/channels/staging-order-alerts.ts` is strictly Staging-only and
  no-ops in Production. With `NOTIFICATION_SCHEDULER_APPROVED=false`, real buyer
  COD orders persist and appear in the dashboard, but automatic Telegram order
  alerts queue in `notification_events` without sending until either an approved
  Production inline `after()` dispatch (reusing `dispatchExactOrderPlacedEvent`)
  or an external trigger calling `/api/internal/notifications/scheduler` with
  `CRON_SECRET` is enabled.
- **Manager registration probe vs. IP-restricted relay:** `scripts/register-telegram-managers.ts`
  non-Stage probe posts straight to `public-edge` with `edgeProof: null`; an
  IP-filtering relay will reject the operator's IP unless a separate approved
  direct/edge probe path is used.
- **Webhook backpressure/body hardening:** `acquireDirectTelegramSlot()` and
  `readTelegramWebhookBody()` strict checks in `src/http/staging-telegram-direct.ts`
  currently activate only when `requestsDirectStagingTelegram()` is true.

This PR does not revise release policy, change the Production Telegram origin
contract, enable direct ingress, add a worker, or authorize production spend or
traffic. If no option above is approved, keep live Telegram and customer data blocked.

