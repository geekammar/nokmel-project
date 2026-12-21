import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { lstatSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { checkServerIdentity } from "node:tls";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";

const head = "d0a2aa8e0a956cd0344fdc0ae0cb1687935aa999";
const isolatedTargetFingerprint = "ef49c48c60c81315fdb67a5e52c712db16c68727b4cbc31c30c75096c547abb4";
const tree = "902301d42332b4845820cae09572acaea135c29f";
const prior = { idx: 38, when: 1797777686095, tag: "0038_merchant_viewer_role",
  hash: "fd91cef723295d11df863b71b8d407dd4e023df25fd08c74abf3edc2c6f95a9b" };
const reviewed = { idx: 39, when: 1797787400000, tag: "0039_scoped_membership_lock",
  hash: "70ccb165ee111585fc9f14737332e3292fdc0db3726d485e3e9337eb5369ef29" };
const fail = (message: string): never => { throw new Error(message); };
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

type Target = { host: string; database: string; migrator: string; runtime: string };
type Migration = { expected: { hash: string; created_at: string }[]; body: string; folder: string };

function readMigration(folder: string): Migration {
  const read = (name: string) => {
    const path = resolve(folder, name);
    if (!lstatSync(path).isFile()) fail("untrusted migration file");
    return readFileSync(path, "utf8");
  };
  const journal = JSON.parse(read("meta/_journal.json")).entries as Array<{ idx: number; tag: string; when: number }>;
  if (journal.length !== 40 || journal.some((e, i) => e.idx !== i || !/^[0-9]{4}_[a-z0-9_]+$/.test(e.tag)
    || !Number.isSafeInteger(e.when) || (i > 0 && journal[i-1].when >= e.when))) fail("unexpected journal");
  const files = journal.map(e => read(e.tag + ".sql"));
  const expected = journal.map((e, i) => ({ hash: createHash("sha256").update(files[i]).digest("hex"), created_at: String(e.when) }));
  for (const spec of [prior, reviewed]) {
    if (journal[spec.idx]?.tag !== spec.tag || journal[spec.idx]?.when !== spec.when || expected[spec.idx]?.hash !== spec.hash) fail("unexpected reviewed SQL");
  }
  const body = files[39].match(/AS \$fn\$([\s\S]*?)\$fn\$;/)?.[1] ?? fail("invalid reviewed body");
  const statements = files[39].split("--> statement-breakpoint").map(s => s.trim());
  if (statements.length !== 4 || statements.some(s => !s)) fail("invalid reviewed SQL boundaries");
  return { expected, body, folder };
}

function checkFiles() {
  const source = resolve("reviewed-migration");
  const git = (...args: string[]) => execFileSync("git", args, { cwd: source,
    encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], env: { PATH: process.env.PATH, LANG: "C", GIT_CONFIG_NOSYSTEM: "1" },
  }).trim();
  if (git("rev-parse", "HEAD") !== head || git("rev-parse", "HEAD^{tree}") !== tree ||
    git("status", "--porcelain", "--untracked-files=no")) fail("immutable reviewed source mismatch");
  return readMigration(resolve(source, "drizzle"));
}

function validateTransport(url: string, target: Target) {
  if (!/^[a-z0-9.-]+\.neon\.tech$/.test(target.host) || target.host.includes("-pooler.") ||
    !/^[a-z][a-z0-9_]{0,62}$/.test(target.database) || !target.database.includes("staging") ||
    !/^[a-z][a-z0-9_]{0,62}$/.test(target.runtime) || !target.runtime.includes("staging") ||
    !/^[a-z][a-z0-9_]{0,62}$/.test(target.migrator) || target.migrator === target.runtime) fail("unapproved Stage target metadata");
  const fingerprint = createHash("sha256").update(JSON.stringify([target.host, target.database, target.migrator, target.runtime])).digest("hex");
  if (fingerprint !== isolatedTargetFingerprint) fail("unreviewed Stage target");
  const u = new URL(url);
  const keys = [...u.searchParams.keys()];
  if (!["postgres:", "postgresql:"].includes(u.protocol) || u.hostname !== target.host ||
    u.pathname !== "/" + target.database || u.username !== target.migrator || (u.port && u.port !== "5432") ||
    !u.password || u.hash || new Set(keys).size !== keys.length ||
    keys.some(k => k !== "sslmode" && k !== "channel_binding") ||
    !["require", "verify-full"].includes(u.searchParams.get("sslmode") ?? "") ||
    u.searchParams.get("channel_binding") !== "require") fail("unapproved Stage URI options");
  // Never rewrite/remove parameters; also require TLS verification as client options.
  return url;
}

