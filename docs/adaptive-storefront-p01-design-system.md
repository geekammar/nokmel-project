# P01 — Telegram storefront design system

## Shared contract

- The same `ChannelView` models serve every plan, including Starter. Product views use the buyer catalog's localized title, minor-unit price, category, description and availability, plus the existing gallery and cart context. Cart and checkout use server-provided quantities, totals, available methods and quote snapshots. Commerce services own price, stock, cart edits, checkout, orders and durable receipts.
- `formatChannelPrice` is the storefront display rule for the current EGP-only contract (100 minor units per pound). It uses grouped Latin digits, up to two fraction digits, and the existing currency suffix. Examples: `0 EGP`, `3,200 EGP`, `3,200 ج.م`, `3,200.5 ج.م`, `3,200.05 EGP`. Directional isolation keeps the amount and suffix together in mixed Arabic/Latin lines.
- Existing callback actions carry the same identifiers, revisions and parameters. The shared keyboard mapping marks primary actions (e.g. Add to cart, Continue to checkout), secondary actions (Ask seller, edit details), navigation (Back, Next image), destructive actions (Remove), and informational actions (My orders, Refresh status). Telegram draws the controls in the client theme; labels and symbols carry meaning independently of color.

## Renderer constraints

- **Classic (Native)** is the complete purchase path and the default when capability is unknown. The product title and price are consecutive bold lines in native text or a photo caption, followed by the existing product details and availability. Plain text reads in the same order. Telegram offsets and lengths count UTF-16 code units. Truncation uses grapheme boundaries, and delivery shifts the spans after any notice and keeps them when a photo falls back to text.
- **Rich** retains the existing section order, escaped HTML, gallery and keyboard. It uses the shared price text. Rich product layout, long-copy handling, recovery and rollout belong to P07.
- **Widget** remains an optional enhancement; a cart Widget depends on compatibility and independent recovery. The existing product quantity Widget uses the same amount display rules and client theme; its server-validated quantity request is unchanged. Classic keeps its own purchase controls.

The full Product/Card redesign, long carts, recovery, compatibility acceptance and renderer rollout are handled in later batches.
