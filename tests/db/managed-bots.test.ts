import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { invitations, channelUpdates, channelConnections, channelLinkAttempts, managedBotAttempts, managedBotEnrollments, memberships, notificationBots, notificationTargets, stores, users } from "@/db/schema";
import type { Database } from "@/db/types";
import { NextRequest } from "next/server";
import { POST as managedBotsRoute } from "@/app/api/stores/[storeId]/managed-bots/[purpose]/route";

const routeMerchantRequest = vi.hoisted(() => vi.fn());
vi.mock("@/http/merchant-request", () => ({ merchantRequest: routeMerchantRequest }));
import {
  confirmNotificationBotLink, confirmTelegramBotLink, createTelegramProvider, disconnectNotificationBot, disconnectStorefrontBot, getNotificationBotStatus,
  getTelegramChannelStatus, handleManagedBotWebhook, handleNotificationBotWebhook, handleTelegramWebhook,
  managedBotAttempt, provisionManagedBot, prepareManagedMerchantRecovery, recoverKnownManagedBot, cancelManagedBotAttempt, resumeManagedNotificationLink, TelegramProviderError, testNotificationBot, type TelegramProvider,
} from "@/modules/channels";
import { stagingChildProof } from "@/modules/channels/staging-managed-proof";
import type { Principal } from "@/modules/identity";
import type { ManagedBotPurpose } from "@/modules/channels/managed-bot-config";
import type { TelegramManagerProvider } from "@/modules/channels/telegram-provider";
import { decryptChannelSecret } from "@/modules/channels/secret-box";
import { createDisposableDatabase, openDatabase, type DisposableDatabase } from "./support";

const dashboard = "https://dashboard.example.test";
const ingress = "https://telegram.example.test";
const secrets = { storefront: "S".repeat(43), merchant: "M".repeat(43) };
const managers = { storefront: `10001:${"A".repeat(35)}`, merchant: `10002:${"B".repeat(35)}` };
const tokenFor = (id: number, letter = "C") => `${id}:${letter.repeat(35)}`;
let disposable: DisposableDatabase;
let db: Database;
let close: () => Promise<void>;
let updateId = 0;

beforeAll(async () => {
  disposable = await createDisposableDatabase("managed_bots");
  ({ db, close } = openDatabase(disposable.url));
});
afterAll(async () => {
  await close?.();
  await disposable?.drop();
});
beforeEach(() => {
  vi.stubEnv("APP_ORIGIN", dashboard);
  vi.stubEnv("TELEGRAM_WEBHOOK_ORIGIN", ingress);
  vi.stubEnv("TELEGRAM_MANAGED_BOTS_ENABLED", "true");
  vi.stubEnv("NOKMEL_DEPLOYMENT_ENV", "test");
  vi.stubEnv("NOKMEL_TEST_STOREFRONT_MANAGER_USERNAME", "fixturestore_bot");
  vi.stubEnv("NOKMEL_TEST_MERCHANT_MANAGER_USERNAME", "fixturemerchant_bot");
  vi.stubEnv("NOKMEL_TEST_STOREFRONT_MANAGER_ID", "10001");
  vi.stubEnv("NOKMEL_TEST_MERCHANT_MANAGER_ID", "10002");
  vi.stubEnv("NOKMEL_TEST_STOREFRONT_MANAGER_TOKEN", managers.storefront);
  vi.stubEnv("NOKMEL_TEST_MERCHANT_MANAGER_TOKEN", managers.merchant);
  vi.stubEnv("NOKMEL_TEST_STOREFRONT_MANAGER_WEBHOOK_SECRET", secrets.storefront);
  vi.stubEnv("NOKMEL_TEST_MERCHANT_MANAGER_WEBHOOK_SECRET", secrets.merchant);
  vi.stubEnv("CHANNEL_SECRET_KEY", Buffer.alloc(32, 7).toString("base64"));
});
afterEach(() => vi.unstubAllEnvs());

async function user(): Promise<Principal> {
  const email = `${randomUUID()}@example.test`;
  const [row] = await db.insert(users).values({ email, passwordHash: "fixture" }).returning();
  return { userId: row.id, email, isPlatformAdmin: false, sessionId: randomUUID(),
    csrfTokenHash: "fixture", sessionExpiresAt: new Date(Date.now() + 3_600_000) };
}

async function fixture(enrolled = true) {
  const owner = await user();
  const member = await user();
  const [store] = await db.insert(stores).values({ name: `QA${randomUUID().slice(0, 8)}`, createdBy: owner.userId }).returning();
  if (enrolled) await db.insert(managedBotEnrollments).values({ storeId: store.id, ownerId: owner.userId, status: "active", approvedBy: owner.userId, approvedAt: new Date(), reviewedAt: new Date() });
  await db.insert(memberships).values([
    { storeId: store.id, userId: owner.userId, role: "owner" },
    { storeId: store.id, userId: member.userId, role: "member" },
  ]);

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
  };
  const managerProvider = {
    setManagerWebhook: vi.fn(async () => undefined),
    requestManagedBot: vi.fn<TelegramManagerProvider["requestManagedBot"]>(async () => ({ messageId: 1 })),
    restrictManagedBotToOwner: vi.fn(async () => undefined),
    getManagedBotToken: vi.fn(async ({ botId }: { token: string; botId: string }) => tokenFor(Number(botId))),
    replaceManagedBotToken: vi.fn(async ({ botId }: { token: string; botId: string }) => tokenFor(Number(botId), "D")),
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
  return { owner, member, store, botNames, provider, managerProvider, event, request };
}

function message<Fields extends object>(userId: number, fields: Fields, type = "private") {
  return { message_id: ++updateId, chat: { type, id: userId },
    from: { id: userId, is_bot: false, first_name: "Owner", username: "owner_tg" }, ...fields };
}

function challenge(link: string | null) {
  return new URL(link!).searchParams.get("start")!;
}

test("correlates authenticated manager creation and rejects wrong roles, users, purposes and expired attempts", async () => {
  const f = await fixture();
  const req = f.request("storefront");
  await expect(managedBotAttempt(db, { ...req, owner: f.member, start: true })).rejects.toMatchObject({ status: 403 });
  const [a, b] = await Promise.all([
    managedBotAttempt(db, { ...req, start: true }),
    managedBotAttempt(db, { ...req, start: true }),
  ]);
  expect(a?.id).toBe(b?.id);
  expect(a?.managerLink).toMatch(/^https:\/\/t\.me\/fixturestore_bot\?start=/);
  const start = { update_id: 500, message: message(42, { text: `/start ${challenge(a!.managerLink)}` }) };
  await expect(f.event("storefront", start, { secret: secrets.merchant })).rejects.toMatchObject({ status: 401 });
  await f.event("merchant", start);
  await f.event("storefront", { message: { ...start.message, chat: { id: 42, type: "group" } } });
  expect(f.managerProvider.requestManagedBot).not.toHaveBeenCalled();
  await f.event("storefront", start);
  await f.event("storefront", start);
  await f.event("storefront", { message: message(99, { text: start.message.text }) });
  expect(f.managerProvider.requestManagedBot).toHaveBeenCalledOnce();

  const username = f.managerProvider.requestManagedBot.mock.calls[0][0].suggestedUsername;
  const bot = { id: 41001, is_bot: true, username };
  await f.event("storefront", { message: message(99, { managed_bot_created: { bot } }) });
  await f.event("merchant", { message: message(42, { managed_bot_created: { bot } }) });
  await f.event("storefront", { message: message(42, { managed_bot_created: { bot: { ...bot, username: "changed_name_bot" } } }) });
  await f.event("storefront", { managed_bot: { user: start.message.from, bot } });
  expect((await managedBotAttempt(db, { ...req, start: false }))?.botUsername).toBeNull();
  expect(f.managerProvider.getManagedBotToken).not.toHaveBeenCalled();

  await f.event("storefront", { message: message(42, { managed_bot_created: { bot } }) }, { now: a!.expiresAt });
  expect((await managedBotAttempt(db, { ...req, start: false }))?.botUsername).toBeNull();
  await f.event("storefront", { message: message(42, { managed_bot_created: { bot } }) });
  await f.event("storefront", { message: message(42, { managed_bot_created: { bot } }) });
  expect((await managedBotAttempt(db, { ...req, start: false }))?.botUsername).toBe(username);

  // Wrong manager challenge gets a generic guide; the creation gets its
  // scoped return link. Neither a wrong role nor actor may issue a request.
  expect(f.provider.sendMessage).toHaveBeenCalledTimes(3);
  expect(f.provider.sendMessage).toHaveBeenCalledWith(expect.objectContaining({
    token: managers.storefront, chatId: "99",
    keyboard: [[{ text: "Back to Nokmel", url: dashboard }]],
  }));
  expect(f.provider.sendMessage).toHaveBeenCalledWith(expect.objectContaining({
    token: managers.merchant, chatId: "42",
    keyboard: [[{ text: "Back to Nokmel", url: dashboard }]],
  }));
  expect(f.provider.sendMessage).toHaveBeenCalledWith(expect.objectContaining({
    chatId: "42",
    keyboard: [[{
      text: "العودة إلى نكمل",
      url: `${dashboard}/ar/app/stores/${f.store.id}/settings/telegram?return=storefront#channel-title`,
    }]],
  }));

  const other = await fixture();
  await expect(provisionManagedBot(db, {
    ...other.request("storefront"), attemptId: a!.id, managerProvider: f.managerProvider, provider: f.provider,
  })).rejects.toMatchObject({ status: 404 });
  expect(f.managerProvider.getManagedBotToken).not.toHaveBeenCalled();
});