type Row = Record<string, unknown>;
type Query = (sql: string, params?: unknown[]) => Promise<Row[]>;
const one = async (query: Query, sql: string, args?: unknown[]) => {
  const rows = await query(sql, args);
  if (rows.length !== 1) fail("unexpected catalog cardinality");
  return rows[0];
};
const schemaSql = "SELECT oid, pg_get_userbyid(nspowner) AS owner FROM pg_namespace WHERE nspname='nokmel_private'";
const priorRoleSql = `SELECT current_database() AS db, current_user AS actor, session_user AS session_actor,
  pg_is_in_recovery() AS replica, pg_get_userbyid(c.relowner) AS owner,
  has_table_privilege(current_user,c.oid,'SELECT') AS definer_select,
  has_any_column_privilege(current_user,c.oid,'UPDATE') AS definer_lock,
  has_table_privilege($1::name,c.oid,'SELECT') AS runtime_select,
  has_any_column_privilege($1::name,c.oid,'UPDATE') AS runtime_update,
  has_any_column_privilege($1::name,'public.channel_buyers','UPDATE') AS runtime_buyer_update,
  pg_has_role($1::name,$2::name,'MEMBER') AS runtime_definer
  FROM pg_class c WHERE c.oid='public.memberships'::regclass`;
const funcSql = `SELECT p.oid, pg_get_userbyid(p.proowner) AS owner, l.lanname AS language,
  p.prosecdef AS definer, p.proisstrict AS strict, p.provolatile AS volatility, p.proparallel AS parallel,
  p.proleakproof AS leakproof, p.proretset AS returns_set, to_json(p.proconfig) AS settings,
  p.prosrc AS body,
  pg_get_function_result(p.oid) AS result
  FROM pg_proc p JOIN pg_language l ON l.oid=p.prolang
  WHERE p.oid=to_regprocedure('nokmel_private.lock_membership(uuid, uuid)')`;
const objectSql = `SELECT p.proname AS name FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
  WHERE n.nspname='nokmel_private' ORDER BY p.oid`;
const aclSql = `SELECT 'schema' AS scope, coalesce(r.rolname, 'PUBLIC') AS grantee,
      pg_get_userbyid(a.grantor) AS grantor, a.privilege_type AS privilege, a.is_grantable AS delegate
    FROM pg_namespace n CROSS JOIN LATERAL aclexplode(coalesce(n.nspacl, acldefault('n',n.nspowner))) a
    LEFT JOIN pg_roles r ON r.oid=a.grantee WHERE n.oid=$1
    UNION ALL
    SELECT 'function', coalesce(r.rolname, 'PUBLIC'), pg_get_userbyid(a.grantor), a.privilege_type, a.is_grantable
    FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl, acldefault('f',p.proowner))) a
    LEFT JOIN pg_roles r ON r.oid=a.grantee WHERE p.oid=$2`;
