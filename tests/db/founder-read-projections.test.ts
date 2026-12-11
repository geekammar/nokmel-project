import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "../../src/db/schema";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import {
  administrativeAuditEvents, categories, channelConnections, channelUpdates, inventory, invitations,
  memberships, notificationBots, notificationDeliveryAttempts, notificationEvents, notificationTargets,
  products, productSkus, sessions, stores, users,
} from "../../src/db/schema";
import { appendAdministrativeAudit } from "../../src/modules/administrative-audit";
import { deliverUpdate } from "../../src/modules/channels/deliver";
import { encryptChannelSecret } from "../../src/modules/channels/secret-box";
import { createTelegramProvider } from "../../src/modules/channels/telegram-api";
import { TelegramProviderError } from "../../src/modules/channels/telegram-provider";
import {
  getSupportLite, listAdministrativeAudit, type AdministrativeAuditQuery,
} from "../../src/modules/founder-read-projections";
import { founderRead } from "../../src/modules/founder-read-projections/founder-read";
import { generateOpaqueToken, hashToken, issueSession } from "../../src/modules/identity";
import { seedVerifiedFounder } from "../fixtures/founder-mfa";
import { createDisposableDatabase, openDatabase, type DisposableDatabase } from "./support";

let disposable: DisposableDatabase;
let connection: ReturnType<typeof openDatabase>;
let founderId: string;
let founder: Awaited<ReturnType<typeof seedVerifiedFounder>>;
let merchantToken: string;
let storeId: string;
let otherStoreId: string;

const privateValue = "private-fixture-value";
const phone = "+201001001001";
const address = "Fixture customer street address";
const ages = {
  old: new Date(Date.now() - 72 * 60 * 60 * 1000),
  stale: new Date(Date.now() - 48 * 60 * 60 * 1000),
  recent: new Date(Date.now() - 60 * 1000),
};

beforeAll(async () => {
  disposable = await createDisposableDatabase("founder_reads");
  connection = openDatabase(disposable.url);
  const { db } = connection;
  const [admin, merchant] = await db.insert(users).values([
    { email: "founder@example.test", passwordHash: privateValue, isPlatformAdmin: true },
    { email: "merchant@example.test", passwordHash: privateValue },
  ]).returning({ id: users.id });
  founderId = admin.id;
  founder = await seedVerifiedFounder(db, admin);
  merchantToken = (await issueSession(db, merchant.id)).sessionToken;
  const [store, other] = await db.insert(stores).values([
    {
      name: privateValue, status: "active", nameAr: privateValue, nameEn: privateValue,
      greetingAr: privateValue, greetingEn: privateValue, supportPhone: phone,
      pickupInstructionsEn: address, createdBy: admin.id,
    },
    { name: "Other store", status: "draft", createdBy: admin.id },
  ]).returning({ id: stores.id });
  storeId = store.id;
  otherStoreId = other.id;
  await db.insert(memberships).values({ storeId, userId: merchant.id, role: "owner" });
});

afterAll(async () => {
  await connection?.close();
  await disposable?.drop();
});

test("reads accept an MFA-verified Founder and reject anonymous, merchant and invalid Founder sessions", async () => {
  const { db } = connection;
  expect((await getSupportLite(db, founder.sessionToken, storeId)).storeId).toBe(storeId);
  await expect(listAdministrativeAudit(db, founder.sessionToken, { storeId })).resolves.toMatchObject({ items: [] });

  const variants = [
    { mfaGeneration: null, mfaVerifiedAt: null },
    { mfaGeneration: randomUUID() },
    { expiresAt: ages.recent },
    { revokedAt: ages.recent },
  ];
  const invalidFounderTokens = [];
  for (const variant of variants) {
    const token = generateOpaqueToken();
    await db.insert(sessions).values({
      userId: founderId, tokenHash: hashToken(token), csrfTokenHash: privateValue,
      mfaGeneration: founder.generation, mfaVerifiedAt: ages.recent,
      expiresAt: new Date(Date.now() + 60_000), ...variant,
    });
    invalidFounderTokens.push(token);
  }
  for (const token of [undefined, "", merchantToken, generateOpaqueToken(), ...invalidFounderTokens]) {
    await expect(getSupportLite(db, token, "invalid store")).rejects.toMatchObject({ code: "forbidden", status: 403 });
    await expect(listAdministrativeAudit(db, token, { storeId })).rejects.toMatchObject({ code: "forbidden", status: 403 });
  }
  await expect(getSupportLite(db, founder.sessionToken, "invalid store")).rejects.toMatchObject({ code: "invalid_input", field: "storeId" });
  await expect(getSupportLite(db, founder.sessionToken, randomUUID())).rejects.toMatchObject({ code: "not_found" });
});

