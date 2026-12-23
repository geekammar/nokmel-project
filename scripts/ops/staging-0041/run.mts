import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { lstatSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { checkServerIdentity } from "node:tls";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";

// Immutable reviewed candidate: the exact PR #196 head that Lead approved
// (code review APPROVE, 2026-12-23) with Foundation CI run 51255456235 5/5.
// The apply mode reads migration files ONLY from this pinned commit through
// the workflow's second immutable sparse checkout; it never runs mutable PR
// code with database credentials.
export const reviewed = {
  head: "32d8a85e9abb40fc3efcc5d8e9d804647c87e7ea",
  tree: "b4b17aa987a741cc15205fa40bf8128513b41747",
  journal: "cbf41b88d5fc4201ce26b094262f19901ebd55844e08e8636a9b677c26d93e2e",
  priorTag: "0040_scoped_channel_buyers",
  priorWhen: 1797792010000,
  priorHash: "5e27ad9c6826b437e280dcca4b5d2eb170e507fc183d575a76a0d60ebdfa20be",
  newTag: "0041_managed_bot_enrollment",
  newWhen: 1797960000000,
  newHash: "afe41c8309c98578cb47d1c629f9c287faff47689e1fe06da3fa20fd438e0d35",
  ciRun: "51255456235",
  ciWorkflowId: 434929661,
} as const;

// Reviewed isolated Staging target identity. The endpoint fingerprint is the
// same reviewed pin as the Staging inbox operator and the Afnan staging plan:
// sha256(["<direct Neon endpoint host>", database, migrator, runtime]).
// The host arrives only as a protected environment secret at apply time.
export const targetPin = {
  database: "nokmel_staging_clean",
  migrator: "nokmel_migrator",
  runtime: "nokmel_render_staging",
  endpointFingerprint: "ef49c48c60c81315fdb67a5e52c712db16c68727b4cbc31c30c75096c547abb4",
} as const;

// The exact reviewed least-privilege runtime contract for managed_bot_enrollments.
export const grantedColumns = [
  "owner_id", "telegram_user_id", "status", "approved_by", "approved_at", "revoked_at", "reviewed_at",
] as const;

// The three audit labels migration 0041 appends to administrative_audit_action.
export const auditLabels = [
  "store.managed_bots.approve", "store.managed_bots.revoke", "store.managed_bots.restore",
] as const;

type Target = { host: string; database: string; migrator: string; runtime: string };
type Row = Record<string, unknown>;
type Query = (sql: string, params?: unknown[]) => Promise<Row[]>;
type Source = { expected: { hash: string; created_at: string }[] };
type Phase = "0041-absent" | "0041-ungranted" | "0041-ready";
type Begin = <T>(write: boolean, operation: (query: Query, migrateReviewed: () => Promise<void>) => Promise<T>) => Promise<T>;
export type { Begin, Query, Row, Source, Target };

const fail = (label: string): never => { throw new Error(label); };
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const hash = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const expectOne = (rows: Row[]) => rows.length === 1 ? rows[0] : fail("catalog cardinality");

export function parseSource(read: (path: string) => Buffer, journalPin: string = reviewed.journal): Source {
  const bytes = read("meta/_journal.json");
  if (hash(bytes) !== journalPin) fail("journal fingerprint");
  const { entries } = JSON.parse(bytes.toString("utf8")) as {
    entries: { idx: number; tag: string; when: number; breakpoints: boolean }[];
  };
  if (!Array.isArray(entries) || entries.length !== 42 || entries.some((e, i) => e.idx !== i ||
      !/^[0-9]{4}_[a-z0-9_]+$/.test(e.tag) || !Number.isSafeInteger(e.when) || !e.breakpoints ||
      (i > 0 && entries[i - 1].when >= e.when))) fail("journal shape");
  const sql = entries.map(e => read(e.tag + ".sql"));
  const expected = entries.map((e, i) => ({ hash: hash(sql[i]), created_at: String(e.when) }));
  const statements = sql[41].toString("utf8").split("--> statement-breakpoint").map(s => s.trim());
  if (statements.length !== 5 || statements.some(s => !s) ||
      !statements[0].startsWith('CREATE TABLE "managed_bot_enrollments"') ||
      !statements.every(s => !s.includes("GRANT")) ||
      !statements[4].includes('REVOKE ALL ON TABLE "managed_bot_enrollments" FROM PUBLIC')) fail("SQL boundaries");
  if (!same([entries[40].tag, entries[40].when, expected[40].hash],
      [reviewed.priorTag, reviewed.priorWhen, reviewed.priorHash]) ||
      !same([entries[41].tag, entries[41].when, expected[41].hash],
      [reviewed.newTag, reviewed.newWhen, reviewed.newHash])) fail("SQL fingerprint");
  return { expected };
}

function reviewedSource(folder: string): Source {
  const gitEnv = { PATH: process.env.PATH ?? "", LANG: "C", GIT_CONFIG_NOSYSTEM: "1", NODE_ENV: "production" as const };
  const git = (...args: string[]) => execFileSync("git", args, { cwd: folder,
    encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], env: gitEnv,
  });
  if (git("rev-parse", "HEAD").trim() !== reviewed.head || git("rev-parse", "HEAD^{tree}").trim() !== reviewed.tree ||
      git("status", "--porcelain", "--untracked-files=all", "--", "drizzle")) fail("immutable source");  return parseSource(name => {
    const path = "drizzle/" + name;
    if (!/^100644 blob [a-f0-9]{40}\t/.test(git("ls-tree", reviewed.head, "--", path)) ||
        !lstatSync(resolve(folder, path)).isFile()) fail("reviewed file type");
    const bytes = readFileSync(resolve(folder, path));
    if (!bytes.equals(Buffer.from(git("show", reviewed.head + ":" + path)))) fail("reviewed file bytes");
    return bytes;
  });
}

