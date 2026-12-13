import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { closeDatabase } from "../../src/db/client";
import * as schema from "../../src/db/schema";
import {
  administrativeAuditEvents,
  commercialEvidence,
  manualPaymentEvidence,
  memberships,
  operationKeys,
  orders,
  sessions,
  stores,
  users,
} from "../../src/db/schema";
import * as auditModule from "../../src/modules/administrative-audit";
import { authenticateSession, issueSession } from "../../src/modules/identity";
import { changeDiscoveryProfile, createDiscoveryProfile } from "../../src/modules/merchant-discovery";
import {
  correctCommercialEvidence,
  getCommercialEvidenceSummary,
  listCommercialEvidence,
  recordCommercialOffer,
  recordCommercialPayment,
  recordCommercialRenewal,
  recordCommercialResponse,
  retractCommercialEvidence,
} from "../../src/modules/merchant-discovery/commercial";
import {
  canonicalCommercialDigest,
  parseCorrectionEnvelope,
  parseOfferPayload,
  parsePaymentPayload,
  parseRetractionPayload,
} from "../../src/modules/merchant-discovery/commercial-validation";
import { seedVerifiedFounder } from "../fixtures/founder-mfa";
import { createDisposableDatabase, openDatabase, truncateIdentityTables } from "./support";

let disposable: Awaited<ReturnType<typeof createDisposableDatabase>>;
let connection: ReturnType<typeof openDatabase>;
let fixture: Awaited<ReturnType<typeof seed>>;

const t0 = "2026-12-01T10:00:00.000000Z";
const t1 = "2026-12-02T10:00:00.000000Z";
const t2 = "2026-12-03T10:00:00.000000Z";

beforeAll(async () => {
  disposable = await createDisposableDatabase("merchant_discovery_commercial");
  connection = openDatabase(disposable.url);
});

beforeEach(async () => {
  await truncateIdentityTables(connection.db);
  await connection.db.delete(administrativeAuditEvents);
  fixture = await seed();
});

afterEach(async () => {
  vi.restoreAllMocks();
  await closeDatabase();
});

afterAll(async () => {
  await connection?.close();
  await disposable?.drop();
});

async function seed() {
  const { db } = connection;
  const [admin, merchantUser, buyerUser] = await db.insert(users).values([
    { email: "founder@fixture.test", passwordHash: "fixture", isPlatformAdmin: true },
    { email: "merchant@fixture.test", passwordHash: "fixture" },
    { email: "buyer@fixture.test", passwordHash: "fixture" },
  ]).returning({ id: users.id });

  const founder = await seedVerifiedFounder(db, admin);
  const merchant = await issueSession(db, merchantUser.id);
  const buyer = await issueSession(db, buyerUser.id);

  const [storeA, storeB] = await db.insert(stores).values([
    { name: "Store A", status: "active", createdBy: admin.id },
    { name: "Store B", status: "draft", createdBy: admin.id },
  ]).returning({ id: stores.id });

  await db.insert(memberships).values({ userId: merchantUser.id, storeId: storeA.id, role: "owner" });

  const created = await createDiscoveryProfile(db, founder.principal, {
    operationKey: randomUUID(),
    fields: { displayName: "Commercial Prospect" },
  });

  await changeDiscoveryProfile(db, founder.principal, created.profileId, {
    operationKey: randomUUID(),
    expectedRevision: created.revision,
    command: "link",
    storeId: storeA.id,
  });

  return {
    admin,
    founder,
    merchant,
    buyer,
    storeA,
    storeB,
    profileId: created.profileId,
    revision: created.revision + 1,
  };
}

function offerPayload(overrides: Record<string, unknown> = {}) {
  return {
    operationKey: randomUUID(),
    amountMinor: 50000,
    currency: "EGP",
    billingInterval: "monthly",
    offerTerms: "500 EGP/month pilot plan",
    source: "founder_observed",
    observedAt: t0,
    reference: "offer-ref-1",
    ...overrides,
  };
}

