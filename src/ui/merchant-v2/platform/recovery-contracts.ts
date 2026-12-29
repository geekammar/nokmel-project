/**
 * DOCUMENTATION-ONLY Recovery, Idempotency & Concurrency Contract Matrix
 * for Merchant App V2 (M87, M88, M90).
 *
 * IMPORTANT:
 * - This module is pure static metadata for documentation, audits, and unit
 *   drift checks. It is NOT an executable recovery engine and does NOT enforce
 *   runtime retries. Runtime protection is implemented inside each owning
 *   component and coordinated in memory via `src/ui/api.ts`
 *   (`hasPendingStoreWrite`, `hasUncertainOperation`).
 * - Idempotency (`operationKey`) and optimistic concurrency control
 *   (`expectedRevision` / `expectedVersion`) are strictly separated.
 * - Every file path and endpoint below matches the live repository verbatim.
 */

export type RecoveryOperationId =
  | "store_bot_link"
  | "store_bot_confirm"
  | "store_bot_disconnect"
  | "managed_bot_action"
  | "notification_bot_setup_rotate"
  | "notification_bot_confirm"
  | "notification_bot_test"
  | "notification_bot_disconnect"
  | "notification_event_recover"
  | "conversation_send"
  | "conversation_delivery_retry"
  | "order_command"
  | "payment_proof_review"
  | "product_create"
  | "product_edit_publish_archive"
  | "category_create_edit"
  | "category_move"
  | "media_upload"
  | "settings_storefront_save"
  | "sales_process_save"
  | "shipping_fulfillment_save"
  | "shipping_zone_create_edit"
  | "cod_wallet_config"
  | "store_launch";

export type RecoveryOperationContract = {
  id: RecoveryOperationId;
  endpoint: string;
  method: "POST";
  componentPath: string;
  idempotencyMechanism: "operationKey" | "none";
  concurrencyControl: "expectedVersion" | "expectedRevision" | "bot_generation_or_intent" | "none";
  statusReadOrReceipt: string | null;
  errorClassification: string;
  safeRetryGuidance: string;
  reuseSameOperationKey: boolean | "not_applicable";
  hardReloadRecoveryLimit: string;
  abandonOrCancelRule: string;
  codeSource: string;
  existingTests: string;
};

