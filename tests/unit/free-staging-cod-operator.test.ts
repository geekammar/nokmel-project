import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { executeFreeCod, validateFreeExecutor } from "../../scripts/ops/staging-cod/permit.mjs";
import { canonicalRequest, confirmationFor, pin, verifyCodReceipt } from "@/shared/staging-cod-attestation";
import { currentCodStage, publicCodKey, signFounderCod } from "@/modules/staging-cod";

// No HTTP, DB or external tokens in this file. The framework route must independently authenticate
// the Founder/CSRF/fresh MFA; the already existing real DB fixture verifies the same Founder at issue.
const owner="e51c24fc-0393-4bbf-898e-be0e8fcb22de", founder="bcd6ef96-cabe-483a-88dd-da9cc9e5783c";
const id="8d094a48-c001-4b18-8be7-c14b235689aa", sku="248ff1d8-ad6a-4613-8368-3500a5312ad5";
const zone="21385a1b-0909-4019-b7b3-b9bd43c802cd", op="946dacfa-1b05-4381-8618-549069d05d87";
const sha="a".repeat(40), otherSha="f".repeat(40), digest="b".repeat(64), challenge="c".repeat(64);
let now:number, start:string, end:string;
const common=()=>({id,store_id:pin.store,service_id:pin.service,current_sha:sha,release_sha:sha});
const manifest=()=>({...common(),owner_id:owner,approved_by:founder,sku_id:sku,zone_id:zone,
  unit_price_minor:12345,shipping_fee_minor:678,approved_at:start,expires_at:end,
  owner_telegram_id:"23001",buyer_telegram_id:"23002",enrollment_operation_id:op});
const req=()=>({v:1 as const,mode:"issue" as const,challenge,manifest:manifest(),planDigest:digest});
beforeEach(()=>{
  now=Math.max(Date.now(),Math.ceil(performance.timeOrigin))+1000;
  vi.spyOn(Date,"now").mockReturnValue(now);
  start=new Date(now-100).toISOString(); end=new Date(now+80_000).toISOString();
  for(const k of Object.keys(process.env).filter(k=>/^PG[A-Z_]/.test(k))) vi.stubEnv(k,undefined);
  const flags:Record<string,string|undefined>={
    CI:undefined,GITHUB_ACTIONS:undefined,GITHUB_WORKFLOW:undefined,VERCEL:undefined,NODE_OPTIONS:undefined,
    NODE_EXTRA_CA_CERTS:undefined,SSL_CERT_FILE:undefined,SSL_CERT_DIR:undefined,NODE_TLS_REJECT_UNAUTHORIZED:undefined,
    NODE_ENV:"production",NOKMEL_DEPLOYMENT_ENV:"staging",NOKMEL_STAGING_ACCESS_ENABLED:"true",
    RENDER:"true",RENDER_EXTERNAL_HOSTNAME:new URL(pin.origin).hostname,RENDER_SERVICE_ID:pin.service,
    RENDER_GIT_COMMIT:sha,RENDER_INSTANCE_ID:"fixture-instance-1",APP_ORIGIN:pin.origin,
    NOKMEL_COD_OPERATOR_URL:undefined,NOKMEL_STAGING_BROWSER_ACCESS:"app-auth",NOKMEL_STAGING_BROWSER_RENDER_SERVICE_ID:pin.service,
    NOKMEL_STAGING_CONTROLLED_COD_PERMIT_ID:id,TELEGRAM_MANAGED_BOTS_ENABLED:"true",
    NOKMEL_STAGING_MANAGED_BOTS_ENABLED:"true",NOKMEL_STAGING_MANAGED_BOTS_SERVICE_ID:pin.service,
    NOKMEL_STAGING_MANAGED_BOTS_WEBHOOK_ORIGIN:pin.origin,NOKMEL_STAGING_TELEGRAM_INGRESS_MODE:"direct-test",
    NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_APPROVED:"true",NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_APPROVED_AT:new Date(performance.timeOrigin-1000).toISOString(),
    NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_EXPIRES_AT:new Date(now+120_000).toISOString(),
    NOKMEL_STAGING_MANAGED_STORE_ID:pin.store,NOKMEL_STAGING_MANAGED_OWNER_ID:owner,
    NOKMEL_STAGING_MANAGED_OWNER_TELEGRAM_ID:"23001",NOKMEL_STAGING_MANAGED_BUYER_TELEGRAM_ID:"23002",
    TELEGRAM_QUANTITY_WIDGET_ENABLED:undefined,TELEGRAM_STOREFRONT_MANAGER_TOKEN:undefined,TELEGRAM_MERCHANT_MANAGER_TOKEN:undefined,
    NOKMEL_STAGING_SYNTHETIC_CONVERSATIONS:undefined,NOKMEL_STAGING_SYNTHETIC_CONVERSATION_STORE_ID:undefined,
  };
  for(const [k,v] of Object.entries(flags))vi.stubEnv(k,v);
  vi.stubGlobal("fetch",vi.fn(()=>{throw Error("unit cannot fetch")}));
});
afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();vi.restoreAllMocks();});

