import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { NextRequest } from "next/server";
import postgres from "postgres";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { GET as directory, POST as createRoute } from "../../src/app/api/admin/merchants/route";
import { GET as detail, POST as changeRoute } from "../../src/app/api/admin/merchants/[profileId]/route";
import { GET as picker } from "../../src/app/api/admin/merchants/unlinked-stores/route";
import { closeDatabase } from "../../src/db/client";
import * as schema from "../../src/db/schema";
import {
  administrativeAuditEvents, commercialEvidence, discoveryNotes, discoveryProfiles, founderMfaFactors, memberships,
  operationKeys, sessions, stores, users, valueObservations,
} from "../../src/db/schema";
import { appendAdministrativeAudit } from "../../src/modules/administrative-audit";
import { listAdministrativeAudit } from "../../src/modules/founder-read-projections";
import { authenticateSession, issueSession, requireMerchantAccess } from "../../src/modules/identity";
import { changeDiscoveryProfile, createDiscoveryProfile, getDiscoveryProfile, listDiscoveryProfiles,
  listUnlinkedDiscoveryStores } from "../../src/modules/merchant-discovery";
import { CSRF_COOKIE, CSRF_HEADER, SESSION_COOKIE } from "../../src/shared/cookies";
import { seedVerifiedFounder } from "../fixtures/founder-mfa";
import { createDisposableDatabase, openDatabase, truncateIdentityTables } from "./support";

let disposable: Awaited<ReturnType<typeof createDisposableDatabase>>;
let connection: ReturnType<typeof openDatabase>;
let fixture: Awaited<ReturnType<typeof seed>>;
const origin = "https://discovery.example.test";
const root = "/api/admin/merchants";

beforeAll(async () => {
  disposable = await createDisposableDatabase("merchant_discovery");
  connection = openDatabase(disposable.url);
});
beforeEach(async () => {
  await truncateIdentityTables(connection.db);
  await connection.db.delete(administrativeAuditEvents);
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
  const [admin, otherAdmin, merchantUser, buyerUser] = await db.insert(users).values([
    { email: "founder@fixture.test", passwordHash: "fixture", isPlatformAdmin: true },
    { email: "other-founder@fixture.test", passwordHash: "fixture", isPlatformAdmin: true },
    { email: "merchant@fixture.test", passwordHash: "fixture" },
    { email: "buyer@fixture.test", passwordHash: "fixture" },
  ]).returning({ id: users.id });
  const founder = await seedVerifiedFounder(db, admin);
  const otherFounder = await seedVerifiedFounder(db, otherAdmin);
  const merchant = await issueSession(db, merchantUser.id);
  const buyer = await issueSession(db, buyerUser.id);
  const [store, secondStore] = await db.insert(stores).values([
    { name: "Synthetic store", status: "active", createdBy: admin.id },
    { name: "Different store", status: "draft", createdBy: admin.id },
  ]).returning({ id: stores.id });
  await db.insert(memberships).values({ userId: merchantUser.id, storeId: store.id, role: "owner" });
  return { admin, founder, otherFounder, merchant, buyer, store, secondStore };
}

function create(fields: Record<string, unknown> = { displayName: "Synthetic prospect" }, operationKey = randomUUID()) {
  return createDiscoveryProfile(connection.db, fixture.founder.principal, { fields, operationKey });
}

function command(profileId: string, name: string, expectedRevision: number, fields: object = {}, operationKey = randomUUID()) {
  return changeDiscoveryProfile(connection.db, fixture.founder.principal, profileId,
    { command: name, expectedRevision, operationKey, ...fields });
}

function request(path: string, credentials?: { sessionToken: string; csrfToken: string }, body?: unknown, options?: HeadersInit) {
  const headers = new Headers(body === undefined ? undefined : { origin, "content-type": "application/json" });
  if (credentials) {
    headers.set("cookie", `${SESSION_COOKIE}=${credentials.sessionToken}; ${CSRF_COOKIE}=${credentials.csrfToken}`);
    headers.set(CSRF_HEADER, credentials.csrfToken);
  }
  new Headers(options).forEach((value, key) => headers.set(key, value));
  return new NextRequest(`${origin}${path}`, {
    headers, method: body === undefined ? "GET" : "POST", body: body === undefined ? undefined : JSON.stringify(body),
  });
}

const context = (profileId: string) => ({ params: Promise.resolve({ profileId }) });
const createBody = () => ({ operationKey: randomUUID(), fields: { displayName: "Synthetic" } });

test("directory, detail, picker and writes enforce request credential and current MFA state", async () => {
  const { db } = connection;
  const { founder, merchant, buyer } = fixture;
  const { profileId } = await create();
  for (const credentials of [undefined, merchant, buyer, { sessionToken: "forged", csrfToken: "forged" }]) {
    const headers = { "x-role": "founder" };
    const responses = await Promise.all([
      directory(request(root, credentials, undefined, headers)),
      detail(request(`${root}/${profileId}`, credentials), context(profileId)),
      picker(request(`${root}/unlinked-stores`, credentials)),
      createRoute(request(root, credentials, createBody(), headers)),
    ]);
    for (const response of responses) {
      expect(response.status).toBe(403);
      expect(response.headers.get("cache-control")).toBe("no-store");
    }
  }

  const merchantPrincipal = await authenticateSession(db, merchant.sessionToken);
  await expect(createDiscoveryProfile(db, { ...founder.principal, sessionId: merchantPrincipal!.sessionId }, createBody()))
    .rejects.toMatchObject({ code: "forbidden" });
  await expect(requireMerchantAccess(db, founder.principal, fixture.store.id, "write")).rejects.toMatchObject({ code: "forbidden" });

  const session = eq(sessions.id, founder.principal.sessionId);
  await db.update(sessions).set({ expiresAt: new Date(Date.now() - 1000) }).where(session);
  expect((await directory(request(root, founder))).status).toBe(403);
  await db.update(sessions).set({ expiresAt: founder.principal.sessionExpiresAt }).where(session);
  const factor = eq(founderMfaFactors.userId, founder.principal.userId);
  const [original] = await db.select({ encrypted: founderMfaFactors.encryptedSeed }).from(founderMfaFactors).where(factor);
  await db.update(founderMfaFactors).set({ encryptedSeed: "unusable" }).where(factor);
  expect((await createRoute(request(root, founder, createBody()))).status).toBe(403);
  await db.update(founderMfaFactors).set({ encryptedSeed: original.encrypted }).where(factor);
  await db.update(sessions).set({ revokedAt: new Date() }).where(session);
  expect((await detail(request(`${root}/${profileId}`, founder), context(profileId))).status).toBe(403);
  await expect(command(randomUUID(), "archive", 0)).rejects.toMatchObject({ code: "forbidden" });
});

test("API enforces Origin, CSRF, JSON shape, size, IDs and five-minute freshness", async () => {
  const { db } = connection;
  const { founder } = fixture;
  for (const [headers, code] of [
    [{ origin: "https://wrong.example.test" }, "origin_rejected"],
    [{ [CSRF_HEADER]: "invalid" }, "csrf_rejected"],
  ] as const) {
    const response = await createRoute(request(root, founder, createBody(), headers));
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: { code } });
  }
  for (const body of [
    { ...createBody(), role: "admin" },
    { ...createBody(), fields: { displayName: "X", storeId: fixture.store.id } },
    { ...createBody(), fields: { displayName: "X".repeat(17_000) } },
    { ...createBody(), fields: { displayName: "X", businessName: "X".repeat(161) } },
    { ...createBody(), fields: { displayName: "X", businessName: " " } },
    { ...createBody(), fields: { displayName: "X", followUpDate: "2026-02-29" } },
    { ...createBody(), fields: { displayName: "X", teamSize: 2.5 } },
    { ...createBody(), fields: { displayName: "X", catalogSizeMin: 5, catalogSizeMax: 2 } },
  ]) expect((await createRoute(request(root, founder, body))).status).toBe(400);

  const response = await createRoute(request(root, founder, {
    ...createBody(), fields: { displayName: "<b>Literal text</b>", primaryProblem: "Private synthetic field" },
  }));
  expect(response.status).toBe(201);
  expect(response.headers.get("cache-control")).toBe("no-store");
  const { profileId } = await response.json();
  expect((await detail(request(`${root}/invalid`, founder), context("invalid"))).status).toBe(400);
  const missing = randomUUID();
  expect((await detail(request(`${root}/${missing}`, founder), context(missing))).status).toBe(404);
  const get = await detail(request(`${root}/${profileId}`, founder), context(profileId));
  expect(get.headers.get("x-content-type-options")).toBe("nosniff");
  expect(await get.json()).toMatchObject({ profile: { displayName: "<b>Literal text</b>", storeId: null } });
  const list = await directory(request(root, founder));
  expect(JSON.stringify(await list.json())).not.toContain("Private synthetic field");

  await db.update(sessions).set({ mfaVerifiedAt: new Date(Date.now() - 300_000) })
    .where(eq(sessions.id, founder.principal.sessionId));
  const stale = await changeRoute(request(`${root}/${profileId}`, founder,
    { command: "link", expectedRevision: 0, storeId: fixture.store.id, operationKey: randomUUID() }), context(profileId));
  expect(await stale.json()).toEqual({ error: { code: "mfa_step_up_required" } });
  await expect(command(profileId, "edit", 0, { fields: { teamSize: 0 } })).resolves.toMatchObject({ revision: 1 });
});

