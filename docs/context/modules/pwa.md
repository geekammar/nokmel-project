# Tier 2 — Installed Merchant PWA, offline/session/recovery

Baseline: main `50dbcca3662429ed8f9b21251a3dde3a72228cae`. Status: routing summary; verify live behavior before claims.

## Scope and guardrails
Same app/authorization, install optional, stable manifest and icons, safe scope/deep links, network-only private data, no mutation auto-replay, preserve drafts on transient foreground failure (#242), deny on auth denial. Device acceptance differs from CI.

## Tier 3 — start here in source
- `src/app/[locale]/app/manifest.webmanifest/route.ts`
- `src/app/[locale]/app/shortcuts`
- `public/merchant-install`
- `src/ui/merchant-v2`
- `src/app/api/auth/merchant-access/route.ts`
For directory entries inspect only relevant handler/component, its domain service, and direct callers. For API folders, read route.ts for exact verbs/payload/authorization. Schema changes: inspect relevant definition in `src/db/schema.ts` and corresponding Drizzle migration only.

## Existing contracts (read only relevant sections)
- [merchant-install.md](../../features/merchant-install.md)
- [pwa-conformance-audit-2026-12-23.md](../../operations/pwa-conformance-audit-2026-12-23.md)
- [merchant-mobile-first.md](../../product/merchant-mobile-first.md)

## Focused acceptance and tests
- `tests/browser/merchant-install.catalog.spec.ts`
- `tests/browser/store-access-recovery.catalog.spec.ts`
- `tests/unit/merchant-resume.test.ts`
- `tests/unit/merchant-deployment-revision.test.ts`
Check affected happy/error/retry, permission boundaries, and existing regression; use actual test scripts from package.json and Foundation CI. No heavy build on VPS. CI is not live Telegram/Android acceptance.

## Dependencies (open only if impacted)
- [auth](auth.md)
- [merchant-ui](merchant-ui.md)

## Approved source sections (Tier 4 if necessary)
S01 §§2–3,9; S02 §12; #242 — [source register](../SOURCES.md).
