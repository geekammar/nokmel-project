import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { redirect } from "next/navigation";
import { loadMerchantsDirectoryPage } from "../../src/app/[locale]/admin/merchants/_lib/load-merchants";
import * as merchantDiscoveryModule from "../../src/modules/merchant-discovery";
import * as schema from "../../src/db/schema";
import {
  discoveryNotes, founderMfaFactors, memberships, operationKeys, sessions, stores, users, valueObservations,
} from "../../src/db/schema";
import { authenticateSession, issueSession } from "../../src/modules/identity";
import {
  changeDiscoveryProfile, createDiscoveryProfile,
} from "../../src/modules/merchant-discovery";
import { addCalendarDays, cairoDateOf, listDiscoveryAttention } from "../../src/modules/merchant-discovery/attention";
import {
  correctDiscoveryNote, correctManualJourneyEvidence, createDiscoveryNote, getSupportSummary, listDiscoveryNotes,
  recordManualJourneyEvidence, retractDiscoveryNote, retractManualJourneyEvidence,
} from "../../src/modules/merchant-discovery/notes";
import {
  correctValueObservation, createValueObservation, getValueComparison, listValueObservations, retractValueObservation,
} from "../../src/modules/merchant-discovery/observations";
import { seedVerifiedFounder } from "../fixtures/founder-mfa";
import { createDisposableDatabase, openDatabase, truncateIdentityTables } from "./support";

let disposable: Awaited<ReturnType<typeof createDisposableDatabase>>;
let connection: ReturnType<typeof openDatabase>;
let fixture: Awaited<ReturnType<typeof seed>>;

beforeAll(async () => {
  disposable = await createDisposableDatabase("merchant_discovery_evidence");
  connection = openDatabase(disposable.url);
});
beforeEach(async () => {
  await truncateIdentityTables(connection.db);
  fixture = await seed();
});
afterAll(async () => {
  await connection?.close();
  await disposable?.drop();
});

async function seed() {
  const { db } = connection;
  const [admin, otherAdmin, merchantUser, buyerUser] = await db.insert(users).values([
    { email: "founder@evidence.test", passwordHash: "fixture", isPlatformAdmin: true },
    { email: "other-founder@evidence.test", passwordHash: "fixture", isPlatformAdmin: true },
    { email: "merchant@evidence.test", passwordHash: "fixture" },
    { email: "buyer@evidence.test", passwordHash: "fixture" },
  ]).returning({ id: users.id });
  const founder = await seedVerifiedFounder(db, admin);
  const otherFounder = await seedVerifiedFounder(db, otherAdmin);
  const merchant = await issueSession(db, merchantUser.id);
  const buyer = await issueSession(db, buyerUser.id);
  const merchantPrincipal = await authenticateSession(db, merchant.sessionToken);
  const buyerPrincipal = await authenticateSession(db, buyer.sessionToken);
  if (!merchantPrincipal || !buyerPrincipal) throw new Error("Session fixture failed.");
  const [store, secondStore] = await db.insert(stores).values([
    { name: "Evidence store", status: "active", createdBy: admin.id },
    { name: "Relinked store", status: "draft", createdBy: admin.id },
  ]).returning({ id: stores.id });
  await db.insert(memberships).values({ userId: merchantUser.id, storeId: store.id, role: "owner" });
  return { admin, otherAdmin, founder, otherFounder, merchant, buyer, merchantPrincipal, buyerPrincipal, store, secondStore };
}

function create(fields: Record<string, unknown> = { displayName: "Evidence prospect" }, operationKey = randomUUID()) {
  return createDiscoveryProfile(connection.db, fixture.founder.principal, { fields, operationKey });
}

function command(profileId: string, name: string, expectedRevision: number, extra: object = {}) {
  return changeDiscoveryProfile(connection.db, fixture.founder.principal, profileId,
    { command: name, expectedRevision, operationKey: randomUUID(), ...extra });
}

async function linkedProfile(storeId = fixture.store.id) {
  const { profileId } = await create();
  await command(profileId, "link", 0, { storeId });
  return profileId;
}

const note = (fields: Record<string, unknown>, operationKey = randomUUID()) => ({
  operationKey,
  fields: { source: "founder_observed", occurredAt: "2026-01-05T10:00:00Z", ...fields },
});

const observation = (fields: Record<string, unknown>, operationKey = randomUUID()) => ({
  operationKey,
  fields: {
    phase: "before", source: "founder_observed", observedAt: "2026-01-08T10:00:00Z",
    comparisonContext: "Same order-entry task, 100 orders/week", ...fields,
  },
});

