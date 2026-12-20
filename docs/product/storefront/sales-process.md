# Sales process and store pickup

Batch 03 adds one fulfillment method per store: `delivery` (the default for
existing stores) or `pickup`. `src/modules/checkout/sales-policy.ts` is the
single decision used by checkout steps, quote validation, pricing and
confirmation. SHIP-V1 consolidates the merchant configuration into one
**Shipping & Fulfillment** settings page (`/settings/shipping`), with
`src/modules/stores/update-shipping-fulfillment.ts` as the single canonical
writer for fulfillment and shipping pricing.

## Merchant settings navigation

- **Shipping & Fulfillment** (`/settings/shipping`) owns: the fulfillment
  method, pickup instructions and pickup customer-field rules, the delivery
  pricing mode (free / fixed / by area), the fixed fee, the Other-area policy
  and, for area pricing, the shipping groups. Pickup hides every delivery-only
  control; saved groups and fees are kept when switching modes.
- **Sales process & fulfillment** (`/settings/fulfillment`) keeps the delivery
  customer-name requirement, quantity selection and inventory tracking, and
  shows a read-only fulfillment summary linking to the canonical page.
- **Storefront settings** no longer edit shipping pricing; the legacy
  "Telegram shipping pricing" selector and the separate Other-area fee form
  are removed. The settings hub always lists Shipping & Fulfillment and
  summarizes the current method and pricing.

## Delivery pricing modes

Delivery stores choose exactly one of:

1. **Free shipping** — an explicit zero fee. The buyer never sees a zone step
   and enters the complete delivery address directly. New delivery stores
   default to this mode through a valid zero-fee flat-rate row (never NULL or
   missing configuration).
2. **Fixed shipping fee** — one non-negative fee for every address. No zone
   step; the fee is part of the authoritative quote and the reviewed total.
3. **Shipping fee by area** — merchant-defined groups (the existing
   `store_shipping_zones` rows) plus the always-visible Other-area choice.

Free and fixed share the existing storage: a synthetic `flat_rate = true`
zone pointed to by `stores.telegram_default_zone_id`. That synthetic row is
never presented to buyers as a geographical group (it is excluded from every
buyer-facing group listing). A store default pointing at a regular
group is shown as area pricing with the selected group, never as a flat rate.
For these stores the existing buyer checkout still uses that group. The
merchant may explicitly switch to buyer-selected areas, or switch to a flat
price. Editing another setting keeps the group pointer and its live fee.
A missing or disabled default is shown as unavailable, never as free.

Switching modes never deletes groups or the saved Other-area policy. A NULL
fee always keeps its conservative meaning (no confirmed coverage / shipping
inquiry) and is never inferred as free shipping. Newly created stores receive
an explicit zero Other-area fee inside the store-creation transaction, which
is what distinguishes them from historical stores where NULL means inquiry;
no existing NULL value is ever backfilled.

## Shipping groups and destination conflicts

Groups reuse `store_shipping_zones` with one fee and one or more destinations
per group, edited through a compact tag editor. Active groups may not share a
destination for the same store:

- Destinations are normalized (NFKC, Arabic diacritics and letter variants
  أإآٱ→ا, ى→ي, ة→ه, the definite-article prefix, casing and whitespace) with
  the same canonical function the buyer-side zone search uses. Normalization
  never resolves geographic aliases, translations or hierarchy, and no
  geocoding exists.
- Duplicates within one group collapse to the first spelling.
- Server-side checks run for create, edit and reactivation, serialized by a
  per-store advisory lock so concurrent writes cannot bypass the invariant.
  Edits that omit `destinations` preserve the stored list, and the check
  always validates the EFFECTIVE resulting destinations — never an empty
  placeholder — covering every active group of the store regardless of row
  count, so no historical group is ever inaccessible.
- A conflict rejects with `shipping_destination_conflict` naming the
  destination and the conflicting group. Pre-existing (legacy) overlaps are
  surfaced non-destructively on the page and are resolved by editing or
  disabling one of the involved groups — nothing is deleted or reassigned.

The Telegram area chooser renders inside an explicit text budget (3,700
characters) below the 3,800-character delivery cap, so the final delivered
message never suffers a mid-line cut: every displayed group keeps its
name+fee line aligned with its button, destination details are shortened
gracefully from the end of the list with a "+N more" marker and the search
hint, and search still discovers any covered destination beyond the
abbreviated list.

## Other-area policy

The Other-area choice is always shown during area selection, including after
an empty search or a truncated list. The merchant picks one of:

- **Free shipping** (`other_area_shipping_fee_minor = 0`).
- **Fixed fee** (positive value).
- **Ask about availability** (NULL): the buyer is offered the existing
  cart-context shipping inquiry instead of a payable quote; conversations
  disabled shows the actionable unavailability explanation. A NULL fee can
  never produce a quote, order or reservation.

## Delivery checkout journey

The address-first order is: area choice (only in area mode) → one complete
delivery address → customer name (per requirement) → contact phone → payment
method → review and confirm. Free and fixed modes skip only the area choice.
Pickup has no zone step, no Other-area option and no address prompt, and keeps
its manual-wallet-only payment rule. The review shows the products subtotal,
the shipping fee (or Free shipping), the final payable total, the selected
group or Other area, the address or pickup information, the customer details
and the payment method; every payable total is re-fenced server-side.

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

The Shipping & Fulfillment save uses store write permission, the shared settings
revision and an operation key. Saving pickup without a ready wallet is rejected.
If the wallet is disabled later, new pickup quotes fail with a clear buyer notice
while existing orders keep their snapshot and remain processable. The canonical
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
reads nor writes it. Migration `0033` adds `stores.other_area_shipping_fee_minor`
and the `other_area_selected` flags and constraints documented in
[release policy](../operations/release-policy.md).

SHIP-V1 adds **no new migration**: free, fixed and area pricing reuse the
existing flat-rate zone row, `telegram_default_zone_id` and
`other_area_shipping_fee_minor` semantics (0 = explicit free, positive =
authoritative fee, NULL = no confirmed coverage). The repository journal
stays at `0033`.

Apply `0025` and `0033` on Staging before shipping the application revision;
the Staging deploy workflow does not migrate data. The previous application
revision remains schema-compatible during the migration window, but after a
store selects `optional` or `hidden` it would keep requiring a name for new
delivery quotes. Rolling back the application is therefore safe for existing
orders and reads but not for new checkout under those settings; roll forward
instead of dropping the columns. Do not apply a shared migration from a PR or
local session.

After the first untracked order exists, the previous application revision cannot
process that order: it expects a reservation for shipping, handover, cancellation
and return. Before rolling back to the previous application revision, verify
that every store has tracking enabled, every existing order is tracked, and no
untracked quote can still be confirmed. Keep the migration columns during
application rollback.

## Future extension points (not implemented)

Weight- or distance-based pricing, carrier integrations, geocoding or a national
address database, free-shipping thresholds and buyer-selected multi-method
fulfillment remain out of scope. The pricing modes above are the only supported
surfaces; do not add parallel shipping engines.
