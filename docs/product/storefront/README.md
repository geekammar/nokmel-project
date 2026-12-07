# Telegram storefront

Choose only the relevant reference.

- [Visual primitives](adaptive-storefront-p01-design-system.md)
- [Classic recovery](adaptive-storefront-p06-recovery.md)
- [Capability constraints](adaptive-storefront-p05-telegram-capabilities.md)
- [Cart Widget decision](adaptive-storefront-p08-cart-widget.md)
- [Product card](adaptive-product-card.md)
- [Catalog, cart and orders](p10-p11-telegram-visual.md)
- [Gallery](p10-p11-catalog-gallery-repair.md)

Owner sources for deeper work are Telegram Storefront Design v2.2 and Adaptive Storefront Decisions v1.0. Use the Adaptive decisions for Classic/Smart selection and recovery. Preserve the separate cart summary, cart editor and individual product editor.

## Semantic label overrides

`src/shared/storefront-labels.ts` is the fixed key registry and resolver. The
store stores only per-language overrides in `stores.storefront_label_overrides`
(JSONB); blank values, defaults and invalid keys are not persisted. The resolver
selects the store value for the current language and otherwise falls back to the
Nokmel registry value. Label text is presentation-only: callbacks, routes,
Action IDs, prices, permissions and checkout state never depend on it.

The merchant editor writes Arabic and English separately, previews the draft
locally for home, product and cart, and saves explicitly with the existing
settings revision check. Protected navigation, payment, confirmation,
quantity, availability and error copy stays in the Nokmel dictionaries.
