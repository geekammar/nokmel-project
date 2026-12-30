# Tier 2 — Merchant Assistant and notification delivery/recovery

Baseline: main `50dbcca3662429ed8f9b21251a3dde3a72228cae`. Status: routing summary; verify live behavior before claims.

## Scope and guardrails
Persist intent transactionally and dispatch separately; distinguish unknown delivery and explicit recovery. Separate identity, readiness, consent and delivery proof; assistant optional; no false ready/sent status. Future Messenger plans retain a single Telegram notification surface.

## Tier 3 — start here in source
- `src/modules/notifications`
- `src/modules/channels/merchant-assistant-readiness.ts`
- `src/modules/channels/merchant-assistant-interaction.ts`
- `src/modules/channels/notification-webhook.ts`
- `src/ui/merchant-v2/telegram`
- `src/app/api/stores/[storeId]/notifications`
- `src/app/api/internal/notifications/scheduler/route.ts`
- `src/app/api/channels/notification/telegram/[botId]/webhook/route.ts`
For directory entries inspect only relevant handler/component, its domain service, and direct callers. For API folders, read route.ts for exact verbs/payload/authorization. Schema changes: inspect relevant definition in `src/db/schema.ts` and corresponding Drizzle migration only.

## Existing contracts (read only relevant sections)
- [merchant-assistant.md](../../features/merchant-assistant.md)
- [NOKMEL_CONVERSATIONS_TELEGRAM_CONTRACT.md](../../features/conversations/NOKMEL_CONVERSATIONS_TELEGRAM_CONTRACT.md)

## Focused acceptance and tests
- `tests/db/merchant-assistant-integration.test.ts`
- `tests/db/merchant-assistant-lifecycle.test.ts`
- `tests/browser/merchant-v2-telegram.catalog.spec.ts`
Check affected happy/error/retry, permission boundaries, and existing regression; use actual test scripts from package.json and Foundation CI. No heavy build on VPS. CI is not live Telegram/Android acceptance.

## Dependencies (open only if impacted)
- [telegram-linking](telegram-linking.md)
- [conversations](conversations.md)
- [orders](orders.md)
- [infra](infra.md)

## Approved source sections (Tier 4 if necessary)
S04 §§9A,9I; S05 §5; S08 §5 — [source register](../SOURCES.md).
