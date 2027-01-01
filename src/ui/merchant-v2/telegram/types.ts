import type {
  AssistantConnectionStage,
  AssistantConnectionState,
  AssistantOperationalStatus,
} from "@/i18n/notifications";

export type TelegramAttemptState =
  | "awaiting_telegram"
  | "candidate_recorded"
  | "confirmed"
  | "expired"
  | "ambiguous"
  | "superseded";

export type ChannelStatusDto = {
  connection: {
    id: string;
    status: "linking" | "active" | "suspended";
    botUsername: string | null;
    providerBotId: string | null;
    activatedAt: string | null;
    linkedTelegramUsername: string | null;
    buyerLink: string | null;
  } | null;
  attempt: {
    id: string;
    state: TelegramAttemptState;
    expiresAt: string;
    deepLink: string | null;
    candidate: {
      username: string | null;
      displayName: string | null;
      telegramUserId: string;
    } | null;
  } | null;
};

export type ManagedBotAttemptDto = {
  id: string;
  expiresAt: string;
  managerLink: string | null;
  switching?: boolean;
  canSwitch?: boolean;
  creationUsername?: string;
  telegramUserId: string | null;
  telegramUsername: string | null;
  botUsername: string | null;
  expired?: boolean;
  recover?: boolean;
  canRecover?: boolean;
  recoveryPending?: boolean;
  recoveryUsername?: string;
  candidateUsername?: string | null;
  knownRecoveryUsername?: string | null;
  knownRecoveryRequested?: boolean;
};

export type ConversationEndpointStatusDto =
  | "ready"
  | "disabled"
  | "not_configured"
  | "inactive"
  | "revoked"
  | "stale"
  | "unpaired"
  | "untested"
  | "fallback_off"
  | "unavailable";

export type AssistantReadinessDto = {
  state: AssistantConnectionState;
  connection: {
    state: AssistantConnectionStage;
    managed: boolean;
  };
  testEvidence: {
    outcome: "none" | "current" | "stale" | "failed" | "unknown";
    testedAt: string | null;
    currentTestedAt: string | null;
    errorCode: string | null;
  };
  operational: {
    eligible: boolean;
    status: AssistantOperationalStatus;
    reason:
      | "not_configured"
      | "linking"
      | "revoked"
      | "store_suspended"
      | "recipient_unverified"
      | "test_required"
      | "target_inactive"
      | null;
  };
  deliveryHealth: {
    pending: number;
    processing: number;
    sent: number;
    unknown: number;
    failed: number;
    superseded: number;
    abandoned: number;
    degraded: boolean;
  };
  conversations: {
    applicable: boolean;
    featureEnabled: boolean;
    primary: "notification_bot" | "store_bot" | "dashboard" | null;
    notificationBotStatus: ConversationEndpointStatusDto | null;
    storeBotStatus: ConversationEndpointStatusDto | null;
    notificationBotReuseAvailable: boolean;
    storeBotReuseAvailable: boolean;
    storeBotFallbackEnabled: boolean;
    merchantRelayDisabled: boolean;
  };
};

export type AssistantOverviewDto = {
  bot: {
    id: string;
    status: "linking" | "active" | "revoked";
    generation: number;
    botUsername: string | null;
    linkedTelegramUsername: string | null;
    activatedAt: string | null;
    lastTestAt: string | null;
    lastTestStatus: string | null;
    lastTestErrorCode: string | null;
  } | null;
  attempt: {
    id: string;
    state: TelegramAttemptState;
    expiresAt: string;
    deepLink: string | null;
    candidate: {
      username: string | null;
      displayName: string | null;
    } | null;
  } | null;
  target: { id: string; active: boolean; generation: number } | null;
  eventCounts: Partial<Record<string, number>>;
  intentCounts: Partial<Record<string, number>>;
  events: {
    id: string;
    eventType: string;
    eventVersion: number;
    status: string;
    attempts: number;
    nextAttemptAt: string | null;
    lastErrorCode: string | null;
    aggregateId: string;
    orderNumber: string | null;
    createdAt: string;
    sentAt: string | null;
  }[];
  readiness: AssistantReadinessDto;
};

export function toIsoOrNull(value: string | Date | null | undefined): string | null {
  if (!value) return null;
  return value instanceof Date ? value.toISOString() : value;
}