test("provisions two encrypted child bots, resumes failed installation and handles rotation and ownership changes", async () => {
  const f = await fixture();
  for (const [purpose, botId] of [["storefront", 42001], ["merchant", 42002]] as const) {
    const req = f.request(purpose);
    const attempt = (await managedBotAttempt(db, { ...req, start: true }))!;
    await f.event(purpose, { message: message(42, { text: `/start ${challenge(attempt.managerLink)}` }) });
    const username = f.managerProvider.requestManagedBot.mock.lastCall![0].suggestedUsername;
    f.botNames.set(String(botId), username);
    await f.event(purpose, { message: message(42, { managed_bot_created: { bot: { id: botId, is_bot: true, username } } }) });
    const input = { ...req, attemptId: attempt.id, provider: f.provider, managerProvider: f.managerProvider };
    f.provider.setWebhook.mockRejectedValueOnce(new TelegramProviderError("provider_unavailable"));
    await expect(provisionManagedBot(db, input)).rejects.toMatchObject({ status: 502 });
    await provisionManagedBot(db, input);
    const installed = f.provider.setWebhook.mock.lastCall![0];
    expect(installed.url).toMatch(new RegExp(`^${ingress}/api/channels/`));
    const count = f.provider.setWebhook.mock.calls.length;
    await provisionManagedBot(db, input);
    expect(f.provider.setWebhook).toHaveBeenCalledTimes(count);

    const storefront = purpose === "storefront";
    const status = storefront ? await getTelegramChannelStatus(db, f.owner, req.storeId)
      : await getNotificationBotStatus(db, f.owner, req.storeId);
    const id = ("connection" in status ? status.connection : status.bot)!.id;
    // A historical child binding must not disclose a confirmation link just
    // because its prior verification and unexpired challenge are still present.
    const pendingTable = storefront ? channelConnections : notificationBots;
    const readPending = () => storefront ? getTelegramChannelStatus(db, f.owner, req.storeId)
      : getNotificationBotStatus(db, f.owner, req.storeId);
    for (const stale of [
      { providerBotId: "9140192605", botUsername: username },
      { providerBotId: String(botId), botUsername: "Nokmelnotif_Bot" },
    ]) {
      await db.update(pendingTable).set(stale).where(eq(pendingTable.id, id));
      const pending = await readPending();
      expect(pending.attempt!.deepLink).toBeNull();
      expect(("connection" in pending ? pending.connection : pending.bot)!.id).toBe(id);
      expect(("connection" in pending ? pending.connection : pending.bot)!.botUsername).toBeNull();
      if (!storefront) await expect(resumeManagedNotificationLink(db, f.owner, req.storeId, pending.attempt!.id)).rejects.toMatchObject({ status: 409 });
    }
    await db.update(pendingTable).set({ providerBotId: String(botId), botUsername: username }).where(eq(pendingTable.id, id));
    expect((await readPending()).attempt!.deepLink).toBe(status.attempt!.deepLink);
    const childProof = (sender: number) => ({
      secretHeader: installed.secretToken, rawBody: Buffer.from(JSON.stringify({
        update_id: ++updateId, message: message(sender, { text: `/start ${challenge(status.attempt!.deepLink)}` }),
      })),
    });
    const childEvent = (sender: number) => storefront
      ? handleTelegramWebhook(db, { ...childProof(sender), connectionId: id, provider: f.provider, appOrigin: dashboard })
      : handleNotificationBotWebhook(db, { ...childProof(sender), botId: id, provider: f.provider });
    const confirm = (actor: Principal) => {
      const input = { storeId: req.storeId, attemptId: status.attempt!.id, operationKey: randomUUID() };
      return storefront
        ? confirmTelegramBotLink(db, actor, { ...input, connectionId: id })
        : confirmNotificationBotLink(db, actor, { ...input, botId: id });
    };
    await childEvent(99);
    await expect(confirm(f.owner)).rejects.toMatchObject({ code: storefront ? "channel_link_pending" : "notification_bot_link_pending" });
    await childEvent(42);
    await expect(confirm(f.member)).rejects.toMatchObject({ status: 403 });
    await confirm(f.owner);
    await expect(managedBotAttempt(db, { ...req, start: true })).rejects.toMatchObject({ status: 409 });

    const table = storefront ? channelConnections : notificationBots;
    const [current] = await db.select().from(table).where(eq(table.id, id));
    expect(current).toMatchObject({ status: "active", providerBotId: String(botId), linkedTelegramUserId: "42" });
    expect(current.botTokenCiphertext).not.toContain(tokenFor(botId));
    expect(decryptChannelSecret(current.botTokenCiphertext)).toEqual(tokenFor(botId));
  }

  const notification = (userId: number) => ({ managed_bot: {
    user: { id: userId, is_bot: false }, bot: { id: 42002, is_bot: true },
  } });
  const before = f.provider.setWebhook.mock.calls.length;
  f.managerProvider.getManagedBotToken.mockResolvedValue(tokenFor(42002, "D"));
  await f.event("merchant", notification(42));
  await f.event("merchant", notification(42));
  expect(f.provider.setWebhook).toHaveBeenCalledTimes(before + 1);
  await expect(testNotificationBot(db, f.owner, {
    storeId: f.store.id, operationKey: randomUUID(), provider: f.provider,
  })).resolves.toMatchObject({ status: "sent" });
  expect(f.provider.sendMessage).toHaveBeenLastCalledWith(expect.objectContaining({ token: tokenFor(42002, "D"), chatId: "42" }));

  await f.event("merchant", notification(99));
  await f.event("merchant", notification(42));
  const [target] = await db.select().from(notificationTargets).where(eq(notificationTargets.storeId, f.store.id));
  expect(target.active).toBe(false);
  expect((await getNotificationBotStatus(db, f.owner, f.store.id)).bot?.status).toBe("revoked");
  expect((await getTelegramChannelStatus(db, f.owner, f.store.id)).connection?.status).toBe("active");
});

test("a failed return message does not roll back the committed creation and late duplicates stay silent", async () => {
  const f = await fixture();
  const req = f.request("storefront");
  const attempt = (await managedBotAttempt(db, { ...req, start: true }))!;
  await f.event("storefront", { message: message(42, { text: `/start ${challenge(attempt.managerLink)}` }) });
  const username = f.managerProvider.requestManagedBot.mock.lastCall![0].suggestedUsername;
  const bot = { id: 43001, is_bot: true, username };

  // The return button cannot be delivered: creation must stay committed and resumable.
  f.provider.sendMessage.mockRejectedValueOnce(new TelegramProviderError("provider_unavailable"));
  await f.event("storefront", { message: message(42, { managed_bot_created: { bot } }) });
  expect(f.provider.sendMessage).toHaveBeenCalledTimes(1);
  expect((await managedBotAttempt(db, { ...req, start: false }))?.botUsername).toBe(username);

  // A duplicate or late created event neither re-sends the message nor re-links.
  await f.event("storefront", { message: message(42, { managed_bot_created: { bot } }) });
  expect(f.provider.sendMessage).toHaveBeenCalledTimes(1);
  await f.event("storefront", { message: message(42, { managed_bot_created: { bot } }) }, {
    now: attempt.expiresAt,
  });
  expect(f.provider.sendMessage).toHaveBeenCalledTimes(1);
  expect((await managedBotAttempt(db, { ...req, start: false }))?.botUsername).toBe(username);
  expect(f.managerProvider.getManagedBotToken).not.toHaveBeenCalled();
});

test("status read explains an expired attempt instead of hiding it", async () => {
  const f = await fixture();
  const req = f.request("storefront");
  const attempt = (await managedBotAttempt(db, { ...req, start: true }))!;
  await db.update(managedBotAttempts).set({ expiresAt: new Date(Date.now() - 1_000) })
    .where(eq(managedBotAttempts.id, attempt.id));
  const status = await managedBotAttempt(db, { ...req, start: false });
  expect(status).toMatchObject({ id: attempt.id, expired: true, managerLink: null, botUsername: null });
  // A member never sees the owner's expired attempt.
  await expect(managedBotAttempt(db, { ...req, owner: f.member, start: false }))
    .rejects.toMatchObject({ status: 403 });
});

test("an expired storefront proof resumes the same managed bot", async () => {
  const f = await fixture();
  const req = f.request("storefront");
  const attempt = (await managedBotAttempt(db, { ...req, start: true }))!;
  await f.event("storefront", { message: message(42, { text: `/start ${challenge(attempt.managerLink)}` }) });
  const username = f.managerProvider.requestManagedBot.mock.lastCall![0].suggestedUsername;
  const botId = 42003;
  f.botNames.set(String(botId), username);
  await f.event("storefront", { message: message(42, {
    managed_bot_created: { bot: { id: botId, is_bot: true, username } },
  }) });
  const input = { ...req, attemptId: attempt.id, provider: f.provider, managerProvider: f.managerProvider };
  const first = await provisionManagedBot(db, input);
  const now = new Date(Date.now() + 20 * 60_000);
  await expect(managedBotAttempt(db, { ...req, now, start: true })).resolves.toMatchObject({
    id: attempt.id, botUsername: username, managerLink: null, recover: true,
  });
  const resumed = await provisionManagedBot(db, { ...input, now });
  expect(resumed?.deepLink).toContain(`https://t.me/${username}?`);
  expect(resumed?.deepLink).not.toBe(first?.deepLink);
  expect(f.managerProvider.requestManagedBot).toHaveBeenCalledTimes(1);
});

test("R04 P: manager-start pre-send claim survives worker crash, distinguishes ambiguity, and preserves request identity without duplicate binding", async () => {
  const f = await fixture();
  const req = f.request("merchant");
  const t0 = new Date("2026-12-01T13:00:00Z");
  const attempt = (await managedBotAttempt(db, { ...req, start: true, now: t0 }))!;
  const startText = `/start ${challenge(attempt.managerLink)}`;

  // 1) Simulate crash right after claiming `pending:<updateId>:<lease>` before requestManagedBot finished.
  const crashedUpdateId = 9001;
  await db.update(managedBotAttempts).set({
    telegramUserId: "42",
    telegramUsername: "owner_tg",
    managerStartUpdateId: `pending:${crashedUpdateId}:${t0.getTime() + 15_000}`,
  }).where(eq(managedBotAttempts.id, attempt.id));

  // Duplicate delivery while lease is still active does not issue duplicate requestManagedBot.
  await f.event("merchant", { message: message(42, { text: startText }) }, {
    updateId: crashedUpdateId,
    now: new Date(t0.getTime() + 5_000),
  });
  expect(f.managerProvider.requestManagedBot).not.toHaveBeenCalled();

  // After lease expiration, retry of the same update_id recovers and sends with the stable request identity.
  // Make this call fail definitively with provider_rejected (4xx pre-effect) -> restores prior marker.
  f.managerProvider.requestManagedBot.mockRejectedValueOnce(new TelegramProviderError("provider_rejected"));
  await expect(f.event("merchant", { message: message(42, { text: startText }) }, {
    updateId: crashedUpdateId,
    now: new Date(t0.getTime() + 20_000),
  })).rejects.toMatchObject({ code: "channel_provider_error", status: 502 });
  expect(f.managerProvider.requestManagedBot).toHaveBeenCalledTimes(1);
  const firstRequest = f.managerProvider.requestManagedBot.mock.calls[0]![0];

  // Now fail with ambiguous -> leaves `ambiguous:<updateId>` (NOT restored).
  f.managerProvider.requestManagedBot.mockRejectedValueOnce(new TelegramProviderError("ambiguous"));
  await expect(f.event("merchant", { message: message(42, { text: startText }) }, {
    updateId: 9002,
    now: new Date(t0.getTime() + 21_000),
  })).rejects.toMatchObject({ code: "channel_provider_error", status: 502 });
  const [ambiguousRow] = await db.select().from(managedBotAttempts).where(eq(managedBotAttempts.id, attempt.id));
  expect(ambiguousRow?.managerStartUpdateId).toBe("ambiguous:9002");

  // Silent retry of the same ambiguous update_id 9002 is suppressed.
  await f.event("merchant", { message: message(42, { text: startText }) }, {
    updateId: 9002,
    now: new Date(t0.getTime() + 22_000),
  });
  expect(f.managerProvider.requestManagedBot).toHaveBeenCalledTimes(2);

  // Explicit new user `/start` (new update_id 9003) resumes with exact same requestId and suggestedUsername.
  await f.event("merchant", { message: message(42, { text: startText }) }, {
    updateId: 9003,
    now: new Date(t0.getTime() + 23_000),
  });
  expect(f.managerProvider.requestManagedBot).toHaveBeenCalledTimes(3);
  const retryRequest = f.managerProvider.requestManagedBot.mock.calls[2]![0];
  expect(retryRequest.requestId).toBe(firstRequest.requestId);
  expect(retryRequest.suggestedUsername).toBe(firstRequest.suggestedUsername);
  const [sentRow] = await db.select().from(managedBotAttempts).where(eq(managedBotAttempts.id, attempt.id));
  expect(sentRow?.managerStartUpdateId).toBe("sent:9003");

  // Creation binds once and ignores any duplicate binding.
  await f.event("merchant", { message: message(42, { managed_bot_created: { bot: { id: 44001, is_bot: true, username: firstRequest.suggestedUsername } } }) }, {
    now: new Date(t0.getTime() + 24_000),
  });
  await f.event("merchant", { message: message(42, { managed_bot_created: { bot: { id: 44002, is_bot: true, username: firstRequest.suggestedUsername } } }) }, {
    now: new Date(t0.getTime() + 25_000),
  });
  const [boundRow] = await db.select().from(managedBotAttempts).where(eq(managedBotAttempts.id, attempt.id));
  expect(boundRow?.childBotId).toBe("44001");
});

test("managed merchant continuation reuses the live challenge for the original owner only", async () => {
  const f = await fixture();
  const req = f.request("merchant");
  const attempt = (await managedBotAttempt(db, { ...req, start: true }))!;
  await f.event("merchant", { message: message(42, { text: `/start ${challenge(attempt.managerLink)}` }) });
  const username = f.managerProvider.requestManagedBot.mock.lastCall![0].suggestedUsername;
  const botId = 42991;
  f.botNames.set(String(botId), username);
  await f.event("merchant", { message: message(42, {
    managed_bot_created: { bot: { id: botId, is_bot: true, username } },
  }) });
  const linked = (await provisionManagedBot(db, { ...req, attemptId: attempt.id, provider: f.provider, managerProvider: f.managerProvider }))!;
  await expect(resumeManagedNotificationLink(db, f.owner, f.store.id, linked.attemptId)).resolves.toBe(linked.deepLink);
  await expect(resumeManagedNotificationLink(db, f.member, f.store.id, linked.attemptId)).rejects.toMatchObject({ status: 403 });
  await expect(resumeManagedNotificationLink(db, f.owner, f.store.id, randomUUID())).rejects.toMatchObject({ status: 409 });
  await expect(resumeManagedNotificationLink(db, f.owner, f.store.id, linked.attemptId, new Date(Date.now() + 60 * 60_000))).rejects.toMatchObject({ status: 409 });
  expect(f.provider.setWebhook).toHaveBeenCalledTimes(1);
});


