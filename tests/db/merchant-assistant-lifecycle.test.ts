import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import {
  channelConnections, managedBotAttempts, managedBotEnrollments, memberships, notificationBotAttempts,
  notificationBots, notificationTargets, operationKeys, providerBotClaims, stores, users,
} from "@/db/schema";
import type { Database } from "@/db/types";
import {
  confirmNotificationBotLink, createTelegramProvider, disconnectNotificationBot,
  disconnectStorefrontBot, getNotificationBotStatus, handleManagedBotWebhook,
  handleNotificationBotWebhook, loadNotificationBot, managedBotAttempt,
  notificationBotWebhookSecret, provisionManagedBot, rotateNotificationBot,
  startNotificationBotLink, startTelegramBotLink, testNotificationBot,
  TelegramProviderError, type TelegramProvider,
} from "@/modules/channels";
import { CLAIM_IN_FLIGHT_LEASE_MS } from "@/modules/channels/provider-bot-claim";
import { loadMerchantNotificationRecipient } from "@/modules/channels/merchant-notification-recipient";
import { webhookSecretFor } from "@/modules/channels/connections";
import type { Principal } from "@/modules/identity";
import type { ManagedBotPurpose } from "@/modules/channels/managed-bot-config";
import type { TelegramManagerProvider } from "@/modules/channels/telegram-provider";
import { createDisposableDatabase, openDatabase, truncateIdentityTables, type DisposableDatabase } from "./support";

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
  disposable = await createDisposableDatabase("merchant_assistant_lifecycle");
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
beforeEach(async () => {
  await truncateIdentityTables(db);
});
afterEach(() => vi.unstubAllEnvs());

type Fixture = Awaited<ReturnType<typeof fixture>>;

function deferred() {
  let release!: () => void;
  const promise = new Promise<void>((res) => { release = res; });
  return { promise, release };
}

type Gate = { promise: Promise<void>; release: () => void };

function provider() {
  const botNames = new Map<string, string>();
  const webhooksByBotId = new Map<string, { url: string; secretToken: string }>();
  const webhookConfigsByBotId = new Map<
    string,
    { url: string; secretToken: string; allowWidgetQueries: boolean; dropPendingUpdates: boolean }
  >();
  const externalWebhooks = new Map<string, string>();
  const setWebhookCalls: {
    token: string;
    url: string;
    secretToken: string;
    allowWidgetQueries?: boolean;
  }[] = [];
  const sendCalls: { token: string; chatId: string; text: string }[] = [];
  const gates: { kind: "setWebhook" | "send"; gate: Gate }[] = [];
  const hangNext: { setWebhook?: Gate; send?: Gate } = {};
  const nextErrors: { setWebhook?: Error; send?: Error } = {};

  const hold = (kind: "setWebhook" | "send"): Promise<void> | null => {
    const gate = hangNext[kind];
    if (!gate) return null;
    delete hangNext[kind];
    gates.push({ kind, gate });
    return gate.promise;
  };

  const botIdOf = (token: string) => token.split(":")[0] ?? "";
  const base = createTelegramProvider();
  return {
    botNames,
    webhooksByBotId,
    webhookConfigsByBotId,
    externalWebhooks,
    setWebhookCalls,
    sendCalls,
    hangNextSetWebhook: (gate: Gate) => { hangNext.setWebhook = gate; },
    hangNextSend: (gate: Gate) => { hangNext.send = gate; },
    failNextSetWebhook: (error: Error) => { nextErrors.setWebhook = error; },
    failNextSend: (error: Error) => { nextErrors.send = error; },
    releaseAll: () => { for (const { gate } of gates.splice(0)) gate.release(); },
    impl: {
      ...base,
      getMe: vi.fn<TelegramProvider["getMe"]>(async ({ token }) => ({
        id: botIdOf(token), username: botNames.get(botIdOf(token)) ?? "fixture_bot",
      })),
      getWebhookUrl: vi.fn<TelegramProvider["getWebhookUrl"]>(async ({ token }) =>
        externalWebhooks.get(token) ??
        externalWebhooks.get(botIdOf(token)) ??
        webhooksByBotId.get(botIdOf(token))?.url ??
        ""),
      setWebhook: vi.fn<TelegramProvider["setWebhook"]>(async (input) => {
        setWebhookCalls.push(input);
        const failErr = nextErrors.setWebhook;
        if (failErr) delete nextErrors.setWebhook;
        const wait = hold("setWebhook");
        if (wait) await wait;
        if (failErr) throw failErr;
        const id = botIdOf(input.token);
        webhooksByBotId.set(id, { url: input.url, secretToken: input.secretToken });
        webhookConfigsByBotId.set(id, {
          url: input.url,
          secretToken: input.secretToken,
          allowWidgetQueries: Boolean(input.allowWidgetQueries),
          dropPendingUpdates: false,
        });
      }),
      sendMessage: vi.fn<TelegramProvider["sendMessage"]>(async (input) => {
        sendCalls.push({ token: input.token, chatId: input.chatId, text: input.text });
        const failErr = nextErrors.send;
        if (failErr) delete nextErrors.send;
        const wait = hold("send");
        if (wait) await wait;
        if (failErr) throw failErr;
        return { messageId: 101 };
      }),
    } satisfies TelegramProvider,
  };
}

async function user(): Promise<Principal> {
  const email = `${randomUUID()}@example.test`;
  const [row] = await db.insert(users).values({ email, passwordHash: "fixture" }).returning();
  return { userId: row.id, email, isPlatformAdmin: false, sessionId: randomUUID(),
    csrfTokenHash: "fixture", sessionExpiresAt: new Date(Date.now() + 3_600_000) };
}

async function fixture(sharedProvider?: ReturnType<typeof provider>) {
  const owner = await user();
  const member = await user();
  const [store] = await db.insert(stores).values({ name: "Lifecycle QA", createdBy: owner.userId }).returning();
  await db.insert(managedBotEnrollments).values({ storeId: store.id, ownerId: owner.userId, status: "active", approvedBy: owner.userId, approvedAt: new Date(), reviewedAt: new Date() });
  await db.insert(memberships).values([
    { storeId: store.id, userId: owner.userId, role: "owner" },
    { storeId: store.id, userId: member.userId, role: "member" },
  ]);

  const p = sharedProvider ?? provider();
  const managerProvider = {
    setManagerWebhook: vi.fn(async () => undefined),
    requestManagedBot: vi.fn<TelegramManagerProvider["requestManagedBot"]>(async () => ({ messageId: 1 })),
    restrictManagedBotToOwner: vi.fn(async () => undefined),
    getManagedBotToken: vi.fn(async ({ botId }: { token: string; botId: string }) => tokenFor(Number(botId))),
  };
  const event = (purpose: ManagedBotPurpose, payload: object, options?: { secret?: string; now?: Date }) =>
    handleManagedBotWebhook(db, {
      purpose, managerProvider, provider: p.impl, secretHeader: options?.secret ?? secrets[purpose],
      rawBody: Buffer.from(JSON.stringify({ update_id: ++updateId, ...payload })), now: options?.now,
    });
  const request = (purpose: ManagedBotPurpose) => ({ storeId: store.id, owner, purpose });
  return { owner, member, store, p, managerProvider, event, request };
}

function message<Fields extends object>(userId: number, fields: Fields, type = "private") {
  return { message_id: ++updateId, chat: { type, id: userId },
    from: { id: userId, is_bot: false, first_name: "Owner", username: "owner_tg" }, ...fields };
}

function challenge(link: string | null) {
  return new URL(link!).searchParams.get("start")!;
}

function childStartUpdate(userId: number, token: string) {
  return JSON.stringify({
    update_id: ++updateId,
    message: {
      message_id: ++updateId,
      date: 1_700_000_000,
      chat: { id: Number(userId), type: "private" },
      from: { id: Number(userId), is_bot: false, username: "owner_tg", first_name: "Owner" },
      text: `/start ${token}`,
    },
  });
}

async function linkManualMerchantBot(f: Fixture, token = tokenFor(61001), userId = "42") {
  const started = await startNotificationBotLink(db, f.owner, {
    storeId: f.store.id, botToken: token, operationKey: randomUUID(),
    appOrigin: ingress, provider: f.p.impl,
  });
  const bot = (await loadNotificationBot(db, f.store.id))!;
  await handleNotificationBotWebhook(db, {
    provider: f.p.impl,
    botId: bot.id, secretHeader: notificationBotWebhookSecret(bot),
    rawBody: childStartUpdate(Number(userId), challenge(started.deepLink)),
  });
  await confirmNotificationBotLink(db, f.owner, {
    storeId: f.store.id, botId: bot.id, attemptId: started.attemptId, operationKey: randomUUID(),
  });
  return { started, bot: (await loadNotificationBot(db, f.store.id))! };
}

async function provisionMerchantChild(
  f: Fixture,
  botId: number,
  now?: Date,
): Promise<{ attemptId: string; username: string }> {
  const req = f.request("merchant");
  const attempt = (await managedBotAttempt(db, { ...req, start: true, now }))!;
  await f.event("merchant", { message: message(42, { text: `/start ${challenge(attempt.managerLink)}` }) });
  const username = f.managerProvider.requestManagedBot.mock.lastCall![0].suggestedUsername;
  f.p.botNames.set(String(botId), username);
  await f.event("merchant", { message: message(42, { managed_bot_created: { bot: { id: botId, is_bot: true, username } } }) });
  return { attemptId: attempt.id, username };
}

