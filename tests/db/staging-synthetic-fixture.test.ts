import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import {
  channelBuyers, channelConnections, conversationDeliveries, conversationMessages, conversationTelegramBindings,
  conversations, manualPaymentEvidence, notificationBots, notificationEvents, notificationIntents,
  notificationTargets, orders, stores,
} from "../../src/db/schema";
import type { Database } from "../../src/db/types";
import { createCategory, createProduct, publishProduct } from "../../src/modules/catalog";
import { buyerRelayRoute } from "../../src/modules/channels";
import { changeStoreControl } from "../../src/modules/founder-store-control";
import { authenticateSession, bootstrapFirstAdmin } from "../../src/modules/identity";
import { updateManualWalletSettings } from "../../src/modules/payments";
import { acceptInvitation, createDraftStore, issueInvitation, updateStoreSettings } from "../../src/modules/stores";
import { approvedStageFixtureConfig, seedSyntheticStageFixture, SYNTHETIC_WALLET } from "../../scripts/staging-synthetic-fixture";
import { seedVerifiedFounder } from "../fixtures/founder-mfa";
import { createDisposableDatabase, openDatabase, truncateIdentityTables, type DisposableDatabase } from "./support";

const STORE_NAME = "متجر نكمل التجريبي";
const PASSWORD = "correct horse battery staple";
let db: Database;
let close: () => Promise<void>;
let temporary: DisposableDatabase;

beforeAll(async () => {
  temporary = await createDisposableDatabase("safe_stage_fixtures");
  ({ db, close } = openDatabase(temporary.url));
});
afterAll(async () => { await close(); await temporary.drop(); });
beforeEach(async () => { await truncateIdentityTables(db); });
afterEach(() => vi.unstubAllEnvs());

async function setup() {
  const root = await bootstrapFirstAdmin(db, { email: "test-founder@example.test", password: PASSWORD });
  const { principal: founder } = await seedVerifiedFounder(db, root);
  const { store: { id: storeId } } = await createDraftStore(db, founder, { name: STORE_NAME, operationKey: randomUUID() });
  const invite = await issueInvitation(db, founder, {
    storeId, email: "test-merchant@example.test", role: "owner", ttlHours: 24, operationKey: randomUUID(),
  });
  if (!invite.token) throw new Error("Expected synthetic invitation.");
  const accepted = await acceptInvitation(db, { ...invite, password: PASSWORD });
  const merchant = await authenticateSession(db, accepted.session.sessionToken);
  if (!merchant) throw new Error("Expected synthetic merchant.");
  await updateStoreSettings(db, merchant, {
    storeId, nameAr: STORE_NAME, nameEn: "Synthetic Fragrance Shop", greetingAr: "اختبار نكمل",
    greetingEn: "Nokmel test", supportPhone: "+000000000000", defaultLocale: "ar", currency: "EGP",
    expectedRevision: 0, operationKey: randomUUID(),
  });
  const category = await createCategory(db, merchant, { storeId, nameAr: "عطر", nameEn: "Fragrance", operationKey: randomUUID() });
  const product = await createProduct(db, merchant, {
    storeId, categoryId: category.id, slug: "fragrance", nameAr: "عطر تجريبي", nameEn: "Synthetic perfume",
    priceMinor: 12000, onHand: 10, operationKey: randomUUID(),
  });
  await publishProduct(db, merchant, { storeId, productId: product.id, expectedRevision: product.revision, operationKey: randomUUID() });

  // Only the disposable fixture controls the initial lifecycle without a bot.
  // Every intake change below uses the existing MFA/audit-aware domain writer.
  await db.update(stores).set({ status: "active" }).where(eq(stores.id, storeId));
  const paused = await changeStoreControl(db, founder, { storeId, command: "pause", expectedRevision: 0, operationKey: randomUUID() });
  expect(paused.store).toMatchObject({ orderIntakeEnabled: false, orderIntakeRevision: 1 });
  return { storeId, founder, merchant };
}

