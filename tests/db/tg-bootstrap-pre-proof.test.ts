import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";
import {
  channelConnections, managedBotAttempts, managedBotEnrollments, memberships, notificationBots, providerBotClaims, stores, users,
} from "@/db/schema";
import type { Database } from "@/db/types";
import {
  confirmNotificationBotLink, confirmTelegramBotLink, createTelegramProvider, getNotificationBotStatus,
  getTelegramChannelStatus, handleManagedBotWebhook, handleNotificationBotWebhook, handleTelegramWebhook,
  managedBotAttempt, provisionManagedBot, testNotificationBot,
} from "@/modules/channels";
import { activeEnrolledManagedOwner, preProofManagedOwnerEligible } from "@/modules/channels/managed-bot-binding";
import { permitsStagingChildIngress, stagingChildProof } from "@/modules/channels/staging-managed-proof";
import { hashChannelSecret } from "@/modules/channels/secret-box";
import { changeManagedBotEnrollment } from "@/modules/managed-bot-enrollment";
import type { Principal } from "@/modules/identity";
import type { ManagedBotPurpose } from "@/modules/channels/managed-bot-config";
import type { TelegramManagerProvider, TelegramProvider } from "@/modules/channels/telegram-provider";
import { requestsDirectStagingTelegram } from "@/shared/staging-managed";
import { seedVerifiedFounder } from "../fixtures/founder-mfa";
import { createDisposableDatabase, openDatabase, type DisposableDatabase } from "./support";

// TG-BOOTSTRAP-01: the Founder-approved enrollment starts with telegramUserId=null
// and the isolated direct-test window must let the pinned merchant prove identity
// through the authenticated manager challenge without weakening post-proof guards.

const app = "https://nokmel-rnd02c-staging.onrender.com";
const secrets = { storefront: "S".repeat(43), merchant: "M".repeat(43) };
const managers = { storefront: `9140192605:${"A".repeat(35)}`, merchant: `9114498103:${"B".repeat(35)}` };
const tokenFor = (id: number, letter = "C") => `${id}:${letter.repeat(35)}`;
let disposable: DisposableDatabase;
let db: Database;
let close: () => Promise<void>;
let updateId = 0;

beforeAll(async () => {
  disposable = await createDisposableDatabase("tg_bootstrap_pre_proof");
  ({ db, close } = openDatabase(disposable.url));
});
afterAll(async () => {
  await close?.();
  await disposable?.drop();
});
afterEach(() => vi.unstubAllEnvs());

async function user(platformAdmin = false): Promise<Principal> {
  const email = `${randomUUID()}@example.test`;
  const [row] = await db.insert(users).values({ email, passwordHash: "fixture", isPlatformAdmin: platformAdmin }).returning();
  return { userId: row.id, email, isPlatformAdmin: platformAdmin, sessionId: randomUUID(),
    csrfTokenHash: "fixture", sessionExpiresAt: new Date(Date.now() + 3_600_000) };
}

function message<Fields extends object>(userId: number, fields: Fields, type = "private") {
  return { message_id: ++updateId, chat: { type, id: userId },
    from: { id: userId, is_bot: false, first_name: "Owner", username: "owner_tg" }, ...fields };
}

function challenge(link: string | null) {
  return new URL(link!).searchParams.get("start")!;
}