test("actual ephemeral signer binds an exact confirmation, actor, canonical plan, digest, challenge and TTL",()=>{
  const r=req(), key=publicCodKey(r.mode,r.challenge), typed=confirmationFor(r), ack=signFounderCod(r,founder,typed);
  expect(Object.keys(key).sort()).toEqual(["challenge","key","v"]);
  expect(Object.keys(ack).sort()).toEqual(["expiresAt","issuedAt","signature","v"]);
  expect(verifyCodReceipt(r,ack,key,now)).toBe(true);
  const shuffled={...r,manifest:Object.fromEntries(Object.entries(r.manifest).reverse())};
  expect(canonicalRequest(shuffled)).toBe(canonicalRequest(r));expect(verifyCodReceipt(shuffled,ack,key,now)).toBe(true);
  for(const other of [
    {...r,challenge:"0".repeat(64)},{...r,planDigest:"e".repeat(64)},{...r,mode:"plan-issue",planDigest:null},
    {...r,manifest:{...r.manifest,unit_price_minor:12346}},{...r,manifest:{...r.manifest,sku_id:zone}},
    {...r,manifest:{...r.manifest,buyer_telegram_id:"23003"}},{...r,manifest:{...r.manifest,store_id:owner}},
    {...r,manifest:{...r.manifest,current_sha:otherSha}},{...r,manifest:{...r.manifest,unrelated:"no"}},
  ])expect(verifyCodReceipt(other,ack,key,now)).toBe(false);
  expect(verifyCodReceipt(r,{...ack,issuedAt:ack.issuedAt-1},key,now)).toBe(false);
  expect(verifyCodReceipt(r,ack,key,ack.issuedAt-1)).toBe(false);
  expect(verifyCodReceipt(r,ack,key,ack.expiresAt)).toBe(false);
  expect(()=>signFounderCod(r,owner,typed)).toThrow();expect(()=>signFounderCod(r,founder,"CONFIRM")).toThrow();
  expect(()=>signFounderCod({...r,planDigest:"e".repeat(64)},founder,typed)).toThrow();
  expect(fetch).not.toHaveBeenCalled();
});

test("separate planning/key contexts; neither a different actor nor stale config, service or instance can sign for the old scope",()=>{
  const r=req(),key=publicCodKey(r.mode,challenge),ack=signFounderCod(r,founder,confirmationFor(r));
  const p={...r,mode:"plan-issue" as const,planDigest:null};
  expect(verifyCodReceipt(p,signFounderCod(p,founder,confirmationFor(p)),key,now)).toBe(true);
  expect(verifyCodReceipt(r,ack,publicCodKey("plan-revoke",challenge),now)).toBe(false);
  vi.stubEnv("RENDER_INSTANCE_ID","fixture-instance-2");
  expect(verifyCodReceipt(r,ack,publicCodKey("issue",challenge),now)).toBe(false);
  for (const [k,bad,good] of [
    ["NOKMEL_STAGING_MANAGED_BUYER_TELEGRAM_ID","23003","23002"],
    ["NOKMEL_STAGING_MANAGED_OWNER_ID",founder,owner],["NOKMEL_STAGING_CONTROLLED_COD_PERMIT_ID",zone,id],
    ["NOKMEL_STAGING_MANAGED_STORE_ID",sku,pin.store],["RENDER_GIT_COMMIT",otherSha,sha],
  ]){vi.stubEnv(k,bad);expect(()=>signFounderCod(r,founder,confirmationFor(r))).toThrow();vi.stubEnv(k,good);}
});

