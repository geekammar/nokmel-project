import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import * as schema from "../../src/db/schema";
import {
  administrativeAuditEvents, categories, channelConnections, channelUpdates, checkoutCarts,
  checkoutQuotes, discoveryNotes, founderMfaFactors, inventory, invitations,
  manualWalletSettings, memberships, notificationBots, orders, products, productSkus, sessions,
  stores, storeShippingZones, users,
} from "../../src/db/schema";
import { appendAdministrativeAudit } from "../../src/modules/administrative-audit";
import { generateOpaqueToken, hashToken, issueSession } from "../../src/modules/identity";
import { changeDiscoveryProfile, createDiscoveryProfile } from "../../src/modules/merchant-discovery";
import { getDiscoveryJourney, listDiscoveryJourneyEvidence } from "../../src/modules/merchant-discovery/journey";
import { seedVerifiedFounder } from "../fixtures/founder-mfa";
import { createDisposableDatabase, openDatabase, truncateIdentityTables } from "./support";

let disposable: Awaited<ReturnType<typeof createDisposableDatabase>>;
let connection: ReturnType<typeof openDatabase>;
let fixture: Awaited<ReturnType<typeof seed>>;
const privateSecret = "sensitive-fixture-secret";
const phone = "+201001001001";
const email = "secret-merchant@fixture.test";

beforeAll(async () => {
  disposable = await createDisposableDatabase("merchant_discovery_journey");
  connection = openDatabase(disposable.url);
});

beforeEach(async () => {
  await truncateIdentityTables(connection.db);
  await connection.db.delete(administrativeAuditEvents);
  fixture = await seed();
});

afterEach(() => {
  vi.restoreAllMocks();
});

afterAll(async () => {
  await connection?.close();
  await disposable?.drop();
});

async function seed() {
  const { db } = connection;
  const [admin, merchantUser, buyerUser] = await db.insert(users).values([
    { email: "founder@fixture.test", passwordHash: privateSecret, isPlatformAdmin: true },
    { email: "merchant@fixture.test", passwordHash: privateSecret },
    { email: "buyer@fixture.test", passwordHash: privateSecret },
  ]).returning({ id: users.id });
  const founder = await seedVerifiedFounder(db, admin);
  const merchant = await issueSession(db, merchantUser.id);
  const buyer = await issueSession(db, buyerUser.id);
  const [store, secondStore] = await db.insert(stores).values([
    { name: "Primary Journey Store", status: "draft", createdBy: admin.id },
    { name: "Secondary Journey Store", status: "draft", createdBy: admin.id },
  ]).returning({ id: stores.id });
  return { admin, founder, merchantUser, merchant, buyerUser, buyer, store, secondStore };
}

function createProfile(fields: Record<string, unknown> = { displayName: "Journey Prospect" }) {
  return createDiscoveryProfile(connection.db, fixture.founder.principal, {
    operationKey: randomUUID(), fields,
  });
}

function linkProfile(profileId: string, expectedRevision: number, storeId: string) {
  return changeDiscoveryProfile(connection.db, fixture.founder.principal, profileId, {
    command: "link", expectedRevision, operationKey: randomUUID(), storeId,
  });
}

function unlinkProfile(profileId: string, expectedRevision: number) {
  return changeDiscoveryProfile(connection.db, fixture.founder.principal, profileId, {
    command: "unlink", expectedRevision, operationKey: randomUUID(),
  });
}

async function dbNow() {
  const [row] = await connection.db.execute<{ now: string }>(
    sql`select to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as now`,
  );
  return new Date(row.now);
}

/**
 * Find an exact Sunday 23:59 -> Monday 00:01 Africa/Cairo boundary pair within
 * the trailing 28-day window from `now` (at least 1 day after `now - 28d`).
 */