test("notes enforce Founder MFA and approved categories, bounds, hypotheses and support separation", async () => {
  const { db } = connection;
  const { profileId } = await create();
  const base = note({ kind: "general", body: "Synthetic note" });

  for (const actor of [null, fixture.merchantPrincipal, fixture.buyerPrincipal]) {
    await expect(createDiscoveryNote(db, actor, profileId, base)).rejects.toMatchObject({ code: "forbidden" });
    await expect(createDiscoveryNote(db, actor, "invalid", null)).rejects.toMatchObject({ code: "forbidden" });
    await expect(createValueObservation(db, actor, "invalid", null)).rejects.toMatchObject({ code: "forbidden" });
  }
  await expect(listDiscoveryNotes(db, undefined, profileId)).rejects.toMatchObject({ code: "forbidden" });
  await expect(getSupportSummary(db, fixture.merchant.sessionToken, profileId)).rejects.toMatchObject({ code: "forbidden" });

  const session = eq(sessions.id, fixture.founder.principal.sessionId);
  await db.update(sessions).set({ revokedAt: new Date() }).where(session);
  await expect(createDiscoveryNote(db, fixture.founder.principal, profileId, base)).rejects.toMatchObject({ code: "forbidden" });
  await db.update(sessions).set({ revokedAt: null }).where(session);
  await db.update(sessions).set({ expiresAt: new Date(Date.now() - 1_000) }).where(session);
  await expect(createDiscoveryNote(db, fixture.founder.principal, profileId, base)).rejects.toMatchObject({ code: "forbidden" });
  await db.update(sessions).set({ expiresAt: fixture.founder.principal.sessionExpiresAt }).where(session);
  const factor = eq(founderMfaFactors.userId, fixture.founder.principal.userId);
  const [storedFactor] = await db.select({ encryptedSeed: founderMfaFactors.encryptedSeed })
    .from(founderMfaFactors).where(factor);
  await db.update(founderMfaFactors).set({ encryptedSeed: "unusable" }).where(factor);
  await expect(createDiscoveryNote(db, fixture.founder.principal, profileId, base)).rejects.toMatchObject({ code: "forbidden" });
  await db.update(founderMfaFactors).set({ encryptedSeed: storedFactor.encryptedSeed }).where(factor);

  const kinds = ["friction", "feature_request", "positive_value", "stop_reason", "general", "follow_up"] as const;
  for (const kind of kinds) {
    await createDiscoveryNote(db, fixture.founder.principal, profileId,
      note({ kind, body: `Synthetic ${kind}` }));
  }
  const interview = await createDiscoveryNote(db, fixture.founder.principal, profileId,
    note({ kind: "interview", body: "Synthetic interview", durationMinutes: 30, reference: "Interview 3",
      hypotheses: ["H10", "H2"] }));
  const supportTen = await createDiscoveryNote(db, fixture.founder.principal, profileId,
    note({ kind: "support", body: "Synthetic support", durationMinutes: 10 }));
  const supportZero = await createDiscoveryNote(db, fixture.founder.principal, profileId,
    note({ kind: "support", body: "Zero-minute support", durationMinutes: 0 }));
  const supportUnknown = await createDiscoveryNote(db, fixture.founder.principal, profileId,
    note({ kind: "support", body: "Unknown-duration support", durationMinutes: null }));

  const { items: rows } = await listDiscoveryNotes(db, fixture.founder.sessionToken, profileId);
  expect(rows).toHaveLength(kinds.length + 4);
  expect(rows.find(({ id }) => id === interview.evidenceId)).toMatchObject({
    kind: "interview", durationMinutes: 30, reference: "Interview 3", hypotheses: ["H2", "H10"], storeId: null,
    createdBy: fixture.admin.id,
  });
  expect(rows.find(({ id }) => id === supportZero.evidenceId)?.durationMinutes).toBe(0);
  expect(rows.find(({ id }) => id === supportUnknown.evidenceId)?.durationMinutes).toBeNull();
  expect(await getSupportSummary(db, fixture.founder.sessionToken, profileId)).toEqual({
    effectiveSupportCount: 3, knownMinutes: 10, unknownDurationCount: 1,
  });

  for (const invalid of [
    note({ kind: "pilot_history", body: "User-authored internal history" }),
    note({ kind: "unknown", body: "Unknown kind" }),
    note({ kind: "general", body: "x".repeat(2_001) }),
    note({ kind: "general", body: "See https://example.test" }),
    note({ kind: "general", body: "Contact merchant@example.test" }),
    note({ kind: "general", body: "Synthetic", reference: "https://example.test" }),
    note({ kind: "general", body: "Synthetic", hypotheses: ["H1", "H1"] }),
    note({ kind: "general", body: "Synthetic", hypotheses: ["H13"] }),
    note({ kind: "general", body: "Synthetic", durationMinutes: 5 }),
    note({ kind: "support", body: "Synthetic", durationMinutes: 1_441 }),
    note({ kind: "support", body: "Synthetic", durationMinutes: 1.5 }),
    note({ kind: "general", body: "Synthetic", occurredAt: "2999-01-01T00:00:00Z" }),
    { operationKey: randomUUID(), fields: { kind: "general", body: "Synthetic", source: "founder_observed",
      occurredAt: "2026-01-05T10:00:00Z", storeId: fixture.store.id } },
  ]) {
    await expect(createDiscoveryNote(db, fixture.founder.principal, profileId, invalid))
      .rejects.toMatchObject({ code: "invalid_input" });
  }

  const correction = {
    operationKey: randomUUID(), supersedesId: supportUnknown.evidenceId, fields: { durationMinutes: 0 },
  };
  await correctDiscoveryNote(db, fixture.founder.principal, profileId, correction);
  await expect(correctManualJourneyEvidence(db, fixture.founder.principal, profileId, correction))
    .rejects.toMatchObject({ code: "invalid_input" });
  expect(await getSupportSummary(db, fixture.founder.sessionToken, profileId)).toEqual({
    effectiveSupportCount: 3, knownMinutes: 10, unknownDurationCount: 0,
  });
  await expect(retractDiscoveryNote(db, fixture.founder.principal, profileId, {
    operationKey: randomUUID(), supersedesId: supportZero.evidenceId, retractionReason: "Invalid factual payload",
    body: "Caller-supplied replacement",
  })).rejects.toMatchObject({ code: "invalid_input" });
  await retractDiscoveryNote(db, fixture.founder.principal, profileId, {
    operationKey: randomUUID(), supersedesId: supportTen.evidenceId, retractionReason: "Counted interview time by mistake",
  });
  expect(await getSupportSummary(db, fixture.founder.sessionToken, profileId)).toEqual({
    effectiveSupportCount: 2, knownMinutes: 0, unknownDurationCount: 0,
  });
  const { items: effective } = await listDiscoveryNotes(db, fixture.founder.sessionToken, profileId, { effectiveOnly: true });
  expect(effective.map(({ id }) => id)).not.toContain(supportTen.evidenceId);
  expect(effective.map(({ id }) => id)).not.toContain(supportUnknown.evidenceId);
  expect(effective).toHaveLength(kinds.length + 3);
  expect(rows).toHaveLength(kinds.length + 4);
  await expect(db.update(discoveryNotes).set({ body: "Overwrite" }).where(eq(discoveryNotes.id, interview.evidenceId)))
    .rejects.toMatchObject({ cause: { code: "23514" } });
});

