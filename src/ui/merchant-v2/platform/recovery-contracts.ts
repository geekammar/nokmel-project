/**
 * M87 (Uncertain Operation Recovery), M88 (Concurrent Editing & Conflict), and
 * M90 (Shared UI States) contract registry.
 * Pure declarative metadata — zero duplicate business logic, zero fake APIs.
 */

export type RecoveryDomainKey =
  | "orders"
  | "payment_review"
  | "catalog_create"
  | "catalog_edit"
  | "media_upload"
  | "settings_storefront"
  | "shipping_payments"
  | "conversations"
  | "telegram";

export type RecoveryContract = {
  domain: RecoveryDomainKey;
  endpoint: string;
  idempotencyMechanism: "operationKey" | "expectedRevision" | "none_status_check";
  statusReadAvailable: boolean;
  safeAutoRetry: false;
  persistsSensitiveDraftInStorage: false;
  componentPath: string;
};

export const MERCHANT_RECOVERY_CONTRACTS: readonly RecoveryContract[] = [
  {
    domain: "orders",
    endpoint: "POST /api/stores/{storeId}/orders/{orderId}/commands",
    idempotencyMechanism: "operationKey",
    statusReadAvailable: true,
    safeAutoRetry: false,
    persistsSensitiveDraftInStorage: false,
    componentPath: "src/ui/merchant-v2/orders/order-decision-recovery-v2.tsx",
  },
  {
    domain: "payment_review",
    endpoint: "POST /api/stores/{storeId}/orders/{orderId}/payment/review",
    idempotencyMechanism: "operationKey",
    statusReadAvailable: true,
    safeAutoRetry: false,
    persistsSensitiveDraftInStorage: false,
    componentPath: "src/ui/merchant-v2/orders/payment-review-panel-v2.tsx",
  },
  {
    domain: "catalog_create",
    endpoint: "POST /api/stores/{storeId}/products",
    idempotencyMechanism: "operationKey",
    statusReadAvailable: true,
    safeAutoRetry: false,
    persistsSensitiveDraftInStorage: false,
    componentPath: "src/ui/merchant-v2/catalog/product-create-view.tsx",
  },
  {
    domain: "catalog_edit",
    endpoint: "POST /api/stores/{storeId}/categories/{categoryId}",
    idempotencyMechanism: "expectedRevision",
    statusReadAvailable: true,
    safeAutoRetry: false,
    persistsSensitiveDraftInStorage: false,
    componentPath: "src/ui/merchant-edit-save.tsx",
  },
  {
    domain: "media_upload",
    endpoint: "POST /api/stores/{storeId}/media",
    idempotencyMechanism: "operationKey",
    statusReadAvailable: false,
    safeAutoRetry: false,
    persistsSensitiveDraftInStorage: false,
    componentPath: "src/ui/media-upload.tsx",
  },
  {
    domain: "settings_storefront",
    endpoint: "POST /api/stores/{storeId}/settings",
    idempotencyMechanism: "expectedRevision",
    statusReadAvailable: true,
    safeAutoRetry: false,
    persistsSensitiveDraftInStorage: false,
    componentPath: "src/ui/merchant-v2/settings/storefront-settings-v2.tsx",
  },
  {
    domain: "shipping_payments",
    endpoint: "POST /api/stores/{storeId}/shipping-fulfillment | /cash-on-delivery | /wallet | /zones",
    idempotencyMechanism: "expectedRevision",
    statusReadAvailable: true,
    safeAutoRetry: false,
    persistsSensitiveDraftInStorage: false,
    componentPath: "src/ui/merchant-edit-save.tsx",
  },
  {
    domain: "conversations",
    endpoint: "POST /api/stores/{storeId}/conversations/{conversationId}/messages",
    idempotencyMechanism: "operationKey",
    statusReadAvailable: true,
    safeAutoRetry: false,
    persistsSensitiveDraftInStorage: false,
    componentPath: "src/ui/merchant-v2/conversations/conversation-thread-v2.tsx",
  },
  {
    domain: "telegram",
    endpoint: "POST /api/stores/{storeId}/channel/telegram/disconnect | /notifications/events/{id}/recover",
    idempotencyMechanism: "none_status_check",
    statusReadAvailable: true,
    safeAutoRetry: false,
    persistsSensitiveDraftInStorage: false,
    componentPath: "src/ui/merchant-v2/telegram/notification-bot-panel-v2.tsx",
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
