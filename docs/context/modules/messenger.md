# Tier 2 — Meta Messenger research / future channel

Baseline: main `50dbcca3662429ed8f9b21251a3dde3a72228cae`. Status: routing summary; verify live behavior before claims.

## Scope and guardrails
Research only; no approval, provider integration or release claimed. User intends responses to inbound interactions inside the permitted 24-hour window, one Telegram notification bot only; merchant connection should be low-friction. Reuse channel-independent core, verify current Meta permissions/review/terms before implementation.

## Tier 3 — start here in source
- `src/modules/channels`
- `src/modules/conversations`
- `src/modules/checkout`
- `src/modules/notifications`
For directory entries inspect only relevant handler/component, its domain service, and direct callers. For API folders, read route.ts for exact verbs/payload/authorization. Schema changes: inspect relevant definition in `src/db/schema.ts` and corresponding Drizzle migration only.

## Existing contracts (read only relevant sections)
- [architecture.md](../../architecture.md)
- [README.md](../../features/conversations/README.md)

## Focused acceptance and tests
- Research: no implementation test suite asserted; define acceptance only after approvals and architecture review.
Check affected happy/error/retry, permission boundaries, and existing regression; use actual test scripts from package.json and Foundation CI. No heavy build on VPS. CI is not live Telegram/Android acceptance.

## Dependencies (open only if impacted)
- [storefront](storefront.md)
- [conversations](conversations.md)
- [assistant](assistant.md)
- [auth](auth.md)

## Approved source sections (Tier 4 if necessary)
S04 §3 Phase 4; later owner research request — [source register](../SOURCES.md).