test("Support Lite isolates stores, reports only observed evidence, and redacts contact and provider data", async () => {
  const { db } = connection;
  const read = (id = storeId) => getSupportLite(db, founder.sessionToken, id);
  const [category] = await db.insert(categories).values({
    storeId, slug: "fixture", nameAr: privateValue, nameEn: privateValue,
  }).returning({ id: categories.id });
  const [product] = await db.insert(products).values({
    storeId, categoryId: category.id, slug: "fixture", nameAr: privateValue, nameEn: privateValue,
    descriptionEn: address, status: "published", createdBy: founderId,
  }).returning({ id: products.id });
  const [sku] = await db.insert(productSkus).values({
    storeId, productId: product.id, code: "fixture", priceMinor: 100,
  }).returning({ id: productSkus.id });
  await db.insert(inventory).values({ storeId, skuId: sku.id, onHand: 1 });

  const privateBotFields = {
    botTokenCiphertext: privateValue, webhookSecretHash: privateValue,
    webhookSecretCiphertext: privateValue, webhookUrl: `https://fixture.test/${privateValue}`,
    linkedTelegramUserId: "1122334400", linkedTelegramChatId: "1122334499",
    linkedTelegramUsername: "PrivateFixtureBot",
  };
  const [storeBot] = await db.insert(channelConnections).values({
    storeId, providerBotId: "11111", botUsername: "PrivateFixtureBot", linkedByUserId: founderId,
    status: "active", providerVerifiedAt: ages.old, activatedAt: ages.old, ...privateBotFields,
  }).returning({ id: channelConnections.id });
  const [notificationBot] = await db.insert(notificationBots).values({
    storeId, providerBotId: "22222", botUsername: "OtherPrivateFixtureBot", createdByUserId: founderId,
    status: "linking", providerVerifiedAt: ages.recent, ...privateBotFields,
  }).returning({ id: notificationBots.id });
  const notConfigured = {
    connectionStatus: "not_configured", evidenceState: "not_configured", lastObservation: null,
  };
  const network = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("unexpected network probe"));
  try {
    expect(await read(otherStoreId)).toEqual({
      storeId: otherStoreId, lifecycleStatus: "draft", orderIntakeEnabled: true, acceptingNewOrders: false,
      readiness: { storefrontIdentityConfigured: false, hasPublishedCatalogItem: false, hasVerifiedBuyerLink: false },
      storeBot: notConfigured, notificationBot: notConfigured,
    });
    expect(await read()).toEqual({
      storeId, lifecycleStatus: "active", orderIntakeEnabled: true, acceptingNewOrders: true,
      readiness: { storefrontIdentityConfigured: true, hasPublishedCatalogItem: true, hasVerifiedBuyerLink: true },
      storeBot: {
        connectionStatus: "active", evidenceState: "stale",
        lastObservation: { source: "provider_verification", observedAt: ages.old.toISOString(), outcome: "verified_setup", failure: null },
      },
      notificationBot: {
        connectionStatus: "linking", evidenceState: "unknown",
        lastObservation: { source: "provider_verification", observedAt: ages.recent.toISOString(), outcome: "verified_setup", failure: null },
      },
    });

    await db.update(notificationBots).set({ status: "active", providerVerifiedAt: null }).where(eq(notificationBots.id, notificationBot.id));
    expect((await read()).notificationBot).toEqual({ connectionStatus: "active", evidenceState: "unknown", lastObservation: null });
    await db.update(notificationBots).set({
      providerVerifiedAt: ages.old, activatedAt: ages.old, lastTestAt: ages.recent, lastTestStatus: "unknown", lastTestErrorCode: "ambiguous",
    }).where(eq(notificationBots.id, notificationBot.id));
    expect((await read()).notificationBot).toMatchObject({
      evidenceState: "unknown", lastObservation: { source: "notification_test", outcome: "unknown", failure: "ambiguous" },
    });

    const update = {
      storeId, connectionId: storeBot.id, providerBotId: "11111", kind: "browse" as const,
      telegramChatId: privateBotFields.linkedTelegramChatId, paymentOrderId: randomUUID(),
      paymentEvidenceId: randomUUID(), paymentProofFileId: privateValue, notice: address,
    };
    await db.insert(channelUpdates).values([
      { ...update, updateId: 1, status: "processed", receivedAt: ages.stale },
      { ...update, updateId: 2, providerBotId: "previous-bot", status: "processed", receivedAt: ages.recent },
      { ...update, updateId: 3, kind: "link", status: "processed", receivedAt: ages.recent },
    ]);
    expect((await read()).storeBot).toMatchObject({
      evidenceState: "stale", lastObservation: { source: "storefront_update", observedAt: ages.stale.toISOString() },
    });
    await db.insert(channelUpdates).values({
      ...update, updateId: 4, receivedAt: ages.recent, status: "failed", lastErrorCode: `${privateValue} ${phone}`,
    });
    await db.update(notificationBots).set({ lastTestStatus: "sent", lastTestErrorCode: privateValue })
      .where(eq(notificationBots.id, notificationBot.id));
    const projection = await read();
    expect(projection.storeBot).toEqual({
      connectionStatus: "active", evidenceState: "degraded",
      lastObservation: { source: "storefront_update", observedAt: ages.recent.toISOString(), outcome: "failed", failure: null },
    });
    expect(projection.notificationBot).toEqual({
      connectionStatus: "active", evidenceState: "confirmed",
      lastObservation: { source: "notification_test", observedAt: ages.recent.toISOString(), outcome: "sent", failure: null },
    });
    expect(JSON.stringify(projection)).not.toMatch(/private-fixture|Fixture customer|201001001001|1122334499|PrivateFixtureBot|payment|payload/i);

    const [otherStoreBot] = await db.insert(channelConnections).values({
      ...privateBotFields, storeId: otherStoreId, providerBotId: "33333", linkedByUserId: founderId,
      status: "active", providerVerifiedAt: ages.old, activatedAt: ages.old,
    }).returning({ id: channelConnections.id });
    await db.insert(channelUpdates).values([
      // The conversation ingress claims browse update IDs as processed before handling them.
      { ...update, updateId: 5, receivedAt: ages.recent, status: "processed" },
      {
        ...update, storeId: otherStoreId, connectionId: otherStoreBot.id, providerBotId: "33333",
        updateId: 5, receivedAt: ages.recent, status: "abandoned", lastErrorCode: "ambiguous",
      },
    ]);
    expect((await read()).storeBot).toEqual({
      connectionStatus: "active", evidenceState: "unknown",
      lastObservation: {
        source: "storefront_update", observedAt: ages.recent.toISOString(), outcome: "handled_unverified", failure: null,
      },
    });
    expect((await read(otherStoreId)).storeBot).toMatchObject({
      evidenceState: "degraded", lastObservation: { outcome: "abandoned", failure: "ambiguous" },
    });

    await db.update(notificationBots).set({ generation: 2 }).where(eq(notificationBots.id, notificationBot.id));
    const [target] = await db.insert(notificationTargets).values({
      storeId, botId: notificationBot.id, generation: 2, kind: "merchant",
    }).returning({ id: notificationTargets.id });
    const notificationEvent = {
      storeId, targetId: target.id, eventType: "fixture", aggregateType: "order", aggregateId: randomUUID(),
      payload: { phone, address, rawTelegram: privateValue },
    };
    const [currentEvent, previousEvent] = await db.insert(notificationEvents).values([
      { ...notificationEvent, targetGeneration: 2, dedupeKey: "current" },
      { ...notificationEvent, targetGeneration: 1, dedupeKey: "previous" },
    ]).returning({ id: notificationEvents.id });
    const observedAt = new Date(ages.recent.getTime() + 50);
    await db.insert(notificationDeliveryAttempts).values([
      {
        storeId, eventId: currentEvent.id, attempt: 1, outcome: "terminal",
        startedAt: ages.recent, finishedAt: observedAt, errorCode: "bot_blocked",
      },
      {
        storeId, eventId: previousEvent.id, attempt: 1, outcome: "sent",
        startedAt: ages.recent, finishedAt: new Date(observedAt.getTime() + 25), providerMessageId: 942127,
      },
    ]);
    expect((await read()).notificationBot).toEqual({
      connectionStatus: "active", evidenceState: "degraded",
      lastObservation: { source: "notification_delivery", observedAt: observedAt.toISOString(), outcome: "failed", failure: "bot_blocked" },
    });

    const sentAt = new Date(observedAt.getTime() + 50);
    await db.insert(notificationDeliveryAttempts).values({
      storeId, eventId: currentEvent.id, attempt: 2, outcome: "sent",
      startedAt: observedAt, finishedAt: sentAt, providerMessageId: 942128,
    });
    expect((await read()).notificationBot).toEqual({
      connectionStatus: "active", evidenceState: "confirmed",
      lastObservation: { source: "notification_delivery", observedAt: sentAt.toISOString(), outcome: "sent", failure: null },
    });
    expect((await read(otherStoreId)).notificationBot).toEqual(notConfigured);

    // Relinking the same bot must not inherit a prior activation's observation.
    const reactivation = new Date(ages.recent.getTime() + 200);
    await db.update(channelConnections).set({ activatedAt: reactivation, providerVerifiedAt: reactivation })
      .where(eq(channelConnections.id, storeBot.id));
    await db.update(notificationBots).set({ activatedAt: reactivation, providerVerifiedAt: reactivation })
      .where(eq(notificationBots.id, notificationBot.id));
    const relinked = await read();
    for (const bot of [relinked.storeBot, relinked.notificationBot]) {
      expect(bot).toMatchObject({ evidenceState: "unknown", lastObservation: { source: "provider_verification" } });
    }
    expect(network).not.toHaveBeenCalled();
  } finally {
    network.mockRestore();
  }
});