test("merchant creation accepts edited username for a single proven request, returns to dashboard and restricts before provisioning", async () => {
  const f = await fixture();
  const req = f.request("merchant");
  const attempt = (await managedBotAttempt(db, { ...req, start: true }))!;
  await f.event("merchant", { message: message(42, { text: `/start ${challenge(attempt.managerLink)}` }) });
  const username = "my_shop_assistant_bot";
  const botId = 42992;
  f.botNames.set(String(botId), username);
  await f.event("merchant", { message: message(42, { date: Math.floor(Date.now() / 1000),
    managed_bot_created: { bot: { id: botId, is_bot: true, username } },
  }) });
  expect((await managedBotAttempt(db, { ...req, start: false }))?.botUsername).toBe(username);
  expect(f.provider.sendMessage).toHaveBeenCalledWith(expect.objectContaining({ chatId: "42" }));
  await provisionManagedBot(db, { ...req, attemptId: attempt.id, managerProvider: f.managerProvider, provider: f.provider });
  const botStatus = await getNotificationBotStatus(db, f.owner, f.store.id);
  const installed = f.provider.setWebhook.mock.lastCall![0];
  const startChild = (sender: number) => handleNotificationBotWebhook(db, {
    botId: botStatus.bot!.id, secretHeader: installed.secretToken, provider: f.provider,
    rawBody: Buffer.from(JSON.stringify({ update_id: ++updateId, message: message(sender, { text: "/start" }) })),
  });
  await expect(startChild(99)).resolves.toBe("ignored");
  await expect(startChild(42)).resolves.toBe("processed");
  expect((await getNotificationBotStatus(db, f.owner, f.store.id)).attempt?.state).toBe("candidate_recorded");
  expect(botStatus.attempt?.state).toBe("awaiting_telegram");
  expect(f.managerProvider.restrictManagedBotToOwner).toHaveBeenCalledWith({ token: managers.merchant, botId: String(botId) });
});


test("merchant edited username is not accepted with two live proven attempts", async () => {
  const f = await fixture();
  const other = await fixture();
  const a = (await managedBotAttempt(db, { ...f.request("merchant"), start: true }))!;
  const b = (await managedBotAttempt(db, { ...other.request("merchant"), start: true }))!;
  await f.event("merchant", { message: message(42, { text: `/start ${challenge(a.managerLink)}` }) });
  await other.event("merchant", { message: message(42, { text: `/start ${challenge(b.managerLink)}` }) });
  await f.event("merchant", { message: message(42, { date: Math.floor(Date.now() / 1000), managed_bot_created: {
    bot: { id: 42993, is_bot: true, username: "other_assistant_bot" },
  } }) });
  expect((await managedBotAttempt(db, { ...f.request("merchant"), start: false }))?.botUsername).toBeNull();
  expect((await managedBotAttempt(db, { ...other.request("merchant"), start: false }))?.botUsername).toBeNull();
});


test("explicit existing assistant recovery accepts a fresh matching manager update without a create request", async () => {
  const f = await fixture();
  const req = f.request("merchant");
  const attempt = (await managedBotAttempt(db, { ...req, start: true }))!;
  await f.event("merchant", { message: message(42, { text: `/start ${challenge(attempt.managerLink)}` }) });
  const username = "recovered_assistant_bot";
  const botId = 42994;
  f.botNames.set(String(botId), username);
  await expect(prepareManagedMerchantRecovery(db, { ...req, owner: f.member, attemptId: attempt.id, username })).rejects.toMatchObject({status:403});
  await expect(prepareManagedMerchantRecovery(db, { ...req, attemptId: attempt.id, username })).resolves.toMatchObject({recoveryPending:true, managerLink:null});
  await f.event("merchant", { message: message(42, { text: `/start ${challenge(attempt.managerLink)}` }) });
  expect(f.managerProvider.requestManagedBot).toHaveBeenCalledTimes(1);
  const update = (id: number) => ({ managed_bot: { user: {id, is_bot:false}, bot: {id:botId, is_bot:true, username} } });
  await f.event("merchant", update(99));
  expect((await managedBotAttempt(db, { ...req, start: false }))?.botUsername).toBeNull();
  await f.event("merchant", update(42));
  expect((await managedBotAttempt(db, { ...req, start: false }))?.botUsername).toBe(username);
  expect(f.managerProvider.requestManagedBot).toHaveBeenCalledTimes(1);
});


test("owner-only restriction rejection prevents publishing assistant webhook", async () => {
  const f = await fixture();
  const req = f.request("merchant");
  const attempt = (await managedBotAttempt(db, { ...req, start: true }))!;
  await f.event("merchant", { message: message(42, { text: `/start ${challenge(attempt.managerLink)}` }) });
  const username = f.managerProvider.requestManagedBot.mock.lastCall![0].suggestedUsername;
  const botId = 42995;
  f.botNames.set(String(botId), username);
  await f.event("merchant", { message: message(42, { managed_bot_created: { bot: { id: botId, is_bot: true, username } } }) });
  f.managerProvider.restrictManagedBotToOwner.mockRejectedValueOnce(new TelegramProviderError("provider_rejected"));
  await expect(provisionManagedBot(db, { ...req, attemptId: attempt.id, managerProvider: f.managerProvider, provider: f.provider })).rejects.toMatchObject({status:502});
  expect(f.provider.setWebhook).not.toHaveBeenCalled();
});

test("an enrollment bound to a proven Telegram actor rejects a second actor's webhook rebind", async () => {
  const f = await fixture();
  // The verified identity was already bound by an earlier proven challenge.
  await db.update(managedBotEnrollments).set({ telegramUserId: "42" })
    .where(eq(managedBotEnrollments.storeId, f.store.id));
  const attempt = (await managedBotAttempt(db, { ...f.request("storefront"), start: true }))!;
  const start = message(99, { text: `/start ${challenge(attempt.managerLink)}` });
  await f.event("storefront", { message: start });
  expect(f.managerProvider.requestManagedBot).not.toHaveBeenCalled();
  const [rejected] = await db.select().from(managedBotAttempts).where(eq(managedBotAttempts.id, attempt.id));
  expect(rejected.telegramUserId).toBeNull();
  // The proven actor can still resume its own challenge.
  await f.event("storefront", { message: message(42, { text: start.text }) });
  expect(f.managerProvider.requestManagedBot).toHaveBeenCalledOnce();
  const [bound] = await db.select().from(managedBotAttempts).where(eq(managedBotAttempts.id, attempt.id));
  expect(bound.telegramUserId).toBe("42");
});

test("a direct enrollment revocation denies further webhook ingress and fresh starts", async () => {
  const f = await fixture();
  const req = f.request("storefront");
  const attempt = (await managedBotAttempt(db, { ...req, start: true }))!;
  await f.event("storefront", { message: message(42, { text: `/start ${challenge(attempt.managerLink)}` }) });
  expect(f.managerProvider.requestManagedBot).toHaveBeenCalledOnce();
  // Simulate the Founder revoke command's persisted state: the enrollment row is
  // revoked while the in-flight attempt is intentionally left intact so the
  // webhook denial must come from the enrollment check itself.
  await db.update(managedBotEnrollments).set({ status: "revoked", revokedAt: new Date() })
    .where(eq(managedBotEnrollments.storeId, f.store.id));
  await expect(managedBotAttempt(db, { ...req, start: true })).rejects.toMatchObject({ status: 403 });
  const before = f.managerProvider.requestManagedBot.mock.calls.length;
  await f.event("storefront", { message: message(42, { text: `/start ${challenge(attempt.managerLink)}` }) });
  expect(f.managerProvider.requestManagedBot.mock.calls.length).toBe(before);
});

test("staging child proof admits only the exact verified attempt and fails closed on cross-store ambiguity", async () => {
  const f = await fixture();
  const other = await fixture();
  const stage = {
    NODE_ENV: "production",
    NOKMEL_DEPLOYMENT_ENV: "staging",
    NOKMEL_STAGING_ACCESS_ENABLED: "true",
    RENDER_SERVICE_ID: "srv-dcj6akuc6qcc73af6skg",
    NOKMEL_STAGING_MANAGED_BOTS_SERVICE_ID: "srv-dcj6akuc6qcc73af6skg",
    APP_ORIGIN: "https://nokmel-rnd02c-staging.onrender.com",
    NOKMEL_STAGING_MANAGED_BOTS_WEBHOOK_ORIGIN: ingress,
    NOKMEL_STAGING_MANAGED_BOTS_ENABLED: "true",
    NOKMEL_STAGING_TELEGRAM_EDGE_SECRET: "q".repeat(48),
    NOKMEL_STAGING_MANAGED_OWNER_TELEGRAM_ID: "42",
    NOKMEL_STAGING_MANAGED_BUYER_TELEGRAM_ID: "77",
    NOKMEL_STAGING_STOREFRONT_MANAGER_USERNAME: "nokmelxyz_bot",
    NOKMEL_STAGING_MERCHANT_MANAGER_USERNAME: "nokmelnotif_bot",
    NOKMEL_STAGING_STOREFRONT_MANAGER_TOKEN: tokenFor(9140192605),
    NOKMEL_STAGING_MERCHANT_MANAGER_TOKEN: tokenFor(9114498103),
    NOKMEL_STAGING_STOREFRONT_MANAGER_WEBHOOK_SECRET: secrets.storefront,
    NOKMEL_STAGING_MERCHANT_MANAGER_WEBHOOK_SECRET: secrets.merchant,
  };
  for (const purpose of ["STOREFRONT", "MERCHANT"]) {
    for (const field of ["ID", "USERNAME", "TOKEN", "WEBHOOK_SECRET"]) vi.stubEnv(`NOKMEL_TEST_${purpose}_MANAGER_${field}`, undefined);
  }
  vi.stubEnv("TELEGRAM_STOREFRONT_MANAGER_TOKEN", undefined);
  vi.stubEnv("TELEGRAM_MERCHANT_MANAGER_TOKEN", undefined);
  vi.stubEnv("TELEGRAM_STOREFRONT_MANAGER_WEBHOOK_SECRET", undefined);
  vi.stubEnv("TELEGRAM_MERCHANT_MANAGER_WEBHOOK_SECRET", undefined);
  for (const [key, value] of Object.entries(stage)) vi.stubEnv(key, value);

  const botId = "99123";
  const now = new Date();
  const managerBotId = "9140192605";
  // The transient cross-store duplicate child ID flagged in review is
  // unreachable while the global unique index stands; drop it to prove the
  // proof fails closed instead of picking an unrelated store's attempt row.
  await db.execute(sql`drop index if exists "managed_bot_attempts_child_unique"`);
  try {
    await db.insert(managedBotAttempts).values([
      { storeId: f.store.id, ownerId: f.owner.userId, purpose: "storefront", managerBotId,
        suggestedUsername: "cross_scope_a_bot", challengeHash: "cross-hash-a", telegramUserId: "42",
        childBotId: botId, createdAt: now, expiresAt: new Date(now.getTime() + 60_000) },
      { storeId: other.store.id, ownerId: other.owner.userId, purpose: "storefront", managerBotId,
        suggestedUsername: "cross_scope_b_bot", challengeHash: "cross-hash-b", telegramUserId: "42",
        childBotId: botId, createdAt: now, expiresAt: new Date(now.getTime() + 60_000) },
    ]);
    expect(await stagingChildProof(db, "storefront", botId, f.store.id)).toBe(true);
    expect(await stagingChildProof(db, "storefront", botId, other.store.id)).toBe(true);
    // An unscoped resolution must never admit through an unrelated attempt row.
    expect(await stagingChildProof(db, "storefront", botId)).toBe(false);
    // A wrong store scope cannot steal the proof.
    expect(await stagingChildProof(db, "storefront", botId, randomUUID())).toBe(false);
  } finally {
    await db.execute(sql`delete from managed_bot_attempts where child_bot_id = ${botId}`);
    await db.execute(sql`create unique index if not exists "managed_bot_attempts_child_unique" on "managed_bot_attempts" (child_bot_id)`);
  }
});

