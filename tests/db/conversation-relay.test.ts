import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import {
  channelBuyerSessions, channelConnections, channelLinkAttempts, checkoutCarts, conversationDeliveries, conversationMessages,
  conversationTelegramBindings, conversationTelegramChallenges, conversationTelegramMessages, conversationTelegramPolicies,
  conversationTelegramPrompts, conversations, inventory, notificationBots, orders, productSkus, stores,
} from "../../src/db/schema";
import * as schema from "../../src/db/schema";
import { hasVerifiedBuyerLink, readStorefrontConnection } from "../../src/modules/founder-read-projections/storefront-readiness";
import type { Database } from "../../src/db/types";
import {
  activeNotificationBot, activeStoreBot, handleNotificationBotWebhook, handleTelegramWebhook, loadConversationRouteReadiness,
  getTelegramChannelStatus, getNotificationBotStatus,
  runTelegramConversationWorker, TelegramProviderError, updateConversationPairing, type TelegramProvider,
} from "../../src/modules/channels";
import { conversationTitlePrefix } from "../../src/modules/channels/conversations/relay-copy";
import { encryptChannelSecret, hashChannelSecret } from "../../src/modules/channels/secret-box";
import type { TelegramSendMessage } from "../../src/modules/channels/telegram-provider";
import { encodeChannelCallback } from "../../src/modules/channels/validation";
import { appendReply } from "../../src/modules/conversations";
import { seedConversationFixture } from "../fixtures/conversations";
import { createDisposableDatabase, openDatabase, truncateIdentityTables, type DisposableDatabase } from "./support";

const secret = "fixture-conversation-webhook-secret";
const merchantId = "2999";
type StoreFixture = Awaited<ReturnType<typeof seedConversationFixture>>["first"];
type Sent = TelegramSendMessage & { id: number };
let disposable: DisposableDatabase;
let db: Database;
let relayDb: Database;
let close: () => Promise<void>;
let fixture: Awaited<ReturnType<typeof seedConversationFixture>>;
let seq: number;
let sent: Sent[];
let attempts: TelegramSendMessage[];
let faults: ((input: TelegramSendMessage) => TelegramProviderError | undefined)[];
let provider: TelegramProvider;
let scheduled: (() => Promise<void>)[] | undefined;

beforeAll(async () => {
  disposable = await createDisposableDatabase("conversation_relay");
  ({ db, close } = openDatabase(disposable.url));
});
afterAll(async () => {
  await close?.();
  await disposable?.drop();
});
afterEach(() => vi.unstubAllEnvs());

function tokenFor(store: StoreFixture, merchantBot: boolean) {
  return merchantBot ? store.merchantBot.providerBotId! : store.storeBot.providerBotId!;
}

function session(buyerId: string) {
  return relayDb.select().from(channelBuyerSessions).where(eq(channelBuyerSessions.buyerId, buyerId)).then(([row]) => row);
}

beforeEach(async () => {
  relayDb = db;
  await truncateIdentityTables(db);
  fixture = await seedConversationFixture(db);
  vi.stubEnv("CHANNEL_SECRET_KEY", Buffer.alloc(32, 7).toString("base64"));
  vi.stubEnv("CONVERSATIONS_ENABLED", "true");
  vi.stubEnv("APP_ORIGIN", undefined);
  vi.stubEnv("CONVERSATIONS_PILOT_STORE_IDS", [fixture.first.storeId, fixture.second.storeId].join(","));
  seq = 30_000;
  sent = [];
  attempts = [];
  faults = [];
  scheduled = undefined;
  const send = vi.fn(async (input: TelegramSendMessage) => {
    attempts.push(input);
    const faultIndex = faults.findIndex((fault) => fault(input));
    if (faultIndex >= 0) throw faults.splice(faultIndex, 1)[0](input);
    const id = ++seq;
    sent.push({ ...input, id });
    return { messageId: id };
  });
  provider = {
    sendMessage: send, sendClassifiedMessage: send,
    getMe: vi.fn(), getWebhookUrl: vi.fn(), setWebhook: vi.fn(),
    editMessageText: vi.fn(async () => {}), editMessageMedia: vi.fn(), sendPhoto: vi.fn(),
    deleteMessage: vi.fn(async () => {}), downloadFile: vi.fn(), answerCallbackQuery: vi.fn(async () => {}),
  };
  for (const [index, store] of [fixture.first, fixture.second].entries()) {
    if (index === 0) await db.update(stores).set({ defaultLocale: "en" }).where(eq(stores.id, store.storeId));
    const fields = {
      providerVerifiedAt: store.storeBot.activatedAt,
      botUsername: `store_fixture_${index}_bot`, webhookSecretHash: hashChannelSecret(secret),
    };
    const [storeBot] = await db.update(channelConnections)
      .set({ ...fields, botTokenCiphertext: encryptChannelSecret(tokenFor(store, false)) })
      .where(eq(channelConnections.id, store.storeBot.id)).returning();
    const [notificationBot] = await db.update(notificationBots)
      .set({ ...fields, botTokenCiphertext: encryptChannelSecret(tokenFor(store, true)),
        botUsername: `merchant_fixture_${index}_bot`, providerVerifiedAt: store.merchantBot.activatedAt,
      }).where(eq(notificationBots.id, store.merchantBot.id)).returning();
    const storefront = activeStoreBot(storeBot)!;
    const notification = activeNotificationBot(notificationBot)!;
    await db.insert(conversationTelegramPolicies).values({ storeId: store.storeId, storeBotFallbackEnabled: true });
    for (const bot of index === 0 ? [storefront, notification] : [storefront]) {
      await db.insert(conversationTelegramBindings).values({
        storeId: store.storeId, userId: store.user.id, telegramUserId: merchantId, chatId: merchantId,
        providerBotId: bot.providerBotId, activationStamp: bot.activationStamp,
        storeBotId: bot.route === "store_bot" ? bot.botId : null,
        notificationBotId: bot.route === "notification_bot" ? bot.botId : null,
        verifiedAt: bot.activatedAt, testedAt: bot.activatedAt, consentedAt: bot.activatedAt,
      });
    }
    for (const buyer of store.buyers) {
      await db.insert(channelBuyerSessions).values({
        buyerId: buyer.id, storeId: store.storeId, connectionId: storefront.botId,
        locale: index === 0 ? "en" : "ar", view: "cart", simpleView: true, activeMessageId: ++seq,
      });
    }
  }
});

function record(token: string, text: string, chatId?: string) {
  const match = sent.findLast((item) => item.token === token && item.text.includes(text) && (!chatId || item.chatId === chatId));
  if (!match) throw new Error(`Missing fixture message: ${text}`);
  return match;
}

function sendUpdate(store: StoreFixture, update: unknown, merchantBot: boolean) {
  const rawBody = JSON.stringify(update);
  const scheduleConversationDelivery = scheduled?.push.bind(scheduled);
  return merchantBot
    ? handleNotificationBotWebhook(relayDb, { botId: store.merchantBot.id, rawBody, provider, secretHeader: secret, scheduleConversationDelivery })
    : handleTelegramWebhook(relayDb, { connectionId: store.storeBot.id, rawBody, provider, secretHeader: secret,
      appOrigin: "https://nokmel.test", scheduleConversationDelivery });
}

