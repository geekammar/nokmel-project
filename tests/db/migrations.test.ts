import { sql } from "drizzle-orm";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, test } from "vitest";
import { migrateDatabase } from "../../src/db/migrate";
import { notificationIntents, orders } from "../../src/db/schema";
import { openOrReuseAndAppend } from "../../src/modules/conversations";
import { conversationSource, seedConversationFixture } from "../fixtures/conversations";
import { createDisposableDatabase, openDatabase, type DisposableDatabase } from "./support";

const migrations = fileURLToPath(new URL("../../drizzle", import.meta.url));
let disposable: DisposableDatabase;

async function copyLegacyMigrations(legacy: string, through: number) {
  const journal = JSON.parse(await readFile(join(migrations, "meta/_journal.json"), "utf8"));
  journal.entries = journal.entries.filter(({ idx }: { idx: number }) => idx <= through);
  await mkdir(join(legacy, "meta"));
  await writeFile(join(legacy, "meta/_journal.json"), JSON.stringify(journal));
  await Promise.all(journal.entries.map(({ tag }: { tag: string }) =>
    copyFile(join(migrations, `${tag}.sql`), join(legacy, `${tag}.sql`)),
  ));
}

beforeAll(async () => {
  disposable = await createDisposableDatabase("migrations");
});

afterAll(async () => {
  await disposable.drop();
});

test("migrations create the identity schema once on a clean database", async () => {
  const firstConnection = openDatabase(disposable.url);
  try {
    const tables = await firstConnection.db.execute<{ table_name: string }>(sql`
      select table_name from information_schema.tables
      where table_schema = 'public' and table_type = 'BASE TABLE'
      order by table_name
    `);
    expect(Array.from(tables).map((row) => row.table_name)).toEqual([
      "auth_throttles",
      "categories",
      "channel_buyer_sessions",
      "channel_buyers",
      "channel_connections",
      "channel_inquiries",
      "channel_link_attempts",
      "channel_updates",
      "checkout_cart_items",
      "checkout_carts",
      "checkout_quotes",
      "conversation_deliveries",
      "conversation_message_sources",
      "conversation_messages",
      "conversation_telegram_bindings",
      "conversation_telegram_challenges",
      "conversation_telegram_messages",
      "conversation_telegram_policies",
      "conversation_telegram_prompts",
      "conversations",
      "inventory",
      "inventory_reservations",
      "invitations",
      "managed_bot_attempts",
      "manual_payment_attempts",
      "manual_payment_events",
      "manual_payment_evidence",
      "manual_payment_evidence_blobs",
      "manual_payment_reviews",
      "manual_wallet_settings",
      "media_assets",
      "media_blobs",
      "memberships",
      "notification_bot_attempts",
      "notification_bot_updates",
      "notification_bots",
      "notification_delivery_attempts",
      "notification_events",
      "notification_intents",
      "notification_targets",
      "operation_keys",
      "order_events",
      "order_lines",
      "order_number_counters",
      "orders",
      "product_skus",
      "products",
      "scheduler_leases",
      "sessions",
      "store_shipping_zones",
      "stores",
      "users",
    ]);

    const before = await firstConnection.db.execute<{ count: number }>(
      sql`select count(*)::int as count from drizzle.__drizzle_migrations`,
    );
    expect(Number(before[0].count)).toBe(23);
  } finally {
    await firstConnection.close();
  }

  await migrateDatabase(disposable.url, new URL("../../drizzle", import.meta.url).pathname);

  const connection = openDatabase(disposable.url);
  try {
    const after = await connection.db.execute<{ count: number }>(
      sql`select count(*)::int as count from drizzle.__drizzle_migrations`,
    );
    expect(Number(after[0].count)).toBe(23);
    const rows = await connection.db.execute<{ count: number }>(
      sql`select count(*)::int as count from users`,
    );
    expect(Number(rows[0].count)).toBe(0);
  } finally {
    await connection.close();
  }
});

