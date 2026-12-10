import "server-only";

import { and, desc, eq, gte, lte, sql } from "drizzle-orm";
import {
  channelConnections, channelUpdates, notificationBots, notificationDeliveryAttempts,
  notificationEvents, notificationTargets, stores,
} from "@/db/schema";
import type { Database, Transaction } from "@/db/types";
import { getBuyerCatalog } from "@/modules/catalog";
import { AppError, assertUuid } from "@/modules/identity";
import { founderRead } from "./founder-read";

// An age label for an observation, not a polling interval or a health SLA.
const EVIDENCE_MAX_AGE_MS = 24 * 60 * 60 * 1000;

type Failure = "provider_rejected" | "provider_unavailable" | "ambiguous"
  | "destination_rejected" | "bot_blocked" | "rate_limited";

type Observation = {
  source: "provider_verification" | "storefront_update" | "notification_test" | "notification_delivery";
  observedAt: string;
  outcome: "verified_setup" | "processed" | "delivering" | "sent" | "failed" | "abandoned" | "unknown";
  failure: Failure | null;
};

type BotEvidence = {
  evidenceState: "not_configured" | "unknown" | "stale" | "degraded" | "confirmed";
  lastObservation: Observation | null;
};

type RecordedObservation = Omit<Observation, "observedAt"> & { observedAt: Date };

export type SupportLite = {
  storeId: string;
  lifecycleStatus: (typeof stores.$inferSelect)["status"];
  readiness: {
    storefrontIdentityConfigured: boolean;
    hasPublishedCatalogItem: boolean;
    hasVerifiedBuyerLink: boolean;
  };
  storeBot: BotEvidence & { connectionStatus: "not_configured" | (typeof channelConnections.$inferSelect)["status"] };
  notificationBot: BotEvidence & { connectionStatus: "not_configured" | (typeof notificationBots.$inferSelect)["status"] };
};

function safeFailure(code: string | null): Failure | null {
  switch (code) {
    case "provider_rejected":
    case "provider_unavailable":
    case "ambiguous":
    case "destination_rejected":
    case "bot_blocked":
    case "rate_limited":
      return code;
    default:
      return null;
  }
}

function describeEvidence(
  connectionStatus: SupportLite["storeBot"]["connectionStatus"] | SupportLite["notificationBot"]["connectionStatus"],
  now: Date,
  observation: RecordedObservation | null,
): BotEvidence {
  const lastObservation = observation
    ? { ...observation, observedAt: observation.observedAt.toISOString() }
    : null;
  if (connectionStatus === "not_configured") return { evidenceState: "not_configured", lastObservation: null };
  if (connectionStatus === "revoked" || connectionStatus === "suspended") {
    return { evidenceState: "degraded", lastObservation };
  }
  if (!observation) return { evidenceState: "unknown", lastObservation };
  if (now.getTime() - observation.observedAt.getTime() >= EVIDENCE_MAX_AGE_MS) {
    return { evidenceState: "stale", lastObservation };
  }
  if (observation.outcome === "failed" || observation.outcome === "abandoned") {
    return { evidenceState: "degraded", lastObservation };
  }
  // Confirmation applies only to the named observation. Setup and ambiguous
  // outcomes never confirm current operation.
  if (observation.outcome === "processed" || observation.outcome === "sent") {
    return { evidenceState: "confirmed", lastObservation };
  }
  return { evidenceState: "unknown", lastObservation };
}

function setupObservation(verifiedAt: Date | null | undefined, now: Date) {
  if (!verifiedAt || verifiedAt > now) return null;
  return {
    source: "provider_verification", observedAt: verifiedAt, outcome: "verified_setup", failure: null,
  } as const;
}

async function readStoreBot(tx: Transaction, storeId: string, now: Date) {
  const [connection] = await tx.select({
    id: channelConnections.id,
    status: channelConnections.status,
    providerBotId: channelConnections.providerBotId,
    providerVerifiedAt: channelConnections.providerVerifiedAt,
    activatedAt: channelConnections.activatedAt,
    // Same username predicate as the buyer-link builder; only its boolean is needed here.
    hasBuyerUsername: sql<boolean>`coalesce(${channelConnections.botUsername} ~ '^[A-Za-z][A-Za-z0-9_]{4,31}$', false)`,
  }).from(channelConnections).where(and(
    eq(channelConnections.storeId, storeId), eq(channelConnections.provider, "telegram"),
  )).limit(1);
  const connectionStatus = connection?.status ?? "not_configured";
  const verified = setupObservation(connection?.providerVerifiedAt, now);
  const hasVerifiedBuyerLink = connection?.status === "active" && verified !== null && connection.hasBuyerUsername;

  // Connection rows can be reused. Fence activity by both provider bot
  // identity and the current activation, even when relinking the same bot.
  const update = connection?.status === "active" && verified && connection.activatedAt && connection.providerBotId
    ? (await tx.select({
      observedAt: channelUpdates.receivedAt,
      outcome: channelUpdates.status,
      errorCode: channelUpdates.lastErrorCode,
    }).from(channelUpdates).where(and(
      eq(channelUpdates.storeId, storeId),
      eq(channelUpdates.connectionId, connection.id),
      eq(channelUpdates.providerBotId, connection.providerBotId),
      eq(channelUpdates.kind, "browse"),
      gte(channelUpdates.receivedAt, connection.activatedAt),
      gte(channelUpdates.receivedAt, verified.observedAt),
      lte(channelUpdates.receivedAt, now),
    )).orderBy(desc(channelUpdates.receivedAt), desc(channelUpdates.updateId)).limit(1))[0]
    : undefined;
  return {
    hasVerifiedBuyerLink,
    bot: {
      connectionStatus,
      ...describeEvidence(connectionStatus, now, update ? {
        source: "storefront_update",
        observedAt: update.observedAt,
        outcome: update.outcome,
        failure: update.outcome === "failed" || update.outcome === "abandoned" ? safeFailure(update.errorCode) : null,
      } : verified),
    },
  };
}