test("Support Lite does not confirm a stale storefront callback that Telegram failed to acknowledge", async () => {
  const { db } = connection;
  const [store] = await db.insert(stores).values({
    name: "Stale callback fixture", status: "active", createdBy: founderId,
  }).returning({ id: stores.id });
  const [bot] = await db.insert(channelConnections).values({
    storeId: store.id, providerBotId: "44444", linkedByUserId: founderId,
    status: "active", providerVerifiedAt: ages.recent, activatedAt: ages.recent,
    botTokenCiphertext: privateValue, webhookSecretHash: privateValue,
    webhookSecretCiphertext: privateValue, webhookUrl: "https://fixture.test",
  }).returning();
  const receivedAt = new Date();
  const [update] = await db.insert(channelUpdates).values({
    storeId: store.id, connectionId: bot.id, providerBotId: "44444", updateId: 6, kind: "browse", status: "delivering",
    telegramChatId: "fixture-chat", callbackQueryId: "fixture-callback", notice: "stale_menu", receivedAt,
  }).returning();
  const provider = createTelegramProvider();
  const acknowledge = vi.spyOn(provider, "answerCallbackQuery")
    .mockRejectedValue(new TelegramProviderError("provider_unavailable"));
  const network = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("unexpected network call"));
  vi.stubEnv("CHANNEL_SECRET_KEY", generateOpaqueToken());
  try {
    const botTokenCiphertext = encryptChannelSecret("synthetic-bot-token");
    await expect(deliverUpdate(db, {
      connection: { ...bot, botTokenCiphertext }, update, provider, appOrigin: "https://fixture.test",
    })).resolves.toBe("processed");
    expect(acknowledge).toHaveBeenCalledOnce();
    expect(network).not.toHaveBeenCalled();
    const [persisted] = await db.select().from(channelUpdates).where(eq(channelUpdates.updateId, update.updateId));
    expect(persisted.status).toBe("processed");
    expect((await getSupportLite(db, founder.sessionToken, store.id)).storeBot).toEqual({
      connectionStatus: "active", evidenceState: "unknown",
      lastObservation: {
        source: "storefront_update", observedAt: receivedAt.toISOString(), outcome: "handled_unverified", failure: null,
      },
    });
  } finally {
    vi.unstubAllEnvs();
    network.mockRestore();
  }
});

