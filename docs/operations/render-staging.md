# Render Staging route and deployment contract

This guide records the owner-approved Render prelaunch Staging design. It does
not itself authorize a database, Telegram or Vercel change. The release and migration
authority remains [release and migrations](release-policy.md), particularly its binding
2026-12-26 Discovery Starter decision. Historical synthetic-only modes and
fixed actor/test-window requirements below are not prerequisites for ordinary
Discovery merchant onboarding, child-bot linking or test checkout.

## Route policy

When `NODE_ENV=production`, `src/proxy.ts` applies a fail-closed canonical-host
gate to these route families:

| Route family | Canonical host required | Additional application control |
|---|---:|---|
| `/{ar|en}/app/**` merchant dashboard | Yes | Session, membership, tenant and action authorization; CSRF on writes |
| `/{ar|en}/login/**` merchant and Founder sign-in | Yes | Password, throttling, Founder MFA and pending challenge rules |
| `/{ar|en}/admin/**` Founder console | Yes | Platform-admin authorization, fresh MFA step-up and audit |
| `/{ar|en}/invite/**` invitation UI | Yes | Bounded invitation flow and recipient proof |
| `/api/auth/**` | Yes | Same-origin, pre-auth CSRF, throttling, session/MFA controls |
| `/api/admin/**` | Yes | Same-origin, session CSRF, admin authorization, fresh MFA where required |
| `/api/invitations/**` | Yes | Same-origin, pre-auth CSRF, recipient proof and one-time semantics |
| `/api/stores/**` | Yes | Same-origin, session CSRF, merchant membership and store scope |
| `/api/channels/**` | Yes | Telegram secret/body checks, bot ownership and tenant controls |
| `/api/internal/notifications/**` | Yes | Feature flag plus constant-time bearer secret |
| `/api/healthz` | No | Returns service status and only a 40-character validated build SHA when provider metadata is present; no database or credential disclosure |
| `/api/media/**` | Yes | Session authorization, viewer scope and content controls |
| Other browser pages and APIs | Canonical-host gate not added here | Render Staging access gate applies to all dynamic routes |

The gate uses `APP_ORIGIN` only as the configured canonical origin and checks
the incoming `Host`. Next.js can construct `request.nextUrl` from an internal
server name rather than the public host, so that derived URL is deliberately
not used for this decision. If `X-Forwarded-Host` or `X-Forwarded-Proto` is
present, it must agree with the configured canonical host and protocol. These
headers never grant access. A missing or malformed `APP_ORIGIN` denies every
protected route in production. Local development keeps the prior behavior;
production browser fixtures set an explicit loopback origin and exercise the
same gate.

## Owner-approved prelaunch application access gate

The Render Staging service runs with `NODE_ENV=production` and must explicitly
set `NOKMEL_DEPLOYMENT_ENV=staging`, `NOKMEL_STAGING_ACCESS_ENABLED=true`, a
dedicated Staging username, a random password with at least 32 bytes of
entropy, and `APP_ORIGIN=https://<stable-service>.onrender.com`. Generate the
password out of band (for example, `openssl rand -base64 36`); store it only in
the Render service secret configuration and an owner-approved password
manager. Never commit, log, paste into chat, or include it in evidence. Missing
or invalid configuration returns 503 for dynamic application routes. Missing
or incorrect Basic credentials returns 401. Authenticated dynamic responses
and denials use `Cache-Control: no-store`; the gate covers Arabic and English
routes and the APIs, including media. Only `/api/healthz` is public; the Proxy
matcher excludes framework static assets.

The Staging service must use Render's HTTPS URL, managed TLS and HTTP-to-HTTPS
redirect. The app additionally requires `X-Forwarded-Proto: https` before
accepting Basic credentials. This header check is a fail-closed application
assertion, not a trusted perimeter: forwarded headers can be supplied by a
direct caller, just like `Host`. A public service URL remains directly
reachable, and the shared Basic secret grants the same pre-auth access to every
holder. The gate does not replace login, Founder MFA/step-up, merchant auth,
session security, CSRF, invitations, tenant isolation, webhook validation,
scheduler authentication, rate limiting, or audit behavior.

The gate also returns 404 for every `/api/channels/**` and
`/api/internal/notifications/**` route during Staging, even with valid Basic
credentials. Configure Telegram approval flags, payment-related integration
flags, media staging, scheduler approval, and conversation pilots explicitly
off by default. Only the separately approved synthetic-only exceptions below
may be enabled. Do not attach live provider credentials, use real customer
data, or publish the URL for unrestricted testing.

This application-level policy is the owner's narrow prelaunch exception to
the prior mandatory external QA perimeter requirement. It does not apply to
Production or live integrations. The existing Vercel QA firewall and Telegram
ingress remain untouched. Do not claim that the Basic gate or host/header
checks prevent direct-origin access. Before commercial launch, conduct a new
security review and decide on production-grade access controls, secret
rotation, monitoring, and externally reachable integration design.

