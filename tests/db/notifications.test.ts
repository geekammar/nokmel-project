import { randomUUID } from "node:crypto";
import { seedVerifiedFounder } from "../fixtures/founder-mfa";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import type { Database } from "../../src/db/types";
import {
  channelConnections,
  conversationTelegramBindings,
  conversationTelegramPolicies,
  inventoryReservations,
  memberships,
  notificationBotAttempts,
  notificationBots,
  notificationDeliveryAttempts,
  notificationEvents,
  notificationIntents,
  notificationTargets,
  orders,
  schedulerLeases,
} from "../../src/db/schema";
import {
  authenticateSession,
  bootstrapFirstAdmin,
  type Principal,
} from "../../src/modules/identity";
import {
  createCategory,
  createProduct,
  publishProduct,
} from "../../src/modules/catalog";
import {
  acceptInvitation,
  createDraftStore,
  createShippingZone,
  issueInvitation,
  updateStoreSettings,
} from "../../src/modules/stores";
import { switchPricingMode } from "./shipping-settings";
import {
  addProductToCart,
  confirmCheckout,
  prepareCheckoutQuote,
  setCartPaymentMethod,
  setCartZone,
  updateCartField,
  type BuyerActor,
} from "../../src/modules/checkout";
import {
  expireManualPayments,
  recordPaymentSenderPhone,
  reviewManualPayment,
  submitManualPaymentEvidence,
  updateManualWalletSettings,
} from "../../src/modules/payments";
import {
  type NotificationDeliveryResult,
  type NotificationTransport,
} from "../../src/modules/notifications";
import {
  activeStoreBot,
  confirmNotificationBotLink,
  createNotificationTransport,
  disconnectNotificationBot,
  handleNotificationBotWebhook,
  loadNotificationBot,
  notificationBotWebhookSecret,
  rotateNotificationBot,
  startNotificationBotLink,
  TelegramProviderError,
  testNotificationBot,
  type TelegramBotIdentity,
  type TelegramKeyboard,
  type TelegramProvider,
} from "../../src/modules/channels";
import { encryptChannelSecret } from "../../src/modules/channels/secret-box";
import { createTelegramProvider } from "../../src/modules/channels/telegram-api";
import { scheduleStagingOrderPlacedAlert } from "../../src/modules/channels/staging-order-alerts";
import { formatChannelPrice } from "../../src/modules/channels/copy";
import { recipientReader } from "../../src/modules/channels/conversations/relay-storage";
import { resolveRecipient } from "../../src/modules/channels/conversations/recipients";
import {
  dispatchBuyerIntents,
  dispatchNotificationEvents,
  dispatchStoreMerchantNotifications,
  enqueueMerchantEventTx,
  getNotificationDeliveryOverview,
  recoverNotificationEvent,
  runNotificationScheduler,
} from "../../src/modules/notifications";
import { dispatchBuyerIntentById } from "../../src/modules/notifications";
import {
  createDisposableDatabase,
  openDatabase,
  truncateIdentityTables,
  type DisposableDatabase,
} from "./support";

const PASSWORD = "correct horse battery staple";
const ORIGIN = "https://nokmel.test";
const PREVIOUS_KEY = process.env.CHANNEL_SECRET_KEY;
const PREVIOUS_ORIGIN = process.env.APP_ORIGIN;
const TOKEN_A = "70001:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const TOKEN_B = "70002:BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB";
const TOKEN_C = "70003:CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC";
const BOT_A: TelegramBotIdentity = { id: "770001", username: "nokmel_merchant_a_bot" };
const BOT_B: TelegramBotIdentity = { id: "770002", username: "nokmel_merchant_b_bot" };
const BOT_C: TelegramBotIdentity = { id: "770003", username: "nokmel_merchant_c_bot" };
const DETAILS = {
  customerName: "Notification Buyer",
  customerPhone: "+201000000021",
  addressText: "12 Nile Street, Cairo",
};

let disposable: DisposableDatabase;
let db: Database;
let close: () => Promise<void>;
let updateSequence = 30_000;

beforeAll(async () => {
  process.env.CHANNEL_SECRET_KEY = Buffer.alloc(32, 9).toString("base64");
  process.env.APP_ORIGIN = ORIGIN;
  disposable = await createDisposableDatabase("notifications");
  const connection = openDatabase(disposable.url);
  db = connection.db;
  close = connection.close;
});

afterAll(async () => {
  process.env.CHANNEL_SECRET_KEY = PREVIOUS_KEY;
  if (PREVIOUS_ORIGIN === undefined) delete process.env.APP_ORIGIN;
  else process.env.APP_ORIGIN = PREVIOUS_ORIGIN;
  await close();
  await disposable.drop();
});

beforeEach(async () => {
  await truncateIdentityTables(db);
  updateSequence = 30_000;
});

type ProviderCall = {
  method: string;
  token?: string;
  chatId?: string;
  text?: string;
  keyboard?: TelegramKeyboard;
};

class FixtureProvider implements TelegramProvider {
  readonly bots = new Map<string, TelegramBotIdentity>([
    [TOKEN_A, BOT_A],
    [TOKEN_B, BOT_B],
    [TOKEN_C, BOT_C],
  ]);
  readonly calls: ProviderCall[] = [];
  readonly webhooks: { token: string; url: string; secretToken: string }[] = [];
  readonly failures: {
    method: string;
    code: ConstructorParameters<typeof TelegramProviderError>[0];
  }[] = [];
  readonly existingWebhooks = new Map<string, string>();
  private nextMessageId = 50_000;

  queueFailure(method: string, code: ConstructorParameters<typeof TelegramProviderError>[0]) {
    this.failures.push({ method, code });
  }

  private maybeFail(method: string): void {
    const index = this.failures.findIndex((failure) => failure.method === method);
    if (index >= 0) {
      const [failure] = this.failures.splice(index, 1);
      throw new TelegramProviderError(failure.code);
    }
  }

  sentTo(chatId: string): ProviderCall[] {
    return this.calls.filter((call) => call.method === "sendMessage" && call.chatId === chatId);
  }

  async getMe(input: { token: string }): Promise<TelegramBotIdentity> {
    this.calls.push({ method: "getMe", token: input.token });
    this.maybeFail("getMe");
    const bot = this.bots.get(input.token);
    if (!bot) throw new TelegramProviderError("provider_rejected");
    return bot;
  }

  async getWebhookUrl(input: { token: string }): Promise<string> {
    return this.existingWebhooks.get(input.token) ?? "";
  }

  async setWebhook(input: { token: string; url: string; secretToken: string }): Promise<void> {
    this.calls.push({ method: "setWebhook", token: input.token });
    this.maybeFail("setWebhook");
    this.webhooks.push(input);
  }

  async sendMessage(input: {
    token: string;
    chatId: string;
    text: string;
    keyboard?: TelegramKeyboard;
  }): Promise<{ messageId: number }> {
    this.calls.push({
      method: "sendMessage",
      token: input.token,
      chatId: input.chatId,
      text: input.text,
      keyboard: input.keyboard,
    });
    this.maybeFail("sendMessage");
    return { messageId: this.nextMessageId++ };
  }

  async editMessageText(): Promise<void> {
    throw new Error("Not implemented in fixture.");
  }

  async sendPhoto(): Promise<{ messageId: number }> {
    throw new Error("Not implemented in fixture.");
  }

  async editMessageMedia(): Promise<void> {
    throw new Error("Not implemented in fixture.");
  }

  async deleteMessage(): Promise<void> {
    throw new Error("Not implemented in fixture.");
  }

  async downloadFile(): Promise<Buffer> {
    throw new Error("Not implemented in fixture.");
  }

  async answerCallbackQuery(): Promise<void> {
    throw new Error("Not implemented in fixture.");
  }
}

type FixtureMerchantEvent = {
  id: string;
  storeId: string;
  eventType: string;
  payload: Record<string, unknown>;
};
type FixtureMerchantTarget = { botId: string; generation: number };

class FixtureTransport implements NotificationTransport {
  readonly merchantCalls: { event: FixtureMerchantEvent; target: FixtureMerchantTarget }[] = [];
  readonly buyerCalls: { intentId: string }[] = [];
  merchantResults: NotificationDeliveryResult[] = [];
  buyerResults: NotificationDeliveryResult[] = [];
  merchantHandler?: (input: {
    event: FixtureMerchantEvent;
    target: FixtureMerchantTarget;
  }) => Promise<NotificationDeliveryResult>;
  delayMs = 0;

  async deliverMerchant(input: {
    event: FixtureMerchantEvent;
    target: FixtureMerchantTarget;
  }): Promise<NotificationDeliveryResult> {
    this.merchantCalls.push(input);
    if (this.delayMs > 0) await new Promise((resolve) => setTimeout(resolve, this.delayMs));
    if (this.merchantHandler) return this.merchantHandler(input);
    return this.merchantResults.shift() ?? { outcome: "sent", providerMessageId: 1 };
  }

  async deliverBuyer(input: {
    intent: { id: string };
  }): Promise<NotificationDeliveryResult> {
    this.buyerCalls.push({ intentId: input.intent.id });
    return this.buyerResults.shift() ?? { outcome: "sent", providerMessageId: 1 };
  }
}

async function adminPrincipal(): Promise<Principal> {
  const user = await bootstrapFirstAdmin(db, { email: "admin@example.com", password: PASSWORD });
  return (await seedVerifiedFounder(db, user)).principal;
}

async function merchantFor(admin: Principal, storeId: string, email: string): Promise<Principal> {
  const invitation = await issueInvitation(db, admin, {
    storeId,
    email,
    role: "owner",
    ttlHours: 72,
    operationKey: randomUUID(),
  });
  if (!invitation.token) throw new Error("Expected a fresh invitation.");
  const accepted = await acceptInvitation(db, { ...invitation, password: PASSWORD });
  const principal = await authenticateSession(db, accepted.session.sessionToken);
  if (!principal) throw new Error("Expected an authenticated merchant.");
  return principal;
}

