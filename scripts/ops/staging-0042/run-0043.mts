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


import type { Row, Query, Target, Mode, Begin, PlanRun } from "./run.mjs";
const previousPath = new URL("./run.mts", import.meta.url).href;
const {targetPin,validate0042Transport,tenantWitnessSql,retryReadOnly0042}=await import(previousPath) as typeof import("./run.mjs");
export const reviewed0043 = {
  head:"5514ad99b1b43bc061965e146f2f6119b4e47f6d",tree:"bed54f6f44e9d752e8163909041461175e5881b9",
  ciRun:"51855715290", journalBlob:"d08210d6bad6470a72bacdb04fff58cce26103c3",
  newTag:"0043_staging_cod_neon_guard",newWhen:1798221600000,newHash:"98a99dcbe6bdedb883e1e36ed25448d8d9e2393df4a8fe05f471d94bece5890f",
  priorHash:"dd92e16ff9f328424f8c703cf58f540714e04ebe8b58302b6d9f819215e77be2",priorLedger:"e469aa164f237fc190f19f14a287cb988e9545a5c6697948c80ac6b6cfdb95d7",
  priorBody:"f4bbd248892606552abfafaabee791dbb790cd3feee9b04d002f0cdbb3f7d216",newBody:"ed28e23ea224ec53277e094825d9925303ff3a989ca3ed36d243a91e2aa95ddf"
} as const;
type Ledger={hash:string;created_at:string};
export type Source0043={expected:Ledger[];sqlSource:string;previousSql:string};
const hash=(bytes:string|Buffer)=>createHash("sha256").update(bytes).digest("hex");
const bad=(s:string):never=>{throw new Error(s);};
const HEX=/^[a-f0-9]{64}$/;
const ledgerDigest=(rows:Ledger[])=>hash(rows.map(r=>r.created_at+":"+r.hash+"\n").join(""));
const one=(rows:Row[])=>rows.length===1?rows[0]:bad("catalog cardinality");
const immutable=(source:Source0043)=>source.expected.length===44&&ledgerDigest(source.expected.slice(0,-1))===reviewed0043.priorLedger
  && source.expected[43]!.created_at===String(reviewed0043.newWhen)&&source.expected[43]!.hash===reviewed0043.newHash&&hash(source.sqlSource)===reviewed0043.newHash&&hash(source.previousSql)===reviewed0043.priorHash;
