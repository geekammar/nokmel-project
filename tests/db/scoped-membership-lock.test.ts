import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import * as schema from "../../src/db/schema";
import { activeManagedOwner } from "../../src/modules/channels/managed-bot-binding";
import { hasLockedActiveOwner } from "../../src/modules/identity";
import { appendReply, openOrReuseAndAppend } from "../../src/modules/conversations";
import { requireMerchantAccess } from "../../src/modules/identity";
import { executeOrderCommand } from "../../src/modules/orders";
import { conversationSource, seedConversationFixture } from "../fixtures/conversations";
import { createDisposableDatabase, openDatabase, truncateIdentityTables, type DisposableDatabase } from "./support";

let disposable: DisposableDatabase;
let operator: ReturnType<typeof openDatabase>;
let client: ReturnType<typeof postgres>;
let runtime: ReturnType<typeof drizzle<typeof schema>>;
let fixture: Awaited<ReturnType<typeof seedConversationFixture>>;
const role = sql.identifier(`write_lock_${randomUUID().replaceAll("-", "")}`);

beforeAll(async () => {
  disposable = await createDisposableDatabase("membership_lock");
  operator = openDatabase(disposable.url);
  client = postgres(disposable.url, { max: 1, prepare: false });
  runtime = drizzle(client, { schema });
  const { db } = operator;
  await db.execute(sql`create role ${role} noinherit`);
  await db.execute(sql`grant usage on schema public to ${role}`);
  await db.execute(sql`grant select on all tables in schema public to ${role}`);
  await db.execute(sql`grant update (updated_at) on public.stores, public.users to ${role}`);
  await db.execute(sql`grant insert on public.conversation_messages, public.conversation_message_sources,
    public.conversation_deliveries, public.order_events, public.operation_keys to ${role}`);
  await db.execute(sql`grant update (status, closed_at, version, last_seq, last_activity_at)
    on public.conversations to ${role}`);
  await db.execute(sql`grant update (fulfillment_status, payment_status, revision, updated_at)
    on public.orders to ${role}`);
  await runtime.execute(sql`set role ${role}`);
  const [before] = await client`select has_schema_privilege(current_user,'nokmel_private','USAGE') as access`;
  expect(before.access).toBe(false);
  await db.execute(sql`grant usage on schema nokmel_private to ${role}`);
  const [afterUsage] = await client`select
    has_function_privilege(current_user,'nokmel_private.lock_membership(uuid,uuid)','EXECUTE') as execute`;
  expect(afterUsage.execute).toBe(false);
  await db.execute(sql`grant execute on function nokmel_private.lock_membership(uuid,uuid) to ${role}`);
});

beforeEach(async () => {
  await truncateIdentityTables(operator.db);
  fixture = await seedConversationFixture(operator.db);
});

afterAll(async () => {
  await client?.end();
  if (operator) {
    await operator.db.execute(sql`drop owned by ${role}`);
    await operator.db.execute(sql`drop role ${role}`);
    await operator.close();
  }
  await disposable?.drop();
});

