import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import * as schema from "../../src/db/schema";
import { lockChannelBuyer } from "../../src/db/channel-buyer-lock";
import { resolveBuyerSession } from "../../src/modules/channels/buyer-session";
import { getPublicStorefront } from "../../src/modules/stores";
import { seedConversationFixture } from "../fixtures/conversations";
import { createDisposableDatabase, openDatabase, type DisposableDatabase } from "./support";

let database: DisposableDatabase;
let admin: ReturnType<typeof openDatabase>;
let client: ReturnType<typeof postgres>;
let restricted: ReturnType<typeof drizzle<typeof schema>>;
let fixture: Awaited<ReturnType<typeof seedConversationFixture>>;
const role = sql.identifier(`buyer_runtime_${randomUUID().replaceAll("-", "")}`);
const lock = "nokmel_private.lock_channel_buyer(uuid, uuid)";
const sync = "nokmel_private.sync_channel_buyer(uuid, uuid, text, text, text, text, public.store_locale, timestamptz, timestamptz)";

beforeAll(async () => {
  database = await createDisposableDatabase("scoped_buyer");
  admin = openDatabase(database.url);
  fixture = await seedConversationFixture(admin.db);
  client = postgres(database.url, { max: 1, prepare: false });
  restricted = drizzle(client, { schema });
  await admin.db.execute(sql`CREATE ROLE ${role} NOINHERIT`);
  await admin.db.execute(sql`GRANT USAGE ON SCHEMA public, nokmel_private TO ${role}`);
  await admin.db.execute(sql`GRANT SELECT ON public.channel_buyers TO ${role}`);
  await admin.db.execute(sql`GRANT SELECT, INSERT ON public.channel_buyer_sessions TO ${role}`);
  await admin.db.execute(sql`GRANT UPDATE (updated_at) ON public.channel_buyer_sessions TO ${role}`);
  await restricted.execute(sql`SET ROLE ${role}`);
  expect(await client`SELECT has_function_privilege(current_user, ${lock}, 'EXECUTE') AS locked,
    has_function_privilege(current_user, ${sync}, 'EXECUTE') AS synced`)
    .toEqual([{ locked: false, synced: false }]);
  await admin.db.execute(sql`GRANT EXECUTE ON FUNCTION ${sql.raw(lock)} TO ${role}`);
  await admin.db.execute(sql`GRANT EXECUTE ON FUNCTION ${sql.raw(sync)} TO ${role}`);
});

afterAll(async () => {
  await client?.end({ timeout: 5 });
  if (admin) {
    await admin.db.execute(sql`DROP OWNED BY ${role}`);
    await admin.db.execute(sql`DROP ROLE ${role}`);
    await admin.close();
  }
  await database?.drop();
});

