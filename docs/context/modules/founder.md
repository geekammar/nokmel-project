# Tier 2 — Founder console, merchant discovery and administrative controls

Baseline: main `50dbcca3662429ed8f9b21251a3dde3a72228cae`. Status: routing summary; verify live behavior before claims.

## Scope and guardrails
Founder-only discovery is separate from store creation; require appropriate MFA/CSRF/authorization and atomic audit on privileged actions. Pause/resume/intake revisions must fence checkout; do not impose historic temporary approvals on every normal Discovery operation.

## Tier 3 — start here in source
- `src/app/[locale]/admin`
- `src/app/api/admin`
- `src/modules/founder-store-control`
- `src/modules/founder-read-projections`
- `src/modules/merchant-discovery`
- `src/modules/administrative-audit`
For directory entries inspect only relevant handler/component, its domain service, and direct callers. For API folders, read route.ts for exact verbs/payload/authorization. Schema changes: inspect relevant definition in `src/db/schema.ts` and corresponding Drizzle migration only.

## Existing contracts (read only relevant sections)
- [merchant-discovery.md](../../features/merchant-discovery.md)
- [founder-mfa.md](../../operations/founder-mfa.md)
- [founder-audit-read.md](../../operations/founder-audit-read.md)
- [production-discovery-pilot.md](../../operations/production-discovery-pilot.md)

## Focused acceptance and tests
- `tests/db/founder-mfa.test.ts`
- `tests/db/founder-read-projections.test.ts`
- `tests/db/store-control.test.ts`
- `tests/browser/founder-console.ts`
Check affected happy/error/retry, permission boundaries, and existing regression; use actual test scripts from package.json and Foundation CI. No heavy build on VPS. CI is not live Telegram/Android acceptance.

## Dependencies (open only if impacted)
- [auth](auth.md)
- [orders](orders.md)
- [infra](infra.md)

## Approved source sections (Tier 4 if necessary)
S04 §9; S05 §§3–4; repository release policy — [source register](../SOURCES.md).