function callback(store: StoreFixture, user: string, messageId: number, data: string, merchantBot = false) {
  const chat = { id: Number(user), type: "private" };
  const id = ++seq;
  return sendUpdate(store, {
    update_id: id, callback_query: { id: `callback-${id}`, from: { id: Number(user), first_name: "Fixture" },
      data, message: { message_id: messageId, chat } },
  }, merchantBot);
}

function message(store: StoreFixture, user: string, text: string, options: {
  reply?: Sent; merchantBot?: boolean; updateId?: number; messageId?: number;
} = {}) {
  const chat = { id: Number(user), type: "private" };
  const id = options.updateId ?? ++seq;
  return sendUpdate(store, {
    update_id: id, message: {
      message_id: options.messageId ?? id, chat, text, from: { id: Number(user), first_name: "Fixture" },
      ...(options.reply ? { reply_to_message: {
        message_id: options.reply.id, chat, text: options.reply.text,
        from: { id: Number(options.reply.token), is_bot: true },
      } } : {}),
    },
  }, options.merchantBot ?? false);
}

async function ask(store: StoreFixture, text: string, buyer = store.buyers[0]) {
  if ((await session(buyer.id)).view !== "cart") await message(store, buyer.providerUserId, "/cart");
  const view = await session(buyer.id);
  await callback(store, buyer.providerUserId, view.activeMessageId!, `cv:e:cart:${view.navigationRevision}`);
  const prompt = sent.findLast((item) => item.keyboard?.[0]?.[0]?.callbackData === "cv:c" && item.chatId === buyer.providerUserId)!;
  expect(prompt).toBeDefined();
  expect(await message(store, buyer.providerUserId, text)).toBe("processed");
}

async function drain() {
  for (let index = 0; index < 10; index++) {
    const result = await runTelegramConversationWorker(relayDb, provider);
    expect(result?.errors).toBe(0);
    if (result?.claimed === 0) return;
  }
  throw new Error("Relay did not drain");
}

test("C01/C02/C12/C19/C20: all contextual entries preserve Simple View and order navigation", async () => {
  const { first, second, product, order } = fixture;
  const buyer = first.buyers[0];
  const [sku] = await db.insert(productSkus).values({
    storeId: first.storeId, productId: product.id, code: "SYNTHETIC", priceMinor: 3000,
  }).returning();
  await db.insert(inventory).values({ storeId: first.storeId, skuId: sku.id, onHand: 10 });
  // Render real native storefront messages before pressing conversation buttons.
  await message(first, buyer.providerUserId, `/start p_${product.id}`);
  const select = async (data: string, question: string) => {
    const view = await session(buyer.id);
    const deletions = vi.mocked(provider.deleteMessage).mock.calls.length;
    const before = sent.length;
    await callback(first, buyer.providerUserId, view.activeMessageId!, data);
    const prompt = sent.findLast((item) => item.keyboard?.[0]?.[0]?.callbackData === "cv:c")!;
    expect(sent).toHaveLength(before + 1);
    expect(prompt.text).toContain("Write your question");
    expect(prompt.forceReply).toBeUndefined();
    expect(prompt.keyboard?.flat()).toHaveLength(1);
    await message(first, buyer.providerUserId, question);
    expect(await session(buyer.id)).toEqual(view);
    expect(provider.deleteMessage).toHaveBeenCalledTimes(deletions + 1);
    expect(provider.deleteMessage).toHaveBeenLastCalledWith(expect.objectContaining({ messageId: prompt.id }));
  };
  const productView = await session(buyer.id);
  expect(productView.view).toBe("product");
  const productEntry = encodeChannelCallback({ action: "ask_seller", revision: productView.navigationRevision });
  await callback(first, buyer.providerUserId, productView.activeMessageId!, productEntry);
  const cancelled = sent.at(-1)!;
  expect(cancelled.keyboard?.flat()).toEqual([{ text: "↩ Cancel and return to product", callbackData: "cv:c" }]);
  await callback(first, buyer.providerUserId, cancelled.id, "cv:c");
  const returned = await session(buyer.id);
  expect(returned).toMatchObject({ view: "product", productId: product.id, productPhotoIndex: productView.productPhotoIndex });
  expect(await db.select().from(conversationMessages)).toHaveLength(0);
  await select(encodeChannelCallback({ action: "ask_seller", revision: returned.navigationRevision }), "Product question");
  const productReceipt = sent.at(-1)!;
  expect(productReceipt.keyboard?.flat().map((action) => action.callbackData)).toEqual(["cv:s"]);
  await callback(first, buyer.providerUserId, productReceipt.id, "cv:s");
  expect(await session(buyer.id)).toMatchObject({ view: "product", productId: product.id, productPhotoIndex: productView.productPhotoIndex });
  await message(first, buyer.providerUserId, "/cart");
  await select(`cv:e:cart:${(await session(buyer.id)).navigationRevision}`, "Cart question");
  await message(first, buyer.providerUserId, "/orders");
  const orderList = await session(buyer.id);
  await callback(first, buyer.providerUserId, orderList.activeMessageId!, encodeChannelCallback({
    action: "order_detail", revision: orderList.navigationRevision, id: order.id,
  }));
  const orderView = await session(buyer.id);
  expect(orderView.lastOrderId).toBe(order.id);
  await select(`cv:e:order:${orderView.navigationRevision}`, "Order question");
  await message(second, second.buyers[0].providerUserId, "/browse");
  const general = await session(second.buyers[0].id);
  await callback(second, second.buyers[0].providerUserId, general.activeMessageId!, `cv:e:store:${general.navigationRevision}`);
  expect(sent.at(-1)?.text).toContain("كيف يمكننا مساعدتك؟");
  await message(second, second.buyers[0].providerUserId, "سؤال عام");
  expect((await db.select().from(conversations)).map((thread) => thread.contextKind).sort())
    .toEqual(["cart", "order", "product", "store"]);
  const deletions = vi.mocked(provider.deleteMessage).mock.calls.length;
  vi.stubEnv("APP_ORIGIN", "https://nokmel.example");
  await drain();
  const threads = await db.select().from(conversations);
  const productAlert = record(tokenFor(first, true), "Fixture product", merchantId);
  expect(productAlert.text).toContain("Product question");
  expect(productAlert.text).toContain("🏷️");
  expect(productAlert.keyboard?.flat()).toEqual([
    { text: "↩ Reply to customer", callbackData: "cv:r", style: "success" },
    { text: "View conversation", callbackData: "cv:h" },
    { text: "View product", url: `https://t.me/store_fixture_0_bot?start=p_${product.id}` },
    { text: "Open in merchant dashboard", url: `https://nokmel.example/en/app/stores/${first.storeId}/conversations/${threads.find((thread) => thread.storeId === first.storeId && thread.contextKind === "product")!.id}` },
  ]);
  const arabicAlert = record(tokenFor(second, false), "سؤال عام", merchantId);
  expect(arabicAlert.text).toContain("استفسار جديد من عميل");
  expect(arabicAlert.keyboard?.flat()).toContainEqual({
    text: "فتح في لوحة التاجر",
    url: `https://nokmel.example/ar/app/stores/${second.storeId}/conversations/${threads.find((thread) => thread.storeId === second.storeId && thread.contextKind === "store")!.id}`,
  });
  expect(sent.filter((item) => item.chatId !== merchantId)
    .every((item) => !item.keyboard?.flat().some((button) => button.url?.startsWith("https://nokmel.example")))).toBe(true);
  expect((await session(buyer.id)).simpleView).toBe(true);
  expect(await db.select().from(orders)).toEqual([
    expect.objectContaining({ id: order.id, orderNumber: "1042" }),
  ]);
  expect(provider.deleteMessage).toHaveBeenCalledTimes(deletions);
});

