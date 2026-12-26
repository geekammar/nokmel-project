import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";
import {
  channelConnections, managedBotAttempts, managedBotEnrollments, memberships, notificationBots, stores, users,
} from "@/db/schema";
import type { Database } from "@/db/types";
import {
  createTelegramProvider, handleManagedBotWebhook, handleNotificationBotWebhook, handleTelegramWebhook, managedBotAttempt,
} from "@/modules/channels";
import { permitsStagingChildIngress, stagingChildProof } from "@/modules/channels/staging-managed-proof";
import { hashChannelSecret } from "@/modules/channels/secret-box";
import { allowsStagingManagedOwner, stagingManagedEnrollment } from "@/shared/staging-managed";
import type { Principal } from "@/modules/identity";
import type { ManagedBotPurpose } from "@/modules/channels/managed-bot-config";
import type { TelegramManagerProvider, TelegramProvider } from "@/modules/channels/telegram-provider";
import { createDisposableDatabase, openDatabase, type DisposableDatabase } from "./support";

const app = "https://nokmel-rnd02c-staging.onrender.com";
const secrets = { storefront: "S".repeat(43), merchant: "M".repeat(43) };
const managers = { storefront: `9140192605:${"A".repeat(35)}`, merchant: `9114498103:${"B".repeat(35)}` };
let disposable: DisposableDatabase;
let db: Database;
let close: () => Promise<void>;
let updateId = 0;

beforeAll(async () => {
  disposable = await createDisposableDatabase("staging_telegram_direct");
  ({ db, close } = openDatabase(disposable.url));
});
afterAll(async () => {
  await close?.();
  await disposable?.drop();
});
afterEach(() => vi.unstubAllEnvs());