async function readNotificationBot(tx: Transaction, storeId: string, now: Date): Promise<SupportLite["notificationBot"]> {
  const [bot] = await tx.select({
    id: notificationBots.id,
    generation: notificationBots.generation,
    status: notificationBots.status,
    activatedAt: notificationBots.activatedAt,
    providerVerifiedAt: notificationBots.providerVerifiedAt,
    testedAt: notificationBots.lastTestAt,
    testStatus: notificationBots.lastTestStatus,
    testError: notificationBots.lastTestErrorCode,
  }).from(notificationBots).where(and(
    eq(notificationBots.storeId, storeId), eq(notificationBots.provider, "telegram"),
  )).limit(1);
  const connectionStatus = bot?.status ?? "not_configured";
  const verified = setupObservation(bot?.providerVerifiedAt, now);
  let lastObservation: RecordedObservation | null = verified;
  if (bot?.status !== "active" || !verified || !bot.activatedAt) {
    return { connectionStatus, ...describeEvidence(connectionStatus, now, lastObservation) };
  }

  const activeSince = bot.activatedAt >= verified.observedAt ? bot.activatedAt : verified.observedAt;
  if (bot.testedAt && bot.testedAt >= activeSince && bot.testedAt <= now) {
    lastObservation = {
      source: "notification_test",
      observedAt: bot.testedAt,
      outcome: bot.testStatus === "sent" || bot.testStatus === "failed" ? bot.testStatus : "unknown",
      failure: bot.testStatus === "sent" ? null : safeFailure(bot.testError),
    };
  }

  // Use completed attempts for the current target generation. Event payloads,
  // aggregate identifiers and provider message IDs are never selected.
  const [delivery] = await tx.select({
    observedAt: notificationDeliveryAttempts.finishedAt,
    outcome: notificationDeliveryAttempts.outcome,
    errorCode: notificationDeliveryAttempts.errorCode,
  }).from(notificationDeliveryAttempts).innerJoin(notificationEvents, and(
    eq(notificationEvents.id, notificationDeliveryAttempts.eventId),
    eq(notificationEvents.storeId, notificationDeliveryAttempts.storeId),
  )).innerJoin(notificationTargets, and(
    eq(notificationTargets.id, notificationEvents.targetId),
    eq(notificationTargets.storeId, notificationEvents.storeId),
    eq(notificationTargets.generation, notificationEvents.targetGeneration),
  )).where(and(
    eq(notificationDeliveryAttempts.storeId, storeId),
    eq(notificationTargets.botId, bot.id),
    eq(notificationTargets.generation, bot.generation),
    eq(notificationTargets.active, true),
    gte(notificationDeliveryAttempts.startedAt, activeSince),
    lte(notificationDeliveryAttempts.finishedAt, now),
  )).orderBy(desc(notificationDeliveryAttempts.finishedAt), desc(notificationDeliveryAttempts.id)).limit(1);
  if (delivery && (!lastObservation || delivery.observedAt >= lastObservation.observedAt)) {
    lastObservation = {
      source: "notification_delivery",
      observedAt: delivery.observedAt,
      outcome: delivery.outcome === "retry" || delivery.outcome === "terminal" ? "failed" : delivery.outcome,
      failure: delivery.outcome === "sent" ? null : safeFailure(delivery.errorCode),
    };
  }
  return { connectionStatus, ...describeEvidence(connectionStatus, now, lastObservation) };
}

export function getSupportLite(db: Database, sessionToken: string | undefined, storeIdValue: unknown): Promise<SupportLite> {
  return founderRead(db, sessionToken, async (tx, now) => {
    const storeId = assertUuid(storeIdValue, "storeId");
    const [store] = await tx.select({
      lifecycleStatus: stores.status,
      // Match the merchant Home setup checklist without selecting contact values.
      identityConfigured: sql<boolean>`(${stores.nameAr} <> '' and ${stores.nameEn} <> ''
        and ${stores.greetingAr} <> '' and ${stores.greetingEn} <> '' and ${stores.supportPhone} <> '')`,
    }).from(stores).where(eq(stores.id, storeId)).limit(1);
    if (!store) throw new AppError("not_found", 404);

    const [{ hasVerifiedBuyerLink, bot: storeBot }, notificationBot, catalog] = await Promise.all([
      readStoreBot(tx, storeId, now),
      readNotificationBot(tx, storeId, now),
      getBuyerCatalog(tx, storeId, { locale: "en", limit: 1 }),
    ]);
    return {
      storeId,
      lifecycleStatus: store.lifecycleStatus,
      readiness: {
        storefrontIdentityConfigured: store.identityConfigured,
        hasPublishedCatalogItem: catalog.items.length > 0,
        hasVerifiedBuyerLink,
      },
      storeBot,
      notificationBot,
    };
  });
}