function recentCairoWeekBoundary(now: Date): { sundayEndUtc: string; mondayStartUtc: string; previousWeekUtc: string } {
  const cairoDayFmt = new Intl.DateTimeFormat("en-US", { timeZone: "Africa/Cairo", weekday: "short" });
  // Step back from `now` until we hit a Monday in Cairo (at least 2 days before now).
  let probe = new Date(now.getTime() - 2 * 24 * 60 * 60 * 1000);
  while (cairoDayFmt.format(probe) !== "Mon") {
    probe = new Date(probe.getTime() - 24 * 60 * 60 * 1000);
  }
  // Scan backward in 1-minute steps from Cairo Monday to find Sunday 23:59 -> Monday 00:01 regardless of UTC hour.
  const probeMinute = Math.floor(probe.getTime() / 60_000) * 60_000;
  for (let offsetMin = 0; offsetMin >= -28 * 60; offsetMin -= 1) {
    const t0 = new Date(probeMinute + offsetMin * 60_000);
    const mid = new Date(t0.getTime() + 60_000);
    const t1 = new Date(t0.getTime() + 120_000);
    if (cairoDayFmt.format(t0) === "Sun" && cairoDayFmt.format(mid) === "Mon" && cairoDayFmt.format(t1) === "Mon") {
      return {
        sundayEndUtc: t0.toISOString(),
        mondayStartUtc: t1.toISOString(),
        previousWeekUtc: new Date(t0.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString(),
      };
    }
  }
  throw new Error("Failed to locate Cairo Sunday-to-Monday boundary");
}

async function seedOrder(
  storeId: string,
  buyerId: string,
  opts: {
    fulfillmentMethod: "delivery" | "pickup";
    paymentMethod: "cod" | "manual_wallet";
    fulfillmentStatus: typeof orders.$inferInsert["fulfillmentStatus"];
    paymentStatus: typeof orders.$inferInsert["paymentStatus"];
  },
) {
  const { db } = connection;
  const [cart] = await db.insert(checkoutCarts).values({
    storeId, buyerId, status: "converted", paymentMethod: opts.paymentMethod,
  }).returning({ id: checkoutCarts.id });
  const [quote] = await db.insert(checkoutQuotes).values({
    storeId, buyerId, cartId: cart.id, cartRevision: 0, checkoutKey: randomUUID(), version: 1,
    fulfillmentMethod: opts.fulfillmentMethod, paymentMethod: opts.paymentMethod,
    shippingFeeMinor: 0, subtotalMinor: 1000, totalMinor: 1000, lines: [],
    customerNameRequirement: "required", customerPhoneRequirement: "required",
    customerName: "Sensitive Buyer", customerPhone: phone, addressText: "Sensitive Address",
  }).returning({ id: checkoutQuotes.id });
  const [order] = await db.insert(orders).values({
    storeId, buyerId, orderNumber: `ORD-${randomUUID().slice(0, 8)}`,
    quoteId: quote.id, quoteVersion: 1, checkoutKey: randomUUID(),
    shippingFeeMinor: 0, subtotalMinor: 1000, totalMinor: 1000,
    customerName: "Sensitive Buyer", customerPhone: phone, addressText: "Sensitive Address",
    ...opts,
  }).returning({ id: orders.id });
  return order;
}

test("ACT-01: enforces Founder MFA authorization on journey and evidence queries before parameter checks", async () => {
  const { db } = connection;
  const { founder, admin, merchant, buyer } = fixture;
  const { profileId } = await createProfile();

  const missingMfaToken = generateOpaqueToken();
  const wrongGenToken = generateOpaqueToken();
  const expiredToken = generateOpaqueToken();
  const revokedToken = generateOpaqueToken();
  const now = Date.now();
  await db.insert(sessions).values([
    { userId: admin.id, tokenHash: hashToken(missingMfaToken), csrfTokenHash: "c", expiresAt: new Date(now + 60_000) },
    {
      userId: admin.id, tokenHash: hashToken(wrongGenToken), csrfTokenHash: "c",
      mfaGeneration: randomUUID(), mfaVerifiedAt: new Date(now), expiresAt: new Date(now + 60_000),
    },
    {
      userId: admin.id, tokenHash: hashToken(expiredToken), csrfTokenHash: "c",
      mfaGeneration: founder.generation, mfaVerifiedAt: new Date(now), expiresAt: new Date(now - 1000),
    },
    {
      userId: admin.id, tokenHash: hashToken(revokedToken), csrfTokenHash: "c",
      mfaGeneration: founder.generation, mfaVerifiedAt: new Date(now), expiresAt: new Date(now + 60_000), revokedAt: new Date(now),
    },
  ]);

  for (const token of [
    undefined, "", "forged", merchant.sessionToken, buyer.sessionToken,
    missingMfaToken, wrongGenToken, expiredToken, revokedToken,
  ]) {
    await expect(getDiscoveryJourney(db, token, "not-a-uuid")).rejects.toMatchObject({ code: "forbidden", status: 403 });
    await expect(listDiscoveryJourneyEvidence(db, token, "not-a-uuid")).rejects.toMatchObject({ code: "forbidden", status: 403 });
  }

  const factor = eq(founderMfaFactors.userId, admin.id);
  const [orig] = await db.select({ encryptedSeed: founderMfaFactors.encryptedSeed }).from(founderMfaFactors).where(factor);
  await db.update(founderMfaFactors).set({ encryptedSeed: "unusable" }).where(factor);
  await expect(getDiscoveryJourney(db, founder.sessionToken, profileId)).rejects.toMatchObject({ code: "forbidden", status: 403 });
  await db.update(founderMfaFactors).set({ encryptedSeed: orig.encryptedSeed }).where(factor);

  await db.update(users).set({ status: "disabled" }).where(eq(users.id, admin.id));
  await expect(getDiscoveryJourney(db, founder.sessionToken, profileId)).rejects.toMatchObject({ code: "forbidden", status: 403 });
  await db.update(users).set({ status: "active" }).where(eq(users.id, admin.id));

  await expect(getDiscoveryJourney(db, founder.sessionToken, "invalid")).rejects.toMatchObject({ code: "invalid_input", status: 400 });
  await expect(getDiscoveryJourney(db, founder.sessionToken, randomUUID())).rejects.toMatchObject({ code: "not_found", status: 404 });
  await expect(listDiscoveryJourneyEvidence(db, founder.sessionToken, randomUUID())).rejects.toMatchObject({ code: "not_found", status: 404 });
});

test("ACT-01/02: unlinked, interviewed, and pilot history keep observed/not_yet/unknown/not_applicable distinct without fabricating timestamps", async () => {
  const { db } = connection;
  const { founder } = fixture;
  const { profileId } = await createProfile({ displayName: "Unlinked Prospect" });

  const unlinked = await getDiscoveryJourney(db, founder.sessionToken, profileId);
  expect(unlinked.store.linked).toBe(false);
  expect(unlinked.readiness).toBeNull();
  expect(unlinked.independentUse).toEqual({ state: "not_applicable", coverage: null, distinctCairoWeeks: 0, weeks: [] });
  expect(unlinked.milestones).toEqual(expect.arrayContaining([
    expect.objectContaining({ key: "prospect_created", state: "observed", source: "authoritative" }),
    expect.objectContaining({ key: "interviewed", state: "not_yet", occurredAt: null }),
    expect.objectContaining({ key: "pilot_participating", state: "not_yet", occurredAt: null }),
    expect.objectContaining({ key: "store_linked", state: "not_yet", occurredAt: null }),
    expect.objectContaining({ key: "invitation_issued", state: "not_applicable", reason: "no_linked_store" }),
    expect.objectContaining({ key: "store_activated", state: "not_applicable", reason: "no_linked_store" }),
    expect.objectContaining({ key: "first_real_order", state: "not_applicable", reason: "no_linked_store" }),
    expect.objectContaining({ key: "independent_merchant_use", state: "not_applicable", reason: "no_linked_store" }),
  ]));
  expect(unlinked.milestones.find((m) => m.key === "prospect_created")?.occurredAt).toBeTruthy();

  await changeDiscoveryProfile(db, founder.principal, profileId, {
    command: "edit", expectedRevision: 0, operationKey: randomUUID(),
    fields: { researchState: "interviewed", interviewDate: "2025-02-06", pilotState: "proposed", pilotType: "free" },
  });
  await changeDiscoveryProfile(db, founder.principal, profileId, {
    command: "edit", expectedRevision: 1, operationKey: randomUUID(),
    fields: { pilotState: "participating", pilotType: "paid", pilotStartDate: "2025-02-10" },
  });
  await changeDiscoveryProfile(db, founder.principal, profileId, {
    command: "edit", expectedRevision: 2, operationKey: randomUUID(),
    fields: { pilotState: "stopped", pilotEndDate: "2025-02-20" },
  });

  const updated = await getDiscoveryJourney(db, founder.sessionToken, profileId);
  expect(updated.research).toMatchObject({ state: "interviewed", interviewDate: "2025-02-06" });
  expect(updated.pilot.current).toMatchObject({
    state: "stopped", type: "paid", startDate: "2025-02-10", endDate: "2025-02-20",
  });
  expect(updated.pilot.history).toHaveLength(2);
  // Date-only fields must never be converted into fabricated occurredAt instants.
  expect(updated.milestones.find((m) => m.key === "interviewed")).toMatchObject({
    state: "observed", occurredAt: null, reason: "date_only_recorded",
  });
  expect(updated.milestones.find((m) => m.key === "pilot_participating")).toMatchObject({
    state: "observed", occurredAt: null, reason: "pilot_stopped_after_start",
  });
});

test("ACT-02: separates >50 invitation history, latest invitation status, active membership, activation audit, and current readiness", async () => {
  const { db } = connection;
  const { admin, founder, merchantUser, store } = fixture;
  const { profileId } = await createProfile({ displayName: "Linked Merchant" });
  await linkProfile(profileId, 0, store.id);

  // Seed 55 invitations: earliest (#1) was accepted, 53 expired, latest (#55) was revoked.
  const baseTime = Date.now() - 10 * 24 * 60 * 60 * 1000;
  const acceptedAt = new Date(baseTime + 60_000);
  const inviteRows: Array<typeof invitations.$inferInsert> = [
    {
      storeId: store.id, email, role: "owner", tokenHash: hashToken(generateOpaqueToken()),
      createdBy: admin.id, createdAt: new Date(baseTime), expiresAt: new Date(baseTime + 3_600_000),
      acceptedAt, acceptedBy: merchantUser.id,
    },
  ];
  for (let i = 1; i <= 53; i += 1) {
    inviteRows.push({
      storeId: store.id, email: `expired-${i}@fixture.test`, role: "member",
      tokenHash: hashToken(generateOpaqueToken()), createdBy: admin.id,
      createdAt: new Date(baseTime + i * 1000 + 120_000), expiresAt: new Date(baseTime + 180_000),
    });
  }
  inviteRows.push({
    storeId: store.id, email: "latest-revoked@fixture.test", role: "member",
    tokenHash: hashToken(generateOpaqueToken()), createdBy: admin.id,
    createdAt: new Date(baseTime + 600_000), expiresAt: new Date(baseTime + 900_000),
    revokedAt: new Date(baseTime + 650_000), revokedBy: admin.id,
  });
  await db.insert(invitations).values(inviteRows);

  // Revoked membership: historical acceptance remains observed, active membership is not_yet!
  const [membership] = await db.insert(memberships).values({
    storeId: store.id, userId: merchantUser.id, role: "owner", status: "revoked",
    createdAt: acceptedAt, revokedAt: new Date(baseTime + 300_000),
  }).returning({ id: memberships.id });

  const revokedState = await getDiscoveryJourney(db, founder.sessionToken, profileId);
  expect(revokedState.store.invitations).toMatchObject({
    earliestIssuedAt: new Date(baseTime).toISOString(),
    earliestAcceptedAt: acceptedAt.toISOString(),
    latestStatus: "revoked",
  });
  expect(revokedState.store.membership).toMatchObject({
    hasActiveMerchantMember: false, activeMemberCount: 0, earliestActiveMemberAt: null,
  });
  expect(revokedState.milestones.find((m) => m.key === "invitation_issued")).toMatchObject({
    state: "observed", occurredAt: new Date(baseTime).toISOString(),
  });
  expect(revokedState.milestones.find((m) => m.key === "invitation_accepted")).toMatchObject({
    state: "observed", occurredAt: acceptedAt.toISOString(),
  });
  expect(revokedState.milestones.find((m) => m.key === "active_membership")).toMatchObject({
    state: "not_yet", occurredAt: null, reason: "membership_inactive",
  });
  // Never leak invitation email addresses or secrets.
  expect(JSON.stringify(revokedState)).not.toContain(email);
  expect(JSON.stringify(revokedState)).not.toContain("latest-revoked");

  // Re-activate membership, activate store with audit, and configure full readiness.
  await db.update(memberships).set({ status: "active", revokedAt: null }).where(eq(memberships.id, membership.id));
  const activatedAt = new Date(baseTime + 700_000);
  await db.transaction((tx) => appendAdministrativeAudit(tx, {
    action: "store.activate", actorUserId: admin.id, targetId: store.id,
    operationId: randomUUID(), outcome: "succeeded", reason: "operator_request",
  }));
  await db.update(administrativeAuditEvents).set({ occurredAt: activatedAt })
    .where(eq(administrativeAuditEvents.action, "store.activate")).catch(() => undefined);
  // Note: administrative_audit_events may be append-only or updatable in tests; query actual audit occurredAt.
  const [auditRow] = await db.select({ occurredAt: administrativeAuditEvents.occurredAt })
    .from(administrativeAuditEvents).where(eq(administrativeAuditEvents.action, "store.activate"));

  const updatedAtOld = new Date("2024-01-01T00:00:00Z");
  await db.update(stores).set({
    status: "active", orderIntakeEnabled: false,
    nameAr: "متجر", nameEn: "Store", greetingAr: "مرحبا", greetingEn: "Hello",
    supportPhone: phone, updatedAt: updatedAtOld,
  }).where(eq(stores.id, store.id));

  const [cat] = await db.insert(categories).values({
    storeId: store.id, slug: "cat", nameAr: "فئة", nameEn: "Cat",
  }).returning({ id: categories.id });
  const [prod] = await db.insert(products).values({
    storeId: store.id, categoryId: cat.id, slug: "prod", nameAr: "منتج", nameEn: "Prod",
    status: "published", createdBy: admin.id,
  }).returning({ id: products.id });
  const [sku] = await db.insert(productSkus).values({
    storeId: store.id, productId: prod.id, code: "SKU1", priceMinor: 500,
  }).returning({ id: productSkus.id });
  await db.insert(inventory).values({ storeId: store.id, skuId: sku.id, onHand: 5 });

  const botVerifiedAt = new Date(Date.now() - 60_000);
  const [conn] = await db.insert(channelConnections).values({
    storeId: store.id, providerBotId: "998877", botUsername: "ValidShopBot",
    linkedByUserId: admin.id, status: "active",
    providerVerifiedAt: botVerifiedAt, activatedAt: botVerifiedAt,
    botTokenCiphertext: privateSecret, webhookSecretHash: privateSecret,
    webhookSecretCiphertext: privateSecret, webhookUrl: `https://example.test/${privateSecret}`,
  }).returning({ id: channelConnections.id });
  await db.insert(channelUpdates).values({
    storeId: store.id, connectionId: conn.id, providerBotId: "998877",
    updateId: 1, kind: "browse", status: "processed", receivedAt: new Date(Date.now() - 30_000),
    telegramChatId: "1122334499", paymentProofFileId: privateSecret, notice: "Raw buyer message",
  });
  await db.insert(storeShippingZones).values({
    storeId: store.id, nameAr: "القاهرة", nameEn: "Cairo", feeMinor: 5000, enabled: true, flatRate: false,
  });

  const network = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("unexpected network probe"));
  const readyPaused = await getDiscoveryJourney(db, founder.sessionToken, profileId);
  expect(network).not.toHaveBeenCalled();

  expect(readyPaused.readiness).toMatchObject({
    lifecycleStatus: "active",
    orderIntakeEnabled: false,
    acceptingNewOrders: false,
    storefrontIdentityConfigured: true,
    hasPublishedCatalogItem: true,
    hasVerifiedBuyerLink: true,
    storefrontReady: true,
    storeBot: {
      connectionStatus: "active",
      evidenceState: "unknown",
      lastObservation: { source: "storefront_update", outcome: "handled_unverified", failure: null },
    },
    payment: { ready: true, cashOnDeliveryEnabled: true, walletEnabled: false, walletReady: false },
    fulfillment: { method: "delivery", deliveryMode: "shipping", shippingZonesStatus: "ready", ready: true },
    overallReady: true,
  });
  const activatedMilestone = readyPaused.milestones.find((m) => m.key === "store_activated");
  expect(activatedMilestone?.state).toBe("observed");
  expect(new Date(activatedMilestone!.occurredAt!).getTime()).toBe(auditRow.occurredAt.getTime());
  // Current readiness must NEVER use updatedAt as first-ever readiness timestamp.
  expect(readyPaused.milestones.find((m) => m.key === "store_ready")).toMatchObject({
    state: "observed", occurredAt: null, reason: "current_readiness_only",
  });
  expect(readyPaused.milestones.find((m) => m.key === "order_intake_open")).toMatchObject({
    state: "not_yet", occurredAt: null, reason: "order_intake_paused",
  });
  expect(JSON.stringify(readyPaused)).not.toMatch(/sensitive-fixture-secret|201001001001|ValidShopBot|Raw buyer message|998877/);

  const [flatZone] = await db.insert(storeShippingZones).values({
    storeId: store.id, nameAr: "ثابت", nameEn: "Flat", feeMinor: 3000, enabled: false, flatRate: true,
  }).returning({ id: storeShippingZones.id });
  await db.update(stores).set({ telegramDefaultZoneId: flatZone.id }).where(eq(stores.id, store.id));
  const disabledDefaultZone = await getDiscoveryJourney(db, founder.sessionToken, profileId);
  expect(disabledDefaultZone.readiness?.fulfillment).toMatchObject({
    zoneSelection: "store_default", hasEnabledShippingZone: false, shippingZonesStatus: "missing", ready: false,
  });
  vi.stubEnv("NOKMEL_DEPLOYMENT_ENV", "staging");
  vi.stubEnv("NOKMEL_STAGING_ACCESS_ENABLED", "true");
  vi.stubEnv("NOKMEL_STAGING_OPTIONAL_DELIVERY_AREA", "true");
  try {
    const brokenStagingDefault = await getDiscoveryJourney(db, founder.sessionToken, profileId);
    // Another enabled group exists, but the misconfigured default fails closed.
    expect(brokenStagingDefault.readiness).toMatchObject({
      fulfillment: {
        zoneSelection: "unavailable", hasEnabledShippingZone: false, shippingZonesStatus: "missing", ready: false,
      },
      overallReady: false,
    });
  } finally {
    vi.unstubAllEnvs();
  }
  await db.update(storeShippingZones).set({ enabled: true }).where(eq(storeShippingZones.id, flatZone.id));
  const enabledDefaultZone = await getDiscoveryJourney(db, founder.sessionToken, profileId);
  expect(enabledDefaultZone.readiness?.fulfillment).toMatchObject({
    zoneSelection: "store_default", hasEnabledShippingZone: true, shippingZonesStatus: "ready", ready: true,
  });

  // Pickup requires ready manual wallet; COD alone is not usable for pickup!
  await db.update(stores).set({ fulfillmentMethod: "pickup", orderIntakeEnabled: true }).where(eq(stores.id, store.id));
  const pickupMissingWallet = await getDiscoveryJourney(db, founder.sessionToken, profileId);
  expect(pickupMissingWallet.readiness).toMatchObject({
    acceptingNewOrders: true,
    payment: { ready: false, pickupPaymentReason: "wallet_disabled", availableMethods: [] },
    fulfillment: { method: "pickup", deliveryMode: "pickup", shippingZonesStatus: "not_applicable", hasEnabledShippingZone: null, ready: true },
    overallReady: false,
  });

  await db.insert(manualWalletSettings).values({
    storeId: store.id, enabled: true, recipientName: "Wallet Owner", recipientPhone: phone,
    instructionsAr: "ارسال", instructionsEn: "Send",
  });
  const pickupReady = await getDiscoveryJourney(db, founder.sessionToken, profileId);
  expect(pickupReady.readiness).toMatchObject({
    payment: { ready: true, walletEnabled: true, walletReady: true, availableMethods: ["manual_wallet"], pickupPaymentReason: null },
    overallReady: true,
  });
  expect(JSON.stringify(pickupReady)).not.toContain("Wallet Owner");
  expect(JSON.stringify(pickupReady)).not.toContain(phone);
});