test("audit reads use explicit scope and filters, and paginate by microsecond timestamp then UUID", async () => {
  const { db } = connection;
  const read = (query: AdministrativeAuditQuery) => listAdministrativeAudit(db, founder.sessionToken, query);
  const [invite] = await db.insert(invitations).values({
    storeId, email: "recipient@example.test", tokenHash: privateValue, role: "owner",
    expiresAt: new Date(), createdBy: founderId,
  }).returning({ id: invitations.id });
  const operationId = randomUUID();
  await db.transaction(async (tx) => {
    await appendAdministrativeAudit(tx, {
      actorUserId: founderId, action: "invitation.issue", targetId: invite.id, storeId,
      outcome: "succeeded", reason: "operator_request", operationId,
    });
    await appendAdministrativeAudit(tx, {
      actorUserId: founderId, action: "founder.mfa.verify", targetId: founderId, outcome: "succeeded", reason: "security",
    });
  });
  const ids = [
    "00000000-0000-4000-8000-000000000001",
    "00000000-0000-4000-8000-000000000002",
    "00000000-0000-4000-8000-000000000003",
  ];
  const event = { actorUserId: founderId, action: "store.create", outcome: "succeeded", reason: "routine" } as const;
  await db.insert(administrativeAuditEvents).values([
    ...ids.map((id) => ({ ...event, id, targetId: storeId, storeId, operationId: randomUUID() })),
    { ...event, targetId: otherStoreId, storeId: otherStoreId, operationId: randomUUID() },
  ]);
  await db.update(administrativeAuditEvents)
    .set({ occurredAt: sql`'2025-05-01T00:00:00.123456Z'::timestamptz` }).where(eq(administrativeAuditEvents.storeId, storeId));
  await db.update(administrativeAuditEvents)
    .set({ occurredAt: sql`'2025-05-01T00:00:00.123457Z'::timestamptz` }).where(eq(administrativeAuditEvents.id, ids[0]));

  const filters = { storeId, action: "store.create", reason: "routine", targetId: storeId, limit: 1 } as const;
  const first = await read(filters);
  expect(first.items.map((item) => item.id)).toEqual([ids[0]]);
  expect(first.items[0].occurredAt).toBe("2025-05-01T00:00:00.123457Z");
  expect(first.nextCursor).toBe(ids[0]);
  const second = await read({ ...filters, cursor: first.nextCursor! });
  expect(second.nextCursor).toBe(ids[2]);
  const third = await read({ ...filters, cursor: second.nextCursor! });
  expect(third.items.map((item) => item.id)).toEqual([ids[1]]);
  expect(third.nextCursor).toBeNull();

  const other = await read({ storeId: otherStoreId });
  expect(other.items.map((item) => item.storeId)).toEqual([otherStoreId]);
  expect((await read({ storeId: null })).items.map((item) => item.action)).toEqual(["founder.mfa.verify"]);
  await expect(read({ storeId: otherStoreId, cursor: ids[0] })).rejects.toMatchObject({ code: "invalid_input", field: "cursor" });
  await expect(read({ storeId, reason: "security", cursor: ids[0] })).rejects.toMatchObject({ code: "invalid_input", field: "cursor" });
  expect((await read({ storeId, targetId: otherStoreId })).items).toEqual([]);

  await db.delete(invitations).where(eq(invitations.id, invite.id));
  const invitationAudit = await read({ storeId, targetId: invite.id, action: "invitation.issue", reason: "operator_request" });
  expect(invitationAudit).toEqual({
    items: [{
      id: expect.any(String), occurredAt: "2025-05-01T00:00:00.123456Z",
      actorUserId: founderId, action: "invitation.issue", storeId, targetId: invite.id, outcome: "succeeded",
      reason: "operator_request", operationId, correlationId: null, invitationRole: "owner", previousInvitationId: null,
    }],
    nextCursor: null,
  });
  expect(JSON.stringify(invitationAudit)).not.toMatch(/recipient@example|private-fixture|proof|token|payload/i);
  await db.delete(stores).where(eq(stores.id, otherStoreId));
  expect(await read({ storeId: otherStoreId })).toEqual(other);

  await db.insert(administrativeAuditEvents).values(Array.from({ length: 101 }, () => ({
    ...event, storeId, targetId: storeId, operationId: randomUUID(),
  })));
  expect((await read({ storeId })).items).toHaveLength(25);
  const maximum = await read({ storeId, limit: 100 });
  expect(maximum.items).toHaveLength(100);
  expect(maximum.nextCursor).toBe(maximum.items[99].id);
  for (const invalid of [
    { storeId: undefined }, { storeId: "" }, { action: "unknown" }, { reason: "free text" },
    { cursor: "" }, { targetId: phone }, { outcome: "denied" }, { limit: 0 },
    { limit: 101 }, { limit: "1" }, { limit: 1.5 },
  ]) {
    await expect(read({ storeId, ...invalid } as AdministrativeAuditQuery)).rejects.toMatchObject({ code: "invalid_input" });
  }
});