test("founder-only authorization, MFA freshness and session revocation", async () => {
  const { db } = connection;
  const { founder, merchant, buyer, profileId } = fixture;

  const merchantPrincipal = await authenticateSession(db, merchant.sessionToken);
  const buyerPrincipal = await authenticateSession(db, buyer.sessionToken);

  // Non-founder and null actors fail before profile lookup (403 even on missing profile).
  for (const badActor of [null, merchantPrincipal, buyerPrincipal]) {
    await expect(recordCommercialOffer(db, badActor, randomUUID(), offerPayload()))
      .rejects.toMatchObject({ code: "forbidden", status: 403 });
  }
  for (const badToken of [undefined, "forged-token", merchant.sessionToken, buyer.sessionToken]) {
    await expect(getCommercialEvidenceSummary(db, badToken, profileId))
      .rejects.toMatchObject({ code: "forbidden", status: 403 });
    await expect(listCommercialEvidence(db, badToken, profileId))
      .rejects.toMatchObject({ code: "forbidden", status: 403 });
  }

  // Age MFA to 6 minutes ago: offer & response still succeed (usable MFA),
  // while payment, renewal, correction, retraction require < 5-minute MFA.
  const sixMinAgo = new Date(Date.now() - 6 * 60 * 1000);
  await db.update(sessions).set({ mfaVerifiedAt: sixMinAgo }).where(eq(sessions.id, founder.principal.sessionId));
  const stalePrincipal = { ...founder.principal, mfaVerifiedAt: sixMinAgo };

  const offerRes = await recordCommercialOffer(db, stalePrincipal, profileId, offerPayload());
  const respRes = await recordCommercialResponse(db, stalePrincipal, profileId, {
    operationKey: randomUUID(),
    offerId: offerRes.evidenceId,
    responseState: "interested",
    source: "merchant_reported",
    observedAt: t1,
  });

  await expect(recordCommercialPayment(db, stalePrincipal, profileId, {
    operationKey: randomUUID(),
    offerId: offerRes.evidenceId,
    amountMinor: 50000,
    currency: "EGP",
    source: "manual_record",
    observedAt: t1,
  })).rejects.toMatchObject({ code: "mfa_step_up_required", status: 403 });

  await expect(recordCommercialRenewal(db, stalePrincipal, profileId, {
    operationKey: randomUUID(),
    offerId: offerRes.evidenceId,
    billingInterval: "monthly",
    source: "founder_observed",
    observedAt: t1,
  })).rejects.toMatchObject({ code: "mfa_step_up_required", status: 403 });

  await expect(correctCommercialEvidence(db, stalePrincipal, profileId, {
    operationKey: randomUUID(),
    supersedesId: respRes.evidenceId,
    responseState: "accepted",
    source: "merchant_reported",
    observedAt: t2,
  })).rejects.toMatchObject({ code: "mfa_step_up_required", status: 403 });

  await expect(retractCommercialEvidence(db, stalePrincipal, profileId, {
    operationKey: randomUUID(),
    supersedesId: respRes.evidenceId,
    retractionReason: "Mistake",
  })).rejects.toMatchObject({ code: "mfa_step_up_required", status: 403 });

  // Fresh MFA succeeds for payment, and replay with stale MFA is rejected.
  const now = new Date();
  await db.update(sessions).set({ mfaVerifiedAt: now }).where(eq(sessions.id, founder.principal.sessionId));
  const freshPrincipal = { ...founder.principal, mfaVerifiedAt: now };
  const payOp = randomUUID();
  await recordCommercialPayment(db, freshPrincipal, profileId, {
    operationKey: payOp,
    offerId: offerRes.evidenceId,
    amountMinor: 50000,
    currency: "EGP",
    source: "manual_record",
    observedAt: t1,
  });

  await db.update(sessions).set({ mfaVerifiedAt: sixMinAgo }).where(eq(sessions.id, founder.principal.sessionId));
  await expect(recordCommercialPayment(db, stalePrincipal, profileId, {
    operationKey: payOp,
    offerId: offerRes.evidenceId,
    amountMinor: 50000,
    currency: "EGP",
    source: "manual_record",
    observedAt: t1,
  })).rejects.toMatchObject({ code: "mfa_step_up_required", status: 403 });

  // Revoked/expired session fails transactional recheck even if caller passes old principal.
  await db.update(sessions).set({ expiresAt: new Date(Date.now() - 1000) })
    .where(eq(sessions.id, founder.principal.sessionId));
  await expect(recordCommercialOffer(db, freshPrincipal, profileId, offerPayload()))
    .rejects.toMatchObject({ code: "forbidden", status: 403 });
});

test("distinguishes not_asked, unknown, no_response, interest, acceptance, payment and renewal without cross-currency sums or commerce mutation", async () => {
  const { db } = connection;
  const { founder, profileId } = fixture;

  // 1. Before any offer: not_asked.
  const emptySummary = await getCommercialEvidenceSummary(db, founder.sessionToken, profileId);
  expect(emptySummary.profileResponseStatus).toBe("not_asked");
  expect(emptySummary.hasEffectiveOffer).toBe(false);
  expect(emptySummary.hasAcceptedOffer).toBe(false);
  expect(emptySummary.hasRecordedPayment).toBe(false);
  expect(emptySummary.hasRecordedRenewal).toBe(false);

  // 2. Offer created, no response yet -> unknown (not no_response).
  const offerEgp = await recordCommercialOffer(db, founder.principal, profileId, offerPayload({
    amountMinor: 50000,
    currency: "EGP",
  }));
  const afterOffer = await getCommercialEvidenceSummary(db, founder.sessionToken, profileId);
  expect(afterOffer.profileResponseStatus).toBe("unknown");
  expect(afterOffer.offers[0].responseStatus).toBe("unknown");
  expect(afterOffer.offeredTotalsByCurrency).toEqual({ EGP: "50000", SAR: "0" });
  expect(afterOffer.paidTotalsByCurrency).toEqual({ EGP: "0", SAR: "0" });

  // 3. Interested != accepted != paid.
  const resp1 = await recordCommercialResponse(db, founder.principal, profileId, {
    operationKey: randomUUID(),
    offerId: offerEgp.evidenceId,
    responseState: "interested",
    source: "merchant_reported",
    observedAt: t1,
  });
  const afterInterest = await getCommercialEvidenceSummary(db, founder.sessionToken, profileId);
  expect(afterInterest.profileResponseStatus).toBe("interested");
  expect(afterInterest.hasAcceptedOffer).toBe(false);
  expect(afterInterest.hasRecordedPayment).toBe(false);

  // 4. Accepted != paid.
  await correctCommercialEvidence(db, founder.principal, profileId, {
    operationKey: randomUUID(),
    supersedesId: resp1.evidenceId,
    responseState: "accepted",
    source: "merchant_reported",
    observedAt: t2,
  });
  const afterAccept = await getCommercialEvidenceSummary(db, founder.sessionToken, profileId);
  expect(afterAccept.profileResponseStatus).toBe("accepted");
  expect(afterAccept.hasAcceptedOffer).toBe(true);
  expect(afterAccept.hasRecordedPayment).toBe(false);
  expect(afterAccept.paidTotalsByCurrency).toEqual({ EGP: "0", SAR: "0" });

  // 5. Second offer in SAR with explicit no_response + payment in EGP + renewal without amount.
  const offerSar = await recordCommercialOffer(db, founder.principal, profileId, offerPayload({
    amountMinor: 15000,
    currency: "SAR",
    billingInterval: "annual",
    offerTerms: "150 SAR/year",
  }));
  await recordCommercialResponse(db, founder.principal, profileId, {
    operationKey: randomUUID(),
    offerId: offerSar.evidenceId,
    responseState: "no_response",
    source: "founder_observed",
    observedAt: t2,
  });
  await recordCommercialPayment(db, founder.principal, profileId, {
    operationKey: randomUUID(),
    offerId: offerEgp.evidenceId,
    amountMinor: 50000,
    currency: "EGP",
    source: "manual_record",
    observedAt: t2,
  });
  await recordCommercialRenewal(db, founder.principal, profileId, {
    operationKey: randomUUID(),
    offerId: offerEgp.evidenceId,
    billingInterval: "monthly",
    source: "founder_observed",
    observedAt: t2,
  });

  const finalSummary = await getCommercialEvidenceSummary(db, founder.sessionToken, profileId);
  expect(finalSummary.hasRecordedPayment).toBe(true);
  expect(finalSummary.hasRecordedRenewal).toBe(true);
  expect(finalSummary.offeredTotalsByCurrency).toEqual({ EGP: "50000", SAR: "15000" });
  expect(finalSummary.paidTotalsByCurrency).toEqual({ EGP: "50000", SAR: "0" });
  expect(finalSummary.renewedTotalsByCurrency).toEqual({ EGP: "0", SAR: "0" });

  const sarOfferSummary = finalSummary.offers.find((o) => o.id === offerSar.evidenceId);
  expect(sarOfferSummary?.responseStatus).toBe("no_response");

  // No commerce or entitlement side effects.
  expect(await db.select().from(orders)).toHaveLength(0);
  expect(await db.select().from(manualPaymentEvidence)).toHaveLength(0);
});