test("operator guard allows only the exact protected Staging config and isolated migrator address", () => {
  const stageDatabaseHost = "ep-synthetic-only.c-9.example-region-1.aws.neon.tech";
  const stageDatabaseName = "fixture_staging_clean";
  const stageOrigin = "https://example-fixture-staging.onrender.com";
  const syntheticConnection = `postgresql://nokmel_migrator:fixture@${stageDatabaseHost}/${stageDatabaseName}?sslmode=require`;
  const storeId = randomUUID();
  const env: NodeJS.ProcessEnv = {
    NODE_ENV: "production", NOKMEL_DEPLOYMENT_ENV: "staging", NOKMEL_STAGING_ACCESS_ENABLED: "true",
    APP_ORIGIN: stageOrigin, NOKMEL_STAGING_FIXTURE_EXPECTED_ORIGIN: stageOrigin,
    NOKMEL_STAGING_SYNTHETIC_CONVERSATIONS: "true", NOKMEL_STAGING_SYNTHETIC_CONVERSATION_STORE_ID: storeId,
    CONVERSATIONS_ENABLED: "true", CONVERSATIONS_PILOT_STORE_IDS: storeId,
    NOKMEL_STAGING_FIXTURE_STORE_NAME: STORE_NAME,
    NOKMEL_STAGING_FIXTURE_EXPECTED_DATABASE_TARGET: `${stageDatabaseHost}/${stageDatabaseName}`,
    DATABASE_MIGRATION_URL: syntheticConnection,
  };
  expect(approvedStageFixtureConfig(env)).toEqual({
    connection: syntheticConnection, storeId, expectedStoreName: STORE_NAME, expectedHostedDatabase: stageDatabaseName,
  });
  for (const changed of [
    { NOKMEL_DEPLOYMENT_ENV: "production" }, { NOKMEL_STAGING_ACCESS_ENABLED: "false" },
    { CONVERSATIONS_PILOT_STORE_IDS: "*" }, { TELEGRAM_LINKING_APPROVED: "true" },
    { TELEGRAM_DIRECT_CREATION_ENABLED: "true" },
    { NOTIFICATION_SCHEDULER_APPROVED: "true" }, { TELEGRAM_STOREFRONT_MANAGER_TOKEN: "synthetic-placeholder" },
    { APP_ORIGIN: "https://other-staging.onrender.com" },
    { APP_ORIGIN: "https://fixture-production.onrender.com", NOKMEL_STAGING_FIXTURE_EXPECTED_ORIGIN: "https://fixture-production.onrender.com" },
    { NOKMEL_STAGING_FIXTURE_EXPECTED_DATABASE_TARGET: undefined },
    { DATABASE_MIGRATION_URL: syntheticConnection.replace(stageDatabaseName, "fixture_staging") },
    {
      DATABASE_MIGRATION_URL: syntheticConnection.replace(stageDatabaseName, "production"),
      NOKMEL_STAGING_FIXTURE_EXPECTED_DATABASE_TARGET: `${stageDatabaseHost}/production`,
    },
    { DATABASE_MIGRATION_URL: syntheticConnection.replace(".aws.neon.tech", ".aws.neon.tech.invalid") },
    { DATABASE_MIGRATION_URL: syntheticConnection + "&options=unexpected" },
  ]) expect(() => approvedStageFixtureConfig({ ...env, ...changed })).toThrow();
});

