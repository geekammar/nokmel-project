import { telegramBuyerChatId } from "../../src/modules/channels/buyer-session";
import * as notificationTransport from "../../src/modules/channels/notification-transport";
import { randomUUID } from "node:crypto";
import { seedVerifiedFounder } from "../fixtures/founder-mfa";
import { SecondChannelFixture } from "../fixtures/second-channel";
import { NextRequest } from "next/server";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import type { Database } from "../../src/db/types";
import {
  channelBuyers,
  channelBuyerSessions,
  channelConnections,
  channelInquiries,
  channelLinkAttempts,
  channelUpdates,
  inventoryReservations,
  manualPaymentEvidence,
  mediaBlobs,
  notificationIntents,
  notificationEvents,
  managedBotAttempts,
  managedBotEnrollments,
  notificationBots,
  orders,
  storeShippingZones,
  stores,
  products,
  productSkus,
} from "../../src/db/schema";
import {
  authenticateSession,
  bootstrapFirstAdmin,
  type Principal,
} from "../../src/modules/identity";
import {
  createCategory,
  createProduct,
  getBuyerCatalog,
  publishProduct,
  updateProduct,
} from "../../src/modules/catalog";
import { getBuyerCart, getBuyerOrder } from "../../src/modules/checkout";
import { changeStoreControl } from "../../src/modules/founder-store-control";
import { renderChannelView } from "../../src/modules/channels/render-telegram";
import { uploadMedia } from "../../src/modules/media";
import {
  acceptInvitation,
  createDraftStore,
  createShippingZone,
  listShippingZones,
  issueInvitation,
  getStoreSettings,
  getShippingFulfillmentSettings,
  updateStoreSettings,
  updateSalesProcessSettings,
} from "../../src/modules/stores";
import { switchPricingMode, switchToPickup } from "./shipping-settings";
import {
  confirmTelegramBotLink,
  createNotificationTransport,
  confirmNotificationBotLink,
  startNotificationBotLink,
  loadNotificationBot,
  getNotificationBotStatus,
  handleNotificationBotWebhook,
  handleManagedBotWebhook,
  managedBotAttempt,
  provisionManagedBot,
  notificationBotWebhookSecret,
  testNotificationBot,
  getTelegramChannelStatus,
  handleTelegramWebhook,
  startTelegramBotLink,
  TelegramProviderError,
  type TelegramBotIdentity,
  type TelegramKeyboard,
  type TelegramProvider,
} from "../../src/modules/channels";
import {
  loadConnection,
  webhookSecretFor,
} from "../../src/modules/channels/connections";
import { channelBotCopy } from "../../src/modules/channels/copy";
import { updateCashOnDeliverySettings, updateManualWalletSettings } from "../../src/modules/payments";
import { dispatchBuyerIntentById, enqueueMerchantEventTx } from "../../src/modules/notifications";
import { canDownloadDiscoveryPaymentProof } from "../../src/modules/channels/staging-telegram-transport";
import { scheduleStagingOrderPlacedAlert } from "../../src/modules/channels/staging-order-alerts";
import { closeDatabase } from "../../src/db/client";
import { POST as webhookRoute } from "../../src/app/api/channels/telegram/[connectionId]/webhook/route";
import { POST as startRoute } from "../../src/app/api/stores/[storeId]/channel/telegram/link/route";
import {
  createDisposableDatabase,
  openDatabase,
  truncateIdentityTables,
  type DisposableDatabase,
} from "./support";

const PASSWORD = "correct horse battery staple";
const ORIGIN = "https://nokmel.test";
const PREVIOUS_KEY = process.env.CHANNEL_SECRET_KEY;
const PREVIOUS_MODE = process.env.MEDIA_UPLOAD_MODE;
const PREVIOUS_APPROVAL = process.env.MEDIA_STAGING_APPROVED;
const PREVIOUS_ORIGIN = process.env.APP_ORIGIN;
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
).toString("base64");
const TOKEN_A = "10001:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const TOKEN_B = "10002:BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB";
const BOT_A: TelegramBotIdentity = { id: "900001", username: "nokmel_store_a_bot" };
const BOT_B: TelegramBotIdentity = { id: "900002", username: "nokmel_store_b_bot" };

let disposable: DisposableDatabase;
let db: Database;
let close: () => Promise<void>;
let updateSequence = 10_000;