/** Direct-test Stage environment pinned to one store/owner pair. */
function stubDirectStage(storeId: string, ownerId: string) {
  const env: Record<string, string | undefined> = {
    NODE_ENV: "production",
    NOKMEL_DEPLOYMENT_ENV: "staging",
    NOKMEL_STAGING_ACCESS_ENABLED: "true",
    NOKMEL_STAGING_BROWSER_ACCESS: "app-auth",
    RENDER_SERVICE_ID: "srv-dcj6akuc6qcc73af6skg",
    NOKMEL_STAGING_MANAGED_BOTS_SERVICE_ID: "srv-dcj6akuc6qcc73af6skg",
    NOKMEL_STAGING_BROWSER_RENDER_SERVICE_ID: "srv-dcj6akuc6qcc73af6skg",
    APP_ORIGIN: app,
    NOKMEL_STAGING_MANAGED_BOTS_WEBHOOK_ORIGIN: app,
    NOKMEL_STAGING_MANAGED_BOTS_ENABLED: "true",
    NOKMEL_STAGING_TELEGRAM_INGRESS_MODE: "direct-test",
    NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_APPROVED: "true",
    NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_APPROVED_AT: new Date(performance.timeOrigin - 1000).toISOString(),
    NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_EXPIRES_AT: new Date(Date.now() + 30 * 60_000).toISOString(),
    NOKMEL_STAGING_MANAGED_STORE_ID: storeId,
    NOKMEL_STAGING_MANAGED_OWNER_ID: ownerId,
    NOKMEL_STAGING_MANAGED_OWNER_TELEGRAM_ID: "42",
    NOKMEL_STAGING_MANAGED_BUYER_TELEGRAM_ID: "77",
    NOKMEL_STAGING_STOREFRONT_MANAGER_USERNAME: "nokmelxyz_bot",
    NOKMEL_STAGING_MERCHANT_MANAGER_USERNAME: "nokmelnotif_bot",
    NOKMEL_STAGING_STOREFRONT_MANAGER_TOKEN: managers.storefront,
    NOKMEL_STAGING_MERCHANT_MANAGER_TOKEN: managers.merchant,
    NOKMEL_STAGING_STOREFRONT_MANAGER_WEBHOOK_SECRET: secrets.storefront,
    NOKMEL_STAGING_MERCHANT_MANAGER_WEBHOOK_SECRET: secrets.merchant,
    TELEGRAM_MANAGED_BOTS_ENABLED: "true",
    CHANNEL_SECRET_KEY: Buffer.alloc(32, 7).toString("base64"),
    // Explicitly absent in direct-test mode.
    NOKMEL_STAGING_TELEGRAM_EDGE_SECRET: undefined,
    TELEGRAM_STOREFRONT_MANAGER_TOKEN: undefined,
    TELEGRAM_MERCHANT_MANAGER_TOKEN: undefined,
    TELEGRAM_STOREFRONT_MANAGER_WEBHOOK_SECRET: undefined,
    TELEGRAM_MERCHANT_MANAGER_WEBHOOK_SECRET: undefined,
  };
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
}

/** Founder-approved store in the armed direct-test window with a real null enrollment. */
async function fixture() {
  const founderUser = await user(true);
  const founder = await seedVerifiedFounder(db, { id: founderUser.userId });
  const owner = await user();
  const member = await user();
  const [store] = await db.insert(stores).values({ name: `Boot${randomUUID().slice(0, 8)}`, status: "active", createdBy: founderUser.userId }).returning();
  await db.insert(memberships).values([
    { storeId: store.id, userId: owner.userId, role: "owner" },
    { storeId: store.id, userId: member.userId, role: "member" },
  ]);
  stubDirectStage(store.id, owner.userId);
  // Real Founder approval through the production enrollment command.
  const enrolled = await changeManagedBotEnrollment(db, founder.principal, {
    storeId: store.id, command: "approve", operationKey: randomUUID(),
  });

  const botNames = new Map<string, string>();
  const webhookUrls = new Map<string, string>();
  const provider = {
    ...createTelegramProvider(),
    getMe: vi.fn<TelegramProvider["getMe"]>(async ({ token }) => ({
      id: token.split(":")[0], username: botNames.get(token.split(":")[0]) ?? "fixture_bot",
    })),
    getWebhookUrl: vi.fn<TelegramProvider["getWebhookUrl"]>(async ({ token }) => webhookUrls.get(token) ?? ""),
    setWebhook: vi.fn<TelegramProvider["setWebhook"]>(async ({ token, url }) => {
      webhookUrls.set(token, url);
    }),
    sendMessage: vi.fn<TelegramProvider["sendMessage"]>(async () => ({ messageId: 101 })),
    setPrivateCommands: vi.fn(async () => undefined),
  };
  const managerProvider = {
    setManagerWebhook: vi.fn(async () => undefined),
    requestManagedBot: vi.fn<TelegramManagerProvider["requestManagedBot"]>(async () => ({ messageId: 1 })),
    restrictManagedBotToOwner: vi.fn(async () => undefined),
    getManagedBotToken: vi.fn(async ({ botId }: { token: string; botId: string }) => tokenFor(Number(botId))),
  };
  const event = (
    purpose: ManagedBotPurpose,
    payload: object,
    options?: { secret?: string; now?: Date; updateId?: number },
  ) => handleManagedBotWebhook(db, {
    purpose, managerProvider, provider, secretHeader: options?.secret ?? secrets[purpose],
    rawBody: Buffer.from(JSON.stringify({ update_id: options?.updateId ?? ++updateId, ...payload })), now: options?.now,
  });
  const request = (purpose: ManagedBotPurpose) => ({ storeId: store.id, owner, purpose });
  return { founder, founderUser, owner, member, store, enrolled, botNames, provider, managerProvider, event, request };
}

