import { and, desc, eq, inArray, sql } from "drizzle-orm";
import type { Database } from "@/db/types";
import {
  notificationBotAttempts,
  notificationBots,
  notificationEvents,
  notificationIntents,
  type NotificationBot,
  type NotificationBotAttempt,
  type NotificationEvent,
} from "@/db/schema";
import {
  assertUuid,
  isMerchantWriter,
  requireMerchantWorkspaceAccess,
  type Principal,
} from "../identity";
import { loadActiveMerchantTarget } from "./targets";

export const NOTIFICATION_EVENT_PAGE_LIMIT = 20;

export type NotificationAttemptView = {
  id: string;
  state:
    | "awaiting_telegram"
    | "candidate_recorded"
    | "confirmed"
    | "expired"
    | "ambiguous"
    | "superseded";
  expiresAt: Date;
  deepLink: string | null;
  candidate: {
    username: string | null;
    displayName: string | null;
  } | null;
};

export type NotificationEventView = {
  id: string;
  eventType: string;
  eventVersion: number;
  status: NotificationEvent["status"];
  attempts: number;
  nextAttemptAt: Date | null;
  lastErrorCode: string | null;
  aggregateId: string;
  orderNumber: string | null;
  createdAt: Date;
  sentAt: Date | null;
};

export type NotificationDeliveryOverview = {
  bot: {
    id: string;
    status: NotificationBot["status"];
    generation: number;
    botUsername: string | null;
    linkedTelegramUsername: string | null;
    activatedAt: Date | null;
    lastTestAt: Date | null;
    lastTestStatus: string | null;
    lastTestErrorCode: string | null;
  } | null;
  attempt: NotificationAttemptView | null;
  target: {
    id: string;
    active: boolean;
    generation: number;
  } | null;
  eventCounts: Partial<Record<NotificationEvent["status"], number>>;
  intentCounts: Partial<Record<"pending" | "sent" | "unknown" | "failed", number>>;
  events: NotificationEventView[];
};

function attemptView(
  attempt: NotificationBotAttempt | null,
  now: Date,
  canManageLink: boolean,
): NotificationAttemptView | null {
  if (!attempt) return null;
  const pending =
    attempt.state === "awaiting_telegram" || attempt.state === "candidate_recorded";
  const state =
    pending && attempt.expiresAt.getTime() <= now.getTime() ? "expired" : attempt.state;
  return {
    id: attempt.id,
    state,
    expiresAt: attempt.expiresAt,
    deepLink: null,
    candidate:
      canManageLink && attempt.candidateTelegramUserId && attempt.candidateChatId
        ? {
            username: attempt.candidateUsername,
            displayName: attempt.candidateDisplayName,
          }
        : null,
  };
}

function eventView(event: NotificationEvent): NotificationEventView {
  const orderNumber =
    event.payload && typeof event.payload.orderNumber === "string"
      ? event.payload.orderNumber
      : null;
  return {
    id: event.id,
    eventType: event.eventType,
    eventVersion: event.eventVersion,
    status: event.status,
    attempts: event.attempts,
    nextAttemptAt: event.nextAttemptAt,
    lastErrorCode: event.lastErrorCode,
    aggregateId: event.aggregateId,
    orderNumber,
    createdAt: event.createdAt,
    sentAt: event.sentAt,
  };
}

export async function getNotificationDeliveryOverview(
  db: Database,
  actor: Principal | null,
  storeIdValue: unknown,
  now = new Date(),
): Promise<NotificationDeliveryOverview> {
  const storeId = assertUuid(storeIdValue, "storeId");
  const access = await requireMerchantWorkspaceAccess(db, actor, storeId, "read");

  const [bot] = await db
    .select()
    .from(notificationBots)
    .where(eq(notificationBots.storeId, storeId))
    .limit(1);

  const attempt = bot
    ? (
        await db
          .select()
          .from(notificationBotAttempts)
          .where(eq(notificationBotAttempts.botId, bot.id))
          .orderBy(desc(notificationBotAttempts.createdAt), desc(notificationBotAttempts.id))
          .limit(1)
      )[0] ?? null
    : null;

  const target = await loadActiveMerchantTarget(db, storeId);

  const eventRows = await db
    .select({
      status: notificationEvents.status,
      count: sql<number>`count(*)::int`,
    })
    .from(notificationEvents)
    .where(eq(notificationEvents.storeId, storeId))
    .groupBy(notificationEvents.status);

  const intentRows = await db
    .select({
      status: notificationIntents.status,
      count: sql<number>`count(*)::int`,
    })
    .from(notificationIntents)
    .where(
      and(
        eq(notificationIntents.storeId, storeId),
        inArray(notificationIntents.status, ["pending", "sent", "unknown", "failed"]),
      ),
    )
    .groupBy(notificationIntents.status);

  const recent = await db
    .select()
    .from(notificationEvents)
    .where(eq(notificationEvents.storeId, storeId))
    .orderBy(desc(notificationEvents.createdAt), desc(notificationEvents.id))
    .limit(NOTIFICATION_EVENT_PAGE_LIMIT);

  const eventCounts: NotificationDeliveryOverview["eventCounts"] = {};
  for (const row of eventRows) eventCounts[row.status] = Number(row.count);
  const intentCounts: NotificationDeliveryOverview["intentCounts"] = {};
  for (const row of intentRows) {
    if (
      row.status === "pending" ||
      row.status === "sent" ||
      row.status === "unknown" ||
      row.status === "failed"
    ) {
      intentCounts[row.status] = Number(row.count);
    }
  }

  return {
    bot: bot
      ? {
          id: bot.id,
          status: bot.status,
          generation: bot.generation,
          botUsername: bot.botUsername,
          linkedTelegramUsername: bot.linkedTelegramUsername,
          activatedAt: bot.activatedAt,
          lastTestAt: bot.lastTestAt,
          lastTestStatus: bot.lastTestStatus,
          lastTestErrorCode: bot.lastTestErrorCode,
        }
      : null,
    attempt: bot ? attemptView(attempt, now, isMerchantWriter(access.role)) : null,
    target: target
      ? { id: target.id, active: target.active, generation: target.generation }
      : null,
    eventCounts,
    intentCounts,
    events: recent.map(eventView),
  };
}

