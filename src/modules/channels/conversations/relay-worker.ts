import { activeStoreBot } from "./existing-owner-proof";
import { isProtectedRenderStaging } from "@/shared/staging-conversations";
import { and, desc, eq, gt, isNotNull, sql } from "drizzle-orm";
import {
  conversationDeliveries as deliveries, conversationTelegramMessages as mappings, conversations,
} from "@/db/schema";
import type { Database, Transaction } from "@/db/types";
import {
  allPreviewStoresEnabled, blocksConversationTransport, claimDelivery, completeDelivery, conversationPilotStores, conversationsEnabled,
  listStoresWithDueDeliveries, startDelivery, type DeliveryClaim,
} from "@/modules/conversations";
import { loadBuyerSession } from "../buyer-session";
import { decryptChannelSecret } from "../secret-box";
import type { TelegramProvider } from "../telegram-provider";
import { resolveRecipientFallback } from "./recipients";
import { contextLabel, deliveredConversationKeyboard, merchantConversationDashboardUrl, relayCopy } from "./relay-copy";
import {
  activationKey, buyerRouteFor, buyerTelegramDestination, loadRelayBots, markRecipientUnreachable, merchantRelayRoute,
  plannedMerchant, recipientReader,
} from "./relay-storage";
import { boldTitle, screenTitle, semanticSeparator } from "../message-format";
import { formatProductPrice } from "../copy";
import { getBuyerProduct } from "@/modules/catalog";
import { sendConversationReply } from "./reply-delivery";

// A classified provider request times out after eight seconds. Leave time to
// persist the result, even for a second, explicitly rejected anchor attempt.
const REQUEST_WINDOW_MS = 10_000;
const MAX_JOBS_PER_RUN = 3;

async function resolveDestination(tx: Transaction, job: DeliveryClaim) {
  if (job.recipientRole === "buyer") {
    const buyer = await buyerTelegramDestination(tx, job.storeId, job.buyerId);
    if (!buyer) return null;
    const planned = buyerRouteFor(buyer);
    if (job.route.destination !== planned.destination || job.route.stamp !== planned.stamp) return null;
    const session = await loadBuyerSession(tx, job.buyerId, job.storeId);
    return { ...buyer, locale: session?.locale ?? buyer.locale, merchant: null, storeBotUsername: buyer.username };
  }
  const planned = await plannedMerchant(tx, job.storeId, job.route);
  if (!planned || planned.deliveryUnreachable) return null;
  const merchant = planned.destination;
  const rows = await loadRelayBots(tx, job.storeId);
  const row = merchant.route === "notification_bot" ? rows?.notificationBot : rows?.storeBot;
  if (!rows || !row || row.id !== merchant.botId) return null;
  return { ...merchant, ciphertext: row.botTokenCiphertext, locale: rows.store.locale, merchant, storeBotUsername: rows.storeBot ? activeStoreBot(rows.storeBot)?.username : undefined };
}

async function finishUnavailable(db: Database, job: DeliveryClaim) {
  const known = job.recipientRole === "merchant" ? await db.transaction(async (tx) => {
    const planned = await plannedMerchant(tx, job.storeId, job.route);
    if (!planned?.deliveryUnreachable) return null;
    const fallback = await resolveRecipientFallback(recipientReader(tx), planned.destination, {
      status: "permanent_failure", fallbackAllowed: true,
    });
    return { fallback };
  }) : null;
  if (!known) return completeDelivery(db, job, { kind: "failed", failure: "route_revoked" });
  const route = merchantRelayRoute(known.fallback);
  return completeDelivery(db, job, {
    kind: "failed", failure: "rejected", fallback: route.kind === "relay" ? route : undefined,
  });
}

