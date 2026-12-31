import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import postgres from "postgres";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { migrateDatabase } from "../../src/db/migrate";
import * as schema from "../../src/db/schema";
import {
  channelConnections,
  managedBotAttempts,
  managedBotEnrollments,
  memberships,
  notificationBots,
  notificationIntents,
  orders,
  providerBotClaims,
  stores,
} from "../../src/db/schema";
import {
  createTelegramProvider,
  disconnectStorefrontBot,
  handleManagedBotWebhook,
  handleTelegramWebhook,
  notificationBotWebhookSecret,
  provisionManagedBot,
  rotateNotificationBot,
  startTelegramBotLink,
  type TelegramProvider,
} from "../../src/modules/channels";
import { webhookConfigFingerprint } from "../../src/modules/channels/provider-bot-claim";
import { encryptChannelSecret, hashChannelSecret } from "../../src/modules/channels/secret-box";
import type { TelegramManagerProvider } from "../../src/modules/channels/telegram-provider";
import { authenticateSession, bootstrapFirstAdmin, generateOpaqueToken, hashToken, requireMerchantWorkspaceAccess } from "../../src/modules/identity";
import { confirmCheckout } from "../../src/modules/checkout";
import { acceptInvitation, issueInvitation, prepareInvitationRecipient, listStoresForMerchant } from "../../src/modules/stores";
import { openOrReuseAndAppend } from "../../src/modules/conversations";
import { conversationSource, seedConversationFixture } from "../fixtures/conversations";
import { seedVerifiedFounder } from "../fixtures/founder-mfa";
import { createDisposableDatabase, openDatabase, type DisposableDatabase } from "./support";

const migrations = fileURLToPath(new URL("../../drizzle", import.meta.url));
const latestMigration = { idx: 44, tag: "0044_private_product_delivery" } as const;
const fullMigrationCount = latestMigration.idx + 1;
let disposable: DisposableDatabase;

test("0031 upgrades exact 0030 without backfill or changing Founder and commerce rows", async () => {
  const legacy = await mkdtemp(join(tmpdir(), "nokmel-discovery-"));
  try {
    await copyLegacyMigrations(legacy, 30);
    const database = await createDisposableDatabase("discovery_upgrade", legacy);
    const { db, close } = openDatabase(database.url);
    try {
      const fixture = await seedConversationFixture(db);
      const [user] = await db.execute<{ id: string }>(sql`
        insert into users (email, password_hash, is_platform_admin)
        values ('migration-founder@example.test', 'fixture', true) returning id
      `);
      const founder = await seedVerifiedFounder(db, user);
      await db.execute(sql`
        insert into administrative_audit_events (actor_user_id, action, target_id, outcome, reason)
        values (${user.id}, 'founder.mfa.verify', ${user.id}, 'succeeded', 'routine')
      `);
      const snapshot = () => db.execute(sql`
        select to_jsonb(o) - 'other_area_selected' as "order", to_jsonb(s) - 'other_area_shipping_fee_minor' - 'automatic_delivery_default' as store,
               to_jsonb(a) - 'discovery_store_id' - 'discovery_evidence_id' as audit
        from orders o join stores s on s.id = o.store_id
        cross join administrative_audit_events a where o.id = ${fixture.order.id} and a.actor_user_id = ${user.id}
      `);
      const before = await snapshot();
      expect(before).toHaveLength(1);
      await migrateDatabase(database.url, migrations);
      expect(await snapshot()).toEqual(before);
      expect(await authenticateSession(db, founder.sessionToken)).toMatchObject({ userId: user.id, isPlatformAdmin: true });
      expect(await db.execute(sql`select id from discovery_profiles`)).toHaveLength(0);
      const retractionColumns = await db.execute(sql`
        select table_name from information_schema.columns
        where table_schema = 'public' and column_name = 'retraction_reason'
        order by table_name
      `);
      expect(retractionColumns).toEqual([
        { table_name: "commercial_evidence" }, { table_name: "discovery_notes" }, { table_name: "value_observations" },
      ]);
    } finally {
      vi.unstubAllEnvs();
      await close();
      await database.drop();
    }
  } finally {
    await rm(legacy, { recursive: true });
  }
});

async function copyLegacyMigrations(legacy: string, through: number) {
  const journal = JSON.parse(await readFile(join(migrations, "meta/_journal.json"), "utf8"));
  journal.entries = journal.entries.filter(({ idx }: { idx: number }) => idx <= through);
  await mkdir(join(legacy, "meta"));
  await writeFile(join(legacy, "meta/_journal.json"), JSON.stringify(journal));
  await Promise.all(journal.entries.map(({ tag }: { tag: string }) =>
    copyFile(join(migrations, `${tag}.sql`), join(legacy, `${tag}.sql`)),
  ));
}

test("0038 adds a viewer without rewriting memberships and the new reader still works on 0037", async () => {
  const journal: { entries: { idx: number; tag: string; when: number }[] } =
    JSON.parse(await readFile(join(migrations, "meta/_journal.json"), "utf8"));
  expect(journal.entries).toHaveLength(fullMigrationCount);
  const latest = journal.entries.at(-1)!;
  expect(latest).toMatchObject(latestMigration);
  const viewerAndLocks = journal.entries.slice(38);
  expect(viewerAndLocks.map(({ tag }) => tag)).toEqual(["0038_merchant_viewer_role", "0039_scoped_membership_lock", "0040_scoped_channel_buyers", "0041_managed_bot_enrollment", "0042_staging_cod_permits", "0043_staging_cod_neon_guard", "0044_private_product_delivery"]);
  const newLedger = await Promise.all(viewerAndLocks.map(async ({ tag, when }) => ({
    hash: createHash("sha256").update(await readFile(join(migrations, `${tag}.sql`), "utf8")).digest("hex"),
    createdAt: String(when),
  })));

  const legacy = await mkdtemp(join(tmpdir(), "nokmel-viewer-upgrade-"));
  try {
    await copyLegacyMigrations(legacy, 37);
    const database = await createDisposableDatabase("viewer_upgrade", legacy);
    const { db, close } = openDatabase(database.url);
    try {
      const fixture = await seedConversationFixture(db);
      const owner = fixture.first.actor.principal;
      const [user] = await db.insert(schema.users).values({
        email: "readonly-migration-fixture@example.test", passwordHash: "fixture",
      }).returning();
      const member = { ...owner, userId: user.id };
      await db.insert(memberships).values({ storeId: fixture.second.storeId, userId: user.id, role: "member" });
      const roles = async () => (await db.execute<{ labels: string[] }>(sql`
        select enum_range(null::membership_role)::text[] as labels
      `))[0].labels;
      expect(await roles()).toEqual(["owner", "member"]);
      expect(await listStoresForMerchant(db, owner)).toMatchObject([{ id: fixture.first.storeId, role: "owner" }]);
      expect(await listStoresForMerchant(db, member)).toMatchObject([{ id: fixture.second.storeId, role: "member" }]);
      await expect(requireMerchantWorkspaceAccess(db, member, fixture.second.storeId, "write"))
        .resolves.toMatchObject({ role: "member" });

      const ledger = () => db.execute<{ hash: string; createdAt: string }>(sql`
        select hash, created_at::text as "createdAt" from drizzle.__drizzle_migrations order by id
      `);
      const priorLedger = await ledger();
      expect(priorLedger).toHaveLength(38);
      const before = await db.execute(sql`select to_jsonb(m) as row from memberships m order by id`);
      await migrateDatabase(database.url, migrations);
      expect(await ledger()).toEqual([...priorLedger, ...newLedger]);
      expect(await roles()).toEqual(["owner", "member", "viewer"]);
      expect(await db.execute(sql`select to_jsonb(m) as row from memberships m order by id`)).toEqual(before);
      expect(await listStoresForMerchant(db, member)).toMatchObject([{ id: fixture.second.storeId, role: "member" }]);

      await db.insert(memberships).values({ storeId: fixture.first.storeId, userId: user.id, role: "viewer" });
      expect(await listStoresForMerchant(db, member)).toEqual(expect.arrayContaining([
        expect.objectContaining({ id: fixture.second.storeId, role: "member" }),
        expect.objectContaining({ id: fixture.first.storeId, role: "viewer" }),
      ]));
      await expect(requireMerchantWorkspaceAccess(db, member, fixture.first.storeId, "read"))
        .resolves.toMatchObject({ role: "viewer" });
      await expect(requireMerchantWorkspaceAccess(db, member, fixture.first.storeId, "write"))
        .rejects.toMatchObject({ code: "forbidden" });
    } finally {
      await close();
      await database.drop();
    }
  } finally {
    await rm(legacy, { recursive: true });
  }
});

