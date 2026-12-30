# Tier 2 — Wallet, COD, manual payments, shipping

Baseline: main `50dbcca3662429ed8f9b21251a3dde3a72228cae`. Status: routing summary; verify live behavior before claims.

## Scope and guardrails
Manual payment evidence is not automatic settlement; retain explicit review and audit. Shipping writer canonical: free/fixed/area-based, Other-area fee semantics, no overlapping active normalized destinations; delivery contact/address requirements remain.

## Tier 3 — start here in source
- `src/modules/payments`
- `src/modules/stores`
- `src/modules/stores/update-shipping-fulfillment.ts`
- `src/ui/merchant-v2/payments`
- `src/ui/merchant-v2/shipping`
- `src/app/api/stores/[storeId]/wallet`
- `src/app/api/stores/[storeId]/cash-on-delivery`
- `src/app/api/stores/[storeId]/shipping-fulfillment`
- `src/app/api/stores/[storeId]/zones`
- `src/app/api/stores/[storeId]/orders/[orderId]/payment/review`
For directory entries inspect only relevant handler/component, its domain service, and direct callers. For API folders, read route.ts for exact verbs/payload/authorization. Schema changes: inspect relevant definition in `src/db/schema.ts` and corresponding Drizzle migration only.

## Existing contracts (read only relevant sections)
- [sales-process.md](../../product/storefront/sales-process.md)
- [architecture.md](../../architecture.md)

## Focused acceptance and tests
- `tests/db/payments.test.ts`
- `tests/db/shipping-fulfillment.test.ts`
- `tests/db/shipping-zones-conflict.test.ts`
- `tests/browser/merchant-v2-payments-shipping.catalog.spec.ts`
Check affected happy/error/retry, permission boundaries, and existing regression; use actual test scripts from package.json and Foundation CI. No heavy build on VPS. CI is not live Telegram/Android acceptance.

## Dependencies (open only if impacted)
- [orders](orders.md)
- [store-customization](store-customization.md)

## Approved source sections (Tier 4 if necessary)
S02 §§6,9; S04 §§6–7; S05 §4 — [source register](../SOURCES.md).