test("a real Founder approval creates an active enrollment with telegramUserId null and only the narrow pre-proof guard admits it", async () => {
  const f = await fixture();
  expect(f.enrolled).toMatchObject({ storeId: f.store.id, ownerId: f.owner.userId, status: "active", telegramUserId: null });
  const rows = await db.select().from(managedBotEnrollments).where(eq(managedBotEnrollments.storeId, f.store.id));
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ status: "active", ownerId: f.owner.userId, telegramUserId: null });
  // The strict post-proof guard still refuses the unbound enrollment in the
  // armed direct window; only the narrow pre-proof guard admits it.
  expect(await activeEnrolledManagedOwner(db, f.store.id, f.owner.userId)).toBe(false);
  expect(await preProofManagedOwnerEligible(db, f.store.id, f.owner.userId)).toBe(true);
  expect(await preProofManagedOwnerEligible(db, f.store.id, f.member.userId)).toBe(false);
});

test("the authorized merchant initiates the challenge for both purposes and status polling is idempotent", async () => {
  const f = await fixture();
  for (const purpose of ["storefront", "merchant"] as const) {
    const attempt = await managedBotAttempt(db, { ...f.request(purpose), start: true });
    expect(attempt).toMatchObject({ telegramUserId: null });
    expect(new URL(attempt!.managerLink!).pathname).toBe(purpose === "storefront" ? "/nokmelxyz_bot" : "/nokmelnotif_bot");
    const again = await managedBotAttempt(db, { ...f.request(purpose), start: false });
    expect(again?.id).toBe(attempt?.id);
    expect(again?.managerLink).toBe(attempt?.managerLink);
  }
});

test("only the pinned Telegram actor proves identity and the binding commits atomically", async () => {
  const f = await fixture();
  const req = f.request("storefront");
  const attempt = (await managedBotAttempt(db, { ...req, start: true }))!;
  const startText = `/start ${challenge(attempt.managerLink)}`;

  // A wrong actor is dropped before any state changes.
  await f.event("storefront", { update_id: 601, message: message(99, { text: startText }) });
  expect(f.managerProvider.requestManagedBot).not.toHaveBeenCalled();
  const untouched = await db.select().from(managedBotEnrollments).where(eq(managedBotEnrollments.storeId, f.store.id));
  expect(untouched[0]?.telegramUserId).toBeNull();

  // The pinned actor's authenticated challenge binds the enrollment and the
  // attempt together in one locked transaction.
  await f.event("storefront", { update_id: 602, message: message(42, { text: startText }) });
  expect(f.managerProvider.requestManagedBot).toHaveBeenCalledOnce();
  const enrollments = await db.select().from(managedBotEnrollments).where(eq(managedBotEnrollments.storeId, f.store.id));
  expect(enrollments).toHaveLength(1);
  expect(enrollments[0]).toMatchObject({ status: "active", telegramUserId: "42" });
  const [bound] = await db.select().from(managedBotAttempts).where(eq(managedBotAttempts.id, attempt.id));
  expect(bound).toMatchObject({ telegramUserId: "42", telegramUsername: "owner_tg", managerStartUpdateId: "sent:602" });

  // A different actor can never rebind the proven identity.
  await f.event("storefront", { update_id: 603, message: message(98, { text: startText }) });
  expect(f.managerProvider.requestManagedBot).toHaveBeenCalledOnce();
});