test("ACT-02: journey and Support Lite share one snapshot on a single-connection pool", async () => {
  const { db: writer } = connection;
  const { founder, store } = fixture;
  const profile = await createProfile();
  await linkProfile(profile.profileId, profile.revision, store.id);
  const client = postgres(disposable.url, { max: 1, prepare: false, ssl: false });
  const reader = drizzle(client, { schema });
  const transaction = reader.transaction.bind(reader);
  const read = vi.spyOn(reader, "transaction").mockImplementationOnce((callback, options) =>
    transaction(async (tx) => {
      // Pin the real PostgreSQL snapshot before the independent writer commits.
      await tx.execute(sql`select pg_current_snapshot()`);
      await writer.update(stores).set({
        status: "active", orderIntakeEnabled: true, fulfillmentMethod: "pickup",
      }).where(eq(stores.id, store.id));
      return callback(tx);
    }, options),
  );

  try {
    const before = await getDiscoveryJourney(reader, founder.sessionToken, profile.profileId);
    expect(read).toHaveBeenCalledTimes(1);
    expect(before.readiness).toMatchObject({
      lifecycleStatus: "draft", acceptingNewOrders: false, fulfillment: { method: "delivery" },
    });
    const after = await getDiscoveryJourney(reader, founder.sessionToken, profile.profileId);
    expect(after.readiness).toMatchObject({
      lifecycleStatus: "active", acceptingNewOrders: true, fulfillment: { method: "pickup" },
    });
  } finally {
    await client.end({ timeout: 5 });
  }
});

