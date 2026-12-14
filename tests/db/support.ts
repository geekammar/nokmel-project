import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { sql } from "drizzle-orm";
import postgres from "postgres";
import { createDatabase } from "../../src/db/create-database";
import { migrateDatabase } from "../../src/db/migrate";
import type { Database } from "../../src/db/types";

const migrationsFolder = fileURLToPath(new URL("../../drizzle", import.meta.url));

export function testDatabaseUrl(): string {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) throw new Error("TEST_DATABASE_URL is required.");
  const endpoint = new URL(url);
  if (!["127.0.0.1", "localhost", "[::1]"].includes(endpoint.hostname)) {
    throw new Error("Database tests require a disposable loopback PostgreSQL server.");
  }
  return url;
}

export type DisposableDatabase = {
  url: string;
  name: string;
  drop: () => Promise<void>;
};

export async function createDisposableDatabase(hint: string, migrations = migrationsFolder): Promise<DisposableDatabase> {
  const baseUrl = testDatabaseUrl();
  const name = `nokmel_${hint}_${randomUUID().replaceAll("-", "").slice(0, 12)}`;
  const admin = postgres(baseUrl, { max: 1, prepare: false, ssl: false });
  await admin.unsafe(`create database "${name}"`);
  const endpoint = new URL(baseUrl);
  endpoint.pathname = `/${name}`;
  const url = endpoint.toString();
  try {
    await migrateDatabase(url, migrations);
  } catch (error) {
    await admin.unsafe(`drop database if exists "${name}" with (force)`);
    await admin.end();
    throw error;
  }
  return {
    url,
    name,
    drop: async () => {
      await admin.unsafe(`drop database if exists "${name}" with (force)`);
      await admin.end({ timeout: 5 });
    },
  };
}

export function openDatabase(url: string): { db: Database; close: () => Promise<void> } {
  return createDatabase(url);
}

export async function truncateIdentityTables(db: Database): Promise<void> {
  await db.execute(
    sql.raw(
      "truncate table provider_bot_claims, notification_delivery_attempts, notification_events, notification_targets, notification_bot_updates, notification_bot_attempts, notification_bots, scheduler_leases, manual_payment_events, manual_payment_reviews, manual_payment_evidence_blobs, manual_payment_evidence, manual_payment_attempts, manual_wallet_settings, notification_intents, inventory_reservations, order_events, order_lines, orders, checkout_quotes, checkout_cart_items, checkout_carts, order_number_counters, channel_inquiries, channel_updates, channel_buyer_sessions, channel_buyers, channel_link_attempts, channel_connections, media_blobs, media_assets, inventory, product_skus, products, categories, store_shipping_zones, sessions, invitations, memberships, stores, users, auth_throttles, operation_keys restart identity cascade",
    ),
  );
}
