import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import {
  conversationTelegramBindings,
  conversationTelegramPolicies,
  managedBotAttempts,
  managedBotEnrollments,
  memberships,
  notificationBots,
  notificationEvents,
  notificationTargets,
  stores,
  users,
} from "../../src/db/schema";
import type { Database } from "../../src/db/types";
import {
  confirmNotificationBotLink,
  createNotificationTransport,
  createTelegramManagerProvider,
  disconnectNotificationBot,
  getMerchantAssistantOverview,
  handleManagedBotWebhook,
  handleNotificationBotWebhook,
  managedBotAttempt,
  notificationBotWebhookSecret,
  provisionManagedBot,
  testNotificationBot,
  type TelegramProvider,
} from "../../src/modules/channels";
import {
  type TelegramManagerProvider,
  type TelegramSendMessage,
} from "../../src/modules/channels/telegram-provider";
import * as recipientInspection from "../../src/modules/channels/merchant-notification-recipient";
import { hashChannelSecret } from "../../src/modules/channels/secret-box";
import { dispatchNotificationEvents, enqueueOrderPlacedTx } from "../../src/modules/notifications";
import { bootstrapFirstAdmin, type Principal } from "../../src/modules/identity";
import { acceptInvitation, createDraftStore, issueInvitation } from "../../src/modules/stores";
import { seedVerifiedFounder } from "../fixtures/founder-mfa";
import {
  createDisposableDatabase,
  openDatabase,
  truncateIdentityTables,
  type DisposableDatabase,
} from "./support";

let disposable: DisposableDatabase;
let db: Database;
let close: () => Promise<void>;

const ORIGIN = "https://dashboard.example.test";
const INGRESS = "https://telegram.example.test";
const SECRET_S = "S".repeat(43);
const SECRET_M = "M".repeat(43);
const TG_USER_ID = "770001";

beforeAll(async () => {
  disposable = await createDisposableDatabase("ma_i_integration");
  ({ db, close } = openDatabase(disposable.url));
});

afterAll(async () => {
  await close?.();
  await disposable?.drop();
});

afterEach(() => vi.unstubAllEnvs());

beforeEach(async () => {
  await truncateIdentityTables(db);
  vi.stubEnv("APP_ORIGIN", ORIGIN);
  vi.stubEnv("TELEGRAM_WEBHOOK_ORIGIN", INGRESS);
  vi.stubEnv("CHANNEL_SECRET_KEY", Buffer.alloc(32, 7).toString("base64"));
  vi.stubEnv("TELEGRAM_MANAGED_BOTS_ENABLED", "true");
  vi.stubEnv("TELEGRAM_LINKING_APPROVED", "true");
  vi.stubEnv("TELEGRAM_NOTIFICATION_BOT_APPROVED", "true");
  vi.stubEnv("NOKMEL_DEPLOYMENT_ENV", "test");
  vi.stubEnv("NOKMEL_TEST_STOREFRONT_MANAGER_USERNAME", "fixturestore_bot");
  vi.stubEnv("NOKMEL_TEST_MERCHANT_MANAGER_USERNAME", "fixturemerchant_bot");
  vi.stubEnv("NOKMEL_TEST_STOREFRONT_MANAGER_ID", "10001");
  vi.stubEnv("NOKMEL_TEST_MERCHANT_MANAGER_ID", "10002");
  vi.stubEnv("NOKMEL_TEST_STOREFRONT_MANAGER_TOKEN", `10001:${"A".repeat(35)}`);
  vi.stubEnv("NOKMEL_TEST_MERCHANT_MANAGER_TOKEN", `10002:${"B".repeat(35)}`);
  vi.stubEnv("NOKMEL_TEST_STOREFRONT_MANAGER_WEBHOOK_SECRET", SECRET_S);
  vi.stubEnv("NOKMEL_TEST_MERCHANT_MANAGER_WEBHOOK_SECRET", SECRET_M);
  vi.stubEnv("CONVERSATIONS_ENABLED", "false");
});

