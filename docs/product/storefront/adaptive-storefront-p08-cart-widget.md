# P08 — Cart Widget decision

**Decision:** defer the optional cart Widget. Use the merged Classic cart as the purchase path for P09. The existing single-product Quantity Widget is pilot-only. A shorter editing path is plausible, but the current evidence does not establish an improvement in task completion or a reliable recovery path on Telegram clients.

## Baseline

- `geekammar/nokmel-project` main and the protected Vercel QA health endpoint both reported `a3c36ac221c7bbee4120619a380871029f249387` on 5 December 2026 (Cairo). Health returned HTTP 200. QA's Drizzle ledger contained one matching migration `0018` record. Health is deployment evidence, separate from buyer acceptance.
- PR #45 is an ancestor of main. Its diff added gallery support and extended the existing product Quantity Widget across `quantity-widget.ts`, `route-quantity.ts`, the provider, and delivery tests. It did not add a cart Widget. Migration `0015` belongs to its gallery changes.
- The adaptive storefront sequence merged its design system (#46), Classic product (#50), Classic cart (#51), merchant gallery (#47), P05 capability assessment (#49), P06 recovery policy (#52), and P07 Rich product (#54). PRs #55 and #56 then improved wallet instructions and Classic cart editing. P09 is the next integration batch.
- The newer product decisions and the P08 master brief use the Cart Widget only if evidence supports it. Older UX documents discuss product configuration as well as cart editing. Product Widget acceptance remains a separate lane.

## What the cart already covers

| Task or constraint | Merged evidence | Status |
| --- | --- | --- |
| Review items and totals | `render-telegram.ts` uses the canonical view from `load-view.ts`, shows quantities, change/stock warnings and an order-wide summary, and omits the payable total when shipping is unknown. | PASS in renderer and PostgreSQL tests |
| Edit quantities and remove items | Classic keeps the same message when entering Edit cart, picking a SKU, updating it, and returning to review. With the item on the current page, changing one quantity and returning to review takes four taps from the review screen. This is a count from the implemented flow. | PASS in fixture; real-device timing NOT_TESTED |
| Handle longer carts | Classic shows four items per page. Tests cover editing on page two and removing its last item, then returning to review and entering checkout. | PASS in PostgreSQL fixture |
| Recover from an advanced message | `storefront-presentation.ts` gates pilot eligibility. Standard menu commands and `/cart` provide the Classic route, independently of the advanced message. Tests exercise recovery and stale actions under provider simulation. | PASS in fixture; menu visibility and cross-device recovery NOT_TESTED |
| Existing Quantity Widget | `deliver.ts` sends it for a product quantity view. `route-quantity.ts` checks the current message and revision, then checks the current product price and stock before writing through the checkout service. Existing tests cover stale and duplicate updates, provider rejection, and stock/price changes. | PASS in fixture for product quantity; multi-item Cart Widget NOT_TESTED |
| Cart Widget benefit | Inline per-item controls could save Edit cart and SKU selection taps. Added steps from waiting, throttling, recovery or pagination can change the outcome. | NOT_TESTED on Telegram clients |

## Telegram contract checked for P08

The production Bot API supports `sendWidget` in private bot chats, with a caption and optional inline markup. Telegram documents an unsupported-media display with the caption on clients that lack Widget support. The visible behavior of the menu and controls still needs client acceptance. Widget code is fixed after sending, runs without network access, and lacks keyboard input and accessibility semantics. The HTML budget is 32,768 bytes and 4,096 bytes after zlib compression, and per-message chat state is at most 1,024 bytes. Widget queries have a 64-byte data limit, a 15-second response deadline and a per-user/bot request limit. Answering a query and persisting Widget state for subsequent renders use distinct API methods. [Bot API](https://core.telegram.org/bots/api#sendwidget) · [Widget guide](https://core.telegram.org/bots/widgets) · [Bot API changelog](https://core.telegram.org/bots/api-changelog)

That contract makes direct multi-item editing technically plausible and creates extra handling for concurrent edits, lost replies, stale prices, long Arabic names and oversized carts. A caption can help explain recovery. The standard Classic menu and cart route carry the essential actions and checkout.

## Evidence to reopen P08

1. On authorized isolated fixtures, time the same shopping tasks from the Classic cart first. Use one quantity adjustment, two adjustments on different lines, one removal and a multi-page cart followed by checkout. Record completion, time, taps, new messages and recovery effort. Repeat in Arabic and English.
2. Verify the Classic control path on a working Telegram client and from a second client on the same account that cannot display the advanced surface. Open the command menu without relying on the Widget message and recover the same cart. Capture client/OS, version, localization, theme and a redacted screenshot. Use the [P05 matrix](adaptive-storefront-p05-telegram-capabilities.md).
3. If a pilot is approved and the baseline shows a material editing problem, prototype bounded direct item controls using the canonical cart and existing session/delivery fences. Keep checkout and recovery native. Cover pending, acknowledged success, rejection, retry after an unknown result, a second concurrent action, cart and price changes, forged or stale requests, and fallback for long carts. Confirm fresh canonical totals after every accepted mutation. Compare matched tasks against Classic and document tradeoffs before rollout.

**P09 input:** run Classic end-to-end first, including available payments, durable receipts, stock and shipping changes. Report product Rich and the existing Quantity Widget separately in the compatibility matrix. Record the multi-item Cart Widget as deferred, with device evidence outstanding. No runtime files, flags, bot configuration, migrations or deployment were changed during P08.

## Reproduction

Run `pnpm test` and `pnpm test:db` against an isolated PostgreSQL database. This assessment replayed the merged baseline with 98 unit and 119 PostgreSQL tests passing. Those suites use a Telegram provider fixture. Real Telegram client acceptance and measured Widget benefits remain `NOT_TESTED`.