// The two documented Neon-managed roles inherently have schema USAGE via
// PostgreSQL's broad data roles. Recognize only the reviewed provider topology;
// explicit ACLs and private-function privileges are still checked below.
// https://neon.com/docs/manage/roles#the-neonsuperuser-role
const neonImplicitSchemaUsage = `(
  rolname IN ('neon_superuser','neon_service') AND rolcanlogin = (rolname='neon_service')
  AND rolcreaterole AND rolcreatedb AND rolreplication AND rolbypassrls
  AND pg_has_role(oid, 'pg_read_all_data', 'USAGE') AND pg_has_role(oid, 'pg_write_all_data', 'USAGE')
  AND NOT pg_has_role($3::name, rolname, 'MEMBER') AND NOT pg_has_role($3::name, rolname, 'SET')
  AND EXISTS (
    SELECT 1 FROM pg_roles admin_role
    JOIN pg_roles grp ON grp.rolname='neon_superuser'
    JOIN pg_roles svc ON svc.rolname='neon_service'
    JOIN pg_auth_members reader ON reader.roleid='pg_read_all_data'::regrole AND reader.member=grp.oid
      AND reader.grantor=admin_role.oid AND reader.inherit_option AND reader.admin_option
    JOIN pg_auth_members writer ON writer.roleid='pg_write_all_data'::regrole AND writer.member=grp.oid
      AND writer.grantor=admin_role.oid AND writer.inherit_option AND writer.admin_option
    JOIN pg_auth_members service ON service.roleid=grp.oid AND service.member=svc.oid
      AND service.grantor=admin_role.oid AND service.inherit_option AND NOT service.admin_option
    WHERE admin_role.rolname='cloud_admin' AND admin_role.rolsuper AND admin_role.rolcanlogin
  )
)`;
const effectiveSql = `SELECT rolname AS role,
    has_schema_privilege(oid, $1::oid, 'USAGE') AS usage,
    has_schema_privilege(oid, $1::oid, 'CREATE') AS create,
    has_function_privilege(oid, $2::oid, 'EXECUTE') AS exec,
    has_schema_privilege(oid, $1::oid, 'USAGE WITH GRANT OPTION') AS usage_delegate,
    has_function_privilege(oid, $2::oid, 'EXECUTE WITH GRANT OPTION') AS exec_delegate,
    pg_has_role(oid, $3::name, 'SET') AS can_assume_runtime,
    ${neonImplicitSchemaUsage} AS neon_implicit_usage
    FROM pg_roles WHERE NOT rolsuper
      AND NOT (left(rolname,3)='pg_' AND NOT rolcanlogin) ORDER BY rolname`;

async function identity(query: Query, { database, migrator, runtime }: Target) {
  const r = await one(query, priorRoleSql, [runtime, migrator]);
  if (r.db !== database || r.actor !== migrator || r.session_actor !== migrator || r.replica !== false
    || r.owner !== migrator || r.definer_select !== true || r.definer_lock !== true
    || r.runtime_select !== true || r.runtime_update !== false || r.runtime_buyer_update !== false || r.runtime_definer !== false) fail("unexpected identity or membership privileges");
}
async function readLedger(query: Query, expected: Migration["expected"]) {
  const rows = await query("SELECT hash, created_at::text AS created_at FROM drizzle.__drizzle_migrations ORDER BY created_at,id");
  const roles = await query(`SELECT e.enumlabel AS role FROM pg_enum e JOIN pg_type t ON e.enumtypid=t.oid
    JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public' AND t.typname='membership_role'
    ORDER BY e.enumsortorder`);
  if (!same(roles.map(r => r.role), ["owner", "member", "viewer"])) fail("unexpected 0038 membership role enum");
  if (same(rows, expected.slice(0,39))) return 39;
  if (same(rows, expected)) return 40;
  return fail("unexpected live ledger");
}