test("single inline session supersedes old Cancel and confirms only after Telegram accepts", async () => {
  const { first } = fixture;
  const buyer = first.buyers[0];
  await message(first, buyer.providerUserId, "/browse");
  const origin = await session(buyer.id);
  const entry = `cv:e:store:${origin.navigationRevision}`;
  const before = sent.length;
  await callback(first, buyer.providerUserId, origin.activeMessageId!, entry);
  const firstPrompt = sent.at(-1)!;
  expect(sent).toHaveLength(before + 1);
  expect(firstPrompt.keyboard?.flat()).toEqual([{ text: "↩ Cancel and return to shopping", callbackData: "cv:c" }]);
  await callback(first, buyer.providerUserId, origin.activeMessageId!, entry);
  const current = sent.at(-1)!;
  expect(current.id).not.toBe(firstPrompt.id);
  await callback(first, buyer.providerUserId, firstPrompt.id, "cv:c");
  await message(first, buyer.providerUserId, "  ");
  expect(sent.at(-1)?.text).toContain("Please write a question");
  await sendUpdate(first, { update_id: ++seq, message: {
    message_id: seq, chat: { id: Number(buyer.providerUserId), type: "private" },
    from: { id: Number(buyer.providerUserId), first_name: "Buyer" }, photo: [{ file_id: "fixture" }],
  } }, false);
  expect(sent.at(-1)?.text).toContain("Please send a text message");
  expect(await session(buyer.id)).toEqual(origin);
  expect(await db.select().from(conversationMessages)).toHaveLength(0);

  scheduled = [];
  const input = { updateId: ++seq, messageId: seq };
  await message(first, buyer.providerUserId, "General question accepted", input);
  expect(await message(first, buyer.providerUserId, "General question accepted", input)).toBe("duplicate");
  expect(scheduled).toHaveLength(1);
  expect(sent.some((item) => item.text.startsWith("✅ Message sent"))).toBe(false);
  await scheduled[0]();
  const receipt = record(tokenFor(first, false), "✅ Message sent", buyer.providerUserId);
  expect(receipt.keyboard?.flat().map((button) => button.callbackData)).toEqual(["cv:s"]);
  expect(provider.deleteMessage).toHaveBeenCalledWith(expect.objectContaining({ messageId: current.id }));
  expect(await db.select().from(conversationMessages)).toHaveLength(1);
  await callback(first, buyer.providerUserId, receipt.id, "cv:s");
  expect(await session(buyer.id)).toMatchObject({ view: "results", searchQuery: origin.searchQuery });
});

test("navigation retires a conversation prompt and leaves the new commerce input untouched", async () => {
  const { first } = fixture;
  const [buyer] = first.buyers;
  const view = await session(buyer.id);
  await callback(first, buyer.providerUserId, view.activeMessageId!, `cv:e:cart:${view.navigationRevision}`);
  const prompt = sent.at(-1)!;
  await message(first, buyer.providerUserId, "/search");
  const search = await session(buyer.id);
  expect(search.inputState).toBe("search");
  await message(first, buyer.providerUserId, "Stale conversation reply", { reply: prompt });
  expect(await session(buyer.id)).toEqual(search);
  await message(first, buyer.providerUserId, "perfume");
  expect(await session(buyer.id)).toMatchObject({ view: "results", searchQuery: "perfume" });
  expect(await db.select().from(conversationMessages)).toHaveLength(0);
});

test("home Contact us stays a direct Telegram link while Preview opens inquiry routes for every store", async () => {
  const { first, second } = fixture;
  const buyer = first.buyers[0];
  vi.stubEnv("CONVERSATIONS_PILOT_STORE_IDS", "*");
  vi.stubEnv("VERCEL_ENV", "preview");
  await db.update(channelConnections).set({
    linkedTelegramChatId: merchantId, linkedTelegramUserId: merchantId, linkedTelegramUsername: "fixture_seller",
  }).where(eq(channelConnections.id, first.storeBot.id));

  await message(first, buyer.providerUserId, "/start");
  const home = await session(buyer.id);
  const edit = vi.mocked(provider.editMessageText).mock.calls.at(-1)?.[0];
  const keyboard = (edit?.keyboard ?? sent.at(-1)?.keyboard)?.flat();
  expect(keyboard).toContainEqual({ text: "💬 Contact us", url: "https://t.me/fixture_seller" });
  expect(keyboard?.some((button) => button.callbackData?.startsWith("cv:e:"))).toBe(false);
  const count = sent.length;
  await callback(first, buyer.providerUserId, home.activeMessageId!, `cv:e:store:${home.navigationRevision}`);
  expect(sent).toHaveLength(count);

  await ask(first, "Preview inquiry to notification bot");
  await ask(second, "Preview inquiry to store bot");
  vi.stubEnv("VERCEL_ENV", "production");
  expect(await runTelegramConversationWorker(db, provider)).toBeUndefined();
  vi.stubEnv("VERCEL_ENV", "preview");
  await drain();
  expect(record(tokenFor(first, true), "Preview inquiry to notification bot", merchantId)).toBeDefined();
  expect(record(tokenFor(second, false), "Preview inquiry to store bot", merchantId)).toBeDefined();
});

