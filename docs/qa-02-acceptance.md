# QA-02 — Staging, Telegram and device acceptance report

## Verdict

**PARTIAL — acceptance gates remain BLOCKED.** The protected Staging deployment
was exercised with the existing automation bypass and synthetic merchant data.
The merchant invitation, setup, catalog, COD/wallet order surfaces, Telegram
attempt/expiry path, cross-store denial and responsive/dark/light layouts passed
in the browser. The buyer checkout write on Staging is blocked by a runtime
database privilege; live Telegram, merchant notification, buyer receipt and
physical Android/iOS acceptance were not executable in this environment.

- Base SHA: `ab27d265c3eedd336ea21aa63b73f2f34f42a898` (merge of PR #22).
- Working branch: `qa/qa-02-live-acceptance`.
- Draft PR: against `main`; the product owner performs the merge.
- Protected QA deployment: `aac2e2a80e8e0ba7519c988a9385cf4f848a12da`.
- Vercel production-target alias inside the Staging project: `ab27d265c3eedd336ea21aa63b73f2f34f42a898`.
- `git diff aac2e2a..ab27d26` is 36 files, all under `docs/`. Application code
  is identical, so the QA alias was not redeployed merely to match the
  documentation head.
- The public `/api/healthz` still returns 302 to Vercel Authentication. The
  authenticated read returned the full SHA above and is recorded in
  `docs/evidence/qa02/staging-sha-check.txt`.

No product code, migration, environment variable, OAuth/invitation rule,
payment rule, fulfillment rule, webhook setting or production data was changed.
The only writes were synthetic Staging fixtures described below.

## What was executed

Local and CI evidence are kept separate from the Staging run.

| Check | Command | Result |
|---|---|---|
| Lint + architecture guard | `pnpm lint` | PASS — 0 errors, 10 existing warnings; architecture tests passed |
| Types | `pnpm typecheck` | PASS |
| Unit | `pnpm test` | PASS — 18 files, 52 tests |
| Database | `TEST_DATABASE_URL=… pnpm test:db` | PASS — 15 files, 97 tests |
| Production build | `pnpm build` | PASS |
| Public/flag-off browser | `pnpm test:browser --project=chromium` | PASS — 8 tests |
| Seeded catalog browser project | `pnpm exec playwright test --project=catalog` after prewarming the dev server | PASS — 25 tests |
| Managed-bot browser project | `pnpm exec playwright test --project=managed-bot` after prewarming | PASS — 13 tests |
| Native/Rich/Widget focused | `pnpm exec vitest run tests/db/channels.test.ts tests/unit/render-rich.test.ts` | PASS — 14 tests |
| Dependency audit | `pnpm audit` | PASS — no known vulnerabilities |
| Staging SHA | authenticated `/api/healthz` | PASS — `aac2e2a…` on the QA alias; code-equal to main |
| Staging sign-in/invite | Playwright against the protected QA alias | PASS — browser, synthetic account |
| Staging merchant journey | Playwright + existing domain services | PASS/PARTIAL — see scenarios |
| TG-01 closed | owner request to `.../settings/telegram/direct` | PASS — HTTP 404, no entry |
| Real Telegram / Android / iOS | physical devices and test Telegram accounts | NOT RUN/BLOCKED — not available |

The catalog and managed-bot package scripts were run against a disposable local
database. The first cold `pnpm test:browser:catalog` attempt hit the known
dev-server hydration race (the test fills the login form before hydration and
the server receives empty credentials); after prewarming the same dev server,
the same 25 tests passed. A temporary untracked Playwright config with
`webServer: []` was used only to attach to the prewarmed server; no repository
test or product file was changed. CI runs the package scripts independently and
is the authoritative repeatability check for the head.

## Scenario results

### 1. Deployment SHA and protection — PASS

- QA alias: `aac2e2a80e8e0ba7519c988a9385cf4f848a12da` from `/api/healthz`.
- Vercel production-target alias inside the Staging project: `ab27d265c3eedd336ea21aa63b73f2f34f42a898`.
- `aac2e2a..ab27d26` changes only `docs/qa-01-*` and `docs/evidence/qa01/*`.
- No app-code delta; no redeploy was justified by the documentation-only PR #22.
- Public health remains protected (302). Authenticated access used the existing
  project automation bypass without changing protection settings.

### 2. Invitation → first entry → setup — PASS (synthetic owner, Staging browser)

- The synthetic owner opened a fragment invitation, reloaded it once to prove
  resume, accepted it and reached `/ar/app`.
- The draft store completed identity, first category, first product draft,
  publish and one shipping zone at 390 CSS px.
- Clicks from invite acceptance to publish: 11; to zone save: 15. These are
  local Staging timings, not a production latency claim.
- Evidence: `north-invite-ar-390.png`, `north-draft-home-ar-390.png`,
  `north-storefront-filled-ar-390.png`, `north-categories-ar-390.png`,
  `north-product-create-ar-390.png`, `north-product-published-ar-390.png`,
  `north-shipping-ar-390.png`, `north-home-setup-complete-ar-390.png`.

### 3. Active home and order state — PASS for attention, FAIL for completed-empty copy

- Before actions, the active home showed 2 attention orders and 1 transfer
  review, derived from the two synthetic orders.
- COD and wallet orders showed separate payment and fulfillment labels.
- After both orders completed, the home still rendered the onboarding empty
  card (“ابدأ باستقبال الطلبات / أضف منتجًا منشورًا…”) because the empty flag is
  based only on attention counts. This is MED-02.
- Evidence: `north-active-home-attention-ar-390.png`,
  `north-active-home-empty-ar-390.png`, `north-active-home-after-orders-ar-390.png`,
  `north-orders-completed-ar-390.png`.

### 4. COD order and merchant fulfillment — PARTIAL

- A synthetic COD order `NK-001000` was accepted, prepared, shipped, delivered
  and collected through the authenticated merchant UI. Final state:
  `cod_collected` / `collected`, revision 5.
- The buyer checkout that would create this order on Staging **failed** at the
  order-number counter update because `nokmel_runtime` lacks UPDATE on
  `public.order_number_counters` (BLOCKER-01). The order used for the merchant
  UI evidence was therefore seeded with the database migrator; the merchant
  actions used the normal runtime path.
- The optional carrier/tracking inputs shown on the ship form were not
  persisted (MED-01); the order event records `carrier: null` and
  `trackingNumber: null`.
- Evidence: `north-order-cod-before-ar-390.png`,
  `north-order-cod-collected-ar-390.png`, `order-states.json`.

### 5. Manual Vodafone Cash — PARTIAL (browser/Staging data path)

- The wallet was activated through the merchant form, with synthetic recipient
  and instructions.
- A synthetic wallet order `NK-001001` received a screenshot proof through the
  existing payment service; the merchant saw “إثبات التحويل قيد المراجعة”,
  opened the private evidence route (HTTP 200, `image/png`), entered a reason
  and verified the transfer.
- The order then moved through accept, prepare, ship and deliver. Final state:
  `wallet_verified` / `delivered`, revision 6.
- The wallet/COD conflation is visible: the delivered wallet order still offers
  “متابعة COD”, the list reason says “اكتمل الطلب وتحصيل COD”, and
  `return_stock` would write `cod_cancelled` for a wallet order (HIGH-01).
- Evidence: `north-payments-before-ar-390.png`,
  `north-payments-form-ar-390.png`, `north-payments-saved-ar-390.png`,
  `north-order-wallet-evidence-ar-390.png`,
  `north-order-wallet-verified-ar-390.png`,
  `north-order-wallet-delivered-ar-390.png`, `order-states.json`.

### 6. Merchant notification and buyer receipt — BLOCKED

- Both orders produced `order_receipt` intents in `pending`; the wallet order
  also produced a pending `wallet_instructions` intent.
- The synthetic store has no `notification_targets` row, so no live Telegram
  delivery could be attempted. `sent = 0`, `notification_events = 0`.
- No notification bot is linked and no scheduler is approved on the QA
  environment. A real merchant alert, real buyer receipt, failure/retry and
  recovery cannot be claimed.
- Evidence: `order-states.json`, `north-telegram-after-orders-ar-390.png`.

### 7. Current managed-bot path and TG-01 — PASS app-side; live Telegram BLOCKED

- Starting a storefront attempt created a store-scoped attempt and a manager
  deep link on `t.me` with an opaque start parameter. No provider call is made
  by the start action.
- Forcing the synthetic attempt past its expiry and reloading showed the
  explicit “انتهت صلاحية المحاولة ولم يُربط البوت” state and “ابدأ محاولة
  جديدة”. No connection row was created; `channel_connections` stayed empty.
- TG-01 stayed closed: the signed-in owner received HTTP 404 for
  `.../settings/telegram/direct?purpose=storefront` and the direct entry was not
  shown.
- Real creation, `managed_bot_created` attribution, private-chat confirmation
  and linking require a real Telegram account and physical client; they remain
  BLOCKED. Creating an attempt is not evidence of a connection.
- Evidence: `north-telegram-current-path-ar-390.png`,
  `north-telegram-attempt-waiting-ar-390.png`,
  `north-telegram-attempt-expired-ar-390.png`,
  `tg01-closed-north-ar-390.png`.

### 8. Cross-store and session security — PASS

- The north owner received HTTP 404 for the south store page; the south owner
  received HTTP 404 for the north store page.
- A session-less store URL ended at `/ar/login` with the authorized return path.
- A command POST without the CSRF header returned 403.
- Cross-store page evidence: `cross-north-to-south-ar-390.png`,
  `cross-south-to-north-ar-390.png`; statuses in `security-checks.json`.
- The database suite separately covers wrong buyer/store/role, replayed
  commands, stale revisions, suspended-store reads and cross-store writes.

### 9. Native → Rich → Widget — PARTIAL, live Telegram BLOCKED

- The local database suite passed the Native COD flow, durable receipt, replay,
  Home recovery, `/simple`/`/rich` fallback and restore, stock/stale-screen
  quantity writes and `widget_query` gating.
- No live Telegram client or test bot account was available, so Native, Rich and
  Widget in real Telegram are **BLOCKED**, not inferred from browser or fixture
  evidence.
- Evidence: `channels.log`-equivalent command result in this report; no live
  Telegram screenshots are claimed.

### 10. Responsive, direction and theme — PASS (browser)

Nineteen checked combinations at 320/360/390/768/1280 CSS px, Arabic and
English, plus dark 390 px home/order:

- no horizontal overflow at any checked width;
- primary action heights were at least 44 px where measured;
- RTL/LTR direction and language were correct on the checked pages;
- light and dark tokens rendered with the approved navy/frost actions;
- the Completion Mark and wordmark remained in the shared shell;
- no new table/counter was added to the shell.

Bidi isolation remains present for order phone, tracking, revision, e-mail
display, wallet phone, Telegram username and product/category links. The login
e-mail input still lacks explicit `dir="ltr"` (LOW-03 carryover).

Evidence: `matrix-*.png`, `viewport-matrix.json`.

### 11. P09 operational regression mapping

| P09 item | QA-02 result |
|---|---|
| Exact main SHA and required CI | PASS — base `ab27d26…`, run 46923176494 |
| Staging health SHA | PASS — `aac2e2a…`; code-equal to main |
| Staging interactive acceptance | PARTIAL/BLOCKED — browser merchant path passed; buyer checkout runtime blocked |
| Migration compatibility/rollback | NOT RUN — no migration/deploy in this batch |
| Two stores / two bots | Two stores PASS; two live bots BLOCKED |
| COD + wallet reference/screenshot | PARTIAL — wallet browser path PASS with synthetic proof; runtime buyer checkout BLOCKED |
| Stale callbacks, security, inventory invariants | PASS local DB suite |
| Notification failure/recovery, expired lease/no auto-resend | PASS local DB suite; live BLOCKED |
| Physical Android PWA | NOT RUN — no device |
| Deadline/review and late financial exception | PASS local DB suite |
| Public store pause vs existing order operation | PASS local DB suite |
| Home visibility | PASS browser; MED-02 completed-empty copy finding |
| Rich/Widget in real Telegram and Native fallback | BLOCKED live; PARTIAL local |
| First merchants/market/currency | Owner decision; not changed |
| Scheduler cadence on approved deployment | NOT RUN — no approval/scheduler |
| Live merchant notification and buyer receipt | BLOCKED |
| Release decision | Not made; owner decision |

## Defects and decision notes

| ID | Severity | Finding | Impact | Evidence |
|---|---|---|---|---|
| BLOCKER-01 | Blocker (environment) | `nokmel_runtime` has INSERT/SELECT but not UPDATE on `public.order_number_counters`; `nextOrderNumberTx` uses `INSERT … ON CONFLICT DO UPDATE` (`src/modules/checkout/orders.ts:42-49`). | Any buyer checkout confirmation on Staging fails before the order is written; merchant notification and receipt cannot be tested from the real runtime path. | `runtime-grant-blocker.log`; order creation error in this session |
| HIGH-01 | High | Wallet orders inherit COD-only actions/copy: `cod_follow_up` is allowed after delivery, the order list says “اكتمل الطلب وتحصيل COD”, the detail label says “حالة الدفع عند الاستلام”, and `return_stock` maps payment to `cod_cancelled` (`src/modules/orders/state.ts:79-87`, `:172-197`; `src/i18n/orders.ts:194`, `:284`). | A verified wallet order shows false COD actions/labels; a physical return could overwrite a verified wallet state with a COD-cancelled state. | `north-order-wallet-delivered-ar-390.png`, `north-orders-completed-ar-390.png`, `order-states.json` |
| MED-01 | Medium | The ship form exposes carrier and tracking, but `submitPrimary` sends them only for `retry_delivery`; normal `ship` drops both (`src/ui/order-actions.tsx:141-150`). | Merchant-entered tracking is silently lost; the order event records null carrier/tracking. | `order-states.json`; order event log |
| MED-02 | Medium | Active home’s `empty` flag is true whenever attention and transfer counts are zero, so a store with completed orders shows the onboarding empty copy (`src/app/[locale]/app/stores/[storeId]/home-view-model.ts:131-137`; `home-sections.tsx:243-257`). | After the first completed order, home tells the merchant to start receiving orders; misleading operational state. | `north-active-home-after-orders-ar-390.png` |
| LOW-01 | Low | Cross-store denial still renders the bare English Next.js 404 under `/ar`, outside the shell. | Rare unauthorized/deep-link error is not localized. | `cross-*.png` |
| LOW-02 | Low | Store switcher still uses the base store name while the header uses the localized name. | Inconsistent naming on the first screen. | `north-app-after-login-ar-390.png` |
| LOW-03 | Low | Login e-mail input has no explicit `dir="ltr"` (`src/ui/login-form.tsx:46-59`). | Mixed-direction e-mail text can reorder. | code and browser |
| LOW-04 | Low | Offline save still shows the generic unexpected-error string rather than a network-specific message. | User cannot distinguish offline from server error; input retention works. | QA-01 evidence |

Decision notes for ChatGPT/product review:

1. **BLOCKER-01:** approve an operator-only Staging grant
   `GRANT UPDATE (last_number) ON public.order_number_counters TO nokmel_runtime;` and record
   it in the environment runbook, or require a reviewed migration for the same
   grant. Review read-back on the Alice Staging database confirmed SELECT and INSERT are present and UPDATE on last_number is missing. The allocator only updates last_number. Do not apply it in this batch. After approval, rerun the buyer checkout
   and notification scenarios on the same SHA.
2. **HIGH-01:** decide whether COD follow-up and return-stock are ever valid on
   wallet orders. The safe direction is to gate COD commands by
   `paymentMethod === "cod"`, add wallet-specific completion copy, and map a
   physical return after verified wallet payment to a financial exception /
   refund-due state rather than `cod_cancelled`. This is a payment/fulfillment
   rule decision, so no code was changed here.
3. **MED-01:** pass `{ carrier, trackingNumber }` for a normal ship command and
   add a browser assertion that the persisted order shows them.
4. **MED-02:** add a bounded total-order read or change the empty card to a
   neutral “no action needed” state when history exists; keep the attention
   counts as-is.
5. **LOW-01–04:** remain in the follow-up list; no opportunistic fix in QA-02.
6. **Real acceptance:** provide approved Staging merchant/buyer Telegram test
   accounts, a test storefront bot and notification bot, and a physical Android
   (and iOS if available) before any channel or device PASS is claimed. The
   current attempt/expiry evidence is app-side only.

## Evidence index

All screenshots are synthetic Staging data and contain no bot token, session
cookie, invitation token, password or real customer data.

- Staging/SHA: `staging-sha-check.txt`, `runtime-grant-blocker.log`,
  `security-checks.json`, `viewport-matrix.json`, `journey-metrics.json`,
  `order-states.json`.
- Onboarding/setup: `north-invite-ar-390.png`,
  `north-draft-home-ar-390.png`, `north-storefront-filled-ar-390.png`,
  `north-categories-ar-390.png`, `north-product-create-ar-390.png`,
  `north-product-published-ar-390.png`, `north-shipping-ar-390.png`,
  `north-home-setup-complete-ar-390.png`.
- Active home/orders: `north-active-home-attention-ar-390.png`,
  `north-active-home-empty-ar-390.png`,
  `north-active-home-after-orders-ar-390.png`,
  `north-orders-list-ar-390.png`, `north-orders-completed-ar-390.png`,
  `north-order-cod-*.png`, `north-order-wallet-*.png`,
  `north-order-wallet-delivered-en-1280.png`.
- Telegram/TG-01: `north-telegram-current-path-ar-390.png`,
  `north-telegram-attempt-waiting-ar-390.png`,
  `north-telegram-attempt-expired-ar-390.png`,
  `north-telegram-after-orders-ar-390.png`, `tg01-closed-north-ar-390.png`.
- Isolation/settings: `cross-north-to-south-ar-390.png`,
  `cross-south-to-north-ar-390.png`, `north-settings-index-ar-390.png`,
  `north-payments-*.png`, `north-products-list-ar-390.png`,
  `north-preview-ar-390.png`.
- Responsive/theme: `matrix-home-{ar,en}-{320,360,390,768,1280}.png`,
  `matrix-order-ar-{360,768,1280}.png`, `matrix-order-en-1280.png`,
  `matrix-home-ar-390-dark.png`, `matrix-order-ar-390-dark.png`.

## Remaining decisions and limits

- The product owner decides merge/release; this batch does not merge, deploy,
  migrate, change Production, rotate secrets or change webhooks.
- The runtime grant blocker must be resolved before a buyer checkout can be
  called accepted on Staging.
- Real Telegram, merchant notification, buyer receipt and physical-device
  acceptance remain BLOCKED; no browser or fixture result is presented as a
  substitute.
- TG-01 remains closed for the core acceptance. A separate approval is required
  to open the TG-01 screen; bot-to-store attribution still needs an approved
  design.

## المتابعة بعد دمج #24

- قبول STG‑LOGIN نجح على رابط QA المحمي عند `22f8b68` حسب أدلة #28، الذي أُغلق دون دمج. سياسة v2.3 تعتمد رابط QA لبيئة Staging.
- دُمج #24 عند `792c8a32a88506666e50157266c62a676de0f347`. أثبت [تقرير SHIP‑01](https://drive.google.com/file/d/1wdn4YnAOjDvkP8Sow6vsgAQOPKM88NAW/view) حفظ شركة النقل ورقم التتبع بعد إعادة التحميل لأول شحنة وإعادة المحاولة. التقرير سابق للدمج.
- عند التحقق بعد الدمج، ظل رابط QA مربوطًا بنشر `22f8b68` وفق بيانات Vercel. التحقق من تحديث الرابط مع دمج #24 ما زال مفتوحًا.
- أعِد اختبار إنشاء الطلب من واجهة Staging للتأكد من عداد الطلبات. قبول Telegram الفعلي والإيصال والإشعار وتحقق #25 بعد دمج #24 ما زالت نتائجها معلّقة.

## متابعة قبول الشحن والدفع بعد دمج #25

على رابط QA المحمي عند `81baca054906cb1cbf58c007802b2734b5e56b35`، نجح قبول #24 و#25 ببيانات اصطناعية. نجح إنشاء ثلاثة طلبات متتالية عبر خدمة الشراء باستخدام دور `nokmel_runtime`. عائق صلاحية عدّاد الطلبات مغلق على Staging على مستوى الخدمة. قبول الشراء عبر Telegram والإيصال والإشعار على جهاز فعلي ما زال معلّقًا. جرى تحديث رابط QA يدويًا لهذه النسخة. إثبات التحديث التلقائي ينتظر #29 وأول تشغيل ناجح بعد دمجه.

[تقرير STG-PUBLISH](https://drive.google.com/file/d/1w-GsPUIJ6COsANRWe3zfl8fKyEObE2v-/view)
