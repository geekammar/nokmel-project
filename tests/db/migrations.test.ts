import { sql } from "drizzle-orm";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, test } from "vitest";
import { migrateDatabase } from "../../src/db/migrate";
import { createDisposableDatabase, openDatabase, type DisposableDatabase } from "./support";

let disposable: DisposableDatabase;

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
      "conversation_messages",
      "conversation_pairing_challenges",
      "conversation_recipient_bindings",
      "conversation_recipient_preferences",
      "conversation_sources",
      "conversation_telegram_mappings",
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
    expect(Number(before[0].count)).toBe(20);
  } finally {
    await firstConnection.close();
  }

  await migrateDatabase(disposable.url, new URL("../../drizzle", import.meta.url).pathname);

  const connection = openDatabase(disposable.url);
  try {
    const after = await connection.db.execute<{ count: number }>(
      sql`select count(*)::int as count from drizzle.__drizzle_migrations`,
    );
    expect(Number(after[0].count)).toBe(20);
    const rows = await connection.db.execute<{ count: number }>(
      sql`select count(*)::int as count from users`,
    );
    expect(Number(rows[0].count)).toBe(0);
  } finally {
    await connection.close();
  }
});

test("P06 upgrades populated 0016 data while keeping the buyer and unfinished checkout", async () => {
  const migrations = fileURLToPath(new URL("../../drizzle", import.meta.url));
  const legacy = await mkdtemp(join(tmpdir(), "nokmel-p06-"));
  try {
    const journal = JSON.parse(await readFile(join(migrations, "meta/_journal.json"), "utf8"));
    journal.entries = journal.entries.filter(({ idx }: { idx: number }) => idx <= 16);
    await mkdir(join(legacy, "meta"));
    await writeFile(join(legacy, "meta/_journal.json"), JSON.stringify(journal));
    await Promise.all(journal.entries.map(({ tag }: { tag: string }) =>
      copyFile(join(migrations, `${tag}.sql`), join(legacy, `${tag}.sql`)),
    ));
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

test("0019 upgrades 0018 without rewriting a legacy inquiry or checkout", async () => {
  const migrations = fileURLToPath(new URL("../../drizzle", import.meta.url));
  const legacy = await mkdtemp(join(tmpdir(), "nokmel-conversations-upgrade-"));
  try {
    const journal = JSON.parse(await readFile(join(migrations, "meta/_journal.json"), "utf8"));
    journal.entries = journal.entries.filter(({ idx }: { idx: number }) => idx <= 18);
    await mkdir(join(legacy, "meta"));
    await writeFile(join(legacy, "meta/_journal.json"), JSON.stringify(journal));
    await Promise.all(journal.entries.map(({ tag }: { tag: string }) =>
      copyFile(join(migrations, `${tag}.sql`), join(legacy, `${tag}.sql`)),
    ));
    const database = await createDisposableDatabase("conversations_upgrade", legacy);
    const { db, close } = openDatabase(database.url);
    try {
      await db.execute(sql`
        with owner as (
          insert into users (email, password_hash)
          values ('legacy-conversation@example.test', 'fixture') returning id
        ), store as (
          insert into stores (name, created_by)
          select 'Fixture', id from owner returning id, created_by
        ), connection as (
          insert into channel_connections (
            store_id, linked_by_user_id, status, provider_bot_id, bot_token_ciphertext,
            webhook_secret_hash, webhook_secret_ciphertext, webhook_url
          ) select id, created_by, 'active', '900019', 'fixture', 'fixture', 'fixture',
            'https://example.test' from store returning id, store_id, provider_bot_id
        ), buyer as (
          insert into channel_buyers (store_id, connection_id, provider_bot_id, provider_user_id)
          select store_id, id, provider_bot_id, '500019' from connection returning id, store_id, connection_id
        ), inquiry as (
          insert into channel_inquiries (store_id, connection_id, buyer_id, source_update_id, product_id, product_name, question)
          select store_id, connection_id, id, 19, gen_random_uuid(), 'Fixture product', 'Legacy inquiry' from buyer
        )
        insert into checkout_carts (store_id, buyer_id, customer_name, revision)
        select store_id, id, 'Fixture buyer', 19 from buyer
      `);
      const before = await db.execute(sql`
        select b.id, b.provider_bot_id, ci.source_update_id, ci.question, ci.status, cc.revision
        from channel_buyers b
        join channel_inquiries ci on ci.store_id = b.store_id and ci.buyer_id = b.id
        join checkout_carts cc on cc.store_id = b.store_id and cc.buyer_id = b.id
      `);
      expect(before).toHaveLength(1);
      await migrateDatabase(database.url, migrations);
      const after = await db.execute(sql`
        select b.id, b.provider_bot_id, ci.source_update_id, ci.question, ci.status, cc.revision
        from channel_buyers b
        join channel_inquiries ci on ci.store_id = b.store_id and ci.buyer_id = b.id
        join checkout_carts cc on cc.store_id = b.store_id and cc.buyer_id = b.id
      `);
      expect(Array.from(after)).toEqual(Array.from(before));
      expect(await db.execute(sql`select id from conversations`)).toHaveLength(0);
      expect(await db.execute(sql`select id from conversation_deliveries`)).toHaveLength(0);
    } finally {
      await close();
      await database.drop();
    }
  } finally {
    await rm(legacy, { recursive: true });
  }
});
