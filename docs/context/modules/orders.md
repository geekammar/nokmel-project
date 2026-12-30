# Tier 2 — Orders, checkout, inventory

Baseline: main `50dbcca3662429ed8f9b21251a3dde3a72228cae`. Status: routing summary; verify live behavior before claims.

## Scope and guardrails
Server calculates quotes; confirmation is idempotent and respects intake/lifecycle; immutable line snapshots, reservation and status transitions; payment and fulfillment separate. Historical controlled COD is not normal Discovery checkout.

## Tier 3 — start here in source
- `src/modules/orders`
- `src/modules/checkout`
- `src/modules/inventory`
- `src/modules/controlled-cod`
- `src/ui/merchant-v2/orders`
- `src/app/api/stores/[storeId]/orders`
- `src/modules/checkout/sales-policy.ts`
For directory entries inspect only relevant handler/component, its domain service, and direct callers. For API folders, read route.ts for exact verbs/payload/authorization. Schema changes: inspect relevant definition in `src/db/schema.ts` and corresponding Drizzle migration only.

## Existing contracts (read only relevant sections)
- [sales-process.md](../../product/storefront/sales-process.md)
- [discovery-runtime-checkout-and-conversations.md](../../operations/discovery-runtime-checkout-and-conversations.md)
- [md2-product-order-snapshots.md](../../operations/md2-product-order-snapshots.md)

## Focused acceptance and tests
- `tests/db/checkout.test.ts`
- `tests/db/orders.test.ts`
- `tests/unit/orders.test.ts`
- `tests/browser/merchant-v2-orders.catalog.spec.ts`
Check affected happy/error/retry, permission boundaries, and existing regression; use actual test scripts from package.json and Foundation CI. No heavy build on VPS. CI is not live Telegram/Android acceptance.

## Dependencies (open only if impacted)
- [catalog](catalog.md)
- [payments-shipping](payments-shipping.md)
- [storefront](storefront.md)
- [auth](auth.md)

## Approved source sections (Tier 4 if necessary)
S04 §§7,9D–9G; S05 §4; S02 §6 — [source register](../SOURCES.md).