async function inspectLock(query: Query, ledger: number, body: string, { migrator, runtime }: Target) {
  const namespaces = await query(schemaSql);
  if (ledger === 39) {
    if (namespaces.length !== 0) fail("private schema already exists before 0039");
    return "absent";
  }
  if (namespaces.length !== 1 || namespaces[0].owner !== migrator) fail("incorrect private schema owner");
  const schema = namespaces[0];
  const f = await one(query, funcSql);
  const signatures = await query(objectSql);
  if (signatures.length !== 1 || signatures[0].name !== "lock_membership"
    || f.owner !== migrator || f.language !== "sql" || f.definer !== true || f.strict !== true
    || f.volatility !== "v" || f.parallel !== "u" || f.leakproof !== false || f.returns_set !== true
    || !same(f.settings, ["search_path=pg_catalog, pg_temp"]) || f.body !== body
    || f.result !== "TABLE(id uuid, store_id uuid, user_id uuid, role public.membership_role, status public.membership_status)") {
    fail("incorrect function definition");
  }
  const acl = await query(aclSql, [schema.oid, f.oid]);
  const aclKey = (r: Row) => `${r.scope}:${r.grantee}:${r.grantor}:${r.privilege}:${r.delegate}`;
  const actual = acl.map(aclKey).sort();
  // PostgreSQL records owner privileges as not grantable (grant option is
  // implied by ownership); only fixed entries plus the approved grantee.
  const ownerAcl = [
    `schema:${migrator}:${migrator}:USAGE:false`, `schema:${migrator}:${migrator}:CREATE:false`,
    `function:${migrator}:${migrator}:EXECUTE:false`,
  ].sort();
  const runtimeAcl = [
    ...ownerAcl, `schema:${runtime}:${migrator}:USAGE:false`, `function:${runtime}:${migrator}:EXECUTE:false`,
  ].sort();
  const granted = same(actual, runtimeAcl);
  if (!granted && !same(actual, ownerAcl)) fail("unexpected ACL grants");
  // PostgreSQL's reserved NOLOGIN roles (e.g. pg_read_all_data) have
  // inherent privileges, not custom ACL grants. Check the explicit ACL above
  // and every non-internal role that could inherit or exercise them here.
  const effective = await query(effectiveSql, [schema.oid, f.oid, runtime]);
  if (!effective.some(r => r.role === runtime)) fail("runtime missing from effective ACLs");
  for (const r of effective) {
    if (r.role === migrator) continue;
    if (r.role === runtime) {
      if (r.create || r.usage_delegate || r.exec_delegate || r.usage !== granted || r.exec !== granted) fail("unexpected effective runtime privileges");
    } else if (r.create || r.usage !== (r.neon_implicit_usage === true) || r.exec ||
      r.usage_delegate || r.exec_delegate || r.can_assume_runtime) {
      fail("unexpected effective role privileges");
    }
  }
  return granted ? "ready" : "ungranted";
}

type Begin = <T>(write: boolean, operation: (query: Query, migrateReviewed: () => Promise<void>) => Promise<T>) => Promise<T>;
type RunOperation = "inspect" | "apply";
async function operate(begin: Begin, target: Target, migration: Migration, operation: RunOperation) {
  const { expected, body } = migration;
  async function state(query: Query) {
    await identity(query, target);
    const ledger = await readLedger(query, expected);
    return { ledger, acl: await inspectLock(query, ledger, body, target) };
  }
  async function locked(query: Query) {
    // Serializes this operator even if another run is invoked elsewhere.
    await query("LOCK TABLE drizzle.__drizzle_migrations IN EXCLUSIVE MODE");
    return state(query);
  }

  const initial = await begin(false, state);
  if (operation === "inspect") return initial;

  await begin(true, async (query, migrateReviewed) => {
    const current = await locked(query);
    if (current.acl !== "absent") return; // Exact valid 40 is safe to resume.
    const defaults = await query(`SELECT 1 FROM pg_default_acl
      WHERE defaclrole = current_user::regrole AND defaclobjtype IN ('f','n')`);
    if (defaults.length !== 0) fail("custom private schema or function default ACL");
    // The pinned official migrator uses a savepoint through the already-open
    // postgres.js transaction. The Drizzle ledger, DDL and postflight commit
    // together; no manual journal writes or second DB connection.
    await migrateReviewed();
    const migrated = await state(query);
    if (migrated.ledger !== 40 || migrated.acl !== "ungranted") fail("official migration readback mismatch");
  });
  if ((await begin(false, state)).ledger !== 40) fail("durable ledger readback mismatch");
  await begin(true, async query => {
    const current = await locked(query);
    if (current.acl === "ready") return;
    if (current.acl !== "ungranted") fail("unverified grant phase");
    // An exact protected environment variable, validated as a simple identifier before any connection.
    const runtime = '"' + target.runtime + '"';
    await query("GRANT USAGE ON SCHEMA nokmel_private TO " + runtime);
    await query("GRANT EXECUTE ON FUNCTION nokmel_private.lock_membership(uuid,uuid) TO " + runtime);
    if ((await state(query)).acl !== "ready") fail("grant readback mismatch");
  });
  const final = await begin(false, state);
  if (final.ledger !== 40 || final.acl !== "ready") fail("durable privilege readback mismatch");
  return final;
}