test("normal reads leave session, store, bot and audit state unchanged in read-only PostgreSQL transactions", async () => {
  const { db } = connection;
  const snapshot = async () => Promise.all([
    db.select().from(sessions), db.select().from(stores), db.select().from(channelUpdates),
    db.select().from(notificationBots), db.select().from(notificationDeliveryAttempts), db.select().from(administrativeAuditEvents),
  ]);
  const before = await snapshot();
  await getSupportLite(db, founder.sessionToken, storeId);
  await listAdministrativeAudit(db, founder.sessionToken, { storeId });
  expect(await snapshot()).toEqual(before);
  await expect(founderRead(db, founder.sessionToken, async (tx) => {
    await tx.update(stores).set({ status: "suspended" }).where(eq(stores.id, storeId));
  })).rejects.toMatchObject({ cause: { code: "25006" } });
});


// The live runtime was deliberately granted INSERT only by the 0026 rollout.
// D1 requires SELECT as a separate approved operational grant before wiring
// the audit reader to an admin page. Do not grant UPDATE or DELETE.
test("D1 reads work with the minimum runtime grants and keep audit append-only", async () => {
  const { db } = connection;
  const roleName = `founder_read_runtime_${randomUUID().replaceAll("-", "")}`;
  const role = sql.identifier(roleName);
  const client = postgres(disposable.url, { max: 1, prepare: false });
  const runtime = drizzle(client, { schema });
  await db.execute(sql`create role ${role}`);
  try {
    await db.execute(sql`grant usage on schema public to ${role}`);
    await db.execute(sql`grant select on users, sessions, founder_mfa_factors, stores,
      channel_connections, channel_updates, notification_bots, notification_delivery_attempts,
      notification_events, notification_targets, products, categories, product_skus,
      inventory, media_assets to ${role}`);
    await db.execute(sql`grant insert on administrative_audit_events to ${role}`);
    await runtime.execute(sql`set role ${role}`);
    await expect(getSupportLite(runtime, founder.sessionToken, storeId)).resolves.toMatchObject({ storeId });
    await expect(listAdministrativeAudit(runtime, founder.sessionToken, { storeId }))
      .rejects.toMatchObject({ cause: { code: "42501" } });

    await db.execute(sql`grant select on administrative_audit_events to ${role}`);
    const [permissions] = await runtime.execute<{
      can_read: boolean; can_insert: boolean; can_update: boolean; can_delete: boolean;
    }>(sql`select
      has_table_privilege(current_user, 'administrative_audit_events', 'SELECT') as can_read,
      has_table_privilege(current_user, 'administrative_audit_events', 'INSERT') as can_insert,
      has_table_privilege(current_user, 'administrative_audit_events', 'UPDATE') as can_update,
      has_table_privilege(current_user, 'administrative_audit_events', 'DELETE') as can_delete`);
    expect(permissions).toEqual({ can_read: true, can_insert: true, can_update: false, can_delete: false });
    await expect(listAdministrativeAudit(runtime, founder.sessionToken, { storeId, limit: 1 }))
      .resolves.toMatchObject({ items: expect.any(Array) });
    await expect(listAdministrativeAudit(runtime, merchantToken, { storeId }))
      .rejects.toMatchObject({ code: "forbidden", status: 403 });
  } finally {
    await client.end({ timeout: 5 });
    await db.execute(sql`drop owned by ${role}`);
    await db.execute(sql`drop role ${role}`);
  }
});