test("P06 upgrades populated 0016 data while keeping the buyer and unfinished checkout", async () => {
  const legacy = await mkdtemp(join(tmpdir(), "nokmel-p06-"));
  try {
    await copyLegacyMigrations(legacy, 16);
    const database = await createDisposableDatabase("adaptive_upgrade", legacy);
    const { db, close } = openDatabase(database.url);
    try {
      await db.execute(sql`
        with owner as (
          insert into users (email, password_hash) values ('fixture@example.test', 'fixture') returning id
        ), store as (
          insert into stores (name, created_by) select 'Fixture', id from owner returning id, created_by
        ), connection as (
          insert into channel_connections (
            store_id, linked_by_user_id, status, provider_bot_id, bot_token_ciphertext,
            webhook_secret_hash, webhook_secret_ciphertext, webhook_url
          ) select id, created_by, 'active', '900001', 'fixture', 'fixture', 'fixture',
            'https://example.test' from store returning id, store_id
        ), buyer as (
          insert into channel_buyers (store_id, connection_id, provider_user_id)
          select store_id, id, '500001' from connection returning id, store_id, connection_id
        ), session as (
          insert into channel_buyer_sessions (
            buyer_id, store_id, connection_id, view, simple_view, locale, input_state, checkout_step, navigation_revision
          ) select id, store_id, connection_id, 'checkout', true, 'en', 'checkout', 'address', 9 from buyer
        ), update_log as (
          insert into channel_updates (connection_id, store_id, buyer_id, update_id, kind, status, telegram_chat_id)
          select connection_id, store_id, id, 42, 'browse', 'processed', '500001' from buyer
        )
        insert into checkout_carts (store_id, buyer_id, customer_name, revision)
        select store_id, id, 'Fixture buyer', 4 from buyer
      `);
      await migrateDatabase(database.url, migrations);
      const [state] = await db.execute(sql`
        select s.telegram_storefront_mode, c.classic_commands_ready, b.provider_bot_id,
          bs.simple_view, bs.locale, bs.view, bs.checkout_step, bs.navigation_revision,
          u.provider_bot_id as update_bot, u.status as update_status, cc.revision as cart_revision
        from channel_buyers b
        join stores s on s.id = b.store_id
        join channel_connections c on c.id = b.connection_id
        join channel_buyer_sessions bs on bs.buyer_id = b.id
        join channel_updates u on u.buyer_id = b.id and u.update_id = 42
        join checkout_carts cc on cc.buyer_id = b.id
      `);
      expect(state).toEqual({
        telegram_storefront_mode: "classic", classic_commands_ready: false, provider_bot_id: "900001",
        simple_view: true, locale: "en", view: "checkout", checkout_step: "address", navigation_revision: 9,
        update_bot: "900001", update_status: "processed", cart_revision: 4,
      });
    } finally {
      await close();
      await database.drop();
    }
  } finally {
    await rm(legacy, { recursive: true });
  }
});

test("0019 upgrades populated 0018, retains checkout/order/payment/notification state and remains readable by old queries", async () => {
  const legacy = await mkdtemp(join(tmpdir(), "nokmel-conversations-upgrade-"));
  try {
    await copyLegacyMigrations(legacy, 18);
    const database = await createDisposableDatabase("conversations_upgrade", legacy);
    const { db, close } = openDatabase(database.url);
    try {
      const fixture = await seedConversationFixture(db);
      const [intent] = await db.insert(notificationIntents).values({
        storeId: fixture.first.storeId, buyerId: fixture.buyer.buyerId, orderId: fixture.order.id,
        payload: { fixture: true }, status: "sent", attempts: 1, deliveryMessageId: 42, sentAt: new Date(),
      }).returning();
      const legacyColumns = () => db.execute(sql`
        select table_name, column_name, ordinal_position, is_nullable, udt_name, column_default
          from information_schema.columns
          where table_schema = 'public' and table_name not like 'conversation%'
          order by table_name, ordinal_position
      `);
      const legacyConstraints = () => db.execute(sql`
        select c.relname, con.conname, pg_get_constraintdef(con.oid) as definition
          from pg_constraint con join pg_class c on c.oid = con.conrelid
          join pg_namespace n on n.oid = c.relnamespace
          where n.nspname = 'public' and c.relname not like 'conversation%'
          order by c.relname, con.conname
      `);
      const [columns, constraints] = await Promise.all([legacyColumns(), legacyConstraints()]);
      await migrateDatabase(database.url, migrations);
      await migrateDatabase(database.url, migrations);
      // 0022 is deliberately additive. The 0019 contract is that it does not
      // alter or drop the existing commerce columns and constraints.
      expect((await legacyColumns()).filter((row) =>
        !(row.table_name === "stores" && row.column_name === "storefront_label_overrides")))
        .toEqual(columns);
      expect((await legacyConstraints()).filter((row) =>
        !String(row.conname).startsWith("stores_storefront_label_overrides")))
        .toEqual(constraints);
      expect(await db.select().from(orders)).toEqual([fixture.order]);
      expect(await db.select().from(notificationIntents)).toEqual([intent]);
      expect(await openOrReuseAndAppend(db, {
        storeId: fixture.first.storeId, actor: fixture.buyer, source: conversationSource(),
        route: { kind: "unavailable" }, context: { kind: "order", id: fixture.order.id }, text: "Fixture question",
      })).toMatchObject({ message: { seq: 1 } });
      // The old migration set sees a newer record and does not roll it back.
      await migrateDatabase(database.url, legacy);
      expect(await db.select().from(orders)).toEqual([fixture.order]);
      expect(await db.select().from(notificationIntents)).toEqual([intent]);
    } finally {
      await close();
      await database.drop();
    }
  } finally {
    await rm(legacy, { recursive: true });
  }
});

