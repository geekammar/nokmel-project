# Two-way conversations

Main at cf3c95d includes PR #75 immediate initial dispatch and PR #76 scoped prompts and shopping recovery. Migration 0021 adds prompt session data. Verify the live ledger and deployed SHA independently.

Read the [feature specification](NOKMEL_TWO_WAY_CUSTOMER_CONVERSATIONS_SPEC_v1.0_2026-12-05.md) for product scope, the [core contract](NOKMEL_CONVERSATIONS_CORE_CONTRACT.md) for persistence and the [Telegram contract](NOKMEL_CONVERSATIONS_TELEGRAM_CONTRACT.md) for pairing and delivery. For prompts, copy and navigation see the [UX refinement](ux-refinement.md). The original handoffs predate PR #76. Verify the current implementation before using their proposed details.

Start with relay-prompts.ts and relay-ingress.ts for prompt lifecycle, relay-feedback.ts for confirmations, and relay-worker.ts for dispatch. Keep one cancellable prompt, preserve commerce input priority and native reply mappings, and resume the valid shopping context. Home Contact Us remains external. Product, cart, order and catalog inquiry routes can start internal conversations.

Inbox rows and thread headings display the same short store-buyer reference alongside a name or the localized customer fallback. The reference comes from the internal buyer UUID, not a Telegram identifier; it is a visual aid, not a lookup or authorization key.

The inbox retains inquiries. Prefer a reachable, tested and consented Notification Bot, then an eligible verified Store Bot fallback with explicit consent. Keep unknown delivery distinct and avoid automatic fallback on ambiguous outcomes. Dashboard replies use the buyer Store Bot route. The wildcard store allowlist applies only to explicitly enabled Vercel Preview.

The Merchant Assistant card (Telegram settings) states the server-computed conversation destination and offers one explicit action, «Enable customer conversations on my assistant». The action records combined receive/reply consent by reusing the owner's existing verified link and the current activation test evidence (`registerExistingOwnerProof`); it never creates a binding without explicit consent and never starts a new Telegram linking journey on its own. An operationally connected and tested assistant is not a conversation destination until that consent exists. The legacy stores `inquiry_recipient` setting remains a one-way Ask Seller/contact destination only and never indicates conversation readiness.

`loadConversationRouteReadiness` exposes per-endpoint `reuseAvailable` (current owner evidence for one-action consent) when called with the owner user id; the pairing write still rechecks ownership, activation, membership, account and consent under lock.