async function user(): Promise<Principal> {
  const email = `${randomUUID()}@example.test`;
  const [row] = await db.insert(users).values({ email, passwordHash: "fixture" }).returning();
  return { userId: row.id, email, isPlatformAdmin: false, sessionId: randomUUID(),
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

async function fixture() {
  const owner = await user();
  const member = await user();
  const [store] = await db.insert(stores).values({ name: "Direct QA", createdBy: owner.userId }).returning();
  await db.insert(managedBotEnrollments).values({
    storeId: store.id, ownerId: owner.userId, status: "active", telegramUserId: "42",
    approvedBy: owner.userId, approvedAt: new Date(), reviewedAt: new Date(),
  });
  await db.insert(memberships).values([
    { storeId: store.id, userId: owner.userId, role: "owner" },
    { storeId: store.id, userId: member.userId, role: "member" },
  ]);
  stubDirectStage(store.id, owner.userId);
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
    getManagedBotToken: vi.fn(async ({ botId }: { token: string; botId: string }) => `${botId}:${"C".repeat(35)}`),
  };
  const event = (
    purpose: ManagedBotPurpose,
    payload: object,
    options?: { secret?: string; updateId?: number },
  ) => handleManagedBotWebhook(db, {
    purpose, managerProvider, provider, secretHeader: options?.secret ?? secrets[purpose],
    rawBody: Buffer.from(JSON.stringify({ update_id: options?.updateId ?? ++updateId, ...payload })),
  });
  const request = (purpose: ManagedBotPurpose) => ({ storeId: store.id, owner, purpose });
  return { owner, member, store, botNames, provider, managerProvider, event, request };
}

test("the direct-test Stage scope resolves only with the pinned store and owner", async () => {
  const f = await fixture();
  expect(stagingManagedEnrollment()?.mode).toBe("direct-test");
  expect(allowsStagingManagedOwner(f.store.id, f.owner.userId)).toBe(true);
  expect(allowsStagingManagedOwner(f.store.id, f.member.userId)).toBe(false);
  const other = await user();
  expect(allowsStagingManagedOwner(f.store.id, other.userId)).toBe(false);
});

test("manager webhook rejects wrong, short and cross-purpose secrets in direct mode", async () => {
  const f = await fixture();
  const attempt = (await managedBotAttempt(db, { ...f.request("storefront"), start: true }))!;
  const start = { message: message(42, { text: `/start ${challenge(attempt.managerLink)}` }) };
  await expect(f.event("storefront", start, { secret: secrets.merchant }))
    .rejects.toMatchObject({ code: "webhook_unauthorized", status: 401 });
  await expect(f.event("storefront", start, { secret: "Z".repeat(43) }))
    .rejects.toMatchObject({ code: "webhook_unauthorized", status: 401 });
  await expect(f.event("storefront", start, { secret: "Z".repeat(10) }))
    .rejects.toMatchObject({ code: "webhook_unauthorized", status: 401 });
  await f.event("storefront", start);
  expect(f.managerProvider.requestManagedBot).toHaveBeenCalledOnce();
});

test("duplicate manager updates stay idempotent under direct ingress", async () => {
  const f = await fixture();
  const attempt = (await managedBotAttempt(db, { ...f.request("storefront"), start: true }))!;
  const start = { update_id: 500, message: message(42, { text: `/start ${challenge(attempt.managerLink)}` }) };
  await f.event("storefront", start);
  await f.event("storefront", start);
  expect(f.managerProvider.requestManagedBot).toHaveBeenCalledOnce();
  const username = f.managerProvider.requestManagedBot.mock.calls[0][0].suggestedUsername;
  const created = { message: message(42, { managed_bot_created: { bot: { id: 41011, is_bot: true, username } } }) };
  await f.event("storefront", created);
  await f.event("storefront", created);
  expect(f.provider.sendMessage).toHaveBeenCalledTimes(1);
});

test("storefront child webhook verifies the bound secret before any processing", async () => {
  const f = await fixture();
  const childSecret = "c".repeat(43);
  const [connection] = await db.insert(channelConnections).values({
    storeId: f.store.id, provider: "telegram", status: "linking", providerBotId: "41001",
    botTokenCiphertext: "fixture-token", webhookSecretHash: hashChannelSecret(childSecret),
    webhookSecretCiphertext: "fixture-secret", webhookUrl: `${app}/api/channels/telegram/${randomUUID()}/webhook`,
    linkedByUserId: f.owner.userId,
  }).returning();
  const payload = { update_id: ++updateId, message: message(77, { text: "hi" }) };
  const rawBody = Buffer.from(JSON.stringify(payload));
  await expect(handleTelegramWebhook(db, {
    connectionId: connection.id, secretHeader: "Z".repeat(43), rawBody, provider: f.provider, appOrigin: app,
  })).rejects.toMatchObject({ code: "webhook_unauthorized", status: 401 });
  // Correct secret but no proven attempt/enrollment: ignored, not processed.
  expect(await handleTelegramWebhook(db, {
    connectionId: connection.id, secretHeader: childSecret, rawBody, provider: f.provider, appOrigin: app,
  })).toBe("ignored");
});

test("merchant child webhook rejects wrong secrets and unproven bindings", async () => {
  const f = await fixture();
  const childSecret = "c".repeat(43);
  const [bot] = await db.insert(notificationBots).values({
    storeId: f.store.id, provider: "telegram", status: "linking", providerBotId: "42001",
    botTokenCiphertext: "fixture-token", webhookSecretHash: hashChannelSecret(childSecret),
    webhookSecretCiphertext: "fixture-secret", webhookUrl: `${app}/api/channels/notification/telegram/${randomUUID()}/webhook`,
    createdByUserId: f.owner.userId,
  }).returning();
  const payload = { update_id: ++updateId, message: message(42, { text: "hi" }) };
  const rawBody = Buffer.from(JSON.stringify(payload));
  await expect(handleNotificationBotWebhook(db, {
    botId: bot.id, secretHeader: "Z".repeat(43), rawBody, provider: f.provider,
  })).rejects.toMatchObject({ code: "webhook_unauthorized", status: 401 });
  expect(await handleNotificationBotWebhook(db, {
    botId: bot.id, secretHeader: childSecret, rawBody, provider: f.provider,
  })).toBe("ignored");
});

test("child ingress requires the exact proven attempt, active enrollment and pinned actor", async () => {
  const f = await fixture();
  const now = new Date();
  const childBotId = "41002";
  const rowId = randomUUID();
  const webhookUrl = `${app}/api/channels/telegram/${rowId}/webhook`;
  await db.insert(managedBotAttempts).values({
    storeId: f.store.id, ownerId: f.owner.userId, purpose: "storefront",
    managerBotId: managers.storefront.split(":")[0], suggestedUsername: "direct_sf_a_bot",
    challengeHash: "direct-ch-a", telegramUserId: "42", childBotId,
    createdAt: now, expiresAt: new Date(now.getTime() + 5 * 60_000),
  });
  const input = { purpose: "storefront" as const, botId: childBotId, botUsername: "direct_sf_a_bot", rowId, storeId: f.store.id,
    webhookUrl, linking: true, userId: "42" };
  expect(await permitsStagingChildIngress(db, input)).toBe(true);
  expect(await permitsStagingChildIngress(db, { ...input, botUsername: "Nokmelnotif_BOT" })).toBe(false);
  expect(await permitsStagingChildIngress(db, { ...input, botId: "9140192605" })).toBe(false);
  expect(await permitsStagingChildIngress(db, { ...input, userId: "99" })).toBe(false);
  expect(await permitsStagingChildIngress(db, { ...input, userId: "77" })).toBe(false);
  expect(await permitsStagingChildIngress(db, { ...input, webhookUrl: "https://elsewhere.example.test/x" })).toBe(false);
  expect(await permitsStagingChildIngress(db, { ...input, purpose: "merchant" })).toBe(false);
  expect(await stagingChildProof(db, "storefront", childBotId, f.store.id)).toBe(true);
  // Revoking the enrollment removes the proof immediately.
  await db.update(managedBotEnrollments).set({ status: "revoked", revokedAt: now })
    .where(eq(managedBotEnrollments.storeId, f.store.id));
  expect(await permitsStagingChildIngress(db, input)).toBe(false);
  expect(await stagingChildProof(db, "storefront", childBotId, f.store.id)).toBe(false);
});

test("cross-store and cross-tenant rejection under the direct store/owner pins", async () => {
  const f = await fixture();
  const other = await fixture();
  stubDirectStage(f.store.id, f.owner.userId);
  expect(allowsStagingManagedOwner(f.store.id, f.owner.userId)).toBe(true);
  expect(allowsStagingManagedOwner(other.store.id, other.owner.userId)).toBe(false);
  // Even an enrolled store outside the pinned pair cannot start managed work.
  await expect(managedBotAttempt(db, { ...other.request("storefront"), start: true }))
    .rejects.toMatchObject({ status: 403 });
  await expect(managedBotAttempt(db, { ...other.request("storefront"), owner: f.owner, start: true }))
    .rejects.toMatchObject({ status: 403 });

  // A duplicate child bot ID across stores stays ambiguous and fails closed.
  const now = new Date();
  const botId = "41003";
  const managerBotId = managers.storefront.split(":")[0];
  await db.execute(sql`drop index if exists "managed_bot_attempts_child_unique"`);
  try {
    await db.insert(managedBotAttempts).values([
      { storeId: f.store.id, ownerId: f.owner.userId, purpose: "storefront", managerBotId,
        suggestedUsername: "direct_dup_a_bot", challengeHash: "direct-dup-a", telegramUserId: "42",
        childBotId: botId, createdAt: now, expiresAt: new Date(now.getTime() + 60_000) },
      { storeId: other.store.id, ownerId: other.owner.userId, purpose: "storefront", managerBotId,
        suggestedUsername: "direct_dup_b_bot", challengeHash: "direct-dup-b", telegramUserId: "42",
        childBotId: botId, createdAt: now, expiresAt: new Date(now.getTime() + 60_000) },
    ]);
    expect(await stagingChildProof(db, "storefront", botId, f.store.id)).toBe(true);
    expect(await stagingChildProof(db, "storefront", botId, other.store.id)).toBe(false);
    expect(await stagingChildProof(db, "storefront", botId)).toBe(false);
    expect(await stagingChildProof(db, "storefront", botId, randomUUID())).toBe(false);
  } finally {
    await db.execute(sql`delete from managed_bot_attempts where child_bot_id = ${botId}`);
    await db.execute(sql`create unique index if not exists "managed_bot_attempts_child_unique" on "managed_bot_attempts" (child_bot_id)`);
  }
});

function useDiscovery() {
  vi.stubEnv("NOKMEL_STAGING_TELEGRAM_INGRESS_MODE", "discovery");
  for (const key of ["NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_APPROVED", "NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_APPROVED_AT",
    "NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_EXPIRES_AT", "NOKMEL_STAGING_MANAGED_STORE_ID", "NOKMEL_STAGING_MANAGED_OWNER_ID",
    "NOKMEL_STAGING_MANAGED_OWNER_TELEGRAM_ID", "NOKMEL_STAGING_MANAGED_BUYER_TELEGRAM_ID",
    "NOKMEL_STAGING_CONTROLLED_COD_PERMIT_ID", "NOKMEL_STAGING_TELEGRAM_EDGE_SECRET"]) vi.stubEnv(key, undefined);
}

test("discovery uses independent owner challenge bindings and admits public storefront buyers only", async () => {
  const f = await fixture();
  const other = await fixture();
  useDiscovery();
  await db.update(managedBotEnrollments).set({telegramUserId: null}).where(eq(managedBotEnrollments.storeId, other.store.id));
  const first = (await managedBotAttempt(db, {...f.request("storefront"), start: true}))!;
  const second = (await managedBotAttempt(db, {...other.request("merchant"), start: true}))!;
  await expect(managedBotAttempt(db, {...other.request("merchant"), owner: f.owner, start: true})).rejects.toMatchObject({status: 403});
  await f.event("storefront", {message: message(42, {text: `/start ${challenge(first.managerLink)}`})});
  await other.event("merchant", {message: message(43, {text: `/start ${challenge(second.managerLink)}`})});
  expect(f.managerProvider.requestManagedBot).toHaveBeenCalledOnce();
  expect(other.managerProvider.requestManagedBot).toHaveBeenCalledOnce();
  await db.update(managedBotAttempts).set({childBotId: "51001"}).where(eq(managedBotAttempts.id, first.id));
  await db.update(managedBotAttempts).set({childBotId: "51002"}).where(eq(managedBotAttempts.id, second.id));
  const rowId = randomUUID();
  const input = {purpose: "storefront" as const, botId: "51001", botUsername: null, rowId, storeId: f.store.id,
    webhookUrl: `${app}/api/channels/telegram/${rowId}/webhook`, linking: false, userId: "999"};
  expect(await permitsStagingChildIngress(db, input)).toBe(true);
  expect(await permitsStagingChildIngress(db, {...input, linking: true})).toBe(false);
  expect(await permitsStagingChildIngress(db, {...input, storeId: other.store.id})).toBe(false);
  const assistant = {...input, purpose: "merchant" as const, botId: "51002", storeId: other.store.id,
    webhookUrl: `${app}/api/channels/notification/telegram/${rowId}/webhook`};
  expect(await permitsStagingChildIngress(db, assistant)).toBe(false);
  expect(await permitsStagingChildIngress(db, {...assistant, userId: "43"})).toBe(true);
  await db.update(managedBotEnrollments).set({status: "revoked", revokedAt: new Date()}).where(eq(managedBotEnrollments.storeId, f.store.id));
  expect(await permitsStagingChildIngress(db, input)).toBe(false);
});