async function createStoreSetup(
  admin: Principal,
  suffix: string,
  options: { wallet?: boolean; enabledWallet?: boolean } = {},
) {
  const store = await createDraftStore(db, admin, {
    name: `Notification Store ${suffix}`,
    operationKey: randomUUID(),
  });
  const merchant = await merchantFor(admin, store.store.id, `notify-${suffix}@example.com`);
  await updateStoreSettings(db, merchant, {
    storeId: store.store.id,
    nameAr: `متجر الإشعارات ${suffix}`,
    nameEn: `Notification Store ${suffix}`,
    greetingAr: "مرحبًا",
    greetingEn: "Welcome",
    supportPhone: "+201000000001",
    defaultLocale: "en",
    currency: "EGP",
    expectedRevision: 0,
    operationKey: randomUUID(),
  });
  if (options.wallet) {
    await updateManualWalletSettings(db, merchant, {
      storeId: store.store.id,
      enabled: options.enabledWallet ?? true,
      recipientName: "Nokmel Wallet",
      recipientPhone: "01000000000",
      instructionsAr: "حوّل المبلغ ثم أرسل الإثبات.",
      instructionsEn: "Send the amount then submit proof.",
      expiryHours: 1,
      expectedRevision: 0,
      operationKey: randomUUID(),
    });
  }
  const zone = await createShippingZone(db, merchant, {
    storeId: store.store.id,
    nameAr: "القاهرة",
    nameEn: "Cairo",
    feeMinor: 2_000,
    enabled: true,
    operationKey: randomUUID(),
  });
  await switchPricingMode(db, merchant, store.store.id, "area");
  const category = await createCategory(db, merchant, {
    storeId: store.store.id,
    slug: `notify-tea-${suffix}`,
    nameAr: "شاي",
    nameEn: "Tea",
    enabled: true,
    operationKey: randomUUID(),
  });
  const created = await createProduct(db, merchant, {
    storeId: store.store.id,
    categoryId: category.id,
    slug: `notify-product-${suffix}`,
    nameAr: "شاي الإشعارات",
    nameEn: "Notification tea",
    descriptionAr: "وصف",
    descriptionEn: "Description",
    priceMinor: 10_000,
    onHand: 5,
    operationKey: randomUUID(),
  });
  const product = await publishProduct(db, merchant, {
    storeId: store.store.id,
    productId: created.id,
    expectedRevision: created.revision,
    operationKey: randomUUID(),
  });
  await db.execute(
    sql`update stores set status = 'active' where id = ${store.store.id}`,
  );
  return { admin, merchant, storeId: store.store.id, zone, category, product };
}

type StoreSetup = Awaited<ReturnType<typeof createStoreSetup>>;

function nextUpdateId(): number {
  updateSequence += 1;
  return updateSequence;
}

function startPayload(deepLink: string): string {
  const token = new URL(deepLink).searchParams.get("start");
  if (!token) throw new Error("Deep link has no start token.");
  return token;
}

function privateStartUpdate(input: {
  updateId: number;
  userId: string;
  username: string;
  text: string;
}): string {
  return JSON.stringify({
    update_id: input.updateId,
    message: {
      message_id: input.updateId,
      date: 1_700_000_000,
      chat: { id: Number(input.userId), type: "private" },
      from: {
        id: Number(input.userId),
        is_bot: false,
        username: input.username,
        first_name: "Merchant",
      },
      text: input.text,
    },
  });
}

async function webhookProof(input: {
  botId: string;
  secret: string;
  deepLink: string;
  userId?: string;
  username?: string;
  now?: Date;
}) {
  return handleNotificationBotWebhook(db, {
    botId: input.botId,
    secretHeader: input.secret,
    rawBody: privateStartUpdate({
      updateId: nextUpdateId(),
      userId: input.userId ?? "880001",
      username: input.username ?? "merchant_owner",
      text: `/start ${startPayload(input.deepLink)}`,
    }),
    now: input.now,
  });
}

async function linkNotificationBot(
  merchant: Principal,
  storeId: string,
  token: string,
  provider: FixtureProvider,
  options: { rotate?: boolean; now?: Date; userId?: string } = {},
) {
  const started = options.rotate
    ? await rotateNotificationBot(db, merchant, {
        storeId,
        botToken: token,
        operationKey: randomUUID(),
        appOrigin: ORIGIN,
        provider,
        now: options.now,
      })
    : await startNotificationBotLink(db, merchant, {
        storeId,
        botToken: token,
        operationKey: randomUUID(),
        appOrigin: ORIGIN,
        provider,
        now: options.now,
      });
  if (!started.deepLink) throw new Error("Expected a deep link.");
  const bot = await loadNotificationBot(db, storeId);
  if (!bot) throw new Error("Expected a notification bot.");
  await webhookProof({
    botId: bot.id,
    secret: notificationBotWebhookSecret(bot),
    deepLink: started.deepLink,
    userId: options.userId,
    now: options.now,
  });
  const confirmed = await confirmNotificationBotLink(db, merchant, {
    storeId,
    botId: bot.id,
    attemptId: started.attemptId,
    operationKey: randomUUID(),
    now: options.now,
  });
  // Operational delivery requires a successful test for the current
  // generation. The helper links a delivery-ready bot end to end.
  const tested = await testNotificationBot(db, merchant, {
    storeId,
    operationKey: randomUUID(),
    provider,
    now: options.now,
  });
  expect(tested.status).toBe("sent");
  return { started, confirmed, bot };
}

async function placeOrder(
  setup: StoreSetup,
  input: { paymentMethod?: "cod" | "manual_wallet"; now?: Date; buyerId?: string } = {},
) {
  const actor: BuyerActor = {
    buyerId: input.buyerId ?? randomUUID(),
    storeId: setup.storeId,
  };
  await addProductToCart(db, actor, { productId: setup.product.id, now: input.now });
  await updateCartField(db, actor, {
    field: "customerName",
    value: DETAILS.customerName,
    now: input.now,
  });
  await updateCartField(db, actor, {
    field: "customerPhone",
    value: DETAILS.customerPhone,
    now: input.now,
  });
  await updateCartField(db, actor, {
    field: "addressText",
    value: DETAILS.addressText,
    now: input.now,
  });
  await setCartZone(db, actor, { zoneId: setup.zone.id, now: input.now });
  if (input.paymentMethod === "manual_wallet") {
    await setCartPaymentMethod(db, actor, {
      paymentMethod: "manual_wallet",
      now: input.now,
    });
  }
  const quote = await prepareCheckoutQuote(db, actor, { now: input.now });
  const confirmed = await confirmCheckout(db, actor, {
    checkoutKey: quote.checkoutKey,
    expectedVersion: quote.version,
    now: input.now,
  });
  return { actor, quote, order: confirmed.order };
}

async function submitReference(
  actor: BuyerActor,
  orderId: string,
  input: { now?: Date; reference?: string; senderPhone?: string } = {},
) {
  await recordPaymentSenderPhone(db, actor, {
    orderId,
    senderPhone: input.senderPhone ?? "01100000009",
    now: input.now,
  });
  return submitManualPaymentEvidence(db, actor, {
    orderId,
    submissionKey: `ref:${randomUUID()}`,
    evidence: { kind: "reference", reference: input.reference ?? "VF-123456" },
    now: input.now,
  });
}

async function eventFor(storeId: string, dedupeKey: string) {
  const [event] = await db
    .select()
    .from(notificationEvents)
    .where(
      and(
        eq(notificationEvents.storeId, storeId),
        eq(notificationEvents.dedupeKey, dedupeKey),
      ),
    )
    .limit(1);
  return event ?? null;
}

async function countEvents(storeId: string): Promise<number> {
  const rows = await db
    .select({ id: notificationEvents.id })
    .from(notificationEvents)
    .where(eq(notificationEvents.storeId, storeId));
  return rows.length;
}

async function enqueueTestEvent(
  storeId: string,
  input: { dedupeKey?: string; eventType?: string; payload?: Record<string, unknown>; now?: Date } = {},
) {
  return enqueueMerchantEventTx(db, {
    storeId,
    eventType: input.eventType ?? "order.placed",
    dedupeKey: input.dedupeKey ?? `test.event:${randomUUID()}`,
    aggregateType: "order",
    aggregateId: randomUUID(),
    payload: input.payload ?? {
      orderNumber: "NK-001001",
      totalMinor: 12_000,
      currency: "EGP",
    },
    now: input.now ?? new Date(),
  });
}

