import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, expect, test } from "vitest";
import { administrativeAuditEvents, invitations, stores, users } from "../../src/db/schema";
import { appendAdministrativeAudit, type AdministrativeAuditEvent } from "../../src/modules/administrative-audit";
import { findOperation, lockOperation, recordOperation } from "../../src/modules/operations";
import { createDisposableDatabase, openDatabase, type DisposableDatabase } from "./support";

let disposable: DisposableDatabase;
let connection: ReturnType<typeof openDatabase>;
let actorUserId: string;

beforeAll(async () => {
  disposable = await createDisposableDatabase("admin_audit");
  connection = openDatabase(disposable.url);
  const [actor] = await connection.db.insert(users).values({
    email: "audit-admin@example.test", passwordHash: "fixture", isPlatformAdmin: true,
  }).returning({ id: users.id });
  actorUserId = actor.id;
});

afterAll(async () => {
  await connection?.close();
  await disposable?.drop();
});

test("audit failure aborts the mutation and replay state; retry commits once", async () => {
  const { db } = connection;
  const action = "store.create";
  const operationId = randomUUID();
  const correlationId = randomUUID();
  const name = "Audited create";

  const run = () => db.transaction(async (tx) => {
    await lockOperation(tx, actorUserId, action, operationId);
    const existing = await findOperation(tx, actorUserId, action, operationId);
    if (existing) return { storeId: existing.storeId, replayed: true };

    const [store] = await tx.insert(stores).values({ name, createdBy: actorUserId }).returning({ id: stores.id });
    await recordOperation(tx, actorUserId, action, operationId, { storeId: store.id });
    await appendAdministrativeAudit(tx, {
      actorUserId, action, targetId: store.id, outcome: "succeeded", reason: "operator_request",
      operationId, correlationId,
    });
    return { storeId: store.id, replayed: false };
  });

  await db.execute(sql`alter table administrative_audit_events add constraint force_audit_failure check (false) not valid`);
  try {
    await expect(run()).rejects.toMatchObject({ cause: { constraint_name: "force_audit_failure" } });
    expect(await db.select().from(stores).where(eq(stores.name, name))).toHaveLength(0);
    expect(await findOperation(db, actorUserId, action, operationId)).toBeNull();
    expect(await db.select().from(administrativeAuditEvents).where(eq(administrativeAuditEvents.operationId, operationId)))
      .toHaveLength(0);
  } finally {
    await db.execute(sql`alter table administrative_audit_events drop constraint force_audit_failure`);
  }

  const concurrent = await Promise.all([run(), run()]);
  const committed = concurrent.find(({ replayed }) => !replayed);
  expect(committed).toBeDefined();
  expect(concurrent.filter(({ replayed }) => replayed)).toEqual([{ storeId: committed?.storeId, replayed: true }]);
  await expect(run()).resolves.toEqual({ storeId: committed?.storeId, replayed: true });
  expect(await db.select().from(stores).where(eq(stores.name, name))).toHaveLength(1);
  expect(await db.select().from(administrativeAuditEvents).where(eq(administrativeAuditEvents.operationId, operationId)))
    .toEqual([expect.objectContaining({
      actorUserId, action, storeId: committed?.storeId, targetId: committed?.storeId,
      outcome: "succeeded", reason: "operator_request", operationId, correlationId, occurredAt: expect.any(Date),
    })]);

  // If a caller misses the replay branch, the duplicate insert must fail closed.
  await expect(db.transaction(async (tx) => {
    const [store] = await tx.insert(stores).values({ name, createdBy: actorUserId }).returning({ id: stores.id });
    await appendAdministrativeAudit(tx, {
      actorUserId, action, targetId: store.id, outcome: "succeeded", reason: "routine", operationId,
    });
  })).rejects.toMatchObject({ cause: { constraint_name: "administrative_audit_operation_unique" } });
  expect(await db.select().from(stores).where(eq(stores.name, name))).toHaveLength(1);
});

test("invitation audit validates both new and replaced invitations against the supplied store", async () => {
  const { db } = connection;
  const [first, second] = await db.insert(stores).values([
    { name: "First store", createdBy: actorUserId },
    { name: "Second store", createdBy: actorUserId },
  ]).returning({ id: stores.id });
  const [old, replacement, other] = await db.insert(invitations).values(
    [first.id, first.id, second.id].map((storeId) => ({
      storeId, createdBy: actorUserId, role: "owner" as const, expiresAt: new Date(),
      email: "recipient@example.test", tokenHash: randomUUID(),
    })),
  ).returning({ id: invitations.id });
  const event = {
    actorUserId, action: "invitation.reissue", storeId: first.id, targetId: replacement.id,
    outcome: "succeeded", reason: "routine", operationId: randomUUID(),
    previousInvitationId: old.id,
  } satisfies AdministrativeAuditEvent;

  await expect(db.transaction((tx) => appendAdministrativeAudit(tx, { ...event, storeId: second.id })))
    .rejects.toThrow("outside its store scope");
  await expect(db.transaction((tx) => appendAdministrativeAudit(tx, { ...event, previousInvitationId: other.id })))
    .rejects.toThrow("outside its store scope");
  await db.transaction((tx) => appendAdministrativeAudit(tx, event));
  expect(await db.select().from(administrativeAuditEvents).where(eq(administrativeAuditEvents.operationId, event.operationId)))
    .toEqual([expect.objectContaining({
      storeId: first.id, targetId: replacement.id, previousInvitationId: old.id, invitationRole: "owner",
    })]);
});

test("the append contract rejects raw, secret, customer and out-of-contract fields", async () => {
  const { db } = connection;
  const correlationId = randomUUID();
  const event = {
    actorUserId, targetId: actorUserId, action: "founder.mfa.verify",
    outcome: "succeeded", reason: "security", correlationId,
  } satisfies AdministrativeAuditEvent;
  for (const unsafe of [
    { payload: {} }, { otp: "fixture" }, { password: "fixture" }, { inviteToken: "fixture" },
    { recoveryCode: "fixture" }, { buyerEmail: "buyer@example.test" }, { before: {} }, { after: {} },
    { invitationRole: "owner" }, { storeId: randomUUID() }, { reason: "free text" },
    { correlationId: "buyer@example.test" }, { outcome: "denied" }, { action: "unknown" },
  ]) {
    // Simulate a caller bypassing the TypeScript contract.
    await expect(db.transaction((tx) => appendAdministrativeAudit(tx, {
      ...event, ...unsafe,
    } as AdministrativeAuditEvent))).rejects.toThrow();
  }
  expect(await db.select().from(administrativeAuditEvents).where(eq(administrativeAuditEvents.action, event.action)))
    .toHaveLength(0);
  await db.transaction((tx) => appendAdministrativeAudit(tx, event));
  expect(await db.select().from(administrativeAuditEvents).where(eq(administrativeAuditEvents.correlationId, correlationId)))
    .toEqual([expect.objectContaining({ actorUserId, targetId: actorUserId, storeId: null, operationId: null })]);
});