test("0030 keeps an active 0029 store and its unconfirmed quote compatible without rewriting orders", async () => {
  const legacy = await mkdtemp(join(tmpdir(), "nokmel-order-intake-"));
  try {
    await copyLegacyMigrations(legacy, 29);
    const database = await createDisposableDatabase("order_intake_upgrade", legacy);
    const { db, close } = openDatabase(database.url);
    try {
      const fixture = await seedConversationFixture(db);
      const storeId = fixture.first.storeId;
      const buyerId = fixture.otherBuyer.buyerId;
      const checkoutKey = randomBytes(18).toString("base64url");
      await db.execute(sql`
        with sku as (
          insert into product_skus (store_id, product_id, code, price_minor, is_default)
          values (${storeId}, ${fixture.product.id}, 'legacy-sku', 3000, true)
          returning id, product_id
        ), stock as (
          insert into inventory (sku_id, store_id, on_hand) select id, ${storeId}, 3 from sku
        ), cart as (
          insert into checkout_carts (store_id, buyer_id, customer_name, customer_phone, address_text, zone_id)
          select store_id, ${buyerId}, customer_name, customer_phone, address_text, zone_id
          from orders where id = ${fixture.order.id} returning *
        ), items as (
          insert into checkout_cart_items (cart_id, sku_id, store_id, quantity)
          select cart.id, sku.id, cart.store_id, 1 from cart cross join sku
        )
        insert into checkout_quotes (store_id, buyer_id, cart_id, cart_revision, version, checkout_key,
          customer_name, customer_phone, address_text, zone_id, shipping_fee_minor, subtotal_minor, total_minor, lines)
        select cart.store_id, cart.buyer_id, cart.id, cart.revision, 1, ${checkoutKey},
          cart.customer_name, cart.customer_phone, cart.address_text, cart.zone_id, 2000, 3000, 5000,
          jsonb_build_array(jsonb_build_object('skuId', sku.id, 'productId', sku.product_id,
            'quantity', 1, 'unitPriceMinor', 3000, 'lineTotalMinor', 3000))
        from cart cross join sku
      `);
      const before = await db.execute(sql`select to_jsonb(o) - 'other_area_selected' as row from orders o where o.id = ${fixture.order.id}`);
      await migrateDatabase(database.url, migrations);
      expect(await db.execute(sql`select to_jsonb(o) - 'other_area_selected' as row from orders o where o.id = ${fixture.order.id}`)).toEqual(before);
      const [state] = await db.execute(sql`
        select s.status, s.order_intake_enabled, s.order_intake_revision, q.order_intake_revision as quote_revision
        from stores s join checkout_quotes q on q.store_id = s.id where q.checkout_key = ${checkoutKey}
      `);
      expect(state).toEqual({ status: "active", order_intake_enabled: true, order_intake_revision: 0, quote_revision: 0 });
      await expect(confirmCheckout(db, { storeId, buyerId }, { checkoutKey, expectedVersion: 1 }))
        .resolves.toMatchObject({ replayed: false, order: { totalMinor: 5000 } });
    } finally {
      vi.unstubAllEnvs();
      await close();
      await database.drop();
    }
  } finally {
    await rm(legacy, { recursive: true });
  }
});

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
      "administrative_audit_events",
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
      "commercial_evidence",
      "conversation_deliveries",
      "conversation_message_sources",
      "conversation_messages",
      "conversation_telegram_bindings",
      "conversation_telegram_challenges",
      "conversation_telegram_messages",
      "conversation_telegram_policies",
      "conversation_telegram_prompts",
      "conversations",
      "discovery_notes",
      "discovery_profiles",
      "founder_mfa_challenges",
      "founder_mfa_factors",
      "founder_recovery_codes",
      "inventory",
      "inventory_reservations",
      "invitation_recipient_proofs",
      "invitations",
      "managed_bot_attempts",
      "managed_bot_enrollments",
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
      "order_delivery_snapshots",
      "order_events",
      "order_lines",
      "order_number_counters",
      "orders",
      "product_delivery_content",
      "product_skus",
      "products",
      "provider_bot_claims",
      "scheduler_leases",
      "sessions",
      "staging_cod_permits",
      "store_shipping_zones",
      "stores",
      "users",
      "value_observations",
    ]);

    const before = await firstConnection.db.execute<{ count: number }>(
      sql`select count(*)::int as count from drizzle.__drizzle_migrations`,
    );
    expect(Number(before[0].count)).toBe(fullMigrationCount);
  } finally {
    await firstConnection.close();
  }

  await migrateDatabase(disposable.url, new URL("../../drizzle", import.meta.url).pathname);

  const connection = openDatabase(disposable.url);
  try {
    const after = await connection.db.execute<{ count: number }>(
      sql`select count(*)::int as count from drizzle.__drizzle_migrations`,
    );
    expect(Number(after[0].count)).toBe(fullMigrationCount);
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
      vi.unstubAllEnvs();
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
      // Keep this older test focused on the legacy, non-conversation contract it guards.
      const legacyColumns = () => db.execute(sql`
        select table_name, column_name, ordinal_position,
               case when table_name in ('products','order_lines') and column_name in ('name_ar','name_en')
                 then 'expected transition' else is_nullable end as is_nullable,
               udt_name, column_default
          from information_schema.columns
          where table_schema = 'public' and table_name not like 'conversation%'
            and table_name <> 'administrative_audit_events'
            and table_name <> 'invitation_recipient_proofs'
            and table_name <> 'provider_bot_claims'
            and table_name not in ('managed_bot_enrollments', 'staging_cod_permits', 'product_delivery_content', 'order_delivery_snapshots')
            and not (table_name = 'categories' and column_name = 'display_position')
            and not (table_name = 'products' and column_name in ('name','description','name_locale','description_locale','automatic_delivery'))
            and not (table_name = 'order_lines' and column_name in ('name','name_locale'))
            and table_name not in ('discovery_profiles', 'discovery_notes', 'value_observations', 'commercial_evidence')
            and table_name not like 'founder_%'
            and not (table_name = 'sessions' and column_name in ('mfa_generation', 'mfa_verified_at'))
            and not (table_name = 'stores' and column_name in (
              'storefront_label_overrides', 'fulfillment_method', 'pickup_instructions_ar',
              'pickup_instructions_en', 'pickup_customer_name_requirement',
              'pickup_customer_phone_requirement', 'quantity_selection_enabled',
              'inventory_tracking_enabled', 'inventory_tracking_reviewed_at',
              'delivery_customer_name_requirement', 'order_intake_enabled', 'order_intake_revision',
              'other_area_shipping_fee_minor', 'automatic_delivery_default'
            ))
            and not (table_name = 'checkout_carts' and column_name in (
              'customer_name_skipped', 'customer_phone_skipped', 'other_area_selected'
            ))
            and not (table_name = 'checkout_quotes' and column_name in (
              'customer_name', 'customer_phone', 'address_text', 'zone_id',
              'zone_name_ar', 'zone_name_en', 'fulfillment_method',
              'pickup_instructions_ar', 'pickup_instructions_en',
              'customer_name_requirement', 'customer_phone_requirement', 'quantity_limit',
              'inventory_tracking', 'order_intake_revision', 'other_area_selected'
            ))
            and not (table_name = 'orders' and column_name in (
              'customer_name', 'customer_phone', 'address_text', 'zone_id',
              'zone_name_ar', 'zone_name_en', 'fulfillment_method',
              'pickup_instructions_ar', 'pickup_instructions_en', 'ready_for_pickup_at',
              'inventory_tracking', 'other_area_selected'
            ))
          order by table_name, ordinal_position
      `);
      const legacyConstraints = () => db.execute(sql`
        select c.relname, con.conname, pg_get_constraintdef(con.oid) as definition
          from pg_constraint con join pg_class c on c.oid = con.conrelid
          join pg_namespace n on n.oid = c.relnamespace
          where n.nspname = 'public' and c.relname not like 'conversation%'
            and c.relname <> 'administrative_audit_events'
            and c.relname <> 'invitation_recipient_proofs'
            and c.relname <> 'provider_bot_claims'
            and c.relname not in ('managed_bot_enrollments', 'staging_cod_permits', 'product_delivery_content', 'order_delivery_snapshots')
            and c.relname not in ('discovery_profiles', 'discovery_notes', 'value_observations', 'commercial_evidence')
            and c.relname not like 'founder_%'
            and not (c.relname = 'products' and con.conname in ('products_original_name_valid','products_original_description_valid',
              'products_has_readable_name','products_name_ar_not_null','products_name_en_not_null'))
            and not (c.relname = 'order_lines' and con.conname in ('order_lines_product_name_snapshot',
              'order_lines_name_ar_not_null','order_lines_name_en_not_null'))
            and con.conname not in ('order_lines_id_store_unique', 'products_automatic_delivery_not_null', 'stores_automatic_delivery_default_not_null',
              'notification_intents_order_kind_unique', 'notification_intents_delivery_payload')
            and con.conname <> 'sessions_mfa_evidence_pair'
            and con.conname not like 'stores_storefront_label_overrides%'
            and con.conname <> 'checkout_quotes_quantity_limit_range'
            and con.conname !~ '^(stores|checkout_quotes)_order_intake_'
            and con.conname !~ '^(checkout_carts|checkout_quotes|orders)_other_area_zone$'
            and con.conname <> 'stores_other_area_fee_nonnegative'
            and con.conname !~ '^(orders|checkout_quotes)_(customer_name|customer_phone|address_text|zone_id|zone_name_ar|zone_name_en|fulfillment_method|pickup_instructions_ar|pickup_instructions_en|customer_name_requirement|customer_phone_requirement|quantity_limit|inventory_tracking)_not_null$'
            and con.conname !~ '^checkout_carts_customer_(name|phone)_skipped_not_null$'
            and con.conname !~ '^(checkout_carts|checkout_quotes|orders)_other_area_selected_not_null$'
            and con.conname !~ '^stores_(fulfillment_method|pickup_instructions_ar|pickup_instructions_en|pickup_customer_name_requirement|pickup_customer_phone_requirement|quantity_selection_enabled|inventory_tracking_enabled|delivery_customer_name_requirement)_not_null$'
          order by c.relname, con.conname
      `);
      const [columns, constraints] = await Promise.all([legacyColumns(), legacyConstraints()]);
      await migrateDatabase(database.url, migrations);
      await migrateDatabase(database.url, migrations);
      expect(await legacyColumns()).toEqual(columns);
      expect(await legacyConstraints()).toEqual(constraints);
      expect(await db.select().from(orders)).toEqual([
        expect.objectContaining({
          id: fixture.order.id,
          orderNumber: "1042",
          totalMinor: 5000,
          fulfillmentMethod: "delivery",
          paymentStatus: "cod_pending",
        }),
      ]);
      expect(await db.select().from(notificationIntents)).toEqual([intent]);
      expect(await openOrReuseAndAppend(db, {
        storeId: fixture.first.storeId, actor: fixture.buyer, source: conversationSource(),
        route: { kind: "unavailable" }, context: { kind: "order", id: fixture.order.id }, text: "Fixture question",
      })).toMatchObject({ message: { seq: 1 } });
      // The old migration set sees a newer record and does not roll it back.
      await migrateDatabase(database.url, legacy);
      expect(await db.select().from(orders)).toEqual([
        expect.objectContaining({
          id: fixture.order.id,
          orderNumber: "1042",
          totalMinor: 5000,
          fulfillmentMethod: "delivery",
        }),
      ]);
      expect(await db.select().from(notificationIntents)).toEqual([intent]);
    } finally {
      vi.unstubAllEnvs();
      await close();
      await database.drop();
    }
  } finally {
    await rm(legacy, { recursive: true });
  }
});

