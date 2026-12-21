import { displayAuthoredText } from "@/shared/product-name-snapshot";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import {
  channelBuyers, channelBuyerSessions, channelUpdates, notificationBotUpdates,
  conversationTelegramMessages as mappings, conversationTelegramPrompts as prompts, conversations, stores,
  type ChannelConnection, type NotificationBot,
} from "@/db/schema";
import type { Database, Transaction } from "@/db/types";
import { lockedBuyerRow } from "@/db/channel-buyer-lock";
import {
  appendReply, conversationsEnabled, getConversation, getConversationMessage, listMessages, openOrReuseAndAppend, retryRejectedReply,
  type ContextRef, type ConversationActor, type MessageView, type SenderRole,
} from "@/modules/conversations";
import { AppError } from "@/modules/identity";
import { resolveStorefrontLabels, storefrontLabelOr } from "@/shared/storefront-labels";
import { getBuyerOrder, loadCheckoutPolicy } from "@/modules/checkout";
import { isStagingOptionalDeliveryAreaEnabled } from "@/shared/staging-delivery";
import { getBuyerProduct } from "@/modules/catalog";
import { channelBotCopy } from "../copy";
import { decryptChannelSecret } from "../secret-box";
import { sendTelegramDelivery, TelegramProviderError, type TelegramProvider, type TelegramKeyboard } from "../telegram-provider";
import { isCommand, type TelegramUpdate } from "../telegram-update";
import { decodeChannelCallback } from "../validation";
import { activeNotificationBot, activeStoreBot } from "./existing-owner-proof";
import { contextLabel, conversationKeyboard, conversationPrompt, conversationTitlePrefix, relayCopy, type RelayLocale } from "./relay-copy";
import type { ScheduleConversationDelivery } from "./relay-worker";
import { confirmRelaySend, controlEndpoint, followUpControlEndpoint } from "./relay-feedback";
import {
  cancelRelayPrompt, consumeRelayPrompt, findPlainPrompt, openRelayPrompt, relayPromptScope,
  removePromptMessages, retirePrompts, shoppingInput,
} from "./relay-prompts";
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

function mappingScope(scope: Locator, allowControl: boolean) {
  return and(eq(mappings.storeId, scope.storeId),
    inArray(mappings.endpointKey, [scope.endpointKey, historyEndpointKey(scope.endpointKey), ...(allowControl ? [controlEndpoint(scope.endpointKey), followUpControlEndpoint(scope.endpointKey)] : [])]),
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
    return {
      actorId: allowed.actorUserId,
      locale: rows.store.locale,
      labelOverrides: rows.store.labelOverrides,
      ciphertext: live.botTokenCiphertext,
    };
  }
  if (bot.route !== "store_bot" || viewer.bindingId !== null) throw badReply();
  // Lock the candidate, then match the entire current provider identity.
  const [buyer] = await tx.execute<{ id: string; locale: "ar" | "en" }>(sql`
    SELECT locked.id, session.locale
    FROM public.channel_buyers AS candidate
    CROSS JOIN LATERAL ${lockedBuyerRow(bot.storeId, sql`candidate.id`)} AS locked
    JOIN public.channel_buyer_sessions AS session ON session.store_id = ${bot.storeId}::uuid
      AND session.buyer_id = locked.id AND session.connection_id = ${bot.botId}::uuid
    WHERE candidate.store_id = ${bot.storeId}::uuid AND candidate.connection_id = ${bot.botId}::uuid
      AND candidate.provider_bot_id = ${bot.providerBotId} AND candidate.provider_user_id = ${endpoint.telegramUserId}
      AND locked.connection_id = ${bot.botId}::uuid AND locked.provider_bot_id = ${bot.providerBotId}
      AND locked.provider_user_id = ${endpoint.telegramUserId}
  `);
  if (!buyer) throw badReply();
  return {
    actorId: buyer.id,
    locale: buyer.locale,
    labelOverrides: rows.store.labelOverrides,
    ciphertext: live.botTokenCiphertext,
  };
}

