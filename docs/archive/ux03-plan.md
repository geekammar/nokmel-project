# UX-03 — Merchant home reading model (draft setup + working-store attention)

## Batch identity

- Prompt: the UX-03 home reading-model batch instruction (ChatGPT message), which
  refines the home part of Prompt 3 of `docs/merchant-ux-redesign-prompts.md`
  («الرئيسية وإعداد المتجر والعمل اليومي»). This batch is the home page only;
  the remaining Prompt 3 work (clicks measurement outside home, progressive
  disclosure of rare settings) is not expanded here.
- Base SHA (last head reviewed by ChatGPT): `467be67556f078c852fee8fb940ba89743eb6be4`
  — head of `fix/ux02-merchant-dashboard-layout` (PR #14, per the UX-02 report).
- Branch: `fix/ux03-home-reading-model`
- Draft PR base: `fix/ux02-merchant-dashboard-layout` at `467be67…`
- Scope: the store home destination only, plus the filtered orders list views its
  cards point to. No merge, deploy, migration, or Telegram/Vercel/Neon settings
  changes. No OAuth/invite/payment-rule/fulfillment/bot-status changes.

## Decision notes for review

1. **Base head.** `origin/fix/ux02-resume-existing-storefront-bot` (`1d586dd`,
   PR #15, merged into `fix/managed-bot-return-link` at `100e056`) appeared after
   the UX-02 report and is not referenced by this batch's instructions. Options:
   (a) base on `467be67` (last documented reviewed head — chosen), (b) base on
   `100e056`. If (b), the UX-03 branch must be re-based before merge.
2. **Identity step criterion.** "هوية المتجر" is derived as complete when
   `nameAr`, `nameEn`, `greetingAr`, `greetingEn` and `supportPhone` are all
   non-empty (exactly the fields the storefront form requires). The cover stays
   optional and does not gate the step.
3. **Catalog step criterion.** complete when ≥1 published product exists
   (`products.status = 'published'`), which implies a category exists. If there
   are no categories at all, the step links to `products/categories` («إضافة
   قسم») instead of `products` so the merchant never hits a dead end.
4. **Bot step criterion.** complete only when
   `channelConnections.status === 'active'`. Attempt states (created/awaiting
   Telegram/…) are not connection states and do not mark the step done.
5. **Transfers view.** «تحويلات بانتظار المراجعة» counts/list only
   `manual_wallet` orders with `paymentStatus = 'wallet_under_review'`.
   `wallet_refund_due` still surfaces through the general attention card/view.
6. **Attention counts are exact** (`count(*)` over the same predicate), while the
   attention list stays capped at the existing `NEEDS_ATTENTION_LIMIT_MAX = 20`
   contract. For stores with >20 attention orders the filtered list shows the
   cap; the home card count can exceed it. Noted as a known limit; not changing
   the capped list contract in this batch.
7. **Status colors.** The brand kit defines light-only state colors
   (`#16734C/#9A6200/#B43D42/#245DB0`). Light mode uses the kit values; dark
   mode uses derived, contrast-checked variants (see report) because the kit has
   no dark state tokens. States always render text + icon, never color alone.
8. **No brand mark in this batch.** The header keeps the existing text brand.
   The Completion Mark SVG application is identity work, not part of the home
   reading model; left for the identity batch.

## Entry files (changed or added)

| File | Change |
|---|---|
| `src/app/[locale]/app/stores/[storeId]/home-view-model.ts` | NEW — route-local view model: composes authorized store-scoped reads into draft/active/suspended home state |
| `src/app/[locale]/app/stores/[storeId]/home-sections.tsx` | NEW — server components rendering the setup and attention sections from the view model |
| `src/app/[locale]/app/stores/[storeId]/page.tsx` | REWRITE — keeps legacy redirects, h1/status/preview; renders the reading model |
| `src/app/[locale]/app/stores/[storeId]/orders/page.tsx` | UPDATE — `?view=attention|transfers` filtered list views |
| `src/modules/orders/merchant-orders.ts` | UPDATE — extract shared attention predicate; add `countOrdersNeedingAttention`, `countOrdersNeedingTransferReview`, `listOrdersNeedingTransferReview` |
| `src/modules/orders/index.ts` | UPDATE — export the new reads |
| `src/modules/catalog/count-published-products.ts` | NEW — authorized store-scoped published-product count |
| `src/modules/catalog/index.ts` | UPDATE — export it |
| `src/i18n/dashboard.ts` | UPDATE — home copy (setup steps, attention, empty) AR/EN |
| `src/i18n/orders.ts` | UPDATE — filtered-view headings + back link AR/EN |
| `src/ui/theme.css` | UPDATE — semantic state tokens (kit values light, derived dark) + home card/step styles (logical properties) |
| `scripts/seed-e2e-catalog.ts` | UPDATE — Store C (draft, empty), Store D (active, COD order + wallet order under review), Store E (active, empty) |
| `playwright.config.ts` | UPDATE — catalog project also matches `ux03-home.spec.ts` |
| `tests/browser/ux03-home.spec.ts` | NEW — acceptance: empty/new store, step completion after reload, working-store attention → filtered lists, click measurements, RTL/LTR + dark screenshots |
| `tests/db/merchant-orders-view.test.ts` | NEW — exact counts vs lists, transfer view, late-exception count, pagination, cross-store, unauthorized |
| `docs/ux03-plan.md` | this file |
| `docs/evidence/ux03/*.png` | RTL/LTR + dark screenshots |

## Reused modules and handlers (unchanged)

`getStoreSettings`, `listCategories`, `getTelegramChannelStatus`,
`getNotificationDeliveryOverview`, `listMerchantOrders`,
`listOrdersNeedingAttention`, `requireUserPage`/`optionalPageSession`, CSRF,
owner/member access, cross-store `notFound()`. All API routes and write paths
are untouched. No sensitive payment query is modified: the new counts reuse the
existing attention predicate shape; `payment-summary.ts` is unchanged.

## Data per screen (server reads stay screen-scoped)

| Screen | Reads |
|---|---|
| Layout (shell) | unchanged — `getStoreSettings` once (name + status only) |
| Home (draft) | `getStoreSettings` + `listCategories` + `countPublishedProducts` + `getTelegramChannelStatus` + `getNotificationDeliveryOverview` (bot presence only, no delivery stats) |
| Home (active) | `getStoreSettings` + `countOrdersNeedingAttention` + `countOrdersNeedingTransferReview` |
| Home (suspended) | `getStoreSettings` only (read-only notice, no action cards) |
| Orders | unchanged default; `?view=attention` adds `listOrdersNeedingAttention(limit=max)`; `?view=transfers` adds `listOrdersNeedingTransferReview(cursor)` |

The shell still carries the store name and status only — no section tables, no
counters for all screens. Counts render only on the home page's own cards.

## Route map (this batch)

| From | To |
|---|---|
| Home next-step card (identity) | `settings/storefront` |
| Home next-step card (catalog, no categories) | `products/categories` |
| Home next-step card (catalog, has categories) | `products` |
| Home next-step card (store bot) | `settings/telegram` |
| Home next-step card (all done → preview/test) | `preview` |
| Home attention card (orders) | `orders?view=attention` |
| Home attention card (transfers) | `orders?view=transfers` |
| Home nearest action (active empty: add product / view orders) | `products` / `orders` |
| `orders?view=attention|transfers` back link | `orders` |

## Acceptance mapping

- Empty/new store (draft, no data): one next step (identity) + step details;
  no zero panels.
- A step completes after reload: identity saved on `settings/storefront` →
  home reload shows the catalog step next.
- Working store with an order and a transfer needing action: «يحتاج تدخلك»
  first section; order card count = real count; transfer card count = real
  count; clicking a card opens the filtered list whose length equals the card
  count.
- Home → order detail is 2 clicks; home → setup step is 1 click (measured and
  recorded per screen).
- RTL/LTR at 320/360/390/768/1280 without horizontal scroll; dark and light;
  states rendered with text + icon.

## Test commands (from package.json)

`pnpm lint` · `pnpm typecheck` · `pnpm test` · `pnpm test:db` · `pnpm build` ·
`pnpm test:browser:catalog` (catalog + ux02-shell + ux03-home, seeded
`E2E_DATABASE_URL`) · `pnpm test:browser:managed-bot` (regression, seeded
`UX01_E2E_DATABASE_URL`). Real Telegram and real Android are NOT RUN.