export function parseSource0043(read:(name:string)=>Buffer):Source0043 {
  const data=read("meta/_journal.json");
  if(createHash("sha1").update("blob "+data.length+"\0").update(data).digest("hex")!==reviewed0043.journalBlob)bad("journal mismatch");
  const j=JSON.parse(data.toString("utf8")) as {entries:{idx:number;tag:string;when:number;breakpoints:boolean}[]};
  if(j.entries.length!==44||j.entries.some((e,i)=>e.idx!==i||!/^\d{4}_[a-z0-9_]+$/.test(e.tag)||!e.breakpoints||!Number.isSafeInteger(e.when)||
     (i>0&&j.entries[i-1].when>=e.when))||j.entries[43].tag!==reviewed0043.newTag)bad("invalid source journal");
  const sql=j.entries.map(e=>read(e.tag+".sql"));
  const source={expected:sql.map((bytes,i)=>({hash:hash(bytes),created_at:String(j.entries[i].when)})),sqlSource:sql[43].toString("utf8"),previousSql:sql[42].toString("utf8")};
  if(!immutable(source))bad("source mismatch");
  return source;
}
function checkedSource(folder:string): Source0043 {
  const env={PATH:process.env.PATH??"",LANG:"C",GIT_CONFIG_NOSYSTEM:"1",NODE_ENV:"production" as const};
  const git=(...args:string[])=>execFileSync("git",args,{cwd:folder,encoding:"utf8",stdio:["ignore","pipe","ignore"],env});
  if(git("rev-parse","HEAD").trim()!==reviewed0043.head||git("rev-parse","HEAD^{tree}").trim()!==reviewed0043.tree||
     git("status","--porcelain","--untracked-files=all","--","drizzle")||
     !lstatSync(resolve(folder,"drizzle")).isDirectory()||!lstatSync(resolve(folder,"drizzle/meta")).isDirectory()) bad("immutable reviewed checkout");
  return parseSource0043(name=>{
    const path="drizzle/"+name;
    if(!/^100644 blob [a-f0-9]{40}\t/.test(git("ls-tree",reviewed0043.head,"--",path))||
       !lstatSync(resolve(folder,path)).isFile()) bad("migration file type");
    const bytes=readFileSync(resolve(folder,path));
    if(!bytes.equals(Buffer.from(git("show",reviewed0043.head+":"+path)))) bad("immutable file bytes");
    return bytes;
  });
}
async function identity(q:Query,t:Target,mark:Mark) {
  mark("DB_IDENTITY");
  const row=one(await q(`select exists(select from pg_database where datname=current_database() and oid=311296 and datdba=current_user::regrole and datallowconn and not datistemplate) as db_pin,
      not (select rolsuper from pg_roles where rolname=current_user) as nonsuper, current_database() as db,current_user as actor, session_user as login,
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
  if(row.db_pin!==true||row.nonsuper!==true||row.db!==t.database||row.actor!==t.migrator||row.login!==t.migrator||row.owner!==t.migrator||
    row.enrollment_owner!==t.migrator||row.ledger_owner!==t.migrator||row.replica!==false||
    row.runtime_ok!==true||row.independent!==true||row.runtime_identity!==true||row.clean_defaults!==true||
    row.no_issuer!==true||Number(row.version)<160000||Number(row.version)>=190000||!Number.isInteger(row.version)) bad("database identity or capability");

  mark("PRIOR_ACL");
  await priorAcl0041(q,t.runtime,t.migrator);
}


const evidenceTables=["orders","conversations","notification_targets","channel_connections","notification_bots","managed_bot_enrollments","managed_bot_attempts","provider_bot_claims","channel_link_attempts","notification_bot_attempts","inventory_reservations","notification_events"] as const;
// Fingerprint physical row versions scoped to ONE store, not contents or secrets.
// Unlike the historical 0042 install, completed Telegram-only history may already
// exist and must be preserved, not erased to satisfy a bootstrap precondition.
const recordsSql="select encode(sha256(convert_to(jsonb_build_array("+evidenceTables.map(t=>
  "(select coalesce(jsonb_agg(jsonb_build_array(tableoid::text,ctid::text,xmin::text) order by ctid),'[]'::jsonb) from public."+t+" where store_id='"+targetPin.store+"'::uuid)"
).join(",")+")::text,'UTF8')),'hex') as witness";
async function state(q:Query,t:Target,source:Source0043,mark:Mark){
  await identity(q,t,mark);mark("LEDGER");
  const rows=await q("select hash,created_at::text as created_at from drizzle.__drizzle_migrations order by created_at,id");
  const phase=rows.length===43?"0043-absent" as const:rows.length===44?"0043-ready" as const:bad("unexpected ledger count");
  if(!rows.every((r,i)=>r.hash===source.expected[i].hash&&r.created_at===source.expected[i].created_at))bad("ledger drift");
  mark("CATALOG");
  const fn=one(await q(`select p.oid::text as oid, p.prosrc, p.proacl::text as acl from pg_proc p
    where p.oid='nokmel_private.stage_cod_operator(text,jsonb,text)'::regprocedure and p.proowner=current_user::regrole`));
  if(typeof fn.prosrc!=="string"||hash(fn.prosrc)!==(phase==="0043-ready"?reviewed0043.newBody:reviewed0043.priorBody)||
    typeof fn.oid!=="string"||typeof fn.acl!=="string")bad("function drift");
  const original=source.previousSql.split("$op$");
  if(original.length!==3||hash(original[1])!==reviewed0043.priorBody)bad("old function source");
  // Validate complete original 0042 catalog & grants. Substitute only the body
  // already authenticated above; no text from the server is ever executed.
  const catalogSource=original[0]+"$op$"+fn.prosrc+"$op$"+original[2];
  if(await catalog0042(q,t.runtime,t.migrator,catalogSource)!=="ready")bad("0042 catalog or grants");
  const clean=one(await q("select not exists(select from public.staging_cod_permits) as permits_empty,not exists(select from pg_largeobject_metadata) as lo_empty"));
  if(clean.permits_empty!==true||clean.lo_empty!==true)bad("target not empty");
  mark("TENANT");
  const tenant=one(await q(tenantWitnessSql)), links=one(await q(recordsSql));
  if(tenant.status!=="active"||tenant.intake!==false||tenant.owners!==1||typeof tenant.witness!=="string"||!HEX.test(tenant.witness)||
    typeof links.witness!=="string"||!HEX.test(links.witness))bad("tenant state");
  return {phase,tenantDigest:hash(JSON.stringify([tenant.witness,links.witness])),routine:hash(JSON.stringify([fn.oid,fn.acl]))};
}
export async function operate0043(begin:Begin,t:Target,source:Source0043,mode:Mode,run:PlanRun,approvedDigest?:string,mark:Mark=quiet){
  if(!immutable(source)||t.database!==targetPin.database||t.migrator!==targetPin.migrator||t.runtime!==targetPin.runtime||
    (t.issuer!==undefined&&t.issuer!=="nokmel_stage_cod_operator")||!["inspect","plan","apply"].includes(mode)||
    !/^[a-f0-9]{40}$/.test(run.operatorSha)||!(/^[1-9][0-9]{0,19}$/).test(run.planRunId)||
    (mode==="apply"?!HEX.test(approvedDigest??""):approvedDigest!==undefined))bad("invalid operation");
  const before=await begin(false,q=>state(q,t,source,mark));
  const result=(s:typeof before,digest:string|null)=>({phase:s.phase,tenantDigest:s.tenantDigest,planDigest:digest});
  if(mode==="inspect")return result(before,null);
  if(before.phase!=="0043-absent")bad("inspect an already applied migration");
  const fingerprint=(v:typeof before)=>hash(JSON.stringify(["nokmel:0043:plan:v1",run.operatorSha,run.planRunId,
    targetPin,reviewed0043,ledgerDigest(source.expected),v.routine,v.tenantDigest,"NO_GRANTS"]));
  const digest=fingerprint(before);
  if(mode==="plan")return result(before,digest);
  if(approvedDigest!==digest)bad("plan mismatch");
  const verify=(r:typeof before)=>{if(r.phase!=="0043-ready"||r.routine!==before.routine||r.tenantDigest!==before.tenantDigest)bad("0043 readback");};
  await begin(true,async(q,apply)=>{
    mark("LEDGER");await q("LOCK TABLE drizzle.__drizzle_migrations IN EXCLUSIVE MODE");
    const locked=await state(q,t,source,mark);
    if(locked.phase!=="0043-absent"||fingerprint(locked)!==digest)bad("stale locked plan");
    mark("MIGRATION");await apply();mark("READBACK");verify(await state(q,t,source,mark));
  });
  mark("READBACK");const durable=await begin(false,q=>state(q,t,source,mark));verify(durable);return result(durable,digest);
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

async function main() {
  let failureStage:FailureStage="RUNNER_SOURCE";
  let trail:Trail|undefined;
  try {
    const e=process.env;
    if(process.argv.length!==2||e.GITHUB_EVENT_NAME!=="workflow_dispatch"||e.GITHUB_REPOSITORY_ID!=="1476948305"||
       e.GITHUB_ACTOR_ID!=="194697160"||e.GITHUB_REPOSITORY!=="geekammar/nokmel-project"||
       e.GITHUB_RUN_ATTEMPT!=="1"||e.GITHUB_REF!=="refs/heads/main"||e.GITHUB_REF_PROTECTED!=="true"||
       e.RUNNER_DEBUG==="1"||!/^[a-f0-9]{40}$/.test(e.GITHUB_SHA??"")||e.GITHUB_WORKFLOW_SHA!==e.GITHUB_SHA||
       e.GITHUB_WORKFLOW_REF!=="geekammar/nokmel-project/.github/workflows/staging-0043.yml@refs/heads/main") bad("runner context");
    const mode=e.NOKMEL_STAGE_0043_OPERATION;
    if(mode!=="inspect"&&mode!=="plan"&&mode!=="apply") throw new Error("operation");
    const sourceDir=resolve("reviewed-migration"),source=checkedSource(sourceDir);
    failureStage="TARGET";
    if(e.NODE_TLS_REJECT_UNAUTHORIZED==="0"||e.NODE_OPTIONS||e.NODE_EXTRA_CA_CERTS||e.SSL_CERT_FILE||e.SSL_CERT_DIR||
       Object.keys(e).some(k=>/^PG[A-Z_]/.test(k))) bad("transport overrides");
    const host=e.NOKMEL_STAGE_0043_DB_HOST??"";
    if(e.NOKMEL_STAGE_0043_DB_NAME!==targetPin.database||e.NOKMEL_STAGE_0043_MIGRATOR!==targetPin.migrator||
       e.NOKMEL_STAGE_0043_RUNTIME_ROLE!==targetPin.runtime) bad("target metadata");
    const url=validate0042Transport(e.NOKMEL_STAGE_0043_MIGRATION_URL??"",host);
    delete e.NOKMEL_STAGE_0043_MIGRATION_URL;
    const run={operatorSha:e.GITHUB_SHA!,planRunId:mode==="apply"?(e.NOKMEL_STAGE_0043_PLAN_RUN_ID??""):(e.GITHUB_RUN_ID??"")};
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
        const result=await operate0043(begin,{host,...targetPin},source,mode,run,e.NOKMEL_STAGE_0043_APPROVED_DIGEST||undefined,mark);
        failureStage=stage;
        return result;
      } catch(error) {
        failureStage=stage;
        throw error;
      }
    };
    const result=await retryReadOnly0042(mode,runAttempt,()=>trail?.report()??null,diagnostic=>{
      console.error("NOKMEL_0043_READ_ONLY_RETRY "+JSON.stringify(diagnostic));
    });
    // GitHub job logs can be public. Only attest to the scoped readback and
    // print digests; do not publish merchant counts, catalog content or IDs.
    console.log("NOKMEL_0043_RESULT "+JSON.stringify({mode,...run,phase:result.phase,
      tenantVerified:true,tenantDigest:result.tenantDigest,planDigest:result.planDigest}));
    if(mode==="plan" && result.phase==="0043-absent" && result.planDigest && HEX.test(result.planDigest) && e.GITHUB_OUTPUT)
      appendFileSync(e.GITHUB_OUTPUT,"plan_digest="+result.planDigest+"\n");
  } catch (error) {
    const diagnostic=trail?.report();
    if(diagnostic) console.error("NOKMEL_0043_FAILURE "+JSON.stringify(diagnostic));
    console.error("Staging 0043 stopped ["+safeFailure(error,failureStage)+"]. No private details printed; inspect before any retry.");
    process.exitCode=1;
  }
}
if(import.meta.main) void main();
