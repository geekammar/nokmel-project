import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { NextRequest } from "next/server";
import {
  administrativeAuditEvents, managedBotEnrollments, memberships, sessions, stores, users,
} from "../../src/db/schema";
import { bootstrapFirstAdmin, issueSession } from "../../src/modules/identity";
import { seedVerifiedFounder } from "../fixtures/founder-mfa";
import {
  CSRF_COOKIE,
  CSRF_HEADER,
  SESSION_COOKIE,
} from "../../src/shared/cookies";
import { POST as enrollmentPostRoute } from "../../src/app/api/admin/stores/[storeId]/managed-bots/route";
import type { Database } from "../../src/db/types";
import {
  createDisposableDatabase,
  openDatabase,
  truncateIdentityTables,
  type DisposableDatabase,
} from "./support";

const state = vi.hoisted(() => ({ db: undefined as unknown as Database }));
vi.mock("@/db/client", () => ({ database: () => state.db }));

const PASSWORD = "correct horse battery staple";
const ORIGIN = "http://localhost";

let disposable: DisposableDatabase;
let close: () => Promise<void>;
type SessionCookies = { session: string; csrf: string };
type AuthCookies = SessionCookies & {
  principal: Awaited<ReturnType<typeof seedVerifiedFounder>>["principal"];
};

beforeAll(async () => {
  disposable = await createDisposableDatabase("managed_bot_enrollment_routes");
  const connection = openDatabase(disposable.url);
  state.db = connection.db;
  close = connection.close;
  delete process.env.APP_ORIGIN;
});

afterAll(async () => {
  await close();
  await disposable.drop();
});

beforeEach(async () => {
  await truncateIdentityTables(state.db);
});