test("concurrent cross-role claims cannot reserve the same provider bot", async () => {
  const storefrontStore = await fixture();
  const merchantStore = await fixture();
  const sharedProvider = provider();
  const shared = tokenFor(62001);

  const [storefront, merchant] = await Promise.allSettled([
    startTelegramBotLink(db, storefrontStore.owner, {
      storeId: storefrontStore.store.id, botToken: shared, operationKey: randomUUID(),
      appOrigin: ingress, provider: sharedProvider.impl,
    }),
    startNotificationBotLink(db, merchantStore.owner, {
      storeId: merchantStore.store.id, botToken: shared, operationKey: randomUUID(),
      appOrigin: ingress, provider: sharedProvider.impl,
    }),
  ]);
  const winner = storefront.status === "fulfilled" ? "storefront" : "merchant";
  const loser = winner === "storefront" ? merchant : storefront;
  expect(loser.status).toBe("rejected");
  expect((loser as PromiseRejectedResult).reason).toMatchObject({ code: winner === "storefront" ? "notification_bot_taken" : "channel_bot_taken" });

  // Exactly one claimant configured the external webhook on the shared stateful provider.
  expect(sharedProvider.setWebhookCalls).toHaveLength(1);

  const [storefrontRow] = await db.select().from(channelConnections)
    .where(eq(channelConnections.storeId, storefrontStore.store.id));
  const [merchantRow] = await db.select().from(notificationBots)
    .where(eq(notificationBots.storeId, merchantStore.store.id));
  const providerState = sharedProvider.webhooksByBotId.get("62001");
  if (winner === "storefront") {
    expect(storefrontRow?.providerBotId).toBe("62001");
    expect(merchantRow?.providerBotId ?? null).toBeNull();
    expect(providerState).toEqual({
      url: storefrontRow!.webhookUrl,
      secretToken: webhookSecretFor(storefrontRow!),
    });
  } else {
    expect(merchantRow?.providerBotId).toBe("62001");
    expect(storefrontRow?.providerBotId ?? null).toBeNull();
    expect(providerState).toEqual({
      url: merchantRow!.webhookUrl,
      secretToken: notificationBotWebhookSecret(merchantRow!),
    });
  }
});

test("concurrent same-role claims and the manager identity are rejected fail-closed", async () => {
  const first = await fixture();
  const second = await fixture();
  const sharedProvider = provider();
  const shared = tokenFor(62002);

  const [a, b] = await Promise.allSettled([
    startTelegramBotLink(db, first.owner, {
      storeId: first.store.id, botToken: shared, operationKey: randomUUID(),
      appOrigin: ingress, provider: sharedProvider.impl,
    }),
    startTelegramBotLink(db, second.owner, {
      storeId: second.store.id, botToken: shared, operationKey: randomUUID(),
      appOrigin: ingress, provider: sharedProvider.impl,
    }),
  ]);
  const fulfilled = [a, b].filter((result) => result.status === "fulfilled");
  const rejected = [a, b].filter((result) => result.status === "rejected");
  expect(fulfilled).toHaveLength(1);
  expect(rejected).toHaveLength(1);
  expect((rejected[0] as PromiseRejectedResult).reason).toMatchObject({ code: "channel_bot_taken" });
  expect(sharedProvider.setWebhookCalls).toHaveLength(1);
  const winnerStoreId = a.status === "fulfilled" ? first.store.id : second.store.id;
  const [winnerRow] = await db.select().from(channelConnections)
    .where(eq(channelConnections.storeId, winnerStoreId));
  expect(sharedProvider.webhooksByBotId.get("62002")).toEqual({
    url: winnerRow!.webhookUrl,
    secretToken: webhookSecretFor(winnerRow!),
  });

  // A manager identity can never be claimed as a child bot.
  const managerToken = managers.storefront;
  const callsBeforeManagerCheck = sharedProvider.setWebhookCalls.length;
  await expect(startNotificationBotLink(db, first.owner, {
    storeId: first.store.id, botToken: managerToken, operationKey: randomUUID(),
    appOrigin: ingress, provider: sharedProvider.impl,
  })).rejects.toMatchObject({ code: "notification_bot_taken" });
  expect(sharedProvider.setWebhookCalls).toHaveLength(callsBeforeManagerCheck);
});

test("retrying the same authorized claim is idempotent after a provider failure", async () => {
  const f = await fixture();
  const operationKey = randomUUID();
  f.p.impl.setWebhook.mockRejectedValueOnce(new TelegramProviderError("provider_unavailable"));
  await expect(startTelegramBotLink(db, f.owner, {
    storeId: f.store.id, botToken: tokenFor(62003), operationKey,
    appOrigin: ingress, provider: f.p.impl,
  })).rejects.toMatchObject({ code: "channel_provider_error" });

  // The reservation persisted and the same operation key retries without a new row.
  const retried = await startTelegramBotLink(db, f.owner, {
    storeId: f.store.id, botToken: tokenFor(62003), operationKey,
    appOrigin: ingress, provider: f.p.impl,
  });
  expect(retried.replayed).toBe(true);
  const [connection] = await db.select().from(channelConnections)
    .where(eq(channelConnections.storeId, f.store.id));
  expect(connection).toMatchObject({ providerBotId: "62003", status: "linking" });
  expect(connection?.providerVerifiedAt).not.toBeNull();
  expect(f.p.setWebhookCalls).toHaveLength(1);
});

test("a rewritten row fends off a stale claim completion", async () => {
  const f = await fixture();
  const firstGate = deferred();
  f.p.hangNextSetWebhook(firstGate);
  const first = startTelegramBotLink(db, f.owner, {
    storeId: f.store.id, botToken: tokenFor(62004), operationKey: randomUUID(),
    appOrigin: ingress, provider: f.p.impl,
  });
  await vi.waitFor(() => expect(f.p.setWebhookCalls.length).toBe(1));

  // The same store starts a new linking attempt while the first hangs in the
  // provider: the row is rewritten with a new webhook secret.
  const second = await startTelegramBotLink(db, f.owner, {
    storeId: f.store.id, botToken: tokenFor(62005), operationKey: randomUUID(),
    appOrigin: ingress, provider: f.p.impl,
  });
  expect(second.state).toBe("awaiting_telegram");
  firstGate.release();
  await expect(first).rejects.toMatchObject({ code: "conflict" });

  const [connection] = await db.select().from(channelConnections)
    .where(eq(channelConnections.storeId, f.store.id));
  expect(connection).toMatchObject({ providerBotId: "62005" });
});

test("an external webhook is never overwritten for either role", async () => {
  const f = await fixture();
  const token = tokenFor(62006);
  f.p.externalWebhooks.set(token, "https://external.example/webhook");
  await expect(startNotificationBotLink(db, f.owner, {
    storeId: f.store.id, botToken: token, operationKey: randomUUID(),
    appOrigin: ingress, provider: f.p.impl,
  })).rejects.toMatchObject({ code: "notification_webhook_conflict" });
  expect(f.p.setWebhookCalls).toHaveLength(0);
});

test("a merchant child recovers from expiry without creating a duplicate bot", async () => {
  const f = await fixture();
  const botId = 63001;
  const { attemptId, username } = await provisionMerchantChild(f, botId);
  await db.update(managedBotAttempts).set({ expiresAt: new Date(Date.now() - 1_000) })
    .where(eq(managedBotAttempts.id, attemptId));

  // The status read resumes the proven child instead of hiding it behind expiry.
  const status = await managedBotAttempt(db, { ...f.request("merchant"), start: false });
  expect(status).toMatchObject({ id: attemptId, botUsername: username, managerLink: null, recover: true });
  const started = await managedBotAttempt(db, { ...f.request("merchant"), start: true });
  expect(started).toMatchObject({ id: attemptId, recover: true });

  const requests = f.managerProvider.requestManagedBot.mock.calls.length;
  const resumed = await provisionManagedBot(db, {
    ...f.request("merchant"), attemptId, provider: f.p.impl, managerProvider: f.managerProvider,
  });
  expect(resumed?.deepLink).toContain(`https://t.me/${username}?`);
  expect(f.managerProvider.requestManagedBot).toHaveBeenCalledTimes(requests);

  const attempts = await db.select().from(managedBotAttempts)
    .where(eq(managedBotAttempts.storeId, f.store.id));
  expect(attempts).toHaveLength(1);
  const [bot] = await db.select().from(notificationBots)
    .where(eq(notificationBots.storeId, f.store.id));
  expect(bot?.providerBotId).toBe(String(botId));
});

test("merchant provisioning resumes after an interrupted installation", async () => {
  const f = await fixture();
  const botId = 63002;
  const { attemptId } = await provisionMerchantChild(f, botId);
  const input = { ...f.request("merchant"), attemptId, provider: f.p.impl, managerProvider: f.managerProvider };
  f.p.impl.setWebhook.mockRejectedValueOnce(new TelegramProviderError("provider_unavailable"));
  await expect(provisionManagedBot(db, input)).rejects.toMatchObject({ code: "notification_provider_error" });
  await provisionManagedBot(db, input);
  const [bot] = await db.select().from(notificationBots)
    .where(eq(notificationBots.storeId, f.store.id));
  expect(bot).toMatchObject({ providerBotId: String(botId), status: "linking" });
  expect(bot?.providerVerifiedAt).not.toBeNull();
});

test("wrong actor, wrong store and revoked owners are denied for merchant recovery", async () => {
  const f = await fixture();
  const other = await fixture();
  const { attemptId } = await provisionMerchantChild(f, 63003);

  // A member cannot provision the owner's attempt.
  await expect(provisionManagedBot(db, {
    ...f.request("merchant"), owner: f.member, attemptId, provider: f.p.impl, managerProvider: f.managerProvider,
  })).rejects.toMatchObject({ status: 403 });

  // Another store cannot provision this attempt.
  await expect(provisionManagedBot(db, {
    ...other.request("merchant"), attemptId, provider: other.p.impl, managerProvider: other.managerProvider,
  })).rejects.toMatchObject({ status: 404 });

  // A revoked owner cannot resume the attempt.
  const [membership] = await db.select().from(memberships).where(and(
    eq(memberships.storeId, f.store.id), eq(memberships.userId, f.owner.userId),
  ));
  await db.update(memberships).set({ status: "revoked" }).where(eq(memberships.id, membership.id));
  await expect(provisionManagedBot(db, {
    ...f.request("merchant"), attemptId, provider: f.p.impl, managerProvider: f.managerProvider,
  })).rejects.toMatchObject({ status: 403 });
});

