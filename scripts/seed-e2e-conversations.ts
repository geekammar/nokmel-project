import { randomUUID } from "node:crypto";
import { seedViewerTelegramAttempts } from "../tests/fixtures/viewer-telegram";
import { requireLocalFixtureDatabase, seedVerifiedFounder } from "../tests/fixtures/founder-mfa";
import { sql } from "drizzle-orm";
import { createDatabase } from "../src/db/create-database";
import {
  channelBuyers,
  channelConnections,
  conversationDeliveries,
  conversationMessages,
  conversationTelegramBindings,
  conversations,
  notificationBots,
  memberships,
  users,
} from "../src/db/schema";
import type { Transaction } from "../src/db/types";
import { encryptChannelSecret } from "../src/modules/channels/secret-box";
import type {
  ContextRef,
  ConversationStatus,
  DeliveryFailure,
  DeliveryStatus,
  SenderRole,
} from "../src/modules/conversations";
import {
  authenticateSession,
  bootstrapFirstAdmin,
  hashPassword,
} from "../src/modules/identity";
import {
  createCategory,
  createProduct,
  publishProduct,
} from "../src/modules/catalog";
import {
  acceptInvitation,
  createDraftStore,
  createShippingZone,
  getShippingFulfillmentSettings,
  issueInvitation,
  updateShippingFulfillmentSettings,
} from "../src/modules/stores";
import {
  addProductToCart,
  confirmCheckout,
  prepareCheckoutQuote,
  setCartZone,
  updateCartField,
} from "../src/modules/checkout";

const password = process.env.E2E_MERCHANT_PASSWORD ?? "correct horse battery staple";
const url = process.env.CONVERSATIONS_E2E_DATABASE_URL ?? process.env.DATABASE_URL;
if (!url) throw new Error("CONVERSATIONS_E2E_DATABASE_URL or DATABASE_URL is required.");
requireLocalFixtureDatabase(url);

// Synthetic key shared with the conversations-only Playwright server.
process.env.CHANNEL_SECRET_KEY = Buffer.alloc(32, 7).toString("base64");
const connection = createDatabase(url);
const db = connection.db;

type SeedMessage = {
  role: SenderRole;
  text: string;
  delivery: { status: DeliveryStatus; failure?: DeliveryFailure; externalMessageId?: string };
};

function fingerprint(): string {
  return randomUUID().replaceAll("-", "").padEnd(64, "0");
}

async function activateStore(storeId: string) {
  await db.execute(sql`update stores set status = 'active' where id = ${storeId}`);
}

async function createBot(
  tx: Transaction,
  storeId: string,
  ownerUserId: string,
  providerBotId: string,
): Promise<{ id: string; providerBotId: string; activatedAt: Date }> {
  const now = new Date();
  const [bot] = await tx.insert(channelConnections).values({
    storeId,
    provider: "telegram",
    status: "active",
    providerBotId,
    botUsername: `fixture_${providerBotId}_bot`,
    classicCommandsReady: true,
    botTokenCiphertext: encryptChannelSecret(`${providerBotId}:${"A".repeat(35)}`),
    webhookSecretHash: "fixture",
    webhookSecretCiphertext: "fixture",
    webhookUrl: "https://example.test/webhook",
    linkedByUserId: ownerUserId,
    linkedTelegramUserId: "90001",
    linkedTelegramChatId: "90001",
    linkedTelegramUsername: "fixture_owner",
    providerVerifiedAt: now,
    activatedAt: now,
  }).returning({ id: channelConnections.id, providerBotId: channelConnections.providerBotId, activatedAt: channelConnections.activatedAt });
  if (!bot.activatedAt || !bot.providerBotId) throw new Error("Store bot activation failed.");
  return { id: bot.id, providerBotId: bot.providerBotId, activatedAt: bot.activatedAt };
}

