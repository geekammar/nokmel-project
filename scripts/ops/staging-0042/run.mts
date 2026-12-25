import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { appendFileSync, lstatSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Codecs, FailureStage, FailureTrail as Trail, TxMode } from "../shared/verified-postgres.mjs";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
// Node 24 runs the reviewed .mts source directly, without a build or runtime loader.
const transportPath = new URL("../shared/verified-postgres.mts", import.meta.url).href;
const { withVerifiedTransaction, safeFailure, checkpoint, FailureTrail } = await import(transportPath) as typeof import("../shared/verified-postgres.mjs");
type Mark = (stage:FailureStage)=>void;
const quiet:Mark=()=>{};
const catalogPath = new URL("./catalog.mts", import.meta.url).href;
const { catalog0042, priorAcl0041 } = await import(catalogPath) as typeof import("./catalog.mjs");

export const reviewed = {
  head: "4c561cdf99fa3f7ae4bb9980ee4049c543145cd2", tree: "5f97da730ce1d6ba53912a6d9b67102d146feba1",
  ciRun: "51658899382", ciWorkflowId:434929661,
  journal: "ab8b3da72c279b00d7eef58c56dc491d5c8b42aad1d9bb2b4c38ce9a10f6860e",
  newTag:"0042_staging_cod_permits", newWhen:1798135200000,
  newHash:"dd92e16ff9f328424f8c703cf58f540714e04ebe8b58302b6d9f819215e77be2",
  priorHash:"afe41c8309c98578cb47d1c629f9c287faff47689e1fe06da3fa20fd438e0d35",
  priorLedger:"55b07d00994fe36d1a87a1642c87e28ad02832cf1c2c3c009ca49b896990a03d",
  newLedger:"e469aa164f237fc190f19f14a287cb988e9545a5c6697948c80ac6b6cfdb95d7",
} as const;
export const targetPin={
  database:"nokmel_staging_clean", migrator:"nokmel_migrator", runtime:"nokmel_render_staging",
  endpointFingerprint:"ef49c48c60c81315fdb67a5e52c712db16c68727b4cbc31c30c75096c547abb4",
  project:"cool-feather-59248255", branch:"br-noisy-rice-bd4ou915", service:"srv-dcj6akuc6qcc73af6skg",
  store:"58b86706-ffac-446d-9d2f-c79896bf08df",
} as const;
export type Row=Record<string,unknown>;
export type Query=(sql:string, params?:unknown[])=>Promise<Row[]>;
export type Begin=<T>(write:boolean, f:(q:Query,migrateReviewed:()=>Promise<void>)=>Promise<T>)=>Promise<T>;
export type Target={host:string;database:string;migrator:string;runtime:string;issuer?:string};
export type PlanRun={operatorSha:string;planRunId:string};
type Ledger={hash:string;created_at:string};
export type Source={expected:Ledger[];sqlSource:string};
export type Mode="inspect"|"plan"|"apply";
type Phase="0042-absent"|"0042-ungranted"|"0042-ready";
const hash=(bytes:string|Buffer)=>createHash("sha256").update(bytes).digest("hex");
const bad=(step:string):never=>{throw new Error(step);};
const HEX=/^[a-f0-9]{64}$/;
const ledgerDigest=(rows:Ledger[])=>hash(rows.map(r=>r.created_at+":"+r.hash+"\n").join(""));
const one=(rows:Row[])=>rows.length===1?rows[0]:bad("catalog cardinality");

