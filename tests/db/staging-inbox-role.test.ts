import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import postgres from "postgres";
import { expect, test } from "vitest";
import { createDisposableDatabase } from "./support";

const fixtureStore = "58b86706-ffac-446d-9d2f-c79896bf08df";
const fixtureName = "روح وريحان للعطور";

test("isolated inbox fixture denies a wrong database, grants no table access and seeds one no-egress thread", async () => {
  const tmp = await createDisposableDatabase("inbox_role");
  const role = "inbox_test_" + randomUUID().replaceAll("-", "").slice(0, 16);
  const client = postgres(tmp.url, { max: 1, prepare: false, ssl: false, onnotice: () => {} });
  try {
    const original = readFileSync(new URL("../../scripts/ops/staging-inbox/install.sql", import.meta.url), "utf8");
    const body = original.replaceAll("nokmel_staging_inbox_fixture", role)
      .replaceAll("nokmel_staging_clean", tmp.name)
      .replaceAll("nokmel_migrator", new URL(tmp.url).username);
    // The untouched production pin must refuse the disposable target.
    await expect(client.begin(async tx => {
      const guard = original.match(/DO \$guard\$[\s\S]*?\$guard\$;/)?.[0];
      if (!guard) throw new Error("Expected operator guard");
      await tx.unsafe(guard);
    })).rejects.toThrow("Refusing a non-Staging bootstrap target");
    await client.unsafe(`create role "${role}" nologin noinherit`);
    const [owner] = await client`insert into public.users (email,password_hash)
      values ('inbox-fixture@example.test','not-a-password') returning id`;
    await client`insert into public.stores (id,name,name_ar,status,created_by) values
      (${fixtureStore},${fixtureName},${fixtureName},'active',${owner.id}),
      (${randomUUID()},'other','other','active',${owner.id})`;
    await client`insert into public.memberships (store_id,user_id,role)
      values (${fixtureStore},${owner.id},'owner')`;
    await client.unsafe(body).simple();
    const acl = readFileSync(new URL("../../scripts/ops/staging-inbox/preflight.sql", import.meta.url), "utf8");
    const checkAcl = () => client.begin(async tx => {
      await tx.unsafe(`set local session authorization "${role}"`);
      await tx`set local search_path = pg_catalog, pg_temp`;
      return tx.unsafe(acl, [tmp.name, role, new URL(tmp.url).username]);
    });
    const installedBody = body.match(/AS \$fixture\$([\s\S]*?)\$fixture\$;/)?.[1];
    if (!installedBody) throw new Error("Expected exact fixture body");
    expect((await checkAcl()).map(row => row.source)).toEqual([installedBody]);
    await client.unsafe(`grant select (id) on public.stores to "${role}"`);
    expect(await checkAcl()).toEqual([]);
    await client.unsafe(`revoke select (id) on public.stores from "${role}"`);
    await client`grant execute on function nokmel_private.seed_staging_inbox_once(boolean) to public`;
    expect(await checkAcl()).toEqual([]);
    await client`revoke execute on function nokmel_private.seed_staging_inbox_once(boolean) from public`;
    expect((await checkAcl()).map(row => row.source)).toEqual([installedBody]);
    const run = (apply: boolean, readOnly = !apply) => client.begin(async tx => {
      if (readOnly) await tx`set transaction read only`;
      await tx.unsafe(`set local session authorization "${role}"`);
      const [value] = await tx`select nokmel_private.seed_staging_inbox_once(${apply}) as result`;
      return value.result;
    });
    await expect(client.begin(async tx => {
      await tx.unsafe(`set local session authorization "${role}"`);
      await tx`select email from public.users`;
    })).rejects.toMatchObject({ code: "42501" });
    await expect(client.begin(async tx => {
      await tx.unsafe(`set local session authorization "${role}"`);
      await tx`update public.stores set name='not allowed'`;
    })).rejects.toMatchObject({ code: "42501" });

    await expect(run(false)).resolves.toBe("ready");
    await expect(run(true, true)).rejects.toThrow("Wrong inbox fixture execution identity");
    expect(await client`select id from public.conversations`).toEqual([]);
    // Real-link state in the exact test store blocks the fixture.
    const [real] = await client`insert into public.channel_connections
      (store_id, status, provider_bot_id, bot_token_ciphertext,webhook_secret_hash,webhook_secret_ciphertext,webhook_url,linked_by_user_id)
      values (${fixtureStore},'active','99999','synthetic','synthetic','synthetic','https://example.invalid',${owner.id}) returning id`;
    await expect(run(false)).rejects.toThrow("Fixture store has unexpected");
    await client`delete from public.channel_connections where id=${real.id}`;
    await expect(run(true)).resolves.toBe("seeded");
    await expect(run(true)).resolves.toBe("already-seeded");
    await expect(run(false)).resolves.toBe("already-seeded");
    expect(await client`select store_id,status from public.conversations`).toEqual([
      { store_id: fixtureStore, status: "waiting_for_merchant" },
    ]);
    expect(await client`select sender_role,seq from public.conversation_messages`).toEqual([{ sender_role: "buyer", seq: 1 }]);
    expect(await client`select status,failure,destination,attempts from public.conversation_deliveries`)
      .toEqual([{ status: "failed", failure: "no_route", destination: null, attempts: 0 }]);
    expect(await client`select id from public.orders`).toEqual([]);
    expect(await client`select id from public.notification_intents`).toEqual([]);
  } finally {
    await client.unsafe(`drop owned by "${role}"; drop role if exists "${role}"`).simple().catch(() => {});
    await client.end();
    await tmp.drop();
  }
});
