import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { POST as commercialRoute } from "../../src/app/api/admin/merchants/[profileId]/commercial/route";
import { POST as journeyRoute } from "../../src/app/api/admin/merchants/[profileId]/journey/evidence/route";
import { POST as notesRoute } from "../../src/app/api/admin/merchants/[profileId]/notes/route";
import { POST as observationsRoute } from "../../src/app/api/admin/merchants/[profileId]/observations/route";
import { closeDatabase } from "../../src/db/client";
import { memberships, sessions, stores, users } from "../../src/db/schema";
import {
  changeDiscoveryProfile, createDiscoveryProfile, getCommercialEvidenceSummary, getSupportSummary, getValueComparison,
  listCommercialEvidence, listDiscoveryJourneyEvidence, listDiscoveryNotes, listValueObservations,
} from "../../src/modules/merchant-discovery";
import { authenticateSession, issueSession, requireMerchantAccess } from "../../src/modules/identity";
import { CSRF_COOKIE, CSRF_HEADER, SESSION_COOKIE } from "../../src/shared/cookies";
import { seedVerifiedFounder } from "../fixtures/founder-mfa";
import { createDisposableDatabase, openDatabase, truncateIdentityTables } from "./support";

let disposable: Awaited<ReturnType<typeof createDisposableDatabase>>;
let connection: ReturnType<typeof openDatabase>;
let fixture: Awaited<ReturnType<typeof seed>>;
const origin = "https://merchant-console.example.test";

beforeAll(async () => {
  disposable = await createDisposableDatabase("merchant_console_routes");
  connection = openDatabase(disposable.url);
});
beforeEach(async () => {
  await truncateIdentityTables(connection.db);
  fixture = await seed();
  vi.stubEnv("DATABASE_URL", disposable.url);
  vi.stubEnv("APP_ORIGIN", origin);
});
afterEach(async () => {
  await closeDatabase();
  vi.unstubAllEnvs();
});
afterAll(async () => {
  await connection?.close();
  await disposable?.drop();
});

async function seed() {
  const { db } = connection;
  const [admin, merchantUser, buyerUser] = await db.insert(users).values([
    { email: "founder-console@fixture.test", passwordHash: "fixture", isPlatformAdmin: true },
    { email: "merchant-console@fixture.test", passwordHash: "fixture" },
    { email: "buyer-console@fixture.test", passwordHash: "fixture" },
  ]).returning({ id: users.id });
  const founder = await seedVerifiedFounder(db, admin);
  const merchant = await issueSession(db, merchantUser.id);
  const buyer = await issueSession(db, buyerUser.id);
  const [store, secondStore] = await db.insert(stores).values([
    { name: "Console linked store", status: "active", createdBy: admin.id },
    { name: "Console second store", status: "draft", createdBy: admin.id },
  ]).returning({ id: stores.id });
  await db.insert(memberships).values({ userId: merchantUser.id, storeId: store.id, role: "owner" });
  const profile = await createDiscoveryProfile(db, founder.principal, {
    operationKey: randomUUID(), fields: { displayName: "Synthetic console prospect" },
  });
  await changeDiscoveryProfile(db, founder.principal, profile.profileId, {
    command: "link", expectedRevision: 0, operationKey: randomUUID(), storeId: store.id,
  });
  return { admin, founder, merchant, buyer, store, secondStore, profileId: profile.profileId };
}

type Credentials = { sessionToken: string; csrfToken: string };

function request(path: string, credentials?: Credentials, body?: unknown, options: HeadersInit = {}) {
  const headers = new Headers(body === undefined ? undefined : { origin, "content-type": "application/json" });
  if (credentials) {
    headers.set("cookie", `${SESSION_COOKIE}=${credentials.sessionToken}; ${CSRF_COOKIE}=${credentials.csrfToken}`);
    headers.set(CSRF_HEADER, credentials.csrfToken);
  }
  new Headers(options).forEach((value, key) => headers.set(key, value));
  return new NextRequest(`${origin}${path}`, {
    headers, method: "POST", body: body === undefined ? undefined : JSON.stringify(body),
  });
}