function request(
  path: string,
  body: unknown,
  options: { csrf?: string; auth?: SessionCookies; origin?: string } = {},
): NextRequest {
  const headers = new Headers({
    origin: options.origin ?? ORIGIN,
    "content-type": "application/json",
    "x-forwarded-for": "127.0.0.1",
  });
  if (options.csrf) headers.set(CSRF_HEADER, options.csrf);
  const req = new NextRequest(`${ORIGIN}${path}`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
  if (options.auth) {
    req.cookies.set(SESSION_COOKIE, options.auth.session);
    req.cookies.set(CSRF_COOKIE, options.auth.csrf);
  }
  return req;
}

async function createAdmin(): Promise<AuthCookies> {
  const user = await bootstrapFirstAdmin(state.db, { email: "admin@example.com", password: PASSWORD });
  const founder = await seedVerifiedFounder(state.db, user);
  return { session: founder.sessionToken, csrf: founder.csrfToken, principal: founder.principal };
}

async function createOwnedStore(admin: AuthCookies) {
  const [owner] = await state.db.insert(users)
    .values({ email: `${randomUUID()}@enrollment-routes.test`, passwordHash: "fixture" })
    .returning({ id: users.id });
  const [store] = await state.db.insert(stores)
    .values({ name: "Enrollment routes QA", status: "active", createdBy: admin.principal.userId })
    .returning({ id: stores.id });
  await state.db.insert(memberships).values({ storeId: store.id, userId: owner.id, role: "owner" });
  return { storeId: store.id, ownerId: owner.id };
}

function post(auth: SessionCookies | null, storeId: string, body: unknown, options: { csrf?: string; origin?: string } = {}) {
  return enrollmentPostRoute(
    request(`/api/admin/stores/${storeId}/managed-bots`, body, {
      csrf: options.csrf ?? auth?.csrf,
      auth: auth ?? undefined,
      origin: options.origin,
    }),
    { params: Promise.resolve({ storeId }) },
  );
}

test("enrollment API approves, revokes and restores with a fresh Founder MFA session", async () => {
  const admin = await createAdmin();
  const { storeId, ownerId } = await createOwnedStore(admin);
  const approve = await post(admin, storeId, { command: "approve", operationKey: randomUUID() });
  expect(approve.status).toBe(200);
  expect(await approve.json()).toEqual({
    enrollment: expect.objectContaining({ storeId, ownerId, status: "active", telegramUserId: null }),
  });
  const revoke = await post(admin, storeId, { command: "revoke", operationKey: randomUUID() });
  expect(revoke.status).toBe(200);
  expect(await revoke.json()).toEqual({
    enrollment: expect.objectContaining({ storeId, ownerId, status: "revoked" }),
  });
  const restore = await post(admin, storeId, { command: "restore", operationKey: randomUUID() });
  expect(restore.status).toBe(200);
  expect(await restore.json()).toEqual({
    enrollment: expect.objectContaining({ storeId, ownerId, status: "active" }),
  });
});

test("replayed enrollment commands return a clean conflict and never double-apply", async () => {
  const admin = await createAdmin();
  const { storeId } = await createOwnedStore(admin);
  const approveBody = { command: "approve", operationKey: randomUUID() };
  expect((await post(admin, storeId, approveBody)).status).toBe(200);
  const approveReplay = await post(admin, storeId, approveBody);
  expect(approveReplay.status).toBe(409);
  expect(await approveReplay.json()).toEqual({ error: { code: "conflict" } });

  const revokeBody = { command: "revoke", operationKey: randomUUID() };
  expect((await post(admin, storeId, revokeBody)).status).toBe(200);
  expect((await post(admin, storeId, revokeBody)).status).toBe(409);

  const restoreBody = { command: "restore", operationKey: randomUUID() };
  expect((await post(admin, storeId, restoreBody)).status).toBe(200);
  expect((await post(admin, storeId, restoreBody)).status).toBe(409);

  const events = await state.db.select({ action: administrativeAuditEvents.action })
    .from(administrativeAuditEvents).where(eq(administrativeAuditEvents.targetId, storeId));
  expect(events).toHaveLength(3);
  expect(events.map((event) => event.action).sort()).toEqual([
    "store.managed_bots.approve", "store.managed_bots.restore", "store.managed_bots.revoke",
  ].sort());
});

test("enrollment API rejects missing or wrong CSRF, foreign origins and non-admin sessions", async () => {
  const admin = await createAdmin();
  const { storeId, ownerId } = await createOwnedStore(admin);
  const body = { command: "approve", operationKey: randomUUID() };

  const noCsrf = await post(admin, storeId, body, { csrf: "" });
  expect(noCsrf.status).toBe(403);
  expect(await noCsrf.json()).toEqual({ error: { code: "csrf_rejected" } });

  const wrongCsrf = await post(admin, storeId, body, { csrf: "x".repeat(43) });
  expect(wrongCsrf.status).toBe(403);
  expect(await wrongCsrf.json()).toEqual({ error: { code: "csrf_rejected" } });

  const foreignOrigin = await post(admin, storeId, body, { origin: "https://evil.example" });
  expect(foreignOrigin.status).toBe(403);
  expect(await foreignOrigin.json()).toEqual({ error: { code: "origin_rejected" } });

  const merchant = await issueSession(state.db, ownerId);
  const notAdmin = await post({ session: merchant.sessionToken, csrf: merchant.csrfToken }, storeId, body);
  expect(notAdmin.status).toBe(403);
  expect(await notAdmin.json()).toEqual({ error: { code: "forbidden" } });

  const anonymous = await post(null, storeId, body);
  expect(anonymous.status).toBe(403);
  expect(await anonymous.json()).toEqual({ error: { code: "forbidden" } });

  // Every denied request left the store unenrolled.
  expect(await state.db.select().from(managedBotEnrollments).where(eq(managedBotEnrollments.storeId, storeId)))
    .toHaveLength(0);
});

test("enrollment API rejects a stale Founder MFA session before any mutation", async () => {
  const admin = await createAdmin();
  const { storeId } = await createOwnedStore(admin);
  await state.db.update(sessions).set({ mfaVerifiedAt: new Date(0) })
    .where(eq(sessions.id, admin.principal.sessionId));
  const stale = await post(admin, storeId, { command: "approve", operationKey: randomUUID() });
  expect(stale.status).toBe(403);
  expect(await stale.json()).toEqual({ error: { code: "mfa_step_up_required" } });
  expect(await state.db.select().from(managedBotEnrollments).where(eq(managedBotEnrollments.storeId, storeId)))
    .toHaveLength(0);
});
