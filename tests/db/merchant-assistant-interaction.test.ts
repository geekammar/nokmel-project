import { and, eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import {
  channelBuyerSessions, channelConnections, conversationMessages, conversationTelegramBindings,
  conversationTelegramPolicies, conversations, notificationBotAttempts, notificationBots,
  notificationBotUpdates, notificationTargets, stores,
} from "../../src/db/schema";
import type { Database } from "../../src/db/types";
import {
  activeNotificationBot, activeStoreBot, handleNotificationBotWebhook, handleTelegramWebhook,
  runTelegramConversationWorker, updateConversationPairing, type TelegramProvider,
} from "../../src/modules/channels";
import { interceptMerchantAssistantInteraction } from "../../src/modules/channels/merchant-assistant-interaction";
import { parseTelegramUpdate } from "../../src/modules/channels/telegram-update";
import { relayCopy } from "../../src/modules/channels/conversations/relay-copy";
import { encryptChannelSecret, hashChannelSecret } from "../../src/modules/channels/secret-box";
import type { TelegramSendMessage } from "../../src/modules/channels/telegram-provider";
import { seedConversationFixture } from "../fixtures/conversations";
import { createDisposableDatabase, openDatabase, truncateIdentityTables, type DisposableDatabase } from "./support";

const secret = "fixture-ma-c-webhook-secret";
const merchantId = "2999";
const otherUser = "3999";
type StoreFixture = Awaited<ReturnType<typeof seedConversationFixture>>["first"];
type Sent = TelegramSendMessage & { id: number };
let disposable: DisposableDatabase;
let db: Database;
let close: () => Promise<void>;
let fixture: Awaited<ReturnType<typeof seedConversationFixture>>;
let seq: number;
let sent: Sent[];
let provider: TelegramProvider;
let rows: {
  storefront: typeof channelConnections.$inferSelect;
  notification: typeof notificationBots.$inferSelect;
}[];

beforeAll(async () => {
  disposable = await createDisposableDatabase("ma_c_interaction");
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
  return db.select().from(channelBuyerSessions).where(eq(channelBuyerSessions.buyerId, buyerId)).then(([row]) => row);
}

beforeEach(async () => {
  await truncateIdentityTables(db);
  fixture = await seedConversationFixture(db);
  vi.stubEnv("CHANNEL_SECRET_KEY", Buffer.alloc(32, 7).toString("base64"));
  vi.stubEnv("CONVERSATIONS_ENABLED", "true");
  vi.stubEnv("CONVERSATIONS_PILOT_STORE_IDS", [fixture.first.storeId, fixture.second.storeId].join(","));
  seq = 30_000;
  sent = [];
  rows = [];
  const send = vi.fn(async (input: TelegramSendMessage) => {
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
    const fields = {
      providerVerifiedAt: store.storeBot.activatedAt,
      botUsername: `store_fixture_${index}_bot`, webhookSecretHash: hashChannelSecret(secret),
    };
    const [storefront] = await db.update(channelConnections)
      .set({ ...fields, botTokenCiphertext: encryptChannelSecret(tokenFor(store, false)) })
      .where(eq(channelConnections.id, store.storeBot.id)).returning();
    const [notification] = await db.update(notificationBots)
      .set({ ...fields, botTokenCiphertext: encryptChannelSecret(tokenFor(store, true)),
        botUsername: `merchant_fixture_${index}_bot`, providerVerifiedAt: store.merchantBot.activatedAt,
      }).where(eq(notificationBots.id, store.merchantBot.id)).returning();
    rows[index] = { storefront, notification };
    if (index === 0) await db.update(stores).set({ defaultLocale: "en" }).where(eq(stores.id, store.storeId));
    await db.insert(conversationTelegramPolicies).values({ storeId: store.storeId, storeBotFallbackEnabled: true });
    for (const buyer of store.buyers) {
      await db.insert(channelBuyerSessions).values({
        buyerId: buyer.id, storeId: store.storeId, connectionId: store.storeBot.id,
        locale: index === 0 ? "en" : "ar", view: "cart", simpleView: true, activeMessageId: ++seq,
      });
    }
  }
});

async function bind(store: StoreFixture, index: number, routes: ("store_bot" | "notification_bot")[]) {
  for (const route of routes) {
    const bot = route === "store_bot"
      ? activeStoreBot(rows[index].storefront)!
      : activeNotificationBot(rows[index].notification)!;
    await db.insert(conversationTelegramBindings).values({
      storeId: store.storeId, userId: store.user.id, telegramUserId: merchantId, chatId: merchantId,
      providerBotId: bot.providerBotId, activationStamp: bot.activationStamp,
      storeBotId: route === "store_bot" ? bot.botId : null,
      notificationBotId: route === "notification_bot" ? bot.botId : null,
      verifiedAt: bot.activatedAt, testedAt: bot.activatedAt, consentedAt: bot.activatedAt,
    });
  }
}

function sendUpdate(store: StoreFixture, update: unknown, merchantBot: boolean) {
  const rawBody = JSON.stringify(update);
  return merchantBot
    ? handleNotificationBotWebhook(db, { botId: store.merchantBot.id, rawBody, provider, secretHeader: secret })
    : handleTelegramWebhook(db, { connectionId: store.storeBot.id, rawBody, provider, secretHeader: secret,
      appOrigin: "https://nokmel.test" });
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
  reply?: Sent | { id: number; text: string; token: string }; merchantBot?: boolean; updateId?: number;
  messageId?: number; media?: "photo"; chatType?: "private" | "group"; fromBot?: boolean;
} = {}) {
  const chat = { id: Number(user), type: options.chatType ?? "private" };
  const id = options.updateId ?? ++seq;
  return sendUpdate(store, {
    update_id: id, message: {
      message_id: options.messageId ?? id, chat,
      ...(options.media ? { photo: [{ file_id: "fixture-photo" }] } : { text }),
      from: { id: Number(user), first_name: "Fixture", is_bot: options.fromBot === true },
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
    const result = await runTelegramConversationWorker(db, provider);
    expect(result?.errors).toBe(0);
    if (result?.claimed === 0) return;
  }
  throw new Error("Relay did not drain");
}

function record(token: string, text: string, chatId?: string) {
  const match = sent.findLast((item) => item.token === token && item.text.includes(text) && (!chatId || item.chatId === chatId));
  if (!match) throw new Error(`Missing fixture message: ${text}`);
  return match;
}

function helpSends() {
  return sent.filter((item) =>
    item.text === relayCopy.en.assistantHelp || item.text === relayCopy.ar.assistantHelp);
}

test("C-AC07: authorized current recipients receive deterministic localized help and /help", async () => {
  const { first, second } = fixture;
  await bind(first, 0, ["store_bot", "notification_bot"]);
  await bind(second, 1, ["notification_bot"]);

  expect(await message(first, merchantId, "Hello, is anyone there?", { merchantBot: true })).toBe("processed");
  expect(helpSends()).toEqual([expect.objectContaining({
    token: tokenFor(first, true), chatId: merchantId, text: relayCopy.en.assistantHelp,
  })]);
  expect(await message(first, merchantId, "/help", { merchantBot: true })).toBe("processed");
  expect(helpSends()).toHaveLength(2);
  // An unknown command is unmatched assistant-directed input, not a commerce command.
  expect(await message(first, merchantId, "/admin", { merchantBot: true })).toBe("processed");
  expect(helpSends()).toHaveLength(3);
  // Arabic store copy stays localized.
  expect(await message(second, merchantId, "مرحبا؟", { merchantBot: true })).toBe("processed");
  expect(record(tokenFor(second, true), relayCopy.ar.assistantHelp, merchantId)).toBeDefined();
  // Every help send is deduplicated by bot/update and never reaches a buyer chat.
  const updates = await db.select().from(notificationBotUpdates);
  expect(updates).toHaveLength(4);
  expect(sent.filter((item) => item.chatId !== merchantId)).toHaveLength(0);
  expect(await db.select().from(conversations)).toEqual([]);
  expect(await db.select().from(conversationMessages)).toEqual([]);
});

test("C-AC06/C-AC10: a redelivered update does not repeat help and unmatched input never appends", async () => {
  const { first } = fixture;
  await bind(first, 0, ["notification_bot"]);
  const input = { updateId: 55_001, messageId: 55_001 };
  expect(await message(first, merchantId, "Unmatched once", { merchantBot: true, ...input })).toBe("processed");
  expect(await message(first, merchantId, "Unmatched once", { merchantBot: true, ...input })).toBe("duplicate");
  expect(helpSends()).toHaveLength(1);
  expect(await db.select().from(conversationMessages)).toEqual([]);
  expect(await db.select().from(notificationBotUpdates)
    .where(and(eq(notificationBotUpdates.botId, first.merchantBot.id), eq(notificationBotUpdates.updateId, input.updateId))))
    .toHaveLength(1);
});

test("C-AC01/C-AC06: unknown and mismatched native reply anchors get help and never reach a buyer", async () => {
  const { first } = fixture;
  await bind(first, 0, ["notification_bot"]);
  // A native reply to a stale conversation-card lookalike with no mapping.
  const fakeCard = { id: 60_000, text: "💬 Nokmel · Fake card", token: tokenFor(first, true) };
  expect(await message(first, merchantId, "Who does this go to?", { reply: fakeCard, merchantBot: true })).toBe("processed");
  expect(helpSends()).toEqual([expect.objectContaining({ chatId: merchantId, text: relayCopy.en.assistantHelp })]);
  // A native reply to a plain unknown bot message (no mapping, no prompt).
  const plainAnchor = { id: 60_001, text: "Nokmel test message.", token: tokenFor(first, true) };
  expect(await message(first, merchantId, "And this one?", { reply: plainAnchor, merchantBot: true })).toBe("processed");
  expect(helpSends()).toHaveLength(2);
  expect(await db.select().from(conversationMessages)).toEqual([]);
  expect(await db.select().from(conversations)).toEqual([]);
  expect(sent.filter((item) => item.chatId !== merchantId)).toHaveLength(0);
});

test("C-AC08: unauthorized, stale, revoked, opt-out and disabled contexts receive no help", async () => {
  const { first, second } = fixture;
  await bind(first, 0, ["notification_bot"]);
  // A notifications-only merchant (no conversation recipient proof) gets nothing.
  expect(await message(second, merchantId, "No binding here", { merchantBot: true })).toBe("ignored");
  // Another private actor is not the verified recipient chat.
  expect(await message(first, otherUser, "Wrong chat", { merchantBot: true })).toBe("ignored");
  // A group actor is not a private recipient.
  expect(await message(first, merchantId, "Group text", { merchantBot: true, chatType: "group" })).toBe("ignored");
  // A bot actor is not a recipient.
  expect(await message(first, merchantId, "Bot text", { merchantBot: true, fromBot: true })).toBe("ignored");
  // A revoked binding never authorizes help.
  await db.update(conversationTelegramBindings).set({ revokedAt: new Date() })
    .where(eq(conversationTelegramBindings.notificationBotId, first.merchantBot.id));
  expect(await message(first, merchantId, "Revoked", { merchantBot: true })).toBe("ignored");
  await db.update(conversationTelegramBindings).set({ revokedAt: null })
    .where(eq(conversationTelegramBindings.notificationBotId, first.merchantBot.id));
  // A stale activation (rotated generation) never authorizes help.
  await db.update(notificationBots).set({ generation: 2, activatedAt: new Date(Date.now() + 60_000) })
    .where(eq(notificationBots.id, first.merchantBot.id));
  expect(await message(first, merchantId, "Stale activation", { merchantBot: true })).toBe("ignored");
  await db.update(notificationBots).set({ generation: 1, activatedAt: first.merchantBot.activatedAt })
    .where(eq(notificationBots.id, first.merchantBot.id));
  // Merchant relay opt-out suppresses assistant help.
  await db.update(conversationTelegramPolicies).set({ merchantRelayDisabledAt: new Date() })
    .where(eq(conversationTelegramPolicies.storeId, first.storeId));
  expect(await message(first, merchantId, "Opted out", { merchantBot: true })).toBe("ignored");
  await db.update(conversationTelegramPolicies).set({ merchantRelayDisabledAt: null })
    .where(eq(conversationTelegramPolicies.storeId, first.storeId));
  // Conversations disabled entirely.
  vi.stubEnv("CONVERSATIONS_ENABLED", "false");
  expect(await message(first, merchantId, "Feature off", { merchantBot: true })).toBe("ignored");
  vi.stubEnv("CONVERSATIONS_ENABLED", "true");
  // A plain /start keeps its existing silent behavior, never help.
  expect(await message(first, merchantId, "/start", { merchantBot: true })).toBe("ignored");
  expect(helpSends()).toHaveLength(0);
  expect(sent).toHaveLength(0);
  // No privileged messaging action happened for any of these.
  expect(await db.select().from(conversationMessages)).toEqual([]);
});

test("C-AC06: Store Bot unmatched input keeps commerce ingress and gets no assistant help", async () => {
  const { first } = fixture;
  await bind(first, 0, ["store_bot"]);
  await message(first, merchantId, "Plain store bot text");
  expect(helpSends()).toHaveLength(0);
  expect(sent.filter((item) => item.text === relayCopy.en.assistantHelp)).toHaveLength(0);
});

test("C-AC03/C-AC04: interleaved stores stay isolated and assistant help never leaks cross-tenant", async () => {
  const { first, second } = fixture;
  await bind(first, 0, ["notification_bot"]);
  await bind(second, 1, ["notification_bot"]);
  const firstToken = tokenFor(first, true);
  const secondToken = tokenFor(second, true);
  expect(await message(first, merchantId, "First store unmatched", { merchantBot: true })).toBe("processed");
  expect(await message(second, merchantId, "Second store unmatched", { merchantBot: true })).toBe("processed");
  const helps = helpSends();
  expect(helps).toHaveLength(2);
  expect(helps.filter((item) => item.token === firstToken && item.chatId === merchantId)).toHaveLength(1);
  expect(helps.filter((item) => item.token === secondToken && item.chatId === merchantId)).toHaveLength(1);
  // Buyer-facing chats for both stores stay silent and no conversation is created.
  const buyerChats = new Set([...first.buyers, ...second.buyers].map((buyer) => buyer.providerUserId));
  expect(sent.some((item) => buyerChats.has(item.chatId))).toBe(false);
  expect(await db.select().from(conversations)).toEqual([]);
  expect(await db.select().from(conversationMessages)).toEqual([]);
});

test("C-AC05: mapped native replies and explicit prompts still route to the exact customer", async () => {
  const { first, second } = fixture;
  await bind(first, 0, ["store_bot", "notification_bot"]);
  await ask(first, "Interleaved A");
  await ask(first, "Interleaved B", first.buyers[1]);
  await ask(second, "Interleaved second");
  await drain();
  const a = record(tokenFor(first, true), "Interleaved A", merchantId);
  const b = record(tokenFor(first, true), "Interleaved B", merchantId);
  // Native mapped reply to the older card still reaches the right buyer.
  await message(first, merchantId, "Answer A", { reply: a, merchantBot: true });
  // Explicit reply prompt on the newer card is consumed by its own plain reply.
  await callback(first, merchantId, b.id, "cv:r", true);
  expect(sent.at(-1)?.text).toBe("💬 Write your reply to the customer.");
  await message(first, merchantId, "Answer B", { merchantBot: true });
  await drain();
  expect(record(tokenFor(first, false), "Answer A", first.buyers[0].providerUserId)).toBeDefined();
  expect(record(tokenFor(first, false), "Answer B", first.buyers[1].providerUserId)).toBeDefined();
  expect(helpSends()).toHaveLength(0);
  const messages = await db.select().from(conversationMessages);
  expect(messages.filter((item) => item.text === "Answer A")).toHaveLength(1);
  expect(messages.filter((item) => item.text === "Answer B")).toHaveLength(1);
});

test("C-AC05: assistant pairing start keeps its precedence over help", async () => {
  const { first } = fixture;
  const change = (body: Record<string, unknown>) => updateConversationPairing(db, {
    storeId: first.storeId, ownerUserId: first.user.id, body: { route: "notification_bot", ...body },
  });
  const issued = await change({ action: "start" });
  if (!issued.challenge) throw new Error("Missing fixture challenge");
  const payload = new URL(issued.challenge.url).searchParams.get("start");
  expect(payload).toMatch(/^conv_/);
  // The pairing observer answers with the confirmation code, never with help.
  expect(await message(first, merchantId, `/start ${payload}`, { merchantBot: true })).toBe("processed");
  expect(sent).toHaveLength(1);
  expect(sent[0].text).toContain("Enter this code in your Nokmel dashboard");
  expect(helpSends()).toHaveLength(0);
  const confirmationCode = sent[0].text.split("\n").at(-1)!;
  await expect(change({
    action: "confirm", challengeId: issued.challenge.id, confirmationCode, consent: true,
  })).resolves.toEqual({ updated: true });
  // The newly paired recipient is now the verified recipient and gets help.
  expect(await message(first, merchantId, "Paired now", { merchantBot: true })).toBe("processed");
  expect(helpSends()).toHaveLength(1);
});

async function grantOperationalProof(store: StoreFixture, options: {
  tested?: boolean;
  staleTest?: boolean;
  inactiveTarget?: boolean;
  storeStatus?: "draft" | "active" | "suspended";
} = {}) {
  const now = new Date();
  const activatedAt = store.merchantBot.activatedAt ?? now;
  const tested = options.tested ?? true;
  const testAt = options.staleTest
    ? new Date(activatedAt.getTime() - 5_000)
    : new Date(activatedAt.getTime() + 1_000);
  if (options.storeStatus) {
    await db.update(stores).set({ status: options.storeStatus }).where(eq(stores.id, store.storeId));
  }
  await db.update(notificationBots).set({
    linkedTelegramUserId: merchantId,
    linkedTelegramChatId: merchantId,
    linkedTelegramUsername: "merchant_owner",
    activatedAt,
    providerVerifiedAt: activatedAt,
    lastTestStatus: tested ? "sent" : null,
    lastTestAt: tested ? testAt : null,
  }).where(eq(notificationBots.id, store.merchantBot.id));
  await db.insert(notificationBotAttempts).values({
    storeId: store.storeId,
    botId: store.merchantBot.id,
    secretHash: hashChannelSecret(`op-proof-${randomUUID()}`),
    state: "confirmed",
    candidateTelegramUserId: merchantId,
    candidateChatId: merchantId,
    candidateUsername: "merchant_owner",
    candidateRecordedAt: activatedAt,
    confirmedByUserId: store.user.id,
    confirmedAt: activatedAt,
    expiresAt: new Date(activatedAt.getTime() + 600_000),
  });
  await db.insert(notificationTargets).values({
    storeId: store.storeId,
    kind: "merchant",
    provider: "telegram",
    botId: store.merchantBot.id,
    generation: 1,
    active: !(options.inactiveTarget ?? false),
  });
}

test("C1+C3: notifications-only verified operational recipient gets localized help without conversation consent", async () => {
  const { first, second } = fixture;
  // Store 1 (English, draft) and Store 2 (Arabic, active with conversations off)
  // have NO conversation_telegram_bindings at all.
  await grantOperationalProof(first, { storeStatus: "draft" });
  await grantOperationalProof(second);
  vi.stubEnv("CONVERSATIONS_ENABLED", "false");

  expect(await message(first, merchantId, "Order question?", { merchantBot: true })).toBe("processed");
  expect(await message(first, merchantId, "/help", { merchantBot: true })).toBe("processed");
  // Reply to an operational order alert / test message with no conversation mapping gets deterministic help.
  const orderAlert = { id: 62_001, text: "New order\n\nOrder: NK-1042", token: tokenFor(first, true) };
  expect(await message(first, merchantId, "Check this", { reply: orderAlert, merchantBot: true })).toBe("processed");
  expect(await message(second, merchantId, "مرحبا", { merchantBot: true })).toBe("processed");

  const helps = helpSends();
  expect(helps).toHaveLength(4);
  expect(helps.filter((item) => item.token === tokenFor(first, true) && item.text === relayCopy.en.assistantHelp)).toHaveLength(3);
  expect(helps.filter((item) => item.token === tokenFor(second, true) && item.text === relayCopy.ar.assistantHelp)).toHaveLength(1);

  // Redelivered update is deduplicated; /start still keeps its precedence; unauthorized actor is ignored.
  expect(await message(first, merchantId, "Dedup me", { merchantBot: true, updateId: 88_001, messageId: 88_001 })).toBe("processed");
  expect(await message(first, merchantId, "Dedup me", { merchantBot: true, updateId: 88_001, messageId: 88_001 })).toBe("duplicate");
  expect(await message(first, merchantId, "/start", { merchantBot: true })).toBe("ignored");
  expect(await message(first, otherUser, "Wrong user", { merchantBot: true })).toBe("ignored");

  // Conversation consent and customer threads stay completely untouched.
  expect(await db.select().from(conversationTelegramBindings)).toEqual([]);
  expect(await db.select().from(conversations)).toEqual([]);
  expect(await db.select().from(conversationMessages)).toEqual([]);
  expect(sent.filter((item) => item.chatId !== merchantId)).toHaveLength(0);
});

test("C1+C3: untested, stale-tested, target-inactive and suspended notifications-only recipients get no help", async () => {
  const { first, second } = fixture;
  await grantOperationalProof(first, { tested: false });
  expect(await message(first, merchantId, "Untested", { merchantBot: true })).toBe("ignored");

  await db.update(notificationBots).set({
    lastTestStatus: "sent",
    lastTestAt: new Date(first.merchantBot.activatedAt!.getTime() - 10_000),
  }).where(eq(notificationBots.id, first.merchantBot.id));
  expect(await message(first, merchantId, "Stale test", { merchantBot: true })).toBe("ignored");

  await grantOperationalProof(second, { inactiveTarget: true });
  expect(await message(second, merchantId, "Inactive target", { merchantBot: true })).toBe("ignored");

  await db.update(notificationTargets).set({ active: true }).where(eq(notificationTargets.storeId, second.storeId));
  await db.update(stores).set({ status: "suspended" }).where(eq(stores.id, second.storeId));
  expect(await message(second, merchantId, "Suspended store", { merchantBot: true })).toBe("ignored");

  expect(helpSends()).toHaveLength(0);
});


test("C1+C3: a stale webhook activation cannot authorize operational help", async () => {
  const { first } = fixture;
  await grantOperationalProof(first);
  vi.stubEnv("CONVERSATIONS_ENABLED", "false");
  const [row] = await db.select().from(notificationBots).where(eq(notificationBots.id, first.merchantBot.id));
  const current = activeNotificationBot(row)!;
  const stale = { ...current, providerBotId: "999999999" };
  const update = parseTelegramUpdate(JSON.stringify({
    update_id: 89_001,
    message: { message_id: 89_001, text: "/help", chat: { id: Number(merchantId), type: "private" }, from: { id: Number(merchantId), first_name: "Fixture", is_bot: false } },
  }));
  expect(await interceptMerchantAssistantInteraction(db, { bot: stale, update, provider })).toBe("ignored");
  expect(helpSends()).toHaveLength(0);
  expect(await interceptMerchantAssistantInteraction(db, { bot: current, update, provider })).toBe("processed");
  expect(helpSends()).toHaveLength(1);
});
