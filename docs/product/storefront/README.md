# Telegram storefront

Choose only the relevant reference.

- [Visual primitives](adaptive-storefront-p01-design-system.md)
- [Classic recovery](adaptive-storefront-p06-recovery.md)
- [Capability constraints](adaptive-storefront-p05-telegram-capabilities.md)
- [Cart Widget decision](adaptive-storefront-p08-cart-widget.md)
- [Product card](adaptive-product-card.md)
- [Catalog, cart and orders](p10-p11-telegram-visual.md)
- [Gallery](p10-p11-catalog-gallery-repair.md)
- [Semantic labels](semantic-labels.md)
- [Sales process and store pickup](sales-process.md)

Owner sources for deeper work are Telegram Storefront Design v2.2 and Adaptive Storefront Decisions v1.0. Use the Adaptive decisions for Classic/Smart selection and recovery. Preserve the separate cart summary, cart editor and individual product editor.

## Conversation UX — manual transfers

Keep one durable order/payment instruction message with the amount, recipient, deadline and a primary proof action. On proof entry, send only the sender-phone question, then only the screenshot/reference prompt. Retain the original payment instructions and existing direct-input compatibility. Proof acknowledgement identifies the order and pending merchant review without repeating the amount or claiming payment verification. Resume and validation remain scoped to the same buyer/order; never recreate an order for a presentation retry. Apply the same principle to new checkout prompts: one requested action, no redundant instructions, and keep durable receipts intact.