test("journey evidence requires explicit real commerce and the linked store, then preserves historical store scope", async () => {
  const { db } = connection;
  const profileId = await linkedProfile();
  const first = await recordManualJourneyEvidence(db, fixture.founder.principal, profileId, {
    operationKey: randomUUID(),
    fields: { body: "First real order", journeyKey: "first_real_order", source: "merchant_reported",
      occurredAt: "2025-01-05T10:00:00Z", realCommerce: true },
  });
  const independent = await recordManualJourneyEvidence(db, fixture.founder.principal, profileId, {
    operationKey: randomUUID(),
    fields: { body: "Merchant packed two real orders", journeyKey: "independent_merchant_use",
      merchantActivity: "fulfillment", independentlyCompleted: true, source: "founder_observed",
      occurredAt: "2025-01-05T22:01:00Z", realCommerce: true },
  });
  const query = { kind: "journey", effectiveOnly: true } as const;
  expect((await listDiscoveryNotes(db, fixture.founder.sessionToken, profileId, query)).items).toMatchObject([
    { id: expect.any(String), storeId: fixture.store.id, journeyKey: "independent_merchant_use" },
    { id: first.evidenceId, storeId: fixture.store.id, journeyKey: "first_real_order" },
  ]);

  const unlinked = await create();
  for (const [profile, fields] of [
    [unlinked.profileId, { body: "Unlinked", journeyKey: "first_real_order", source: "manual_record",
      occurredAt: "2025-01-05T10:00:00Z", realCommerce: true }],
    [profileId, { body: "Not real", journeyKey: "first_real_order", source: "manual_record",
      occurredAt: "2025-01-05T10:00:00Z", realCommerce: false }],
    [profileId, { body: "Missing attestation", journeyKey: "first_real_order", source: "manual_record",
      occurredAt: "2025-01-05T10:00:00Z" }],
    [profileId, { body: "No activity", journeyKey: "independent_merchant_use", source: "manual_record",
      occurredAt: "2025-01-05T10:00:00Z", realCommerce: true, independentlyCompleted: true }],
    [profileId, { body: "Not independent", journeyKey: "independent_merchant_use", merchantActivity: "order_entry",
      source: "manual_record", occurredAt: "2025-01-05T10:00:00Z", realCommerce: true, independentlyCompleted: false }],
    [profileId, { body: "Future", journeyKey: "first_real_order", source: "manual_record",
      occurredAt: "2999-01-05T10:00:00Z", realCommerce: true }],
  ] as const) {
    await expect(recordManualJourneyEvidence(db, fixture.founder.principal, profile, {
      operationKey: randomUUID(), fields,
    })).rejects.toMatchObject({ code: profile === unlinked.profileId ? "conflict" : "invalid_input" });
  }

  await command(profileId, "unlink", 1);
  await command(profileId, "link", 2, { storeId: fixture.secondStore.id });
  const corrected = await correctDiscoveryNote(db, fixture.founder.principal, profileId, {
    operationKey: randomUUID(), supersedesId: first.evidenceId,
    fields: { body: "Corrected first real order timing", occurredAt: "2025-01-05T10:15:00Z" },
  });
  const correctedRow = (await db.select().from(discoveryNotes).where(eq(discoveryNotes.id, corrected.evidenceId)))[0];
  expect(correctedRow).toMatchObject({
    storeId: fixture.store.id, journeyKey: "first_real_order", realCommerce: true,
    supersedesId: first.evidenceId, body: "Corrected first real order timing",
  });
  const secondStoreEvidence = await recordManualJourneyEvidence(db, fixture.founder.principal, profileId, {
    operationKey: randomUUID(),
    fields: { body: "First completed real sale", journeyKey: "first_completed_real_sale", source: "merchant_reported",
      occurredAt: "2025-01-06T10:00:00Z", realCommerce: true },
  });
  expect((await db.select().from(discoveryNotes).where(eq(discoveryNotes.id, secondStoreEvidence.evidenceId)))[0])
    .toMatchObject({ storeId: fixture.secondStore.id });

  const withdrawal = await retractDiscoveryNote(db, fixture.founder.principal, profileId, {
    operationKey: randomUUID(), supersedesId: corrected.evidenceId, retractionReason: "Founder-assisted, not independent commerce",
  });
  expect((await db.select().from(discoveryNotes).where(eq(discoveryNotes.id, withdrawal.evidenceId)))[0]).toMatchObject({
    storeId: fixture.store.id, supersedesId: corrected.evidenceId, retractionReason: "Founder-assisted, not independent commerce",
    body: "Corrected first real order timing", occurredAt: correctedRow.occurredAt,
  });
  expect((await listDiscoveryNotes(db, fixture.founder.sessionToken, profileId, query)).items.map(({ id }) => id))
    .toEqual([secondStoreEvidence.evidenceId, independent.evidenceId]);
  const historical = await listDiscoveryNotes(db, fixture.founder.sessionToken, profileId, {
    kind: "journey", storeId: fixture.store.id, limit: 1,
  });
  expect(historical.items.map(({ id }) => id)).toEqual([independent.evidenceId]);
  const older = await listDiscoveryNotes(db, fixture.founder.sessionToken, profileId, {
    kind: "journey", storeId: fixture.store.id, cursor: historical.nextCursor!,
  });
  expect(older.items).toHaveLength(3);
  expect(older.items.every(({ effective, storeId }) => !effective && storeId === fixture.store.id)).toBe(true);
  await expect(correctDiscoveryNote(db, fixture.founder.principal, profileId, {
    operationKey: randomUUID(), supersedesId: withdrawal.evidenceId, fields: { body: "No resurrection" },
  })).rejects.toMatchObject({ code: "conflict" });
  await expect(retractDiscoveryNote(db, fixture.founder.principal, profileId, {
    operationKey: randomUUID(), supersedesId: first.evidenceId, retractionReason: "Already superseded",
  })).rejects.toMatchObject({ code: "conflict" });

  const other = await create();
  await expect(correctDiscoveryNote(db, fixture.founder.principal, other.profileId, {
    operationKey: randomUUID(), supersedesId: secondStoreEvidence.evidenceId, fields: { body: "Wrong profile" },
  })).rejects.toMatchObject({ code: "not_found" });

  await command(profileId, "archive", 3);
  await expect(recordManualJourneyEvidence(db, fixture.founder.principal, profileId, {
    operationKey: randomUUID(),
    fields: { body: "Archived", journeyKey: "first_real_order", source: "manual_record",
      occurredAt: "2025-01-07T10:00:00Z", realCommerce: true },
  })).rejects.toMatchObject({ code: "conflict" });
  await expect(retractManualJourneyEvidence(db, fixture.founder.principal, profileId, {
    operationKey: randomUUID(), supersedesId: secondStoreEvidence.evidenceId, retractionReason: "Mistaken sale",
  })).resolves.toMatchObject({ replayed: false });
});