function operatorBegin(db: ReturnType<typeof postgres>, migrationFolder: string): Begin {
  return <T>(write: boolean, operation: (query: Query, migrateReviewed: () => Promise<void>) => Promise<T>) =>
    db.begin(write ? "read write" : "read only", async client => {
      const query: Query = async (text, args = []) => await client.unsafe(text, args as never) as unknown as Awaited<ReturnType<Query>>;
      await query("SET LOCAL statement_timeout = '12000ms'");
      await query("SET LOCAL lock_timeout = '5000ms'");
      await query("SET LOCAL search_path TO pg_catalog, pg_temp");
      // postgres.js 4.1.1 exposes client.begin as a nested savepoint on a
      // transaction client. Drizzle 0.45.4 consumes that native API.
      const migrateReviewed = () => {
        // Scoped postgres.js clients keep query/transaction execution on the
        // original session; supply the pinned Drizzle driver a copy of its
        // required parser/serializer metadata, never a second connection.
        const options = { ...db.options, parsers: { ...db.options.parsers }, serializers: { ...db.options.serializers } };
        const scoped = Object.assign(client, { options }) as unknown as ReturnType<typeof postgres>;
        return migrate(drizzle(scoped), { migrationsFolder: migrationFolder });
      };
      return operation(query, migrateReviewed);
    }) as Promise<T>;
}

async function main() {
  let stage = "immutable source / direct TLS policy";
  let sql: ReturnType<typeof postgres> | undefined;
  try {
    if (process.argv.length !== 2 || process.env.GITHUB_EVENT_NAME !== "workflow_dispatch" ||
      process.env.GITHUB_REPOSITORY !== "geekammar/nokmel-project" || process.env.GITHUB_REF !== "refs/heads/main" ||
      process.env.GITHUB_REF_PROTECTED !== "true" || process.env.RUNNER_DEBUG === "1" ||
      process.env.GITHUB_WORKFLOW_REF !== "geekammar/nokmel-project/.github/workflows/staging-0039.yml@refs/heads/main") fail("untrusted runner context");
    const operation = process.env.NOKMEL_STAGE_0039_OPERATION;
    if (operation !== "inspect" && operation !== "apply") fail("unknown operation");
    const target = { host: process.env.NOKMEL_STAGE_0039_DB_HOST ?? "",
      database: process.env.NOKMEL_STAGE_0039_DB_NAME ?? "", migrator: process.env.NOKMEL_STAGE_0039_MIGRATOR ?? "",
      runtime: process.env.NOKMEL_STAGE_0039_RUNTIME_ROLE ?? "" };
    if (process.env.NODE_TLS_REJECT_UNAUTHORIZED === "0" || process.env.NODE_OPTIONS || process.env.NODE_EXTRA_CA_CERTS ||
      process.env.SSL_CERT_FILE || process.env.SSL_CERT_DIR || Object.keys(process.env).some(k => /^PG[A-Z_]/.test(k))) fail("unexpected TLS override");
    const credential = process.env.NOKMEL_STAGE_0039_MIGRATION_URL;
    delete process.env.NOKMEL_STAGE_0039_MIGRATION_URL;
    const migration = checkFiles();
    const url = validateTransport(credential ?? "", target);
    sql = postgres(url, { max: 1, connect_timeout: 8, prepare: false, onnotice: () => {},
      channel_binding: "require", ssl: { rejectUnauthorized: true, minVersion: "TLSv1.2",
        checkServerIdentity: (_name, cert) => checkServerIdentity(target.host, cert) } });
    stage = "guarded Stage transaction(s)";
    const result = await operate(operatorBegin(sql, migration.folder), target, migration, operation);
    // Public logs report only migration count and a fixed finite status.
    console.log(`Isolated Staging: ${result.ledger} verified ledger rows, helper ${result.acl}.`);
  } catch (error) {
    const code = (error as { code?: unknown })?.code;
    console.error(`Stage operator stopped at ${stage}${typeof code === "string" && /^[A-Z0-9_]{5,32}$/.test(code) ? " [" + code + "]" : ""}. No secret or host printed. Inspect before rerunning any write.`);
    process.exitCode = 1;
  } finally {
    if (sql) try { await sql.end({ timeout: 5 }); } catch { process.exitCode = 1; }
  }
}

if (import.meta.main) void main();
export { neonImplicitSchemaUsage, operate, operatorBegin, readMigration, validateTransport };
export type { Begin, Query };
