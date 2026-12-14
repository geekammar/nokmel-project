import { and, eq, isNull } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import {
  channelBuyerSessions, channelConnections, conversationTelegramBindings,
  conversationTelegramPolicies, notificationBotAttempts, notificationBots, stores,
} from "../../src/db/schema";
import type { Database } from "../../src/db/types";
import {
  getMerchantAssistantOverview, handleTelegramWebhook, loadConversationRouteReadiness,
  updateConversationPairing, type TelegramProvider,
} from "../../src/modules/channels";
import { activeStoreBot } from "../../src/modules/channels/conversations/existing-owner-proof";
import { encryptChannelSecret, hashChannelSecret } from "../../src/modules/channels/secret-box";
import type { TelegramSendMessage } from "../../src/modules/channels/telegram-provider";
import { seedConversationFixture } from "../fixtures/conversations";
import { createDisposableDatabase, openDatabase, truncateIdentityTables, type DisposableDatabase } from "./support";

/**
 * MA-Q2 Task A — assistant conversation consent and server-computed routing.
 *
 * Reproduces the staging observation: an operationally connected and tested
 * Merchant Assistant does NOT receive customer conversations until an explicit
 * consent binding exists. The legacy stores.inquiry_recipient setting must
 * never indicate conversation readiness.
 */

const secret = "fixture-assistant-readiness-secret";
const merchantId = "2999";
type Sent = TelegramSendMessage & { id: number };

let disposable: DisposableDatabase;
let db: Database;
let close: () => Promise<void>;
let fixture: Awaited<ReturnType<typeof seedConversationFixture>>;
let seq: number;
let sent: Sent[];
let provider: TelegramProvider;
let scheduled: (() => Promise<void>)[] | undefined;

beforeAll(async () => {
  disposable = await createDisposableDatabase("assistant_readiness");
  ({ db, close } = openDatabase(disposable.url));
});
afterAll(async () => {
  await close?.();
  await disposable?.drop();
});
afterEach(() => vi.unstubAllEnvs());

beforeEach(async () => {
  await truncateIdentityTables(db);
  fixture = await seedConversationFixture(db);
  vi.stubEnv("CHANNEL_SECRET_KEY", Buffer.alloc(32, 7).toString("base64"));
  vi.stubEnv("CONVERSATIONS_ENABLED", "true");
  vi.stubEnv("CONVERSATIONS_PILOT_STORE_IDS", [fixture.first.storeId, fixture.second.storeId].join(","));
  seq = 30_000;
  sent = [];
  scheduled = undefined;
  provider = {
    sendMessage: vi.fn(async (input: TelegramSendMessage) => {
      const id = ++seq;
      sent.push({ ...input, id });
      return { messageId: id };
    }),
    sendClassifiedMessage: vi.fn(async (input: TelegramSendMessage) => {
      const id = ++seq;
      sent.push({ ...input, id });
      return { messageId: id };
    }),
    getMe: vi.fn(), getWebhookUrl: vi.fn(), setWebhook: vi.fn(),
    editMessageText: vi.fn(async () => {}), editMessageMedia: vi.fn(), sendPhoto: vi.fn(),
    deleteMessage: vi.fn(async () => {}), downloadFile: vi.fn(), answerCallbackQuery: vi.fn(async () => {}),
  };

  // The staging store: active, tested Merchant Assistant (operational alerts
  // work) with confirmed owner private-chat evidence, but NO conversation
  // binding. A valid Store Bot conversation binding exists with fallback on.
  const store = fixture.first;
  const [storeBot] = await db.update(channelConnections).set({
    providerVerifiedAt: store.storeBot.activatedAt,
    botUsername: "fixture_store_bot",
    webhookSecretHash: hashChannelSecret(secret),
    botTokenCiphertext: encryptChannelSecret("81101:fixture"),
    linkedTelegramUserId: merchantId,
    linkedTelegramChatId: merchantId,
  }).where(eq(channelConnections.id, store.storeBot.id)).returning();
  const [assistant] = await db.update(notificationBots).set({
    providerVerifiedAt: store.merchantBot.activatedAt,
    botUsername: "fixture_assistant_bot",
    webhookSecretHash: hashChannelSecret(secret),
    botTokenCiphertext: encryptChannelSecret("811019:fixture"),
    linkedTelegramUserId: merchantId,
    linkedTelegramChatId: merchantId,
    lastTestAt: store.merchantBot.activatedAt,
    lastTestStatus: "sent",
  }).where(eq(notificationBots.id, store.merchantBot.id)).returning();
  await db.insert(notificationBotAttempts).values({
    storeId: store.storeId,
    botId: assistant.id,
    secretHash: hashChannelSecret("fixture-assistant-attempt"),
    state: "confirmed",
    expiresAt: new Date(Date.now() + 3_600_000),
    candidateTelegramUserId: merchantId,
    candidateChatId: merchantId,
    confirmedByUserId: store.user.id,
    confirmedAt: store.merchantBot.activatedAt,
  });
  await db.insert(conversationTelegramPolicies).values({
    storeId: store.storeId,
    storeBotFallbackEnabled: true,
  });
  const storefront = activeStoreBot(storeBot)!;
  await db.insert(conversationTelegramBindings).values({
    storeId: store.storeId,
    userId: store.user.id,
    storeBotId: storefront.botId,
    providerBotId: storefront.providerBotId,
    activationStamp: storefront.activationStamp,
    telegramUserId: merchantId,
    chatId: merchantId,
    verifiedAt: storefront.activatedAt,
    testedAt: storefront.activatedAt,
    consentedAt: storefront.activatedAt,
  });

  // The legacy one-way inquiry setting must never indicate readiness.
  await db.update(stores).set({ inquiryRecipient: "notification" })
    .where(eq(stores.id, store.storeId));

  for (const buyer of store.buyers) {
    await db.insert(channelBuyerSessions).values({
      buyerId: buyer.id, storeId: store.storeId, connectionId: store.storeBot.id,
      locale: "ar", view: "cart", simpleView: true, activeMessageId: ++seq,
    });
  }
});