export const MERCHANT_RECOVERY_OPERATION_MATRIX: readonly RecoveryOperationContract[] = [
  {
    id: "store_bot_link",
    endpoint: "/api/stores/{storeId}/channel/telegram/link",
    method: "POST",
    componentPath: "src/ui/merchant-v2/telegram/store-bot-panel-v2.tsx",
    idempotencyMechanism: "operationKey",
    concurrencyControl: "none",
    statusReadOrReceipt: "GET /api/stores/{storeId}/channel",
    errorClassification: "classifyTelegramErrorCode (definite vs uncertain)",
    safeRetryGuidance: "Recheck channel status first; retry only with preserved linkKey when uncertain.",
    reuseSameOperationKey: true,
    hardReloadRecoveryLimit: "Token draft and key live in memory only; reload clears them.",
    abandonOrCancelRule: "Explicitly clear token or close link attempt after status read.",
    codeSource: "src/ui/merchant-v2/telegram/store-bot-panel-v2.tsx:205",
    existingTests: "tests/browser/merchant-v2-telegram.catalog.spec.ts",
  },
  {
    id: "store_bot_confirm",
    endpoint: "/api/stores/{storeId}/channel/telegram/confirm",
    method: "POST",
    componentPath: "src/ui/merchant-v2/telegram/store-bot-panel-v2.tsx",
    idempotencyMechanism: "operationKey",
    concurrencyControl: "bot_generation_or_intent",
    statusReadOrReceipt: "GET /api/stores/{storeId}/channel",
    errorClassification: "classifyTelegramErrorCode (definite vs uncertain)",
    safeRetryGuidance: "Recheck GET /channel before retrying confirm.",
    reuseSameOperationKey: true,
    hardReloadRecoveryLimit: "Reload re-reads server status; no key persisted in storage.",
    abandonOrCancelRule: "Cancel attempt via explicit channel check/new attempt.",
    codeSource: "src/ui/merchant-v2/telegram/store-bot-panel-v2.tsx:236",
    existingTests: "tests/browser/merchant-v2-telegram.catalog.spec.ts",
  },
  {
    id: "store_bot_disconnect",
    endpoint: "/api/stores/{storeId}/channel/telegram/disconnect",
    method: "POST",
    componentPath: "src/ui/merchant-v2/telegram/store-bot-panel-v2.tsx",
    idempotencyMechanism: "none",
    concurrencyControl: "bot_generation_or_intent",
    statusReadOrReceipt: "GET /api/stores/{storeId}/channel",
    errorClassification: "classifyTelegramErrorCode (definite vs uncertain)",
    safeRetryGuidance: "NO operationKey exists on this contract. On uncertain error, keep sheet open and run read-only GET /channel before allowing explicit fresh disconnect.",
    reuseSameOperationKey: "not_applicable",
    hardReloadRecoveryLimit: "No local recovery hold survives reload; reload displays live server channel status.",
    abandonOrCancelRule: "Close sheet manually; hold clears on confirmed disconnect, definite error, or verified status read.",
    codeSource: "src/ui/merchant-v2/telegram/store-bot-panel-v2.tsx:338",
    existingTests: "tests/browser/merchant-v2-telegram.catalog.spec.ts; tests/db/telegram-channel.test.ts",
  },
  {
    id: "managed_bot_action",
    endpoint: "/api/stores/{storeId}/managed-bots/{purpose}",
    method: "POST",
    componentPath: "src/ui/merchant-v2/telegram/managed-bot-panel-v2.tsx",
    idempotencyMechanism: "operationKey",
    concurrencyControl: "bot_generation_or_intent",
    statusReadOrReceipt: "GET /api/stores/{storeId}/channel or /notifications",
    errorClassification: "classifyTelegramErrorCode (definite vs uncertain)",
    safeRetryGuidance: "Verify live attempt state before retrying explicit start/provision/recover-existing.",
    reuseSameOperationKey: true,
    hardReloadRecoveryLimit: "In-flight state clears on reload; server attempt status remains authoritative.",
    abandonOrCancelRule: "Explicit cancel/status check only; never auto-starts.",
    codeSource: "src/ui/merchant-v2/telegram/managed-bot-panel-v2.tsx:87",
    existingTests: "tests/browser/managed-bot-resume.spec.ts",
  },
  {
    id: "notification_bot_setup_rotate",
    endpoint: "/api/stores/{storeId}/notifications/bot/setup",
    method: "POST",
    componentPath: "src/ui/merchant-v2/telegram/notification-bot-panel-v2.tsx",
    idempotencyMechanism: "operationKey",
    concurrencyControl: "bot_generation_or_intent",
    statusReadOrReceipt: "GET /api/stores/{storeId}/notifications",
    errorClassification: "classifyTelegramErrorCode (definite vs uncertain)",
    safeRetryGuidance: "Keep token draft locked and preserve setupKeyRef / rotateKeyRef until read-only status check resolves intent.",
    reuseSameOperationKey: true,
    hardReloadRecoveryLimit: "Token never persisted in Browser Storage; merchant must re-enter token after reload.",
    abandonOrCancelRule: "Close Rotate sheet or clear token draft after explicit verification.",
    codeSource: "src/ui/merchant-v2/telegram/notification-bot-panel-v2.tsx:496",
    existingTests: "tests/browser/merchant-v2-telegram.catalog.spec.ts",
  },
  {
    id: "notification_bot_confirm",
    endpoint: "/api/stores/{storeId}/notifications/bot/confirm",
    method: "POST",
    componentPath: "src/ui/merchant-v2/telegram/notification-bot-panel-v2.tsx",
    idempotencyMechanism: "operationKey",
    concurrencyControl: "bot_generation_or_intent",
    statusReadOrReceipt: "GET /api/stores/{storeId}/notifications",
    errorClassification: "classifyTelegramErrorCode (definite vs uncertain)",
    safeRetryGuidance: "Reuse confirmKeyRef tied to attemptId; re-read /notifications on uncertain error.",
    reuseSameOperationKey: true,
    hardReloadRecoveryLimit: "Attempt ID comes from server; new tab starts with a fresh key.",
    abandonOrCancelRule: "Replaced automatically when a new attempt starts.",
    codeSource: "src/ui/merchant-v2/telegram/notification-bot-panel-v2.tsx:571",
    existingTests: "tests/browser/merchant-v2-telegram.catalog.spec.ts",
  },
  {
    id: "notification_bot_test",
    endpoint: "/api/stores/{storeId}/notifications/bot/test",
    method: "POST",
    componentPath: "src/ui/merchant-v2/telegram/notification-bot-panel-v2.tsx",
    idempotencyMechanism: "operationKey",
    concurrencyControl: "none",
    statusReadOrReceipt: "GET /api/stores/{storeId}/notifications (testEvidence)",
    errorClassification: "Result status sent / failed / unknown + classifyTelegramErrorCode",
    safeRetryGuidance: "Do not auto-retry unknown test sends; inspect testEvidence.",
    reuseSameOperationKey: true,
    hardReloadRecoveryLimit: "Server stores latest testEvidence outcome.",
    abandonOrCancelRule: "New manual test rotates testKeyRef after confirmed response.",
    codeSource: "src/ui/merchant-v2/telegram/notification-bot-panel-v2.tsx:603",
    existingTests: "tests/browser/merchant-v2-telegram.catalog.spec.ts",
  },
  {
    id: "notification_bot_disconnect",
    endpoint: "/api/stores/{storeId}/notifications/bot/disconnect",
    method: "POST",
    componentPath: "src/ui/merchant-v2/telegram/notification-bot-panel-v2.tsx",
    idempotencyMechanism: "operationKey",
    concurrencyControl: "bot_generation_or_intent",
    statusReadOrReceipt: "GET /api/stores/{storeId}/notifications",
    errorClassification: "classifyTelegramErrorCode (definite vs uncertain)",
    safeRetryGuidance: "Keep Disconnect sheet open; run in-sheet read-only Check status now before retrying with disconnectKeyRef.",
    reuseSameOperationKey: true,
    hardReloadRecoveryLimit: "Memory-only key; reload reveals live bot status.",
    abandonOrCancelRule: "Clears when status confirms revoked/changed or merchant explicitly resolves.",
    codeSource: "src/ui/merchant-v2/telegram/notification-bot-panel-v2.tsx:648",
    existingTests: "tests/browser/merchant-v2-telegram.catalog.spec.ts; tests/db/notification-bot.test.ts",
  },
  {
    id: "notification_event_recover",
    endpoint: "/api/stores/{storeId}/notifications/events/{eventId}/recover",
    method: "POST",
    componentPath: "src/ui/merchant-v2/telegram/notification-bot-panel-v2.tsx",
    idempotencyMechanism: "operationKey",
    concurrencyControl: "bot_generation_or_intent",
    statusReadOrReceipt: "GET /api/stores/{storeId}/notifications",
    errorClassification: "classifyTelegramErrorCode (definite vs uncertain)",
    safeRetryGuidance: "Uses recoverKeysRef[eventId] operationKey! For unknown events, require explicit duplicate-risk confirmation sheet + active target check.",
    reuseSameOperationKey: true,
    hardReloadRecoveryLimit: "Memory-only recoverKeysRef; reload reads fresh deliveryHealth events.",
    abandonOrCancelRule: "Cancel sheet or confirm completion/target-inactive via Check status now.",
    codeSource: "src/ui/merchant-v2/telegram/notification-bot-panel-v2.tsx:685",
    existingTests: "tests/browser/merchant-v2-telegram.catalog.spec.ts; tests/db/notification-bot.test.ts",
  },
  {
    id: "conversation_send",
    endpoint: "/api/stores/{storeId}/conversations/{conversationId}/messages",
    method: "POST",
    componentPath: "src/ui/merchant-v2/conversations/conversation-thread-v2.tsx",
    idempotencyMechanism: "operationKey",
    concurrencyControl: "none",
    statusReadOrReceipt: "GET /api/stores/{storeId}/conversations/{conversationId}",
    errorClassification: "isUncertainSaveCode (network / internal / offline_before_send after attempt)",
    safeRetryGuidance: "Locks parentId & draft; retry ONLY with identical submission.operationKey and payload.",
    reuseSameOperationKey: true,
    hardReloadRecoveryLimit: "Proof-only workspace slot marker avoids storing message body permanently.",
    abandonOrCancelRule: "Requires explicit abandon confirmation (abandonUncertainAttempt).",
    codeSource: "src/ui/merchant-v2/conversations/conversation-thread-v2.tsx:378",
    existingTests: "tests/browser/conversations.spec.ts",
  },
  {
    id: "conversation_delivery_retry",
    endpoint: "/api/stores/{storeId}/conversations/{conversationId}/messages/{messageId}/retry",
    method: "POST",
    componentPath: "src/ui/merchant-v2/conversations/conversation-thread-v2.tsx",
    idempotencyMechanism: "operationKey",
    concurrencyControl: "none",
    statusReadOrReceipt: "GET /api/stores/{storeId}/conversations/{conversationId}",
    errorClassification: "network / internal / offline_before_send treated as unconfirmed",
    safeRetryGuidance: "Preserve retryRequests.get(message.id) operationKey across unconfirmed retry.",
    reuseSameOperationKey: true,
    hardReloadRecoveryLimit: "Memory-only Map; reload shows latest message delivery status.",
    abandonOrCancelRule: "Clears automatically on confirmed server response or definite error.",
    codeSource: "src/ui/merchant-v2/conversations/conversation-thread-v2.tsx:427",
    existingTests: "tests/browser/conversations.spec.ts",
  },
  {
    id: "order_command",
    endpoint: "/api/stores/{storeId}/orders/{orderId}/commands",
    method: "POST",
    componentPath: "src/ui/merchant-v2/orders/order-actions-v2.tsx",
    idempotencyMechanism: "operationKey",
    concurrencyControl: "expectedVersion",
    statusReadOrReceipt: "RSC router.refresh() on order detail page",
    errorClassification: "network / internal -> uncertain hold; stale_revision -> definite refresh",
    safeRetryGuidance: "Check order state first; retry original command only if decisionState is unchanged and with identical operationKey.",
    reuseSameOperationKey: true,
    hardReloadRecoveryLimit: "No financial/order payload saved in Browser Storage; reload shows authoritative DB state.",
    abandonOrCancelRule: "Clears on confirmed outcome, definite failure, or explicit continueUpdated when decisionState changed.",
    codeSource: "src/ui/merchant-v2/orders/order-actions-v2.tsx:129",
    existingTests: "tests/browser/merchant-v2-orders.catalog.spec.ts; tests/db/orders.test.ts",
  },
  {
    id: "payment_proof_review",
    endpoint: "/api/stores/{storeId}/orders/{orderId}/payment/review",
    method: "POST",
    componentPath: "src/ui/merchant-v2/orders/payment-review-panel-v2.tsx",
    idempotencyMechanism: "operationKey",
    concurrencyControl: "expectedVersion",
    statusReadOrReceipt: "RSC router.refresh() on order detail page",
    errorClassification: "network / internal -> uncertain hold (pinned inside M34 sheet for reject)",
    safeRetryGuidance: "Verify order/evidence status first; retry only if decisionState is unchanged with identical keys.current[key].",
    reuseSameOperationKey: true,
    hardReloadRecoveryLimit: "No payment proof or reason persisted in Browser Storage.",
    abandonOrCancelRule: "Clears on confirmed outcome, definite error, or continueUpdated.",
    codeSource: "src/ui/merchant-v2/orders/payment-review-panel-v2.tsx:135",
    existingTests: "tests/browser/merchant-v2-orders.catalog.spec.ts; tests/db/payments.test.ts",
  },
  {
    id: "product_create",
    endpoint: "/api/stores/{storeId}/products",
    method: "POST",
    componentPath: "src/ui/merchant-v2/catalog/product-create-view.tsx",
    idempotencyMechanism: "operationKey",
    concurrencyControl: "none",
    statusReadOrReceipt: "GET product list / redirect to created product",
    errorClassification: "network / internal -> keep key; validation -> definite",
    safeRetryGuidance: "Retry manually with preserved operationKey without silently creating duplicates.",
    reuseSameOperationKey: true,
    hardReloadRecoveryLimit: "Draft fields remain in memory only; reload clears form.",
    abandonOrCancelRule: "Merchant leaves form or corrects definite validation errors.",
    codeSource: "src/ui/merchant-v2/catalog/product-create-view.tsx:348",
    existingTests: "tests/browser/merchant-v2-catalog.catalog.spec.ts",
  },
  {
    id: "product_edit_publish_archive",
    endpoint: "/api/stores/{storeId}/products/{productId}[/publish|/archive]",
    method: "POST",
    componentPath: "src/ui/merchant-v2/catalog/product-edit-view.tsx",
    idempotencyMechanism: "operationKey",
    concurrencyControl: "expectedRevision",
    statusReadOrReceipt: "RSC product detail read",
    errorClassification: "409 / stale_revision -> conflict; network / internal -> uncertain",
    safeRetryGuidance: "Never overwrite newer server revision; refresh and re-apply explicitly.",
    reuseSameOperationKey: true,
    hardReloadRecoveryLimit: "Reload shows saved product revision; unsaved edits are lost.",
    abandonOrCancelRule: "Explicit discard or refresh on conflict.",
    codeSource: "src/ui/merchant-v2/catalog/product-edit-view.tsx:260,307",
    existingTests: "tests/browser/merchant-v2-catalog.catalog.spec.ts",
  },
  {
    id: "category_create_edit",
    endpoint: "/api/stores/{storeId}/categories[/{categoryId}]",
    method: "POST",
    componentPath: "src/ui/merchant-v2/catalog/category-form.tsx; src/ui/merchant-v2/catalog/category-manager-view.tsx",
    idempotencyMechanism: "operationKey",
    concurrencyControl: "expectedRevision",
    statusReadOrReceipt: "RSC category list read",
    errorClassification: "merchant-edit-save conflict vs uncertain",
    safeRetryGuidance: "Re-read categories before overwriting after 409; keep draft in memory.",
    reuseSameOperationKey: true,
    hardReloadRecoveryLimit: "Draft lives in memory only.",
    abandonOrCancelRule: "Explicit cancel or reload after conflict.",
    codeSource: "src/ui/merchant-v2/catalog/category-form.tsx:82; category-manager-view.tsx:223",
    existingTests: "tests/browser/merchant-v2-catalog.catalog.spec.ts",
  },
  {
    id: "category_move",
    endpoint: "/api/stores/{storeId}/categories/{categoryId}/move",
    method: "POST",
    componentPath: "src/ui/merchant-v2/catalog/category-manager-view.tsx",
    idempotencyMechanism: "operationKey",
    concurrencyControl: "expectedRevision",
    statusReadOrReceipt: "RSC category list read",
    errorClassification: "uncertain ref cleared on confirmed success or definite error",
    safeRetryGuidance: "Reuse preserved uncertain key for identical move intent only.",
    reuseSameOperationKey: true,
    hardReloadRecoveryLimit: "Memory-only ref; reload shows current order.",
    abandonOrCancelRule: "Clears on success or definite failure.",
    codeSource: "src/ui/merchant-v2/catalog/category-manager-view.tsx:70",
    existingTests: "tests/browser/merchant-v2-catalog.catalog.spec.ts",
  },
  {
    id: "media_upload",
    endpoint: "/api/stores/{storeId}/media",
    method: "POST",
    componentPath: "src/ui/merchant-v2/settings/media-cover-field-v2.tsx; src/ui/use-product-gallery.ts",
    idempotencyMechanism: "operationKey",
    concurrencyControl: "none",
    statusReadOrReceipt: null,
    errorClassification: "classifyCoverUploadError (definite vs uncertain)",
    safeRetryGuidance: "NO dedicated upload status read exists. Retry uncertain upload only with the exact same File + operationKey.",
    reuseSameOperationKey: true,
    hardReloadRecoveryLimit: "File handle cannot be restored after reload; merchant must re-select file.",
    abandonOrCancelRule: "Removing or replacing the file increments attemptSeq and invalidates the old retry handle.",
    codeSource: "src/ui/media-upload.tsx:135; media-cover-field-v2.tsx:100",
    existingTests: "tests/browser/merchant-v2-settings.catalog.spec.ts",
  },
  {
    id: "settings_storefront_save",
    endpoint: "/api/stores/{storeId}/settings",
    method: "POST",
    componentPath: "src/ui/merchant-v2/settings/storefront-settings-v2.tsx",
    idempotencyMechanism: "none",
    concurrencyControl: "expectedRevision",
    statusReadOrReceipt: "RSC storefront settings read",
    errorClassification: "merchant-edit-save conflict (409) vs uncertain save",
    safeRetryGuidance: "Preserve local draft in memory; re-read server settings before re-submitting after conflict.",
    reuseSameOperationKey: "not_applicable",
    hardReloadRecoveryLimit: "Unsaved draft lives in memory only.",
    abandonOrCancelRule: "Explicit refresh/discard or successful save.",
    codeSource: "src/ui/merchant-v2/settings/storefront-settings-v2.tsx:146",
    existingTests: "tests/browser/merchant-v2-settings.catalog.spec.ts",
  },
  {
    id: "sales_process_save",
    endpoint: "/api/stores/{storeId}/sales-process",
    method: "POST",
    componentPath: "src/ui/merchant-v2/settings/sales-process-v2.tsx",
    idempotencyMechanism: "none",
    concurrencyControl: "expectedRevision",
    statusReadOrReceipt: "RSC settings read",
    errorClassification: "merchant-edit-save conflict (409) vs uncertain save",
    safeRetryGuidance: "Re-read server revision before resaving on conflict.",
    reuseSameOperationKey: "not_applicable",
    hardReloadRecoveryLimit: "Unsaved draft lives in memory only.",
    abandonOrCancelRule: "Explicit refresh/discard or successful save.",
    codeSource: "src/ui/merchant-v2/settings/sales-process-v2.tsx:83",
    existingTests: "tests/browser/merchant-v2-settings.catalog.spec.ts",
  },
  {
    id: "shipping_fulfillment_save",
    endpoint: "/api/stores/{storeId}/shipping-fulfillment",
    method: "POST",
    componentPath: "src/ui/merchant-v2/shipping/shipping-fulfillment-v2.tsx",
    idempotencyMechanism: "none",
    concurrencyControl: "expectedRevision",
    statusReadOrReceipt: "RSC shipping settings read",
    errorClassification: "merchant-edit-save conflict (409) vs uncertain save",
    safeRetryGuidance: "Re-read current settings on 409; never overwrite silently.",
    reuseSameOperationKey: "not_applicable",
    hardReloadRecoveryLimit: "Unsaved draft lives in memory only.",
    abandonOrCancelRule: "Explicit refresh/discard or successful save.",
    codeSource: "src/ui/merchant-v2/shipping/shipping-fulfillment-v2.tsx:170",
    existingTests: "tests/browser/merchant-v2-shipping.catalog.spec.ts",
  },
  {
    id: "shipping_zone_create_edit",
    endpoint: "/api/stores/{storeId}/zones[/{zoneId}]",
    method: "POST",
    componentPath: "src/ui/merchant-v2/shipping/shipping-zones-v2.tsx",
    idempotencyMechanism: "operationKey",
    concurrencyControl: "expectedRevision",
    statusReadOrReceipt: "RSC shipping zones read",
    errorClassification: "merchant-edit-save conflict (409) vs uncertain save",
    safeRetryGuidance: "Preserve key for uncertain create; re-read on 409 for edit.",
    reuseSameOperationKey: true,
    hardReloadRecoveryLimit: "Unsaved draft lives in memory only.",
    abandonOrCancelRule: "Explicit cancel/refresh or confirmed save.",
    codeSource: "src/ui/merchant-v2/shipping/shipping-zones-v2.tsx:265,618",
    existingTests: "tests/browser/merchant-v2-shipping.catalog.spec.ts",
  },
  {
    id: "cod_wallet_config",
    endpoint: "/api/stores/{storeId}/cash-on-delivery | /api/stores/{storeId}/wallet",
    method: "POST",
    componentPath: "src/ui/merchant-v2/payments/cod-settings-v2.tsx; src/ui/merchant-v2/payments/wallet-settings-v2.tsx",
    idempotencyMechanism: "none",
    concurrencyControl: "expectedRevision",
    statusReadOrReceipt: "RSC payment settings read (independent wallet.revision / stores.settingsRevision)",
    errorClassification: "merchant-edit-save conflict (409) vs uncertain save",
    safeRetryGuidance: "Re-read server revision before overwriting after 409.",
    reuseSameOperationKey: "not_applicable",
    hardReloadRecoveryLimit: "No sensitive wallet edits persisted in Browser Storage.",
    abandonOrCancelRule: "Explicit discard/refresh or confirmed save.",
    codeSource: "src/ui/merchant-v2/payments/cod-settings-v2.tsx:61; wallet-settings-v2.tsx:71",
    existingTests: "tests/browser/merchant-v2-payments.catalog.spec.ts",
  },
  {
    id: "store_launch",
    endpoint: "/api/stores/{storeId}/launch",
    method: "POST",
    componentPath: "src/ui/merchant-v2/shell/launch-store-action.tsx",
    idempotencyMechanism: "operationKey",
    concurrencyControl: "none",
    statusReadOrReceipt: "RSC router.refresh() store status",
    errorClassification: "network / internal -> uncertain",
    safeRetryGuidance: "Retry manually with preserved operationKey.",
    reuseSameOperationKey: true,
    hardReloadRecoveryLimit: "Reload shows live server store status.",
    abandonOrCancelRule: "Clears after confirmed launch response.",
    codeSource: "src/ui/merchant-v2/shell/launch-store-action.tsx:39",
    existingTests: "tests/browser/merchant-v2-shell.catalog.spec.ts",
  },
] as const;

export type SharedUiStateKind =
  | "initial_loading"
  | "skeleton"
  | "empty"
  | "no_search_results"
  | "failed_read"
  | "unauthorized"
  | "suspended_read_only"
  | "offline"
  | "reconnecting"
  | "pending"
  | "unknown_outcome"
  | "retry_available"
  | "retry_unavailable";

export const SHARED_UI_STATES: readonly SharedUiStateKind[] = [
  "initial_loading",
  "skeleton",
  "empty",
  "no_search_results",
  "failed_read",
  "unauthorized",
  "suspended_read_only",
  "offline",
  "reconnecting",
  "pending",
  "unknown_outcome",
  "retry_available",
  "retry_unavailable",
] as const;