test.each([
  ["NOKMEL_DEPLOYMENT_ENV","production"],["APP_ORIGIN","https://example.invalid"],["RENDER_EXTERNAL_HOSTNAME","wrong.invalid"],
  ["RENDER_SERVICE_ID","srv-other"],["RENDER","false"],["CI","true"],["NOKMEL_COD_OPERATOR_URL","fixture-never-use"],
])("rejects noncanonical runtime or misplaced operator credential: %s",(k,v)=>{
  vi.stubEnv(k,v);expect(currentCodStage()).toBe(false);expect(()=>publicCodKey("revoke",challenge)).toThrow();
});

test("expired issue window stays closed; minimal emergency revoke uses current Stage build and original release, with a distinct approval",()=>{
  const r=req(), key=publicCodKey("issue",challenge), ack=signFounderCod(r,founder,confirmationFor(r));
  const later=now+140_000;vi.mocked(Date.now).mockReturnValue(later);
  expect(verifyCodReceipt(r,ack,key,later)).toBe(false);expect(()=>signFounderCod(r,founder,confirmationFor(r))).toThrow();
  vi.stubEnv("TELEGRAM_MANAGED_BOTS_ENABLED","false");vi.stubEnv("NOKMEL_STAGING_TELEGRAM_INGRESS_MODE",undefined);
  vi.stubEnv("NOKMEL_STAGING_CONTROLLED_COD_PERMIT_ID",undefined);vi.stubEnv("RENDER_GIT_COMMIT",otherSha);
  expect(()=>publicCodKey("issue",challenge)).toThrow();
  const v={v:1,mode:"revoke",challenge,manifest:{...common(),current_sha:otherSha},planDigest:"1".repeat(64)};
  expect(()=>signFounderCod(v,founder,confirmationFor(r))).toThrow();
  const rec=signFounderCod(v,founder,confirmationFor(v)),vk=publicCodKey("revoke",challenge);
  expect(verifyCodReceipt(v,rec,vk,later)).toBe(true);expect(verifyCodReceipt(v,rec,key,later)).toBe(false);
  expect(verifyCodReceipt({...v,manifest:{...v.manifest,release_sha:otherSha}},rec,vk,later)).toBe(false);
  expect(verifyCodReceipt({...v,manifest:{...v.manifest,store_id:op}},rec,vk,later)).toBe(false);
});


test("isolated executor rejects browser/cloud/legacy database and transport environments",()=>{
  const clean:NodeJS.ProcessEnv={NODE_ENV:"production",PATH:"/usr/bin"};
  expect(()=>validateFreeExecutor(clean)).not.toThrow();
  for(const k of ["RENDER_SERVICE_ID","VERCEL","GITHUB_ACTIONS","NODE_OPTIONS","NODE_EXTRA_CA_CERTS","SSL_CERT_FILE",
    "PGHOST","PGPASSWORD","DATABASE_URL","APP_ORIGIN","NOKMEL_COD_OPERATOR_URL","NOKMEL_STAGING_MANAGED_OWNER_ID",
    "TELEGRAM_MANAGED_BOTS_ENABLED","HTTPS_PROXY","NODE_USE_ENV_PROXY","DATABASE_MIGRATION_URL",
    "NOKMEL_STAGE_0042_MIGRATION_URL","CHANNEL_SECRET_KEY","FOUNDER_MFA_SEED_KEYS","NODE_PATH","LD_PRELOAD",
    "LD_LIBRARY_PATH","APP_UNREVIEWED_NEW_KEY"]){
    expect(()=>validateFreeExecutor({...clean,[k]:"fixture"})).toThrow();
  }
  expect(()=>validateFreeExecutor({...clean,NODE_ENV:"test"})).toThrow();
  expect(()=>validateFreeExecutor({...clean,NODE_TLS_REJECT_UNAUTHORIZED:"0"})).toThrow();
});