test("ACT-02: distinguishes active/suspended stores without activation audit and delivery wallet-incomplete payment", async () => {
  const { db } = connection;
  const { admin, founder, store, secondStore } = fixture;
  const { profileId } = await createProfile({ displayName: "Seeded Active" });
  await linkProfile(profileId, 0, store.id);
  await db.update(stores).set({
    status: "active", cashOnDeliveryEnabled: false, updatedAt: new Date("2023-05-05T00:00:00Z"),
  }).where(eq(stores.id, store.id));
  await db.insert(manualWalletSettings).values({
    storeId: store.id, enabled: true, recipientName: "", recipientPhone: "",
  });

  const activeNoAudit = await getDiscoveryJourney(db, founder.sessionToken, profileId);
  expect(activeNoAudit.milestones.find((m) => m.key === "store_activated")).toMatchObject({
    state: "observed", occurredAt: null, reason: "activation_audit_missing",
  });
  expect(activeNoAudit.readiness?.payment).toMatchObject({
    ready: false, cashOnDeliveryEnabled: false, walletEnabled: true, walletReady: false, availableMethods: [],
  });

  await unlinkProfile(profileId, 1);
  await linkProfile(profileId, 2, secondStore.id);
  await db.update(stores).set({ status: "suspended" }).where(eq(stores.id, secondStore.id));
  const suspendedNoAudit = await getDiscoveryJourney(db, founder.sessionToken, profileId);
  expect(suspendedNoAudit.milestones.find((m) => m.key === "store_activated")).toMatchObject({
    state: "unknown", occurredAt: null, reason: "store_suspended_without_activation_audit",
  });
  expect(suspendedNoAudit.store.activation).toEqual({ state: "unknown", activatedAt: null });

  await db.insert(notificationBots).values({
    storeId: secondStore.id, providerBotId: "5544", botUsername: "NotifBot", createdByUserId: admin.id,
    status: "active", providerVerifiedAt: null, botTokenCiphertext: privateSecret,
    webhookSecretHash: privateSecret, webhookSecretCiphertext: privateSecret,
    webhookUrl: `https://example.test/${privateSecret}`,
  });
  const suspendedWithBot = await getDiscoveryJourney(db, founder.sessionToken, profileId);
  expect(suspendedWithBot.readiness?.notificationBot).toEqual({
    connectionStatus: "active", evidenceState: "unknown", lastObservation: null,
  });
});

