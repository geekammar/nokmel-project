# Nokmel isolated Telegram Staging edge

Standalone Cloudflare Worker candidate, not deployed. No domain purchase, package installation, persistent state, or provider client. Not a Production ingress and never a fallback to the old webhook. Keep this separate from legacy Vercel and all manager/cron routes.

## Configuration and custody

Use a dedicated, first-hop HTTPS hostname under the operator-approved Cloudflare Workers Free account (workers.dev is sufficient for a staging pilot). Confirm account ownership and Free plan before use. Do not add a same-zone proxy/Worker in front of it. Pin its exact hostname in EDGE_HOST and the specific verified Render **Staging** HTTPS origin, no trailing slash, in RENDER_STAGING_ORIGIN. In the Cloudflare secret store and the Render Staging secret store set one separately generated, matching value: NOKMEL_STAGING_TELEGRAM_EDGE_SECRET on Cloudflare and NOKMEL_STAGING_TELEGRAM_PILOT_EDGE_KEY on Render; never reuse a Stage login, bot token, or Telegram webhook secret, and never put any bytes in GitHub, config examples, logs, or chat. Nothing is forwarded without these bindings. Keep Workers Logs, Trace, Logpush, version URLs, and body/header capture off; review the actual deployment settings. An explicit owned-zone WAF rule denying nonempty cf.worker.upstream_zone is useful on a custom hostname in addition to the in-Worker checks; it does not replace direct source and backend auth.

The Worker accepts only the two lowercase UUID child webhook shapes, on the one hostname, via POST without a query. It uses only Cloudflare's visitor CF-Connecting-IP on this first hop. It rejects apparent Worker subrequests (CF-Worker) and addresses outside Telegram's published IPv4 subnets. The IP screen is not bot authentication: someone can direct their own bot at a public URL. The selected Render app must independently enforce the one approved Stage tenant, matching route type, row ID, Telegram per-bot header and this edge's shared secret before reading/acting on an update. Do not use this Worker with an origin that lacks those protections. It deliberately does not have the per-bot secret at rest; the provider header is forwarded as received to the only pinned origin. A max of 64 KiB of actual bytes is read before any origin request. Use a native one-origin HTTPS fetch with manual redirect and one attempt. Return status only, no headers/body from Render. A non-2xx leaves the event with Telegram for retry; the app still must be idempotent.

## Offline check and pre-acceptance

From the repository root, run `node --test ops/staging-telegram-edge/worker.test.mjs`. The tests inject an inert mock; nothing contacts Render, Cloudflare or Telegram. Before any separately approved live enrollment: verify the exact enforcing Render SHA and actual edge configuration, auth-denied manager/direct/other routes and untrusted clients, wrong per-bot auth/foreign tenant with controlled acceptance fixtures, and correct same-target test bot end-to-end once. Check durable update dedupe and user-visible answer, not just an ACK. Retain the verified prior settings and exclude every existing bot/store or manager not expressly approved. Do not clear pending queues or change a legacy registration as a shortcut.

References:
- https://core.telegram.org/bots/webhooks
- https://core.telegram.org/bots/api#setwebhook
- https://developers.cloudflare.com/fundamentals/reference/http-headers/
- https://developers.cloudflare.com/workers/configuration/routing/workers-dev/
- https://developers.cloudflare.com/workers/platform/limits/
- https://developers.cloudflare.com/workers/configuration/secrets/