test("correction, retraction, no resurrection, offer dependent blocking and historical offer preservation", async () => {
  const { db } = connection;
  const { founder, profileId } = fixture;

  const o1 = await recordCommercialOffer(db, founder.principal, profileId, offerPayload({
    amountMinor: 40000,
    currency: "EGP",
  }));
  const r1 = await recordCommercialResponse(db, founder.principal, profileId, {
    operationKey: randomUUID(),
    offerId: o1.evidenceId,
    responseState: "accepted",
    source: "merchant_reported",
    observedAt: t1,
  });
  const p1 = await recordCommercialPayment(db, founder.principal, profileId, {
    operationKey: randomUUID(),
    offerId: o1.evidenceId,
    amountMinor: 40000,
    currency: "EGP",
    source: "manual_record",
    observedAt: t1,
  });

  // Correcting offer o1 -> o2 preserves r1/p1 referencing o1 without silent reassignment.
  const o2 = await correctCommercialEvidence(db, founder.principal, profileId, {
    operationKey: randomUUID(),
    supersedesId: o1.evidenceId,
    amountMinor: 45000,
    currency: "EGP",
    billingInterval: "monthly",
    offerTerms: "Corrected 450 EGP/month",
    source: "founder_observed",
    observedAt: t0,
  });

  // Cannot supersede o1 again (no branching / no resurrection).
  await expect(retractCommercialEvidence(db, founder.principal, profileId, {
    operationKey: randomUUID(),
    supersedesId: o1.evidenceId,
    retractionReason: "Duplicate",
  })).rejects.toMatchObject({ code: "conflict", status: 409 });

  // Retracting o2 is blocked because effective dependents (r1, p1) remain on the offer chain.
  await expect(retractCommercialEvidence(db, founder.principal, profileId, {
    operationKey: randomUUID(),
    supersedesId: o2.evidenceId,
    retractionReason: "Cancel offer",
  })).rejects.toMatchObject({ code: "conflict", status: 409 });

  // Retracting payment p1 removes payment from effective summary (withdrawn payment cannot establish payment).
  const p1Retract = await retractCommercialEvidence(db, founder.principal, profileId, {
    operationKey: randomUUID(),
    supersedesId: p1.evidenceId,
    retractionReason: "Entered for wrong merchant",
  });
  const afterPayRetract = await getCommercialEvidenceSummary(db, founder.sessionToken, profileId);
  expect(afterPayRetract.hasRecordedPayment).toBe(false);
  expect(afterPayRetract.paidTotalsByCurrency).toEqual({ EGP: "0", SAR: "0" });
  expect(afterPayRetract.responses[0].offerId).toBe(o1.evidenceId);
  expect(afterPayRetract.profileResponseStatus).toBe("unknown");
  expect(afterPayRetract.hasAcceptedOffer).toBe(true);
  expect(afterPayRetract.offers[0]).toMatchObject({ id: o2.evidenceId, responseStatus: "unknown", latestResponse: null });
  await expect(recordCommercialResponse(db, founder.principal, profileId, {
    operationKey: randomUUID(),
    offerId: o1.evidenceId,
    responseState: "accepted",
    source: "merchant_reported",
    observedAt: t2,
  })).rejects.toMatchObject({ code: "conflict" });

  // Cannot target a retraction row as predecessor or as offerId.
  await expect(retractCommercialEvidence(db, founder.principal, profileId, {
    operationKey: randomUUID(),
    supersedesId: p1Retract.evidenceId,
    retractionReason: "Undo retraction",
  })).rejects.toMatchObject({ code: "conflict", status: 409 });

  // Retract r1 too, then retracting o2 succeeds.
  await retractCommercialEvidence(db, founder.principal, profileId, {
    operationKey: randomUUID(),
    supersedesId: r1.evidenceId,
    retractionReason: "Withdrawn",
  });
  const o2Retract = await retractCommercialEvidence(db, founder.principal, profileId, {
    operationKey: randomUUID(),
    supersedesId: o2.evidenceId,
    retractionReason: "Offer cancelled",
  });

  // Retraction row is never a valid offer target.
  await expect(recordCommercialResponse(db, founder.principal, profileId, {
    operationKey: randomUUID(),
    offerId: o2Retract.evidenceId,
    responseState: "accepted",
    source: "founder_observed",
    observedAt: t2,
  })).rejects.toMatchObject({ code: "conflict", status: 409 });

  const effectiveList = await listCommercialEvidence(db, founder.sessionToken, profileId, { effectiveOnly: true });
  expect(effectiveList.items).toHaveLength(0);
  expect(await getCommercialEvidenceSummary(db, founder.sessionToken, profileId))
    .toMatchObject({ hasEffectiveOffer: false, hasAcceptedOffer: false, profileResponseStatus: "unknown" });

  const fullHistory = await listCommercialEvidence(db, founder.sessionToken, profileId, { limit: 20 });
  expect(fullHistory.items.length).toBeGreaterThanOrEqual(6);
  expect(fullHistory.items.some((item) => item.isRetraction && !item.effective)).toBe(true);
  expect(fullHistory.items.find(({ id }) => id === o1.evidenceId)).toMatchObject({
    isSuperseded: true, effective: false,
  });
  expect((await listCommercialEvidence(db, founder.sessionToken, profileId, { offerId: o1.evidenceId }))
    .items.map(({ id }) => id)).toEqual(expect.arrayContaining([o1.evidenceId, r1.evidenceId, p1.evidenceId]));
});

