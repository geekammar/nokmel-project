import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, test } from "vitest";
import { stores, users } from "../../src/db/schema";
import { changeDiscoveryProfile, createDiscoveryProfile } from "../../src/modules/merchant-discovery";
import { getDiscoveryJourney, listDiscoveryJourneyEvidence } from "../../src/modules/merchant-discovery/journey";
import {
  correctManualJourneyEvidence, listDiscoveryNotes, recordManualJourneyEvidence, retractManualJourneyEvidence,
} from "../../src/modules/merchant-discovery/notes";
import { seedVerifiedFounder } from "../fixtures/founder-mfa";
import { createDisposableDatabase, openDatabase } from "./support";

let disposable: Awaited<ReturnType<typeof createDisposableDatabase>>;
let connection: ReturnType<typeof openDatabase>;

beforeAll(async () => {
  disposable = await createDisposableDatabase("discovery_bcd");
  connection = openDatabase(disposable.url);
});

afterAll(async () => {
  await connection?.close();
  await disposable?.drop();
});

test("C journey writes drive B milestones without crossing relinked stores or reviving withdrawals", async () => {
  const { db } = connection;
  const [admin] = await db.insert(users).values({
    email: "founder@discovery-integration.test", passwordHash: "fixture", isPlatformAdmin: true,
  }).returning({ id: users.id });
  const { principal, sessionToken } = await seedVerifiedFounder(db, admin);
  const [storeA, storeB] = await db.insert(stores).values([
    { name: "Historical store", createdBy: admin.id },
    { name: "Current store", createdBy: admin.id },
  ]).returning({ id: stores.id });
  const { profileId, revision } = await createDiscoveryProfile(db, principal, {
    operationKey: randomUUID(), fields: { displayName: "Journey integration" },
  });
  const firstLink = await changeDiscoveryProfile(db, principal, profileId, {
    operationKey: randomUUID(), expectedRevision: revision, command: "link", storeId: storeA.id,
  });
  const createEvidence = (occurredAt: string) => recordManualJourneyEvidence(db, principal, profileId, {
    operationKey: randomUUID(),
    fields: {
      journeyKey: "first_real_order", source: "merchant_reported", realCommerce: true,
      body: "The merchant reported a first real order", occurredAt,
    },
  });
  const milestone = async () => (await getDiscoveryJourney(db, sessionToken, profileId))
    .milestones.find(({ key }) => key === "first_real_order");

  const first = await createEvidence("2025-01-05T10:00:00.000001Z");
  expect(await milestone()).toMatchObject({ state: "observed", occurredAt: "2025-01-05T10:00:00.000001Z" });
  const corrected = await correctManualJourneyEvidence(db, principal, profileId, {
    operationKey: randomUUID(), supersedesId: first.evidenceId,
    fields: { occurredAt: "2025-01-06T10:00:00.000002Z" },
  });
  expect(await milestone()).toMatchObject({ state: "observed", occurredAt: "2025-01-06T10:00:00.000002Z" });

  const unlink = await changeDiscoveryProfile(db, principal, profileId, {
    operationKey: randomUUID(), expectedRevision: firstLink.revision, command: "unlink",
  });
  await changeDiscoveryProfile(db, principal, profileId, {
    operationKey: randomUUID(), expectedRevision: unlink.revision, command: "link", storeId: storeB.id,
  });
  expect(await milestone()).toMatchObject({ state: "unknown", occurredAt: null });
  const current = await createEvidence("2025-01-07T10:00:00.000003Z");
  expect(await milestone()).toMatchObject({ state: "observed", occurredAt: "2025-01-07T10:00:00.000003Z" });
  const withdrawal = await retractManualJourneyEvidence(db, principal, profileId, {
    operationKey: randomUUID(), supersedesId: corrected.evidenceId, retractionReason: "Wrong historical store activity",
  });
  const historical = await listDiscoveryNotes(db, sessionToken, profileId, { kind: "journey", storeId: storeA.id });
  expect(historical.items.map(({ id }) => id)).toEqual(expect.arrayContaining([
    first.evidenceId, corrected.evidenceId, withdrawal.evidenceId,
  ]));
  expect(historical.items.every(({ effective }) => !effective)).toBe(true);
  expect((await listDiscoveryJourneyEvidence(db, sessionToken, profileId)).items)
    .toMatchObject([{ id: current.evidenceId, storeId: storeB.id }]);

  await retractManualJourneyEvidence(db, principal, profileId, {
    operationKey: randomUUID(), supersedesId: current.evidenceId, retractionReason: "Order was a test",
  });
  expect(await milestone()).toMatchObject({ state: "unknown", occurredAt: null });
});
