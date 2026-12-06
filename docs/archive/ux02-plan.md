# UX-02 — Merchant dashboard shell and screen separation (Prompt 2)

## Batch identity

- Prompt: `docs/merchant-ux-redesign-prompts.md` — برومبت 2 (هيكل لوحة التاجر وفصل الشاشات)
- Base SHA (last head reviewed by ChatGPT): `ec2c5c3a682ac3102cf826dfe86e24a43918a0aa`
  (head of `fix/ux01-resume-telegram-linking`, Draft PR #13, stacked on #12)
- Branch: `fix/ux02-merchant-dashboard-layout`
- Draft PR base: `fix/ux01-resume-telegram-linking` at `ec2c5c3a682ac3102cf826dfe86e24a43918a0aa`
- Scope: structure only. Functional home content is UX-03; functional changes to
  moved sections are UX-03/UX-04. No merge, deploy, migration, or
  Telegram/Vercel/Neon settings changes.

## Entry files (changed or added)

| File | Change |
|---|---|
| `src/app/[locale]/app/stores/[storeId]/layout.tsx` | NEW — shared shell: skip link, quiet header (store name + status), nav (bottom bar ≤767px / sidebar ≥768px), focus-on-navigation |
| `src/app/[locale]/app/stores/[storeId]/page.tsx` | REWRITE — home destination; redirects legacy root links (`?return=`, `?productCursor=`) |
| `src/app/[locale]/app/stores/[storeId]/products/page.tsx` | NEW — product list + create form (moved from root) |
| `src/app/[locale]/app/stores/[storeId]/products/categories/page.tsx` | NEW — category manager (moved from root) |
| `src/app/[locale]/app/stores/[storeId]/settings/page.tsx` | NEW — settings index with links, no forms |
| `src/app/[locale]/app/stores/[storeId]/settings/storefront/page.tsx` | NEW — store settings form (moved from root) |
| `src/app/[locale]/app/stores/[storeId]/settings/telegram/page.tsx` | NEW — both bot panels (moved from root); anchors `channel-title` / `notifications-title` kept; `?return=` restored |
| `src/app/[locale]/app/stores/[storeId]/settings/payments/page.tsx` | NEW — wallet panel (moved from root) |
| `src/app/[locale]/app/stores/[storeId]/settings/shipping/page.tsx` | NEW — shipping zones panel (moved from root) |
| `src/app/[locale]/app/stores/[storeId]/orders/page.tsx` | UPDATE — drop own header/shell (now in layout); login destination |
| `src/app/[locale]/app/stores/[storeId]/orders/[orderId]/page.tsx` | UPDATE — drop own header/shell; login destination for notification deep links |
| `src/app/[locale]/app/stores/[storeId]/products/[productId]/page.tsx` | UPDATE — drop own header/shell; login destination |
| `src/app/[locale]/app/stores/[storeId]/preview/page.tsx` | UPDATE — drop own header/shell |
| `src/ui/store-nav.tsx` | NEW — client nav, 4 destinations, icons + text, `aria-current`, 44px targets |
| `src/ui/store-header.tsx` | NEW — server header: brand, store name/status, admin/merchant-home links, locale switch, logout |
| `src/ui/store-locale-switch.tsx` | NEW — client locale switch preserving destination + hash |
| `src/ui/route-focus.tsx` | NEW — client: focuses the page `h1` on destination change (skips when `?return=` restores a section) |
| `src/i18n/dashboard.ts` | NEW — nav, header, home, settings-index and page-title copy (AR/EN) |
| `src/ui/theme.css` | UPDATE — store shell, bottom bar/sidebar, skip link, safe-area, focus/heading styles |
| `src/modules/channels/managed-bot-webhook.ts` | UPDATE — return URL now points at `/settings/telegram?return=<purpose>#<anchor>` |
| `tests/unit/return-path.test.ts` | UPDATE — cover the new telegram return destination |
| `tests/db/managed-bots.test.ts` | UPDATE — expected return URL |
| `tests/browser/managed-bot-resume.spec.ts` | UPDATE — panel tests navigate to `settings/telegram`; session-less return lands there |
| `tests/browser/catalog.spec.ts` | UPDATE — root no longer hosts the product form / channel panels |
| `tests/browser/ux02-shell.spec.ts` | NEW — shell, destinations, cross-store isolation, deep order link, screenshots |
| `playwright.config.ts` | UPDATE — catalog project also matches `ux02-shell.spec.ts` |

## Reused components and handlers (unchanged)

`ProductList`, `ProductCreateForm`, `CategoryManager`, `StoreSettingsForm`,
`WalletSettingsPanel`, `ShippingZonesPanel`, `TelegramChannelPanel`,
`NotificationBotPanel`, `ReturnSection`, `LogoutButton`, `formatMoneyMinor`,
`page-session` helpers (`requireUserPage`, `pageCsrfToken`, `optionalPageSession`),
module entry points (`getStoreSettings`, `listCategories`, `listMerchantProducts`,
`listShippingZones`, `getTelegramChannelStatus`, `getNotificationDeliveryOverview`,
`getManualWalletSettings`, `managedBotsEnabled`). All handlers, API routes, CSRF,
owner/member rules and cross-store checks stay as they are.

## Data per screen (server reads stay screen-scoped)

| Screen | Reads |
|---|---|
| Layout (shell) | `getStoreSettings` once → store name + status + access (notFound on cross-store) |
| Home | `getStoreSettings` (heading + status) |
| Orders | unchanged: `getStoreSettings`, `listOrdersNeedingAttention`, `listMerchantOrders` |
| Order detail | unchanged: `getMerchantOrder` |
| Products | `getStoreSettings` (read-only status), `listMerchantProducts`, `listCategories` |
| Products / categories | `getStoreSettings` (status), `listCategories` |
| Settings index | no data (links only) |
| Settings / storefront | `getStoreSettings` |
| Settings / telegram | `getStoreSettings` (role/status), `getTelegramChannelStatus`, `getNotificationDeliveryOverview` |
| Settings / payments | `getStoreSettings` (status), `getManualWalletSettings` |
| Settings / shipping | `getStoreSettings` (status), `listShippingZones` |
| Product edit | unchanged: `getMerchantProduct`, `listCategories` |
| Preview | unchanged: `getStoreSettings`, `listEnabledShippingZones`, `getBuyerCatalog` |

The shell carries the store name and status only — no section tables, no counters.

## Route map (old → new)

| Old | New |
|---|---|
| `/app/stores/[storeId]` (monolith) | `/app/stores/[storeId]` — home |
| `?return=storefront#channel-title` on root | `?return=storefront#channel-title` on `settings/telegram` (root redirects) |
| `?return=merchant#notifications-title` on root | `?return=merchant#notifications-title` on `settings/telegram` (root redirects) |
| `?productCursor=` on root | `products?productCursor=` (root redirects) |
| product list + create form (root section) | `products` |
| category manager (root section) | `products/categories` |
| store settings form (root section) | `settings/storefront` |
| bot panels (root sections) | `settings/telegram` |
| wallet panel (root section) | `settings/payments` |
| zones panel (root section) | `settings/shipping` |
| `orders`, `orders/[orderId]`, `products/[productId]`, `preview` | unchanged paths |

## Acceptance mapping

- One shell, 4 named destinations (`الرئيسية / الطلبات / المنتجات / المزيد`),
  same destinations in the desktop sidebar; breakpoint 768px.
- Server reads per screen only (table above).
- Return to sections on form failure and reload: panels stay on their pages with
  the same anchors; `ReturnSection` + `?return=` flow preserved through login.
- Deep order link from a notification: `orders/[orderId]` keeps its route and now
  preserves the destination through login.
- Cross-store: layout and pages keep `notFound()` on forbidden/not_found; tested
  with two seeded stores and a merchant who does not own the second.
- Language switch keeps the same destination (client-side pathname swap + hash).
- `aria-current="page"` on the active nav item, skip link, focused `h1` on
  destination change, mobile bar never covers CTA/content (bottom padding +
  safe area).
- Screenshots of home/products/settings in AR and EN at mobile and desktop widths.

## Test commands (from package.json)

`pnpm lint` · `pnpm typecheck` · `pnpm test` · `pnpm test:db` · `pnpm build` ·
`pnpm test:browser:catalog` (covers `catalog.spec.ts` + new `ux02-shell.spec.ts`,
seeded `E2E_DATABASE_URL`) · `pnpm test:browser:managed-bot` (seeded
`UX01_E2E_DATABASE_URL`). Real Telegram and real Android are NOT RUN.