function readiness(ownerUserId?: string) {
  return loadConversationRouteReadiness(db, fixture.first.storeId, undefined, ownerUserId);
}

test("A1: an operationally connected, tested assistant without conversation consent is not the conversation destination", async () => {
  const state = await readiness(fixture.first.user.id);
  expect(state).toMatchObject({
    primary: "store_bot",
    notificationBot: {
      status: "unpaired", configured: true, active: true, consented: false, tested: false, reuseAvailable: true,
    },
    storeBot: { status: "ready", consented: true },
  });
  // The legacy legacy inquiry setting cannot falsely indicate readiness.
  await db.update(stores).set({ inquiryRecipient: "storefront" })
    .where(eq(stores.id, fixture.first.storeId));
  expect(await readiness(fixture.first.user.id)).toMatchObject({ primary: "store_bot" });
});

test("A2: one explicit action reuses the current owner proof and the activation test evidence", async () => {
  await expect(updateConversationPairing(db, {
    storeId: fixture.first.storeId, ownerUserId: fixture.first.user.id,
    body: { action: "reuse", route: "notification_bot", consent: true },
  })).resolves.toEqual({ updated: true });

  const [binding] = await db.select().from(conversationTelegramBindings)
    .where(and(eq(conversationTelegramBindings.storeId, fixture.first.storeId),
      eq(conversationTelegramBindings.notificationBotId, fixture.first.merchantBot.id),
      isNull(conversationTelegramBindings.revokedAt)));
  expect(binding).toMatchObject({
    userId: fixture.first.user.id,
    telegramUserId: merchantId,
    chatId: merchantId,
    consentedAt: expect.any(Date),
  });
  // The binding inherits the activation-specific notification test evidence.
  expect(binding!.testedAt?.getTime()).toBe(fixture.first.merchantBot.activatedAt!.getTime());
  expect(binding!.verifiedAt.getTime()).toBe(fixture.first.merchantBot.activatedAt!.getTime());

  // No pairing challenge was needed: one action, no Telegram journey.
  const state = await readiness(fixture.first.user.id);
  expect(state).toMatchObject({
    primary: "notification_bot",
    notificationBot: {
      status: "ready", configured: true, active: true, consented: true, tested: true, reuseAvailable: true,
    },
  });
});

test("A3: consent is required and never implied by evidence", async () => {
  await expect(updateConversationPairing(db, {
    storeId: fixture.first.storeId, ownerUserId: fixture.first.user.id,
    body: { action: "reuse", route: "notification_bot", consent: false },
  })).rejects.toMatchObject({ status: 400 });
  expect(await db.select().from(conversationTelegramBindings)
    .where(eq(conversationTelegramBindings.notificationBotId, fixture.first.merchantBot.id))).toHaveLength(0);
  expect(await readiness(fixture.first.user.id)).toMatchObject({ primary: "store_bot" });
});