test("protected Stage enrolls one new store and provisions both manager-proven child identities without rewriting provider IDs", async () => {
  const f = await fixture();
  const other = await fixture(false);
  const stage = {
    NODE_ENV: "production",
    NOKMEL_DEPLOYMENT_ENV: "staging",
    NOKMEL_STAGING_ACCESS_ENABLED: "true",
    RENDER_SERVICE_ID: "srv-dcj6akuc6qcc73af6skg",
    NOKMEL_STAGING_MANAGED_BOTS_SERVICE_ID: "srv-dcj6akuc6qcc73af6skg",
    APP_ORIGIN: "https://nokmel-rnd02c-staging.onrender.com",
    NOKMEL_STAGING_MANAGED_BOTS_WEBHOOK_ORIGIN: ingress,
    NOKMEL_STAGING_MANAGED_BOTS_ENABLED: "true",
    NOKMEL_STAGING_TELEGRAM_EDGE_SECRET: "q".repeat(48),
    NOKMEL_STAGING_MANAGED_STORE_ID: f.store.id,
    NOKMEL_STAGING_MANAGED_OWNER_ID: f.owner.userId,
    NOKMEL_STAGING_MANAGED_OWNER_TELEGRAM_ID: "42",
    NOKMEL_STAGING_MANAGED_BUYER_TELEGRAM_ID: "77",
    NOKMEL_STAGING_STOREFRONT_MANAGER_USERNAME: "nokmelxyz_bot",
    NOKMEL_STAGING_MERCHANT_MANAGER_USERNAME: "nokmelnotif_bot",
    NOKMEL_STAGING_STOREFRONT_MANAGER_TOKEN: tokenFor(9140192605),
    NOKMEL_STAGING_MERCHANT_MANAGER_TOKEN: tokenFor(9114498103),
    NOKMEL_STAGING_STOREFRONT_MANAGER_WEBHOOK_SECRET: secrets.storefront,
    NOKMEL_STAGING_MERCHANT_MANAGER_WEBHOOK_SECRET: secrets.merchant,
  };
  for (const purpose of ["STOREFRONT", "MERCHANT"]) {
    for (const field of ["ID", "USERNAME", "TOKEN", "WEBHOOK_SECRET"]) vi.stubEnv(`NOKMEL_TEST_${purpose}_MANAGER_${field}`, undefined);
  }
  vi.stubEnv("TELEGRAM_STOREFRONT_MANAGER_TOKEN", undefined);
  vi.stubEnv("TELEGRAM_MERCHANT_MANAGER_TOKEN", undefined);
  vi.stubEnv("TELEGRAM_STOREFRONT_MANAGER_WEBHOOK_SECRET", undefined);
  vi.stubEnv("TELEGRAM_MERCHANT_MANAGER_WEBHOOK_SECRET", undefined);
  for (const [key,value] of Object.entries(stage)) vi.stubEnv(key,value);
  f.provider.setPrivateCommands = vi.fn(async () => undefined);
  // Explicit approval is store-scoped; neither an unapproved owner nor another
  // store's approved owner can start this store's managed workflow.
  await expect(managedBotAttempt(db, { ...other.request("storefront"), start: true })).rejects.toMatchObject({status: 403});
  await expect(managedBotAttempt(db, { ...other.request("storefront"), owner: f.owner, start: true })).rejects.toMatchObject({status: 403});
  for (const [purpose, botId] of [["storefront", 99401], ["merchant", 99402]] as const) {
    const attempt = (await managedBotAttempt(db, { ...f.request(purpose), start: true }))!;
    expect(new URL(attempt.managerLink!).pathname).toBe(purpose === "storefront" ? "/nokmelxyz_bot" : "/nokmelnotif_bot");
    const start = `/start ${challenge(attempt.managerLink)}`;
    const before = f.managerProvider.requestManagedBot.mock.calls.length;
    await f.event(purpose, {message: message(77, {text: start})});
    expect(f.managerProvider.requestManagedBot.mock.calls.length).toBe(before);
    await f.event(purpose, {message: message(42, {text: start})});
    const username = f.managerProvider.requestManagedBot.mock.lastCall![0].suggestedUsername;
    f.botNames.set(String(botId), username);
    await f.event(purpose, {message: message(42, {managed_bot_created: {bot: {id: botId, is_bot: true, username}}})});
    const args = {...f.request(purpose), attemptId: attempt.id, provider: f.provider, managerProvider: f.managerProvider};
    f.provider.getWebhookUrl.mockRejectedValueOnce(new TelegramProviderError("provider_unavailable"));
    await expect(provisionManagedBot(db, args)).rejects.toMatchObject({status: 502});
    const rowTable = purpose === "storefront" ? channelConnections : notificationBots;
    const [prebound] = await db.select().from(rowTable).where(eq(rowTable.storeId, f.store.id));
    expect(prebound.providerBotId).toBe(String(botId));
    await provisionManagedBot(db, args);
    const installed = f.provider.setWebhook.mock.lastCall![0];
    const status = purpose === "storefront" ? await getTelegramChannelStatus(db, f.owner, f.store.id) : await getNotificationBotStatus(db, f.owner, f.store.id);
    const id = ("connection" in status ? status.connection : status.bot)!.id;
    const inbound = (sender: number) => {
      const payload = {secretHeader: installed.secretToken, rawBody: Buffer.from(JSON.stringify({
        update_id: ++updateId, message: message(sender, {text: `/start ${challenge(status.attempt!.deepLink)}`}),
      })), provider: f.provider};
      return purpose === "storefront" ? handleTelegramWebhook(db, {...payload, connectionId: id, appOrigin: stage.APP_ORIGIN}) : handleNotificationBotWebhook(db, {...payload, botId: id});
    };
    expect(await inbound(77)).toBe("ignored");
    await inbound(42);
    const confirm = {storeId: f.store.id, operationKey: randomUUID(), attemptId: status.attempt!.id};
    if (purpose === "storefront") await confirmTelegramBotLink(db, f.owner, {...confirm, connectionId: id});
    else await confirmNotificationBotLink(db, f.owner, {...confirm, botId: id});
    const [connected] = await db.select().from(rowTable).where(eq(rowTable.id, id));
    expect(connected).toMatchObject({status: "active", providerBotId: String(botId)});
  }
  await expect(testNotificationBot(db, f.owner, { storeId: f.store.id, operationKey: randomUUID(), provider: f.provider })).resolves.toMatchObject({status: "sent"});
  vi.stubEnv("NOKMEL_STAGING_MANAGED_BOTS_ENABLED", "false");
  await expect(managedBotAttempt(db, {...f.request("merchant"), start: false})).rejects.toMatchObject({code: "linking_disabled"});
});

test("creation, token updates and recovery refuse either permanently reserved manager as a child", async () => {
  const f = await fixture();
  const attempts = new Map<ManagedBotPurpose, string>();
  for (const purpose of ["storefront", "merchant"] as const) {
    const req = f.request(purpose);
    const a = (await managedBotAttempt(db, { ...req, start: true }))!;
    attempts.set(purpose, a.id);
    await f.event(purpose, { message: message(42, { text: `/start ${challenge(a.managerLink)}` }) });
    const name = f.managerProvider.requestManagedBot.mock.lastCall![0].suggestedUsername;
    for (const id of [9140192605, 9114498103]) {
      const bot = { id, username: name, is_bot: true };
      await f.event(purpose, { message: message(42, { managed_bot_created: { bot } }) });
      await f.event(purpose, { managed_bot: { user: { id: 42, is_bot: false }, bot } });
      const [row] = await db.select({ child: managedBotAttempts.childBotId }).from(managedBotAttempts).where(eq(managedBotAttempts.id, a.id));
      expect(row.child).toBeNull();
    }
  }
  const req = f.request("merchant");
  const attemptId = attempts.get("merchant")!;
  for (const username of ["@NokmelXYZ_bot", "@Nokmelnotif_bot"]) {
    await expect(prepareManagedMerchantRecovery(db, { ...req, attemptId, username })).rejects.toMatchObject({ code: "invalid_input" });
  }
  for (const id of ["9140192605", "9114498103"]) {
    // Simulated older persisted state. Recovery must refuse before provider I/O.
    await db.update(managedBotAttempts).set({ childBotId: id }).where(eq(managedBotAttempts.id, attemptId));
    await expect(provisionManagedBot(db, { ...req, attemptId, managerProvider: f.managerProvider, provider: f.provider })).rejects.toMatchObject({ code: "conflict" });
  }
  expect(f.managerProvider.getManagedBotToken).not.toHaveBeenCalled();
  expect(f.provider.setWebhook).not.toHaveBeenCalled();
});

function discoveryManagerEnv() {
  const service = "srv-dcj6akuc6qcc73af6skg";
  const origin = "https://nokmel-rnd02c-staging.onrender.com";
  for (const purpose of ["STOREFRONT", "MERCHANT"]) {
    for (const field of ["USERNAME", "ID", "TOKEN", "WEBHOOK_SECRET"])
      vi.stubEnv(`NOKMEL_TEST_${purpose}_MANAGER_${field}`, undefined);
  }
  for (const [key, value] of Object.entries({
    NODE_ENV: "production", NOKMEL_DEPLOYMENT_ENV: "staging",
    NOKMEL_STAGING_ACCESS_ENABLED: "true", RENDER_SERVICE_ID: service, APP_ORIGIN: origin,
    NOKMEL_STAGING_MANAGED_BOTS_SERVICE_ID: service, NOKMEL_STAGING_MANAGED_BOTS_ENABLED: "true",
    NOKMEL_STAGING_MANAGED_BOTS_WEBHOOK_ORIGIN: origin, NOKMEL_STAGING_TELEGRAM_INGRESS_MODE: "discovery",
    NOKMEL_STAGING_BROWSER_ACCESS: "app-auth", NOKMEL_STAGING_BROWSER_RENDER_SERVICE_ID: service,
    NOKMEL_STAGING_STOREFRONT_MANAGER_USERNAME: "nokmelxyz_bot",
    NOKMEL_STAGING_STOREFRONT_MANAGER_TOKEN: tokenFor(9140192605, "A"),
    NOKMEL_STAGING_STOREFRONT_MANAGER_WEBHOOK_SECRET: secrets.storefront,
    NOKMEL_STAGING_MERCHANT_MANAGER_USERNAME: "nokmelnotif_bot",
    NOKMEL_STAGING_MERCHANT_MANAGER_TOKEN: tokenFor(9114498103, "B"),
    NOKMEL_STAGING_MERCHANT_MANAGER_WEBHOOK_SECRET: secrets.merchant,
  })) vi.stubEnv(key, value);
}

test.each(["storefront", "merchant"] as const)("Discovery %s correlates managed_bot creation after owner challenge", async purpose => {
  discoveryManagerEnv();
  const f = await fixture();
  const req = f.request(purpose);
  const attempt = (await managedBotAttempt(db, { ...req, start: true }))!;
  await f.event(purpose, { message: message(42, { text: `/start ${challenge(attempt.managerLink)}` }) });
  const username = f.managerProvider.requestManagedBot.mock.calls[0][0].suggestedUsername;
  const bot = { id: purpose === "storefront" ? 45101 : 45102, is_bot: true, username };
  const update = (id: number, name: string) => ({ managed_bot: { user: { id, is_bot: false }, bot: { ...bot, username: name } } });
  await f.event(purpose, update(99, username));
  await f.event(purpose, update(42, "unrelated_existing_bot"));
  expect((await managedBotAttempt(db, { ...req, start: false }))?.botUsername).toBeNull();
  await f.event(purpose, update(42, username));
  await f.event(purpose, update(42, username)); // repeated provider update
  expect((await managedBotAttempt(db, { ...req, start: false }))?.botUsername).toBe(username);
  expect(f.managerProvider.requestManagedBot).toHaveBeenCalledOnce();
  expect(f.provider.sendMessage).toHaveBeenCalledOnce();
});

test("Discovery storefront can recover the existing bot without starting another attempt", async () => {
  discoveryManagerEnv();
  const f = await fixture();
  const req = f.request("storefront");
  const attempt = (await managedBotAttempt(db, { ...req, start: true }))!;
  await f.event("storefront", { message: message(42, { text: `/start ${challenge(attempt.managerLink)}` }) });
  const username = "discovery_existing_store_bot";
  await expect(prepareManagedMerchantRecovery(db, { ...req, owner: f.member, attemptId: attempt.id, username })).rejects.toMatchObject({ status: 403 });
  await expect(prepareManagedMerchantRecovery(db, { ...req, attemptId: attempt.id, username })).resolves.toMatchObject({ recoveryPending: true, managerLink: null });
  const bot = { id: 45103, is_bot: true, username };
  await f.event("storefront", { managed_bot: { user: { id: 99, is_bot: false }, bot } });
  expect((await managedBotAttempt(db, { ...req, start: false }))?.botUsername).toBeNull();
  await f.event("storefront", { managed_bot: { user: { id: 42, is_bot: false }, bot } });
  expect((await managedBotAttempt(db, { ...req, start: false }))?.botUsername).toBe(username);
  expect(f.managerProvider.requestManagedBot).toHaveBeenCalledOnce();
});