test("summary keeps older offers, acceptance, renewal and exact payment totals beyond 500 newer records", async () => {
  const { db } = connection;
  const { founder, profileId, admin, storeA } = fixture;
  const offer = await recordCommercialOffer(db, founder.principal, profileId, offerPayload({
    amountMinor: 2_147_483_647,
  }));
  const dependent = { profileId, storeId: storeA.id, offerId: offer.evidenceId, createdBy: admin.id,
    observedAt: t1, source: "manual_record" } as const;
  await db.insert(commercialEvidence).values([
    { ...dependent, recordType: "payment", currency: "EGP", amountMinor: 2_147_483_647 },
    { ...dependent, recordType: "payment", currency: "EGP", amountMinor: 2_147_483_647 },
    { ...dependent, recordType: "payment", currency: "SAR", amountMinor: 25 },
    { ...dependent, recordType: "renewal", billingInterval: "annual", currency: "EGP", amountMinor: 400 },
    { ...dependent, recordType: "response", responseState: "accepted" },
  ]);
  const recentResponses = Array.from({ length: 501 }, (): typeof commercialEvidence.$inferInsert => ({
    ...dependent, recordType: "response", responseState: "considering", observedAt: t2,
  }));
  await db.insert(commercialEvidence).values(recentResponses);

  expect(await getCommercialEvidenceSummary(db, founder.sessionToken, profileId)).toMatchObject({
    effectivePreviewTruncated: true, offers: [], payments: [], renewals: [],
    hasEffectiveOffer: true, hasAcceptedOffer: true, hasRecordedPayment: true, hasRecordedRenewal: true,
    profileResponseStatus: "considering",
    offeredTotalsByCurrency: { EGP: "2147483647", SAR: "0" },
    paidTotalsByCurrency: { EGP: "4294967294", SAR: "25" },
    renewedTotalsByCurrency: { EGP: "400", SAR: "0" },
  });
  const detail = await listCommercialEvidence(db, founder.sessionToken, profileId, { offerId: offer.evidenceId, recordType: "payment" });
  expect(detail.items).toHaveLength(3);
  expect(detail.items.every(({ offerId }) => offerId === offer.evidenceId)).toBe(true);
});

test("offer retraction checks beyond 100 correction links and ignores withdrawn dependents", async () => {
  const { db } = connection;
  const { founder, profileId, admin, storeA } = fixture;
  const offer = await recordCommercialOffer(db, founder.principal, profileId, offerPayload());
  const response = await recordCommercialResponse(db, founder.principal, profileId, {
    operationKey: randomUUID(), offerId: offer.evidenceId, responseState: "accepted", source: "merchant_reported", observedAt: t1,
  });
  const head = await db.transaction(async (tx) => {
    let predecessorId = offer.evidenceId;
    for (let index = 0; index < 102; index++) {
      const [next] = await tx.insert(commercialEvidence).values({
        profileId, storeId: storeA.id, recordType: "offer", amountMinor: 50000 + index, currency: "EGP",
        billingInterval: "monthly", offerTerms: "Amended terms", source: "manual_record",
        observedAt: t0, createdBy: admin.id, supersedesId: predecessorId,
      }).returning({ id: commercialEvidence.id });
      predecessorId = next.id;
    }
    return predecessorId;
  });
  const retraction = { operationKey: randomUUID(), supersedesId: head, retractionReason: "Withdraw offer" };
  await expect(retractCommercialEvidence(db, founder.principal, profileId, retraction)).rejects.toMatchObject({ code: "conflict" });
  await retractCommercialEvidence(db, founder.principal, profileId, {
    operationKey: randomUUID(), supersedesId: response.evidenceId, retractionReason: "Response was misrecorded",
  });
  await expect(retractCommercialEvidence(db, founder.principal, profileId, retraction)).resolves.toMatchObject({ replayed: false });
});

test("different Founders cannot both withdraw an offer and record a new dependent", async () => {
  const { db } = connection;
  const { founder, profileId } = fixture;
  const [otherUser] = await db.insert(users).values({
    email: "second-founder@fixture.test", passwordHash: "fixture", isPlatformAdmin: true,
  }).returning({ id: users.id });
  const otherFounder = await seedVerifiedFounder(db, otherUser);
  const offer = await recordCommercialOffer(db, founder.principal, profileId, offerPayload());
  const results = await Promise.allSettled([
    retractCommercialEvidence(db, founder.principal, profileId, {
      operationKey: randomUUID(), supersedesId: offer.evidenceId, retractionReason: "Withdraw offer",
    }),
    recordCommercialResponse(db, otherFounder.principal, profileId, {
      operationKey: randomUUID(), offerId: offer.evidenceId, responseState: "accepted", source: "merchant_reported", observedAt: t1,
    }),
  ]);
  expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
  expect(results.find(({ status }) => status === "rejected")).toMatchObject({ reason: { code: "conflict" } });
});