test("0022 upgrades populated 0021 stores with empty label overrides and keeps existing settings", async () => {
  const legacy = await mkdtemp(join(tmpdir(), "nokmel-storefront-labels-upgrade-"));
  try {
    await copyLegacyMigrations(legacy, 21);
    const database = await createDisposableDatabase("storefront_labels_upgrade", legacy);
    const { db, close } = openDatabase(database.url);
    try {
      await db.execute(sql`
        with owner as (
          insert into users (email, password_hash) values ('labels-legacy@example.test', 'fixture') returning id
        )
        insert into stores (
          name, name_ar, name_en, greeting_ar, greeting_en, support_phone,
          storefront_order, hidden_storefront_entries, settings_revision, created_by
        )
        select
          'Legacy store', 'متجر قديم', 'Legacy store', 'أهلًا', 'Welcome', '+201000000001',
          array['products','cart','offers','categories','contact','search','orders','locale'],
          array['offers'], 7, id
        from owner
      `);
      await migrateDatabase(database.url, migrations);
      await migrateDatabase(database.url, migrations);
      const [row] = await db.execute(sql`
        select name, storefront_order, hidden_storefront_entries, settings_revision,
          storefront_label_overrides
        from stores
      `);
      expect(row).toEqual({
        name: "Legacy store",
        storefront_order: ["products", "cart", "offers", "categories", "contact", "search", "orders", "locale"],
        hidden_storefront_entries: ["offers"],
        settings_revision: 7,
        storefront_label_overrides: {},
      });
    } finally {
      vi.unstubAllEnvs();
      await close();
      await database.drop();
    }
  } finally {
    await rm(legacy, { recursive: true });
  }
});

test("0023 upgrades populated 0022 checkout and orders with delivery defaults readable by the deployed code", async () => {
  const legacy = await mkdtemp(join(tmpdir(), "nokmel-pickup-upgrade-"));
  try {
    await copyLegacyMigrations(legacy, 22);
    const database = await createDisposableDatabase("pickup_upgrade", legacy);
    const { db, close } = openDatabase(database.url);
    try {
      const fixture = await seedConversationFixture(db);
      await migrateDatabase(database.url, migrations);
      await migrateDatabase(database.url, migrations);

      const [orderDefaults] = await db.execute<{
        fulfillment_method: string;
        pickup_instructions_ar: string;
        pickup_instructions_en: string;
        ready_for_pickup_at: Date | null;
      }>(sql`
        select fulfillment_method, pickup_instructions_ar, pickup_instructions_en,
          ready_for_pickup_at
        from orders where id = ${fixture.order.id}
      `);
      expect(orderDefaults).toEqual({
        fulfillment_method: "delivery",
        pickup_instructions_ar: "",
        pickup_instructions_en: "",
        ready_for_pickup_at: null,
      });
      const [quoteDefaults] = await db.execute<{
        fulfillment_method: string;
        customer_name_requirement: string;
        customer_phone_requirement: string;
        quantity_limit: number;
        address_text: string;
      }>(sql`
        select q.fulfillment_method, q.customer_name_requirement,
          q.customer_phone_requirement, q.quantity_limit, q.address_text
        from checkout_quotes q join orders o on o.quote_id = q.id
        where o.id = ${fixture.order.id}
      `);
      expect(quoteDefaults).toEqual({
        fulfillment_method: "delivery",
        customer_name_requirement: "required",
        customer_phone_requirement: "required",
        quantity_limit: 99,
        address_text: "Private street",
      });
      const [storeDefaults] = await db.execute<{
        fulfillment_method: string;
        quantity_selection_enabled: boolean;
      }>(sql`
        select fulfillment_method, quantity_selection_enabled
        from stores where id = ${fixture.first.storeId}
      `);
      expect(storeDefaults).toEqual({
        fulfillment_method: "delivery",
        quantity_selection_enabled: true,
      });

      // The currently deployed revision does not know the new columns. Its
      // legacy insert and read paths must keep working against the migrated DB.
      const [scope] = await db.execute<{
        quote_id: string;
        cart_id: string;
        store_id: string;
        buyer_id: string;
        zone_id: string;
        zone_name_ar: string;
        zone_name_en: string;
      }>(sql`
        select q.id as quote_id, q.cart_id, q.store_id, q.buyer_id, q.zone_id,
          q.zone_name_ar, q.zone_name_en
        from checkout_quotes q where q.id = (
          select quote_id from orders where id = ${fixture.order.id}
        )
      `);
      const [legacyOrder] = await db.execute<{ id: string }>(sql`
        insert into orders
          (store_id, buyer_id, order_number, customer_name, customer_phone,
           address_text, zone_id, zone_name_ar, zone_name_en, shipping_fee_minor,
           subtotal_minor, total_minor, quote_id, quote_version, checkout_key)
        values (${scope.store_id}, ${scope.buyer_id}, '1043', 'Legacy Buyer',
          '+201000000002', 'Old address, Cairo', ${scope.zone_id},
          ${scope.zone_name_ar}, ${scope.zone_name_en}, 2000, 3000, 5000,
          ${scope.quote_id}, 1, ${randomUUID()})
        returning id
      `);
      const [legacyRead] = await db.execute<{
        order_number: string;
        fulfillment_status: string;
        payment_status: string;
      }>(sql`
        select order_number, fulfillment_status, payment_status
        from orders where id = ${legacyOrder.id}
      `);
      expect(legacyRead).toEqual({
        order_number: "1043",
        fulfillment_status: "pending",
        payment_status: "cod_pending",
      });
      await db.execute(sql`
        update orders set fulfillment_status = 'accepted', revision = revision + 1
        where id = ${legacyOrder.id}
      `);
      expect(await db.select().from(orders)).toHaveLength(2);
    } finally {
      vi.unstubAllEnvs();
      await close();
      await database.drop();
    }
  } finally {
    await rm(legacy, { recursive: true });
  }
});

