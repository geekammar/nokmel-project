# P10 and P11 — Telegram buyer presentation

Based on PR #59 so the cart direction-aware dividers and Smart setting copy carry forward. Review this as a stack until #59 lands. P09 device acceptance can proceed independently.

## Catalog

Classic uses a framed bold screen title, a page indicator, and one full-row button per short product. Buttons show name and unit price. The existing paginated result model supplies page and product IDs. No selection triggers an add-to-cart mutation. A page switches to numbered rows if a label exceeds the existing 40 UTF-16-unit keyboard budget, normalized names collide, or availability needs an explicit label. The numbered actions retain the original product IDs and navigation revisions. The length check bounds payload construction and does not guarantee physical width on Telegram. Verify small screens, large prices, mixed names and long names on actual clients.

## Cart

The default summary remains read-only. Edit cart opens the existing item picker, then the existing individual editor, with the same increment, decrement, delete and return callbacks. Done returns to summary. Item prices have a dedicated marker; shipping and payable total stay distinct. The payable total is displayed only when shipping is known. Smart shares the same Classic cart renderer. Product Rich and product Quantity Widget consume the shared product price formatter. The multi-item Cart Widget is outside this change.

EGP remains the configured commerce currency. The formatter accepts SAR when supplied by a caller. Existing receipts and claims are unaffected; new messages can carry native bold headings. Text is sent as native entities; existing Rich HTML escapes its content. Native dividers use bounded glyph runs with an RTL mark where appropriate.

## Android and Desktop acceptance

For each client capture version, locale, theme, width/text size and SHA. Check bold framed titles, AR/EN direction, unit prices and complete prices on long-name fallback, page navigation and search/category return context. Verify default Cart View has only navigation/checkout actions, Edit Cart selects one item, increment/decrement/delete stay in the existing editor, and Done returns to summary. Verify shipping pending, free and known, and one COD and manual transfer journey with synthetic data including a durable receipt. Repeat with Smart and Classic. Capture original vs new product-name repetitions and taps. Real Telegram Desktop and Android acceptance are NOT_TESTED by automated snapshots.

Rollback by reverting this change or restoring an approved deployment from before it using the release policy. No database rollback is required.