function context(profileId: string) {
  return { params: Promise.resolve({ profileId }) };
}

const noteBody = (fields: Record<string, unknown> = {}) => ({
  command: "create",
  expectedStoreId: fixture.store.id,
  operationKey: randomUUID(),
  fields: {
    kind: "general", body: "Synthetic note", source: "manual_record",
    occurredAt: new Date(Date.now() - 60_000).toISOString(), ...fields,
  },
});

const journeyBody = (fields: Record<string, unknown> = {}) => ({
  command: "create",
  expectedStoreId: fixture.store.id,
  operationKey: randomUUID(),
  fields: {
    body: "Synthetic journey observation", source: "founder_observed",
    occurredAt: new Date(Date.now() - 60_000).toISOString(),
    journeyKey: "first_real_order", realCommerce: true, ...fields,
  },
});

const observationBody = (fields: Record<string, unknown> = {}) => ({
  command: "create",
  expectedStoreId: fixture.store.id,
  operationKey: randomUUID(),
  fields: {
    metric: "manual_steps", phase: "before", numericValue: "10", unit: "count",
    comparisonContext: "Synthetic comparable context", source: "founder_observed",
    observedAt: new Date(Date.now() - 60_000).toISOString(), ...fields,
  },
});

const offerBody = (fields: Record<string, unknown> = {}, revision = 1) => ({
  command: "offer",
  operationKey: randomUUID(),
  expectedRevision: revision,
  amountMinor: 1234,
  currency: "EGP",
  billingInterval: "one_time",
  offerTerms: "Synthetic offer terms",
  source: "founder_observed",
  observedAt: new Date(Date.now() - 60_000).toISOString(),
  ...fields,
});

type RouteHandler = typeof notesRoute | typeof journeyRoute | typeof observationsRoute | typeof commercialRoute;

function postTo(
  route: RouteHandler,
  profileId: string,
  body: unknown,
  options: HeadersInit = {},
  credentials: Credentials = fixture.founder,
) {
  return (route as typeof notesRoute)(
    request(`/api/admin/merchants/${profileId}/synthetic`, credentials, body, options),
    context(profileId),
  );
}

test("every discovery command adapter denies anonymous, merchant, buyer and forged sessions", async () => {
  const { profileId, founder, merchant, buyer } = fixture;
  const routes = [
    [notesRoute, noteBody()],
    [journeyRoute, journeyBody()],
    [observationsRoute, observationBody()],
    [commercialRoute, offerBody()],
  ] as const;
  for (const credentials of [undefined, merchant, buyer, { sessionToken: "forged", csrfToken: "forged" }]) {
    for (const [route, body] of routes) {
      const response = await (route as typeof notesRoute)(
        request(`/api/admin/merchants/${profileId}/synthetic`, credentials, body), context(profileId),
      );
      expect(response.status).toBe(403);
      expect(response.headers.get("cache-control")).toBe("no-store");
    }
  }
  const merchantPrincipal = await authenticateSession(connection.db, fixture.merchant.sessionToken);
  await expect(createDiscoveryProfile(connection.db, {
    ...founder.principal, sessionId: merchantPrincipal!.sessionId,
  }, { operationKey: randomUUID(), fields: { displayName: "Denied" } })).rejects.toMatchObject({ code: "forbidden" });
  await expect(requireMerchantAccess(connection.db, founder.principal, fixture.store.id, "write"))
    .rejects.toMatchObject({ code: "forbidden" });
});