test("0024 upgrades populated 0023 stores, quotes and orders with tracking enabled and keeps legacy writes readable", async () => {
  const legacy = await mkdtemp(join(tmpdir(), "nokmel-inventory-tracking-upgrade-"));
  try {
    await copyLegacyMigrations(legacy, 23);
    const database = await createDisposableDatabase("inventory_tracking_upgrade", legacy);
    const { db, close } = openDatabase(database.url);
    try {
      const fixture = await seedConversationFixture(db);
      await migrateDatabase(database.url, migrations);
      await migrateDatabase(database.url, migrations);

      const [storeDefaults] = await db.execute<{
        inventory_tracking_enabled: boolean;
        inventory_tracking_reviewed_at: Date | null;
      }>(sql`
        select inventory_tracking_enabled, inventory_tracking_reviewed_at
        from stores where id = ${fixture.first.storeId}
      `);
      expect(storeDefaults).toEqual({
        inventory_tracking_enabled: true,
        inventory_tracking_reviewed_at: null,
      });

      const [quoteDefaults] = await db.execute<{ inventory_tracking: boolean }>(sql`
        select q.inventory_tracking
        from checkout_quotes q join orders o on o.quote_id = q.id
        where o.id = ${fixture.order.id}
      `);
      expect(quoteDefaults).toEqual({ inventory_tracking: true });

      const [orderDefaults] = await db.execute<{
        id: string;
        inventory_tracking: boolean;
      }>(sql`
        select id, inventory_tracking from orders where id = ${fixture.order.id}
      `);
      expect(orderDefaults).toEqual({
        id: fixture.order.id,
        inventory_tracking: true,
      });

      // The application revision deployed before 0024 does not know the new
      // columns. Its inserts must still receive the tracked default and its
      // reads must keep working against the migrated database.
      const [scope] = await db.execute<{
        quote_id: string;
        cart_id: string;
        store_id: string;
        buyer_id: string;
        zone_id: string;
        zone_name_ar: string;
        zone_name_en: string;
      }>(sql`
        select q.id as quote_id, q.cart_id, q.store_id, q.buyer_id, q.zone_id,
          q.zone_name_ar, q.zone_name_en
        from checkout_quotes q where q.id = (
          select quote_id from orders where id = ${fixture.order.id}
        )
      `);
      const [legacyOrder] = await db.execute<{
        id: string;
        inventory_tracking: boolean;
      }>(sql`
        insert into orders
          (store_id, buyer_id, order_number, customer_name, customer_phone,
           address_text, zone_id, zone_name_ar, zone_name_en, shipping_fee_minor,
           subtotal_minor, total_minor, quote_id, quote_version, checkout_key)
        values (${scope.store_id}, ${scope.buyer_id}, '1044', 'Legacy Buyer',
          '+201000000003', 'Old address, Cairo', ${scope.zone_id},
          ${scope.zone_name_ar}, ${scope.zone_name_en}, 2000, 3000, 5000,
          ${scope.quote_id}, 1, ${randomUUID()})
        returning id, inventory_tracking
      `);
      expect(legacyOrder.inventory_tracking).toBe(true);
      await db.execute(sql`
        update orders set fulfillment_status = 'accepted', revision = revision + 1
        where id = ${legacyOrder.id}
      `);
      expect(await db.select().from(orders)).toHaveLength(2);
    } finally {
      vi.unstubAllEnvs();
      await close();
      await database.drop();
    }
  } finally {
    await rm(legacy, { recursive: true });
  }
});

test("0025 upgrades populated 0024 stores with delivery name required and keeps legacy writes readable", async () => {
  const legacy = await mkdtemp(join(tmpdir(), "nokmel-delivery-name-upgrade-"));
  try {
    await copyLegacyMigrations(legacy, 24);
    const database = await createDisposableDatabase("delivery_name_upgrade", legacy);
    const { db, close } = openDatabase(database.url);
    try {
      const fixture = await seedConversationFixture(db);
      await migrateDatabase(database.url, migrations);
      await migrateDatabase(database.url, migrations);

      const [storeDefaults] = await db.execute<{
        delivery_customer_name_requirement: string;
      }>(sql`
        select delivery_customer_name_requirement
        from stores where id = ${fixture.first.storeId}
      `);
      expect(storeDefaults).toEqual({
        delivery_customer_name_requirement: "required",
      });

      const [existingOrder] = await db.execute<{
        customer_name: string;
        fulfillment_method: string;
      }>(sql`
        select customer_name, fulfillment_method
        from orders where id = ${fixture.order.id}
      `);
      expect(existingOrder).toEqual({
        customer_name: "Fixture name",
        fulfillment_method: "delivery",
      });

      await db.execute(sql`
        update stores set delivery_customer_name_requirement = 'hidden'
        where id = ${fixture.first.storeId}
      `);
      const [hidden] = await db.execute<{
        delivery_customer_name_requirement: string;
      }>(sql`
        select delivery_customer_name_requirement
        from stores where id = ${fixture.first.storeId}
      `);
      expect(hidden.delivery_customer_name_requirement).toBe("hidden");

      // The application revision deployed before 0025 does not know the new
      // column. Its store insert must receive the required default and its
      // updates must keep working against the migrated database.
      const [legacyStore] = await db.execute<{
        id: string;
        delivery_customer_name_requirement: string;
      }>(sql`
        insert into stores (name, created_by, settings_revision)
        values ('Legacy delivery store', ${fixture.first.user.id}, 3)
        returning id, delivery_customer_name_requirement
      `);
      expect(legacyStore.delivery_customer_name_requirement).toBe("required");
      await db.execute(sql`
        update stores set name = 'Legacy delivery store renamed', settings_revision = 4
        where id = ${legacyStore.id}
      `);
      const [legacyRead] = await db.execute<{
        name: string;
        settings_revision: number;
        delivery_customer_name_requirement: string;
      }>(sql`
        select name, settings_revision, delivery_customer_name_requirement
        from stores where id = ${legacyStore.id}
      `);
      expect(legacyRead).toEqual({
        name: "Legacy delivery store renamed",
        settings_revision: 4,
        delivery_customer_name_requirement: "required",
      });
    } finally {
      vi.unstubAllEnvs();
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
      vi.unstubAllEnvs();
      await close();
      await database.drop();
    }
  } finally {
    await rm(legacy, { recursive: true });
  }
});

test("0026 upgrades populated 0025 without backfilling audit or changing legacy rows and writes", async () => {
  const legacy = await mkdtemp(join(tmpdir(), "nokmel-administrative-audit-upgrade-"));
  try {
    await copyLegacyMigrations(legacy, 25);
    const database = await createDisposableDatabase("audit_upgrade", legacy);
    const { db, close } = openDatabase(database.url);
    try {
      const fixture = await seedConversationFixture(db);
      const legacyRows = () => db.execute(sql`
        select to_jsonb(s) - 'order_intake_enabled' - 'order_intake_revision' - 'other_area_shipping_fee_minor' - 'automatic_delivery_default' as store,
               to_jsonb(o) - 'other_area_selected' as "order"
        from stores s join orders o on o.store_id = s.id
        where o.id = ${fixture.order.id}
      `);
      const before = await legacyRows();
      expect(before).toHaveLength(1);
      await migrateDatabase(database.url, migrations);
      await migrateDatabase(database.url, legacy);
      expect(await legacyRows()).toEqual(before);
      const [ledger] = await db.execute(sql`select count(*)::int from drizzle.__drizzle_migrations`);
      expect(ledger).toEqual({ count: fullMigrationCount });
      const [updated] = await db.execute(sql`
        update stores set name = 'Legacy writer' where id = ${fixture.first.storeId}
        returning name, delivery_customer_name_requirement
      `);
      expect(updated).toEqual({ name: "Legacy writer", delivery_customer_name_requirement: "required" });
      expect(await db.execute(sql`select id from administrative_audit_events`)).toHaveLength(0);
    } finally {
      vi.unstubAllEnvs();
      await close();
      await database.drop();
    }
  } finally {
    await rm(legacy, { recursive: true });
  }
});

test("0027 upgrades populated 0026, preserving merchant sessions without granting legacy founder access", async () => {
  const legacy = await mkdtemp(join(tmpdir(), "nokmel-founder-mfa-upgrade-"));
  try {
    await copyLegacyMigrations(legacy, 26);
    const database = await createDisposableDatabase("founder_mfa_upgrade", legacy);
    const { db, close } = openDatabase(database.url);
    try {
      const founderToken = generateOpaqueToken();
      const merchantToken = generateOpaqueToken();
      const insertLegacySession = (email: string, admin: boolean, token: string) => db.execute(sql`
        with account as (
          insert into users (email, password_hash, is_platform_admin)
          values (${email}, 'synthetic', ${admin}) returning id
        )
        insert into sessions (user_id, token_hash, csrf_token_hash, expires_at)
        select id, ${hashToken(token)}, 'synthetic', clock_timestamp() + interval '1 hour' from account
      `);
      await insertLegacySession("legacy-founder@example.test", true, founderToken);
      await insertLegacySession("legacy-merchant@example.test", false, merchantToken);
      await migrateDatabase(database.url, migrations);
      await migrateDatabase(database.url, migrations);
      await insertLegacySession("old-app-merchant@example.test", false, generateOpaqueToken());
      expect(await authenticateSession(db, founderToken)).toBeNull();
      expect(await authenticateSession(db, merchantToken)).toMatchObject({ isPlatformAdmin: false });
      expect(await db.execute(sql`select id from sessions where mfa_generation is null and mfa_verified_at is null`))
        .toHaveLength(3);
      expect(await db.execute(sql`select user_id from founder_mfa_factors`)).toHaveLength(0);
      expect(await db.execute(sql`select id from administrative_audit_events`)).toHaveLength(0);
    } finally {
      vi.unstubAllEnvs();
      await close();
      await database.drop();
    }
  } finally {
    await rm(legacy, { recursive: true });
  }
});

test("0028 upgrades populated 0027 and preserves login and recovery challenges", async () => {
  const legacy = await mkdtemp(join(tmpdir(), "nokmel-founder-activation-upgrade-"));
  try {
    await copyLegacyMigrations(legacy, 27);
    const database = await createDisposableDatabase("founder_activation_upgrade", legacy);
    const { db, close } = openDatabase(database.url);
    try {
      await db.execute(sql`
        with account as (
          insert into users (email, password_hash, is_platform_admin)
          values ('founder@example.test', 'synthetic', true) returning id
        )
        insert into founder_mfa_challenges
          (token_hash, user_id, purpose, generation, preauth_hash, password_binding, return_path, expires_at)
        select v.purpose, account.id, v.purpose, v.generation, 'synthetic', 'synthetic', '/en/admin',
          clock_timestamp() + interval '5 minutes'
        from account cross join (values ('login', null::uuid), ('enrollment', gen_random_uuid())) as v(purpose, generation)
      `);
      const original = await db.execute(sql`select * from founder_mfa_challenges order by purpose`);
      await migrateDatabase(database.url, migrations);
      const upgraded = await db.execute(sql`select * from founder_mfa_challenges order by purpose`);
      expect(Array.from(upgraded)).toEqual(Array.from(original, (row) => ({ ...row, encrypted_seed: null })));
    } finally {
      vi.unstubAllEnvs();
      await close();
      await database.drop();
    }
  } finally {
    await rm(legacy, { recursive: true });
  }
});