async function dispatch(db: Database, provider: TelegramProvider, job: DeliveryClaim) {
  const destination = await db.transaction((tx) => resolveDestination(tx, job));
  if (!destination) return finishUnavailable(db, job);
  const endpointKey = activationKey(destination);
  const chatId = destination.telegramChatId;
  const [thread] = await db.select({ context: conversations.context, contextId: conversations.contextId }).from(conversations)
    .where(and(eq(conversations.storeId, job.storeId), eq(conversations.id, job.conversationId)));
  if (!thread) return false;
  const parent = job.parent;
  const [anchor] = parent ? await db.select({ id: mappings.telegramMessageId }).from(mappings).where(and(
    eq(mappings.storeId, job.storeId), eq(mappings.conversationId, job.conversationId),
    eq(mappings.messageId, parent.id), eq(mappings.endpointKey, endpointKey), eq(mappings.chatId, chatId),
    eq(mappings.viewerRole, job.recipientRole),
    destination.bindingId ? eq(mappings.recipientBindingId, destination.bindingId) : undefined,
  )).orderBy(desc(mappings.direction), sql`${mappings.telegramMessageId}::bigint`).limit(1) : [];
  const buyer = destination.merchant
    ? await db.transaction((tx) => buyerTelegramDestination(tx, job.storeId, job.buyerId)) : null;
  const { locale } = destination;
  const copy = relayCopy[locale];
  const title = screenTitle("💬", destination.merchant ? (job.message.seq === 1 ? copy.inquiry : copy.followUp) : copy.seller);
  const buyerName = buyer?.buyer.displayName?.replace(/\s+/gu, " ").trim().slice(0, 120).toWellFormed() || copy.customer;
  const price = thread.context.kind === "product" && thread.context.priceMinor !== undefined
    ? formatProductPrice(thread.context.priceMinor, locale) : undefined;
  const product = thread.context.kind === "product" && thread.contextId && destination.storeBotUsername
    ? await getBuyerProduct(db, job.storeId, { productId: thread.contextId, locale }) : null;
  const productUrl = product && destination.storeBotUsername
    ? `https://t.me/${destination.storeBotUsername}?start=p_${product.id}` : null;
  const header = [
    title,
    ...(destination.merchant ? [`👤 ${buyerName} · #${job.conversationId.slice(0, 8)}`] : []),
    contextLabel(thread.context, locale),
    ...(destination.merchant && price ? [price] : []),
    ...(destination.merchant ? [semanticSeparator] : []),
  ].join("\n\n");
  const dashboardUrl = destination.merchant
    ? merchantConversationDashboardUrl(process.env.APP_ORIGIN, locale, job.storeId, job.conversationId) : undefined;
  let revoked = false;
  const result = await sendConversationReply(provider, destination, {
    header,
    entities: boldTitle(title),
    text: job.message.text,
    keyboard: deliveredConversationKeyboard(locale, job.recipientRole, productUrl ?? undefined, dashboardUrl),
  }, parent && {
    excerpt: parent.excerpt,
    anchor: anchor ? { ...destination, messageId: Number(anchor.id) } : null,
  }, async (phase) => {
    if (job.leaseUntil.getTime() - Date.now() <= REQUEST_WINDOW_MS) return null;
    let token: string | null = null;
    const revalidate = async (tx: Transaction) => {
      const current = await resolveDestination(tx, job);
      if (!current || current.telegramChatId !== chatId || current.bindingId !== destination.bindingId) {
        revoked = true;
        throw new RevokedDestination();
      }
      token = decryptChannelSecret(current.ciphertext);
    };
    try {
      const fenced = phase === "initial"
        ? await startDelivery(db, job, revalidate)
        : await db.transaction(async (tx) => {
          await revalidate(tx);
          const [owned] = await tx.select({ id: deliveries.id }).from(deliveries).where(and(
            eq(deliveries.storeId, job.storeId), eq(deliveries.id, job.deliveryId),
            eq(deliveries.status, "claimed"), eq(deliveries.claimToken, job.token), isNotNull(deliveries.startedAt),
            gt(deliveries.leaseUntil, sql`clock_timestamp() + interval '10 seconds'`),
          ));
          return Boolean(owned);
        });
      return fenced && job.leaseUntil.getTime() - Date.now() > REQUEST_WINDOW_MS ? token : null;
    } catch (error) {
      if (error instanceof RevokedDestination) return null;
      throw error;
    }
  });
  if (revoked) return finishUnavailable(db, job);
  switch (result.status) {
    case "sent":
      return completeDelivery(db, job, {
        kind: "sent", externalMessageId: String(result.messageId),
        map: async (tx) => {
          await tx.insert(mappings).values({
            storeId: job.storeId, endpointKey, chatId, telegramMessageId: String(result.messageId),
            conversationId: job.conversationId, messageId: job.message.id,
            recipientBindingId: destination.bindingId, viewerRole: job.recipientRole, direction: "delivered",
          });
        },
      });
    case "safe_retry":
      return completeDelivery(db, job, { kind: "retry", delaySeconds: result.retryAfterSeconds ?? 30 * 2 ** job.attempts });
    case "unknown":
      return completeDelivery(db, job, { kind: "unknown" });
    case "fenced":
      return false;
    case "reply_anchor_missing":
      return completeDelivery(db, job, { kind: "failed", failure: "rejected" });
    case "permanent_failure": {
      const merchant = destination.merchant;
      const fallback = merchant && await db.transaction((tx) =>
        resolveRecipientFallback(recipientReader(tx), merchant, result));
      const route = merchantRelayRoute(fallback);
      return completeDelivery(db, job, {
        kind: "failed", failure: result.blocked ? "blocked" : "rejected",
        fallback: route.kind === "relay" ? route : undefined,
        recordFailure: merchant && result.fallbackAllowed
          ? (tx, startedAt) => markRecipientUnreachable(tx, merchant, startedAt)
          : undefined,
      });
    }
  }
}

class RevokedDestination extends Error {}

export type ScheduleConversationDelivery = (task: () => Promise<void>) => void;

/** Run the durable worker for this message only, with room for one immediate safe fallback. */
export async function deliverTelegramConversationMessage(
  db: Database, provider: TelegramProvider, storeId: string, messageId: string,
) {
  if (blocksConversationTransport() || !conversationsEnabled(storeId)) return;
  try {
    for (let index = 0; index < 2; index++) {
      const job = await claimDelivery(db, { storeId, messageId });
      if (!job || !(await dispatch(db, provider, job))) return;
    }
  } catch {
    // The saved message remains durable. A started attempt is fenced until reconciliation.
    console.warn("Conversation delivery worker could not finish a message.");
  }
}

async function nextStores(db: Database) {
  if (allPreviewStoresEnabled()) return listStoresWithDueDeliveries(db, MAX_JOBS_PER_RUN);
  const stores = conversationPilotStores();
  if (!stores.length) return null;
  const offset = Math.floor(Date.now() / 60_000) % stores.length;
  return [...stores.slice(offset), ...stores.slice(0, offset)].slice(0, MAX_JOBS_PER_RUN);
}

/** A budget independent of checkout expiry and the order-notification scheduler. */
export async function runTelegramConversationWorker(db: Database, provider: TelegramProvider) {
  if (isProtectedRenderStaging()) return undefined;
  const stores = await nextStores(db);
  if (!stores) return undefined;
  const result = { claimed: 0, completed: 0, errors: 0 };
  for (const storeId of stores) {
    try {
      const job = await claimDelivery(db, { storeId });
      if (!job) continue;
      result.claimed++;
      if (await dispatch(db, provider, job)) result.completed++;
    } catch {
      // A started job remains fenced and is reconciled as unknown at expiry.
      result.errors++;
    }
  }
  return result;
}