test("value observations preserve exact decimals, zero and unknown, and reject invalid comparisons", async () => {
  const { db } = connection;
  const { profileId } = await create();
  const context = "Same order-entry task, 100 orders/week";
  const period = { periodStart: "2026-01-01", periodEnd: "2026-01-07" };
  const before = await createValueObservation(db, fixture.founder.principal, profileId, observation({
    metric: "order_entry_duration", numericValue: "12.375", comparisonContext: context, ...period,
  }));
  const after = await createValueObservation(db, fixture.founder.principal, profileId, observation({
    metric: "order_entry_duration", phase: "after", numericValue: "15.5", comparisonContext: context, ...period,
  }));
  const zero = await createValueObservation(db, fixture.founder.principal, profileId, observation({
    metric: "lost_orders", numericValue: "0", unit: "count", comparisonContext: context, ...period,
  }));
  const seven = await createValueObservation(db, fixture.founder.principal, profileId, observation({
    metric: "lost_orders", phase: "after", numericValue: "7", unit: "count", comparisonContext: context, ...period,
  }));
  const qualitative = await createValueObservation(db, fixture.founder.principal, profileId, observation({
    metric: "perceived_value", qualitativeText: "Founder describes less evening admin", comparisonContext: context,
  }));

  expect(await getValueComparison(db, fixture.founder.sessionToken, before.evidenceId, after.evidenceId)).toMatchObject({
    comparable: true, absoluteDifference: "3.125", signedDifference: "3.125", percentageChange: "25.25",
  });
  expect(await getValueComparison(db, fixture.founder.sessionToken, zero.evidenceId, seven.evidenceId)).toMatchObject({
    comparable: true, absoluteDifference: "7", percentageChange: null, percentageUnavailableReason: "zero_baseline",
  });
  expect(await getValueComparison(db, fixture.founder.sessionToken, before.evidenceId, seven.evidenceId))
    .toEqual({ comparable: false, reason: "different_metric" });
  expect(await getValueComparison(db, fixture.founder.sessionToken, qualitative.evidenceId, qualitative.evidenceId))
    .toEqual({ comparable: false, reason: "qualitative_metric" });

  for (const invalid of [
    { metric: "order_entry_duration", numericValue: 12.375 },
    { metric: "order_entry_duration", numericValue: "12.3750" },
    { metric: "order_entry_duration", numericValue: "1e2" },
    { metric: "order_entry_duration", numericValue: "-1" },
    { metric: "lost_orders", numericValue: "1.0", unit: "count" },
    { metric: "lost_orders", numericValue: "1", unit: "seconds" },
    { metric: "perceived_value", numericValue: "4", unit: "count" },
    { metric: "perceived_value", qualitativeText: "x".repeat(1_001) },
    { metric: "order_entry_duration", numericValue: "1", comparisonContext: "See https://example.test" },
    { metric: "order_entry_duration", numericValue: "1", periodStart: "2026-01-02", periodEnd: "2026-01-01" },
  ] as const) {
    await expect(createValueObservation(db, fixture.founder.principal, profileId, observation(invalid)))
      .rejects.toMatchObject({ code: "invalid_input" });
  }

  const corrected = await correctValueObservation(db, fixture.founder.principal, profileId, {
    operationKey: randomUUID(), supersedesId: after.evidenceId, fields: { numericValue: "18.125" },
  });
  expect(await getValueComparison(db, fixture.founder.sessionToken, before.evidenceId, corrected.evidenceId)).toMatchObject({
    comparable: true, comparisonValue: "18.125", absoluteDifference: "5.75", percentageChange: "46.46",
  });
  const { items: effective } = await listValueObservations(db, fixture.founder.sessionToken, profileId, { effectiveOnly: true });
  expect(effective.map(({ id }) => id)).not.toContain(after.evidenceId);
  expect((await listValueObservations(db, fixture.founder.sessionToken, profileId)).items.map(({ id }) => id))
    .toContain(after.evidenceId);

  await expect(retractValueObservation(db, fixture.founder.principal, profileId, {
    operationKey: randomUUID(), supersedesId: corrected.evidenceId, retractionReason: "Invalid factual payload",
    numericValue: "1",
  })).rejects.toMatchObject({ code: "invalid_input" });
  await retractValueObservation(db, fixture.founder.principal, profileId, {
    operationKey: randomUUID(), supersedesId: corrected.evidenceId, retractionReason: "Measurement included setup time",
  });
  expect(await getValueComparison(db, fixture.founder.sessionToken, before.evidenceId, corrected.evidenceId))
    .toEqual({ comparable: false, reason: "not_effective" });
  expect((await listValueObservations(db, fixture.founder.sessionToken, profileId, { effectiveOnly: true }))
    .items.map(({ id }) => id)).not.toContain(corrected.evidenceId);
  await expect(db.delete(valueObservations).where(eq(valueObservations.id, before.evidenceId)))
    .rejects.toMatchObject({ cause: { code: "23514" } });
});