beforeAll(async () => {
  process.env.CHANNEL_SECRET_KEY = Buffer.alloc(32, 7).toString("base64");
  process.env.MEDIA_UPLOAD_MODE = "database-staging";
  process.env.MEDIA_STAGING_APPROVED = "true";
  process.env.APP_ORIGIN = ORIGIN;
  disposable = await createDisposableDatabase("channels");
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
  photoUrl: string | null;
  photo?: Blob;
  keyboard: TelegramKeyboard | undefined;
  deleted: boolean;
};

type FixtureCall = {
  method: string;
  chatId?: string;
  text?: string;
  messageId?: number;
  callbackData?: string;
  caption?: string;
  rtl?: boolean;
  allowWidgetQueries?: boolean;
};

type FixtureState = {
  messages: Map<number, FixtureMessage>;
  calls: FixtureCall[];
  webhooks: { token: string; url: string; secretToken: string }[];
  nextMessageId: number;
  failures: { method: string; code: ConstructorParameters<typeof TelegramProviderError>[0] }[];
};

class FixtureProvider implements TelegramProvider {
  readonly state: FixtureState;
  private readonly bots: Map<string, TelegramBotIdentity>;
  guard?: () => void;

  private checkGuard(): void {
    this.guard?.();
  }

  constructor(bots: Map<string, TelegramBotIdentity>, state?: FixtureState) {
    this.bots = bots;
    this.state =
      state ??
      {
        messages: new Map(),
        calls: [],
        webhooks: [],
        nextMessageId: 1_000,
        failures: [],
      };
  }

  private maybeFail(method: string): void {
    const index = this.state.failures.findIndex((failure) => failure.method === method);
    if (index >= 0) {
      const [failure] = this.state.failures.splice(index, 1);
      throw new TelegramProviderError(failure.code);
    }
  }

  queueFailure(method: string, code: ConstructorParameters<typeof TelegramProviderError>[0]): void {
    this.state.failures.push({ method, code });
  }

  calls(method: string): FixtureCall[] {
    return this.state.calls.filter((call) => call.method === method);
  }

  message(messageId: number): FixtureMessage | undefined {
    return this.state.messages.get(messageId);
  }

  lastMessageFor(chatId: string): FixtureMessage | undefined {
    return [...this.state.messages.values()]
      .filter((message) => message.chatId === chatId && !message.deleted)
      .sort((left, right) => right.id - left.id)[0];
  }

  async getMe(input: { token: string }): Promise<TelegramBotIdentity> {
    this.checkGuard();
    this.state.calls.push({ method: "getMe" });
    this.maybeFail("getMe");
    const bot = this.bots.get(input.token);
    if (!bot) throw new TelegramProviderError("provider_rejected");
    return bot;
  }

  async getWebhookUrl(input: { token: string }): Promise<string> {
    this.checkGuard();
    return this.state.webhooks.findLast((hook) => hook.token === input.token)?.url ?? "";
  }

  async setWebhook(input: {
    token: string; url: string; secretToken: string; allowWidgetQueries?: boolean;
  }): Promise<void> {
    this.checkGuard();
    this.state.calls.push({ method: "setWebhook", allowWidgetQueries: input.allowWidgetQueries });
    this.maybeFail("setWebhook");
    this.state.webhooks.push(input);
  }

  async setPrivateCommands(input: Parameters<NonNullable<TelegramProvider["setPrivateCommands"]>>[0]) {
    this.checkGuard();
    this.state.calls.push({ method: "setPrivateCommands", text: input.languageCode });
    this.maybeFail("setPrivateCommands");
  }

  async sendMessage(input: {
    token: string;
    chatId: string;
    text: string;
    keyboard?: TelegramKeyboard;
  }): Promise<{ messageId: number }> {
    this.checkGuard();
    this.state.calls.push({ method: "sendMessage", chatId: input.chatId, text: input.text });
    this.maybeFail("sendMessage");
    const id = this.state.nextMessageId++;
    this.state.messages.set(id, {
      id,
      chatId: input.chatId,
      text: input.text,
      photoUrl: null,
      keyboard: input.keyboard,
      deleted: false,
    });
    return { messageId: id };
  }

  async editMessageText(input: Parameters<TelegramProvider["editMessageText"]>[0]): Promise<void> {
    this.checkGuard();
    this.state.calls.push({
      method: "editMessageText",
      chatId: input.chatId,
      messageId: input.messageId,
      text: input.text,
    });
    this.maybeFail("editMessageText");
    const message = this.state.messages.get(input.messageId);
    if (!message || message.deleted) throw new TelegramProviderError("message_not_found");
    message.text = input.text;
    message.keyboard = input.keyboard;
  }

  async sendQuantityWidget(input: {
    token: string; chatId: string; html: string; caption?: string; keyboard: TelegramKeyboard;
  }): Promise<{ messageId: number }> {
    this.checkGuard();
    this.state.calls.push({
      method: "sendQuantityWidget",
      chatId: input.chatId,
      text: input.html,
      caption: input.caption,
    });
    this.maybeFail("sendQuantityWidget");
    const id = this.state.nextMessageId++;
    this.state.messages.set(id, {
      id,
      chatId: input.chatId,
      text: input.caption ?? input.html,
      photoUrl: null,
      keyboard: input.keyboard,
      deleted: false,
    });
    return { messageId: id };
  }

  async sendRichMessage(input: {
    token: string; chatId: string; html: string; rtl?: boolean; keyboard: TelegramKeyboard;
  }): Promise<{ messageId: number }> {
    this.checkGuard();
    this.state.calls.push({
      method: "sendRichMessage",
      chatId: input.chatId,
      text: input.html,
      rtl: input.rtl,
    });
    this.maybeFail("sendRichMessage");
    const id = this.state.nextMessageId++;
    this.state.messages.set(id, {
      id,
      chatId: input.chatId,
      text: input.html,
      photoUrl: null,
      keyboard: input.keyboard,
      deleted: false,
    });
    return { messageId: id };
  }

  async editRichMessage(input: {
    token: string; chatId: string; messageId: number; html: string; rtl?: boolean; keyboard: TelegramKeyboard;
  }): Promise<void> {
    this.checkGuard();
    this.state.calls.push({
      method: "editRichMessage",
      chatId: input.chatId,
      messageId: input.messageId,
      text: input.html,
      rtl: input.rtl,
    });
    this.maybeFail("editRichMessage");
    const message = this.state.messages.get(input.messageId);
    if (!message || message.deleted) throw new TelegramProviderError("message_not_found");
    message.text = input.html;
    message.keyboard = input.keyboard;
  }

  async answerQuantityWidget(input: { queryId: string; result: "ok" | "unavailable" }): Promise<void> {
    this.state.calls.push({ method: "answerQuantityWidget", text: input.result });
  }

  async sendPhoto(input: {
    token: string;
    chatId: string;
    photoUrl: string;
    photo?: Blob;
    caption: string;
    keyboard?: TelegramKeyboard;
  }): Promise<{ messageId: number }> {
    this.checkGuard();
    this.state.calls.push({
      method: "sendPhoto",
      chatId: input.chatId,
      text: input.caption,
    });
    this.maybeFail("sendPhoto");
    const id = this.state.nextMessageId++;
    this.state.messages.set(id, {
      id,
      chatId: input.chatId,
      text: input.caption,
      photoUrl: input.photoUrl,
      photo: input.photo,
      keyboard: input.keyboard,
      deleted: false,
    });
    return { messageId: id };
  }

  async editMessageMedia(input: {
    token: string;
    chatId: string;
    messageId: number;
    photoUrl: string;
    caption: string;
    keyboard?: TelegramKeyboard;
  }): Promise<void> {
    this.checkGuard();
    this.state.calls.push({
      method: "editMessageMedia",
      chatId: input.chatId,
      messageId: input.messageId,
      text: input.caption,
    });
    this.maybeFail("editMessageMedia");
    const message = this.state.messages.get(input.messageId);
    if (!message || message.deleted) throw new TelegramProviderError("message_not_found");
    message.photoUrl = input.photoUrl;
    message.text = input.caption;
    message.keyboard = input.keyboard;
  }

  async downloadFile(input: { token: string; fileId: string }): Promise<Buffer> {
    this.checkGuard();
    if (!input.fileId) throw new TelegramProviderError("provider_rejected");
    this.state.calls.push({ method: "downloadFile" });
    this.maybeFail("downloadFile");
    return Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
      "base64",
    );
  }

  async deleteMessage(input: { token: string; chatId: string; messageId: number }): Promise<void> {
    this.checkGuard();
    this.state.calls.push({
      method: "deleteMessage",
      chatId: input.chatId,
      messageId: input.messageId,
    });
    this.maybeFail("deleteMessage");
    const message = this.state.messages.get(input.messageId);
    if (!message || message.deleted) throw new TelegramProviderError("message_not_found");
    message.deleted = true;
  }

  async answerCallbackQuery(input: {
    token: string;
    callbackQueryId: string;
    text?: string;
  }): Promise<void> {
    this.checkGuard();
    this.state.calls.push({ method: "answerCallbackQuery", text: input.text });
    this.maybeFail("answerCallbackQuery");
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

async function createTenant(admin: Principal, suffix: string) {
  const store = await createDraftStore(db, admin, {
    name: `Store ${suffix}`,
    operationKey: randomUUID(),
  });
  const merchant = await merchantFor(admin, store.store.id, `merchant-${suffix}@example.com`);
  await updateStoreSettings(db, merchant, {
    storeId: store.store.id,
    nameAr: `متجر ${suffix}`,
    nameEn: `Store ${suffix}`,
    greetingAr: `مرحبًا من ${suffix}`,
    greetingEn: `Welcome from ${suffix}`,
    supportPhone: "+201000000001",
    defaultLocale: "en",
    currency: "EGP",
    expectedRevision: 0,
    operationKey: randomUUID(),
  });
  await db.execute(sql`update stores set status = 'active' where id = ${store.store.id}`);
  return { storeId: store.store.id, merchant };
}

async function addCategory(
  merchant: Principal,
  storeId: string,
  slug: string,
  nameAr: string,
  nameEn: string,
) {
  return createCategory(db, merchant, {
    storeId,
    slug,
    nameAr,
    nameEn,
    enabled: true,
    operationKey: randomUUID(),
  });
}

async function addProduct(
  merchant: Principal,
  storeId: string,
  categoryId: string,
  input: {
    slug: string;
    nameAr: string;
    nameEn: string;
    descriptionAr?: string;
    descriptionEn?: string;
    priceMinor?: number;
    onHand?: number;
    imageMediaId?: string | null;
  },
) {
  const product = await createProduct(db, merchant, {
    storeId,
    categoryId,
    slug: input.slug,
    nameAr: input.nameAr,
    nameEn: input.nameEn,
    descriptionAr: input.descriptionAr ?? "وصف",
    descriptionEn: input.descriptionEn ?? "Description",
    priceMinor: input.priceMinor ?? 12_500,
    onHand: input.onHand ?? 4,
    imageMediaId: input.imageMediaId ?? null,
    operationKey: randomUUID(),
  });
  await publishProduct(db, merchant, {
    storeId,
    productId: product.id,
    expectedRevision: product.revision,
    operationKey: randomUUID(),
  });
  return product;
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
  chatId?: string;
  chatType?: "private" | "group";
  text?: string;
  media?: boolean;
}): string {
  return JSON.stringify({
    update_id: input.updateId,
    message: {
      message_id: input.messageId ?? input.updateId,
      date: 1_700_000_000,
      chat: { id: Number(input.chatId ?? input.from), type: input.chatType ?? "private" },
      from: {
        id: Number(input.from),
        is_bot: false,
        username: input.username ?? "buyer_one",
        first_name: input.firstName ?? "Buyer",
      },
      ...(input.text !== undefined ? { text: input.text } : {}),
      ...(input.media ? { photo: [{ file_id: "fixture-photo" }] } : {}),
    },
  });
}

function callbackQuery(input: {
  updateId: number;
  from: string;
  username?: string;
  messageId: number;
  data: string;
  chatType?: "private" | "group";
}): string {
  return JSON.stringify({
    update_id: input.updateId,
    callback_query: {
      id: `callback-${input.updateId}`,
      from: {
        id: Number(input.from),
        is_bot: false,
        username: input.username ?? "buyer_one",
        first_name: "Buyer",
      },
      message: {
        message_id: input.messageId,
        date: 1_700_000_000,
        chat: { id: Number(input.from), type: input.chatType ?? "private" },
      },
      data: input.data,
    },
  });
}


async function webhook(
  connectionId: string,
  secret: string,
  rawBody: string,
  provider: TelegramProvider,
  now?: Date,
) {
  return handleTelegramWebhook(db, {
    connectionId,
    secretHeader: secret,
    rawBody,
    provider,
    appOrigin: ORIGIN,
    now,
  });
}

async function startLink(
  merchant: Principal,
  storeId: string,
  token: string,
  provider: TelegramProvider,
  now?: Date,
) {
  return startTelegramBotLink(db, merchant, {
    storeId,
    botToken: token,
    operationKey: randomUUID(),
    appOrigin: ORIGIN,
    provider,
    now,
  });
}

async function activeTenant(
  admin: Principal,
  suffix: string,
  token: string,
  bot: TelegramBotIdentity,
  provider: FixtureProvider,
  sellerTelegramId = "700001",
) {
  const tenant = await createTenant(admin, suffix);
  const started = await startLink(tenant.merchant, tenant.storeId, token, provider);
  const connection = await loadConnection(db, started.connectionId);
  if (!connection) throw new Error("Connection was not found.");
  const secret = webhookSecretFor(connection);
  const startToken = new URL(started.deepLink ?? "").searchParams.get("start");
  if (!startToken) throw new Error("Expected a start token.");
  const candidateUpdate = nextUpdateId();
  const outcome = await webhook(
    connection.id,
    secret,
    privateMessage({
      updateId: candidateUpdate,
      from: sellerTelegramId,
      username: `seller_${suffix.toLowerCase()}`,
      firstName: `Seller ${suffix}`,
      text: `/start ${startToken}`,
    }),
    provider,
  );
  expect(outcome).toBe("processed");
  const confirmed = await confirmTelegramBotLink(db, tenant.merchant, {
    storeId: tenant.storeId,
    connectionId: connection.id,
    attemptId: started.attemptId,
    operationKey: randomUUID(),
  });
  expect(confirmed.status.connection?.status).toBe("active");
  return { ...tenant, connectionId: connection.id, secret, started };
}

async function buyerSession(connectionId: string, providerUserId = "500001", providerBotId?: string) {
  const [buyer] = await db
    .select()
    .from(channelBuyers)
    .where(
      and(
        eq(channelBuyers.connectionId, connectionId),
        eq(channelBuyers.providerUserId, providerUserId),
        providerBotId === undefined ? undefined : eq(channelBuyers.providerBotId, providerBotId),
      ),
    );
  if (!buyer) throw new Error("Buyer was not found.");
  const [session] = await db
    .select()
    .from(channelBuyerSessions)
    .where(eq(channelBuyerSessions.buyerId, buyer.id));
  if (!session) throw new Error("Session was not found.");
  return { buyer, session };
}

function callbackButton(
  provider: FixtureProvider,
  messageId: number,
  predicate: (text: string) => boolean,
): string {
  const message = provider.message(messageId);
  if (!message?.keyboard) throw new Error("Expected a keyboard.");
  const button = message.keyboard.flat().find((item) => {
    const text = item.text.replace(/^[^\p{L}\p{N}]+\s/u, "");
    if (predicate(text)) return true;
    if (!/^p:|^gs:/.test(item.callbackData ?? "")) return false;
    return predicate(text.split(" · 🏷️ ")[0].replace(/ ×\d+$/, ""));
  });
  if (!button?.callbackData) throw new Error("Expected a callback button.");
  return button.callbackData;
}

test("links exactly once after a verified Telegram start and merchant confirmation", async () => {
  const admin = await adminPrincipal();
  const tenant = await createTenant(admin, "A");
  const provider = new FixtureProvider(new Map([[TOKEN_A, BOT_A]]));
  const started = await startLink(tenant.merchant, tenant.storeId, TOKEN_A, provider);
  expect(started.deepLink).toContain(BOT_A.username);
  expect(provider.calls("getMe")).toHaveLength(1);
  expect(provider.calls("setWebhook")).toHaveLength(1);

  const connection = await loadConnection(db, started.connectionId);
  if (!connection) throw new Error("Expected connection.");
  expect(connection.status).toBe("linking");
  const secret = webhookSecretFor(connection);
  const startToken = new URL(started.deepLink ?? "").searchParams.get("start");
  if (!startToken) throw new Error("Expected a start token.");

  const candidate = await webhook(
    connection.id,
    secret,
    privateMessage({
      updateId: nextUpdateId(),
      from: "700001",
      username: "seller_one",
      text: `/start ${startToken}`,
    }),
    provider,
  );
  expect(candidate).toBe("processed");
  const afterCandidate = await loadConnection(db, connection.id);
  expect(afterCandidate?.status).toBe("linking");
  const linkingStatus = await getTelegramChannelStatus(db, tenant.merchant, tenant.storeId);
  expect(linkingStatus.connection?.buyerLink).toBeNull();
  const [attempt] = await db
    .select()
    .from(channelLinkAttempts)
    .where(eq(channelLinkAttempts.id, started.attemptId));
  expect(attempt.state).toBe("candidate_recorded");
  expect(attempt.candidateTelegramUserId).toBe("700001");

  const buyerBeforeConfirm = await webhook(
    connection.id,
    secret,
    privateMessage({ updateId: nextUpdateId(), from: "500001", text: "/start" }),
    provider,
  );
  expect(buyerBeforeConfirm).toBe("ignored");
  expect(
    await db.select().from(channelBuyers).where(eq(channelBuyers.connectionId, connection.id)),
  ).toHaveLength(0);

  const confirmed = await confirmTelegramBotLink(db, tenant.merchant, {
    storeId: tenant.storeId,
    connectionId: connection.id,
    attemptId: started.attemptId,
    operationKey: randomUUID(),
  });
  expect(confirmed.status.connection?.status).toBe("active");
  expect(confirmed.status.connection?.linkedTelegramUsername).toBe("seller_one");
  expect(confirmed.status.connection?.buyerLink).toBe(`https://t.me/${BOT_A.username}`);
  const activatedAt = confirmed.status.connection?.activatedAt;

  const replayed = await confirmTelegramBotLink(db, tenant.merchant, {
    storeId: tenant.storeId,
    connectionId: connection.id,
    attemptId: started.attemptId,
    operationKey: randomUUID(),
  });
  expect(replayed.replayed).toBe(true);
  expect(replayed.status.connection?.activatedAt?.getTime()).toBe(activatedAt?.getTime());

  const status = await getTelegramChannelStatus(db, tenant.merchant, tenant.storeId);
  expect(status.connection?.status).toBe("active");
  expect(status.connection?.buyerLink).toBe(`https://t.me/${BOT_A.username}`);
  expect(status.attempt?.state).toBe("confirmed");
  expect(status.attempt?.deepLink).toBeNull();
});

test("recovers a reservation-stage database failure before webhook setup on retry", async () => {
  const admin = await adminPrincipal();
  const tenant = await createTenant(admin, "A");
  const provider = new FixtureProvider(new Map([[TOKEN_A, BOT_A]]));
  await db.execute(sql`create table p03_fail_once (id int primary key, remaining int not null)`);
  await db.execute(sql`insert into p03_fail_once values (1, 1)`);
  await db.execute(sql`
    create function p03_fail_connection_update() returns trigger language plpgsql as $$
    begin
      if new.provider_bot_id is not null and old.provider_bot_id is null then
        if (select remaining from p03_fail_once where id = 1) > 0 then
          update p03_fail_once set remaining = remaining - 1 where id = 1;
          raise exception 'forced p03 database failure';
        end if;
      end if;
      return new;
    end $$;
  `);
  await db.execute(sql`
    create trigger p03_fail_connection_update before update on channel_connections
    for each row execute function p03_fail_connection_update();
  `);
  const operationKey = randomUUID();
  try {
    await expect(
      startTelegramBotLink(db, tenant.merchant, {
        storeId: tenant.storeId,
        botToken: TOKEN_A,
        operationKey,
        appOrigin: ORIGIN,
        provider,
      }),
    ).rejects.toBeTruthy();
  } finally {
    await db.execute(sql`drop trigger p03_fail_connection_update on channel_connections`);
    await db.execute(sql`drop function p03_fail_connection_update()`);
    await db.execute(sql`drop table p03_fail_once`);
  }

  // Reservation occurs before external webhook setup, so zero setWebhook calls
  // occurred before the failed reservation write.
  expect(provider.calls("getMe")).toHaveLength(1);
  expect(provider.calls("setWebhook")).toHaveLength(0);
  const [afterFailure] = await db.select().from(channelLinkAttempts);
  expect(afterFailure.state).toBe("awaiting_telegram");
  const failedConnection = await loadConnection(db, afterFailure.connectionId);
  expect(failedConnection?.providerBotId).toBeNull();
  expect(failedConnection?.providerVerifiedAt).toBeNull();

  const recovered = await startTelegramBotLink(db, tenant.merchant, {
    storeId: tenant.storeId,
    botToken: TOKEN_A,
    operationKey,
    appOrigin: ORIGIN,
    provider,
  });
  expect(recovered.replayed).toBe(true);
  expect(recovered.attemptId).toBe(afterFailure.id);
  expect(provider.calls("getMe")).toHaveLength(2);
  expect(provider.calls("setWebhook")).toHaveLength(1);
  const recoveredConnection = await loadConnection(db, recovered.connectionId);
  expect(recoveredConnection?.providerBotId).toBe(BOT_A.id);
  expect(recoveredConnection?.providerVerifiedAt).not.toBeNull();
  const attempts = await db.select().from(channelLinkAttempts);
  expect(attempts).toHaveLength(1);
});

test("recovers a provider success followed by a database failure on retry", async () => {
  const admin = await adminPrincipal();
  const tenant = await createTenant(admin, "A");
  const provider = new FixtureProvider(new Map([[TOKEN_A, BOT_A]]));
  await db.execute(sql`create table p03_verify_fail_once (id int primary key, remaining int not null)`);
  await db.execute(sql`insert into p03_verify_fail_once values (1, 1)`);
  await db.execute(sql`
    create function p03_fail_connection_verify() returns trigger language plpgsql as $$
    begin
      if new.provider_verified_at is not null and old.provider_verified_at is null then
        if (select remaining from p03_verify_fail_once where id = 1) > 0 then
          update p03_verify_fail_once set remaining = remaining - 1 where id = 1;
          raise exception 'forced p03 completion failure';
        end if;
      end if;
      return new;
    end $$;
  `);
  await db.execute(sql`
    create trigger p03_fail_connection_verify before update on channel_connections
    for each row execute function p03_fail_connection_verify();
  `);
  const operationKey = randomUUID();
  try {
    await expect(
      startTelegramBotLink(db, tenant.merchant, {
        storeId: tenant.storeId,
        botToken: TOKEN_A,
        operationKey,
        appOrigin: ORIGIN,
        provider,
      }),
    ).rejects.toBeTruthy();
  } finally {
    await db.execute(sql`drop trigger p03_fail_connection_verify on channel_connections`);
    await db.execute(sql`drop function p03_fail_connection_verify()`);
    await db.execute(sql`drop table p03_verify_fail_once`);
  }

  expect(provider.calls("getMe")).toHaveLength(1);
  expect(provider.calls("setWebhook")).toHaveLength(1);
  const [afterFailure] = await db.select().from(channelLinkAttempts);
  expect(afterFailure.state).toBe("awaiting_telegram");
  const failedConnection = await loadConnection(db, afterFailure.connectionId);
  expect(failedConnection?.providerBotId).toBe(BOT_A.id);
  expect(failedConnection?.providerVerifiedAt).toBeNull();

  const recovered = await startTelegramBotLink(db, tenant.merchant, {
    storeId: tenant.storeId,
    botToken: TOKEN_A,
    operationKey,
    appOrigin: ORIGIN,
    provider,
  });
  expect(recovered.replayed).toBe(true);
  expect(recovered.attemptId).toBe(afterFailure.id);
  expect(provider.calls("getMe")).toHaveLength(2);
  expect(provider.calls("setWebhook")).toHaveLength(2);
  const recoveredConnection = await loadConnection(db, recovered.connectionId);
  expect(recoveredConnection?.providerVerifiedAt).not.toBeNull();
  const attempts = await db.select().from(channelLinkAttempts);
  expect(attempts).toHaveLength(1);
});

test("rejects expired and ambiguous link attempts inside the write", async () => {
  const admin = await adminPrincipal();
  const tenant = await createTenant(admin, "A");
  const provider = new FixtureProvider(new Map([[TOKEN_A, BOT_A]]));
  const startedAt = new Date("2026-11-29T10:00:00Z");
  const started = await startLink(
    tenant.merchant,
    tenant.storeId,
    TOKEN_A,
    provider,
    startedAt,
  );
  const connection = await loadConnection(db, started.connectionId);
  if (!connection) throw new Error("Expected connection.");
  const secret = webhookSecretFor(connection);
  const startToken = new URL(started.deepLink ?? "").searchParams.get("start");
  if (!startToken) throw new Error("Expected a start token.");

  const expiredOutcome = await webhook(
    connection.id,
    secret,
    privateMessage({
      updateId: nextUpdateId(),
      from: "700001",
      text: `/start ${startToken}`,
    }),
    provider,
    new Date(startedAt.getTime() + 11 * 60 * 1_000),
  );
  expect(expiredOutcome).toBe("processed");
  const [expiredAttempt] = await db
    .select()
    .from(channelLinkAttempts)
    .where(eq(channelLinkAttempts.id, started.attemptId));
  expect(expiredAttempt.state).toBe("expired");
  await expect(
    confirmTelegramBotLink(db, tenant.merchant, {
      storeId: tenant.storeId,
      connectionId: connection.id,
      attemptId: started.attemptId,
      operationKey: randomUUID(),
      now: new Date(startedAt.getTime() + 11 * 60 * 1_000),
    }),
  ).rejects.toMatchObject({ code: "channel_link_expired" });

  const second = await startLink(tenant.merchant, tenant.storeId, TOKEN_A, provider);
  const secondConnection = await loadConnection(db, second.connectionId);
  if (!secondConnection) throw new Error("Expected connection.");
  const secondSecret = webhookSecretFor(secondConnection);
  const secondToken = new URL(second.deepLink ?? "").searchParams.get("start");
  if (!secondToken) throw new Error("Expected a start token.");
  await webhook(
    secondConnection.id,
    secondSecret,
    privateMessage({ updateId: nextUpdateId(), from: "700001", text: `/start ${secondToken}` }),
    provider,
  );
  const ambiguousOutcome = await webhook(
    secondConnection.id,
    secondSecret,
    privateMessage({ updateId: nextUpdateId(), from: "700002", text: `/start ${secondToken}` }),
    provider,
  );
  expect(ambiguousOutcome).toBe("processed");
  const [ambiguousAttempt] = await db
    .select()
    .from(channelLinkAttempts)
    .where(eq(channelLinkAttempts.id, second.attemptId));
  expect(ambiguousAttempt.state).toBe("ambiguous");
  await expect(
    confirmTelegramBotLink(db, tenant.merchant, {
      storeId: tenant.storeId,
      connectionId: secondConnection.id,
      attemptId: second.attemptId,
      operationKey: randomUUID(),
    }),
  ).rejects.toMatchObject({ code: "channel_link_ambiguous" });
  const finalConnection = await loadConnection(db, secondConnection.id);
  expect(finalConnection?.status).toBe("linking");
});

test("isolates two merchants and rejects wrong secrets, bots and non-private chats", async () => {
  const admin = await adminPrincipal();
  const provider = new FixtureProvider(
    new Map([
      [TOKEN_A, BOT_A],
      [TOKEN_B, BOT_B],
    ]),
  );
  const tenantA = await createTenant(admin, "A");
  const tenantB = await createTenant(admin, "B");
  const startedA = await startLink(tenantA.merchant, tenantA.storeId, TOKEN_A, provider);
  const connectionA = await loadConnection(db, startedA.connectionId);
  if (!connectionA) throw new Error("Expected connection A.");
  const secretA = webhookSecretFor(connectionA);
  const tokenA = new URL(startedA.deepLink ?? "").searchParams.get("start");
  if (!tokenA) throw new Error("Expected a start token.");

  await expect(
    webhook(
      connectionA.id,
      "wrong-secret",
      "{not-json",
      provider,
    ),
  ).rejects.toMatchObject({ code: "webhook_unauthorized" });
  expect(provider.calls("sendMessage")).toHaveLength(0);

  const groupOutcome = await webhook(
    connectionA.id,
    secretA,
    privateMessage({
      updateId: nextUpdateId(),
      from: "700001",
      chatType: "group",
      text: `/start ${tokenA}`,
    }),
    provider,
  );
  expect(groupOutcome).toBe("ignored");
  expect(await db.select().from(channelLinkAttempts)).toHaveLength(1);

  const startedB = await startLink(tenantB.merchant, tenantB.storeId, TOKEN_B, provider);
  const connectionB = await loadConnection(db, startedB.connectionId);
  if (!connectionB) throw new Error("Expected connection B.");
  const secretB = webhookSecretFor(connectionB);
  const crossBotOutcome = await webhook(
    connectionB.id,
    secretB,
    privateMessage({ updateId: nextUpdateId(), from: "700002", text: `/start ${tokenA}` }),
    provider,
  );
  expect(crossBotOutcome).toBe("ignored");
  const [attemptB] = await db
    .select()
    .from(channelLinkAttempts)
    .where(eq(channelLinkAttempts.id, startedB.attemptId));
  expect(attemptB.state).toBe("awaiting_telegram");

  const webhooksBefore = provider.state.webhooks.length;
  await expect(
    startLink(tenantB.merchant, tenantB.storeId, TOKEN_A, provider),
  ).rejects.toMatchObject({ code: "channel_bot_taken" });
  expect(provider.state.webhooks).toHaveLength(webhooksBefore);

  await expect(
    confirmTelegramBotLink(db, tenantA.merchant, {
      storeId: tenantB.storeId,
      connectionId: connectionB.id,
      attemptId: startedB.attemptId,
      operationKey: randomUUID(),
    }),
  ).rejects.toMatchObject({ code: "forbidden" });
});

test("browses categories, searches, paginates, switches locale and reconciles messages", async () => {
  const admin = await adminPrincipal();
  const provider = new FixtureProvider(new Map([[TOKEN_A, BOT_A]]));
  const tenant = await activeTenant(admin, "A", TOKEN_A, BOT_A, provider);
  const tea = await addCategory(tenant.merchant, tenant.storeId, "tea", "شاي", "Tea");
  const other = await addCategory(tenant.merchant, tenant.storeId, "other", "أخرى", "Other");
  for (let index = 1; index <= 7; index += 1) {
    await addProduct(tenant.merchant, tenant.storeId, tea.id, {
      slug: `tea-${index}`,
      nameAr: `شاي ${index}`,
      nameEn: `Tea ${index}`,
      descriptionEn: index === 1 ? "Alpha blend" : `Tea number ${index}`,
    });
  }
  const media = await uploadMedia(db, tenant.merchant, {
    storeId: tenant.storeId,
    kind: "product_image",
    contentType: "image/png",
    filename: "tea.png",
    dataBase64: PNG,
    operationKey: randomUUID(),
  });
  const imageProduct = await addProduct(tenant.merchant, tenant.storeId, tea.id, {
    slug: "tea-photo",
    nameAr: "شاي بصورة",
    nameEn: "Photo tea",
    imageMediaId: media.id,
    priceMinor: 15_000,
  });
  await addProduct(tenant.merchant, tenant.storeId, other.id, {
    slug: "other-one",
    nameAr: "منتج آخر",
    nameEn: "Other product",
  });

  const buyerId = "500001";
  const home = await webhook(
    tenant.connectionId,
    tenant.secret,
    privateMessage({
      updateId: nextUpdateId(),
      from: buyerId,
      username: "buyer_one",
      text: "/start",
    }),
    provider,
  );
  expect(home).toBe("processed");
  const { buyer, session: homeSession } = await buyerSession(tenant.connectionId, buyerId);
  expect(buyer.username).toBe("buyer_one");
  expect(homeSession.view).toBe("home");
  const homeMessage = provider.message(homeSession.activeMessageId!);
  expect(homeMessage?.text).toContain("Store A");
  expect(homeMessage?.keyboard?.flat().map((button) => button.text)).toContain("🗂️ Categories");

  await webhook(
    tenant.connectionId,
    tenant.secret,
    privateMessage({
      updateId: nextUpdateId(),
      from: buyerId,
      username: "buyer_renamed",
      text: "/browse",
    }),
    provider,
  );
  const buyerRows = await db
    .select()
    .from(channelBuyers)
    .where(eq(channelBuyers.connectionId, tenant.connectionId));
  expect(buyerRows).toHaveLength(1);
  expect(buyerRows[0].username).toBe("buyer_renamed");

  const { session: browseSession } = await buyerSession(tenant.connectionId, buyerId);
  expect(browseSession.view).toBe("results");
  const firstPage = provider.message(browseSession.activeMessageId!);
  expect(firstPage?.keyboard?.flat().some((button) => button.text.startsWith("Other product · 🏷️ "))).toBe(true);
  const nextData = callbackButton(provider, browseSession.activeMessageId!, (text) => text === "Next");
  await webhook(
    tenant.connectionId,
    tenant.secret,
    callbackQuery({
      updateId: nextUpdateId(),
      from: buyerId,
      messageId: browseSession.activeMessageId!,
      data: nextData,
    }),
    provider,
  );
  const { session: secondPageSession } = await buyerSession(tenant.connectionId, buyerId);
  expect(secondPageSession.cursorStack).toHaveLength(1);
  expect(provider.message(secondPageSession.activeMessageId!)?.keyboard?.flat().some((button) => button.text.startsWith("Tea 1 · 🏷️ "))).toBe(true);
  const cartData = callbackButton(provider, secondPageSession.activeMessageId!, (text) => text === "Cart");
  expect(await webhook(tenant.connectionId, tenant.secret, callbackQuery({
    updateId: nextUpdateId(),
    from: buyerId,
    messageId: secondPageSession.activeMessageId!,
    data: cartData,
  }), provider)).toBe("processed");
  const { session: cartSession } = await buyerSession(tenant.connectionId, buyerId);
  expect(cartSession.view).toBe("cart");
  const resumeData = callbackButton(provider, cartSession.activeMessageId!, (text) => text === "Continue shopping");
  expect(await webhook(tenant.connectionId, tenant.secret, callbackQuery({
    updateId: nextUpdateId(),
    from: buyerId,
    messageId: cartSession.activeMessageId!,
    data: resumeData,
  }), provider)).toBe("processed");
  expect(await webhook(tenant.connectionId, tenant.secret, privateMessage({
    updateId: nextUpdateId(),
    from: buyerId,
    text: "/simple",
  }), provider)).toBe("processed");
  const { session: resumedSession } = await buyerSession(tenant.connectionId, buyerId);
  expect(resumedSession.view).toBe("results");
  expect(resumedSession.cursorStack).toEqual(secondPageSession.cursorStack);
  expect(resumedSession.simpleView).toBe(true);
  expect(provider.message(resumedSession.activeMessageId!)?.keyboard?.flat().some((button) => button.text.startsWith("Tea 1 · 🏷️ "))).toBe(true);

  const previousData = callbackButton(
    provider,
    resumedSession.activeMessageId!,
    (text) => text === "Previous",
  );
  await webhook(
    tenant.connectionId,
    tenant.secret,
    callbackQuery({
      updateId: nextUpdateId(),
      from: buyerId,
      messageId: resumedSession.activeMessageId!,
      data: previousData,
    }),
    provider,
  );
  const { session: firstPageAgain } = await buyerSession(tenant.connectionId, buyerId);
  expect(firstPageAgain.cursorStack).toHaveLength(0);

  const categoryData = callbackButton(
    provider,
    firstPageAgain.activeMessageId!,
    (text) => text === "Home",
  );
  expect(categoryData).toContain("h:");
  await webhook(
    tenant.connectionId,
    tenant.secret,
    callbackQuery({
      updateId: nextUpdateId(),
      from: buyerId,
      messageId: firstPageAgain.activeMessageId!,
      data: categoryData,
    }),
    provider,
  );
  const { session: afterHome } = await buyerSession(tenant.connectionId, buyerId);
  expect(afterHome.view).toBe("home");
  expect(await clickButton(tenant, provider, buyerId, afterHome.activeMessageId!, (text) => text === "Categories")).toBe("processed");
  const { session: categorySession } = await buyerSession(tenant.connectionId, buyerId);
  expect(categorySession.view).toBe("categories");
  const teaData = callbackButton(provider, categorySession.activeMessageId!, (text) => text === "Tea");
  await webhook(
    tenant.connectionId,
    tenant.secret,
    callbackQuery({
      updateId: nextUpdateId(),
      from: buyerId,
      messageId: categorySession.activeMessageId!,
      data: teaData,
    }),
    provider,
  );
  const { session: teaSession } = await buyerSession(tenant.connectionId, buyerId);
  expect(teaSession.view).toBe("results");
  expect(teaSession.categoryId).toBe(tea.id);
  const teaMessage = provider.message(teaSession.activeMessageId!);
  expect(teaMessage?.text).toContain("Tea");

  const searchData = callbackButton(provider, teaSession.activeMessageId!, (text) => text === "Search");
  await webhook(
    tenant.connectionId,
    tenant.secret,
    callbackQuery({
      updateId: nextUpdateId(),
      from: buyerId,
      messageId: teaSession.activeMessageId!,
      data: searchData,
    }),
    provider,
  );
  const { session: promptSession } = await buyerSession(tenant.connectionId, buyerId);
  expect(promptSession.inputState).toBe("search");
  const promptId = promptSession.promptMessageId;
  expect(promptId).toBeTruthy();
  await webhook(
    tenant.connectionId,
    tenant.secret,
    privateMessage({ updateId: nextUpdateId(), from: buyerId, text: "Alpha" }),
    provider,
  );
  const { session: searchSession } = await buyerSession(tenant.connectionId, buyerId);
  expect(searchSession.view).toBe("results");
  expect(searchSession.searchQuery).toBe("Alpha");
  expect(provider.message(promptId!)?.deleted).toBe(true);
  const searchMessage = provider.message(searchSession.activeMessageId!);
  expect(searchMessage?.keyboard?.flat().some((button) => button.text.startsWith("Tea 1 · 🏷️ "))).toBe(true);
  expect(searchMessage?.text).not.toContain("Other product");

  expect(await clickButton(tenant, provider, buyerId, searchSession.activeMessageId!, (text) => text === "Languages")).toBe("processed");
  const { session: languageSession } = await buyerSession(tenant.connectionId, buyerId);
  expect(languageSession.view).toBe("languages");
  expect(await clickButton(tenant, provider, buyerId, languageSession.activeMessageId!, (text) => text === "العربية")).toBe("processed");
  const { session: arabicSession } = await buyerSession(tenant.connectionId, buyerId);
  expect(arabicSession.locale).toBe("ar");
  expect(provider.message(arabicSession.activeMessageId!)?.text).toContain("نتائج البحث");

  const searchDataAr = callbackButton(
    provider,
    arabicSession.activeMessageId!,
    (text) => text === "بحث",
  );
  await webhook(
    tenant.connectionId,
    tenant.secret,
    callbackQuery({
      updateId: nextUpdateId(),
      from: buyerId,
      messageId: arabicSession.activeMessageId!,
      data: searchDataAr,
    }),
    provider,
  );
  await webhook(
    tenant.connectionId,
    tenant.secret,
    privateMessage({ updateId: nextUpdateId(), from: buyerId, text: "Photo" }),
    provider,
  );
  const { session: photoSearch } = await buyerSession(tenant.connectionId, buyerId);
  const imageData = callbackButton(
    provider,
    photoSearch.activeMessageId!,
    (text) => text.includes("بصورة"),
  );
  await webhook(
    tenant.connectionId,
    tenant.secret,
    callbackQuery({
      updateId: nextUpdateId(),
      from: buyerId,
      messageId: photoSearch.activeMessageId!,
      data: imageData,
    }),
    provider,
  );
  const { session: productSession } = await buyerSession(tenant.connectionId, buyerId);
  const productMessage = provider.message(productSession.activeMessageId!);
  if (!productMessage) throw new Error("Expected product message.");
  expect(productSession.view).toBe("product");
  expect(productMessage.photoUrl).toContain(`/api/media/${media.id}`);
  expect(productMessage.text).toContain("شاي بصورة");
  const askData = callbackButton(provider, productMessage.id, (text) => text === "اسأل البائع");
  await webhook(
    tenant.connectionId,
    tenant.secret,
    callbackQuery({
      updateId: nextUpdateId(),
      from: buyerId,
      messageId: productMessage.id,
      data: askData,
    }),
    provider,
  );
  const { session: askSession } = await buyerSession(tenant.connectionId, buyerId);
  expect(askSession.inputState).toBe("ask_seller");
  const askPromptId = askSession.promptMessageId;
  await webhook(
    tenant.connectionId,
    tenant.secret,
    privateMessage({ updateId: nextUpdateId(), from: buyerId, media: true }),
    provider,
  );
  expect(await db.select().from(channelInquiries)).toHaveLength(0);
  expect(provider.lastMessageFor(buyerId)?.text).toContain("أرسل سؤالك");

  await webhook(
    tenant.connectionId,
    tenant.secret,
    privateMessage({
      updateId: nextUpdateId(),
      from: buyerId,
      username: "buyer_renamed",
      text: "Is this tea available today?",
    }),
    provider,
  );
  const [inquiry] = await db.select().from(channelInquiries);
  expect(inquiry.status).toBe("sent");
  expect(inquiry.question).toBe("Is this tea available today?");
  expect(inquiry.buyerUsername).toBe("buyer_renamed");
  const sellerMessage = provider.lastMessageFor("700001");
  expect(sellerMessage?.text).toContain("سؤال جديد من عميل");
  expect(sellerMessage?.text).toContain("شاي بصورة");
  expect(sellerMessage?.text).toContain("@buyer_renamed");
  expect(provider.lastMessageFor(buyerId)?.text).toContain("أرسلنا سؤالك");
  expect(provider.message(askPromptId!)?.deleted).toBe(true);

  const backData = callbackButton(provider, productMessage.id, (text) => text === "رجوع");
  await webhook(
    tenant.connectionId,
    tenant.secret,
    callbackQuery({
      updateId: nextUpdateId(),
      from: buyerId,
      messageId: productMessage.id,
      data: backData,
    }),
    provider,
  );
  const { session: backSession } = await buyerSession(tenant.connectionId, buyerId);
  expect(backSession.view).toBe("results");

  const staleId = productMessage.id;
  const beforeStale = await buyerSession(tenant.connectionId, buyerId);
  const staleData = callbackButton(provider, staleId, (text) => text === "الرئيسية");
  const staleOutcome = await webhook(
    tenant.connectionId,
    tenant.secret,
    callbackQuery({
      updateId: nextUpdateId(),
      from: buyerId,
      messageId: staleId,
      data: staleData,
    }),
    provider,
  );
  expect(staleOutcome).toBe("processed");
  const { session: afterStale } = await buyerSession(tenant.connectionId, buyerId);
  expect(afterStale.navigationRevision).toBe(beforeStale.session.navigationRevision);
  expect(provider.calls("answerCallbackQuery").at(-1)?.text).toContain("تم تحديث");

  const activeBeforeDelete = afterStale.activeMessageId!;
  const deletedMessage = provider.message(activeBeforeDelete);
  if (!deletedMessage) throw new Error("Expected active message.");
  deletedMessage.deleted = true;
  const deleteTestData = callbackButton(provider, activeBeforeDelete, (text) => text === "الرئيسية");
  await webhook(
    tenant.connectionId,
    tenant.secret,
    callbackQuery({
      updateId: nextUpdateId(),
      from: buyerId,
      messageId: activeBeforeDelete,
      data: deleteTestData,
    }),
    provider,
  );
  const { session: afterDelete } = await buyerSession(tenant.connectionId, buyerId);
  expect(afterDelete.activeMessageId).not.toBe(activeBeforeDelete);

  provider.queueFailure("editMessageText", "ambiguous");
  const retryUpdate = nextUpdateId();
  const ambiguous = await webhook(
    tenant.connectionId,
    tenant.secret,
    privateMessage({ updateId: retryUpdate, from: buyerId, text: "/browse" }),
    provider,
  );
  expect(ambiguous).toBe("retry");
  const [failedUpdate] = await db
    .select()
    .from(channelUpdates)
    .where(
      and(
        eq(channelUpdates.connectionId, tenant.connectionId),
        eq(channelUpdates.updateId, retryUpdate),
      ),
    );
  expect(failedUpdate.status).toBe("failed");
  const restarted = new FixtureProvider(new Map([[TOKEN_A, BOT_A]]), provider.state);
  const retried = await webhook(
    tenant.connectionId,
    tenant.secret,
    privateMessage({ updateId: retryUpdate, from: buyerId, text: "/browse" }),
    restarted,
  );
  expect(retried).toBe("processed");
  const [processedUpdate] = await db
    .select()
    .from(channelUpdates)
    .where(
      and(
        eq(channelUpdates.connectionId, tenant.connectionId),
        eq(channelUpdates.updateId, retryUpdate),
      ),
    );
  expect(processedUpdate.status).toBe("processed");
  expect(processedUpdate.attempts).toBe(2);

  const common = await getBuyerCatalog(db, tenant.storeId, { locale: "en", limit: 50 });
  expect(common.items.map((item) => item.id)).toContain(imageProduct.id);
});

test("replies below a new /start and keeps one active storefront when Telegram retries", async () => {
  const admin = await adminPrincipal();
  const provider = new FixtureProvider(new Map([[TOKEN_A, BOT_A]]));
  const tenant = await activeTenant(admin, "A", TOKEN_A, BOT_A, provider);
  const buyerId = "500001";
  const first = privateMessage({ updateId: nextUpdateId(), messageId: 10, from: buyerId, text: "/start" });
  expect(await webhook(tenant.connectionId, tenant.secret, first, provider)).toBe("processed");
  const { session: firstSession } = await buyerSession(tenant.connectionId, buyerId);
  const oldMessageId = firstSession.activeMessageId!;
  const newCommandId = oldMessageId + 1;
  provider.state.nextMessageId = newCommandId + 1;
  const second = privateMessage({ updateId: nextUpdateId(), messageId: newCommandId, from: buyerId, text: "/start" });

  provider.queueFailure("sendMessage", "provider_unavailable");
  expect(await webhook(tenant.connectionId, tenant.secret, second, provider)).toBe("retry");
  expect(provider.message(oldMessageId)?.deleted).toBe(false);
  expect((await buyerSession(tenant.connectionId, buyerId)).session.activeMessageId).toBe(oldMessageId);

  expect(await webhook(tenant.connectionId, tenant.secret, second, provider)).toBe("processed");
  const { session: secondSession } = await buyerSession(tenant.connectionId, buyerId);
  const newMessageId = secondSession.activeMessageId!;
  expect(newMessageId).toBeGreaterThan(newCommandId);
  expect(provider.message(oldMessageId)?.deleted).toBe(true);
  expect(await webhook(tenant.connectionId, tenant.secret, second, provider)).toBe("duplicate");

  expect(await clickButton(tenant, provider, buyerId, newMessageId, (text) => text === "All products")).toBe("processed");
  const { session: browseSession } = await buyerSession(tenant.connectionId, buyerId);
  expect(browseSession.view).toBe("results");
  expect(browseSession.activeMessageId).toBe(newMessageId);
  const active = [...provider.state.messages.values()].filter((message) => message.chatId === buyerId && !message.deleted);
  expect(active.map((message) => message.id)).toEqual([newMessageId]);
});

test("persists dedupe and private-chat filtering across handler restarts", async () => {
  const admin = await adminPrincipal();
  const provider = new FixtureProvider(new Map([[TOKEN_A, BOT_A]]));
  const tenant = await activeTenant(admin, "A", TOKEN_A, BOT_A, provider);
  const updateId = nextUpdateId();
  const raw = privateMessage({
    updateId,
    from: "500001",
    username: "buyer_one",
    text: "/start",
  });
  expect(await webhook(tenant.connectionId, tenant.secret, raw, provider)).toBe("processed");
  const sentBeforeDuplicate = provider.calls("sendMessage").length;
  const restart = new FixtureProvider(new Map([[TOKEN_A, BOT_A]]), provider.state);
  expect(await webhook(tenant.connectionId, tenant.secret, raw, restart)).toBe("duplicate");
  expect(provider.calls("sendMessage")).toHaveLength(sentBeforeDuplicate);

  const group = await webhook(
    tenant.connectionId,
    tenant.secret,
    privateMessage({
      updateId: nextUpdateId(),
      from: "500001",
      chatType: "group",
      text: "/browse",
    }),
    restart,
  );
  expect(group).toBe("ignored");
  expect(provider.calls("sendMessage")).toHaveLength(sentBeforeDuplicate);
});


test("webhook and link routes enforce the secret, body bound and approval gate", async () => {
  const admin = await adminPrincipal();
  const provider = new FixtureProvider(new Map([[TOKEN_A, BOT_A]]));
  const tenant = await activeTenant(admin, "A", TOKEN_A, BOT_A, provider);
  const url = `http://localhost/api/channels/telegram/${tenant.connectionId}/webhook`;
  const wrongSecret = await webhookRoute(
    new NextRequest(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-telegram-bot-api-secret-token": "wrong-secret",
      },
      body: "{not-json",
    }),
    { params: Promise.resolve({ connectionId: tenant.connectionId }) },
  );
  expect(wrongSecret.status).toBe(401);
  expect(await wrongSecret.json()).toEqual({ error: { code: "webhook_unauthorized" } });

  const malformed = await webhookRoute(
    new NextRequest(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-telegram-bot-api-secret-token": tenant.secret,
      },
      body: "{not-json",
    }),
    { params: Promise.resolve({ connectionId: tenant.connectionId }) },
  );
  expect(malformed.status).toBe(400);
  expect(await malformed.json()).toEqual({ error: { code: "webhook_invalid" } });

  const oversized = await webhookRoute(
    new NextRequest(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-telegram-bot-api-secret-token": tenant.secret,
      },
      body: "x".repeat(64 * 1_024 + 10),
    }),
    { params: Promise.resolve({ connectionId: tenant.connectionId }) },
  );
  expect(oversized.status).toBe(400);

  const previous = process.env.TELEGRAM_LINKING_APPROVED;
  delete process.env.TELEGRAM_LINKING_APPROVED;
  try {
    const disabled = await startRoute(
      new NextRequest(`http://localhost/api/stores/${tenant.storeId}/channel/telegram/link`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: "http://localhost" },
        body: JSON.stringify({ botToken: TOKEN_A, operationKey: randomUUID() }),
      }),
      { params: Promise.resolve({ storeId: tenant.storeId }) },
    );
    expect(disabled.status).toBe(503);
    expect(await disabled.json()).toEqual({ error: { code: "linking_disabled" } });
  } finally {
    if (previous === undefined) delete process.env.TELEGRAM_LINKING_APPROVED;
    else process.env.TELEGRAM_LINKING_APPROVED = previous;
  }
});