test("duplicate and stale managed updates neither re-refresh nor reactivate a revoked bot", async () => {
  const f = await fixture();
  const botId = 63004;
  const { attemptId } = await provisionMerchantChild(f, botId);
  await provisionManagedBot(db, {
    ...f.request("merchant"), attemptId, provider: f.p.impl, managerProvider: f.managerProvider,
  });
  const bot = (await loadNotificationBot(db, f.store.id))!;
  await handleNotificationBotWebhook(db, {
    provider: f.p.impl,
    botId: bot.id, secretHeader: notificationBotWebhookSecret(bot),
    rawBody: childStartUpdate(42, challenge((await currentAttempt(f)).deepLink)),
  });
  await confirmNotificationBotLink(db, f.owner, {
    storeId: f.store.id, botId: bot.id, attemptId: (await currentAttempt(f)).id,
    operationKey: randomUUID(),
  });

  const refreshed = tokenFor(botId, "D");
  f.managerProvider.getManagedBotToken.mockResolvedValue(refreshed);
  const update = (userId: number) => ({ managed_bot: { user: { id: userId, is_bot: false }, bot: { id: botId, is_bot: true } } });
  const before = f.p.setWebhookCalls.length;
  await f.event("merchant", update(42));
  await f.event("merchant", update(42));
  expect(f.p.setWebhookCalls).toHaveLength(before + 1);

  // An ownership change quarantines the connection.
  await f.event("merchant", update(99));
  const [revoked] = await db.select().from(notificationBots)
    .where(eq(notificationBots.storeId, f.store.id));
  expect(revoked?.status).toBe("revoked");
  const [target] = await db.select().from(notificationTargets)
    .where(eq(notificationTargets.storeId, f.store.id));
  expect(target?.active).toBe(false);

  // A stale update from the previous owner never reactivates it.
  const refreshCalls = f.managerProvider.getManagedBotToken.mock.calls.length;
  await f.event("merchant", update(42));
  expect(f.managerProvider.getManagedBotToken).toHaveBeenCalledTimes(refreshCalls);
  const [still] = await db.select().from(notificationBots)
    .where(eq(notificationBots.storeId, f.store.id));
  expect(still?.status).toBe("revoked");
});

test("token refresh is fenced to the current generation and relink recovers the same child", async () => {
  const f = await fixture();
  const botId = 63005;
  const { attemptId } = await provisionMerchantChild(f, botId);
  const input = { ...f.request("merchant"), attemptId, provider: f.p.impl, managerProvider: f.managerProvider };
  await provisionManagedBot(db, input);
  const bot = (await loadNotificationBot(db, f.store.id))!;
  await handleNotificationBotWebhook(db, {
    provider: f.p.impl,
    botId: bot.id, secretHeader: notificationBotWebhookSecret(bot),
    rawBody: childStartUpdate(42, challenge((await currentAttempt(f)).deepLink)),
  });
  await confirmNotificationBotLink(db, f.owner, {
    storeId: f.store.id, botId: bot.id, attemptId: (await currentAttempt(f)).id, operationKey: randomUUID(),
  });

  // Rotate to a different provider bot: generation 2.
  const replacement = tokenFor(63006);
  const rotated = await rotateNotificationBot(db, f.owner, {
    storeId: f.store.id, botToken: replacement, operationKey: randomUUID(),
    appOrigin: ingress, provider: f.p.impl,
  });
  const rotatedBot = (await loadNotificationBot(db, f.store.id))!;
  await handleNotificationBotWebhook(db, {
    provider: f.p.impl,
    botId: rotatedBot.id, secretHeader: notificationBotWebhookSecret(rotatedBot),
    rawBody: childStartUpdate(42, challenge(rotated.deepLink)),
  });
  await confirmNotificationBotLink(db, f.owner, {
    storeId: f.store.id, botId: rotatedBot.id, attemptId: rotated.attemptId, operationKey: randomUUID(),
  });

  // A managed update for the OLD child must not touch generation 2.
  const refreshCalls = f.managerProvider.getManagedBotToken.mock.calls.length;
  await f.event("merchant", { managed_bot: { user: { id: 42, is_bot: false }, bot: { id: botId, is_bot: true } } });
  expect(f.managerProvider.getManagedBotToken).toHaveBeenCalledTimes(refreshCalls);
  const [after] = await db.select().from(notificationBots)
    .where(eq(notificationBots.storeId, f.store.id));
  expect(after).toMatchObject({ generation: 2, providerBotId: "63006" });

  // Disconnect and re-link the SAME managed child: the same identity resumes.
  await disconnectNotificationBot(db, f.owner, { storeId: f.store.id, operationKey: randomUUID() });
  await provisionManagedBot(db, input);
  const [relinked] = await db.select().from(notificationBots)
    .where(eq(notificationBots.storeId, f.store.id));
  expect(relinked).toMatchObject({ providerBotId: String(botId), generation: 3, status: "linking" });
});

async function currentAttempt(f: Fixture) {
  const view = await getNotificationBotStatus(db, f.owner, f.store.id);
  return { id: view.attempt!.id, deepLink: view.attempt!.deepLink };
}

test("the recipient gate distinguishes test and deliver eligibility", async () => {
  const f = await fixture();
  const { bot } = await linkManualMerchantBot(f);

  const read = (purpose: "test" | "deliver", ownerUserId?: string, generation = bot.generation) =>
    db.transaction((tx) => loadMerchantNotificationRecipient(tx, {
      storeId: f.store.id, botId: bot.id, generation, purpose, ownerUserId,
    }));

  // An authorized confirmed connection may test before a successful test.
  const preTest = await read("test", f.owner.userId);
  expect(preTest).toMatchObject({
    storeId: f.store.id, botId: bot.id, generation: 1, providerBotId: "61001",
    ownerUserId: f.owner.userId, telegramUserId: "42", telegramChatId: "42",
    testedAt: null, managed: false,
  });

  // Deliver requires a successful current-generation test and an active target.
  expect(await read("deliver")).toBeNull();
  await expect(testNotificationBot(db, f.owner, {
    storeId: f.store.id, operationKey: randomUUID(), provider: f.p.impl,
  })).resolves.toMatchObject({ status: "sent" });
  const postTest = await read("deliver");
  expect(postTest?.testedAt).not.toBeNull();

  // Wrong generation, wrong actor and unknown test outcomes fail closed.
  expect(await read("test", f.owner.userId, bot.generation + 1)).toBeNull();
  expect(await read("test", f.member.userId)).toBeNull();
  expect(await read("deliver")).not.toBeNull();

  // A revoked owner loses both test and deliver eligibility.
  const [membership] = await db.select().from(memberships).where(and(
    eq(memberships.storeId, f.store.id), eq(memberships.userId, f.owner.userId),
  ));
  await db.update(memberships).set({ status: "revoked" }).where(eq(memberships.id, membership.id));
  expect(await read("test", f.owner.userId)).toBeNull();
  expect(await read("deliver")).toBeNull();
});

test("an unknown test outcome never marks the recipient ready", async () => {
  const f = await fixture();
  const { bot } = await linkManualMerchantBot(f);
  f.p.impl.sendMessage.mockRejectedValueOnce(new TelegramProviderError("ambiguous"));
  await expect(testNotificationBot(db, f.owner, {
    storeId: f.store.id, operationKey: randomUUID(), provider: f.p.impl,
  })).resolves.toMatchObject({ status: "unknown" });
  const [botRow] = await db.select().from(notificationBots).where(eq(notificationBots.id, bot.id));
  expect(botRow?.lastTestStatus).toBe("unknown");
  const deliver = await db.transaction((tx) => loadMerchantNotificationRecipient(tx, {
    storeId: f.store.id, botId: bot.id, generation: bot.generation, purpose: "deliver",
  }));
  expect(deliver).toBeNull();
});

test("a delayed test completion cannot mark a disconnected or newer generation as tested", async () => {
  const f = await fixture();
  const { bot } = await linkManualMerchantBot(f);
  const gate = deferred();
  f.p.hangNextSend(gate);
  const testPromise = testNotificationBot(db, f.owner, {
    storeId: f.store.id, operationKey: randomUUID(), provider: f.p.impl,
  });
  await vi.waitFor(() => expect(f.p.sendCalls.length).toBe(1));

  await disconnectNotificationBot(db, f.owner, { storeId: f.store.id, operationKey: randomUUID() });
  gate.release();
  await expect(testPromise).resolves.toMatchObject({ status: "sent" });

  const [row] = await db.select().from(notificationBots).where(eq(notificationBots.id, bot.id));
  expect(row?.status).toBe("revoked");
  expect(row?.lastTestStatus).toBeNull();
});

test("a delayed test completion cannot mark a newer generation as tested", async () => {
  const f = await fixture();
  const { bot } = await linkManualMerchantBot(f);
  const gate = deferred();
  f.p.hangNextSend(gate);
  const testPromise = testNotificationBot(db, f.owner, {
    storeId: f.store.id, operationKey: randomUUID(), provider: f.p.impl,
  });
  await vi.waitFor(() => expect(f.p.sendCalls.length).toBe(1));

  const rotated = await rotateNotificationBot(db, f.owner, {
    storeId: f.store.id, botToken: tokenFor(64001), operationKey: randomUUID(),
    appOrigin: ingress, provider: f.p.impl,
  });
  const rotatedBot = (await loadNotificationBot(db, f.store.id))!;
  await handleNotificationBotWebhook(db, {
    provider: f.p.impl,
    botId: rotatedBot.id, secretHeader: notificationBotWebhookSecret(rotatedBot),
    rawBody: childStartUpdate(42, challenge(rotated.deepLink)),
  });
  await confirmNotificationBotLink(db, f.owner, {
    storeId: f.store.id, botId: rotatedBot.id, attemptId: rotated.attemptId, operationKey: randomUUID(),
  });

  gate.release();
  await expect(testPromise).resolves.toMatchObject({ status: "sent" });

  // Generation 2 was never marked tested by the generation-1 completion.
  const [row] = await db.select().from(notificationBots).where(eq(notificationBots.id, bot.id));
  expect(row?.generation).toBe(2);
  expect(row?.lastTestAt).toBeNull();
  expect(row?.lastTestStatus).toBeNull();

  // The new generation tests independently.
  await expect(testNotificationBot(db, f.owner, {
    storeId: f.store.id, operationKey: randomUUID(), provider: f.p.impl,
  })).resolves.toMatchObject({ status: "sent" });
  const [tested] = await db.select().from(notificationBots).where(eq(notificationBots.id, bot.id));
  expect(tested?.lastTestStatus).toBe("sent");
});