test("notification bot linking encrypts the token, proves a private chat and sends an explicit test", async () => {
  const admin = await adminPrincipal();
  const setup = await createStoreSetup(admin, "bot");
  const provider = new FixtureProvider();

  const started = await startNotificationBotLink(db, setup.merchant, {
    storeId: setup.storeId,
    botToken: TOKEN_A,
    operationKey: randomUUID(),
    appOrigin: ORIGIN,
    provider,
  });
  expect(started.deepLink).toContain("https://t.me/nokmel_merchant_a_bot?start=");
  const botRow = await loadNotificationBot(db, setup.storeId);
  expect(botRow?.botTokenCiphertext).not.toContain(TOKEN_A);
  expect(botRow?.botTokenCiphertext.startsWith("v1.")).toBe(true);

  const stored = await webhookProof({
    botId: botRow!.id,
    secret: notificationBotWebhookSecret(botRow!),
    deepLink: started.deepLink!,
  });
  expect(stored).toBe("processed");
  expect(provider.webhooks[0]?.url).toContain(`/api/channels/notification/telegram/${botRow!.id}/webhook`);

  const confirmed = await confirmNotificationBotLink(db, setup.merchant, {
    storeId: setup.storeId,
    botId: botRow!.id,
    attemptId: started.attemptId,
    operationKey: randomUUID(),
  });
  expect(confirmed.status.bot?.status).toBe("active");
  expect(confirmed.status.bot?.linkedTelegramUsername).toBe("merchant_owner");
  expect(confirmed.status.bot?.generation).toBe(1);

  const target = await db
    .select()
    .from(notificationTargets)
    .where(eq(notificationTargets.storeId, setup.storeId));
  expect(target).toHaveLength(1);
  expect(target[0]?.active).toBe(true);
  expect(target[0]?.generation).toBe(1);

  const testKey = randomUUID();
  const tested = await testNotificationBot(db, setup.merchant, {
    storeId: setup.storeId,
    operationKey: testKey,
    provider,
  });
  expect(tested.status).toBe("sent");
  expect(provider.sentTo("880001")).toHaveLength(1);
  expect(provider.sentTo("880001")[0]?.text).toContain("Nokmel test message");

  const replay = await testNotificationBot(db, setup.merchant, {
    storeId: setup.storeId,
    operationKey: testKey,
    provider,
  });
  expect(replay.status).toBe("sent");
  expect(replay.replayed).toBe(true);
  expect(provider.sentTo("880001")).toHaveLength(1);

  const duplicateStart = await webhookProof({
    botId: botRow!.id,
    secret: notificationBotWebhookSecret(botRow!),
    deepLink: started.deepLink!,
  });
  expect(duplicateStart).toBe("ignored");
});

test("notification bot setup rejects a reused bot, an existing webhook and an invalid proof", async () => {
  const admin = await adminPrincipal();
  const first = await createStoreSetup(admin, "one");
  const second = await createStoreSetup(admin, "two");
  const provider = new FixtureProvider();

  await linkNotificationBot(first.merchant, first.storeId, TOKEN_A, provider);

  await expect(
    startNotificationBotLink(db, second.merchant, {
      storeId: second.storeId,
      botToken: TOKEN_A,
      operationKey: randomUUID(),
      appOrigin: ORIGIN,
      provider,
    }),
  ).rejects.toMatchObject({ code: "notification_bot_taken" });

  provider.existingWebhooks.set(TOKEN_B, "https://other.example/webhook");
  await expect(
    startNotificationBotLink(db, second.merchant, {
      storeId: second.storeId,
      botToken: TOKEN_B,
      operationKey: randomUUID(),
      appOrigin: ORIGIN,
      provider,
    }),
  ).rejects.toMatchObject({ code: "notification_webhook_conflict" });

  const third = await createStoreSetup(admin, "three");
  const started = await startNotificationBotLink(db, third.merchant, {
    storeId: third.storeId,
    botToken: TOKEN_C,
    operationKey: randomUUID(),
    appOrigin: ORIGIN,
    provider: new FixtureProvider(),
  });
  const bot = await loadNotificationBot(db, third.storeId);
  expect(bot).not.toBeNull();
  await expect(
    handleNotificationBotWebhook(db, {
      botId: bot!.id,
      secretHeader: "x".repeat(43),
      rawBody: privateStartUpdate({
        updateId: nextUpdateId(),
        userId: "880009",
        username: "wrong",
        text: "/start whatever",
      }),
    }),
  ).rejects.toMatchObject({ code: "webhook_unauthorized" });
  expect(started.deepLink).not.toBeNull();
});

test("notification bot proof is single-use, expiring and detects an ambiguous account", async () => {
  const admin = await adminPrincipal();
  const setup = await createStoreSetup(admin, "proof");
  const provider = new FixtureProvider();
  const started = await startNotificationBotLink(db, setup.merchant, {
    storeId: setup.storeId,
    botToken: TOKEN_A,
    operationKey: randomUUID(),
    appOrigin: ORIGIN,
    provider,
  });
  const bot = await loadNotificationBot(db, setup.storeId);
  const secret = notificationBotWebhookSecret(bot!);

  const first = await webhookProof({
    botId: bot!.id,
    secret,
    deepLink: started.deepLink!,
    userId: "880001",
  });
  expect(first).toBe("processed");
  const secondAccount = await webhookProof({
    botId: bot!.id,
    secret,
    deepLink: started.deepLink!,
    userId: "880002",
  });
  expect(secondAccount).toBe("ignored");
  const [attempt] = await db
    .select()
    .from(notificationBotAttempts)
    .where(eq(notificationBotAttempts.botId, bot!.id));
  expect(attempt.state).toBe("ambiguous");
  await expect(
    confirmNotificationBotLink(db, setup.merchant, {
      storeId: setup.storeId,
      botId: bot!.id,
      attemptId: started.attemptId,
      operationKey: randomUUID(),
    }),
  ).rejects.toMatchObject({ code: "notification_bot_link_ambiguous" });

  const expiredStart = await startNotificationBotLink(db, setup.merchant, {
    storeId: setup.storeId,
    botToken: TOKEN_A,
    operationKey: randomUUID(),
    appOrigin: ORIGIN,
    provider,
    now: new Date(Date.now() + 60_000),
  });
  await expect(
    confirmNotificationBotLink(db, setup.merchant, {
      storeId: setup.storeId,
      botId: bot!.id,
      attemptId: expiredStart.attemptId,
      operationKey: randomUUID(),
      now: new Date(Date.now() + 30 * 60_000),
    }),
  ).rejects.toMatchObject({ code: "notification_bot_link_expired" });
});

test("order placement writes the domain event in the same transaction and a failed alert cannot unwind the order", async () => {
  const admin = await adminPrincipal();
  const setup = await createStoreSetup(admin, "outbox");
  const provider = new FixtureProvider();
  await linkNotificationBot(setup.merchant, setup.storeId, TOKEN_A, provider);

  const placed = await placeOrder(setup);
  const event = await eventFor(setup.storeId, `order.placed:${placed.order.id}`);
  expect(event?.eventType).toBe("order.placed");
  expect(event?.eventVersion).toBe(1);
  expect(event?.status).toBe("pending");
  expect(event?.payload).toEqual({
    orderNumber: placed.order.orderNumber,
    totalMinor: placed.order.totalMinor,
    currency: "EGP",
    fulfillmentMethod: "delivery",
  });

  const transport = new FixtureTransport();
  transport.merchantHandler = async () => {
    throw new Error("simulated transport crash");
  };
  const summary = await dispatchNotificationEvents(db, {
    transport,
    now: new Date(event!.createdAt.getTime() + 1_000),
  });
  expect(summary.eventsUnknown).toBe(1);
  const after = await eventFor(setup.storeId, `order.placed:${placed.order.id}`);
  expect(after?.status).toBe("unknown");
  const [order] = await db.select().from(orders).where(eq(orders.id, placed.order.id));
  expect(order?.fulfillmentStatus).toBe("pending");
  expect(order?.paymentStatus).toBe("cod_pending");
  expect(transport.merchantCalls).toHaveLength(1);
  expect(transport.merchantCalls[0]?.event.eventType).toBe("order.placed");
});

test("dispatcher uses a DB lease so concurrent workers send one alert and a crashed lease becomes unknown", async () => {
  const admin = await adminPrincipal();
  const setup = await createStoreSetup(admin, "lease");
  const provider = new FixtureProvider();
  await linkNotificationBot(setup.merchant, setup.storeId, TOKEN_A, provider);

  const event = await enqueueTestEvent(setup.storeId, { dedupeKey: "concurrent:1" });
  const transport = new FixtureTransport();
  transport.delayMs = 80;
  const now = new Date(event!.createdAt.getTime() + 1_000);
  const [first, second] = await Promise.all([
    dispatchNotificationEvents(db, { transport, now }),
    dispatchNotificationEvents(db, { transport, now }),
  ]);
  expect(first.eventsSent + second.eventsSent).toBe(1);
  expect(transport.merchantCalls).toHaveLength(1);
  const sent = await eventFor(setup.storeId, "concurrent:1");
  expect(sent?.status).toBe("sent");

  const crashed = await enqueueTestEvent(setup.storeId, { dedupeKey: "crash:1" });
  await db
    .update(notificationEvents)
    .set({
      status: "processing",
      attempts: 1,
      leaseUntil: new Date(now.getTime() - 1_000),
      leaseToken: 1,
      leaseOwner: "crashed-worker",
    })
    .where(eq(notificationEvents.id, crashed!.id));
  const recoveryTransport = new FixtureTransport();
  const reclaimed = await dispatchNotificationEvents(db, {
    transport: recoveryTransport,
    now: new Date(now.getTime() + 5_000),
  });
  expect(reclaimed.eventsUnknown).toBe(1);
  expect(recoveryTransport.merchantCalls).toHaveLength(0);
  const recovered = await eventFor(setup.storeId, "crash:1");
  expect(recovered?.status).toBe("unknown");
  const attempts = await db
    .select()
    .from(notificationDeliveryAttempts)
    .where(eq(notificationDeliveryAttempts.eventId, crashed!.id));
  expect(attempts).toHaveLength(1);
  expect(attempts[0]).toMatchObject({ attempt: 1, outcome: "unknown" });
});