test("command adapters enforce origin, CSRF, command allowlists and bounded bodies", async () => {
  const { profileId, founder } = fixture;
  for (const [headers, code] of [
    [{ origin: "https://wrong.example.test" }, "origin_rejected"],
    [{ [CSRF_HEADER]: "invalid" }, "csrf_rejected"],
  ] as const) {
    const response = await postTo(notesRoute, profileId, noteBody(), headers);
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: { code } });
  }
  for (const body of [
    { ...noteBody(), command: "delete" },
    { ...noteBody(), extra: true },
    { ...noteBody(), fields: { ...noteBody().fields, uploaded: "private" } },
    { ...noteBody(), fields: { ...noteBody().fields, body: "x".repeat(17_000) } },
  ]) {
    expect((await postTo(notesRoute, profileId, body)).status).toBe(400);
  }
  const wrongType = new NextRequest(`${origin}/api/admin/merchants/${profileId}/synthetic`, {
    method: "POST",
    headers: {
      origin, "content-type": "text/plain",
      cookie: `${SESSION_COOKIE}=${founder.sessionToken}; ${CSRF_COOKIE}=${founder.csrfToken}`,
      [CSRF_HEADER]: founder.csrfToken,
    },
    body: JSON.stringify(noteBody()),
  });
  expect((await notesRoute(wrongType, context(profileId))).status).toBe(400);
});

test("notes, corrections and support summary keep authored history", async () => {
  const { profileId } = fixture;
  const historical = new Date(Date.now() - 60_000).toISOString();
  const interview = await postTo(notesRoute, profileId, noteBody({
    kind: "interview", body: "Synthetic interview", durationMinutes: 30, occurredAt: historical,
  }));
  expect(interview.status).toBe(200);
  const support = await postTo(notesRoute, profileId, noteBody({
    kind: "support", body: "Synthetic support", durationMinutes: 20, occurredAt: historical,
  }));
  const supportUnknown = await postTo(notesRoute, profileId, noteBody({
    kind: "support", body: "Synthetic support without duration", occurredAt: historical,
  }));
  expect(support.status).toBe(200);
  expect(supportUnknown.status).toBe(200);

  await expect(getSupportSummary(connection.db, fixture.founder.sessionToken, profileId)).resolves.toEqual({
    effectiveSupportCount: 2, knownMinutes: 20, unknownDurationCount: 1,
  });
  const all = await listDiscoveryNotes(connection.db, fixture.founder.sessionToken, profileId);
  expect(all.items).toHaveLength(3);
  const supportOnly = await listDiscoveryNotes(connection.db, fixture.founder.sessionToken, profileId, { kind: "support" });
  expect(supportOnly.items).toHaveLength(2);

  const target = supportOnly.items.find((item) => item.durationMinutes === 20)!;
  const correction = await postTo(notesRoute, profileId, {
    command: "correct",
    operationKey: randomUUID(),
    supersedesId: target.id,
    fields: { body: "Corrected synthetic support", durationMinutes: 25 },
  });
  expect(correction.status).toBe(200);
  const effective = await listDiscoveryNotes(connection.db, fixture.founder.sessionToken, profileId, {
    effectiveOnly: true, kind: "support",
  });
  expect(effective.items).toHaveLength(2);
  expect(effective.items.find((item) => item.id === target.id)).toBeUndefined();
  const history = await listDiscoveryNotes(connection.db, fixture.founder.sessionToken, profileId, { kind: "support" });
  expect(history.items).toHaveLength(3);
  expect(history.items.find((item) => item.id === target.id)?.effective).toBe(false);
  await expect(getSupportSummary(connection.db, fixture.founder.sessionToken, profileId)).resolves.toMatchObject({
    effectiveSupportCount: 2, knownMinutes: 25, unknownDurationCount: 1,
  });

  const interviewItem = all.items.find((item) => item.kind === "interview")!;
  const retraction = await postTo(notesRoute, profileId, {
    command: "retract", operationKey: randomUUID(), supersedesId: interviewItem.id,
    retractionReason: "Synthetic withdrawal",
  });
  expect(retraction.status).toBe(200);
  const after = await listDiscoveryNotes(connection.db, fixture.founder.sessionToken, profileId, { effectiveOnly: true });
  expect(after.items).toHaveLength(2);
  await expect(getSupportSummary(connection.db, fixture.founder.sessionToken, profileId)).resolves.toMatchObject({
    effectiveSupportCount: 2, knownMinutes: 25,
  });
});

