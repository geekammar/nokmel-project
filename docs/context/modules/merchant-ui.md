# Tier 2 — Merchant shell, home, navigation, guided setup

Baseline: main `50dbcca3662429ed8f9b21251a3dde3a72228cae`. Status: routing summary; verify live behavior before claims.

## Scope and guardrails
Mobile-first exception/next-action home; server-derived eligibility; AR/EN, RTL/LTR, System/Light/Dark; no domain writes in presentation components. V2 replaces old visual design, not commerce contracts. Guided setup #241 already merged.

## Tier 3 — start here in source
- `src/ui/merchant-v2/shell`
- `src/ui/merchant-v2/home`
- `src/ui/merchant-v2/components`
- `src/i18n`
- `src/app/[locale]/app/stores/[storeId]/page.tsx`
For directory entries inspect only relevant handler/component, its domain service, and direct callers. For API folders, read route.ts for exact verbs/payload/authorization. Schema changes: inspect relevant definition in `src/db/schema.ts` and corresponding Drizzle migration only.

## Existing contracts (read only relevant sections)
- [dashboard-foundation.md](../../features/dashboard-foundation.md)
- [merchant-mobile-first.md](../../product/merchant-mobile-first.md)

## Focused acceptance and tests
- `tests/unit/merchant-v2.test.tsx`
- `tests/browser/merchant-v2-08a-audit.catalog.spec.ts`
Check affected happy/error/retry, permission boundaries, and existing regression; use actual test scripts from package.json and Foundation CI. No heavy build on VPS. CI is not live Telegram/Android acceptance.

## Dependencies (open only if impacted)
- [auth](auth.md)
- [pwa](pwa.md)
- [store-customization](store-customization.md)

## Approved source sections (Tier 4 if necessary)
S02 §§3–4,13,16; S01 §2 — [source register](../SOURCES.md).