test("evidence history preserves microseconds and UUID ties, including when a filter hides a successor", async () => {
  const { db } = connection;
  const { founder } = fixture;
  const profileId = await linkedProfile();
  const older = "2026-01-05T10:00:00.000001Z";
  const later = "2026-01-05T10:00:00.000002Z";
  for (const instant of [older, later, later]) {
    await createDiscoveryNote(db, founder.principal, profileId,
      note({ kind: "general", body: "Timed evidence", occurredAt: instant }));
    await createValueObservation(db, founder.principal, profileId,
      observation({ metric: "lost_orders", numericValue: "1", observedAt: instant }));
  }
  for (const list of [listDiscoveryNotes, listValueObservations] as const) {
    const read = (query?: URLSearchParams) => list(db, founder.sessionToken, profileId, query);
    const all = await read();
    expect(all.items).toHaveLength(3);
    expect(all.items[0].id > all.items[1].id).toBe(true);
    const query = new URLSearchParams("limit=1");
    const first = await read(query);
    expect(first.nextCursor).toBe(`${later}.${all.items[0].id}`);
    query.set("cursor", first.nextCursor!);
    const second = await read(query);
    expect(second.nextCursor).toBe(`${later}.${all.items[1].id}`);
    query.set("cursor", second.nextCursor!);
    expect(await read(query)).toEqual({ items: [all.items[2]], nextCursor: null });
    for (const malformed of ["limit=51", "limit=1&limit=2", "unknown=x", "cursor=bad", "effectiveOnly=yes"]) {
      await expect(read(new URLSearchParams(malformed))).rejects.toMatchObject({ code: "invalid_input" });
    }
    await expect(list(db, undefined, "invalid", new URLSearchParams("cursor=bad")))
      .rejects.toMatchObject({ code: "forbidden" });
  }
  const { items: original } = await listValueObservations(db, founder.sessionToken, profileId);
  const successor = await correctValueObservation(db, founder.principal, profileId, {
    operationKey: randomUUID(), supersedesId: original[0].id, fields: { observedAt: "2026-01-05T10:00:01.000003Z" },
  });
  const filtered = await listValueObservations(db, founder.sessionToken, profileId, {
    effectiveOnly: true, metric: "lost_orders", storeId: fixture.store.id,
    cursor: `2026-01-05T10:00:00.000003Z.${original[0].id}`,
  });
  expect(filtered.items.map(({ id }) => id)).toEqual(original.slice(1).map(({ id }) => id));
  const otherMetric = await listValueObservations(db, founder.sessionToken, profileId, { metric: "tool_count" });
  expect(otherMetric.items).toEqual([]);
  const correctedAgain = await correctValueObservation(db, founder.principal, profileId, {
    operationKey: randomUUID(), supersedesId: successor.evidenceId, fields: { numericValue: "2" },
  });
  expect((await listValueObservations(db, founder.sessionToken, profileId, { effectiveOnly: true })).items[0]).toMatchObject({
    id: correctedAgain.evidenceId, observedAt: "2026-01-05T10:00:01.000003Z",
  });
});