export function parseSource(read:(name:string)=>Buffer): Source {
  const bytes=read("meta/_journal.json");
  if(hash(bytes)!==reviewed.journal) bad("journal fingerprint");
  const j=JSON.parse(bytes.toString("utf8")) as {entries:{idx:number;tag:string;when:number;breakpoints:boolean}[]};
  if(!Array.isArray(j.entries)||j.entries.length!==43||j.entries.some((e,i)=>e.idx!==i||
      !/^[0-9]{4}_[a-z0-9_]+$/.test(e.tag)||!e.breakpoints||!Number.isSafeInteger(e.when)||
      (i>0&&j.entries[i-1].when>=e.when))) bad("journal shape");
  const sql=j.entries.map(e=>read(e.tag+".sql"));
  const expected=j.entries.map((e,i)=>({hash:hash(sql[i]),created_at:String(e.when)}));
  if(j.entries[42].tag!==reviewed.newTag||j.entries[42].when!==reviewed.newWhen||
     expected[41].hash!==reviewed.priorHash||expected[42].hash!==reviewed.newHash||
     ledgerDigest(expected.slice(0,42))!==reviewed.priorLedger||ledgerDigest(expected)!==reviewed.newLedger||
     sql[42].toString("utf8").split("--> statement-breakpoint").length!==11) bad("SQL fingerprint");
  return {expected,sqlSource:sql[42].toString("utf8")};
}

function checkedSource(folder:string): Source {
  const env={PATH:process.env.PATH??"",LANG:"C",GIT_CONFIG_NOSYSTEM:"1",NODE_ENV:"production" as const};
  const git=(...args:string[])=>execFileSync("git",args,{cwd:folder,encoding:"utf8",stdio:["ignore","pipe","ignore"],env});
  if(git("rev-parse","HEAD").trim()!==reviewed.head||git("rev-parse","HEAD^{tree}").trim()!==reviewed.tree||
     git("status","--porcelain","--untracked-files=all","--","drizzle")||
     !lstatSync(resolve(folder,"drizzle")).isDirectory()||!lstatSync(resolve(folder,"drizzle/meta")).isDirectory()) bad("immutable reviewed checkout");
  return parseSource(name=>{
    const path="drizzle/"+name;
    if(!/^100644 blob [a-f0-9]{40}\t/.test(git("ls-tree",reviewed.head,"--",path))||
       !lstatSync(resolve(folder,path)).isFile()) bad("migration file type");
    const bytes=readFileSync(resolve(folder,path));
    if(!bytes.equals(Buffer.from(git("show",reviewed.head+":"+path)))) bad("immutable file bytes");
    return bytes;
  });
}
export function validate0042Transport(url:string,host:string) {
  if(!/^ep-[a-z0-9-]+\.c-[0-9]+\.[a-z0-9-]+\.aws\.neon\.tech$/.test(host)||
     host.split(".")[0].endsWith("-pooler")) bad("target host");
  const u=new URL(url), keys=[...u.searchParams.keys()];
  if(!["postgres:","postgresql:"].includes(u.protocol)||u.hostname!==host||u.pathname!=="/"+targetPin.database||
     u.username!==targetPin.migrator||(u.port&&u.port!=="5432")||!u.password||u.hash||
     keys.length!==2||new Set(keys).size!==2||!["require","verify-full"].includes(u.searchParams.get("sslmode")??"")||
     u.searchParams.get("channel_binding")!=="require") bad("Stage URI options");
  if(hash(JSON.stringify([host,targetPin.database,targetPin.migrator,targetPin.runtime]))!==targetPin.endpointFingerprint) bad("target fingerprint");
  return url;
}

