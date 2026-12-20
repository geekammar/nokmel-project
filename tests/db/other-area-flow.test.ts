import { randomUUID } from "node:crypto";
import { seedVerifiedFounder } from "../fixtures/founder-mfa";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import type { Database } from "../../src/db/types";
import {
  channelBuyers,
  channelBuyerSessions,
  checkoutCarts,
  checkoutQuotes,
  conversationMessages,
  conversations,
  orders,
  stores,
} from "../../src/db/schema";
import {
  authenticateSession,
  bootstrapFirstAdmin,
  type Principal,
} from "../../src/modules/identity";
import { createCategory, createProduct, publishProduct } from "../../src/modules/catalog";
import {
  acceptInvitation,
  createDraftStore,
  createShippingZone,
  issueInvitation,
  updateShippingZone,
  updateStoreSettings,
} from "../../src/modules/stores";
import { switchPricingMode, switchToPickup } from "./shipping-settings";
import { updateManualWalletSettings } from "../../src/modules/payments";
import { getBuyerCart, prepareCheckoutQuote } from "../../src/modules/checkout";
import {
  confirmTelegramBotLink,
  handleTelegramWebhook,
  startTelegramBotLink,
  TelegramProviderError,
  type TelegramBotIdentity,
  type TelegramKeyboard,
  type TelegramProvider,
} from "../../src/modules/channels";
import { loadConnection, webhookSecretFor } from "../../src/modules/channels/connections";
import { closeDatabase } from "../../src/db/client";
import {
  createDisposableDatabase,
  openDatabase,
  truncateIdentityTables,
  type DisposableDatabase,
} from "./support";

const PASSWORD = "correct horse battery staple";
const ORIGIN = "https://nokmel.test";
const TOKEN_A = "10001:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const BOT_A: TelegramBotIdentity = { id: "900001", username: "nokmel_store_a_bot" };
const PREVIOUS_KEY = process.env.CHANNEL_SECRET_KEY;
const PREVIOUS_MODE = process.env.MEDIA_UPLOAD_MODE;
const PREVIOUS_APPROVAL = process.env.MEDIA_STAGING_APPROVED;
const PREVIOUS_ORIGIN = process.env.APP_ORIGIN;

let disposable: DisposableDatabase;
let db: Database;
let close: () => Promise<void>;
let updateSequence = 10_000;

beforeAll(async () => {
  process.env.CHANNEL_SECRET_KEY = Buffer.alloc(32, 7).toString("base64");
  process.env.MEDIA_UPLOAD_MODE = "database-staging";
  process.env.MEDIA_STAGING_APPROVED = "true";
  process.env.APP_ORIGIN = ORIGIN;
  disposable = await createDisposableDatabase("other_area_flow");
  process.env.DATABASE_URL = disposable.url;
  const connection = openDatabase(disposable.url);
  db = connection.db;
  close = connection.close;
});

afterAll(async () => {
  process.env.CHANNEL_SECRET_KEY = PREVIOUS_KEY;
  process.env.MEDIA_UPLOAD_MODE = PREVIOUS_MODE;
  process.env.MEDIA_STAGING_APPROVED = PREVIOUS_APPROVAL;
  if (PREVIOUS_ORIGIN === undefined) delete process.env.APP_ORIGIN;
  else process.env.APP_ORIGIN = PREVIOUS_ORIGIN;
  delete process.env.DATABASE_URL;
  await closeDatabase();
  await close();
  await disposable.drop();
});

beforeEach(async () => {
  await truncateIdentityTables(db);
  updateSequence = 10_000;
});

afterEach(() => vi.unstubAllEnvs());

type FixtureMessage = {
  id: number;
  chatId: string;
  text: string | null;
  keyboard: TelegramKeyboard | undefined;
  deleted: boolean;
};

class FixtureProvider implements TelegramProvider {
  readonly state: { messages: Map<number, FixtureMessage>; nextMessageId: number };
  readonly callbackAnswers: (string | undefined)[] = [];
  private readonly bots: Map<string, TelegramBotIdentity>;

  constructor(bots: Map<string, TelegramBotIdentity>) {
    this.bots = bots;
    this.state = { messages: new Map(), nextMessageId: 1_000 };
  }

  message(messageId: number): FixtureMessage | undefined {
    return this.state.messages.get(messageId);
  }

  async getMe(input: { token: string }): Promise<TelegramBotIdentity> {
    const bot = this.bots.get(input.token);
    if (!bot) throw new TelegramProviderError("provider_rejected");
    return bot;
  }

  async getWebhookUrl(): Promise<string> {
    return "";
  }

  async setWebhook(): Promise<void> {}

  async sendMessage(input: {
    token: string;
    chatId: string;
    text: string;
    keyboard?: TelegramKeyboard;
  }): Promise<{ messageId: number }> {
    const id = this.state.nextMessageId++;
    this.state.messages.set(id, {
      id, chatId: input.chatId, text: input.text, keyboard: input.keyboard, deleted: false,
    });
    return { messageId: id };
  }

  async sendClassifiedMessage(input: {
    token: string;
    chatId: string;
    text: string;
    keyboard?: TelegramKeyboard;
  }): Promise<{ messageId: number }> {
    return this.sendMessage(input);
  }

  async editMessageText(input: {
    token: string; chatId: string; messageId: number; text: string; keyboard?: TelegramKeyboard;
  }): Promise<void> {
    const message = this.state.messages.get(input.messageId);
    if (!message || message.deleted) throw new TelegramProviderError("message_not_found");
    message.text = input.text;
    message.keyboard = input.keyboard;
  }

  async editMessageMedia(): Promise<void> {
    throw new TelegramProviderError("message_not_found");
  }

  async sendPhoto(): Promise<{ messageId: number }> {
    throw new TelegramProviderError("provider_rejected");
  }

  async downloadFile(): Promise<Buffer> {
    return Buffer.from("fixture");
  }

  async deleteMessage(input: { token: string; chatId: string; messageId: number }): Promise<void> {
    const message = this.state.messages.get(input.messageId);
    if (!message || message.deleted) throw new TelegramProviderError("message_not_found");
    message.deleted = true;
  }