async function createNotificationBot(
  tx: Transaction,
  storeId: string,
  ownerUserId: string,
  providerBotId: string,
): Promise<{ id: string; providerBotId: string; activatedAt: Date; generation: number }> {
  const now = new Date();
  const [bot] = await tx.insert(notificationBots).values({
    storeId,
    provider: "telegram",
    status: "active",
    generation: 1,
    providerBotId,
    botUsername: `fixture_${providerBotId}_bot`,
    botTokenCiphertext: "fixture",
    webhookSecretHash: "fixture",
    webhookSecretCiphertext: "fixture",
    webhookUrl: "https://example.test/webhook",
    linkedTelegramUserId: "91001",
    linkedTelegramChatId: "91001",
    linkedTelegramUsername: "fixture_merchant",
    providerVerifiedAt: now,
    activatedAt: now,
    lastTestAt: now,
    lastTestStatus: "sent",
    createdByUserId: ownerUserId,
  }).returning();
  if (!bot.activatedAt || !bot.providerBotId) throw new Error("Notification bot activation failed.");
  return { id: bot.id, providerBotId: bot.providerBotId, activatedAt: bot.activatedAt, generation: bot.generation };
}

async function insertConversation(
  tx: Transaction,
  input: {
    storeId: string;
    buyerId: string;
    contextRef: ContextRef;
    context: Record<string, unknown>;
    status: ConversationStatus;
    lastActivityAt: Date;
    closed?: boolean;
    storeBot: { id: string; providerBotId: string };
    messages: SeedMessage[];
  },
) {
  const ids = input.messages.map(() => randomUUID());
  const [conversation] = await tx.insert(conversations).values({
    storeId: input.storeId,
    buyerId: input.buyerId,
    contextKind: input.contextRef.kind,
    contextId: "id" in input.contextRef ? input.contextRef.id : null,
    context: input.context as never,
    status: input.status,
    version: input.messages.length,
    lastSeq: input.messages.length,
    lastActivityAt: input.lastActivityAt,
    closedAt: input.closed ? input.lastActivityAt : null,
  }).returning({ id: conversations.id });
  const [owner] = await tx.execute<{ user_id: string }>(sql`
    select user_id from memberships where store_id = ${input.storeId} and role = 'owner' limit 1
  `);
  const ownerId = owner?.user_id;
  if (!ownerId) throw new Error("Seed store has no owner.");
  const rows = input.messages.map((message, index) => ({
    id: ids[index],
    storeId: input.storeId,
    conversationId: conversation.id,
    seq: index + 1,
    senderRole: message.role,
    senderBuyerId: message.role === "buyer" ? input.buyerId : null,
    senderUserId: message.role === "merchant" ? ownerId : null,
    text: message.text,
    parentId: index === 0 ? null : ids[index - 1],
    fingerprint: fingerprint(),
    createdAt: new Date(input.lastActivityAt.getTime() - (input.messages.length - index) * 60_000),
  }));
  await tx.insert(conversationMessages).values(rows);
  await tx.insert(conversationDeliveries).values(rows.map((row, index) => {
    const message = input.messages[index];
    const isBuyer = message.role === "buyer";
    const delivery = message.delivery;
    const noRoute = delivery.status === "failed" && delivery.failure === "no_route";
    const destination = noRoute ? null : JSON.stringify({
      v: 1,
      kind: "buyer",
      connectionId: input.storeBot.id,
      providerBotId: input.storeBot.providerBotId,
      chatId: "70001",
    });
    return {
      storeId: input.storeId,
      conversationId: conversation.id,
      messageId: row.id,
      recipientRole: isBuyer ? "merchant" as const : "buyer" as const,
      destination,
      routeStamp: destination ? `${input.storeBot.providerBotId}:seed` : null,
      status: delivery.status,
      failure: delivery.failure ?? null,
      attempts: delivery.status === "sent" || delivery.status === "unknown" ? 1 : 0,
      nextAttemptAt: row.createdAt,
      expiresAt: new Date(input.lastActivityAt.getTime() + 3_600_000),
      externalMessageId: delivery.externalMessageId ?? null,
    };
  }));
  return conversation.id;
}