test("unknown sends are not replayed automatically, 429 honors retry_after and manual recovery is explicit", async () => {
  const admin = await adminPrincipal();
  const setup = await createStoreSetup(admin, "recovery");
  const provider = new FixtureProvider();
  await linkNotificationBot(setup.merchant, setup.storeId, TOKEN_A, provider);

  const ambiguous = await enqueueTestEvent(setup.storeId, { dedupeKey: "unknown:1" });
  const unknownTransport = new FixtureTransport();
  unknownTransport.merchantResults = [{ outcome: "unknown", errorCode: "ambiguous" }];
  const first = await dispatchNotificationEvents(db, {
    transport: unknownTransport,
    now: new Date(ambiguous!.createdAt.getTime() + 1_000),
  });
  expect(first.eventsUnknown).toBe(1);
  expect((await eventFor(setup.storeId, "unknown:1"))?.status).toBe("unknown");

  const noReplay = await dispatchNotificationEvents(db, {
    transport: unknownTransport,
    now: new Date(ambiguous!.createdAt.getTime() + 60_000),
  });
  expect(noReplay.eventsExamined).toBe(0);
  expect(unknownTransport.merchantCalls).toHaveLength(1);

  const recovered = await recoverNotificationEvent(db, setup.merchant, {
    storeId: setup.storeId,
    eventId: ambiguous!.id,
    operationKey: randomUUID(),
  });
  expect(recovered.event.status).toBe("pending");
  expect(recovered.replayed).toBe(false);
  const retryTransport = new FixtureTransport();
  const sent = await dispatchNotificationEvents(db, {
    transport: retryTransport,
    now: new Date(ambiguous!.createdAt.getTime() + 90_000),
  });
  expect(sent.eventsSent).toBe(1);
  expect(retryTransport.merchantCalls).toHaveLength(1);

  const limited = await enqueueTestEvent(setup.storeId, { dedupeKey: "limited:1" });
  const limitedTransport = new FixtureTransport();
  const retryAt = new Date(limited!.createdAt.getTime() + 180_000);
  limitedTransport.merchantResults = [
    { outcome: "retry", errorCode: "rate_limited", retryAfterAt: retryAt },
    { outcome: "sent", providerMessageId: 9 },
  ];
  const firstTry = await dispatchNotificationEvents(db, {
    transport: limitedTransport,
    now: new Date(limited!.createdAt.getTime() + 1_000),
  });
  expect(firstTry.eventsRetried).toBe(1);
  const limitedRow = await eventFor(setup.storeId, "limited:1");
  expect(limitedRow?.status).toBe("failed");
  expect(limitedRow?.nextAttemptAt?.getTime()).toBe(retryAt.getTime());
  const tooEarly = await dispatchNotificationEvents(db, {
    transport: limitedTransport,
    now: new Date(retryAt.getTime() - 1_000),
  });
  expect(tooEarly.eventsExamined).toBe(0);
  const afterRetry = await dispatchNotificationEvents(db, {
    transport: limitedTransport,
    now: new Date(retryAt.getTime() + 1_000),
  });
  expect(afterRetry.eventsSent).toBe(1);
  expect((await eventFor(setup.storeId, "limited:1"))?.status).toBe("sent");

  await expect(
    recoverNotificationEvent(db, setup.merchant, {
      storeId: setup.storeId,
      eventId: ambiguous!.id,
      operationKey: randomUUID(),
    }),
  ).rejects.toMatchObject({ code: "notification_already_sent" });
});

test("rotating the merchant bot fences old-generation events and uses the new generation", async () => {
  const admin = await adminPrincipal();
  const setup = await createStoreSetup(admin, "rotate");
  const provider = new FixtureProvider();
  const first = await linkNotificationBot(setup.merchant, setup.storeId, TOKEN_A, provider);
  const oldEvent = await enqueueTestEvent(setup.storeId, { dedupeKey: "rotation:old" });

  const started = await rotateNotificationBot(db, setup.merchant, {
    storeId: setup.storeId,
    botToken: TOKEN_B,
    operationKey: randomUUID(),
    appOrigin: ORIGIN,
    provider,
  });
  const targetDuringRotation = await db
    .select()
    .from(notificationTargets)
    .where(eq(notificationTargets.storeId, setup.storeId));
  expect(targetDuringRotation[0]?.active).toBe(false);
  expect(await enqueueTestEvent(setup.storeId, { dedupeKey: "rotation:during" })).toBeNull();

  const rotatingBot = await loadNotificationBot(db, setup.storeId);
  await webhookProof({
    botId: rotatingBot!.id,
    secret: notificationBotWebhookSecret(rotatingBot!),
    deepLink: started.deepLink!,
    userId: "880001",
  });
  const confirmed = await confirmNotificationBotLink(db, setup.merchant, {
    storeId: setup.storeId,
    botId: rotatingBot!.id,
    attemptId: started.attemptId,
    operationKey: randomUUID(),
  });
  expect(confirmed.status.bot?.generation).toBe(2);
  expect(confirmed.status.bot?.botUsername).toBe(BOT_B.username);

  const transport = new FixtureTransport();
  const stale = await dispatchNotificationEvents(db, {
    transport,
    now: new Date(oldEvent!.createdAt.getTime() + 5_000),
  });
  expect(stale.eventsSuperseded).toBe(1);
  expect(transport.merchantCalls).toHaveLength(0);
  expect((await eventFor(setup.storeId, "rotation:old"))?.status).toBe("superseded");
  expect((await eventFor(setup.storeId, "rotation:old"))?.lastErrorCode).toBe(
    "target_generation_inactive",
  );

  const newEvent = await enqueueTestEvent(setup.storeId, { dedupeKey: "rotation:new" });
  expect(newEvent?.targetGeneration).toBe(2);
  const sent = await dispatchNotificationEvents(db, {
    transport,
    now: new Date(newEvent!.createdAt.getTime() + 1_000),
  });
  expect(sent.eventsSent).toBe(1);
  expect(transport.merchantCalls[0]?.event.eventType).toBe("order.placed");
  expect(transport.merchantCalls[0]?.target.generation).toBe(2);

  const recovered = await recoverNotificationEvent(db, setup.merchant, {
    storeId: setup.storeId,
    eventId: oldEvent!.id,
    operationKey: randomUUID(),
  });
  expect(recovered.event.targetGeneration).toBe(2);
  expect(first.bot.botUsername).toBe(BOT_A.username);
});

test("merchant alerts stay store-scoped and the selected transport renders an authenticated deep link", async () => {
  const admin = await adminPrincipal();
  const first = await createStoreSetup(admin, "scope-a");
  const second = await createStoreSetup(admin, "scope-b");
  const provider = new FixtureProvider();
  await linkNotificationBot(first.merchant, first.storeId, TOKEN_A, provider, {
    userId: "880001",
  });
  await linkNotificationBot(second.merchant, second.storeId, TOKEN_B, provider, {
    userId: "880002",
  });

  const firstOrder = await placeOrder(first);
  await placeOrder(second);
  const transport = createNotificationTransport(db, { provider, appOrigin: ORIGIN });
  const now = new Date(Date.now() + 1_000);
  const beforeDispatch = provider.calls.length;
  await dispatchNotificationEvents(db, { transport, now });
  const alerts = provider.calls.slice(beforeDispatch).filter(
    (call) => call.method === "sendMessage",
  );
  const firstAlerts = alerts.filter((call) => call.chatId === "880001");
  const secondAlerts = alerts.filter((call) => call.chatId === "880002");
  expect(firstAlerts).toHaveLength(1);
  expect(secondAlerts).toHaveLength(1);
  const firstCall = firstAlerts[0]!;
  expect(firstCall.token).toBe(TOKEN_A);
  expect(firstCall.text).toContain(firstOrder.order.orderNumber);
  expect(firstCall.keyboard?.[0]?.[0]?.url).toBe(
    `${ORIGIN}/en/app/stores/${first.storeId}/orders/${firstOrder.order.id}`,
  );
  expect(secondAlerts[0]?.token).toBe(TOKEN_B);

  const firstEvent = await eventFor(first.storeId, `order.placed:${firstOrder.order.id}`);
  await expect(
    recoverNotificationEvent(db, second.merchant, {
      storeId: first.storeId,
      eventId: firstEvent!.id,
      operationKey: randomUUID(),
    }),
  ).rejects.toMatchObject({ code: "forbidden" });
  await expect(
    recoverNotificationEvent(db, second.merchant, {
      storeId: second.storeId,
      eventId: firstEvent!.id,
      operationKey: randomUUID(),
    }),
  ).rejects.toMatchObject({ code: "not_found" });
});

test("scoped merchant dispatch retries the selected alert without claiming other stores", async () => {
  const admin = await adminPrincipal();
  const pilot = await createStoreSetup(admin, "scoped-pilot");
  const other = await createStoreSetup(admin, "scoped-other");
  const provider = new FixtureProvider();
  await linkNotificationBot(pilot.merchant, pilot.storeId, TOKEN_A, provider, { userId: "880101" });
  await linkNotificationBot(other.merchant, other.storeId, TOKEN_B, provider, { userId: "880102" });
  const now = new Date();
  const otherEvent = (await enqueueTestEvent(other.storeId, {
    dedupeKey: "scoped-other",
    now: new Date(now.getTime() - 1_000),
  }))!;
  const pilotEvent = (await enqueueTestEvent(pilot.storeId, { dedupeKey: "scoped-pilot", now }))!;
  const transport = new FixtureTransport();
  const retryAt = new Date(now.getTime() + 180_000);
  transport.merchantResults = [
    { outcome: "retry", errorCode: "rate_limited", retryAfterAt: retryAt },
    { outcome: "sent", providerMessageId: 9 },
  ];
  const base = { storeId: pilot.storeId, transport, limit: 1 };

  await expect(dispatchStoreMerchantNotifications(db, { ...base, storeId: "", now }))
    .rejects.toMatchObject({ code: "invalid_input" });
  await expect(dispatchStoreMerchantNotifications(db, { ...base, eventId: otherEvent.id, now }))
    .resolves.toMatchObject({ eventsExamined: 0 });
  await expect(dispatchStoreMerchantNotifications(db, { ...base, now }))
    .resolves.toMatchObject({ eventsExamined: 1, eventsRetried: 1 });
  expect(await eventFor(pilot.storeId, pilotEvent.dedupeKey)).toMatchObject({
    status: "failed", attempts: 1, nextAttemptAt: retryAt,
  });

  await expect(dispatchStoreMerchantNotifications(db, { ...base, now: new Date(retryAt.getTime() - 1) }))
    .resolves.toMatchObject({ eventsExamined: 0 });
  await expect(dispatchStoreMerchantNotifications(db, { ...base, eventId: pilotEvent.id, now: retryAt }))
    .resolves.toMatchObject({ eventsExamined: 1, eventsSent: 1 });
  await expect(dispatchStoreMerchantNotifications(db, { ...base, now: retryAt }))
    .resolves.toMatchObject({ eventsExamined: 0 });
  expect(await eventFor(pilot.storeId, pilotEvent.dedupeKey)).toMatchObject({ status: "sent", attempts: 2 });
  expect(await eventFor(other.storeId, otherEvent.dedupeKey)).toEqual(otherEvent);
  expect(transport.merchantCalls.map(call => call.event.storeId)).toEqual([pilot.storeId, pilot.storeId]);
  expect(transport.buyerCalls).toHaveLength(0);

  expect(await db.select({
    storeId: notificationDeliveryAttempts.storeId,
    eventId: notificationDeliveryAttempts.eventId,
    attempt: notificationDeliveryAttempts.attempt,
    outcome: notificationDeliveryAttempts.outcome,
  }).from(notificationDeliveryAttempts).orderBy(notificationDeliveryAttempts.attempt)).toEqual([
    { storeId: pilot.storeId, eventId: pilotEvent.id, attempt: 1, outcome: "retry" },
    { storeId: pilot.storeId, eventId: pilotEvent.id, attempt: 2, outcome: "sent" },
  ]);
});