test("ACT-03/04: real commerce, Cairo week boundaries, rolling 4-week window, retractions, and relink isolation", async () => {
  const { db } = connection;
  const { admin, buyerUser, founder, store, secondStore } = fixture;
  const { profileId } = await createProfile({
    displayName: "Commerce Profile", pilotState: "participating", pilotType: "paid",
  });
  const { profileId: otherProfileId } = await createProfile({ displayName: "Other Profile" });
  const [thirdStore] = await db.insert(stores).values({
    name: "Isolated Other Store", status: "draft", createdBy: admin.id,
  }).returning({ id: stores.id });
  await linkProfile(profileId, 0, store.id);
  await linkProfile(otherProfileId, 0, thirdStore.id);

  // Test-order & assisted-use false positives: F01 orders (even completed COD & wallet sales!)
  // plus support notes with independentlyCompleted=true and paid pilotType must NEVER trigger real-commerce milestones.
  await seedOrder(store.id, buyerUser.id, {
    fulfillmentMethod: "delivery", paymentMethod: "cod", fulfillmentStatus: "pending", paymentStatus: "cod_pending",
  });
  await seedOrder(store.id, buyerUser.id, {
    fulfillmentMethod: "delivery", paymentMethod: "manual_wallet", fulfillmentStatus: "collected", paymentStatus: "wallet_verified",
  });
  expect((await getDiscoveryJourney(db, founder.sessionToken, profileId)).store.systemOrderEvidence).toEqual({
    classification: "unknown", hasAnyOrder: true, hasCompletedSale: false,
  });
  await seedOrder(store.id, buyerUser.id, {
    fulfillmentMethod: "delivery", paymentMethod: "cod", fulfillmentStatus: "collected", paymentStatus: "cod_collected",
  });
  await seedOrder(store.id, buyerUser.id, {
    fulfillmentMethod: "pickup", paymentMethod: "manual_wallet", fulfillmentStatus: "collected", paymentStatus: "wallet_verified",
  });
  await db.insert(discoveryNotes).values({
    profileId, storeId: store.id, kind: "support", source: "founder_observed",
    body: "Founder assisted setup", taskContext: "Assisted order entry", independentlyCompleted: true,
    durationMinutes: 15, occurredAt: new Date(Date.now() - 2 * 60_000).toISOString(), createdBy: admin.id,
  });

  const falsePositives = await getDiscoveryJourney(db, founder.sessionToken, profileId);
  expect(falsePositives.store.systemOrderEvidence).toEqual({
    classification: "unknown", hasAnyOrder: true, hasCompletedSale: true,
  });
  expect(falsePositives.milestones.find((m) => m.key === "first_real_order")).toMatchObject({ state: "unknown", occurredAt: null });
  expect(falsePositives.milestones.find((m) => m.key === "first_completed_real_sale")).toMatchObject({ state: "unknown", occurredAt: null });
  expect(falsePositives.milestones.find((m) => m.key === "independent_merchant_use")).toMatchObject({
    state: "unknown", occurredAt: null, reason: "insufficient_evidence",
  });

  // Add first_real_order and first_completed_real_sale manual notes -> still NOT independent_merchant_use.
  const now = await dbNow();
  const { sundayEndUtc, mondayStartUtc, previousWeekUtc } = recentCairoWeekBoundary(now);
  const [firstOrder] = await db.insert(discoveryNotes).values({
    profileId, storeId: store.id, kind: "journey", source: "merchant_reported",
    body: "First real order", journeyKey: "first_real_order", realCommerce: true,
    occurredAt: sundayEndUtc, createdBy: admin.id,
  }).returning();
  const [firstSale] = await db.insert(discoveryNotes).values({
    profileId, storeId: store.id, kind: "journey", source: "founder_observed",
    body: "First completed real sale", journeyKey: "first_completed_real_sale", realCommerce: true,
    occurredAt: mondayStartUtc, createdBy: admin.id,
  }).returning();

  const orderAndSaleOnly = await getDiscoveryJourney(db, founder.sessionToken, profileId);
  expect(orderAndSaleOnly.milestones.find((m) => m.key === "first_real_order")).toMatchObject({
    state: "observed", occurredAt: new Date(sundayEndUtc).toISOString().replace(".000Z", ".000000Z"), source: "merchant_reported",
  });
  expect(orderAndSaleOnly.milestones.find((m) => m.key === "first_completed_real_sale")).toMatchObject({
    state: "observed", source: "founder_observed",
  });
  expect(orderAndSaleOnly.milestones.find((m) => m.key === "independent_merchant_use")).toMatchObject({
    state: "unknown", reason: "insufficient_evidence",
  });

  // Correct firstOrder and then retract it -> neither original nor correction may be revived!
  const [correctedOrder] = await db.insert(discoveryNotes).values({
    profileId, storeId: store.id, kind: "journey", source: "founder_observed",
    body: "Corrected order", journeyKey: "first_real_order", realCommerce: true,
    occurredAt: mondayStartUtc, supersedesId: firstOrder.id, createdBy: admin.id,
  }).returning();
  expect((await getDiscoveryJourney(db, founder.sessionToken, profileId)).milestones.find((m) => m.key === "first_real_order"))
    .toMatchObject({ state: "observed", source: "founder_observed" });
  await db.insert(discoveryNotes).values({
    profileId, storeId: store.id, kind: "journey", source: "founder_observed",
    body: "ignored", journeyKey: "first_real_order", realCommerce: true,
    occurredAt: mondayStartUtc, supersedesId: correctedOrder.id, createdBy: admin.id, retractionReason: "Was a test order",
  });
  expect((await getDiscoveryJourney(db, founder.sessionToken, profileId)).milestones.find((m) => m.key === "first_real_order"))
    .toMatchObject({ state: "unknown", occurredAt: null });

  // One independent use 30 days ago (outside rolling 28-day window) + one inside -> single week only!
  const outOfWindowAt = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000).toISOString();
  await db.insert(discoveryNotes).values([
    {
      profileId, storeId: store.id, kind: "journey", source: "founder_observed",
      body: "Old independent fulfillment", journeyKey: "independent_merchant_use",
      merchantActivity: "fulfillment", independentlyCompleted: true, realCommerce: true,
      occurredAt: outOfWindowAt, createdBy: admin.id,
    },
    {
      profileId, storeId: store.id, kind: "journey", source: "founder_observed",
      body: "Sunday 23:59 Cairo", journeyKey: "independent_merchant_use",
      merchantActivity: "order_entry", independentlyCompleted: true, realCommerce: true,
      occurredAt: sundayEndUtc, createdBy: admin.id,
    },
  ]);
  const [secondSameWeek] = await db.insert(discoveryNotes).values({
    profileId, storeId: store.id, kind: "journey", source: "founder_observed",
    body: "Same Cairo week", journeyKey: "independent_merchant_use",
    merchantActivity: "fulfillment", independentlyCompleted: true, realCommerce: true,
    occurredAt: new Date(new Date(sundayEndUtc).getTime() - 3 * 60 * 60 * 1000).toISOString(),
    createdBy: admin.id,
  }).returning();
  expect(secondSameWeek.id).toBeTruthy();
  const singleWeek = await getDiscoveryJourney(db, founder.sessionToken, profileId);
  expect(singleWeek.independentUse).toMatchObject({ state: "unknown", distinctCairoWeeks: 1 });
  expect(singleWeek.milestones.find((m) => m.key === "independent_merchant_use")).toMatchObject({
    state: "unknown", occurredAt: null, reason: "single_week_observed",
  });

  // Add second independent use 2 minutes later (Monday 00:01 Cairo -> second Cairo week!).
  const [secondWeekUse] = await db.insert(discoveryNotes).values({
    profileId, storeId: store.id, kind: "journey", source: "merchant_reported",
    body: "Monday 00:01 Cairo", journeyKey: "independent_merchant_use",
    merchantActivity: "payment_handling", independentlyCompleted: true, realCommerce: true,
    occurredAt: mondayStartUtc, createdBy: admin.id,
  }).returning();

  const twoWeeks = await getDiscoveryJourney(db, founder.sessionToken, profileId);
  expect(twoWeeks.independentUse.state).toBe("observed");
  expect(twoWeeks.independentUse.distinctCairoWeeks).toBe(2);
  expect(twoWeeks.milestones.find((m) => m.key === "independent_merchant_use")).toMatchObject({
    state: "observed",
    source: "manual_record",
    occurredAt: new Date(mondayStartUtc).toISOString().replace(".000Z", ".000000Z"),
  });

  // Supersede secondWeekUse with a timestamp moved outside the 4-week window -> original must NOT revive!
  await db.insert(discoveryNotes).values({
    profileId, storeId: store.id, kind: "journey", source: "merchant_reported",
    body: "Moved outside window", journeyKey: "independent_merchant_use",
    merchantActivity: "payment_handling", independentlyCompleted: true, realCommerce: true,
    occurredAt: previousWeekUtc < outOfWindowAt ? previousWeekUtc : outOfWindowAt,
    supersedesId: secondWeekUse.id, createdBy: admin.id,
  });
  const afterCorrectionOutsideWindow = await getDiscoveryJourney(db, founder.sessionToken, profileId);
  expect(afterCorrectionOutsideWindow.independentUse.distinctCairoWeeks).toBe(1);
  expect(afterCorrectionOutsideWindow.milestones.find((m) => m.key === "independent_merchant_use")?.state).toBe("unknown");

  // Re-add valid second week on store 1, then relink to secondStore -> store 1 history stays scoped, never attributed to secondStore!
  await db.insert(discoveryNotes).values({
    profileId, storeId: store.id, kind: "journey", source: "founder_observed",
    body: "Valid week 2", journeyKey: "independent_merchant_use",
    merchantActivity: "order_management", independentlyCompleted: true, realCommerce: true,
    occurredAt: mondayStartUtc, createdBy: admin.id,
  });
  await unlinkProfile(profileId, 1);
  await linkProfile(profileId, 2, secondStore.id);

  // Add one week on secondStore -> must NOT combine with store 1!
  await db.insert(discoveryNotes).values({
    profileId, storeId: secondStore.id, kind: "journey", source: "founder_observed",
    body: "Store 2 single week", journeyKey: "independent_merchant_use",
    merchantActivity: "fulfillment", independentlyCompleted: true, realCommerce: true,
    occurredAt: mondayStartUtc, createdBy: admin.id,
  });
  const relinked = await getDiscoveryJourney(db, founder.sessionToken, profileId);
  expect(relinked.store.storeId).toBe(secondStore.id);
  expect(relinked.independentUse.distinctCairoWeeks).toBe(1);
  expect(relinked.milestones.find((m) => m.key === "first_completed_real_sale")?.state).toBe("unknown");
  expect(relinked.milestones.find((m) => m.key === "independent_merchant_use")?.state).toBe("unknown");
  expect(relinked.priorStoreHistory.events.some((e) => e.storeId === store.id && e.action === "discovery.unlink")).toBe(true);
  expect(relinked.priorStoreHistory.journeyEvidence.every((n) => n.storeId === store.id)).toBe(true);
  expect(relinked.priorStoreHistory.journeyEvidence.some((n) => n.id === firstSale.id)).toBe(true);

  // Paginated journey evidence preserves store scope, excludes retracted/superseded rows, and isolates other profile.
  const page1 = await listDiscoveryJourneyEvidence(db, founder.sessionToken, profileId, { limit: 2 });
  const page2 = await listDiscoveryJourneyEvidence(db, founder.sessionToken, profileId, { limit: 2, cursor: page1.nextCursor! });
  expect(page1.items).toHaveLength(2);
  expect(page2.items.length).toBeGreaterThanOrEqual(2);
  const allIds = [...page1.items, ...page2.items].map((i) => i.id);
  expect(allIds).not.toContain(firstOrder.id);
  expect(allIds).not.toContain(correctedOrder.id);
  expect(allIds).not.toContain(secondWeekUse.id);
  const store2Only = await listDiscoveryJourneyEvidence(db, founder.sessionToken, profileId, { storeId: secondStore.id });
  expect(store2Only.items).toHaveLength(1);
  expect(store2Only.items[0].storeId).toBe(secondStore.id);

  // Cross-store/profile isolation on otherProfileId:
  const otherJourney = await getDiscoveryJourney(db, founder.sessionToken, otherProfileId);
  expect(otherJourney.independentUse.distinctCairoWeeks).toBe(0);
  expect(otherJourney.milestones.find((m) => m.key === "first_completed_real_sale")?.state).toBe("unknown");
});