test("restricted runtime delivers a buyer question and merchant-bot reply exactly once", async () => {
  const roleName = `relay_runtime_${randomUUID().replaceAll("-", "")}`;
  const role = sql.identifier(roleName);
  const { first } = fixture;
  const buyer = first.buyers[0];
  const client = postgres(disposable.url, { max: 1, prepare: false, ssl: false });
  const runtime = drizzle(client, { schema });
  await db.execute(sql`create role ${role} nologin noinherit`);
  try {
    // Only the synthetic fixture is seeded as the operator. Ingress, merchant
    // reply, worker, and evidence queries below all run under the same role.
    await db.execute(sql`grant usage on schema public, nokmel_private to ${role}`);
    await db.execute(sql`grant execute on function nokmel_private.lock_membership(uuid,uuid) to ${role}`);
    await db.execute(sql`grant execute on function nokmel_private.lock_channel_buyer(uuid,uuid),
      nokmel_private.sync_channel_buyer(uuid,uuid,text,text,text,text,public.store_locale,timestamptz,timestamptz)
      to ${role}`);
    await db.execute(sql`grant select on public.stores, public.users, public.memberships, public.channel_buyers,
      public.channel_buyer_sessions, public.channel_connections, public.notification_bots, public.managed_bot_attempts,
      public.channel_updates, public.notification_bot_updates, public.checkout_carts, public.checkout_cart_items,
      public.conversations, public.conversation_messages, public.conversation_message_sources,
      public.conversation_deliveries, public.conversation_telegram_policies, public.conversation_telegram_bindings,
      public.conversation_telegram_prompts, public.conversation_telegram_messages to ${role}`);
    await db.execute(sql`grant update (updated_at) on public.stores, public.users, public.channel_buyer_sessions,
      public.channel_connections, public.notification_bots to ${role}`);
    await db.execute(sql`grant update (store_bot_fallback_enabled) on public.conversation_telegram_policies to ${role}`);
    await db.execute(sql`grant update (unreachable_at) on public.conversation_telegram_bindings to ${role}`);
    await db.execute(sql`grant update (cancelled_at, consumed_at) on public.conversation_telegram_prompts to ${role}`);
    await db.execute(sql`grant update (status, closed_at, version, last_seq, last_activity_at)
      on public.conversations to ${role}`);
    await db.execute(sql`grant update (status, failure, attempts, next_attempt_at, claim_token, lease_until, started_at,
      external_message_id, fallback_used, destination, route_stamp) on public.conversation_deliveries to ${role}`);
    await db.execute(sql`grant insert on public.channel_updates, public.notification_bot_updates,
      public.conversations, public.conversation_messages, public.conversation_message_sources,
      public.conversation_deliveries, public.conversation_telegram_prompts, public.conversation_telegram_messages to ${role}`);
    await runtime.execute(sql`set role ${role}`);
    const [acl] = await client`select current_user as role_name,
      has_any_column_privilege(current_user,'public.memberships','UPDATE') as membership_update,
      has_any_column_privilege(current_user,'public.channel_buyers','UPDATE') as buyer_update`;
    expect(acl).toEqual({ role_name: roleName, membership_update: false, buyer_update: false });
    relayDb = runtime;

    const question = "Restricted relay synthetic question";
    const answer = "Restricted relay synthetic answer";
    await ask(first, question, buyer);
    await drain();
    const questionDelivery = record(tokenFor(first, true), question, merchantId);

    const replyUpdateId = ++seq;
    const reply = { reply: questionDelivery, merchantBot: true, updateId: replyUpdateId };
    expect(await message(first, merchantId, answer, reply)).toBe("processed");
    await drain();
    const answerDelivery = record(tokenFor(first, false), answer, buyer.providerUserId);

    expect(await message(first, merchantId, answer, reply)).toBe("duplicate");
    await drain();

    const [thread] = await runtime.select().from(conversations).where(and(
      eq(conversations.storeId, first.storeId), eq(conversations.buyerId, buyer.id)));
    const messages = await runtime.select().from(conversationMessages).where(and(
      eq(conversationMessages.storeId, first.storeId), eq(conversationMessages.conversationId, thread.id),
    )).orderBy(conversationMessages.seq);
    expect(messages).toMatchObject([
      { senderRole: "buyer", senderBuyerId: buyer.id, text: question, parentId: null },
      { senderRole: "merchant", senderUserId: first.user.id, text: answer, parentId: messages[0].id },
    ]);

    const deliveries = await runtime.select().from(conversationDeliveries).where(and(
      eq(conversationDeliveries.storeId, first.storeId), eq(conversationDeliveries.conversationId, thread.id),
    )).orderBy(conversationDeliveries.recipientRole);
    expect(deliveries).toMatchObject([
      { messageId: messages[1].id, recipientRole: "buyer", status: "sent", attempts: 1, externalMessageId: String(answerDelivery.id) },
      { messageId: messages[0].id, recipientRole: "merchant", status: "sent", attempts: 1, externalMessageId: String(questionDelivery.id) },
    ]);

    const mappings = await runtime.select().from(conversationTelegramMessages).where(and(
      eq(conversationTelegramMessages.storeId, first.storeId), eq(conversationTelegramMessages.conversationId, thread.id),
      eq(conversationTelegramMessages.direction, "delivered"),
    ));
    expect(mappings).toEqual(expect.arrayContaining([
      expect.objectContaining({ messageId: messages[0].id, telegramMessageId: String(questionDelivery.id), chatId: merchantId, viewerRole: "merchant" }),
      expect.objectContaining({ messageId: messages[1].id, telegramMessageId: String(answerDelivery.id), chatId: buyer.providerUserId, viewerRole: "buyer" }),
    ]));
    expect(attempts.filter(item => item.text.includes(question) && item.chatId === merchantId)).toHaveLength(1);
    expect(attempts.filter(item => item.text.includes(answer))).toHaveLength(1);
  } finally {
    relayDb = db;
    await client.end({ timeout: 5 });
    await db.execute(sql`drop owned by ${role}`);
    await db.execute(sql`drop role ${role}`);
  }
});

test("C03/C04/C06/C07/C08/C11/C17: interleaved buyer threads on two routes use exact parents", async () => {
  const { first, second } = fixture;
  await ask(first, "Question A");
  await ask(first, "Question B", first.buyers[1]);
  await ask(second, "سؤال منفصل");
  await drain();
  const a = record(tokenFor(first, true), "Question A", merchantId);
  const b = record(tokenFor(first, true), "Question B", merchantId);
  const arabic = record(tokenFor(second, false), "سؤال منفصل", merchantId);
  expect(sent.filter((item) => item.chatId === merchantId && item.text.includes("Question A"))).toEqual([a]);
  await callback(first, merchantId, b.id, "cv:r", true);
  expect(sent.at(-1)?.text).toBe("💬 Write your reply to the customer.");
  await message(first, merchantId, "Answer B", { merchantBot: true });
  await message(second, merchantId, "رد منفصل", { reply: arabic });
  await message(first, merchantId, "Answer A", { reply: a, merchantBot: true });
  faults.push((item) => item.text.includes("Answer A") && item.replyToMessageId
    ? new TelegramProviderError("reply_anchor_missing") : undefined);
  await drain();
  const firstAnswer = record(tokenFor(first, false), "Answer A", first.buyers[0].providerUserId);
  expect(firstAnswer.text).toContain("«Question A»");
  expect(firstAnswer.replyToMessageId).toBeUndefined();
  const otherAnswer = record(tokenFor(first, false), "Answer B", first.buyers[1].providerUserId);
  expect(record(tokenFor(second, false), "رد منفصل", second.buyers[0].providerUserId)).toBeDefined();
  expect(otherAnswer.replyToMessageId).toBeDefined();

  const buyer = first.buyers[0];
  let parent = firstAnswer;
  for (let turn = 2; turn <= 6; turn++) {
    await message(first, buyer.providerUserId, `Follow up ${turn}`, { reply: parent });
    await drain();
    const followUp = record(tokenFor(first, true), `Follow up ${turn}`, merchantId);
    await message(first, merchantId, `Seller reply ${turn}`, { reply: followUp, merchantBot: true });
    await drain();
    parent = record(tokenFor(first, false), `Seller reply ${turn}`, buyer.providerUserId);
    expect(parent.text).not.toContain("Question A");
  }
  const [thread] = await db.select().from(conversations).where(eq(conversations.buyerId, buyer.id));
  const messages = await db.select().from(conversationMessages).where(eq(conversationMessages.conversationId, thread.id))
    .orderBy(conversationMessages.seq);
  expect(messages).toHaveLength(12);
  expect(messages.slice(1).map((item) => item.parentId)).toEqual(messages.slice(0, -1).map((item) => item.id));
  const sentBeforeHistory = sent.length;
  await Promise.all([
    callback(first, buyer.providerUserId, parent.id, "cv:h"),
    callback(first, buyer.providerUserId, firstAnswer.id, "cv:h"),
  ]);
  expect(sent).toHaveLength(sentBeforeHistory + 1);
  const page = record(tokenFor(first, false), "Conversation history", buyer.providerUserId);
  expect(page.text).not.toContain("Nokmel");
  expect(page.text).not.toContain("Question A");
  const readHistory = () => vi.mocked(provider.editMessageText).mock.calls.at(-1)![0];
  expect(readHistory().messageId).toBe(page.id);
  const older = page.keyboard!.flat().find((button) => button.callbackData === "cv:h:3")!;
  expect(older).toBeDefined();
  await callback(first, buyer.providerUserId, page.id, older.callbackData!);
  expect(readHistory()).toMatchObject({ messageId: page.id, text: expect.stringContaining("Question A") });
  expect(readHistory().text).not.toContain("Seller reply 6");
  expect(readHistory().keyboard?.flat()).toContainEqual({ text: "Latest messages", callbackData: "cv:h" });
  const longMessages = ["x", "y", "z"].map((character) => character.repeat(1_500));
  for (const text of longMessages) await message(first, buyer.providerUserId, text, { reply: parent });
  const sentAfterFollowUps = sent.length;
  await callback(first, buyer.providerUserId, page.id, "cv:h");
  const bounded = readHistory();
  expect(bounded.messageId).toBe(page.id);
  expect(bounded.text.length).toBeLessThanOrEqual(3_800);
  expect(bounded.text).toContain(longMessages[2]);
  expect(bounded.text).toContain(longMessages[1]);
  expect(bounded.text).not.toContain(longMessages[0]);
  const previous = bounded.keyboard!.flat().find((button) => button.callbackData?.startsWith("cv:h:"))!;
  await callback(first, buyer.providerUserId, page.id, previous.callbackData!);
  expect(readHistory().text).toContain(longMessages[0]);
  expect(sent).toHaveLength(sentAfterFollowUps);

  vi.mocked(provider.editMessageText).mockRejectedValueOnce(new TelegramProviderError("message_not_found"));
  await callback(first, buyer.providerUserId, parent.id, "cv:h");
  expect(sent).toHaveLength(sentAfterFollowUps + 1);
  await callback(first, buyer.providerUserId, parent.id, "cv:h");
  expect(readHistory().messageId).toBe(sent.at(-1)?.id);
  expect(sent).toHaveLength(sentAfterFollowUps + 1);
});