test("commercial writes, audit and predecessor checks need no evidence UPDATE privilege", async () => {
  const { db } = connection;
  const { founder, profileId } = fixture;
  const role = sql.identifier(`discovery_d_${randomUUID().replaceAll("-", "")}`);
  const client = postgres(disposable.url, { max: 1, prepare: false, ssl: false });
  const runtime = drizzle(client, { schema });
  await db.execute(sql`create role ${role}`);
  try {
    await db.execute(sql`grant usage on schema public to ${role}`);
    await db.execute(sql`grant select on users, sessions, founder_mfa_factors, discovery_profiles to ${role}`);
    await db.execute(sql`grant update (id) on users, sessions to ${role}`);
    await db.execute(sql`grant update (user_id) on founder_mfa_factors to ${role}`);
    await db.execute(sql`grant update (revision) on discovery_profiles to ${role}`);
    await db.execute(sql`grant select, insert on commercial_evidence, operation_keys to ${role}`);
    await db.execute(sql`grant insert on administrative_audit_events to ${role}`);
    await runtime.execute(sql`set role ${role}`);

    const offer = await recordCommercialOffer(runtime, founder.principal, profileId, offerPayload());
    const payment = await recordCommercialPayment(runtime, founder.principal, profileId, {
      operationKey: randomUUID(), offerId: offer.evidenceId, amountMinor: 200, currency: "EGP",
      source: "manual_record", observedAt: t1,
    });
    const correction = {
      ...offerPayload({ amountMinor: 65000, offerTerms: "Updated offer" }),
      supersedesId: offer.evidenceId,
    };
    const amended = await correctCommercialEvidence(runtime, founder.principal, profileId, correction);
    await expect(correctCommercialEvidence(runtime, founder.principal, profileId, {
      ...correction, offerTerms: " Updated offer ",
    })).resolves.toMatchObject({ evidenceId: amended.evidenceId, replayed: true });
    await expect(retractCommercialEvidence(runtime, founder.principal, profileId, {
      operationKey: randomUUID(), supersedesId: amended.evidenceId, retractionReason: "Still has a payment",
    })).rejects.toMatchObject({ code: "conflict" });
    expect(await getCommercialEvidenceSummary(runtime, founder.sessionToken, profileId))
      .toMatchObject({ hasRecordedPayment: true, paidTotalsByCurrency: { EGP: "200", SAR: "0" } });
    expect(await db.select({ action: administrativeAuditEvents.action }).from(administrativeAuditEvents)
      .where(eq(administrativeAuditEvents.discoveryEvidenceId, payment.evidenceId)))
      .toEqual([{ action: "discovery.commercial.payment" }]);

    const [privileges] = await runtime.execute(sql`
      select pg_has_role(relowner, 'USAGE') as owner,
             has_table_privilege(oid, 'SELECT WITH GRANT OPTION') as grantable_select,
             has_table_privilege(oid, 'INSERT WITH GRANT OPTION') as grantable_insert,
             has_any_column_privilege(oid, 'UPDATE') as can_update
      from pg_class where oid = 'public.commercial_evidence'::regclass
    `);
    expect(privileges).toEqual({ owner: false, grantable_select: false, grantable_insert: false, can_update: false });
    await expect(runtime.execute(sql`update commercial_evidence set id = id`)).rejects.toMatchObject({ cause: { code: "42501" } });
    await expect(runtime.execute(sql`delete from commercial_evidence`)).rejects.toMatchObject({ cause: { code: "42501" } });
    await expect(runtime.execute(sql`truncate commercial_evidence`)).rejects.toMatchObject({ cause: { code: "42501" } });
  } finally {
    await client.end({ timeout: 5 });
    await db.execute(sql`drop owned by ${role}`);
    await db.execute(sql`drop role ${role}`);
  }
});

test("historical store scope preserved after relink, wrong profile/store/revision/archive checks", async () => {
  const { db } = connection;
  const { founder, profileId, revision, storeA, storeB } = fixture;

  const offerA = await recordCommercialOffer(db, founder.principal, profileId, offerPayload({
    expectedRevision: revision,
  }));

  // Unlink Store A and link Store B.
  const unlinked = await changeDiscoveryProfile(db, founder.principal, profileId, {
    operationKey: randomUUID(),
    expectedRevision: revision,
    command: "unlink",
  });
  const relinked = await changeDiscoveryProfile(db, founder.principal, profileId, {
    operationKey: randomUUID(),
    expectedRevision: unlinked.revision,
    command: "link",
    storeId: storeB.id,
  });

  // New response against Store A's offer is blocked after relink to Store B.
  await expect(recordCommercialResponse(db, founder.principal, profileId, {
    operationKey: randomUUID(),
    offerId: offerA.evidenceId,
    responseState: "accepted",
    source: "merchant_reported",
    observedAt: t1,
  })).rejects.toMatchObject({ code: "conflict", status: 409 });

  // Correcting Store A's offer after relink preserves historical storeId = Store A!
  const correctedA = await correctCommercialEvidence(db, founder.principal, profileId, {
    operationKey: randomUUID(),
    supersedesId: offerA.evidenceId,
    amountMinor: 55000,
    currency: "EGP",
    billingInterval: "monthly",
    offerTerms: "Updated terms for Store A",
    source: "founder_observed",
    observedAt: t0,
  });
  const [row] = await db.select().from(commercialEvidence).where(eq(commercialEvidence.id, correctedA.evidenceId));
  expect(row.storeId).toBe(storeA.id);

  // Stale revision fails.
  await expect(recordCommercialOffer(db, founder.principal, profileId, offerPayload({
    expectedRevision: revision,
  }))).rejects.toMatchObject({ code: "stale_revision", status: 409 });

  // Cross-profile offer lookup returns 404.
  const otherProfile = await createDiscoveryProfile(db, founder.principal, {
    operationKey: randomUUID(),
    fields: { displayName: "Other Prospect" },
  });
  await expect(recordCommercialResponse(db, founder.principal, otherProfile.profileId, {
    operationKey: randomUUID(),
    offerId: correctedA.evidenceId,
    responseState: "accepted",
    source: "founder_observed",
    observedAt: t1,
  })).rejects.toMatchObject({ code: "not_found", status: 404 });

  // Archived profile blocks commercial writes.
  await changeDiscoveryProfile(db, founder.principal, profileId, {
    operationKey: randomUUID(),
    expectedRevision: relinked.revision,
    command: "archive",
  });
  await expect(recordCommercialOffer(db, founder.principal, profileId, offerPayload()))
    .rejects.toMatchObject({ code: "conflict", status: 409 });
});

