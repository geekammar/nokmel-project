import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { lstatSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { checkServerIdentity } from "node:tls";
import postgres from "postgres";
import { neonImplicitSchemaUsage, operatorBegin, validateTransport, type Begin, type Query } from "./run.mts";

const reviewed = {
  head: "f5c25920fe5513f20d2d73e301052b92bb646345",
  tree: "09d49f78ef8608fe7780bf20e02a1b2baa85b4a1",
  journal: "e8c5d39261f35a63ddff037ab8833d8851bc34e327c9a32481818a5a8c27ba78",
  priorHash: "70ccb165ee111585fc9f14737332e3292fdc0db3726d485e3e9337eb5369ef29",
  newHash: "5e27ad9c6826b437e280dcca4b5d2eb170e507fc183d575a76a0d60ebdfa20be",
};
const definitions = [
  { sig: "nokmel_private.lock_membership(uuid,uuid)", strict: true,
    result: "TABLE(id uuid, store_id uuid, user_id uuid, role public.membership_role, status public.membership_status)" },
  { sig: "nokmel_private.lock_channel_buyer(uuid,uuid)", strict: true,
    result: "TABLE(id uuid, connection_id uuid, provider_bot_id text, provider_user_id text, display_name text, locale public.store_locale)" },
  { sig: "nokmel_private.sync_channel_buyer(uuid,uuid,text,text,text,text,public.store_locale,timestamptz,timestamptz)", strict: false,
    result: "TABLE(id uuid, connection_id uuid, username text)" },
] as const;
type Target = Parameters<typeof validateTransport>[1];
type Source = ReturnType<typeof parseSource>;
type Phase = "0039-ready" | "0040-ungranted" | "0040-ready";
type Row = Awaited<ReturnType<Query>>[number];
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const fail = (label: string): never => { throw new Error(label); };
const hash = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const expectOne = (rows: Row[]) => rows.length === 1 ? rows[0] : fail("catalog cardinality");

export function parseSource(read: (path: string) => Buffer) {
  const bytes = read("meta/_journal.json");
  if (hash(bytes) !== reviewed.journal) fail("journal fingerprint");
  const { entries } = JSON.parse(bytes.toString("utf8")) as {
    entries: { idx: number; tag: string; when: number; breakpoints: boolean }[];
  };
  if (!Array.isArray(entries) || entries.length !== 41 || entries.some((e, i) => e.idx !== i ||
      !/^[0-9]{4}_[a-z0-9_]+$/.test(e.tag) || !Number.isSafeInteger(e.when) || !e.breakpoints ||
      (i > 0 && entries[i - 1].when >= e.when))) fail("journal shape");
  const sql = entries.map(e => read(e.tag + ".sql"));
  const expected = entries.map((e, i) => ({ hash: hash(sql[i]), created_at: String(e.when) }));
  if (!same([entries[39].tag, entries[39].when, expected[39].hash],
      ["0039_scoped_membership_lock", 1797787400000, reviewed.priorHash]) ||
      !same([entries[40].tag, entries[40].when, expected[40].hash],
      ["0040_scoped_channel_buyers", 1797792010000, reviewed.newHash])) fail("SQL fingerprint");
  const body = (statement: string) => statement.match(/AS \$fn\$([\s\S]*?)\$fn\$;/)?.[1] ?? fail("routine body");
  const statements = sql[40].toString("utf8").split("--> statement-breakpoint");
  if (statements.length !== 4 || statements.some(s => !s.trim())) fail("SQL boundaries");
  return { expected, bodies: [body(sql[39].toString("utf8")), body(statements[0]), body(statements[2])] };
}

function reviewedSource(folder: string): Source {
  const git = (...args: string[]) => execFileSync("git", args, { cwd: folder,
    encoding: "utf8", stdio: ["ignore", "pipe", "ignore"],
    env: { PATH: process.env.PATH, LANG: "C", GIT_CONFIG_NOSYSTEM: "1" },
  });
  if (git("rev-parse", "HEAD").trim() !== reviewed.head || git("rev-parse", "HEAD^{tree}").trim() !== reviewed.tree ||
      git("status", "--porcelain", "--untracked-files=all", "--", "drizzle")) fail("immutable source");
  return parseSource(name => {
    const path = "drizzle/" + name;
    if (!/^100644 blob [a-f0-9]{40}\t/.test(git("ls-tree", reviewed.head, "--", path)) ||
        !lstatSync(resolve(folder, path)).isFile()) fail("reviewed file type");
    const bytes = readFileSync(resolve(folder, path));
    if (!bytes.equals(Buffer.from(git("show", reviewed.head + ":" + path)))) fail("reviewed file bytes");
    return bytes;
  });
}

const aclColumns = "grantee::regrole::text AS grantee, grantor::regrole::text AS grantor, privilege_type AS privilege, is_grantable AS delegate";
const catalogRoutine = `
  SELECT p.oid, p.proowner::regrole::text AS owner, l.lanname AS language,
    p.prosecdef AS definer, p.proisstrict AS strict, p.provolatile AS volatility, p.proparallel AS parallel,
    p.proleakproof AS leakproof, p.proretset AS returns_set, to_json(p.proconfig) AS settings,
    p.prosrc AS body, pg_get_function_result(p.oid) AS result
  FROM pg_proc p JOIN pg_language l ON l.oid=p.prolang WHERE p.oid=to_regprocedure($1) AND p.pronargdefaults=0`;

async function checkIdentity(q: Query, t: Target) {
  const info = expectOne(await q(`
    SELECT current_database() AS db, current_user AS actor, session_user AS session_actor, pg_is_in_recovery() AS replica,
      (SELECT relowner::regrole::text FROM pg_class WHERE oid='public.memberships'::regclass) AS membership_owner,
      NOT pg_has_role($1::name,$2::name,'MEMBER') AS runtime_not_owner,
      (has_table_privilege($1::name,'public.memberships','SELECT') AND
        has_table_privilege($1::name,'public.channel_buyers','SELECT')) AS runtime_identity_read,
      NOT has_any_column_privilege($1::name,'public.memberships','UPDATE') AS runtime_no_membership_update,
      NOT has_any_column_privilege($1::name,'public.channel_buyers','UPDATE') AS runtime_no_buyer_update,
      NOT EXISTS (SELECT 1 FROM unnest(ARRAY['public.memberships','public.stores','public.channel_connections','public.channel_buyers']) obj(name)
        WHERE NOT has_table_privilege(current_user,obj.name,'SELECT') OR
          NOT has_any_column_privilege(current_user,obj.name,'UPDATE')) AS owner_can_lock,
      has_table_privilege(current_user,'public.channel_buyers','INSERT') AS owner_buyer_insert,
      NOT EXISTS (SELECT 1 FROM unnest(ARRAY['username','display_name','last_seen_at']) col(name)
        WHERE NOT has_column_privilege(current_user,'public.channel_buyers',col.name,'UPDATE')) AS owner_can_sync,
      NOT EXISTS (SELECT 1 FROM pg_default_acl WHERE defaclrole=current_user::regrole
        AND defaclobjtype IN ('f','n')) AS normal_defaults`, [t.runtime, t.migrator]));
  if (info.db !== t.database || info.actor !== t.migrator || info.session_actor !== t.migrator ||
      info.membership_owner !== t.migrator || info.replica !== false ||
      !["runtime_not_owner","runtime_identity_read","runtime_no_membership_update","runtime_no_buyer_update",
        "owner_can_lock","owner_buyer_insert","owner_can_sync","normal_defaults"].every(k => info[k] === true)) fail("database identity or privileges");
  const roles = await q(`SELECT e.enumlabel AS role FROM pg_enum e
    WHERE e.enumtypid='public.membership_role'::regtype ORDER BY e.enumsortorder`);
  if (!same(roles.map(r => r.role), ["owner", "member", "viewer"])) fail("0038 role enum");
}

async function inspect(q: Query, t: Target, source: Source): Promise<Phase> {
  await checkIdentity(q, t);
  const ledger = await q("SELECT hash, created_at::text AS created_at FROM drizzle.__drizzle_migrations ORDER BY created_at,id");
  const before = same(ledger, source.expected.slice(0, 40));
  if (!before && !same(ledger, source.expected)) fail("unexpected ledger");
  const schema = expectOne(await q("SELECT oid, nspowner::regrole::text AS owner FROM pg_namespace WHERE nspname='nokmel_private'"));
  if (schema.owner !== t.migrator) fail("schema owner");
  const aclKey = (r: Row) => [r.grantee, r.grantor, r.privilege, r.delegate].join(":");
  const owner = (privilege: string) => t.migrator + ":" + t.migrator + ":" + privilege + ":false";
  const runtime = (privilege: string) => t.runtime + ":" + t.migrator + ":" + privilege + ":false";
  const schemaAcl = await q("SELECT " + aclColumns + " FROM pg_namespace CROSS JOIN LATERAL aclexplode(coalesce(nspacl, acldefault('n',nspowner))) WHERE oid=$1", [schema.oid]);
  if (!same(schemaAcl.map(aclKey).sort(), [owner("CREATE"), owner("USAGE"), runtime("USAGE")].sort())) fail("schema ACL or 0039 not ready");
  const allRoutines = await q("SELECT oid FROM pg_proc WHERE pronamespace=$1 ORDER BY oid", [schema.oid]);
  if (allRoutines.length !== (before ? 1 : 3)) fail("unexpected private routines");
  let newExec = 0;
  for (let i = 0; i < allRoutines.length; i++) {
    const definition = definitions[i];
    const r = expectOne(await q(catalogRoutine, [definition.sig]));
    if (!allRoutines.some(x => x.oid === r.oid) || r.owner !== t.migrator || r.language !== "sql" ||
        r.definer !== true || r.strict !== definition.strict || r.volatility !== "v" ||
        r.parallel !== "u" || r.leakproof !== false || r.returns_set !== true ||
        !same(r.settings, ["search_path=pg_catalog, pg_temp"]) || r.body !== source.bodies[i] || r.result !== definition.result) fail("routine definition");
    const functionAcl = await q("SELECT " + aclColumns + " FROM pg_proc CROSS JOIN LATERAL aclexplode(coalesce(proacl, acldefault('f',proowner))) WHERE oid=$1", [r.oid]);
    const entries = functionAcl.map(aclKey).sort();
    const granted = same(entries, [owner("EXECUTE"), runtime("EXECUTE")].sort());
    if (!granted && (i === 0 || !same(entries, [owner("EXECUTE")]))) fail("routine ACL or 0039 not ready");
    if (i > 0 && granted) newExec++;
    const effective = await q(`
      SELECT rolname AS role,
        has_schema_privilege(oid,$1::oid,'USAGE') AS usage,
        has_schema_privilege(oid,$1::oid,'CREATE') AS create,
        has_function_privilege(oid,$2::oid,'EXECUTE') AS exec,
        has_schema_privilege(oid,$1::oid,'USAGE WITH GRANT OPTION') AS usage_delegate,
        has_function_privilege(oid,$2::oid,'EXECUTE WITH GRANT OPTION') AS exec_delegate,
        pg_has_role(oid,$3::name,'SET') AS assumes_runtime,
        ${neonImplicitSchemaUsage} AS neon_implicit_usage
      FROM pg_roles WHERE NOT rolsuper AND NOT (left(rolname,3)='pg_' AND NOT rolcanlogin)
      ORDER BY rolname`, [schema.oid, r.oid, t.runtime]);
    if (!effective.some(role => role.role === t.runtime)) fail("runtime role missing");
    for (const a of effective) {
      if (a.role === t.migrator) continue;
      const isRuntime = a.role === t.runtime;
      if (a.create !== false || a.usage_delegate !== false || a.exec_delegate !== false ||
          a.usage !== (isRuntime || a.neon_implicit_usage === true) || a.exec !== (isRuntime && granted) ||
          (!isRuntime && a.assumes_runtime !== false)) fail("effective ACL");
    }
  }
  if (before) return "0039-ready";
  if (newExec === 2) return "0040-ready";
  if (newExec === 0) return "0040-ungranted";
  return fail("partial 0040 grants");
}

export async function operate0040(begin: Begin, t: Target, source: Source, mode: "inspect" | "apply") {
  if (mode !== "inspect" && mode !== "apply") fail("operation");
  const state = (q: Query) => inspect(q, t, source);
  const initial = await begin(false, state);
  if (mode === "inspect" || initial === "0040-ready") return initial;
  if (initial !== "0039-ready") fail("unexpected 0040 start state");
  await begin(true, async (q, migrateReviewed) => {
    await q("LOCK TABLE drizzle.__drizzle_migrations IN EXCLUSIVE MODE");
    const locked = await state(q);
    if (locked === "0040-ready") return;
    if (locked !== "0039-ready") fail("unexpected locked start state");
    await migrateReviewed();
    if (await state(q) !== "0040-ungranted") fail("0040 migration readback");
    if (!/^[a-z][a-z0-9_]{0,62}$/.test(t.runtime)) fail("runtime identifier");
    for (const definition of definitions.slice(1)) {
      await q("GRANT EXECUTE ON FUNCTION " + definition.sig + ' TO "' + t.runtime + '"');
    }
    if (await state(q) !== "0040-ready") fail("0040 grant readback");
  });
  const final = await begin(false, state);
  if (final !== "0040-ready") fail("0040 durable readback");
  return final;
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
        e.GITHUB_WORKFLOW_REF !== "geekammar/nokmel-project/.github/workflows/staging-0040.yml@refs/heads/main") fail("runner context");
    const mode = e.NOKMEL_STAGE_0040_OPERATION;
    if (mode !== "inspect" && mode !== "apply") fail("operation");
    const folder = resolve("reviewed-migration");
    const source = reviewedSource(folder);
    step = "target/transport";
    const t = { host: e.NOKMEL_STAGE_0040_DB_HOST ?? "", database: e.NOKMEL_STAGE_0040_DB_NAME ?? "",
      migrator: e.NOKMEL_STAGE_0040_MIGRATOR ?? "", runtime: e.NOKMEL_STAGE_0040_RUNTIME_ROLE ?? "" };
    if (e.NODE_TLS_REJECT_UNAUTHORIZED === "0" || e.NODE_OPTIONS || e.NODE_EXTRA_CA_CERTS ||
        e.SSL_CERT_FILE || e.SSL_CERT_DIR || Object.keys(e).some(k => /^PG[A-Z_]/.test(k))) fail("TLS overrides");
    const url = validateTransport(e.NOKMEL_STAGE_0040_MIGRATION_URL ?? "", t);
    delete e.NOKMEL_STAGE_0040_MIGRATION_URL;
    db = postgres(url, { max: 1, connect_timeout: 8, prepare: false, onnotice: () => {},
      channel_binding: "require", ssl: { rejectUnauthorized: true, minVersion: "TLSv1.2",
        checkServerIdentity: (_host, cert) => checkServerIdentity(t.host, cert) } });
    step = "guarded transactions";
    const phase = await operate0040(operatorBegin(db, resolve(folder, "drizzle")), t, source, mode);
    console.log("Isolated Staging 0040 state: " + phase);
  } catch {
    console.error("Isolated Staging 0040 stopped in " + step + ". No target or provider details printed. Inspect before any retry.");
    process.exitCode = 1;
  } finally {
    if (db) try { await db.end({ timeout: 5 }); } catch { process.exitCode = 1; }
  }
}

if (import.meta.main) void main();
