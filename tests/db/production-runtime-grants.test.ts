import { createHash, randomBytes } from "node:crypto";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import postgres from "postgres";
import { expect, test } from "vitest";
import { migrateDatabase } from "../../src/db/migrate";
import { testDatabaseUrl } from "./support";

const migrations = fileURLToPath(new URL("../../drizzle", import.meta.url));

// The historical bootstrap intentionally pins a particular fresh database and
// role pair. Use its actual guarded identifiers only in a loopback fixture;
// do not duplicate operational identities or any credential in test source.
function guardedIdentifier(script: string, pattern: RegExp): string {
  const identifier = script.match(pattern)?.[1];
  if (!identifier || !/^[a-z_][a-z0-9_]{0,62}$/.test(identifier)) {
    throw new Error("Unexpected historical bootstrap identity guard");
  }
  return identifier;
}

async function historicalMigrations(folder: string) {
  const journal = JSON.parse(await readFile(join(migrations, "meta", "_journal.json"), "utf8")) as {
    entries: { idx: number; tag: string; when: number }[];
  };
  expect(journal.entries).toHaveLength(45);
  const entries = journal.entries.slice(0, 44);
  expect(entries.at(-1)?.when).toBe(1798221600000);
  await mkdir(join(folder, "meta"));
  await writeFile(join(folder, "meta", "_journal.json"), JSON.stringify({ ...journal, entries }));
  for (const entry of entries) {
    if (!/^\d{4}_[a-z0-9_]+$/.test(entry.tag)) throw new Error("Invalid migration tag");
    await cp(join(migrations, entry.tag + ".sql"), join(folder, entry.tag + ".sql"));
  }
}