test("0029 lets a founder add proof without changing a historical invitation or redisclosing its link", async () => {
  const legacy = await mkdtemp(join(tmpdir(), "nokmel-invitation-upgrade-"));
  try {
    await copyLegacyMigrations(legacy, 28);
    const database = await createDisposableDatabase("invitation_upgrade", legacy);
    const { db, close } = openDatabase(database.url);
    try {
      const password = randomBytes(24).toString("hex");
      const founder = await bootstrapFirstAdmin(db, { email: "invitation-founder@example.test", password });
      const { principal } = await seedVerifiedFounder(db, founder);
      // Write only the columns available to the legacy binary.
      const [store] = await db.execute<{ id: string }>(sql`
        insert into stores (name, created_by) values ('Historical', ${founder.id}) returning id
      `);
      const token = generateOpaqueToken();
      const email = "legacy-invite@example.test";
      const operationKey = randomUUID();
      const [original] = await db.execute<{ id: string }>(sql`
        insert into invitations (store_id, email, role, token_hash, created_by, created_at, expires_at)
        values (${store.id}, ${email}, 'owner', ${hashToken(token)}, ${founder.id}, now(), now() + interval '72 hours')
        returning *
      `);
      await db.execute(sql`
        insert into operation_keys (actor_user_id, operation, key, result)
        values (${founder.id}, 'invitation.issue', ${operationKey}, jsonb_build_object('invitationId', ${original.id}::text))
      `);
      await migrateDatabase(database.url, migrations);
      await migrateDatabase(database.url, migrations);
      await expect(acceptInvitation(db, { token, verificationCode: undefined, password }))
        .rejects.toMatchObject({ code: "invitation_proof_unavailable" });

      const input = { storeId: store.id, invitationId: original.id, operationKey: randomUUID() };
      const prepared = await prepareInvitationRecipient(db, principal, input);
      expect(prepared).toMatchObject({ token: null, verificationCode: expect.stringMatching(/^[a-f0-9]{32}$/) });
      expect(await prepareInvitationRecipient(db, principal, input))
        .toMatchObject({ token: null, verificationCode: null, replayed: true });
      const [unchanged] = await db.execute(sql`select * from invitations where id = ${original.id}`);
      expect(unchanged).toEqual(original);
      const replayed = await issueInvitation(db, principal, { storeId: store.id, email, role: "owner", operationKey });
      expect(replayed).toMatchObject({ invitation: { id: original.id }, token: null, verificationCode: null, replayed: true });
      expect(await acceptInvitation(db, { token, verificationCode: prepared.verificationCode, password }))
        .toMatchObject({ user: { email }, newAccount: true });
    } finally {
      vi.unstubAllEnvs();
      await close();
      await database.drop();
    }
  } finally {
    await rm(legacy, { recursive: true });
  }
});

