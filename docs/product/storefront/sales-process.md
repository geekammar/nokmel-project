# Sales process and store pickup

Batch 03 adds one fulfillment method per store: `delivery` (the default for
existing stores) or `pickup`. `src/modules/checkout/sales-policy.ts` is the
single decision used by checkout steps, quote validation, pricing and
confirmation.

## Delivery

Delivery keeps the existing address, zone, shipping fee, COD and manual wallet
journey. The contact phone, address and zone remain required. Customer name is
configured independently for delivery on "طريقة البيع والتنفيذ":

- `required` (the default for existing and new stores) keeps the current step.
- `optional` prompts for a name with an explicit skip.
- `hidden` never prompts and drops any stale cart value before a new quote or
  order snapshot.

Changing the delivery name rule invalidates an open quote with
`checkout_stale`; Telegram immediately prepares a fresh review and keeps the
cart. Existing orders keep their snapshots. The merchant order list and detail
show an explicit "not set" label when a hidden or skipped name is absent.

The order flow does not require a customer name in COD, manual wallet,
fulfillment commands or merchant notifications. The manual-transfer recipient
name and sender phone are separate payment fields and remain required by the
payment flow. Address, zone and shipping fee still follow the existing shipping
settings.

Historical quotes and orders without the new columns migrate with
`fulfillment_method = delivery`, empty pickup instructions and the original
address/zone snapshots intact.

## Pickup

Pickup hides address and zone, sets the shipping fee to zero, and snapshots the
merchant's Arabic and English pickup instructions in the quote and order. Review
and receipt surfaces omit the shipping line. The only compatible payment in
this batch is an enabled manual wallet with recipient name and phone; COD is not
offered as store pickup payment.

Pickup customer name and contact phone independently support `required`,
`optional` or `hidden`. Optional fields prompt for a value with an explicit skip.
Hidden values are dropped by the policy before quote/order snapshots even when a
stale cart still holds an old delivery value. The manual-transfer sender phone is
stored by the payment attempt and remains required independently of the contact
phone.

The store setting save uses store write permission, the shared settings revision
and an operation key. Saving pickup without a ready wallet is rejected. If the
wallet is disabled later, new pickup quotes fail with a clear buyer notice while
existing orders keep their snapshot and remain processable. The merchant setting
page shows the incompatibility and links to payments.

## Quantity

Quantity selection is enabled by default. When disabled, the server allows one
unit per SKU in add, quantity-update and Telegram widget paths. Adding an existing
item again keeps its current unit. A cart created while multiple units were
allowed keeps its quantities until the buyer explicitly reduces them; quote
creation surfaces a correction notice and does not silently clamp or discard the
cart.

## Confirmation and inventory

Quotes snapshot fulfillment, pickup instructions, customer requirements, the
quantity limit and the inventory tracking mode. Confirmation compares those sale
rules, the chosen payment method, the cart and current price/stock. Any material
change invalidates the quote, keeps the cart, and the Telegram route immediately
prepares a fresh review. The delivery name rule is part of that comparison;
hidden-name values are removed from the quote and order snapshot. Label-only
storefront changes do not invalidate a quote.

Pickup reserves stock at order creation and consumes the reservation at handover
(`collect`). Cancellation before handover releases it. Delivery still consumes at
`ship`. Payment status remains separate from fulfillment, so a pickup handover
does not rewrite a verified wallet payment.

## Optional inventory tracking

"طريقة البيع والتنفيذ" owns one store-level `inventory_tracking_enabled` setting,
enabled by default for existing and new stores. The save keeps store write
permission, the shared settings revision and an operation key. A replay with the
same key returns the same revision.

While tracking is disabled:

- Published, sale-enabled products are offered in catalog, product cards, Classic,
  Smart and cart views without an available-quantity requirement. Archived
  products, disabled categories and `sale_enabled = false` remain unbuyable, and
  the quantity-selection limit still applies to every write path.
- New quotes and orders are created without a stock check, reservation or
  deduction. Shipping, pickup handover, cancellation, payment expiry and returns
  do not touch stock or create a reservation. On-hand balances are left intact.
- Existing orders use the tracking mode pinned on the order. A tracked order still
  consumes, releases and restocks its reservation after the store setting changes.

Re-enabling tracking requires an explicit `inventoryReviewConfirmed` acknowledgement
from the merchant after reviewing on-hand stock and active reservations. The
settings page shows the active reservation count and links to the existing product
inventory editor. Re-enabling does not clear balances or reservations.

The mode is pinned in `checkout_quotes.inventory_tracking` and
`orders.inventory_tracking`. A quote created before a toggle is rejected with
`checkout_stale` at confirmation, the cart is kept and a fresh review is prepared.
Confirmation locks the store row for share and the setting update locks it for
update, so the two decisions serialize at the same boundary.

## Schema and release

Migration `0023` adds the fulfillment enums, store sales settings, nullable
delivery fields on quotes/orders, customer skip flags and the
`ready_for_pickup` status/command. Migration `0024` adds only defaulted tracking
columns: `stores.inventory_tracking_enabled = true`,
`stores.inventory_tracking_reviewed_at` (nullable), and
`checkout_quotes.inventory_tracking` / `orders.inventory_tracking = true`.
Existing data therefore stays tracked. Migration `0025` adds only
`stores.delivery_customer_name_requirement` with the `checkout_requirement`
enum, `NOT NULL DEFAULT 'required'`. Existing stores stay required, and an
application revision that predates the column keeps working because it neither
reads nor writes it.

Apply `0025` on Staging before shipping the application revision; the Staging
deploy workflow does not migrate data. The previous application revision remains
schema-compatible during the migration window, but after a store selects
`optional` or `hidden` it would keep requiring a name for new delivery quotes.
Rolling back the application is therefore safe for existing orders and reads but
not for new checkout under those settings; roll forward instead of dropping the
column. Do not apply a shared migration from a PR or local session.

After the first untracked order exists, the previous application revision cannot
process that order: it expects a reservation for shipping, handover, cancellation
and return. Before rolling back to the previous application revision, verify
that every store has tracking enabled, every existing order is tracked, and no
untracked quote can still be confirmed. Keep the migration columns during
application rollback.
