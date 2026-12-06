# QA-01 — Usability and regression acceptance plan

## Batch identity

- Prompt: QA-01 usability and regression acceptance (ChatGPT batch instruction),
  starting from the reviewed main after PR #21.
- Exact base SHA: `aac2e2a80e8e0ba7519c988a9385cf4f848a12da` — merge of
  PR #21 (`feat/tg01-direct-bot-creation`) on `origin/main`.
- Branch: `qa/qa-01-usability-regression`.
- Draft PR base: `main` at the base SHA above. The product owner performs any
  merge.
- Test candidate: the same full SHA. The Rebuild Staging project
  `nokmel-rebuild-staging` (team `ammarjab`) reports
  `aac2e2a80e8e0ba7519c988a9385cf4f848a12da` from `/api/healthz` on the
  protected QA alias, the production alias and the latest production deployment.
- No merge, deploy, migration, environment change, OAuth/invitation-rule
  change, payment-rule change, fulfillment change or bot-status change is part
  of this batch. No product code was changed.
- TG-01 remains closed by default (`TELEGRAM_DIRECT_CREATION_ENABLED=false`).
  The optional TG-01 Staging exercise requires a separate approval, a test
  account and a test bot; it was not run.
- Real Telegram, Android and iOS acceptance were not available in this
  environment and are reported as NOT RUN/BLOCKED, not inferred from browser
  simulation.

## Inputs read

- `AGENTS.md`, `README.md`, `docs/architecture.md`.
- `docs/merchant-ux-redesign-prompts.md` and the current UX design system
  `NOKMEL_STOREFRONT_AND_MERCHANT_UX_DESIGN_v1.1.md` (kept outside the
  application tree with the batch material).
- `docs/opencode-prompts.md` (P09 operational regression list),
  `docs/tg01-plan.md`, `docs/ux01-resume-plan.md`,
  `docs/ux02-plan.md`, `docs/ux03-plan.md`, `docs/ux04-plan.md`.
- Deep Sapphire v2.0 brand kit, extracted outside the app at
  `/tmp/opencode/package/Nokmel_Deep_Sapphire_Brand_Kit_v2.0`; only
  `04_DESIGN_TOKENS/nokmel.css`, `palette.json`, `01_MASTER_VECTOR/` and the
  README/checklists were used as reference. The kit is not committed.
- Existing package scripts in `package.json`; no new script was invented.

## Entry points exercised

| Entry point | What is exercised |
|---|---|
| `/[locale]/login` | Invitation-only sign-in, locale switch, LTR e-mail field behavior |
| `/[locale]/invite#<token>` | Fragment invitation, lookup, refresh/resume, accept, first entry |
| `/[locale]/app` | Store switcher, store status and role |
| `/[locale]/app/stores/[storeId]` | Draft setup path and active “needs attention” home |
| `/[locale]/app/stores/[storeId]/orders` | Attention/transfer filters, order cards, refresh |
| `/[locale]/app/stores/[storeId]/orders/[orderId]` | COD and wallet state, separate payment/fulfillment badges, next action, back |
| `/[locale]/app/stores/[storeId]/products` | Product list, draft create, publish, failed input retention |
| `/[locale]/app/stores/[storeId]/products/categories` | Category create, no-category recovery |
| `/[locale]/app/stores/[storeId]/settings` | Settings index |
| `.../settings/storefront` | Identity save, failed save, offline save, language switch |
| `.../settings/telegram` | Current bot path, awaiting/created/expired attempts, resume after back |
| `.../settings/telegram/direct` | TG-01 closed for a signed-in owner when the flag is off |
| `.../settings/payments` | Wallet summary/activation and COD separation |
| `.../settings/shipping` | Zone create and list refresh |
| `.../preview` | Buyer projection and store isolation |
| `/api/healthz` | Local and Staging deployment SHA |

## Reused components and contracts (unchanged)

- Server Components: store layout, home view model/sections, order list/detail,
  product/category/settings/preview pages, authenticated page session and
  CSRF token helpers.
