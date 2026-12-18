# Render Staging route and deployment contract

This guide records the repository side of the Render Staging design. It does
not authorize a cloud service, database, DNS, Cloudflare, Telegram or Vercel
change. The release authority remains [release and migrations](release-policy.md).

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
| `/api/healthz` | No | Returns service and effective build SHA; no database or credential disclosure |
| `/{ar|en}` and other public pages | No | Page-specific public behavior |
| `/api/media/**` | No host gate | Route-specific media access and content controls |

The gate uses `APP_ORIGIN` only as the configured canonical origin and checks
the incoming `Host`. Next.js can construct `request.nextUrl` from an internal
server name rather than the public host, so that derived URL is deliberately
not used for this decision. If `X-Forwarded-Host` or `X-Forwarded-Proto` is
present, it must agree with the configured canonical host and protocol. These
headers never grant access. A missing or malformed `APP_ORIGIN` denies every
protected route in production. Local development keeps the prior behavior;
production browser fixtures set an explicit loopback origin and exercise the
same gate.

This is a repository defense-in-depth control. A public Render web service can
still receive traffic at its `onrender.com` address, and an application cannot
prove that a client-supplied `Host` value came from a trusted edge. The gate is
therefore not declared equivalent to the existing Vercel firewall. Before
Founder traffic or Telegram ingress moves to Render, the owner must add and
independently verify a trusted perimeter, such as a Cloudflare Access protected
hostname and Tunnel with origin JWT validation, or retain the existing QA
firewall. Do not use an unvalidated Host or forwarded header as that perimeter.

## Render service contract

The planned service is one native Node web service for `geekammar/nokmel-project`
on `main`, with no Preview environments, workers, cron services, Docker image or
Render database. Use the repository's `.node-version` (`24.22.3`) and
`packageManager` (`pnpm@11.25.0`). The owner should configure:

```text
Build:  corepack enable && corepack prepare pnpm@11.25.0 --activate && pnpm install --frozen-lockfile --prod=false && pnpm build
Start:  pnpm start --hostname 0.0.0.0 --port $PORT
Health: /api/healthz
Auto deploy: After CI Checks Pass
Previews: disabled
Plan: Free, only for isolated test Staging
```

Set `APP_ORIGIN` to the permanent Staging URL and
`NOKMEL_ROUTE_PROTECTION=canonical-host`. Set `DATABASE_URL` to the isolated
Neon Staging pooled connection only. Keep `DATABASE_MIGRATION_URL` out of the
web service unless an owner-approved, separately operated migration requires
it. Keep payment, Telegram linking, managed bots, notification scheduler,
conversation pilots and media staging disabled until each feature has its own
Staging approval and synthetic verification. Set an explicit unique
`BUILD_SHA` only when the provider does not supply `RENDER_GIT_COMMIT`; health
prefers `RENDER_GIT_COMMIT` and reports only a validated 40-character SHA.

Render's documented `After CI Checks Pass` mode can wait for GitHub Actions
checks, but it does not itself verify this application's health SHA or route
policy. The acceptance record must check both before enabling merchant traffic.