test("A4: no confirmed owner evidence means no reuse availability and no false readiness", async () => {
  await db.delete(notificationBotAttempts).where(eq(notificationBotAttempts.storeId, fixture.first.storeId));
  const state = await readiness(fixture.first.user.id);
  expect(state).toMatchObject({ primary: "store_bot", notificationBot: { status: "unpaired", reuseAvailable: false } });
  await expect(updateConversationPairing(db, {
    storeId: fixture.first.storeId, ownerUserId: fixture.first.user.id,
    body: { action: "reuse", route: "notification_bot", consent: true },
  })).rejects.toMatchObject({ status: 409 });
  expect(await readiness(fixture.first.user.id)).toMatchObject({ primary: "store_bot" });
});

test("A5: a wrong owner is rejected for evidence, reuse and readiness", async () => {
  await db.update(notificationBotAttempts).set({ confirmedByUserId: fixture.second.user.id })
    .where(eq(notificationBotAttempts.storeId, fixture.first.storeId));
  const state = await readiness(fixture.first.user.id);
  expect(state).toMatchObject({ notificationBot: { status: "unpaired", reuseAvailable: false } });
  await expect(updateConversationPairing(db, {
    storeId: fixture.first.storeId, ownerUserId: fixture.second.user.id,
    body: { action: "reuse", route: "notification_bot", consent: true },
  })).rejects.toMatchObject({ status: 403 });
});

test("A6: a different Telegram account than the verified Store Bot account is rejected", async () => {
  await db.update(notificationBotAttempts)
    .set({ candidateTelegramUserId: "3999", candidateChatId: "3999" })
    .where(eq(notificationBotAttempts.storeId, fixture.first.storeId));
  // Evidence itself is account-pinned, so reuse availability disappears.
  const state = await readiness(fixture.first.user.id);
  expect(state).toMatchObject({ notificationBot: { status: "unpaired", reuseAvailable: false } });
  await expect(updateConversationPairing(db, {
    storeId: fixture.first.storeId, ownerUserId: fixture.first.user.id,
    body: { action: "reuse", route: "notification_bot", consent: true },
  })).rejects.toMatchObject({ status: 409 });
});

test("A7: a stale activation invalidates the binding and requires fresh consent", async () => {
  await updateConversationPairing(db, {
    storeId: fixture.first.storeId, ownerUserId: fixture.first.user.id,
    body: { action: "reuse", route: "notification_bot", consent: true },
  });
  expect(await readiness(fixture.first.user.id)).toMatchObject({ primary: "notification_bot" });

  // Assistant activation advances (new generation) without a new test.
  await db.update(notificationBots).set({
    generation: 2, activatedAt: new Date(fixture.first.merchantBot.activatedAt!.getTime() + 60_000),
    providerVerifiedAt: new Date(fixture.first.merchantBot.activatedAt!.getTime() + 60_000),
    lastTestAt: null, lastTestStatus: null,
  }).where(eq(notificationBots.id, fixture.first.merchantBot.id));
  const state = await readiness(fixture.first.user.id);
  expect(state).toMatchObject({
    primary: "store_bot",
    notificationBot: { status: "stale", consented: false, tested: false, reuseAvailable: false },
  });
});

test("A8: revocation respects the opt-out and a fresh consent replaces the retired binding", async () => {
  await updateConversationPairing(db, {
    storeId: fixture.first.storeId, ownerUserId: fixture.first.user.id,
    body: { action: "reuse", route: "notification_bot", consent: true },
  });
  const [first] = await db.select().from(conversationTelegramBindings)
    .where(and(eq(conversationTelegramBindings.notificationBotId, fixture.first.merchantBot.id),
      isNull(conversationTelegramBindings.revokedAt)));
  await updateConversationPairing(db, {
    storeId: fixture.first.storeId, ownerUserId: fixture.first.user.id,
    body: { action: "revoke", route: "notification_bot" },
  });
  const revoked = await readiness(fixture.first.user.id);
  expect(revoked).toMatchObject({ primary: "store_bot", notificationBot: { status: "revoked" } });

  await updateConversationPairing(db, {
    storeId: fixture.first.storeId, ownerUserId: fixture.first.user.id,
    body: { action: "reuse", route: "notification_bot", consent: true },
  });
  const rows = await db.select().from(conversationTelegramBindings)
    .where(eq(conversationTelegramBindings.notificationBotId, fixture.first.merchantBot.id));
  expect(rows).toHaveLength(2);
  expect(rows.find((row) => row.id === first!.id)?.revokedAt).toBeInstanceOf(Date);
  expect(rows.some((row) => row.revokedAt === null)).toBe(true);
  expect(await readiness(fixture.first.user.id)).toMatchObject({ primary: "notification_bot" });
});

