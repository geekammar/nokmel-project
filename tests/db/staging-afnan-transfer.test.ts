import { randomUUID } from "node:crypto";
import postgres from "postgres";
import { afterAll, beforeAll, expect, test } from "vitest";
import { insertData, readback, retire } from "../../scripts/ops/staging-afnan/transfer.mjs";
import { storeId } from "../../scripts/ops/staging-afnan/plan.mjs";
import { createDisposableDatabase, type DisposableDatabase } from "./support";

let disposable: DisposableDatabase;
let db: postgres.Sql;
const inertAt = "2026-12-22 00:00:00+00";
const owner = randomUUID();
const channel = randomUUID();
const media = randomUUID();
const claim = randomUUID();

beforeAll(async () => {
  disposable = await createDisposableDatabase("afnan_transfer");
  db = postgres(disposable.url, { max: 1, ssl: false, prepare: false, onnotice: () => {} });
});
afterAll(async () => {
  await db?.end();
  await disposable?.drop();
});

test("transaction copies real typed bytea, JSON and foreign keys while retiring Telegram configuration", async () => {
  const store = retire("stores", { id: storeId, name: "Synthetic Afnan test", status: "active", created_by: owner,
    order_intake_enabled: "true", order_intake_revision: "2", storefront_label_overrides: '{"en":{"cart":"My cart"}}' }, inertAt);
  const connection = retire("channel_connections", {
    id: channel, store_id: storeId, provider: "telegram", status: "active", provider_bot_id: "1234567",
    bot_username: "old_bot", bot_token_ciphertext: null, webhook_secret_hash: null, webhook_secret_ciphertext: null,
    webhook_url: null, classic_commands_ready: "true", linked_by_user_id: owner, linked_telegram_user_id: "100",
    linked_telegram_chat_id: "100", linked_telegram_username: "old_user", activated_at: inertAt, provider_verified_at: inertAt,
  }, inertAt);
  const tombstone = retire("provider_bot_claims", {
    provider: "telegram", provider_bot_id: "1234567", store_id: storeId, role: "storefront", target_row_id: channel,
    claim_nonce: claim, webhook_url: null, webhook_secret_hash: null, config_fingerprint: null, allow_widget_queries: "false",
    phase: "completed", unresolved_external_effect: "false", lease_until: inertAt,
  }, inertAt);
  const data = [
    {table: "users", rows: [{id: owner, email: "synthetic-afnan@example.invalid", password_hash: "unusable"}]},
    {table: "stores", rows: [store]},
    {table: "media_assets", rows: [{id: media, store_id: storeId, owner_user_id: owner, kind: "product_image",
      content_type: "image/png", byte_size: "5", original_name: "test.png"}]},
    {table: "media_blobs", rows: [{media_id: media, store_id: storeId, bytes: "\\x0001c0feff"}]},
    {table: "channel_connections", rows: [connection]},
    {table: "provider_bot_claims", rows: [tombstone]},
  ];
  await db.begin(async tx => {
    await tx`set local timezone='UTC'`;
    await insertData(tx, data);
    await readback(tx, data);
  });
  const [bot] = await db`select status::text, provider_bot_id, bot_token_ciphertext from channel_connections where id=${channel}`;
  expect(bot).toEqual({ status: "suspended", provider_bot_id: null, bot_token_ciphertext: "retired-afnan-not-a-ciphertext" });
  const [oldClaim] = await db`select phase, unresolved_external_effect, config_fingerprint from provider_bot_claims where provider_bot_id='1234567'`;
  expect(oldClaim).toEqual({phase: "uncertain", unresolved_external_effect: true, config_fingerprint: null});
  const [copied] = await db`select encode(bytes,'hex') as bytes from media_blobs where media_id=${media}`;
  expect(copied.bytes).toBe("0001c0feff");
  // A uniqueness/FK error in a later table must roll back prior rows.
  const failed = randomUUID();
  await expect(db.begin(async tx => insertData(tx, [
    {table: "users", rows: [{id: failed, email: "rolled-back@example.invalid", password_hash: "unusable"}]},
    {table: "stores", rows: [{...store, created_by: failed}]},
  ]))).rejects.toThrow();
  expect(await db`select id from users where id=${failed}`).toHaveLength(0);
});

test("rejects nonterminal history instead of resetting its delivery state", () => {
  expect(() => retire("notification_intents", {status: "pending"}, inertAt)).toThrow();
  expect(() => retire("channel_updates", {status: "processed", lease_until: inertAt}, inertAt)).toThrow();
  expect(() => retire("inventory_reservations", {status: "active"}, inertAt)).toThrow();
});