async function main() {
  const existing = await db.execute<{ count: number }>(sql`select count(*)::int as count from users`);
  if (Number(existing[0]?.count ?? 0) !== 0) {
    throw new Error("The conversations E2E database must be empty before seeding.");
  }

  const adminUser = await bootstrapFirstAdmin(db, { email: "admin@example.test", password });
  const { principal: admin } = await seedVerifiedFounder(db, adminUser);

  async function createStoreWithOwner(name: string, email: string) {
    const created = await createDraftStore(db, admin, { name, operationKey: randomUUID() });
    const invitation = await issueInvitation(db, admin, {
      storeId: created.store.id,
      email,
      role: "owner",
      ttlHours: 72,
      operationKey: randomUUID(),
    });
    if (!invitation.token) throw new Error("Expected an invitation token.");
    const { token, verificationCode } = invitation;
    const accepted = await acceptInvitation(db, { token, verificationCode, password });
    const principal = await authenticateSession(db, accepted.session.sessionToken);
    if (!principal) throw new Error("Expected an authenticated merchant.");
    return { storeId: created.store.id, principal, ownerUserId: accepted.user.id };
  }

  const inbox = await createStoreWithOwner("Inbox Store", "inbox-a@example.test");
  // This script refuses non-loopback databases: this viewer never provisions a
  // real merchant account or uses the Founder invitation path.
  const [viewer] = await db.insert(users).values({
    email: "inbox-viewer@example.test", passwordHash: await hashPassword(password),
  }).returning({ id: users.id });
  await db.insert(memberships).values({ storeId: inbox.storeId, userId: viewer.id, role: "viewer" });
  const linking = await createStoreWithOwner("Private Linking Fixture", "linking-owner@example.test");
  await db.insert(memberships).values({ storeId: linking.storeId, userId: viewer.id, role: "viewer" });
  await activateStore(linking.storeId);
  await db.transaction(async (tx) => {
    const storeBot = await createBot(tx, linking.storeId, linking.ownerUserId, "880010");
    const notificationBot = await createNotificationBot(tx, linking.storeId, linking.ownerUserId, "880011");
    await seedViewerTelegramAttempts(tx, {
      storeId: linking.storeId, connectionId: storeBot.id, botId: notificationBot.id,
    });
  });
  const other = await createStoreWithOwner("Other Store", "inbox-b@example.test");
  const readOnly = await createStoreWithOwner("Read-only Store", "inbox-readonly@example.test");

  const inboxBots = await db.transaction(async (tx) => {
    const storeBot = await createBot(tx, inbox.storeId, inbox.ownerUserId, "880001");
    return { storeBot };
  });
  const otherBots = await db.transaction(async (tx) => {
    const storeBot = await createBot(tx, other.storeId, other.ownerUserId, "880002");
    const notificationBot = await createNotificationBot(tx, other.storeId, other.ownerUserId, "880003");
    await tx.insert(conversationTelegramBindings).values({
      storeId: other.storeId,
      notificationBotId: notificationBot.id,
      providerBotId: notificationBot.providerBotId,
      activationStamp: `${notificationBot.generation}:${notificationBot.activatedAt.toISOString()}`,
      userId: other.ownerUserId,
      chatId: "91001",
      telegramUserId: "91001",
      verifiedAt: notificationBot.activatedAt,
      testedAt: notificationBot.activatedAt,
      consentedAt: notificationBot.activatedAt,
    });
    return { storeBot, notificationBot };
  });
  const readOnlyBots = await db.transaction(async (tx) => {
    const storeBot = await createBot(tx, readOnly.storeId, readOnly.ownerUserId, "880004");
    return { storeBot };
  });

  const buyers = await db.transaction(async (tx) => {
    const [sara, omar, nadia] = await tx.insert(channelBuyers).values([
      {
        storeId: inbox.storeId, connectionId: inboxBots.storeBot.id,
        providerBotId: inboxBots.storeBot.providerBotId, providerUserId: "70001", displayName: "Sara",
      },
      {
        storeId: inbox.storeId, connectionId: inboxBots.storeBot.id,
        providerBotId: inboxBots.storeBot.providerBotId, providerUserId: "70002", displayName: "Omar",
      },
      {
        storeId: other.storeId, connectionId: otherBots.storeBot.id,
        providerBotId: otherBots.storeBot.providerBotId, providerUserId: "70003", displayName: "Nadia",
      },
    ]).returning();
    const [readOnlyBuyer] = await tx.insert(channelBuyers).values({
      storeId: readOnly.storeId, connectionId: readOnlyBots.storeBot.id,
      providerBotId: readOnlyBots.storeBot.providerBotId, providerUserId: "70004", displayName: "Mona",
    }).returning();
    return { sara, omar, nadia, readOnlyBuyer };
  });

  const category = await createCategory(db, inbox.principal, {
    storeId: inbox.storeId,
    slug: "inbox-tea",
    nameAr: "شاي",
    nameEn: "Tea",
    operationKey: randomUUID(),
  });
  const product = await createProduct(db, inbox.principal, {
    storeId: inbox.storeId,
    categoryId: category.id,
    slug: "inbox-tea",
    nameAr: "شاي المزرعة",
    nameEn: "Farm tea",
    priceMinor: 12000,
    onHand: 20,
    operationKey: randomUUID(),
  });
  await publishProduct(db, inbox.principal, {
    storeId: inbox.storeId,
    productId: product.id,
    expectedRevision: product.revision,
    operationKey: randomUUID(),
  });
  const zone = await createShippingZone(db, inbox.principal, {
    storeId: inbox.storeId,
    nameAr: "القاهرة",
    nameEn: "Cairo",
    feeMinor: 2500,
    operationKey: randomUUID(),
  });
  // The seeded order fixture selects a delivery group, so the store uses
  // area-based pricing rather than the new-store free-shipping default.
  const current = await getShippingFulfillmentSettings(db, inbox.principal, inbox.storeId);
  await updateShippingFulfillmentSettings(db, inbox.principal, {
    storeId: inbox.storeId,
    fulfillmentMethod: current.fulfillmentMethod,
    pickupInstructionsAr: current.pickupInstructionsAr,
    pickupInstructionsEn: current.pickupInstructionsEn,
    pickupCustomerNameRequirement: current.pickupCustomerNameRequirement,
    pickupCustomerPhoneRequirement: current.pickupCustomerPhoneRequirement,
    pricingMode: "area",
    otherAreaPolicy: { kind: "inquiry" },
    expectedRevision: current.settingsRevision,
    operationKey: randomUUID(),
  });
  await activateStore(inbox.storeId);
  const orderBuyerId = buyers.omar.id;
  const orderBuyer = { buyerId: orderBuyerId, storeId: inbox.storeId };
  await addProductToCart(db, orderBuyer, { productId: product.id });
  await updateCartField(db, orderBuyer, { field: "customerName", value: "Omar" });
  await updateCartField(db, orderBuyer, { field: "customerPhone", value: "+201000000001" });
  await updateCartField(db, orderBuyer, { field: "addressText", value: "Synthetic street" });
  await setCartZone(db, orderBuyer, { zoneId: zone.id });
  const orderQuote = await prepareCheckoutQuote(db, orderBuyer);
  const order = await confirmCheckout(db, orderBuyer, {
    checkoutKey: orderQuote.checkoutKey,
    expectedVersion: orderQuote.version,
  });
  await activateStore(other.storeId);

  const base = Date.now() - 10 * 60_000;
  const at = (minutes: number) => new Date(base + minutes * 60_000);

  const threadOne = await db.transaction(async (tx) => insertConversation(tx, {
    storeId: inbox.storeId,
    buyerId: buyers.sara.id,
    contextRef: { kind: "product", id: product.id },
    context: { kind: "product", nameAr: product.nameAr, nameEn: product.nameEn },
    status: "waiting_for_merchant",
    lastActivityAt: at(5),
    storeBot: inboxBots.storeBot,
    messages: Array.from({ length: 31 }, (_, index) => ({
      role: index % 2 === 0 ? "buyer" as const : "merchant" as const,
      text: index === 30
        ? "هل يوجد سعر خاص لخمس قطع؟ هذا آخر سؤال في سلسلة طويلة."
        : `${index % 2 === 0 ? "سؤال" : "رد"} رقم ${index + 1} عن الشاي`,
      delivery: index % 2 === 0
        ? { status: "failed" as const, failure: "no_route" as const }
        : { status: "sent" as const, externalMessageId: `seed-1-${index}` },
    })),
  }));

  const threadTwo = await db.transaction(async (tx) => insertConversation(tx, {
    storeId: inbox.storeId,
    buyerId: buyers.omar.id,
    contextRef: { kind: "order", id: order.order.id },
    context: { kind: "order", number: order.order.orderNumber },
    status: "waiting_for_merchant",
    lastActivityAt: at(4),
    storeBot: inboxBots.storeBot,
    messages: [
      {
        role: "buyer",
        text: "هل يمكن شحن الطلب غدًا؟",
        delivery: { status: "failed", failure: "no_route" },
      },
      {
        role: "merchant",
        text: "نعم، نجهّز الطلب صباح الغد.",
        delivery: { status: "unknown", failure: "ambiguous" },
      },
      {
        role: "buyer",
        text: "تمام، شكرًا. هل يوجد تأكيد للتسليم؟",
        delivery: { status: "failed", failure: "no_route" },
      },
    ],
  }));

  const threadThree = await db.transaction(async (tx) => insertConversation(tx, {
    storeId: inbox.storeId,
    buyerId: buyers.sara.id,
    contextRef: { kind: "store" },
    context: { kind: "store" },
    status: "waiting_for_buyer",
    lastActivityAt: at(2),
    storeBot: inboxBots.storeBot,
    messages: [
      {
        role: "buyer",
        text: "هل المتجر يفتح الجمعة؟",
        delivery: { status: "failed", failure: "no_route" },
      },
      {
        role: "merchant",
        text: "نعم، من العاشرة صباحًا حتى السادسة مساءً.",
        delivery: { status: "failed", failure: "blocked" },
      },
    ],
  }));

  const threadFour = await db.transaction(async (tx) => insertConversation(tx, {
    storeId: inbox.storeId,
    buyerId: buyers.omar.id,
    contextRef: { kind: "cart" },
    context: { kind: "cart", itemCount: 2 },
    status: "closed",
    lastActivityAt: at(1),
    closed: true,
    storeBot: inboxBots.storeBot,
    messages: [
      {
        role: "buyer",
        text: "سأكمل الطلب لاحقًا.",
        delivery: { status: "failed", failure: "no_route" },
      },
      {
        role: "merchant",
        text: "حسنًا، السلة محفوظة لديك. تواصل معنا عند الحاجة.",
        delivery: { status: "sent", externalMessageId: "seed-4-1" },
      },
    ],
  }));

  const threadFive = await db.transaction(async (tx) => insertConversation(tx, {
    storeId: inbox.storeId,
    buyerId: buyers.sara.id,
    contextRef: { kind: "cart" },
    context: { kind: "cart", itemCount: 1 },
    status: "waiting_for_merchant",
    lastActivityAt: at(3),
    storeBot: inboxBots.storeBot,
    messages: [
      {
        role: "buyer",
        text: "هل يمكن إضافة كيس شاي مجاني؟",
        delivery: { status: "failed", failure: "no_route" },
      },
    ],
  }));

  const otherThread = await db.transaction(async (tx) => insertConversation(tx, {
    storeId: other.storeId,
    buyerId: buyers.nadia.id,
    contextRef: { kind: "store" },
    context: { kind: "store" },
    status: "waiting_for_merchant",
    lastActivityAt: new Date(),
    storeBot: otherBots.storeBot,
    messages: [
      {
        role: "buyer",
        text: "هل تتوفر خدمة التوصيل للمنصورة؟",
        delivery: { status: "pending" },
      },
    ],
  }));

  const readOnlyThread = await db.transaction(async (tx) => insertConversation(tx, {
    storeId: readOnly.storeId,
    buyerId: buyers.readOnlyBuyer.id,
    contextRef: { kind: "store" },
    context: { kind: "store" },
    status: "waiting_for_merchant",
    lastActivityAt: new Date(),
    storeBot: readOnlyBots.storeBot,
    messages: [
      {
        role: "buyer",
        text: "استفسار تجريبي لمتجر موقوف.",
        delivery: { status: "failed", failure: "no_route" },
      },
    ],
  }));

  await db.execute(sql`update stores set status = 'suspended' where id = ${readOnly.storeId}`);

  process.stdout.write(`${JSON.stringify({
    seeded: true,
    stores: { inbox: inbox.storeId, other: other.storeId, readOnly: readOnly.storeId },
    conversations: {
      pagination: threadOne,
      unknown: threadTwo,
      blocked: threadThree,
      closed: threadFour,
      noRoute: threadFive,
      other: otherThread,
      readOnly: readOnlyThread,
    },
    emails: {
      inbox: "inbox-a@example.test",
      other: "inbox-b@example.test",
      readOnly: "inbox-readonly@example.test",
    },
  })}\n`);
}

main()
  .catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.stack ?? error.message : "seed failed"}\n`);
    process.exitCode = 1;
  })
  .finally(async () => {
    await connection.close();
  });
