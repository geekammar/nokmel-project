# NOKMEL_RELEASE_POLICY_v3.0 — Render

**Status: proposed for Lead review; Render cutover is not verified.** Read-only inventory on 2026-12-18 found existing Render services and endpoints, but they are linked to `geekammar/nokmel`; this application and PR #135 are in `geekammar/nokmel-project`. Do not treat those services as hosting this code until the repository, runtime configuration, and data targets are verified. No provider configuration, migration, webhook change, merge, or release is authorized by this document alone.

## Environments and deployment endpoints

Nokmel has exactly two persistent application environments in one Render project:

| Environment | Proposed service | Canonical URL | Release mode |
|---|---|---|---|
| Staging | Existing candidate `nokmel-cod-staging` (`srv-dc2ao2e8bjmc73f5cjig`) | `https://nokmel-cod-staging.onrender.com` — existing endpoint; acceptance pending | Automatic after CI succeeds on `main` |
| Production | Existing candidate `Nokmel` (`srv-dbup2f0ae00c73f71g20`) | `https://rabet-28dn.onrender.com` — existing endpoint; acceptance pending | Manual, explicit owner-approved SHA |

The verified Render project is named `My project` (`prj-dbup2eom7kps73d39i50`), with environments `Production` and `Staging PR48`; these differ from the proposed names. The two services above are reuse candidates, not approved targets: both link `https://github.com/geekammar/nokmel`, not this repository, and their live Neon targets and runtime behavior have not been verified. Their existing `onrender.com` URLs are the canonical URL candidates; do not create duplicate persistent Staging or Production services before reviewing whether these can be safely repointed. The Render services currently use `./Dockerfile`; this repository has no root `Dockerfile`, so a repo change also needs an approved switch to its supported Node/Next build and start commands. One public app URL per environment remains the target. Telegram ingress URLs are a distinct existing integration surface and require a separately reviewed cutover.

The `Staging PR48` environment also contains four suspended branch services: `nokmel-buyer-lang-qa-pr59` (`srv-dc3jiiff3r2c738okfsg`), `nokmel-cod-qa-pr57` (`srv-dc2vp7s9v7es73ev8p60`), `nokmel-cod-qa-pr58` (`srv-dc3e469ksfps739ru1ng`), and `rabet-pr48-staging` (`srv-dc0ussom7kps73dgkpog`). Preserve them until ownership, dependencies, stored configuration, and deletion costs are checked and an exact deletion manifest is approved. No PR-preview or branch service is proposed for the target state.

## CI and Staging

- Required PR CI jobs: `verify`, `postgres`, `catalog`, `managed-bot`, and `conversations`. Current GitHub reads show no branch protection or ruleset on `main`; an owner must approve and configure required checks before relying on automatic Staging releases.
- Configure the Render Git-backed Staging service on `main` with **After CI Checks Pass**, with service previews disabled. This is the sole Staging deploy trigger; GitHub Actions must not also call a deploy hook or Render deploy API.
- Render's `checksPass` waits for all detected checks on the commit; `success`, `neutral`, and `skipped` count as passed, while any failed check blocks the deploy. It also does not deploy if no checks are detected. PR #135's five GitHub Actions jobs passed on run `50349443851`, but the separate Vercel check was observed failing with `Account is blocked`; confirm the check is passing or no longer reported on the exact `main` commit before expecting Render to deploy. Required branch protection is a separate merge gate and needs owner approval.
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

## Existing Render inventory (read-only, 2026-12-18)

- Workspace `My Workspace` (`tea-db9st3gm7kps73ek9op0`); project and environment IDs/names are listed above. The project currently has no Render Postgres, Key Value, environment groups, or Blueprint associations. Workspace billing, current charges, credits, custom domains, and external dependency ownership were not available from the CLI/API inventory and remain unverified.
- Production candidate `Nokmel`: `0.5c-512mb` plan, auto-deploy off, Dockerfile `./Dockerfile`, `/api/healthz`, latest live deploy SHA `28c1c1572e53771259924bd2c4e51812de59ad11` (manual, 2026-11-22). Its environment is unprotected, permits `0.0.0.0/0`, and has cross-environment network isolation off.
- Staging candidate `nokmel-cod-staging`: Free plan, `checksPass`, Dockerfile `./Dockerfile`, `/api/healthz`, latest live deploy SHA `235e6e18cdc66ba30f1b46833ed4d0336daa3e28` (2026-11-29). Its environment is unprotected, permits `0.0.0.0/0`, and has cross-environment network isolation off. Free service cold-start and usage limits remain relevant.
- Both active services use `https://github.com/geekammar/nokmel`, not this PR's repository `https://github.com/geekammar/nokmel-project`. The four suspended services are listed above. No Render workflows, disks, custom domains, Postgres, Key Value, or environment groups were returned by read-only inventory. Environment-variable key names were inspected without reading or recording values; they differ between services and do not establish correct secret or database isolation.
- The application repository contains the notification scheduler endpoint and runner, but its root `vercel.json` has no cron schedule. The separate `telegram-ingress/vercel.json` disables Git deployments. The actual scheduler invocation, Telegram destinations, external databases, storage, and provider dependencies remain unverified; do not create a Render worker or cron service based on source files alone.
- Current public list prices show the existing `0.5c-512mb` Production plan at $7/month and the Free Staging plan at $0/month before usage overages. Reusing these candidates would add no new service line item, with an indicative baseline of $7/month; this is not an account invoice or proof that the services can host this repository. An always-on paid Staging service at the same smallest listed plan would add about $7/month. Account plan, credits, accrued charges, bandwidth/build usage, and actual bill remain unverified. The prior $75/month proposal is not justified by this inventory.