async function identity(q:Query,t:Target,mark:Mark) {
  mark("DB_IDENTITY");
  const row=one(await q(`select current_database() as db,current_user as actor, session_user as login,
      current_setting('server_version_num')::int AS version, pg_is_in_recovery() as replica,
      (select pg_get_userbyid(relowner) from pg_class where oid='public.memberships'::regclass) as owner,
      (select pg_get_userbyid(relowner) from pg_class where oid='public.managed_bot_enrollments'::regclass) as enrollment_owner,
      (select pg_get_userbyid(relowner) from pg_class where oid='drizzle.__drizzle_migrations'::regclass) as ledger_owner,
      (select rolcanlogin and not (rolsuper or rolbypassrls or rolcreaterole or rolcreatedb or rolreplication)
         from pg_roles where rolname=$1::name) as runtime_ok,
      not pg_has_role($1::name,$2::name,'MEMBER') and not pg_has_role($1::name,$2::name,'SET')
         and not pg_has_role($1::name,'pg_read_all_data','MEMBER')
         and not pg_has_role($1::name,'pg_write_all_data','MEMBER') as independent,
      has_table_privilege($1::name,'public.memberships','SELECT') and
        has_table_privilege($1::name,'public.channel_buyers','SELECT') and
        has_table_privilege($1::name,'public.stores','SELECT') and
        not has_any_column_privilege($1::name,'public.memberships','UPDATE') and
        not has_any_column_privilege($1::name,'public.channel_buyers','UPDATE') as runtime_identity,
      not exists(select 1 from pg_default_acl where defaclrole=current_user::regrole
        and defaclobjtype in ('r','f','n')) as clean_defaults,
      to_regrole($3::text) is null as no_issuer`,[t.runtime,t.migrator,t.issuer??'nokmel_stage_cod_operator']));
  // PG16+ is needed for SET membership semantics (PG18 in Foundation CI).
  if(row.db!==t.database||row.actor!==t.migrator||row.login!==t.migrator||row.owner!==t.migrator||
    row.enrollment_owner!==t.migrator||row.ledger_owner!==t.migrator||row.replica!==false||
    row.runtime_ok!==true||row.independent!==true||row.runtime_identity!==true||row.clean_defaults!==true||
    row.no_issuer!==true||Number(row.version)<160000||Number(row.version)>=190000||!Number.isInteger(row.version)) bad("database identity or capability");

  mark("PRIOR_ACL");
  await priorAcl0041(q,t.runtime,t.migrator);
}

// Hash only this store's catalog and identity/config, with stable ordering.
// No product/customer text, identity, assets or credential fields leave SQL.
// Each aggregate is scalar (no JOIN multiplication); zero rows is distinct.
const catalogParts=[
  ["memberships","id"],["categories","id"],["products","id"],["product_skus","id"],
  ["inventory","sku_id"],["store_shipping_zones","id"],["media_assets","id"],
] as const;
const zeroTables=["orders","conversations","notification_targets","channel_connections","notification_bots",
  "managed_bot_enrollments","managed_bot_attempts","provider_bot_claims","channel_link_attempts",
  "notification_bot_attempts","inventory_reservations","notification_events"] as const;
const metrics=[
  ["categories","categories","true"],["enabledCategories","categories","enabled"],
  ["products","products","true"],["draftProducts","products","status='draft'"],
  ["publishedProducts","products","status='published'"],["archivedProducts","products","status='archived'"],
  ["skus","product_skus","true"],["mediaAssets","media_assets","true"],
  ["activeZones","store_shipping_zones","enabled"],["orders","orders","true"],["conversations","conversations","true"],
  ["activeTargets","notification_targets","active"],
] as const;
type TenantResult={tenantDigest:string;roohCounts:Record<string,number>};
// Fixed source-only Stage store, never from environment/input. Postgres.js
// 4.1.1 uses the simple query protocol for unsafe(sql, []) by design. Keep
// this witness a single statement with its original scope, casts, aggregates,
// ordering and hash encoding; change only the protocol from bind to literal.
export const tenantWitnessSql=`SELECT s.status, s.order_intake_enabled as intake,s.order_intake_revision as rev,
    (select count(*)::int from public.memberships m join public.users u on u.id=m.user_id
       where m.store_id=s.id and m.status='active' and m.role='owner' and u.status='active'
         and not u.is_platform_admin) as owners,
    ${zeroTables.map(t=>`not exists(select 1 from public.${t} where store_id=s.id)`).join(" and ")} as untouched,
    jsonb_build_object(
      ${metrics.map(([key,t,where])=>`'${key}',(select count(*)::int from public.${t} where store_id=s.id and ${where})`).join(",")},
      'mediaBytes',(select coalesce(sum(octet_length(b.bytes)),0) from public.media_blobs b where b.store_id=s.id),
      'settingsRevision',s.settings_revision,'intakeRevision',s.order_intake_revision) as counts,
    encode(sha256(convert_to(jsonb_build_array(to_jsonb(s),
      ${catalogParts.map(([t,id])=>`(select coalesce(jsonb_agg(to_jsonb(v) order by v.${id}),'[]'::jsonb)
        from public.${t} v where v.store_id=s.id)`).join(",")},
      (select coalesce(jsonb_agg(jsonb_build_array(b.media_id,octet_length(b.bytes),encode(sha256(b.bytes),'hex'))
         order by b.media_id),'[]'::jsonb) from public.media_blobs b where b.store_id=s.id)
    )::text,'UTF8')),'hex') AS witness
    FROM public.stores s WHERE s.id='${targetPin.store}'::uuid`;