### Isolated browser acceptance with application sign-in

Basic remains the default. For this owner-approved Staging session only,
keep `NOKMEL_DEPLOYMENT_ENV=staging`, `NOKMEL_STAGING_ACCESS_ENABLED=true`,
and the verified Render `APP_ORIGIN`. Set
`NOKMEL_STAGING_BROWSER_ACCESS=app-auth` and
`NOKMEL_STAGING_BROWSER_RENDER_SERVICE_ID` to that service's exact
platform-provided `RENDER_SERVICE_ID`. Do not set these on Production.
Keep existing Basic secrets for rollback; the opt-in does not expose them.
HTTPS, the canonical host, merchant login, tenant/CSRF rules and Founder
MFA remain required. Only the standalone landing and existing browser
app families are handed through; unknown public routes, Telegram and the
scheduler remain closed. Keep the environment synthetic-only: login
entry points and fixture public media can be reached without Basic.
Staging dynamic responses use no-store and noindex; these are not access
controls. Check the deployed SHA, both login redirects, absence of a
Basic challenge, wrong-host rejection and denied integrations. Remove the
two browser settings to restore the original gate before rolling back.

### Synthetic store media upload acceptance

Leave media disabled unless the owner asks to test uploads for the one approved
synthetic store. On the protected Staging service only, keep
`NOKMEL_DEPLOYMENT_ENV=staging` and `NOKMEL_STAGING_ACCESS_ENABLED=true`,
then configure `MEDIA_UPLOAD_MODE=database-staging`,
`MEDIA_STAGING_APPROVED=true`, and `NOKMEL_STAGING_MEDIA_STORE_ID` as the
single approved synthetic store UUID. Do not use lists or wildcard values.
Check the Staging health revision, Basic gate, merchant session, and store
identity before uploading, and test denial in another synthetic scope.

