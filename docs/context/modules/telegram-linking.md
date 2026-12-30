# Tier 2 — Managed Store Bot identity/linking, provider ingress

Baseline: main `50dbcca3662429ed8f9b21251a3dde3a72228cae`. Status: routing summary; verify live behavior before claims.

## Scope and guardrails
Store bot identity independent of assistant; verify actor, owner, enrollment and provider claims; no token exposure, no blind retries/provider changes on status. #243 is active draft, not released; do not edit its branch or files without coordination.

## Tier 3 — start here in source
- `src/modules/channels`
- `src/modules/managed-bot-enrollment`
- `src/ui/merchant-v2/telegram`
- `src/app/api/stores/[storeId]/managed-bots/[purpose]/route.ts`
- `src/app/api/stores/[storeId]/channel`
- `src/app/api/channels/managed/telegram/[purpose]/webhook/route.ts`
- `telegram-ingress`
For directory entries inspect only relevant handler/component, its domain service, and direct callers. For API folders, read route.ts for exact verbs/payload/authorization. Schema changes: inspect relevant definition in `src/db/schema.ts` and corresponding Drizzle migration only.

## Existing contracts (read only relevant sections)
- [render-staging-managed-bots.md](../../operations/render-staging-managed-bots.md)
- [release-policy.md](../../operations/release-policy.md)

## Focused acceptance and tests
- `tests/unit/telegram-bot-link.test.ts`
- `tests/unit/telegram-manager.test.ts`
- `tests/browser/merchant-v2-telegram.catalog.spec.ts`
Check affected happy/error/retry, permission boundaries, and existing regression; use actual test scripts from package.json and Foundation CI. No heavy build on VPS. CI is not live Telegram/Android acceptance.

## Dependencies (open only if impacted)
- [auth](auth.md)
- [assistant](assistant.md)
- [storefront](storefront.md)
- [infra](infra.md)

## Approved source sections (Tier 4 if necessary)
S04 §9A; S05 §§3,7; #243 — [source register](../SOURCES.md).
