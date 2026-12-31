export {
  getTelegramChannelStatus,
  type TelegramChannelStatus,
  type TelegramCandidate,
} from "./connections";
export { storefrontPresentation } from "./storefront-presentation";
export { startTelegramBotLink, type StartedTelegramLink } from "./start-link";
export { confirmTelegramBotLink, type ConfirmedTelegramLink } from "./confirm-link";
export { handleTelegramWebhook, type WebhookOutcome } from "./webhook";
export { createTelegramProvider } from "./telegram-api";
export {
  confirmNotificationBotLink,
  disconnectNotificationBot,
  getNotificationBotStatus,
  loadNotificationBot,
  loadNotificationBotForTarget,
  notificationBotToken,
  notificationBotWebhookSecret,
  rotateNotificationBot,
  resumeManagedNotificationLink,
  startNotificationBotLink,
  testNotificationBot,
  type NotificationAttemptState,
  type NotificationBotTestResult,
  type NotificationBotView,
  type StartedNotificationBot,
} from "./notification-bot";
export { handleNotificationBotWebhook, type NotificationWebhookOutcome } from "./notification-webhook";
export { createNotificationTransport } from "./notification-transport";
export {
  TelegramProviderError,
  type TelegramProvider,
  type TelegramBotIdentity,
  type TelegramInlineButton,
  type TelegramKeyboard,
} from "./telegram-provider";
export { LINK_ATTEMPT_TTL_MS, WEBHOOK_BODY_MAX_BYTES } from "./validation";
export { createTelegramManagerProvider, createTelegramManagerAccount } from "./telegram-api";
export { managedBotAttempt, provisionManagedBot, prepareManagedMerchantRecovery, recoverKnownManagedBot, cancelManagedBotAttempt } from "./managed-bot-provisioning";
export {
  managedBotPurpose, managedBotUsername, managedBotsEnabled, telegramWebhookOrigin,
  type ManagedBotPurpose,
} from "./managed-bot-config";
export { handleManagedBotWebhook } from "./managed-bot-webhook";

export { disconnectStorefrontBot } from "./disconnect-storefront-bot";

export {
  activeNotificationBot, activeStoreBot, loadConfirmedOwnerEvidence,
} from "./conversations/existing-owner-proof";
export {
  authorizeMerchantReply, getRecipientEligibility, resolveRecipient, resolveRecipientFallback, revalidateRecipient,
  type BotActivation, type MerchantReplyReference, type RecipientBinding, type RecipientPreference,
  type RecipientReader, type RecipientRoute, type RecipientState, type VerifiedDestination,
} from "./conversations/recipients";
export {
  loadConversationRouteReadiness,
  type ConversationEndpointStatus, type ConversationRouteReadiness,
} from "./conversations/inbox-readiness";
export {
  confirmRecipientPairing, consentToPairedRecipient, getRecipientPairingStatus, issueRecipientPairing,
  observeRecipientPairing, registerExistingOwnerProof, revokeTelegramRecipient, setTelegramRecipientPreference,
  testRecipientBinding, type PairingTransaction, type RecipientPairingPort,
} from "./conversations/pairing";
export { sendConversationReply } from "./conversations/reply-delivery";
export { buyerRelayRoute } from "./conversations/relay-storage";
export { deliverTelegramConversationMessage, runTelegramConversationWorker } from "./conversations/relay-worker";
export { sendTelegramDelivery, type TelegramDeliveryResult, type TelegramSendMarkup } from "./telegram-provider";
export {
  getMerchantAssistantOverview,
  type MerchantAssistantOverview,
  type MerchantAssistantReadiness,
  type MerchantAssistantState,
  type MerchantTestEvidenceOutcome,
} from "./merchant-assistant-readiness";
export {
  inspectMerchantNotificationRecipient,
  type MerchantRecipientEligibility,
  type MerchantRecipientIneligibilityReason,
} from "./merchant-notification-recipient";
export { updateConversationPairing } from "./conversations/pairing-settings";

export { activeOperatorForPage, isManagerReadbackStage } from "./stage-manager-policy";
export { parseManagerOperation, runStageManagerOperation } from "./stage-manager-operator";

export { ensureDiscoveryManagerWebhook } from "./discovery-manager-webhook";