test("the managed merchant connection carries the recipient proof", async () => {
  const f = await fixture();
  const botId = 65001;
  const { attemptId } = await provisionMerchantChild(f, botId);
  await provisionManagedBot(db, {
    ...f.request("merchant"), attemptId, provider: f.p.impl, managerProvider: f.managerProvider,
  });
  const bot = (await loadNotificationBot(db, f.store.id))!;
  await handleNotificationBotWebhook(db, {
    provider: f.p.impl,
    botId: bot.id, secretHeader: notificationBotWebhookSecret(bot),
    rawBody: childStartUpdate(42, challenge((await currentAttempt(f)).deepLink)),
  });
  await confirmNotificationBotLink(db, f.owner, {
    storeId: f.store.id, botId: bot.id, attemptId: (await currentAttempt(f)).id, operationKey: randomUUID(),
  });

  const recipient = await db.transaction((tx) => loadMerchantNotificationRecipient(tx, {
    storeId: f.store.id, botId: bot.id, generation: bot.generation, purpose: "test", ownerUserId: f.owner.userId,
  }));
  expect(recipient).toMatchObject({ managed: true, providerBotId: String(botId), testedAt: null });

  await testNotificationBot(db, f.owner, {
    storeId: f.store.id, operationKey: randomUUID(), provider: f.p.impl,
  });
  const deliver = await db.transaction((tx) => loadMerchantNotificationRecipient(tx, {
    storeId: f.store.id, botId: bot.id, generation: bot.generation, purpose: "deliver",
  }));
  expect(deliver).toMatchObject({ managed: true, testedAt: expect.any(Date) });
});

test("an existing manual connection stays supported end to end", async () => {
  const f = await fixture();
  const { bot } = await linkManualMerchantBot(f);
  const [row] = await db.select().from(notificationBots).where(eq(notificationBots.id, bot.id));
  expect(row).toMatchObject({ status: "active", providerBotId: "61001", generation: 1 });
  expect(row?.botTokenCiphertext).not.toContain(tokenFor(61001));

  const replayed = await testNotificationBot(db, f.owner, {
    storeId: f.store.id, operationKey: randomUUID(), provider: f.p.impl,
  });
  expect(replayed).toMatchObject({ status: "sent" });
  expect(f.p.sendCalls).toHaveLength(1);
});

test("recovers a provider success followed by a completion-stage database failure", async () => {
  const f = await fixture();
  // The completion write (provider_verified_at) fails once: the reservation
  // already persisted, the webhook was configured, and the retry re-runs the
  // provider stage and completes.
  await db.execute(sql`create table lifecycle_fail_once (id int primary key, remaining int not null)`);
  await db.execute(sql`insert into lifecycle_fail_once values (1, 1)`);
  await db.execute(sql`
    create function lifecycle_fail_verify() returns trigger language plpgsql as $$
    begin
      if new.provider_verified_at is not null and old.provider_verified_at is null then
        if (select remaining from lifecycle_fail_once where id = 1) > 0 then
          update lifecycle_fail_once set remaining = remaining - 1 where id = 1;
          raise exception 'forced lifecycle database failure';
        end if;
      end if;
      return new;
    end $$;
  `);
  await db.execute(sql`
    create trigger lifecycle_fail_connection_verify before update on channel_connections
    for each row execute function lifecycle_fail_verify();
  `);
  const operationKey = randomUUID();
  try {
    await expect(startTelegramBotLink(db, f.owner, {
      storeId: f.store.id, botToken: tokenFor(62007), operationKey,
      appOrigin: ingress, provider: f.p.impl,
    })).rejects.toBeTruthy();
  } finally {
    await db.execute(sql`drop trigger lifecycle_fail_connection_verify on channel_connections`);
    await db.execute(sql`drop function lifecycle_fail_verify()`);
    await db.execute(sql`drop table lifecycle_fail_once`);
  }

  const [afterFailure] = await db.select().from(channelConnections)
    .where(eq(channelConnections.storeId, f.store.id));
  expect(afterFailure?.providerVerifiedAt).toBeNull();
  expect(afterFailure?.providerBotId).toBe("62007");

  const recovered = await startTelegramBotLink(db, f.owner, {
    storeId: f.store.id, botToken: tokenFor(62007), operationKey,
    appOrigin: ingress, provider: f.p.impl,
  });
  expect(recovered.replayed).toBe(true);
  expect(f.p.setWebhookCalls).toHaveLength(2);
  const [verified] = await db.select().from(channelConnections)
    .where(eq(channelConnections.storeId, f.store.id));
  expect(verified?.providerVerifiedAt).not.toBeNull();
});

test("suspended stores cannot test or deliver and cannot start a managed attempt", async () => {
  const f = await fixture();
  const { bot } = await linkManualMerchantBot(f);
  await db.update(stores).set({ status: "suspended" }).where(eq(stores.id, f.store.id));

  await expect(testNotificationBot(db, f.owner, {
    storeId: f.store.id, operationKey: randomUUID(), provider: f.p.impl,
  })).rejects.toMatchObject({ code: "store_suspended" });
  expect(await db.transaction((tx) => loadMerchantNotificationRecipient(tx, {
    storeId: f.store.id, botId: bot.id, generation: bot.generation, purpose: "deliver",
  }))).toBeNull();
  await expect(managedBotAttempt(db, { ...f.request("merchant"), start: true }))
    .rejects.toMatchObject({ status: 403 });
});

test("R02: denied test authorization leaves no sending operation record", async () => {
  const f = await fixture();
  await linkManualMerchantBot(f);
  const memberKey = randomUUID();

  // Non-owner member is rejected before claiming an operation key.
  await expect(testNotificationBot(db, f.member, {
    storeId: f.store.id, operationKey: memberKey, provider: f.p.impl,
  })).rejects.toMatchObject({ code: "notification_bot_inactive" });
  expect(f.p.sendCalls).toHaveLength(0);
  const memberOps = await db.select().from(operationKeys)
    .where(eq(operationKeys.key, memberKey));
  expect(memberOps).toHaveLength(0);

  // Legitimate owner test still succeeds cleanly.
  await expect(testNotificationBot(db, f.owner, {
    storeId: f.store.id, operationKey: randomUUID(), provider: f.p.impl,
  })).resolves.toMatchObject({ status: "sent", replayed: false });
});

test("R02: in-flight test replay does not claim failed and post-completion replay preserves original testedAt", async () => {
  const f = await fixture();
  await linkManualMerchantBot(f);
  const gate = deferred();
  f.p.hangNextSend(gate);
  const opKey = randomUUID();
  const initialTime = new Date("2026-12-13T10:00:00Z");
  const laterTime = new Date("2026-12-13T10:05:00Z");

  const firstPromise = testNotificationBot(db, f.owner, {
    storeId: f.store.id, operationKey: opKey, provider: f.p.impl, now: initialTime,
  });
  await vi.waitFor(() => expect(f.p.sendCalls).toHaveLength(1));

  // Replay while the first request is still in-flight: must NOT say failed
  // and must NOT send a second message.
  const inFlightReplay = await testNotificationBot(db, f.owner, {
    storeId: f.store.id, operationKey: opKey, provider: f.p.impl, now: laterTime,
  });
  expect(inFlightReplay).toEqual({
    status: "unknown",
    errorCode: "in_progress",
    testedAt: initialTime,
    replayed: true,
  });
  expect(f.p.sendCalls).toHaveLength(1);

  gate.release();
  await expect(firstPromise).resolves.toEqual({
    status: "sent",
    errorCode: null,
    testedAt: initialTime,
    replayed: false,
  });

  // Replay after completion preserves the original evidence timestamp.
  const completedReplay = await testNotificationBot(db, f.owner, {
    storeId: f.store.id, operationKey: opKey, provider: f.p.impl, now: laterTime,
  });
  expect(completedReplay).toEqual({
    status: "sent",
    errorCode: null,
    testedAt: initialTime,
    replayed: true,
  });
  expect(f.p.sendCalls).toHaveLength(1);
});

test("R02: testNotificationBot uses refreshed credentials loaded inside the authorization transaction", async () => {
  const f = await fixture();
  const botId = 66004;
  const { attemptId } = await provisionMerchantChild(f, botId);
  await provisionManagedBot(db, {
    ...f.request("merchant"), attemptId, provider: f.p.impl, managerProvider: f.managerProvider,
  });
  const bot = (await loadNotificationBot(db, f.store.id))!;
  await handleNotificationBotWebhook(db, {
    provider: f.p.impl,
    botId: bot.id, secretHeader: notificationBotWebhookSecret(bot),
    rawBody: childStartUpdate(42, challenge((await currentAttempt(f)).deepLink)),
  });
  await confirmNotificationBotLink(db, f.owner, {
    storeId: f.store.id, botId: bot.id, attemptId: (await currentAttempt(f)).id, operationKey: randomUUID(),
  });

  const refreshedToken = tokenFor(botId, "R");
  f.managerProvider.getManagedBotToken.mockResolvedValue(refreshedToken);
  await f.event("merchant", {
    managed_bot: { user: { id: 42, is_bot: false }, bot: { id: botId, is_bot: true } },
  });

  await expect(testNotificationBot(db, f.owner, {
    storeId: f.store.id, operationKey: randomUUID(), provider: f.p.impl,
  })).resolves.toMatchObject({ status: "sent" });
  expect(f.p.sendCalls.at(-1)?.token).toBe(refreshedToken);
});