test("0032 upgrades populated 0031 safely across widget/non-widget storefronts and merchant bots with exact recovery vs quarantine", async () => {
  const legacy = await mkdtemp(join(tmpdir(), "nokmel-claims-upgrade-"));
  try {
    await copyLegacyMigrations(legacy, 31);
    const database = await createDisposableDatabase("claims_upgrade", legacy);
    const { db, close } = openDatabase(database.url);
    try {
      vi.stubEnv("APP_ORIGIN", "https://nokmel.test");
      vi.stubEnv("TELEGRAM_WEBHOOK_ORIGIN", "https://telegram.nokmel.test");
      vi.stubEnv("CHANNEL_SECRET_KEY", Buffer.alloc(32, 7).toString("base64"));
      vi.stubEnv("TELEGRAM_MANAGED_BOTS_ENABLED", "true");
      vi.stubEnv("NOKMEL_DEPLOYMENT_ENV", "test");
      vi.stubEnv("NOKMEL_TEST_STOREFRONT_MANAGER_USERNAME", "fixturestore_bot");
      vi.stubEnv("NOKMEL_TEST_MERCHANT_MANAGER_USERNAME", "fixturemerchant_bot");
      vi.stubEnv("NOKMEL_TEST_STOREFRONT_MANAGER_ID", "10001");
      vi.stubEnv("NOKMEL_TEST_MERCHANT_MANAGER_ID", "10002");
      vi.stubEnv("NOKMEL_TEST_STOREFRONT_MANAGER_TOKEN", `10001:${"A".repeat(35)}`);
      vi.stubEnv("NOKMEL_TEST_MERCHANT_MANAGER_TOKEN", `10002:${"B".repeat(35)}`);
      vi.stubEnv("NOKMEL_TEST_STOREFRONT_MANAGER_WEBHOOK_SECRET", "S".repeat(43));
      vi.stubEnv("NOKMEL_TEST_MERCHANT_MANAGER_WEBHOOK_SECRET", "M".repeat(43));

      const fixture = await seedConversationFixture(db);
      const ownerPrincipal = {
        userId: fixture.first.user.id,
        email: fixture.first.user.email,
        sessionId: randomUUID(),
        isPlatformAdmin: false,
        csrfTokenHash: "fixture",
        sessionExpiresAt: new Date(Date.now() + 3_600_000),
      };

      // Seed realistic legacy managed storefront (active, encrypted secret) and merchant (active + linking).
      const sfBotId = "81101";
      const sfSecret = randomBytes(32).toString("base64url");
      const sfSecretHash = hashChannelSecret(sfSecret);
      const sfWebhookUrl = `https://telegram.nokmel.test/api/channels/telegram/${fixture.first.storeBot.id}/webhook`;
      await db.execute(sql`
        update channel_connections
        set bot_token_ciphertext = ${encryptChannelSecret(`${sfBotId}:${"C".repeat(35)}`)},
            bot_username = 'legacy_sf_bot',
            webhook_url = ${sfWebhookUrl},
            webhook_secret_hash = ${sfSecretHash},
            webhook_secret_ciphertext = ${encryptChannelSecret(sfSecret)},
            provider_verified_at = now()
        where id = ${fixture.first.storeBot.id}
      `);
      await db.insert(managedBotAttempts).values({
        storeId: fixture.first.storeId,
        ownerId: fixture.first.user.id,
        purpose: "storefront",
        managerBotId: "10001",
        suggestedUsername: "nks_legacy01_bot",
        challengeHash: hashChannelSecret("legacy-sf-challenge"),
        telegramUserId: "42",
        childBotId: sfBotId,
        createdAt: new Date(),
        expiresAt: new Date(Date.now() + 60_000),
        provisionedAt: new Date(),
      });

      const mBotId = fixture.first.merchantBot.providerBotId!;
      const mSecret = randomBytes(32).toString("base64url");
      const mSecretHash = hashChannelSecret(mSecret);
      const mWebhookUrl = `https://telegram.nokmel.test/api/channels/notification/telegram/${fixture.first.merchantBot.id}/webhook`;
      await db.execute(sql`
        update notification_bots
        set bot_token_ciphertext = ${encryptChannelSecret(`${mBotId}:${"C".repeat(35)}`)},
            bot_username = 'legacy_m_bot',
            webhook_url = ${mWebhookUrl},
            webhook_secret_hash = ${mSecretHash},
            webhook_secret_ciphertext = ${encryptChannelSecret(mSecret)},
            provider_verified_at = now()
        where id = ${fixture.first.merchantBot.id}
      `);
      await db.insert(managedBotAttempts).values({
        storeId: fixture.first.storeId,
        ownerId: fixture.first.user.id,
        purpose: "merchant",
        managerBotId: "10002",
        suggestedUsername: "nkm_legacy01_bot",
        challengeHash: hashChannelSecret("legacy-m-challenge"),
        telegramUserId: "42",
        childBotId: mBotId,
        createdAt: new Date(),
        expiresAt: new Date(Date.now() + 60_000),
        provisionedAt: new Date(),
      });

      // Seed a legacy interrupted linking managed merchant bot whose attempt expired before confirmation.
      const [linkingMerchantStore] = await db.execute<{ id: string }>(sql`
        insert into stores (name, created_by)
        values ('Legacy Linking Merchant Store', ${fixture.first.user.id})
        returning id
      `);
      await db.insert(memberships).values({
        storeId: linkingMerchantStore.id,
        userId: fixture.first.user.id,
        role: "owner",
      });
      const lmBotId = "81198";
      const lmSecret = randomBytes(32).toString("base64url");
      const lmRowId = randomUUID();
      const lmUrl = `https://telegram.nokmel.test/api/channels/notification/telegram/${lmRowId}/webhook`;
      const [lmAttempt] = await db.insert(managedBotAttempts).values({
        storeId: linkingMerchantStore.id,
        ownerId: fixture.first.user.id,
        purpose: "merchant",
        managerBotId: "10002",
        suggestedUsername: "nkm_recover98_bot",
        challengeHash: hashChannelSecret("legacy-lm-challenge"),
        telegramUserId: "42",
        childBotId: lmBotId,
        createdAt: new Date(Date.now() - 30 * 60_000),
        expiresAt: new Date(Date.now() - 10 * 60_000),
        provisionedAt: null,
      }).returning();
      await db.insert(notificationBots).values({
        id: lmRowId,
        storeId: linkingMerchantStore.id,
        provider: "telegram",
        status: "linking",
        generation: 1,
        providerBotId: lmBotId,
        botUsername: "nkm_recover98_bot",
        botTokenCiphertext: encryptChannelSecret(`${lmBotId}:${"C".repeat(35)}`),
        webhookUrl: lmUrl,
        webhookSecretHash: hashChannelSecret(lmSecret),
        webhookSecretCiphertext: encryptChannelSecret(lmSecret),
        createdByUserId: fixture.first.user.id,
        providerVerifiedAt: null,
      });

      await migrateDatabase(database.url, migrations);
      await migrateDatabase(database.url, migrations);
      // The old schema had no enrollment table. Explicitly authorize these
      // migration fixtures so the lifecycle recovery assertions below exercise
      // an approved store rather than silently bypassing the new boundary.
      const enrollmentNow = new Date();
      await db.insert(managedBotEnrollments).values([
        {
          storeId: fixture.first.storeId,
          ownerId: fixture.first.user.id,
          telegramUserId: "42",
          status: "active",
          approvedBy: fixture.first.user.id,
          approvedAt: enrollmentNow,
          reviewedAt: enrollmentNow,
        },
        {
          storeId: linkingMerchantStore.id,
          ownerId: fixture.first.user.id,
          telegramUserId: "42",
          status: "active",
          approvedBy: fixture.first.user.id,
          approvedAt: enrollmentNow,
          reviewedAt: enrollmentNow,
        },
      ]);

      const claims = await db.select().from(providerBotClaims);
      const sfClaim = claims.find((c) => c.providerBotId === sfBotId);
      const merchantClaim = claims.find((c) => c.providerBotId === mBotId);
      const linkingMerchantClaim = claims.find((c) => c.providerBotId === lmBotId);

      // Legacy storefront MUST NOT guess allow_widget_queries=false: stay quarantined as unknown config.
      expect(sfClaim).toMatchObject({
        role: "storefront",
        phase: "uncertain",
        allowWidgetQueries: null,
        configFingerprint: null,
        unresolvedExternalEffect: true,
        lastErrorCode: "legacy_storefront_widget_unknown",
        storeId: fixture.first.storeId,
      });

      // Legacy merchant bots have evidenced allow_widget_queries=false and exact config_fingerprint.
      expect(merchantClaim).toMatchObject({
        role: "merchant",
        phase: "completed",
        allowWidgetQueries: false,
        unresolvedExternalEffect: true,
        storeId: fixture.first.storeId,
      });
      expect(merchantClaim?.configFingerprint).toBe(
        webhookConfigFingerprint({
          role: "merchant",
          storeId: fixture.first.storeId,
          targetRowId: fixture.first.merchantBot.id,
          webhookUrl: mWebhookUrl,
          webhookSecretHash: mSecretHash,
          allowWidgetQueries: false,
        }),
      );
      expect(linkingMerchantClaim).toMatchObject({
        role: "merchant",
        phase: "uncertain",
        allowWidgetQueries: false,
        unresolvedExternalEffect: true,
        storeId: linkingMerchantStore.id,
        targetRowId: lmRowId,
      });

      const statefulWebhooks = new Map<
        string,
        { url: string; secretToken: string; allowWidgetQueries: boolean }
      >();
      const fakeProvider: TelegramProvider = {
        ...createTelegramProvider(),
        getMe: vi.fn(async ({ token }) => ({
          id: token.split(":")[0] ?? "",
          username: "reclaimed_bot",
        })),
        getWebhookUrl: vi.fn(async () => ""),
        setWebhook: vi.fn(async (input) => {
          statefulWebhooks.set(input.token.split(":")[0]!, {
            url: input.url,
            secretToken: input.secretToken,
            allowWidgetQueries: Boolean(input.allowWidgetQueries),
          });
        }),
        sendMessage: vi.fn(async () => ({ messageId: 101 })),
      };
      const fakeManagerProvider: TelegramManagerProvider = {
        setManagerWebhook: vi.fn(async () => undefined),
        requestManagedBot: vi.fn(async () => ({ messageId: 1 })),
        restrictManagedBotToOwner: vi.fn(async () => undefined),
        getManagedBotToken: vi.fn(async ({ botId }) => `${botId}:${"D".repeat(35)}`),
      };

      // 1) Existing legacy storefront ingress STILL works even though claim is quarantined!
      const ingressOutcome = await handleTelegramWebhook(db, {
        connectionId: fixture.first.storeBot.id,
        secretHeader: sfSecret,
        rawBody: Buffer.from(JSON.stringify({ update_id: 7001 })),
        provider: fakeProvider,
        appOrigin: "https://nokmel.test",
      });
      expect(ingressOutcome).toBe("ignored");

      // 2) Unknown-config legacy storefront rejects managed refresh under BOTH widget=false and widget=true!
      for (const widgetFlag of ["false", "true"] as const) {
        vi.stubEnv("TELEGRAM_QUANTITY_WIDGET_ENABLED", widgetFlag);
        await expect(
          handleManagedBotWebhook(db, {
            purpose: "storefront",
            secretHeader: "S".repeat(43),
            rawBody: Buffer.from(
              JSON.stringify({
                update_id: widgetFlag === "false" ? 7002 : 7003,
                managed_bot: { user: { id: 42, is_bot: false }, bot: { id: Number(sfBotId), is_bot: true } },
              }),
            ),
            provider: fakeProvider,
            managerProvider: fakeManagerProvider,
          }),
        ).rejects.toMatchObject({ status: 409 });
      }
      expect(fakeProvider.setWebhook).not.toHaveBeenCalled();

      // 3) Approved legacy merchant bot managed refresh succeeds, preserving exact secret and sticky uncertainty!
      await expect(
        handleManagedBotWebhook(db, {
          purpose: "merchant",
          secretHeader: "M".repeat(43),
          rawBody: Buffer.from(
            JSON.stringify({
              update_id: 7004,
              managed_bot: { user: { id: 42, is_bot: false }, bot: { id: Number(mBotId), is_bot: true } },
            }),
          ),
          provider: fakeProvider,
          managerProvider: fakeManagerProvider,
        }),
      ).resolves.toBeUndefined();
      expect(statefulWebhooks.get(mBotId)).toEqual({
        url: mWebhookUrl,
        secretToken: mSecret,
        allowWidgetQueries: false,
      });
      const [refreshedMerchantClaim] = await db
        .select()
        .from(providerBotClaims)
        .where(eq(providerBotClaims.providerBotId, mBotId));
      expect(refreshedMerchantClaim).toMatchObject({
        phase: "completed",
        unresolvedExternalEffect: true,
      });

      // 4) Incompatible config: rotateNotificationBot (fresh secret) on sticky legacy merchant bot fails closed!
      await expect(
        rotateNotificationBot(db, ownerPrincipal, {
          storeId: fixture.first.storeId,
          botToken: `${mBotId}:${"D".repeat(35)}`,
          operationKey: randomUUID(),
          appOrigin: "https://telegram.nokmel.test",
          provider: fakeProvider,
        }),
      ).rejects.toMatchObject({ code: "notification_bot_taken", status: 409 });

      // 5) Exact-config same-bot recovery via provisionManagedBot on linking legacy merchant bot SUCCEEDS
      // without rotating secret, preserving sticky unresolved_external_effect = true.
      const recovered = await provisionManagedBot(db, {
        storeId: linkingMerchantStore.id,
        owner: ownerPrincipal,
        purpose: "merchant",
        attemptId: lmAttempt.id,
        provider: fakeProvider,
        managerProvider: fakeManagerProvider,
      });
      expect(recovered?.deepLink).toContain("https://t.me/reclaimed_bot?start=");
      expect(statefulWebhooks.get(lmBotId)).toEqual({
        url: lmUrl,
        secretToken: lmSecret,
        allowWidgetQueries: false,
      });
      const [recoveredLmBot] = await db
        .select()
        .from(notificationBots)
        .where(eq(notificationBots.id, lmRowId));
      expect(notificationBotWebhookSecret(recoveredLmBot!)).toBe(lmSecret);

      // 6) Proven exact-config storefronts with widget disabled (false) AND enabled (true) refresh and recover cleanly,
      // while flipped widget env (incompatible config) fails closed!
      for (const widgetFlag of [false, true] as const) {
        vi.stubEnv("TELEGRAM_QUANTITY_WIDGET_ENABLED", widgetFlag ? "true" : "false");
        const [wStore] = await db.execute<{ id: string }>(sql`
          insert into stores (name, created_by)
          values (${`Widget-${String(widgetFlag)} Store`}, ${fixture.first.user.id})
          returning id
        `);
        await db.insert(memberships).values({
          storeId: wStore.id,
          userId: fixture.first.user.id,
          role: "owner",
        });
        await db.insert(managedBotEnrollments).values({
          storeId: wStore.id, ownerId: fixture.first.user.id, telegramUserId: "42",
          status: "active", approvedBy: fixture.first.user.id,
          approvedAt: enrollmentNow, reviewedAt: enrollmentNow,
        });
        const wBotId = widgetFlag ? "91201" : "91202";
        const [wAttempt] = await db.insert(managedBotAttempts).values({
          storeId: wStore.id,
          ownerId: fixture.first.user.id,
          purpose: "storefront",
          managerBotId: "10001",
          suggestedUsername: `nks_w${wBotId}_bot`,
          challengeHash: hashChannelSecret(`w-ch-${wBotId}`),
          telegramUserId: "42",
          childBotId: wBotId,
          createdAt: new Date(Date.now() - 30 * 60_000),
          expiresAt: new Date(Date.now() + 60_000),
          provisionedAt: null,
        }).returning();

        await provisionManagedBot(db, {
          storeId: wStore.id,
          owner: ownerPrincipal,
          purpose: "storefront",
          attemptId: wAttempt.id,
          provider: fakeProvider,
          managerProvider: fakeManagerProvider,
        });
        const [wConn] = await db
          .select()
          .from(channelConnections)
          .where(eq(channelConnections.storeId, wStore.id));
        const wSecret = wConn!.webhookSecretCiphertext;
        expect(statefulWebhooks.get(wBotId)).toEqual({
          url: wConn!.webhookUrl,
          secretToken: expect.any(String),
          allowWidgetQueries: widgetFlag,
        });

        // Mark unresolved_external_effect = true (conservative reconciled / ambiguous state)
        await db
          .update(providerBotClaims)
          .set({ unresolvedExternalEffect: true })
          .where(eq(providerBotClaims.providerBotId, wBotId));

        // Exact-config recovery after proof expiry preserves secret and exact allowWidgetQueries!
        const recoveryNow = new Date(Date.now() + 20 * 60_000);
        await provisionManagedBot(db, {
          storeId: wStore.id,
          owner: ownerPrincipal,
          purpose: "storefront",
          attemptId: wAttempt.id,
          provider: fakeProvider,
          managerProvider: fakeManagerProvider,
          now: recoveryNow,
        });
        const [wConnAfter] = await db
          .select()
          .from(channelConnections)
          .where(eq(channelConnections.id, wConn!.id));
        expect(wConnAfter!.webhookSecretCiphertext).toBe(wSecret);

        // Activate and run managed refresh under matching flag -> SUCCEEDS; under flipped flag -> 409!
        await db
          .update(channelConnections)
          .set({ status: "active", botTokenCiphertext: encryptChannelSecret(`${wBotId}:${"C".repeat(35)}`) })
          .where(eq(channelConnections.id, wConn!.id));
        await expect(
          handleManagedBotWebhook(db, {
            purpose: "storefront",
            secretHeader: "S".repeat(43),
            rawBody: Buffer.from(
              JSON.stringify({
                update_id: widgetFlag ? 7101 : 7102,
                managed_bot: { user: { id: 42, is_bot: false }, bot: { id: Number(wBotId), is_bot: true } },
              }),
            ),
            provider: fakeProvider,
            managerProvider: fakeManagerProvider,
          }),
        ).resolves.toBeUndefined();
        expect(statefulWebhooks.get(wBotId)?.allowWidgetQueries).toBe(widgetFlag);

        // Incompatible flipped widget env fails closed!
        vi.stubEnv("TELEGRAM_QUANTITY_WIDGET_ENABLED", widgetFlag ? "false" : "true");
        await db
          .update(channelConnections)
          .set({ botTokenCiphertext: encryptChannelSecret(`${wBotId}:${"E".repeat(35)}`) })
          .where(eq(channelConnections.id, wConn!.id));
        await expect(
          handleManagedBotWebhook(db, {
            purpose: "storefront",
            secretHeader: "S".repeat(43),
            rawBody: Buffer.from(
              JSON.stringify({
                update_id: widgetFlag ? 7103 : 7104,
                managed_bot: { user: { id: 42, is_bot: false }, bot: { id: Number(wBotId), is_bot: true } },
              }),
            ),
            provider: fakeProvider,
            managerProvider: fakeManagerProvider,
          }),
        ).rejects.toMatchObject({ status: 409 });
      }

      const [otherStore] = await db.insert(stores).values({
        name: "Owner Second Store",
        createdBy: fixture.first.user.id,
      }).returning();
      await db.insert(memberships).values({
        storeId: otherStore.id,
        userId: fixture.first.user.id,
        role: "owner",
      });

      // Cross-store takeover of backfilled storefront bot 81101 must fail closed.
      await expect(
        startTelegramBotLink(db, ownerPrincipal, {
          storeId: otherStore.id,
          botToken: `81101:${randomBytes(27).toString("base64url")}`,
          appOrigin: "https://nokmel.test",
          operationKey: randomUUID(),
          provider: fakeProvider,
        }),
      ).rejects.toMatchObject({ code: "channel_bot_taken", status: 409 });

      // Disconnecting 81101 keeps the uncertain tombstone blocking cross-store takeover.
      await disconnectStorefrontBot(db, ownerPrincipal, fixture.first.storeId);
      const [tombstone] = await db.execute<{ phase: string; unresolved_external_effect: boolean }>(sql`
        select phase, unresolved_external_effect
        from provider_bot_claims
        where provider_bot_id = '81101'
      `);
      expect(tombstone).toEqual({ phase: "uncertain", unresolved_external_effect: true });
      await expect(
        startTelegramBotLink(db, ownerPrincipal, {
          storeId: otherStore.id,
          botToken: `81101:${randomBytes(27).toString("base64url")}`,
          appOrigin: "https://nokmel.test",
          operationKey: randomUUID(),
          provider: fakeProvider,
        }),
      ).rejects.toMatchObject({ code: "channel_bot_taken", status: 409 });
    } finally {
      vi.unstubAllEnvs();
      await close();
      await database.drop();
    }
  } finally {
    await rm(legacy, { recursive: true });
  }
});