The adapter writes only to the existing Staging database; it does not enable an
object-storage account, Telegram delivery, or any provider. Use a tiny synthetic
PNG/JPEG/WebP only. Ordinary per-file validation and six product gallery slots
remain unchanged; Staging additionally caps the approved store at 32 uploaded
assets or 10 MB total, whichever comes first, including unattached uploads.
To stop uploads, use the [staged disable steps](#roll-back-a-synthetic-opt-in-before-reverting-the-build).
Existing image access controls and the separate Production deployment policy
remain unchanged. A retained synthetic scope or Staging access marker with a
missing or conflicting deployment label denies uploads instead of falling back
to the legacy adapter.

## Render service contract

The target is one stable native Node web service for
`geekammar/nokmel-project`. Initial manual bring-up is historical. Keep the
single Render auto-deploy path enabled with After CI Checks Pass on `main`.
The authorized Lead may review and merge after exact-head CI; no separate
independent human review or routine owner deployment approval is required.
Verify all five Foundation CI jobs and compatible migration ledger/grants. Keep Preview environments,
workers, cron services, Docker image and Render database disabled. Use the
repository's `.node-version` (`24.22.3`) and `packageManager` (`pnpm@11.25.0`):

```text
Build:  corepack enable && corepack prepare pnpm@11.25.0 --activate && pnpm install --frozen-lockfile --prod=false && pnpm build
Start:  pnpm start --hostname 0.0.0.0 --port $PORT
Health: /api/healthz
Auto deploy: After CI Checks Pass on reviewed main only
Previews: disabled
Plan: Free native Node web service, isolated development Staging only
```

Set `APP_ORIGIN` to the stable Staging URL,
`NOKMEL_ROUTE_PROTECTION=canonical-host`, and the Staging Basic variables above.
Do not attach `DATABASE_URL` until hosted gate checks pass. Then use only the
separate Neon Staging pooled connection, never Production credentials/data.
Keep `DATABASE_MIGRATION_URL` out of the web service; reviewed migrations are
separate operations. Explicitly set Telegram linking, managed bots, notification
scheduler, payment/external integrations, conversation pilots, and media staging
off by default. Set `BUILD_SHA` only if Render does not supply `RENDER_GIT_COMMIT`; health
prefers Render's value and emits only a validated 40-character SHA.

Render's current official Free plan documentation says Free web services are
$0 compute, sleep after 15 idle minutes, use ephemeral storage, and share 750
Free instance hours/workspace/month. Bandwidth and build-pipeline minutes count
against included workspace usage; overage can be billable depending on payment
and spend-limit settings. Verify workspace monthly included usage and spend
limits before provisioning; the plan selection alone cannot guarantee that
usage stays within included quotas. No paid upgrade or new database is approved.

Render's documented `After CI Checks Pass` mode can wait for GitHub Actions
checks, but it does not itself verify this application's health SHA or access
policy. Acceptance checks must verify both. A Free service is development/test
only, may cold-start, may be suspended at usage limits, and has no persistent
filesystem. The future Production service must use a separately reviewed plan,
environment variables, database and secrets, with automatic deploy disabled
and explicit owner approval for each exact release SHA.

### Opt-in synthetic conversations, dashboard only

This optional mode requires the normal protected Render Staging gate, review of
the exact release, and explicit operator approval for the independently verified
synthetic fixture. It is not live Telegram acceptance. Set
`NOKMEL_STAGING_SYNTHETIC_CONVERSATIONS=true` and
`NOKMEL_STAGING_SYNTHETIC_CONVERSATION_STORE_ID` to the single designated fixture
UUID. The existing `CONVERSATIONS_ENABLED=true` and
`CONVERSATIONS_PILOT_STORE_IDS` must agree with that exactly. A wildcard,
duplicate, extra store, or incomplete/mismatched configuration enables nothing.
Never copy live or Production bots, identities, orders, bindings or credentials.
The fixture must have no usable Telegram credential, active route, or pending
deliveries before enabling. Keep payment/provider approval, cron and webhook
controls off, and leave the existing Basic/host gate unchanged.

Inbox, transcript, replies and open/close use the existing authorized merchant
paths. Replies persist only in the dashboard and show no delivery route;
nothing is simulated as sent. Link/pair and retry are disabled for the fixture.
While simulation is configured, scheduler and physical Telegram transport are
blocked even if retained synthetic configuration conflicts with the deployment
or protection setting. The app labels the fixture as a Staging test. Use the
[operator-only fixture runbook](render-staging-synthetic-fixtures.md) to prepare
data without sending anything. To stop simulation, use the
[staged disable steps](#roll-back-a-synthetic-opt-in-before-reverting-the-build).
No schema migration, new service or external side effect is required.
Actual device-side Telegram delivery needs a separately approved,
independently isolated pilot.

### Roll back a synthetic opt-in before reverting the build

Older builds may not enforce the synthetic store scope. While the reviewed
enforcing build is still running, first switch off the older-compatible gates:

1. Set `MEDIA_STAGING_APPROVED=false` and `CONVERSATIONS_ENABLED=false`. Clear
   `MEDIA_UPLOAD_MODE`, `NOKMEL_STAGING_MEDIA_STORE_ID`, and the entire
   `CONVERSATIONS_PILOT_STORE_IDS` allowlist. Keep `TELEGRAM_LINKING_APPROVED`,
   `TELEGRAM_MANAGED_BOTS_ENABLED`, `TELEGRAM_DIRECT_CREATION_ENABLED`,
   `TELEGRAM_NOTIFICATION_BOT_APPROVED`, and `NOTIFICATION_SCHEDULER_APPROVED`
   off. Keep provider credentials absent and leave the canonical-host and
   HTTPS/Basic protections in place.
2. Verify those settings on the enforcing build. Only after the older-compatible
   gates are off, clear `NOKMEL_STAGING_SYNTHETIC_CONVERSATIONS` and
   `NOKMEL_STAGING_SYNTHETIC_CONVERSATION_STORE_ID`. Using the authenticated
   synthetic fixture and harmless denial probes, confirm conversation writes,
   media uploads, and Telegram/scheduler dispatch remain unavailable. Do not
   send a provider message to prove the deny; confirm integration routes stay
   blocked and no new outbound work is queued or claimed.
3. Revert to the approved older build only after the denial checks pass.
   Confirm its exact health revision, verify the same denials again, and
   stop/escalate if any gate is open. Keep fixture rows and media for evidence;
   rollback never deletes test history. Do not change Production.

### Isolated optional delivery areas

The reviewed optional delivery-area rollout is disabled by default. Only
`NOKMEL_DEPLOYMENT_ENV=staging` plus
`NOKMEL_STAGING_ACCESS_ENABLED=true` and
`NOKMEL_STAGING_OPTIONAL_DELIVERY_AREA=true` activates it. Keep the last flag
unset in Production. No migration, old-row rewrite, or automatic provider
action is part of this rollout. Verify the target and rollback revision
before changing the flag; it never opens Telegram or scheduler ingress.

In this mode a valid saved regular group is a suggestion. It is not a fixed
fee, and the buyer can select a different group or Other. A synthetic
flat-rate row alone skips the chooser. A pending quote is honored only when
it still matches the current cart and allowed policy and amounts; changed
quotes must show a new review before placing an order. Confirmed order
snapshots are not changed.

The previous reader treats any saved regular pointer as mandatory. Do not
mix readers against the same data or toggle back under buyer traffic: stop
affected checkout first, then use a compatible release or perform a
separately reviewed rollback. Existing order operations stay separate.
Provider-backed buyer acceptance requires a separately approved isolated
setup; the prelaunch application's integration deny remains in effect.
