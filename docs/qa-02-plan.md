# QA-02 — Staging, Telegram and device acceptance plan

## Batch identity

- Batch: QA-02, the post-#22 acceptance round. The batch text supplied in the
  session is the acceptance instruction; no separate attachment file was present
  in the repository or in `/tmp/opencode`. The referenced
  `docs/qa-01-acceptance.md`, the current UX document
  (`NOKMEL_STOREFRONT_AND_MERCHANT_UX_DESIGN_v1.1.md`, kept outside the app
  tree) and the Deep Sapphire v2.0 kit were read.
- Exact base SHA: `ab27d265c3eedd336ea21aa63b73f2f34f42a898` — merge of PR #22
  (`qa/qa-01-usability-regression`) on `origin/main`.
- Working branch: `qa/qa-02-live-acceptance`.
- Draft PR base: `main`. The product owner performs the merge.
- Batch type: acceptance evidence. No product code, schema, migration,
  environment variable, invitation rule, OAuth rule, payment rule, fulfillment
  rule or webhook setting is changed. A product defect is only fixed in a
  separate Draft PR when it blocks the acceptance path.

## Inputs read

- `AGENTS.md`, `README.md`, `.github/workflows/ci.yml`, `package.json`,
  `playwright.config.ts`.
- `docs/qa-01-acceptance.md`, `docs/qa-01-plan.md`,
  `docs/merchant-ux-redesign-prompts.md`, `docs/architecture.md`,
  `docs/delivery-status.md`, `docs/staging-managed-bots.md`,
  `docs/opencode-prompts.md`.
- Current UX design system v1.1 and the Deep Sapphire v2.0 kit, extracted
  outside the app at `/tmp/opencode/package/Nokmel_Deep_Sapphire_Brand_Kit_v2.0`.
  The kit is not committed.
- The synthetic QA-01 fixtures and test scripts were treated as prior evidence,
  not as production data.

## Deployment candidate and SHA gate

| Alias | Full SHA | Meaning |
|---|---|---|
| `origin/main` / base | `ab27d265c3eedd336ea21aa63b73f2f34f42a898` | reviewed main after PR #22 |
| Protected QA alias | `aac2e2a80e8e0ba7519c988a9385cf4f848a12da` | deployment used for interactive acceptance |
| Production alias | `ab27d265c3eedd336ea21aa63b73f2f34f42a898` | latest main deployment |

`git diff aac2e2a..ab27d26` contains 36 files, all under `docs/` (QA-01
acceptance evidence). There is no application-code difference. The protected QA
alias was therefore used without a redeploy, as required by the batch rule for
a documentation-only delta. The fully authenticated `/api/healthz` reads are in
`docs/evidence/qa02/staging-sha-check.txt`.

The QA alias is protected by Vercel Authentication. Read-only access was made
through the project’s existing automation bypass; no protection setting, bypass
secret, domain, webhook or environment variable was created or changed. The
public `/api/healthz` still returns 302 to Vercel Authentication.

## Entry points exercised

| Entry point | What was exercised |
|---|---|
| `/[locale]/login` | Owner sign-in on Staging, locale switch and bidi e-mail field |
| `/[locale]/invite#<token>` | Synthetic invite, reload/resume, accept, first entry |
| `/[locale]/app` | Store list and owner role |
| `/[locale]/app/stores/[storeId]` | Active home before/after attention and after completion |
| `.../orders` | Empty, attention and completed order lists |
| `.../orders/[orderId]` | Separate payment/fulfillment state, COD fulfillment, wallet proof and next action |
| `.../products`, `.../products/[productId]` | Product draft, publish, list, revision |
| `.../products/categories` | First category |
| `.../settings` / `.../settings/storefront` | Settings index and identity save |
| `.../settings/payments` | Wallet activation and save |
| `.../settings/shipping` | Zone save |
| `.../settings/telegram` | Current managed-bot path, manager link, expiry and new attempt |
| `.../settings/telegram/direct` | TG-01 remains closed (404) |
| `.../preview` | Buyer projection with the published synthetic product |
| `/api/healthz` | Full deployed SHA |

## Reused components and contracts

- Next App Router route segments and the existing merchant layout, page header,
  store navigation, cards, state messages and forms. No new shell counters or
  section tables were introduced.
- Existing domain services: `createDraftStore`, `issueInvitation`,
  `acceptInvitation`, `createCategory`, `createProduct`, `publishProduct`,
  `createShippingZone`, `updateStoreSettings`, `updateManualWalletSettings`,
  `prepareCheckoutQuote`, `confirmCheckout`, `recordPaymentSenderPhone`,
  `submitManualPaymentEvidence`, order commands and payment review.
- Existing authorization: `requireUserPage`, `requireAdminPage`,
  `requirePlatformAdmin`, `requireMerchantWorkspaceAccess`, owner/member roles,
  cross-store 404 and CSRF. Hiding a button is not treated as a security
  boundary.
- Existing Deep Sapphire semantic tokens, Completion Mark and wordmark assets,
  IBM Plex Sans Arabic / Geist, 16px cards, 10px controls and 44px actions.
- Telegram remains channel-owned: no web palette substitution for Telegram
  buttons and no change to the Native/Rich/Widget contracts.

## Data shown per screen

| Screen | Real read used |
|---|---|
| Store list | membership, base store name, store status, role |
| Active home | derived attention order/transfer counts; no synthetic counters |
| Orders list | store-scoped orders, payment and fulfillment states, next action |
| Order detail | lines, totals, contact, payment proof, audit events, allowed actions |
| Products | store-scoped products, price, stock, publication state, revision |
| Categories | store-scoped categories and enabled state |
| Settings | current storefront, Telegram, wallet and shipping reads |
| Preview | published-product projection used by the buyer view |
| Telegram | provider-bound managed attempt, connection and notification status; no token read |
| Health | deployment SHA from `/api/healthz` |

## Synthetic Staging fixtures

- `QA02 North <stamp>` and `QA02 South <stamp>` draft stores were created with
  the existing admin service and a synthetic platform-admin principal.
- Owners `qa02-owner-north-<stamp>@example.test` and
  `qa02-owner-south-<stamp>@example.test` accepted single-use invitations.
- The north store received bilingual identity, one category, one published
  product (`North Tea`, 125.00 EGP, stock 8) and one Cairo zone (35.00 EGP).
- The north store was moved from draft to active by a fixture-only operator
  update after setup, because activation is an owner/reviewer decision with no
  UI in this scope. This is not an app-code change.
- Two synthetic orders were seeded through the existing checkout and payment
  services: COD `NK-001000` and wallet `NK-001001` with a screenshot proof.
  The runtime role could not create the order-number counter update (see
  BLOCKER-01), so the fixture writes used the database migrator. The merchant
  UI actions themselves ran through the normal authenticated runtime path.
- All buyer/merchant names, phones, addresses, order numbers and proof images
  are synthetic. No bot token, session cookie, invitation token, password or
  real customer data is in the repository, screenshots or report.

## Exit criteria

- Full deployed SHA recorded and compared with main.
- Merchant invite/setup/order journey and cross-store isolation exercised on
  Staging at 320/360/390/768/1280, RTL/LTR and light/dark where the environment
  supports it.
- Each real-device, real-Telegram and live-notification item is marked PASS,
  PARTIAL, BLOCKED or NOT RUN with the reason.
- Blocking environment/product findings have evidence and a clear decision
  request; no silent code or production change.
- Head CI is recorded for the same head, local and CI results are separate.
- A verified report is uploaded to the Nokmel Agent Handoff folder.
