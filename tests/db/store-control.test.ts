import { randomBytes, randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { NextRequest } from "next/server";
import postgres from "postgres";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { GET, POST } from "../../src/app/api/admin/stores/[storeId]/control/route";
import { closeDatabase } from "../../src/db/client";
import * as schema from "../../src/db/schema";
import {
  administrativeAuditEvents, categories, channelConnections, channelLinkAttempts, checkoutCartItems, checkoutCarts, checkoutQuotes,
  inventory, inventoryReservations, managedBotAttempts, managedBotEnrollments, memberships, notificationEvents, notificationIntents, operationKeys, orders,
  products, productSkus, sessions, stores, storeShippingZones, users,
} from "../../src/db/schema";
import type { Transaction } from "../../src/db/types";
import {
  confirmCheckout, confirmCheckoutTx, getBuyerCart, getBuyerOrder, prepareCheckoutQuote, prepareCheckoutQuoteTx,
  setCartItemQuantity,
} from "../../src/modules/checkout";
import { getSupportLite, listAdministrativeAudit } from "../../src/modules/founder-read-projections";
import { confirmTelegramBotLink } from "../../src/modules/channels";
import { changeStoreControl, getStoreControl } from "../../src/modules/founder-store-control";
import { authenticateSession, issueSession } from "../../src/modules/identity";
import { CSRF_COOKIE, CSRF_HEADER, SESSION_COOKIE } from "../../src/shared/cookies";
import { seedVerifiedFounder } from "../fixtures/founder-mfa";
import { createDisposableDatabase, openDatabase, truncateIdentityTables } from "./support";

let disposable: Awaited<ReturnType<typeof createDisposableDatabase>>;
let connection: ReturnType<typeof openDatabase>;
let fixture: Awaited<ReturnType<typeof seed>>;
const origin = "https://nokmel.test";

beforeAll(async () => {
  disposable = await createDisposableDatabase("store_control");
  connection = openDatabase(disposable.url);
});
afterAll(async () => {
  await connection?.close();
  await disposable?.drop();
});
beforeEach(async () => {
  await truncateIdentityTables(connection.db);
  await connection.db.delete(administrativeAuditEvents);
  fixture = await seed();
});
afterEach(async () => {
  await closeDatabase();
  vi.unstubAllEnvs();
});

async function seed() {
  const { db } = connection;
  const [admin, owner] = await db.insert(users).values([
    { email: "founder@example.test", passwordHash: "fixture", isPlatformAdmin: true },
    { email: "owner@example.test", passwordHash: "fixture" },
  ]).returning({ id: users.id });
  const founder = await seedVerifiedFounder(db, admin);
  const merchant = await issueSession(db, owner.id);
  const [store, draft, suspended] = await db.insert(stores).values([
    { name: "Active", status: "active", createdBy: admin.id },
    { name: "Draft", status: "draft", createdBy: admin.id },
    { name: "Suspended", status: "suspended", createdBy: admin.id },
  ]).returning({ id: stores.id });
  const storeId = store.id;
  await db.insert(memberships).values({ storeId, userId: owner.id, role: "owner" });
  const [category] = await db.insert(categories).values({ storeId, slug: "tea", nameAr: "شاي", nameEn: "Tea" }).returning();
  const [product] = await db.insert(products).values({
    storeId, categoryId: category.id, slug: "tea", nameAr: "شاي", nameEn: "Tea", status: "published", createdBy: owner.id,
  }).returning();
  const [sku] = await db.insert(productSkus).values({ storeId, productId: product.id, code: "tea", priceMinor: 1000 }).returning();
  await db.insert(inventory).values({ storeId, skuId: sku.id, onHand: 10 });
  const [zone] = await db.insert(storeShippingZones).values({ storeId, nameAr: "القاهرة", nameEn: "Cairo", feeMinor: 200 }).returning();
  const actor = { storeId, buyerId: randomUUID() };
  const [cart] = await db.insert(checkoutCarts).values({
    ...actor, customerName: "Fixture", customerPhone: "+201000000001", addressText: "Fixture address", zoneId: zone.id,
  }).returning();
  await db.insert(checkoutCartItems).values({ cartId: cart.id, skuId: sku.id, storeId, quantity: 1 });
  return { admin, founder, merchant, storeId, draftId: draft.id, suspendedId: suspended.id, actor, skuId: sku.id };
}

function change(command: "activate" | "pause" | "resume", expectedRevision = 0, storeId = fixture.storeId, operationKey = randomUUID()) {
  return changeStoreControl(connection.db, fixture.founder.principal, { storeId, command, expectedRevision, operationKey });
}

function view(storeId = fixture.storeId) {
  return getStoreControl(connection.db, fixture.founder.sessionToken, storeId);
}

test("a Founder can activate only a ready draft; suspended lifecycle is separate from intake", async () => {
  const { db } = connection;
  const { draftId, suspendedId, admin } = fixture;
  expect(await view(draftId)).toMatchObject({ lifecycleStatus: "draft", acceptingNewOrders: false });
  expect(await view(suspendedId)).toMatchObject({ lifecycleStatus: "suspended", acceptingNewOrders: false });
  for (const storeId of [draftId, suspendedId]) {
    const actor = { storeId, buyerId: randomUUID() };
    await expect(prepareCheckoutQuote(db, actor)).rejects.toMatchObject({ code: "store_inactive" });
    await expect(confirmCheckout(db, actor, { checkoutKey: randomBytes(18).toString("base64url"), expectedVersion: 1 }))
      .rejects.toMatchObject({ code: "store_inactive" });
  }
  await expect(change("resume", 0, suspendedId)).rejects.toMatchObject({ code: "store_suspended" });
  await expect(change("activate", 0, suspendedId)).rejects.toMatchObject({ code: "store_suspended" });
  await expect(change("pause", 0, draftId)).rejects.toMatchObject({ code: "store_inactive" });
  await expect(change("activate", 0, draftId)).rejects.toMatchObject({ code: "store_not_ready" });
  await db.update(stores).set({
    nameAr: "متجر", nameEn: "Store", greetingAr: "مرحبًا", greetingEn: "Welcome", supportPhone: "+201000000001",
  }).where(eq(stores.id, draftId));
  const [bot] = await db.insert(channelConnections).values({
    storeId: draftId, linkedByUserId: admin.id, providerBotId: "900001", botUsername: "fixture_store_bot",
    status: "active", botTokenCiphertext: "fixture", webhookSecretHash: "fixture",
    webhookSecretCiphertext: "fixture", webhookUrl: `${origin}/fixture`, activatedAt: new Date(),
  }).returning();
  const [category] = await db.insert(categories).values({ storeId: draftId, slug: "tea", nameAr: "شاي", nameEn: "Tea" }).returning();
  const [product] = await db.insert(products).values({
    storeId: draftId, categoryId: category.id, slug: "tea", nameAr: "شاي", nameEn: "Tea",
    status: "published", createdBy: admin.id,
  }).returning();
  const [sku] = await db.insert(productSkus).values({ storeId: draftId, productId: product.id, code: "tea", priceMinor: 100 }).returning();
  await db.insert(inventory).values({ storeId: draftId, skuId: sku.id, onHand: 0 });
  await expect(change("activate", 0, draftId)).rejects.toMatchObject({ code: "store_not_ready" });
  await db.update(channelConnections).set({ providerVerifiedAt: new Date() }).where(eq(channelConnections.id, bot.id));
  await db.update(categories).set({ enabled: false }).where(eq(categories.id, category.id));
  await expect(change("activate", 0, draftId)).rejects.toMatchObject({ code: "store_not_ready" });
  await db.update(categories).set({ enabled: true }).where(eq(categories.id, category.id));
  await expect(change("activate", 0, draftId)).resolves.toMatchObject({
    changed: true, store: { lifecycleStatus: "active", acceptingNewOrders: true, orderIntakeRevision: 1 },
  });
  expect(await db.select().from(administrativeAuditEvents)).toMatchObject([{ action: "store.activate", storeId: draftId }]);
  expect(await view(suspendedId)).toMatchObject({ lifecycleStatus: "suspended", acceptingNewOrders: false });
});

test("HTTP authorization, input validation, CSRF, origin and database session rechecks", async () => {
  vi.stubEnv("DATABASE_URL", disposable.url);
  vi.stubEnv("APP_ORIGIN", origin);
  const { founder, merchant, storeId } = fixture;
  const route = (id = storeId) => ({ params: Promise.resolve({ storeId: id }) });
  const payload = { command: "pause", expectedRevision: 0, operationKey: randomUUID() };
  function request(
    session?: { sessionToken: string; csrfToken: string },
    options: { method?: "GET" | "POST"; origin?: string; csrf?: string; body?: object } = {},
  ) {
    const method = options.method ?? "POST";
    return new NextRequest(`${origin}/api/admin/stores/${storeId}/control`, {
      method,
      headers: {
        "content-type": "application/json",
        origin: options.origin ?? origin,
        [CSRF_HEADER]: options.csrf ?? session?.csrfToken ?? "",
        cookie: session ? `${SESSION_COOKIE}=${session.sessionToken}; ${CSRF_COOKIE}=${session.csrfToken}` : "",
      },
      body: method === "POST" ? JSON.stringify(options.body ?? payload) : undefined,
    });
  }
  for (const session of [undefined, merchant]) {
    expect((await GET(request(session, { method: "GET" }), route())).status).toBe(403);
    expect((await POST(request(session), route())).status).toBe(403);
  }
  const status = await GET(request(founder, { method: "GET" }), route());
  expect(status.headers.get("Cache-Control")).toBe("no-store");
  expect(await status.json()).toEqual({ store: await view() });
  for (const [options, code] of [
    [{ origin: "https://other.example.test" }, "origin_rejected"],
    [{ csrf: "wrong" }, "csrf_rejected"],
  ] as const) {
    expect(await (await POST(request(founder, options), route())).json()).toEqual({ error: { code } });
  }
  for (const body of [
    { ...payload, command: "toggle" }, { ...payload, expectedRevision: null },
    { ...payload, expectedRevision: -1 }, { ...payload, operationKey: "invalid" }, { ...payload, storeId },
  ]) expect((await POST(request(founder, { body }), route())).status).toBe(400);
  expect((await POST(request(founder), route("invalid"))).status).toBe(400);
  expect((await POST(request(founder), route(randomUUID()))).status).toBe(404);
  const paused = await POST(request(founder), route());
  expect(paused.status).toBe(200);
  expect(await paused.json()).toMatchObject({ changed: true, replayed: false, store: { acceptingNewOrders: false } });

  const { db } = connection;
  const staleProof = sql`clock_timestamp() - interval '5 minutes'`;
  const session = eq(sessions.id, founder.principal.sessionId);
  await db.update(sessions).set({ mfaVerifiedAt: staleProof }).where(session);
  expect(await (await POST(request(founder), route())).json()).toEqual({ error: { code: "mfa_step_up_required" } });
  await expect(change("pause")).rejects.toMatchObject({ code: "mfa_step_up_required" });
  await db.update(sessions).set({ mfaVerifiedAt: new Date(), revokedAt: new Date() }).where(session);
  expect((await POST(request(founder), route())).status).toBe(403);
  await expect(change("pause")).rejects.toMatchObject({ code: "forbidden" });
  const principal = await authenticateSession(db, merchant.sessionToken);
  await expect(changeStoreControl(db, principal, { storeId, ...payload })).rejects.toMatchObject({ code: "forbidden" });
  expect(await db.select().from(administrativeAuditEvents)).toHaveLength(1);
});

test("desired-state replay is bound to command, revision and store; no-op does not emit audit or change revision", async () => {
  const { db } = connection;
  const { storeId, draftId, founder } = fixture;
  const key = randomUUID();
  const first = await change("pause", 0, storeId, key);
  expect(first).toMatchObject({
    changed: true, replayed: false,
    store: { lifecycleStatus: "active", orderIntakeEnabled: false, acceptingNewOrders: false, orderIntakeRevision: 1 },
  });
  expect(await getSupportLite(db, founder.sessionToken, storeId)).toMatchObject({
    lifecycleStatus: "active", orderIntakeEnabled: false, acceptingNewOrders: false,
  });
  expect(await change("pause", 1)).toMatchObject({ changed: false, store: first.store });
  await expect(change("resume", 0, storeId, key)).rejects.toMatchObject({ code: "conflict" });
  await expect(change("pause", 0, draftId, key)).rejects.toMatchObject({ code: "conflict" });
  await expect(change("pause", 1, storeId, key)).rejects.toMatchObject({ code: "conflict" });
  await expect(change("resume", 0)).rejects.toMatchObject({ code: "stale_revision" });
  expect(await change("resume", 1)).toMatchObject({ changed: true, store: { acceptingNewOrders: true, orderIntakeRevision: 2 } });
  expect(await change("pause", 0, storeId, key)).toEqual({ ...first, replayed: true });
  expect(await view()).toMatchObject({ acceptingNewOrders: true, orderIntakeRevision: 2 });
  const action = "store.orders.pause";
  expect((await listAdministrativeAudit(db, founder.sessionToken, { storeId, action })).items)
    .toMatchObject([{ storeId, action, operationId: key }]);
  expect((await listAdministrativeAudit(db, founder.sessionToken, { storeId: draftId, action })).items).toEqual([]);
  expect((await listAdministrativeAudit(db, founder.sessionToken, { storeId: null, action })).items).toEqual([]);
  expect(await db.select().from(administrativeAuditEvents)).toHaveLength(2);
});

test("different Founders cannot both mutate the same revision", async () => {
  const { db } = connection;
  const [other] = await db.insert(users).values({
    email: "other-founder@example.test", passwordHash: "fixture", isPlatformAdmin: true,
  }).returning();
  const { principal } = await seedVerifiedFounder(db, other);
  const result = await Promise.allSettled([
    change("pause"),
    changeStoreControl(db, principal, {
      storeId: fixture.storeId, command: "pause", expectedRevision: 0, operationKey: randomUUID(),
    }),
  ]);
  expect(result.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
  expect(result.find(({ status }) => status === "rejected")).toMatchObject({ reason: { code: "stale_revision" } });
  expect(await db.select().from(administrativeAuditEvents)).toHaveLength(1);
});

test("failure to append the mandatory audit rolls back the policy and leaves the operation key retryable", async () => {
  const { db } = connection;
  const operationKey = randomUUID();
  // A real audit constraint failure, injected without changing application code.
  await db.execute(sql`alter table administrative_audit_events add constraint test_no_pause check (action <> 'store.orders.pause')`);
  try {
    await expect(change("pause", 0, fixture.storeId, operationKey)).rejects.toMatchObject({ cause: { code: "23514" } });
    expect(await view()).toMatchObject({ acceptingNewOrders: true, orderIntakeRevision: 0 });
    expect(await db.select().from(operationKeys)).toEqual([]);
    expect(await db.select().from(administrativeAuditEvents)).toEqual([]);
  } finally {
    await db.execute(sql`alter table administrative_audit_events drop constraint test_no_pause`);
  }
  expect(await change("pause", 0, fixture.storeId, operationKey)).toMatchObject({ changed: true, replayed: false });
});

test("a restricted runtime can write store control with existing table access and append-only audit privileges", async () => {
  const { db } = connection;
  const { storeId, founder } = fixture;
  const role = sql.identifier(`control_runtime_${randomUUID().replaceAll("-", "")}`);
  const client = postgres(disposable.url, { max: 1, prepare: false });
  const runtime = drizzle(client, { schema });
  await db.execute(sql`create role ${role}`);
  try {
    await db.execute(sql`grant usage on schema public to ${role}`);
    await db.execute(sql`grant select on users, sessions, founder_mfa_factors, stores, operation_keys to ${role}`);
    await db.execute(sql`grant update (status) on users to ${role}`);
    await db.execute(sql`grant update (revoked_at) on sessions to ${role}`);
    await db.execute(sql`grant update (last_accepted_step) on founder_mfa_factors to ${role}`);
    await db.execute(sql`grant update (status, order_intake_enabled, order_intake_revision, updated_at) on stores to ${role}`);
    await db.execute(sql`grant insert on operation_keys to ${role}`);
    await db.execute(sql`grant select, insert on administrative_audit_events to ${role}`);
    await runtime.execute(sql`set role ${role}`);
    const run = (command: "pause" | "resume", expectedRevision: number) => changeStoreControl(runtime, founder.principal, {
      storeId, command, expectedRevision, operationKey: randomUUID(),
    });
    await expect(run("pause", 0)).resolves.toMatchObject({ store: { acceptingNewOrders: false } });
    await expect(run("resume", 1)).resolves.toMatchObject({ store: { acceptingNewOrders: true } });
    await expect(getStoreControl(runtime, founder.sessionToken, storeId)).resolves.toMatchObject({
      orderIntakeRevision: 2,
    });
    await expect(runtime.delete(administrativeAuditEvents)).rejects.toMatchObject({ cause: { code: "42501" } });
  } finally {
    await client.end({ timeout: 5 });
    await db.execute(sql`drop owned by ${role}`);
    await db.execute(sql`drop role ${role}`);
  }
});

async function backendPid(tx: Transaction) {
  const [{ pid }] = await tx.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`);
  return pid;
}

async function waitForBlocker(pid: number) {
  for (let attempt = 0; attempt < 250; attempt += 1) {
    const [blocked] = await connection.db.execute<{ pid: number }>(sql`
      select pid from pg_stat_activity where datname = current_database() and ${pid}::int = any(pg_blocking_pids(pid))
    `);
    if (blocked) return blocked.pid;
    await delay(10);
  }
  throw new Error(`No concurrent PostgreSQL transaction was blocked by ${pid}`);
}


test("managed bot confirmation waits for the store before locking the activation readiness witness", async () => {
  const { db } = connection;
  const { storeId, merchant } = fixture;
  const principal = await authenticateSession(db, merchant.sessionToken);
  if (!principal) throw new Error("Missing merchant fixture");
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 60_000);
  await db.insert(managedBotEnrollments).values({
    storeId, ownerId: principal.userId, telegramUserId: "12345",
    status: "active", approvedBy: fixture.founder.principal.userId,
    approvedAt: now, reviewedAt: now,
  });
  const [binding] = await db.insert(managedBotAttempts).values({
    storeId, ownerId: principal.userId, purpose: "storefront", managerBotId: "900000",
    suggestedUsername: "fixture_lock_order_bot", challengeHash: "fixture-lock-order",
    telegramUserId: "12345", childBotId: "900002", createdAt: now, expiresAt,
  }).returning();
  const [bot] = await db.insert(channelConnections).values({
    storeId, linkedByUserId: principal.userId, providerBotId: "900002",
    botUsername: "fixture_lock_order_bot", status: "active",
    botTokenCiphertext: "fixture", webhookSecretHash: "fixture",
    webhookSecretCiphertext: "fixture", webhookUrl: `${origin}/fixture`,
    providerVerifiedAt: now, activatedAt: now,
  }).returning();
  const [attempt] = await db.insert(channelLinkAttempts).values({
    storeId, connectionId: bot.id, managedProvisioningId: binding.id,
    secretHash: "fixture", state: "confirmed", expiresAt,
  }).returning();
  const gate = openDatabase(disposable.url);
  let confirm: ReturnType<typeof confirmTelegramBotLink> | undefined;
  try {
    await gate.db.transaction(async (tx) => {
      // Same lock mode used by Founder activation, before readiness reads.
      await tx.select({ id: stores.id }).from(stores)
        .where(eq(stores.id, storeId)).for("no key update");
      confirm = confirmTelegramBotLink(db, principal, {
        storeId, connectionId: bot.id, attemptId: attempt.id, operationKey: randomUUID(), now,
      });
      // Attach a rejection handler while the transaction is held.
      void confirm.catch(() => {});
      await waitForBlocker(await backendPid(tx));
      // The Founder must still be able to acquire the connection witness.
      // Without store-first locking the managed confirmation holds UPDATE here.
      const [witness] = await tx.select({ id: channelConnections.id }).from(channelConnections)
        .where(eq(channelConnections.id, bot.id)).for("share", { noWait: true });
      expect(witness.id).toBe(bot.id);
    });
    await expect(confirm).resolves.toMatchObject({ replayed: true });
  } finally {
    await confirm?.catch(() => {});
    await gate.close();
  }
});

async function assertCommerceWrites(expected: number) {
  const { db } = connection;
  for (const table of [orders, inventoryReservations, notificationIntents]) {
    expect(await db.select().from(table)).toHaveLength(expected);
  }
}

test("pause holds confirmation until commit and prevents all order effects; resume requires a fresh review", async () => {
  const { db } = connection;
  const { actor } = fixture;
  const quote = await prepareCheckoutQuote(db, actor);
  const input = { checkoutKey: quote.checkoutKey, expectedVersion: quote.version };
  const before = await getBuyerCart(db, actor);
  const auditLock = 323030;
  await db.execute(sql.raw(`
    create function test_hold_pause() returns trigger language plpgsql as $$
    begin perform pg_advisory_xact_lock(${auditLock}); return new; end $$;
    create trigger test_hold_pause before insert on administrative_audit_events
    for each row when (new.action = 'store.orders.pause') execute function test_hold_pause();
  `));
  // A fourth connection is needed to observe PostgreSQL while three transactions wait.
  const gate = openDatabase(disposable.url);
  let pause: ReturnType<typeof change> | undefined;
  let confirm: Promise<unknown> | undefined;
  try {
    await gate.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(${auditLock})`);
      pause = change("pause");
      // The mutation has already acquired the store row before entering the audit trigger.
      const pausePid = await waitForBlocker(await backendPid(tx));
      confirm = confirmCheckout(db, actor, input).catch((error: unknown) => error);
      await waitForBlocker(pausePid);
    });
    expect(await pause).toMatchObject({ changed: true });
    expect(await confirm).toMatchObject({ code: "store_orders_paused" });
  } finally {
    await gate.close();
    await Promise.allSettled([pause, confirm]);
    await db.execute(sql`drop trigger test_hold_pause on administrative_audit_events`);
    await db.execute(sql`drop function test_hold_pause()`);
  }
  expect(await getBuyerCart(db, actor)).toEqual(before);
  await expect(prepareCheckoutQuote(db, actor)).rejects.toMatchObject({ code: "store_orders_paused" });
  const editingBuyer = { ...actor, buyerId: randomUUID() };
  await setCartItemQuantity(db, editingBuyer, { skuId: fixture.skuId, quantity: 2 });
  expect(await getBuyerCart(db, editingBuyer)).toMatchObject({ items: [{ quantity: 2 }] });
  await assertCommerceWrites(0);
  expect(await db.select().from(notificationEvents)).toEqual([]);
  await change("resume", 1);
  await expect(confirmCheckout(db, actor, input)).rejects.toMatchObject({ code: "checkout_stale" });
  expect(await getBuyerCart(db, actor)).toEqual(before);
  await assertCommerceWrites(0);
  await setCartItemQuantity(db, actor, { skuId: fixture.skuId, quantity: 2 });
  const fresh = await prepareCheckoutQuote(db, actor);
  expect(fresh).toMatchObject({ orderIntakeRevision: 2, totalMinor: 2200 });
  await confirmCheckout(db, actor, { checkoutKey: fresh.checkoutKey, expectedVersion: fresh.version });
  await assertCommerceWrites(1);
});

