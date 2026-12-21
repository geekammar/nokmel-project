import { isProtectedRenderStaging } from "@/shared/staging-conversations";
import { stagingTelegramStoreEnabled } from "@/shared/staging-telegram";
import { and, desc, eq, gt, isNull } from "drizzle-orm";
import { managedBotAttempts } from "@/db/schema";
import type { Database } from "@/db/types";
import { conversationsEnabled } from "@/modules/conversations";
import { assertUuid, requireMerchantWorkspaceAccess, type Principal } from "../identity";
import { getNotificationDeliveryOverview, type NotificationDeliveryOverview } from "../notifications";
import {
  loadConversationRouteReadiness,
  type ConversationEndpointStatus,
  type ConversationRouteReadiness,
} from "./conversations/inbox-readiness";
import { managedBotsEnabled } from "./managed-bot-config";
import {
  inspectMerchantNotificationRecipient,
  type MerchantRecipientIneligibilityReason,
} from "./merchant-notification-recipient";

export type MerchantAssistantState =
  | "unconfigured"
  | "creating"
  | "awaiting_start"
  | "awaiting_confirm"
  | "connected_untested"
  | "ready"
  | "attention"
  | "revoked";

export type MerchantTestEvidenceOutcome =
  | "none"
  | "current"
  | "stale"
  | "failed"
  | "unknown";

export type MerchantAssistantReadiness = {
  state: MerchantAssistantState;
  connection: {
    state:
      | "unconfigured"
      | "creating"
      | "awaiting_start"
      | "awaiting_confirm"
      | "connected"
      | "attention"
      | "revoked";
    managed: boolean;
  };
  testEvidence: {
    outcome: MerchantTestEvidenceOutcome;
    testedAt: Date | null;
    currentTestedAt: Date | null;
    errorCode: string | null;
  };
  operational: {
    eligible: boolean;
    status: "unconfigured" | "linking" | "untested" | "ready" | "blocked" | "revoked";
    reason: MerchantRecipientIneligibilityReason | null;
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
    notificationBotStatus: ConversationEndpointStatus | null;
    storeBotStatus: ConversationEndpointStatus | null;
    /** Current owner evidence exists for a one-action consent reuse. */
    notificationBotReuseAvailable: boolean;
    storeBotReuseAvailable: boolean;
    storeBotFallbackEnabled: boolean;
    merchantRelayDisabled: boolean;
  };
};

export type MerchantAssistantOverview = NotificationDeliveryOverview & {
  readiness: MerchantAssistantReadiness;
};

/**
 * Server-owned redacted C4 readiness read model for the Merchant Assistant.
 *
 * Reuses existing authorization (`requireMerchantWorkspaceAccess`), operational
 * recipient eligibility (`inspectMerchantNotificationRecipient` / C1),
 * notification observability (`getNotificationDeliveryOverview`), and
 * conversation readiness (`loadConversationRouteReadiness`) without duplicating
 * any policy engine or exposing credentials or private proof.
 */
