import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { checkServerIdentity } from "node:tls";
import postgres from "postgres";

const fixtureLogin = "nokmel_staging_inbox_fixture";
const database = "nokmel_staging_clean";
const definer = "nokmel_migrator";
// Same independent target fingerprint as the reviewed isolated Staging
// migration. It proves a host pin, not possession or use of its credential.
const targetFingerprint = "ef49c48c60c81315fdb67a5e52c712db16c68727b4cbc31c30c75096c547abb4";
const fail = () => { throw new Error("Staging inbox credential or operator preflight failed."); };

export function validateInboxTransport(connection: string, host: string) {
  if (!/^ep-[a-z0-9-]+\.c-[0-9]+\.[a-z0-9-]+\.aws\.neon\.tech$/.test(host) || host.split(".")[0].endsWith("-pooler")) fail();
  const pinned = createHash("sha256").update(JSON.stringify([host, database, definer, "nokmel_render_staging"])).digest("hex");
  if (pinned !== targetFingerprint) fail();
  const url = new URL(connection);
  const keys = [...url.searchParams.keys()].sort().join(",");
  if (!["postgres:", "postgresql:"].includes(url.protocol) || url.hostname !== host ||
      url.pathname !== "/" + database || url.username !== fixtureLogin ||
      (url.port && url.port !== "5432") || !url.password || url.hash ||
      keys !== "channel_binding,sslmode" || url.searchParams.get("channel_binding") !== "require" ||
      !["require", "verify-full"].includes(url.searchParams.get("sslmode") || "")) fail();
  return connection;
}

async function main() {
  const op = process.env.OPERATION;
  if (op !== "plan" && op !== "apply") fail();
  const host = process.env.EXPECTED_HOST || "";
  const url = validateInboxTransport(process.env.FIXTURE_DATABASE_URL || "", host);
  const setup = readFileSync(new URL("./install.sql", import.meta.url), "utf8");
  const source = setup.match(/AS \$fixture\$([\s\S]*?)\$fixture\$;/)?.[1];
  if (!source) fail();
  const client = postgres(url, { max: 1, prepare: false, connect_timeout: 8, channel_binding: "require",
    onnotice: () => {}, ssl: { rejectUnauthorized: true, minVersion: "TLSv1.2",
      checkServerIdentity: (_name, cert) => checkServerIdentity(host, cert) } });
  try {
    const result = await client.begin(async tx => {
      if (op === "plan") await tx`set transaction read only`;
      await tx`set local search_path = pg_catalog, pg_temp`;
      await tx`set local statement_timeout = '15s'`;
      await tx`set local lock_timeout = '3s'`;
      const rows = await tx`
        SELECT p.prosrc AS source
        FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_roles login_role ON login_role.rolname = current_user
        WHERE current_database() = ${database} AND current_user = ${fixtureLogin} AND session_user = current_user
          AND NOT login_role.rolsuper AND NOT login_role.rolcreatedb AND NOT login_role.rolcreaterole
          AND NOT login_role.rolreplication AND NOT login_role.rolbypassrls
          AND NOT EXISTS (SELECT FROM pg_catalog.pg_auth_members m WHERE m.member = login_role.oid)
          AND NOT has_database_privilege(current_user, current_database(), 'CREATE')
          AND NOT has_schema_privilege(current_user, 'public', 'CREATE')
          AND NOT has_schema_privilege(current_user, 'nokmel_private', 'CREATE')
          AND NOT EXISTS (
            SELECT FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
            WHERE n.nspname IN ('public','nokmel_private') AND c.relkind IN ('r','p','v','m','f')
              AND (has_table_privilege(current_user,c.oid,'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
                OR has_any_column_privilege(current_user,c.oid,'SELECT, INSERT, UPDATE, REFERENCES'))
          )
          AND NOT EXISTS (
            SELECT FROM pg_catalog.pg_proc f JOIN pg_catalog.pg_namespace ns ON ns.oid = f.pronamespace
            WHERE ns.nspname = 'nokmel_private' AND f.oid <> p.oid
              AND has_function_privilege(current_user, f.oid, 'EXECUTE')
          )
          AND p.oid = to_regprocedure('nokmel_private.seed_staging_inbox_once(boolean)')
          AND p.proowner = (SELECT oid FROM pg_catalog.pg_roles WHERE rolname = ${definer})
          AND p.proconfig = ARRAY['search_path=pg_catalog, pg_temp'] AND p.prosecdef AND p.proisstrict
          AND has_function_privilege(current_user,p.oid,'EXECUTE')
          AND p.proacl IS NOT NULL
          AND NOT EXISTS (
            SELECT FROM aclexplode(p.proacl) g
            WHERE g.grantee <> p.proowner AND (g.grantee <> login_role.oid OR g.is_grantable)
          )`;
      if (rows.length !== 1 || rows[0]?.source !== source) fail();
      const [row] = await tx`select nokmel_private.seed_staging_inbox_once(${op === "apply"}::boolean) as result`;
      const answers = op === "plan" ? ["ready", "already-seeded"] : ["seeded", "already-seeded"];
      if (typeof row?.result !== "string" || !answers.includes(row.result)) fail();
      return row.result;
    });
    // Never expose the driver error, connection, source, or any row contents.
    console.log(JSON.stringify({ operation: op, result }));
  } finally {
    await client.end({ timeout: 3 });
  }
}

if (import.meta.main) {
  main().catch(() => {
    console.error("Isolated Staging inbox fixture preflight or transaction failed.");
    process.exitCode = 1;
  });
}