test("corrections are serialized, replays are minimal and the full successor chain prevents resurrection", async () => {
  const { db } = connection;
  const { profileId } = await create();
  const key = randomUUID();
  const created = await createValueObservation(db, fixture.founder.principal, profileId, observation({
    metric: "order_admin_duration", numericValue: "40",
  }, key));
  expect(await createValueObservation(db, fixture.founder.principal, profileId, observation({
    metric: "order_admin_duration", numericValue: "40",
  }, key))).toMatchObject({ evidenceId: created.evidenceId, replayed: true });
  await expect(createValueObservation(db, fixture.founder.principal, profileId, observation({
    metric: "order_admin_duration", numericValue: "41",
  }, key))).rejects.toMatchObject({ code: "conflict" });
  const [operation] = await db.select({ result: operationKeys.result }).from(operationKeys)
    .where(eq(operationKeys.key, key));
  expect(JSON.stringify(operation.result)).not.toContain("order_admin_duration");
  expect(JSON.stringify(operation.result)).not.toContain("Same order-entry");

  const results = await Promise.allSettled([
    correctValueObservation(db, fixture.founder.principal, profileId, {
      operationKey: randomUUID(), supersedesId: created.evidenceId, fields: { numericValue: "35.5" },
    }),
    correctValueObservation(db, fixture.founder.principal, profileId, {
      operationKey: randomUUID(), supersedesId: created.evidenceId, fields: { numericValue: "36.5" },
    }),
  ]);
  const fulfilled = results.filter(({ status }) => status === "fulfilled");
  const rejected = results.filter(({ status }) => status === "rejected");
  expect(fulfilled).toHaveLength(1);
  expect(rejected).toHaveLength(1);
  expect(rejected[0]).toMatchObject({ reason: { code: "conflict" } });
  const successor = fulfilled[0].status === "fulfilled" ? fulfilled[0].value : undefined;
  expect(successor).toBeDefined();
  await expect(correctValueObservation(db, fixture.founder.principal, profileId, {
    operationKey: randomUUID(), supersedesId: created.evidenceId, fields: { numericValue: "37.5" },
  })).rejects.toMatchObject({ code: "conflict" });
  await expect(retractValueObservation(db, fixture.founder.principal, profileId, {
    operationKey: randomUUID(), supersedesId: created.evidenceId, retractionReason: "Competing branch",
  })).rejects.toMatchObject({ code: "conflict" });

  const withdrawal = await retractValueObservation(db, fixture.founder.principal, profileId, {
    operationKey: randomUUID(), supersedesId: successor!.evidenceId, retractionReason: "Wrong workflow",
  });
  const { items: effective } = await listValueObservations(db, fixture.founder.sessionToken, profileId, { effectiveOnly: true });
  expect(effective).toHaveLength(0);
  expect(await getValueComparison(db, fixture.founder.sessionToken, successor!.evidenceId, withdrawal.evidenceId))
    .toEqual({ comparable: false, reason: "not_effective" });
  expect(await db.select().from(valueObservations).where(eq(valueObservations.id, created.evidenceId)))
    .toHaveLength(1);
  await expect(retractValueObservation(db, fixture.founder.principal, profileId, {
    operationKey: randomUUID(), supersedesId: withdrawal.evidenceId, retractionReason: "Retract a retraction",
  })).rejects.toMatchObject({ code: "conflict" });
});