export async function getMerchantAssistantOverview(
  db: Database,
  actor: Principal | null,
  storeIdValue: unknown,
  options: {
    now?: Date;
    conversationReadiness?: ConversationRouteReadiness | null;
  } = {},
): Promise<MerchantAssistantOverview> {
  const storeId = assertUuid(storeIdValue, "storeId");
  const now = options.now ?? new Date();
  const access = await requireMerchantWorkspaceAccess(db, actor, storeId, "read");
  const featureEnabled = conversationsEnabled(storeId);
  const conversationsApplicable =
    (!isProtectedRenderStaging() || stagingTelegramStoreEnabled(storeId)) && access.role === "owner" && access.storeStatus === "active" && featureEnabled;

  const [overview, eligibility, liveManagedRows, conversationReadiness] = await Promise.all([
    getNotificationDeliveryOverview(db, actor, storeId, now),
    inspectMerchantNotificationRecipient(db, { storeId }),
    managedBotsEnabled()
      ? db
          .select({ id: managedBotAttempts.id })
          .from(managedBotAttempts)
          .where(
            and(
              eq(managedBotAttempts.storeId, storeId),
              eq(managedBotAttempts.purpose, "merchant"),
              isNull(managedBotAttempts.revokedAt),
              isNull(managedBotAttempts.provisionedAt),
              gt(managedBotAttempts.expiresAt, now),
            ),
          )
          .orderBy(desc(managedBotAttempts.createdAt))
          .limit(1)
      : Promise.resolve([]),
    options.conversationReadiness !== undefined
      ? Promise.resolve(options.conversationReadiness)
      : conversationsApplicable
        ? loadConversationRouteReadiness(db, storeId, undefined, actor?.userId)
        : Promise.resolve(null),
  ]);

  const hasLiveManagedAttempt = liveManagedRows.length > 0;
  const bot = overview.bot;
  const attempt = overview.attempt;

  const currentTestedAt =
    bot?.status === "active" &&
    bot.lastTestStatus === "sent" &&
    bot.lastTestAt &&
    bot.activatedAt &&
    bot.lastTestAt.getTime() >= bot.activatedAt.getTime()
      ? bot.lastTestAt
      : null;
  const testOutcome: MerchantTestEvidenceOutcome =
    !bot || bot.status === "revoked"
      ? "none"
      : bot.lastTestStatus === "sent"
        ? currentTestedAt
          ? "current"
          : "stale"
        : bot.lastTestStatus === "unknown"
          ? "unknown"
          : bot.lastTestStatus === "failed"
            ? "failed"
            : "none";

  // Independent reads can straddle a relink or a newer test. Only present
  // eligibility when the proof belongs to the exact visible activation.
  const operationalEligible = eligibility.eligible &&
    bot?.status === "active" &&
    bot.id === eligibility.recipient.botId &&
    bot.generation === eligibility.recipient.generation &&
    bot.activatedAt?.getTime() === eligibility.recipient.activatedAt.getTime() &&
    currentTestedAt?.getTime() === eligibility.testedAt.getTime() &&
    overview.target?.active === true &&
    overview.target.generation === bot.generation;
  const operationalReason = eligibility.eligible
    ? operationalEligible ? null : "recipient_unverified" as const
    : eligibility.reason;

  const connectionState: MerchantAssistantReadiness["connection"]["state"] = !bot
    ? hasLiveManagedAttempt
      ? "creating"
      : "unconfigured"
    : bot.status === "revoked"
      ? hasLiveManagedAttempt
        ? "creating"
        : "revoked"
      : bot.status === "linking"
        ? attempt?.state === "candidate_recorded"
          ? "awaiting_confirm"
          : attempt?.state === "awaiting_telegram"
            ? "awaiting_start"
            : "attention"
        : "connected";

  const pending = overview.eventCounts.pending ?? 0;
  const processing = overview.eventCounts.processing ?? 0;
  const sent = overview.eventCounts.sent ?? 0;
  const unknown = overview.eventCounts.unknown ?? 0;
  const failed = overview.eventCounts.failed ?? 0;
  const superseded = overview.eventCounts.superseded ?? 0;
  const abandoned = overview.eventCounts.abandoned ?? 0;
  const degraded = failed + unknown > 0;

  const operationalStatus: MerchantAssistantReadiness["operational"]["status"] =
    !bot || bot.status === "revoked"
      ? bot?.status === "revoked"
        ? "revoked"
        : "unconfigured"
      : bot.status === "linking"
        ? "linking"
        : operationalEligible
          ? "ready"
          : operationalReason === "test_required"
            ? "untested"
            : "blocked";

  let state: MerchantAssistantState;
  if (connectionState === "unconfigured") state = "unconfigured";
  else if (connectionState === "creating") state = "creating";
  else if (connectionState === "revoked") state = "revoked";
  else if (connectionState === "awaiting_start") state = "awaiting_start";
  else if (connectionState === "awaiting_confirm") state = "awaiting_confirm";
  else if (connectionState === "attention") state = "attention";
  else if (!operationalEligible) {
    state =
      operationalReason === "test_required" && testOutcome === "none"
        ? "connected_untested"
        : "attention";
  } else if (degraded) {
    state = "attention";
  } else {
    state = "ready";
  }

  return {
    ...overview,
    readiness: {
      state,
      connection: {
        state: connectionState,
        managed: eligibility.managed,
      },
      testEvidence: {
        outcome: testOutcome,
        testedAt: bot && bot.status !== "revoked" ? bot.lastTestAt : null,
        currentTestedAt,
        errorCode: bot && bot.status !== "revoked" ? bot.lastTestErrorCode : null,
      },
      operational: {
        eligible: operationalEligible,
        status: operationalStatus,
        reason: operationalReason,
      },
      deliveryHealth: {
        pending,
        processing,
        sent,
        unknown,
        failed,
        superseded,
        abandoned,
        degraded,
      },
      conversations: conversationReadiness
        ? {
            applicable: true,
            featureEnabled,
            primary: conversationReadiness.primary,
            notificationBotStatus: conversationReadiness.notificationBot.status,
            storeBotStatus: conversationReadiness.storeBot.status,
            notificationBotReuseAvailable: conversationReadiness.notificationBot.reuseAvailable,
            storeBotReuseAvailable: conversationReadiness.storeBot.reuseAvailable,
            storeBotFallbackEnabled: conversationReadiness.storeBotFallbackEnabled,
            merchantRelayDisabled: conversationReadiness.merchantRelayDisabled,
          }
        : {
            applicable: false,
            featureEnabled,
            primary: null,
            notificationBotStatus: null,
            storeBotStatus: null,
            notificationBotReuseAvailable: false,
            storeBotReuseAvailable: false,
            storeBotFallbackEnabled: false,
            merchantRelayDisabled: false,
          },
    },
  };
}