test("value observations compare exactly, distinguish zero from missing and retract", async () => {
  const { profileId } = fixture;
  const before = await postTo(observationsRoute, profileId, observationBody({ numericValue: "10" }));
  const during = await postTo(observationsRoute, profileId, observationBody({ phase: "during", numericValue: "7" }));
  expect(before.status).toBe(200);
  expect(during.status).toBe(200);
  const listed = await listValueObservations(connection.db, fixture.founder.sessionToken, profileId, { effectiveOnly: true });
  const baseline = listed.items.find((item) => item.phase === "before")!;
  const comparison = listed.items.find((item) => item.phase === "during")!;
  await expect(getValueComparison(connection.db, fixture.founder.sessionToken, baseline.id, comparison.id)).resolves.toMatchObject({
    comparable: true, baselineValue: "10", comparisonValue: "7", signedDifference: "-3", direction: "decrease",
    percentageChange: "-30", percentageUnavailableReason: null,
  });

  const zero = await postTo(observationsRoute, profileId, observationBody({ numericValue: "0", comparisonContext: "Zero context" }));
  const afterZero = await postTo(observationsRoute, profileId, observationBody({
    phase: "after", numericValue: "5", comparisonContext: "Zero context",
  }));
  expect(zero.status).toBe(200);
  expect(afterZero.status).toBe(200);
  const zeros = await listValueObservations(connection.db, fixture.founder.sessionToken, profileId, {
    effectiveOnly: true, metric: "manual_steps",
  });
  const zeroBaseline = zeros.items.find((item) => item.numericValue === "0")!;
  const zeroComparison = zeros.items.find((item) => item.phase === "after")!;
  await expect(getValueComparison(connection.db, fixture.founder.sessionToken, zeroBaseline.id, zeroComparison.id)).resolves.toMatchObject({
    comparable: true, baselineValue: "0", percentageChange: null, percentageUnavailableReason: "zero_baseline",
  });

  const qualitative = await postTo(observationsRoute, profileId, observationBody({
    metric: "perceived_value", phase: "after", numericValue: undefined, unit: undefined,
    qualitativeText: "Synthetic perceived value", comparisonContext: "Zero context",
  }));
  expect(qualitative.status).toBe(200);
  const qualitativeList = await listValueObservations(connection.db, fixture.founder.sessionToken, profileId, {
    effectiveOnly: true, metric: "perceived_value",
  });
  await expect(getValueComparison(connection.db, fixture.founder.sessionToken, zeroBaseline.id, qualitativeList.items[0].id))
    .resolves.toEqual({ comparable: false, reason: "different_metric" });

  const retraction = await postTo(observationsRoute, profileId, {
    command: "retract", operationKey: randomUUID(), supersedesId: comparison.id,
    retractionReason: "Synthetic withdrawal",
  });
  expect(retraction.status).toBe(200);
  await expect(getValueComparison(connection.db, fixture.founder.sessionToken, baseline.id, comparison.id))
    .resolves.toEqual({ comparable: false, reason: "not_effective" });
});