async function rooh(q:Query):Promise<TenantResult> {
  const d=one(await q(tenantWitnessSql));
  if(d.status!=="active"||d.intake!==false||d.rev!==0||d.owners!==1||d.untouched!==true||
     typeof d.witness!=="string"||!HEX.test(d.witness)) bad("isolated store invariants");
  const safeKeys=[...metrics.map(([key])=>key),'mediaBytes','settingsRevision','intakeRevision'];
  const counts=d.counts as Record<string,unknown>|null, roohCounts:Record<string,number>={};
  if(!counts || Object.keys(counts).length!==safeKeys.length) bad("scoped counts");
  for(const key of safeKeys){
    const n=counts?.[key]; if(typeof n!=="number"||!Number.isSafeInteger(n)||n<0) bad("scoped count readback");
    roohCounts[key]=Number(n);
  }
  return {tenantDigest:d.witness as string,roohCounts};
}

async function state(q:Query,t:Target,source:Source,mark:Mark):Promise<{phase:Phase}&TenantResult> {
  await identity(q,t,mark);
  mark("LEDGER");
  const ledger=await q("SELECT hash,created_at::text AS created_at FROM drizzle.__drizzle_migrations ORDER BY created_at,id");
  const matches=(expected:Ledger[])=>ledger.length===expected.length && ledger.every((r,i)=>
    r.hash===expected[i].hash && r.created_at===expected[i].created_at);
  mark("CATALOG");
  const phase=await catalog0042(q,t.runtime,t.migrator,source.sqlSource);
  mark("LEDGER");
  if((phase==="absent"&&!matches(source.expected.slice(0,-1)))||
     (phase!=="absent"&&!matches(source.expected))) bad("ledger or catalog mismatch");
  mark("CATALOG");
  if(phase!=="absent") {
    const row=one(await q("select count(*)::int as n from public.staging_cod_permits"));
    if(row.n!==0) bad("nonempty permit table");
  }
  mark("TENANT");
  return {phase:`0042-${phase}`,...await rooh(q)};
}
function planHash(t:Target,run:PlanRun,witness:string) {
  // Domain separation + exact privileged run and operator identity. A plain hash
  // is not proof of approval: the workflow checks native plan & apply reviews.
  return hash(JSON.stringify(["nokmel:migration0042:plan:v1",run.operatorSha,run.planRunId,
    targetPin.project,targetPin.branch,targetPin.service,targetPin.store,targetPin.endpointFingerprint,
    t.host,t.database,t.migrator,t.runtime,t.issuer??"nokmel_stage_cod_operator",
    reviewed.head,reviewed.tree,reviewed.ciRun,reviewed.journal,reviewed.newHash,
    reviewed.priorLedger,reviewed.newLedger,["SELECT","UPDATE(bound_quote_id,consumed_at,consumed_order_id)"],witness]));
}
export async function operate0042(begin:Begin,t:Target,source:Source,mode:Mode,run:PlanRun,approvedDigest?:string,mark:Mark=quiet):
Promise<{phase:"0042-absent"|"0042-ready";planDigest:string|null}&TenantResult> {
  if(!["inspect","plan","apply"].includes(mode)||!/^[a-f0-9]{40}$/.test(run.operatorSha)||
     !/^[1-9][0-9]{0,19}$/.test(run.planRunId)||!/^[a-z][a-z0-9_]{0,62}$/.test(t.runtime)||
     (mode==="apply" ? !HEX.test(approvedDigest??"") : approvedDigest!==undefined)) bad("operation or required plan");
  if(ledgerDigest(source.expected.slice(0,-1))!==reviewed.priorLedger||
     ledgerDigest(source.expected)!==reviewed.newLedger||hash(source.sqlSource)!==reviewed.newHash) bad("source mismatch");
  const before=await begin(false,async q=>state(q,t,source,mark));
  mark("CATALOG");
  if(before.phase==="0042-ungranted") return bad("out-of-band partial state");
  if(mode==="inspect") return {...before,phase:before.phase,planDigest:null};
  if(before.phase!=="0042-absent") bad("migration already present; inspect only");
  mark("PLAN_DIGEST");
  const witness=planHash(t,run,before.tenantDigest);
  if(mode==="plan") return {...before,phase:"0042-absent",planDigest:witness};
  if(witness!==approvedDigest) bad("stale or incorrect plan");
  await begin(true,async(q,apply)=>{
    // All existing reviewed migration operators use this ledger lock. Recheck
    // inside the transaction: even overlapping/external applications cannot
    // replay the stale pre-state or race an unrelated migration.
    mark("LEDGER");
    await q("LOCK TABLE drizzle.__drizzle_migrations IN EXCLUSIVE MODE");
    const locked=await state(q,t,source,mark);
    mark("PLAN_DIGEST");
    if(locked.phase!=="0042-absent"||planHash(t,run,locked.tenantDigest)!==approvedDigest) bad("plan changed at lock");
    // 0042 explicitly qualifies all application objects. Unlike 0041 this
    // migration needs no public schema in the caller search path.
    mark("MIGRATION");
    await apply();
    const ungranted=await state(q,t,source,mark);
    mark("READBACK");
    if(ungranted.phase!=="0042-ungranted"||ungranted.tenantDigest!==before.tenantDigest) bad("migration readback");
    mark("GRANTS");
    const role='"'+t.runtime+'"';
    await q("GRANT SELECT ON TABLE public.staging_cod_permits TO "+role);
    await q("GRANT UPDATE (bound_quote_id, consumed_at, consumed_order_id) ON TABLE public.staging_cod_permits TO "+role);
    const ready=await state(q,t,source,mark);
    mark("READBACK");
    if(ready.phase!=="0042-ready"||ready.tenantDigest!==before.tenantDigest) bad("grant or store readback");
  });
  const durable=await begin(false,async q=>state(q,t,source,mark));
  mark("READBACK");
  if(durable.phase!=="0042-ready"||durable.tenantDigest!==before.tenantDigest) bad("durable readback: inspect before retry");
  return {...durable,phase:"0042-ready",planDigest:witness};
}

