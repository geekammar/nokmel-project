import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import {
  channelConnections, managedBotAttempts, memberships, notificationBotAttempts,
  notificationBots, notificationTargets, operationKeys, stores, users,
} from "@/db/schema";
import type { Database } from "@/db/types";
import {
  confirmNotificationBotLink, createTelegramProvider, disconnectNotificationBot, getNotificationBotStatus,
  handleManagedBotWebhook, handleNotificationBotWebhook,
  loadNotificationBot, managedBotAttempt, notificationBotWebhookSecret, provisionManagedBot,
  rotateNotificationBot, startNotificationBotLink, startTelegramBotLink, testNotificationBot,
  TelegramProviderError, type TelegramProvider,
} from "@/modules/channels";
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
  vi.stubEnv("TELEGRAM_STOREFRONT_MANAGER_TOKEN", managers.storefront);
  vi.stubEnv("TELEGRAM_MERCHANT_MANAGER_TOKEN", managers.merchant);
  vi.stubEnv("TELEGRAM_STOREFRONT_MANAGER_WEBHOOK_SECRET", secrets.storefront);
  vi.stubEnv("TELEGRAM_MERCHANT_MANAGER_WEBHOOK_SECRET", secrets.merchant);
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
  const externalWebhooks = new Map<string, string>();
  const setWebhookCalls: { token: string; url: string; secretToken: string }[] = [];
  const sendCalls: { token: string; chatId: string; text: string }[] = [];
  const gates: { kind: "setWebhook" | "send"; gate: Gate }[] = [];
  const hangNext: { setWebhook?: Gate; send?: Gate } = {};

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
    externalWebhooks,
    setWebhookCalls,
    sendCalls,
    hangNextSetWebhook: (gate: Gate) => { hangNext.setWebhook = gate; },
    hangNextSend: (gate: Gate) => { hangNext.send = gate; },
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
        const wait = hold("setWebhook");
        if (wait) await wait;
        webhooksByBotId.set(botIdOf(input.token), { url: input.url, secretToken: input.secretToken });
      }),
      sendMessage: vi.fn<TelegramProvider["sendMessage"]>(async (input) => {
        sendCalls.push({ token: input.token, chatId: input.chatId, text: input.text });
        const wait = hold("send");
        if (wait) await wait;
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

async function fixture() {
  const owner = await user();
  const member = await user();
  const [store] = await db.insert(stores).values({ name: "Lifecycle QA", createdBy: owner.userId }).returning();
  await db.insert(memberships).values([
    { storeId: store.id, userId: owner.userId, role: "owner" },
    { storeId: store.id, userId: member.userId, role: "member" },
  ]);

  const p = provider();
  const managerProvider = {
    setManagerWebhook: vi.fn(async () => undefined),
    requestManagedBot: vi.fn<TelegramManagerProvider["requestManagedBot"]>(async () => ({ messageId: 1 })),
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
  expect(newerSent.testedAt.getTime()).toBeGreaterThan(olderFail.testedAt.getTime());

  const [row] = await db.select().from(notificationBots).where(eq(notificationBots.id, bot.id));
  expect(row?.lastTestStatus).toBe("sent");
  expect(row?.lastTestAt?.getTime()).toBe(newerSent.testedAt.getTime());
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
});