test("C09/C13/C14/C15: stale, cancelled, unknown and forged replies cannot enter commerce", async () => {
  const { first, second } = fixture;
  const [buyer, other] = first.buyers;
  await ask(first, "Initial");
  await drain();
  const initial = record(tokenFor(first, true), "Initial", merchantId);
  await message(first, merchantId, "Live reply", { reply: initial, merchantBot: true });
  await drain();
  const live = record(tokenFor(first, false), "Live reply", buyer.providerUserId);
  const update = { reply: live, updateId: 50001, messageId: 50001 };
  const [beforeCart] = await db.select().from(checkoutCarts).where(eq(checkoutCarts.buyerId, buyer.id));
  await db.update(channelBuyerSessions).set({
    view: "checkout", inputState: "checkout", checkoutStep: "address", promptMessageId: 122,
    paymentOrderId: fixture.order.id, paymentStep: "sender_phone",
  }).where(eq(channelBuyerSessions.buyerId, buyer.id));
  const checkout = await session(buyer.id);
  await message(first, buyer.providerUserId, "Follow in checkout", update);
  expect(await message(first, buyer.providerUserId, "Follow in checkout", update)).toBe("duplicate");
  expect(await session(buyer.id)).toEqual(checkout);
  await callback(first, buyer.providerUserId, live.id, "cv:r");
  const forceReply = sent.findLast((item) => item.keyboard?.[0]?.[0]?.callbackData === "cv:c")!;
  const cancel = sent.at(-1)!;
  await callback(first, buyer.providerUserId, cancel.id, cancel.keyboard![0][0].callbackData!);
  await message(first, buyer.providerUserId, "Cancelled text", { reply: forceReply });
  await db.update(conversationTelegramPrompts).set({ expiresAt: sql`clock_timestamp() - interval '1 minute'`,
    cancelledAt: null }).where(eq(conversationTelegramPrompts.telegramMessageId, String(forceReply.id)));
  await db.update(channelBuyerSessions).set({ inputState: "search" }).where(eq(channelBuyerSessions.buyerId, buyer.id));
  const search = await session(buyer.id);
  await message(first, buyer.providerUserId, "Expired text", { reply: forceReply });
  const unmapped = { ...forceReply, id: 99123, text: `${conversationTitlePrefix}Lost confirmation` };
  await message(first, buyer.providerUserId, "Unknown prompt text", { reply: unmapped });
  expect(await session(buyer.id)).toEqual(search);
  expect(await db.select().from(checkoutCarts).where(eq(checkoutCarts.buyerId, buyer.id))).toEqual([beforeCart]);
  await callback(first, other.providerUserId, live.id, "cv:r");
  expect(provider.answerCallbackQuery).toHaveBeenLastCalledWith(expect.objectContaining({
    text: "This reply could not be used. Try the conversation’s Reply button again.",
  }));
  await callback(second, second.buyers[0].providerUserId, live.id, "cv:h");
  await callback(first, buyer.providerUserId, checkout.activeMessageId!, "cv:e:store:999");
  await db.update(conversationTelegramBindings).set({ revokedAt: new Date() })
    .where(eq(conversationTelegramBindings.notificationBotId, first.merchantBot.id));
  await message(first, merchantId, "Revoked native", { reply: initial, merchantBot: true });
  await callback(first, merchantId, initial.id, "cv:r", true);
  expect((await db.select().from(conversationMessages)).map((item) => item.text)).toEqual([
    "Initial", "Live reply", "Follow in checkout",
  ]);
  for (const id of [live.id, checkout.activeMessageId, checkout.promptMessageId]) {
    expect(provider.deleteMessage).not.toHaveBeenCalledWith(expect.objectContaining({ messageId: id }));
  }
});

test("merchant retries a definitively blocked reply in place and an unknown result offers no retry", async () => {
  const { first } = fixture;
  await ask(first, "Is delivery available?");
  await drain();
  const inquiry = record(tokenFor(first, true), "Is delivery available?", merchantId);
  scheduled = [];
  faults.push((item) => item.text.includes("Blocked once") ? new TelegramProviderError("bot_blocked") : undefined);
  await message(first, merchantId, "Blocked once", { reply: inquiry, merchantBot: true });
  await scheduled.shift()!();
  const failed = record(tokenFor(first, true), "Couldn't deliver your reply", merchantId);
  expect(failed.keyboard?.flat()).toEqual([{ text: "Retry", callbackData: "cv:t" }]);
  await callback(first, merchantId, failed.id, "cv:t", true);
  await scheduled.shift()!();
  expect(provider.editMessageText).toHaveBeenCalledWith(expect.objectContaining({
    messageId: failed.id, text: "✓ Reply sent to the customer.", keyboard: [],
  }));
  expect(record(tokenFor(first, false), "Blocked once", first.buyers[0].providerUserId)).toBeDefined();
  await callback(first, merchantId, failed.id, "cv:t", true);
  expect(scheduled).toHaveLength(0);
  expect((await db.select().from(conversationMessages)).filter((item) => item.text === "Blocked once")).toHaveLength(1);

  faults.push((item) => item.text.includes("Unknown once") ? new TelegramProviderError("ambiguous") : undefined);
  await message(first, merchantId, "Unknown once", { reply: inquiry, merchantBot: true });
  await scheduled.shift()!();
  const unknown = record(tokenFor(first, true), "hasn't been confirmed yet", merchantId);
  expect(unknown.keyboard).toBeUndefined();
  await callback(first, merchantId, unknown.id, "cv:t", true);
  expect(scheduled).toHaveLength(0);
});

