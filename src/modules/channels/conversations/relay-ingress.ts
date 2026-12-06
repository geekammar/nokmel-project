import { and, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import {
  channelBuyers, channelBuyerSessions, channelUpdates, notificationBotUpdates,
  conversationTelegramMessages as mappings, conversationTelegramPrompts as prompts, conversations, stores,
  type ChannelConnection, type NotificationBot,
} from "@/db/schema";
import type { Database, Transaction } from "@/db/types";
import {
  appendReply, conversationLimits, conversationsEnabled, getConversation, listMessages, openOrReuseAndAppend,
  type ContextRef, type ConversationActor, type MessageView, type SenderRole,
} from "@/modules/conversations";
import { AppError } from "@/modules/identity";
import { getBuyerOrder } from "@/modules/checkout";
import { getBuyerProduct } from "@/modules/catalog";
import { decryptChannelSecret } from "../secret-box";
import { sendTelegramDelivery, TelegramProviderError, type TelegramProvider, type TelegramKeyboard } from "../telegram-provider";
import type { TelegramUpdate } from "../telegram-update";
import { decodeChannelCallback } from "../validation";
import { activeNotificationBot, activeStoreBot } from "./existing-owner-proof";
import { contextLabel, conversationKeyboard, conversationTitlePrefix, relayCopy, type RelayLocale } from "./relay-copy";
import { deliverTelegramConversationMessage, type ScheduleConversationDelivery } from "./relay-worker";
import { authorizeMerchantReply, privateEndpoint, resolveRecipient, sameActivation, type BotActivation } from "./recipients";
import {
  activationKey, buyerRelayRoute, endpointNamespace, loadRelayBots, merchantRelayRoute,
  recipientReader,
} from "./relay-storage";

type BotInput = { route: "store_bot"; row: ChannelConnection } | { route: "notification_bot"; row: NotificationBot };
type ActiveBot = BotActivation & { ciphertext: string };
type Locator = { storeId: string; endpointKey: string; chatId: string; telegramMessageId: string };
type Viewer = { role: SenderRole; bindingId: string | null };
type PromptTarget = { context: ContextRef; conversationId?: never; parentId?: never }
  | { context?: never; conversationId: string; parentId: string };
const badReply = () => new AppError("forbidden", 403);

function locator(bot: BotActivation, chatId: string, messageId: number): Locator {
  return { storeId: bot.storeId, endpointKey: activationKey(bot), chatId, telegramMessageId: String(messageId) };
}

// History is a UI card in the same authenticated activation, not a delivery
// anchor. The separate locator suffix keeps it out of the worker's exact match.
function historyEndpointKey(endpointKey: string): string {
  return `${endpointKey}:history`;
}

function matchesMappingEndpoint(key: string, scope: Locator): boolean {
  return key === scope.endpointKey || key === historyEndpointKey(scope.endpointKey);
}

function mappingScope(scope: Locator) {
  return and(eq(mappings.storeId, scope.storeId),
    inArray(mappings.endpointKey, [scope.endpointKey, historyEndpointKey(scope.endpointKey)]),
    eq(mappings.chatId, scope.chatId), eq(mappings.telegramMessageId, scope.telegramMessageId));
}

async function showHistory(
  db: Database, provider: TelegramProvider, scope: Locator, mapping: typeof mappings.$inferSelect,
  token: string, text: string, keyboard: TelegramKeyboard,
) {
  const { storeId, chatId, conversationId, viewerRole, recipientBindingId } = mapping;
  const endpointKey = historyEndpointKey(scope.endpointKey);
  const key = JSON.stringify(["conversation-history", storeId, endpointKey, chatId, conversationId, viewerRole, recipientBindingId]);
  return db.transaction(async (tx) => {
    // Serialize history opens for this conversation and recipient only.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${key}, 0))`);
    const [history] = await tx.select({ id: mappings.telegramMessageId }).from(mappings).where(and(
      eq(mappings.storeId, storeId), eq(mappings.endpointKey, endpointKey), eq(mappings.chatId, chatId),
      eq(mappings.conversationId, conversationId), eq(mappings.viewerRole, viewerRole),
      recipientBindingId ? eq(mappings.recipientBindingId, recipientBindingId) : isNull(mappings.recipientBindingId),
    )).orderBy(sql`${mappings.telegramMessageId}::bigint desc`).limit(1);
    if (history) {
      try {
        await provider.editMessageText({ token, chatId, messageId: Number(history.id), text, keyboard });
        return true;
      } catch (error) {
        if (!(error instanceof TelegramProviderError)) throw error;
        if (error.code === "message_not_modified") return true;
        if (error.code !== "message_not_found") return false;
      }
    }
    const sent = await sendTelegramDelivery(provider, { token, chatId, text, keyboard });
    if (sent.status !== "sent") return false;
    await tx.insert(mappings).values({
      ...mapping, endpointKey, telegramMessageId: String(sent.messageId), direction: "delivered",
    });
    return true;
  });
}

function promptScope(scope: Locator) {
  return and(eq(prompts.storeId, scope.storeId), eq(prompts.endpointKey, scope.endpointKey),
    eq(prompts.chatId, scope.chatId), eq(prompts.telegramMessageId, scope.telegramMessageId));
}

async function readViewer(tx: Transaction, bot: ActiveBot, action: NonNullable<TelegramUpdate["message"] | TelegramUpdate["callbackQuery"]>, viewer: Viewer) {
  const endpoint = privateEndpoint(action);
  if (!endpoint) throw badReply();
  const rows = await loadRelayBots(tx, bot.storeId);
  const live = bot.route === "store_bot" ? rows?.storeBot : rows?.notificationBot;
  const activation = bot.route === "store_bot"
    ? rows?.storeBot && activeStoreBot(rows.storeBot)
    : rows?.notificationBot && activeNotificationBot(rows.notificationBot);
  if (!rows || !live || !activation || !sameActivation(bot, activation)) throw badReply();
  if (viewer.role === "merchant") {
    const allowed = viewer.bindingId && await authorizeMerchantReply(recipientReader(tx), bot, action, {
      ...bot, role: "merchant", bindingId: viewer.bindingId, telegramChatId: endpoint.telegramChatId,
    });
    if (!allowed) throw badReply();
    return { actorId: allowed.actorUserId, locale: rows.store.locale, ciphertext: live.botTokenCiphertext };
  }
  if (bot.route !== "store_bot" || viewer.bindingId !== null) throw badReply();
  const [buyer] = await tx.select({
    id: channelBuyers.id, locale: channelBuyerSessions.locale,
  }).from(channelBuyers).innerJoin(channelBuyerSessions, and(
    eq(channelBuyerSessions.storeId, channelBuyers.storeId), eq(channelBuyerSessions.buyerId, channelBuyers.id),
  )).where(and(
    eq(channelBuyers.storeId, bot.storeId), eq(channelBuyers.connectionId, bot.botId),
    eq(channelBuyers.providerBotId, bot.providerBotId), eq(channelBuyers.providerUserId, endpoint.telegramUserId),
  )).for("share", { of: channelBuyers });
  if (!buyer) throw badReply();
  return { actorId: buyer.id, locale: buyer.locale, ciphertext: live.botTokenCiphertext };
}

async function claimCallback(db: Database, bot: ActiveBot, update: TelegramUpdate) {
  const callback = update.callbackQuery!;
  if (bot.route === "store_bot") {
    const [claim] = await db.insert(channelUpdates).values({
      connectionId: bot.botId, providerBotId: bot.providerBotId, updateId: update.updateId, storeId: bot.storeId,
      status: "processed", kind: "browse", telegramChatId: callback.chat.id, callbackQueryId: callback.id,
    }).onConflictDoNothing().returning({ id: channelUpdates.updateId });
    return Boolean(claim);
  }
  const [claim] = await db.insert(notificationBotUpdates).values({
    botId: bot.botId, updateId: update.updateId, storeId: bot.storeId,
  }).onConflictDoNothing().returning({ id: notificationBotUpdates.updateId });
  return Boolean(claim);
}

async function rejectionLocale(db: Database, bot: ActiveBot, chatId: string): Promise<RelayLocale> {
  const [row] = await db.select({ storeLocale: stores.defaultLocale, buyerLocale: channelBuyerSessions.locale })
    .from(stores).leftJoin(channelBuyers, and(
      eq(channelBuyers.storeId, stores.id), eq(channelBuyers.connectionId, bot.botId),
      eq(channelBuyers.providerBotId, bot.providerBotId), eq(channelBuyers.providerUserId, chatId),
    )).leftJoin(channelBuyerSessions, and(
      eq(channelBuyerSessions.storeId, stores.id), eq(channelBuyerSessions.buyerId, channelBuyers.id),
    )).where(eq(stores.id, bot.storeId));
  return row?.buyerLocale ?? row?.storeLocale ?? "ar";
}

async function entryTarget(
  tx: Transaction, storeId: string, buyerId: string, messageId: number, data: string,
): Promise<{ target: PromptTarget; label?: string }> {
  const [session] = await tx.select().from(channelBuyerSessions).where(and(
    eq(channelBuyerSessions.storeId, storeId), eq(channelBuyerSessions.buyerId, buyerId),
  )).for("share");
  const entry = /^cv:e:(cart|order):(\d+)$/.exec(data);
  const legacy = decodeChannelCallback(data);
  const revision = entry ? Number(entry[2]) : legacy?.action === "ask_seller" ? legacy.revision : null;
  if (!session || session.navigationRevision !== revision || session.activeMessageId !== messageId) throw badReply();
  switch (entry?.[1] ?? "product") {
    case "cart":
      if (session.view !== "cart") throw badReply();
      return { target: { context: { kind: "cart" } } };
    case "order": {
      if (session.view !== "orders" || !session.lastOrderId) throw badReply();
      const order = await getBuyerOrder(tx, { storeId, buyerId }, session.lastOrderId);
      if (!order) throw badReply();
      return { target: { context: { kind: "order", id: order.id } },
        label: `${relayCopy[session.locale].order} ${order.orderNumber}` };
    }
    default: {
      if (session.view !== "product" || !session.productId) throw badReply();
      const product = await getBuyerProduct(tx, storeId, { productId: session.productId, locale: session.locale });
      if (!product) throw badReply();
      return { target: { context: { kind: "product", id: product.id } }, label: product.name };
    }
  }
}

export async function interceptConversationUpdate(
  db: Database, input: {
    bot: BotInput;
    update: TelegramUpdate;
    provider: TelegramProvider;
    scheduleConversationDelivery?: ScheduleConversationDelivery;
  },
): Promise<"processed" | "duplicate" | "recover_storefront" | null> {
  const { update, provider } = input;
  const { row, route } = input.bot;
  const { storeId, providerBotId } = row;
  const action = update.callbackQuery ?? update.message;
  const endpoint = action && privateEndpoint(action);
  if (!action || !endpoint || !providerBotId) return null;
  const enabled = conversationsEnabled(storeId);
  const data = update.callbackQuery?.data ?? "";
  const productEntry = enabled && route === "store_bot" && decodeChannelCallback(data)?.action === "ask_seller";
  const entry = productEntry || data.startsWith("cv:e:");
  const native = update.message?.replyToMessageId;
  const marked = native && update.message?.conversationReplyBotId === providerBotId;
  if (!entry && !data.startsWith("cv:") && !marked && !(enabled && native)) return null;
  const chatId = endpoint.telegramChatId;
  const activation = input.bot.route === "store_bot" ? activeStoreBot(input.bot.row) : activeNotificationBot(input.bot.row);
  const bot = activation && { ...activation, ciphertext: row.botTokenCiphertext };
  const anchorId = update.callbackQuery?.messageId ?? native;
  const scope = bot && anchorId ? locator(bot, chatId, anchorId) : null;

  let mapping: typeof mappings.$inferSelect | undefined;
  let prompt: typeof prompts.$inferSelect | undefined;
  if (enabled && native) {
    const namespace = `${endpointNamespace({ route, botId: row.id, providerBotId })}:`;
    // Lookup stale activations only to recognize them; they are never authorized.
    const [promptRows, mappingRows] = await Promise.all([
      db.select().from(prompts).where(and(eq(prompts.storeId, storeId), eq(prompts.chatId, chatId),
        eq(prompts.telegramMessageId, String(native)), sql`starts_with(${prompts.endpointKey}, ${namespace})`)),
      db.select().from(mappings).where(and(eq(mappings.storeId, storeId), eq(mappings.chatId, chatId),
        eq(mappings.telegramMessageId, String(native)), sql`starts_with(${mappings.endpointKey}, ${namespace})`)),
    ]);
    prompt = promptRows.find((row) => row.endpointKey === scope?.endpointKey) ?? promptRows[0];
    mapping = mappingRows.find((row) => scope && matchesMappingEndpoint(row.endpointKey, scope)) ?? mappingRows[0];
  }
  if (native && !marked && !mapping && !prompt && !entry && !data.startsWith("cv:")) return null;
  if (!bot || !scope) return "processed";
  const callback = update.callbackQuery;
  let locale: RelayLocale | undefined;
  let ciphertext = bot.ciphertext;
  const respond = async (text?: string) => {
    const token = decryptChannelSecret(ciphertext);
    if (callback) {
      await provider.answerCallbackQuery({ token, callbackQueryId: callback.id, text }).catch(() => undefined);
    } else if (text) {
      await sendTelegramDelivery(provider, { token, chatId, text });
    }
  };

  try {
    const continueShopping = route === "store_bot" && data === "cv:s";
    if (callback && enabled && !continueShopping && !(await claimCallback(db, bot, update))) return "duplicate";
    if (!enabled) throw badReply();
    if (callback && !entry && !data.startsWith("cv:c:")) {
      [mapping] = await db.select().from(mappings).where(mappingScope(scope));
    }
    if (callback && data.startsWith("cv:c:")) {
      const promptId = /^cv:c:([1-9]\d{0,9})$/.exec(data)?.[1];
      if (!promptId) throw badReply();
      const cancelled = await db.transaction(async (tx) => {
        const target = { ...scope, telegramMessageId: promptId };
        const [existing] = await tx.select().from(prompts).where(promptScope(target));
        if (!existing || existing.telegramUserId !== endpoint.telegramUserId) throw badReply();
        const viewer = await readViewer(tx, bot, action, { role: existing.actorRole, bindingId: existing.recipientBindingId });
        await tx.update(prompts).set({ cancelledAt: sql`clock_timestamp()` }).where(and(
          promptScope(target), isNull(prompts.consumedAt), isNull(prompts.cancelledAt),
        ));
        return viewer;
      });
      ciphertext = cancelled.ciphertext;
      await respond(relayCopy[cancelled.locale].cancel);
      return "processed";
    }
    const viewer: Viewer | null = entry ? { role: "buyer", bindingId: null } : prompt
      ? { role: prompt.actorRole, bindingId: prompt.recipientBindingId }
      : mapping ? { role: mapping.viewerRole, bindingId: mapping.recipientBindingId } : null;
    if (!viewer || (prompt && (prompt.endpointKey !== scope.endpointKey || prompt.telegramUserId !== endpoint.telegramUserId))
      || (!prompt && mapping && !matchesMappingEndpoint(mapping.endpointKey, scope))) throw badReply();
    const current = await db.transaction((tx) => readViewer(tx, bot, action, viewer));
    ({ locale, ciphertext } = current);
    const copy = relayCopy[locale];
    const authorize = async (tx: Transaction, id: string) => {
      if (id !== storeId || (await readViewer(tx, bot, action, viewer)).actorId !== current.actorId) throw badReply();
    };
    const actor: ConversationActor = viewer.role === "buyer"
      ? { kind: "buyer", buyerId: current.actorId, channel: authorize }
      : { kind: "merchant_channel", userId: current.actorId, channel: authorize };
    const token = decryptChannelSecret(ciphertext);

    if (callback) {
      const before = /^cv:h:([1-9]\d{0,9})$/.exec(data)?.[1];
      if (mapping && (data === "cv:h" || before)) {
        const conversationId = mapping.conversationId;
        const thread = await getConversation(db, { storeId, actor, conversationId });
        const page = await listMessages(db, { storeId, actor, conversationId,
          cursor: before ? { conversationId, beforeSeq: Number(before) } : undefined });
        const heading = `${conversationTitlePrefix}${copy.history}\n\n${contextLabel(thread.context, locale)}`;
        const lines: string[] = [];
        let remaining = 3_800 - heading.length;
        let next = page.nextCursor?.beforeSeq;
        for (const item of page.messages.toReversed()) {
          const who = item.senderRole === "buyer" ? copy.customer : copy.seller;
          const time = new Intl.DateTimeFormat(locale, {
            dateStyle: "short", timeStyle: "short", timeZone: "Africa/Cairo",
          }).format(item.createdAt);
          const line = `${who} · ${time}\n${item.text}`;
          if (line.length + 2 > remaining) {
            next = item.seq + 1;
            break;
          }
          lines.unshift(line);
          remaining -= line.length + 2;
        }
        const shown = await showHistory(db, provider, scope, mapping, token, [heading, ...lines].join("\n\n"),
          conversationKeyboard(locale, viewer.role, { olderPage: Boolean(before), nextCursor: next ?? undefined }));
        await respond(shown ? undefined : copy.invalid);
        return "processed";
      }
      if (mapping && continueShopping && actor.kind === "buyer") {
        await getConversation(db, { storeId, actor, conversationId: mapping.conversationId });
        // The commerce delivery path owns the webhook claim and view lease.
        return "recover_storefront";
      }
      if (!entry && (data !== "cv:r" || !mapping)) throw badReply();
      const { target, label } = entry
        ? await db.transaction((tx) => entryTarget(tx, storeId, current.actorId, callback.messageId, data))
        : { target: { conversationId: mapping!.conversationId, parentId: mapping!.messageId }, label: undefined };
      const opened = await sendTelegramDelivery(provider, { token, chatId,
        text: `${conversationTitlePrefix}${copy.prompt}${label ? `\n${label}` : ""}`, forceReply: {},
      });
      if (opened.status !== "sent") {
        await respond(copy.invalid);
        return "processed";
      }
      await db.insert(prompts).values({
        ...locator(bot, chatId, opened.messageId), ...target, telegramUserId: endpoint.telegramUserId,
        actorRole: viewer.role, recipientBindingId: viewer.bindingId,
        expiresAt: sql`clock_timestamp() + ${conversationLimits.promptMinutes} * interval '1 minute'`,
      });
      await sendTelegramDelivery(provider, { token, chatId, text: `${conversationTitlePrefix}${copy.cancelPrompt}`,
        keyboard: [[{ text: copy.cancel, callbackData: `cv:c:${opened.messageId}` }]],
      });
      await respond();
      return "processed";
    }

    const message = update.message;
    if (!message?.text || message.mediaKind) throw badReply();
    const conversationId = prompt?.conversationId ?? mapping?.conversationId;
    const parentId = prompt?.parentId ?? mapping?.messageId;
    const delivery = await db.transaction(async (tx) => {
      if (viewer.role === "buyer") return merchantRelayRoute(await resolveRecipient(recipientReader(tx), storeId));
      if (!conversationId) throw badReply();
      const [thread] = await tx.select({ buyerId: conversations.buyerId }).from(conversations)
        .where(and(eq(conversations.storeId, storeId), eq(conversations.id, conversationId)));
      if (!thread) throw badReply();
      return buyerRelayRoute(tx, storeId, thread.buyerId);
    });
    const append = {
      storeId, actor, route: delivery, text: message.text,
      source: { kind: "channel" as const, endpoint: endpointNamespace(bot), updateKey: String(update.updateId),
        messageKey: `${chatId}:${message.messageId}` },
      afterAppend: async (tx: Transaction, canonical: MessageView) => {
        if (prompt) {
          const [consumed] = await tx.update(prompts).set({ consumedAt: sql`clock_timestamp()` }).where(and(
            promptScope(scope), eq(prompts.id, prompt.id), isNull(prompts.cancelledAt), isNull(prompts.consumedAt),
            gt(prompts.expiresAt, sql`clock_timestamp()`),
          )).returning({ id: prompts.id });
          if (!consumed) throw badReply();
        }
        await tx.insert(mappings).values({
          ...locator(bot, chatId, message.messageId), conversationId: canonical.conversationId, messageId: canonical.id,
          recipientBindingId: viewer.bindingId, viewerRole: viewer.role, direction: "inbound",
        });
      },
    };
    const result = prompt?.context && actor.kind === "buyer"
      ? await openOrReuseAndAppend(db, { ...append, actor, context: prompt.context })
      : conversationId && parentId ? await appendReply(db, { ...append, conversationId, parentId }) : null;
    if (!result) throw badReply();
    if (result.message.delivery.status === "pending") {
      input.scheduleConversationDelivery?.(() =>
        deliverTelegramConversationMessage(db, provider, storeId, result.message.id));
    }
    if (result.replayed) return "duplicate";
    if (prompt?.context) {
      const saved = await sendTelegramDelivery(provider, { token, chatId,
        text: `${conversationTitlePrefix}${copy.saved}`,
        keyboard: conversationKeyboard(locale, "buyer"),
      });
      if (saved.status === "sent") {
        await db.insert(mappings).values({
          ...locator(bot, chatId, saved.messageId), conversationId: result.message.conversationId,
          messageId: result.message.id, viewerRole: "buyer", direction: "delivered",
        });
      }
    } else if (viewer.role === "merchant") {
      await respond(`${conversationTitlePrefix}${copy.merchantSaved}`);
    }
    return "processed";
  } catch (error) {
    if (!(error instanceof AppError) || error.status >= 500) throw error;
    const copy = relayCopy[locale ?? await rejectionLocale(db, bot, chatId)];
    await respond(callback ? copy.invalid : `${conversationTitlePrefix}${copy.invalid}`);
    return "processed";
  }
}
