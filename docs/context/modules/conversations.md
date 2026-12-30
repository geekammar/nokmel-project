# Tier 2 — Two-way human buyer/merchant conversations

Baseline: main `50dbcca3662429ed8f9b21251a3dde3a72228cae`. Status: routing summary; verify live behavior before claims.

## Scope and guardrails
Persistent scoped text threads, native reply first, explicit reply anchor, authorized merchant identity; assistant or verified store-bot fallback or dashboard; not global last-customer routing. Preserve commerce context; do not promise delivery before evidence. No CRM/attachments/AI scope expansion.

## Tier 3 — start here in source
- `src/modules/conversations`
- `src/modules/channels/conversations`
- `src/ui/merchant-v2/conversations`
- `src/app/api/stores/[storeId]/conversations`
For directory entries inspect only relevant handler/component, its domain service, and direct callers. For API folders, read route.ts for exact verbs/payload/authorization. Schema changes: inspect relevant definition in `src/db/schema.ts` and corresponding Drizzle migration only.

## Existing contracts (read only relevant sections)
- [README.md](../../features/conversations/README.md)
- [NOKMEL_CONVERSATIONS_CORE_CONTRACT.md](../../features/conversations/NOKMEL_CONVERSATIONS_CORE_CONTRACT.md)
- [NOKMEL_CONVERSATIONS_TELEGRAM_CONTRACT.md](../../features/conversations/NOKMEL_CONVERSATIONS_TELEGRAM_CONTRACT.md)

## Focused acceptance and tests
- `tests/db/conversations.test.ts`
- `tests/db/conversation-relay.test.ts`
- `tests/browser/merchant-v2-conversations.spec.ts`
Check affected happy/error/retry, permission boundaries, and existing regression; use actual test scripts from package.json and Foundation CI. No heavy build on VPS. CI is not live Telegram/Android acceptance.

## Dependencies (open only if impacted)
- [storefront](storefront.md)
- [assistant](assistant.md)
- [auth](auth.md)

## Approved source sections (Tier 4 if necessary)
S08 §§1–8 supersedes older one-way/no-inbox constraints — [source register](../SOURCES.md).