test("C10/C14/C18: definitive fallback, rate limits and blocked/unknown delivery are independent", async () => {
  const { first } = fixture;
  const buyer = first.buyers[0];
  await ask(first, "Fallback path");
  faults.push((item) => item.token === tokenFor(first, true) ? new TelegramProviderError("destination_rejected") : undefined);
  await drain();
  const fallback = record(tokenFor(first, false), "Fallback path", merchantId);
  await message(first, merchantId, "Blocked buyer", { reply: fallback });
  faults.push((item) => item.text.includes("Blocked buyer") ? new TelegramProviderError("bot_blocked") : undefined);
  await drain();
  await ask(first, "Unknown path");
  faults.push((item) => item.text.includes("Unknown path") ? new TelegramProviderError("ambiguous") : undefined);
  await drain();
  expect(attempts.filter((item) => item.text.includes("Unknown path"))).toHaveLength(1);
  await ask(first, "Rate limited path");
  faults.push((item) => item.text.includes("Rate limited path") ? new TelegramProviderError("rate_limited", 45) : undefined);
  const at = Date.now();
  expect((await runTelegramConversationWorker(db, provider))?.completed).toBe(1);
  const jobs = await db.select().from(conversationDeliveries);
  expect(jobs.find((job) => job.fallbackUsed)?.status).toBe("sent");
  expect(jobs.find((job) => job.status === "failed")?.failure).toBe("blocked");
  expect(jobs.find((job) => job.status === "unknown")?.failure).toBe("ambiguous");
  expect(jobs.find((job) => job.status === "pending")?.nextAttemptAt.getTime()).toBeGreaterThanOrEqual(at + 44_000);
  const resolved = await db.select().from(conversationTelegramMessages)
    .where(and(eq(conversationTelegramMessages.viewerRole, "merchant"), eq(conversationTelegramMessages.direction, "delivered")));
  expect(resolved.map((row) => row.telegramMessageId)).toEqual([String(fallback.id)]);
  // Seed a reply in the wire format used by the parallel dashboard producer.
  const [thread] = await db.select().from(conversations).where(eq(conversations.buyerId, buyer.id));
  const [parent] = await db.select().from(conversationMessages).where(eq(conversationMessages.conversationId, thread.id));
  await appendReply(db, {
    storeId: first.storeId, actor: first.actor, source: { kind: "dashboard", operationKey: randomUUID() },
    conversationId: thread.id, parentId: parent.id, text: "Dashboard reply",
    route: { kind: "relay", destination: JSON.stringify({
      v: 1, kind: "buyer", connectionId: first.storeBot.id,
      providerBotId: first.storeBot.providerBotId, chatId: buyer.providerUserId,
    }), stamp: `${first.storeBot.providerBotId}:${first.storeBot.activatedAt!.toISOString()}` },
  });
  await drain();
  expect(record(tokenFor(first, false), "Dashboard reply", buyer.providerUserId)).toBeDefined();
});

test("C10: known unreachable routes are skipped for queued and new inquiries until an explicit test succeeds", async () => {
  const { first, second } = fixture;
  const primary = tokenFor(first, true);
  const fallback = tokenFor(first, false);
  const targetTokens = (text: string) => attempts
    .filter((attempt) => attempt.chatId === merchantId && attempt.text.includes(text))
    .map((attempt) => attempt.token);

  for (const [text, failure] of [
    ["Unknown stays primary", new TelegramProviderError("ambiguous")],
    ["Rate limited stays primary", new TelegramProviderError("rate_limited", 45)],
  ] as const) {
    await ask(first, text);
    faults.push((item) => item.text.includes(text) ? failure : undefined);
    await drain();
    expect(targetTokens(text)).toEqual([primary]);
  }

  await ask(first, "First definitive failure");
  await ask(first, "Already queued");
  faults.push((item) => item.text.includes("First definitive failure") ? new TelegramProviderError("bot_blocked") : undefined);
  await drain();
  expect(targetTokens("First definitive failure")).toEqual([primary, fallback]);
  expect(targetTokens("Already queued")).toEqual([fallback]);
  expect(await loadConversationRouteReadiness(db, first.storeId)).toMatchObject({
    primary: "store_bot", notificationBot: { status: "unavailable" },
  });

  await ask(first, "Next inquiry");
  await drain();
  expect(targetTokens("Next inquiry")).toEqual([fallback]);

  const testInput = {
    storeId: first.storeId, ownerUserId: first.user.id,
    body: { action: "test", route: "notification_bot" },
  };
  await expect(updateConversationPairing(db, { ...testInput, ownerUserId: second.user.id }, provider))
    .rejects.toMatchObject({ status: 403 });
  faults.push((item) => item.text.includes("test message") ? new TelegramProviderError("ambiguous") : undefined);
  await expect(updateConversationPairing(db, testInput, provider)).rejects.toMatchObject({ status: 409 });
  expect((await loadConversationRouteReadiness(db, first.storeId)).primary).toBe("store_bot");
  await expect(updateConversationPairing(db, testInput, provider)).resolves.toEqual({ updated: true });
  await ask(first, "Recovered primary");
  await drain();
  expect(targetTokens("Recovered primary")).toEqual([primary]);
});

test("C12: continue shopping restores a missing checkout view without clearing its input", async () => {
  const { first } = fixture;
  const buyer = first.buyers[0];
  const scope = eq(channelBuyerSessions.buyerId, buyer.id);
  await ask(first, "Can I place an order?");
  const card = record(tokenFor(first, false), "Your message has been saved", buyer.providerUserId);
  await db.update(channelBuyerSessions).set({
    view: "checkout", inputState: "checkout", checkoutStep: "address", activeMessageId: null,
  }).where(scope);
  const before = await session(buyer.id);
  const [cart] = await db.select().from(checkoutCarts).where(eq(checkoutCarts.buyerId, buyer.id));
  const sendCount = sent.length;
  expect(await callback(first, buyer.providerUserId, card.id, "cv:s")).toBe("processed");
  const restored = await session(buyer.id);
  expect(sent).toHaveLength(sendCount + 1);
  expect(restored).toMatchObject({
    activeMessageId: sent.at(-1)?.id, view: "checkout", locale: before.locale,
    inputState: "checkout", checkoutStep: "address", navigationRevision: before.navigationRevision + 1,
  });
  expect(await callback(first, buyer.providerUserId, card.id, "cv:s")).toBe("processed");
  expect(sent).toHaveLength(sendCount + 1);
  expect((await session(buyer.id)).activeMessageId).toBe(restored.activeMessageId);
  expect(await db.select().from(checkoutCarts).where(eq(checkoutCarts.buyerId, buyer.id))).toEqual([cart]);
  expect(provider.deleteMessage).not.toHaveBeenCalledWith(expect.objectContaining({ messageId: restored.activeMessageId }));

  vi.stubEnv("CONVERSATIONS_ENABLED", "false");
  await db.update(channelBuyerSessions).set({ view: "checkout", inputState: "checkout", checkoutStep: "address" }).where(scope);
  const beforeDisableReply = await session(buyer.id);
  const legacy = { ...card, text: "💬 Nokmel · Old confirmation" };
  await message(first, buyer.providerUserId, "A reply to the retained conversation card", { reply: legacy });
  expect(await session(buyer.id)).toEqual(beforeDisableReply);
  expect(await db.select().from(checkoutCarts).where(eq(checkoutCarts.buyerId, buyer.id))).toEqual([cart]);
  for (const patch of [
    { paymentOrderId: fixture.order.id, paymentStep: "proof" },
    { inputState: "search", view: "home", checkoutStep: null, paymentOrderId: null, paymentStep: null },
  ] as const) {
    await db.update(channelBuyerSessions).set(patch).where(scope);
    const pending = await session(buyer.id);
    await message(first, buyer.providerUserId, "Another reply to the retained card", { reply: card });
    expect(await session(buyer.id)).toEqual(pending);
  }
  expect(await db.select().from(conversationMessages)).toHaveLength(1);
  expect(await runTelegramConversationWorker(db, provider)).toBeUndefined();
});

