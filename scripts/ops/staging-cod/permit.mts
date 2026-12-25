import { createHash,randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import { constants,openSync,closeSync,fstatSync,readFileSync,readlinkSync,lstatSync,realpathSync,writeFileSync,existsSync } from "node:fs";
import { join,resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import postgres from "postgres";
import type { FailureStage } from "../shared/verified-postgres.mjs";
import { codRequest,pin,confirmationFor,verifyCodReceipt } from "@/shared/staging-cod-attestation";
export { pin,validateRequest } from "@/shared/staging-cod-attestation";
const transportPath=new URL("../shared/verified-postgres.mts",import.meta.url).href;
const {withVerifiedTransaction,safeFailure,checkpoint}=await import(transportPath) as typeof import("../shared/verified-postgres.mjs");
const rolePath=new URL("./role.mts",import.meta.url).href;
const {operatorRoleCheckSQL,targetLOPostflightSQL}=await import(rolePath) as typeof import("./role.mjs");
export {operatorRoleCheckSQL};
const catalogPath=new URL("./neon-system-catalog.mts",import.meta.url).href;
const {systemCatalogSQL,systemCatalogHashes}=await import(catalogPath) as typeof import("./neon-system-catalog.mjs");
type ProviderDatabase=keyof typeof systemCatalogHashes;

// Fixed, freshly measured, independently authenticated catalogs. No arbitrary query, database
// selector, trust-on-first-use, cross-host credential release, global cache or caller hash.
export async function requireSystemCatalogs(
  fetchDigest:(database:ProviderDatabase)=>Promise<unknown>,now=()=>performance.now(),
):Promise<()=>void>{
  const start=now();
  const requireFresh=()=>{if(now()-start>10_000)fail();};
  await Promise.all((["postgres","template1"] as const).map(async database=>{
    if(await fetchDigest(database)!==systemCatalogHashes[database])fail();
  }));
  requireFresh();return requireFresh;
}
async function verifySystemCatalogs(target:ReturnType<typeof validateTransport>){
  return requireSystemCatalogs(async database=>{
    const url=new URL(target.url);url.pathname="/"+database;
    return withVerifiedTransaction(postgres,url.toString(),target.host,"isolation level repeatable read read only",async tx=>{
      await tx.unsafe("SET LOCAL search_path=pg_catalog");
      await tx.unsafe("SET LOCAL statement_timeout='6000ms'");
      const [identity]=await tx`select current_database() as db, session_user as login, current_user=session_user as unchanged,
        not pg_is_in_recovery() as primary_server, pg_my_temp_schema()=0 as fresh_session`;
      if(identity?.db!==database || identity.login!==pin.role || identity.unchanged!==true || identity.primary_server!==true || identity.fresh_session!==true)fail();
      const rows=await tx.unsafe(systemCatalogSQL);
      if(rows.length!==1 || Object.keys(rows[0]).join(",")!=="digest")fail();
      return rows[0].digest;
    });
  });
}
export async function withTargetLOPostflight<T>(operation:()=>Promise<T>, verify:()=>Promise<void>):Promise<T>{
  try {return await operation();} finally {await verify();}
}
function fail():never {throw new Error("Stage COD operator denied");}
export function validateTransport(value: string) {
  const u = new URL(value), host = u.hostname, keys = [...u.searchParams.keys()];
  if (!/^ep-[a-z0-9-]+\.c-[0-9]+\.[a-z0-9-]+\.aws\.neon\.tech$/.test(host) ||
      host.split(".")[0].endsWith("-pooler") ||
      createHash("sha256").update(JSON.stringify([host,pin.database,"nokmel_migrator","nokmel_render_staging"]))
        .digest("hex") !== pin.hostFingerprint ||
      !["postgresql:","postgres:"].includes(u.protocol) || u.username !== pin.role || !u.password ||
      u.pathname !== "/" + pin.database || (u.port && u.port !== "5432") || u.hash ||
      keys.length !== 2 || new Set(keys).size !== 2 ||
      !["require","verify-full"].includes(u.searchParams.get("sslmode") ?? "") ||
      u.searchParams.get("channel_binding") !== "require") fail();
  return { url:value, host };
}


export function validateFreeExecutor(e:NodeJS.ProcessEnv):void {
  const allowed=new Set(["NODE_ENV","PATH","HOME","LANG","LC_ALL","TZ","NOKMEL_COD_APPROVED_DIGEST"]);
  // Launch directly with a clean environment, not a web container/npm shim.
  // Unknown keys (including DB URL, tokens, NODE_/LD_/GIT_ overrides and CI) deny.
  if(e.NODE_ENV!=="production"||Object.keys(e).some(k=>!allowed.has(k)))fail();
}
type Result={state:string;digest:string};
type Call=(mode:string,digest:string|null,readOnly:boolean,immediatelyBeforeSQL:()=>Promise<void>)=>Promise<Result>;
export async function executeFreeCod(raw:unknown,receipt:unknown,readKey:()=>Promise<unknown>,call:Call,now=Date.now):Promise<Result & {readback:boolean}> {
  const r=codRequest(raw),planning=r.mode.startsWith("plan-"),op=r.mode.endsWith("issue")?"issue":"revoke";
  const check=async()=>{ const k=await readKey();if(!verifyCodReceipt(r,receipt,k,now())) fail(); };
  const read=(x:Result,states:string[])=>{
    if(!x||typeof x!=="object"||Object.keys(x).sort().join(",")!=="digest,state"||!states.includes(x.state)||
      typeof x.digest!=="string"||!/^[a-f0-9]{64}$/.test(x.digest))fail();return x;
  };
  // No credential retrieval or DB call before the first independent HTTPS verification.
  await check();
  const done=op==="issue"?"issued":"revoked", already="already_"+done;
  const out=read(await call(r.mode,r.planDigest,planning,check),planning?[op,already]:[done,already]);
  if(!planning) {
    // No mutation retry on rejection, connection loss or uncertain COMMIT. The next invocation must
    // be a fresh reviewed read-only plan, not a replay. The 0042 single-row rule remains decisive.
    if(out.digest!==r.planDigest)fail();
    const after=read(await call("plan-"+op,null,true,check),[already]);if(after.digest!==out.digest)fail();
  }
  return {state:out.state,digest:out.digest,readback:!planning};
}
async function smallJson(url:string,max:number):Promise<unknown>{
  const r=await fetch(url,{method:"GET",redirect:"error",cache:"no-store",credentials:"omit",
    headers:{Accept:"application/json"},signal:AbortSignal.timeout(6000)});
  if(!r.ok||r.status!==200||r.url!==url||!r.body||
    !/^application\/json(?:;|$)/i.test(r.headers.get("content-type")??"")||
    !/\bno-store\b/i.test(r.headers.get("cache-control")??""))return fail();
  const reader=r.body.getReader(), chunks:Buffer[]=[];let size=0;
  try {for(;;){const p=await reader.read();if(p.done)break;size+=p.value.byteLength;
    if(size>max){await reader.cancel();return fail();}chunks.push(Buffer.from(p.value));}}
  finally {reader.releaseLock();}
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}
function privateFile(path:string,max:number):unknown {
  const fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  try{
    const m=fstatSync(fd);if(!m.isFile()||m.size<2||m.size>max||(m.mode&0o077)!==0||m.uid!==process.getuid?.()||m.nlink!==1)fail();
    const bytes=readFileSync(fd);if(bytes.length!==m.size||bytes.length>max)fail();
    return JSON.parse(bytes.toString("utf8"));
  }finally{closeSync(fd);}
}
function reviewedExecutor(expected:string):void {
  const folder=process.cwd();
  const env={PATH:process.env.PATH??"",LANG:"C",GIT_CONFIG_NOSYSTEM:"1",GIT_CONFIG_GLOBAL:"/dev/null",NODE_ENV:"production" as const};
  const git=(...args:string[])=>execFileSync("git",["-c","core.fsmonitor=false",...args],
    {cwd:folder,encoding:"utf8",stdio:["ignore","pipe","ignore"],env,timeout:5000});
  if(realpathSync(fileURLToPath(import.meta.url))!==realpathSync(resolve(folder,"scripts/ops/staging-cod/permit.mts"))||
     git("rev-parse","HEAD").trim()!==expected || git("status","--porcelain","--untracked-files=all",
       "--","scripts/ops","src/shared","package.json","pnpm-lock.yaml","tsconfig.json"))fail();
}
// Linux-only, independently released password over a private anonymous pipe after
// exact signed approval. No operator credential in web runtime, CI, argv or env.
async function readCredential():Promise<string>{
  if(!fstatSync(3).isFIFO()||!/^pipe:\[\d+\]$/.test(readlinkSync("/proc/self/fd/3")))return fail();
  const {createReadStream}=await import("node:fs");
  const stream=createReadStream("",{fd:3,autoClose:true,highWaterMark:2048,signal:AbortSignal.timeout(10_000)});
  const parts:Buffer[]=[];let size=0;
  try{for await(const c of stream){const b=Buffer.from(c);size+=b.length;
    if(size>2048)fail();parts.push(b);}const s=Buffer.concat(parts).toString("utf8").replace(/\n$/,"");
    if(!s||/[\s\0]/.test(s))fail();return s;}
  finally{for(const b of parts)b.fill(0);stream.destroy();}
}
async function main(){
  let stage:FailureStage="REQUEST";
  try{
    const [mode,manifestPath,exchange,...extra]=process.argv.slice(2);
    if(extra.length||!mode||!manifestPath||!exchange||process.platform!=="linux"||
      !process.getuid||process.getuid()===0)fail();
    validateFreeExecutor(process.env);
    const manifest=privateFile(manifestPath,4096),challenge=randomBytes(32).toString("hex");
    const r=codRequest({v:1,mode,manifest,challenge,planDigest:process.env.NOKMEL_COD_APPROVED_DIGEST??null});
    reviewedExecutor(String(r.manifest.current_sha));
    const dir=resolve(exchange),d=lstatSync(dir);
    if(realpathSync(dir)!==dir||!d.isDirectory()||(d.mode&0o077)!==0||d.uid!==process.getuid())fail();
    const request=join(dir,"request.json"),receipt=join(dir,"receipt.json");
    if(existsSync(request)||existsSync(receipt))fail();
    writeFileSync(request,JSON.stringify({request:r,confirmation:confirmationFor(r)})+"\n",{flag:"wx",mode:0o600});
    // Short-lived private local transfer; the live process owns a single random challenge.
    // Never print request/receipt, paths, actor IDs or credentials.
    console.error("Private request.json ready. Obtain fresh Founder confirmation; supply receipt.json in the same private directory.");
    const deadline=Date.now()+300_000;while(!existsSync(receipt)&&Date.now()<deadline)await delay(200);
    if(Date.now()>=deadline)fail();const signed=privateFile(receipt,1024);
    const keyURL=pin.origin+"/api/admin/stores/"+pin.store+"/cod-operator-attestation?"+new URLSearchParams({mode:r.mode,challenge:r.challenge});
    const readKey=async()=>{
      stage="HEALTH";
      const h=await smallJson(pin.origin+"/api/healthz",1024) as {service?:unknown;status?:unknown;sha?:unknown};
      if(!h||h.service!=="nokmel"||h.status!=="ok"||h.sha!==r.manifest.current_sha)fail();
      return smallJson(keyURL,1024);
    };
    let target:ReturnType<typeof validateTransport>|undefined;
    const call:Call=async(m,approved,ro,check)=>{
      stage="TARGET";
      target??=validateTransport(await readCredential());stage="TRANSPORT";
      return withVerifiedTransaction(postgres,target.url,target.host,ro?"isolation level serializable read only":"isolation level serializable read write",
        tx=>checkpoint(()=>stage,async()=>{
          stage="TX_SETUP";
          await tx.unsafe("SET LOCAL statement_timeout = '10000ms'");await tx.unsafe("SET LOCAL lock_timeout = '3000ms'");
          await tx.unsafe("SET LOCAL search_path TO pg_catalog, pg_temp");
          stage="DB_IDENTITY";
          const [acl]=await tx.unsafe(operatorRoleCheckSQL,[r.mode.endsWith("issue")?String(r.manifest.expires_at):null]);
          if(acl?.ok!==true || typeof acl.provider_proof_required!=="boolean")fail();
          const requireFresh=acl.provider_proof_required?await verifySystemCatalogs(target!):undefined;
          await check();requireFresh?.();stage="PERMIT";
          const [row]=await tx`select nokmel_private.stage_cod_operator(${m}::text,${tx.json(r.manifest)}::jsonb,${approved}::text) as result`;
          return row?.result as Result;
        }));
    };
    const out=await withTargetLOPostflight(()=>executeFreeCod(r,signed,readKey,call),async()=>{
      if(!target)return; // Founder proof failed before any credential was released.
      const originalStage=stage;stage="DB_IDENTITY";
      await withVerifiedTransaction(postgres,target.url,target.host,"isolation level repeatable read read only",async tx=>{
        await tx.unsafe("SET LOCAL search_path=pg_catalog");
        await tx.unsafe("SET LOCAL statement_timeout='6000ms'");
        const rows=await tx.unsafe(targetLOPostflightSQL);
        if(rows.length!==1 || rows[0].ok!==true)fail();
      });
      stage=originalStage;
    });
    console.log(JSON.stringify(out));
  }catch(e){console.error("Stage COD operator stopped ["+safeFailure(e,stage)+"]. No private details printed. Re-plan and inspect before retry.");process.exitCode=1;}
}
if(import.meta.main)void main();