test("manual journey evidence requires a linked store and preserves its historical scope", async () => {
  const { profileId, store, secondStore } = fixture;
  const recorded = await postTo(journeyRoute, profileId, journeyBody({
    body: "Synthetic first real order", journeyKey: "first_real_order",
  }));
  expect(recorded.status).toBe(200);
  const first = await listDiscoveryJourneyEvidence(connection.db, fixture.founder.sessionToken, profileId);
  expect(first.items).toHaveLength(1);
  const manual = first.items.find((item) => item.journeyKey === "first_real_order")!;
  expect(manual.storeId).toBe(store.id);

  const correction = await postTo(journeyRoute, profileId, {
    command: "correct", operationKey: randomUUID(), supersedesId: manual.id,
    fields: { body: "Corrected synthetic order evidence" },
  });
  expect(correction.status).toBe(200);
  await changeDiscoveryProfile(connection.db, fixture.founder.principal, profileId, {
    command: "unlink", expectedRevision: 1, operationKey: randomUUID(),
  });
  await changeDiscoveryProfile(connection.db, fixture.founder.principal, profileId, {
    command: "link", expectedRevision: 2, operationKey: randomUUID(), storeId: secondStore.id,
  });
  const afterRelink = await listDiscoveryJourneyEvidence(connection.db, fixture.founder.sessionToken, profileId);
  expect(afterRelink.items.map((item) => item.storeId)).toEqual([store.id]);

  const invalidIndependent = await postTo(journeyRoute, profileId, journeyBody({
    journeyKey: "independent_merchant_use",
  }));
  expect(invalidIndependent.status).toBe(400);
  const independent = await postTo(journeyRoute, profileId, { ...journeyBody({
    journeyKey: "independent_merchant_use", merchantActivity: "order_entry", independentlyCompleted: true,
  }), expectedStoreId: secondStore.id });
  expect(independent.status).toBe(200);
  const corrected = await listDiscoveryJourneyEvidence(connection.db, fixture.founder.sessionToken, profileId);
  const correctedItem = corrected.items.find((item) => item.journeyKey === "first_real_order")!;
  const retraction = await postTo(journeyRoute, profileId, {
    command: "retract", operationKey: randomUUID(), supersedesId: correctedItem.id,
    retractionReason: "Synthetic withdrawal",
  });
  expect(retraction.status).toBe(200);
  const effective = await listDiscoveryJourneyEvidence(connection.db, fixture.founder.sessionToken, profileId);
  expect(effective.items.some((item) => item.journeyKey === "first_real_order")).toBe(false);

  await changeDiscoveryProfile(connection.db, fixture.founder.principal, profileId, {
    command: "unlink", expectedRevision: 3, operationKey: randomUUID(),
  });
  const missingStore = await postTo(journeyRoute, profileId, { ...journeyBody(), expectedStoreId: null });
  expect(missingStore.status).toBe(409);
});

