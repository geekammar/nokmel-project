import type { AssistantOverviewDto, ChannelStatusDto, ManagedBotAttemptDto } from "./types";
import type { StoreBotHubSummary } from "./telegram-hub-nav-v2";

export type SheetOutcomeKind = "definite" | "uncertain" | "completed" | "changed";

export type SheetOutcome = {
  kind: SheetOutcomeKind;
  message: string;
};

const DEFINITE_ERROR_CODES = new Set([
  "forbidden",
  "unauthorized",
  "not_found",
  "invalid_input",
  "linking_disabled",
  "notification_bot_disabled",
  "notification_already_sent",
  "notification_delivery_busy",
  "notification_recovery_not_allowed",
  "notification_target_inactive",
  "conflict",
  "channel_bot_taken",
  "store_suspended",
  "expired",
  "ambiguous",
  "superseded",
]);

/**
 * Distinguishes definite server rejections (do not blind-retry) from uncertain
 * transport/server failures where the write may have committed on the server.
 */
export function classifyTelegramErrorCode(code: string): "definite" | "uncertain" {
  if (DEFINITE_ERROR_CODES.has(code)) return "definite";
  return "uncertain";
}

export function deriveStoreBotHubSummary(
  status: ChannelStatusDto,
  managedAttempt?: ManagedBotAttemptDto | null,
): { hubState: StoreBotHubSummary; botUsername: string | null } {
  const conn = status.connection;
  if (conn?.status === "active") {
    return {
      hubState: conn.buyerLink ? "connected" : "needs_attention",
      botUsername: conn.botUsername,
    };
  }
  if (conn?.status === "suspended") {
    return { hubState: "suspended", botUsername: null };
  }
  const hasLiveManaged = Boolean(
    managedAttempt &&
      !managedAttempt.expired &&
      (managedAttempt.managerLink || managedAttempt.botUsername || managedAttempt.recoveryPending),
  );
  if (
    conn?.status === "linking" ||
    status.attempt?.state === "awaiting_telegram" ||
    status.attempt?.state === "candidate_recorded" ||
    hasLiveManaged
  ) {
    return {
      hubState: "linking",
      botUsername: conn?.botUsername ?? managedAttempt?.botUsername ?? null,
    };
  }
  return { hubState: "unlinked", botUsername: null };
}

export function deriveAssistantHubSnapshot(overview: AssistantOverviewDto) {
  return {
    state: overview.readiness.state,
    botUsername: overview.bot?.status === "revoked" ? null : overview.bot?.botUsername ?? null,
    testOutcome: overview.readiness.testEvidence.outcome,
    degraded: overview.readiness.deliveryHealth.degraded,
    conversationPrimary: overview.readiness.conversations.primary,
  };
}
