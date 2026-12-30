# Tier 2 — Products, categories, gallery, media

Baseline: main `50dbcca3662429ed8f9b21251a3dde3a72228cae`. Status: routing summary; verify live behavior before claims.

## Scope and guardrails
One authored product name/description rather than forced dual-language input; keep UI bilingual. Preserve publication, gallery attachment, store isolation and historical order snapshots; validate media ownership and retry identity.

## Tier 3 — start here in source
- `src/modules/catalog`
- `src/modules/media`
- `src/modules/inventory`
- `src/ui/merchant-v2/catalog`
- `src/app/api/stores/[storeId]/products`
- `src/app/api/stores/[storeId]/categories`
- `src/app/api/stores/[storeId]/media`
- `src/app/api/media/[mediaId]/route.ts`
For directory entries inspect only relevant handler/component, its domain service, and direct callers. For API folders, read route.ts for exact verbs/payload/authorization. Schema changes: inspect relevant definition in `src/db/schema.ts` and corresponding Drizzle migration only.

## Existing contracts (read only relevant sections)
- [p10-p11-catalog-gallery-repair.md](../../product/storefront/p10-p11-catalog-gallery-repair.md)
- [md2-product-order-snapshots.md](../../operations/md2-product-order-snapshots.md)

## Focused acceptance and tests
- `tests/db/catalog-routes.test.ts`
- `tests/db/catalog.test.ts`
- `tests/browser/merchant-v2-catalog.catalog.spec.ts`
- `tests/browser/product-gallery.catalog.spec.ts`
Check affected happy/error/retry, permission boundaries, and existing regression; use actual test scripts from package.json and Foundation CI. No heavy build on VPS. CI is not live Telegram/Android acceptance.

## Dependencies (open only if impacted)
- [store-customization](store-customization.md)
- [orders](orders.md)
- [storefront](storefront.md)

## Approved source sections (Tier 4 if necessary)
S02 §5; S03 §4; S04 §7 — [source register](../SOURCES.md).