test("Production storefront recovery route can re-arm an identity-free failed link, but not a pending or owned bot", async () => {
  for (const purpose of ["STOREFRONT", "MERCHANT"]) {
    for (const field of ["USERNAME", "ID", "TOKEN", "WEBHOOK_SECRET"])
      vi.stubEnv(`NOKMEL_TEST_${purpose}_MANAGER_${field}`, undefined);
  }
  for (const [key, value] of Object.entries({
    NODE_ENV: "production", NOKMEL_DEPLOYMENT_ENV: "production",
    NOKMEL_STAGING_ACCESS_ENABLED: "false", RENDER_SERVICE_ID: "srv-productionfixture",
    NOKMEL_PRODUCTION_DISCOVERY_SERVICE_ID: "srv-productionfixture",
    NOKMEL_PRODUCTION_DISCOVERY_APP_ORIGIN: dashboard, NOKMEL_PRODUCTION_DISCOVERY_ENABLED: "true",
    TELEGRAM_LINKING_APPROVED: "true",
    NOKMEL_PRODUCTION_STOREFRONT_MANAGER_USERNAME: "fixturestore_bot",
    NOKMEL_PRODUCTION_STOREFRONT_MANAGER_ID: "10001",
    NOKMEL_PRODUCTION_STOREFRONT_MANAGER_TOKEN: managers.storefront,
    NOKMEL_PRODUCTION_STOREFRONT_MANAGER_WEBHOOK_SECRET: secrets.storefront,
    NOKMEL_PRODUCTION_MERCHANT_MANAGER_USERNAME: "fixturemerchant_bot",
    NOKMEL_PRODUCTION_MERCHANT_MANAGER_ID: "10002",
    NOKMEL_PRODUCTION_MERCHANT_MANAGER_TOKEN: managers.merchant,
    NOKMEL_PRODUCTION_MERCHANT_MANAGER_WEBHOOK_SECRET: secrets.merchant,
  })) vi.stubEnv(key, value);
  const f = await fixture();
  const req = f.request("storefront");
  const attempt = (await managedBotAttempt(db, { ...req, start: true }))!;
  await f.event("storefront", { message: message(42, { text: `/start ${challenge(attempt.managerLink)}` }) });
  const username = "recovered_production_bot";
  const [connection] = await db.insert(channelConnections).values({
    storeId: f.store.id, linkedByUserId: f.owner.userId,
    botTokenCiphertext: "fixture", webhookSecretHash: "fixture",
    webhookSecretCiphertext: "fixture", webhookUrl: ingress + "/fixture",
  }).returning();
  const [pending] = await db.insert(channelLinkAttempts).values({
    storeId: f.store.id, connectionId: connection.id, secretHash: "fixture",
    expiresAt: new Date(Date.now() + 600_000),
  }).returning();

  routeMerchantRequest.mockResolvedValue({ db, principal: f.owner, access: { role: "owner" }, storeId: f.store.id });
  const recover = (name = username) => managedBotsRoute(new NextRequest(
    dashboard + `/api/stores/${f.store.id}/managed-bots/storefront`,
    { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "recover-existing", attemptId: attempt.id, username: name }) },
  ), { params: Promise.resolve({ storeId: f.store.id, purpose: "storefront" }) });
  expect((await recover("not_a_bot_username")).status).toBe(400);
  expect((await recover()).status).toBe(409);
  await db.update(channelLinkAttempts).set({ state: "superseded" }).where(eq(channelLinkAttempts.id, pending.id));
  await db.update(channelConnections).set({ providerBotId: "45104" }).where(eq(channelConnections.id, connection.id));
  expect((await recover()).status).toBe(409);
  await db.update(channelConnections).set({ providerBotId: null }).where(eq(channelConnections.id, connection.id));
  vi.stubEnv("NOKMEL_PRODUCTION_DISCOVERY_ENABLED", "false");
  expect((await recover()).status).toBe(400);
  vi.stubEnv("NOKMEL_PRODUCTION_DISCOVERY_ENABLED", "true");
  // Recovery still requires the owner and the existing persisted Telegram proof.
  routeMerchantRequest.mockResolvedValueOnce({ db, principal: f.member, access: { role: "member" }, storeId: f.store.id });
  expect((await recover()).status).toBe(403);
  const response = await recover("@" + username);
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ attempt: { id: attempt.id, recoveryPending: true, recoveryUsername: username, managerLink: null } });
  const bot = { id: 45104, is_bot: true, username };
  await f.event("storefront", { managed_bot: { user: { id: 99, is_bot: false }, bot } });
  expect((await managedBotAttempt(db, { ...req, start: false }))?.botUsername).toBeNull();
  await f.event("storefront", { managed_bot: { user: { id: 42, is_bot: false }, bot: { ...bot, username: "another_bot" } } });
  expect((await managedBotAttempt(db, { ...req, start: false }))?.botUsername).toBeNull();
  await f.event("storefront", { managed_bot: { user: { id: 42, is_bot: false }, bot } });
  expect((await managedBotAttempt(db, { ...req, start: false }))?.botUsername).toBe(username);
  expect(f.managerProvider.requestManagedBot).toHaveBeenCalledOnce();
});


test("Production recovery preserves a revoked unconfirmed child's reservation and requires a fresh exact manager update", async () => {
  for (const purpose of ["STOREFRONT", "MERCHANT"]) {
    for (const field of ["USERNAME", "ID", "TOKEN", "WEBHOOK_SECRET"])
      vi.stubEnv(`NOKMEL_TEST_${purpose}_MANAGER_${field}`, undefined);
  }
  for (const [key, value] of Object.entries({
    NODE_ENV: "production", NOKMEL_DEPLOYMENT_ENV: "production",
    NOKMEL_STAGING_ACCESS_ENABLED: "false", RENDER_SERVICE_ID: "srv-productionfixture",
    NOKMEL_PRODUCTION_DISCOVERY_SERVICE_ID: "srv-productionfixture",
    NOKMEL_PRODUCTION_DISCOVERY_APP_ORIGIN: dashboard, NOKMEL_PRODUCTION_DISCOVERY_ENABLED: "true",
    TELEGRAM_LINKING_APPROVED: "true",
    NOKMEL_PRODUCTION_STOREFRONT_MANAGER_USERNAME: "fixturestore_bot",
    NOKMEL_PRODUCTION_STOREFRONT_MANAGER_ID: "10001",
    NOKMEL_PRODUCTION_STOREFRONT_MANAGER_TOKEN: managers.storefront,
    NOKMEL_PRODUCTION_STOREFRONT_MANAGER_WEBHOOK_SECRET: secrets.storefront,
    NOKMEL_PRODUCTION_MERCHANT_MANAGER_USERNAME: "fixturemerchant_bot",
    NOKMEL_PRODUCTION_MERCHANT_MANAGER_ID: "10002",
    NOKMEL_PRODUCTION_MERCHANT_MANAGER_TOKEN: managers.merchant,
    NOKMEL_PRODUCTION_MERCHANT_MANAGER_WEBHOOK_SECRET: secrets.merchant,
  })) vi.stubEnv(key, value);
  const f = await fixture();
  const req = f.request("storefront");
  const original = (await managedBotAttempt(db, { ...req, start: true }))!;
  await f.event("storefront", { message: message(42, { text: `/start ${challenge(original.managerLink)}` }) }, { updateId: 600000 });
  const username = "historical_recovery_bot";
  await prepareManagedMerchantRecovery(db, { ...req, attemptId: original.id, username });
  const bot = { id: 45105, is_bot: true, username };
  await f.event("storefront", { managed_bot: { user: { id: 42, is_bot: false }, bot } }, { updateId: 600001 });
  expect((await managedBotAttempt(db, { ...req, start: false }))?.botUsername).toBe(username);
  const [connection] = await db.insert(channelConnections).values({
    storeId: f.store.id, linkedByUserId: f.owner.userId,
    botTokenCiphertext: "fixture", webhookSecretHash: "fixture",
    webhookSecretCiphertext: "fixture", webhookUrl: ingress + "/fixture",
  }).returning();
  await db.insert(channelLinkAttempts).values({
    storeId: f.store.id, connectionId: connection.id, secretHash: "fixture",
    managedProvisioningId: original.id, state: "superseded", expiresAt: new Date(Date.now() - 1000),
  });
  await db.update(managedBotAttempts).set({ revokedAt: new Date(), expiresAt: new Date(Date.now() - 1000) }).where(eq(managedBotAttempts.id, original.id));
  const current = (await managedBotAttempt(db, { ...req, start: true }))!;
  await f.event("storefront", { message: message(42, { text: `/start ${challenge(current.managerLink)}` }) }, { updateId: 600010 });
  routeMerchantRequest.mockResolvedValue({ db, principal: f.owner, access: { role: "owner" }, storeId: f.store.id });
  const recover = () => managedBotsRoute(new NextRequest(
    dashboard + `/api/stores/${f.store.id}/managed-bots/storefront`,
    { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "recover-existing", attemptId: current.id, username }) },
  ), { params: Promise.resolve({ storeId: f.store.id, purpose: "storefront" }) });
  await db.update(managedBotAttempts).set({ provisionedAt: new Date() }).where(eq(managedBotAttempts.id, original.id));
  expect((await recover()).status).toBe(409);
  await db.update(managedBotAttempts).set({ provisionedAt: null }).where(eq(managedBotAttempts.id, original.id));
  // Status detects the exact previous child without requiring its username.
  const known = await managedBotAttempt(db, { ...req, start: false });
  expect(known).toMatchObject({ id: current.id, knownRecoveryUsername: username, knownRecoveryRequested: false, managerLink: null });
  expect(f.managerProvider.getManagedBotToken).not.toHaveBeenCalled();
  const oneClick = { ...req, attemptId: current.id, managerProvider: f.managerProvider, provider: f.provider };
  await expect(recoverKnownManagedBot(db, { ...oneClick, owner: f.member })).rejects.toMatchObject({ status: 403 });
  f.botNames.set(String(bot.id), username);
  f.provider.getWebhookUrl.mockResolvedValueOnce("https://foreign.example.test/webhook");
  await expect(recoverKnownManagedBot(db, oneClick)).rejects.toMatchObject({ status: 409 });
  expect(f.managerProvider.replaceManagedBotToken).not.toHaveBeenCalled();
  const [one, two] = await Promise.all([recoverKnownManagedBot(db, oneClick), recoverKnownManagedBot(db, oneClick)]);
  expect(one).toMatchObject({ id: current.id, knownRecoveryUsername: username, knownRecoveryRequested: true, botUsername: null });
  expect(two).toMatchObject({ id: current.id, knownRecoveryUsername: username, knownRecoveryRequested: true, botUsername: null });
  expect(f.managerProvider.replaceManagedBotToken).toHaveBeenCalledTimes(1);
  expect(f.managerProvider.replaceManagedBotToken).toHaveBeenCalledWith({ token: managers.storefront, botId: String(bot.id) });
  // The manual path remains a fallback and cannot reset the rotation fence.
  const result = await recover();
  expect(result.status).toBe(200);
  expect(await result.json()).toMatchObject({ attempt: { id: current.id, recoveryPending: true, recoveryUsername: username, botUsername: null, managerLink: null, knownRecoveryRequested: true } });
  expect((await recover()).status).toBe(200);
  expect(await managedBotAttempt(db, { ...req, start: false })).toMatchObject({ id: current.id, recoveryPending: true, recoveryUsername: username, botUsername: null });
  const [stillRevoked] = await db.select().from(managedBotAttempts).where(eq(managedBotAttempts.id, original.id));
  expect(stillRevoked.revokedAt).not.toBeNull();
  expect(stillRevoked.childBotId).toBe(String(bot.id));
  await f.event("storefront", { managed_bot: { user: { id: 42, is_bot: false }, bot } }, { updateId: 600009 });
  await f.event("storefront", { managed_bot: { user: { id: 99, is_bot: false }, bot } }, { updateId: 600011 });
  await f.event("storefront", { managed_bot: { user: { id: 42, is_bot: false }, bot: { ...bot, id: 45106 } } }, { updateId: 600012 });
  await f.event("storefront", { managed_bot: { user: { id: 42, is_bot: false }, bot: { ...bot, username: "different_bot" } } }, { updateId: 600013 });
  const [pending] = await db.select().from(managedBotAttempts).where(eq(managedBotAttempts.id, current.id));
  await f.event("storefront", { managed_bot: { user: { id: 42, is_bot: false }, bot: { id: 45106, is_bot: true, username: pending.suggestedUsername } } }, { updateId: 600014 });
  expect(await managedBotAttempt(db, { ...req, start: false })).toMatchObject({ id: current.id, botUsername: null, recoveryPending: true });
  await f.event("storefront", { managed_bot: { user: { id: 42, is_bot: false }, bot } }, { updateId: 600015 });
  expect(await managedBotAttempt(db, { ...req, start: false })).toMatchObject({ id: original.id, botUsername: username, recoveryPending: false });
  const [superseded] = await db.select().from(managedBotAttempts).where(eq(managedBotAttempts.id, current.id));
  expect(superseded.revokedAt).not.toBeNull();
  expect(superseded.childBotId).toBeNull();
  const [restored] = await db.select().from(managedBotAttempts).where(eq(managedBotAttempts.id, original.id));
  expect(restored.childBotId).toBe(String(bot.id));
  expect(restored.revokedAt).toBeNull();
  expect(f.managerProvider.replaceManagedBotToken).toHaveBeenCalledTimes(1);
  expect(f.provider.setWebhook).not.toHaveBeenCalled();
});