test.each(["confirm", "quote"] as const)("%s holds the store lock through commit before a waiting pause", async (kind) => {
  const { db } = connection;
  const { actor } = fixture;
  const original = kind === "confirm" ? await prepareCheckoutQuote(db, actor) : undefined;
  let pause: ReturnType<typeof change> | undefined;
  const committed = await db.transaction(async (tx) => {
    const result = original
      ? (await confirmCheckoutTx(tx, actor, { checkoutKey: original.checkoutKey, expectedVersion: original.version })).order
      : await prepareCheckoutQuoteTx(tx, actor);
    pause = change("pause");
    await waitForBlocker(await backendPid(tx));
    return result;
  });
  expect(await pause).toMatchObject({ changed: true });
  if (original) {
    await assertCommerceWrites(1);
    const input = { checkoutKey: original.checkoutKey, expectedVersion: original.version };
    const [first, second] = await Promise.all([confirmCheckout(db, actor, input), confirmCheckout(db, actor, input)]);
    expect(first).toMatchObject({ replayed: true, order: { id: committed.id } });
    expect(second).toEqual(first);
    await expect(confirmCheckout(db, { ...actor, buyerId: randomUUID() }, input))
      .rejects.toMatchObject({ code: "store_orders_paused" });
    expect(await getBuyerOrder(db, actor, committed.id)).toMatchObject({ id: committed.id });
    await assertCommerceWrites(1);
  } else {
    const [quote] = await db.select().from(checkoutQuotes);
    expect(quote).toMatchObject({ id: committed.id, orderIntakeRevision: 0 });
    await change("resume", 1);
    await expect(confirmCheckout(db, actor, { checkoutKey: quote.checkoutKey, expectedVersion: quote.version }))
      .rejects.toMatchObject({ code: "checkout_stale" });
    await assertCommerceWrites(0);
  }
});