test("attention is bounded, deduplicated by profile and reason, excludes archived/stopped and uses Cairo dates", async () => {
  const { db } = connection;
  expect(await listDiscoveryAttention(db, fixture.founder.sessionToken)).toEqual([]);
  const today = cairoDateOf(new Date());
  const yesterday = addCalendarDays(today, -1);
  const soon = addCalendarDays(today, 2);
  const later = addCalendarDays(today, 10);
  const overdue = await create({ displayName: "Overdue follow-up", followUpDate: yesterday,
    nextAction: "Call back" });
  const dueToday = await create({ displayName: "Due follow-up", followUpDate: today });
  const reviewSoon = await create({ displayName: "Review soon", pilotState: "participating", pilotReviewDate: soon });
  const reviewOverdue = await create({ displayName: "Review overdue", pilotState: "participating", pilotReviewDate: yesterday });
  const reviewLater = await create({ displayName: "Review later", pilotState: "participating", pilotReviewDate: later });
  const proposedReview = await create({ displayName: "Proposed with review", pilotState: "proposed", pilotReviewDate: soon });
  const baselinePresent = await create({ displayName: "Baseline present", pilotState: "participating",
    pilotReviewDate: later });
  await createValueObservation(db, fixture.founder.principal, baselinePresent.profileId, observation({
    metric: "lost_orders", numericValue: "2", unit: "count",
  }));
  const relinked = await create({ displayName: "Needs a baseline under the new store", pilotState: "participating" });
  await command(relinked.profileId, "link", 0, { storeId: fixture.store.id });
  await createValueObservation(db, fixture.founder.principal, relinked.profileId,
    observation({ metric: "lost_orders", numericValue: "2" }));
  await command(relinked.profileId, "unlink", 1);
  await command(relinked.profileId, "link", 2, { storeId: fixture.secondStore.id });
  const archived = await create({ displayName: "Archived", followUpDate: yesterday });
  await command(archived.profileId, "archive", 0);
  const stopped = await create({ displayName: "Stopped", pilotState: "stopped", followUpDate: yesterday });

  const items = await listDiscoveryAttention(db, fixture.founder.sessionToken);
  expect(items.every(({ evidenceAt }) => evidenceAt === null)).toBe(true);
  expect(items.every((item) =>
    Object.keys(item).sort().join(",") === "displayName,dueDate,evidenceAt,nextAction,profileId,reason"
  )).toBe(true);
  const pairs = items.map(({ profileId, reason }) => `${profileId}:${reason}`);
  expect(new Set(pairs).size).toBe(pairs.length);
  expect(items.find(({ profileId }) => profileId === overdue.profileId)).toMatchObject({
    displayName: "Overdue follow-up", reason: "follow_up_due", dueDate: yesterday, nextAction: "Call back",
  });
  expect(items.find(({ profileId }) => profileId === dueToday.profileId)).toMatchObject({
    displayName: "Due follow-up", reason: "follow_up_due", dueDate: today,
  });
  expect(items.find(({ profileId }) => profileId === reviewSoon.profileId)).toMatchObject({
    displayName: "Review soon", reason: "review_due", dueDate: soon,
  });
  expect(items.find(({ profileId }) => profileId === reviewOverdue.profileId)).toMatchObject({
    displayName: "Review overdue", reason: "review_due", dueDate: yesterday,
  });
  expect(items.find(({ profileId }) => profileId === reviewLater.profileId)).toMatchObject({
    displayName: "Review later", reason: "missing_baseline", dueDate: null,
  });
  expect(items.some(({ profileId }) => profileId === baselinePresent.profileId)).toBe(false);
  expect(pairs).toContain(`${relinked.profileId}:missing_baseline`);
  expect(pairs).toContain(`${proposedReview.profileId}:review_due`);
  expect(items.some(({ profileId }) => profileId === archived.profileId)).toBe(false);
  expect(items.some(({ profileId }) => profileId === stopped.profileId)).toBe(false);
  expect(pairs.indexOf(`${overdue.profileId}:follow_up_due`))
    .toBeLessThan(pairs.indexOf(`${reviewOverdue.profileId}:review_due`));
  expect(pairs.indexOf(`${reviewOverdue.profileId}:review_due`))
    .toBeLessThan(pairs.indexOf(`${dueToday.profileId}:follow_up_due`));
  expect(pairs.indexOf(`${dueToday.profileId}:follow_up_due`))
    .toBeLessThan(pairs.indexOf(`${reviewSoon.profileId}:review_due`));
  expect(pairs.indexOf(`${reviewSoon.profileId}:review_due`))
    .toBeLessThan(pairs.indexOf(`${reviewSoon.profileId}:missing_baseline`));

  for (let index = 0; index < 25; index += 1) {
    await create({ displayName: `Participating ${index}`, pilotState: "participating" });
  }
  expect(await listDiscoveryAttention(db, fixture.founder.sessionToken)).toHaveLength(20);
  expect(await listDiscoveryAttention(db, fixture.founder.sessionToken, { limit: "5" })).toHaveLength(5);
  await expect(listDiscoveryAttention(db, fixture.founder.sessionToken, { limit: 21 }))
    .rejects.toMatchObject({ code: "invalid_input" });
  await expect(listDiscoveryAttention(db, undefined)).rejects.toMatchObject({ code: "forbidden" });
  await expect(listDiscoveryAttention(db, fixture.merchant.sessionToken)).rejects.toMatchObject({ code: "forbidden" });
  await expect(listDiscoveryAttention(db, fixture.buyer.sessionToken)).rejects.toMatchObject({ code: "forbidden" });
});

test("an attention projection failure is not converted into an empty success", async () => {
  const { db } = connection;
  const renamed = "value_observations_attention_failure";
  await db.execute(sql.raw(`alter table value_observations rename to ${renamed}`));
  try {
    await expect(listDiscoveryAttention(db, fixture.founder.sessionToken)).rejects.toBeTruthy();
  } finally {
    await db.execute(sql.raw(`alter table ${renamed} rename to value_observations`));
  }
  expect(await listDiscoveryAttention(db, fixture.founder.sessionToken)).toEqual([]);
});