test("post-commit staging COD sends only the exact pilot order alert through the fake provider", async () => {
  const admin = await adminPrincipal();
  const pilot = await createStoreSetup(admin, "pilot-order");
  const provider = new FixtureProvider();
  const merchantId = "880202";
  const buyerId = "880201";
  const storefrontBotId = "770011";
  await linkNotificationBot(pilot.merchant, pilot.storeId, TOKEN_A, provider, { userId: merchantId });
  const older = (await enqueueTestEvent(pilot.storeId, { dedupeKey: "pilot-older" }))!;
  const { order } = await placeOrder(pilot);
  const key = `order.placed:${order.id}`;
  const queued: (() => Promise<void>)[] = [];
  const input = {
    schedule: (task: () => Promise<void>) => void queued.push(task),
    connection: { storeId: pilot.storeId, providerBotId: storefrontBotId },
    order, chatId: buyerId, provider, appOrigin: ORIGIN,
  };
  const settings: Record<string, string | undefined> = {
    NODE_ENV: "production",
    RENDER_SERVICE_ID: "fixture-render-service",
    NOKMEL_DEPLOYMENT_ENV: "staging",
    NOKMEL_STAGING_ACCESS_ENABLED: "true",
    NOKMEL_STAGING_TELEGRAM_PILOT: "true",
    NOKMEL_STAGING_TELEGRAM_PILOT_SERVICE_ID: "fixture-render-service",
    NOKMEL_STAGING_TELEGRAM_PILOT_STORE_ID: pilot.storeId,
    NOKMEL_STAGING_TELEGRAM_PILOT_STOREFRONT_BOT_ID: storefrontBotId,
    NOKMEL_STAGING_TELEGRAM_PILOT_MERCHANT_BOT_ID: BOT_A.id,
    NOKMEL_STAGING_TELEGRAM_PILOT_BUYER_ID: buyerId,
    NOKMEL_STAGING_TELEGRAM_PILOT_MERCHANT_ID: merchantId,
    NOKMEL_STAGING_TELEGRAM_PILOT_EDGE_KEY: "x".repeat(43),
    NOKMEL_STAGING_SYNTHETIC_CONVERSATIONS: undefined,
    NOKMEL_STAGING_SYNTHETIC_CONVERSATION_STORE_ID: undefined,
    TELEGRAM_LINKING_APPROVED: "true",
    TELEGRAM_NOTIFICATION_BOT_APPROVED: "true",
    TELEGRAM_MANAGED_BOTS_ENABLED: "false",
    TELEGRAM_DIRECT_CREATION_ENABLED: "false",
    TELEGRAM_RICH_STOREFRONT_ENABLED: "false",
    TELEGRAM_QUANTITY_WIDGET_ENABLED: "false",
    TELEGRAM_STOREFRONT_MANAGER_TOKEN: undefined,
    TELEGRAM_MERCHANT_MANAGER_TOKEN: undefined,
    TELEGRAM_WEBHOOK_ORIGIN: "https://fixture-edge.example.test",
    NOTIFICATION_SCHEDULER_APPROVED: "false",
    CONVERSATIONS_ENABLED: "true",
    CONVERSATIONS_PILOT_STORE_IDS: pilot.storeId,
  };
  const sentBefore = provider.sentTo(merchantId).length;
  for (const [name, value] of Object.entries(settings)) vi.stubEnv(name, value);
  try {
    scheduleStagingOrderPlacedAlert(db, { ...input, chatId: merchantId });
    scheduleStagingOrderPlacedAlert(db, { ...input, order: { ...order, paymentMethod: "manual_wallet" } });
    scheduleStagingOrderPlacedAlert(db, {
      ...input, connection: { ...input.connection, providerBotId: "770012" },
    });
    expect(queued).toHaveLength(0);
    scheduleStagingOrderPlacedAlert(db, input);
    expect(queued).toHaveLength(1);
    expect(provider.sentTo(merchantId)).toHaveLength(sentBefore);
    expect((await eventFor(pilot.storeId, key))?.status).toBe("pending");

    await queued[0]!();
    await queued[0]!(); // A repeated background tick must not send the alert again.
    expect(provider.sentTo(merchantId)).toHaveLength(sentBefore + 1);
    expect(provider.sentTo(merchantId).at(-1)?.text).toContain(order.orderNumber);
    expect(await eventFor(pilot.storeId, key)).toMatchObject({ status: "sent", attempts: 1 });
    expect(await eventFor(pilot.storeId, older.dedupeKey)).toEqual(older);
  } finally {
    vi.unstubAllEnvs();
  }
});

test("merchant delivery fails closed without a current-generation test and resumes only after explicit recovery", async () => {
  const admin = await adminPrincipal();
  const setup = await createStoreSetup(admin, "untested");
  const provider = new FixtureProvider();
  const started = await startNotificationBotLink(db, setup.merchant, {
    storeId: setup.storeId,
    botToken: TOKEN_A,
    operationKey: randomUUID(),
    appOrigin: ORIGIN,
    provider,
  });
  const bot = await loadNotificationBot(db, setup.storeId);
  await webhookProof({
    botId: bot!.id,
    secret: notificationBotWebhookSecret(bot!),
    deepLink: started.deepLink!,
  });
  await confirmNotificationBotLink(db, setup.merchant, {
    storeId: setup.storeId,
    botId: bot!.id,
    attemptId: started.attemptId,
    operationKey: randomUUID(),
  });

  const event = await enqueueTestEvent(setup.storeId, { dedupeKey: "untested:1" });
  const transport = createNotificationTransport(db, { provider, appOrigin: ORIGIN });
  const now = new Date(event!.createdAt.getTime() + 1_000);
  const result = await dispatchNotificationEvents(db, { transport, now });
  expect(result.eventsTerminal).toBe(1);
  expect(provider.sentTo("880001")).toHaveLength(0);
  const refused = await eventFor(setup.storeId, "untested:1");
  expect(refused?.status).toBe("failed");
  expect(refused?.lastErrorCode).toBe("notification_recipient_unverified");
  expect(refused?.terminalAt).not.toBeNull();

  // A terminal refusal is never replayed automatically.
  const again = await dispatchNotificationEvents(db, {
    transport,
    now: new Date(now.getTime() + 60_000),
  });
  expect(again.eventsExamined).toBe(0);
  expect(provider.sentTo("880001")).toHaveLength(0);

  // An explicit owner-reviewed recovery after a successful test delivers once.
  const tested = await testNotificationBot(db, setup.merchant, {
    storeId: setup.storeId,
    operationKey: randomUUID(),
    provider,
  });
  expect(tested.status).toBe("sent");
  const recovered = await recoverNotificationEvent(db, setup.merchant, {
    storeId: setup.storeId,
    eventId: event!.id,
    operationKey: randomUUID(),
  });
  expect(recovered.event.status).toBe("pending");
  const sent = await dispatchNotificationEvents(db, {
    transport,
    now: new Date(now.getTime() + 90_000),
  });
  expect(sent.eventsSent).toBe(1);
  const sentAlerts = provider
    .sentTo("880001")
    .filter((call) => call.text?.includes("NK-001001"));
  expect(sentAlerts).toHaveLength(1);
  expect(sentAlerts[0]?.token).toBe(TOKEN_A);
  expect((await eventFor(setup.storeId, "untested:1"))?.status).toBe("sent");
});