- Client Components: login/invite, store settings, product create/edit,
  category and shipping forms, wallet/payment review, managed-bot panel and
  direct-creation spike.
- Existing checks: `requireUserPage`, `requireMerchantWorkspaceAccess`,
  owner/member roles, cross-store `notFound()`, CSRF and server-side validation.
  Hiding a button is not treated as a security boundary.
- Existing brand shell: Completion Mark, Arabic/English wordmark, Deep Sapphire
  semantic tokens, 16px cards, 10px controls, 44px action height.
- Existing Telegram rendering contract: Native path first, then Rich and
  quantity Widget behind their documented flags. Telegram button colors remain
  channel-owned and are not replaced by the web palette.

## Data shown per screen

| Screen | Real read used |
|---|---|
| Store switcher | membership, store base name, status, role |
| Draft home | settings presence, category/product counts, bot state, preview state |
| Active home | derived attention counts, transfer-review count, next actions |
| Orders | store-scoped order page, payment and fulfillment state, next action |
| Order detail | order header, lines, totals, customer contact, payment snapshot, audit events, allowed actions |
| Products/categories | store-scoped product list, category list, revisions |
| Settings/storefront | store presentation settings and revision |
| Settings/telegram | provider-bound attempt/connection status; no token read |
| Settings/payments | manual-wallet configuration and revision |
| Settings/shipping | enabled/disabled store zones and fees |
| Preview | same published-product projection as the buyer view |
| Invite | token fragment, store/email/expiry lookup, account-exists decision |

No section tables or counters were added to the shared shell.

## Fixtures and environment (synthetic)

- Local PostgreSQL 18 disposable databases: `nokmel_e2e` (catalog, orders,
  wallet, five seeded stores) and `nokmel_ux01` (managed-bot resume states).
- Two dedicated QA stores were created for this batch: `QA North` (draft, then
  active after setup) and `QA South` (draft). Owners:
  `qa-owner-north@example.test` and `qa-owner-south@example.test`. The
  invitation flow created both accounts with the synthetic test password; no
  real account or secret is stored in the repo or screenshots.
- A synthetic COD order was created through the existing checkout use case for
  `QA North` after the product and zone were published. It is not a Telegram
  order and is labelled as such in the acceptance report.
- Local acceptance used `pnpm dev` on disposable databases, matching the
  project's seeded browser-test configuration. A local `pnpm start` against a
  loopback database is not a supported path because production mode enforces
  TLS even on loopback; this is an environment limitation, not a product
  failure. The production build itself (`pnpm build`) passed.
- Staging is the protected Vercel project `nokmel-rebuild-staging`. The fixed
  QA alias is protected by Vercel Authentication. `/api/healthz` was read
  through `vercel curl`; interactive Staging acceptance would need approved
  test credentials/fixtures and a protection-bypass decision, so it remains
  BLOCKED rather than being simulated.

## Test matrix and status rules

- **PASS** — executed and met the checked contract in this environment.
- **PARTIAL** — executed for the part that is available, with an explicitly
  named part not executable (for example local renderer simulation versus live
  Telegram).
- **BLOCKED** — a prerequisite (approval, bot, credentials, device, protection
  bypass) is missing; no result is inferred.
- **NOT RUN** — the check was not executed; the reason is recorded.

Required checks: invitation and first entry; draft/active home; refresh;
language switch; failed save; network loss; re-login; back; expired Telegram
attempt; two stores/two owners; cross-store denial; COD and manual transfer;
notification and receipt state; attempt data isolation; TG-01 closed; current
bot path; #9 Native → Rich → Widget; P09 operational regressions; RTL/LTR at
320/360/390/768/1280; light/dark; touch targets; focus; bidi isolation;
Staging deployment SHA.

## Exit criteria

The batch closes only when the local checks, the Staging SHA gate and the
Draft PR checks are recorded, the real-device/Telegram gaps are explicitly
BLOCKED/NOT RUN, and ChatGPT has reviewed the diff and findings. Product
defects are reported here, not fixed opportunistically in this QA batch.