test("R02: out-of-order delayed older success cannot overwrite newer failure, and delayed older failure cannot overwrite newer success", async () => {
  const f = await fixture();
  const { bot } = await linkManualMerchantBot(f);
  const t1 = new Date(bot.activatedAt!.getTime() + 1_000);
  const t2 = new Date(bot.activatedAt!.getTime() + 2_000);
  const t3 = new Date(bot.activatedAt!.getTime() + 3_000);
  const t4 = new Date(bot.activatedAt!.getTime() + 4_000);

  // 1) Older test hangs and will resolve "sent", while newer test fails -> must stay "failed".
  const oldGate = deferred();
  f.p.hangNextSend(oldGate);
  const olderSentPromise = testNotificationBot(db, f.owner, {
    storeId: f.store.id, operationKey: randomUUID(), provider: f.p.impl, now: t1,
  });
  await vi.waitFor(() => expect(f.p.sendCalls).toHaveLength(1));

  f.p.impl.sendMessage.mockImplementationOnce(async (input) => {
    f.p.sendCalls.push({ token: input.token, chatId: input.chatId, text: input.text });
    throw new TelegramProviderError("provider_rejected");
  });
  const newerFail = await testNotificationBot(db, f.owner, {
    storeId: f.store.id, operationKey: randomUUID(), provider: f.p.impl, now: t2,
  });
  expect(newerFail).toMatchObject({ status: "failed", errorCode: "provider_rejected", testedAt: t2 });

  oldGate.release();
  await expect(olderSentPromise).resolves.toMatchObject({ status: "sent", testedAt: t1 });
  const [afterOldSent] = await db.select().from(notificationBots).where(eq(notificationBots.id, bot.id));
  expect(afterOldSent?.lastTestStatus).toBe("failed");
  expect(afterOldSent?.lastTestAt?.getTime()).toBe(t2.getTime());
  expect(await db.transaction((tx) => loadMerchantNotificationRecipient(tx, {
    storeId: f.store.id, botId: bot.id, generation: bot.generation, purpose: "deliver",
  }))).toBeNull();

  // 2) Older test hangs and will reject "ambiguous", while newer test succeeds -> must stay "sent".
  const oldFailGate = deferred();
  f.p.impl.sendMessage.mockImplementationOnce(async (input) => {
    f.p.sendCalls.push({ token: input.token, chatId: input.chatId, text: input.text });
    await oldFailGate.promise;
    throw new TelegramProviderError("ambiguous");
  });
  const olderUnknownPromise = testNotificationBot(db, f.owner, {
    storeId: f.store.id, operationKey: randomUUID(), provider: f.p.impl, now: t3,
  });
  await vi.waitFor(() => expect(f.p.sendCalls).toHaveLength(3));

  const newerSent = await testNotificationBot(db, f.owner, {
    storeId: f.store.id, operationKey: randomUUID(), provider: f.p.impl, now: t4,
  });
  expect(newerSent).toMatchObject({ status: "sent", testedAt: t4 });

  oldFailGate.release();
  await expect(olderUnknownPromise).resolves.toMatchObject({ status: "unknown", testedAt: t3 });
  const [afterOldUnknown] = await db.select().from(notificationBots).where(eq(notificationBots.id, bot.id));
  expect(afterOldUnknown?.lastTestStatus).toBe("sent");
  expect(afterOldUnknown?.lastTestAt?.getTime()).toBe(t4.getTime());
  expect(await db.transaction((tx) => loadMerchantNotificationRecipient(tx, {
    storeId: f.store.id, botId: bot.id, generation: bot.generation, purpose: "deliver",
  }))).not.toBeNull();
});

test("R02: concurrent tests without explicit now still preserve monotonic ordering", async () => {
  const f = await fixture();
  const { bot } = await linkManualMerchantBot(f);
  const oldGate = deferred();
  f.p.impl.sendMessage.mockImplementationOnce(async (input) => {
    f.p.sendCalls.push({ token: input.token, chatId: input.chatId, text: input.text });
    await oldGate.promise;
    throw new TelegramProviderError("provider_rejected");
  });
  const olderFailPromise = testNotificationBot(db, f.owner, {
    storeId: f.store.id, operationKey: randomUUID(), provider: f.p.impl,
  });
  await vi.waitFor(() => expect(f.p.sendCalls).toHaveLength(1));

  const newerSent = await testNotificationBot(db, f.owner, {
    storeId: f.store.id, operationKey: randomUUID(), provider: f.p.impl,
  });
  expect(newerSent.status).toBe("sent");

  oldGate.release();
  const olderFail = await olderFailPromise;
  expect(olderFail.status).toBe("failed");
  expect(newerSent.testedAt).not.toBeNull();
  expect(olderFail.testedAt).not.toBeNull();
  expect(newerSent.testedAt!.getTime()).toBeGreaterThan(olderFail.testedAt!.getTime());

  const [row] = await db.select().from(notificationBots).where(eq(notificationBots.id, bot.id));
  expect(row?.lastTestStatus).toBe("sent");
  expect(row?.lastTestAt?.getTime()).toBe(newerSent.testedAt!.getTime());
});

test("R02: post-send revocation boundary fences DB test status while already-started send cannot be unsent", async () => {
  const f = await fixture();
  const { bot } = await linkManualMerchantBot(f);
  const sendGate = deferred();
  f.p.hangNextSend(sendGate);

  const testPromise = testNotificationBot(db, f.owner, {
    storeId: f.store.id, operationKey: randomUUID(), provider: f.p.impl,
  });
  await vi.waitFor(() => expect(f.p.sendCalls).toHaveLength(1));

  // Revoke owner membership while sendMessage is already in-flight at Telegram.
  const [membership] = await db.select().from(memberships).where(and(
    eq(memberships.storeId, f.store.id), eq(memberships.userId, f.owner.userId),
  ));
  await db.update(memberships).set({ status: "revoked" }).where(eq(memberships.id, membership.id));

  // The already-started provider call still resolves (cannot be unsent).
  sendGate.release();
  await expect(testPromise).resolves.toMatchObject({ status: "sent" });
  expect(await db.transaction((tx) => loadMerchantNotificationRecipient(tx, {
    storeId: f.store.id, botId: bot.id, generation: bot.generation, purpose: "deliver",
  }))).toBeNull();
});

test("R03: merchant role recovers reservation-stage and completion-stage database failures", async () => {
  const f = await fixture();

  // 1) Reservation-stage failure (provider_bot_id null -> non-null): zero setWebhook calls before retry.
  await db.execute(sql`create table ma_res_fail_once (id int primary key, remaining int not null)`);
  await db.execute(sql`insert into ma_res_fail_once values (1, 1)`);
  await db.execute(sql`
    create function ma_fail_bot_reserve() returns trigger language plpgsql as $$
    begin
      if new.provider_bot_id is not null and old.provider_bot_id is null then
        if (select remaining from ma_res_fail_once where id = 1) > 0 then
          update ma_res_fail_once set remaining = remaining - 1 where id = 1;
          raise exception 'forced merchant reservation failure';
        end if;
      end if;
      return new;
    end $$;
  `);
  await db.execute(sql`
    create trigger ma_fail_bot_reserve_trg before update on notification_bots
    for each row execute function ma_fail_bot_reserve();
  `);
  const resKey = randomUUID();
  try {
    await expect(startNotificationBotLink(db, f.owner, {
      storeId: f.store.id, botToken: tokenFor(66001), operationKey: resKey,
      appOrigin: ingress, provider: f.p.impl,
    })).rejects.toBeTruthy();
  } finally {
    await db.execute(sql`drop trigger ma_fail_bot_reserve_trg on notification_bots`);
    await db.execute(sql`drop function ma_fail_bot_reserve()`);
    await db.execute(sql`drop table ma_res_fail_once`);
  }
  expect(f.p.setWebhookCalls).toHaveLength(0);
  const [afterResFail] = await db.select().from(notificationBots).where(eq(notificationBots.storeId, f.store.id));
  expect(afterResFail?.providerBotId).toBeNull();
  expect(afterResFail?.providerVerifiedAt).toBeNull();

  const resRecovered = await startNotificationBotLink(db, f.owner, {
    storeId: f.store.id, botToken: tokenFor(66001), operationKey: resKey,
    appOrigin: ingress, provider: f.p.impl,
  });
  expect(resRecovered.replayed).toBe(true);
  expect(f.p.setWebhookCalls).toHaveLength(1);
  const [resVerified] = await db.select().from(notificationBots).where(eq(notificationBots.storeId, f.store.id));
  expect(resVerified?.providerBotId).toBe("66001");
  expect(resVerified?.providerVerifiedAt).not.toBeNull();
  expect(f.p.webhooksByBotId.get("66001")).toEqual({
    url: resVerified!.webhookUrl,
    secretToken: notificationBotWebhookSecret(resVerified!),
  });

  // 2) Completion-stage failure (provider_verified_at null -> non-null) on a second store.
  const f2 = await fixture();
  await db.execute(sql`create table ma_ver_fail_once (id int primary key, remaining int not null)`);
  await db.execute(sql`insert into ma_ver_fail_once values (1, 1)`);
  await db.execute(sql`
    create function ma_fail_bot_verify() returns trigger language plpgsql as $$
    begin
      if new.provider_verified_at is not null and old.provider_verified_at is null then
        if (select remaining from ma_ver_fail_once where id = 1) > 0 then
          update ma_ver_fail_once set remaining = remaining - 1 where id = 1;
          raise exception 'forced merchant completion failure';
        end if;
      end if;
      return new;
    end $$;
  `);
  await db.execute(sql`
    create trigger ma_fail_bot_verify_trg before update on notification_bots
    for each row execute function ma_fail_bot_verify();
  `);
  const verKey = randomUUID();
  try {
    await expect(startNotificationBotLink(db, f2.owner, {
      storeId: f2.store.id, botToken: tokenFor(66002), operationKey: verKey,
      appOrigin: ingress, provider: f2.p.impl,
    })).rejects.toBeTruthy();
  } finally {
    await db.execute(sql`drop trigger ma_fail_bot_verify_trg on notification_bots`);
    await db.execute(sql`drop function ma_fail_bot_verify()`);
    await db.execute(sql`drop table ma_ver_fail_once`);
  }
  expect(f2.p.setWebhookCalls).toHaveLength(1);
  const [afterVerFail] = await db.select().from(notificationBots).where(eq(notificationBots.storeId, f2.store.id));
  expect(afterVerFail?.providerBotId).toBe("66002");
  expect(afterVerFail?.providerVerifiedAt).toBeNull();

  const verRecovered = await startNotificationBotLink(db, f2.owner, {
    storeId: f2.store.id, botToken: tokenFor(66002), operationKey: verKey,
    appOrigin: ingress, provider: f2.p.impl,
  });
  expect(verRecovered.replayed).toBe(true);
  expect(f2.p.setWebhookCalls).toHaveLength(2);
  const [verVerified] = await db.select().from(notificationBots).where(eq(notificationBots.storeId, f2.store.id));
  expect(verVerified?.providerVerifiedAt).not.toBeNull();
  const verAttempts = await db.select().from(notificationBotAttempts)
    .where(eq(notificationBotAttempts.botId, verVerified!.id));
  expect(verAttempts).toHaveLength(1);
});