async function claimInteraction(db: Database, bot: ActiveBot, update: TelegramUpdate) {
  const callback = update.callbackQuery;
  const sender = callback ?? update.message;
  if (!sender) return false;
  if (bot.route === "store_bot") {
    const [claim] = await db.insert(channelUpdates).values({
      connectionId: bot.botId, providerBotId: bot.providerBotId, updateId: update.updateId, storeId: bot.storeId,
      status: "processed", kind: "browse", telegramChatId: sender.chat.id, callbackQueryId: callback?.id ?? null,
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

// An old checkout card or an already-open address prompt can outlive a
// Staging pricing edit. Only area selection with an inquiry-only Other
// option may open or commit a shipping conversation from checkout.
async function assertStagingShippingInquiryAvailable(tx: Transaction, storeId: string) {
  if (!isStagingOptionalDeliveryAreaEnabled()) return;
  const { policy } = await loadCheckoutPolicy(tx, storeId);
  if (policy.delivery.zoneSelection !== "buyer_selection" || policy.delivery.otherArea.feeMinor !== null) {
    throw new AppError("checkout_stale", 409);
  }
}

async function entryTarget(
  tx: Transaction, storeId: string, buyerId: string, messageId: number, data: string,
): Promise<{ target: PromptTarget; label?: string }> {
  const [session] = await tx.select().from(channelBuyerSessions).where(and(
    eq(channelBuyerSessions.storeId, storeId), eq(channelBuyerSessions.buyerId, buyerId),
  )).for("share");
  const entry = /^cv:e:(store|cart|order|shipping):(\d+)$/.exec(data);
  const legacy = decodeChannelCallback(data);
  const revision = entry ? Number(entry[2]) : legacy?.action === "ask_seller" ? legacy.revision : null;
  if (!session || session.navigationRevision !== revision || session.activeMessageId !== messageId) throw badReply();
  switch (entry?.[1] ?? "product") {
    case "store":
      if (session.view !== "results") throw badReply();
      return { target: { context: { kind: "store" } } };
    case "cart":
      if (session.view !== "cart") throw badReply();
      return { target: { context: { kind: "cart" } } };
    case "shipping":
      // The "Other / my area is not listed" delivery-zone selection. The cart
      // stays untouched; this opens an explicit shipping inquiry, never an order.
      if (session.view !== "checkout" || session.checkoutStep !== "zone") throw badReply();
      await assertStagingShippingInquiryAvailable(tx, storeId);
      return { target: { context: { kind: "shipping" } } };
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
      return { target: { context: { kind: "product", id: product.id } }, label: displayAuthoredText(product.name, product.nameLocale, session.locale) };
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
): Promise<"processed" | "duplicate" | "recover_storefront" | "restore_inquiry_origin" | null> {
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
  const message = update.message;
  const plain = enabled && message && !native && !isCommand(message.text ?? "");
  if (!entry && !data.startsWith("cv:") && !marked && !(enabled && native) && !plain) return null;
  const chatId = endpoint.telegramChatId;
  const activation = input.bot.route === "store_bot" ? activeStoreBot(input.bot.row) : activeNotificationBot(input.bot.row);
  const bot = activation && { ...activation, ciphertext: row.botTokenCiphertext };
  const anchorId = update.callbackQuery?.messageId ?? native ?? message?.messageId;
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
  if (plain && bot && scope) {
    // A retry of an already accepted plain text message cannot fall through to commerce.
    const [inbound] = await db.select({ id: mappings.messageId }).from(mappings)
      .where(and(mappingScope(scope, false), eq(mappings.direction, "inbound")));
    if (inbound) return "duplicate";
    prompt = await findPlainPrompt(db, relayPromptScope(bot, chatId), message.messageId);
    if (!prompt) return null;
    const shopping = await shoppingInput(db, bot, chatId);
    // The shipping-inquiry prompt is the checkout screen's own explicit input:
    // a pending zone selection does not block the address it asks for.
    const shippingPrompt = prompt.context?.kind === "shipping";
    if ((shopping.busy && !shippingPrompt) || shopping.revision !== prompt.inputRevision) return null;
  }
  if (native && !marked && !mapping && !prompt && !entry && !data.startsWith("cv:")) return null;
  // A native reply to a conversation card the assistant can no longer map is
  // an unsupported reply context. Fall through to the assistant interaction
  // intercept, which answers only the verified recipient with deterministic
  // help; the Store Bot keeps its existing buyer-facing rejection copy.
  if (route === "notification_bot" && marked && !mapping && !prompt) return null;
  if (plain && !bot) return null;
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
    const cancel = data === "cv:c" || data.startsWith("cv:c:");
    if (callback && enabled && !continueShopping && !cancel && !(await claimInteraction(db, bot, update))) return "duplicate";
    if (!enabled) throw badReply();
    const allowControl = continueShopping || data === "cv:t" || data === "cv:h";
    if (callback && !entry && !cancel) {
      [mapping] = await db.select().from(mappings).where(mappingScope(scope, allowControl));
    }
    if (callback && cancel) {
      const promptId = data === "cv:c" ? scope.telegramMessageId : /^cv:c:([1-9]\d{0,9})$/.exec(data)?.[1];
      if (!promptId) throw badReply();
      const cancelled = await db.transaction(async (tx) => {
        const [existing] = await tx.select().from(prompts).where(and(
          eq(prompts.storeId, storeId), eq(prompts.endpointKey, scope.endpointKey), eq(prompts.chatId, chatId),
          eq(prompts.telegramMessageId, promptId), eq(prompts.telegramUserId, endpoint.telegramUserId),
        ));
        if (!existing) throw badReply();
        const viewer = await readViewer(tx, bot, action, { role: existing.actorRole, bindingId: existing.recipientBindingId });
        const retired = await cancelRelayPrompt(tx, relayPromptScope(bot, chatId), promptId);
        return { existing, viewer, retired };
      });
      ({ ciphertext } = cancelled.viewer);
      const copy = relayCopy[cancelled.viewer.locale];
      if (!cancelled.retired.length) {
        await respond(cancelled.existing.context ? copy.expired : copy.expiredReply);
        return "processed";
      }
      await removePromptMessages(provider, decryptChannelSecret(ciphertext), chatId, cancelled.retired);
      await respond(copy.cancelled);
      if (cancelled.existing.context && (await shoppingInput(db, bot, chatId)).revision === cancelled.existing.inputRevision) {
        return "restore_inquiry_origin";
      }
      return "processed";
    }
    const viewer: Viewer | null = entry ? { role: "buyer", bindingId: null } : prompt
      ? { role: prompt.actorRole, bindingId: prompt.recipientBindingId }
      : mapping ? { role: mapping.viewerRole, bindingId: mapping.recipientBindingId } : null;
    if (!viewer || (prompt && (prompt.endpointKey !== scope.endpointKey || prompt.telegramUserId !== endpoint.telegramUserId))
      || (!prompt && mapping && !matchesMappingEndpoint(mapping.endpointKey, scope) &&
        !(allowControl && [controlEndpoint(scope.endpointKey), followUpControlEndpoint(scope.endpointKey)].includes(mapping.endpointKey)))) throw badReply();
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
      if (data === "cv:t" && mapping?.endpointKey === controlEndpoint(scope.endpointKey) && viewer.role === "merchant") {
        const conversationId = mapping.conversationId;
        const thread = await getConversation(db, { storeId, actor, conversationId });
        const message = await getConversationMessage(db, { storeId, actor, conversationId, messageId: mapping.messageId });
        const queued = message.senderRole === "merchant" && await db.transaction(async (tx) => {
          await authorize(tx, storeId);
          const route = await buyerRelayRoute(tx, storeId, thread.buyerId);
          return retryRejectedReply(tx, { storeId, conversationId, messageId: message.id, route });
        });
        if (!queued) {
          await respond(copy.merchantFailed);
          return "processed";
        }
        await respond();
        await confirmRelaySend(db, { bot, chatId, token, provider, locale, actor, viewer, first: false,
          schedule: input.scheduleConversationDelivery, feedbackId: callback.messageId,
          message: { ...message, delivery: { status: "pending", failure: null } } });
        return "processed";
      }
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
      const opened = await openRelayPrompt(db, {
        bot, chatId, token, provider,
        prepare: async (tx) => {
          await authorize(tx, storeId);
          const { target, label } = entry
            ? await entryTarget(tx, storeId, current.actorId, callback.messageId, data)
            : { target: { conversationId: mapping!.conversationId, parentId: mapping!.messageId, context: undefined }, label: undefined };
          const state = await shoppingInput(tx, bot, chatId);
          return {
            target: { ...target, actorRole: viewer.role, recipientBindingId: viewer.bindingId },
            message: conversationPrompt(
              current.locale,
              viewer.role,
              target.context?.kind,
              label,
              state.busy,
              storefrontLabelOr(
                resolveStorefrontLabels(current.labelOverrides, current.locale),
                current.locale,
                "askSeller",
                relayCopy[current.locale].ask,
              ),
            ),
          };
        },
      });
      await respond(opened ? undefined : copy.saveFailed);
      return "processed";
    }

    if (!message) throw badReply();
    if (prompt && (prompt.cancelledAt || (!prompt.consumedAt && prompt.expiresAt <= new Date()))) {
      if (!(await claimInteraction(db, bot, update))) return "duplicate";
      if (!prompt.cancelledAt) {
        const promptId = prompt.id;
        const retired = await db.transaction((tx) => retirePrompts(tx, relayPromptScope(bot, chatId),
          sql`${prompts.id} = ${promptId}`));
        await removePromptMessages(provider, token, chatId, retired);
      }
      await respond(prompt.context ? copy.expired : copy.expiredReply);
      return "processed";
    }
    if (message.mediaKind || !message.text?.trim()) {
      if (!(await claimInteraction(db, bot, update))) return "duplicate";
      await respond(message.mediaKind ? copy.attachment : copy.empty);
      return "processed";
    }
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
    let retired: { telegramMessageId: string }[] = [];
    const append = {
      storeId, actor, route: delivery, text: message.text,
      source: { kind: "channel" as const, endpoint: endpointNamespace(bot), updateKey: String(update.updateId),
        messageKey: `${chatId}:${message.messageId}` },
      afterAppend: async (tx: Transaction, canonical: MessageView) => {
        if (prompt?.context?.kind === "shipping") await assertStagingShippingInquiryAvailable(tx, storeId);
        if (prompt) await consumeRelayPrompt(tx, bot, prompt, Boolean(native));
        else if (native) {
          retired = await retirePrompts(tx, relayPromptScope(bot, chatId),
            sql`${prompts.telegramMessageId}::bigint < ${message.messageId}`);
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
    if (result.replayed) return "duplicate";
    await removePromptMessages(provider, token, chatId, prompt ? [prompt] : retired);
    await confirmRelaySend(db, {
      bot, chatId, token, provider, locale, actor, viewer, message: result.message,
      first: result.message.seq === 1, schedule: input.scheduleConversationDelivery,
    });
    return "processed";
  } catch (error) {
    if (!(error instanceof AppError)) throw error;
    const replyLocale = locale ?? await rejectionLocale(db, bot, chatId);
    const copy = relayCopy[replyLocale];
    const staleShippingInquiry = error.code === "checkout_stale" && isStagingOptionalDeliveryAreaEnabled() &&
      (prompt?.context?.kind === "shipping" || data.startsWith("cv:e:shipping:"));
    const text = staleShippingInquiry ? channelBotCopy[replyLocale].checkoutStale
      : error.status === 409 && prompt ? (prompt.context ? copy.expired : copy.expiredReply)
        : error.status === 409 && !callback ? copy.closed
        : error.status >= 500 || error.status === 429 || error.status === 400 ? copy.saveFailed : copy.invalid;
    await respond(callback ? text : `${conversationTitlePrefix}${text}`);
    return "processed";
  }
}