const txMode=(write:boolean):TxMode=>write?"isolation level read committed read write":"isolation level repeatable read read only";

async function migrationTransaction<T>(client:postgres.TransactionSql,codecs:Codecs,migrationFolder:string,write:boolean,
  fn:(q:Query,migrateReviewed:()=>Promise<void>)=>Promise<T>,trail?:Trail):Promise<T>{
  const q:Query=(s,params=[])=>{
    const run=async()=>await client.unsafe(s,params as never) as unknown as Row[];
    return trail?trail.query(run):run();
  };
  await q("SET LOCAL statement_timeout = '15000ms'");
  await q("SET LOCAL lock_timeout = '5000ms'");
  await q("SET LOCAL search_path TO pg_catalog, pg_temp");
  await q("SET LOCAL timezone TO 'UTC'");
  await q("SET LOCAL DateStyle TO 'ISO, YMD'");
  const migrateReviewed=async()=>{
    if(!write) bad("read-only mode");
    // Drizzle's migrator uses db.transaction internally. Never allow a
    // second pool connection: map its begin() to a native named savepoint
    // on this already locked transaction, including DDL and ledger insert.
    const options={parsers:{...codecs.parsers},serializers:{...codecs.serializers}};
    const scoped=(tx:typeof client):ReturnType<typeof postgres>=>new Proxy(tx,{
      get(target,key,receiver) {
        if(key==="options") return options;
        if(key==="begin") return (nested:(sub:ReturnType<typeof postgres>)=>Promise<unknown>)=>
          tx.savepoint(sp=>nested(scoped(sp as unknown as typeof client)));
        return Reflect.get(target,key,receiver);
      },
    }) as unknown as ReturnType<typeof postgres>;
    await migrate(drizzle(scoped(client)),{migrationsFolder:migrationFolder});
  };
  return fn(q,migrateReviewed);
}