test("a revoked owner or revoked bot closes delivery even while the target row stays active", async () => {
  const admin = await adminPrincipal();
  const setup = await createStoreSetup(admin, "revoked");
  const provider = new FixtureProvider();
  await linkNotificationBot(setup.merchant, setup.storeId, TOKEN_A, provider);

  const ownerEvent = await enqueueTestEvent(setup.storeId, { dedupeKey: "revoked:owner" });
  await db
    .update(memberships)
    .set({ status: "revoked" })
    .where(
      and(
        eq(memberships.storeId, setup.storeId),
        eq(memberships.userId, setup.merchant.userId),
      ),
    );
  const transport = createNotificationTransport(db, { provider, appOrigin: ORIGIN });
  const now = new Date(ownerEvent!.createdAt.getTime() + 1_000);
  const beforeOwner = provider.calls.length;
  const ownerResult = await dispatchNotificationEvents(db, { transport, now });
  expect(ownerResult.eventsTerminal).toBe(1);
  expect((await eventFor(setup.storeId, "revoked:owner"))?.lastErrorCode).toBe(
    "notification_recipient_unverified",
  );
  expect(provider.calls.length - beforeOwner).toBe(0);

  await db
    .update(memberships)
    .set({ status: "active" })
    .where(
      and(
        eq(memberships.storeId, setup.storeId),
        eq(memberships.userId, setup.merchant.userId),
      ),
    );
  const botEvent = await enqueueTestEvent(setup.storeId, { dedupeKey: "revoked:bot" });
  await db
    .update(notificationBots)
    .set({ status: "revoked" })
    .where(eq(notificationBots.storeId, setup.storeId));
  const beforeBot = provider.calls.length;
  const botResult = await dispatchNotificationEvents(db, {
    transport,
    now: new Date(botEvent!.createdAt.getTime() + 1_000),
  });
  expect(botResult.eventsTerminal).toBe(1);
  expect((await eventFor(setup.storeId, "revoked:bot"))?.lastErrorCode).toBe(
    "notification_recipient_unverified",
  );
  expect(provider.calls.length - beforeBot).toBe(0);
});

test("a cross-store target pairing is refused by the recipient gate and never delivers another store's alert", async () => {
  const admin = await adminPrincipal();
  const first = await createStoreSetup(admin, "xstore-a");
  const second = await createStoreSetup(admin, "xstore-b");
  const provider = new FixtureProvider();
  await linkNotificationBot(first.merchant, first.storeId, TOKEN_A, provider, {
    userId: "880001",
  });
  await linkNotificationBot(second.merchant, second.storeId, TOKEN_B, provider, {
    userId: "880002",
  });

  const event = await enqueueTestEvent(first.storeId, { dedupeKey: "xstore:1" });
  const [secondTarget] = await db
    .select()
    .from(notificationTargets)
    .where(eq(notificationTargets.storeId, second.storeId));
  const transport = createNotificationTransport(db, { provider, appOrigin: ORIGIN });
  const before = provider.calls.length;
  // Store-scoped FKs keep a cross-store (event, target) pairing from existing
  // at rest; the channel gate must still refuse such a pairing fail-closed.
  const result = await transport.deliverMerchant({
    event: event!,
    target: secondTarget!,
  });
  expect(result).toEqual({
    outcome: "terminal",
    errorCode: "notification_recipient_unverified",
  });
  expect(provider.calls.length - before).toBe(0);
  expect(
    provider.sentTo("880002").filter((call) => call.text?.includes("NK-001001")),
  ).toHaveLength(0);
});

test("an activation change near the send fails closed and never reuses stale credentials", async () => {
  const admin = await adminPrincipal();
  const setup = await createStoreSetup(admin, "activation");
  const provider = new FixtureProvider();
  await linkNotificationBot(setup.merchant, setup.storeId, TOKEN_A, provider);

  const event = await enqueueTestEvent(setup.storeId, { dedupeKey: "activation:1" });
  // Simulate a relink that advanced the activation after the event was
  // enqueued: the confirmed linking attempt no longer matches the bot row.
  const bot = await loadNotificationBot(db, setup.storeId);
  await db
    .update(notificationBots)
    .set({ activatedAt: new Date(bot!.activatedAt!.getTime() + 1_000) })
    .where(eq(notificationBots.id, bot!.id));
  const transport = createNotificationTransport(db, { provider, appOrigin: ORIGIN });
  const before = provider.calls.length;
  const result = await dispatchNotificationEvents(db, {
    transport,
    now: new Date(event!.createdAt.getTime() + 1_000),
  });
  expect(result.eventsTerminal).toBe(1);
  const row = await eventFor(setup.storeId, "activation:1");
  expect(row?.status).toBe("failed");
  expect(row?.lastErrorCode).toBe("notification_recipient_unverified");
  expect(row?.terminalAt).not.toBeNull();
  expect(provider.calls.length - before).toBe(0);
});

test("invalid monetary payloads and unsupported events are terminal without invented amounts", async () => {
  const admin = await adminPrincipal();
  const setup = await createStoreSetup(admin, "payloads");
  const provider = new FixtureProvider();
  await linkNotificationBot(setup.merchant, setup.storeId, TOKEN_A, provider);

  const cases = [
    {
      dedupeKey: "payload:missing-total",
      eventType: "order.placed",
      payload: { orderNumber: "NK-1", currency: "EGP" },
      error: "notification_payload_invalid",
    },
    {
      dedupeKey: "payload:string-total",
      eventType: "order.placed",
      payload: { orderNumber: "NK-2", totalMinor: "12000", currency: "EGP" },
      error: "notification_payload_invalid",
    },
    {
      dedupeKey: "payload:negative-total",
      eventType: "order.placed",
      payload: { orderNumber: "NK-3", totalMinor: -5, currency: "EGP" },
      error: "notification_payload_invalid",
    },
    {
      dedupeKey: "payload:missing-currency",
      eventType: "payment.transfer_review",
      payload: { orderNumber: "NK-4", totalMinor: 12_000 },
      error: "notification_payload_invalid",
    },
    {
      dedupeKey: "payload:unsupported-currency",
      eventType: "payment.verified",
      payload: { orderNumber: "NK-5", totalMinor: 12_000, currency: "SAR" },
      error: "notification_currency_unsupported",
    },
    {
      dedupeKey: "payload:unknown-event",
      eventType: "order.cancelled",
      payload: { orderNumber: "NK-6", totalMinor: 12_000, currency: "EGP" },
      error: "notification_event_unsupported",
    },
  ];
  for (const item of cases) {
    const event = await enqueueTestEvent(setup.storeId, {
      dedupeKey: item.dedupeKey,
      eventType: item.eventType,
      payload: item.payload,
    });
    expect(event).not.toBeNull();
  }

  const transport = createNotificationTransport(db, { provider, appOrigin: ORIGIN });
  const before = provider.calls.length;
  const result = await dispatchNotificationEvents(db, {
    transport,
    now: new Date(Date.now() + 1_000),
  });
  expect(result.eventsTerminal).toBe(cases.length);
  expect(provider.calls.length - before).toBe(0);
  for (const item of cases) {
    const row = await eventFor(setup.storeId, item.dedupeKey);
    expect(row?.status).toBe("failed");
    expect(row?.lastErrorCode).toBe(item.error);
    expect(row?.terminalAt).not.toBeNull();
    expect(row?.nextAttemptAt).toBeNull();
  }
});

test("the real transport keeps 429 retries definite and ambiguous outcomes unknown", async () => {
  const admin = await adminPrincipal();
  const setup = await createStoreSetup(admin, "classify");
  const provider = new FixtureProvider();
  await linkNotificationBot(setup.merchant, setup.storeId, TOKEN_A, provider);

  const ambiguousEvent = await enqueueTestEvent(setup.storeId, { dedupeKey: "classify:ambiguous" });
  const limitedEvent = await enqueueTestEvent(setup.storeId, {
    dedupeKey: "classify:limited",
    now: new Date(ambiguousEvent!.createdAt.getTime() + 1_000),
  });
  expect(limitedEvent).not.toBeNull();
  provider.queueFailure("sendMessage", "ambiguous");
  provider.queueFailure("sendMessage", "rate_limited");
  const transport = createNotificationTransport(db, { provider, appOrigin: ORIGIN });
  const first = await dispatchNotificationEvents(db, {
    transport,
    now: new Date(ambiguousEvent!.createdAt.getTime() + 1_000),
  });
  expect(first.eventsUnknown).toBe(1);
  expect(first.eventsRetried).toBe(1);
  const ambiguousRow = await eventFor(setup.storeId, "classify:ambiguous");
  expect(ambiguousRow?.status).toBe("unknown");
  const limitedRow = await eventFor(setup.storeId, "classify:limited");
  expect(limitedRow?.status).toBe("failed");
  expect(limitedRow?.nextAttemptAt).not.toBeNull();

  // The ambiguous event is never replayed; the rate-limited event retries.
  const second = await dispatchNotificationEvents(db, {
    transport,
    now: new Date(limitedRow!.nextAttemptAt!.getTime() + 1_000),
  });
  expect(second.eventsSent).toBe(1);
  expect((await eventFor(setup.storeId, "classify:ambiguous"))?.status).toBe("unknown");
  expect((await eventFor(setup.storeId, "classify:ambiguous"))?.attempts).toBe(1);
  expect((await eventFor(setup.storeId, "classify:limited"))?.status).toBe("sent");
});

test("merchant HTTP delivery retries only a consistent Telegram 429 rejection", async () => {
  const admin = await adminPrincipal();
  const setup = await createStoreSetup(admin, "http-classify");
  await linkNotificationBot(setup.merchant, setup.storeId, TOKEN_A, new FixtureProvider());
  const first = await enqueueTestEvent(setup.storeId, { dedupeKey: "http:inconsistent" });
  const second = await enqueueTestEvent(setup.storeId, {
    dedupeKey: "http:limited",
    now: new Date(first!.createdAt.getTime() + 1_000),
  });
  expect(second).not.toBeNull();
  const fetchMock = vi.spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(new Response(JSON.stringify({ ok: false, error_code: 400 }), { status: 429 }))
    .mockResolvedValueOnce(new Response(JSON.stringify({ ok: false, error_code: 429, parameters: { retry_after: 10 } }), { status: 429 }));
  try {
    const transport = createNotificationTransport(db, { provider: createTelegramProvider(), appOrigin: ORIGIN });
    const result = await dispatchNotificationEvents(db, {
      transport,
      now: new Date(second!.createdAt.getTime() + 1_000),
    });
    expect(result.eventsUnknown).toBe(1);
    expect(result.eventsRetried).toBe(1);
    expect((await eventFor(setup.storeId, "http:inconsistent"))?.status).toBe("unknown");
    expect((await eventFor(setup.storeId, "http:inconsistent"))?.nextAttemptAt).toBeNull();
    expect((await eventFor(setup.storeId, "http:limited"))?.nextAttemptAt).not.toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  } finally {
    fetchMock.mockRestore();
  }
});