test("exact attestation before credential use, fresh key before write, then an independent verified readback",async()=>{
  const r=req(),ack=signFounderCod(r,founder,confirmationFor(r)),events:string[]=[];
  const run=()=>executeFreeCod(r,ack,async()=>{events.push("canonical-key");return publicCodKey(r.mode,challenge);},
    async(mode,approved,ro,guard)=>{
      events.push("open:"+mode);expect(approved).toBe(ro?null:digest);
      await guard();events.push(ro?"read":"write");
      return {state:ro?"already_issued":"issued",digest};
    });
  expect(await run()).toEqual({state:"issued",digest,readback:true});
  expect(events).toEqual(["canonical-key","open:issue","canonical-key","write","open:plan-issue","canonical-key","read"]);
  const p={...r,mode:"plan-issue",planDigest:null},read=vi.fn(async (_m:string,_d:string|null,ro:boolean,guard:()=>Promise<void>)=>{
    expect(ro).toBe(true);await guard();return {state:"issue",digest};
  });
  expect(await executeFreeCod(p,signFounderCod(p,founder,confirmationFor(p)),async()=>publicCodKey(p.mode,challenge),read))
    .toEqual({state:"issue",digest,readback:false});
  expect(read).toHaveBeenCalledTimes(1);
});

test("a valid-shaped request cannot open the DB without a current independent canonical key; changed scope is caught before the DB mutation",async()=>{
  const r=req(),ack=signFounderCod(r,founder,confirmationFor(r)),open=vi.fn(async()=>({state:"issued",digest}));
  const old=publicCodKey(r.mode,challenge);
  // Model a new, healthy but different Stage signing instance (real server key rotation).
  vi.stubEnv("RENDER_INSTANCE_ID","replacement-fixture");
  const fresh=publicCodKey(r.mode,challenge);
  await expect(executeFreeCod(r,ack,async()=>fresh,open)).rejects.toThrow();
  await expect(executeFreeCod({...r,planDigest:"d".repeat(64)},ack,async()=>old,open)).rejects.toThrow();
  expect(open).not.toHaveBeenCalled();
  let keys=0,applies=0;
  await expect(executeFreeCod(r,ack,async()=>++keys===1?old:fresh,async(_m,_d,_ro,guard)=>{
    await guard();applies++;return {state:"issued",digest};
  })).rejects.toThrow();
  expect(keys).toBe(2);expect(applies).toBe(0);
});

test.each(["unknown-commit","wrong-result-digest","missing-readback","readback-drift","readback-expired"] as const)(
  "%s: never repeat the write or report confirmed success",async problem=>{
    const r=req(),ack=signFounderCod(r,founder,confirmationFor(r)),calls:string[]=[];
    let clock=now;
    const key=async()=>publicCodKey(r.mode,challenge);
    await expect(executeFreeCod(r,ack,key,async(mode,_d,ro,guard)=>{
      calls.push(mode);await guard();
      if(!ro){
        if(problem==="unknown-commit")throw Error("synthetic acknowledgement lost");
        if(problem==="readback-expired")clock=ack.expiresAt;
        return {state:"issued",digest:problem==="wrong-result-digest"?"d".repeat(64):digest};
      }
      if(problem==="missing-readback")throw Error("synthetic readback unavailable");
      return {state:"already_issued",digest:problem==="readback-drift"?"d".repeat(64):digest};
    },()=>clock)).rejects.toThrow();
    expect(calls).toEqual(problem==="unknown-commit"||problem==="wrong-result-digest"?["issue"]:["issue","plan-issue"]);
  });