// Existing disposable-DB entry point. The hosted main below always constructs
// an independently verified client for each transaction and post-commit readback.
export function operatorBegin(db:ReturnType<typeof postgres>,migrationFolder:string):Begin {
  return <T,>(write:boolean,fn:(q:Query,migrateReviewed:()=>Promise<void>)=>Promise<T>)=>
    db.begin(txMode(write),client=>migrationTransaction(client,db.options,migrationFolder,write,fn)) as Promise<T>;
}

// One bounded recovery for the exact observed read-only TENANT transport loss.
// Do not retry an Apply, even its initial read-only precheck or durable readback.
// A retry is a complete new verified transaction and rechecks the whole state;
// no intermediate witness, plan digest, or result can be published.
type Diagnostic=NonNullable<ReturnType<Trail["report"]>>;
export async function retryReadOnly0042<T>(mode:Mode, runAttempt:()=>Promise<T>,
  report:()=>Diagnostic|null, onRetry:(diagnostic:Diagnostic)=>void):Promise<T> {
  try { return await runAttempt(); }
  catch(error) {
    const d=report();
    if((mode!=="inspect"&&mode!=="plan")||!d||d.stage!=="TENANT"||d.query!==1||
      d.driver!=="CONNECTION_LOST"||
      !((d.exit==="WORKER_REJECTED"&&d.worker==="CONNECTION_LOST")||
        (d.exit==="DRIVER_FIRST"&&d.worker==="NONE"))) throw error;
    onRetry(d);
    return await runAttempt(); // no loop; a second failure is terminal
  }
}

