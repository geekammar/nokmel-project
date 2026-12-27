import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import postgres from "postgres";
import { expect, test } from "vitest";
import { migrateDatabase } from "../../src/db/migrate";
import { testDatabaseUrl } from "./support";

// Fixed names are required by the real SQL guard. Create only on the disposable
// loopback test server, never reuse or drop an existing database or role.
test("initial Production runtime grant script executes against all 44 migrations and denies elevated operations", async () => {
  const url = testDatabaseUrl();
  const admin = postgres(url, { max: 1, prepare: false, ssl: false });
  let migratorCreated = false, runtimeCreated = false, dbCreated = false;
  let migrator: ReturnType<typeof postgres> | undefined;
  let runtime: ReturnType<typeof postgres> | undefined;
  const database = "nokmel_production";
  const migrationRole = "nokmel_migrator";
  const runtimeRole = "nokmel_render_production";
  // Fixed non-secret credentials only for this disposable local PG fixture.
  const fixturePassword = "nokmel_ci_fixture";
  try {
    await admin.unsafe("CREATE ROLE nokmel_migrator LOGIN PASSWORD 'nokmel_ci_fixture'");
    migratorCreated = true;
    await admin.unsafe("CREATE ROLE nokmel_render_production LOGIN NOINHERIT PASSWORD 'nokmel_ci_fixture'");
    runtimeCreated = true;
    await admin.unsafe("CREATE DATABASE nokmel_production OWNER nokmel_migrator");
    dbCreated = true;
    const endpoint = new URL(url);
    endpoint.pathname = "/" + database;
    endpoint.username = migrationRole;
    endpoint.password = fixturePassword;
    await migrateDatabase(endpoint.toString(), fileURLToPath(new URL("../../drizzle", import.meta.url)));
    migrator = postgres(endpoint.toString(), { max: 1, prepare: false, ssl: false });
    const grantSql = await readFile(new URL("../../scripts/production-runtime-grants.sql", import.meta.url), "utf8");
    await migrator.unsafe(grantSql).simple();
    const [grants] = await migrator`SELECT
      (SELECT count(*)::int FROM information_schema.table_privileges WHERE grantee=${runtimeRole} AND table_schema='public' AND privilege_type='SELECT') AS readable,
      (SELECT count(*)::int FROM information_schema.table_privileges WHERE grantee=${runtimeRole} AND table_schema='public' AND privilege_type='INSERT') AS insertable,
      (SELECT count(DISTINCT table_name)::int FROM information_schema.column_privileges WHERE grantee=${runtimeRole} AND table_schema='public' AND privilege_type='UPDATE') AS updateable,
      (SELECT count(*)::int FROM information_schema.routine_privileges WHERE grantee=${runtimeRole} AND routine_schema='nokmel_private' AND privilege_type='EXECUTE') AS executable`;
    expect(grants).toMatchObject({ readable:64, insertable:63, updateable:43, executable:3 });
    endpoint.username = runtimeRole;
    runtime = postgres(endpoint.toString(), { max: 1, prepare: false, ssl: false });
    const [identity] = await runtime`SELECT current_user AS actor, current_database() AS db`;
    expect(identity).toEqual({actor:runtimeRole,db:database});
    expect(await runtime`SELECT id FROM public.stores`).toHaveLength(0);
    await expect(runtime`CREATE TABLE public.runtime_forbidden(id integer)`).rejects.toThrow(/permission denied/);
    await expect(runtime`SELECT * FROM drizzle.__drizzle_migrations`).rejects.toThrow(/permission denied/);
    await expect(runtime`DELETE FROM public.administrative_audit_events WHERE false`).rejects.toThrow(/permission denied/);
    await expect(runtime`UPDATE public.staging_cod_permits SET consumed_at=now() WHERE false`).rejects.toThrow(/permission denied/);
    await expect(runtime`SELECT nokmel_private.stage_cod_operator('plan-issue','{}'::jsonb,'')`).rejects.toThrow(/permission denied/);
  } finally {
    await runtime?.end({ timeout: 5 });
    await migrator?.end({ timeout: 5 });
    if (dbCreated) await admin.unsafe("DROP DATABASE nokmel_production WITH (FORCE)");
    if (runtimeCreated) await admin.unsafe("DROP ROLE nokmel_render_production");
    if (migratorCreated) await admin.unsafe("DROP ROLE nokmel_migrator");
    await admin.end({ timeout: 5 });
  }
}, 120_000);