function makeProvider() {
  const sent: TelegramSendMessage[] = [];
  let seq = 100;
  const send = vi.fn(async (input: TelegramSendMessage) => {
    sent.push(input);
    return { messageId: ++seq };
  });
  const provider: TelegramProvider = {
    getMe: vi.fn(async ({ token }) => {
      const id = token.split(":")[0]!;
      return { id, username: "nkm_assistant_bot" };
    }),
    getWebhookUrl: vi.fn(async () => ""),
    setWebhook: vi.fn(async () => {}),
    sendMessage: send,
    sendClassifiedMessage: send,
    editMessageText: vi.fn(async () => {}),
    editMessageMedia: vi.fn(async () => {}),
    sendPhoto: vi.fn(async () => ({ messageId: ++seq })),
    deleteMessage: vi.fn(async () => {}),
    downloadFile: vi.fn(async () => Buffer.from("x")),
    answerCallbackQuery: vi.fn(async () => {}),
  };
  const managerProvider: TelegramManagerProvider = {
    ...createTelegramManagerProvider(),
    requestManagedBot: vi.fn(async () => ({ messageId: ++seq })),
    restrictManagedBotToOwner: vi.fn(async () => undefined),
    getManagedBotToken: vi.fn(async ({ botId }) => `${botId}:${"Z".repeat(35)}`),
    setManagerWebhook: vi.fn(async () => {}),
  };
  return { provider, managerProvider, sent };
}

async function setupStoreAndActors() {
  const adminUser = await bootstrapFirstAdmin(db, {
    email: "admin-mai@example.test",
    password: "fixture-password-1234",
  });
  const { principal: admin } = await seedVerifiedFounder(db, adminUser);
  const { store } = await createDraftStore(db, admin, {
    name: "MA-I Store",
    operationKey: randomUUID(),
  });
  await db.update(stores).set({ status: "active", defaultLocale: "en" }).where(eq(stores.id, store.id));

  const inviteOwner = await issueInvitation(db, admin, {
    storeId: store.id,
    email: "owner-mai@example.test",
    role: "owner",
    ttlHours: 24,
    operationKey: randomUUID(),
  });
  const acceptedOwner = await acceptInvitation(db, {
    token: inviteOwner.token!,
    verificationCode: inviteOwner.verificationCode!,
    password: "fixture-password-1234",
  });
  const owner: Principal = {
    userId: acceptedOwner.user.id,
    email: acceptedOwner.user.email,
    sessionId: randomUUID(),
    isPlatformAdmin: false,
    csrfTokenHash: "fixture",
    sessionExpiresAt: new Date(Date.now() + 3_600_000),
  };
  await db.insert(managedBotEnrollments).values({
    storeId: store.id, ownerId: owner.userId, status: "active", approvedBy: admin.userId,
    approvedAt: new Date(), reviewedAt: new Date(),
  });

  const inviteMember = await issueInvitation(db, admin, {
    storeId: store.id,
    email: "member-mai@example.test",
    role: "member",
    ttlHours: 24,
    operationKey: randomUUID(),
  });
  const acceptedMember = await acceptInvitation(db, {
    token: inviteMember.token!,
    verificationCode: inviteMember.verificationCode!,
    password: "fixture-password-1234",
  });
  const member: Principal = {
    userId: acceptedMember.user.id,
    email: acceptedMember.user.email,
    sessionId: randomUUID(),
    isPlatformAdmin: false,
    csrfTokenHash: "fixture",
    sessionExpiresAt: new Date(Date.now() + 3_600_000),
  };

  const [outsiderUser] = await db.insert(users).values({
    email: "outsider-mai@example.test",
    passwordHash: "fixture",
  }).returning();
  const outsider: Principal = {
    userId: outsiderUser.id,
    email: outsiderUser.email,
    sessionId: randomUUID(),
    isPlatformAdmin: false,
    csrfTokenHash: "fixture",
    sessionExpiresAt: new Date(Date.now() + 3_600_000),
  };

  return { store, owner, member, outsider };
}