test("Continue shopping moves an existing storefront below the card and leaves the card intact", async () => {
  const { first } = fixture;
  const buyer = first.buyers[0];
  await ask(first, "Question on an active screen");
  const card = record(tokenFor(first, false), "Your message has been saved", buyer.providerUserId);
  const before = await session(buyer.id);
  const sendCount = sent.length;
  expect(card.text).not.toContain("Nokmel");
  expect(await callback(first, buyer.providerUserId, card.id, "cv:s")).toBe("processed");
  expect(sent).toHaveLength(sendCount + 1);
  expect(await session(buyer.id)).toMatchObject({ view: "cart", activeMessageId: sent.at(-1)?.id });
  expect((await session(buyer.id)).activeMessageId).toBeGreaterThan(card.id);
  expect(provider.deleteMessage).toHaveBeenCalledWith(expect.objectContaining({ messageId: before.activeMessageId }));
  expect(provider.deleteMessage).not.toHaveBeenCalledWith(expect.objectContaining({ messageId: card.id }));
});

test("F: a configured Store Bot does not confer consent or a successful test on an absent Notification Bot", async () => {
  const { second } = fixture;
  await db.delete(notificationBots).where(eq(notificationBots.id, second.merchantBot.id));
  expect(await loadConversationRouteReadiness(db, second.storeId)).toMatchObject({
    primary: "store_bot",
    storeBot: { status: "ready", consented: true },
    notificationBot: { status: "not_configured", configured: false, consented: false, tested: false },
  });
});

test("existing owner link enables Store Bot fallback only with explicit conversation consent", async () => {
  const { second } = fixture;
  await db.delete(notificationBots).where(eq(notificationBots.id, second.merchantBot.id));
  await db.delete(conversationTelegramBindings).where(eq(conversationTelegramBindings.storeBotId, second.storeBot.id));
  await db.delete(conversationTelegramPolicies).where(eq(conversationTelegramPolicies.storeId, second.storeId));
  const [bot] = await db.update(channelConnections).set({
    linkedTelegramUserId: merchantId, linkedTelegramChatId: merchantId,
  }).where(eq(channelConnections.id, second.storeBot.id)).returning();
  const reuse = (consent: boolean) => updateConversationPairing(db, {
    storeId: second.storeId, ownerUserId: second.user.id,
    body: { route: "store_bot", action: "reuse", consent, enableStoreBotFallback: true },
  });

  await expect(reuse(true)).rejects.toMatchObject({ status: 409 });
  await db.insert(channelLinkAttempts).values({
    connectionId: bot.id, storeId: second.storeId, state: "confirmed",
    secretHash: hashChannelSecret("fixture-owner-link"), confirmedAt: bot.activatedAt,
    confirmedByUserId: second.user.id, expiresAt: new Date(Date.now() + 60_000),
    candidateTelegramUserId: merchantId, candidateChatId: merchantId,
  });
  await expect(reuse(false)).rejects.toMatchObject({ status: 400 });
  expect(await loadConversationRouteReadiness(db, second.storeId)).toMatchObject({ primary: "dashboard" });
  await expect(reuse(true)).resolves.toEqual({ updated: true });
  expect(await loadConversationRouteReadiness(db, second.storeId)).toMatchObject({
    primary: "store_bot", storeBotFallbackEnabled: true, storeBot: { consented: true },
  });
});

test("C21: owner issues, confirms, consents and revokes an authenticated Telegram pairing", async () => {
  const { first, second } = fixture;
  await db.update(conversationTelegramPolicies).set({ storeBotFallbackEnabled: false })
    .where(eq(conversationTelegramPolicies.storeId, first.storeId));
  await db.update(conversationTelegramBindings).set({ revokedAt: new Date() })
    .where(eq(conversationTelegramBindings.storeBotId, first.storeBot.id));

  const change = (body: Record<string, unknown>, ownerUserId = first.user.id) =>
    updateConversationPairing(db, { storeId: first.storeId, ownerUserId, body: { route: "store_bot", ...body } });

  await expect(change({ action: "start" }, second.user.id)).rejects.toMatchObject({ status: 403 });
  const issued = await change({ action: "start" });
  if (!issued.challenge) throw new Error("Missing fixture challenge");
  const { id, url } = issued.challenge;
  const payload = new URL(url).searchParams.get("start");
  expect(payload).toMatch(/^conv_/);

  await message(second, merchantId, `/start ${payload}`);
  await message(first, "3999", `/start ${payload}`);
  expect(sent).toHaveLength(0);
  await message(first, merchantId, `/start ${payload}`);
  await message(first, merchantId, `/start ${payload}`);
  expect(sent).toHaveLength(1);
  const confirmationCode = sent[0].text.split("\n").at(-1)!;
  const [challenge] = await db.select().from(conversationTelegramChallenges);
  expect(challenge.tokenHash).toBe(hashChannelSecret(payload!));
  expect(challenge.confirmationHash).toBe(hashChannelSecret(confirmationCode));
  expect(challenge.confirmedAt).toBeNull();
  const confirm = { action: "confirm", challengeId: id, confirmationCode, consent: true, enableStoreBotFallback: true };
  await expect(change({ ...confirm, consent: false })).rejects.toMatchObject({ status: 400 });
  await expect(change({ ...confirm, confirmationCode: "A".repeat(22) })).rejects.toMatchObject({ status: 409 });
  expect(await loadConversationRouteReadiness(db, first.storeId)).toMatchObject({ storeBotFallbackEnabled: false });
  await expect(change(confirm)).resolves.toEqual({ updated: true });
  await expect(change(confirm)).rejects.toMatchObject({ status: 409 });
  const [binding] = await db.select().from(conversationTelegramBindings)
    .where(and(eq(conversationTelegramBindings.storeBotId, first.storeBot.id),
      sql`${conversationTelegramBindings.revokedAt} is null`));
  expect(binding).toMatchObject({ userId: first.user.id, chatId: merchantId, telegramUserId: merchantId });
  expect(binding.testedAt).toBeInstanceOf(Date);
  await db.delete(notificationBots).where(eq(notificationBots.id, first.merchantBot.id));
  expect(await loadConversationRouteReadiness(db, first.storeId)).toMatchObject({
    primary: "store_bot", storeBotFallbackEnabled: true,
  });

  // Simulate the webhook's post-response execution. No scheduler drains the queue.
  await ask(second, "Older unrelated pending inquiry");
  scheduled = [];
  await ask(first, "New question for the owner");
  expect(scheduled).toHaveLength(1);
  expect(sent.some((item) => item.text.includes("New question for the owner"))).toBe(false);
  const [delivery] = scheduled;
  await Promise.all([delivery(), delivery()]);
  expect(sent.filter((item) => item.text.includes("New question for the owner"))).toEqual([
    expect.objectContaining({ token: tokenFor(first, false), chatId: merchantId }),
  ]);
  expect(attempts.some((item) => item.text.includes("Older unrelated pending inquiry"))).toBe(false);
  const [saved] = await db.select().from(conversationMessages)
    .where(eq(conversationMessages.text, "New question for the owner"));
  expect(saved).toMatchObject({ storeId: first.storeId, senderRole: "buyer" });

  await change({ action: "revoke" });
  const [revoked] = await db.select().from(conversationTelegramBindings)
    .where(eq(conversationTelegramBindings.id, binding.id));
  expect(revoked.revokedAt).toBeInstanceOf(Date);
});

