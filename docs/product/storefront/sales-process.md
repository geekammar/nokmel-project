# Sales process and store pickup

Batch 03 adds one fulfillment method per store: `delivery` (the default for
existing stores) or `pickup`. `src/modules/checkout/sales-policy.ts` is the
single decision used by checkout steps, quote validation, pricing and
confirmation.

## Delivery

Delivery keeps the existing address, zone, shipping fee, COD and manual wallet
journey. Customer name and contact phone remain required. Historical quotes and
orders without the new columns migrate with `fulfillment_method = delivery`,
empty pickup instructions and the original address/zone snapshots intact.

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

Quotes snapshot fulfillment, pickup instructions, customer requirements and the
quantity limit. Confirmation compares those sale rules, the chosen payment method,
the cart and current price/stock. Any material change invalidates the quote, keeps
the cart, and the Telegram route immediately prepares a fresh review. Label-only
storefront changes do not invalidate a quote.

Pickup reserves stock at order creation and consumes the reservation at handover
(`collect`). Cancellation before handover releases it. Delivery still consumes at
`ship`. Payment status remains separate from fulfillment, so a pickup handover
does not rewrite a verified wallet payment.

## Schema and release

Migration `0023` adds the fulfillment enums, store sales settings, nullable
delivery fields on quotes/orders, customer skip flags and the
`ready_for_pickup` status/command. New columns are nullable or have defaults so
the application revision that is live before this batch can still read and write
the schema during the migration window. Apply `0023` on Staging before shipping
the application revision; the Staging deploy workflow does not migrate data.