test.each(["storefront", "merchant"] as const)("Discovery Stage %s known recovery handles uncertain refresh without replay", async purpose => {
  discoveryManagerEnv();
  const f = await fixture();
  const req = f.request(purpose);
  const original = (await managedBotAttempt(db, { ...req, start: true }))!;
  await f.event(purpose, { message: message(42, { text: `/start ${challenge(original.managerLink)}` }) }, { updateId: 700000 });
  const username = f.managerProvider.requestManagedBot.mock.calls[0][0].suggestedUsername;
  const botId = purpose === "storefront" ? 45201 : 45202;
  const bot = { id: botId, is_bot: true, username };
  f.botNames.set(String(botId), username);
  await f.event(purpose, { managed_bot: { user: { id: 42, is_bot: false }, bot } }, { updateId: 700001 });
  expect((await managedBotAttempt(db, { ...req, start: false }))?.botUsername).toBe(username);

  // The bot was created but installation never started: no target row exists.
  await db.update(managedBotAttempts).set({ revokedAt: new Date(), expiresAt: new Date(Date.now() - 1000) })
    .where(eq(managedBotAttempts.id, original.id));

  const current = (await managedBotAttempt(db, { ...req, start: true }))!;
  await f.event(purpose, { message: message(42, { text: `/start ${challenge(current.managerLink)}` }) }, { updateId: 700010 });
  expect(await managedBotAttempt(db, { ...req, start: false })).toMatchObject({ knownRecoveryUsername: username });
  f.managerProvider.replaceManagedBotToken.mockRejectedValueOnce(new TelegramProviderError("ambiguous"));
  const action = { ...req, attemptId: current.id, managerProvider: f.managerProvider, provider: f.provider };
  expect(await recoverKnownManagedBot(db, action)).toMatchObject({ knownRecoveryRequested: true, botUsername: null });
  expect(await recoverKnownManagedBot(db, action)).toMatchObject({ knownRecoveryRequested: true, botUsername: null });
  expect(f.managerProvider.replaceManagedBotToken).toHaveBeenCalledTimes(1);
  expect(f.provider.setWebhook).not.toHaveBeenCalled();
  await f.event(purpose, { managed_bot: { user: { id: 99, is_bot: false }, bot } }, { updateId: 700011 });
  expect(await managedBotAttempt(db, { ...req, start: false })).toMatchObject({ botUsername: null, knownRecoveryRequested: true });
  await f.event(purpose, { managed_bot: { user: { id: 42, is_bot: false }, bot } }, { updateId: 700012 });
  expect(await managedBotAttempt(db, { ...req, start: false })).toMatchObject({ id: original.id, botUsername: username });
  expect(f.provider.setWebhook).not.toHaveBeenCalled();
  // The normal restricted Stage provisioning path must work after recovery;
  // no grants or bypass of the child confirmation.
  await provisionManagedBot(db, { ...req, attemptId: original.id, managerProvider: f.managerProvider, provider: f.provider });
  expect(f.provider.setWebhook).toHaveBeenCalledOnce();
  const table = purpose === "storefront" ? channelConnections : notificationBots;
  const [installed] = await db.select().from(table).where(eq(table.storeId, f.store.id));
  expect(installed).toMatchObject({ status: "linking", providerBotId: String(botId) });
});



test.each(["storefront", "merchant"] as const)("cancel %s manager attempt is scoped, idempotent and allows a fresh start", async purpose => {
  const f = await fixture();
  const req = f.request(purpose);
  const otherPurpose = purpose === "storefront" ? "merchant" : "storefront";
  const other = (await managedBotAttempt(db, { ...f.request(otherPurpose), start: true }))!;
  const first = (await managedBotAttempt(db, { ...req, start: true }))!;
  await expect(cancelManagedBotAttempt(db, { ...req, owner: f.member, attemptId: first.id })).rejects.toMatchObject({ status: 403 });
  await expect(cancelManagedBotAttempt(db, { ...req, attemptId: other.id })).rejects.toMatchObject({ status: 404 });
  await db.update(managedBotAttempts).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(managedBotAttempts.id, first.id));
  expect(await cancelManagedBotAttempt(db, { ...req, attemptId: first.id })).toBeNull();
  const next = (await managedBotAttempt(db, { ...req, start: true }))!;
  expect(next.id).not.toBe(first.id);
  expect(await cancelManagedBotAttempt(db, { ...req, attemptId: first.id })).toMatchObject({ id: next.id });
  await f.event(purpose, { message: message(42, { text: `/start ${challenge(first.managerLink)}` }) });
  const [cancelled] = await db.select().from(managedBotAttempts).where(eq(managedBotAttempts.id, first.id));
  expect(cancelled.revokedAt).not.toBeNull();
  expect(cancelled.challengeCiphertext).toBeNull();
  expect(await managedBotAttempt(db, { ...f.request(otherPurpose), start: false })).toMatchObject({ id: other.id });
  expect(f.managerProvider.replaceManagedBotToken).not.toHaveBeenCalled();
  expect(f.provider.setWebhook).not.toHaveBeenCalled();
});

test.each(["storefront", "merchant"] as const)("cancelling %s known recovery preserves the old identity and prevents a delayed update from restoring it", async purpose => {
  discoveryManagerEnv();
  const f = await fixture();
  const req = f.request(purpose);
  const original = (await managedBotAttempt(db, { ...req, start: true }))!;
  await f.event(purpose, { message: message(42, { text: `/start ${challenge(original.managerLink)}` }) }, { updateId: 810000 });
  const username = f.managerProvider.requestManagedBot.mock.calls[0][0].suggestedUsername;
  const bot = { id: purpose === "storefront" ? 48101 : 48102, is_bot: true, username };
  f.botNames.set(String(bot.id), username);
  await f.event(purpose, { managed_bot: { user: { id: 42, is_bot: false }, bot } }, { updateId: 810001 });
  await db.update(managedBotAttempts).set({ revokedAt: new Date(), expiresAt: new Date(Date.now() - 1000) })
    .where(eq(managedBotAttempts.id, original.id));
  const current = (await managedBotAttempt(db, { ...req, start: true }))!;
  await f.event(purpose, { message: message(42, { text: `/start ${challenge(current.managerLink)}` }) }, { updateId: 810010 });
  const action = { ...req, attemptId: current.id, managerProvider: f.managerProvider, provider: f.provider };
  f.managerProvider.replaceManagedBotToken.mockRejectedValueOnce(new TelegramProviderError("ambiguous"));
  expect(await recoverKnownManagedBot(db, action)).toMatchObject({ knownRecoveryRequested: true });
  expect(await cancelManagedBotAttempt(db, action)).toBeNull();
  const next = (await managedBotAttempt(db, { ...req, start: true }))!;
  await f.event(purpose, { message: message(42, { text: `/start ${challenge(next.managerLink)}` }) }, { updateId: 810020 });
  await f.event(purpose, { managed_bot: { user: { id: 42, is_bot: false }, bot } }, { updateId: 810021 });
  expect(await managedBotAttempt(db, { ...req, start: false })).toMatchObject({
    id: next.id, botUsername: null, knownRecoveryUsername: null,
  });
  const [old] = await db.select().from(managedBotAttempts).where(eq(managedBotAttempts.id, original.id));
  expect(old.revokedAt).not.toBeNull();
  expect(old.childBotId).toBe(String(bot.id));
  expect(old.suggestedUsername).toBe(username);
  expect(f.managerProvider.replaceManagedBotToken).toHaveBeenCalledTimes(1);
  expect(f.provider.setWebhook).not.toHaveBeenCalled();
});


test.each(["storefront", "merchant"] as const)("cancel an installed but unconfirmed %s child, then link a new one and fence stale disconnects", async purpose => {
  const f = await fixture();
  const req = f.request(purpose);
  const otherPurpose = purpose === "storefront" ? "merchant" : "storefront";
  const other = (await managedBotAttempt(db, { ...f.request(otherPurpose), start: true }))!;
  const install = async (botId: number) => {
    const attempt = (await managedBotAttempt(db, { ...req, start: true }))!;
    await f.event(purpose, { message: message(42, { text: `/start ${challenge(attempt.managerLink)}` }) });
    const username = f.managerProvider.requestManagedBot.mock.lastCall![0].suggestedUsername;
    f.botNames.set(String(botId), username);
    await f.event(purpose, { message: message(42, { date: Math.floor(Date.now() / 1000), managed_bot_created: { bot: { id: botId, is_bot: true, username } } }) });
    const input = { ...req, attemptId: attempt.id, managerProvider: f.managerProvider, provider: f.provider };
    await provisionManagedBot(db, input);
    return { attempt, input, username, botId };
  };
  const first = await install(purpose === "storefront" ? 49101 : 49102);
  const table = purpose === "storefront" ? channelConnections : notificationBots;
  const [installed] = await db.select().from(table).where(eq(table.storeId, f.store.id));
  expect(installed.status).toBe("linking");
  const oldStatus = purpose === "storefront" ? await getTelegramChannelStatus(db, f.owner, f.store.id)
    : await getNotificationBotStatus(db, f.owner, f.store.id);
  const webhookCount = f.provider.setWebhook.mock.calls.length;
  expect(await cancelManagedBotAttempt(db, first.input)).toBeNull();
  expect(f.provider.setWebhook).toHaveBeenCalledTimes(webhookCount);
  await expect(provisionManagedBot(db, first.input)).rejects.toMatchObject({ status: 404 });
  const [afterCancel] = await db.select().from(table).where(eq(table.storeId, f.store.id));
  expect(afterCancel.providerBotId).toBeNull();
  expect(afterCancel.status).toBe(purpose === "storefront" ? "suspended" : "revoked");

  // Simulate a second available Telegram name in this legacy exact-match fixture.
  await db.update(stores).set({ name: `New${f.store.name}` }).where(eq(stores.id, req.storeId));
  const second = await install(purpose === "storefront" ? 49103 : 49104);
  expect(second.attempt.id).not.toBe(first.attempt.id);
  expect(await cancelManagedBotAttempt(db, first.input)).toMatchObject({ id: second.attempt.id });
  if ("connection" in oldStatus) {
    await expect(disconnectStorefrontBot(db, f.owner, f.store.id, new Date(), {
      connectionId: oldStatus.connection!.id, providerBotId: oldStatus.connection!.providerBotId,
      status: oldStatus.connection!.status, attemptId: oldStatus.attempt!.id,
    })).rejects.toMatchObject({ status: 409 });
  } else {
    await expect(disconnectNotificationBot(db, f.owner, {
      storeId: f.store.id, operationKey: randomUUID(),
      expected: { botId: oldStatus.bot!.id, generation: oldStatus.bot!.generation, status: oldStatus.bot!.status },
    })).rejects.toMatchObject({ status: 409 });
  }
  const [still] = await db.select().from(table).where(eq(table.storeId, f.store.id));
  expect(still.providerBotId).toBe(String(second.botId));
  expect(await managedBotAttempt(db, { ...f.request(otherPurpose), start: false })).toMatchObject({ id: other.id });

  // Once the second bot is confirmed, cancel is inadmissible: only disconnect.
  const status = purpose === "storefront" ? await getTelegramChannelStatus(db, f.owner, f.store.id)
    : await getNotificationBotStatus(db, f.owner, f.store.id);
  const id = ("connection" in status ? status.connection : status.bot)!.id;
  const childProof = { secretHeader: f.provider.setWebhook.mock.lastCall![0].secretToken, rawBody: Buffer.from(JSON.stringify({
    update_id: ++updateId, message: message(42, { text: `/start ${challenge(status.attempt!.deepLink)}` }),
  })) };
  const confirmation = { storeId: f.store.id, attemptId: status.attempt!.id, operationKey: randomUUID() };
  if ("connection" in status) {
    await handleTelegramWebhook(db, { ...childProof, connectionId: id, provider: f.provider, appOrigin: dashboard });
    await confirmTelegramBotLink(db, f.owner, { ...confirmation, connectionId: id });
    await expect(cancelManagedBotAttempt(db, second.input)).rejects.toMatchObject({ status: 409 });
    await disconnectStorefrontBot(db, f.owner, f.store.id, new Date(), {
      connectionId: id, providerBotId: String(second.botId), status: "active", attemptId: status.attempt!.id,
    });
  } else {
    await handleNotificationBotWebhook(db, { ...childProof, botId: id, provider: f.provider });
    await confirmNotificationBotLink(db, f.owner, { ...confirmation, botId: id });
    await expect(cancelManagedBotAttempt(db, second.input)).rejects.toMatchObject({ status: 409 });
    await disconnectNotificationBot(db, f.owner, {
      storeId: f.store.id, operationKey: randomUUID(), expected: { botId: id, generation: status.bot!.generation, status: "active" },
    });
  }
  await expect(provisionManagedBot(db, second.input)).rejects.toMatchObject({ status: 404 });
  expect(await managedBotAttempt(db, { ...req, start: false })).toBeNull();
  expect((await managedBotAttempt(db, { ...req, start: true }))?.id).not.toBe(second.attempt.id);
});