test("historical bootstrap and incremental 0044 grant contract deny elevated operations", async () => {
  const bootstrap = await readFile(new URL("../../scripts/production-runtime-grants.sql", import.meta.url), "utf8");
  const incremental = await readFile(new URL("../../scripts/digital-delivery-runtime-grants.sql", import.meta.url), "utf8");
  const database = guardedIdentifier(bootstrap, /current_database\(\)\s*<>\s*'([^']+)'/);
  const migrationRole = guardedIdentifier(bootstrap, /current_user\s*<>\s*'([^']+)'/);
  const runtimeRole = guardedIdentifier(bootstrap, /WHERE rolname\s*=\s*'([^']+)'/);
  expect(migrationRole).not.toBe(runtimeRole);
  const fixturePassword = randomBytes(24).toString("hex");
  const url = testDatabaseUrl();
  const previous = await mkdtemp(join(tmpdir(), "nokmel-grants-"));
  const admin = postgres(url, { max: 1, prepare: false, ssl: false });
  let migratorCreated = false, runtimeCreated = false, dbCreated = false;
  let migrator: ReturnType<typeof postgres> | undefined;
  let runtime: ReturnType<typeof postgres> | undefined;
  try {
    await historicalMigrations(previous);
    // Guarded identifiers are strictly validated above; generated hex is safe
    // in the SQL utility statement (which cannot use a bound password).
    await admin.unsafe(`CREATE ROLE "${migrationRole}" LOGIN PASSWORD '${fixturePassword}'`);
    migratorCreated = true;
    await admin.unsafe(`CREATE ROLE "${runtimeRole}" LOGIN NOINHERIT PASSWORD '${fixturePassword}'`);
    runtimeCreated = true;
    await admin.unsafe(`CREATE DATABASE "${database}" OWNER "${migrationRole}"`);
    dbCreated = true;
    const endpoint = new URL(url);
    endpoint.pathname = "/" + database;
    endpoint.username = migrationRole;
    endpoint.password = fixturePassword;
    await migrateDatabase(endpoint.toString(), previous);
    migrator = postgres(endpoint.toString(), { max: 1, prepare: false, ssl: false });
    await migrator.unsafe(bootstrap).simple();
    const [namespace] = await migrator`SELECT n.nspname AS name FROM pg_proc p
      JOIN pg_namespace n ON n.oid=p.pronamespace WHERE p.proname='stage_cod_operator'`;
    expect(namespace?.name).toBeTruthy();
    const counts = () => migrator!`SELECT
      (SELECT count(*)::int FROM information_schema.table_privileges WHERE grantee=${runtimeRole} AND table_schema='public' AND privilege_type='SELECT') AS readable,
      (SELECT count(*)::int FROM information_schema.table_privileges WHERE grantee=${runtimeRole} AND table_schema='public' AND privilege_type='INSERT') AS insertable,
      (SELECT count(DISTINCT table_name)::int FROM information_schema.column_privileges WHERE grantee=${runtimeRole} AND table_schema='public' AND privilege_type='UPDATE') AS updateable,
      (SELECT count(*)::int FROM information_schema.routine_privileges WHERE grantee=${runtimeRole} AND routine_schema=${namespace.name} AND privilege_type='EXECUTE') AS executable`;
    expect((await counts())[0]).toMatchObject({ readable: 64, insertable: 63, updateable: 43, executable: 3 });
    await migrateDatabase(endpoint.toString(), migrations);
    const hash = createHash("sha256").update(await readFile(join(migrations, "0044_private_product_delivery.sql"))).digest("hex");
    const apply = (target: string, approvedHash: string) => migrator!.begin(async (tx) => {
      await tx`SELECT set_config('nokmel.release_database', ${target}, true),
        set_config('nokmel.release_migrator', ${migrationRole}, true),
        set_config('nokmel.release_runtime', ${runtimeRole}, true),
        set_config('nokmel.release_migration_hash', ${approvedHash}, true)`;
      await tx.unsafe(incremental).simple();
    });
    await expect(apply("wrong_release_target", hash)).rejects.toThrow(/wrong or unspecified release target/i);
    await expect(apply(database, "0".repeat(64))).rejects.toThrow(/unexpected schema or approved migration hash/i);
    await apply(database, hash);
    await apply(database, hash); // exact reapplication is harmless.
    expect((await counts())[0]).toMatchObject({ readable: 66, insertable: 65, updateable: 45, executable: 3 });
    const botGrant = await readFile(new URL("../../scripts/managed-bot-runtime-grants.sql", import.meta.url), "utf8");
    const applyBotGrant = (target: string) => migrator!.begin(async (tx) => {
      await tx`SELECT set_config('nokmel.release_database', ${target}, true),
        set_config('nokmel.release_migrator', ${migrationRole}, true),
        set_config('nokmel.release_runtime', ${runtimeRole}, true),
        set_config('nokmel.release_migration_hash', ${hash}, true)`;
      await tx.unsafe(botGrant).simple();
    });
    const [beforeBotGrants] = await migrator`SELECT
      has_column_privilege(${runtimeRole}, 'public.channel_connections', 'provider_bot_id', 'UPDATE') AS storefront,
      has_column_privilege(${runtimeRole}, 'public.notification_bots', 'provider_bot_id', 'UPDATE') AS merchant`;
    expect(beforeBotGrants).toEqual({ storefront: false, merchant: false });
    await expect(applyBotGrant("wrong_release_target")).rejects.toThrow(/wrong or unspecified release target/i);
    await applyBotGrant(database);
    await applyBotGrant(database);
    expect((await counts())[0]).toMatchObject({ readable: 66, insertable: 65, updateable: 45, executable: 3 });
    endpoint.username = runtimeRole;
    runtime = postgres(endpoint.toString(), { max: 1, prepare: false, ssl: false });
    const [identity] = await runtime`SELECT current_user AS actor, current_database() AS db`;
    expect(identity).toEqual({ actor: runtimeRole, db: database });
    expect(await runtime`SELECT id FROM public.stores`).toHaveLength(0);
    expect(await runtime`SELECT message, url, file_bytes FROM public.product_delivery_content LIMIT 0`).toHaveLength(0);
    expect(await runtime`SELECT message, url, file_bytes FROM public.order_delivery_snapshots LIMIT 0`).toHaveLength(0);
    await runtime`UPDATE public.stores SET automatic_delivery_default=automatic_delivery_default WHERE false`;
    await runtime`UPDATE public.products SET automatic_delivery=automatic_delivery WHERE false`;
    await runtime`UPDATE public.product_delivery_content SET message=message, url=url, file_name=file_name,
      file_bytes=file_bytes, revision=revision, updated_at=updated_at WHERE false`;
    await runtime`UPDATE public.order_delivery_snapshots SET released_at=released_at WHERE false`;
    await expect(runtime`UPDATE public.order_delivery_snapshots SET message=message WHERE false`).rejects.toThrow(/permission denied/);
    await expect(runtime`UPDATE public.order_delivery_snapshots SET store_id=store_id WHERE false`).rejects.toThrow(/permission denied/);
    await expect(runtime`UPDATE public.product_delivery_content SET store_id=store_id WHERE false`).rejects.toThrow(/permission denied/);
    await expect(runtime`DELETE FROM public.order_delivery_snapshots WHERE false`).rejects.toThrow(/permission denied/);
    await expect(runtime`DELETE FROM public.product_delivery_content WHERE false`).rejects.toThrow(/permission denied/);
    await runtime`UPDATE public.channel_connections SET provider_bot_id=provider_bot_id WHERE false`;
    await runtime`UPDATE public.notification_bots SET provider_bot_id=provider_bot_id WHERE false`;
    await expect(runtime`UPDATE public.provider_bot_claims SET provider_bot_id=provider_bot_id WHERE false`).rejects.toThrow(/permission denied/);
    await expect(runtime`UPDATE public.channel_connections SET store_id=store_id WHERE false`).rejects.toThrow(/permission denied/);
    await expect(runtime`UPDATE public.notification_bots SET store_id=store_id WHERE false`).rejects.toThrow(/permission denied/);
    await expect(runtime`CREATE TABLE public.runtime_forbidden(id integer)`).rejects.toThrow(/permission denied/);
    await expect(runtime`SELECT * FROM drizzle.__drizzle_migrations`).rejects.toThrow(/permission denied/);
    await expect(runtime`DELETE FROM public.administrative_audit_events WHERE false`).rejects.toThrow(/permission denied/);
    await expect(runtime`UPDATE public.staging_cod_permits SET consumed_at=now() WHERE false`).rejects.toThrow(/permission denied/);
    await expect(runtime`SELECT ${runtime(namespace.name)}.stage_cod_operator('plan-issue','{}'::jsonb,'')`).rejects.toThrow(/permission denied/);
  } finally {
    await runtime?.end({ timeout: 5 });
    await migrator?.end({ timeout: 5 });
    if (dbCreated) await admin.unsafe(`DROP DATABASE "${database}" WITH (FORCE)`);
    if (runtimeCreated) await admin.unsafe(`DROP ROLE "${runtimeRole}"`);
    if (migratorCreated) await admin.unsafe(`DROP ROLE "${migrationRole}"`);
    await admin.end({ timeout: 5 });
    await rm(previous, { recursive: true, force: true });
  }
}, 120_000);