test("explicit association, replay, pilot history, archive and restore preserve tenant data", async () => {
  const { db } = connection;
  const { founder, store, secondStore } = fixture;
  const commerceBefore = await db.select().from(stores);
  const key = randomUUID();
  const input = { displayName: "Same label", evidenceContext: "Private synthetic field" };
  const prospect = await create(input, key);
  expect(await create({ evidenceContext: input.evidenceContext, displayName: input.displayName }, key))
    .toEqual({ ...prospect, replayed: true });
  await expect(create({ displayName: "Different label" }, key)).rejects.toMatchObject({ code: "conflict" });
  expect((await create(input)).profileId).not.toBe(prospect.profileId);
  const { profileId } = prospect;
  await expect(command(profileId, "link", 0, { storeId: randomUUID() })).rejects.toMatchObject({ code: "not_found" });
  const linkKey = randomUUID();
  await expect(command(profileId, "link", 0, { storeId: store.id }, linkKey)).resolves.toMatchObject({ revision: 1, changed: true });
  await expect(command(profileId, "link", 0, { storeId: store.id }, linkKey)).resolves.toMatchObject({ revision: 1, replayed: true });
  await expect(command(profileId, "link", 0, { storeId: secondStore.id }, linkKey)).rejects.toMatchObject({ code: "conflict" });
  await expect(command(profileId, "link", 0, { storeId: store.id })).rejects.toMatchObject({ code: "stale_revision" });
  await expect(command(profileId, "link", 1, { storeId: store.id })).resolves.toMatchObject({ revision: 1, changed: false });
  await command(profileId, "edit", 1, { fields: { pilotState: "participating", pilotStartDate: "2026-12-01" } });
  await command(profileId, "edit", 2, { fields: { pilotState: "completed", pilotEndDate: "2026-12-11" } });
  const archiveKey = randomUUID();
  await command(profileId, "archive", 3, {}, archiveKey);
  expect(await command(profileId, "archive", 3, {}, archiveKey)).toMatchObject({ revision: 4, replayed: true });
  expect(await getDiscoveryProfile(db, founder.sessionToken, profileId)).toMatchObject({
    archived: true, storeId: store.id, pilotState: "completed", pilotEndDate: "2026-12-11",
  });
  expect((await listDiscoveryProfiles(db, founder.sessionToken)).items.map(({ id }) => id)).not.toContain(profileId);
  expect((await listUnlinkedDiscoveryStores(db, founder.sessionToken)).items.map(({ id }) => id)).not.toContain(store.id);
  await command(profileId, "restore", 4);
  await command(profileId, "unlink", 5);
  await command(profileId, "link", 6, { storeId: secondStore.id });
  expect(await db.select().from(discoveryNotes)).toMatchObject([{ profileId, storeId: store.id, pilotState: "participating" }]);
  expect(await db.select().from(stores)).toEqual(commerceBefore);
  const auditScope = async (storeId: string | null) =>
    (await listAdministrativeAudit(db, founder.sessionToken, { storeId, targetId: profileId })).items
      .map(({ action, storeId }) => ({ action, storeId })).sort((first, second) => first.action.localeCompare(second.action));
  expect(await auditScope(store.id)).toEqual([
    { action: "discovery.link", storeId: store.id },
    { action: "discovery.unlink", storeId: store.id },
  ]);
  expect(await auditScope(secondStore.id)).toEqual([{ action: "discovery.link", storeId: secondStore.id }]);
  expect(await auditScope(null)).toEqual([
    { action: "discovery.archive", storeId: null },
    { action: "discovery.restore", storeId: null },
  ]);
  const operations = await db.select({ result: operationKeys.result }).from(operationKeys);
  expect(operations.every(({ result }) => Object.keys(result).sort().join(",") === "changed,digest,profileId,revision")).toBe(true);
  expect(JSON.stringify(operations)).not.toMatch(/Private synthetic|Same label/);
});