  async answerCallbackQuery(input: { text?: string }): Promise<void> {
    this.callbackAnswers.push(input.text);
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

async function tenant(
  admin: Principal,
  provider: FixtureProvider,
  input: { otherAreaFeeMinor?: number | null; pickup?: boolean; defaultZone?: boolean } = {},
) {
  const store = await createDraftStore(db, admin, {
    name: "Flow Store",
    operationKey: randomUUID(),
  });
  const merchant = await merchantFor(admin, store.store.id, `flow-${randomUUID()}@example.com`);
  await updateStoreSettings(db, merchant, {
    storeId: store.store.id,
    nameAr: "متجر التدفق",
    nameEn: "Flow Store",
    greetingAr: "مرحبًا",
    greetingEn: "Welcome",
    supportPhone: "+201000000001",
    defaultLocale: "en",
    currency: "EGP",
    expectedRevision: 0,
    operationKey: randomUUID(),
  });
  if (input.pickup) {
    await updateManualWalletSettings(db, merchant, {
      storeId: store.store.id,
      enabled: true,
      recipientName: "Nokmel Wallet",
      recipientPhone: "01000000000",
      instructionsAr: "حوّل المبلغ ثم أرسل الإثبات هنا.",
      instructionsEn: "Send the amount, then submit proof here.",
      expiryHours: 24,
      expectedRevision: 0,
      operationKey: randomUUID(),
    });
  }
  const zone = await createShippingZone(db, merchant, {
    storeId: store.store.id,
    nameAr: "القاهرة",
    nameEn: "Cairo",
    feeMinor: 2_500,
    enabled: true,
    operationKey: randomUUID(),
  });
  await switchPricingMode(db, merchant, store.store.id, "area", {
    otherAreaPolicy:
      input.otherAreaFeeMinor === undefined
        ? { kind: "inquiry" }
        : input.otherAreaFeeMinor === null
          ? { kind: "inquiry" }
          : input.otherAreaFeeMinor === 0
            ? { kind: "free" }
            : { kind: "fixed", feeMinor: input.otherAreaFeeMinor },
  });
  if (input.pickup) {
    await switchToPickup(db, merchant, store.store.id);
  }
  const category = await createCategory(db, merchant, {
    storeId: store.store.id,
    slug: "tea",
    nameAr: "شاي",
    nameEn: "Tea",
    enabled: true,
    operationKey: randomUUID(),
  });
  const created = await createProduct(db, merchant, {
    storeId: store.store.id,
    categoryId: category.id,
    slug: "classic-tea",
    nameAr: "شاي كلاسيك",
    nameEn: "Classic tea",
    descriptionAr: "وصف",
    descriptionEn: "Description",
    priceMinor: 12_500,
    onHand: 4,
    operationKey: randomUUID(),
  });
  const product = await publishProduct(db, merchant, {
    storeId: store.store.id,
    productId: created.id,
    expectedRevision: created.revision,
    operationKey: randomUUID(),
  });
  await db.execute(sql`update stores set status = 'active' where id = ${store.store.id}`);

  const started = await startTelegramBotLink(db, merchant, {
    storeId: store.store.id,
    botToken: TOKEN_A,
    operationKey: randomUUID(),
    appOrigin: ORIGIN,
    provider,
  });
  const connection = await loadConnection(db, started.connectionId);
  if (!connection) throw new Error("Connection was not found.");
  const secret = webhookSecretFor(connection);
  const startToken = new URL(started.deepLink ?? "").searchParams.get("start");
  if (!startToken) throw new Error("Expected a start token.");
  const candidateUpdate = nextUpdateId();
  await webhook(connection.id, secret, privateMessage({
    updateId: candidateUpdate,
    from: "700001",
    username: "flow_seller",
    firstName: "Flow Seller",
    text: `/start ${startToken}`,
  }), provider);
  const confirmed = await confirmTelegramBotLink(db, merchant, {
    storeId: store.store.id,
    connectionId: connection.id,
    attemptId: started.attemptId,
    operationKey: randomUUID(),
  });
  expect(confirmed.status.connection?.status).toBe("active");
  return { storeId: store.store.id, merchant, connectionId: connection.id, secret, zone, product };
}

function nextUpdateId(): number {
  updateSequence += 1;
  return updateSequence;
}

function privateMessage(input: {
  updateId: number;
  messageId?: number;
  from: string;
  username?: string;
  firstName?: string;
  text?: string;
}): string {
  return JSON.stringify({
    update_id: input.updateId,
    message: {
      message_id: input.messageId ?? input.updateId,
      date: 1_700_000_000,
      chat: { id: Number(input.from), type: "private" },
      from: { id: Number(input.from), is_bot: false, username: input.username ?? "buyer_one", first_name: input.firstName ?? "Buyer" },
      ...(input.text !== undefined ? { text: input.text } : {}),
    },
  });
}

function callbackQuery(input: { updateId: number; from: string; messageId: number; data: string }): string {
  return JSON.stringify({
    update_id: input.updateId,
    callback_query: {
      id: `callback-${input.updateId}`,
      from: { id: Number(input.from), is_bot: false, username: "buyer_one", first_name: "Buyer" },
      message: { message_id: input.messageId, date: 1_700_000_000, chat: { id: Number(input.from), type: "private" } },
      data: input.data,
    },
  });
}

async function webhook(
  connectionId: string,
  secret: string,
  rawBody: string,
  provider: TelegramProvider,
) {
  return handleTelegramWebhook(db, {
    connectionId,
    secretHeader: secret,
    rawBody,
    provider,
    appOrigin: ORIGIN,
  });
}

async function sessionOf(connectionId: string, providerUserId = "500001") {
  const [buyer] = await db.select().from(channelBuyers)
    .where(and(eq(channelBuyers.connectionId, connectionId), eq(channelBuyers.providerUserId, providerUserId)));
  if (!buyer) throw new Error("Buyer was not found.");
  const [session] = await db.select().from(channelBuyerSessions)
    .where(eq(channelBuyerSessions.buyerId, buyer.id));
  return { buyer, session };
}

async function sendText(t: { connectionId: string; secret: string }, provider: FixtureProvider, from: string, text: string) {
  return webhook(t.connectionId, t.secret, privateMessage({ updateId: nextUpdateId(), messageId: provider.state.nextMessageId++, from, text }), provider);
}

async function clickButton(
  t: { connectionId: string; secret: string },
  provider: FixtureProvider,
  from: string,
  messageId: number,
  predicate: (text: string) => boolean,
) {
  const message = provider.message(messageId);
  if (!message?.keyboard) throw new Error("Expected a keyboard.");
  const button = message.keyboard.flat().find((item) => {
    const text = item.text.replace(/^[^\p{L}\p{N}]+\s/u, "");
    if (predicate(text)) return true;
    if (!/^p:|^gs:/.test(item.callbackData ?? "")) return false;
    return predicate(text.split(" · 🏷️ ")[0].replace(/ ×\d+$/, ""));
  });
  if (!button?.callbackData) throw new Error("Expected a matching button.");
  return webhook(t.connectionId, t.secret, callbackQuery({ updateId: nextUpdateId(), from, messageId, data: button.callbackData }), provider);
}

async function enterCheckout(t: { connectionId: string; secret: string }, provider: FixtureProvider, from: string) {
  expect(await sendText(t, provider, from, "/start")).toBe("processed");
  expect(await sendText(t, provider, from, "/browse")).toBe("processed");
  let active = (await sessionOf(t.connectionId, from)).session.activeMessageId!;
  expect(await clickButton(t, provider, from, active, (text) => text === "Classic tea")).toBe("processed");
  active = (await sessionOf(t.connectionId, from)).session.activeMessageId!;
  expect(await clickButton(t, provider, from, active, (text) => text === "Add to your cart")).toBe("processed");
  active = (await sessionOf(t.connectionId, from)).session.activeMessageId!;
  expect(await clickButton(t, provider, from, active, (text) => text.startsWith("Continue to cart ("))).toBe("processed");
  active = (await sessionOf(t.connectionId, from)).session.activeMessageId!;
  expect(await clickButton(t, provider, from, active, (text) => text === "Continue to checkout")).toBe("processed");
  return sessionOf(t.connectionId, from);
}

/** Drives a buyer to the zone step and returns the active message id. */
async function reachZoneStep(t: { connectionId: string; secret: string }, provider: FixtureProvider, _productId: string, from = "500001") {
  const { session } = await enterCheckout(t, provider, from);
  expect(session.checkoutStep).toBe("zone");
  return session.activeMessageId!;
}

test("B1 flow: Other with a configured fee completes the authoritative checkout quote and order", async () => {
  const admin = await adminPrincipal();
  const provider = new FixtureProvider(new Map([[TOKEN_A, BOT_A]]));
  const t = await tenant(admin, provider, { otherAreaFeeMinor: 4_000 });
  const from = "500001";

  const zoneMessage = await reachZoneStep(t, provider, t.product.id, from);
  const zoneView = provider.message(zoneMessage)!;
  const other = zoneView.keyboard?.flat().find((button) => button.text.includes("My area is not listed"));
  expect(other?.text).toContain("40 EGP");
  expect(other?.callbackData).toMatch(/^zo:/);
  expect(await clickButton(t, provider, from, zoneMessage, (text) => text.includes("My area is not listed"))).toBe("processed");

  expect(await sendText(t, provider, from, "12 Nile Street, Cairo")).toBe("processed");
  expect(await sendText(t, provider, from, "Buyer One")).toBe("processed");
  expect(await sendText(t, provider, from, "+201000000001")).toBe("processed");

  const { session } = await sessionOf(t.connectionId, from);
  const review = provider.message(session.activeMessageId!)!;
  expect(review.text).toContain("Review your order before confirming");
  expect(review.text).toContain("Other — my area is not listed");
  expect(review.text).toContain("40 EGP");
  expect(review.text).toContain("165 EGP");

  const confirm = review.keyboard?.flat().find((button) => button.text.includes("Confirm order"));
  expect(confirm?.callbackData).toBeDefined();
  expect(await webhook(t.connectionId, t.secret, callbackQuery({
    updateId: nextUpdateId(), from, messageId: session.activeMessageId!, data: confirm!.callbackData!,
  }), provider)).toBe("processed");

  const [order] = await db.select().from(orders).where(eq(orders.storeId, t.storeId));
  expect(order).toMatchObject({
    otherAreaSelected: true,
    zoneId: null,
    shippingFeeMinor: 4_000,
    totalMinor: 16_500,
    zoneNameEn: "Other — my area is not listed",
  });
});

test("B2 flow: Other without a configured fee opens a shipping inquiry and never an order", async () => {
  const admin = await adminPrincipal();
  const provider = new FixtureProvider(new Map([[TOKEN_A, BOT_A]]));
  const t = await tenant(admin, provider, { otherAreaFeeMinor: null });
  vi.stubEnv("CONVERSATIONS_ENABLED", "true");
  vi.stubEnv("CONVERSATIONS_PILOT_STORE_IDS", t.storeId);
  const from = "500001";

  const zoneMessage = await reachZoneStep(t, provider, t.product.id, from);
  const zoneView = provider.message(zoneMessage)!;
  const other = zoneView.keyboard?.flat().find((button) => button.text.includes("My area is not listed"));
  expect(other?.callbackData).toMatch(/^cv:e:shipping:\d+$/);

  expect(await clickButton(t, provider, from, zoneMessage, (text) => text.includes("My area is not listed"))).toBe("processed");

  // The shipping prompt asks for the full address and never claims an order.
  const prompt = provider.state.messages.get(provider.state.nextMessageId - 1)!;
  expect(prompt.text).toContain("Enter your full address");
  expect(prompt.text).toContain("No order will be placed");

  const cartBefore = await db.select().from(checkoutCarts).where(eq(checkoutCarts.storeId, t.storeId)).then(([row]) => row);
  expect(await sendText(t, provider, from, "15 Corniche Road, Alexandria")).toBe("processed");

  // A canonical shipping conversation was created with the cart context.
  const [thread] = await db.select().from(conversations).where(eq(conversations.storeId, t.storeId));
  expect(thread).toMatchObject({ contextKind: "shipping", contextId: null });
  expect(thread.context).toEqual({ kind: "shipping", itemCount: 1 });
  const [message] = await db.select().from(conversationMessages).where(eq(conversationMessages.conversationId, thread.id));
  expect(message).toMatchObject({ text: "15 Corniche Road, Alexandria", senderRole: "buyer" });

  // Never an order, never a payable quote, and the cart is preserved.
  expect(await db.select().from(orders).where(eq(orders.storeId, t.storeId))).toHaveLength(0);
  expect(await db.select().from(checkoutQuotes).where(eq(checkoutQuotes.storeId, t.storeId))).toHaveLength(0);
  expect(await db.select().from(checkoutCarts).where(eq(checkoutCarts.storeId, t.storeId))).toEqual([cartBefore]);

  // The checkout zone step remains and Continue shopping resumes it.
  const { session } = await sessionOf(t.connectionId, from);
  expect(session).toMatchObject({ view: "checkout", checkoutStep: "zone" });
  const card = provider.state.messages.get(provider.state.nextMessageId - 1)!;
  const continueButton = card.keyboard?.flat().find((button) => button.callbackData === "cv:s");
  expect(continueButton?.callbackData).toBe("cv:s");
  expect(await webhook(t.connectionId, t.secret, callbackQuery({
    updateId: nextUpdateId(), from, messageId: card.id, data: continueButton!.callbackData!,
  }), provider)).toBe("processed");
  expect((await sessionOf(t.connectionId, from)).session).toMatchObject({ view: "checkout", checkoutStep: "zone" });
});

test("B flow: an empty zone search still offers Other, and the button is localized", async () => {
  const admin = await adminPrincipal();
  const provider = new FixtureProvider(new Map([[TOKEN_A, BOT_A]]));
  const t = await tenant(admin, provider, { otherAreaFeeMinor: 4_000 });
  vi.stubEnv("CONVERSATIONS_ENABLED", "false");
  const from = "500001";

  await reachZoneStep(t, provider, t.product.id, from);
  expect(await sendText(t, provider, from, "zzz no such place")).toBe("processed");
  const { session } = await sessionOf(t.connectionId, from);
  const searched = provider.message(session.activeMessageId!)!;
  expect(searched.text).toContain("No delivery zone matches");
  const other = searched.keyboard?.flat().find((button) => button.text.includes("My area is not listed"));
  expect(other).toBeDefined();
  expect(other?.callbackData).toMatch(/^zo:/);

  // Arabic rendering keeps the localized label.
  expect(await sendText(t, provider, from, "/lang")).toBe("processed");
  expect(await sendText(t, provider, from, "/checkout")).toBe("processed");
  const ar = await sessionOf(t.connectionId, from);
  const arView = provider.message(ar.session.activeMessageId!)!;
  expect(arView.keyboard?.flat().some((button) => button.text.includes("منطقتي غير مدرجة"))).toBe(true);
});

test("B flow: pickup and store-default pricing never offer Other", async () => {
  const admin = await adminPrincipal();
  const provider = new FixtureProvider(new Map([[TOKEN_A, BOT_A]]));

  // Pickup: the checkout never reaches a zone chooser.
  const pickup = await tenant(admin, provider, { otherAreaFeeMinor: 4_000, pickup: true });
  const from = "500001";
  expect(await sendText(pickup, provider, from, "/start")).toBe("processed");
  expect(await sendText(pickup, provider, from, "/browse")).toBe("processed");
  let active = (await sessionOf(pickup.connectionId, from)).session.activeMessageId!;
  expect(await clickButton(pickup, provider, from, active, (text) => text === "Classic tea")).toBe("processed");
  active = (await sessionOf(pickup.connectionId, from)).session.activeMessageId!;
  expect(await clickButton(pickup, provider, from, active, (text) => text === "Add to your cart")).toBe("processed");
  active = (await sessionOf(pickup.connectionId, from)).session.activeMessageId!;
  expect(await clickButton(pickup, provider, from, active, (text) => text.startsWith("Continue to cart ("))).toBe("processed");
  active = (await sessionOf(pickup.connectionId, from)).session.activeMessageId!;
  expect(await clickButton(pickup, provider, from, active, (text) => text === "Continue to checkout")).toBe("processed");
  const pickupSession = await sessionOf(pickup.connectionId, from);
  expect(pickupSession.session.checkoutStep).not.toBe("zone");
  const pickupView = provider.message(pickupSession.session.activeMessageId!)!;
  expect(pickupView.keyboard?.flat().some((button) => button.text.includes("My area is not listed"))).toBe(false);
});

test("R02: Other stays visible without conversations and explains instead of failing silently", async () => {
  const admin = await adminPrincipal();
  const provider = new FixtureProvider(new Map([[TOKEN_A, BOT_A]]));
  const t = await tenant(admin, provider, { otherAreaFeeMinor: null });
  vi.stubEnv("CONVERSATIONS_ENABLED", "false");
  const from = "500001";

  const zoneMessage = await reachZoneStep(t, provider, t.product.id, from);
  const zoneView = provider.message(zoneMessage)!;
  const other = zoneView.keyboard?.flat().find((button) => button.text.includes("My area is not listed"));
  expect(other?.callbackData).toMatch(/^zou:/);

  // Tapping Other shows the localized explanation and keeps the zone chooser.
  expect(await clickButton(t, provider, from, zoneMessage, (text) => text.includes("My area is not listed"))).toBe("processed");
  const { session } = await sessionOf(t.connectionId, from);
  expect(session).toMatchObject({ view: "checkout", checkoutStep: "zone" });
  const explained = provider.message(session.activeMessageId!)!;
  expect(explained.text).toContain("cannot be confirmed right now");
  expect(explained.text).toContain("Choose an available delivery zone or keep shopping");
  // The chooser stays usable: available zones remain and no address was asked.
  const cairo = explained.keyboard?.flat().find((button) => button.text.includes("Cairo"));
  expect(cairo?.callbackData).toMatch(/^z:/);
  expect(explained.keyboard?.flat().some((button) => button.text.includes("Enter your full address"))).toBe(false);

  // Nothing payable or conversational was created by the explanation.
  expect(await db.select().from(orders).where(eq(orders.storeId, t.storeId))).toHaveLength(0);
  expect(await db.select().from(checkoutQuotes).where(eq(checkoutQuotes.storeId, t.storeId))).toHaveLength(0);
  expect(await db.select().from(conversations).where(eq(conversations.storeId, t.storeId))).toHaveLength(0);

  // The buyer can still pick a real zone and complete a normal checkout.
  expect(await clickButton(t, provider, from, session.activeMessageId!, (text) => text.includes("Cairo"))).toBe("processed");
  expect(await sendText(t, provider, from, "12 Nile Street, Cairo")).toBe("processed");
  expect(await sendText(t, provider, from, "Buyer One")).toBe("processed");
  expect(await sendText(t, provider, from, "+201000000001")).toBe("processed");
  const after = await sessionOf(t.connectionId, from);
  expect(provider.message(after.session.activeMessageId!)!.text).toContain("Review your order before confirming");
});

test("R01: removed Other-area coverage returns the buyer to the zone chooser and a named zone completes the order", async () => {
  const admin = await adminPrincipal();
  const provider = new FixtureProvider(new Map([[TOKEN_A, BOT_A]]));
  const t = await tenant(admin, provider, { otherAreaFeeMinor: 4_000 });
  vi.stubEnv("CONVERSATIONS_ENABLED", "false");
  const from = "500001";

  // Select Other and reach the review with a payable quote.
  const zoneMessage = await reachZoneStep(t, provider, t.product.id, from);
  expect(await clickButton(t, provider, from, zoneMessage, (text) => text.includes("My area is not listed"))).toBe("processed");
  expect(await sendText(t, provider, from, "12 Nile Street, Cairo")).toBe("processed");
  expect(await sendText(t, provider, from, "Buyer One")).toBe("processed");
  expect(await sendText(t, provider, from, "+201000000001")).toBe("processed");
  let session = (await sessionOf(t.connectionId, from)).session;
  const review = provider.message(session.activeMessageId!)!;
  expect(review.text).toContain("Review your order before confirming");
  expect(review.text).toContain("Other — my area is not listed");

  // The merchant removes Other-area coverage while the buyer reviews.
  await switchPricingMode(db, t.merchant, t.storeId, "area", {
    otherAreaPolicy: { kind: "inquiry" },
  });

  // Confirming the now-invalid quote never places an order; the buyer lands
  // on the delivery-zone chooser with an explanation.
  const confirm = review.keyboard?.flat().find((button) => button.text.includes("Confirm order"));
  expect(confirm?.callbackData).toBeDefined();
  expect(await webhook(t.connectionId, t.secret, callbackQuery({
    updateId: nextUpdateId(), from, messageId: session.activeMessageId!, data: confirm!.callbackData!,
  }), provider)).toBe("processed");
  session = (await sessionOf(t.connectionId, from)).session;
  expect(session).toMatchObject({ view: "checkout", checkoutStep: "zone" });
  const chooser = provider.message(session.activeMessageId!)!;
  expect(chooser.text).toContain("cannot be confirmed right now");
  expect(chooser.keyboard?.flat().some((button) => button.text.includes("Cairo"))).toBe(true);
  expect(await db.select().from(orders).where(eq(orders.storeId, t.storeId))).toHaveLength(0);

  // The cart keeps items and still-valid customer details; only the obsolete
  // flag is normalized.
  const { buyer } = await sessionOf(t.connectionId, from);
  const cart = (await getBuyerCart(db, { storeId: t.storeId, buyerId: buyer.id })).cart;
  expect(cart).toMatchObject({
    otherAreaSelected: false,
    customerName: "Buyer One",
    customerPhone: "+201000000001",
    addressText: "12 Nile Street, Cairo",
  });
  expect(cart!.zoneId).toBeNull();

  // Selecting a valid named zone completes the normal checkout flow.
  expect(await clickButton(t, provider, from, session.activeMessageId!, (text) => text.includes("Cairo"))).toBe("processed");
  expect(await sendText(t, provider, from, "15 Tahrir Square, Cairo")).toBe("processed");
  session = (await sessionOf(t.connectionId, from)).session;
  const freshReview = provider.message(session.activeMessageId!)!;
  expect(freshReview.text).toContain("Review your order before confirming");
  const freshConfirm = freshReview.keyboard?.flat().find((button) => button.text.includes("Confirm order"));
  expect(await webhook(t.connectionId, t.secret, callbackQuery({
    updateId: nextUpdateId(), from, messageId: session.activeMessageId!, data: freshConfirm!.callbackData!,
  }), provider)).toBe("processed");
  const [order] = await db.select().from(orders).where(eq(orders.storeId, t.storeId));
  expect(order).toMatchObject({ otherAreaSelected: false, zoneId: t.zone.id, shippingFeeMinor: 2_500 });
});

test("R01: switching to pickup clears an obsolete Other-area selection", async () => {
  const admin = await adminPrincipal();
  const provider = new FixtureProvider(new Map([[TOKEN_A, BOT_A]]));
  const t = await tenant(admin, provider, { otherAreaFeeMinor: 4_000 });
  const from = "500001";

  const zoneMessage = await reachZoneStep(t, provider, t.product.id, from);
  expect(await clickButton(t, provider, from, zoneMessage, (text) => text.includes("My area is not listed"))).toBe("processed");

  // The merchant switches fulfillment to pickup behind the buyer's back.
  await updateManualWalletSettings(db, t.merchant, {
    storeId: t.storeId,
    enabled: true,
    recipientName: "Nokmel Wallet",
    recipientPhone: "01000000000",
    instructionsAr: "حوّل المبلغ ثم أرسل الإثبات هنا.",
    instructionsEn: "Send the amount, then submit proof here.",
    expiryHours: 24,
    expectedRevision: 0,
    operationKey: randomUUID(),
  });
  await switchToPickup(db, t.merchant, t.storeId);

  // The pickup flow proceeds without the stale flag and without an address.
  // The buyer was at the (now hidden) address prompt; that input is consumed
  // by the recovery and the name prompt follows.
  expect(await sendText(t, provider, from, "12 Nile Street, Cairo")).toBe("processed");
  expect(await sendText(t, provider, from, "Buyer One")).toBe("processed");
  expect(await sendText(t, provider, from, "+201000000001")).toBe("processed");
  const session = (await sessionOf(t.connectionId, from)).session;
  const review = provider.message(session.activeMessageId!)!;
  expect(review.text).toContain("Review your order before confirming");
  expect(review.text).toContain("Pick up");
  expect(review.keyboard?.flat().some((button) => button.text.includes("Change zone"))).toBe(false);

  const { buyer } = await sessionOf(t.connectionId, from);
  expect((await getBuyerCart(db, { storeId: t.storeId, buyerId: buyer.id })).cart)
    .toMatchObject({ otherAreaSelected: false, zoneId: null });

  const confirm = review.keyboard?.flat().find((button) => button.text.includes("Confirm order"));
  expect(await webhook(t.connectionId, t.secret, callbackQuery({
    updateId: nextUpdateId(), from, messageId: session.activeMessageId!, data: confirm!.callbackData!,
  }), provider)).toBe("processed");
  const [order] = await db.select().from(orders).where(eq(orders.storeId, t.storeId));
  expect(order).toMatchObject({ fulfillmentMethod: "pickup", otherAreaSelected: false, zoneId: null });
});

test("R01: switching to store-default pricing clears the obsolete Other-area selection", async () => {
  const admin = await adminPrincipal();
  const provider = new FixtureProvider(new Map([[TOKEN_A, BOT_A]]));
  const t = await tenant(admin, provider, { otherAreaFeeMinor: 4_000 });
  const from = "500001";

  const zoneMessage = await reachZoneStep(t, provider, t.product.id, from);
  expect(await clickButton(t, provider, from, zoneMessage, (text) => text.includes("My area is not listed"))).toBe("processed");

  // The merchant switches to a store-default zone behind the buyer's back.
  // This simulates legacy data: a regular group pinned as the store default.
  await db
    .update(stores)
    .set({ telegramDefaultZoneId: t.zone.id })
    .where(eq(stores.id, t.storeId));

  expect(await sendText(t, provider, from, "15 Tahrir Square, Cairo")).toBe("processed");
  expect(await sendText(t, provider, from, "Buyer One")).toBe("processed");
  expect(await sendText(t, provider, from, "+201000000001")).toBe("processed");
  const session = (await sessionOf(t.connectionId, from)).session;
  const review = provider.message(session.activeMessageId!)!;
  expect(review.text).toContain("Review your order before confirming");
  expect(review.keyboard?.flat().some((button) => button.text.includes("Change zone"))).toBe(false);

  const { buyer } = await sessionOf(t.connectionId, from);
  expect((await getBuyerCart(db, { storeId: t.storeId, buyerId: buyer.id })).cart)
    .toMatchObject({ otherAreaSelected: false, zoneId: t.zone.id });

  const confirm = review.keyboard?.flat().find((button) => button.text.includes("Confirm order"));
  expect(await webhook(t.connectionId, t.secret, callbackQuery({
    updateId: nextUpdateId(), from, messageId: session.activeMessageId!, data: confirm!.callbackData!,
  }), provider)).toBe("processed");
  const [order] = await db.select().from(orders).where(eq(orders.storeId, t.storeId));
  expect(order).toMatchObject({ otherAreaSelected: false, zoneId: t.zone.id, shippingFeeMinor: 2_500 });
});

test("R01: a changed Other-area fee invalidates the review and a fresh confirmation places the order", async () => {
  const admin = await adminPrincipal();
  const provider = new FixtureProvider(new Map([[TOKEN_A, BOT_A]]));
  const t = await tenant(admin, provider, { otherAreaFeeMinor: 4_000 });
  const from = "500001";

  const zoneMessage = await reachZoneStep(t, provider, t.product.id, from);
  expect(await clickButton(t, provider, from, zoneMessage, (text) => text.includes("My area is not listed"))).toBe("processed");
  expect(await sendText(t, provider, from, "12 Nile Street, Cairo")).toBe("processed");
  expect(await sendText(t, provider, from, "Buyer One")).toBe("processed");
  expect(await sendText(t, provider, from, "+201000000001")).toBe("processed");
  let session = (await sessionOf(t.connectionId, from)).session;
  const review = provider.message(session.activeMessageId!)!;
  expect(review.text).toContain("40 EGP");
  expect(review.text).toContain("165 EGP");

  await switchPricingMode(db, t.merchant, t.storeId, "area", {
    otherAreaPolicy: { kind: "fixed", feeMinor: 4_500 },
  });

  // The stale confirmation fails closed and the buyer gets a fresh review
  // with the new authoritative fee.
  const confirm = review.keyboard?.flat().find((button) => button.text.includes("Confirm order"));
  expect(await webhook(t.connectionId, t.secret, callbackQuery({
    updateId: nextUpdateId(), from, messageId: session.activeMessageId!, data: confirm!.callbackData!,
  }), provider)).toBe("processed");
  session = (await sessionOf(t.connectionId, from)).session;
  const fresh = provider.message(session.activeMessageId!)!;
  expect(fresh.text).toContain("45 EGP");
  expect(fresh.text).toContain("170 EGP");
  expect(fresh.text).toContain("Review your order before confirming");
  expect(await db.select().from(orders).where(eq(orders.storeId, t.storeId))).toHaveLength(0);

  const freshConfirm = fresh.keyboard?.flat().find((button) => button.text.includes("Confirm order"));
  expect(await webhook(t.connectionId, t.secret, callbackQuery({
    updateId: nextUpdateId(), from, messageId: session.activeMessageId!, data: freshConfirm!.callbackData!,
  }), provider)).toBe("processed");
  const [order] = await db.select().from(orders).where(eq(orders.storeId, t.storeId));
  expect(order).toMatchObject({ otherAreaSelected: true, zoneId: null, shippingFeeMinor: 4_500, totalMinor: 17_000 });
});

function enableStagingAreaSuggestions(deployment = "staging") {
  vi.stubEnv("NOKMEL_DEPLOYMENT_ENV", deployment);
  vi.stubEnv("NOKMEL_STAGING_ACCESS_ENABLED", "true");
  vi.stubEnv("NOKMEL_STAGING_OPTIONAL_DELIVERY_AREA", "true");
}

async function pinStagingFixtureZone(storeId: string, zoneId: string) {
  // Historical store pointer is seeded directly; no migration or real store.
  await db.update(stores).set({ telegramDefaultZoneId: zoneId }).where(eq(stores.id, storeId));
}

async function fillDeliveryDetails(
  t: { connectionId: string; secret: string },
  provider: FixtureProvider,
  from: string,
) {
  for (const value of ["12 Nile Street, Cairo", "Buyer One", "+201000000001"]) {
    expect(await sendText(t, provider, from, value)).toBe("processed");
  }
}

function readConfirmPayload(provider: FixtureProvider, messageId: number) {
  const callbackData = provider.message(messageId)?.keyboard?.flat()
    .find((button) => button.text.includes("Confirm order"))?.callbackData;
  if (!callbackData) throw new Error("Expected a checkout confirmation callback.");
  return callbackData;
}

test.each([
  ["changed fee before opening", "en"],
  ["changed fee before opening", "ar"],
  ["changed mode before sending", "en"],
  ["changed mode before sending", "ar"],
  ["unchanged inquiry", "en"],
] as const)(
  "staging shipping inquiry follows the latest area policy: %s (%s)",
  async (scenario, locale) => {
    const admin = await adminPrincipal();
    const provider = new FixtureProvider(new Map([[TOKEN_A, BOT_A]]));
    const t = await tenant(admin, provider, { otherAreaFeeMinor: null });
    await pinStagingFixtureZone(t.storeId, t.zone.id);
    enableStagingAreaSuggestions();
    // This injected Telegram provider never contacts Telegram; explicitly pin
    // the protected Staging conversation scope to this test tenant.
    vi.stubEnv("NOKMEL_STAGING_SYNTHETIC_CONVERSATIONS", "true");
    vi.stubEnv("NOKMEL_STAGING_SYNTHETIC_CONVERSATION_STORE_ID", t.storeId);
    vi.stubEnv("CONVERSATIONS_ENABLED", "true");
    vi.stubEnv("CONVERSATIONS_PILOT_STORE_IDS", t.storeId);
    const from = "500001";
    let zoneMessage = await reachZoneStep(t, provider, t.product.id, from);
    if (locale === "ar") {
      expect(await sendText(t, provider, from, "/lang")).toBe("processed");
      expect(await sendText(t, provider, from, "/checkout")).toBe("processed");
      const { session } = await sessionOf(t.connectionId, from);
      expect(session).toMatchObject({ locale: "ar", checkoutStep: "zone" });
      zoneMessage = session.activeMessageId!;
    }
    const isOther = (text: string) => text.includes(locale === "ar" ? "منطقتي غير مدرجة" : "My area is not listed");
    const recoveryCopy = locale === "ar" ? "تغيّر السعر أو الشحن أو الطلب. راجع السلة ثم أعد الطلب."
      : "The price, shipping or order changed. Review your cart and order again.";
    expect(provider.message(zoneMessage)?.keyboard?.flat().find(button => isOther(button.text))?.callbackData)
      .toMatch(/^cv:e:shipping:\d+$/);

    const beforePrompt = provider.state.nextMessageId;
    if (scenario === "changed fee before opening") {
      await switchPricingMode(db, t.merchant, t.storeId, "area", { otherAreaPolicy: { kind: "free" } });
    }
    expect(await clickButton(t, provider, from, zoneMessage, isOther)).toBe("processed");
    if (scenario === "changed fee before opening") {
      expect(provider.state.nextMessageId).toBe(beforePrompt);
      expect(provider.callbackAnswers.at(-1)).toBe(recoveryCopy);
    } else {
      expect(provider.message(beforePrompt)?.text).toContain(locale === "ar" ? "لن يتم إنشاء طلب" : "No order will be placed");
      if (scenario === "changed mode before sending") {
        await switchPricingMode(db, t.merchant, t.storeId, "fixed", { fixedFeeMinor: 3_500 });
      }
      expect(await sendText(t, provider, from, "15 Corniche Road, Alexandria")).toBe("processed");
      if (scenario === "changed mode before sending") {
        expect(provider.message(provider.state.nextMessageId - 1)?.text).toBe(`💬 ${recoveryCopy}`);
      }
    }

    const threads = await db.select().from(conversations).where(eq(conversations.storeId, t.storeId));
    if (scenario === "unchanged inquiry") {
      expect(threads).toHaveLength(1);
      expect(threads[0]).toMatchObject({ contextKind: "shipping", contextId: null });
    } else {
      expect(threads).toHaveLength(0);
    }
    expect(await db.select().from(orders).where(eq(orders.storeId, t.storeId))).toHaveLength(0);
    expect(await db.select().from(checkoutQuotes).where(eq(checkoutQuotes.storeId, t.storeId))).toHaveLength(0);
  },
);

test("staging default-area rollout preserves and deduplicates an unchanged legacy quote", async () => {
  const admin = await adminPrincipal();
  const provider = new FixtureProvider(new Map([[TOKEN_A, BOT_A]]));
  const t = await tenant(admin, provider, { otherAreaFeeMinor: 4_000 });
  await pinStagingFixtureZone(t.storeId, t.zone.id);
  const from = "500001";

  // Even with both approvals set, an explicitly non-Staging runtime uses the
  // historical forced price instead of exposing the new selector.
  enableStagingAreaSuggestions("production");
  const initial = await enterCheckout(t, provider, from);
  let { session } = initial;
  expect(session.checkoutStep).toBe("address");
  expect((await getBuyerCart(db, { storeId: t.storeId, buyerId: initial.buyer.id })).cart?.zoneId).toBe(t.zone.id);
  await fillDeliveryDetails(t, provider, from);
  ({ session } = await sessionOf(t.connectionId, from));
  const originalId = session.activeMessageId!;
  const confirmation = readConfirmPayload(provider, originalId);
  const [existing] = await db.select().from(checkoutQuotes).where(eq(checkoutQuotes.id, session.checkoutQuoteId!));
  expect(existing).toMatchObject({ status: "pending", zoneId: t.zone.id, shippingFeeMinor: 2_500, totalMinor: 15_000 });
  expect(provider.message(originalId)?.keyboard?.flat()
    .some((button) => button.text.includes("Change zone") || button.text.includes("My area is not listed"))).toBe(false);

  enableStagingAreaSuggestions();
  for (let retry = 0; retry < 2; retry += 1) {
    expect(await webhook(t.connectionId, t.secret, callbackQuery({
      updateId: nextUpdateId(), from, messageId: originalId, data: confirmation,
    }), provider)).toBe("processed");
  }
  const placed = await db.select().from(orders).where(eq(orders.storeId, t.storeId));
  expect(placed).toHaveLength(1);
  expect(placed[0]).toMatchObject({ buyerId: initial.buyer.id, zoneId: t.zone.id, shippingFeeMinor: 2_500, totalMinor: 15_000 });
});

test("staging suggested group is editable; selected area and rate changes get a fresh review before one order", async () => {
  const admin = await adminPrincipal();
  const provider = new FixtureProvider(new Map([[TOKEN_A, BOT_A]]));
  const t = await tenant(admin, provider, { otherAreaFeeMinor: 4_000 });
  const alternate = await createShippingZone(db, t.merchant, {
    storeId: t.storeId, nameAr: "الجيزة", nameEn: "Giza",
    feeMinor: 5_000, enabled: true, operationKey: randomUUID(),
    now: new Date("2025-01-01T00:00:00Z"), // Would sort first without the suggestion.
  });
  await pinStagingFixtureZone(t.storeId, t.zone.id);
  enableStagingAreaSuggestions();
  const from = "500001";

  const initialMessage = await reachZoneStep(t, provider, t.product.id, from);
  const initial = await sessionOf(t.connectionId, from);
  let { session } = initial;
  const actor = { storeId: t.storeId, buyerId: initial.buyer.id };
  expect((await getBuyerCart(db, actor)).cart).toMatchObject({ zoneId: null, otherAreaSelected: false });
  const areaButtons = provider.message(initialMessage)?.keyboard?.flat().map((button) => button.text) ?? [];
  expect(areaButtons.findIndex((text) => text.includes("Cairo"))).toBe(0);
  expect(areaButtons.some((text) => text.includes("Giza") && text.includes("50 EGP"))).toBe(true);
  expect(areaButtons.some((text) => text.includes("My area is not listed") && text.includes("40 EGP"))).toBe(true);

  expect(await clickButton(t, provider, from, initialMessage, (text) => text.includes("Cairo"))).toBe("processed");
  await fillDeliveryDetails(t, provider, from);
  ({ session } = await sessionOf(t.connectionId, from));
  const originalMessage = session.activeMessageId!;
  const originalConfirm = readConfirmPayload(provider, originalMessage);
  const originalQuoteId = session.checkoutQuoteId!;
  expect(provider.message(originalMessage)?.text).toContain("150 EGP");
  expect(await clickButton(t, provider, from, originalMessage, (text) => text === "Change zone")).toBe("processed");
  ({ session } = await sessionOf(t.connectionId, from));
  expect(session.checkoutStep).toBe("zone");
  expect(await sendText(t, provider, from, "/simple")).toBe("processed");
  ({ session } = await sessionOf(t.connectionId, from));
  expect(session).toMatchObject({ checkoutStep: "zone", simpleView: true });
  expect(await clickButton(t, provider, from, session.activeMessageId!, (text) => text.includes("Giza"))).toBe("processed");
  expect(await sendText(t, provider, from, "22 Giza Street")).toBe("processed");
  ({ session } = await sessionOf(t.connectionId, from));
  const alternateMessage = session.activeMessageId!;
  const alternateQuoteId = session.checkoutQuoteId!;
  expect(provider.message(alternateMessage)?.text).toContain("175 EGP");
  expect((await getBuyerCart(db, actor)).cart?.zoneId).toBe(alternate.id);
  const [originalQuote] = await db.select().from(checkoutQuotes).where(eq(checkoutQuotes.id, originalQuoteId));
  expect(originalQuote).toMatchObject({ status: "superseded", zoneId: t.zone.id, shippingFeeMinor: 2_500 });

  expect(await webhook(t.connectionId, t.secret, callbackQuery({
    updateId: nextUpdateId(), from, messageId: originalMessage, data: originalConfirm,
  }), provider)).toBe("processed");
  expect(await db.select().from(orders).where(eq(orders.storeId, t.storeId))).toHaveLength(0);

  ({ session } = await sessionOf(t.connectionId, from));
  const currentAlternateMessage = session.activeMessageId!;
  const alternateConfirm = readConfirmPayload(provider, currentAlternateMessage);
  await updateShippingZone(db, t.merchant, {
    storeId: t.storeId, zoneId: alternate.id, nameAr: alternate.nameAr,
    nameEn: alternate.nameEn, feeMinor: 6_000, enabled: true,
    expectedRevision: alternate.revision, operationKey: randomUUID(),
  });
  expect(await webhook(t.connectionId, t.secret, callbackQuery({
    updateId: nextUpdateId(), from, messageId: currentAlternateMessage, data: alternateConfirm,
  }), provider)).toBe("processed");
  ({ session } = await sessionOf(t.connectionId, from));
  const freshMessage = session.activeMessageId!;
  expect(session.checkoutStep).toBe("review");
  expect(session.checkoutQuoteId).not.toBe(alternateQuoteId);
  const fresh = provider.message(freshMessage)!;
  expect(fresh.text).toContain("Review your order before confirming");
  expect(fresh.text).toContain("Giza");
  expect(fresh.text).toContain("60 EGP");
  expect(fresh.text).toContain("185 EGP");
  expect(await db.select().from(orders).where(eq(orders.storeId, t.storeId))).toHaveLength(0);

  const confirm = readConfirmPayload(provider, freshMessage);
  for (let retry = 0; retry < 2; retry += 1) {
    expect(await webhook(t.connectionId, t.secret, callbackQuery({
      updateId: nextUpdateId(), from, messageId: freshMessage, data: confirm,
    }), provider)).toBe("processed");
  }
  const placed = await db.select().from(orders).where(eq(orders.storeId, t.storeId));
  expect(placed).toHaveLength(1);
  expect(placed[0]).toMatchObject({ zoneId: alternate.id, shippingFeeMinor: 6_000, totalMinor: 18_500 });
});

test("staging keeps Other payable in by-area even with a zero-fee suggested group", async () => {
  const admin = await adminPrincipal();
  const provider = new FixtureProvider(new Map([[TOKEN_A, BOT_A]]));
  const t = await tenant(admin, provider, { otherAreaFeeMinor: 4_000 });
  await updateShippingZone(db, t.merchant, {
    storeId: t.storeId, zoneId: t.zone.id, nameAr: t.zone.nameAr,
    nameEn: t.zone.nameEn, feeMinor: 0, enabled: true,
    expectedRevision: t.zone.revision, operationKey: randomUUID(),
  });
  await pinStagingFixtureZone(t.storeId, t.zone.id);
  enableStagingAreaSuggestions();
  const from = "500001";

  await reachZoneStep(t, provider, t.product.id, from);
  expect(await sendText(t, provider, from, "/lang")).toBe("processed");
  expect(await sendText(t, provider, from, "/checkout")).toBe("processed");
  const ar = (await sessionOf(t.connectionId, from)).session;
  expect(ar).toMatchObject({ locale: "ar", checkoutStep: "zone" });
  const buttons = provider.message(ar.activeMessageId!)?.keyboard?.flat() ?? [];
  expect(buttons.some((button) => button.text.includes("القاهرة"))).toBe(true);
  const other = buttons.find((button) => button.text.includes("منطقتي غير مدرجة"));
  expect(other?.callbackData).toMatch(/^zo:/);
  expect(await clickButton(t, provider, from, ar.activeMessageId!, (text) => text.includes("منطقتي غير مدرجة"))).toBe("processed");
  await fillDeliveryDetails(t, provider, from);
  const { session } = await sessionOf(t.connectionId, from);
  const [quote] = await db.select().from(checkoutQuotes).where(eq(checkoutQuotes.id, session.checkoutQuoteId!));
  expect(quote).toMatchObject({ zoneId: null, otherAreaSelected: true, shippingFeeMinor: 4_000, totalMinor: 16_500 });
});

test("staging keeps real flat pricing mandatory and rejects a disabled configured group", async () => {
  const admin = await adminPrincipal();
  const provider = new FixtureProvider(new Map([[TOKEN_A, BOT_A]]));
  const t = await tenant(admin, provider, { otherAreaFeeMinor: 4_000 });
  await switchPricingMode(db, t.merchant, t.storeId, "fixed", { fixedFeeMinor: 3_000 });
  enableStagingAreaSuggestions();
  const from = "500001";

  const initial = await enterCheckout(t, provider, from);
  let { session } = initial;
  const actor = { storeId: t.storeId, buyerId: initial.buyer.id };
  expect(session.checkoutStep).toBe("address");
  expect((await getBuyerCart(db, actor)).cart?.zoneId).not.toBe(t.zone.id);
  await fillDeliveryDetails(t, provider, from);
  ({ session } = await sessionOf(t.connectionId, from));
  const review = provider.message(session.activeMessageId!)!;
  expect(review.text).toContain("155 EGP");
  expect(review.keyboard?.flat().some((button) => button.text.includes("Change zone"))).toBe(false);

  // Conflicting imported configuration must not silently quote the old flat
  // rate, the invalid group rate, free shipping, or Other.
  await updateShippingZone(db, t.merchant, {
    storeId: t.storeId, zoneId: t.zone.id, nameAr: t.zone.nameAr,
    nameEn: t.zone.nameEn, feeMinor: t.zone.feeMinor, enabled: false,
    expectedRevision: t.zone.revision, operationKey: randomUUID(),
  });
  await pinStagingFixtureZone(t.storeId, t.zone.id);
  await expect(prepareCheckoutQuote(db, actor)).rejects.toMatchObject({ code: "zone_unavailable" });
  expect(await webhook(t.connectionId, t.secret, callbackQuery({
    updateId: nextUpdateId(), from, messageId: session.activeMessageId!,
    data: readConfirmPayload(provider, session.activeMessageId!),
  }), provider)).toBe("processed");
  expect(await db.select().from(orders).where(eq(orders.storeId, t.storeId))).toHaveLength(0);
});

test.each(["disabled group", "removed Other fee"] as const)(
  "staging payment redraw never presents a payable total for a %s",
  async (change) => {
    const admin = await adminPrincipal();
    const provider = new FixtureProvider(new Map([[TOKEN_A, BOT_A]]));
    const t = await tenant(admin, provider, { otherAreaFeeMinor: 0 });
    const alternate = await createShippingZone(db, t.merchant, {
      storeId: t.storeId, nameAr: "الجيزة", nameEn: "Giza",
      feeMinor: 5_000, enabled: true, operationKey: randomUUID(),
    });
    await updateManualWalletSettings(db, t.merchant, {
      storeId: t.storeId,
      enabled: true,
      recipientName: "Nokmel Wallet",
      recipientPhone: "01000000000",
      instructionsAr: "حوّل المبلغ ثم أرسل الإثبات هنا.",
      instructionsEn: "Send the amount, then submit proof here.",
      expiryHours: 24,
      expectedRevision: 0,
      operationKey: randomUUID(),
    });
    await pinStagingFixtureZone(t.storeId, t.zone.id);
    enableStagingAreaSuggestions();
    const from = "500002";
    const initialMessage = await reachZoneStep(t, provider, t.product.id, from);
    const byGroup = change === "disabled group";
    expect(await clickButton(t, provider, from, initialMessage,
      (text) => text.includes(byGroup ? "Giza" : "My area is not listed"))).toBe("processed");
    await fillDeliveryDetails(t, provider, from);
    const before = (await sessionOf(t.connectionId, from)).session;
    expect(before.checkoutStep).toBe("payment");
    const total = byGroup ? "175 EGP" : "125 EGP";
    expect(provider.message(before.activeMessageId!)?.text).toContain(total);

    if (byGroup) {
      await updateShippingZone(db, t.merchant, {
        storeId: t.storeId, zoneId: alternate.id, enabled: false,
        nameAr: alternate.nameAr, nameEn: alternate.nameEn, feeMinor: alternate.feeMinor,
        expectedRevision: alternate.revision, operationKey: randomUUID(),
      });
    } else {
      await switchPricingMode(db, t.merchant, t.storeId, "area", {
        otherAreaPolicy: { kind: "inquiry" },
      });
    }

    expect(await sendText(t, provider, from, "/simple")).toBe("processed");
    const after = (await sessionOf(t.connectionId, from)).session;
    expect(after).toMatchObject({ checkoutStep: "payment", simpleView: true, checkoutQuoteId: null });
    const payment = provider.message(after.activeMessageId!);
    expect(payment?.text).not.toContain("Total:");
    expect(payment?.text).not.toContain("125 EGP");
    expect(payment?.keyboard?.flat().some((button) => button.text.toLowerCase().includes("cash on delivery"))).toBe(true);
    expect(await db.select().from(checkoutQuotes).where(eq(checkoutQuotes.storeId, t.storeId))).toHaveLength(0);
    expect(await db.select().from(orders).where(eq(orders.storeId, t.storeId))).toHaveLength(0);
  },
);