async function main() {
  let failureStage:FailureStage="RUNNER_SOURCE";
  let trail:Trail|undefined;
  try {
    const e=process.env;
    if(process.argv.length!==2||e.GITHUB_EVENT_NAME!=="workflow_dispatch"||e.GITHUB_REPOSITORY_ID!=="1476948305"||
       e.GITHUB_ACTOR_ID!=="194697160"||e.GITHUB_REPOSITORY!=="geekammar/nokmel-project"||
       e.GITHUB_RUN_ATTEMPT!=="1"||e.GITHUB_REF!=="refs/heads/main"||e.GITHUB_REF_PROTECTED!=="true"||
       e.RUNNER_DEBUG==="1"||!/^[a-f0-9]{40}$/.test(e.GITHUB_SHA??"")||e.GITHUB_WORKFLOW_SHA!==e.GITHUB_SHA||
       e.GITHUB_WORKFLOW_REF!=="geekammar/nokmel-project/.github/workflows/staging-0042.yml@refs/heads/main") bad("runner context");
    const mode=e.NOKMEL_STAGE_0042_OPERATION;
    if(mode!=="inspect"&&mode!=="plan"&&mode!=="apply") throw new Error("operation");
    const sourceDir=resolve("reviewed-migration"),source=checkedSource(sourceDir);
    failureStage="TARGET";
    if(e.NODE_TLS_REJECT_UNAUTHORIZED==="0"||e.NODE_OPTIONS||e.NODE_EXTRA_CA_CERTS||e.SSL_CERT_FILE||e.SSL_CERT_DIR||
       Object.keys(e).some(k=>/^PG[A-Z_]/.test(k))) bad("transport overrides");
    const host=e.NOKMEL_STAGE_0042_DB_HOST??"";
    if(e.NOKMEL_STAGE_0042_DB_NAME!==targetPin.database||e.NOKMEL_STAGE_0042_MIGRATOR!==targetPin.migrator||
       e.NOKMEL_STAGE_0042_RUNTIME_ROLE!==targetPin.runtime) bad("target metadata");
    const url=validate0042Transport(e.NOKMEL_STAGE_0042_MIGRATION_URL??"",host);
    delete e.NOKMEL_STAGE_0042_MIGRATION_URL;
    const run={operatorSha:e.GITHUB_SHA!,planRunId:mode==="apply"?(e.NOKMEL_STAGE_0042_PLAN_RUN_ID??""):(e.GITHUB_RUN_ID??"")};
    if(mode==="apply"&&run.planRunId===e.GITHUB_RUN_ID) bad("separate plan run required");
    const folder=resolve(sourceDir,"drizzle");
    const runAttempt=async()=>{
      // A late callback from an abandoned lease cannot mark the new attempt.
      // withVerifiedTransaction closes the old pool before another is created.
      let stage:FailureStage="MIGRATION";
      let attemptTrail:Trail|undefined;
      trail=undefined;
      const mark:Mark=s=>{stage=s; attemptTrail?.mark(s);};
      const begin:Begin=<T,>(write:boolean,fn:(q:Query,apply:()=>Promise<void>)=>Promise<T>)=>{
        const current=new FailureTrail();
        attemptTrail=current;
        trail=current;
        mark("TRANSPORT");
        return withVerifiedTransaction(postgres,url,host,txMode(write),(tx,codecs)=>
          checkpoint(()=>stage,()=>current.work(async()=>{
            mark("TX_SETUP");
            return migrationTransaction(tx,codecs,folder,write,fn,current);
          })),current);
      };
      try {
        const result=await operate0042(begin,{host,...targetPin},source,mode,run,e.NOKMEL_STAGE_0042_APPROVED_DIGEST||undefined,mark);
        failureStage=stage;
        return result;
      } catch(error) {
        failureStage=stage;
        throw error;
      }
    };
    const result=await retryReadOnly0042(mode,runAttempt,()=>trail?.report()??null,diagnostic=>{
      console.error("NOKMEL_0042_READ_ONLY_RETRY "+JSON.stringify(diagnostic));
    });
    // GitHub job logs can be public. Only attest to the scoped readback and
    // print digests; do not publish merchant counts, catalog content or IDs.
    console.log("NOKMEL_0042_RESULT "+JSON.stringify({mode,...run,phase:result.phase,
      tenantVerified:true,tenantDigest:result.tenantDigest,planDigest:result.planDigest}));
    if(mode==="plan" && result.phase==="0042-absent" && result.planDigest && HEX.test(result.planDigest) && e.GITHUB_OUTPUT)
      appendFileSync(e.GITHUB_OUTPUT,"plan_digest="+result.planDigest+"\n");
  } catch (error) {
    const diagnostic=trail?.report();
    if(diagnostic) console.error("NOKMEL_0042_FAILURE "+JSON.stringify(diagnostic));
    console.error("Staging 0042 stopped ["+safeFailure(error,failureStage)+"]. No private details printed; inspect before any retry.");
    process.exitCode=1;
  }
}
if(import.meta.main) void main();
