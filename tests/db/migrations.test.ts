import { sql } from "drizzle-orm";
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
    expect(Number(before[0].count)).toBe(14);
  } finally {
    await firstConnection.close();
  }

  await migrateDatabase(disposable.url, new URL("../../drizzle", import.meta.url).pathname);

  const connection = openDatabase(disposable.url);
  try {
    const after = await connection.db.execute<{ count: number }>(
      sql`select count(*)::int as count from drizzle.__drizzle_migrations`,
    );
    expect(Number(after[0].count)).toBe(14);
    const rows = await connection.db.execute<{ count: number }>(
      sql`select count(*)::int as count from users`,
    );
    expect(Number(rows[0].count)).toBe(0);
  } finally {
    await connection.close();
  }
});