test("PERF-01 & restricted grants: bounded queries and least-privilege SELECT on discovery_notes succeed", async () => {
  const { db } = connection;
  const { admin, founder, store } = fixture;
  const { profileId } = await createProfile({ displayName: "Scale Profile" });
  await linkProfile(profileId, 0, store.id);

  const base = Date.now() - 10 * 24 * 60 * 60 * 1000;
  await db.insert(invitations).values(Array.from({ length: 120 }, (_, idx) => ({
    storeId: store.id,
    email: `scale-${idx}@fixture.test`,
    role: "member" as const,
    tokenHash: hashToken(generateOpaqueToken()),
    createdBy: admin.id,
    createdAt: new Date(base + idx * 1000),
    expiresAt: new Date(base + 3_600_000),
  })));
  await db.insert(discoveryNotes).values(Array.from({ length: 120 }, (_, idx) => ({
    profileId,
    storeId: store.id,
    kind: "journey" as const,
    source: "manual_record" as const,
    body: `Scale note ${idx}`,
    journeyKey: "independent_merchant_use" as const,
    merchantActivity: "order_entry" as const,
    independentlyCompleted: true,
    realCommerce: true,
    occurredAt: new Date(base + idx * 60_000).toISOString(),
    createdBy: admin.id,
  })));

  const role = sql.identifier(`journey_runtime_${randomUUID().replaceAll("-", "")}`);
  const client = postgres(disposable.url, { max: 1, prepare: false });
  const runtime = drizzle(client, { schema });
  await db.execute(sql`create role ${role}`);
  try {
    await db.execute(sql`grant usage on schema public to ${role}`);
    await db.execute(sql`grant select on
      users, founder_mfa_factors, sessions, stores, memberships, invitations,
      administrative_audit_events, manual_wallet_settings, store_shipping_zones, orders,
      channel_connections, channel_updates, notification_bots, notification_delivery_attempts,
      notification_events, notification_targets, products, categories, product_skus, inventory,
      discovery_profiles, discovery_notes
    to ${role}`);
    await runtime.execute(sql`set role ${role}`);

    const started = performance.now();
    const journey = await getDiscoveryJourney(runtime, founder.sessionToken, profileId);
    const evidence = await listDiscoveryJourneyEvidence(runtime, founder.sessionToken, profileId, { limit: 20 });
    expect(performance.now() - started).toBeLessThan(2000);
    expect(journey.store.invitations?.earliestIssuedAt).toBe(new Date(base).toISOString());
    expect(evidence.items).toHaveLength(20);
    expect(evidence.nextCursor).toBeTruthy();
  } finally {
    await client.end({ timeout: 5 });
    await db.execute(sql`drop owned by ${role}`);
    await db.execute(sql`drop role ${role}`);
  }
});
