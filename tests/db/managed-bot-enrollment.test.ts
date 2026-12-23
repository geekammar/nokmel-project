import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import { administrativeAuditEvents, managedBotEnrollments, memberships, sessions, stores, users } from "../../src/db/schema";
import { activeEnrolledManagedOwner } from "../../src/modules/channels/managed-bot-binding";
import { changeManagedBotEnrollment, getManagedBotEnrollment } from "../../src/modules/managed-bot-enrollment";
import { closeDatabase } from "../../src/db/client";
import type { Database } from "../../src/db/types";
import { seedVerifiedFounder } from "../fixtures/founder-mfa";
import { createDisposableDatabase, openDatabase, truncateIdentityTables } from "./support";

let disposable: Awaited<ReturnType<typeof createDisposableDatabase>>;
let connection: ReturnType<typeof openDatabase>;
let db: Database;
let founder: Awaited<ReturnType<typeof seedVerifiedFounder>>;
let ownerA: string;
let ownerB: string;
let storeA: string;
let storeB: string;

beforeAll(async () => {
  disposable = await createDisposableDatabase("managed_bot_enrollment");
  connection = openDatabase(disposable.url);
  db = connection.db;
});
afterAll(async () => { await connection?.close(); await disposable?.drop(); });
beforeEach(async () => {
  await truncateIdentityTables(db);
  const [admin, a, b] = await db.insert(users).values([
    { email: "founder@enrollment.test", passwordHash: "fixture", isPlatformAdmin: true },
    { email: "owner-a@enrollment.test", passwordHash: "fixture" },
    { email: "owner-b@enrollment.test", passwordHash: "fixture" },
  ]).returning({ id: users.id });
  ownerA = a.id; ownerB = b.id;
  founder = await seedVerifiedFounder(db, admin);
  const [one, two] = await db.insert(stores).values([
    { name: "One", status: "active", createdBy: admin.id },
    { name: "Two", status: "active", createdBy: admin.id },
  ]).returning({ id: stores.id });
  storeA = one.id; storeB = two.id;
  await db.insert(memberships).values([
    { storeId: storeA, userId: ownerA, role: "owner" },
    { storeId: storeB, userId: ownerB, role: "owner" },
  ]);
});
afterAll(async () => { await closeDatabase(); });

function authorize(storeId: string, command: "approve" | "revoke" | "restore") {
  return changeManagedBotEnrollment(db, founder.principal, { storeId, command, operationKey: randomUUID() });
}

test("Founder MFA enrollment independently authorizes two store-owner pairs", async () => {
  await authorize(storeA, "approve");
  await authorize(storeB, "approve");
  expect(await activeEnrolledManagedOwner(db, storeA, ownerA)).toBe(true);
  expect(await activeEnrolledManagedOwner(db, storeB, ownerB)).toBe(true);
  expect(await activeEnrolledManagedOwner(db, storeA, ownerB)).toBe(false);
  expect(await getManagedBotEnrollment(db, founder.sessionToken, storeA)).toMatchObject({ status: "active", ownerId: ownerA, telegramUserId: null });
  const events = await db.select({ action: administrativeAuditEvents.action, targetId: administrativeAuditEvents.targetId })
    .from(administrativeAuditEvents);
  expect(events).toEqual(expect.arrayContaining([
    { action: "store.managed_bots.approve", targetId: storeA },
    { action: "store.managed_bots.approve", targetId: storeB },
  ]));
});

test("unapproved, revoked, and changed-owner enrollment fails closed; explicit restore rebinds owner", async () => {
  expect(await activeEnrolledManagedOwner(db, storeA, ownerA)).toBe(false);
  await authorize(storeA, "approve");
  await authorize(storeA, "revoke");
  expect(await activeEnrolledManagedOwner(db, storeA, ownerA)).toBe(false);
  await db.update(memberships).set({ status: "revoked" }).where(eq(memberships.userId, ownerA));
  await db.insert(memberships).values({ storeId: storeA, userId: ownerB, role: "owner" });
  await authorize(storeA, "restore");
  expect(await activeEnrolledManagedOwner(db, storeA, ownerA)).toBe(false);
  expect(await activeEnrolledManagedOwner(db, storeA, ownerB)).toBe(true);
});

test("sensitive enrollment mutation rejects a stale Founder MFA session", async () => {
  // The locked database session is authoritative, even with a fresh principal.
  await db.update(sessions).set({ mfaVerifiedAt: new Date(0) })
    .where(eq(sessions.id, founder.principal.sessionId));
  await expect(changeManagedBotEnrollment(db, founder.principal, {
    storeId: storeA, command: "approve", operationKey: randomUUID(),
  })).rejects.toMatchObject({ code: "mfa_step_up_required" });
  expect(await activeEnrolledManagedOwner(db, storeA, ownerA)).toBe(false);
});

test("the verified Telegram actor is immutable for an active enrollment", async () => {
  await authorize(storeA, "approve");
  await db.update(managedBotEnrollments).set({ telegramUserId: "123456789" }).where(eq(managedBotEnrollments.storeId, storeA));
  expect(await activeEnrolledManagedOwner(db, storeA, ownerA)).toBe(true);
  expect(await db.select().from(managedBotEnrollments).where(eq(managedBotEnrollments.storeId, storeA))).toMatchObject([
    { telegramUserId: "123456789" },
  ]);
});