test("association uniqueness survives genuinely concurrent Founders and audit failure rolls back", async () => {
  const { db } = connection;
  const { admin, founder, otherFounder, store, secondStore } = fixture;
  const first = await create();
  const second = await create();
  const results = await Promise.allSettled([
    command(first.profileId, "link", 0, { storeId: store.id }),
    changeDiscoveryProfile(db, otherFounder.principal, second.profileId, {
      command: "link", expectedRevision: 0, storeId: store.id, operationKey: randomUUID(),
    }),
  ]);
  expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
  expect(results.find(({ status }) => status === "rejected")).toMatchObject({ reason: { code: "conflict" } });
  const third = await create();
  const rollbackKey = randomUUID();
  await db.insert(administrativeAuditEvents).values({
    actorUserId: admin.id, action: "discovery.link", targetId: third.profileId, discoveryStoreId: secondStore.id,
    outcome: "succeeded", reason: "operator_request", operationId: rollbackKey,
  });
  await expect(command(third.profileId, "link", 0, { storeId: secondStore.id }, rollbackKey)).rejects.toThrow();
  expect(await getDiscoveryProfile(db, founder.sessionToken, third.profileId)).toMatchObject({ revision: 0, storeId: null });
  expect(await db.select().from(operationKeys).where(eq(operationKeys.key, rollbackKey))).toHaveLength(0);
});

