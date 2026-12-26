# Merchant Assistant Foundation V1

Tier 2 · MA-00 through MA-I · approved architecture and permanent contracts. Authority: [Release and migrations](../operations/release-policy.md#0032-durable-provider-bot-claims), [Conversations](conversations/README.md), and [Architecture](../architecture.md).

## 1. Scope and product boundaries (D01–D09)

- **Optional per store:** Merchant Assistant (`notification_bots`) is optional and never blocks store publication, onboarding, or order handling. The Dashboard remains canonical and always available.
- **Deterministic only:** No LLM, agent runtime, memory, new queue, or microservice. Assistant-directed text produces only deterministic localized help (`relayCopy[locale].assistantHelp`).
- **Role separation:** The Store Bot (`Nokmelxyz_bot` manager) is buyer-facing. The Merchant Assistant (`Nokmelnotif_bot` manager) handles merchant operational alerts and optional merchant conversation relay. No financial or store-mutation actions execute from Telegram.
- **Discovery Starter linking (both purposes):** One Create/Connect action opens Telegram; the dashboard checks status automatically when the merchant returns. The manager-authenticated `managed_bot` update may establish the first numeric child only for a uniquely matched, live, owner-challenge-proven exact username, with no existing child/claim. A private creation service message can correlate a changed username only to the sole live proven request within its time window. A merchant who already created an unbound bot can explicitly recover that same bot by username and a fresh authenticated update, not by sharing a token or creating a duplicate. A final owner confirmation still proves the linked child; do not report connected before that evidence. Keep recovery and app-launch fallbacks secondary, with brief actionable messages.
- **No active bot replacement in V1:** Managed recovery resumes the same proven numeric child bot across expiry, interrupted installation, token refresh, or explicit disconnect/relink. Seamless make-before-break replacement is deferred outside V1.
- **Merchant settings UX:** The main assistant card shows creation/connection first, then the current message destination. Optional routing and Store Bot fallback live under a closed additional conversation settings disclosure; inbox links open it directly. Only applicable controls appear, and a confirmation code is requested only after an explicit receiving-account pairing action. This is not assistant creation. Preserve explicit account consent, owner checks, and real delivery-test evidence.
- **Independent conversation consent:** Store Bot conversation fallback (`C23`) remains strictly for customer conversations with explicit consent and fallback policy. Operational order and transfer alerts never fall back to the Store Bot.

## 2. C1 — Current operational recipient gate

`src/modules/channels/merchant-notification-recipient.ts` (`loadMerchantNotificationRecipient`, `inspectMerchantNotificationRecipient`) is the single verification chain for operational merchant traffic:

1. Active `notification_bots` row matching `storeId`, `botId`, `generation`, non-null `providerBotId` and `botUsername`, and `providerVerifiedAt <= activatedAt`.
2. Private numeric Telegram chat (`linkedTelegramUserId === linkedTelegramChatId`).
3. Exact `confirmed` `notification_bot_attempts` record matching `confirmedAt = bot.activatedAt`, `candidateTelegramUserId`, `candidateChatId`, and `expectedTelegramUserId` (if set).
4. Current active store owner (`activeManagedOwner`: active membership `role = 'owner'`, active user, store not `suspended`).
5. When `managedProvisioningId` is set, current non-revoked, provisioned `managed_bot_attempts` row matching store, owner, `purpose = 'merchant'`, `childBotId`, and `telegramUserId`.
6. Purpose split:
   - `test`: permits testing an authorized confirmed connection before a successful current-generation test exists (requires the confirming active owner).
   - `deliver`: additionally requires a successful current-generation test (`lastTestStatus = 'sent'`, `lastTestAt >= activatedAt`) and an active `notification_targets` row at the same `generation`.

Failures fail closed with `null` (or redacted ineligibility reason in `inspectMerchantNotificationRecipient`). Provider credentials and private Telegram/user IDs are never returned to UI DTOs.

## 3. C2 — Global provider identity claim (`0032`)

`src/modules/channels/provider-bot-claim.ts` enforces global uniqueness per `(provider, provider_bot_id)` across both `channel_connections` (`storefront`) and `notification_bots` (`merchant`) in `provider_bot_claims`:

- **Lock order:** `stores` (`FOR SHARE`) → `managed_bot_attempts` → `channel_connections` / `notification_bots` (`FOR UPDATE`) → `provider_bot_claims` (`FOR UPDATE`). Never hold database transactions or locks across Telegram HTTP calls.
- **Canonical webhook fingerprint:** SHA-256 over `provider`, `role`, `storeId`, `targetRowId`, `webhookUrl`, `webhookSecretHash`, `allowed_updates` (`message,callback_query` for merchant; `widget_query` included only when storefront widget is enabled), and `drop_pending=false`.
- **Two failure stages & sticky uncertainty:** Definite pre-effect Telegram 4xx/429 rejections revert a clean `mutating` claim back to `reserved`/`completed`. Ambiguous/timeout failures, stale completions, and owner revocations set `phase = 'uncertain'` and sticky `unresolved_external_effect = true`. Lease expiration or retry success never clears `unresolved_external_effect` or authorizes a changed `config_fingerprint` (URL, secret, role, store, or `allow_widget_queries`).
- **Tombstones & exact-config recovery:** `provider_bot_claims` has no `ON DELETE CASCADE`. Disconnecting or rewriting a bot with unresolved effects retains an `uncertain` tombstone blocking takeover. Same-bot recovery when `allowExactConfigRecovery` applies reuses the exact existing `webhook_url`, `webhook_secret_hash`, and `webhook_secret_ciphertext` without minting a fresh secret. Manager bot IDs are rejected as children.

## 4. C3 — Assistant webhook precedence & notifications-only help

`handleNotificationBotWebhook` (`src/modules/channels/notification-webhook.ts`) processes verified updates in strict order:

1. **Conversation relay & controls** (`interceptConversationUpdate`): `cv:` callbacks, active scoped `ForceReply` / plain prompts, and mapped native replies (`conversation_telegram_messages`). Unmapped or stale-marked assistant cards fall through rather than routing to any customer.
2. **Conversation pairing** (`interceptConversationPairing`): `/start conv_...` pairing challenge confirmation when conversations are enabled.
3. **Deterministic assistant help** (`interceptMerchantAssistantInteraction` in `src/modules/channels/merchant-assistant-interaction.ts`): private non-bot user messages (excluding any `/start` command) from either:
   - a current verified conversation recipient (`currentRecipient`), or
   - a current verified C1 operational recipient (`loadMerchantNotificationRecipient(..., purpose: 'deliver')`), supporting notifications-only and draft stores without creating conversation bindings or routing to customers.
   Updates are deduplicated in `notification_bot_updates` before sending `relayCopy[locale].assistantHelp`.
4. **Linking proof** (`notificationBotAttempts`): `/start <token>` when `status = 'linking'`.

## 5. C4 — Server-owned redacted readiness read model

`getMerchantAssistantOverview` (`src/modules/channels/merchant-assistant-readiness.ts`), served by `GET /api/stores/[storeId]/notifications` and `settings/telegram/page.tsx`, returns `NotificationDeliveryOverview` plus redacted `readiness`:

- `state`: `unconfigured | creating | awaiting_start | awaiting_confirm | connected_untested | ready | attention | revoked`.
- `connection`: connection stage (`unconfigured | creating | awaiting_start | awaiting_confirm | connected | attention | revoked`) and `managed` flag.
- `testEvidence`: `outcome` (`none | current | stale | failed | unknown`), `testedAt`, `currentTestedAt`, `errorCode`.
- `operational`: C1 eligibility (`eligible`, `status`, redacted `reason`).
- `deliveryHealth`: bounded event counts and `degraded` (`failed + unknown > 0`).
- `conversations`: separate `loadConversationRouteReadiness` summary when owner + active store + conversations feature flag apply.

`NotificationBotPanel` (`src/ui/notification-bot-panel.tsx`) renders strictly from server-owned `readiness` and maintains single-flight sequence/fence coordination (`readState: current | checking | stale`), pausing state-dependent actions whenever verification fails or is in flight.

## 6. C5 / C6 — Operational alerts and delivery semantics

- **Supported catalog (`merchantEventTypes`):** `order.placed`, `order.ready_for_pickup`, `order.collected`, `payment.transfer_review`, `payment.verified`.
- **Payload & formatting:** `parseMerchantNotificationPayload` (`src/modules/channels/notification-copy.ts`) validates supported event type, `currency === 'EGP'`, and non-negative integer `totalMinor` before any authorization or send; invalid payloads fail terminally without inventing amounts. Messages include localized status, order number, formatted EGP total, and authenticated Dashboard deep link (`/{locale}/app/stores/{storeId}/orders/{orderId}`).
- **Strict outcome classification:** `sendClassifiedMessage` (`telegram-api.ts`) + `createNotificationTransport` (`notification-transport.ts`) classify `sent`, `retry` (429 / transient), `terminal` (401/403 blocked/rejected, unverified recipient, invalid payload), and `unknown` (5xx, timeout, redirect, malformed response, expired lease). `unknown` deliveries never auto-retry and require explicit owner-reviewed recovery (`recoverNotificationEvent`) with duplicate warning.
