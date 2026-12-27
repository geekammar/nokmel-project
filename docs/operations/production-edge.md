# Production Discovery edge - proposed configuration, no live change

Pilot target: one Render Starter and one free Cloudflare Worker. Keep Staging
unchanged. This is an application-enforced authenticated edge, not a network
firewall. The Worker runs on two exact Cloudflare Routes, not on the default
workers.dev hostname: app.nokmel.tech/* and telegram.nokmel.tech/*.
Render custom domains must match both, use HTTPS, and point at the same isolated
Production service. The worker fetches the original host to its DNS origin;
there is no cross-route subrequest. The marketing apex and www are not routes.

Get.tech remains the registrar. The actual authoritative DNS provider must be
confirmed before edits. Cloudflare Free full-zone DNS is needed for these
routes; if get.tech currently hosts DNS, do **not** change nameservers until
the owner approves a separately verified copy of all records (including
mail, verification and marketing records), with rollback. No paid plan or
DNS change is authorized by this PR.

Configure exact APP_ORIGIN, TELEGRAM_WEBHOOK_ORIGIN, and a fresh secret
NOKMEL_PRODUCTION_EDGE_SECRET (32 random bytes base64url) in both Render and
the Worker; never print, commit, or share the secret. Disable Worker previews
and workers.dev. Confirm Render TLS on both hostnames before proxying, use
Full (strict) TLS, exclude app/telegram from caching. Configure Cloudflare
to preserve the verified original host; check health and negative direct
origin requests (including host spoofing), wrong proof, wrong Telegram
secret, IP spoofing, wrong method and body limit. Do not use any real
customer data until these are verified. After the edge and dedicated manager identities are verified, keep
`NOKMEL_PRODUCTION_DISCOVERY_ENABLED=false` and checkout closed. From the private
Production service shell only, run `pnpm exec tsx --conditions=react-server scripts/register-telegram-managers.ts --production-preflight`, then separately
approve `--production-apply`. This verifies current manager identity/ownership,
negative public ingress probes, and registration readback. It never sends a real
secret to a public probe or bypasses Telegram IP filtering. An actual Telegram
update from each manager must confirm delivery before onboarding is enabled.
No provider registration, secrets or real tests are included here.