test("idempotent replay, concurrent supersession, minimal replay/audit payloads and atomic audit rollback", async () => {
  const { db } = connection;
  const { founder, profileId } = fixture;

  const opKey = randomUUID();
  const payload = offerPayload({
    operationKey: opKey,
    offerTerms: "Sensitive commercial terms 99999",
    notes: "Private narrative note",
  });

  const first = await recordCommercialOffer(db, founder.principal, profileId, payload);
  expect(first.replayed).toBe(false);

  const replay = await recordCommercialOffer(db, founder.principal, profileId, payload);
  expect(replay).toEqual({ ...first, replayed: true });

  // Reusing same operationKey with different payload -> 409 conflict.
  await expect(recordCommercialOffer(db, founder.principal, profileId, {
    ...payload,
    amountMinor: 60000,
  })).rejects.toMatchObject({ code: "conflict", status: 409 });

  // Verify operation_keys and administrative_audit_events exclude amounts, terms and narrative.
  const [opRow] = await db.select().from(operationKeys).where(eq(operationKeys.key, opKey));
  const opJson = JSON.stringify(opRow.result);
  expect(opJson).not.toContain("50000");
  expect(opJson).not.toContain("Sensitive commercial terms");
  expect(opJson).not.toContain("Private narrative note");

  const [auditRow] = await db.select().from(administrativeAuditEvents)
    .where(eq(administrativeAuditEvents.operationId, opKey));
  expect(auditRow.action).toBe("discovery.commercial.offer");
  expect(auditRow.targetId).toBe(profileId);
  expect(auditRow.discoveryEvidenceId).toBe(first.evidenceId);

  // Concurrent corrections of the same predecessor: one succeeds, one conflicts.
  const [c1, c2] = await Promise.allSettled([
    correctCommercialEvidence(db, founder.principal, profileId, {
      operationKey: randomUUID(),
      supersedesId: first.evidenceId,
      amountMinor: 51000,
      currency: "EGP",
      billingInterval: "monthly",
      offerTerms: "Branch 1",
      source: "founder_observed",
      observedAt: t0,
    }),
    correctCommercialEvidence(db, founder.principal, profileId, {
      operationKey: randomUUID(),
      supersedesId: first.evidenceId,
      amountMinor: 52000,
      currency: "EGP",
      billingInterval: "monthly",
      offerTerms: "Branch 2",
      source: "founder_observed",
      observedAt: t0,
    }),
  ]);
  const fulfilled = [c1, c2].filter((r) => r.status === "fulfilled");
  const rejected = [c1, c2].filter((r) => r.status === "rejected");
  expect(fulfilled).toHaveLength(1);
  expect(rejected).toHaveLength(1);

  // Atomic audit failure rolls back commercial_evidence and operation_keys.
  const countBefore = (await db.select().from(commercialEvidence)).length;
  const failingOpKey = randomUUID();
  vi.spyOn(auditModule, "appendAdministrativeAudit").mockRejectedValueOnce(new Error("Audit failure"));
  await expect(recordCommercialOffer(db, founder.principal, profileId, offerPayload({
    operationKey: failingOpKey,
  }))).rejects.toThrow("Audit failure");

  expect((await db.select().from(commercialEvidence)).length).toBe(countBefore);
  expect(await db.select().from(operationKeys).where(eq(operationKeys.key, failingOpKey))).toHaveLength(0);
});

/** Text accepted by the pre-Q3 parser: external links and contact addresses. */
function historicalOfferPayload(overrides: Record<string, unknown> = {}) {
  return {
    operationKey: randomUUID(),
    amountMinor: 50000,
    currency: "EGP",
    billingInterval: "monthly",
    offerTerms: "Terms at https://example.com/file.pdf",
    notes: "Contact owner@example.com directly",
    source: "founder_observed",
    observedAt: t0,
    ...overrides,
  };
}

async function commercialRowCounts() {
  const { db } = connection;
  return {
    evidence: (await db.select({ id: commercialEvidence.id }).from(commercialEvidence)).length,
    audit: (await db.select({ id: administrativeAuditEvents.id }).from(administrativeAuditEvents)).length,
    operations: (await db.select({ key: operationKeys.key }).from(operationKeys)).length,
  };
}

/** Seeds evidence exactly as the pre-Q3 write contract recorded it, with a genuine operation digest. */
async function seedHistoricalOffer(payload = historicalOfferPayload()) {
  const { db } = connection;
  const { founder, profileId, storeA, admin } = fixture;
  const parsed = parseOfferPayload(payload);
  const digest = canonicalCommercialDigest("offer", profileId, parsed.expectedRevision, parsed.fields);
  const [row] = await db.insert(commercialEvidence).values({
    profileId,
    storeId: storeA.id,
    recordType: "offer",
    offerId: null,
    amountMinor: parsed.fields.amountMinor,
    currency: parsed.fields.currency,
    billingInterval: parsed.fields.billingInterval,
    offerTerms: parsed.fields.offerTerms,
    responseState: null,
    source: parsed.fields.source,
    reference: parsed.fields.reference,
    notes: parsed.fields.notes,
    observedAt: parsed.fields.observedAt,
    createdBy: admin.id,
    supersedesId: null,
    retractionReason: null,
  }).returning({ id: commercialEvidence.id });
  await db.insert(operationKeys).values({
    actorUserId: admin.id,
    operation: "discovery.commercial",
    key: payload.operationKey as string,
    result: { digest, profileId, evidenceId: row.id, recordType: "offer" },
  });
  await db.insert(administrativeAuditEvents).values({
    actorUserId: admin.id,
    action: "discovery.commercial.offer",
    targetId: profileId,
    discoveryEvidenceId: row.id,
    operationId: payload.operationKey as string,
    outcome: "succeeded",
    reason: "operator_request",
  });
  expect(founder.principal.userId).toBe(admin.id);
  return { payload, evidenceId: row.id, digest };
}