test("commercial evidence is atomic, exact by currency and protected by fresh MFA", async () => {
  const { profileId } = fixture;
  await connection.db.update(sessions).set({ mfaVerifiedAt: new Date(Date.now() - 300_000) })
    .where(eq(sessions.id, fixture.founder.principal.sessionId));

  const egp = await postTo(commercialRoute, profileId, offerBody());
  const sar = await postTo(commercialRoute, profileId, offerBody({
    amountMinor: 500, currency: "SAR", offerTerms: "Synthetic SAR terms",
  }));
  expect(egp.status).toBe(200);
  expect(sar.status).toBe(200);
  const egpOffer = await egp.json() as { evidenceId: string };
  const response = await postTo(commercialRoute, profileId, {
    command: "response", operationKey: randomUUID(), expectedRevision: 1,
    offerId: egpOffer.evidenceId, responseState: "accepted",
    source: "merchant_reported", observedAt: new Date(Date.now() - 30_000).toISOString(),
  });
  expect(response.status).toBe(200);

  const paymentBody = {
    command: "payment", operationKey: randomUUID(), expectedRevision: 1,
    offerId: egpOffer.evidenceId, amountMinor: 1234, currency: "EGP",
    source: "founder_observed", observedAt: new Date(Date.now() - 20_000).toISOString(),
  };
  const blocked = await postTo(commercialRoute, profileId, paymentBody);
  expect(blocked.status).toBe(403);
  expect(await blocked.json()).toEqual({ error: { code: "mfa_step_up_required" } });
  await connection.db.update(sessions).set({ mfaVerifiedAt: new Date() })
    .where(eq(sessions.id, fixture.founder.principal.sessionId));
  const paid = await postTo(commercialRoute, profileId, paymentBody);
  expect(paid.status).toBe(200);
  await expect(postTo(commercialRoute, profileId, paymentBody).then((result) => result.json()))
    .resolves.toMatchObject({ replayed: true, recordType: "payment" });

  const renewal = await postTo(commercialRoute, profileId, {
    command: "renewal", operationKey: randomUUID(), expectedRevision: 1,
    offerId: egpOffer.evidenceId, billingInterval: "monthly", amountMinor: 1234, currency: "EGP",
    source: "founder_observed", observedAt: new Date(Date.now() - 10_000).toISOString(),
  });
  expect(renewal.status).toBe(200);

  const summary = await getCommercialEvidenceSummary(connection.db, fixture.founder.sessionToken, profileId);
  expect(summary.profileResponseStatus).toBe("accepted");
  expect(summary.hasEffectiveOffer).toBe(true);
  expect(summary.hasAcceptedOffer).toBe(true);
  expect(summary.hasRecordedPayment).toBe(true);
  expect(summary.hasRecordedRenewal).toBe(true);
  expect(summary.offeredTotalsByCurrency).toEqual({ EGP: "1234", SAR: "500" });
  expect(summary.paidTotalsByCurrency).toEqual({ EGP: "1234", SAR: "0" });
  expect(summary.renewedTotalsByCurrency).toEqual({ EGP: "1234", SAR: "0" });
  expect(summary.offers.find((item) => item.amountMinor === 1234)?.latestResponse?.responseState).toBe("accepted");

  const history = await listCommercialEvidence(connection.db, fixture.founder.sessionToken, profileId, { effectiveOnly: true });
  expect(history.items.every((item) => item.effective)).toBe(true);
  const payment = history.items.find((item) => item.recordType === "payment")!;
  const offer = history.items.find((item) => item.recordType === "offer" && item.currency === "EGP")!;

  const stale = await postTo(commercialRoute, profileId, offerBody({}, 0));
  expect(stale.status).toBe(409);
  expect(await stale.json()).toEqual({ error: { code: "stale_revision" } });
  const offerRetraction = await postTo(commercialRoute, profileId, {
    command: "retract", operationKey: randomUUID(), supersedesId: offer.id, expectedRevision: 1,
    retractionReason: "Synthetic offer withdrawal",
  });
  expect(offerRetraction.status).toBe(409);
  const paymentRetraction = await postTo(commercialRoute, profileId, {
    command: "retract", operationKey: randomUUID(), supersedesId: payment.id, expectedRevision: 1,
    retractionReason: "Synthetic payment withdrawal",
  });
  expect(paymentRetraction.status).toBe(200);
  const afterRetraction = await getCommercialEvidenceSummary(connection.db, fixture.founder.sessionToken, profileId);
  expect(afterRetraction.hasRecordedPayment).toBe(false);
  expect(afterRetraction.paidTotalsByCurrency).toEqual({ EGP: "0", SAR: "0" });
  expect(afterRetraction.hasAcceptedOffer).toBe(true);

  const responseItem = history.items.find((item) => item.recordType === "response")!;
  const corrected = await postTo(commercialRoute, profileId, {
    command: "correct", operationKey: randomUUID(), supersedesId: responseItem.id, expectedRevision: 1,
    responseState: "declined", source: "merchant_reported",
    observedAt: new Date(Date.now() - 5_000).toISOString(),
  });
  expect(corrected.status).toBe(200);
  const afterCorrection = await getCommercialEvidenceSummary(connection.db, fixture.founder.sessionToken, profileId);
  expect(afterCorrection.profileResponseStatus).toBe("declined");
  expect(afterCorrection.hasAcceptedOffer).toBe(false);
  expect(afterCorrection.offeredTotalsByCurrency).toEqual({ EGP: "1234", SAR: "500" });
});

test("create adapters fence the reviewed store, including null, without invalidating replay", async () => {
  const { db } = connection;
  const { profileId, founder, store, secondStore } = fixture;
  const initial = noteBody({ body: "Recorded under original scope" });
  const committed = await postTo(notesRoute, profileId, initial);
  expect(committed.status).toBe(200);
  const { evidenceId } = await committed.json();
  const stale = [[notesRoute, noteBody()], [journeyRoute, journeyBody()], [observationsRoute, observationBody()]] as const;
  await changeDiscoveryProfile(db, founder.principal, profileId, {
    command: "unlink", expectedRevision: 1, operationKey: randomUUID(),
  });
  for (const [route, payload] of stale) {
    await expect(postTo(route, profileId, payload).then((r) => r.json())).resolves.toEqual({ error: { code: "stale_revision" } });
  }
  const unlinked = { ...observationBody(), expectedStoreId: null };
  expect((await postTo(observationsRoute, profileId, unlinked)).status).toBe(200);
  await changeDiscoveryProfile(db, founder.principal, profileId, {
    command: "link", expectedRevision: 2, operationKey: randomUUID(), storeId: secondStore.id,
  });
  for (const [route, payload] of stale) {
    expect((await postTo(route, profileId, payload)).status).toBe(409);
  }
  expect((await postTo(notesRoute, profileId, { ...noteBody(), expectedStoreId: null })).status).toBe(409);
  expect((await postTo(notesRoute, profileId, { ...noteBody(), expectedStoreId: undefined })).status).toBe(400);
  await expect(postTo(notesRoute, profileId, initial).then((r) => r.json())).resolves.toMatchObject({ evidenceId, replayed: true });
  expect((await postTo(notesRoute, profileId, { ...initial, expectedStoreId: secondStore.id })).status).toBe(409);
  expect((await postTo(notesRoute, profileId, { ...noteBody(), expectedStoreId: secondStore.id })).status).toBe(200);
  expect((await listDiscoveryNotes(db, founder.sessionToken, profileId)).items.map((row) => row.storeId).sort())
    .toEqual([store.id, secondStore.id].sort());
  expect((await listValueObservations(db, founder.sessionToken, profileId)).items.map((row) => row.storeId)).toEqual([null]);
});