test("only the scoped lock is added: order, dashboard and merchant-channel reply; no delivery target", async () => {
  const { first, second, buyer, order } = fixture;
  const { storeId, actor, user } = first;
  const [acl] = await client`select has_any_column_privilege(current_user,'public.memberships','UPDATE') as edit,
    has_schema_privilege(current_user,'nokmel_private','CREATE') as create,
    has_function_privilege(current_user,'nokmel_private.lock_membership(uuid,uuid)','EXECUTE WITH GRANT OPTION') as delegate`;
  expect(acl).toMatchObject({ edit: false, create: false, delegate: false });
  await expect(client`select id from public.memberships where store_id=${storeId} for share`)
    .rejects.toMatchObject({ code: "42501" });
  expect(await hasLockedActiveOwner(runtime, storeId, user.id)).toBe(true);
  expect(await hasLockedActiveOwner(runtime, storeId, second.user.id)).toBe(false);
  await expect(executeOrderCommand(runtime, actor.principal, { storeId, orderId: order.id,
    command: "accept", operationKey: randomUUID(), expectedVersion: 0, source: "merchant_dashboard" }))
    .resolves.toMatchObject({ order: { fulfillmentStatus: "accepted" } });
  const route = { kind: "unavailable" } as const;
  const { message } = await openOrReuseAndAppend(operator.db, { storeId, actor: buyer, context: { kind: "store" },
    source: conversationSource(), text: "Synthetic question", route });
  const reply = { storeId, conversationId: message.conversationId, parentId: message.id,
    route, text: "Synthetic reply", source: { kind: "dashboard" as const, operationKey: randomUUID() } };
  const posted = await appendReply(runtime, { ...reply, actor });
  expect(posted.message).toMatchObject({ delivery: { status: "failed", failure: "no_route" } });
  const channel = vi.fn(async () => {});
  await expect(appendReply(runtime, { ...reply, actor: { kind: "merchant_channel", userId: user.id, channel },
    source: conversationSource("fixture-merchant"), text: "Second synthetic reply" }))
    .resolves.toMatchObject({ message: { senderRole: "merchant" } });
  expect(channel).toHaveBeenCalledOnce();
  await expect(appendReply(runtime, { ...reply, actor: second.actor })).rejects.toMatchObject({ code: "forbidden" });
  expect(await operator.db.execute(sql`select 1 from conversation_deliveries where status='pending'`)).toHaveLength(0);

  await operator.db.execute(sql`update memberships set role='member' where store_id=${storeId} and user_id=${user.id}`);
  expect(await activeManagedOwner(runtime, storeId, user.id)).toBe(false);
  await expect(runtime.transaction(tx => requireMerchantAccess(tx, actor.principal, storeId, "write", { lock: true })))
    .resolves.toMatchObject({ role: "member" });
  await operator.db.execute(sql`update memberships set role='viewer' where store_id=${storeId} and user_id=${user.id}`);
  await expect(appendReply(runtime, { ...reply, actor })).rejects.toMatchObject({ code: "forbidden" });
  await operator.db.execute(sql`update memberships set role='owner' where store_id=${storeId} and user_id=${user.id}`);
  await operator.db.execute(sql`update users set status='disabled' where id=${user.id}`);
  expect(await activeManagedOwner(runtime, storeId, user.id)).toBe(false);
  await expect(appendReply(runtime, { ...reply, actor })).rejects.toMatchObject({ code: "forbidden" });
});

test.each(["revoke", "suspend"] as const)("%s serializes in both directions with a real scoped command lock", async kind => {
  const { storeId, user, actor } = fixture.first;
  const operatorClient = postgres(disposable.url, { max: 1, prepare: false });
  const update = (c: postgres.TransactionSql) => kind === "revoke"
    ? c`update memberships set status='revoked' where store_id=${storeId} and user_id=${user.id}`
    : c`update stores set status='suspended' where id=${storeId}`;
  const check = () => runtime.transaction(tx => requireMerchantAccess(tx, actor.principal, storeId, "write", { lock: true }));
  try {
    // Command first: the operator cannot slip through before commit.
    await runtime.transaction(async tx => {
      await requireMerchantAccess(tx, actor.principal, storeId, "write", { lock: true });
      await expect(operatorClient.begin(async c => {
        await c`set local lock_timeout='200ms'`; await update(c);
      })).rejects.toMatchObject({ code: "55P03" });
    });

    // Operator first: wait for a real database lock wait before releasing it;
    // the command must then see the committed status, never its earlier snapshot.
    const [{ pid }] = await client`select pg_backend_pid() as pid`;
    let result!: Promise<unknown>;
    await operatorClient.begin(async c => {
      await update(c);
      result = check().then(() => "unexpected success", err => err);
      await vi.waitFor(async () => {
        const [{ blocked }] = await c`select pg_backend_pid() = any(pg_blocking_pids(${pid}::int)) as blocked`;
        expect(blocked).toBe(true);
      }, { timeout: 5000, interval: 15 });
    });
    await expect(result).resolves.toMatchObject({ code: kind === "revoke" ? "membership_revoked" : "store_suspended" });
    expect(await activeManagedOwner(runtime, storeId, user.id)).toBe(false);
  } finally { await operatorClient.end(); }
});