test("wrong owner, wrong store and wrong purpose are rejected before any challenge state changes", async () => {
  const f = await fixture();
  const other = await fixture();
  stubDirectStage(f.store.id, f.owner.userId);
  // Wrong owner: a member of the pinned store.
  await expect(managedBotAttempt(db, { ...f.request("storefront"), owner: f.member, start: true }))
    .rejects.toMatchObject({ status: 403 });
  // Wrong store: another Founder-enrolled store outside the pinned pair.
  await expect(managedBotAttempt(db, { ...other.request("storefront"), start: true }))
    .rejects.toMatchObject({ status: 403 });
  // The pinned owner cannot act on another store either.
  await expect(managedBotAttempt(db, { ...other.request("storefront"), owner: f.owner, start: true }))
    .rejects.toMatchObject({ status: 403 });
  // Wrong purpose: the merchant manager never answers a storefront challenge.
  const attempt = (await managedBotAttempt(db, { ...f.request("storefront"), start: true }))!;
  await f.event("merchant", { update_id: 610, message: message(42, { text: `/start ${challenge(attempt.managerLink)}` }) });
  expect(f.managerProvider.requestManagedBot).not.toHaveBeenCalled();
  // The matching purpose does answer.
  await f.event("storefront", { update_id: 611, message: message(42, { text: `/start ${challenge(attempt.managerLink)}` }) });
  expect(f.managerProvider.requestManagedBot).toHaveBeenCalledOnce();
});

test("expired challenges and revoked enrollments are rejected fail-closed", async () => {
  const f = await fixture();
  const req = f.request("storefront");
  const attempt = (await managedBotAttempt(db, { ...req, start: true }))!;
  await db.update(managedBotAttempts).set({ expiresAt: new Date(Date.now() - 1_000) })
    .where(eq(managedBotAttempts.id, attempt.id));
  await f.event("storefront", { update_id: 620, message: message(42, { text: `/start ${challenge(attempt.managerLink)}` }) });
  expect(f.managerProvider.requestManagedBot).not.toHaveBeenCalled();
  expect(await managedBotAttempt(db, { ...req, start: false })).toMatchObject({ expired: true, managerLink: null });

  // A real Founder revocation closes both the challenge creation and the webhook path.
  const fresh = (await managedBotAttempt(db, { ...req, start: true }))!;
  await changeManagedBotEnrollment(db, f.founder.principal, {
    storeId: f.store.id, command: "revoke", operationKey: randomUUID(),
  });
  await expect(managedBotAttempt(db, { ...req, start: true })).rejects.toMatchObject({ status: 403 });
  const before = f.managerProvider.requestManagedBot.mock.calls.length;
  await f.event("storefront", { update_id: 621, message: message(42, { text: `/start ${challenge(fresh.managerLink)}` }) });
  expect(f.managerProvider.requestManagedBot.mock.calls.length).toBe(before);
});

test("a conflicting bound identity fails closed in the armed direct window", async () => {
  const f = await fixture();
  // A persisted binding to an actor other than the pinned owner must never be
  // re-admitted, not even in the pre-proof phase.
  await db.update(managedBotEnrollments).set({ telegramUserId: "999" })
    .where(eq(managedBotEnrollments.storeId, f.store.id));
  expect(await preProofManagedOwnerEligible(db, f.store.id, f.owner.userId)).toBe(false);
  expect(await activeEnrolledManagedOwner(db, f.store.id, f.owner.userId)).toBe(false);
  await expect(managedBotAttempt(db, { ...f.request("storefront"), start: true }))
    .rejects.toMatchObject({ status: 403 });
});

test("a partially armed direct window fails closed and never admits the unbound enrollment", async () => {
  const f = await fixture();
  // APPROVED is defined but the ingress mode contradicts it: the scope must not resolve.
  vi.stubEnv("NOKMEL_STAGING_TELEGRAM_INGRESS_MODE", "relay");
  expect(requestsDirectStagingTelegram()).toBe(true);
  expect(await preProofManagedOwnerEligible(db, f.store.id, f.owner.userId)).toBe(false);
  await expect(managedBotAttempt(db, { ...f.request("storefront"), start: true }))
    .rejects.toMatchObject({ code: "linking_disabled", status: 503 });
});

