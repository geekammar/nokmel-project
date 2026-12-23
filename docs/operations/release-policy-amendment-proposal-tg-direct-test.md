# PROPOSED release-policy amendment — temporary reduced-defense Staging Telegram direct-test exception

> **Status: PROPOSED — NOT approved policy.**
> This document is a proposal prepared for Lead review as part of TG-INFRA-03 operational completion. It changes nothing about the current release process until the owner explicitly approves it. Nokmel Release Policy v2.3 (see [Release and migrations](release-policy.md)) remains the governing policy.

## 1. Proposed exception

For a bounded, temporary pilot only, allow Telegram manager and child webhook updates to reach the isolated protected Render Stage service **directly**, without the dedicated relay's first-hop Telegram source-IP trust boundary, subject to all conditions below.

This is a *reduced-defense* exception: the relay's source-IP check is an operational trust boundary that is replaced, during the window, by application-level admission only (exact route/host/HTTPS, purpose-bound manager secrets, DB-bound child secrets, store/owner pins, enrollment checks, body size and admission limits). The exception does not weaken Production, legacy Vercel routes, the browser app-auth gate, synthetic-mode isolation, or the general notification scheduler.

## 2. Proposed conditions (all mandatory)

1. Staging only: `NOKMEL_DEPLOYMENT_ENV=staging`, `NOKMEL_STAGING_ACCESS_ENABLED=true`, browser access pinned to `app-auth`, exact canonical Render origin.
2. Explicit opt-in with a hard expiry: `NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_APPROVED=true` plus canonical UTC ISO `NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_APPROVED_AT` (at or before process start) and `NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_EXPIRES_AT`; expiry must be after approval and no more than four hours after it. Do not schedule future approvals. After expiry the runtime denies all Telegram ingress until the variables are removed.
3. Single pinned store/owner pair (mandatory UUIDs) and the two distinct private Telegram actors remain mandatory.
4. Dedicated manager identities with distinct, high-entropy, purpose-bound webhook secrets; child webhooks authenticate with their existing DB-bound secrets.
5. Managed scope, enrollment and synthetic-mode blockers remain enforced unchanged.
6. The five Foundation CI jobs are green on the exact deployed SHA; unit and DB regression suites for this exception pass.
7. Rollback removes the direct variables first (see [the runbook](staging-telegram-direct-test-runbook.md)).

## 3. Residual risks accepted only inside the window

- No network-level first-hop source restriction on webhook calls to the Stage app (admission and secret checks remain application-level).
- Process-local in-flight admission (max 4 per instance), not a distributed limiter.
- A defined-but-not-`true` approval flag arms the exception semantics and disables relay and managed flows until corrected (fails closed; the preflight flags it).
- The exception must be re-approved per window; there is no persistent direct mode.

## 4. Review and expiry

- The Lead reviews this proposal and the TG-INFRA-03 security findings before any activation.
- Any production-side or multi-store use is out of scope and remains prohibited.
- The proposal lapses when the temporary pilot concludes; the relay boundary returns as the only supported Staging ingress.

## 5. What is NOT changed

Production policy, the release workflow, migration rules, Founder enrollment requirements, provider-bot claim integrity, duplicate/idempotency guarantees, and the ban on live acceptance claims in code PRs.