test("does not replace an existing external bot webhook", async () => {
  const admin = await adminPrincipal();
  const tenant = await createTenant(admin, "external");
  const provider = new FixtureProvider(new Map([[TOKEN_A, BOT_A]]));
  provider.state.webhooks.push({
    token: TOKEN_A,
    url: "https://external.example/webhook",
    secretToken: "fixture",
  });

  await expect(startLink(tenant.merchant, tenant.storeId, TOKEN_A, provider))
    .rejects.toMatchObject({ code: "channel_webhook_conflict" });
  expect(provider.calls("setWebhook")).toHaveLength(0);
});

async function checkoutTenant(
  admin: Principal,
  provider: FixtureProvider,
  input: {
    priceMinor?: number;
    onHand?: number;
    wallet?: boolean;
    channel?: { suffix: string; token: string; bot: TelegramBotIdentity };
  } = {},
) {
  const channel = input.channel ?? { suffix: "A", token: TOKEN_A, bot: BOT_A };
  const tenant = await activeTenant(admin, channel.suffix, channel.token, channel.bot, provider);
  if (input.wallet) {
    await updateManualWalletSettings(db, tenant.merchant, {
      storeId: tenant.storeId,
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
  const category = await addCategory(tenant.merchant, tenant.storeId, "tea", "شاي", "Tea");
  const product = await addProduct(tenant.merchant, tenant.storeId, category.id, {
    slug: "classic-tea",
    nameAr: "شاي كلاسيك",
    nameEn: "Classic tea",
    priceMinor: input.priceMinor ?? 12_500,
    onHand: input.onHand ?? 1,
  });
  const zone = await createShippingZone(db, tenant.merchant, {
    storeId: tenant.storeId,
    nameAr: "القاهرة",
    nameEn: "Cairo",
    feeMinor: 2_500,
    enabled: true,
    operationKey: randomUUID(),
  });
  // New stores default to free shipping; the checkout suite needs the
  // buyer-selection area mode.
  await switchPricingMode(db, tenant.merchant, tenant.storeId, "area");
  return { ...tenant, category, product, zone };
}

async function setStorefrontLabels(
  tenant: { storeId: string; merchant: Principal },
  labels: unknown,
) {
  const { settings } = await getStoreSettings(db, tenant.merchant, tenant.storeId);
  return updateStoreSettings(db, tenant.merchant, {
    storeId: tenant.storeId,
    nameAr: settings.nameAr,
    nameEn: settings.nameEn,
    greetingAr: settings.greetingAr,
    greetingEn: settings.greetingEn,
    supportPhone: settings.supportPhone,
    defaultLocale: settings.defaultLocale,
    currency: settings.currency,
    storefrontLabelOverrides: labels,
    expectedRevision: settings.settingsRevision,
    operationKey: randomUUID(),
  });
}

async function setMerchantDisplayMode(
  tenant: { storeId: string; merchant: Principal },
  mode: "classic" | "smart",
) {
  const { settings } = await getStoreSettings(db, tenant.merchant, tenant.storeId);
  await updateStoreSettings(db, tenant.merchant, {
    storeId: tenant.storeId,
    nameAr: settings.nameAr,
    nameEn: settings.nameEn,
    greetingAr: settings.greetingAr,
    greetingEn: settings.greetingEn,
    supportPhone: settings.supportPhone,
    defaultLocale: settings.defaultLocale,
    currency: settings.currency,
    telegramStorefrontMode: mode,
    expectedRevision: settings.settingsRevision,
    operationKey: randomUUID(),
  });
}

async function allowPilot(tenant: Parameters<typeof setMerchantDisplayMode>[0]) {
  vi.stubEnv("TELEGRAM_STOREFRONT_PILOT_BOT_IDS", BOT_A.id);
  await setMerchantDisplayMode(tenant, "smart");
}

async function sendText(
  tenant: { connectionId: string; secret: string },
  provider: FixtureProvider,
  from: string,
  text: string,
) {
  return webhook(
    tenant.connectionId,
    tenant.secret,
    privateMessage({ updateId: nextUpdateId(), messageId: provider.state.nextMessageId++, from, text }),
    provider,
  );
}

async function clickButton(
  tenant: { connectionId: string; secret: string },
  provider: FixtureProvider,
  from: string,
  messageId: number,
  predicate: (text: string) => boolean,
) {
  const data = callbackButton(provider, messageId, predicate);
  return webhook(
    tenant.connectionId,
    tenant.secret,
    callbackQuery({ updateId: nextUpdateId(), from, messageId, data }),
    provider,
  );
}

function quantityQuery(input: {
  from: string;
  messageId: number;
  revision: number;
  priceMinor: number;
  quantity: number;
}) {
  return JSON.stringify({
    update_id: nextUpdateId(),
    widget_query: {
      id: "quantity-fixture",
      from: { id: Number(input.from), first_name: "Buyer", is_bot: false },
      chat: { id: Number(input.from), type: "private" },
      message_id: input.messageId,
      data: `set:${input.revision}:${input.priceMinor}:${input.quantity}`,
    },
  });
}

async function openQuantityWidget(
  tenant: { connectionId: string; secret: string; product: { id: string } },
  provider: FixtureProvider,
  from = "500001",
) {
  expect(
    await sendText(tenant, provider, from, `/start p_${tenant.product.id}`),
  ).toBe("processed");
  const { session: product } = await buyerSession(tenant.connectionId, from);
  expect(
    await clickButton(tenant, provider, from, product.activeMessageId!, (label) =>
      label === "Choose quantity",
    ),
  ).toBe("processed");
  const { session: widget } = await buyerSession(tenant.connectionId, from);
  return { product, widget };
}

async function enablePickup(
  tenant: { storeId: string; merchant: Principal },
  input: { name?: "required" | "optional" | "hidden"; phone?: "required" | "optional" | "hidden" } = {},
) {
  return switchToPickup(db, tenant.merchant, tenant.storeId, {
    pickupInstructionsAr: "الاستلام من فرع وسط البلد يوميًا من ١٠ إلى ٦.",
    pickupInstructionsEn: "Pick up from the downtown branch daily from 10 to 6.",
    pickupCustomerNameRequirement: input.name,
    pickupCustomerPhoneRequirement: input.phone,
  });
}

async function finishPickupCheckout(
  tenant: { connectionId: string; secret: string },
  provider: FixtureProvider,
  buyerId: string,
  input: { name?: string; phone?: string } = {},
) {
  const { session } = await buyerSession(tenant.connectionId, buyerId);
  expect(session.view).toBe("cart");
  expect(
    await clickButton(tenant, provider, buyerId, session.activeMessageId!, (text) => text === "Continue to checkout"),
  ).toBe("processed");
  let buyer = await buyerSession(tenant.connectionId, buyerId);
  expect(buyer.session.checkoutStep).toBe("name");
  expect(await sendText(tenant, provider, buyerId, input.name ?? "Pickup Buyer")).toBe("processed");
  buyer = await buyerSession(tenant.connectionId, buyerId);
  expect(buyer.session.checkoutStep).toBe("phone");
  expect(await sendText(tenant, provider, buyerId, input.phone ?? "+201000000001")).toBe("processed");
  buyer = await buyerSession(tenant.connectionId, buyerId);
  expect(buyer.session.checkoutStep).toBe("review");
  const review = provider.message(buyer.session.activeMessageId!);
  expect(review?.text).toContain("Fulfillment: Store pickup");
  expect(review?.text).toContain("Pick up from the downtown branch daily from 10 to 6.");
  expect(review?.text).not.toContain("Shipping:");
  expect(review?.text).not.toContain("12 Nile Street");
  const confirmData = callbackButton(provider, buyer.session.activeMessageId!, (text) =>
    text.includes("Confirm order"),
  );
  return { buyerId: buyer.buyer.id, reviewMessageId: buyer.session.activeMessageId!, confirmData };
}

test("offers an explicit skip for optional pickup fields and hides the hidden phone", async () => {
  const admin = await adminPrincipal();
  const provider = new FixtureProvider(new Map([[TOKEN_A, BOT_A]]));
  const tenant = await checkoutTenant(admin, provider, { wallet: true, onHand: 2 });
  await enablePickup(tenant, { name: "optional", phone: "hidden" });
  const buyerId = "500001";
  expect(await sendText(tenant, provider, buyerId, `/start p_${tenant.product.id}`)).toBe("processed");
  expect(await clickButton(tenant, provider, buyerId, (await buyerSession(tenant.connectionId, buyerId)).session.activeMessageId!, (text) => text === "Add to your cart")).toBe("processed");
  expect(await clickButton(tenant, provider, buyerId, (await buyerSession(tenant.connectionId, buyerId)).session.activeMessageId!, (text) => text.startsWith("Continue to cart ("))).toBe("processed");
  expect(await clickButton(tenant, provider, buyerId, (await buyerSession(tenant.connectionId, buyerId)).session.activeMessageId!, (text) => text === "Continue to checkout")).toBe("processed");
  const nameStep = (await buyerSession(tenant.connectionId, buyerId)).session;
  expect(nameStep.checkoutStep).toBe("name");
  expect(provider.message(nameStep.activeMessageId!)?.keyboard?.flat().map((button) => button.text)).toContain("Skip");
  expect(await clickButton(tenant, provider, buyerId, nameStep.activeMessageId!, (text) => text === "Skip")).toBe("processed");
  const review = (await buyerSession(tenant.connectionId, buyerId)).session;
  expect(review.checkoutStep).toBe("review");
  expect(provider.message(review.activeMessageId!)?.text).toContain("Name: Skipped");
  expect(provider.message(review.activeMessageId!)?.text).not.toContain("Phone:");
  const confirmData = callbackButton(provider, review.activeMessageId!, (text) => text.includes("Confirm order"));
  expect(await webhook(tenant.connectionId, tenant.secret, callbackQuery({
    updateId: nextUpdateId(),
    from: buyerId,
    messageId: review.activeMessageId!,
    data: confirmData,
  }), provider)).toBe("processed");
  const [order] = await db
    .select()
    .from(orders)
    .where(and(eq(orders.storeId, tenant.storeId), eq(orders.buyerId, review.buyerId)));
  expect(order).toMatchObject({ customerName: null, customerPhone: null });
});

test("returns to a newly required pickup field when confirming an old review", async () => {
  const provider = new FixtureProvider(new Map([[TOKEN_A, BOT_A]]));
  const tenant = await checkoutTenant(await adminPrincipal(), provider, { wallet: true, onHand: 2 });
  const from = "500001";
  const session = async () => (await buyerSession(tenant.connectionId, from)).session;
  const click = async (matches: (text: string) => boolean) =>
    clickButton(tenant, provider, from, (await session()).activeMessageId!, matches);

  await enablePickup(tenant, { name: "hidden", phone: "hidden" });
  expect(await sendText(tenant, provider, from, `/start p_${tenant.product.id}`)).toBe("processed");
  expect(await click((text) => text === "Add to your cart")).toBe("processed");
  expect(await click((text) => text.startsWith("Continue to cart ("))).toBe("processed");
  expect(await click((text) => text === "Continue to checkout")).toBe("processed");
  expect((await session()).checkoutStep).toBe("review");

  await enablePickup(tenant, { name: "required", phone: "hidden" });
  expect(await click((text) => text.includes("Confirm order"))).toBe("processed");
  expect((await session()).checkoutStep).toBe("name");
  expect(await sendText(tenant, provider, from, "Pickup Buyer")).toBe("processed");
  expect((await session()).checkoutStep).toBe("review");
  expect(await db.select().from(orders).where(eq(orders.storeId, tenant.storeId))).toHaveLength(0);
});

test.each(["text", "skip"] as const)("continues delivery when the name is hidden during an open prompt (%s)", async (input) => {
  const provider = new FixtureProvider(new Map([[TOKEN_A, BOT_A]]));
  const tenant = await checkoutTenant(await adminPrincipal(), provider);
  const from = "500001";
  const session = async () => (await buyerSession(tenant.connectionId, from)).session;
  const click = async (matches: (text: string) => boolean) =>
    clickButton(tenant, provider, from, (await session()).activeMessageId!, matches);
  async function saveNameRequirement(requirement: "optional" | "hidden") {
    const { settings } = await getStoreSettings(db, tenant.merchant, tenant.storeId);
    await updateSalesProcessSettings(db, tenant.merchant, {
      storeId: tenant.storeId,
      deliveryCustomerNameRequirement: requirement,
      quantitySelectionEnabled: settings.quantitySelectionEnabled,
      expectedRevision: settings.settingsRevision,
      operationKey: randomUUID(),
    });
  }

  await saveNameRequirement("optional");
  expect(await sendText(tenant, provider, from, `/start p_${tenant.product.id}`)).toBe("processed");
  expect(await click((text) => text === "Add to your cart")).toBe("processed");
  expect(await click((text) => text.startsWith("Continue to cart ("))).toBe("processed");
  expect(await click((text) => text === "Continue to checkout")).toBe("processed");
  expect(await click((text) => text.includes("Cairo"))).toBe("processed");
  expect((await session()).checkoutStep).toBe("address");
  expect(await sendText(tenant, provider, from, "12 Nile Street, Cairo")).toBe("processed");
  expect((await session()).checkoutStep).toBe("name");

  await saveNameRequirement("hidden");
  const result = input === "text"
    ? await sendText(tenant, provider, from, "Old Name Prompt")
    : await click((text) => text === "Skip");
  expect(result).toBe("processed");
  const next = await session();
  expect(next.checkoutStep).toBe("phone");
  const cart = await getBuyerCart(db, { storeId: tenant.storeId, buyerId: next.buyerId });
  expect(cart.cart).toMatchObject({ customerName: null, customerNameSkipped: false, zoneId: tenant.zone.id });
  expect(cart.items).toHaveLength(1);
});

test("completes Classic and Smart pickup checkout without delivery fields and returns to Classic", async () => {
  const previousFlag = process.env.TELEGRAM_RICH_STOREFRONT_ENABLED;
  process.env.TELEGRAM_RICH_STOREFRONT_ENABLED = "true";
  try {
    const admin = await adminPrincipal();
    const provider = new FixtureProvider(new Map([[TOKEN_A, BOT_A]]));
    const tenant = await checkoutTenant(admin, provider, { wallet: true, onHand: 5 });
    await enablePickup(tenant);

    expect(await sendText(tenant, provider, "500001", `/start p_${tenant.product.id}`)).toBe("processed");
    expect(await clickButton(tenant, provider, "500001", (await buyerSession(tenant.connectionId, "500001")).session.activeMessageId!, (text) => text === "Add to your cart")).toBe("processed");
    expect(
      await clickButton(tenant, provider, "500001", (await buyerSession(tenant.connectionId, "500001")).session.activeMessageId!, (text) => text.startsWith("Continue to cart (")),
    ).toBe("processed");
    const classic = await finishPickupCheckout(tenant, provider, "500001");
    expect(await webhook(tenant.connectionId, tenant.secret, callbackQuery({
      updateId: nextUpdateId(),
      from: "500001",
      messageId: classic.reviewMessageId,
      data: classic.confirmData,
    }), provider)).toBe("processed");
    const [classicOrder] = await db
      .select()
      .from(orders)
      .where(and(eq(orders.storeId, tenant.storeId), eq(orders.buyerId, classic.buyerId)));
    expect(classicOrder).toMatchObject({
      fulfillmentMethod: "pickup",
      addressText: null,
      zoneId: null,
      shippingFeeMinor: 0,
      totalMinor: 12_500,
    });

    await allowPilot(tenant);
    expect(await sendText(tenant, provider, "500002", `/start p_${tenant.product.id}`)).toBe("processed");
    const smart = (await buyerSession(tenant.connectionId, "500002")).session;
    expect(smart.activeMessageKind).toBe("rich");
    expect(await clickButton(tenant, provider, "500002", smart.activeMessageId!, (text) => text.includes("Add to your cart"))).toBe("processed");
    expect(
      await clickButton(tenant, provider, "500002", (await buyerSession(tenant.connectionId, "500002")).session.activeMessageId!, (text) => text.startsWith("Continue to cart (")),
    ).toBe("processed");
    const smartCheckout = await finishPickupCheckout(tenant, provider, "500002");
    expect(provider.message(smartCheckout.reviewMessageId)?.text).not.toContain("<h1>");
    expect(await webhook(tenant.connectionId, tenant.secret, callbackQuery({
      updateId: nextUpdateId(),
      from: "500002",
      messageId: smartCheckout.reviewMessageId,
      data: smartCheckout.confirmData,
    }), provider)).toBe("processed");
    const [smartOrder] = await db
      .select()
      .from(orders)
      .where(and(eq(orders.storeId, tenant.storeId), eq(orders.buyerId, smartCheckout.buyerId)));
    expect(smartOrder.fulfillmentMethod).toBe("pickup");

    expect(await sendText(tenant, provider, "500002", "/simple")).toBe("processed");
    const recovered = (await buyerSession(tenant.connectionId, "500002")).session;
    expect(recovered.simpleView).toBe(true);
    expect(recovered.view).toBe("home");
  } finally {
    if (previousFlag === undefined) delete process.env.TELEGRAM_RICH_STOREFRONT_ENABLED;
    else process.env.TELEGRAM_RICH_STOREFRONT_ENABLED = previousFlag;
  }
});

async function checkoutToReview(
  tenant: { connectionId: string; secret: string },
  provider: FixtureProvider,
  buyerId: string,
  input: { wallet?: boolean; cod?: boolean; hideZoneChooser?: boolean; quantity?: number } = {},
) {
  expect(await sendText(tenant, provider, buyerId, "/start")).toBe("processed");
  expect(await sendText(tenant, provider, buyerId, "/browse")).toBe("processed");
  let buyer = await buyerSession(tenant.connectionId, buyerId);
  let active = buyer.session.activeMessageId!;
  expect(
    await clickButton(tenant, provider, buyerId, active, (text) => text === "Classic tea"),
  ).toBe("processed");
  buyer = await buyerSession(tenant.connectionId, buyerId);
  active = buyer.session.activeMessageId!;
  expect(
    await clickButton(tenant, provider, buyerId, active, (text) => text === "Add to your cart"),
  ).toBe("processed");
  buyer = await buyerSession(tenant.connectionId, buyerId);
  active = buyer.session.activeMessageId!;
  for (let quantity = 1; quantity < (input.quantity ?? 1); quantity++) {
    expect(await clickButton(tenant, provider, buyerId, active, (text) => text === "Add one +")).toBe("processed");
  }
  expect(await clickButton(tenant, provider, buyerId, active, (text) => text.startsWith("Continue to cart ("))).toBe("processed");
  return finishCheckoutFromCart(tenant, provider, buyerId, input);
}

async function finishCheckoutFromCart(
  tenant: { connectionId: string; secret: string },
  provider: FixtureProvider,
  buyerId: string,
  input: { wallet?: boolean; cod?: boolean; hideZoneChooser?: boolean } = {},
) {
  const { session } = await buyerSession(tenant.connectionId, buyerId);
  expect(session).toMatchObject({ view: "cart", activeMessageKind: "text" });
  expect(
    await clickButton(tenant, provider, buyerId, session.activeMessageId!, (text) => text === "Continue to checkout"),
  ).toBe("processed");
  let buyer = await buyerSession(tenant.connectionId, buyerId);
  let active = buyer.session.activeMessageId!;
  if (!input.hideZoneChooser) {
    expect(buyer.session.checkoutStep).toBe("zone");
    expect(
      await clickButton(tenant, provider, buyerId, active, (text) => text.includes("Cairo")),
    ).toBe("processed");
  }
  expect(
    await sendText(tenant, provider, buyerId, "12 Nile Street, Cairo"),
  ).toBe("processed");
  expect(await sendText(tenant, provider, buyerId, "Buyer One")).toBe("processed");
  expect(await sendText(tenant, provider, buyerId, "+201000000001")).toBe("processed");
  buyer = await buyerSession(tenant.connectionId, buyerId);
  active = buyer.session.activeMessageId!;
  if (input.wallet || input.cod) {
    expect(
      await clickButton(tenant, provider, buyerId, active, (text) =>
        text.includes(input.wallet ? "Vodafone Cash" : "Cash on delivery"),
      ),
    ).toBe("processed");
    buyer = await buyerSession(tenant.connectionId, buyerId);
    active = buyer.session.activeMessageId!;
  }
  const review = provider.message(active);
  expect(review?.text).toContain("Review your order before confirming");
  const confirmData = callbackButton(provider, active, (text) => text.includes("Confirm order"));
  return {
    buyerId: buyer.buyer.id,
    reviewMessageId: active,
    confirmData,
  };
}

test.each(["classic", "smart"] as const)("%s displays a localized pause and keeps catalog, cart and recovery usable", async (mode) => {
  const admin = await adminPrincipal();
  const provider = new FixtureProvider(new Map([[TOKEN_A, BOT_A]]));
  const tenant = await checkoutTenant(admin, provider, { onHand: 5 });
  const from = "500001";
  const checkout = await checkoutToReview(tenant, provider, from);
  if (mode === "smart") {
    vi.stubEnv("TELEGRAM_RICH_STOREFRONT_ENABLED", "true");
    await allowPilot(tenant);
    await db.update(channelBuyerSessions).set({ locale: "ar" }).where(eq(channelBuyerSessions.buyerId, checkout.buyerId));
  }
  await changeStoreControl(db, admin, {
    storeId: tenant.storeId, command: "pause", expectedRevision: 0, operationKey: randomUUID(),
  });
  expect(await webhook(tenant.connectionId, tenant.secret, callbackQuery({
    updateId: nextUpdateId(), from, messageId: checkout.reviewMessageId, data: checkout.confirmData,
  }), provider)).toBe("processed");
  const paused = (await buyerSession(tenant.connectionId, from)).session;
  expect(paused.view).toBe("cart");
  expect(provider.message(paused.activeMessageId!)?.text).toContain(mode === "smart"
    ? "المتجر لا يستقبل طلبات جديدة مؤقتًا"
    : "This store is temporarily not accepting new orders");
  expect(await db.select().from(orders)).toEqual([]);
  expect(await getBuyerCart(db, { storeId: tenant.storeId, buyerId: checkout.buyerId })).toMatchObject({
    cart: { customerName: "Buyer One", customerPhone: "+201000000001", addressText: "12 Nile Street, Cairo" },
    items: [{ quantity: 1 }],
  });
  expect(await sendText(tenant, provider, from, `/start p_${tenant.product.id}`)).toBe("processed");
  const product = (await buyerSession(tenant.connectionId, from)).session;
  expect(product).toMatchObject({ view: "product", activeMessageKind: mode === "smart" ? "rich" : "text" });
  expect(await sendText(tenant, provider, from, "/simple")).toBe("processed");
  expect((await buyerSession(tenant.connectionId, from)).session).toMatchObject({
    view: "product", simpleView: true, activeMessageKind: "text",
  });
  expect(await sendText(tenant, provider, from, "/cart")).toBe("processed");
  expect((await buyerSession(tenant.connectionId, from)).session.view).toBe("cart");
});

test("places each new checkout prompt below the buyer reply and expires the previous controls", async () => {
  const admin = await adminPrincipal();
  const provider = new FixtureProvider(new Map([[TOKEN_A, BOT_A]]));
  const tenant = await checkoutTenant(admin, provider);
  const buyerId = "500001";
  await sendText(tenant, provider, buyerId, "/start");
  let active = (await buyerSession(tenant.connectionId, buyerId)).session.activeMessageId!;
  await clickButton(tenant, provider, buyerId, active, (text) => text === "All products");
  active = (await buyerSession(tenant.connectionId, buyerId)).session.activeMessageId!;
  await clickButton(tenant, provider, buyerId, active, (text) => text === "Classic tea");
  active = (await buyerSession(tenant.connectionId, buyerId)).session.activeMessageId!;
  await clickButton(tenant, provider, buyerId, active, (text) => text === "Add to your cart");
  active = (await buyerSession(tenant.connectionId, buyerId)).session.activeMessageId!;
  await clickButton(tenant, provider, buyerId, active, (text) => text.startsWith("Continue to cart ("));
  active = (await buyerSession(tenant.connectionId, buyerId)).session.activeMessageId!;
  await clickButton(tenant, provider, buyerId, active, (text) => text === "Continue to checkout");
  active = (await buyerSession(tenant.connectionId, buyerId)).session.activeMessageId!;
  await clickButton(tenant, provider, buyerId, active, (text) => text.includes("Cairo"));
  active = (await buyerSession(tenant.connectionId, buyerId)).session.activeMessageId!;
  const oldBack = callbackButton(provider, active, (text) => text === "Back");

  // Address-first: the delivery address is requested before name and phone.
  const addressMessageId = provider.state.nextMessageId++;
  const address = privateMessage({ updateId: nextUpdateId(), messageId: addressMessageId, from: buyerId, text: "12 Nile Street, Cairo" });
  provider.queueFailure("sendMessage", "provider_unavailable");
  expect(await webhook(tenant.connectionId, tenant.secret, address, provider)).toBe("retry");
  expect(provider.message(active)?.deleted).toBe(false);
  expect(await webhook(tenant.connectionId, tenant.secret, address, provider)).toBe("processed");
  const name = (await buyerSession(tenant.connectionId, buyerId)).session;
  expect(name.checkoutStep).toBe("name");
  expect(name.activeMessageId).toBeGreaterThan(addressMessageId);
  expect(provider.message(active)?.deleted).toBe(true);
  expect(await webhook(tenant.connectionId, tenant.secret, address, provider)).toBe("duplicate");
  expect(await webhook(tenant.connectionId, tenant.secret, callbackQuery({
    updateId: nextUpdateId(), from: buyerId, messageId: active, data: oldBack,
  }), provider)).toBe("processed");
  expect((await buyerSession(tenant.connectionId, buyerId)).session.checkoutStep).toBe("name");

  for (const [answer, nextStep] of [
    ["1234567", "name"],
    ["Buyer One", "phone"],
    ["bad phone", "phone"],
    ["+201000000001", "review"],
  ]) {
    const buyerMessageId = provider.state.nextMessageId;
    expect(await sendText(tenant, provider, buyerId, answer)).toBe("processed");
    const session = (await buyerSession(tenant.connectionId, buyerId)).session;
    expect(session.checkoutStep).toBe(nextStep);
    expect(session.activeMessageId).toBeGreaterThan(buyerMessageId);
  }
});

test("shows reserved stock shortages without looping and confirms after reducing quantity", async () => {
  const admin = await adminPrincipal();
  const provider = new FixtureProvider(new Map([[TOKEN_A, BOT_A]]));
  const tenant = await checkoutTenant(admin, provider, { onHand: 2 });
  const buyerId = "500001";
  const candidate = await checkoutToReview(tenant, provider, buyerId, { quantity: 2 });
  const other = await checkoutToReview(tenant, provider, "500002");
  const isConfirm = (text: string) => text.includes("Confirm order");
  await clickButton(tenant, provider, "500002", other.reviewMessageId, isConfirm);

  const confirm = () => webhook(tenant.connectionId, tenant.secret, callbackQuery({
    updateId: nextUpdateId(), from: buyerId, messageId: candidate.reviewMessageId, data: candidate.confirmData,
  }), provider);
  expect(await confirm()).toBe("processed");
  const cart = (await buyerSession(tenant.connectionId, buyerId)).session;
  expect(cart.view).toBe("cart");
  const cartMessageId = cart.activeMessageId!;
  expect(provider.message(cartMessageId)?.text).toContain("Available: 1");
  const checkoutButton = (text: string) => text === "Continue to checkout";
  expect(provider.message(cartMessageId)?.keyboard?.flat().some((button) => checkoutButton(button.text))).toBe(false);
  expect(await confirm()).toBe("processed");

  await clickButton(tenant, provider, buyerId, cartMessageId, (text) => text === "Edit cart");
  await clickButton(tenant, provider, buyerId, cartMessageId, (text) => text === "Classic tea");
  await clickButton(tenant, provider, buyerId, cartMessageId, (text) => text === "−");
  await clickButton(tenant, provider, buyerId, cartMessageId, (text) => text === "Done");
  await clickButton(tenant, provider, buyerId, cartMessageId, checkoutButton);
  const review = (await buyerSession(tenant.connectionId, buyerId)).session;
  expect(review.checkoutStep).toBe("review");
  await clickButton(tenant, provider, buyerId, review.activeMessageId!, isConfirm);
  const placed = await db.select().from(orders).where(eq(orders.buyerId, candidate.buyerId));
  expect(placed).toHaveLength(1);
  expect(orderMessages(provider, buyerId, placed[0]!.orderNumber)).toHaveLength(1);
});

test("finds a regional rate by covered destination before accepting the address", async () => {
  const admin = await adminPrincipal();
  const provider = new FixtureProvider(new Map([[TOKEN_A, BOT_A]]));
  const tenant = await checkoutTenant(admin, provider);
  const buyerId = "500001";
  for (let number = 1; number <= 8; number++) {
    await createShippingZone(db, tenant.merchant, {
      storeId: tenant.storeId, nameAr: `نطاق ${number}`, nameEn: `Zone ${number}`,
      feeMinor: 1_000, enabled: true, operationKey: randomUUID(),
    });
  }
  await createShippingZone(db, tenant.merchant, {
    storeId: tenant.storeId, nameAr: "غرب الدلتا", nameEn: "West Delta",
    destinations: ["الإسكندرية", "البحيرة", "Alexandria"], feeMinor: 8_000,
    enabled: true, operationKey: randomUUID(),
  });
  const current = async () => (await buyerSession(tenant.connectionId, buyerId)).session;
  const click = async (label: string) => clickButton(
    tenant, provider, buyerId, (await current()).activeMessageId!, (text) => text.includes(label),
  );
  await sendText(tenant, provider, buyerId, "/start");
  await click("All products");
  await click("Classic tea");
  await click("Add to your cart");
  await click("Continue to cart (");
  await click("Continue to checkout");
  expect((await current()).checkoutStep).toBe("zone");
  expect(provider.message((await current()).activeMessageId!)?.keyboard?.flat()).not.toContainEqual(
    expect.objectContaining({ text: expect.stringContaining("West Delta") }),
  );
  await sendText(tenant, provider, buyerId, "وجهة مجهولة");
  expect(provider.message((await current()).activeMessageId!)?.text).toContain("No delivery zone matches");
  await sendText(tenant, provider, buyerId, "اسكندريه");
  await click("West Delta");
  expect((await current()).checkoutStep).toBe("address");
  expect(provider.message((await current()).activeMessageId!)?.text).toContain("Write the complete delivery address in West Delta");
  await sendText(tenant, provider, buyerId, "Alexandria, test street 1");
  expect((await current()).checkoutStep).toBe("name");
  await sendText(tenant, provider, buyerId, "Test Buyer");
  await sendText(tenant, provider, buyerId, "+201000000001");
  expect(provider.message((await current()).activeMessageId!)?.text).toContain("80 EGP");
  await click("Change zone");
  await click("Cairo");
  expect((await current()).checkoutStep).toBe("address");
  await sendText(tenant, provider, buyerId, "Cairo, test street 2");
  expect(provider.message((await current()).activeMessageId!)?.text).toContain("25 EGP");
});

test("keeps the delivered zone chooser inside the Telegram text budget with complete lines", async () => {
  const admin = await adminPrincipal();
  const provider = new FixtureProvider(new Map([[TOKEN_A, BOT_A]]));
  const tenant = await checkoutTenant(admin, provider);
  const buyerId = "500001";
  // Eight visible groups (Cairo + seven), each with maximum-length names and
  // several maximum-length destinations: the worst case for the message budget.
  const longName = (prefix: string) => `${prefix} ${"x".repeat(70)}`;
  const longDestination = (index: number) => `Area ${index} ${"y".repeat(70)}`;
  for (let group = 1; group <= 7; group++) {
    await createShippingZone(db, tenant.merchant, {
      storeId: tenant.storeId,
      nameAr: longName(`مجموعة ${group}`),
      nameEn: longName(`Group ${group}`),
      destinations: [1, 2, 3, 4, 5, 6].map((index) => longDestination(group * 10 + index)),
      feeMinor: 1_000 + group,
      enabled: true,
      operationKey: randomUUID(),
    });
  }
  const current = async () => (await buyerSession(tenant.connectionId, buyerId)).session;
  const click = async (label: string) => clickButton(
    tenant, provider, buyerId, (await current()).activeMessageId!, (text) => text.includes(label),
  );
  await sendText(tenant, provider, buyerId, "/start");
  await click("All products");
  await click("Classic tea");
  await click("Add to your cart");
  await click("Continue to cart (");
  await click("Continue to checkout");
  expect((await current()).checkoutStep).toBe("zone");

  const active = provider.message((await current()).activeMessageId!)!;
  const locale = (await current()).locale;
  const searchHint = channelBotCopy[locale].searchShippingZones;
  // The DELIVERED payload (what the webhook sends) stays under the 3,800
  // character delivery cap and ends with a complete line — never a mid-line
  // cut — while every displayed group stays aligned with its button.
  expect(active.text!.length).toBeLessThanOrEqual(3_800);
  for (let group = 1; group <= 7; group++) {
    expect(active.text).toContain(`Group ${group} ${"x".repeat(70)}`);
  }
  expect(active.text).toContain("Cairo");
  expect(active.text!.trimEnd().endsWith(searchHint)).toBe(true);
  const buttons = active.keyboard!.flat();
  expect(buttons.filter((button) => button.callbackData?.startsWith("z:"))).toHaveLength(8);
  // Other-area navigation is always retained (payable, inquiry or
  // conversations-disabled explanation).
  expect(buttons.some((button) => button.text.includes("My area is not listed"))).toBe(true);
  // The final navigation row (back/cart/home) is preserved.
  expect(buttons.some((button) => button.text.includes("Back"))).toBe(true);
  expect(buttons.some((button) => button.text.includes("Cart"))).toBe(true);
});

test("search discovers destinations beyond the abbreviated chooser list", async () => {
  const admin = await adminPrincipal();
  const provider = new FixtureProvider(new Map([[TOKEN_A, BOT_A]]));
  const tenant = await checkoutTenant(admin, provider);
  const buyerId = "500001";
  const longName = (prefix: string) => `${prefix} ${"x".repeat(70)}`;
  const longDestination = (index: number) => `Area ${index} ${"y".repeat(70)}`;
  for (let group = 1; group <= 7; group++) {
    await createShippingZone(db, tenant.merchant, {
      storeId: tenant.storeId,
      nameAr: longName(`مجموعة ${group}`),
      nameEn: longName(`Group ${group}`),
      destinations: [1, 2, 3, 4, 5, 6].map((index) => longDestination(group * 10 + index)),
      feeMinor: 1_000 + group,
      enabled: true,
      operationKey: randomUUID(),
    });
  }
  // A ninth group hidden beyond the visible eight; its unique destination is
  // only discoverable through search.
  const hidden = await createShippingZone(db, tenant.merchant, {
    storeId: tenant.storeId,
    nameAr: "الواحات",
    nameEn: "Far Oasis",
    destinations: ["UniqueFarAwayPlace"],
    feeMinor: 9_000,
    enabled: true,
    operationKey: randomUUID(),
  });
  const current = async () => (await buyerSession(tenant.connectionId, buyerId)).session;
  const click = async (label: string) => clickButton(
    tenant, provider, buyerId, (await current()).activeMessageId!, (text) => text.includes(label),
  );
  await sendText(tenant, provider, buyerId, "/start");
  await click("All products");
  await click("Classic tea");
  await click("Add to your cart");
  await click("Continue to cart (");
  await click("Continue to checkout");
  expect((await current()).checkoutStep).toBe("zone");
  const chooser = provider.message((await current()).activeMessageId!)!;
  expect(chooser.keyboard?.flat().some((button) => button.text.includes("Far Oasis"))).toBe(false);

  await sendText(tenant, provider, buyerId, "UniqueFarAwayPlace");
  const searched = provider.message((await current()).activeMessageId!)!;
  expect(searched.text).toContain("Far Oasis");
  expect(searched.text!.length).toBeLessThanOrEqual(3_800);
  expect(searched.keyboard?.flat().some((button) => button.text.includes("Far Oasis"))).toBe(true);
  expect(hidden.id).toBeTruthy();
});

test("applies a fixed or free fee without a regional option and rejects an outdated price", async () => {
  const admin = await adminPrincipal();
  const provider = new FixtureProvider(new Map([[TOKEN_A, BOT_A]]));
  const tenant = await checkoutTenant(admin, provider);
  await db.update(storeShippingZones).set({ enabled: false }).where(eq(storeShippingZones.id, tenant.zone.id));
  const configure = async (fee: number | null) => {
    if (fee === null) {
      await switchPricingMode(db, tenant.merchant, tenant.storeId, "area");
      return;
    }
    await switchPricingMode(
      db,
      tenant.merchant,
      tenant.storeId,
      fee === 0 ? "free" : "fixed",
      fee === 0 ? undefined : { fixedFeeMinor: fee },
    );
  };
  await configure(5_500);
  const buyerId = "500001";
  const review = await checkoutToReview(tenant, provider, buyerId, { hideZoneChooser: true });
  const original = provider.message(review.reviewMessageId);
  expect(original?.text).toContain("55 EGP");
  expect(original?.text).toContain("12 Nile Street, Cairo");
  expect(original?.keyboard?.flat().some((button) => button.text === "Change zone")).toBe(false);
  const fixedSettings = await getStoreSettings(db, tenant.merchant, tenant.storeId);
  await configure(0);
  expect((await getStoreSettings(db, tenant.merchant, tenant.storeId)).settings.telegramDefaultZoneId)
    .toBe(fixedSettings.settings.telegramDefaultZoneId);
  expect((await getShippingFulfillmentSettings(db, tenant.merchant, tenant.storeId)).fixedFeeMinor).toBe(0);
  const merchantZones = await listShippingZones(db, tenant.merchant, tenant.storeId);
  expect(merchantZones.map((zone) => zone.id)).toEqual([tenant.zone.id]);
  const confirm = (text: string) => text.includes("Confirm order");
  await clickButton(tenant, provider, buyerId, review.reviewMessageId, confirm);
  expect(await db.select().from(orders)).toHaveLength(0);
  const refreshed = (await buyerSession(tenant.connectionId, buyerId)).session;
  expect(refreshed.view).toBe("checkout");
  const refreshedMessage = provider.message(refreshed.activeMessageId!);
  expect(refreshedMessage?.text).toContain("Free shipping");
  await clickButton(tenant, provider, buyerId, refreshed.activeMessageId!, confirm);
  const [placed] = await db.select().from(orders);
  expect(placed.shippingFeeMinor).toBe(0);
  expect(placed.totalMinor).toBe(12_500);
  await configure(null);
  const [flatRate] = await db.select().from(storeShippingZones).where(eq(storeShippingZones.flatRate, true));
  expect(flatRate.enabled).toBe(false);
});

test("an ordered product gallery can be browsed in Native and sent as a Rich slideshow", async () => {
  const previousFlag = process.env.TELEGRAM_RICH_STOREFRONT_ENABLED;
  delete process.env.TELEGRAM_RICH_STOREFRONT_ENABLED;
  try {
    const admin = await adminPrincipal();
    const provider = new FixtureProvider(new Map([[TOKEN_A, BOT_A]]));
    const tenant = await checkoutTenant(admin, provider);
    const images = await Promise.all(["cover.png", "second.png"].map((filename) =>
      uploadMedia(db, tenant.merchant, {
        storeId: tenant.storeId, kind: "product_image", contentType: "image/png",
        filename, dataBase64: PNG, operationKey: randomUUID(),
      }),
    ));
    const [product] = await db.select({ revision: products.revision }).from(products)
      .where(eq(products.id, tenant.product.id));
    await updateProduct(db, tenant.merchant, {
      storeId: tenant.storeId, productId: tenant.product.id, categoryId: tenant.category.id,
      slug: "classic-tea", nameAr: "شاي", nameEn: "Classic tea", priceMinor: 12_500, onHand: 3,
      descriptionEn: "Fresh tea. ".repeat(25) + "\nThe final line.",
      expectedRevision: product.revision, imageMediaIds: images.map(({ id }) => id), operationKey: randomUUID(),
    });
    const buyerId = "500001";
    await sendText(tenant, provider, buyerId, `/start p_${tenant.product.id}`);
    const view = (await buyerSession(tenant.connectionId, buyerId)).session;
    const messageId = view.activeMessageId!;
    expect(provider.message(messageId)?.photoUrl).toContain(images[0].id);
    await clickButton(tenant, provider, buyerId, messageId, (text) => text === "Next photo");
    expect(provider.message(messageId)?.photoUrl).toContain(images[1].id);
    expect(provider.message(messageId)?.text).not.toMatch(/Product gallery|[●○]/u);
    expect((await buyerSession(tenant.connectionId, buyerId)).session.activeMessageId).toBe(messageId);
    await clickButton(tenant, provider, buyerId, messageId, (text) => text === "Next photo");
    expect(provider.message(messageId)?.photoUrl).toContain(images[0].id);
    await clickButton(tenant, provider, buyerId, messageId, (text) => text === "Previous photo ›");
    expect(provider.message(messageId)?.photoUrl).toContain(images[1].id);
    await clickButton(tenant, provider, buyerId, messageId, (text) => text === "Full description");
    const details = (await buyerSession(tenant.connectionId, buyerId)).session;
    expect(details.activeMessageKind).toBe("text");
    expect(provider.message(details.activeMessageId!)?.text).toContain("\nThe final line.");
    await clickButton(tenant, provider, buyerId, details.activeMessageId!, (text) => text === "Back to product");
    const restored = (await buyerSession(tenant.connectionId, buyerId)).session;
    expect(provider.message(restored.activeMessageId!)?.photoUrl).toContain(images[1].id);
    await clickButton(tenant, provider, buyerId, restored.activeMessageId!, (text) => text === "Languages");
    const chooser = (await buyerSession(tenant.connectionId, buyerId)).session;
    await clickButton(tenant, provider, buyerId, chooser.activeMessageId!, (text) => text === "العربية");
    const arabic = (await buyerSession(tenant.connectionId, buyerId)).session;
    expect(arabic).toMatchObject({ locale: "ar", productPhotoIndex: 1, productId: tenant.product.id });
    expect(provider.message(arabic.activeMessageId!)?.photoUrl).toContain(images[1].id);
    await sendText(tenant, provider, buyerId, "/lang en");
    const english = (await buyerSession(tenant.connectionId, buyerId)).session;
    expect(english).toMatchObject({ locale: "en", productPhotoIndex: 1, productId: tenant.product.id });
    const add = callbackButton(provider, english.activeMessageId!, (text) => text === "Add to your cart");
    const addUpdate = callbackQuery({ updateId: nextUpdateId(), from: buyerId, messageId: english.activeMessageId!, data: add });
    await webhook(tenant.connectionId, tenant.secret, addUpdate, provider);
    await webhook(tenant.connectionId, tenant.secret, addUpdate, provider);
    const withCart = (await buyerSession(tenant.connectionId, buyerId)).session;
    expect(withCart.activeMessageId).toBe(english.activeMessageId);
    expect(provider.message(withCart.activeMessageId!)?.text).toContain("In your cart: 1");
    for (const quantity of [2, 3]) {
      await clickButton(tenant, provider, buyerId, withCart.activeMessageId!, (text) => text === "Add one +");
      expect(provider.message(withCart.activeMessageId!)?.text).toContain(`In your cart: ${quantity}`);
      expect(provider.message(withCart.activeMessageId!)?.photoUrl).toContain(images[1].id);
    }
    expect(provider.message(withCart.activeMessageId!)?.keyboard?.flat().map(({ text }) => text)).not.toContain("Add one +");
    for (const quantity of [2, 1, 0]) {
      await clickButton(tenant, provider, buyerId, withCart.activeMessageId!, (text) => text === (quantity ? "Remove one −" : "Remove from cart"));
      const buyer = (await buyerSession(tenant.connectionId, buyerId)).buyer;
      const cart = await getBuyerCart(db, { buyerId: buyer.id, storeId: tenant.storeId });
      expect(cart.items[0]?.quantity ?? 0).toBe(quantity);
      expect(provider.message(withCart.activeMessageId!)?.photoUrl).toContain(images[1].id);
      const labels = provider.message(withCart.activeMessageId!)?.keyboard?.flat().map((entry) => entry.text);
      if (quantity === 1) expect(labels).toContain("🗑️ Remove from cart");
      if (!quantity) {
        expect(labels).toContain("🛒 View cart (0)");
        expect(provider.message(withCart.activeMessageId!)?.text).not.toContain("In your cart:");
      }
    }
    expect(provider.message(withCart.activeMessageId!)?.keyboard?.flat().map(({ text }) => text)).toContain("🛒 Add to your cart");

    const sendMessage = vi.spyOn(provider, "sendMessage");
    provider.queueFailure("sendPhoto", "photo_rejected");
    expect(await sendText(tenant, provider, "500002", `/start p_${tenant.product.id}`)).toBe("processed");
    const fallback = (await buyerSession(tenant.connectionId, "500002")).session;
    expect(fallback.activeMessageKind).toBe("text");
    expect(sendMessage).toHaveBeenLastCalledWith(expect.objectContaining({
      text: expect.stringContaining("Classic tea\n🏷️ Price: \u2066125 EGP\u2069"),
      entities: [{ type: "bold", offset: 0, length: 11 }, { type: "bold", offset: 12, length: 20 }],
    }));
    expect(provider.message(fallback.activeMessageId!)?.keyboard?.flat().map((entry) => entry.text)).toContain("🛒 Add to your cart");
    sendMessage.mockRestore();

    process.env.TELEGRAM_RICH_STOREFRONT_ENABLED = "true";
    await allowPilot(tenant);
    await sendText(tenant, provider, buyerId, `/start p_${tenant.product.id}`);
    const rich = (await buyerSession(tenant.connectionId, buyerId)).session;
    expect(provider.message(rich.activeMessageId!)?.text).toContain("<tg-slideshow>");
    expect(provider.message(rich.activeMessageId!)?.text).toContain("tg://photo?id=gallery1");
    await clickButton(tenant, provider, buyerId, rich.activeMessageId!, (text) => text === "Next photo");
    expect((await buyerSession(tenant.connectionId, buyerId)).session.productPhotoIndex).toBe(1);
    await db.delete(mediaBlobs).where(eq(mediaBlobs.mediaId, images[0].id));
    await clickButton(tenant, provider, buyerId, rich.activeMessageId!, (text) => text === "Next photo");
    const reduced = provider.message(rich.activeMessageId!)?.text;
    expect(reduced).toContain('src="tg://photo?id=storefront"');
    expect(reduced).toContain("Some images are unavailable.");
    expect(reduced).not.toContain("<tg-slideshow>");
    await clickButton(tenant, provider, buyerId, rich.activeMessageId!, (text) => text === "Add to your cart");
    expect(provider.message(rich.activeMessageId!)?.text).toContain("In your cart: 1");
    await sendText(tenant, provider, buyerId, "/simple");
    const native = (await buyerSession(tenant.connectionId, buyerId)).session;
    const remaining = provider.message(native.activeMessageId!);
    expect(remaining?.photoUrl).toContain(images[1].id);
    expect(remaining?.text).not.toContain("Product gallery");
    expect(remaining?.keyboard?.flat().some((entry) => entry.callbackData?.startsWith("pg:"))).toBe(false);
    expect(remaining?.text).toContain("In your cart: 1");
    await clickButton(tenant, provider, buyerId, native.activeMessageId!, (label) => label === "Continue to cart (1)");
    const cartView = (await buyerSession(tenant.connectionId, buyerId)).session;
    expect(cartView).toMatchObject({ view: "cart", checkoutStep: null, cartEditor: null });
    expect(await db.select().from(orders).where(eq(orders.storeId, tenant.storeId))).toHaveLength(0);
  } finally {
    if (previousFlag === undefined) delete process.env.TELEGRAM_RICH_STOREFRONT_ENABLED;
    else process.env.TELEGRAM_RICH_STOREFRONT_ENABLED = previousFlag;
  }
});

test("uses the saved cover, merchant menu order and default shipping fee in Telegram", async () => {
  const admin = await adminPrincipal();
  const provider = new FixtureProvider(new Map([[TOKEN_A, BOT_A]]));
  const tenant = await checkoutTenant(admin, provider);
  const { settings } = await getStoreSettings(db, tenant.merchant, tenant.storeId);
  const cover = await uploadMedia(db, tenant.merchant, {
    storeId: tenant.storeId,
    kind: "store_cover",
    contentType: "image/png",
    filename: "cover.png",
    dataBase64: PNG,
    operationKey: randomUUID(),
  });
  await updateStoreSettings(db, tenant.merchant, {
    ...settings,
    storeId: tenant.storeId,
    categoryLayout: "expanded",
    storefrontOrder: ["categories", "cart", "products", "offers", "contact", "search", "orders", "locale"],
    coverMediaId: cover.id,
    expectedRevision: settings.settingsRevision,
    operationKey: randomUUID(),
  });
  // Simulates the legacy saved default zone on the store row.
  await db
    .update(stores)
    .set({ telegramDefaultZoneId: tenant.zone.id })
    .where(eq(stores.id, tenant.storeId));

  const buyerId = "500999";
  expect(await sendText(tenant, provider, buyerId, "/start")).toBe("processed");
  const { session } = await buyerSession(tenant.connectionId, buyerId);
  const home = provider.message(session.activeMessageId!);
  expect(home?.keyboard?.slice(0, 3).map((row) => row[0].text)).toEqual(["📁 Tea", "🛒 Cart", "🛍️ All products"]);
  expect(Buffer.from(await home!.photo!.arrayBuffer()).toString("base64")).toBe(PNG);

  const review = await checkoutToReview(tenant, provider, buyerId, { hideZoneChooser: true });
  const message = provider.message(review.reviewMessageId);
  expect(message?.text).toContain("25 EGP");
  expect(message?.keyboard?.flat().some((button) => button.callbackData?.endsWith(":z"))).toBe(false);
});

function orderMessages(provider: FixtureProvider, chatId: string, orderNumber: string) {
  return [...provider.state.messages.values()].filter(
    (message) =>
      message.chatId === chatId &&
      !message.deleted &&
      message.text?.includes(orderNumber) === true,
  );
}

test("paginates Compact My Orders and preserves the page while viewing and refreshing historical details", async () => {
  const admin = await adminPrincipal();
  const provider = new FixtureProvider(new Map([[TOKEN_A, BOT_A]]));
  const tenant = await checkoutTenant(admin, provider, { priceMinor: 12_575 });
  const from = "500001";
  const checkout = await checkoutToReview(tenant, provider, from);
  await clickButton(tenant, provider, from, checkout.reviewMessageId, (text) => text.includes("Confirm order"));

  const [original] = await db.select().from(orders).where(eq(orders.buyerId, checkout.buyerId));
  const receiptId = orderMessages(provider, from, original.orderNumber)[0]!.id;
  const createdAt = new Date("2026-12-03T22:30:00Z");
  const updatedAt = new Date("2026-12-05T12:00:00Z");
  const { id, ...snapshot } = original;
  await db.update(orders).set({ createdAt, updatedAt, fulfillmentStatus: "delivery_failed", shippedAt: createdAt })
    .where(eq(orders.id, id));
  await db.update(products).set({ nameEn: "Renamed tea", nameAr: "اسم جديد" }).where(eq(products.id, tenant.product.id));
  await db.update(productSkus).set({ priceMinor: 100_000 }).where(eq(productSkus.productId, tenant.product.id));
  const recent = Array.from({ length: 6 }, (_, i) => ({
    ...snapshot,
    id: `e0000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`,
    orderNumber: `NK-10000${i + 1}`,
    checkoutKey: randomUUID(),
    createdAt: updatedAt,
    updatedAt,
    fulfillmentStatus: "shipped" as const,
  }));
  await db.insert(orders).values(recent);

  await clickButton(tenant, provider, from, receiptId, (text) => text === "View my orders");
  const { session } = await buyerSession(tenant.connectionId, from);
  const activeId = session.activeMessageId!;
  const orderButtons = () => provider.message(activeId)?.keyboard?.flat()
    .filter((entry) => entry.callbackData?.startsWith("od:")).map((entry) => entry.text);
  const labels = () => provider.message(activeId)?.keyboard?.flat().map((entry) => entry.text);
  expect(provider.message(activeId)?.text).toBe("【 📦 My orders 】\n\nChoose an order to see its details.");
  expect(orderButtons()).toEqual(recent.slice(1).reverse().map((order) => `🚚 ${order.orderNumber} · 5 Dec`));
  expect(labels()).toContain("Older orders");
  expect(labels()).not.toContain("Newer orders");
  expect(labels()).not.toContain("📦 My orders");

  const staleSelection = callbackButton(provider, activeId, (text) => text.includes(recent[5].orderNumber));
  await clickButton(tenant, provider, from, activeId, (text) => text === "Older orders");
  const secondPage = [`🚚 ${recent[0].orderNumber} · 5 Dec`, `⚠️ ${original.orderNumber} · 4 Dec`];
  expect(orderButtons()).toEqual(secondPage);
  expect(labels()).toContain("Newer orders");
  expect(labels()).not.toContain("Older orders");
  await webhook(tenant.connectionId, tenant.secret, callbackQuery({
    updateId: nextUpdateId(), from, messageId: activeId, data: staleSelection,
  }), provider);
  expect((await buyerSession(tenant.connectionId, from)).session.lastOrderId).toBeNull();

  const editMessage = vi.spyOn(provider, "editMessageText");
  await clickButton(tenant, provider, from, activeId, (text) => text.includes(original.orderNumber));
  const details = provider.message(activeId)!;
  expect(details.text).toContain("【 📦 Order details 】");
  expect(details.text).toContain("Delivery failed");
  expect(details.text).toContain("Payment status: Cash on delivery — pending");
  expect(details.text).toContain("Order date: 4 Dec 2026");
  expect(details.text).toContain("Classic tea\n1 × 🏷️ \u2066125.75 EGP\u2069 = \u2066125.75 EGP\u2069");
  expect(details.text).toContain("🚚 Shipping: \u206625 EGP\u2069");
  expect(details.text).toContain("💰 Total: \u2066150.75 EGP\u2069");
  expect(details.text).toContain("Last updated:");
  expect(details.text).not.toContain("Renamed tea");
  expect(details.text).not.toContain("1,000 EGP");
  expect(details.text).not.toMatch(/[○●]/);
  const code = editMessage.mock.lastCall?.[0].entities?.find(({ type }) => type === "code");
  expect(code && details.text?.slice(code.offset, code.offset + code.length)).toBe(original.orderNumber);
  const ask = details.keyboard?.flat().find(({ text }) => text === "💬 Ask about this order");
  const url = new URL(ask!.url!);
  expect(url.pathname).toBe("/seller_a");
  expect(url.searchParams.get("text")).toContain(original.orderNumber);
  editMessage.mockRestore();

  await clickButton(tenant, provider, from, activeId, (text) => text === "Refresh status");
  await clickButton(tenant, provider, from, activeId, (text) => text === "My orders");
  expect(orderButtons()).toEqual(secondPage);
  expect(provider.message(receiptId)?.deleted).toBe(false);

  const stored = await getBuyerOrder(db, { storeId: tenant.storeId, buyerId: checkout.buyerId }, id);
  const arInput = { locale: "ar", revision: 7, appOrigin: ORIGIN } as const;
  const arList = renderChannelView({
    kind: "orders", items: [stored!], hasPrevious: true, hasNext: true,
  }, arInput);
  expect(arList).toMatchObject({ text: "【 📦 طلباتي 】\n\nاختر طلبًا لعرض تفاصيله." });
  expect(arList.keyboard[0][0].text).toBe(`⚠️ \u2066${original.orderNumber}\u2069 · 4 ديسمبر`);
  expect(arList.keyboard[1].map(({ text }) => text)).toEqual(["الطلبات الأحدث", "الطلبات الأقدم"]);
  const arDetail = renderChannelView({ kind: "order_detail", order: stored! }, arInput);
  expect(arDetail).toMatchObject({ text: expect.stringContaining("شاي كلاسيك") });
  expect(arDetail).toMatchObject({ text: expect.stringContaining("تعذّر التسليم") });
  expect(arDetail.keyboard.flat().some(({ url }) => url)).toBe(false);
  const empty = renderChannelView({ kind: "orders", items: [], hasPrevious: false, hasNext: false }, arInput);
  expect(empty.keyboard.flat().some(({ callbackData }) => callbackData?.startsWith("od:"))).toBe(false);
});

test("isolates the same buyer and update IDs across three independent storefronts", async () => {
  const admin = await adminPrincipal();
  const tokenC = "10003:CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC";
  const botC: TelegramBotIdentity = { id: "900003", username: "nokmel_store_c_bot" };
  const channels = [
    { suffix: "A", token: TOKEN_A, bot: BOT_A },
    { suffix: "B", token: TOKEN_B, bot: BOT_B },
    { suffix: "C", token: tokenC, bot: botC },
  ];
  const provider = new FixtureProvider(new Map(channels.map(({ token, bot }) => [token, bot])));
  const from = "500001";
  const reviews = [];
  for (const [index, channel] of channels.entries()) {
    const priceMinor = 12_500 + index * 1_000;
    const tenant = await checkoutTenant(admin, provider, { channel, priceMinor });
    const checkout = await checkoutToReview(tenant, provider, from);
    const { buyer, session } = await buyerSession(tenant.connectionId, from);
    expect(buyer).toMatchObject({
      id: checkout.buyerId, storeId: tenant.storeId, providerBotId: channel.bot.id, providerUserId: from,
    });
    expect(session).toMatchObject({ storeId: tenant.storeId, connectionId: tenant.connectionId });
    const cart = await getBuyerCart(db, { storeId: tenant.storeId, buyerId: buyer.id });
    expect(cart.items).toHaveLength(1);
    expect(cart.cart?.storeId).toBe(tenant.storeId);
    expect(cart.subtotalMinor).toBe(priceMinor);
    reviews.push({ tenant, checkout, priceMinor });
  }
  expect(new Set(reviews.map(({ checkout }) => checkout.buyerId)).size).toBe(3);
  const updateId = nextUpdateId();
  for (const [index, { tenant, checkout }] of reviews.entries()) {
    const raw = callbackQuery({
      updateId, from, messageId: checkout.reviewMessageId, data: checkout.confirmData,
    });
    await expect(webhook(tenant.connectionId, reviews[(index + 1) % reviews.length]!.tenant.secret, raw, provider))
      .rejects.toMatchObject({ code: "webhook_unauthorized" });
    expect(await db.select().from(orders)).toHaveLength(index);
    expect(await db.select().from(channelUpdates).where(eq(channelUpdates.updateId, updateId))).toHaveLength(index);
    expect(await webhook(tenant.connectionId, tenant.secret, raw, provider)).toBe("processed");
    expect(await webhook(tenant.connectionId, tenant.secret, raw, provider)).toBe("duplicate");
  }

  const placed = await db.select().from(orders);
  expect(placed).toHaveLength(3);
  expect(await db.select().from(inventoryReservations)).toHaveLength(3);
  expect(await db.select().from(notificationIntents)).toHaveLength(3);
  expect(await db.select().from(channelUpdates).where(eq(channelUpdates.updateId, updateId))).toHaveLength(3);
  for (const { tenant, checkout, priceMinor } of reviews) {
    const order = placed.find((row) => row.storeId === tenant.storeId);
    expect(order).toMatchObject({ buyerId: checkout.buyerId, totalMinor: priceMinor + 2_500 });
    expect(await getBuyerOrder(db, { storeId: tenant.storeId, buyerId: checkout.buyerId }, order!.id))
      .not.toBeNull();
    const [intent] = await db.select().from(notificationIntents)
      .where(eq(notificationIntents.orderId, order!.id));
    expect(intent).toMatchObject({ storeId: tenant.storeId, status: "sent" });
    for (const other of reviews) {
      if (other.tenant.storeId === tenant.storeId) continue;
      expect(await getBuyerOrder(db, {
        storeId: other.tenant.storeId, buyerId: other.checkout.buyerId,
      }, order!.id)).toBeNull();
    }
  }
});

test("places one COD order from Telegram with a durable receipt, replay and Home", async () => {
  const admin = await adminPrincipal();
  const provider = new FixtureProvider(new Map([[TOKEN_A, BOT_A]]));
  const tenant = await checkoutTenant(admin, provider);
  const checkout = await checkoutToReview(tenant, provider, "500001");

  const originalTransaction = db.transaction.bind(db);
  let activeTransactions = 0;
  db.transaction = (async (fn: Parameters<typeof db.transaction>[0], config?: Parameters<typeof db.transaction>[1]) => {
    return originalTransaction(
      async (tx) => {
        activeTransactions += 1;
        try {
          return await fn(tx);
        } finally {
          activeTransactions -= 1;
        }
      },
      config,
    );
  }) as typeof db.transaction;
  provider.guard = () => {
    if (activeTransactions > 0) throw new Error("provider call inside transaction");
  };

  const confirmUpdate = nextUpdateId();
  const confirmRaw = callbackQuery({
    updateId: confirmUpdate,
    from: "500001",
    messageId: checkout.reviewMessageId,
    data: checkout.confirmData,
  });
  let outcome: string;
  try {
    outcome = await webhook(tenant.connectionId, tenant.secret, confirmRaw, provider);
  } finally {
    db.transaction = originalTransaction as typeof db.transaction;
    provider.guard = undefined;
  }
  expect(outcome).toBe("processed");
  expect(activeTransactions).toBe(0);

  const storedOrders = await db
    .select()
    .from(orders)
    .where(
      and(eq(orders.storeId, tenant.storeId), eq(orders.buyerId, checkout.buyerId)),
    );
  expect(storedOrders).toHaveLength(1);
  const order = storedOrders[0];
  expect(order.orderNumber).toMatch(/^NK-\d{6,}$/);
  expect(order.paymentStatus).toBe("cod_pending");
  expect(order.fulfillmentStatus).toBe("pending");

  const reservations = await db
    .select()
    .from(inventoryReservations)
    .where(eq(inventoryReservations.orderId, order.id));
  expect(reservations).toHaveLength(1);
  expect(reservations[0]?.status).toBe("active");

  const intents = await db
    .select()
    .from(notificationIntents)
    .where(eq(notificationIntents.orderId, order.id));
  expect(intents).toHaveLength(1);
  expect(intents[0]?.status).toBe("sent");
  expect(intents[0]?.deliveryMessageId).toBeTruthy();

  const receipts = orderMessages(provider, "500001", order.orderNumber);
  expect(receipts).toHaveLength(1);
  expect(receipts[0]?.keyboard?.flat().map((button) => button.text)).toContain("View my orders");
  expect(receipts[0]?.keyboard?.flat().map((button) => button.text)).toContain("Home");

  const afterConfirm = await buyerSession(tenant.connectionId, "500001");
  expect(afterConfirm.session.view).toBe("home");
  const homeMessage = provider.message(afterConfirm.session.activeMessageId!);
  expect(homeMessage?.text).toContain("Welcome from A");
  expect(homeMessage?.keyboard?.flat().some((button) => button.callbackData === checkout.confirmData)).toBe(false);

  const receiptId = receipts[0]!.id;
  await changeStoreControl(db, admin, {
    storeId: tenant.storeId, command: "pause", expectedRevision: 0, operationKey: randomUUID(),
  });
  const trackAction = callbackButton(provider, receiptId, (text) => text === "Track order");
  expect(
    await clickButton(tenant, provider, "500001", receiptId, (text) => text === "Track order"),
  ).toBe("processed");
  const details = await buyerSession(tenant.connectionId, "500001");
  const detailsMessageId = details.session.activeMessageId!;
  expect(provider.message(detailsMessageId)?.text).toContain("Order placed");
  expect(provider.message(detailsMessageId)?.text).toContain("Cash on delivery — pending");

  await db.update(orders).set({ fulfillmentStatus: "shipped" }).where(eq(orders.id, order.id));
  expect(
    await clickButton(tenant, provider, "500001", detailsMessageId, (text) => text === "Refresh status"),
  ).toBe("processed");
  const refreshed = await buyerSession(tenant.connectionId, "500001");
  expect(provider.message(refreshed.session.activeMessageId!)?.text).toContain("Shipped");

  expect(await sendText(tenant, provider, "500002", "/start")).toBe("processed");
  expect(await webhook(tenant.connectionId, tenant.secret, callbackQuery({
    updateId: nextUpdateId(),
    from: "500002",
    messageId: receiptId,
    data: trackAction,
  }), provider)).toBe("processed");
  const other = await buyerSession(tenant.connectionId, "500002");
  expect(other.session.lastOrderId).toBeNull();
  expect(provider.message(other.session.activeMessageId!)?.text).not.toContain(order.orderNumber);

  expect(
    await clickButton(tenant, provider, "500001", receiptId, (text) => text === "View my orders"),
  ).toBe("processed");
  const ordersSession = await buyerSession(tenant.connectionId, "500001");
  expect(ordersSession.session.view).toBe("orders");
  const ordersMessage = provider.message(ordersSession.session.activeMessageId!);
  expect(ordersMessage?.text).not.toContain(order.orderNumber);
  expect(ordersMessage?.keyboard?.flat()).toContainEqual(expect.objectContaining({
    text: expect.stringContaining(`🚚 ${order.orderNumber} · `),
  }));

  expect(
    await clickButton(tenant, provider, "500001", receiptId, (text) => text === "Home"),
  ).toBe("processed");
  const homeAgain = await buyerSession(tenant.connectionId, "500001");
  expect(homeAgain.session.view).toBe("home");

  const replay = await webhook(
    tenant.connectionId,
    tenant.secret,
    callbackQuery({
      updateId: nextUpdateId(),
      from: "500001",
      messageId: checkout.reviewMessageId,
      data: checkout.confirmData,
    }),
    provider,
  );
  expect(replay).toBe("processed");
  const ordersAfterReplay = await db
    .select()
    .from(orders)
    .where(
      and(eq(orders.storeId, tenant.storeId), eq(orders.buyerId, checkout.buyerId)),
    );
  expect(ordersAfterReplay).toHaveLength(1);
  expect(ordersAfterReplay[0]?.orderNumber).toBe(order.orderNumber);
  expect(orderMessages(provider, "500001", order.orderNumber)).toHaveLength(1);

  expect(await sendText(tenant, provider, "500002", "/start")).toBe("processed");
  const wrongBuyer = await webhook(
    tenant.connectionId,
    tenant.secret,
    callbackQuery({
      updateId: nextUpdateId(),
      from: "500002",
      messageId: checkout.reviewMessageId,
      data: checkout.confirmData,
    }),
    provider,
  );
  expect(wrongBuyer).toBe("processed");
  const wrongBuyerSession = await buyerSession(tenant.connectionId, "500002");
  expect(wrongBuyerSession.session.view).toBe("home");
  const wrongBuyerOrders = await db
    .select()
    .from(orders)
    .where(
      and(
        eq(orders.storeId, tenant.storeId),
        eq(orders.buyerId, wrongBuyerSession.buyer.id),
      ),
    );
  expect(wrongBuyerOrders).toHaveLength(0);
});

test.each(["provider_rejected", "ambiguous"] as const)(
  "keeps the committed order and handles receipt retry after %s", async (failure) => {
  const admin = await adminPrincipal();
  const provider = new FixtureProvider(new Map([[TOKEN_A, BOT_A]]));
  const tenant = await checkoutTenant(admin, provider);
  const checkout = await checkoutToReview(tenant, provider, "500001");
  provider.queueFailure("sendMessage", failure);
  const updateId = nextUpdateId();
  const confirmRaw = callbackQuery({
    updateId,
    from: "500001",
    messageId: checkout.reviewMessageId,
    data: checkout.confirmData,
  });
  expect(await webhook(tenant.connectionId, tenant.secret, confirmRaw, provider)).toBe("retry");

  const [committed] = await db
    .select()
    .from(orders)
    .where(and(eq(orders.storeId, tenant.storeId), eq(orders.buyerId, checkout.buyerId)));
  expect(committed).toBeTruthy();
  const [failedIntent] = await db
    .select()
    .from(notificationIntents)
    .where(eq(notificationIntents.orderId, committed.id));
  expect(failedIntent.status).toBe(failure === "ambiguous" ? "unknown" : "failed");
  expect(orderMessages(provider, "500001", committed.orderNumber)).toHaveLength(0);

  await db.update(channelBuyerSessions).set({ lastOrderId: null })
    .where(eq(channelBuyerSessions.buyerId, checkout.buyerId));
  expect(await webhook(tenant.connectionId, tenant.secret, confirmRaw, provider)).toBe("processed");
  const ordersAfterRetry = await db
    .select()
    .from(orders)
    .where(and(eq(orders.storeId, tenant.storeId), eq(orders.buyerId, checkout.buyerId)));
  expect(ordersAfterRetry).toHaveLength(1);
  expect(ordersAfterRetry[0]?.orderNumber).toBe(committed.orderNumber);
  const [sentIntent] = await db
    .select()
    .from(notificationIntents)
    .where(eq(notificationIntents.orderId, committed.id));
  expect(sentIntent.status).toBe(failure === "ambiguous" ? "unknown" : "sent");
  expect(orderMessages(provider, "500001", committed.orderNumber)).toHaveLength(failure === "ambiguous" ? 0 : 1);
});


test("a pending receipt retry fails closed after the storefront bot identity changes", async () => {
  const admin = await adminPrincipal();
  const provider = new FixtureProvider(new Map([[TOKEN_A, BOT_A], [TOKEN_B, BOT_B]]));
  const tenant = await checkoutTenant(admin, provider);
  const checkout = await checkoutToReview(tenant, provider, "500001");
  provider.queueFailure("sendMessage", "provider_rejected");
  const raw = callbackQuery({
    updateId: nextUpdateId(), from: "500001",
    messageId: checkout.reviewMessageId, data: checkout.confirmData,
  });
  expect(await webhook(tenant.connectionId, tenant.secret, raw, provider)).toBe("retry");
  const [order] = await db.select().from(orders).where(eq(orders.storeId, tenant.storeId));
  const [intent] = await db.select().from(notificationIntents).where(eq(notificationIntents.orderId, order.id));
  expect(intent).toMatchObject({ status: "failed", buyerId: checkout.buyerId });
  expect(intent.nextAttemptAt).not.toBeNull();

  // Model an account replacement between the definite failure and the retry.
  // Retain the original buyer and its receipt; only change the provider identity.
  await db.update(channelConnections).set({ providerBotId: BOT_B.id })
    .where(eq(channelConnections.id, tenant.connectionId));
  const before = provider.calls("sendMessage").length;
  expect(await dispatchBuyerIntentById(db, {
    intentId: intent.id,
    transport: createNotificationTransport(db, { provider, appOrigin: ORIGIN }),
    now: new Date(intent.nextAttemptAt!.getTime() + 1_000),
  })).toBe("terminal");
  expect(provider.calls("sendMessage")).toHaveLength(before);
  const [after] = await db.select().from(notificationIntents).where(eq(notificationIntents.id, intent.id));
  expect(after).toMatchObject({ status: "failed", lastErrorCode: "channel_buyer_missing", nextAttemptAt: null });
  expect(await db.select().from(orders).where(eq(orders.storeId, tenant.storeId))).toEqual([order]);
});

test("disabling cash on delivery invalidates an open COD review and lets the buyer switch to Vodafone Cash", async () => {
  const admin = await adminPrincipal();
  const provider = new FixtureProvider(new Map([[TOKEN_A, BOT_A]]));
  const tenant = await checkoutTenant(admin, provider, { wallet: true });
  const buyerId = "500001";
  const original = await checkoutToReview(tenant, provider, buyerId, { cod: true });
  const { settings } = await getStoreSettings(db, tenant.merchant, tenant.storeId);
  expect(settings.cashOnDeliveryEnabled).toBe(true);
  await updateCashOnDeliverySettings(db, tenant.merchant, {
    storeId: tenant.storeId, enabled: false, expectedRevision: settings.settingsRevision,
  });
  const confirm = (text: string) => text.includes("Confirm order");
  await clickButton(tenant, provider, buyerId, original.reviewMessageId, confirm);
  expect(await db.select().from(orders)).toHaveLength(0);

  const choice = (await buyerSession(tenant.connectionId, buyerId)).session;
  expect(choice.checkoutStep).toBe("payment");
  const message = provider.message(choice.activeMessageId!);
  expect(message?.keyboard?.flat().map((button) => button.text)).not.toContain("Cash on delivery");
  await clickButton(tenant, provider, buyerId, choice.activeMessageId!, (text) => text.includes("Vodafone Cash"));
  const review = (await buyerSession(tenant.connectionId, buyerId)).session;
  await clickButton(tenant, provider, buyerId, review.activeMessageId!, confirm);
  const [order] = await db.select().from(orders);
  expect(order.paymentMethod).toBe("manual_wallet");
  expect(order.paymentStatus).toBe("wallet_awaiting_proof");
});

test("pauses checkout with no enabled payment method and retains existing COD orders and the cart", async () => {
  const admin = await adminPrincipal();
  const provider = new FixtureProvider(new Map([[TOKEN_A, BOT_A]]));
  const tenant = await checkoutTenant(admin, provider, { onHand: 2 });
  const original = await checkoutToReview(tenant, provider, "500002");
  await clickButton(tenant, provider, "500002", original.reviewMessageId, (text) => text.includes("Confirm order"));
  const { settings } = await getStoreSettings(db, tenant.merchant, tenant.storeId);
  await updateCashOnDeliverySettings(db, tenant.merchant, {
    storeId: tenant.storeId, enabled: false, expectedRevision: settings.settingsRevision,
  });
  await expect(updateCashOnDeliverySettings(db, tenant.merchant, {
    storeId: tenant.storeId, enabled: true, expectedRevision: settings.settingsRevision,
  })).rejects.toMatchObject({ code: "stale_revision" });

  const buyerId = "500001";
  const current = async () => (await buyerSession(tenant.connectionId, buyerId)).session;
  const click = async (match: string) => clickButton(
    tenant, provider, buyerId, (await current()).activeMessageId!, (text) => text.includes(match),
  );
  await sendText(tenant, provider, buyerId, "/start");
  await click("All products");
  await click("Classic tea");
  await click("Add to your cart");
  await click("Continue to cart (");
  await click("Continue to checkout");
  expect((await current()).checkoutStep).toBe("payment");
  expect(provider.message((await current()).activeMessageId!)?.text).toContain("Your cart is saved");
  const placed = await db.select().from(orders);
  expect(placed).toHaveLength(1);
  expect(placed[0].paymentStatus).toBe("cod_pending");

  await updateCashOnDeliverySettings(db, tenant.merchant, {
    storeId: tenant.storeId, enabled: true, expectedRevision: settings.settingsRevision + 1,
  });
  await click("Continue to checkout");
  expect((await current()).checkoutStep).toBe("zone");
});

test("handles both wallet proof paths, private screenshots and an interrupted resume", async () => {
  const admin = await adminPrincipal();
  const provider = new FixtureProvider(new Map([[TOKEN_A, BOT_A]]));
  const tenant = await checkoutTenant(admin, provider, { wallet: true, onHand: 5 });
  const first = await checkoutToReview(tenant, provider, "500001", { wallet: true });
  const beforeConfirm = provider.state.nextMessageId;
  expect(await webhook(tenant.connectionId, tenant.secret, callbackQuery({
    updateId: nextUpdateId(),
    from: "500001",
    messageId: first.reviewMessageId,
    data: first.confirmData,
  }), provider)).toBe("processed");

  const [walletOrder] = await db
    .select()
    .from(orders)
    .where(and(eq(orders.storeId, tenant.storeId), eq(orders.buyerId, first.buyerId)));
  expect(walletOrder.paymentMethod).toBe("manual_wallet");
  expect(walletOrder.paymentStatus).toBe("wallet_awaiting_proof");
  expect(walletOrder.paymentRecipientPhone).toBe("01000000000");

  const instructions = orderMessages(provider, "500001", walletOrder.orderNumber).find((message) =>
    message.keyboard?.flat().some((button) => button.text === "💳 Send transfer proof"),
  );
  expect(instructions).toBeTruthy();
  expect(instructions?.text).toContain("Vodafone Cash transfer instructions");
  expect(instructions?.text).toContain("EGP");
  expect(instructions?.text).toContain("Nokmel Wallet");
  expect(instructions?.text).toContain("01000000000");
  expect(instructions?.text).toContain("We received your order");
  expect(instructions?.text).not.toContain("Send the phone number");
  expect(instructions?.keyboard?.[0]?.[0]?.text).toBe("💳 Send transfer proof");
  expect([...provider.state.messages.values()].filter((message) =>
    message.chatId === "500001" && message.id >= beforeConfirm && !message.deleted,
  )).toEqual([instructions]);
  expect(provider.message(first.reviewMessageId)?.deleted).toBe(true);
  expect((await db.select().from(notificationIntents).where(eq(notificationIntents.orderId, walletOrder.id)))
    .map(({ kind }) => kind)).toEqual(["wallet_instructions"]);
  await changeStoreControl(db, admin, {
    storeId: tenant.storeId, command: "pause", expectedRevision: 0, operationKey: randomUUID(),
  });
  expect(await webhook(tenant.connectionId, tenant.secret, callbackQuery({
    updateId: nextUpdateId(), from: "500001", messageId: first.reviewMessageId, data: first.confirmData,
  }), provider)).toBe("processed");
  expect(orderMessages(provider, "500001", walletOrder.orderNumber)).toEqual([instructions]);

  const sessionAfterConfirm = await buyerSession(tenant.connectionId, "500001");
  expect(sessionAfterConfirm.session.paymentOrderId).toBe(walletOrder.id);
  expect(sessionAfterConfirm.session.paymentStep).toBe("sender_phone");

  const durableIds = orderMessages(provider, "500001", walletOrder.orderNumber).map(({ id }) => id);
  expect(await sendText(tenant, provider, "500001", "/orders")).toBe("processed");
  expect((await buyerSession(tenant.connectionId)).session.paymentStep).toBe("sender_phone");
  expect(durableIds.every((id) => provider.message(id)?.deleted === false)).toBe(true);
  expect(orderMessages(provider, "500001", walletOrder.orderNumber)
    .filter((message) => message.text?.includes("Vodafone Cash transfer instructions")))
    .toEqual([instructions]);

  const orderMessageIdsBeforeProof = orderMessages(provider, "500001", walletOrder.orderNumber).map(({ id }) => id);
  const beforeProofClick = provider.state.nextMessageId;
  expect(await clickButton(tenant, provider, "500001", instructions!.id, (text) =>
    text === "Send transfer proof",
  )).toBe("processed");
  const newPrompts = [...provider.state.messages.values()].filter((message) =>
    message.chatId === "500001" && message.id >= beforeProofClick && !message.deleted,
  );
  expect(newPrompts).toHaveLength(1);
  expect(newPrompts[0].text).toBe("Send the phone number you transferred from.");
  expect(newPrompts[0].keyboard ?? []).toHaveLength(0);
  expect(provider.message(instructions!.id)?.deleted).toBe(false);
  expect(orderMessages(provider, "500001", walletOrder.orderNumber).map(({ id }) => id))
    .toEqual(orderMessageIdsBeforeProof);
  expect(orderMessages(provider, "500001", walletOrder.orderNumber)
    .filter((message) => message.text?.includes("Vodafone Cash transfer instructions")))
    .toEqual([instructions]);
  expect(await sendText(tenant, provider, "500001", "not-a-phone")).toBe("processed");
  expect((await buyerSession(tenant.connectionId, "500001")).session.paymentStep).toBe("sender_phone");
  expect(await sendText(tenant, provider, "500001", "01100000007")).toBe("processed");
  let buyer = await buyerSession(tenant.connectionId, "500001");
  expect(buyer.session.paymentStep).toBe("proof");
  const proofPrompt = [...provider.state.messages.values()]
    .filter((message) => message.chatId === "500001" && !message.deleted)
    .find((message) => message.text?.includes("Send the transfer reference"));
  expect(proofPrompt).toBeTruthy();

  expect(await sendText(tenant, provider, "500001", "VF-REF-500001")).toBe("processed");
  buyer = await buyerSession(tenant.connectionId, "500001");
  expect(buyer.session.paymentStep).toBeNull();
  expect(buyer.session.paymentOrderId).toBeNull();
  const ack = [...provider.state.messages.values()].find(
    (message) =>
      message.chatId === "500001" &&
      !message.deleted &&
      message.text?.includes("Transfer proof received") &&
      message.text?.includes(walletOrder.orderNumber),
  );
  expect(ack).toBeTruthy();
  expect(ack?.keyboard?.flat().map((button) => button.text)).toContain("Return");
  expect(ack?.text).toContain("The store will review your transfer proof.");
  expect(ack?.text).not.toContain("Order total:");
  expect(provider.message(instructions!.id)?.deleted).toBe(false);
  expect(ack?.keyboard?.flat()).toContainEqual(expect.objectContaining({ text: "Track order" }));
  expect(await clickButton(tenant, provider, "500001", ack!.id, (text) => text === "Track order")).toBe("processed");
  expect((await buyerSession(tenant.connectionId, "500001")).session.lastOrderId).toBe(walletOrder.id);
  const [referenced] = await db
    .select()
    .from(manualPaymentEvidence)
    .where(eq(manualPaymentEvidence.orderId, walletOrder.id));
  expect(referenced.kind).toBe("reference");
  expect(referenced.referenceText).toBe("VF-REF-500001");
  expect(referenced.senderPhone).toBe("01100000007");

  expect(
    await clickButton(tenant, provider, "500001", ack!.id, (text) => text === "Return"),
  ).toBe("processed");
  buyer = await buyerSession(tenant.connectionId, "500001");
  expect(buyer.session.view).toBe("home");

  await changeStoreControl(db, admin, {
    storeId: tenant.storeId, command: "resume", expectedRevision: 1, operationKey: randomUUID(),
  });
  const second = await checkoutToReview(tenant, provider, "500002", { wallet: true });
  expect(await webhook(tenant.connectionId, tenant.secret, callbackQuery({
    updateId: nextUpdateId(),
    from: "500002",
    messageId: second.reviewMessageId,
    data: second.confirmData,
  }), provider)).toBe("processed");
  const [secondOrder] = await db
    .select()
    .from(orders)
    .where(and(eq(orders.storeId, tenant.storeId), eq(orders.buyerId, second.buyerId)));
  const secondInstructions = orderMessages(provider, "500002", secondOrder.orderNumber).find((message) =>
    message.keyboard?.flat().some((button) => button.text === "💳 Send transfer proof"),
  );
  expect(secondInstructions).toBeTruthy();

  expect(await sendText(tenant, provider, "500002", "01100000008")).toBe("processed");
  expect(await sendText(tenant, provider, "500002", "/start")).toBe("processed");
  expect(await clickButton(tenant, provider, "500002", secondInstructions!.id, (text) =>
    text === "Send transfer proof",
  )).toBe("processed");
  buyer = await buyerSession(tenant.connectionId, "500002");
  expect(buyer.session.paymentOrderId).toBe(secondOrder.id);
  expect(buyer.session.paymentStep).toBe("proof");

  const proofUpdate = nextUpdateId();
  const download = provider.downloadFile.bind(provider);
  const downloadProof = vi.spyOn(provider, "downloadFile").mockImplementation(async input => {
    const botId = BOT_A.id;
    expect(await canDownloadDiscoveryPaymentProof(db, tenant.storeId, botId, input.fileId)).toBe(true);
    expect(await canDownloadDiscoveryPaymentProof(db, randomUUID(), botId, input.fileId)).toBe(false);
    expect(await canDownloadDiscoveryPaymentProof(db, tenant.storeId, BOT_B.id, input.fileId)).toBe(false);
    expect(await canDownloadDiscoveryPaymentProof(db, tenant.storeId, botId, "unrelated-file")).toBe(false);
    return download(input);
  });
  expect(await webhook(
    tenant.connectionId,
    tenant.secret,
    privateMessage({ updateId: proofUpdate, from: "500002", media: true }),
    provider,
  )).toBe("processed");
  expect(downloadProof).toHaveBeenCalledTimes(1);
  downloadProof.mockRestore();
  expect(await canDownloadDiscoveryPaymentProof(db, tenant.storeId, BOT_A.id, "fixture-photo")).toBe(false);
  const [shot] = await db
    .select()
    .from(manualPaymentEvidence)
    .where(eq(manualPaymentEvidence.orderId, secondOrder.id));
  expect(shot.kind).toBe("screenshot");
  expect(shot.senderPhone).toBe("01100000008");
  expect(shot.byteSize).toBeGreaterThan(0);
  const [storedSecond] = await db
    .select()
    .from(orders)
    .where(eq(orders.id, secondOrder.id));
  expect(storedSecond.paymentStatus).toBe("wallet_under_review");
  expect(storedSecond.revision).toBe(secondOrder.revision + 1);
  const shotAck = [...provider.state.messages.values()].find(
    (message) =>
      message.chatId === "500002" &&
      !message.deleted &&
      message.text?.includes("Transfer proof received") &&
      message.text?.includes(secondOrder.orderNumber),
  );
  expect(shotAck?.keyboard?.flat().map((button) => button.text)).toContain("Return");
  buyer = await buyerSession(tenant.connectionId, "500002");
  expect(buyer.session.paymentStep).toBeNull();
});


test("a Rich product keeps its actions and checkout is always Classic", async () => {
  const previousFlag = process.env.TELEGRAM_RICH_STOREFRONT_ENABLED;
  process.env.TELEGRAM_RICH_STOREFRONT_ENABLED = "true";
  try {
    const provider = new FixtureProvider(new Map([[TOKEN_A, BOT_A]]));
    const admin = await adminPrincipal();
    const tenant = await checkoutTenant(admin, provider, { onHand: 5 });
    await allowPilot(tenant);
    expect(await sendText(tenant, provider, "500001", `/start p_${tenant.product.id}`)).toBe("processed");
    const { session: product } = await buyerSession(tenant.connectionId, "500001");
    expect(product.activeMessageKind).toBe("rich");
    expect(provider.calls("sendRichMessage")).toHaveLength(1);
    const productHtml = provider.message(product.activeMessageId!)?.text ?? "";
    expect(productHtml).toContain("<h1>Classic tea</h1>");
    expect(productHtml).toContain("125 EGP");
    expect(provider.message(product.activeMessageId!)?.keyboard?.flat().map((entry) => entry.text))
      .toContain("🛒 Add to your cart");
    expect(provider.calls("sendRichMessage").at(-1)?.rtl).toBe(false);

    const checkout = await checkoutToReview(tenant, provider, "500001");
    const reviewHtml = provider.message(checkout.reviewMessageId)?.text ?? "";
    expect(reviewHtml).toContain("Review your order before confirming");
    expect(reviewHtml).not.toContain("<h1>");
    expect(reviewHtml).toContain("Classic tea × 1 — \u2066125 EGP\u2069");
    expect(reviewHtml).toContain("Subtotal: \u2066125 EGP\u2069");
    expect(reviewHtml).toContain("Shipping: \u206625 EGP\u2069");
    expect(reviewHtml).toContain("Total: \u2066150 EGP\u2069");
    expect(provider.message(checkout.reviewMessageId)?.keyboard?.flat().map((entry) => entry.text))
      .toContain("✅ Confirm order — cash on delivery");

    expect(await webhook(tenant.connectionId, tenant.secret, callbackQuery({
      updateId: nextUpdateId(),
      from: "500001",
      messageId: checkout.reviewMessageId,
      data: checkout.confirmData,
    }), provider)).toBe("processed");
    const placed = await db
      .select()
      .from(orders)
      .where(and(eq(orders.storeId, tenant.storeId), eq(orders.buyerId, checkout.buyerId)));
    expect(placed).toHaveLength(1);
  } finally {
    if (previousFlag === undefined) delete process.env.TELEGRAM_RICH_STOREFRONT_ENABLED;
    else process.env.TELEGRAM_RICH_STOREFRONT_ENABLED = previousFlag;
  }
});

test("the menu recovers a hidden product even when a Rich send loses its response", async () => {
  const admin = await adminPrincipal();
  const provider = new FixtureProvider(new Map([[TOKEN_A, BOT_A]]));
  const tenant = await checkoutTenant(admin, provider);
  const menu = vi.spyOn(provider, "setPrivateCommands");
  const telemetry = vi.spyOn(console, "info").mockImplementation(() => {});
  try {
    vi.stubEnv("TELEGRAM_RICH_STOREFRONT_ENABLED", "true");
    await allowPilot(tenant);
    // The API menu must be acknowledged before even an approved bot exposes Rich.
    provider.queueFailure("setPrivateCommands", "provider_rejected");
    await sendText(tenant, provider, "500001", `/start p_${tenant.product.id}`);
    expect(provider.calls("sendRichMessage")).toHaveLength(0);
    expect(menu.mock.calls.flatMap(([input]) => input.commands.map(({ command }) => command))).toContain("simple");
    expect(menu.mock.calls.map(([input]) => input.languageCode)).toEqual([undefined, "ar"]);

    const before = (await buyerSession(tenant.connectionId)).session;
    const sendRich = provider.sendRichMessage.bind(provider);
    const send = vi.spyOn(provider, "sendRichMessage").mockImplementationOnce(async (input) => {
      await sendRich(input);
      throw new TelegramProviderError("ambiguous");
    });
    const raw = privateMessage({ updateId: nextUpdateId(), from: "500001", text: `/start p_${tenant.product.id}` });
    const classicSends = provider.calls("sendMessage").length;
    expect(await webhook(tenant.connectionId, tenant.secret, raw, provider)).toBe("abandoned");
    expect(await webhook(tenant.connectionId, tenant.secret, raw, provider)).toBe("abandoned");
    expect(send).toHaveBeenCalledTimes(1);
    expect(provider.calls("sendMessage")).toHaveLength(classicSends);
    expect(provider.message(before.activeMessageId!)?.deleted).toBe(false);
    const unconfirmed = provider.lastMessageFor("500001")!;
    expect(unconfirmed.id).not.toBe(before.activeMessageId);
    expect(telemetry).toHaveBeenCalledWith("telegram_storefront", {
      event: "api_delivery", surface: "rich", outcome: "unknown",
    });
    expect(telemetry.mock.calls.some(([, event]) => event?.event === "buyer_interaction")).toBe(false);

    expect(await sendText(tenant, provider, "500001", "/simple")).toBe("processed");
    const recovered = (await buyerSession(tenant.connectionId)).session;
    expect(recovered).toMatchObject({ simpleView: true, view: "product", productId: tenant.product.id });
    expect(provider.message(recovered.activeMessageId!)?.text).toContain("Classic view");
    await clickButton(tenant, provider, "500001", unconfirmed.id, (text) => text === "Add to your cart");
    const { buyer } = await buyerSession(tenant.connectionId);
    expect((await getBuyerCart(db, { buyerId: buyer.id, storeId: tenant.storeId })).items).toEqual([]);
    expect(telemetry).toHaveBeenCalledWith("telegram_storefront", {
      event: "buyer_interaction", surface: "classic_command",
    });
  } finally {
    telemetry.mockRestore();
  }
});

test("concurrent recovery preserves checkout and fences stale and repeated confirmation", async () => {
  const admin = await adminPrincipal();
  const provider = new FixtureProvider(new Map([[TOKEN_A, BOT_A]]));
  const tenant = await checkoutTenant(admin, provider, { onHand: 5 });
  const from = "500001";
  const checkout = await checkoutToReview(tenant, provider, from, { quantity: 2 });
  const original = (await buyerSession(tenant.connectionId)).session;
  const cartActor = { storeId: tenant.storeId, buyerId: checkout.buyerId };
  const before = await getBuyerCart(db, cartActor);
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const send = provider.sendMessage.bind(provider);
  vi.spyOn(provider, "sendMessage").mockImplementationOnce(async (input) => {
    entered.resolve();
    await release.promise;
    return send(input);
  });
  const recover = sendText(tenant, provider, from, "/simple");
  await entered.promise;
  const cartCommand = privateMessage({ updateId: nextUpdateId(), from, text: "/cart" });
  const run = (raw: string) => webhook(tenant.connectionId, tenant.secret, raw, provider);
  try {
    expect(await run(cartCommand)).toBe("retry");
    expect(await run(callbackQuery({
      updateId: nextUpdateId(), from, messageId: checkout.reviewMessageId, data: checkout.confirmData,
    }))).toBe("processed");
    expect(await db.select().from(orders)).toHaveLength(0);
  } finally {
    release.resolve();
    await recover;
  }
  expect(await run(cartCommand)).toBe("processed");
  expect(await run(cartCommand)).toBe("duplicate");
  expect((await buyerSession(tenant.connectionId)).session.view).toBe("cart");
  await sendText(tenant, provider, from, "/product");
  expect((await buyerSession(tenant.connectionId)).session.productId).toBe(tenant.product.id);
  await sendText(tenant, provider, from, "/orders");
  expect((await buyerSession(tenant.connectionId)).session.view).toBe("orders");
  await sendText(tenant, provider, from, "/checkout");
  const resumed = (await buyerSession(tenant.connectionId)).session;
  expect(resumed).toMatchObject({
    view: "checkout", checkoutStep: "review", checkoutQuoteId: original.checkoutQuoteId,
    locale: original.locale, simpleView: true, productId: original.productId,
  });
  expect(await getBuyerCart(db, cartActor)).toEqual(before);
  const confirmData = callbackButton(provider, resumed.activeMessageId!, (text) => text.includes("Confirm order"));
  const confirm = callbackQuery({ updateId: nextUpdateId(), from, messageId: resumed.activeMessageId!, data: confirmData });
  const repeat = callbackQuery({ updateId: nextUpdateId(), from, messageId: resumed.activeMessageId!, data: confirmData });
  await Promise.all([run(confirm), run(repeat)]);
  await run(confirm);
  const placed = await db.select().from(orders);
  expect(placed).toHaveLength(1);
  const receipts = orderMessages(provider, from, placed[0].orderNumber);
  expect(receipts).toHaveLength(1);
  await sendText(tenant, provider, from, "/start classic");
  expect(receipts[0].deleted).toBe(false);
});

test("a Classic preference stays with its buyer, store and bot across a bot replacement", async () => {
  const admin = await adminPrincipal();
  const provider = new FixtureProvider(new Map([[TOKEN_A, BOT_A], [TOKEN_B, BOT_B]]));
  const tenant = await checkoutTenant(admin, provider);
  const other = await activeTenant(admin, "B", TOKEN_B, BOT_B, provider);
  const from = "500001";
  const updateId = nextUpdateId();
  const recovery = privateMessage({ updateId, from, text: "/simple" });
  const product = privateMessage({ updateId, from, text: `/start p_${tenant.product.id}` });
  await webhook(tenant.connectionId, tenant.secret, recovery, provider);
  await sendText(tenant, provider, "500002", "/start");
  await sendText(other, provider, from, "/start");
  expect((await buyerSession(tenant.connectionId, "500002")).session.simpleView).toBe(false);
  expect((await buyerSession(other.connectionId, from)).session.simpleView).toBe(false);

  const replacementBotId = "900003";
  await db.update(channelConnections).set({ providerBotId: replacementBotId, classicCommandsReady: false })
    .where(eq(channelConnections.id, tenant.connectionId));
  expect(await webhook(tenant.connectionId, tenant.secret, product, provider)).toBe("processed");
  const replacement = await buyerSession(tenant.connectionId, from, replacementBotId);
  const original = await buyerSession(tenant.connectionId, from, BOT_A.id);
  expect(replacement.buyer.id).not.toBe(original.buyer.id);
  expect(replacement.session.simpleView).toBe(false);
  expect(original.session.simpleView).toBe(true);
  await db.update(channelConnections).set({ providerBotId: BOT_A.id, classicCommandsReady: false })
    .where(eq(channelConnections.id, tenant.connectionId));
  await sendText(tenant, provider, from, `/start p_${tenant.product.id}`);
  expect((await buyerSession(tenant.connectionId, from, BOT_A.id)).session.simpleView).toBe(true);
});

test("Rich rejection falls back to Native for send and edit without degrading the session", async () => {
  const previousFlag = process.env.TELEGRAM_RICH_STOREFRONT_ENABLED;
  process.env.TELEGRAM_RICH_STOREFRONT_ENABLED = "true";
  try {
    const provider = new FixtureProvider(new Map([[TOKEN_A, BOT_A]]));
    const admin = await adminPrincipal();
    const tenant = await checkoutTenant(admin, provider, { onHand: 5 });
    await allowPilot(tenant);
    provider.queueFailure("sendRichMessage", "rich_rejected");
    expect(await sendText(tenant, provider, "500001", `/start p_${tenant.product.id}`)).toBe("processed");
    let { session } = await buyerSession(tenant.connectionId, "500001");
    expect(session.simpleView).toBe(false);
    expect(session.activeMessageKind).toBe("text");
    expect(provider.message(session.activeMessageId!)?.text).not.toContain("<h1>");
    expect(provider.message(session.activeMessageId!)?.text).toContain("Classic tea");

    expect(await clickButton(tenant, provider, "500001", session.activeMessageId!, (text) =>
      text === "Add to your cart",
    )).toBe("processed");
    ({ session } = await buyerSession(tenant.connectionId, "500001"));
    expect(session.simpleView).toBe(false);
    expect(session.activeMessageKind).toBe("rich");
    expect(session.view).toBe("product");

    provider.queueFailure("editRichMessage", "rich_rejected");
    expect(await clickButton(tenant, provider, "500001", session.activeMessageId!, (text) =>
      text === "Add one +",
    )).toBe("processed");
    ({ session } = await buyerSession(tenant.connectionId, "500001"));
    expect(session.simpleView).toBe(false);
    expect(session.activeMessageKind).toBe("text");
    expect(session.view).toBe("product");
    expect(provider.message(session.activeMessageId!)?.text).toContain("In your cart: 2");
    expect(provider.message(session.activeMessageId!)?.keyboard?.flat().map((entry) => entry.text))
      .toContain("🛒 Continue to cart (2)");
  } finally {
    if (previousFlag === undefined) delete process.env.TELEGRAM_RICH_STOREFRONT_ENABLED;
    else process.env.TELEGRAM_RICH_STOREFRONT_ENABLED = previousFlag;
  }
});

test("Rich Arabic sets is_rtl on the provider message", async () => {
  const previousFlag = process.env.TELEGRAM_RICH_STOREFRONT_ENABLED;
  process.env.TELEGRAM_RICH_STOREFRONT_ENABLED = "true";
  try {
    const provider = new FixtureProvider(new Map([[TOKEN_A, BOT_A]]));
    const admin = await adminPrincipal();
    const tenant = await checkoutTenant(admin, provider, { onHand: 5 });
    await allowPilot(tenant);
    expect(await sendText(tenant, provider, "500001", "/lang ar")).toBe("processed");
    expect(await sendText(tenant, provider, "500001", `/start p_${tenant.product.id}`)).toBe("processed");
    const richCall = [...provider.state.calls]
      .reverse()
      .find((call) => call.method === "sendRichMessage" || call.method === "editRichMessage");
    expect(richCall?.rtl).toBe(true);
  } finally {
    if (previousFlag === undefined) delete process.env.TELEGRAM_RICH_STOREFRONT_ENABLED;
    else process.env.TELEGRAM_RICH_STOREFRONT_ENABLED = previousFlag;
  }
});

test("a quantity widget above available stock is rejected and refreshed to a Native card", async () => {
  const previousFlag = process.env.TELEGRAM_QUANTITY_WIDGET_ENABLED;
  process.env.TELEGRAM_QUANTITY_WIDGET_ENABLED = "true";
  try {
    const provider = new FixtureProvider(new Map([[TOKEN_A, BOT_A]]));
    const sendMessage = vi.spyOn(provider, "sendMessage");
    const sendPhoto = vi.spyOn(provider, "sendPhoto");
    const admin = await adminPrincipal();
    const tenant = await checkoutTenant(admin, provider, { onHand: 3 });
    await allowPilot(tenant);
    const { widget } = await openQuantityWidget(tenant, provider);
    expect(widget.activeMessageKind).toBe("widget");
    const widgetMessage = provider.message(widget.activeMessageId!);
    expect(widgetMessage?.text).toContain("Classic tea");
    const sent = provider.calls("sendQuantityWidget").at(-1);
    expect(sent?.caption).toContain("Classic tea");
    expect(sent?.text).not.toMatch(/<(input|select|textarea)\b/i);

    const raw = quantityQuery({
      from: "500001",
      messageId: widget.activeMessageId!,
      revision: widget.navigationRevision,
      priceMinor: 12_500,
      quantity: 4,
    });
    expect(await webhook(tenant.connectionId, tenant.secret, raw, provider)).toBe("processed");
    expect(provider.calls("answerQuantityWidget").at(-1)?.text).toBe("unavailable");

    const { buyer, session: after } = await buyerSession(tenant.connectionId, "500001");
    expect(after.view).toBe("product");
    expect(after.simpleView).toBe(false);
    const refreshed = provider.message(after.activeMessageId!);
    expect(refreshed?.text).toContain("The quantity, price or availability changed.");
    const text = refreshed?.text ?? "";
    const titleOffset = text.indexOf("Classic tea");
    expect(titleOffset).toBeGreaterThan(0);
    const nativeCall = (after.activeMessageKind === "photo" ? sendPhoto : sendMessage).mock.lastCall?.[0];
    expect(nativeCall).toMatchObject({
      entities: [
        { type: "bold", offset: titleOffset, length: 11 },
        { type: "bold", offset: titleOffset + 12, length: 20 },
      ],
    });
    expect(refreshed?.text).not.toContain("Choose quantity");
    const cart = await getBuyerCart(db, { buyerId: buyer.id, storeId: tenant.storeId });
    expect(cart.items).toHaveLength(0);
  } finally {
    if (previousFlag === undefined) delete process.env.TELEGRAM_QUANTITY_WIDGET_ENABLED;
    else process.env.TELEGRAM_QUANTITY_WIDGET_ENABLED = previousFlag;
  }
});

test("a quantity widget rejects an old message and applies one absolute cart update", async () => {
  const previousFlag = process.env.TELEGRAM_QUANTITY_WIDGET_ENABLED;
  process.env.TELEGRAM_QUANTITY_WIDGET_ENABLED = "true";
  try {
    const provider = new FixtureProvider(new Map([[TOKEN_A, BOT_A]]));
    const admin = await adminPrincipal();
    const tenant = await checkoutTenant(admin, provider, { onHand: 5 });
    await allowPilot(tenant);
    const { product, widget } = await openQuantityWidget(tenant, provider);

    const oldMessage = quantityQuery({
      from: "500001",
      messageId: product.activeMessageId!,
      revision: widget.navigationRevision,
      priceMinor: 12_500,
      quantity: 2,
    });
    expect(await webhook(tenant.connectionId, tenant.secret, oldMessage, provider)).toBe("processed");
    expect(provider.calls("answerQuantityWidget").at(-1)?.text).toBe("unavailable");
    const current = await buyerSession(tenant.connectionId, "500001");
    expect(current.session.view).toBe("quantity");
    expect(current.session.activeMessageId).toBe(widget.activeMessageId);

    const otherBuyer = quantityQuery({
      from: "500002",
      messageId: widget.activeMessageId!,
      revision: widget.navigationRevision,
      priceMinor: 12_500,
      quantity: 2,
    });
    expect(await webhook(tenant.connectionId, tenant.secret, otherBuyer, provider)).toBe("processed");
    expect(provider.calls("answerQuantityWidget").at(-1)?.text).toBe("unavailable");
    const other = await buyerSession(tenant.connectionId, "500002");
    expect(other.session.view).toBe("home");
    const otherCart = await getBuyerCart(db, { buyerId: other.buyer.id, storeId: tenant.storeId });
    expect(otherCart.items).toHaveLength(0);

    const valid = quantityQuery({
      from: "500001",
      messageId: widget.activeMessageId!,
      revision: widget.navigationRevision,
      priceMinor: 12_500,
      quantity: 2,
    });
    expect(await webhook(tenant.connectionId, tenant.secret, valid, provider)).toBe("processed");
    expect(provider.calls("answerQuantityWidget").at(-1)?.text).toBe("ok");
    expect(await webhook(tenant.connectionId, tenant.secret, valid, provider)).toBe("duplicate");

    const { buyer, session: after } = await buyerSession(tenant.connectionId, "500001");
    expect(after.view).toBe("product");
    expect(after.simpleView).toBe(false);
    const cart = await getBuyerCart(db, { buyerId: buyer.id, storeId: tenant.storeId });
    expect(cart.items).toHaveLength(1);
    expect(cart.items[0]?.quantity).toBe(2);
    expect(provider.message(after.activeMessageId!)?.keyboard?.flat().map((entry) => entry.text))
      .toContain("🛒 Continue to cart (2)");
  } finally {
    if (previousFlag === undefined) delete process.env.TELEGRAM_QUANTITY_WIDGET_ENABLED;
    else process.env.TELEGRAM_QUANTITY_WIDGET_ENABLED = previousFlag;
  }
});

test("disabling the pilot mid-journey preserves Widget quantities through Classic checkout and receipt", async () => {
  vi.stubEnv("TELEGRAM_QUANTITY_WIDGET_ENABLED", "true");
  const provider = new FixtureProvider(new Map([[TOKEN_A, BOT_A]]));
  const tenant = await checkoutTenant(await adminPrincipal(), provider, { onHand: 5 });
  await allowPilot(tenant);
  const from = "500001";
  const { widget } = await openQuantityWidget(tenant, provider, from);
  expect(widget.activeMessageKind).toBe("widget");
  const run = (raw: string) => webhook(tenant.connectionId, tenant.secret, raw, provider);
  expect(await run(quantityQuery({
    from, messageId: widget.activeMessageId!, revision: widget.navigationRevision,
    priceMinor: 12_500, quantity: 2,
  }))).toBe("processed");
  expect(provider.calls("answerQuantityWidget").at(-1)?.text).toBe("ok");
  const { buyer, session: product } = await buyerSession(tenant.connectionId, from);
  const actor = { storeId: tenant.storeId, buyerId: buyer.id };
  const before = await getBuyerCart(db, actor);
  expect(before.items.map(({ quantity }) => quantity)).toEqual([2]);

  expect(await clickButton(tenant, provider, from, product.activeMessageId!, (text) => text === "Choose quantity"))
    .toBe("processed");
  const { session: pending } = await buyerSession(tenant.connectionId, from);
  expect(pending.activeMessageKind).toBe("widget");
  const widgetSends = provider.calls("sendQuantityWidget").length;
  vi.stubEnv("TELEGRAM_QUANTITY_WIDGET_ENABLED", "false");
  vi.stubEnv("TELEGRAM_RICH_STOREFRONT_ENABLED", "false");
  const delayed = quantityQuery({
    from, messageId: pending.activeMessageId!, revision: pending.navigationRevision,
    priceMinor: 12_500, quantity: 3,
  });
  expect(await run(delayed)).toBe("processed");
  expect(provider.calls("answerQuantityWidget").at(-1)?.text).toBe("unavailable");
  expect(await run(delayed)).toBe("duplicate");
  expect(await getBuyerCart(db, actor)).toEqual(before);

  expect(await sendText(tenant, provider, from, "/cart")).toBe("processed");
  const { session: cart } = await buyerSession(tenant.connectionId, from);
  expect(provider.message(cart.activeMessageId!)?.text).toContain("Your cart (2)");
  const checkout = await finishCheckoutFromCart(tenant, provider, from);
  expect(provider.message(checkout.reviewMessageId)?.text).toContain("Total: \u2066275 EGP\u2069");
  const confirm = callbackQuery({
    updateId: nextUpdateId(), from, messageId: checkout.reviewMessageId, data: checkout.confirmData,
  });
  expect(await run(confirm)).toBe("processed");
  expect(await run(confirm)).toBe("duplicate");
  const placed = await db.select().from(orders).where(and(eq(orders.storeId, tenant.storeId), eq(orders.buyerId, buyer.id)));
  expect(placed).toHaveLength(1);
  expect(placed[0]).toMatchObject({ totalMinor: 27_500, paymentStatus: "cod_pending" });
  const receipts = orderMessages(provider, from, placed[0].orderNumber);
  expect(receipts).toHaveLength(1);
  await sendText(tenant, provider, from, "/start classic");
  expect(receipts[0].deleted).toBe(false);
  expect(provider.calls("sendQuantityWidget")).toHaveLength(widgetSends);
  expect(provider.calls("sendRichMessage")).toHaveLength(0);
});

test("a price change between widget render and save refreshes the card without writing the cart", async () => {
  const previousFlag = process.env.TELEGRAM_QUANTITY_WIDGET_ENABLED;
  process.env.TELEGRAM_QUANTITY_WIDGET_ENABLED = "true";
  try {
    const provider = new FixtureProvider(new Map([[TOKEN_A, BOT_A]]));
    const admin = await adminPrincipal();
    const tenant = await checkoutTenant(admin, provider, { onHand: 5 });
    await allowPilot(tenant);
    const { widget } = await openQuantityWidget(tenant, provider);
    const [current] = await db
      .select({ revision: products.revision })
      .from(products)
      .where(eq(products.id, tenant.product.id));
    await updateProduct(db, tenant.merchant, {
      storeId: tenant.storeId,
      productId: tenant.product.id,
      categoryId: tenant.category.id,
      slug: "classic-tea",
      nameAr: "شاي كلاسيك",
      nameEn: "Classic tea",
      priceMinor: 13_000,
      onHand: 5,
      expectedRevision: current!.revision,
      operationKey: randomUUID(),
    });

    const raw = quantityQuery({
      from: "500001",
      messageId: widget.activeMessageId!,
      revision: widget.navigationRevision,
      priceMinor: 12_500,
      quantity: 2,
    });
    expect(await webhook(tenant.connectionId, tenant.secret, raw, provider)).toBe("processed");
    expect(provider.calls("answerQuantityWidget").at(-1)?.text).toBe("unavailable");
    const { buyer, session: after } = await buyerSession(tenant.connectionId, "500001");
    expect(after.view).toBe("product");
    const refreshed = provider.message(after.activeMessageId!);
    expect(refreshed?.text).toContain("The quantity, price or availability changed.");
    expect(refreshed?.text).toContain("130 EGP");
    const cart = await getBuyerCart(db, { buyerId: buyer.id, storeId: tenant.storeId });
    expect(cart.items).toHaveLength(0);
  } finally {
    if (previousFlag === undefined) delete process.env.TELEGRAM_QUANTITY_WIDGET_ENABLED;
    else process.env.TELEGRAM_QUANTITY_WIDGET_ENABLED = previousFlag;
  }
});

test("a widget provider rejection falls back to Native without losing the cart or session", async () => {
  const previousFlag = process.env.TELEGRAM_QUANTITY_WIDGET_ENABLED;
  process.env.TELEGRAM_QUANTITY_WIDGET_ENABLED = "true";
  try {
    const provider = new FixtureProvider(new Map([[TOKEN_A, BOT_A]]));
    const admin = await adminPrincipal();
    const tenant = await checkoutTenant(admin, provider, { onHand: 5 });
    await allowPilot(tenant);
    expect(await sendText(tenant, provider, "500001", `/start p_${tenant.product.id}`)).toBe("processed");
    const { session: product } = await buyerSession(tenant.connectionId, "500001");
    expect(await clickButton(tenant, provider, "500001", product.activeMessageId!, (text) =>
      text === "Add to your cart",
    )).toBe("processed");
    expect(await sendText(tenant, provider, "500001", `/start p_${tenant.product.id}`)).toBe("processed");
    const { session: withCart } = await buyerSession(tenant.connectionId, "500001");
    expect(provider.message(withCart.activeMessageId!)?.keyboard?.flat().map((entry) => entry.text))
      .toContain("🛒 Continue to cart (1)");
    provider.queueFailure("sendQuantityWidget", "widget_rejected");
    expect(await clickButton(tenant, provider, "500001", withCart.activeMessageId!, (text) =>
      text.includes("Choose quantity"),
    )).toBe("processed");

    const { session: after } = await buyerSession(tenant.connectionId, "500001");
    expect(after.view).toBe("product");
    expect(after.simpleView).toBe(false);
    expect(after.activeMessageKind).not.toBe("widget");
    const fallback = provider.message(after.activeMessageId!);
    expect(fallback?.text).toContain("Classic tea");
    expect(fallback?.keyboard?.flat().map((entry) => entry.text)).toContain("🛒 Continue to cart (1)");
  } finally {
    if (previousFlag === undefined) delete process.env.TELEGRAM_QUANTITY_WIDGET_ENABLED;
    else process.env.TELEGRAM_QUANTITY_WIDGET_ENABLED = previousFlag;
  }
});

test("pages the same Classic cart and shows changed prices without altering quantities", async () => {
  const provider = new FixtureProvider(new Map([[TOKEN_A, BOT_A]]));
  const tenant = await checkoutTenant(await adminPrincipal(), provider);
  const buyerId = "500001";
  const chosen = [tenant.product];
  for (let number = 2; number <= 5; number++) {
    chosen.push(await addProduct(tenant.merchant, tenant.storeId, tenant.category.id, {
      slug: `tea-${number}`, nameAr: `شاي ${number}`, nameEn: `Tea ${number}`,
    }));
  }
  const session = async () => (await buyerSession(tenant.connectionId, buyerId)).session;
  for (const product of chosen) {
    await sendText(tenant, provider, buyerId, `/start p_${product.id}`);
    await clickButton(tenant, provider, buyerId, (await session()).activeMessageId!, (text) => text === "Add to your cart");
  }
  const last = chosen[4];
  const [row] = await db.select({ revision: products.revision }).from(products).where(eq(products.id, last.id));
  await updateProduct(db, tenant.merchant, {
    storeId: tenant.storeId, productId: last.id, categoryId: tenant.category.id,
    slug: "tea-5", nameAr: "شاي 5", nameEn: "Tea 5", priceMinor: 13_000, onHand: 4,
    expectedRevision: row.revision, operationKey: randomUUID(),
  });
  await clickButton(tenant, provider, buyerId, (await session()).activeMessageId!, (text) => text === "Continue to cart (5)");
  const activeId = (await session()).activeMessageId!;
  expect(provider.message(activeId)?.text).toContain("Page 1 of 2");
  expect(provider.message(activeId)?.text).toContain("Calculated at checkout");
  await clickButton(tenant, provider, buyerId, activeId, (text) => text === "Next");
  expect((await session()).activeMessageId).toBe(activeId);
  expect(provider.message(activeId)?.text).toContain("Page 2 of 2");
  expect(provider.message(activeId)?.text).toContain("Unit price changed");
  expect(provider.message(activeId)?.text).toContain("130 EGP");
  const { buyer } = await buyerSession(tenant.connectionId, buyerId);
  const cart = await getBuyerCart(db, { buyerId: buyer.id, storeId: tenant.storeId });
  expect(cart.items.map(({ quantity }) => quantity)).toEqual([1, 1, 1, 1, 1]);
  expect(provider.message(activeId)?.text).toContain("Entire cart summary");
  expect(provider.message(activeId)?.keyboard?.flat().map(({ text }) => text)).not.toContain("+");
  await clickButton(tenant, provider, buyerId, activeId, (text) => text === "Edit cart");
  expect(provider.message(activeId)?.text).toContain("Page 2 of 2");
  await clickButton(tenant, provider, buyerId, activeId, (text) => text === "Tea 5");
  expect((await session()).activeMessageId).toBe(activeId);
  expect(provider.message(activeId)?.keyboard?.flat().map(({ text }) => text)).toEqual(expect.arrayContaining(["+", "−"]));
  await clickButton(tenant, provider, buyerId, activeId, (text) => text === "+");
  expect((await getBuyerCart(db, { buyerId: buyer.id, storeId: tenant.storeId })).items.map(({ quantity }) => quantity))
    .toEqual([1, 1, 1, 1, 2]);
  await clickButton(tenant, provider, buyerId, activeId, (text) => text === "−");
  expect((await getBuyerCart(db, { buyerId: buyer.id, storeId: tenant.storeId })).items.map(({ quantity }) => quantity))
    .toEqual([1, 1, 1, 1, 1]);
  await clickButton(tenant, provider, buyerId, activeId, (text) => text === "Remove");
  expect(provider.message(activeId)?.text).toContain("Choose an item to edit.");
  await clickButton(tenant, provider, buyerId, activeId, (text) => text === "Done");
  expect((await session()).activeMessageId).toBe(activeId);
  expect(provider.message(activeId)?.text).toContain("Your cart (4)");
  expect(provider.message(activeId)?.text).not.toContain("Page 2");
  await clickButton(tenant, provider, buyerId, activeId, (text) => text === "Continue to checkout");
  expect((await session()).view).toBe("checkout");
});

test("custom storefront labels reach Classic and Smart surfaces without changing callbacks or checkout", async () => {
  const previousRich = process.env.TELEGRAM_RICH_STOREFRONT_ENABLED;
  const previousWidget = process.env.TELEGRAM_QUANTITY_WIDGET_ENABLED;
  process.env.TELEGRAM_RICH_STOREFRONT_ENABLED = "true";
  process.env.TELEGRAM_QUANTITY_WIDGET_ENABLED = "true";
  try {
    const provider = new FixtureProvider(new Map([[TOKEN_A, BOT_A]]));
    const tenant = await checkoutTenant(await adminPrincipal(), provider);
    await allowPilot(tenant);
    await setStorefrontLabels(tenant, {
      en: {
        browse: "Shop all courses",
        cart: "Bag",
        addToCart: "Put in bag",
        orders: "Purchases",
        askSeller: "Message seller",
        checkoutStart: "Start order",
      },
    });

    expect(await sendText(tenant, provider, "500001", `/start p_${tenant.product.id}`)).toBe("processed");
    const { session: product } = await buyerSession(tenant.connectionId, "500001");
    expect(provider.calls("sendRichMessage")).toHaveLength(1);
    expect(provider.message(product.activeMessageId!)?.keyboard?.flat().map(({ text }) => text))
      .toEqual(expect.arrayContaining(["🛒 Put in bag", "🛒 View bag (0)", "💬 Message seller", "Back"]));
    expect(await clickButton(tenant, provider, "500001", product.activeMessageId!, (text) => text === "Put in bag"))
      .toBe("processed");

    const { session: withCart } = await buyerSession(tenant.connectionId, "500001");
    expect(provider.message(withCart.activeMessageId!)?.text).toContain("In bag: 1");
    expect(await clickButton(tenant, provider, "500001", withCart.activeMessageId!, (text) =>
      text === "Continue to bag (1)",
    )).toBe("processed");

    const { session: cart } = await buyerSession(tenant.connectionId, "500001");
    const cartMessage = provider.message(cart.activeMessageId!);
    expect(cartMessage?.text).toContain("【 🛒 Bag (1) 】");
    expect(cartMessage?.keyboard?.flat()).toEqual(expect.arrayContaining([
      { text: "✅ Start order", callbackData: `o:${cart.navigationRevision}`, style: "success" },
      { text: "Edit bag", callbackData: `ge:${cart.navigationRevision}` },
    ]));
    expect(await clickButton(tenant, provider, "500001", cart.activeMessageId!, (text) => text === "Edit bag"))
      .toBe("processed");
    const { session: editor } = await buyerSession(tenant.connectionId, "500001");
    expect(provider.message(editor.activeMessageId!)?.text).toContain("Edit bag");
    expect(await clickButton(tenant, provider, "500001", editor.activeMessageId!, (text) => text === "Done"))
      .toBe("processed");

    const { session: reviewCart } = await buyerSession(tenant.connectionId, "500001");
    expect(await clickButton(tenant, provider, "500001", reviewCart.activeMessageId!, (text) => text === "Start order"))
      .toBe("processed");
    const { session: checkout } = await buyerSession(tenant.connectionId, "500001");
    expect(checkout.view).toBe("checkout");
    expect(provider.message(checkout.activeMessageId!)?.text).not.toContain("Start order");

    expect(await sendText(tenant, provider, "500001", "/start classic")).toBe("processed");
    const richSends = provider.calls("sendRichMessage").length;
    expect(await sendText(tenant, provider, "500001", `/start p_${tenant.product.id}`)).toBe("processed");
    expect(provider.calls("sendRichMessage")).toHaveLength(richSends);
    const { session: classic } = await buyerSession(tenant.connectionId, "500001");
    expect(provider.message(classic.activeMessageId!)?.keyboard?.flat().map(({ text }) => text))
      .toEqual(expect.arrayContaining(["🛒 Continue to bag (1)", "💬 Message seller"]));
  } finally {
    if (previousRich === undefined) delete process.env.TELEGRAM_RICH_STOREFRONT_ENABLED;
    else process.env.TELEGRAM_RICH_STOREFRONT_ENABLED = previousRich;
    if (previousWidget === undefined) delete process.env.TELEGRAM_QUANTITY_WIDGET_ENABLED;
    else process.env.TELEGRAM_QUANTITY_WIDGET_ENABLED = previousWidget;
  }
});

test.each(["relay", "discovery", "production"])("managed %s actual COD checkout sends its exact committed alert to the proven managed merchant once", async (mode) => {
  const admin = await adminPrincipal();
  const merchantChild = { id: "900003", username: "stage_merchant_child_bot" };
  const merchantToken = merchantChild.id + ":" + "C".repeat(35);
  const provider = new FixtureProvider(new Map([[TOKEN_A, BOT_A], [TOKEN_B, BOT_B], [merchantToken, merchantChild]]));
  const pilot = await checkoutTenant(admin, provider);
  const other = await activeTenant(admin, "other", TOKEN_B, BOT_B, provider);
  const production = mode === "production";
  const discovery = mode !== "relay";
  const stageOrigin = production ? "https://app.example.test" : "https://nokmel-rnd02c-staging.onrender.com";
  const edgeOrigin = mode === "discovery" ? stageOrigin : "https://edge.example.test";
  const ownerActor = "700001";
  const buyerActor = "500001";
  const managerId = production ? "8214498103" : "9114498103";
  const storefrontManagerId = production ? "8240192605" : "9140192605";
  const managerSecret = "M".repeat(43);
  // Seed the already accepted storefront binding in the disposable fixture.
  // The merchant child is provisioned below through the actual managed workflow.
  const now = new Date();
  await db.insert(managedBotEnrollments).values({
    storeId: pilot.storeId, ownerId: pilot.merchant.userId, telegramUserId: ownerActor,
    status: "active", approvedBy: admin.userId, approvedAt: now, reviewedAt: now,
  });
  await db.insert(managedBotAttempts).values({
    storeId: pilot.storeId, ownerId: pilot.merchant.userId, purpose: "storefront",
    managerBotId: storefrontManagerId, childBotId: BOT_A.id, telegramUserId: ownerActor,
    suggestedUsername: BOT_A.username, challengeHash: "fixture-" + randomUUID(),
    createdAt: now, expiresAt: new Date(now.getTime() + 60_000), provisionedAt: now,
  });
  await db.update(channelConnections).set({
    webhookUrl: edgeOrigin + "/api/channels/telegram/" + pilot.connectionId + "/webhook",
  }).where(eq(channelConnections.id, pilot.connectionId));
  Object.entries({
    NODE_ENV: "production", NOKMEL_DEPLOYMENT_ENV: "staging", NOKMEL_STAGING_ACCESS_ENABLED: "true",
    RENDER_SERVICE_ID: "srv-dcj6akuc6qcc73af6skg", APP_ORIGIN: stageOrigin, NOKMEL_STAGING_MANAGED_BOTS_SERVICE_ID: "srv-dcj6akuc6qcc73af6skg",
    NOKMEL_STAGING_MANAGED_BOTS_ENABLED: "true", NOKMEL_STAGING_MANAGED_BOTS_WEBHOOK_ORIGIN: edgeOrigin,
    NOKMEL_STAGING_TELEGRAM_EDGE_SECRET: "e".repeat(48),
    NOKMEL_STAGING_MANAGED_STORE_ID: pilot.storeId, NOKMEL_STAGING_MANAGED_OWNER_ID: pilot.merchant.userId,
    NOKMEL_STAGING_MANAGED_OWNER_TELEGRAM_ID: ownerActor, NOKMEL_STAGING_MANAGED_BUYER_TELEGRAM_ID: buyerActor,
    NOKMEL_STAGING_STOREFRONT_MANAGER_USERNAME: "nokmelxyz_bot",
    NOKMEL_STAGING_MERCHANT_MANAGER_USERNAME: "nokmelnotif_bot",
    NOKMEL_STAGING_STOREFRONT_MANAGER_TOKEN: "9140192605:" + "A".repeat(35),
    NOKMEL_STAGING_MERCHANT_MANAGER_TOKEN: managerId + ":" + "B".repeat(35),
    NOKMEL_STAGING_STOREFRONT_MANAGER_WEBHOOK_SECRET: "S".repeat(43),
    NOKMEL_STAGING_MERCHANT_MANAGER_WEBHOOK_SECRET: managerSecret,
    TELEGRAM_MANAGED_BOTS_ENABLED: "true", TELEGRAM_LINKING_APPROVED: "true", TELEGRAM_NOTIFICATION_BOT_APPROVED: "true",
    NOTIFICATION_SCHEDULER_APPROVED: "false",
  }).forEach(([k,v]) => vi.stubEnv(k,v));
  if (production) {
    for (const key of Object.keys(process.env).filter(k => k.startsWith("NOKMEL_STAGING_"))) vi.stubEnv(key, undefined);
    Object.entries({
      NOKMEL_DEPLOYMENT_ENV: "production", NOKMEL_STAGING_ACCESS_ENABLED: "false",
      RENDER_SERVICE_ID: "srv-productionfixture", NOKMEL_PRODUCTION_DISCOVERY_SERVICE_ID: "srv-productionfixture",
      NOKMEL_PRODUCTION_DISCOVERY_APP_ORIGIN: stageOrigin, NOKMEL_PRODUCTION_DISCOVERY_ENABLED: "true",
      TELEGRAM_WEBHOOK_ORIGIN: edgeOrigin,
      NOKMEL_PRODUCTION_STOREFRONT_MANAGER_ID: storefrontManagerId,
      NOKMEL_PRODUCTION_STOREFRONT_MANAGER_USERNAME: "prod_storefront_mgr_bot",
      NOKMEL_PRODUCTION_STOREFRONT_MANAGER_TOKEN: storefrontManagerId + ":" + "A".repeat(35),
      NOKMEL_PRODUCTION_STOREFRONT_MANAGER_WEBHOOK_SECRET: "S".repeat(43),
      NOKMEL_PRODUCTION_MERCHANT_MANAGER_ID: managerId,
      NOKMEL_PRODUCTION_MERCHANT_MANAGER_USERNAME: "prod_merchant_mgr_bot",
      NOKMEL_PRODUCTION_MERCHANT_MANAGER_TOKEN: managerId + ":" + "B".repeat(35),
      NOKMEL_PRODUCTION_MERCHANT_MANAGER_WEBHOOK_SECRET: managerSecret,
    }).forEach(([k,v]) => vi.stubEnv(k,v));
  } else if (mode === "discovery") {
    vi.stubEnv("NOKMEL_STAGING_TELEGRAM_INGRESS_MODE", "discovery");
    vi.stubEnv("NOKMEL_STAGING_BROWSER_ACCESS", "app-auth");
    vi.stubEnv("NOKMEL_STAGING_BROWSER_RENDER_SERVICE_ID", "srv-dcj6akuc6qcc73af6skg");
    for (const key of ["NOKMEL_STAGING_TELEGRAM_EDGE_SECRET", "NOKMEL_STAGING_MANAGED_STORE_ID",
      "NOKMEL_STAGING_MANAGED_OWNER_ID", "NOKMEL_STAGING_MANAGED_OWNER_TELEGRAM_ID", "NOKMEL_STAGING_MANAGED_BUYER_TELEGRAM_ID"])
      vi.stubEnv(key, undefined);
  }
  let requestedUsername = "";
  const managerProvider = {
    setManagerWebhook: vi.fn(async () => undefined),
    requestManagedBot: vi.fn(async (request: {suggestedUsername: string}) => {
      requestedUsername = request.suggestedUsername; return {messageId: 1};
    }),
    restrictManagedBotToOwner: vi.fn(async () => undefined),
    getManagedBotToken: vi.fn(async () => merchantToken),
  };
  const req = {storeId: pilot.storeId, owner: pilot.merchant, purpose: "merchant" as const};
  const attempt = (await managedBotAttempt(db, {...req, start: true}))!;
  const managerUpdate = (content: object) => handleManagedBotWebhook(db, {
    purpose: "merchant", secretHeader: managerSecret, managerProvider, provider,
    rawBody: Buffer.from(JSON.stringify({update_id: nextUpdateId(), message: {
      message_id: nextUpdateId(), chat: {id: Number(ownerActor), type: "private"},
      from: {id: Number(ownerActor), is_bot: false, first_name: "Owner"}, ...content,
    }})),
  });
  await managerUpdate({text: "/start " + new URL(attempt.managerLink!).searchParams.get("start")});
  expect(requestedUsername).toBeTruthy();
  merchantChild.username = requestedUsername;
  await managerUpdate({managed_bot_created: {bot: {id: Number(merchantChild.id), is_bot: true, username: requestedUsername}}});
  await provisionManagedBot(db, {...req, attemptId: attempt.id, managerProvider, provider});
  const notification = await getNotificationBotStatus(db, pilot.merchant, pilot.storeId);
  const [bot] = await db.select().from(notificationBots).where(eq(notificationBots.storeId, pilot.storeId));
  await handleNotificationBotWebhook(db, {
    botId: bot.id, secretHeader: notificationBotWebhookSecret(bot), provider,
    rawBody: privateMessage({ updateId: nextUpdateId(), from: ownerActor, text: "/start " + new URL(notification.attempt!.deepLink!).searchParams.get("start") }),
  });
  await confirmNotificationBotLink(db, pilot.merchant, {
    storeId: pilot.storeId, botId: bot.id, attemptId: notification.attempt!.id, operationKey: randomUUID(),
  });
  expect((await testNotificationBot(db, pilot.merchant, {storeId: pilot.storeId, operationKey: randomUUID(), provider})).status).toBe("sent");
  const older = await enqueueMerchantEventTx(db, {storeId: pilot.storeId, eventType: "order.placed", aggregateType: "order",
    aggregateId: randomUUID(), dedupeKey: "older-fixture", payload: {orderNumber: "NK-OLDER", totalMinor: 1000, currency: "EGP"}, now: new Date()});
  expect(older).toBeTruthy();
  const queued: (() => Promise<void>)[] = [];
  const schedule = (task: () => Promise<void>) => void queued.push(task);
  const buyer = await checkoutToReview(pilot, provider, buyerActor);
  const confirmRaw = callbackQuery({updateId: nextUpdateId(), from: buyerActor, messageId: buyer.reviewMessageId, data: buyer.confirmData});
  const send = (rawBody: string, connectionId = pilot.connectionId, secret = pilot.secret) =>
    handleTelegramWebhook(db, {connectionId, secretHeader: secret, rawBody, provider, appOrigin: stageOrigin, scheduleConversationDelivery: schedule});
  const sentCount = () => provider.calls("sendMessage").filter(call => call.chatId === ownerActor).length;
  const initial = sentCount();
  expect(await send(privateMessage({updateId: nextUpdateId(), from: buyerActor, text: "/start"}), other.connectionId, other.secret)).toBe("ignored");
  expect(await send(privateMessage({updateId: nextUpdateId(), from: "500002", text: "/start"}))).toBe(discovery ? "processed" : "ignored");
  expect(queued).toHaveLength(0);
  expect(await send(confirmRaw)).toBe("processed");
  const [order] = await db.select().from(orders).where(eq(orders.storeId, pilot.storeId));
  expect(order.paymentMethod).toBe("cod");
  expect(queued).toHaveLength(1);
  expect(sentCount()).toBe(initial);
  const [pending] = await db.select().from(notificationEvents).where(eq(notificationEvents.dedupeKey, `order.placed:${order.id}`));
  expect(pending.status).toBe("pending");
  const [connection] = await db.select().from(channelConnections).where(eq(channelConnections.id, pilot.connectionId));
  scheduleStagingOrderPlacedAlert(db, {schedule, connection, chatId: ownerActor, order, provider, appOrigin: stageOrigin});
  scheduleStagingOrderPlacedAlert(db, {schedule, connection, chatId: buyerActor, order: {...order, storeId: other.storeId}, provider, appOrigin: stageOrigin});
  expect(queued).toHaveLength(discovery ? 2 : 1);
  if (discovery) {
    // An arbitrary buyer may browse, but cannot dispatch another buyer's order.
    await queued[1]!();
    expect(sentCount()).toBe(initial);
  }
  if (production) {
    vi.stubEnv("NOKMEL_PRODUCTION_DISCOVERY_ENABLED", "false");
    await queued[0]!();
    expect(sentCount()).toBe(initial);
    vi.stubEnv("NOKMEL_PRODUCTION_DISCOVERY_ENABLED", "true");
  }
  await Promise.all([queued[0]!(), queued[0]!()]);
  expect(sentCount()).toBe(initial + 1);
  expect(provider.lastMessageFor(ownerActor)?.text).toContain(order.orderNumber);
  const [sent] = await db.select().from(notificationEvents).where(eq(notificationEvents.id, pending.id));
  expect(sent).toMatchObject({status: "sent", attempts: 1});
  const [untouched] = await db.select().from(notificationEvents).where(eq(notificationEvents.id, older!.id));
  expect(untouched).toEqual(older);
  expect(await send(confirmRaw)).toBe("duplicate");
  expect(queued).toHaveLength(discovery ? 2 : 1);
  expect(sentCount()).toBe(initial + 1);
});

test("buyer routes require the same connection, bot and a private numeric chat", () => {
  const row = { connectionId: randomUUID(), providerBotId: BOT_A.id, providerUserId: "500001" };
  expect(telegramBuyerChatId(row, row.connectionId, BOT_A.id)).toBe("500001");
  expect(telegramBuyerChatId(row, randomUUID(), BOT_A.id)).toBeNull();
  expect(telegramBuyerChatId(row, row.connectionId, BOT_B.id)).toBeNull();
  for (const providerUserId of ["", "0", "-100123", "buyer", "1.2"]) {
    expect(telegramBuyerChatId({ ...row, providerUserId }, row.connectionId, BOT_A.id)).toBeNull();
  }
});

test("receipt delivery cannot substitute another buyer, store or replacement storefront", async () => {
  const admin = await adminPrincipal();
  const provider = new FixtureProvider(new Map([[TOKEN_A, BOT_A], [TOKEN_B, BOT_B]]));
  const tenant = await checkoutTenant(admin, provider);
  const other = await activeTenant(admin, "B", TOKEN_B, BOT_B, provider);
  const from = "500001";
  const checkout = await checkoutToReview(tenant, provider, from);
  await sendText(other, provider, from, "/start");
  await sendText(tenant, provider, "500002", "/start");
  const foreign = await buyerSession(other.connectionId, from);
  const neighbor = await buyerSession(tenant.connectionId, "500002");
  provider.queueFailure("sendMessage", "provider_rejected");
  expect(await webhook(tenant.connectionId, tenant.secret, callbackQuery({
    updateId: nextUpdateId(), from, messageId: checkout.reviewMessageId, data: checkout.confirmData,
  }), provider)).toBe("retry");
  const [intent] = await db.select().from(notificationIntents)
    .where(eq(notificationIntents.buyerId, checkout.buyerId));
  expect(intent.status).toBe("failed");
  const transport = notificationTransport.createNotificationTransport(db, { provider, appOrigin: ORIGIN });
  const before = provider.calls("sendMessage").length;
  for (const wrong of [
    { ...intent, buyerId: neighbor.buyer.id },
    { ...intent, storeId: other.storeId, buyerId: foreign.buyer.id },
  ]) {
    expect(await transport.deliverBuyer({ intent: wrong })).toEqual({
      outcome: "terminal", errorCode: "order_missing",
    });
  }
  await db.update(channelConnections).set({ providerBotId: "900003" })
    .where(eq(channelConnections.id, tenant.connectionId));
  expect(await transport.deliverBuyer({ intent })).toEqual({
    outcome: "terminal", errorCode: "channel_buyer_missing",
  });
  expect(provider.calls("sendMessage")).toHaveLength(before);
});


// M02-B: real Telegram fixture ingress shares the existing commerce database
// with a second, process-local channel. No new runtime provider is registered.
type MockAction = Parameters<SecondChannelFixture["receive"]>[1]["action"];
const MOCK_BUYER = "500001";

function mockBuyer(channel: SecondChannelFixture, accountId: string, storeId: string, buyerKey = MOCK_BUYER) {
  const secret = channel.connect(accountId, storeId);
  return {
    accountId, secret, buyerKey,
    actor: channel.actor(accountId, secret, buyerKey),
    send: (action: MockAction, eventId: string = randomUUID()) =>
      channel.receive(secret, { accountId, eventId, buyerKey, action }),
  };
}

async function mockReview(buyer: ReturnType<typeof mockBuyer>, tenant: Awaited<ReturnType<typeof checkoutTenant>>) {
  await buyer.send({ kind: "add", productId: tenant.product.id });
  await buyer.send({ kind: "field", field: "customerName", value: "Buyer One" });
  await buyer.send({ kind: "field", field: "customerPhone", value: "+201000000001" });
  await buyer.send({ kind: "field", field: "addressText", value: "12 Nile Street, Cairo" });
  await buyer.send({ kind: "zone", zoneId: tenant.zone.id });
  await buyer.send({ kind: "cod" });
  const review = await buyer.send({ kind: "quote" });
  if (review.kind !== "quote") throw new Error("Expected a quote.");
  return review.value;
}

async function mockReceipt(orderId: string) {
  const [intent] = await db.select().from(notificationIntents).where(eq(notificationIntents.orderId, orderId));
  if (!intent) throw new Error("Expected a buyer intent.");
  return intent;
}

test("M02-B: a second channel shares commerce but isolates three stores, carts, replay and receipt routes", async () => {
  const admin = await adminPrincipal();
  const third = { suffix: "C", token: "10003:CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC", bot: { id: "900003", username: "nokmel_store_c_bot" } };
  const merchantToken = "10004:DDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDD";
  const provider = new FixtureProvider(new Map([
    [TOKEN_A, BOT_A], [TOKEN_B, BOT_B], [third.token, third.bot],
    [merchantToken, { id: "900004", username: "nokmel_merchant_m02_bot" }],
  ]));
  const a = await checkoutTenant(admin, provider, { onHand: 5 });
  const b = await checkoutTenant(admin, provider, { channel: { suffix: "B", token: TOKEN_B, bot: BOT_B }, priceMinor: 14_000, onHand: 5 });
  const c = await checkoutTenant(admin, provider, { channel: third, priceMinor: 16_000, onHand: 5 });

  // Use the existing merchant-bot linking flow against the local Telegram
  // fixture, not a live integration. Its event must still enqueue once.
  const linked = await startNotificationBotLink(db, a.merchant, {
    storeId: a.storeId, botToken: merchantToken, operationKey: randomUUID(), appOrigin: ORIGIN, provider,
  });
  const bot = await loadNotificationBot(db, a.storeId);
  if (!bot || !linked.deepLink) throw new Error("Expected merchant notification fixture.");
  const proof = new URL(linked.deepLink).searchParams.get("start");
  expect(proof).toBeTruthy();
  await handleNotificationBotWebhook(db, {
    botId: bot.id, secretHeader: notificationBotWebhookSecret(bot), provider,
    rawBody: privateMessage({ updateId: nextUpdateId(), from: "700001", text: "/start " + proof }),
  });
  await confirmNotificationBotLink(db, a.merchant, {
    storeId: a.storeId, botId: bot.id, attemptId: linked.attemptId, operationKey: randomUUID(),
  });
  expect((await testNotificationBot(db, a.merchant, {
    storeId: a.storeId, operationKey: randomUUID(), provider,
  })).status).toBe("sent");

  const channel = new SecondChannelFixture(db);
  const buyers = [mockBuyer(channel, "mock:page/a", a.storeId), mockBuyer(channel, "mock:page/b", b.storeId), mockBuyer(channel, "mock:page/c", c.storeId)];
  const [second, foreign, thirdBuyer] = buyers;
  expect(new Set(buyers.map(({ actor }) => actor.buyerId)).size).toBe(3);

  await expect(channel.receive(foreign.secret, {
    accountId: second.accountId, buyerKey: MOCK_BUYER, eventId: "opaque:event/1", action: { kind: "catalog" },
  })).rejects.toThrow("fixture_event_unauthorized");
  expect(await db.select().from(orders)).toHaveLength(0);
  for (const [index, tenant] of [a, b, c].entries()) {
    const view = await buyers[index]!.send({ kind: "catalog" }, "opaque:event/1");
    expect(view).toMatchObject({ kind: "catalog", value: { items: [{ id: tenant.product.id }] } });
  }
  await expect(foreign.send({ kind: "add", productId: a.product.id })).rejects.toMatchObject({ code: "cart_unavailable" });

  // Same external key, same store, genuinely different identities: the
  // Telegram one comes from authenticated fixture webhook processing.
  const telegram = await checkoutToReview(a, provider, MOCK_BUYER);
  expect(telegram.buyerId).not.toBe(second.actor.buyerId);
  const quote = await mockReview(second, a);
  expect(quote).toMatchObject({ buyerId: second.actor.buyerId, storeId: a.storeId, totalMinor: 15_000 });
  const tgCart = await getBuyerCart(db, { storeId: a.storeId, buyerId: telegram.buyerId });
  const otherCart = await getBuyerCart(db, second.actor);
  expect(tgCart.cart?.id).not.toBe(otherCart.cart?.id);
  expect(tgCart.items).toHaveLength(1);
  expect(otherCart.items).toHaveLength(1);
  const action = { kind: "confirm", checkoutKey: quote.checkoutKey, expectedVersion: quote.version } as const;
  await expect(foreign.send(action)).rejects.toMatchObject({ code: "not_found" });
  const telegramSends = provider.calls("sendMessage").length;
  const results = await Promise.all([second.send(action, "opaque:confirm/1"), second.send(action, "opaque:confirm/1")]);
  const first = results[0];
  if (first.kind !== "confirm") throw new Error("Expected a confirmed checkout.");
  expect(results[1]).toEqual(first);
  expect(first.value.replayed).toBe(false);
  expect(await second.send(action, "opaque:confirm/2")).toMatchObject({
    kind: "confirm", value: { replayed: true, order: { id: first.value.order.id } },
  });
  await expect(second.send({ kind: "cart" }, "opaque:confirm/1")).rejects.toThrow("fixture_event_conflict");
  const order = first.value.order;
  expect(order).toMatchObject({ storeId: a.storeId, buyerId: second.actor.buyerId, totalMinor: 15_000, paymentMethod: "cod", paymentStatus: "cod_pending", lines: [{ productId: a.product.id, quantity: 1, lineTotalMinor: 12_500 }] });
  expect(await db.select().from(orders)).toHaveLength(1);
  expect(await db.select().from(inventoryReservations)).toMatchObject([{ orderId: order.id, quantity: 1, status: "active" }]);
  expect(await db.select().from(notificationIntents)).toHaveLength(1);
  expect(await db.select().from(notificationEvents).where(eq(notificationEvents.dedupeKey, "order.placed:" + order.id))).toMatchObject([{ storeId: a.storeId, aggregateId: order.id, status: "pending" }]);

  for (const buyer of [foreign, thirdBuyer]) {
    expect(await buyer.send({ kind: "order", orderId: order.id })).toEqual({ kind: "order", value: null });
  }
  expect(await getBuyerOrder(db, { storeId: a.storeId, buyerId: telegram.buyerId }, order.id)).toBeNull();
  expect(await second.send({ kind: "order", orderId: order.id })).toMatchObject({ kind: "order", value: { id: order.id } });
  const intent = await mockReceipt(order.id);
  expect(await dispatchBuyerIntentById(db, { intentId: intent.id, transport: channel.transport, now: new Date() })).toBe("sent");
  expect(await dispatchBuyerIntentById(db, { intentId: intent.id, transport: channel.transport, now: new Date() })).toBe("skipped");
  expect(channel.deliveries).toMatchObject([{ accountId: second.accountId, buyerKey: MOCK_BUYER, orderId: order.id, messageRef: expect.stringMatching(/^mock-message:/) }]);
  expect(await mockReceipt(order.id)).toMatchObject({ status: "sent", deliveryMessageId: null });
  expect(provider.calls("sendMessage")).toHaveLength(telegramSends);

  // The existing Telegram flow still places and routes its own order.
  expect(await webhook(a.connectionId, a.secret, callbackQuery({
    updateId: nextUpdateId(), from: MOCK_BUYER, messageId: telegram.reviewMessageId, data: telegram.confirmData,
  }), provider)).toBe("processed");
  const [telegramOrder] = await db.select().from(orders).where(eq(orders.buyerId, telegram.buyerId));
  expect(telegramOrder).toBeTruthy();
  expect(await mockReceipt(telegramOrder.id)).toMatchObject({ status: "sent", deliveryMessageId: expect.any(Number) });
  expect(channel.deliveries).toHaveLength(1);
});

test("M02-B: concurrent Telegram and simulated checkout compete for one physical unit", async () => {
  const admin = await adminPrincipal();
  const provider = new FixtureProvider(new Map([[TOKEN_A, BOT_A]]));
  const tenant = await checkoutTenant(admin, provider, { onHand: 1 });
  const telegram = await checkoutToReview(tenant, provider, MOCK_BUYER);
  const channel = new SecondChannelFixture(db);
  const second = mockBuyer(channel, "mock:race", tenant.storeId);
  const quote = await mockReview(second, tenant);
  const [tg, simulated] = await Promise.allSettled([
    webhook(tenant.connectionId, tenant.secret, callbackQuery({
      updateId: nextUpdateId(), from: MOCK_BUYER, messageId: telegram.reviewMessageId, data: telegram.confirmData,
    }), provider),
    second.send({ kind: "confirm", checkoutKey: quote.checkoutKey, expectedVersion: quote.version }),
  ]);
  expect(tg).toMatchObject({ status: "fulfilled", value: "processed" });
  const placed = await db.select().from(orders);
  expect(placed).toHaveLength(1);
  expect(await db.select().from(inventoryReservations)).toMatchObject([{ orderId: placed[0]!.id, quantity: 1, status: "active" }]);
  expect(await db.select().from(notificationIntents)).toHaveLength(1);
  if (simulated.status === "rejected") {
    expect(simulated.reason).toMatchObject({ code: "out_of_stock" });
    expect(placed[0]!.buyerId).toBe(telegram.buyerId);
  } else {
    expect(simulated.value).toMatchObject({ kind: "confirm", value: { order: { id: placed[0]!.id } } });
    expect(placed[0]!.buyerId).toBe(second.actor.buyerId);
  }
});

test("M02-B: second-channel stale checkout and paused intake use the existing policies", async () => {
  const admin = await adminPrincipal();
  const provider = new FixtureProvider(new Map([[TOKEN_A, BOT_A]]));
  const tenant = await checkoutTenant(admin, provider, { onHand: 5 });
  const channel = new SecondChannelFixture(db);
  const second = mockBuyer(channel, "mock:policy", tenant.storeId);
  const quote = await mockReview(second, tenant);
  await second.send({ kind: "quantity", skuId: tenant.product.skuId, quantity: 2 });
  await expect(second.send({ kind: "confirm", checkoutKey: quote.checkoutKey, expectedVersion: quote.version }))
    .rejects.toMatchObject({ code: "checkout_stale" });
  const fresh = await second.send({ kind: "quote" });
  if (fresh.kind !== "quote") throw new Error("Expected a fresh quote.");
  await changeStoreControl(db, admin, {
    storeId: tenant.storeId, command: "pause", expectedRevision: 0, operationKey: randomUUID(),
  });
  await expect(second.send({ kind: "confirm", checkoutKey: fresh.value.checkoutKey, expectedVersion: fresh.value.version }))
    .rejects.toMatchObject({ code: "store_orders_paused" });
  expect(await db.select().from(orders)).toHaveLength(0);
  expect(await db.select().from(inventoryReservations)).toHaveLength(0);
  expect(await db.select().from(notificationIntents)).toHaveLength(0);
});

test("M02-B: revoked second-channel routes do not fall back and ambiguous sends are not retried", async () => {
  const admin = await adminPrincipal();
  const provider = new FixtureProvider(new Map([[TOKEN_A, BOT_A]]));
  const tenant = await checkoutTenant(admin, provider, { onHand: 5 });
  const channel = new SecondChannelFixture(db);
  const first = mockBuyer(channel, "mock:original", tenant.storeId);
  const quote = await mockReview(first, tenant);
  const result = await first.send({ kind: "confirm", checkoutKey: quote.checkoutKey, expectedVersion: quote.version });
  if (result.kind !== "confirm") throw new Error("Expected a confirmed order.");
  const original = await mockReceipt(result.value.order.id);
  channel.revoke(first.accountId);
  const replacement = mockBuyer(channel, "mock:replacement", tenant.storeId);
  expect(replacement.actor.buyerId).not.toBe(first.actor.buyerId);
  await expect(first.send({ kind: "cart" })).rejects.toThrow("fixture_event_unauthorized");
  const telegramSends = provider.calls("sendMessage").length;
  expect(await dispatchBuyerIntentById(db, { intentId: original.id, transport: channel.transport, now: new Date() })).toBe("terminal");
  expect(channel.deliveries).toHaveLength(0);
  expect(await mockReceipt(result.value.order.id)).toMatchObject({ status: "failed", lastErrorCode: "fixture_route_unavailable", nextAttemptAt: null });

  const secondQuote = await mockReview(replacement, tenant);
  const confirmed = await replacement.send({ kind: "confirm", checkoutKey: secondQuote.checkoutKey, expectedVersion: secondQuote.version });
  if (confirmed.kind !== "confirm") throw new Error("Expected a confirmed replacement order.");
  const pending = await mockReceipt(confirmed.value.order.id);
  channel.ambiguousNext = true;
  expect(await dispatchBuyerIntentById(db, { intentId: pending.id, transport: channel.transport, now: new Date() })).toBe("unknown");
  expect(await dispatchBuyerIntentById(db, { intentId: pending.id, transport: channel.transport, now: new Date(Date.now() + 86_400_000) })).toBe("skipped");
  expect(await mockReceipt(confirmed.value.order.id)).toMatchObject({ status: "unknown", nextAttemptAt: null });
  expect(channel.deliveries).toMatchObject([{ accountId: replacement.accountId, orderId: confirmed.value.order.id }]);
  expect(provider.calls("sendMessage")).toHaveLength(telegramSends);
});