test("Arabic stores receive Arabic alerts with an authenticated localized deep link", async () => {
  const admin = await adminPrincipal();
  const setup = await createStoreSetup(admin, "arabic");
  await db.execute(sql`update stores set default_locale = 'ar' where id = ${setup.storeId}`);
  const provider = new FixtureProvider();
  await linkNotificationBot(setup.merchant, setup.storeId, TOKEN_A, provider);
  const placed = await placeOrder(setup);
  const transport = createNotificationTransport(db, { provider, appOrigin: ORIGIN });
  const before = provider.calls.length;
  await dispatchNotificationEvents(db, { transport, now: new Date(Date.now() + 1_000) });
  const alert = provider.calls
    .slice(before)
    .find((call) => call.method === "sendMessage" && call.text?.includes(placed.order.orderNumber))!;
  expect(alert).toBeDefined();
  expect(alert.text).toContain("طلب جديد");
  expect(alert.text).toContain("الإجمالي");
  expect(alert.text).toContain(formatChannelPrice(placed.order.totalMinor, "ar"));
  expect(alert.token).toBe(TOKEN_A);
  expect(alert.chatId).toBe("880001");
  expect(alert.keyboard?.[0]?.[0]?.url).toBe(
    `${ORIGIN}/ar/app/stores/${setup.storeId}/orders/${placed.order.id}`,
  );
});

test("buyer receipts have a single claim-based delivery path and unknown receipts are not replayed", async () => {
  const admin = await adminPrincipal();
  const setup = await createStoreSetup(admin, "receipts");
  const provider = new FixtureProvider();
  await linkNotificationBot(setup.merchant, setup.storeId, TOKEN_A, provider);
  const placed = await placeOrder(setup);

  const receipt = await db
    .select()
    .from(notificationIntents)
    .where(
      and(
        eq(notificationIntents.storeId, setup.storeId),
        eq(notificationIntents.orderId, placed.order.id),
        eq(notificationIntents.kind, "order_receipt"),
      ),
    )
    .limit(1);
  expect(receipt[0]?.status).toBe("pending");
  const transport = new FixtureTransport();
  const now = new Date(Date.now() + 1_000);
  const first = await dispatchBuyerIntentById(db, {
    intentId: receipt[0]!.id,
    transport,
    now,
  });
  expect(first).toBe("sent");
  const second = await dispatchBuyerIntentById(db, {
    intentId: receipt[0]!.id,
    transport,
    now,
  });
  expect(second).toBe("skipped");
  const batch = await dispatchBuyerIntents(db, { transport, now });
  expect(batch.intentsExamined).toBe(0);
  expect(transport.buyerCalls).toHaveLength(1);

  const secondOrder = await placeOrder(setup);
  await db
    .update(notificationIntents)
    .set({ attempts: 8, leaseToken: 8, leaseUntil: now, leaseOwner: "crashed-worker" })
    .where(
      and(
        eq(notificationIntents.storeId, setup.storeId),
        eq(notificationIntents.orderId, secondOrder.order.id),
      ),
    );
  const unknownBatch = await dispatchBuyerIntents(db, {
    transport,
    now: new Date(now.getTime() + 60_000),
  });
  expect(unknownBatch.intentsExamined).toBe(1);
  expect(unknownBatch.intentsUnknown).toBe(1);
  expect(transport.buyerCalls).toHaveLength(1);
});

test("transfer review and verified payment events are deduplicated and never expose customer proof", async () => {
  const admin = await adminPrincipal();
  const setup = await createStoreSetup(admin, "payments", { wallet: true });
  const provider = new FixtureProvider();
  await linkNotificationBot(setup.merchant, setup.storeId, TOKEN_A, provider);
  const placed = await placeOrder(setup, { paymentMethod: "manual_wallet" });

  const submitted = await submitReference(placed.actor, placed.order.id, {
    reference: "VF-SECRET-REFERENCE",
    senderPhone: "01122223333",
    now: new Date(placed.order.createdAt.getTime() + 1_000),
  });
  const reviewEvent = await eventFor(
    setup.storeId,
    `payment.transfer_review:${submitted.evidence.id}`,
  );
  expect(reviewEvent?.eventType).toBe("payment.transfer_review");
  expect(Object.keys(reviewEvent!.payload).sort()).toEqual([
    "currency",
    "orderNumber",
    "totalMinor",
  ]);
  expect(JSON.stringify(reviewEvent!.payload)).not.toContain("VF-SECRET-REFERENCE");
  expect(JSON.stringify(reviewEvent!.payload)).not.toContain("01122223333");

  const replay = await submitManualPaymentEvidence(db, placed.actor, {
    orderId: placed.order.id,
    submissionKey: submitted.evidence.submissionKey,
    evidence: { kind: "reference", reference: "VF-SECRET-REFERENCE" },
    now: new Date(placed.order.createdAt.getTime() + 2_000),
  });
  expect(replay.replayed).toBe(true);
  expect((await countEvents(setup.storeId))).toBe(2);

  const [currentOrder] = await db
    .select()
    .from(orders)
    .where(eq(orders.id, placed.order.id));
  const reviewed = await reviewManualPayment(db, setup.merchant, {
    storeId: setup.storeId,
    orderId: placed.order.id,
    evidenceId: submitted.evidence.id,
    decision: "verified",
    reason: "Bank statement matches.",
    source: "merchant_dashboard",
    expectedVersion: currentOrder!.revision,
    operationKey: randomUUID(),
    now: new Date(placed.order.createdAt.getTime() + 3_000),
  });
  expect(reviewed.decision).toBe("verified");
  const verifiedEvent = await eventFor(
    setup.storeId,
    `payment.verified:${submitted.evidence.id}`,
  );
  expect(verifiedEvent?.eventType).toBe("payment.verified");
  expect((await countEvents(setup.storeId))).toBe(3);

  const realTransport = createNotificationTransport(db, { provider, appOrigin: ORIGIN });
  await dispatchNotificationEvents(db, {
    transport: realTransport,
    now: new Date(placed.order.createdAt.getTime() + 4_000),
  });
  const texts = provider.sentTo("880001").map((call) => call.text ?? "");
  expect(texts.some((text) => text.includes(placed.order.orderNumber))).toBe(true);
  expect(texts.join("\n")).not.toContain("VF-SECRET-REFERENCE");
  expect(texts.join("\n")).not.toContain("01122223333");
});

test("late proof is recorded as an exception without normal merchant alerts", async () => {
  const admin = await adminPrincipal();
  const setup = await createStoreSetup(admin, "late", { wallet: true });
  const provider = new FixtureProvider();
  await linkNotificationBot(setup.merchant, setup.storeId, TOKEN_A, provider);
  const placed = await placeOrder(setup, { paymentMethod: "manual_wallet" });
  const afterDeadline = new Date(placed.order.createdAt.getTime() + 2 * 60 * 60_000);

  const submitted = await submitReference(placed.actor, placed.order.id, {
    now: afterDeadline,
  });
  expect(submitted.late).toBe(true);
  const [expiredOrder] = await db
    .select()
    .from(orders)
    .where(eq(orders.id, placed.order.id));
  expect(expiredOrder?.paymentStatus).toBe("wallet_expired");
  expect(expiredOrder?.fulfillmentStatus).toBe("cancelled");
  expect(
    await eventFor(setup.storeId, `payment.transfer_review:${submitted.evidence.id}`),
  ).toBeNull();

  const reviewed = await reviewManualPayment(db, setup.merchant, {
    storeId: setup.storeId,
    orderId: placed.order.id,
    evidenceId: submitted.evidence.id,
    decision: "verified",
    reason: "Late transfer confirmed manually.",
    source: "merchant_dashboard",
    expectedVersion: expiredOrder!.revision,
    operationKey: randomUUID(),
    now: new Date(afterDeadline.getTime() + 60_000),
  });
  expect(reviewed.late).toBe(true);
  expect(
    await eventFor(setup.storeId, `payment.verified:${submitted.evidence.id}`),
  ).toBeNull();
});