test("post-proof operations remain inaccessible before identity verification", async () => {
  const f = await fixture();
  const req = f.request("storefront");
  const attempt = (await managedBotAttempt(db, { ...req, start: true }))!;
  const args = { ...req, attemptId: attempt.id, provider: f.provider, managerProvider: f.managerProvider };
  // Provisioning a never-proven challenge is a conflict and never touches the provider.
  await expect(provisionManagedBot(db, args)).rejects.toMatchObject({ status: 409 });
  expect(f.managerProvider.getManagedBotToken).not.toHaveBeenCalled();

  // Child ingress without a proven attempt fails closed.
  const rowId = randomUUID();
  const childSecret = "c".repeat(43);
  const [connection] = await db.insert(channelConnections).values({
    storeId: f.store.id, provider: "telegram", status: "linking", providerBotId: "52101",
    botTokenCiphertext: "fixture-token", webhookSecretHash: hashChannelSecret(childSecret),
    webhookSecretCiphertext: "fixture-secret", webhookUrl: `${app}/api/channels/telegram/${rowId}/webhook`,
    linkedByUserId: f.owner.userId,
  }).returning();
  expect(await permitsStagingChildIngress(db, { purpose: "storefront", botId: "52101", botUsername: connection.botUsername, rowId: connection.id,
    storeId: f.store.id, webhookUrl: connection.webhookUrl, linking: true, userId: "42" })).toBe(false);
  expect(await stagingChildProof(db, "storefront", "52101", f.store.id)).toBe(false);
  expect(await handleTelegramWebhook(db, {
    connectionId: connection.id, secretHeader: childSecret, provider: f.provider, appOrigin: app,
    rawBody: Buffer.from(JSON.stringify({ update_id: ++updateId, message: message(42, { text: "/start" }) })),
  })).toBe("ignored");

  // Even after the pinned actor starts, provisioning stays gated until the child bot is created.
  await f.event("storefront", { update_id: 630, message: message(42, { text: `/start ${challenge(attempt.managerLink)}` }) });
  await expect(provisionManagedBot(db, args)).rejects.toMatchObject({ status: 409 });
  expect(f.managerProvider.getManagedBotToken).not.toHaveBeenCalled();
});

test("both storefront and merchant-assistant purposes complete their intended flows from the null bootstrap", async () => {
  const f = await fixture();
  for (const [purpose, botId] of [["storefront", 52001], ["merchant", 52002]] as const) {
    const req = f.request(purpose);
    const attempt = (await managedBotAttempt(db, { ...req, start: true }))!;
    await f.event(purpose, { message: message(42, { text: `/start ${challenge(attempt.managerLink)}` }) });
    const username = f.managerProvider.requestManagedBot.mock.lastCall![0].suggestedUsername;
    f.botNames.set(String(botId), username);
    await f.event(purpose, { message: message(42, { managed_bot_created: { bot: { id: botId, is_bot: true, username } } }) });
    await provisionManagedBot(db, { ...req, attemptId: attempt.id, provider: f.provider, managerProvider: f.managerProvider });
    const installed = f.provider.setWebhook.mock.lastCall![0];
    const status = purpose === "storefront" ? await getTelegramChannelStatus(db, f.owner, f.store.id)
      : await getNotificationBotStatus(db, f.owner, f.store.id);
    const id = ("connection" in status ? status.connection : status.bot)!.id;
    const inbound = (sender: number) => {
      const payload = { secretHeader: installed.secretToken, rawBody: Buffer.from(JSON.stringify({
        update_id: ++updateId, message: message(sender, { text: `/start ${challenge(status.attempt!.deepLink)}` }),
      })), provider: f.provider };
      return purpose === "storefront"
        ? handleTelegramWebhook(db, { ...payload, connectionId: id, appOrigin: app })
        : handleNotificationBotWebhook(db, { ...payload, botId: id });
    };
    // The independent buyer cannot activate the private child bot.
    expect(await inbound(77)).toBe("ignored");
    await inbound(42);
    const confirm = { storeId: f.store.id, operationKey: randomUUID(), attemptId: status.attempt!.id };
    if (purpose === "storefront") await confirmTelegramBotLink(db, f.owner, { ...confirm, connectionId: id });
    else await confirmNotificationBotLink(db, f.owner, { ...confirm, botId: id });
    const table = purpose === "storefront" ? channelConnections : notificationBots;
    const [connected] = await db.select().from(table).where(eq(table.id, id));
    expect(connected).toMatchObject({ status: "active", providerBotId: String(botId), linkedTelegramUserId: "42" });
  }
  // One enrollment row bound by the pinned actor serves both purposes.
  const enrollments = await db.select().from(managedBotEnrollments).where(eq(managedBotEnrollments.storeId, f.store.id));
  expect(enrollments).toHaveLength(1);
  expect(enrollments[0]?.telegramUserId).toBe("42");
  // Merchant notifications reach the pinned owner only.
  await expect(testNotificationBot(db, f.owner, {
    storeId: f.store.id, operationKey: randomUUID(), provider: f.provider,
  })).resolves.toMatchObject({ status: "sent" });
  expect(f.provider.sendMessage).toHaveBeenLastCalledWith(expect.objectContaining({ chatId: "42" }));
});