export function validate0041Transport(url: string, host: string) {
  // Same endpoint host shape as the reviewed Staging inbox operator for the
  // same isolated database (direct Neon endpoint, never a pooler).
  if (!/^ep-[a-z0-9-]+\.c-[0-9]+\.[a-z0-9-]+\.aws\.neon\.tech$/.test(host) ||
      host.split(".")[0].endsWith("-pooler")) fail("unapproved Stage target host");
  const u = new URL(url);
  const keys = [...u.searchParams.keys()];
  if (!["postgres:", "postgresql:"].includes(u.protocol) || u.hostname !== host ||
      u.pathname !== "/" + targetPin.database || u.username !== targetPin.migrator ||
      (u.port && u.port !== "5432") || !u.password || u.hash ||
      new Set(keys).size !== keys.length ||
      keys.some(k => k !== "sslmode" && k !== "channel_binding") ||
      !["require", "verify-full"].includes(u.searchParams.get("sslmode") ?? "") ||
      u.searchParams.get("channel_binding") !== "require") fail("unapproved Stage URI options");
  const fingerprint = createHash("sha256")
    .update(JSON.stringify([host, targetPin.database, targetPin.migrator, targetPin.runtime])).digest("hex");
  if (fingerprint !== targetPin.endpointFingerprint) fail("unreviewed Stage target");
  // Never rewrite or remove parameters; also require TLS verification as client options.
  return url;
}