test("expiry and verification races have one winner and the scheduler runs the bounded expiry", async () => {
  const admin = await adminPrincipal();
  const setup = await createStoreSetup(admin, "race", { wallet: true });
  const provider = new FixtureProvider();
  await linkNotificationBot(setup.merchant, setup.storeId, TOKEN_A, provider);

  const verified = await placeOrder(setup, { paymentMethod: "manual_wallet" });
  const submitted = await submitReference(verified.actor, verified.order.id, {
    now: new Date(verified.order.createdAt.getTime() + 1_000),
  });
  const [current] = await db
    .select()
    .from(orders)
    .where(eq(orders.id, verified.order.id));
  await reviewManualPayment(db, setup.merchant, {
    storeId: setup.storeId,
    orderId: verified.order.id,
    evidenceId: submitted.evidence.id,
    decision: "verified",
    reason: "Verified before the deadline.",
    source: "merchant_dashboard",
    expectedVersion: current!.revision,
    operationKey: randomUUID(),
    now: new Date(verified.order.createdAt.getTime() + 2_000),
  });
  const after = await expireManualPayments(db, {
    now: new Date(verified.order.createdAt.getTime() + 3 * 60 * 60_000),
    limit: 10,
  });
  expect(after.expired).toBe(0);
  const [verifiedOrder] = await db
    .select()
    .from(orders)
    .where(eq(orders.id, verified.order.id));
  expect(verifiedOrder?.paymentStatus).toBe("wallet_verified");
  expect(
    await eventFor(setup.storeId, `payment.verified:${submitted.evidence.id}`),
  ).not.toBeNull();

  const expired = await placeOrder(setup, { paymentMethod: "manual_wallet" });
  const pending = await submitReference(expired.actor, expired.order.id, {
    now: new Date(expired.order.createdAt.getTime() + 1_000),
  });
  const [expiredCurrent] = await db
    .select()
    .from(orders)
    .where(eq(orders.id, expired.order.id));
  await expect(
    reviewManualPayment(db, setup.merchant, {
      storeId: setup.storeId,
      orderId: expired.order.id,
      evidenceId: pending.evidence.id,
      decision: "verified",
      reason: "Attempt after deadline.",
      source: "merchant_dashboard",
      expectedVersion: expiredCurrent!.revision,
      operationKey: randomUUID(),
      now: new Date(expired.order.createdAt.getTime() + 2 * 60 * 60_000),
    }),
  ).rejects.toMatchObject({ code: "payment_expired" });
  expect(
    await eventFor(setup.storeId, `payment.verified:${pending.evidence.id}`),
  ).toBeNull();

  const due = await placeOrder(setup, { paymentMethod: "manual_wallet" });
  const reservationsBefore = await db
    .select({ status: inventoryReservations.status })
    .from(inventoryReservations)
    .where(eq(inventoryReservations.orderId, due.order.id));
  expect(reservationsBefore.map((row) => row.status)).toEqual(["active"]);
  const scheduled = await runNotificationScheduler(db, {
    transport: new FixtureTransport(),
    runExpiry: (input) => expireManualPayments(db, input),
    now: new Date(due.order.createdAt.getTime() + 2 * 60 * 60_000),
    eventLimit: 10,
    intentLimit: 10,
    expiryLimit: 10,
  });
  expect(scheduled.status).toBe("completed");
  if (scheduled.status !== "completed") throw new Error("Expected scheduler completion.");
  expect(scheduled.expiry.expired).toBeGreaterThanOrEqual(1);
  const [expiredDue] = await db
    .select()
    .from(orders)
    .where(eq(orders.id, due.order.id));
  expect(expiredDue?.paymentStatus).toBe("wallet_expired");
  const reservationsAfter = await db
    .select({ status: inventoryReservations.status })
    .from(inventoryReservations)
    .where(eq(inventoryReservations.orderId, due.order.id));
  expect(reservationsAfter.map((row) => row.status)).toEqual(["released"]);

  const heldUntil = new Date(due.order.createdAt.getTime() + 4 * 60 * 60_000);
  await db
    .insert(schedulerLeases)
    .values({
      key: "notifications",
      owner: "lease-holder",
      leaseUntil: heldUntil,
      generation: 5,
      lastStartedAt: due.order.createdAt,
      updatedAt: due.order.createdAt,
    })
    .onConflictDoUpdate({
      target: schedulerLeases.key,
      set: {
        owner: "lease-holder",
        leaseUntil: heldUntil,
        generation: 5,
        lastStartedAt: due.order.createdAt,
        updatedAt: due.order.createdAt,
      },
    });
  const skipped = await runNotificationScheduler(db, {
    transport: new FixtureTransport(),
    runExpiry: (input) => expireManualPayments(db, input),
    now: new Date(heldUntil.getTime() - 1_000),
    leaseMs: 120_000,
    owner: "other-scheduler",
  });
  expect(skipped.status).toBe("skipped");
});

test("disconnecting the notification bot retires its target and recovery is refused without a target", async () => {
  const admin = await adminPrincipal();
  const setup = await createStoreSetup(admin, "disconnect");
  const provider = new FixtureProvider();
  await linkNotificationBot(setup.merchant, setup.storeId, TOKEN_A, provider);
  const event = await enqueueTestEvent(setup.storeId, { dedupeKey: "disconnect:1" });
  const disconnected = await disconnectNotificationBot(db, setup.merchant, {
    storeId: setup.storeId,
    operationKey: randomUUID(),
  });
  expect(disconnected.disconnected).toBe(true);
  const bot = await loadNotificationBot(db, setup.storeId);
  expect(bot?.status).toBe("revoked");
  expect(bot?.linkedTelegramChatId).toBeNull();
  const target = await db
    .select()
    .from(notificationTargets)
    .where(eq(notificationTargets.storeId, setup.storeId));
  expect(target[0]?.active).toBe(false);
  const transport = new FixtureTransport();
  const result = await dispatchNotificationEvents(db, {
    transport,
    now: new Date(event!.createdAt.getTime() + 5_000),
  });
  expect(result.eventsSuperseded).toBe(1);
  expect(transport.merchantCalls).toHaveLength(0);
  await expect(
    recoverNotificationEvent(db, setup.merchant, {
      storeId: setup.storeId,
      eventId: event!.id,
      operationKey: randomUUID(),
    }),
  ).rejects.toMatchObject({ code: "notification_target_inactive" });
});

test("QA C23: a verified conversation fallback does not inherit order and payment events", async () => {
  const admin = await adminPrincipal();
  const setup = await createStoreSetup(admin, "conversation-fallback", { wallet: true });
  const provider = new FixtureProvider();
  await linkNotificationBot(setup.merchant, setup.storeId, TOKEN_A, provider);
  const at = new Date();
  const [connection] = await db.insert(channelConnections).values({
    storeId: setup.storeId, linkedByUserId: setup.merchant.userId, providerBotId: BOT_B.id,
    status: "active", activatedAt: at, providerVerifiedAt: at, botUsername: BOT_B.username,
    botTokenCiphertext: encryptChannelSecret(TOKEN_B), webhookSecretHash: "fixture",
    webhookSecretCiphertext: "fixture", webhookUrl: ORIGIN,
  }).returning();
  const bot = activeStoreBot(connection)!;
  expect(bot).not.toBeNull();
  await db.insert(conversationTelegramPolicies).values({ storeId: setup.storeId, storeBotFallbackEnabled: true });
  await db.insert(conversationTelegramBindings).values({
    storeId: setup.storeId, userId: setup.merchant.userId, storeBotId: bot.botId,
    providerBotId: bot.providerBotId, activationStamp: bot.activationStamp, chatId: "880099",
    telegramUserId: "880099", verifiedAt: at, consentedAt: at, testedAt: at,
  });
  vi.stubEnv("CONVERSATIONS_ENABLED", "true");
  vi.stubEnv("CONVERSATIONS_PILOT_STORE_IDS", setup.storeId);
  try {
    const placed = await placeOrder(setup, { paymentMethod: "manual_wallet" });
    const proof = await submitReference(placed.actor, placed.order.id);
    const transport = createNotificationTransport(db, { provider, appOrigin: ORIGIN });
    const beforeDisconnect = provider.calls.length;
    const dispatched = await dispatchNotificationEvents(db, { transport, now: new Date(Date.now() + 1_000) });
    expect(dispatched.eventsSent).toBe(2);
    expect(provider.calls.slice(beforeDisconnect).filter(({ method }) => method === "sendMessage")
      .map(({ token, chatId }) => ({ token, chatId }))).toEqual([
      { token: TOKEN_A, chatId: "880001" }, { token: TOKEN_A, chatId: "880001" },
    ]);
    expect((await eventFor(setup.storeId, `order.placed:${placed.order.id}`))?.status).toBe("sent");
    expect((await eventFor(setup.storeId, `payment.transfer_review:${proof.evidence.id}`))?.status).toBe("sent");

    await disconnectNotificationBot(db, setup.merchant, { storeId: setup.storeId, operationKey: randomUUID() });
    const fallback = await db.transaction((tx) => resolveRecipient(recipientReader(tx), setup.storeId));
    expect(fallback).toMatchObject({ route: "store_bot", telegramChatId: "880099" });
    const after = await placeOrder(setup, { paymentMethod: "manual_wallet" });
    const secondProof = await submitReference(after.actor, after.order.id);
    const beforeDispatch = provider.calls.length;
    const disconnected = await dispatchNotificationEvents(db, { transport, now: new Date(Date.now() + 2_000) });
    expect(disconnected.eventsSent).toBe(0);
    expect(provider.calls.slice(beforeDispatch).filter(({ method }) => method === "sendMessage")).toEqual([]);
    const orderWithoutTarget = await eventFor(setup.storeId, `order.placed:${after.order.id}`);
    const proofWithoutTarget = await eventFor(setup.storeId, `payment.transfer_review:${secondProof.evidence.id}`);
    expect(orderWithoutTarget).toBeNull();
    expect(proofWithoutTarget).toBeNull();
  } finally {
    vi.unstubAllEnvs();
  }
});

test("the delivery overview is bounded, store-scoped and hides proof material", async () => {
  const admin = await adminPrincipal();
  const setup = await createStoreSetup(admin, "overview", { wallet: true });
  const provider = new FixtureProvider();
  await linkNotificationBot(setup.merchant, setup.storeId, TOKEN_A, provider);
  const placed = await placeOrder(setup, { paymentMethod: "manual_wallet" });
  await submitReference(placed.actor, placed.order.id, {
    reference: "VF-PRIVATE-REF",
    senderPhone: "01199998888",
  });
  const overview = await getNotificationDeliveryOverview(
    db,
    setup.merchant,
    setup.storeId,
  );
  expect(overview.bot?.status).toBe("active");
  expect(overview.target?.active).toBe(true);
  expect(overview.eventCounts.pending).toBeGreaterThanOrEqual(2);
  expect(overview.events.length).toBeLessThanOrEqual(20);
  const serialized = JSON.stringify(overview);
  expect(serialized).not.toContain("VF-PRIVATE-REF");
  expect(serialized).not.toContain("01199998888");
  const outsider = await createStoreSetup(admin, "overview-out");
  await expect(
    getNotificationDeliveryOverview(db, outsider.merchant, setup.storeId),
  ).rejects.toMatchObject({ code: "forbidden" });
});
