# QA-01 — Usability and regression acceptance report

## Verdict

**PARTIAL.** Local browser, database and build regression checks passed on the
reviewed base. The Rebuild Staging deployment reports the same full SHA from
`/api/healthz`. Real Telegram, real Android/iOS and interactive Staging
acceptance were not executable in this environment and are recorded as
BLOCKED/NOT RUN; no result is inferred from browser simulation.

- Base SHA: `aac2e2a80e8e0ba7519c988a9385cf4f848a12da` (merge of PR #21).
- Branch: `qa/qa-01-usability-regression`.
- Draft PR base: `main`. The product owner performs any merge.
- CI for the base SHA: GitHub Actions run
  [46907163271](https://github.com/geekammar/nokmel-project/actions/runs/46907163271)
  — `verify`, `postgres`, `catalog` and `managed-bot` all succeeded.
- Staging: `nokmel-rebuild-staging` (team `ammarjab`). The latest production
  deployment is Ready; `/api/healthz` on the QA alias, the production alias and
  the latest production deployment all return
  `{"status":"ok","sha":"aac2e2a80e8e0ba7519c988a9385cf4f848a12da"}`.
- Interactive Staging acceptance: **BLOCKED** — Vercel Authentication protects
  the dashboard and no approved Staging test credentials/fixtures or
  protection-bypass decision exist. The deployment/SHA gate itself passed.

No product code, migration, environment variable, OAuth/invitation rule,
payment rule, fulfillment rule or bot-status contract was changed.

## What was executed

| Check | Command | Result |
|---|---|---|
| Lint + import/architecture guard | `pnpm lint` | PASS — 0 errors, 10 existing warnings; 4 architecture tests passed |
| Types | `pnpm typecheck` | PASS |
| Unit | `pnpm test` | PASS — 18 files, 52 tests |
| Database | `TEST_DATABASE_URL=… pnpm test:db` | PASS — 15 files, 97 tests |
| Production build | `pnpm build` | PASS |
| Public/flag-off browser | `pnpm test:browser --project=chromium` | PASS — 8 tests |
| Seeded merchant browser | `pnpm test:browser:catalog` | PASS — 25 tests |
| Managed-bot browser | `pnpm test:browser:managed-bot` | PASS — 13 tests |
| Native/Rich/Widget focused regression | `pnpm exec vitest run tests/db/channels.test.ts tests/unit/render-rich.test.ts` | PASS — 14 tests |
| Dependency audit | `pnpm audit` | PASS — no known vulnerabilities |
| Staging SHA | `vercel curl …/api/healthz` | PASS — exact base SHA on all three aliases |
| Staging sign-in page | `vercel curl …/ar/login` | PASS — HTTP 200, Arabic sign-in page rendered |
| Public protection | `curl …/api/healthz` | PASS — HTTP 302 to Vercel Authentication |

Local results are listed separately from CI. The base-SHA CI run above is the
only CI claimed as PASS here; the Draft PR head CI is recorded in the final
Agent Handoff report and on the PR checks.

The invitation/setup/offline/Telegram-current-path checks used an ad-hoc local
Playwright script against the synthetic fixtures; they were not added to
`package.json` because the batch asks to use the existing scripts and not to
expand the test surface. The reproducible repository commands are the ones in
the table above. The ad-hoc script, fixture JSON and database were kept outside
the committed tree.

## Scenario results

### 1. Invitation → first entry → setup → first order (local browser, synthetic data)

PASS for the web journey. A dedicated `QA North` store was created through
the existing admin service (there is no admin store-creation UI in this
scope), then a single-use invitation was issued for
`qa-owner-north@example.test`. The invitation link was opened, refreshed once
to prove fragment-token resume, accepted, and the new owner entered the app. The draft store then completed identity, category,
product draft, product save/publish and one shipping zone.

| Step | Clicks from accept | Elapsed from accept |
|---|---:|---:|
| Invitation accepted | 1 | 1.48 s |
| Identity saved | 4 | 2.77 s |
| Category added | 7 | 4.36 s |
| Product published | 11 | 6.91 s |
| Shipping zone saved | 15 | 8.19 s |
| Returned to active home | 16 | — |

The timing is a local seeded run on a warm server and is not a production
latency claim. The first order was then created through the existing
`prepareCheckoutQuote` / `confirmCheckout` use case for `QA North` (synthetic
buyer, COD, one line) and the owner opened it from home in **2 clicks**:
attention card → order card. The order receipt intent is `pending` (one
`order_receipt`). This proves the merchant first-order surface; it is **not**
a Telegram buyer journey and is not claimed as one.

Evidence: `docs/evidence/qa01/north-invite-ar-390.png`,
`north-draft-home-ar-390.png`, `north-storefront-filled-ar-390.png`,
`north-categories-ar-390.png`, `north-product-create-ar-390.png`,
`north-product-published-ar-390.png`, `north-shipping-ar-390.png`,
`north-home-setup-complete-ar-390.png`, `north-active-home-ar-360.png`,
`north-order-cod-ar-360.png`.

### 2. Draft and active dashboard states

PASS in browser:

- Draft store shows the setup path, one primary next step, no zero counters and
  no attention section.
- Active store shows the derived attention card with count `1` and no separate
  payment/fulfillment confusion.
- Refresh keeps the active attention state.
- Arabic/English switch keeps the same store and deep destination.
- Back returns through the authorized order detail to the filtered list and
  then home.
- Re-login in a fresh browser context reaches the same store.
- Payment and fulfillment are visually separate: `COD بانتظار التحصيل` badge
  next to `بانتظار القبول`, with text labels.
- Wallet review and COD fulfillment browser tests passed in the seeded suite.

Evidence: `north-active-home-ar-360.png`,
`north-active-home-ar-390-dark.png`, `north-active-home-ar-768.png`,
`north-active-home-ar-1280.png`, `north-active-home-en-1280.png`,
`north-order-cod-ar-360.png`, `north-order-cod-en-1280.png`,
`north-order-ar-390-dark.png`, `north-order-ar-768.png`,
`north-order-ar-1280.png`.

### 3. Failed save and network loss

PASS for retention and recovery:

- Storefront save with the browser offline showed the error state, kept every
  entered value (including the Arabic name and greeting), did not show a success
  message, and succeeded on retry after the network returned.
- The retry persisted after a reload.
- The existing wallet and storefront failed-save tests also pass in the seeded
  suite.

Evidence: `north-storefront-offline-error-ar-360.png`.

### 4. Two stores, two owners, cross-store access

PASS for authorization; the denial page has a UX finding below.

- `QA North` owner cannot open `QA South` and receives HTTP 404.
- `QA South` owner cannot open `QA North` and receives HTTP 404.
- Seeded two-tenant tests also pass for preview/product isolation and
  cross-store denial.

Evidence: `south-draft-home-ar-360.png`,
`cross-access-north-to-south-404-ar-360.png`,
`cross-access-south-to-north-404-ar-360.png`.

### 5. Current Telegram path, TG-01 closed, expired attempt

PASS in the synthetic managed-bot environment; live Telegram is BLOCKED.

- Current path: the storefront panel opens the manager bot link; the merchant
  notification panel shows “البوت جاهز للتأكيد” (creation state), not a
  connection. `channel_connections` remains `0`; no bot was linked.
- Creation/cancel/back: a new attempt was started for the expired Store B
  fixture, the screen was left and re-opened, and the same attempt link was
  restored. The attempt is store-scoped.
- TG-01 closed: a signed-in owner receives HTTP 404 for
  `.../settings/telegram/direct?purpose=storefront` when the flag is absent, and
  no TG-01 entry appears.
- Expired attempt: the expired fixture offers an explicit new attempt; the
  existing resume test covers reload/new-tab/focus/visibility without creating
  duplicate attempts.
- Real Telegram creation, attribution (`managed_bot_created`), linking and
  connection remain **BLOCKED** pending approved design/contract review and a
  test bot. Browser simulation is not treated as linking acceptance.

Evidence: `telegram-current-path-ar-360.png`,
`telegram-expired-new-attempt-ar-360.png`,
`tg01-closed-owner-404-ar-360.png`,
`north-telegram-disabled-ar-390.png`,
`north-telegram-disabled-ar-1280.png`,
`north-telegram-disabled-en-1280.png`.

### 6. COD, manual transfer, notification, receipt, attempt isolation

PASS for simulated server/browser behavior; live delivery is BLOCKED.

- The seeded COD order was accepted, prepared, shipped, delivered and collected
  in the browser; payment and fulfillment labels stayed separate.
- The seeded wallet transfer was reviewed in both languages; a screenshot or
  reference never marked the order paid before explicit review.
- The database suite covers stale callbacks, wrong buyer/store/role, replay,
  inventory reservation/consumption/release, failed delivery, manual-payment
  expiry, late financial exceptions, notification lease/fencing/retry and
  buyer-receipt ownership.
- `QA North` order `NK-001000` has one `order_receipt` intent in `pending`
  state. No live Telegram receipt was sent because no approved bot exists.
- Notification target/event counts for `QA North` are `0`; with no confirmed
  notification target the design does not accumulate an undeliverable backlog.
- Managed-bot attempts are grouped only under their own stores: Store A has a
  storefront awaiting attempt and a created merchant attempt; Store B has only
  storefront attempts (seeded expired plus test/rehearsal attempts). No
  cross-store link or connection exists.
- Wallet evidence rows are store-scoped (`Store A` and `Store D` only in the
  seeded database).

Live merchant notification, buyer receipt and delivery recovery remain
**BLOCKED** on an approved notification bot and Staging fixtures.

### 7. #9 Native → Rich → Widget

PARTIAL, as intended without a live Telegram client:

- Native path first: the channel database tests place a COD order from Telegram
  with durable receipt, replay and Home recovery.
- Rich: the renderer unit tests escape merchant text and photo URLs; the
  database suite covers `/simple` and `/rich` fallback/restore behavior.
- Widget: the database test validates stock, stale screens and one cart
  quantity write; `widget_query` subscription is gated by the documented flag.
- Real Telegram Native/Rich/Widget evidence is **BLOCKED** (no test bot,
  approval or physical client). No browser fixture is presented as Telegram
  evidence.

### 8. P09 operational regression mapping

| P09 item | QA-01 result |
|---|---|
| Exact main SHA and required CI | PASS — base `aac2e2a…`, run 46907163271 |
| Staging health SHA | PASS — `aac2e2a…` on QA/production aliases |
| Staging interactive acceptance | BLOCKED — Vercel Authentication, no approved fixtures |
| Migration compatibility/rollback rehearsal | NOT RUN — no migration/deploy in QA-01 |
| Two stores / two bots | Two stores PASS; two live bots BLOCKED |
| COD + wallet reference/screenshot | PASS simulated (browser + DB); live Telegram BLOCKED |
| Stale callbacks, security, inventory invariants | PASS simulated (DB suite) |
| Notification failure/recovery, expired lease/no auto-resend | PASS simulated (DB suite); live BLOCKED |
| Physical Android PWA | NOT RUN — no device |
| Deadline/review and late financial exception | PASS simulated (DB suite) |
| Public store pause vs existing order operation | PASS simulated (`checkout.test.ts`) |
| Home visibility | PASS browser |
| Rich/Widget in real Telegram and Native fallback | BLOCKED |
| First merchants/market/currency | Owner decision; not changed |
| Scheduler cadence on approved deployment | NOT RUN — plan/cadence approval absent |
| Live merchant notification and buyer receipt | BLOCKED |
| Release decision | Not made in QA-01; owner decision |

## Viewport, direction and accessibility checks

- No horizontal scroll at 320/360/390/768/1280 on home, orders, order detail,
  products, settings, storefront, Telegram, payments, shipping and preview.
- RTL Arabic and LTR English were exercised on home, order detail, storefront,
  Telegram, preview and invite screens.
- Light and dark screenshots were captured for active home and order detail.
- Primary order action height measured 44px with `min-height: 44px`.
- The code keeps `env(safe-area-inset-bottom)` padding and a 44px action target;
  real keyboard overlap and physical safe-area behavior are NOT RUN.
- Bidi isolation exists for order phone, tracking, revision, e-mail display,
  wallet phone, Telegram username, product/category slugs and storefront links.
  One gap is reported below for the login email input.
- WCAG AA color/state checks remain covered by the existing Deep Sapphire
  tokens and browser suites; no new color was introduced.

## Defects and findings

No blocker and no high-severity defect were found in the executed scope.

| ID | Severity | Finding | Impact | Evidence |
|---|---|---|---|---|
| LOW-01 | Low | Cross-store denial renders the bare Next.js 404 page in English even under `/ar`, outside the merchant shell. Security is correct (HTTP 404, no data). | A rare unauthorized/deep-link error is not localized and looks out of product; support may receive “page not found” reports. | `cross-access-*-404-ar-360.png` |
| LOW-02 | Low | Arabic store switcher shows the base store name (`QA North`) while the header uses the localized `nameAr` (`متجر شمال`). | Inconsistent naming on the first dashboard screen; merchants with bilingual names may hesitate. | `dashboard-store-card-ar-360.png` |
| LOW-03 | Low | Login e-mail input has `type="email"` and `inputMode="email"` but no explicit `dir="ltr"`; other e-mail/phone/username surfaces use LTR isolation. | Mixed-direction e-mail text can bidi-reorder in some browsers; the current synthetic Latin address rendered acceptably. | `src/ui/login-form.tsx:46-59` |
| LOW-04 | Low | Offline save shows the generic “حدث خطأ غير متوقع. أعد المحاولة لاحقًا.” rather than a network-specific message. Inputs are retained and retry works. | The user knows to retry but cannot distinguish offline from a server error. | `north-storefront-offline-error-ar-360.png` |

Decision notes for ChatGPT/product review (no code changed in QA-01):

1. LOW-01: add a localized app-level `not-found` surface, or keep the generic
   404 for unauthorized stores. The latter is secure but less polished.
2. LOW-02: use the localized store name in the switcher, or document the base
   name as the account-level label.
3. LOW-03: add `dir="ltr"` to the login e-mail input in a small follow-up;
   no API or behavior change.
4. LOW-04: map network failures to a specific retry message while keeping the
   current input-retention behavior.

Environment observation, not a product defect: a local `pnpm start` on a
loopback PostgreSQL URL fails DB requests because production mode enforces TLS
(`src/db/create-database.ts`). Seeded acceptance uses `pnpm dev`, matching the
existing browser-test configuration; `pnpm build` passed. Staging and
production use TLS, so this does not change the deployment verdict.

## Evidence index

All screenshots are synthetic local data. They contain no bot token, session
cookie, invitation token or real customer data.

- Onboarding: `qa01/north-invite-ar-390.png`,
  `qa01/north-draft-home-ar-390.png`,
  `qa01/north-storefront-filled-ar-390.png`,
  `qa01/north-categories-ar-390.png`,
  `qa01/north-product-create-ar-390.png`,
  `qa01/north-product-published-ar-390.png`,
  `qa01/north-shipping-ar-390.png`,
  `qa01/north-home-setup-complete-ar-390.png`.
- Active dashboard/order: `qa01/north-active-home-{ar-320,ar-360,ar-390-dark,ar-768,ar-1280,en-768,en-1280}.png`,
  `qa01/north-order-{ar-320,ar-768,ar-1280,en-768,en-1280,ar-390-dark}.png`,
  `qa01/north-order-cod-ar-360.png`, `qa01/north-order-cod-en-1280.png`.
- Isolation/errors: `qa01/south-draft-home-ar-360.png`,
  `qa01/cross-access-north-to-south-404-ar-360.png`,
  `qa01/cross-access-south-to-north-404-ar-360.png`,
  `qa01/dashboard-store-card-ar-360.png`,
  `qa01/north-storefront-offline-error-ar-360.png`.
- Telegram current path/TG-01: `qa01/telegram-current-path-ar-360.png`,
  `qa01/telegram-expired-new-attempt-ar-360.png`,
  `qa01/tg01-closed-owner-404-ar-360.png`,
  `qa01/north-telegram-disabled-ar-390.png`,
  `qa01/north-telegram-disabled-ar-1280.png`,
  `qa01/north-telegram-disabled-en-1280.png`.

## Remaining decisions

- Review the four LOW findings and choose fix/defer per item.
- Approve or reject an isolated Staging acceptance with synthetic credentials,
  a test bot and a protection-bypass decision.
- Approve or reject the optional TG-01 Staging exercise; the flag remains off.
- Provide real Android/iOS and Telegram evidence before claiming physical or
  channel acceptance.
- Owner decides the release/merge; QA-01 does not merge, deploy, migrate or
  change the environment.