test("R04: managed token refresh does not hold DB locks across setWebhook and fences concurrent disconnect", async () => {
  const f = await fixture();
  const botId = 66003;
  const { attemptId } = await provisionMerchantChild(f, botId);
  await provisionManagedBot(db, {
    ...f.request("merchant"), attemptId, provider: f.p.impl, managerProvider: f.managerProvider,
  });
  const bot = (await loadNotificationBot(db, f.store.id))!;
  await handleNotificationBotWebhook(db, {
    provider: f.p.impl,
    botId: bot.id, secretHeader: notificationBotWebhookSecret(bot),
    rawBody: childStartUpdate(42, challenge((await currentAttempt(f)).deepLink)),
  });
  await confirmNotificationBotLink(db, f.owner, {
    storeId: f.store.id, botId: bot.id, attemptId: (await currentAttempt(f)).id, operationKey: randomUUID(),
  });

  const refreshGate = deferred();
  f.managerProvider.getManagedBotToken.mockResolvedValue(tokenFor(botId, "D"));
  f.p.hangNextSetWebhook(refreshGate);
  const refreshPromise = f.event("merchant", {
    managed_bot: { user: { id: 42, is_bot: false }, bot: { id: botId, is_bot: true } },
  });
  await vi.waitFor(() => expect(f.p.setWebhookCalls.length).toBeGreaterThanOrEqual(2));

  // Disconnect completes immediately without waiting on the pending setWebhook.
  await expect(disconnectNotificationBot(db, f.owner, {
    storeId: f.store.id, operationKey: randomUUID(),
  })).resolves.toMatchObject({ disconnected: true });

  refreshGate.release();
  await expect(refreshPromise).resolves.toBeUndefined();
  const [after] = await db.select().from(notificationBots).where(eq(notificationBots.id, bot.id));
  expect(after?.status).toBe("revoked");
  expect(after?.providerBotId).toBeNull();
  const [claim] = await db.select().from(providerBotClaims).where(eq(providerBotClaims.providerBotId, String(botId)));
  expect(claim).toMatchObject({ phase: "uncertain", unresolvedExternalEffect: true });
});

test("R01 A+B: shared stateful provider preserves webhook state across cross-role, cross-store, and same-store different-secret contention", async () => {
  const shared = provider();
  const storeA = await fixture(shared);
  const storeB = await fixture(shared);
  const botId = "67001";
  const token = tokenFor(Number(botId));

  // Scenario A: Store A pauses inside storefront setWebhook (`mutating`).
  const sfGate = deferred();
  shared.hangNextSetWebhook(sfGate);
  const linkPromise = startTelegramBotLink(db, storeA.owner, {
    storeId: storeA.store.id,
    botToken: token,
    appOrigin: ingress,
    operationKey: randomUUID(),
    provider: shared.impl,
  });
  await vi.waitFor(() => expect(shared.setWebhookCalls).toHaveLength(1));

  // Cross-role (merchant) and cross-store claims are rejected before calling setWebhook.
  await expect(startNotificationBotLink(db, storeB.owner, {
    storeId: storeB.store.id,
    botToken: token,
    operationKey: randomUUID(),
    appOrigin: ingress,
    provider: shared.impl,
  })).rejects.toMatchObject({ code: "notification_bot_taken", status: 409 });

  await expect(startTelegramBotLink(db, storeB.owner, {
    storeId: storeB.store.id,
    botToken: token,
    appOrigin: ingress,
    operationKey: randomUUID(),
    provider: shared.impl,
  })).rejects.toMatchObject({ code: "channel_bot_taken", status: 409 });

  // Scenario B: Same store with a competing operation key (different webhook secret) is fenced while mutating.
  await expect(startTelegramBotLink(db, storeA.owner, {
    storeId: storeA.store.id,
    botToken: token,
    appOrigin: ingress,
    operationKey: randomUUID(),
    provider: shared.impl,
  })).rejects.toMatchObject({ code: "conflict", status: 409 });

  expect(shared.setWebhookCalls).toHaveLength(1);
  expect(shared.webhookConfigsByBotId.get(botId)).toBeUndefined();

  sfGate.release();
  const linked = await linkPromise;
  expect(linked.deepLink).toBeTruthy();
  const [conn] = await db.select().from(channelConnections).where(eq(channelConnections.storeId, storeA.store.id));
  expect(shared.webhookConfigsByBotId.get(botId)).toEqual({
    url: conn!.webhookUrl,
    secretToken: webhookSecretFor(conn!),
    allowWidgetQueries: false,
    dropPendingUpdates: false,
  });
  const [claim] = await db.select().from(providerBotClaims).where(eq(providerBotClaims.providerBotId, botId));
  expect(claim).toMatchObject({
    storeId: storeA.store.id,
    role: "storefront",
    phase: "completed",
    unresolvedExternalEffect: false,
  });
});

test("R01 C+D: different-bot rewrite or disconnect while pending quarantines the old identity and blocks delayed hijack", async () => {
  const shared = provider();
  const storeA = await fixture(shared);
  const storeB = await fixture(shared);

  // Scenario C: Link 67002 on storefront, pause in setWebhook, then switch storeA to 67003.
  const gateC = deferred();
  shared.hangNextSetWebhook(gateC);
  const oldOp = startTelegramBotLink(db, storeA.owner, {
    storeId: storeA.store.id,
    botToken: tokenFor(67002),
    appOrigin: ingress,
    operationKey: randomUUID(),
    provider: shared.impl,
  });
  await vi.waitFor(() => expect(shared.setWebhookCalls).toHaveLength(1));

  // Switch same store to different bot 67003 while 67002 is still pending.
  await expect(startTelegramBotLink(db, storeA.owner, {
    storeId: storeA.store.id,
    botToken: tokenFor(67003),
    appOrigin: ingress,
    operationKey: randomUUID(),
    provider: shared.impl,
  })).resolves.toMatchObject({ deepLink: expect.any(String) });

  // Old identity 67002 is retained as a sticky uncertain tombstone blocking Store B or incompatible reclaim by Store A.
  await expect(startTelegramBotLink(db, storeB.owner, {
    storeId: storeB.store.id,
    botToken: tokenFor(67002),
    appOrigin: ingress,
    operationKey: randomUUID(),
    provider: shared.impl,
  })).rejects.toMatchObject({ code: "channel_bot_taken", status: 409 });

  await expect(startTelegramBotLink(db, storeA.owner, {
    storeId: storeA.store.id,
    botToken: tokenFor(67002),
    appOrigin: ingress,
    operationKey: randomUUID(),
    provider: shared.impl,
  })).rejects.toMatchObject({ code: "channel_bot_taken", status: 409 });

  gateC.release();
  await expect(oldOp).rejects.toMatchObject({ code: "conflict", status: 409 });
  const [connA] = await db.select().from(channelConnections).where(eq(channelConnections.storeId, storeA.store.id));
  expect(connA?.providerBotId).toBe("67003");
  const [claimOld] = await db.select().from(providerBotClaims).where(eq(providerBotClaims.providerBotId, "67002"));
  expect(claimOld).toMatchObject({ phase: "uncertain", unresolvedExternalEffect: true });

  // Scenario D: Merchant link 67004 pauses in setWebhook, storeA disconnects, Store B attempts cross-role reclaim -> blocked.
  const gateD = deferred();
  shared.hangNextSetWebhook(gateD);
  const pendingMerchant = startNotificationBotLink(db, storeA.owner, {
    storeId: storeA.store.id,
    botToken: tokenFor(67004),
    operationKey: randomUUID(),
    appOrigin: ingress,
    provider: shared.impl,
  });
  await vi.waitFor(() => expect(shared.setWebhookCalls.some((c) => c.token.startsWith("67004:"))).toBe(true));

  await disconnectNotificationBot(db, storeA.owner, {
    storeId: storeA.store.id,
    operationKey: randomUUID(),
  });

  await expect(startTelegramBotLink(db, storeB.owner, {
    storeId: storeB.store.id,
    botToken: tokenFor(67004),
    appOrigin: ingress,
    operationKey: randomUUID(),
    provider: shared.impl,
  })).rejects.toMatchObject({ code: "channel_bot_taken", status: 409 });

  gateD.release();
  await expect(pendingMerchant).rejects.toMatchObject({ code: "conflict", status: 409 });
  const [mBotAfter] = await db.select().from(notificationBots).where(eq(notificationBots.storeId, storeA.store.id));
  expect(mBotAfter?.providerBotId).toBeNull();
  const [claim67004] = await db.select().from(providerBotClaims).where(eq(providerBotClaims.providerBotId, "67004"));
  expect(claim67004).toMatchObject({ phase: "uncertain", unresolvedExternalEffect: true });
});