// The two documented Neon-managed roles inherently read/write all data via
// PostgreSQL's broad data roles. Recognize only the reviewed provider topology;
// explicit ACLs on managed_bot_enrollments are still checked separately below.
// https://neon.com/docs/manage/roles#the-neonsuperuser-role
const neonProviderTopology = `(
  rolname IN ('neon_superuser','neon_service') AND rolcanlogin = (rolname='neon_service')
  AND rolcreaterole AND rolcreatedb AND rolreplication AND rolbypassrls
  AND pg_has_role(oid, 'pg_read_all_data', 'USAGE') AND pg_has_role(oid, 'pg_write_all_data', 'USAGE')
  AND NOT pg_has_role($2::name, rolname, 'MEMBER') AND NOT pg_has_role($2::name, rolname, 'SET')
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

// Independent identity proof for the effective runtime role BEFORE any grant:
// the role must already exist and hold exactly the runtime's reviewed
// privileges on unrelated objects, must not be a member of the migrator or of
// the global data roles, and must not be able to mutate memberships/buyers.
// The runtime credential is never fetched or used by this operator.
async function checkIdentity(q: Query, t: Target) {
  const info = expectOne(await q(`
    SELECT current_database() AS db, current_user AS actor, session_user AS session_actor, pg_is_in_recovery() AS replica,
      (SELECT relowner::regrole::text FROM pg_class WHERE oid='public.memberships'::regclass) AS membership_owner,
      EXISTS (SELECT 1 FROM pg_roles WHERE rolname=$1::name) AS runtime_exists,
      (SELECT rolsuper FROM pg_roles WHERE rolname=$1::name) AS runtime_super,
      (SELECT rolcanlogin FROM pg_roles WHERE rolname=$1::name) AS runtime_login,
      NOT pg_has_role($1::name,$2::name,'MEMBER') AS runtime_not_migrator_member,
      NOT pg_has_role($1::name,$2::name,'SET') AS runtime_not_migrator_set,
      NOT pg_has_role($1::name,'pg_read_all_data','MEMBER') AS runtime_not_global_read,
      NOT pg_has_role($1::name,'pg_write_all_data','MEMBER') AS runtime_not_global_write,
      (has_table_privilege($1::name,'public.memberships','SELECT') AND
        has_table_privilege($1::name,'public.channel_buyers','SELECT') AND
        has_table_privilege($1::name,'public.stores','SELECT')) AS runtime_identity_read,
      NOT has_any_column_privilege($1::name,'public.memberships','UPDATE') AS runtime_no_membership_update,
      NOT has_any_column_privilege($1::name,'public.channel_buyers','UPDATE') AS runtime_no_buyer_update,
      NOT EXISTS (SELECT 1 FROM pg_default_acl WHERE defaclrole=current_user::regrole AND defaclobjtype IN ('r','f','n')) AS no_custom_defaults`,
    [t.runtime, t.migrator]));
  if (info.db !== t.database || info.actor !== t.migrator || info.session_actor !== t.migrator ||
      info.replica !== false || info.membership_owner !== t.migrator || info.runtime_super !== false ||
      !info.runtime_exists || !info.runtime_login || !info.runtime_not_migrator_member ||
      !info.runtime_not_migrator_set || !info.runtime_not_global_read || !info.runtime_not_global_write ||
      !info.runtime_identity_read || !info.runtime_no_membership_update || !info.runtime_no_buyer_update ||
      !info.no_custom_defaults) fail("database identity or privileges");
}

const tableColumns = [
  ["store_id", "uuid", true], ["owner_id", "uuid", true], ["telegram_user_id", "text", false],
  ["status", "text", true], ["approved_by", "uuid", true], ["approved_at", "timestamp with time zone", true],
  ["revoked_at", "timestamp with time zone", false], ["reviewed_at", "timestamp with time zone", true],
] as const;

async function tableShape(q: Query, oid: number, t: Target): Promise<{ absent: boolean; granted: boolean }> {
  const owner = expectOne(await q(`SELECT pg_get_userbyid(relowner) AS owner FROM pg_class WHERE oid=$1`, [oid]));
  if (owner.owner !== t.migrator) fail("table owner");
  const columns = await q(`SELECT a.attname AS name, format_type(a.atttypid, a.atttypmod) AS type, a.attnotnull AS notnull
    FROM pg_attribute a WHERE a.attrelid=$1::oid AND a.attnum > 0 AND NOT a.attisdropped ORDER BY a.attnum`, [oid]);
  if (!same(columns.map(c => [c.name, c.type, c.notnull]), [...tableColumns])) fail("table columns");
  const pk = await q(`SELECT a.attname AS name FROM pg_constraint k
    JOIN pg_attribute a ON a.attrelid=k.conrelid AND a.attnum=k.conkey[1]
    WHERE k.conrelid=$1::oid AND k.contype='p' AND cardinality(k.conkey)=1`, [oid]);
  if (!same(pk.map(r => r.name), ["store_id"])) fail("primary key");
  const fks = await q(`SELECT k.confdeltype::text AS del, c.relname AS target, a.attname AS column
    FROM pg_constraint k JOIN pg_class c ON c.oid=k.confrelid
    JOIN pg_attribute a ON a.attrelid=k.conrelid AND a.attnum=k.conkey[1]
    WHERE k.conrelid=$1::oid AND k.contype='f' AND cardinality(k.conkey)=1 AND cardinality(k.confkey)=1
    ORDER BY a.attname`, [oid]);
  if (!same(fks.map(f => [f.column, f.target, f.del]),
      [["approved_by", "users", "r"], ["owner_id", "users", "r"], ["store_id", "stores", "c"]])) fail("foreign keys");
  const checks = await q(`SELECT k.conname AS name, k.convalidated AS validated
    FROM pg_constraint k WHERE k.conrelid=$1::oid AND k.contype='c' ORDER BY k.conname`, [oid]);
  if (!same(checks.map(c => [c.name, c.validated]),
      [["managed_bot_enrollments_revoked_state", true], ["managed_bot_enrollments_status", true],
       ["managed_bot_enrollments_telegram_id", true]])) fail("check constraints");
  // Explicit table-level ACL: only the owner defaults, plus (when granted)
  // the runtime SELECT/INSERT entries from the migrator, never grantable,
  // and no PUBLIC row. The reviewed column UPDATE right lives only in the
  // column ACLs below (PostgreSQL records GRANT UPDATE(cols) there, not as
  // a table-level entry). PostgreSQL 17+ adds MAINTAIN to the owner default.
  const version = expectOne(await q("SELECT current_setting('server_version_num')::int AS v")).v as number;
  const ownerPrivileges = ["SELECT", "INSERT", "UPDATE", "DELETE", "TRUNCATE", "REFERENCES", "TRIGGER",
    ...(version >= 170000 ? ["MAINTAIN"] : [])];
  const aclKey = (r: Row) => [r.grantee, r.grantor, r.privilege, r.delegate].join(":");
  const relAcl = await q(`SELECT coalesce(r.rolname,'PUBLIC') AS grantee, pg_get_userbyid(a.grantor) AS grantor,
      a.privilege_type AS privilege, a.is_grantable AS delegate
    FROM pg_class c CROSS JOIN LATERAL aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) a
    LEFT JOIN pg_roles r ON r.oid=a.grantee WHERE c.oid=$1`, [oid]);
  const ownerSet = ownerPrivileges.map(p => t.migrator + ":" + t.migrator + ":" + p + ":false").sort();
  const runtimeTableSet = ["SELECT", "INSERT"]
    .map(p => t.runtime + ":" + t.migrator + ":" + p + ":false").sort();
  const granted = same(relAcl.map(aclKey).sort(), [...ownerSet, ...runtimeTableSet].sort());
  if (!granted && !same(relAcl.map(aclKey).sort(), ownerSet)) fail("table ACL");
  if (relAcl.some(r => r.grantee === "PUBLIC")) fail("PUBLIC table rights");
  // Column-level ACLs: exactly the seven reviewed columns for the runtime
  // when granted; none at all before the grant phase.
  const colAcl = await q(`SELECT a.attname AS name, coalesce(r.rolname,'PUBLIC') AS grantee,
      pg_get_userbyid(x.grantor) AS grantor, x.privilege_type AS privilege, x.is_grantable AS delegate
    FROM pg_attribute a LEFT JOIN LATERAL aclexplode(a.attacl) x ON true
    LEFT JOIN pg_roles r ON r.oid=x.grantee
    WHERE a.attrelid=$1::oid AND a.attnum > 0 AND NOT a.attisdropped AND x.privilege_type IS NOT NULL
    ORDER BY a.attnum`, [oid]);
  const expectedCols = granted ? [...grantedColumns] : [];
  if (!same(colAcl.map(c => [c.name, c.grantee, c.grantor, c.privilege, c.delegate]),
      expectedCols.map(c => [c, t.runtime, t.migrator, "UPDATE", false]))) fail("column ACL");
  return { absent: false, granted };
}

async function findTable(q: Query): Promise<{ absent: boolean; oid: number }> {
  const rows = await q(`SELECT c.oid FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relname='managed_bot_enrollments' AND c.relkind='r'`);
  if (rows.length === 0) return { absent: true, oid: 0 };
  return { absent: false, oid: expectOne(rows).oid as number };
}

async function enumState(q: Query) {
  const labels = await q(`SELECT e.enumlabel AS label FROM pg_enum e
    WHERE e.enumtypid='public.administrative_audit_action'::regtype ORDER BY e.enumsortorder`);
  const all = labels.map(l => l.label as string);
  let cursor = -1;
  for (const label of auditLabels) {
    const at = all.indexOf(label);
    if (at <= cursor) fail("audit enum labels");
    cursor = at;
  }
}

// Effective-rights sweep: every non-superuser login/inherit role must have
// exactly the reviewed rights on the table (owner and runtime aside, and the
// provider-managed Neon roles aside). The runtime may hold only
// SELECT/INSERT + the seven UPDATE columns, never with grant option.
async function effectiveRights(q: Query, oid: number, t: Target, granted: boolean) {
  const rights = await q(`
    SELECT rolname AS role,
      has_table_privilege(oid, $1::oid, 'SELECT') AS sel,
      has_table_privilege(oid, $1::oid, 'INSERT') AS ins,
      has_table_privilege(oid, $1::oid, 'UPDATE') AS upd,
      has_table_privilege(oid, $1::oid, 'DELETE') AS del,
      has_table_privilege(oid, $1::oid, 'TRUNCATE') AS trunc,
      has_table_privilege(oid, $1::oid, 'REFERENCES') AS refs,
      has_table_privilege(oid, $1::oid, 'TRIGGER') AS trig,
      has_table_privilege(oid, $1::oid, 'SELECT WITH GRANT OPTION') AS sel_opt,
      has_table_privilege(oid, $1::oid, 'INSERT WITH GRANT OPTION') AS ins_opt,
      has_table_privilege(oid, $1::oid, 'UPDATE WITH GRANT OPTION') AS upd_opt,
      ${neonProviderTopology} AS neon_provider
    FROM pg_roles WHERE NOT rolsuper AND NOT (left(rolname,3)='pg_' AND NOT rolcanlogin)
    ORDER BY rolname`, [oid, t.runtime]);
  if (!rights.some(r => r.role === t.runtime)) fail("runtime role missing");
  for (const r of rights) {
    if (r.role === t.migrator) continue;
    if (r.role === t.runtime) {
      const expectRight = (value: unknown, wanted: boolean) => value === wanted;
      // The reviewed UPDATE right is column-scoped only, so the table-level
      // UPDATE privilege stays false; the per-column check below proves it.
      if (!expectRight(r.sel, granted) || !expectRight(r.ins, granted) || !expectRight(r.upd, false) ||
          !expectRight(r.del, false) || !expectRight(r.trunc, false) || !expectRight(r.refs, false) ||
          !expectRight(r.trig, false) || r.sel_opt !== false || r.ins_opt !== false || r.upd_opt !== false) fail("runtime effective rights");
      const columns = await q(`SELECT a.attname AS name,
          has_column_privilege($1::name, a.attrelid, a.attname, 'UPDATE') AS upd
        FROM pg_attribute a WHERE a.attrelid=$2::oid AND a.attnum > 0 AND NOT a.attisdropped ORDER BY a.attnum`,
        [t.runtime, oid]);
      const expected = tableColumns.map(([name]) => [name, granted && (grantedColumns as readonly string[]).includes(name)]);
      if (!same(columns.map(c => [c.name, c.upd]), expected)) fail("runtime column rights");
      continue;
    }
    if (r.neon_provider === true) continue;
    if (r.sel || r.ins || r.upd || r.del || r.trunc || r.refs || r.trig ||
        r.sel_opt || r.ins_opt || r.upd_opt) fail("unexpected effective role rights");
  }
}

async function readLedger(q: Query, source: Source): Promise<"before" | "after"> {
  const rows = await q("SELECT hash, created_at::text AS created_at FROM drizzle.__drizzle_migrations ORDER BY created_at,id");
  if (same(rows, source.expected.slice(0, 41))) return "before";
  if (same(rows, source.expected)) return "after";
  return fail("unexpected live ledger");
}

async function state(q: Query, t: Target, source: Source): Promise<Phase> {
  await checkIdentity(q, t);
  const ledger = await readLedger(q, source);
  const table = await findTable(q);
  if (ledger === "before" && table.absent) return "0041-absent";
  if (ledger === "after" && !table.absent) {
    await enumState(q);
    const { granted } = await tableShape(q, table.oid, t);
    await effectiveRights(q, table.oid, t, granted);
    return granted ? "0041-ready" : "0041-ungranted";
  }
  return fail("unexpected 0041 state");
}

export async function operate0041(begin: Begin, t: Target, source: Source, mode: "inspect" | "apply"): Promise<Phase> {
  if (mode !== "inspect" && mode !== "apply") fail("operation");
  const s = (q: Query) => state(q, t, source);
  const initial = await begin(false, s);
  if (mode === "inspect" || initial === "0041-ready") return initial;
  if (initial !== "0041-absent") fail("unexpected 0041 start state");
  await begin(true, async (q, migrateReviewed) => {
    await q("LOCK TABLE drizzle.__drizzle_migrations IN EXCLUSIVE MODE");
    const locked = await s(q);
    if (locked === "0041-ready") return;
    if (locked !== "0041-absent") fail("unexpected locked start state");
    // The pinned official migrator runs the reviewed 0041 SQL through the
    // already-open transaction (savepoint). The reviewed 0041 statements are
    // intentionally unqualified, so the search path switches to public only
    // for this narrow, byte-pinned migration window and returns to the
    // guarded catalog path before any state check. DDL, the Drizzle ledger
    // insert and the two reviewed grants below commit together; a failure
    // rolls everything back, so no partial application can survive this
    // operator.
    await q("SET LOCAL search_path TO public, pg_temp");
    await migrateReviewed();
    await q("SET LOCAL search_path TO pg_catalog, pg_temp");
    if (await s(q) !== "0041-ungranted") fail("0041 migration readback");
    if (!/^[a-z][a-z0-9_]{0,62}$/.test(t.runtime)) fail("runtime identifier");
    const role = '"' + t.runtime + '"';
    await q("GRANT SELECT, INSERT ON TABLE public.managed_bot_enrollments TO " + role);
    await q("GRANT UPDATE (owner_id, telegram_user_id, status, approved_by, approved_at, revoked_at, reviewed_at) ON TABLE public.managed_bot_enrollments TO " + role);
    if (await s(q) !== "0041-ready") fail("0041 grant readback");
  });
  const final = await begin(false, s);
  if (final !== "0041-ready") fail("0041 durable readback");
  return final;
}

function operatorBegin(db: ReturnType<typeof postgres>, migrationFolder: string): Begin {
  return <T,>(write: boolean, operation: (query: Query, migrateReviewed: () => Promise<void>) => Promise<T>) =>
    db.begin(write ? "read write" : "read only", async client => {
      const query: Query = async (text, args = []) => await client.unsafe(text, args as never) as unknown as Awaited<ReturnType<Query>>;
      await query("SET LOCAL statement_timeout = '12000ms'");
      await query("SET LOCAL lock_timeout = '5000ms'");
      await query("SET LOCAL search_path TO pg_catalog, pg_temp");
      // postgres.js exposes client.begin as a nested savepoint on a
      // transaction client; Drizzle consumes that native API, so the
      // migration and its journal insert stay on this session's transaction.
      const migrateReviewed = () => {
        const options = { ...db.options, parsers: { ...db.options.parsers }, serializers: { ...db.options.serializers } };
        const scoped = Object.assign(client, { options }) as unknown as ReturnType<typeof postgres>;
        return migrate(drizzle(scoped), { migrationsFolder: migrationFolder });
      };
      return operation(query, migrateReviewed);
    }) as Promise<T>;
}

async function main() {
  let step = "runner/source";
  let db: ReturnType<typeof postgres> | undefined;
  try {
    const e = process.env;
    if (process.argv.length !== 2 || e.GITHUB_EVENT_NAME !== "workflow_dispatch" ||
        e.GITHUB_REPOSITORY !== "geekammar/nokmel-project" || e.GITHUB_REPOSITORY_ID !== "1476948305" ||
        e.GITHUB_RUN_ATTEMPT !== "1" || e.GITHUB_REF !== "refs/heads/main" ||
        e.GITHUB_REF_PROTECTED !== "true" || e.RUNNER_DEBUG === "1" ||
        !/^[a-f0-9]{40}$/.test(e.GITHUB_SHA ?? "") || e.GITHUB_WORKFLOW_SHA !== e.GITHUB_SHA ||
        e.GITHUB_WORKFLOW_REF !== "geekammar/nokmel-project/.github/workflows/staging-0041.yml@refs/heads/main") fail("runner context");
    const rawMode = e.NOKMEL_STAGE_0041_OPERATION;
    if (rawMode !== "inspect" && rawMode !== "apply") fail("operation");
    const mode = rawMode as "inspect" | "apply";
    const folder = resolve("reviewed-migration");
    const source = reviewedSource(folder);
    step = "target/transport";
    const host = e.NOKMEL_STAGE_0041_DB_HOST ?? "";
    if (e.NOKMEL_STAGE_0041_DB_NAME !== targetPin.database || e.NOKMEL_STAGE_0041_MIGRATOR !== targetPin.migrator ||
        e.NOKMEL_STAGE_0041_RUNTIME_ROLE !== targetPin.runtime) fail("secret metadata mismatch");
    if (e.NODE_TLS_REJECT_UNAUTHORIZED === "0" || e.NODE_OPTIONS || e.NODE_EXTRA_CA_CERTS ||
        e.SSL_CERT_FILE || e.SSL_CERT_DIR || Object.keys(e).some(k => /^PG[A-Z_]/.test(k))) fail("TLS overrides");
    const url = validate0041Transport(e.NOKMEL_STAGE_0041_MIGRATION_URL ?? "", host);
    delete e.NOKMEL_STAGE_0041_MIGRATION_URL;
    db = postgres(url, { max: 1, connect_timeout: 8, prepare: false, onnotice: () => {},
      channel_binding: "require", ssl: { rejectUnauthorized: true, minVersion: "TLSv1.2",
        checkServerIdentity: (_host, cert) => checkServerIdentity(host, cert) } });
    step = "guarded transactions";
    const target = { host, database: targetPin.database, migrator: targetPin.migrator, runtime: targetPin.runtime };
    const phase = await operate0041(operatorBegin(db, resolve(folder, "drizzle")), target, source, mode);
    console.log("Isolated Staging 0041 state: " + phase);
  } catch {
    console.error("Isolated Staging 0041 stopped in " + step + ". No target or provider details printed. Inspect before any retry.");
    process.exitCode = 1;
  } finally {
    if (db) try { await db.end({ timeout: 5 }); } catch { process.exitCode = 1; }
  }
}

if (import.meta.main) void main();
