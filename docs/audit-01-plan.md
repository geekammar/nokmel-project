# AUDIT-01 — Brand identity application and live browser audit plan

## Batch identity

- Prompt: AUDIT-01 (brand identity + actual browser audit, mobile simulation,
  real-device/Telegram evidence).
- Base: `origin/main` = `ab27d265c3eedd336ea21aa63b73f2f34f42a898` (merge of
  PR #22).
- Working branch: `qa/audit-01-brand-and-live-audit`.
- Draft PR: [#26](https://github.com/geekammar/nokmel-project/pull/26), base `main`; the product owner owns merge/deploy decisions.
- Batch type: audit evidence plus the brand/accessibility/bidi fixes required
  by the identity brief. Product findings that change payment, fulfillment,
  notification or authorization rules are reported, not silently fixed.
- No Vercel protection setting, environment variable, webhook, database
  migration, production data, invitation rule, OAuth rule, payment rule or
  fulfillment rule is changed.

## Inputs read

- `AGENTS.md`, `README.md`, `package.json`, `playwright.config.ts`,
  `docs/architecture.md`, `docs/delivery-status.md`, the QA-01/QA-02 reports.
- Brand kit zip and extracted tree outside Git:
  `~/nokmel-assets/deep-sapphire-v2/Nokmel_Deep_Brand_Kit_v2.0.zip`.
- `04_TOKENS_AND_CODE/nokmel.tokens.css`,
  `04_TOKENS_AND_CODE/nokmel.palette.json`,
  `01_MASTER_VECTOR/*`, `README_FIRST_AR.md`, `05_BRAND_GUIDE`.
- Kit hashes and semantic mapping: `docs/audit-01-brand-kit.md`.

## Deployment gate

| Candidate | SHA | Meaning |
|---|---|---|
| `origin/main` / local base | `ab27d265c3eedd336ea21aa63b73f2f34f42a898` | reviewed main after PR #22 |
| Staging production alias | `ab27d265c3eedd336ea21aa63b73f2f34f42a898` | `nokmel-rebuild-staging.vercel.app/api/healthz` |
| Protected QA alias | `aac2e2a80e8e0ba7519c988a9385cf4f848a12da` | `nokmel-rebuild-qa-ammarjab.vercel.app` |
| QA/production delta | 36 files, all `docs/` | no application-code difference between QA alias and main |

The QA alias is protected by Vercel SSO and was read with the existing
automation bypass. The production custom domain is public by project design
(`ssoProtection.deploymentType = all_except_custom_domains`); no protection
setting was changed. The staging main deployment's `POST /api/auth/login`
returned 500, so interactive Staging acceptance is **BLOCKED**; local synthetic
fixtures were used for the executed journey.

## Scope

- Brand identity: semantic tokens, Completion Mark per surface, fonts,
  wordmark, light/dark, contrast, status text/icon.
- Admin: draft store → invitation → merchant acceptance → member follow-up.
- Merchant: invitation, first entry, store selection, identity, cover upload,
  category, product draft/image/save/publish, preview, shipping, wallet,
  Telegram attempt/return/expiry.
- Orders: home attention, filtered/all lists, COD and wallet order states,
  payment review, shipping/tracking, collected/delivered.
- Responsive: 320/360/390/768/1280; Arabic/English; light/dark.
- Mobile: Playwright Chromium Pixel 5, WebKit iPhone 13 (engine available),
  actual viewport/DPR recorded.
- Accessibility: focus, keyboard, touch targets, input font size, safe-area
  CSS, contrast, RTL/LTR and bidi isolation.
- Security/behaviour: native login submit, auth API, offline save, browser back,
  cross-store denial.
- Real device: Telegram open/return, OS notifications, physical phone keyboard,
  safe area — independent checks, NOT RUN if no device.

## Synthetic fixtures (local only)

- Disposable `nokmel_audit01` database cloned from `nokmel_e2e`.
- Platform admin `admin@example.test`; merchants `merchant-a@example.test` …
  `merchant-e@example.test`; the existing local fixture password is supplied
  by the test environment and is not committed.
- Admin-created store `AUDIT North <stamp>`, owner
  `audit01-owner-<stamp>@example.test`, unique invitation token.
- Store A is the populated store with two seeded orders (`NK-001000` COD,
  `NK-001001` wallet).
- All screenshots, names, phones, addresses, order numbers and proof images are
  synthetic. No real customer data, bot token, session cookie or invitation
  token is committed.

## Test matrix and status rules

- **PASS** — executed and met the contract in this environment.
- **PARTIAL** — executed for the available part; the omitted part is named.
- **BLOCKED** — prerequisite missing (staging account, Telegram account,
  physical device, notification bot); no result inferred.
- **NOT RUN** — not executed; reason recorded.

Required checks: staging SHA and protection; brand tokens/fonts/mark; contrast;
admin/invite/accept; merchant setup and publish; order states; payment review;
shipping/tracking; home states; cross-store; Telegram app-side attempt/resume/
expiry; 320/360/390/768/1280; ar/en; light/dark; Chromium Pixel; WebKit iPhone;
focus/keyboard; bidi; offline save; browser back; real device/Telegram/
notifications.

## Exit criteria

- Staging SHA/protection and local head recorded.
- Brand kit file check and applied mapping recorded.
- Every executed scenario has a status, evidence and, where failed, a
  role/path/severity/acceptance criterion.
- Simulated mobile and physical-device results are kept separate.
- Real Telegram, notification and physical device gaps are explicitly BLOCKED/
  NOT RUN, never inferred from browser simulation.
- Lint, types, unit, build and the focused browser checks are recorded.
- Draft PR for owner review; no merge/deploy/production change.