test("C08/C09: merchant browsing stays a buyer action; an older eligible route stays replyable", async () => {
  const { second } = fixture;
  await ask(second, "Old route");
  await drain();
  const old = record(tokenFor(second, false), "Old route", merchantId);
  await message(second, merchantId, "/start");
  const merchantAsBuyer = await db.query.channelBuyers.findFirst({
    where: (buyer, { and, eq }) => and(eq(buyer.storeId, second.storeId), eq(buyer.providerUserId, merchantId)),
  });
  expect(merchantAsBuyer).toBeDefined();
  await ask(second, "Shopping as a buyer", merchantAsBuyer!);
  const [providerBot] = await db.select().from(notificationBots).where(eq(notificationBots.id, second.merchantBot.id));
  const activation = activeNotificationBot(providerBot)!;
  await db.insert(conversationTelegramBindings).values({
    storeId: second.storeId, userId: second.user.id, notificationBotId: providerBot.id,
    providerBotId: activation.providerBotId, activationStamp: activation.activationStamp,
    telegramUserId: merchantId, chatId: merchantId,
    verifiedAt: activation.activatedAt, testedAt: activation.activatedAt, consentedAt: activation.activatedAt,
  });
  await ask(second, "New primary");
  await callback(second, merchantId, old.id, "cv:r");
  const olderPrompt = sent.findLast((item) => item.keyboard?.[0]?.[0]?.callbackData === "cv:c")!;
  await message(second, merchantId, "Still eligible", { reply: olderPrompt });
  await drain();
  expect(record(tokenFor(second, true), "New primary", merchantId)).toBeDefined();
  expect(record(tokenFor(second, false), "Still eligible", second.buyers[0].providerUserId)).toBeDefined();
  const seen = await db.select().from(conversationMessages);
  expect(seen.find((item) => item.text === "Shopping as a buyer")?.senderRole).toBe("buyer");
  expect(seen.find((item) => item.text === "Still eligible")?.senderRole).toBe("merchant");
});

test("C19/C20: flag off retains Compact My Orders and the existing external contact draft", async () => {
  vi.stubEnv("CONVERSATIONS_ENABLED", "false");
  const { first, order } = fixture;
  const buyer = first.buyers[0];
  await db.update(channelConnections).set({
    linkedTelegramChatId: merchantId, linkedTelegramUserId: merchantId, linkedTelegramUsername: "fixture_seller",
  }).where(eq(channelConnections.id, first.storeBot.id));
  await message(first, buyer.providerUserId, "/orders");
  const orderList = await session(buyer.id);
  await callback(first, buyer.providerUserId, orderList.activeMessageId!, encodeChannelCallback({
    action: "order_detail", revision: orderList.navigationRevision, id: order.id,
  }));
  const orderDetail = await session(buyer.id);
  const edit = vi.mocked(provider.editMessageText).mock.calls.at(-1)?.[0];
  const keyboard = edit?.keyboard ?? sent.at(-1)?.keyboard;
  expect(orderDetail.lastOrderId).toBe(order.id);
  expect(keyboard?.flat().find((button) => button.url?.startsWith("https://t.me/fixture_seller?text="))).toBeDefined();
  expect(keyboard?.flat().some((button) => button.callbackData?.startsWith("cv:"))).toBe(false);
  expect(await runTelegramConversationWorker(db, provider)).toBeUndefined();
  expect(await db.select().from(conversations)).toEqual([]);
});

test("historical child records with a reserved identity are unavailable to pairing, ingress and a queued delivery", async () => {
  const { first, second } = fixture;
  vi.stubEnv("TELEGRAM_MANAGED_BOTS_ENABLED", "false");
  const founderReady = (storeId: string) => db.transaction(async tx => hasVerifiedBuyerLink(await readStorefrontConnection(tx, storeId), new Date()));
  expect(await founderReady(first.storeId)).toBe(true);
  // Queue while eligible, then change the synthetic old activation before dispatch.
  scheduled = [];
  await ask(first, "Historical quarantine fixture");
  expect(scheduled).toHaveLength(1);
  const childIds = ["9140192605", "9114498103"];
  const names = ["Nokmelxyz_BOT", "Nokmelnotif_BOT"];
  for (let i = 0; i < childIds.length; i++) {
    const purpose = i === 0 ? "store_bot" : "notification_bot";
    const table = i === 0 ? channelConnections : notificationBots;
    const row = i === 0 ? first.storeBot : first.merchantBot;
    // Keep the verified normal ID while a historical reserved username is present.
    await db.update(table).set({ botUsername: names[i] }).where(eq(table.id, row.id));
    await expect(updateConversationPairing(db, {
      storeId: first.storeId, ownerUserId: first.user.id, body: { route: purpose, action: "test" },
    }, provider)).rejects.toMatchObject({ status: 409 });
    const actor = { userId: first.user.id, email: "fixture@example.test", isPlatformAdmin: false, sessionId: randomUUID(), csrfTokenHash: "fixture", sessionExpiresAt: new Date(Date.now() + 60_000) };
    if (i === 0) {
      const status = await getTelegramChannelStatus(db, actor, first.storeId);
      expect(status.connection).toMatchObject({ id: row.id, buyerLink: null, botUsername: null });
      expect(await founderReady(first.storeId)).toBe(false);
    } else {
      const status = await getNotificationBotStatus(db, actor, first.storeId);
      expect(status.bot).toMatchObject({ id: row.id, botUsername: null });
    }
    const pending = attempts.length;
    expect(await message(first, merchantId, "/start", { merchantBot: i === 1 })).toBe("ignored");
    expect(attempts).toHaveLength(pending);
  }
  const initial = attempts.length;
  await scheduled[0]();
  expect(attempts).toHaveLength(initial);
  // Renamed historical rows are still quarantined by their immutable numeric ID.
  for (const [table, row, index] of [[channelConnections, first.storeBot, 0], [notificationBots, first.merchantBot, 1]] as const) {
    await db.update(table).set({ botUsername: "unreserved_fixture_bot", providerBotId: childIds[index] }).where(eq(table.id, row.id));
    expect(await message(first, merchantId, "/start", { merchantBot: index === 1 })).toBe("ignored");
  }
  expect(await founderReady(first.storeId)).toBe(false);
  expect(await founderReady(second.storeId)).toBe(true);
  // Independent ordinary child remains operational on this same non-Stage fixture.
  expect(await message(second, second.buyers[0].providerUserId, "/start")).toBe("processed");
});
