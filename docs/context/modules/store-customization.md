# Tier 2 — Store settings, identity, preview, menu and text presets

Baseline: main `50dbcca3662429ed8f9b21251a3dde3a72228cae`. Status: routing summary; verify live behavior before claims.

## Scope and guardrails
PR #241 is merged: five presets physical/digital/courses/services/general; text-only, canonical ten keys, ar/en independently, local preview then explicit save, confirmation before replacing manual edits, revision/operationKey. No new kinds, delivery, bookings, callbacks, menu visibility/order or checkout behavior. Keep required products/cart and protected financial/actions copy.

## Tier 3 — start here in source
- `src/ui/merchant-v2/settings`
- `src/ui/merchant-v2/settings/storefront-presets.ts`
- `src/ui/merchant-v2/settings/storefront-labels-editor-v2.tsx`
- `src/shared/storefront-labels.ts`
- `src/modules/stores`
- `src/app/api/stores/[storeId]/settings`
- `src/app/[locale]/app/stores/[storeId]/settings/storefront/page.tsx`
- `src/app/[locale]/app/stores/[storeId]/preview/page.tsx`
For directory entries inspect only relevant handler/component, its domain service, and direct callers. For API folders, read route.ts for exact verbs/payload/authorization. Schema changes: inspect relevant definition in `src/db/schema.ts` and corresponding Drizzle migration only.

## Existing contracts (read only relevant sections)
- [semantic-labels.md](../../product/storefront/semantic-labels.md)
- [README.md](../../product/storefront/README.md)

## Focused acceptance and tests
- `tests/unit/merchant-v2-storefront-presets.test.ts`
- `tests/db/storefront-labels.test.ts`
- `tests/browser/merchant-v2-settings.catalog.spec.ts`
- `tests/browser/merchant-preview.catalog.spec.ts`
Check affected happy/error/retry, permission boundaries, and existing regression; use actual test scripts from package.json and Foundation CI. No heavy build on VPS. CI is not live Telegram/Android acceptance.

## Dependencies (open only if impacted)
- [storefront](storefront.md)
- [merchant-ui](merchant-ui.md)
- [catalog](catalog.md)

## Approved source sections (Tier 4 if necessary)
S02 §§8–10; S03 §10; S06 §4; #241 — [source register](../SOURCES.md).