test("concurrent edits respect revision and a session revoked under the Founder lock cannot mutate", async () => {
  const { db } = connection;
  const { founder, otherFounder } = fixture;
  const { profileId } = await create();
  const changes = await Promise.allSettled([
    command(profileId, "edit", 0, { fields: { market: "A" } }),
    changeDiscoveryProfile(db, otherFounder.principal, profileId, {
      command: "edit", expectedRevision: 0, fields: { market: "B" }, operationKey: randomUUID(),
    }),
  ]);
  expect(changes.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
  expect(changes.find(({ status }) => status === "rejected")).toMatchObject({ reason: { code: "stale_revision" } });

  const key = randomUUID();
  let pending: Promise<unknown> | undefined;
  await db.transaction(async (tx) => {
    await tx.select({ id: users.id }).from(users).where(eq(users.id, founder.principal.userId)).for("update");
    pending = command(profileId, "archive", 1, {}, key).catch((error: unknown) => error);
    await tx.update(sessions).set({ revokedAt: new Date() }).where(eq(sessions.id, founder.principal.sessionId));
  });
  expect(await pending).toMatchObject({ code: "forbidden" });
  expect(await getDiscoveryProfile(db, otherFounder.sessionToken, profileId)).toMatchObject({ archived: false, revision: 1 });
  expect(await db.select().from(operationKeys).where(eq(operationKeys.key, key))).toHaveLength(0);
});

test("business names are optional, repeatable and editable without affecting display name or store scope", async () => {
  const { db } = connection;
  const { founder } = fixture;
  const first = await create({ displayName: "Prospect A", businessName: "  Synthetic Studio  " });
  const second = await create({ displayName: "Prospect B", businessName: "Synthetic Studio" });
  expect(first.profileId).not.toBe(second.profileId);
  const get = () => getDiscoveryProfile(db, founder.sessionToken, first.profileId);
  expect(await get()).toMatchObject({ displayName: "Prospect A", businessName: "Synthetic Studio", storeId: null });
  await command(first.profileId, "edit", 0, { fields: { businessName: "Changed studio" } });
  const found = await listDiscoveryProfiles(db, founder.sessionToken, { q: "changed" });
  expect(found.items).toMatchObject([{ id: first.profileId, businessName: "Changed studio", displayName: "Prospect A" }]);
  await command(first.profileId, "edit", 1, { fields: { businessName: null } });
  expect(await get()).toMatchObject({ displayName: "Prospect A", businessName: null, storeId: null });
});

test("keyset uses exact microsecond ordering, UUID ties, literal prefix and bounded filters", async () => {
  const { db } = connection;
  const { admin, founder } = fixture;
  const ids = [
    "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
  ];
  await db.execute(sql`
    insert into discovery_profiles
      (id, display_name, business_name, segment, primary_channel, pilot_state, follow_up_date, created_at, created_by, updated_by)
    values
      (${ids[0]}, 'A% one', null, 'S2', 'instagram', 'proposed', '2025-01-01', '2026-04-01 00:00:00.123456Z', ${admin.id}, ${admin.id}),
      (${ids[1]}, 'Separate label', 'A% two', 'S2', 'instagram', 'proposed', '2025-01-01', '2026-04-01 00:00:00.123456Z', ${admin.id}, ${admin.id}),
      (${ids[2]}, 'A% three', 'A% also matches', 'S2', 'instagram', 'proposed', '2025-01-01', '2026-04-01 00:00:00.123455Z', ${admin.id}, ${admin.id})
  `);
  await create({ displayName: "AX other" });
  const query = { q: "a%", segment: "S2", primaryChannel: "instagram", pilotState: "proposed",
    followUp: "due", followUpFrom: "2025-01-01", followUpThrough: "2025-01-01", limit: 1 } as const;
  const list = (cursor?: string) => listDiscoveryProfiles(db, founder.sessionToken, { ...query, cursor });
  const first = await list();
  const second = await list(first.nextCursor!);
  const third = await list(second.nextCursor!);
  expect([first, second, third].map(({ items }) => items[0].id)).toEqual([ids[1], ids[0], ids[2]]);
  expect(first.items[0].createdAt).toBe("2026-04-01T00:00:00.123456Z");
  expect(third.nextCursor).toBeNull();
  expect((await listDiscoveryProfiles(db, founder.sessionToken, { segment: "unknown" })).items)
    .toMatchObject([{ segment: null, storeId: null }]);
  await expect(listDiscoveryProfiles(db, founder.sessionToken, { limit: 51 })).rejects.toMatchObject({ code: "invalid_input" });
  await expect(list("forged")).rejects.toMatchObject({ code: "invalid_input" });
  const duplicates = await directory(request(`${root}?limit=1&limit=2`, founder));
  expect(duplicates.status).toBe(400);
});

test("interviewed state requires an explicit valid date and pilot changes preserve commercial type history", async () => {
  const { db } = connection;
  const { founder, store } = fixture;
  await expect(create({ displayName: "Undated", researchState: "interviewed" })).rejects.toMatchObject({ code: "invalid_input" });
  await expect(create({ displayName: "Undated", interviewDate: "2025-02-06" })).rejects.toMatchObject({ code: "invalid_input" });
  const { profileId } = await create({
    displayName: "Dated", researchState: "interviewed", interviewDate: "2025-02-06", pilotState: "proposed",
  });
  const get = () => getDiscoveryProfile(db, founder.sessionToken, profileId);
  expect(await get()).toMatchObject({ researchState: "interviewed", interviewDate: "2025-02-06", pilotType: null });
  await expect(command(profileId, "edit", 0, { fields: { interviewDate: null } }))
    .rejects.toMatchObject({ code: "invalid_input" });
  await expect(command(profileId, "edit", 0, { fields: { researchState: "prospect" } }))
    .rejects.toMatchObject({ code: "invalid_input" });
  await command(profileId, "link", 0, { storeId: store.id });
  await command(profileId, "edit", 1, { fields: { pilotType: "free" } });
  await command(profileId, "edit", 2, { fields: { pilotType: "paid", pilotState: "participating" } });
  await command(profileId, "edit", 3, { fields: { pilotType: "other", researchState: "prospect", interviewDate: null } });
  expect(await get()).toMatchObject({ pilotType: "other", pilotState: "participating", interviewDate: null, revision: 4 });
  const snapshots = await db.select().from(discoveryNotes).where(eq(discoveryNotes.profileId, profileId));
  expect(snapshots).toHaveLength(3);
  expect(snapshots).toEqual(expect.arrayContaining([
    expect.objectContaining({ kind: "pilot_history", pilotState: "proposed", pilotType: null }),
    expect.objectContaining({ kind: "pilot_history", storeId: store.id, pilotState: "proposed", pilotType: "free" }),
    expect.objectContaining({ kind: "pilot_history", storeId: store.id, pilotState: "participating", pilotType: "paid" }),
  ]));
});

test("note categories keep timed interviews separate from support and reject incompatible corrections", async () => {
  const { db } = connection;
  const { profileId } = await create();
  const base = { profileId, source: "founder_observed", occurredAt: "2025-01-01T12:00:00Z",
    createdBy: fixture.admin.id, body: "Synthetic note" } as const;
  const kinds = ["friction", "feature_request", "positive_value", "stop_reason", "general", "follow_up"] as const;
  await db.insert(discoveryNotes).values(kinds.map((kind) => ({ ...base, kind })));
  const [interview] = await db.insert(discoveryNotes).values({ ...base, kind: "interview", durationMinutes: 25 }).returning();
  const [support] = await db.insert(discoveryNotes).values({ ...base, kind: "support", durationMinutes: 0 }).returning();
  expect(interview).toMatchObject({ kind: "interview", durationMinutes: 25 });
  expect(support).toMatchObject({ kind: "support", durationMinutes: 0 });
  expect(await db.select({ duration: discoveryNotes.durationMinutes }).from(discoveryNotes)
    .where(eq(discoveryNotes.kind, "support"))).toEqual([{ duration: 0 }]);
  for (const invalid of [
    { kind: "interview", durationMinutes: 1441 },
    { kind: "support", durationMinutes: -1 },
    { kind: "friction", durationMinutes: 5 },
    { kind: "support", supersedesId: interview.id },
  ] as const) {
    await expect(db.insert(discoveryNotes).values({ ...base, ...invalid })).rejects.toMatchObject({ cause: { code: "23514" } });
  }
});

test("manual journey notes require explicit scope and structured real merchant activity, including across Cairo weeks", async () => {
  const { db } = connection;
  const { store, secondStore, admin } = fixture;
  const { profileId } = await create();
  const other = await create();
  await command(profileId, "link", 0, { storeId: store.id });
  const order = {
    profileId, storeId: store.id, createdBy: admin.id, kind: "journey", source: "merchant_reported",
    body: "Synthetic milestone", journeyKey: "first_real_order", realCommerce: true, occurredAt: "2025-01-05T10:00:00Z",
  } as const;
  const [first] = await db.insert(discoveryNotes).values(order).returning();
  await db.insert(discoveryNotes).values({ ...order, journeyKey: "first_completed_real_sale" });
  const activity = { ...order, journeyKey: "independent_merchant_use", merchantActivity: "fulfillment",
    independentlyCompleted: true, occurredAt: "2025-01-05T21:59:00Z" } as const;
  await db.insert(discoveryNotes).values([activity, { ...activity, occurredAt: "2025-01-05T22:01:00Z" }]);
  // These are two Cairo calendar weeks even though both timestamps fall on
  // the same UTC day; order/sale notes do not supply independent use.
  const [weeks] = await db.execute(sql`
    select count(distinct date_trunc('week', occurred_at at time zone 'Africa/Cairo'))::int as weeks
    from discovery_notes
    where profile_id = ${profileId} and store_id = ${store.id} and journey_key = 'independent_merchant_use'
      and occurred_at >= '2024-12-13T00:00:00Z' and occurred_at < '2025-01-10T00:00:00Z'
  `);
  expect(weeks).toEqual({ weeks: 2 });
  for (const invalid of [
    { ...order, kind: "general" },
    { ...order, journeyKey: null },
    { ...order, storeId: null },
    { ...order, storeId: secondStore.id },
    { ...order, source: "authoritative" },
    { ...order, realCommerce: false },
    { ...order, realCommerce: null },
    { ...order, occurredAt: "infinity" },
    { ...order, createdAt: "2025-01-01T00:00:00Z" },
    { ...order, merchantActivity: "order_entry" },
    { ...activity, merchantActivity: null },
    { ...activity, independentlyCompleted: false },
    { ...activity, independentlyCompleted: null },
    { ...order, profileId: other.profileId, supersedesId: first.id },
    { ...order, journeyKey: "first_completed_real_sale", supersedesId: first.id },
  ] as const) {
    await expect(db.insert(discoveryNotes).values(invalid as typeof discoveryNotes.$inferInsert))
      .rejects.toMatchObject({ cause: { code: invalid.source === "authoritative" ? "22P02" : "23514" } });
  }
  await command(profileId, "unlink", 1);
  await command(profileId, "link", 2, { storeId: secondStore.id });
  await expect(db.insert(discoveryNotes).values({ ...order, storeId: secondStore.id, supersedesId: first.id }))
    .rejects.toMatchObject({ cause: { code: "23514" } });
  await expect(db.insert(discoveryNotes).values(order)).rejects.toMatchObject({ cause: { code: "23514" } });
  await expect(db.insert(discoveryNotes).values({ ...order, supersedesId: first.id }).returning())
    .resolves.toMatchObject([{ storeId: store.id, journeyKey: "first_real_order", supersedesId: first.id }]);
  expect(await db.select().from(discoveryNotes).where(eq(discoveryNotes.id, first.id))).toEqual([first]);
});

test("database enforces restrictive associations, append-only evidence and compatible references", async () => {
  const { db } = connection;
  const { admin, store } = fixture;
  const { profileId } = await create();
  const other = await create();
  await command(profileId, "link", 0, { storeId: store.id });
  await expect(db.delete(stores).where(eq(stores.id, store.id))).rejects.toMatchObject({ cause: {
    code: "23001", constraint_name: "discovery_profiles_store_id_stores_id_fk",
  } });
  await expect(db.update(discoveryProfiles).set({ storeId: store.id }).where(eq(discoveryProfiles.id, other.profileId)))
    .rejects.toMatchObject({ cause: { code: "23505" } });
  const common = { profileId, storeId: store.id, source: "manual_record", createdBy: admin.id } as const;
  const instant = "2026-12-01T11:12:13.123456Z";
  const note = { ...common, kind: "support", body: "Synthetic support note", occurredAt: instant } as const;
  const [original] = await db.insert(discoveryNotes).values(note).returning();
  expect(original.durationMinutes).toBeNull();
  await expect(db.insert(discoveryNotes).values({ ...note, profileId: other.profileId, supersedesId: original.id }))
    .rejects.toMatchObject({ cause: { code: "23514" } });
  const self = randomUUID();
  await expect(db.insert(discoveryNotes).values({ ...note, id: self, supersedesId: self }))
    .rejects.toMatchObject({ cause: { code: "23514" } });
  const [correction] = await db.insert(discoveryNotes).values({ ...note, supersedesId: original.id, durationMinutes: 0 }).returning();
  expect(correction.durationMinutes).toBe(0);
  await expect(db.insert(discoveryNotes).values({ ...note, supersedesId: original.id }))
    .rejects.toMatchObject({ cause: { code: "23505" } });
  await expect(db.update(discoveryNotes).set({ body: "overwrite" }).where(eq(discoveryNotes.id, original.id)))
    .rejects.toMatchObject({ cause: { code: "23514" } });

  const value = { ...common, metric: "order_entry_duration", phase: "before", observedAt: instant,
    comparisonContext: "Same synthetic task", unit: "seconds", numericValue: "12.375" } as const;
  const [measurement] = await db.insert(valueObservations).values(value).returning();
  expect(measurement.numericValue).toBe("12.375");
  for (const invalidValue of [
    { ...value, numericValue: "NaN" }, { ...value, numericValue: "Infinity" },
    { ...value, numericValue: "-0.5" }, { ...value, unit: "count" as const }, { ...value, qualitativeText: "mixed" },
    { ...value, phase: "after" as const, supersedesId: measurement.id },
  ]) await expect(db.insert(valueObservations).values(invalidValue)).rejects.toMatchObject({ cause: { code: "23514" } });

  const offer = { ...common, observedAt: instant, recordType: "offer", offerTerms: "Synthetic terms",
    billingInterval: "monthly", currency: "EGP", amountMinor: 12345 } as const;
  const [record] = await db.insert(commercialEvidence).values(offer).returning();
  expect(record.responseState).toBeNull();
  expect(await db.select().from(commercialEvidence).where(eq(commercialEvidence.offerId, record.id))).toHaveLength(0);
  const response = { ...common, observedAt: instant, recordType: "response", offerId: record.id, responseState: "accepted" } as const;
  const observations = ["interested", "declined", "considering", "no_response"] as const;
  const states = await db.insert(commercialEvidence).values(observations.map((responseState) => ({ ...response, responseState })))
    .returning({ state: commercialEvidence.responseState, amount: commercialEvidence.amountMinor });
  expect(states).toEqual(observations.map((state) => ({ state, amount: null })));
  await expect(db.insert(commercialEvidence).values({ ...response, responseState: null }))
    .rejects.toMatchObject({ cause: { code: "23514" } });
  await expect(db.execute(sql`insert into commercial_evidence (profile_id, offer_id, record_type, response_state, source, observed_at, created_by)
    values (${profileId}, ${record.id}, 'response', 'not_asked', 'manual_record', ${instant}, ${admin.id})`))
    .rejects.toMatchObject({ cause: { code: "22P02" } });
  const [accepted] = await db.insert(commercialEvidence).values(response).returning();
  expect(accepted).toMatchObject({ responseState: "accepted", amountMinor: null, currency: null });
  await expect(db.insert(commercialEvidence).values({ ...response, offerId: accepted.id }))
    .rejects.toMatchObject({ cause: { code: "23514" } });
  await expect(db.insert(commercialEvidence).values({ ...response, profileId: other.profileId }))
    .rejects.toMatchObject({ cause: { code: "23514" } });
  await expect(db.delete(commercialEvidence).where(eq(commercialEvidence.id, record.id)))
    .rejects.toMatchObject({ cause: { code: "23514" } });
  await db.transaction((tx) => appendAdministrativeAudit(tx, { action: "discovery.commercial.response",
    actorUserId: admin.id, targetId: profileId, discoveryEvidenceId: accepted.id, outcome: "succeeded",
    reason: "operator_request", operationId: randomUUID() }));
  await expect(db.transaction((tx) => appendAdministrativeAudit(tx, { action: "discovery.commercial.payment",
    actorUserId: admin.id, targetId: profileId, discoveryEvidenceId: accepted.id, outcome: "succeeded",
    reason: "operator_request", operationId: randomUUID() }))).rejects.toThrow("outside its profile scope");
  await command(profileId, "unlink", 1);
  await command(profileId, "link", 2, { storeId: fixture.secondStore.id });
  await expect(db.insert(discoveryNotes).values({ ...note, storeId: fixture.secondStore.id, supersedesId: correction.id }))
    .rejects.toMatchObject({ cause: { code: "23514" } });
  await expect(db.insert(discoveryNotes).values({ ...note, supersedesId: correction.id }).returning({ storeId: discoveryNotes.storeId }))
    .resolves.toEqual([{ storeId: store.id }]);
});

async function effectiveEvidenceIds(tableName: "discovery_notes" | "value_observations" | "commercial_evidence", profileId: string) {
  const table = sql.identifier(tableName);
  const rows = await connection.db.execute<{ id: string }>(sql`
    select e.id from ${table} e
    where e.profile_id = ${profileId} and e.retraction_reason is null
      and not exists (select 1 from ${table} successor where successor.supersedes_id = e.id)
  `);
  return rows.map(({ id }) => id);
}

test("retracting a corrected real order and an assisted-use claim withdraws both without reviving their history", async () => {
  const { db } = connection;
  const { store, secondStore, admin, otherFounder } = fixture;
  const { profileId } = await create();
  const other = await create();
  await command(profileId, "link", 0, { storeId: store.id });
  const order = {
    profileId, storeId: store.id, createdBy: admin.id, kind: "journey", source: "merchant_reported",
    body: "Apparent real order", journeyKey: "first_real_order", realCommerce: true,
    occurredAt: "2025-01-05T10:00:00Z",
  } as const;
  const [original] = await db.insert(discoveryNotes).values(order).returning();
  const [corrected] = await db.insert(discoveryNotes).values({
    ...order, body: "Corrected order timing", occurredAt: "2025-01-05T10:15:00Z", supersedesId: original.id,
  }).returning();
  const [activity] = await db.insert(discoveryNotes).values({
    ...order, journeyKey: "independent_merchant_use", merchantActivity: "fulfillment", independentlyCompleted: true,
  }).returning();
  expect(new Set(await effectiveEvidenceIds("discovery_notes", profileId))).toEqual(new Set([corrected.id, activity.id]));

  await command(profileId, "unlink", 1);
  await command(profileId, "link", 2, { storeId: secondStore.id });
  const retraction = {
    ...order, supersedesId: corrected.id, createdBy: otherFounder.principal.userId,
    createdAt: "2024-01-01T00:00:00Z", retractionReason: "Order was a test",
  };
  for (const invalid of [
    { supersedesId: null, storeId: secondStore.id },
    { supersedesId: randomUUID() },
    { profileId: other.profileId },
    { storeId: secondStore.id },
    { kind: "general", journeyKey: null },
    { journeyKey: "first_completed_real_sale" },
    { retractionReason: " \t\n" },
  ] as const) {
    await expect(db.insert(discoveryNotes).values({ ...retraction, ...invalid }))
      .rejects.toMatchObject({ cause: { code: "23514" } });
  }
  const results = await Promise.allSettled([
    db.insert(discoveryNotes).values(retraction).returning(),
    db.insert(discoveryNotes).values(retraction).returning(),
  ]);
  const committed = results.filter((result) => result.status === "fulfilled");
  expect(committed).toHaveLength(1);
  expect(results.find(({ status }) => status === "rejected")).toMatchObject({ reason: { cause: { code: "23505" } } });
  const [withdrawal] = committed[0].value;
  expect(withdrawal).toMatchObject({
    storeId: store.id, supersedesId: corrected.id, journeyKey: "first_real_order", retractionReason: "Order was a test",
    createdBy: otherFounder.principal.userId, body: corrected.body, occurredAt: corrected.occurredAt, realCommerce: true,
  });
  expect(new Date(withdrawal.createdAt).getTime()).toBeGreaterThan(new Date(retraction.createdAt).getTime());
  await expect(db.insert(discoveryNotes).values({ ...order, supersedesId: withdrawal.id }))
    .rejects.toMatchObject({ cause: { code: "23514" } });
  await expect(db.insert(discoveryNotes).values({ ...retraction, supersedesId: original.id }))
    .rejects.toMatchObject({ cause: { code: "23505" } });

  await db.execute(sql`
    insert into discovery_notes (profile_id, store_id, kind, journey_key, created_by, supersedes_id, retraction_reason)
    values (${profileId}, ${store.id}, 'journey', 'independent_merchant_use', ${admin.id}, ${activity.id}, 'Founder provided help')
  `);
  expect(await effectiveEvidenceIds("discovery_notes", profileId)).toEqual([]);
  expect(await db.select().from(discoveryNotes).where(eq(discoveryNotes.id, original.id))).toEqual([original]);
  expect(await db.select().from(discoveryNotes).where(eq(discoveryNotes.id, corrected.id))).toEqual([corrected]);
  expect(await db.select().from(discoveryNotes).where(eq(discoveryNotes.id, activity.id))).toEqual([activity]);
});

test("measurement retractions preserve the record and exclude both numeric and qualitative results", async () => {
  const { db } = connection;
  const { profileId } = await create();
  const base = {
    profileId, createdBy: fixture.admin.id, source: "founder_observed", phase: "before",
    observedAt: "2025-01-05T10:00:00Z", comparisonContext: "Synthetic task",
  } as const;
  const amount = { ...base, metric: "lost_orders", unit: "count", numericValue: "7" } as const;
  const [numeric] = await db.insert(valueObservations).values(amount).returning();
  const [qualitative] = await db.insert(valueObservations).values({
    ...base, metric: "perceived_value", qualitativeText: "Mistaken report",
  }).returning();
  const [survivor] = await db.insert(valueObservations).values({ ...amount, phase: "after" }).returning();
  for (const invalid of [
    { supersedesId: null },
    { supersedesId: numeric.id, phase: "during" },
    { supersedesId: numeric.id, metric: "tool_count" },
  ] as const) {
    await expect(db.insert(valueObservations).values({ ...amount, retractionReason: "Not measured", ...invalid }))
      .rejects.toMatchObject({ cause: { code: "23514" } });
  }
  for (const observation of [numeric, qualitative]) {
    await db.execute(sql`
      insert into value_observations (profile_id, metric, phase, created_by, supersedes_id, retraction_reason)
      values (${profileId}, ${observation.metric}, ${observation.phase}, ${fixture.admin.id}, ${observation.id}, 'Not measured')
    `);
    const [withdrawal] = await db.select().from(valueObservations).where(eq(valueObservations.supersedesId, observation.id));
    expect(withdrawal).toMatchObject({
      numericValue: observation.numericValue, qualitativeText: observation.qualitativeText, retractionReason: "Not measured",
    });
    expect(await db.select().from(valueObservations).where(eq(valueObservations.id, observation.id))).toEqual([observation]);
  }
  expect(await effectiveEvidenceIds("value_observations", profileId)).toEqual([survivor.id]);
});

test("payment withdrawal never counts as payment, and offer withdrawal does not cascade to genuine dependents", async () => {
  const { db } = connection;
  const { admin } = fixture;
  const { profileId } = await create();
  const base = { profileId, createdBy: admin.id, source: "manual_record", observedAt: "2025-01-05T10:00:00Z" } as const;
  const offer = { ...base, recordType: "offer", amountMinor: 500, currency: "EGP", offerTerms: "Synthetic", billingInterval: "one_time" } as const;
  const [originalOffer, differentOffer] = await db.insert(commercialEvidence).values([offer, offer]).returning();
  const payment = { ...base, recordType: "payment", offerId: originalOffer.id, amountMinor: 500, currency: "EGP" } as const;
  const [mistake, genuinePayment] = await db.insert(commercialEvidence).values([payment, payment]).returning();
  const response = { ...base, recordType: "response", offerId: originalOffer.id, responseState: "accepted" } as const;
  const [genuineResponse] = await db.insert(commercialEvidence).values(response).returning();
  for (const invalid of [
    { ...payment, supersedesId: null },
    { ...payment, supersedesId: mistake.id, offerId: differentOffer.id },
    { ...response, supersedesId: mistake.id },
  ]) {
    await expect(db.insert(commercialEvidence).values({ ...invalid, retractionReason: "Never paid" }))
      .rejects.toMatchObject({ cause: { code: "23514" } });
  }
  await db.execute(sql`
    insert into commercial_evidence (profile_id, record_type, offer_id, created_by, supersedes_id, retraction_reason)
    values (${profileId}, 'payment', ${originalOffer.id}, ${admin.id}, ${mistake.id}, 'Never paid')
  `);
  const [withdrawnPayment] = await db.select().from(commercialEvidence).where(eq(commercialEvidence.supersedesId, mistake.id));
  expect(withdrawnPayment).toMatchObject({ recordType: "payment", amountMinor: 500, currency: "EGP", retractionReason: "Never paid" });
  expect(await db.select().from(commercialEvidence).where(eq(commercialEvidence.id, mistake.id))).toEqual([mistake]);

  const [withdrawnOffer] = await db.insert(commercialEvidence).values({
    ...offer, supersedesId: originalOffer.id, retractionReason: "Offer wording was misrecorded",
  }).returning();
  await expect(db.insert(commercialEvidence).values({ ...response, offerId: withdrawnOffer.id }))
    .rejects.toMatchObject({ cause: { code: "23514" } });
  expect(new Set(await effectiveEvidenceIds("commercial_evidence", profileId)))
    .toEqual(new Set([differentOffer.id, genuinePayment.id, genuineResponse.id]));
  expect(await db.select().from(commercialEvidence).where(eq(commercialEvidence.id, genuinePayment.id))).toEqual([genuinePayment]);
  expect(await db.select().from(commercialEvidence).where(eq(commercialEvidence.id, genuineResponse.id))).toEqual([genuineResponse]);
});

test("internal pilot history cannot be retracted and a retraction reason is bounded", async () => {
  const { db } = connection;
  const { profileId } = await create({ displayName: "Synthetic pilot", pilotState: "proposed" });
  await command(profileId, "edit", 0, { fields: { pilotType: "free" } });
  const [pilot] = await db.select().from(discoveryNotes).where(eq(discoveryNotes.profileId, profileId));
  await expect(db.insert(discoveryNotes).values({
    ...pilot, id: randomUUID(), supersedesId: pilot.id, retractionReason: "Do not withdraw internal history",
  })).rejects.toMatchObject({ cause: { code: "23514" } });
  const note = { profileId, kind: "general", source: "manual_record", body: "Synthetic note",
    occurredAt: "2025-01-05T10:00:00Z", createdBy: fixture.admin.id } as const;
  const [original] = await db.insert(discoveryNotes).values(note).returning();
  await expect(db.insert(discoveryNotes).values({ ...note, supersedesId: original.id, retractionReason: "x".repeat(501) }))
    .rejects.toMatchObject({ cause: { code: "22001" } });
});

test("Founder commands work with column-scoped profile updates and insert-only pilot history grants", async () => {
  const { db } = connection;
  const { founder, store } = fixture;
  const role = sql.identifier(`discovery_runtime_${randomUUID().replaceAll("-", "")}`);
  const client = postgres(disposable.url, { max: 1, prepare: false });
  const runtime = drizzle(client, { schema });
  await db.execute(sql`create role ${role}`);
  try {
    await db.execute(sql`grant usage on schema public to ${role}`);
    await db.execute(sql`grant select on users, founder_mfa_factors, sessions, stores to ${role}`);
    await db.execute(sql`grant update (id) on users, sessions to ${role}`);
    await db.execute(sql`grant update (user_id) on founder_mfa_factors to ${role}`);
    await db.execute(sql`grant select, insert on discovery_profiles, operation_keys, administrative_audit_events to ${role}`);
    await db.execute(sql`grant insert on discovery_notes to ${role}`);
    await db.execute(sql`grant update (
      store_id, display_name, business_name, market, country, category, segment, primary_channel, other_channels,
      weekly_orders_min, weekly_orders_max, catalog_size_min, catalog_size_max, variant_complexity,
      tools, team_size, device_context, payment_workflow, shipping_workflow, recruitment_source,
      primary_problem, reason_for_interest, evidence_context, research_state, interview_date, pilot_state,
      pilot_type, pilot_start_date, pilot_end_date, pilot_review_date, follow_up_date, next_action, archived_at,
      archived_by, updated_by, updated_at, revision
    ) on discovery_profiles to ${role}`);
    await runtime.execute(sql`set role ${role}`);

    const { profileId } = await createDiscoveryProfile(runtime, founder.principal, {
      operationKey: randomUUID(), fields: { displayName: "Restricted fixture", pilotState: "proposed" },
    });
    const change = (command: string, expectedRevision: number, extra: object = {}) =>
      changeDiscoveryProfile(runtime, founder.principal, profileId, { command, operationKey: randomUUID(), expectedRevision, ...extra });
    await expect(change("link", 0, { storeId: store.id })).resolves.toMatchObject({ revision: 1 });
    await expect(change("edit", 1, { fields: { displayName: "Renamed fixture", businessName: "Synthetic studio", pilotState: "participating" } }))
      .resolves.toMatchObject({ revision: 2 });
    await expect(change("archive", 2)).resolves.toMatchObject({ revision: 3 });
    await expect(getDiscoveryProfile(runtime, founder.sessionToken, profileId))
      .resolves.toMatchObject({ archived: true, displayName: "Renamed fixture", businessName: "Synthetic studio" });
    await expect(runtime.delete(discoveryProfiles).where(eq(discoveryProfiles.id, profileId)))
      .rejects.toMatchObject({ cause: { code: "42501" } });
    await expect(runtime.execute(sql`truncate discovery_profiles`)).rejects.toMatchObject({ cause: { code: "42501" } });
    for (const column of ["id", "created_by", "created_at"]) {
      const field = sql.identifier(column);
      await expect(runtime.execute(sql`update discovery_profiles set ${field} = ${field} where id = ${profileId}`))
        .rejects.toMatchObject({ cause: { code: "42501" } });
    }
    for (const name of ["discovery_notes", "value_observations", "commercial_evidence", "administrative_audit_events"]) {
      const table = sql.identifier(name);
      await expect(runtime.execute(sql`update ${table} set id = ${randomUUID()}`))
        .rejects.toMatchObject({ cause: { code: "42501" } });
      await expect(runtime.execute(sql`delete from ${table}`)).rejects.toMatchObject({ cause: { code: "42501" } });
      await expect(runtime.execute(sql`truncate ${table}`)).rejects.toMatchObject({ cause: { code: "42501" } });
    }
    expect(await db.select({ pilotState: discoveryNotes.pilotState }).from(discoveryNotes)).toEqual([{ pilotState: "proposed" }]);
  } finally {
    await client.end({ timeout: 5 });
    await db.execute(sql`drop owned by ${role}`);
    await db.execute(sql`drop role ${role}`);
  }
});