test.each(["storefront", "merchant"] as const)("Discovery %s custom username works after cancellation, regardless of event order, without token rotation", async purpose => {
  discoveryManagerEnv();
  const f = await fixture();
  const req = f.request(purpose);
  const actor = purpose === "storefront" ? 421001 : 421002;
  const first = (await managedBotAttempt(db, { ...req, start: true }))!;
  await f.event(purpose, { message: message(actor, { text: `/start ${challenge(first.managerLink)}` }) }, { updateId: 910000 });
  const old = { id: purpose === "storefront" ? 49111 : 49112, is_bot: true, username: f.managerProvider.requestManagedBot.mock.lastCall![0].suggestedUsername };
  const managerUpdate = (bot: typeof old, userId = actor) => ({ managed_bot: { user: { id: userId, is_bot: false }, bot } });
  await f.event(purpose, managerUpdate(old), { updateId: 910001 });
  await cancelManagedBotAttempt(db, { ...req, attemptId: first.id });
  const next = (await managedBotAttempt(db, { ...req, start: true }))!;
  await f.event(purpose, { message: message(actor, { text: `/start ${challenge(next.managerLink)}` }) }, { updateId: 910010 });
  expect(f.managerProvider.requestManagedBot.mock.lastCall![0].suggestedUsername).toBe(old.username);
  expect(next).not.toHaveProperty("creationUsername");
  expect(await managedBotAttempt(db, { ...req, start: false })).toMatchObject({
    creationUsername: f.managerProvider.requestManagedBot.mock.lastCall![0].suggestedUsername,
  });
  const bot = { id: purpose === "storefront" ? 49113 : 49114, is_bot: true, username: `custom_${purpose}_bot` };
  f.botNames.set(String(bot.id), bot.username);
  const state = () => managedBotAttempt(db, { ...req, start: false });
  await f.event(purpose, managerUpdate(old), { updateId: 910011 }); // cancelled child stays reserved
  await f.event(purpose, managerUpdate(bot), { updateId: 910009 }); // pre-start replay
  await f.event(purpose, managerUpdate(bot, actor + 11), { updateId: 910012 });
  expect(await state()).toMatchObject({ id: next.id, botUsername: null, candidateUsername: null });
  const created = { message: message(actor, { date: Math.floor(Date.now() / 1000), managed_bot_created: { bot } }) };
  if (purpose === "storefront") {
    await f.event(purpose, managerUpdate(bot), { updateId: 910013 });
    expect(await state()).toMatchObject({ botUsername: null, candidateUsername: bot.username });
    expect(f.managerProvider.getManagedBotToken).not.toHaveBeenCalled();
    await f.event(purpose, created, { updateId: 910014 });
  } else {
    await f.event(purpose, created, { updateId: 910013 });
    await f.event(purpose, managerUpdate(bot), { updateId: 910014 });
  }
  expect(await state()).toMatchObject({ id: next.id, botUsername: bot.username, candidateUsername: null });
  expect(f.provider.setWebhook).not.toHaveBeenCalled();
  await provisionManagedBot(db, { ...req, attemptId: next.id, managerProvider: f.managerProvider, provider: f.provider });
  expect(f.managerProvider.getManagedBotToken).toHaveBeenCalledOnce();
  expect(f.managerProvider.replaceManagedBotToken).not.toHaveBeenCalled();
  expect(f.provider.setWebhook).toHaveBeenCalledOnce();
  const [cancelled] = await db.select().from(managedBotAttempts).where(eq(managedBotAttempts.id, first.id));
  expect(cancelled.revokedAt).not.toBeNull();
  expect(cancelled.childBotId).toBe(String(old.id));
});

test.each(["storefront", "merchant"] as const)("Discovery %s can explicitly select an undated custom candidate without revoking a token", async purpose => {
  discoveryManagerEnv();
  const f = await fixture();
  const req = f.request(purpose);
  const actor = purpose === "storefront" ? 421003 : 421004;
  const attempt = (await managedBotAttempt(db, { ...req, start: true }))!;
  await f.event(purpose, { message: message(actor, { text: `/start ${challenge(attempt.managerLink)}` }) }, { updateId: 920000 });
  const bot = { id: purpose === "storefront" ? 49115 : 49116, is_bot: true, username: `chosen_${purpose}_bot` };
  f.botNames.set(String(bot.id), bot.username);
  await f.event(purpose, { managed_bot: { user: { id: actor, is_bot: false }, bot } }, { updateId: 920001 });
  expect(await managedBotAttempt(db, { ...req, start: false })).toMatchObject({ botUsername: null, candidateUsername: bot.username });
  const input = { ...req, attemptId: attempt.id, provider: f.provider, managerProvider: f.managerProvider };
  await expect(provisionManagedBot(db, input)).rejects.toMatchObject({ status: 409 });
  await expect(provisionManagedBot(db, { ...input, candidateUsername: "other_bot" })).rejects.toMatchObject({ status: 409 });
  await expect(provisionManagedBot(db, { ...input, owner: f.member, candidateUsername: bot.username })).rejects.toMatchObject({ status: 403 });
  expect(f.managerProvider.getManagedBotToken).not.toHaveBeenCalled();
  await provisionManagedBot(db, { ...input, candidateUsername: bot.username });
  expect(f.managerProvider.getManagedBotToken).toHaveBeenCalledOnce();
  expect(f.managerProvider.replaceManagedBotToken).not.toHaveBeenCalled();
  expect(f.provider.setWebhook).toHaveBeenCalledOnce();
  const [selected] = await db.select().from(managedBotAttempts).where(eq(managedBotAttempts.id, attempt.id));
  expect(selected.childBotId).toBe(String(bot.id));
  expect(selected.suggestedUsername).toBe(bot.username);
});

test("Distinct undated updates do not silently select either bot; dated creation breaks the ambiguity", async () => {
  discoveryManagerEnv();
  const f = await fixture();
  const req = f.request("storefront");
  const actor = 421005;
  const attempt = (await managedBotAttempt(db, { ...req, start: true }))!;
  await f.event("storefront", { message: message(actor, { text: `/start ${challenge(attempt.managerLink)}` }) }, { updateId: 930000 });
  for (const [id, username] of [[49117, "first_custom_bot"], [49118, "second_custom_bot"]] as const) {
    await f.event("storefront", { managed_bot: { user: { id: actor, is_bot: false }, bot: { id, is_bot: true, username } } }, { updateId: 930001 + id - 49117 });
  }
  expect(await managedBotAttempt(db, { ...req, start: false })).toMatchObject({ botUsername: null, candidateUsername: null });
  await expect(provisionManagedBot(db, { ...req, attemptId: attempt.id, candidateUsername: "first_custom_bot", provider: f.provider, managerProvider: f.managerProvider })).rejects.toMatchObject({ status: 409 });
  await f.event("storefront", { message: message(actor, { date: Math.floor(Date.now() / 1000), managed_bot_created: { bot: { id: 49118, is_bot: true, username: "second_custom_bot" } } }) }, { updateId: 930003 });
  expect(await managedBotAttempt(db, { ...req, start: false })).toMatchObject({ botUsername: "second_custom_bot", candidateUsername: null });
  expect(f.managerProvider.getManagedBotToken).not.toHaveBeenCalled();
  expect(f.managerProvider.replaceManagedBotToken).not.toHaveBeenCalled();
});

test.each(["storefront", "merchant"] as const)("plain Start resumes only the current verified %s attempt after cancellation", async purpose => {
  const f = await fixture();
  const actor = purpose === "storefront" ? 8391001 : 8391002;
  const otherActor = actor + 100;
  const req = f.request(purpose);
  const t0 = new Date(Math.floor(Date.now() / 1000) * 1000);
  const first = (await managedBotAttempt(db, { ...req, start: true, now: t0 }))!;
  const start = (id: number, text: string, date: Date, updateId: number, now = date) => {
    const msg = message(id, { text, date: date.getTime() / 1000 });
    return f.event(purpose, { message: { ...msg, from: { ...msg.from, language_code: "ar" } } }, { updateId, now });
  };
  // Before the challenge is proved, a bare Start cannot bind an enrollment.
  await start(actor, "/start", t0, 810000);
  expect(f.managerProvider.requestManagedBot).not.toHaveBeenCalled();
  expect(f.provider.sendMessage).toHaveBeenLastCalledWith(expect.objectContaining({
    chatId: String(actor), token: managers[purpose],
    keyboard: [[{ text: "العودة إلى نكمل", url: dashboard }]],
  }));
  await start(actor, `/start ${challenge(first.managerLink)}`, t0, 810001);
  expect(f.managerProvider.requestManagedBot).toHaveBeenCalledOnce();
  await cancelManagedBotAttempt(db, { ...req, attemptId: first.id, now: new Date(t0.getTime() + 1000) });
  const t1 = new Date(t0.getTime() + 2000);
  const second = (await managedBotAttempt(db, { ...req, start: true, now: t1 }))!;
  const t2 = new Date(t1.getTime() + 1000);
  expect(second.id).not.toBe(first.id);
  await start(otherActor, "/start", t2, 810002);
  await start(actor, `/start ${challenge(first.managerLink)}`, t2, 810003);
  await start(actor, "/start malformed", t2, 810004);
  await start(actor, "/start", t0, 810005, t2); // delayed from before the new attempt
  await f.event(purpose, { message: message(actor, { text: "/start" }) }, { now: t2, updateId: 810006 });
  expect(f.managerProvider.requestManagedBot).toHaveBeenCalledOnce();
  expect((await managedBotAttempt(db, { ...req, start: false, now: t2 }))?.telegramUserId).toBeNull();

  const wrongPurpose = purpose === "storefront" ? "merchant" : "storefront";
  await f.event(wrongPurpose, { message: message(actor, { text: "/start", date: t2.getTime() / 1000 }) }, { now: t2, updateId: 810007 });
  expect(f.managerProvider.requestManagedBot).toHaveBeenCalledOnce();
  await start(actor, "/start", t2, 810008);
  await start(actor, "/start", t2, 810008); // same delivery is idempotent
  expect(f.managerProvider.requestManagedBot).toHaveBeenCalledTimes(2);
  expect(f.managerProvider.requestManagedBot).toHaveBeenLastCalledWith(expect.objectContaining({
    requestId: Buffer.from(second.id.slice(0, 8), "hex").readInt32BE(),
    token: managers[purpose], chatId: String(actor),
  }));
  expect((await managedBotAttempt(db, { ...req, start: false, now: t2 }))?.telegramUserId).toBe(String(actor));
  expect(f.managerProvider.getManagedBotToken).not.toHaveBeenCalled();
  expect(f.managerProvider.replaceManagedBotToken).not.toHaveBeenCalled();
});