test("C4 readiness read model tracks full managed lifecycle, redacts secrets, enforces auth and separates conversations", async () => {
  const { store, owner, member, outsider } = await setupStoreAndActors();
  const { provider, managerProvider, sent } = makeProvider();

  // Unauthorized outsider cannot read overview.
  await expect(getMerchantAssistantOverview(db, outsider, store.id)).rejects.toMatchObject({
    code: "forbidden",
    status: 403,
  });

  // 1) Unconfigured optional state.
  const unconfigured = await getMerchantAssistantOverview(db, owner, store.id);
  expect(unconfigured.readiness).toMatchObject({
    state: "unconfigured",
    connection: { state: "unconfigured", managed: false },
    testEvidence: { outcome: "none", testedAt: null, currentTestedAt: null },
    operational: { eligible: false, status: "unconfigured", reason: "not_configured" },
    deliveryHealth: { degraded: false },
    conversations: { applicable: false, featureEnabled: false, primary: null },
  });

  // 2) Creating via managed assistant before notification_bots row exists.
  const attempt = await managedBotAttempt(db, {
    storeId: store.id,
    purpose: "merchant",
    owner,
    start: true,
  });
  expect(attempt?.managerLink).toBeTruthy();
  const creating = await getMerchantAssistantOverview(db, owner, store.id);
  expect(creating.readiness).toMatchObject({
    state: "creating",
    connection: { state: "creating" },
    operational: { eligible: false, status: "unconfigured", reason: "not_configured" },
  });

  // Manager /start + bot creation -> still creating until provisioned.
  const challengeToken = new URL(attempt!.managerLink!).searchParams.get("start")!;
  await handleManagedBotWebhook(db, {
    purpose: "merchant",
    secretHeader: SECRET_M,
    rawBody: Buffer.from(JSON.stringify({
      update_id: 9001,
      message: {
        message_id: 9001,
        chat: { id: Number(TG_USER_ID), type: "private" },
        from: { id: Number(TG_USER_ID), is_bot: false, username: "mai_owner" },
        text: `/start ${challengeToken}`,
      },
    })),
    managerProvider,
    provider,
  });
  const [mAttemptRow] = await db.select().from(managedBotAttempts).where(eq(managedBotAttempts.id, attempt!.id));
  const suggested = vi.mocked(managerProvider.requestManagedBot).mock.lastCall![0].suggestedUsername;
  expect(suggested).toBe("maistoreagentbot");
  expect(mAttemptRow.suggestedUsername).not.toBe(suggested);
  await handleManagedBotWebhook(db, {
    purpose: "merchant",
    secretHeader: SECRET_M,
    rawBody: Buffer.from(JSON.stringify({
      update_id: 9002,
      message: {
        message_id: 9002,
        chat: { id: Number(TG_USER_ID), type: "private" },
        from: { id: Number(TG_USER_ID), is_bot: false, username: "mai_owner" },
        managed_bot_created: {
          bot: { id: 88101, is_bot: true, username: suggested },
        },
      },
    })),
    managerProvider,
    provider,
  });

  // 3) Provisioned -> awaiting_start.
  const started = await provisionManagedBot(db, {
    storeId: store.id,
    purpose: "merchant",
    owner,
    attemptId: attempt!.id,
    managerProvider,
    provider,
  });
  expect(started?.deepLink).toBeTruthy();
  const awaitingStart = await getMerchantAssistantOverview(db, owner, store.id);
  expect(awaitingStart.readiness).toMatchObject({
    state: "awaiting_start",
    connection: { state: "awaiting_start" },
    operational: { eligible: false, status: "linking", reason: "linking" },
  });

  // 4) Child /start -> awaiting_confirm.
  const [botRow] = await db.select().from(notificationBots).where(eq(notificationBots.storeId, store.id));
  const startSecret = new URL(started!.deepLink!).searchParams.get("start")!;
  await handleNotificationBotWebhook(db, {
    botId: botRow.id,
    secretHeader: notificationBotWebhookSecret(botRow),
    rawBody: JSON.stringify({
      update_id: 9003,
      message: {
        message_id: 9003,
        chat: { id: Number(TG_USER_ID), type: "private" },
        from: { id: Number(TG_USER_ID), is_bot: false, username: "mai_owner" },
        text: `/start ${startSecret}`,
      },
    }),
    provider,
  });
  const awaitingConfirm = await getMerchantAssistantOverview(db, owner, store.id);
  expect(awaitingConfirm.readiness).toMatchObject({
    state: "awaiting_confirm",
    connection: { state: "awaiting_confirm" },
    operational: { eligible: false, status: "linking", reason: "linking" },
  });

  // 5) Confirmed -> connected_untested (operational ineligible until tested!).
  await confirmNotificationBotLink(db, owner, {
    storeId: store.id,
    botId: botRow.id,
    attemptId: started!.attemptId,
    operationKey: randomUUID(),
  });
  const untested = await getMerchantAssistantOverview(db, owner, store.id);
  expect(untested.readiness).toMatchObject({
    state: "connected_untested",
    connection: { state: "connected", managed: true },
    testEvidence: { outcome: "none", currentTestedAt: null },
    operational: { eligible: false, status: "untested", reason: "test_required" },
  });

  // 6) Tested -> ready + eligible!
  const testResult = await testNotificationBot(db, owner, {
    storeId: store.id,
    operationKey: randomUUID(),
    provider,
  });
  expect(testResult.status).toBe("sent");
  const ready = await getMerchantAssistantOverview(db, owner, store.id);
  expect(ready.readiness).toMatchObject({
    state: "ready",
    connection: { state: "connected", managed: true },
    testEvidence: { outcome: "current" },
    operational: { eligible: true, status: "ready", reason: null },
    deliveryHealth: { degraded: false },
  });
  expect(ready.readiness.testEvidence.currentTestedAt).toBeInstanceOf(Date);

  // A proof from a different generation may arrive alongside the visible
  // overview when independent reads straddle a relink.
  const proof = await recipientInspection.inspectMerchantNotificationRecipient(db, { storeId: store.id });
  if (!proof.eligible) throw new Error("Expected eligible fixture");
  const mismatch = vi.spyOn(recipientInspection, "inspectMerchantNotificationRecipient").mockResolvedValueOnce({
    ...proof,
    recipient: { ...proof.recipient, generation: proof.recipient.generation + 1 },
  });
  try {
    const inconsistent = await getMerchantAssistantOverview(db, owner, store.id);
    expect(inconsistent.readiness).toMatchObject({
      state: "attention",
      operational: { eligible: false, status: "blocked", reason: "recipient_unverified" },
    });
  } finally {
    mismatch.mockRestore();
  }

  // Redaction check: serialized overview never leaks secrets, providerBotId, telegramUserId, chatId, or deepLink.
  const serialized = JSON.stringify(ready);
  expect(serialized).not.toContain("ZZZZZ");
  expect(serialized).not.toContain(TG_USER_ID);
  expect(serialized).not.toContain("88101");
  expect(serialized).not.toContain(startSecret);
  expect(serialized).not.toContain(owner.userId);

  // Operational help works without conversation consent; conversation consent remains unpaired.
  const helpOutcome = await handleNotificationBotWebhook(db, {
    botId: botRow.id,
    secretHeader: notificationBotWebhookSecret(botRow),
    rawBody: JSON.stringify({
      update_id: 9004,
      message: {
        message_id: 9004,
        chat: { id: Number(TG_USER_ID), type: "private" },
        from: { id: Number(TG_USER_ID), is_bot: false, username: "mai_owner" },
        text: "Hello assistant",
      },
    }),
    provider,
  });
  expect(helpOutcome).toBe("processed");
  expect(sent.at(-1)?.text).toContain("Open your dashboard");
  expect(await db.select().from(conversationTelegramBindings)).toEqual([]);

  // Operational order notification dispatches using the same C1 gate.
  await enqueueOrderPlacedTx(db, {
    order: {
      id: randomUUID(),
      storeId: store.id,
      orderNumber: "NK-2042",
      totalMinor: 25_000,
      currency: "EGP",
      fulfillmentMethod: "delivery",
    },
    now: new Date(),
  });
  const dispatch = await dispatchNotificationEvents(db, {
    transport: createNotificationTransport(db, { provider, appOrigin: ORIGIN }),
    now: new Date(),
  });
  expect(dispatch.eventsSent).toBe(1);

  // Enable conversations for this store: conversation readiness shows unpaired while operational stays ready!
  vi.stubEnv("CONVERSATIONS_ENABLED", "true");
  vi.stubEnv("CONVERSATIONS_PILOT_STORE_IDS", store.id);
  const withConv = await getMerchantAssistantOverview(db, owner, store.id);
  expect(withConv.readiness).toMatchObject({
    state: "ready",
    operational: { eligible: true, status: "ready" },
    conversations: {
      applicable: true,
      featureEnabled: true,
      primary: "dashboard",
      notificationBotStatus: "unpaired",
    },
  });

  // Non-owner store member gets operational readiness, NOT owner-only conversation pairing readiness.
  const memberView = await getMerchantAssistantOverview(db, member, store.id);
  expect(memberView.readiness).toMatchObject({
    state: "ready",
    operational: { eligible: true, status: "ready" },
    conversations: { applicable: false, primary: null },
  });

  // Degraded delivery health moves state to attention while keeping operational recipient eligibility distinct.
  await db.insert(notificationEvents).values({
    storeId: store.id,
    targetId: ready.target!.id,
    targetGeneration: 1,
    eventType: "order.placed",
    eventVersion: 1,
    dedupeKey: `unknown:${randomUUID()}`,
    aggregateType: "order",
    aggregateId: randomUUID(),
    payload: { orderNumber: "NK-2043", totalMinor: 1000, currency: "EGP" },
    status: "unknown",
    attempts: 1,
    lastErrorCode: "ambiguous",
  });
  const degraded = await getMerchantAssistantOverview(db, owner, store.id);
  expect(degraded.readiness).toMatchObject({
    state: "attention",
    operational: { eligible: true, status: "ready" },
    deliveryHealth: { unknown: 1, degraded: true },
  });

  // Inactive target -> attention / target_inactive.
  await db.update(notificationTargets).set({ active: false }).where(eq(notificationTargets.storeId, store.id));
  const noTarget = await getMerchantAssistantOverview(db, owner, store.id);
  expect(noTarget.readiness).toMatchObject({
    state: "attention",
    operational: { eligible: false, status: "blocked", reason: "target_inactive" },
  });

  // Revoked owner membership -> attention / recipient_unverified.
  await db.update(notificationTargets).set({ active: true }).where(eq(notificationTargets.storeId, store.id));
  await db.update(memberships).set({ status: "revoked" }).where(eq(memberships.userId, owner.userId));
  await expect(getMerchantAssistantOverview(db, member, store.id)).resolves.toMatchObject({
    readiness: {
      state: "attention",
      operational: { eligible: false, status: "blocked", reason: "recipient_unverified" },
    },
  });
  await db.update(memberships).set({ status: "active" }).where(eq(memberships.userId, owner.userId));

  // Disconnect -> revoked; previously sent operational bot is cleanly disconnected.
  await disconnectNotificationBot(db, owner, { storeId: store.id, operationKey: randomUUID() });
  const revoked = await getMerchantAssistantOverview(db, owner, store.id);
  expect(revoked.readiness).toMatchObject({
    state: "revoked",
    connection: { state: "revoked" },
    operational: { eligible: false, status: "revoked", reason: "revoked" },
  });
});

