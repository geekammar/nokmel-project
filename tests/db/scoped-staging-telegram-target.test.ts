import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import * as schema from "../../src/db/schema";
import {
  admitClaimMutation, releaseReservedClaimBeforeMutation, reserveProviderBotClaim,
} from "../../src/modules/channels/provider-bot-claim";
import { seedConversationFixture } from "../fixtures/conversations";
import { createDisposableDatabase, openDatabase, type DisposableDatabase } from "./support";

let db: DisposableDatabase;
let admin: ReturnType<typeof openDatabase>;
let client: ReturnType<typeof postgres>;
let runtime: ReturnType<typeof drizzle<typeof schema>>;
let fixture: Awaited<ReturnType<typeof seedConversationFixture>>;
const roleName = `tg_stage_${randomUUID().replaceAll("-", "")}`;
const role = sql.identifier(roleName);
const signature = "nokmel_private.set_staging_telegram_target_identity(text, uuid, text, uuid, text, uuid, integer, text)";
const approved = { storefront: "99101", merchant: "99102" };
const secretHash = "fixture-hash";

beforeAll(async () => {
  db = await createDisposableDatabase("stage_telegram_identity");
  admin = openDatabase(db.url);
  fixture = await seedConversationFixture(admin.db);
  const adminClient = postgres(db.url, { max: 1, prepare: false });
  try {
    await adminClient.unsafe(readFileSync(new URL("../../ops/staging-telegram-binding/install.sql", import.meta.url), "utf8")).simple();
  } finally {
    await adminClient.end({ timeout: 5 });
  }

  const password = randomUUID();
  await admin.db.execute(sql`CREATE ROLE ${role} LOGIN NOINHERIT PASSWORD ${sql.raw("'" + password + "'")}`);
  await admin.db.execute(sql`GRANT USAGE ON SCHEMA public, nokmel_private TO ${role}`);
  await admin.db.execute(sql`GRANT SELECT ON public.channel_connections, public.notification_bots TO ${role}`);
  await admin.db.execute(sql`GRANT UPDATE (bot_username, updated_at) ON public.channel_connections, public.notification_bots TO ${role}`);
  await admin.db.execute(sql`GRANT SELECT, INSERT, DELETE ON public.provider_bot_claims TO ${role}`);
  await admin.db.execute(sql`GRANT UPDATE (phase, lease_until, updated_at) ON public.provider_bot_claims TO ${role}`);
  await admin.db.execute(sql`
    INSERT INTO nokmel_private.staging_telegram_target_scope
      (database_name, runtime_role, store_id, storefront_bot_id, merchant_bot_id)
    VALUES (current_database(), ${roleName}::name, ${fixture.first.storeId}, ${approved.storefront}, ${approved.merchant})
  `);
  await admin.db.execute(sql`UPDATE channel_connections
    SET provider_bot_id=NULL, status='linking', provider_verified_at=NULL, webhook_secret_hash=${secretHash}
    WHERE id IN (${fixture.first.storeBot.id}, ${fixture.second.storeBot.id})`);
  await admin.db.execute(sql`UPDATE notification_bots
    SET provider_bot_id=NULL, status='linking', provider_verified_at=NULL, webhook_secret_hash=${secretHash}
    WHERE id=${fixture.first.merchantBot.id}`);

  const url = new URL(db.url);
  url.username = roleName;
  url.password = password;
  client = postgres(url.href, { max: 1, prepare: false });
  runtime = drizzle(client, { schema });
  expect(await client`SELECT has_function_privilege(current_user, ${signature}, 'EXECUTE') AS allowed`)
    .toEqual([{ allowed: false }]);
  await admin.db.execute(sql`GRANT EXECUTE ON FUNCTION ${sql.raw(signature)} TO ${role}`);
});

afterAll(async () => {
  await client?.end({ timeout: 5 });
  if (admin) {
    await admin.db.execute(sql`DROP OWNED BY ${role}`);
    await admin.db.execute(sql`DROP ROLE ${role}`);
    await admin.close();
  }
  await db?.drop();
});

