# NOKMEL_RELEASE_POLICY_v3.0 — Render

**Status: proposed for Lead review; Render cutover is not verified.** This replaces provider-specific v2.3 instructions after the Render Staging service has been created and accepted. No provider configuration, migration, webhook change, merge, or release is authorized by this document alone.

## Environments and deployment endpoints

Nokmel has exactly two persistent application environments in one Render project:

| Environment | Proposed service | Canonical URL | Release mode |
|---|---|---|---|
| Staging | `nokmel-staging` | **PENDING** — set after creation and owner acceptance | Automatic after CI succeeds on `main` |
| Production | `nokmel-production` | **PENDING** — set after creation and owner acceptance | Manual, explicit owner-approved SHA |

Project `nokmel`, environment names `staging`/`production`, and service-name availability are unverified. Disable PR previews and persistent branch environments. Each environment has one canonical public app URL. Telegram ingress URLs are a distinct existing integration surface and require inventory and a separately reviewed cutover.

## CI and Staging

- Required PR CI jobs: `verify`, `postgres`, `catalog`, `managed-bot`, and `conversations`. Current GitHub reads show no branch protection or ruleset on `main`; configure required checks before relying on automatic Staging releases.
- Configure the Render Git-backed Staging service on `main` with **After CI Checks Pass**, with service previews disabled. This is the sole Staging deploy trigger; GitHub Actions must not also call a deploy hook or Render deploy API.
- Render's `checksPass` accepts GitHub conclusions `success`, `neutral`, or `skipped`, and does not deploy if no checks are detected. Required branch protection is a separate merge gate.
- Set the workspace overlapping deploy policy to **Wait**. Render serializes deploys per service. Confirm that a newer main SHA supersedes a queued older release before accepting Staging success.
- Record full source SHA, CI run URL, Render deploy ID and state, `/api/healthz` response, and runtime SHA. Health must return the exact 40-character SHA; null or mismatch fails acceptance. This app now reads Render's documented runtime `RENDER_GIT_COMMIT` variable.
- Build, deploy, health, or SHA failure is a failed release and must be reported. Never deploy migrations or change Telegram/provider settings from the application release path.

## Production

- Production auto-deploy is **off**. A merge or push to `main` cannot release Production.
- An owner explicitly authorizes each full 40-character SHA. It must have passed required CI and be verified running in Staging. Never resolve “latest main” at release time.
- Before release, record the exact SHA, Staging deploy and CI run, migration approval/ledger, provider readiness and prior healthy Production deploy as rollback target.
- Use Render's manual deploy by commit, then verify Render deploy ID, health and exact runtime SHA. A Git-backed service rebuilds the same source SHA separately; this policy does not claim identical build artifacts.
- Do not use mutable tags. If a future image pipeline is proposed, require an immutable digest and verify that the same artifact ran in Staging before Production promotion.

## Database, secrets and migration approval

- Preserve Neon unless a separately approved finding requires a database migration. Staging and Production require distinct Neon project/branch targets and credentials. Staging must never use Production credentials.
- `DATABASE_URL` is the least-privilege pooled runtime connection; `DATABASE_MIGRATION_URL` is separately controlled. Verify effective grants and the live migration ledger directly; repository contents do not prove either.
- Application deployment never runs migrations. Do not configure an automatic Render pre-deploy migration command. Every migration and privilege change requires explicit owner approval for its target environment, exact SQL, target identity, ledger, recovery point and compatible application SHA.
- Fail closed if target identity, migration ledger, effective grants, approved migration set, recovery point, or compatibility window is unknown. Stop pending owner/Lead review.
- Keep session, MFA/encryption, database, Telegram bot/webhook, payment-provider and media/storage credentials isolated by environment. Never copy Production values to Staging or expose secret values in source, logs, reports or chat.
- Preserve same-origin/CSRF checks, secure cookies, founder MFA/step-up, merchant authentication, QA firewall restrictions and tenant boundaries. Set `APP_ORIGIN` to the environment's canonical URL. Use protected Render Production environment controls where available and enable cross-environment private-network isolation.
- No provider traffic, webhook update, credential change or media migration is part of an app deploy. Do not create workers, cron jobs, caches or supporting services until current invocation paths and duplicate side effects are inventoried and shown to require them.

## Rollback and owner boundary

- Record the last healthy Render deploy ID and full SHA before release. Roll back application code to that verified deploy and confirm health/SHA.
- Application rollback must respect schema and persisted order/quote semantics. Never drop migration columns or rewrite business records as a rollback shortcut. Preserve uncertain Telegram/payment outcomes; never automatically resend them.
- Existing migration compatibility contracts remain relevant: before rollback to pre-`0024`, prove no untracked-order incompatibility; after `0025`, an older app can reject new delivery quotes for stores configured `optional` or `hidden`; `0030` intake controls require enforcing routes; `0032` bot claims require isolating older writers and preserving tombstones; and `0033` Other-area orders require roll-forward rather than dropping their columns. Confirm the live ledger and effective grants before applying any rule; source history is not live database evidence.
- Paid plans, workspace upgrades, resource creation, migrations, Production deployments, merges, webhook changes and destructive actions retain explicit owner approval.
- Do not retire Vercel ingress or delete the old Render project until replacement Staging health/SHA, recovered configuration, environment isolation, external/shared dependencies and duplicate side effects are verified and the owner approves the exact resource manifest.

## Render references

- [Git auto-deploy and CI checks](https://render.com/docs/deploys#automatic-deploys)
- [Projects and environment isolation](https://render.com/docs/projects)
- [Health checks](https://render.com/docs/health-checks)
- [Environment variables](https://render.com/docs/configure-environment-variables)
