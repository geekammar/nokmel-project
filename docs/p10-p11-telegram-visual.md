# P10 and P11 — Telegram buyer presentation

Based on PR #59 so the cart direction-aware dividers and Smart setting copy carry forward. Review this as a stack until #59 lands. P09 device acceptance can proceed independently.

## Catalog

Classic uses a framed bold screen title, a page indicator, and one full-row button per short product. Buttons show name and unit price. The existing paginated result model supplies page and product IDs. No selection triggers an add-to-cart mutation. A page switches to numbered rows if a label exceeds the existing 40 UTF-16-unit keyboard budget, normalized names collide, or availability needs an explicit label. The numbered actions retain the original product IDs and navigation revisions. The length check bounds payload construction and does not guarantee physical width on Telegram. Verify small screens, large prices, mixed names and long names on actual clients.

## Cart

The default summary remains read-only. Edit cart opens the existing item picker, then the existing individual editor, with the same increment, decrement, delete and return callbacks. Done returns to summary. Item prices have a dedicated marker; shipping and payable total stay distinct. The payable total is displayed only when shipping is known. Smart shares the same Classic cart renderer. Product Rich and product Quantity Widget consume the shared product price formatter. The multi-item Cart Widget is outside this change.

EGP remains the configured commerce currency. The formatter accepts SAR when supplied by a caller. Existing receipts and claims are unaffected; new messages can carry native bold headings. Text is sent as native entities; existing Rich HTML escapes its content. Native dividers use bounded glyph runs with an RTL mark where appropriate.

## Compact My Orders

Smart and Classic use the same native list. The message contains the framed title and a selection hint (or the empty-state copy). Each full-row button shows its fulfillment icon, order reference, and purchase day and month in Cairo time. Arabic labels isolate the Latin order reference for mixed-direction text. The labels stay short, with final width controlled by the Telegram client.

The shared `ORDERS_PAGE_SIZE` is five. Orders are sorted by creation time descending, with order ID descending as the tie-breaker. The control for older or newer orders appears when that direction is available. In Arabic the older control is to the right of the newer control. In English it is to the left. The details and refresh actions retain the list cursor, so My Orders returns to the page from which the buyer opened the order.

Details use a native code entity for the copyable reference. Order and payment statuses are separate. Items, quantities, unit prices, line totals, shipping and payable total come from the stored order snapshot. The progress display only shows recorded milestones for cancelled, returned, and failed deliveries. Carrier and tracking appear when present. The support button reuses the store's configured inquiry recipient. If that account has a public username, Telegram opens its chat with an editable draft containing only the order reference. The buyer sends the draft. The button is omitted if there is no usable public username.

Keep order details and the list on the active storefront message. Receipt callbacks remain available and permanent receipts and notifications are kept. No migration is required.

Device acceptance should cover five orders and at least one older page, both language directions on small screens, complete order references and dates, copying a reference, the unsent support draft, refresh and return to the same page, and a delivery exception with no upcoming milestones.

## Android and Desktop acceptance

For each client capture version, locale, theme, width/text size and SHA. Check bold framed titles, AR/EN direction, unit prices and complete prices on long-name fallback, page navigation and search/category return context. Verify default Cart View has only navigation/checkout actions, Edit Cart selects one item, increment/decrement/delete stay in the existing editor, and Done returns to summary. Verify shipping pending, free and known, and one COD and manual transfer journey with synthetic data including a durable receipt. Repeat with Smart and Classic. Capture original vs new product-name repetitions and taps. Real Telegram Desktop and Android acceptance are NOT_TESTED by automated snapshots.

Rollback by reverting this change or restoring an approved deployment from before it using the release policy. No database rollback is required.