test("historical pre-Q3 offer replays exactly while restricted text is rejected for new writes", async () => {
  const { db } = connection;
  const { founder, merchant, profileId } = fixture;

  // Realistic historical fixture: link in terms, contact address in notes,
  // recorded under the pre-Q3 parser with a genuine compatible digest.
  const historical = await seedHistoricalOffer();

  // Authorized identical historical replay returns the original evidence ID
  // with replayed=true and creates zero duplicate evidence/audit/operation rows.
  const before = await commercialRowCounts();
  const replay = await recordCommercialOffer(db, founder.principal, profileId, historical.payload);
  expect(replay).toEqual({
    profileId,
    evidenceId: historical.evidenceId,
    recordType: "offer",
    replayed: true,
  });
  expect(await commercialRowCounts()).toEqual(before);

  // A reused key with a modified payload still conflicts (digest mismatch),
  // whether the modification touches amounts or restricted text.
  await expect(recordCommercialOffer(db, founder.principal, profileId, {
    ...historical.payload, amountMinor: 60000,
  })).rejects.toMatchObject({ code: "conflict", status: 409 });
  await expect(recordCommercialOffer(db, founder.principal, profileId, {
    ...historical.payload, notes: "Different contact owner@example.com",
  })).rejects.toMatchObject({ code: "conflict", status: 409 });

  // The same restricted text in a NEW operation is rejected by the current
  // plain-text policy with no new evidence, audit or operation rows.
  const beforeNew = await commercialRowCounts();
  await expect(recordCommercialOffer(db, founder.principal, profileId, historicalOfferPayload()))
    .rejects.toMatchObject({ code: "invalid_input", status: 400 });
  await expect(recordCommercialOffer(db, founder.principal, profileId, historicalOfferPayload({
    offerTerms: "Clean terms", notes: "Reach support@example.com",
  }))).rejects.toMatchObject({ code: "invalid_input", status: 400 });
  expect(await commercialRowCounts()).toEqual(beforeNew);

  // Historical replay cannot bypass authorization, session validity or MFA.
  const merchantPrincipal = await authenticateSession(db, merchant.sessionToken);
  await expect(recordCommercialOffer(db, merchantPrincipal, profileId, historical.payload))
    .rejects.toMatchObject({ code: "forbidden", status: 403 });

  await db.update(sessions).set({ expiresAt: new Date(Date.now() - 1000) })
    .where(eq(sessions.id, founder.principal.sessionId));
  await expect(recordCommercialOffer(db, founder.principal, profileId, historical.payload))
    .rejects.toMatchObject({ code: "forbidden", status: 403 });
  await db.update(sessions).set({ expiresAt: new Date(Date.now() + 3_600_000) })
    .where(eq(sessions.id, founder.principal.sessionId));
  await expect(recordCommercialOffer(db, founder.principal, profileId, historical.payload))
    .resolves.toMatchObject({ replayed: true });
});

test("historical payment replay keeps MFA freshness and separates replay from new-write policy", async () => {
  const { db } = connection;
  const { founder, profileId, admin, storeA } = fixture;

  const offer = await recordCommercialOffer(db, founder.principal, profileId, offerPayload());
  const payload = {
    operationKey: randomUUID(),
    offerId: offer.evidenceId,
    amountMinor: 50000,
    currency: "EGP",
    notes: "Settled with owner@example.com",
    source: "manual_record",
    observedAt: t1,
  };
  const parsed = parsePaymentPayload(payload);
  const digest = canonicalCommercialDigest("payment", profileId, parsed.expectedRevision, parsed.fields);
  const [row] = await db.insert(commercialEvidence).values({
    profileId,
    storeId: storeA.id,
    recordType: "payment",
    offerId: parsed.fields.offerId,
    amountMinor: parsed.fields.amountMinor,
    currency: parsed.fields.currency,
    notes: parsed.fields.notes,
    source: parsed.fields.source,
    observedAt: parsed.fields.observedAt,
    createdBy: admin.id,
  }).returning({ id: commercialEvidence.id });
  await db.insert(operationKeys).values({
    actorUserId: admin.id,
    operation: "discovery.commercial",
    key: payload.operationKey as string,
    result: { digest, profileId, evidenceId: row.id, recordType: "payment" },
  });

  // Insufficient MFA cannot use a historical replay to bypass freshness.
  const sixMinAgo = new Date(Date.now() - 6 * 60 * 1000);
  await db.update(sessions).set({ mfaVerifiedAt: sixMinAgo }).where(eq(sessions.id, founder.principal.sessionId));
  const stalePrincipal = { ...founder.principal, mfaVerifiedAt: sixMinAgo };
  await expect(recordCommercialPayment(db, stalePrincipal, profileId, payload))
    .rejects.toMatchObject({ code: "mfa_step_up_required", status: 403 });

  // Fresh MFA replays the original payment result.
  const now = new Date();
  await db.update(sessions).set({ mfaVerifiedAt: now }).where(eq(sessions.id, founder.principal.sessionId));
  const freshPrincipal = { ...founder.principal, mfaVerifiedAt: now };
  const replay = await recordCommercialPayment(db, freshPrincipal, profileId, payload);
  expect(replay).toEqual({ profileId, evidenceId: row.id, recordType: "payment", replayed: true });

  // A new payment with restricted notes is rejected with no rows written.
  const before = await commercialRowCounts();
  await expect(recordCommercialPayment(db, freshPrincipal, profileId, {
    operationKey: randomUUID(),
    offerId: offer.evidenceId,
    amountMinor: 50000,
    currency: "EGP",
    notes: "Reach support@example.com",
    source: "manual_record",
    observedAt: t1,
  })).rejects.toMatchObject({ code: "invalid_input", status: 400 });
  expect(await commercialRowCounts()).toEqual(before);
});