test("notification_bots conversation policy opt-out keeps operational readiness distinct", async () => {
  const { store, owner } = await setupStoreAndActors();
  const [bot] = await db.insert(notificationBots).values({
    storeId: store.id,
    provider: "telegram",
    status: "active",
    generation: 1,
    providerBotId: "88109",
    botUsername: "nkm_88109_bot",
    botTokenCiphertext: "fixture",
    webhookSecretHash: hashChannelSecret("secret"),
    webhookSecretCiphertext: "fixture",
    webhookUrl: `${INGRESS}/webhook`,
    linkedTelegramUserId: TG_USER_ID,
    linkedTelegramChatId: TG_USER_ID,
    linkedTelegramUsername: "mai_owner",
    providerVerifiedAt: new Date(),
    activatedAt: new Date(),
    lastTestStatus: "sent",
    lastTestAt: new Date(),
    createdByUserId: owner.userId,
  }).returning();
  await db.insert(notificationTargets).values({
    storeId: store.id,
    kind: "merchant",
    provider: "telegram",
    botId: bot.id,
    generation: 1,
    active: true,
  });
  // Missing confirmed attempt -> C1 operational recipient MUST be ineligible even if bot/target/test look active.
  const unverified = await getMerchantAssistantOverview(db, owner, store.id);
  expect(unverified.readiness).toMatchObject({
    state: "attention",
    testEvidence: { outcome: "current" },
    operational: { eligible: false, status: "blocked", reason: "recipient_unverified" },
  });
  await db.insert(conversationTelegramPolicies).values({
    storeId: store.id,
    merchantRelayDisabledAt: new Date(),
    storeBotFallbackEnabled: false,
  });
  vi.stubEnv("CONVERSATIONS_ENABLED", "true");
  vi.stubEnv("CONVERSATIONS_PILOT_STORE_IDS", store.id);
  const optedOut = await getMerchantAssistantOverview(db, owner, store.id);
  expect(optedOut.readiness.conversations).toMatchObject({
    applicable: true,
    merchantRelayDisabled: true,
    notificationBotStatus: "disabled",
  });
});