test("R01 E+F+G: expired leases, ambiguous outcomes, identical retries, and sticky incompatibility protection", async () => {
  const shared = provider();
  const storeA = await fixture(shared);
  const storeB = await fixture(shared);
  const t0 = new Date("2026-12-01T10:00:00Z");

  // Scenario E: Reserve/admit at t0, pause inside setWebhook, advance clock past lease expiry.
  const gateE = deferred();
  shared.hangNextSetWebhook(gateE);
  const opE = randomUUID();
  const pE = startNotificationBotLink(db, storeA.owner, {
    storeId: storeA.store.id,
    botToken: tokenFor(67005),
    operationKey: opE,
    appOrigin: ingress,
    provider: shared.impl,
    now: t0,
  });
  await vi.waitFor(() => expect(shared.setWebhookCalls).toHaveLength(1));

  const pastLease = new Date(t0.getTime() + CLAIM_IN_FLIGHT_LEASE_MS + 5_000);
  // Even after lease expiry, incompatible store or new incompatible secret/operation is blocked.
  await expect(startNotificationBotLink(db, storeB.owner, {
    storeId: storeB.store.id,
    botToken: tokenFor(67005),
    operationKey: randomUUID(),
    appOrigin: ingress,
    provider: shared.impl,
    now: pastLease,
  })).rejects.toMatchObject({ code: "notification_bot_taken", status: 409 });

  await expect(startNotificationBotLink(db, storeA.owner, {
    storeId: storeA.store.id,
    botToken: tokenFor(67005),
    operationKey: randomUUID(),
    appOrigin: ingress,
    provider: shared.impl,
    now: pastLease,
  })).rejects.toMatchObject({ code: "notification_bot_taken", status: 409 });

  gateE.release();
  await expect(pE).resolves.toMatchObject({ botUsername: "fixture_bot" });

  // Scenarios F + G: Ambiguous setWebhook outcome, identical retry succeeds while older request settles,
  // and unresolved_external_effect stays sticky so new incompatible secret/store remains blocked.
  const storeC = await fixture(shared);
  const opFG = randomUUID();
  const gateFG = deferred();
  shared.hangNextSetWebhook(gateFG);
  shared.failNextSetWebhook(new TelegramProviderError("ambiguous"));
  const timedOutAttempt = startTelegramBotLink(db, storeC.owner, {
    storeId: storeC.store.id,
    botToken: tokenFor(67006),
    appOrigin: ingress,
    operationKey: opFG,
    provider: shared.impl,
    now: t0,
  });
  await vi.waitFor(() => expect(shared.setWebhookCalls).toHaveLength(2));
  gateFG.release();
  await expect(timedOutAttempt).rejects.toMatchObject({ code: "channel_provider_error", status: 502 });

  const [uncertainClaim] = await db.select().from(providerBotClaims).where(eq(providerBotClaims.providerBotId, "67006"));
  expect(uncertainClaim).toMatchObject({ phase: "uncertain", unresolvedExternalEffect: true });

  // Identical same-operation retry succeeds with exact same webhookUrl and secretToken.
  const identicalRetry = await startTelegramBotLink(db, storeC.owner, {
    storeId: storeC.store.id,
    botToken: tokenFor(67006),
    appOrigin: ingress,
    operationKey: opFG,
    provider: shared.impl,
    now: pastLease,
  });
  expect(identicalRetry.deepLink).toBeTruthy();
  const [connC] = await db.select().from(channelConnections).where(eq(channelConnections.storeId, storeC.store.id));
  expect(shared.webhookConfigsByBotId.get("67006")).toEqual({
    url: connC!.webhookUrl,
    secretToken: webhookSecretFor(connC!),
    allowWidgetQueries: false,
    dropPendingUpdates: false,
  });

  // Scenario G: Successful identical retry MUST NOT clear unresolvedExternalEffect!
  const [afterRetryClaim] = await db.select().from(providerBotClaims).where(eq(providerBotClaims.providerBotId, "67006"));
  expect(afterRetryClaim).toMatchObject({ phase: "completed", unresolvedExternalEffect: true });

  // A new incompatible operation changing the secret on the same store is rejected fail-closed!
  await expect(startTelegramBotLink(db, storeC.owner, {
    storeId: storeC.store.id,
    botToken: tokenFor(67006),
    appOrigin: ingress,
    operationKey: randomUUID(),
    provider: shared.impl,
    now: new Date(pastLease.getTime() + 1_000),
  })).rejects.toMatchObject({ code: "channel_bot_taken", status: 409 });

  // Even after storeC disconnects, another store cannot hijack 67006 because sticky uncertainty stays durable.
  await disconnectStorefrontBot(
    db,
    storeC.owner,
    storeC.store.id,
    new Date(pastLease.getTime() + 1_500),
  );
  await expect(startTelegramBotLink(db, storeB.owner, {
    storeId: storeB.store.id,
    botToken: tokenFor(67006),
    appOrigin: ingress,
    operationKey: randomUUID(),
    provider: shared.impl,
    now: new Date(pastLease.getTime() + 2_000),
  })).rejects.toMatchObject({ code: "channel_bot_taken", status: 409 });
});

test("R04 I+R01 L+O: concurrent managed refresh stale credential fence, crash recovery, and definitive same-bot recovery", async () => {
  // Scenario I: Concurrent refreshes and stale credential completion fence.
  const f = await fixture();
  const botId = 67007;
  const { attemptId } = await provisionMerchantChild(f, botId);
  await provisionManagedBot(db, {
    ...f.request("merchant"), attemptId, provider: f.p.impl, managerProvider: f.managerProvider,
  });
  const bot = (await loadNotificationBot(db, f.store.id))!;
  await handleNotificationBotWebhook(db, {
    provider: f.p.impl,
    botId: bot.id, secretHeader: notificationBotWebhookSecret(bot),
    rawBody: childStartUpdate(42, challenge((await currentAttempt(f)).deepLink)),
  });
  await confirmNotificationBotLink(db, f.owner, {
    storeId: f.store.id, botId: bot.id, attemptId: (await currentAttempt(f)).id, operationKey: randomUUID(),
  });

  const refresh1Gate = deferred();
  const t1 = new Date("2026-12-01T11:00:00Z");
  f.managerProvider.getManagedBotToken.mockResolvedValueOnce(tokenFor(botId, "R"));
  f.p.hangNextSetWebhook(refresh1Gate);
  const refresh1 = f.event("merchant", {
    managed_bot: { user: { id: 42, is_bot: false }, bot: { id: botId, is_bot: true } },
  }, { now: t1 });
  await vi.waitFor(() => expect(f.p.setWebhookCalls).toHaveLength(2));

  // Refresh 2 within active lease is blocked before issuing a competing setWebhook.
  f.managerProvider.getManagedBotToken.mockResolvedValueOnce(tokenFor(botId, "S"));
  await expect(f.event("merchant", {
    managed_bot: { user: { id: 42, is_bot: false }, bot: { id: botId, is_bot: true } },
  }, { now: t1 })).rejects.toMatchObject({ code: "conflict", status: 409 });
  expect(f.p.setWebhookCalls).toHaveLength(2);

  // Even after Refresh 1 lease expires and Refresh 2 supersedes with token T2 ("S"),
  // Refresh 1 resolving late MUST NOT overwrite "S" back to "R"!
  const t2 = new Date(t1.getTime() + CLAIM_IN_FLIGHT_LEASE_MS + 1_000);
  f.managerProvider.getManagedBotToken.mockResolvedValueOnce(tokenFor(botId, "S"));
  await expect(f.event("merchant", {
    managed_bot: { user: { id: 42, is_bot: false }, bot: { id: botId, is_bot: true } },
  }, { now: t2 })).resolves.toBeUndefined();
  const [afterRefresh2] = await db.select().from(notificationBots).where(eq(notificationBots.id, bot.id));
  const cipherAfterR2 = afterRefresh2?.botTokenCiphertext;

  refresh1Gate.release();
  await expect(refresh1).resolves.toBeUndefined();
  const [afterStaleR1] = await db.select().from(notificationBots).where(eq(notificationBots.id, bot.id));
  expect(afterStaleR1?.botTokenCiphertext).toBe(cipherAfterR2);

  // Scenario L: Interrupted pre-mutation reservation and expired mutating crash recover deterministically.
  const fL = await fixture();
  const opL = randomUUID();
  fL.p.impl.getWebhookUrl = vi.fn<TelegramProvider["getWebhookUrl"]>(async () => {
    throw new TelegramProviderError("provider_unavailable");
  });
  await expect(startTelegramBotLink(db, fL.owner, {
    storeId: fL.store.id,
    botToken: tokenFor(67008),
    appOrigin: ingress,
    operationKey: opL,
    provider: fL.p.impl,
  })).rejects.toMatchObject({ code: "channel_provider_error", status: 502 });
  expect(fL.p.setWebhookCalls).toHaveLength(0);
  // Pre-mutation failure released the clean reservation.
  expect(await db.select().from(providerBotClaims).where(eq(providerBotClaims.providerBotId, "67008"))).toHaveLength(0);

  // Scenario O: Definite pre-effect HTTP 4xx rejection followed by authorized same-bot recovery with fresh secret.
  const fO = await fixture();
  fO.p.failNextSetWebhook(new TelegramProviderError("provider_rejected"));
  await expect(startTelegramBotLink(db, fO.owner, {
    storeId: fO.store.id,
    botToken: tokenFor(67009),
    appOrigin: ingress,
    operationKey: randomUUID(),
    provider: fO.p.impl,
  })).rejects.toMatchObject({ code: "channel_provider_error", status: 502 });
  const [afterReject] = await db.select().from(providerBotClaims).where(eq(providerBotClaims.providerBotId, "67009"));
  expect(afterReject).toMatchObject({ phase: "reserved", unresolvedExternalEffect: false });

  // Clean recovery with a fresh operation key and new webhook secret succeeds because no external effect occurred.
  const recoveredO = await startTelegramBotLink(db, fO.owner, {
    storeId: fO.store.id,
    botToken: tokenFor(67009),
    appOrigin: ingress,
    operationKey: randomUUID(),
    provider: fO.p.impl,
  });
  expect(recoveredO.deepLink).toBeTruthy();
  const [connO] = await db.select().from(channelConnections).where(eq(channelConnections.storeId, fO.store.id));
  expect(fO.p.webhookConfigsByBotId.get("67009")).toEqual({
    url: connO!.webhookUrl,
    secretToken: webhookSecretFor(connO!),
    allowWidgetQueries: false,
    dropPendingUpdates: false,
  });
});

