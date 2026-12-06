# Two-way conversations

Main at cf3c95d includes PR #75 immediate initial dispatch and PR #76 scoped prompts and shopping recovery. Migration 0021 adds prompt session data. Verify the live ledger and deployed SHA independently.

Read the [feature specification](NOKMEL_TWO_WAY_CUSTOMER_CONVERSATIONS_SPEC_v1.0_2026-12-05.md) for product scope, the [core contract](NOKMEL_CONVERSATIONS_CORE_CONTRACT.md) for persistence and the [Telegram contract](NOKMEL_CONVERSATIONS_TELEGRAM_CONTRACT.md) for pairing and delivery. For prompts, copy and navigation see the [UX refinement](ux-refinement.md). The original handoffs predate PR #76. Verify the current implementation before using their proposed details.

Start with relay-prompts.ts and relay-ingress.ts for prompt lifecycle, relay-feedback.ts for confirmations, and relay-worker.ts for dispatch. Keep one cancellable prompt, preserve commerce input priority and native reply mappings, and resume the valid shopping context. Home Contact Us remains external. Product, cart, order and catalog inquiry routes can start internal conversations.

The inbox retains inquiries. Prefer a reachable, tested and consented Notification Bot, then an eligible verified Store Bot fallback with explicit consent. Keep unknown delivery distinct and avoid automatic fallback on ambiguous outcomes. Dashboard replies use the buyer Store Bot route. The wildcard store allowlist applies only to explicitly enabled Vercel Preview.