test("0032 preflight fails closed on duplicate provider_bot_id across roles", async () => {
  const legacy = await mkdtemp(join(tmpdir(), "nokmel-claims-conflict-"));
  try {
    await copyLegacyMigrations(legacy, 31);
    const database = await createDisposableDatabase("claims_conflict", legacy);
    const { db, close } = openDatabase(database.url);
    try {
      const fixture = await seedConversationFixture(db);
      const [dupStore] = await db.execute<{ id: string }>(sql`
        insert into stores (name, created_by)
        values ('Duplicate Claim Store', ${fixture.first.user.id})
        returning id
      `);
      const nowIso = new Date().toISOString();
      // 81101 already exists in channel_connections (storefront); insert duplicate as merchant bot.
      await db.execute(sql`
        insert into notification_bots (
          store_id, provider, status, webhook_url, webhook_secret_hash, webhook_secret_ciphertext,
          bot_token_ciphertext, provider_bot_id, bot_username, created_by_user_id, created_at, updated_at
        )
        values (
          ${dupStore.id}, 'telegram', 'active',
          'https://nokmel.test/api/channels/telegram/notifications/dup/webhook',
          ${hashChannelSecret("dup-secret")}, 'dup-sec-cipher', 'dup-tok-cipher',
          '81101', 'dup_bot', ${fixture.first.user.id}, ${nowIso}::timestamptz, ${nowIso}::timestamptz
        )
      `);
      await expect(migrateDatabase(database.url, migrations)).rejects.toThrow(
        /provider_bot_claims_preflight_cross_role_conflict/i,
      );
    } finally {
      vi.unstubAllEnvs();
      await close();
      await database.drop();
    }
  } finally {
    await rm(legacy, { recursive: true });
  }
});