test("reserved pilot roles bind only the approved target and clear only before external mutation", async () => {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("NOKMEL_DEPLOYMENT_ENV", "staging");
  try {
    const { first, second } = fixture;
    const args = (role: "storefront" | "merchant", target = first) => ({
      role, rowId: role === "storefront" ? target.storeBot.id : target.merchantBot.id, storeId: target.storeId,
      providerBotId: approved[role], botUsername: "scoped_test_bot", webhookUrl: "https://example.test",
      webhookSecretHash: secretHash, allowWidgetQueries: false,
      generation: role === "storefront" ? 1 : target.merchantBot.generation, now: new Date(),
    });
    const reserve = (input: ReturnType<typeof args>) => runtime.transaction(tx => reserveProviderBotClaim(tx, input));
    const raw = async (mode: "bind" | "clear", x: ReturnType<typeof args>, nonce: string, fingerprint: string) => {
      const [result] = await client`SELECT nokmel_private.set_staging_telegram_target_identity(
        ${mode}::text, ${x.storeId}::uuid, ${x.role}::text, ${x.rowId}::uuid, ${x.providerBotId}::text,
        ${nonce}::uuid, ${x.generation}::integer, ${fingerprint}::text
      ) AS applied`;
      return result.applied;
    };

    expect(await client`SELECT
      has_column_privilege(current_user, 'channel_connections', 'provider_bot_id','UPDATE') AS storefront_update,
      has_column_privilege(current_user, 'notification_bots', 'provider_bot_id','UPDATE') AS merchant_update,
      has_table_privilege(current_user,'nokmel_private.staging_telegram_target_scope','SELECT') AS scope_read,
      has_function_privilege(current_user,${signature},'EXECUTE WITH GRANT OPTION') AS delegate`)
      .toEqual([{ storefront_update: false, merchant_update: false, scope_read: false, delegate: false }]);
    await expect(client`UPDATE public.channel_connections SET provider_bot_id='99232' WHERE id=${first.storeBot.id}`)
      .rejects.toMatchObject({ code: "42501" });
    await expect(client`UPDATE public.notification_bots SET provider_bot_id='99232' WHERE id=${first.merchantBot.id}`)
      .rejects.toMatchObject({ code: "42501" });

    const wrongStore = args("storefront", second);
    await expect(reserve(wrongStore)).rejects.toMatchObject({ code: "conflict" });
    await expect(reserve({ ...args("storefront"), providerBotId: approved.merchant })).rejects.toMatchObject({ code: "conflict" });
    expect(await client`SELECT provider_bot_id FROM public.provider_bot_claims`).toEqual([]);
    const merchant = args("merchant");
    const m = await reserve(merchant);
    expect(await client`SELECT provider_bot_id FROM public.notification_bots WHERE id=${first.merchantBot.id}`)
      .toEqual([{ provider_bot_id: approved.merchant }]);
    expect(await raw("clear", merchant, randomUUID(), m.configFingerprint)).toBe(false);
    expect(await raw("clear", { ...merchant, generation: merchant.generation + 1 }, m.claimNonce, m.configFingerprint)).toBe(false);
    expect(await raw("clear", { ...merchant, storeId: second.storeId }, m.claimNonce, m.configFingerprint)).toBe(false);
    await runtime.transaction(tx => releaseReservedClaimBeforeMutation(tx, {
      ...merchant, reservation: m, errorCode: "webhook_conflict", clearOwnBotId: true,
    }));
    expect(await client`SELECT provider_bot_id, bot_username FROM public.notification_bots WHERE id=${merchant.rowId}`)
      .toEqual([{ provider_bot_id: null, bot_username: null }]);
    expect(await client`SELECT provider_bot_id FROM public.provider_bot_claims WHERE provider_bot_id=${approved.merchant}`).toEqual([]);

    const storefront = args("storefront");
    const c = await reserve(storefront);
    expect(await client`SELECT provider_bot_id FROM public.channel_connections WHERE id=${first.storeBot.id}`)
      .toEqual([{ provider_bot_id: approved.storefront }]);
    await runtime.transaction(tx => admitClaimMutation(tx, { ...storefront, reservation: c }));
    expect(await raw("clear", storefront, c.claimNonce, c.configFingerprint)).toBe(false);
    expect(await client`SELECT phase FROM public.provider_bot_claims WHERE provider_bot_id=${approved.storefront}`)
      .toEqual([{ phase: "mutating" }]);
    expect(await client`SELECT provider_bot_id FROM public.channel_connections WHERE id=${second.storeBot.id}`)
      .toEqual([{ provider_bot_id: null }]);
  } finally {
    vi.unstubAllEnvs();
  }
});