test("repeated updates and concurrent attempts produce no duplicate bindings or claims", async () => {
  const f = await fixture();
  const req = f.request("storefront");
  // Concurrent challenge creations serialize onto the same attempt.
  const [a, b] = await Promise.all([
    managedBotAttempt(db, { ...req, start: true }),
    managedBotAttempt(db, { ...req, start: true }),
  ]);
  expect(a?.id).toBe(b?.id);
  const startText = `/start ${challenge(a!.managerLink)}`;

  // Concurrent Start deliveries serialize on the manager/actor advisory lock.
  const races = await Promise.allSettled([
    f.event("storefront", { update_id: 640, message: message(42, { text: startText }) }),
    f.event("storefront", { update_id: 641, message: message(42, { text: startText }) }),
  ]);
  expect(races.every((r) => r.status === "fulfilled")).toBe(true);
  for (const call of f.managerProvider.requestManagedBot.mock.calls) {
    expect(call[0].suggestedUsername).toBe(f.managerProvider.requestManagedBot.mock.calls[0][0].suggestedUsername);
  }
  const attempts = await db.select().from(managedBotAttempts).where(and(
    eq(managedBotAttempts.storeId, f.store.id), eq(managedBotAttempts.purpose, "storefront"),
  ));
  expect(attempts).toHaveLength(1);
  const enrollments = await db.select().from(managedBotEnrollments).where(eq(managedBotEnrollments.storeId, f.store.id));
  expect(enrollments).toHaveLength(1);
  expect(enrollments[0]?.telegramUserId).toBe("42");

  // Duplicate created events send the return message once.
  const username = f.managerProvider.requestManagedBot.mock.calls[0][0].suggestedUsername;
  const botId = 53001;
  f.botNames.set(String(botId), username);
  await f.event("storefront", { update_id: 642, message: message(42, { managed_bot_created: { bot: { id: botId, is_bot: true, username } } }) });
  await f.event("storefront", { update_id: 643, message: message(42, { managed_bot_created: { bot: { id: botId, is_bot: true, username } } }) });
  expect(f.provider.sendMessage).toHaveBeenCalledTimes(1);
  await provisionManagedBot(db, { ...req, attemptId: a!.id, provider: f.provider, managerProvider: f.managerProvider });
  const claimsFor = () => db.select().from(providerBotClaims).where(eq(providerBotClaims.providerBotId, String(botId)));
  expect(await claimsFor()).toHaveLength(1);

  // A token refresh leaves exactly one global provider claim and one webhook write.
  const before = f.provider.setWebhook.mock.calls.length;
  f.managerProvider.getManagedBotToken.mockResolvedValue(tokenFor(botId, "D"));
  const refresh = { update_id: 644, managed_bot: { user: { id: 42, is_bot: false }, bot: { id: botId, is_bot: true, username } } };
  await f.event("storefront", refresh);
  await f.event("storefront", { ...refresh, update_id: 645 });
  expect(f.provider.setWebhook).toHaveBeenCalledTimes(before + 1);
  expect(await claimsFor()).toHaveLength(1);
});