test("historical corrections and retractions replay and never re-validate copied predecessor text", async () => {
  const { db } = connection;
  const { founder, profileId, admin, storeA } = fixture;

  // Offer A: retracting it with a clean reason copies its historical link text verbatim.
  const offerA = await seedHistoricalOffer(historicalOfferPayload({ notes: null }));
  const retraction = await retractCommercialEvidence(db, founder.principal, profileId, {
    operationKey: randomUUID(),
    supersedesId: offerA.evidenceId,
    retractionReason: "Recorded for the wrong prospect",
  });
  expect(retraction.replayed).toBe(false);
  const [retractRow] = await db.select().from(commercialEvidence).where(eq(commercialEvidence.id, retraction.evidenceId));
  expect(retractRow.offerTerms).toBe("Terms at https://example.com/file.pdf");
  expect(retractRow.retractionReason).toBe("Recorded for the wrong prospect");

  // Offer B: a historical retraction whose reason carried a link replays exactly.
  const offerB = await seedHistoricalOffer();
  const retractPayload = {
    operationKey: randomUUID(),
    supersedesId: offerB.evidenceId,
    retractionReason: "See https://example.com/audit for details",
  };
  const { supersedesId, retractionReason } = parseRetractionPayload(retractPayload);
  const retractDigest = canonicalCommercialDigest("retract", profileId, undefined, { supersedesId, retractionReason });
  const [historicalRetract] = await db.insert(commercialEvidence).values({
    profileId,
    storeId: storeA.id,
    recordType: "offer",
    amountMinor: offerB.payload.amountMinor,
    currency: "EGP",
    billingInterval: "monthly",
    offerTerms: "Terms at https://example.com/file.pdf",
    source: "founder_observed",
    observedAt: t0,
    createdBy: admin.id,
    supersedesId: offerB.evidenceId,
    retractionReason,
  }).returning({ id: commercialEvidence.id });
  await db.insert(operationKeys).values({
    actorUserId: admin.id,
    operation: "discovery.commercial",
    key: retractPayload.operationKey,
    result: { digest: retractDigest, profileId, evidenceId: historicalRetract.id, recordType: "offer" },
  });
  await expect(retractCommercialEvidence(db, founder.principal, profileId, retractPayload))
    .resolves.toEqual({ profileId, evidenceId: historicalRetract.id, recordType: "offer", replayed: true });

  // Offer C: a historical correction carrying link text replays from its stored key.
  const offerC = await seedHistoricalOffer();
  const correctionPayload = {
    operationKey: randomUUID(),
    supersedesId: offerC.evidenceId,
    amountMinor: 55000,
    currency: "EGP",
    billingInterval: "monthly",
    offerTerms: "Amended at www.example.com/terms",
    source: "founder_observed",
    observedAt: t1,
  };
  const envelope = parseCorrectionEnvelope(correctionPayload);
  const correctionBody: Record<string, unknown> = { supersedesId: envelope.supersedesId, ...envelope.common };
  for (const key of ["amountMinor", "currency", "billingInterval", "offerTerms", "responseState"] as const) {
    if (envelope.input[key] !== undefined) correctionBody[key] = envelope.input[key];
  }
  const correctionDigest = canonicalCommercialDigest("correct", profileId, envelope.expectedRevision, correctionBody);
  const [historicalCorrection] = await db.insert(commercialEvidence).values({
    profileId,
    storeId: storeA.id,
    recordType: "offer",
    amountMinor: 55000,
    currency: "EGP",
    billingInterval: "monthly",
    offerTerms: "Amended at www.example.com/terms",
    source: "founder_observed",
    observedAt: t1,
    createdBy: admin.id,
    supersedesId: offerC.evidenceId,
  }).returning({ id: commercialEvidence.id });
  await db.insert(operationKeys).values({
    actorUserId: admin.id,
    operation: "discovery.commercial",
    key: correctionPayload.operationKey,
    result: { digest: correctionDigest, profileId, evidenceId: historicalCorrection.id, recordType: "offer" },
  });
  await expect(correctCommercialEvidence(db, founder.principal, profileId, correctionPayload))
    .resolves.toEqual({ profileId, evidenceId: historicalCorrection.id, recordType: "offer", replayed: true });

  // New corrections and retractions carrying restricted text are rejected with no rows.
  const before = await commercialRowCounts();
  await expect(correctCommercialEvidence(db, founder.principal, profileId, {
    operationKey: randomUUID(),
    supersedesId: offerA.evidenceId,
    amountMinor: 60000,
    currency: "EGP",
    billingInterval: "monthly",
    offerTerms: "Amended at www.example.com/terms",
    source: "founder_observed",
    observedAt: t1,
  })).rejects.toMatchObject({ code: "invalid_input", status: 400 });
  await expect(retractCommercialEvidence(db, founder.principal, profileId, {
    operationKey: randomUUID(),
    supersedesId: offerA.evidenceId,
    retractionReason: "See https://example.com/audit",
  })).rejects.toMatchObject({ code: "invalid_input", status: 400 });
  expect(await commercialRowCounts()).toEqual(before);
});

test("valid AR/EN free text, exact amounts and nullable notes still write under the strict policy", async () => {
  const { db } = connection;
  const { founder, profileId } = fixture;

  const ar = await recordCommercialOffer(db, founder.principal, profileId, offerPayload({
    amountMinor: 15000,
    offerTerms: "خطة تجريبية شهرية — 150 ج.م (Store #42)",
    notes: "تمت مناقشة الشروط شفهياً في القاهرة",
  }));
  expect(ar).toMatchObject({ replayed: false });

  const en = await recordCommercialOffer(db, founder.principal, profileId, offerPayload({
    amountMinor: 2_147_483_647,
    offerTerms: "Pilot terms, 2% commission",
    notes: null,
  }));
  expect(en).toMatchObject({ replayed: false });
  const [enRow] = await db.select().from(commercialEvidence).where(eq(commercialEvidence.id, en.evidenceId));
  expect(enRow.amountMinor).toBe(2_147_483_647);
  expect(enRow.notes).toBeNull();

  // Strict new-write validation stays mandatory for every mutation entry point.
  const rejections: Array<() => Promise<unknown>> = [
    () => recordCommercialOffer(db, founder.principal, profileId, offerPayload({ offerTerms: "www.example.com/terms" })),
    () => recordCommercialOffer(db, founder.principal, profileId, offerPayload({ notes: "mailto:owner@example.com" })),
    () => recordCommercialResponse(db, founder.principal, profileId, {
      operationKey: randomUUID(), offerId: ar.evidenceId, responseState: "interested",
      notes: "https://example.com", source: "merchant_reported", observedAt: t1,
    }),
    () => recordCommercialPayment(db, founder.principal, profileId, {
      operationKey: randomUUID(), offerId: ar.evidenceId, amountMinor: 100, currency: "EGP",
      notes: "owner@example.com", source: "manual_record", observedAt: t1,
    }),
    () => recordCommercialRenewal(db, founder.principal, profileId, {
      operationKey: randomUUID(), offerId: ar.evidenceId, billingInterval: "monthly",
      notes: "ftp://files.example.com/a", source: "founder_observed", observedAt: t1,
    }),
  ];
  for (const run of rejections) {
    await expect(run()).rejects.toMatchObject({ code: "invalid_input", status: 400 });
  }
});