test("seeded threads, COD and evidence are idempotent, no-egress, and respect audited intake", async () => {
  const { storeId, founder, merchant } = await setup();
  const inbox = { storeId, expectedStoreName: STORE_NAME, phase: "inbox", apply: true } as const;
  expect(await seedSyntheticStageFixture(db, { ...inbox, apply: false })).toMatchObject({ applied: false, intakeEnabled: false });
  await expect(seedSyntheticStageFixture(db, { ...inbox, expectedStoreName: "Different store" })).rejects.toThrow("Exact active synthetic store");
  expect(await db.select().from(channelConnections)).toHaveLength(0);
  expect(await seedSyntheticStageFixture(db, inbox)).toMatchObject({ applied: true, addedOrder: false });
  expect(await seedSyntheticStageFixture(db, inbox)).toMatchObject({ applied: true, addedOrder: false });
  expect(await db.select().from(conversations)).toHaveLength(3);
  expect(await db.select().from(conversationMessages)).toHaveLength(3);

  vi.stubEnv("CONVERSATIONS_ENABLED", "true");
  vi.stubEnv("CONVERSATIONS_PILOT_STORE_IDS", storeId);
  const buyers = await db.select({ id: channelBuyers.id }).from(channelBuyers);
  for (const buyer of buyers) {
    expect(await db.transaction(tx => buyerRelayRoute(tx, storeId, buyer.id))).toEqual({ kind: "unavailable" });
  }
  expect(await db.select({
    status: channelConnections.status, providerBotId: channelConnections.providerBotId,
  }).from(channelConnections)).toEqual([{ status: "suspended", providerBotId: null }]);

  const cod = { storeId, expectedStoreName: STORE_NAME, phase: "cod", apply: true } as const;
  await expect(seedSyntheticStageFixture(db, cod)).rejects.toThrow("Order intake is paused");
  expect(await db.select().from(orders)).toHaveLength(0);

  const resumed = await changeStoreControl(db, founder, { storeId, command: "resume", expectedRevision: 1, operationKey: randomUUID() });
  expect(resumed.store).toMatchObject({ orderIntakeEnabled: true, orderIntakeRevision: 2 });
  expect(await seedSyntheticStageFixture(db, cod)).toMatchObject({ addedOrder: true });
  expect(await seedSyntheticStageFixture(db, cod)).toMatchObject({ addedOrder: false });
  expect(await db.select({ paymentMethod: orders.paymentMethod, paymentStatus: orders.paymentStatus,
    fulfillmentStatus: orders.fulfillmentStatus }).from(orders)).toEqual([
    { paymentMethod: "cod", paymentStatus: "cod_pending", fulfillmentStatus: "pending" },
  ]);

  const wallet = { storeId, expectedStoreName: STORE_NAME, phase: "wallet", apply: true } as const;
  await expect(seedSyntheticStageFixture(db, wallet)).rejects.toThrow("fictional wallet");
  await updateManualWalletSettings(db, merchant, {
    storeId, enabled: true, ...SYNTHETIC_WALLET, expiryHours: 24, expectedRevision: 0, operationKey: randomUUID(),
  });
  expect(await seedSyntheticStageFixture(db, wallet)).toMatchObject({ addedOrder: true, walletIsSynthetic: true });
  expect(await seedSyntheticStageFixture(db, wallet)).toMatchObject({ addedOrder: false });
  const paused = await changeStoreControl(db, founder, { storeId, command: "pause", expectedRevision: 2, operationKey: randomUUID() });
  expect(paused.store).toMatchObject({ orderIntakeEnabled: false, orderIntakeRevision: 3 });
  expect(await db.select({ paymentMethod: orders.paymentMethod, paymentStatus: orders.paymentStatus }).from(orders))
    .toEqual(expect.arrayContaining([
      { paymentMethod: "cod", paymentStatus: "cod_pending" },
      { paymentMethod: "manual_wallet", paymentStatus: "wallet_under_review" },
    ]));
  expect(await db.select({ kind: manualPaymentEvidence.kind, reference: manualPaymentEvidence.referenceText }).from(manualPaymentEvidence))
    .toEqual([{ kind: "reference", reference: "NOKMEL-SYNTHETIC-NOT-A-TRANSFER-V1" }]);
  expect(await db.select().from(conversations)).toHaveLength(5);
  expect(await db.select({ status: conversationDeliveries.status, failure: conversationDeliveries.failure, target: conversationDeliveries.destination })
    .from(conversationDeliveries)).toEqual(Array.from({ length: 5 }, () => ({ status: "failed", failure: "no_route", target: null })));
  expect(await db.select({ status: notificationIntents.status, next: notificationIntents.nextAttemptAt,
    lease: notificationIntents.leaseUntil, error: notificationIntents.lastErrorCode }).from(notificationIntents))
    .toEqual(Array.from({ length: 2 }, () => ({ status: "failed", next: null, lease: null, error: "staging_synthetic_no_transport" })));
  expect(await db.select().from(notificationBots)).toHaveLength(0);
  expect(await db.select().from(notificationTargets)).toHaveLength(0);
  expect(await db.select().from(notificationEvents)).toHaveLength(0);
  expect(await db.select().from(conversationTelegramBindings)).toHaveLength(0);
});

test("unexpected provider-shaped state aborts without repair or row deletion", async () => {
  const { storeId, merchant } = await setup();
  const [connection] = await db.insert(channelConnections).values({
    storeId, linkedByUserId: merchant.userId, status: "linking", botTokenCiphertext: "invalid-test-placeholder",
    webhookSecretHash: "invalid-test-placeholder", webhookSecretCiphertext: "invalid-test-placeholder",
    webhookUrl: "https://example.invalid/fixture",
  }).returning({ id: channelConnections.id });
  await expect(seedSyntheticStageFixture(db, { storeId, expectedStoreName: STORE_NAME, phase: "inbox", apply: true })).rejects.toThrow("unexpected customer");
  expect(await db.select({ id: channelConnections.id }).from(channelConnections)).toEqual([{ id: connection.id }]);
  expect(await db.select().from(conversations)).toHaveLength(0);
});
