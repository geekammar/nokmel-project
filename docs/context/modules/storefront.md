# Tier 2 — Buyer Telegram shopping, Classic/Smart, cart, recovery

Baseline: main `50dbcca3662429ed8f9b21251a3dde3a72228cae`. Status: routing summary; verify live behavior before claims.

## Scope and guardrails
Edit-first, buttons-first, permanent receipts separate, keep cart/context; Classic safe fallback when Rich/Smart unsupported, use actual eligibility. No buyer account/LLM/Mini App requirement for Starter. Preserve explicit final confirmation and support access.

## Tier 3 — start here in source
- `src/modules/channels/render-telegram.ts`
- `src/modules/channels/render-rich.ts`
- `src/modules/channels/quantity-widget.ts`
- `src/modules/channels/storefront-presentation.ts`
- `src/modules/channels/webhook.ts`
- `src/modules/channels/buyer-session.ts`
- `src/app/api/channels/telegram/[connectionId]/webhook/route.ts`
For directory entries inspect only relevant handler/component, its domain service, and direct callers. For API folders, read route.ts for exact verbs/payload/authorization. Schema changes: inspect relevant definition in `src/db/schema.ts` and corresponding Drizzle migration only.

## Existing contracts (read only relevant sections)
- [README.md](../../product/storefront/README.md)
- [adaptive-storefront-p06-recovery.md](../../product/storefront/adaptive-storefront-p06-recovery.md)
- [adaptive-storefront-p08-cart-widget.md](../../product/storefront/adaptive-storefront-p08-cart-widget.md)

## Focused acceptance and tests
- `tests/db/checkout.test.ts`
- `tests/unit/storefront-labels.test.ts`
- `tests/unit/telegram-ingress.test.ts`
Check affected happy/error/retry, permission boundaries, and existing regression; use actual test scripts from package.json and Foundation CI. No heavy build on VPS. CI is not live Telegram/Android acceptance.

## Dependencies (open only if impacted)
- [orders](orders.md)
- [catalog](catalog.md)
- [conversations](conversations.md)
- [store-customization](store-customization.md)
- [telegram-linking](telegram-linking.md)

## Approved source sections (Tier 4 if necessary)
S03 §§5–12; S06 §§3–25; S10 §§3–8 — [source register](../SOURCES.md).
