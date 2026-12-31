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

## Managed-bot recovery

When Telegram creates a managed bot under a changed username, use the existing recovery action with its exact current username (including the `bot` suffix), then regenerate only that bot's token in BotFather to trigger a fresh manager-authenticated update. Do not share tokens or create another bot. Recovery preserves the original enrolled owner, store and purpose; the authenticated update must prove the exact username and numeric child identity. Discovery Production can recover an identity-free failed storefront link only when it has no prior verification or activation, provider claim, or live child-link attempt. Existing linked identities and claims remain protected. Complete the usual child confirmation deep link after provisioning.


When the exact username is reserved by a revoked, never-provisioned historical attempt of the same Production Discovery store, manager, purpose and enrolled Telegram owner, keep the historical child's numeric identity and reservation intact. An explicit recovery request is pending until a newer manager-authenticated update proves that same child ID, username and owner. Only then restore the canonical attempt, supersede the empty one, and require normal provisioning and child confirmation. Never reclaim a previously confirmed, claimed, or differently owned bot. Colliding historical and live usernames outside this scope return a conflict rather than an unexpected error.

### Known-bot self-service recovery

For a unique previously authenticated, never-provisioned and revoked child in the same Discovery store/owner/manager/purpose, the dashboard offers **Resume linking the existing bot** without a username or credential entry. Status remains read-only and cannot refresh tokens. An explicit owner-authorized `recover-known` request arms that exact historical identity, verifies that the current manager can fetch its token and that the child identity matches with no existing remote webhook, rechecks eligibility and records a durable one-shot refresh request before calling Telegram's `replaceManagedBotToken`. The response is never identity proof; only a newer authenticated exact manager event can restore the canonical attempt, after which ordinary provisioning and owner child confirmation remain required. Never automatically retry token refresh after an ambiguous outcome, on page load, or on status polling. The access token is not exposed or persisted during preflight. The old row and its globally unique reservation remain intact until authenticated proof. No claim, role or previously verified connection can be reclaimed by this route.

Scope: storefront and merchant assistant under Discovery only, with no existing target or an identity-free, never-activated Production linking target, and no live child-link proof. Stage accepts fresh targets only for historical recovery, preserving its restricted identity-column grants. Stage transport permits only exact historical manager preflight/refresh calls and child identity/webhook-info reads under the pending marker, not ordinary child traffic. The manual exact-username/owner update path remains a fallback for ambiguous or unknown child identities; no ability to look up arbitrary Telegram usernames is assumed. Actual provider-generated update delivery must be verified in an isolated live test before Production approval; CI only proves synthetic behavior. The :requested suffix is a durable mutation fence; never remove it manually, including after timeout or rollback. No schema or ACL change.