test("restricted storefront creates then updates only buyer metadata, rejecting stale or foreign activation", async () => {
  const { first, second } = fixture;
  const storefront = await getPublicStorefront(admin.db, first.storeId);
  const sender = { id: "739123", isBot: false, username: "buyer_first", displayName: "Arabic اختبار" };
  const later = new Date("2026-01-01T00:00:01.000Z");
  const start = new Date("2026-01-01T00:00:00.000Z");
  expect(await client`SELECT has_any_column_privilege(current_user, 'channel_buyers','UPDATE') AS buyer_update,
    has_any_column_privilege(current_user, 'memberships','UPDATE') AS member_update,
    has_any_column_privilege(current_user, 'channel_buyers','INSERT') AS buyer_insert,
    has_function_privilege(current_user, ${sync}, 'EXECUTE WITH GRANT OPTION') AS delegate`)
    .toEqual([{ buyer_update: false, member_update: false, buyer_insert: false, delegate: false }]);
  const firstSeen = await restricted.transaction(tx => resolveBuyerSession(tx, first.storeBot, storefront, sender, start));
  const again = await restricted.transaction(tx => resolveBuyerSession(tx, first.storeBot,
    { ...storefront, defaultLocale: storefront.defaultLocale === "ar" ? "en" : "ar" },
    { ...sender, username: null, displayName: "New name" }, later));
  expect(again.buyer).toEqual({ ...firstSeen.buyer, username: null });
  expect(again.session.buyerId).toBe(firstSeen.buyer.id);
  const [saved] = await client`SELECT id, store_id, connection_id, provider_bot_id, provider_user_id, locale,
    extract(epoch from created_at)::text AS created_epoch, extract(epoch from last_seen_at)::text AS seen_epoch,
    display_name FROM channel_buyers WHERE id=${again.buyer.id}`;
  expect(saved).toMatchObject({ id: again.buyer.id, store_id: first.storeId, connection_id: first.storeBot.id,
    provider_bot_id: first.storeBot.providerBotId, provider_user_id: sender.id, locale: storefront.defaultLocale,
    display_name: "New name" });
  expect(Number(saved.created_epoch) * 1000).toBe(start.getTime());
  expect(Number(saved.seen_epoch) * 1000).toBe(later.getTime());

  for (const connection of [
    { ...first.storeBot, storeId: second.storeId },
    { ...first.storeBot, providerBotId: second.storeBot.providerBotId },
    { ...first.storeBot, activatedAt: new Date((first.storeBot.activatedAt?.getTime() ?? 0) + 1_000) },
  ]) {
    await expect(restricted.transaction(tx => resolveBuyerSession(tx, connection, storefront,
      { ...sender, displayName: "must not be saved" }, new Date())))
      .rejects.toMatchObject({ code: "forbidden" });
  }
  try {
    await admin.db.execute(sql`UPDATE stores SET status='suspended' WHERE id=${first.storeId}`);
    await expect(restricted.transaction(tx => resolveBuyerSession(tx, first.storeBot, storefront,
      { ...sender, displayName: "must not be saved" }, new Date()))).rejects.toMatchObject({ code: "forbidden" });
  } finally {
    await admin.db.execute(sql`UPDATE stores SET status='active' WHERE id=${first.storeId}`);
  }
  expect(await client`SELECT display_name FROM channel_buyers WHERE id=${again.buyer.id}`)
    .toEqual([{ display_name: "New name" }]);
  await expect(client`UPDATE channel_buyers SET username='prohibited' WHERE id=${again.buyer.id}`)
    .rejects.toMatchObject({ code: "42501" });
});

test("the limited buyer lock is tenant scoped and orders both ways with privileged deletion", async () => {
  const { first, second } = fixture;
  const storefront = await getPublicStorefront(admin.db, first.storeId);
  const { buyer } = await restricted.transaction(tx => resolveBuyerSession(tx, first.storeBot, storefront,
    { id: "739124", isBot: false, username: null, displayName: null }, new Date()));
  expect(await restricted.transaction(tx => lockChannelBuyer(tx, second.storeId, buyer.id))).toBeNull();
  await expect(client`SELECT id FROM channel_buyers WHERE id=${buyer.id} FOR SHARE`)
    .rejects.toMatchObject({ code: "42501" });
  const operator = postgres(database.url, { max: 1, prepare: false });
  try {
    await restricted.transaction(async tx => {
      expect(await lockChannelBuyer(tx, first.storeId, buyer.id)).toMatchObject({ id: buyer.id, providerUserId: "739124" });
      await expect(operator.begin(async q => {
        await q`SET LOCAL lock_timeout = '200ms'`;
        await q`DELETE FROM channel_buyers WHERE id=${buyer.id} AND store_id=${first.storeId}`;
      })).rejects.toMatchObject({ code: "55P03" });
    });

    const [{ pid }] = await client`SELECT pg_backend_pid() AS pid`;
    let result!: Promise<unknown>;
    await operator.begin(async q => {
      await q`DELETE FROM channel_buyers WHERE id=${buyer.id} AND store_id=${first.storeId}`;
      result = restricted.transaction(tx => lockChannelBuyer(tx, first.storeId, buyer.id)).catch(e => e);
      await vi.waitFor(async () => {
        const [{ blocked }] = await q`SELECT pg_backend_pid() = ANY(pg_blocking_pids(${pid}::int)) AS blocked`;
        expect(blocked).toBe(true);
      }, { timeout: 5_000, interval: 15 });
    });
    expect(await result).toBeNull();
  } finally { await operator.end({ timeout: 5 }); }
});