test("0021 preserves a legacy prompt and leaves it native-reply only", async () => {
  const legacy = await mkdtemp(join(tmpdir(), "nokmel-conversation-prompts-"));
  try {
    await copyLegacyMigrations(legacy, 20);
    const database = await createDisposableDatabase("conversation_prompt_upgrade", legacy);
    const { db, close } = openDatabase(database.url);
    try {
      const { first } = await seedConversationFixture(db);
      await db.execute(sql`
        insert into conversation_telegram_prompts
          (store_id, endpoint_key, chat_id, telegram_message_id, telegram_user_id, actor_role, context, expires_at)
        values (${first.storeId}, 'legacy', '1000', '100', '1000', 'buyer', '{"kind":"store"}', now() + interval '1 minute')
      `);
      await migrateDatabase(database.url, migrations);
      await migrateDatabase(database.url, migrations);
      const [row] = await db.execute(sql`
        select context, telegram_message_id, input_revision from conversation_telegram_prompts where endpoint_key = 'legacy'
      `);
      expect(row).toEqual({ context: { kind: "store" }, telegram_message_id: "100", input_revision: null });
    } finally {
      await close();
      await database.drop();
    }
  } finally {
    await rm(legacy, { recursive: true });
  }
});

test("0022 adds storefront label overrides to populated stores and keeps the old row intact", async () => {
  const legacy = await mkdtemp(join(tmpdir(), "nokmel-storefront-labels-upgrade-"));
  try {
    await copyLegacyMigrations(legacy, 21);
    const database = await createDisposableDatabase("storefront_labels_upgrade", legacy);
    const { db, close } = openDatabase(database.url);
    try {
      await db.execute(sql`
        with owner as (
          insert into users (email, password_hash) values ('labels-fixture@example.test', 'fixture') returning id
        )
        insert into stores (name, name_ar, name_en, greeting_ar, greeting_en, support_phone, created_by, status)
        select 'Legacy Store', 'متجر قديم', 'Legacy Store', 'أهلًا', 'Welcome', '201000000001', id, 'active' from owner
      `);
      await migrateDatabase(database.url, migrations);
      await migrateDatabase(database.url, migrations);
      const [row] = await db.execute(sql`
        select name, status, storefront_label_overrides
        from stores where name = 'Legacy Store'
      `);
      expect(row).toEqual({
        name: "Legacy Store",
        status: "active",
        storefront_label_overrides: {},
      });
      await db.execute(sql`
        update stores set storefront_label_overrides = '{"ar":{"browse":"قائمة الطعام"}}'::jsonb
        where name = 'Legacy Store'
      `);
      const [saved] = await db.execute(sql`
        select storefront_label_overrides from stores where name = 'Legacy Store'
      `);
      expect(saved).toEqual({ storefront_label_overrides: { ar: { browse: "قائمة الطعام" } } });
      await expect(db.execute(sql`update stores set storefront_label_overrides = '[]'::jsonb where name = 'Legacy Store'`))
        .rejects.toMatchObject({ cause: { code: "23514" } });
    } finally {
      await close();
      await database.drop();
    }
  } finally {
    await rm(legacy, { recursive: true });
  }
});