test("R02 N: three overlapping tests with equal timestamps complete out of order without regressing status, and legacy replay returns testedAt null", async () => {
  const f = await fixture();
  await linkManualMerchantBot(f, tokenFor(67010));
  const equalNow = new Date(Date.now() + 1_000);

  const gate1 = deferred();
  const gate2 = deferred();
  const gate3 = deferred();

  const op1 = randomUUID();
  const op2 = randomUUID();
  const op3 = randomUUID();

  // Schedule 3 overlapping sendMessage calls all sharing the exact same wall-clock `equalNow`:
  // op1 & op2 will fail late; op3 finishes first and succeeds.
  f.p.failNextSend(new TelegramProviderError("provider_rejected"));
  f.p.hangNextSend(gate1);
  const p1 = testNotificationBot(db, f.owner, {
    storeId: f.store.id, operationKey: op1, provider: f.p.impl, now: equalNow,
  });
  await vi.waitFor(() => expect(f.p.sendCalls).toHaveLength(1));

  f.p.failNextSend(new TelegramProviderError("ambiguous"));
  f.p.hangNextSend(gate2);
  const p2 = testNotificationBot(db, f.owner, {
    storeId: f.store.id, operationKey: op2, provider: f.p.impl, now: equalNow,
  });
  await vi.waitFor(() => expect(f.p.sendCalls).toHaveLength(2));

  f.p.hangNextSend(gate3);
  const p3 = testNotificationBot(db, f.owner, {
    storeId: f.store.id, operationKey: op3, provider: f.p.impl, now: equalNow,
  });
  await vi.waitFor(() => expect(f.p.sendCalls).toHaveLength(3));

  // Complete newest op3 first -> sent.
  gate3.release();
  await expect(p3).resolves.toMatchObject({ status: "sent", testedAt: equalNow });

  // Now complete delayed older op1 (rejected) and op2 (ambiguous) out of order.
  gate1.release();
  await expect(p1).resolves.toMatchObject({ status: "failed" });
  gate2.release();
  await expect(p2).resolves.toMatchObject({ status: "unknown" });

  // Latest test evidence (op3 sent) MUST remain intact on both row and recipient gate!
  const [botRow] = await db.select().from(notificationBots).where(eq(notificationBots.storeId, f.store.id));
  expect(botRow?.lastTestStatus).toBe("sent");
  expect(botRow?.lastTestAt?.toISOString()).toBe(equalNow.toISOString());
  const recipient = await db.transaction((tx) =>
    loadMerchantNotificationRecipient(tx, {
      storeId: f.store.id,
      botId: botRow!.id,
      generation: botRow!.generation,
      purpose: "deliver",
    }),
  );
  expect(recipient).toMatchObject({ botId: botRow!.id, generation: botRow!.generation });

  // Legacy operation replay without persisted testedAt must return testedAt: null rather than fabricating a timestamp.
  const legacyKey = randomUUID();
  await db.insert(operationKeys).values({
    actorUserId: f.owner.userId,
    operation: `notifications.bot.test:${f.store.id}`,
    key: legacyKey,
    result: {
      status: "sent",
      errorCode: null,
    },
  });
  const legacyReplay = await testNotificationBot(db, f.owner, {
    storeId: f.store.id,
    operationKey: legacyKey,
    provider: f.p.impl,
    now: new Date(equalNow.getTime() + 5_000),
  });
  expect(legacyReplay).toEqual({
    status: "sent",
    errorCode: null,
    testedAt: null,
    replayed: true,
  });
});

test("R3-1: cleanup lock order (target row before claim) avoids deadlocks under concurrent disconnect or rewrite", async () => {
  const f = await fixture();
  const botId = "67101";
  const token = tokenFor(Number(botId));

  // Case A: Cleanup (`getWebhookUrl` failure -> `releaseReservedClaimBeforeMutation`) acquires
  // `channel_connections` -> `provider_bot_claims` concurrently with a disconnect transaction
  // holding `channel_connections` -> `provider_bot_claims` via controlled transaction barriers.
  const preflightEntered = deferred();
  const holdCleanup = deferred();
  f.p.impl.getWebhookUrl = vi.fn<TelegramProvider["getWebhookUrl"]>(async () => {
    preflightEntered.release();
    await holdCleanup.promise;
    throw new TelegramProviderError("provider_unavailable");
  });

  const linkPromise = startTelegramBotLink(db, f.owner, {
    storeId: f.store.id,
    botToken: token,
    appOrigin: ingress,
    operationKey: randomUUID(),
    provider: f.p.impl,
  });
  await preflightEntered.promise;

  // Verify reservation exists before preflight fails.
  const [reservedBefore] = await db
    .select()
    .from(providerBotClaims)
    .where(eq(providerBotClaims.providerBotId, botId));
  expect(reservedBefore).toMatchObject({
    storeId: f.store.id,
    role: "storefront",
    phase: "reserved",
    unresolvedExternalEffect: false,
  });

  // Start concurrent disconnect holding channel_connections FOR UPDATE before touching provider_bot_claims.
  const targetLocked = deferred();
  const allowDisconnectProceed = deferred();
  const disconnectPromise = db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(channelConnections)
      .where(eq(channelConnections.storeId, f.store.id))
      .for("update")
      .limit(1);
    targetLocked.release();
    await allowDisconnectProceed.promise;
    const [claim] = await tx
      .select()
      .from(providerBotClaims)
      .where(eq(providerBotClaims.providerBotId, botId))
      .for("update")
      .limit(1);
    if (claim) {
      await tx.delete(providerBotClaims).where(eq(providerBotClaims.providerBotId, botId));
    }
    await tx
      .update(channelConnections)
      .set({
        status: "suspended",
        providerBotId: null,
        botUsername: null,
        webhookSecretHash: "revoked_barrier_hash",
      })
      .where(eq(channelConnections.id, row!.id));
  });

  await targetLocked.promise;
  // Trigger cleanup while disconnect already holds the target connection row lock.
  // With target-row-before-claim order, cleanup blocks cleanly behind disconnect on `channel_connections`
  // instead of locking `provider_bot_claims` first and deadlocking.
  holdCleanup.release();
  // Give the event loop a tick so cleanup waits on the row lock before disconnect proceeds to `provider_bot_claims`.
  await new Promise((res) => setTimeout(res, 25));
  allowDisconnectProceed.release();

  await expect(disconnectPromise).resolves.toBeUndefined();
  await expect(linkPromise).rejects.toMatchObject({ code: "channel_provider_error", status: 502 });
  expect(f.p.setWebhookCalls).toHaveLength(0);

  const [finalConn] = await db.select().from(channelConnections).where(eq(channelConnections.storeId, f.store.id));
  expect(finalConn).toMatchObject({
    status: "suspended",
    providerBotId: null,
    webhookSecretHash: "revoked_barrier_hash",
  });
  expect(await db.select().from(providerBotClaims).where(eq(providerBotClaims.providerBotId, botId))).toHaveLength(0);

  // Case B: Merchant role concurrent `releaseReservedClaimBeforeMutation` vs actual `disconnectNotificationBot`
  // with zero deadlocks and zero setWebhook calls.
  const f2 = await fixture();
  const botId2 = "67102";
  const token2 = tokenFor(Number(botId2));
  const preflight2 = deferred();
  const hold2 = deferred();
  f2.p.impl.getWebhookUrl = vi.fn<TelegramProvider["getWebhookUrl"]>(async () => {
    preflight2.release();
    await hold2.promise;
    throw new TelegramProviderError("provider_rejected");
  });
  const merchantLinkPromise = startNotificationBotLink(db, f2.owner, {
    storeId: f2.store.id,
    botToken: token2,
    operationKey: randomUUID(),
    appOrigin: ingress,
    provider: f2.p.impl,
  });
  await preflight2.promise;

  hold2.release();
  const merchantDisconnectPromise = disconnectNotificationBot(db, f2.owner, {
    storeId: f2.store.id,
    operationKey: randomUUID(),
  });
  const [linkResult, discResult] = await Promise.allSettled([merchantLinkPromise, merchantDisconnectPromise]);
  expect(linkResult.status).toBe("rejected");
  expect(discResult.status).toBe("fulfilled");
  expect(f2.p.setWebhookCalls).toHaveLength(0);
  const [mBotFinal] = await db.select().from(notificationBots).where(eq(notificationBots.storeId, f2.store.id));
  expect(mBotFinal).toMatchObject({ status: "revoked", providerBotId: null });
  expect(await db.select().from(providerBotClaims).where(eq(providerBotClaims.providerBotId, botId2))).toHaveLength(0);
});

test("R3-2: exact-config same-bot recovery reuses existing webhook secret when evidenced while rejecting fresh-secret relinks", async () => {
  const f = await fixture();
  const botId = 67103;
  const t0 = new Date();

  const { attemptId, username } = await provisionMerchantChild(f, botId, t0);
  const gateAmbig = deferred();
  f.p.hangNextSetWebhook(gateAmbig);
  f.p.failNextSetWebhook(new TelegramProviderError("ambiguous"));
  const initial = provisionManagedBot(db, {
    ...f.request("merchant"),
    attemptId,
    provider: f.p.impl,
    managerProvider: f.managerProvider,
    now: t0,
  });
  await vi.waitFor(() => expect(f.p.setWebhookCalls).toHaveLength(1));
  gateAmbig.release();
  await expect(initial).rejects.toMatchObject({ code: "notification_provider_error", status: 502 });

  const [linkingBefore] = await db.select().from(notificationBots).where(eq(notificationBots.storeId, f.store.id));
  const [claimBefore] = await db.select().from(providerBotClaims).where(eq(providerBotClaims.providerBotId, String(botId)));
  expect(claimBefore).toMatchObject({ phase: "uncertain", unresolvedExternalEffect: true });

  // Generic relink generating a fresh secret MUST fail closed while unresolvedExternalEffect = true.
  await expect(startNotificationBotLink(db, f.owner, {
    storeId: f.store.id,
    botToken: tokenFor(botId),
    operationKey: randomUUID(),
    appOrigin: ingress,
    provider: f.p.impl,
    now: new Date(t0.getTime() + 1_000),
  })).rejects.toMatchObject({ code: "notification_bot_taken", status: 409 });

  // Renewed proof via provisionManagedBot (after attempt expiry) performs exact-config same-bot recovery:
  // reuses existing webhookUrl + webhookSecretHash + webhookSecretCiphertext and succeeds!
  const recoveredAt = new Date(t0.getTime() + 20 * 60_000);
  const recovered = await provisionManagedBot(db, {
    ...f.request("merchant"),
    attemptId,
    provider: f.p.impl,
    managerProvider: f.managerProvider,
    now: recoveredAt,
  });
  expect(recovered?.deepLink).toContain(`https://t.me/${username}?`);

  const [linkingAfter] = await db.select().from(notificationBots).where(eq(notificationBots.storeId, f.store.id));
  expect(linkingAfter?.webhookSecretHash).toBe(linkingBefore?.webhookSecretHash);
  expect(linkingAfter?.webhookUrl).toBe(linkingBefore?.webhookUrl);
  expect(f.p.webhookConfigsByBotId.get(String(botId))).toEqual({
    url: linkingBefore!.webhookUrl,
    secretToken: notificationBotWebhookSecret(linkingBefore!),
    allowWidgetQueries: false,
    dropPendingUpdates: false,
  });

  // Sticky uncertainty stays true across exact-config recovery!
  const [claimAfter] = await db.select().from(providerBotClaims).where(eq(providerBotClaims.providerBotId, String(botId)));
  expect(claimAfter).toMatchObject({ phase: "completed", unresolvedExternalEffect: true });
});