test("0032 least-privilege runtime grant supports link/disconnect and blocks identity/truncate writes", async () => {
  const adminDb = openDatabase(disposable.url);
  const roleName = `nokmel_claims_rt_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
  const runtimeSql = postgres(disposable.url, { max: 1, onnotice: () => {} });
  try {
    const founder = await bootstrapFirstAdmin(adminDb.db, {
      email: "claims-runtime-owner@example.test",
      password: randomBytes(24).toString("hex"),
    });
    const [store] = await adminDb.db.insert(stores).values({
      name: "Runtime Claim Store",
      createdBy: founder.id,
    }).returning();
    await adminDb.db.insert(memberships).values({
      storeId: store.id,
      userId: founder.id,
      role: "owner",
    });
    const ownerPrincipal = {
      userId: founder.id,
      email: "claims-runtime-owner@example.test",
      sessionId: randomUUID(),
      isPlatformAdmin: false,
      csrfTokenHash: "fixture",
      sessionExpiresAt: new Date(Date.now() + 3_600_000),
    };

    await adminDb.db.execute(sql.raw(`create role "${roleName}" noinherit login`));
    await adminDb.db.execute(sql.raw(`grant usage on schema public to "${roleName}"`));
    await adminDb.db.execute(sql.raw(`grant usage on schema nokmel_private to "${roleName}"`));
    await adminDb.db.execute(sql.raw(`grant execute on function nokmel_private.lock_membership(uuid, uuid) to "${roleName}"`));
    await adminDb.db.execute(sql.raw(`grant select on public.memberships to "${roleName}"`));
    await adminDb.db.execute(sql.raw(`grant select on public.managed_bot_enrollments to "${roleName}"`));
    await adminDb.db.execute(sql.raw(`grant select, update (status) on table public.users to "${roleName}"`));
    await adminDb.db.execute(
      sql.raw(
        `grant select, insert, update, delete on table
          public.stores, public.operation_keys,
          public.channel_connections, public.channel_link_attempts,
          public.managed_bot_attempts, public.notification_bots
        to "${roleName}"`,
      ),
    );
    await adminDb.db.execute(
      sql.raw(`grant select, insert, delete on table public.provider_bot_claims to "${roleName}"`),
    );
    await adminDb.db.execute(
      sql.raw(
        `grant update (
          claim_nonce, webhook_url, webhook_secret_hash, allow_widget_queries, config_fingerprint,
          generation, phase, unresolved_external_effect, lease_until, last_error_code, updated_at
        ) on table public.provider_bot_claims to "${roleName}"`,
      ),
    );

    vi.stubEnv("APP_ORIGIN", "https://nokmel.test");
    vi.stubEnv("TELEGRAM_WEBHOOK_ORIGIN", "https://telegram.nokmel.test");
    vi.stubEnv("CHANNEL_SECRET_KEY", Buffer.alloc(32, 7).toString("base64"));

    await runtimeSql`select set_config('role', ${roleName}, false)`;
    const runtimeDb = drizzle(runtimeSql, { schema }) as unknown as typeof adminDb.db;
    const fakeProvider: TelegramProvider = {
      ...createTelegramProvider(),
      getMe: vi.fn(async () => ({ id: "93101", username: "rt_claim_bot" })),
      getWebhookUrl: vi.fn(async () => ""),
      setWebhook: vi.fn(async () => undefined),
      sendMessage: vi.fn(async () => ({ messageId: 101 })),
    };

    await expect(
      startTelegramBotLink(runtimeDb, ownerPrincipal, {
        storeId: store.id,
        botToken: `93101:${randomBytes(27).toString("base64url")}`,
        appOrigin: "https://nokmel.test",
        operationKey: randomUUID(),
        provider: fakeProvider,
      }),
    ).resolves.toMatchObject({ botUsername: "rt_claim_bot" });

    await expect(disconnectStorefrontBot(runtimeDb, ownerPrincipal, store.id)).resolves.toBeUndefined();

    await expect(
      runtimeSql`
        update provider_bot_claims
        set store_id = ${randomUUID()}
        where provider_bot_id = '93101'
      `,
    ).rejects.toMatchObject({ code: "42501" });

    await expect(runtimeSql`truncate table provider_bot_claims`).rejects.toMatchObject({
      code: "42501",
    });
  } finally {
    vi.unstubAllEnvs();
    await runtimeSql.end({ timeout: 5 }).catch(() => undefined);
    await adminDb.db.execute(sql.raw(`drop owned by "${roleName}"`)).catch(() => undefined);
    await adminDb.db.execute(sql.raw(`drop role if exists "${roleName}"`)).catch(() => undefined);
    await adminDb.close();
  }
});

test("0034 expands only product content; preserves legacy data and never infers an original", async () => {
  const legacy = await mkdtemp(join(tmpdir(), "nokmel-original-content-"));
  try {
    await copyLegacyMigrations(legacy, 33);
    const database = await createDisposableDatabase("original_content", legacy);
    const { db, close } = openDatabase(database.url);
    try {
      const fixture = await seedConversationFixture(db);
      const id = fixture.product.id;
      await db.execute(sql`update products set description_ar = '', description_en = 'Only English' where id = ${id}`);
      const snapshot = () => db.execute(sql`
        select to_jsonb(p) - array['name','description','name_locale','description_locale','automatic_delivery'] as product,
          (select to_jsonb(o) from orders o where id = ${fixture.order.id}) as historic_order,
          (select lines from checkout_quotes q where q.id = (select quote_id from orders where id = ${fixture.order.id})) as quote_lines
        from products p where p.id = ${id}`);
      const before = await snapshot();
      await migrateDatabase(database.url, migrations);
      expect(await snapshot()).toEqual(before);
      expect(await db.execute(sql`select name, description, name_locale, description_locale from products where id = ${id}`))
        .toEqual([{ name: null, description: null, name_locale: null, description_locale: null }]);
      // Old writers can still update or insert; a valid canonical candidate is
      // independent of both existing translations and the interface locale.
      await db.execute(sql`update products set name_en = 'Renamed old field' where id = ${id}`);
      await db.execute(sql`insert into products (store_id, category_id, name_ar, name_en, created_by, slug)
        select store_id, category_id, 'قديم', 'Legacy', created_by, 'legacy-writer' from products where id = ${id}`);
      await expect(db.execute(sql`update products set name = 'Unpaired' where id = ${id}`)).rejects.toThrow();
      await expect(db.execute(sql`update products set name_locale = 'ar' where id = ${id}`)).rejects.toThrow();
      await expect(db.execute(sql`update products set name = repeat('a',81), name_locale = 'ar' where id = ${id}`)).rejects.toThrow();
      await expect(db.execute(sql`update products set description_locale = 'en' where id = ${id}`)).rejects.toThrow();
      await expect(db.execute(sql`update products set description = repeat('a',1001), description_locale = 'en' where id = ${id}`)).rejects.toThrow();
      await db.execute(sql`update products set name = 'اسم', name_locale = 'ar', description = 'English', description_locale = 'en' where id = ${id}`);
      expect(await db.execute(sql`select name_ar, name_en, description_ar, description_en from products where id = ${id}`))
        .toEqual([{ name_ar: "منتج", name_en: "Renamed old field", description_ar: "", description_en: "Only English" }]);
    } finally { await close(); await database.drop(); }
  } finally { await rm(legacy, { recursive: true, force: true }); }
});

test("0036 keeps real bilingual order/quote history and amounts unchanged; incomplete names are rejected", async () => {
  const legacy = await mkdtemp(join(tmpdir(), "nokmel-order-label-"));
  try {
    await copyLegacyMigrations(legacy, 35);
    const database = await createDisposableDatabase("order_label_upgrade", legacy);
    const { db, close } = openDatabase(database.url);
    try {
      const {first, order, product} = await seedConversationFixture(db);
      const [line] = await db.execute<{id: string}>(sql`with sku as (
        insert into product_skus(store_id, product_id, code, price_minor, is_default) values
          (${first.storeId}, ${product.id}, 'old-order-sku', 3000, true) returning id
      )
      insert into order_lines(store_id, order_id, sku_id, product_id, sku_code, name_ar, name_en, unit_price_minor, quantity, line_total_minor)
        select ${first.storeId}, ${order.id}, sku.id, ${product.id}, 'old-order-sku', 'شاي', 'Tea', 3000, 1, 3000 from sku returning id`);
      await db.execute(sql`update checkout_quotes q set lines = (select jsonb_build_array(jsonb_build_object(
         'skuId', l.sku_id, 'productId', l.product_id, 'nameAr', l.name_ar, 'nameEn', l.name_en, 'skuCode', l.sku_code,
         'unitPriceMinor', l.unit_price_minor, 'quantity', l.quantity, 'lineTotalMinor', l.line_total_minor
      )) from order_lines l where l.id=${line.id}) where q.id=(select quote_id from orders where id=${order.id})`);
      const history = () => db.execute(sql`select (to_jsonb(l) - array['name','name_locale']) as line,
        to_jsonb(o) as "order", q.lines as quote_lines
        from order_lines l join orders o on o.id=l.order_id join checkout_quotes q on q.id=o.quote_id
        where l.id=${line.id}`);
      const before = await history();
      expect(before).toHaveLength(1);
      await migrateDatabase(database.url, migrations);
      expect(await history()).toEqual(before);
      await expect(db.execute(sql`update order_lines set name_ar=null where id=${line.id}`)).rejects.toThrow();
      await expect(db.execute(sql`update order_lines set name='Tea', name_locale='en' where id=${line.id}`)).rejects.toThrow();
      expect(await db.execute(sql`select name, name_locale from order_lines where id=${line.id}`))
        .toEqual([{name: null, name_locale: null}]);
    } finally {
      await close();
      await database.drop();
    }
  } finally {
    await rm(legacy, { recursive: true });
  }
});

test("0037 adds only nullable category positions, preserves every existing row, and leaves old writers valid", async () => {
  const legacy = await mkdtemp(join(tmpdir(), "nokmel-category-order-"));
  try {
    await copyLegacyMigrations(legacy, 36);
    const database = await createDisposableDatabase("category_order_upgrade", legacy);
    const { db, close } = openDatabase(database.url);
    try {
      const fixture = await seedConversationFixture(db);
      const snapshot = () => db.execute(sql`
        select to_jsonb(c) - 'display_position' as category, p.category_id, o.id as order_id, o.total_minor
        from categories c join products p on p.category_id = c.id
        join orders o on o.store_id = c.store_id where o.id = ${fixture.order.id}`);
      const before = await snapshot();
      expect(before).toHaveLength(1);
      await migrateDatabase(database.url, migrations);
      expect(await snapshot()).toEqual(before);
      expect(await db.execute(sql`select display_position from categories where store_id = ${fixture.first.storeId}`))
        .toEqual([{ display_position: null }]);
      expect(await db.execute(sql`insert into categories (store_id, slug, name_ar, name_en)
        values (${fixture.first.storeId}, 'old-writer', 'تراث', 'Heritage') returning display_position`))
        .toEqual([{ display_position: null }]);
    } finally { await close(); await database.drop(); }
  } finally { await rm(legacy, { recursive: true }); }
});