test("scoped comparison rejects both IDs from a different profile", async () => {
  const { db } = connection;
  const { profileId, founder } = fixture;
  const other = await createDiscoveryProfile(db, founder.principal, {
    operationKey: randomUUID(), fields: { displayName: "Different research profile" },
  });
  const make = async (phase: string, numericValue: string) => {
    const response = await postTo(observationsRoute, other.profileId, {
      ...observationBody({ phase, numericValue }), expectedStoreId: null,
    });
    expect(response.status).toBe(200);
    return (await response.json()).evidenceId as string;
  };
  const before = await make("before", "10");
  const after = await make("after", "7");
  await expect(getValueComparison(db, founder.sessionToken, before, after, other.profileId))
    .resolves.toMatchObject({ comparable: true, percentageChange: "-30" });
  await expect(getValueComparison(db, founder.sessionToken, before, after, profileId))
    .rejects.toMatchObject({ code: "not_found" });
});

test("historical note and observation corrections can clear values without losing exact timestamps", async () => {
  const { db } = connection;
  const { profileId, founder, store } = fixture;
  const instant = "2026-01-05T22:00:03.123456Z";
  const note = await postTo(notesRoute, profileId, noteBody({
    kind: "support", occurredAt: instant, durationMinutes: 0, reference: "Fixture reference", hypotheses: ["H1"],
  }));
  const observation = await postTo(observationsRoute, profileId, observationBody({
    observedAt: instant, numericValue: "0", limitations: "Fixture limits", periodStart: "2026-01-04", periodEnd: "2026-01-05",
  }));
  expect(note.status).toBe(200);
  expect(observation.status).toBe(200);
  await changeDiscoveryProfile(db, founder.principal, profileId, {
    command: "archive", expectedRevision: 1, operationKey: randomUUID(),
  });
  const correctedNote = await postTo(notesRoute, profileId, {
    command: "correct", operationKey: randomUUID(), supersedesId: (await note.json()).evidenceId,
    fields: { body: "Corrected description", durationMinutes: null, reference: null, hypotheses: null },
  });
  const correctedObservation = await postTo(observationsRoute, profileId, {
    command: "correct", operationKey: randomUUID(), supersedesId: (await observation.json()).evidenceId,
    fields: { comparisonContext: "Corrected comparison", limitations: null, periodStart: null, periodEnd: null },
  });
  expect(correctedNote.status).toBe(200);
  expect(correctedObservation.status).toBe(200);
  const notes = await listDiscoveryNotes(db, founder.sessionToken, profileId, { effectiveOnly: true });
  expect(notes.items).toMatchObject([{ occurredAt: instant, storeId: store.id, durationMinutes: null, reference: null, hypotheses: null }]);
  const values = await listValueObservations(db, founder.sessionToken, profileId, { effectiveOnly: true });
  expect(values.items).toMatchObject([{ observedAt: instant, storeId: store.id, numericValue: "0", limitations: null, periodStart: null, periodEnd: null }]);
});