test("plain Start never guesses across two active enrollments or revives an expired attempt", async () => {
  const a = await fixture();
  const b = await fixture();
  const actor = 8391003;
  const t0 = new Date(Math.floor(Date.now() / 1000) * 1000);
  for (const f of [a, b]) await db.update(managedBotEnrollments).set({ telegramUserId: String(actor) })
    .where(eq(managedBotEnrollments.storeId, f.store.id));
  const req = a.request("storefront");
  const attempt = (await managedBotAttempt(db, { ...req, start: true, now: t0 }))!;
  const t1 = new Date(t0.getTime() + 1000);
  const bare = (date: Date) => ({ message: message(actor, { text: "/start", date: date.getTime() / 1000 }) });
  await a.event("storefront", bare(t1), { now: t1 });
  expect(a.managerProvider.requestManagedBot).not.toHaveBeenCalled();
  expect(a.provider.sendMessage).toHaveBeenCalledOnce();
  await db.update(managedBotEnrollments).set({ status: "revoked", revokedAt: t1 }).where(eq(managedBotEnrollments.storeId, b.store.id));
  await a.event("storefront", bare(attempt.expiresAt), { now: attempt.expiresAt });
  expect(a.managerProvider.requestManagedBot).not.toHaveBeenCalled();
  expect(a.provider.sendMessage).toHaveBeenCalledTimes(2);
  await db.update(managedBotEnrollments).set({ status: "revoked", revokedAt: t1 }).where(eq(managedBotEnrollments.storeId, a.store.id));
  await a.event("storefront", bare(t1), { now: t1 });
  expect(a.managerProvider.requestManagedBot).not.toHaveBeenCalled();
  expect(a.provider.sendMessage).toHaveBeenCalledTimes(3);
});

test.each(["storefront", "merchant"] as const)("explicit /resume recovers %s after stale links without rebinding", async purpose => {
  const f = await fixture();
  const req = f.request(purpose);
  const actor = purpose === "storefront" ? 8800101 : 8800102;
  const t = Math.floor(Date.now() / 1000);
  const at = (ms: number) => new Date(t * 1000 + ms);
  const send = (id: number, text: string, second: number, updateId: number) =>
    f.event(purpose, { message: message(id, { text, date: t + second }) }, { now: at(second * 1000 + 900), updateId });
  const first = (await managedBotAttempt(db, { ...req, start: true, now: at(350) }))!;
  await send(actor, "/resume", 0, 950001);
  expect(f.managerProvider.requestManagedBot).not.toHaveBeenCalled();
  const stale = "/start " + challenge(first.managerLink);
  await send(actor, stale, 0, 950002);
  expect(f.managerProvider.requestManagedBot).toHaveBeenCalledOnce();
  await cancelManagedBotAttempt(db, { ...req, attemptId: first.id, now: at(1100) });
  const next = (await managedBotAttempt(db, { ...req, start: true, now: at(1350) }))!;
  await send(actor, stale, 2, 950003);
  await send(actor + 100, "/resume", 2, 950004);
  await send(actor, "/resume ignored", 2, 950005);
  await send(actor + 100, "/start " + challenge(next.managerLink), 2, 950006);
  expect(f.managerProvider.requestManagedBot).toHaveBeenCalledOnce();
  await send(actor, "/resume", 3, 950007);
  await send(actor, "/resume", 3, 950007);
  expect(f.managerProvider.requestManagedBot).toHaveBeenCalledTimes(2);
  expect(f.managerProvider.requestManagedBot).toHaveBeenLastCalledWith(expect.objectContaining({
    chatId: String(actor), requestId: Buffer.from(next.id.slice(0, 8), "hex").readInt32BE(),
  }));
  expect(f.managerProvider.replaceManagedBotToken).not.toHaveBeenCalled();
});

test.each(["storefront", "merchant"] as const)("Discovery %s switches only with owner consent and a fresh challenge", async purpose => {
  discoveryManagerEnv();
  const f = await fixture();
  const req = f.request(purpose);
  await db.update(managedBotEnrollments).set({ telegramUserId: "42" }).where(eq(managedBotEnrollments.storeId, f.store.id));
  const current = (await managedBotAttempt(db, { ...req, start: true }))!;
  const send = (id: number, text: string) => f.event(purpose, { message: message(id, { text }) });
  const old = `/start ${challenge(current.managerLink)}`;
  await send(99, old);
  const change = { ...req, start: false, switchAttemptId: current.id };
  await expect(managedBotAttempt(db, { ...change, owner: f.member })).rejects.toMatchObject({ status: 403 });
  const fresh = (await managedBotAttempt(db, change))!;
  expect(fresh.managerLink).not.toEqual(current.managerLink);
  expect(await managedBotAttempt(db, change)).toMatchObject({ managerLink: fresh.managerLink, switching: true });
  const command = `/start ${challenge(fresh.managerLink)}`;
  await send(99, old);
  await send(42, "/resume");
  await send(99, "/start");
  await send(42, command);
  expect(f.managerProvider.requestManagedBot).not.toHaveBeenCalled();
  const bound = async () => (await db.select().from(managedBotEnrollments).where(eq(managedBotEnrollments.storeId, f.store.id)))[0].telegramUserId;
  expect(await bound()).toBe("42");
  await send(99, command);
  await send(42, command);
  expect(await bound()).toBe("99");
  expect(f.managerProvider.requestManagedBot).toHaveBeenCalledOnce();
  await expect(managedBotAttempt(db, change)).rejects.toMatchObject({ status: 409 });
  expect(f.managerProvider.replaceManagedBotToken).not.toHaveBeenCalled();
});

test("Switch blocks a concurrent purpose and cancellation invalidates the replacement challenge", async () => {
  discoveryManagerEnv();
  const f = await fixture();
  await db.update(managedBotEnrollments).set({ telegramUserId: "42" }).where(eq(managedBotEnrollments.storeId, f.store.id));
  const req = f.request("storefront");
  const a = (await managedBotAttempt(db, { ...req, start: true }))!;
  const change = { ...req, start: false, switchAttemptId: a.id };
  const b = (await managedBotAttempt(db, { ...f.request("merchant"), start: true }))!;
  await expect(managedBotAttempt(db, change)).rejects.toMatchObject({ status: 409 });
  await cancelManagedBotAttempt(db, { ...f.request("merchant"), attemptId: b.id });
  const fresh = (await managedBotAttempt(db, change))!;
  await cancelManagedBotAttempt(db, { ...req, attemptId: a.id });
  await f.event("storefront", { message: message(99, { text: `/start ${challenge(fresh.managerLink)}` }) });
  expect(f.managerProvider.requestManagedBot).not.toHaveBeenCalled();
  expect((await db.select().from(managedBotEnrollments).where(eq(managedBotEnrollments.storeId, f.store.id)))[0].telegramUserId).toBe("42");
});

test.each(["new", "expired", "uninvited"] as const)("Discovery storefront start for %s owner proof", async mode => {
  discoveryManagerEnv();
  const f = await fixture();
  const req = f.request("storefront");
  const offset = mode === "new" ? 0 : mode === "expired" ? 10 : 20;
  const actor = 521001 + offset;
  const attempt = (await managedBotAttempt(db, { ...req, start: true }))!;
  await f.event("storefront", { message: message(actor, { text: `/start ${challenge(attempt.managerLink)}` }) });
  const bot = { id: 59101 + offset, is_bot: true, username: f.managerProvider.requestManagedBot.mock.lastCall![0].suggestedUsername };
  f.botNames.set(String(bot.id), bot.username);
  await f.event("storefront", { managed_bot: { user: { id: actor, is_bot: false }, bot } });
  await provisionManagedBot(db, { ...req, attemptId: attempt.id, managerProvider: f.managerProvider, provider: f.provider });
  const status = await getTelegramChannelStatus(db, f.owner, req.storeId);
  const link = status.attempt!;
  const connectionId = status.connection!.id;
  const secretHeader = f.provider.setWebhook.mock.lastCall![0].secretToken;
  const now = new Date();
  const provider = { ...f.provider, sendRichMessage: vi.fn(async () => ({ messageId: 102 })),
    deleteMessage: vi.fn(async () => undefined) };
  const send = (id: number, text: string, at = now, date = at, update = ++updateId) =>
    handleTelegramWebhook(db, { connectionId, secretHeader, provider, now: at, appOrigin: dashboard,
      rawBody: Buffer.from(JSON.stringify({ update_id: update, message: message(id, { text, date: Math.floor(date.getTime() / 1000) }) })) });
  const state = async () => (await db.select().from(channelConnections).where(eq(channelConnections.id, connectionId)))[0].status;
  const command = `/start ${challenge(link.deepLink)}`;
  if (mode !== "uninvited") await db.insert(invitations).values({
    storeId: req.storeId, createdBy: f.owner.userId, acceptedBy: f.owner.userId, acceptedAt: now,
    tokenHash: randomUUID(), role: "owner", email: f.owner.email, expiresAt: new Date(+now + 60_000),
  });
  await send(actor + 1, command);
  await send(actor, "/start");
  expect(await state()).toBe("linking");
  if (mode === "uninvited") {
    await send(actor, command);
    expect(await state()).toBe("linking");
    return;
  }
  const when = mode === "expired" ? new Date(+now + 900_000) : now;
  if (mode === "expired") {
    await db.update(channelLinkAttempts).set({ state: "candidate_recorded", candidateTelegramUserId: String(actor),
      candidateChatId: String(actor), candidateRecordedAt: now }).where(eq(channelLinkAttempts.id, link.id));
    await send(actor, "/start", when, now);
    await send(actor + 1, "/start", when);
    await send(actor, command, when);
    expect(await state()).toBe("linking");
  }
  const id = ++updateId;
  const text = mode === "expired" ? "/start" : command;
  await send(actor, text, when, when, id);
  expect(await state()).toBe("active");
  expect(await send(actor, text, when, when, id)).toBe("duplicate");
  expect((await db.select().from(stores).where(eq(stores.id, req.storeId)))[0]).toMatchObject({
    status: "active", orderIntakeEnabled: true, orderIntakeRevision: 1,
  });
  await send(actor + 1, "/start", when);
  const rows = await db.select().from(channelUpdates).where(eq(channelUpdates.connectionId, connectionId));
  expect(rows.filter(row => row.kind === "browse" && row.buyerId && row.status === "processed")).toHaveLength(2);
  if (mode === "expired") expect((await db.select().from(channelLinkAttempts).where(eq(channelLinkAttempts.id, link.id)))[0].state).toBe("expired");
});

test.each(["storefront", "merchant"] as const)("Discovery %s keeps a short suggestion after cancellation without trusting a late update", async purpose => {
  discoveryManagerEnv();
  const f = await fixture();
  const req = f.request(purpose);
  const actor = purpose === "storefront" ? 611001 : 611002;
  async function start(id: number) {
    const attempt = (await managedBotAttempt(db, { ...req, start: true }))!;
    await f.event(purpose, { message: message(actor, { text: `/start ${challenge(attempt.managerLink)}` }) }, { updateId: id });
    return { attempt, username: f.managerProvider.requestManagedBot.mock.lastCall![0].suggestedUsername };
  }
  const first = await start(990001);
  await cancelManagedBotAttempt(db, { ...req, attemptId: first.attempt.id });
  const next = await start(990010);
  expect(next.username).toBe(first.username);
  const bot = { id: actor + 100, is_bot: true, username: first.username };
  await f.event(purpose, { managed_bot: { user: { id: actor, is_bot: false }, bot } }, { updateId: 990011 });
  expect(await managedBotAttempt(db, { ...req, start: false })).toMatchObject({
    id: next.attempt.id, botUsername: null, candidateUsername: first.username,
  });
  expect(f.managerProvider.getManagedBotToken).not.toHaveBeenCalled();
});