test("A9: after the assistant becomes conversation-ready, new inbound messages prefer it without redelivery", async () => {
  await updateConversationPairing(db, {
    storeId: fixture.first.storeId, ownerUserId: fixture.first.user.id,
    body: { action: "reuse", route: "notification_bot", consent: true },
  });
  const store = fixture.first;
  const buyer = store.buyers[0];
  const message = (text: string, updateId = ++seq) =>
    handleTelegramWebhook(db, {
      connectionId: store.storeBot.id, rawBody: JSON.stringify({
        update_id: updateId,
        message: {
          message_id: updateId, chat: { id: Number(buyer.providerUserId), type: "private" },
          text, from: { id: Number(buyer.providerUserId), first_name: "Fixture" },
        },
      }),
      provider, secretHeader: secret, appOrigin: "https://nokmel.test",
      scheduleConversationDelivery: scheduled?.push.bind(scheduled),
    });
  const callback = (data: string, messageId: number, updateId = ++seq) =>
    handleTelegramWebhook(db, {
      connectionId: store.storeBot.id, rawBody: JSON.stringify({
        update_id: updateId,
        callback_query: {
          id: `callback-${updateId}`, data,
          from: { id: Number(buyer.providerUserId), first_name: "Fixture" },
          message: { message_id: messageId, chat: { id: Number(buyer.providerUserId), type: "private" } },
        },
      }),
      provider, secretHeader: secret, appOrigin: "https://nokmel.test",
      scheduleConversationDelivery: scheduled?.push.bind(scheduled),
    });

  const view = await db.select().from(channelBuyerSessions)
    .where(eq(channelBuyerSessions.buyerId, buyer.id)).then(([row]) => row);
  scheduled = [];
  expect(await callback(`cv:e:cart:${view.navigationRevision}`, view.activeMessageId!)).toBe("processed");
  const prompt = sent.findLast((item) =>
    item.keyboard?.[0]?.[0]?.callbackData === "cv:c" && item.chatId === buyer.providerUserId)!;
  expect(prompt).toBeDefined();
  expect(await message("هل يوجد توصيل لمنطقة أخرى؟")).toBe("processed");

  // The webhook scheduled the merchant delivery; the scheduler drains it.
  await Promise.all([scheduled![0](), scheduled![0]()]);
  const assistantDeliveries = sent.filter((item) =>
    item.token === "811019:fixture" && item.chatId === merchantId && item.text.includes("هل يوجد توصيل"));
  const storeBotDeliveries = sent.filter((item) =>
    item.token === "81101:fixture" && item.chatId === merchantId && item.text.includes("هل يوجد توصيل"));
  expect(assistantDeliveries).toHaveLength(1);
  expect(storeBotDeliveries).toHaveLength(0);

  // The existing Store Bot binding remains valid for its own history.
  const state = await readiness(fixture.first.user.id);
  expect(state).toMatchObject({ primary: "notification_bot", storeBot: { status: "ready" } });
});

test("A10: readiness is projected from consent bindings, never from the legacy inquiry setting", async () => {
  await db.update(stores).set({ inquiryRecipient: "notification" })
    .where(eq(stores.id, fixture.first.storeId));
  const withoutBinding = await readiness(fixture.first.user.id);
  expect(withoutBinding.primary).toBe("store_bot");

  await updateConversationPairing(db, {
    storeId: fixture.first.storeId, ownerUserId: fixture.first.user.id,
    body: { action: "reuse", route: "notification_bot", consent: true },
  });
  const withBinding = await readiness(fixture.first.user.id);
  expect(withBinding.primary).toBe("notification_bot");

  await db.update(stores).set({ inquiryRecipient: "storefront" })
    .where(eq(stores.id, fixture.first.storeId));
  expect((await readiness(fixture.first.user.id)).primary).toBe("notification_bot");
});

test("A11: merchant overview exposes reuse availability for the assistant card", async () => {
  const overview = await getMerchantAssistantOverview(db, {
    userId: fixture.first.user.id, email: fixture.first.user.email,
    isPlatformAdmin: false, sessionId: "fixture-session", csrfTokenHash: "fixture",
    sessionExpiresAt: new Date(Date.now() + 3_600_000),
  }, fixture.first.storeId);
  expect(overview.readiness.conversations).toMatchObject({
    applicable: true,
    primary: "store_bot",
    notificationBotStatus: "unpaired",
    notificationBotReuseAvailable: true,
  });
});
