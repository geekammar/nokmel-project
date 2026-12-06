# UX-04 — Settings and daily-work screens (orders, products, payments, shipping, storefront, notifications) + shell identity

## Batch identity

- Prompt: the batch-4 instruction (ChatGPT message) covering the six screen
  contracts (الطلبات / المنتجات / الدفع / الشحن / واجهة المتجر / الإشعارات),
  the brand identity application (Completion Mark + wordmark + Deep Sapphire
  v2.0 tokens as reference) and the delivery contract via Nokmel Agent Handoff.
  This is the remainder of Prompt 3 of
  `docs/merchant-ux-redesign-prompts.md` plus the identity work UX-03 deferred
  (decision note 8 of `docs/ux03-plan.md`).
- Base SHA (last head reviewed by ChatGPT, per the batch instruction):
  `efc9a739ce297c7d48a6504d61f8952d3fb0a961` — head of
  `fix/managed-bot-return-link` (merge of PR #16).
- Branch: `fix/ux04-settings-and-daily-work`
- Draft PR base: `fix/managed-bot-return-link` at `efc9a739…`
- No merge, deploy, migration, or Telegram/Vercel/Neon settings changes. No
  OAuth/invite/payment-rule/fulfillment/bot-status behavior changes. All reads
  and writes keep `requireMerchantWorkspaceAccess`, owner/member roles, CSRF
  and server checks unchanged; hiding a button is never a security boundary.

## Brand kit reference (Deep Sapphire v2.0)

- Kit extracted outside the app at
  `/tmp/opencode/package/Nokmel_Deep_Sapphire_Brand_Kit_v2.0` (the kit is not
  committed; only the two approved mark SVGs are copied into `public/`).
- The batch names `04_TOKENS_AND_CODE/nokmel.tokens.css` and
  `nokmel.palette.json`; the v2.0 kit ships `04_DESIGN_TOKENS/{nokmel.css,
  tokens.json, palette.json}` with the same values. I treat the shipped
  `04_DESIGN_TOKENS` files as that reference (values verified identical to the
  batch contract: primary `#192B50`, sapphire `#526CB5`, frost `#A9BCE5`,
  `#F5F7FB/#FFFFFF` light, `#111B2D/#202D44` dark, state colors
  `#16734C/#9A6200/#B43D42/#245DB0`).
- Kit CSS is NOT imported globally. Semantic tokens stay mapped to the
  existing `theme.css` names (`--navy`, `--frost`, `--sapphire`, `--page`,
  `--surface`, `--text`, `--muted`, `--border`, `--action`, `--on-action`,
  `--success/--warning/--error/--info`) — no renames, no conflict import.
- Completion Mark: `nokmel-mark-light-surface.svg` /
  `nokmel-mark-dark-surface.svg` copied verbatim from
  `01_MASTER_VECTOR` (the approved files). No redraw, no Check-icon
  substitution. They carry baked backgrounds, so the header presents each on a
  tile matching its baked surface.
- Wordmark: Arabic «نكمل» in Alexandria Bold (700); English «Nokmel» in Geist
  Semibold (600). UI text stays IBM Plex Sans Arabic / Geist. Alexandria is
  added as `@fontsource/alexandria` (the kit does not ship fonts).
- Telegram button colors are unchanged (channel contract, not the web palette).

## Entry files (changed or added)

| File | Change |
|---|---|
| `public/nokmel-mark-light-surface.svg` | NEW — verbatim approved Completion Mark (light) |
| `public/nokmel-mark-dark-surface.svg` | NEW — verbatim approved Completion Mark (dark) |
| `package.json` | UPDATE — add `@fontsource/alexandria` (wordmark font) |
| `src/app/[locale]/layout.tsx` | UPDATE — import `@fontsource/alexandria/700.css` |
| `src/ui/store-header.tsx` | UPDATE — brand link = mark tile + wordmark (Alexandria/Geist) |
| `src/ui/theme.css` | UPDATE — mark tile/wordmark styles, dark mark swap, payment badge family (kit state colors), card surfaces 16px, state-message styles, advanced-options details styles |
| `src/ui/state-message.tsx` | NEW — success/warning/error/info message with stroke icon + text (kit state colors) |
| `src/ui/store-settings-form.tsx` | UPDATE — identity first; default locale + currency + Telegram menu buttons + inquiry recipient under an «advanced options» disclosure; save and preview stay separate actions |
| `src/ui/wallet-settings-panel.tsx` | UPDATE — understandable summary before wallet activation; fields appear when activation is requested (recipient → phone → instructions → deadline, the same order as accreditation/verification); same API payload, expectedRevision, operationKey |
| `src/ui/shipping-zones-panel.tsx` | UPDATE — zones+fees list first; the add form opens on request («إضافة منطقة») |
| `src/ui/product-create-form.tsx` | UPDATE — when no category exists, keep the form (non-sensitive draft in sessionStorage) and show «إضافة قسم» next to the action; submit disabled with a hint; draft cleared after a successful create |
| `src/ui/notification-bot-panel.tsx` | UPDATE — one clear status/failure message derived from real reads; delivery-attempt details (counts + events) only on request via a disclosure |
| `src/app/[locale]/app/stores/[storeId]/orders/page.tsx` | UPDATE — payment badge rendered with `badge-payment-<status>` (visually separate from fulfillment) |
| `src/app/[locale]/app/stores/[storeId]/orders/[orderId]/page.tsx` | UPDATE — same payment badge class |
| `src/i18n/catalog.ts` | UPDATE — advanced-options, add-zone-action, no-category action/hint, draft copy AR/EN |
| `src/i18n/payments.ts` | UPDATE — wallet activation summary copy AR/EN |
| `src/i18n/notifications.ts` | UPDATE — delivery status message + details disclosure copy AR/EN |
| `playwright.config.ts` | UPDATE — catalog project also matches `ux04-settings.spec.ts` |
| `tests/browser/ux04-settings.spec.ts` | NEW — acceptance: wallet summary→activate→fields→save→reload; shipping add-on-request; storefront advanced options; no-category add-section link + draft retention; notifications status + details-on-request; payment badge separation; header mark; RTL/LTR 320–1280 + dark screenshots |
| `docs/ux04-plan.md` | this file |
| `docs/evidence/ux04/*.png` | RTL/LTR + dark screenshots |

## Reused modules and handlers (unchanged)

`getStoreSettings`, `listShippingZones`, `getManualWalletSettings`,
`listCategories`, `listMerchantProducts`, `listMerchantOrders`,
`listOrdersNeedingAttention`, `listOrdersNeedingTransferReview`,
`getMerchantOrder`, `getNotificationDeliveryOverview`,
`getTelegramChannelStatus`, `getBuyerCatalog`, `requireUserPage` /
`optionalPageSession` / `pageCsrfToken`, CSRF, owner/member roles, cross-store
`notFound()`. All API routes and write paths are untouched: store settings,
wallet, zones, products, orders, notifications keep the same endpoints,
payloads, revision checks and operation keys. Payment/fulfillment state
machines and the `payment-summary.ts` reads are unchanged.

## Data per screen (server reads stay screen-scoped)

| Screen | Reads |
|---|---|
| Layout (shell) | unchanged — `getStoreSettings` once (name + status only) + brand mark (static) |
| Orders list | unchanged — `listMerchantOrders` (+ attention/transfers views); card renders number, time, total, payment badge, fulfillment badge, next action |
| Order detail | unchanged — `getMerchantOrder`; payment badge class only |
| Products | unchanged — `listMerchantProducts` + `listCategories`; no-category state reuses the same reads |
| Payments | unchanged — `getManualWalletSettings`; panel shows summary vs fields from the same settings |
| Shipping | unchanged — `listShippingZones`; add form opens on request |
| Storefront | unchanged — `getStoreSettings`; field grouping only |
| Telegram/Notifications | unchanged — `getTelegramChannelStatus` + `getNotificationDeliveryOverview`; status message and details disclosure are derived from the same overview |

No counters or section tables were added to the shared shell.

## Route map (this batch)

| From | To |
|---|---|
| Products, no categories | `products/categories` («إضافة قسم» link next to the create action) |
| `products/categories` back link | `products` (existing) |
| Storefront form | `preview` (existing separate link) |
| Everything else | unchanged |

## Acceptance mapping

- Wallet: disabled store shows the COD-always-on + wallet summary and no
  wallet fields; «تفعيل» reveals the fields in accreditation order; saving
  enables the wallet and a reload keeps the fields; unchecking + saving
  disables and returns to the summary. Failed save keeps all inputs.
- Shipping: zones+fees list renders without the add form; «إضافة منطقة» opens
  the form; a failed add keeps the entered values.
- Storefront: identity fields render first; advanced options (default locale,
  currency, Telegram menu, inquiry recipient) are behind a disclosure; save
  and preview are separate actions.
- Products with no category: «إضافة قسم» next to the action; typed
  non-sensitive fields survive a round-trip to categories and back
  (sessionStorage draft); draft cleared after create.
- Notifications: one status/failure message; counts + events only after
  opening the details disclosure.
- Orders: payment badge uses the kit state colors and is visually separate
  from the fulfillment badge (text stays the source of truth).
- Header: Completion Mark + wordmark; RTL/LTR, dark/light; 320/360/390/768/1280
  without horizontal scroll; touch targets ≥44px; 16px card surfaces, 10px
  controls; WCAG AA state colors.

## Test commands (from package.json)

`pnpm lint` · `pnpm typecheck` · `pnpm test` · `pnpm test:db` · `pnpm build` ·
`pnpm test:browser:catalog` (catalog + ux02-shell + ux03-home + ux04-settings,
seeded `E2E_DATABASE_URL`) · `pnpm test:browser:managed-bot` (regression,
seeded `UX01_E2E_DATABASE_URL`). Real Telegram and real Android are NOT RUN.

## Decision notes for review

1. **Kit path naming.** The batch references `04_TOKENS_AND_CODE/
   nokmel.tokens.css` and `nokmel.palette.json`; the attached v2.0 kit ships
   `04_DESIGN_TOKENS/{nokmel.css,tokens.json,palette.json}` with identical
   values. I used the shipped files as the reference (values match the batch
   contract exactly).
2. **Mark SVGs have baked backgrounds** (light `#F5F7FB`, dark `#111B2D`).
   Copying them verbatim (no redraw allowed) means the header presents each on
   a matching tile instead of a bare transparent mark. If a no-background
   master is approved later, only the `public/` assets need replacement.
3. **Product-form draft.** The batch says «احتفظ بمسودة غير حساسة وفق آلية
   المشروع», but the project has no form-draft mechanism. I added a minimal
   sessionStorage draft for the non-sensitive create-product fields
   (names/slug/descriptions/price/stock; no media upload, no tokens), cleared
   after a successful create. Options: (a) accept this mechanism, (b) drop
   persistence and rely on product `draft` status only, (c) server-side draft
   (out of this batch's scope).
4. **Secondary interaction color.** Sapphire `#526CB5` is already the
   secondary-interaction token (hover borders on `.settings-link`,
   `a.home-card`). `.button-secondary` and Telegram panel buttons were left
   unchanged so Telegram button colors keep the channel contract.
5. **Orders archive.** The P05 contract has no order-archive command; cancel
   already requires an explicit reason (the project's confirmation rule). No
   archive UI was invented; recorded as a gap, not a change.
6. **Products search/filters.** No existing contract exposes product
   search/filter reads; adding them would need an architecture approval. Not
   added in this batch.
7. **Kit `--corner-control` is 12px** while the batch contract says 10px; the
   batch contract wins (existing controls already use 10px).
