# Tier 2 — Deployment, database, CI, operational runbooks

Baseline: main `50dbcca3662429ed8f9b21251a3dde3a72228cae`. Status: routing summary; verify live behavior before claims.

## Scope and guardrails
Single Render Staging auto-deploy after verified CI; Production explicit exact-SHA owner approval, auto-deploy off. Migrations not applied by app build. Check ledger + grants on verified environment; never use PR credentials against live DB. Heavy jobs GitHub Actions, never VPS.

## Tier 3 — start here in source
- `.github/workflows`
- `drizzle`
- `src/db/schema.ts`
- `src/app/api/healthz/route.ts`
- `scripts/ops`
- `telegram-ingress`
For directory entries inspect only relevant handler/component, its domain service, and direct callers. For API folders, read route.ts for exact verbs/payload/authorization. Schema changes: inspect relevant definition in `src/db/schema.ts` and corresponding Drizzle migration only.

## Existing contracts (read only relevant sections)
- [release-policy.md](../../operations/release-policy.md)
- [render-staging.md](../../operations/render-staging.md)
- [production-edge.md](../../operations/production-edge.md)

## Focused acceptance and tests
- `tests/architecture.test.mjs`
Check affected happy/error/retry, permission boundaries, and existing regression; use actual test scripts from package.json and Foundation CI. No heavy build on VPS. CI is not live Telegram/Android acceptance.

## Dependencies (open only if impacted)
- [auth](auth.md)
- [founder](founder.md)
- [telegram-linking](telegram-linking.md)

## Approved source sections (Tier 4 if necessary)
S05 §§9–11; S09 historical only; binding repo policy — [source register](../SOURCES.md).