test("directory page loader resets effective filters on invalid_input, handles operational read failures and recovery, and never swallows auth or control flow", async () => {
  const { db } = connection;
  await createDiscoveryProfile(db, fixture.founder.principal, {
    operationKey: randomUUID(),
    fields: { displayName: "Loader Fixture One" },
  });

  // R03: invalid enum, invalid date, incompatible follow-up, invalid cursor all reset effectiveFilters to default
  for (const rawQuery of [
    { segment: "BOGUS", q: "Loader" },
    { followUpFrom: "2026-02-30", q: "Loader" },
    { followUp: "unset", followUpFrom: "2026-12-01" },
    { cursor: "bad-cursor", q: "Loader" },
  ]) {
    const res = await loadMerchantsDirectoryPage(db, fixture.founder.sessionToken, rawQuery);
    expect(res.invalidQuery).toBe(true);
    expect(res.ignoredQueryParams).toBe(false);
    expect(res.unavailable).toBe(false);
    expect(res.effectiveFilters.toString()).toBe("");
    expect(res.page?.items.map((item) => item.displayName)).toEqual(["Loader Fixture One"]);
  }

  // Unknown parameter alongside valid filter preserves the valid filter and marks ignoredQueryParams
  const unknown = await loadMerchantsDirectoryPage(db, fixture.founder.sessionToken, {
    bogus: "1", q: "Loader",
  });
  expect(unknown.invalidQuery).toBe(false);
  expect(unknown.ignoredQueryParams).toBe(true);
  expect(unknown.effectiveFilters.toString()).toBe("q=Loader");
  expect(unknown.page?.items.map((item) => item.displayName)).toEqual(["Loader Fixture One"]);

  // R04: ordinary DB read failure sets unavailable=true without failing attention or returning empty items
  await db.execute(sql.raw("alter table stores rename to stores_loader_failure"));
  try {
    const failed = await loadMerchantsDirectoryPage(db, fixture.founder.sessionToken, { q: "Loader" });
    expect(failed.unavailable).toBe(true);
    expect(failed.page).toBeNull();
    expect(failed.attentionUnavailable).toBe(false);
    expect(failed.effectiveFilters.toString()).toBe("q=Loader");
  } finally {
    await db.execute(sql.raw("alter table stores_loader_failure rename to stores"));
  }

  // Recovery after DB failure
  const recovered = await loadMerchantsDirectoryPage(db, fixture.founder.sessionToken, { q: "Loader" });
  expect(recovered.unavailable).toBe(false);
  expect(recovered.page?.items.map((item) => item.displayName)).toEqual(["Loader Fixture One"]);

  // R04: authorization failures must never be swallowed as unavailable or empty
  await expect(loadMerchantsDirectoryPage(db, undefined, {})).rejects.toMatchObject({ code: "forbidden" });
  await expect(loadMerchantsDirectoryPage(db, fixture.merchant.sessionToken, {})).rejects.toMatchObject({
    code: "forbidden",
  });
  await expect(loadMerchantsDirectoryPage(db, fixture.buyer.sessionToken, {})).rejects.toMatchObject({
    code: "forbidden",
  });

  // R04: framework control-flow exceptions (e.g. redirect) must propagate untouched
  const spy = vi.spyOn(merchantDiscoveryModule, "listDiscoveryProfiles").mockImplementationOnce(() => {
    redirect("/en/login");
  });
  try {
    await expect(loadMerchantsDirectoryPage(db, fixture.founder.sessionToken, {})).rejects.toThrow("NEXT_REDIRECT");
  } finally {
    spy.mockRestore();
  }
});

test("notes and observations work with insert/read-only evidence privileges", async () => {
  const { db } = connection;
  const profileId = await linkedProfile();
  const { founder } = fixture;
  const role = sql.identifier(`discovery_c_${randomUUID().replaceAll("-", "")}`);
  const client = postgres(disposable.url, { max: 1, prepare: false, ssl: false });
  const runtime = drizzle(client, { schema });
  await db.execute(sql`create role ${role}`);
  try {
    await db.execute(sql`grant usage on schema public to ${role}`);
    await db.execute(sql`grant select on users, sessions, founder_mfa_factors, discovery_profiles to ${role}`);
    await db.execute(sql`grant update (id) on users, sessions to ${role}`);
    await db.execute(sql`grant update (user_id) on founder_mfa_factors to ${role}`);
    await db.execute(sql`grant update (revision) on discovery_profiles to ${role}`);
    await db.execute(sql`grant select, insert on discovery_notes, value_observations, operation_keys to ${role}`);
    await runtime.execute(sql`set role ${role}`);

    const journey = await recordManualJourneyEvidence(runtime, founder.principal, profileId, note({
      body: "Restricted journey note", journeyKey: "first_real_order", realCommerce: true,
    }));
    const measured = await createValueObservation(runtime, founder.principal, profileId, observation({
      metric: "lost_orders", numericValue: "0",
    }));
    await retractManualJourneyEvidence(runtime, founder.principal, profileId, {
      operationKey: randomUUID(), supersedesId: journey.evidenceId, retractionReason: "Wrong order",
    });
    await correctValueObservation(runtime, founder.principal, profileId, {
      operationKey: randomUUID(), supersedesId: measured.evidenceId, fields: { numericValue: "1" },
    });
    expect((await listDiscoveryNotes(runtime, founder.sessionToken, profileId, { effectiveOnly: true })).items)
      .toEqual([]);
    expect((await listValueObservations(runtime, founder.sessionToken, profileId, { effectiveOnly: true })).items)
      .toMatchObject([{ numericValue: "1" }]);
    for (const table of ["discovery_notes", "value_observations"]) {
      const relation = sql.identifier(table);
      await expect(runtime.execute(sql`update ${relation} set id = id`)).rejects.toMatchObject({ cause: { code: "42501" } });
      await expect(runtime.execute(sql`delete from ${relation}`)).rejects.toMatchObject({ cause: { code: "42501" } });
      await expect(runtime.execute(sql`truncate ${relation}`)).rejects.toMatchObject({ cause: { code: "42501" } });
    }
  } finally {
    await client.end({ timeout: 5 });
    await db.execute(sql`drop owned by ${role}`);
    await db.execute(sql`drop role ${role}`);
  }
});
