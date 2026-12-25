import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import type { Database, Transaction } from "@/db/types";
import { stores } from "@/db/schema";
import { AppError, hasLockedActiveOwner, lockAdminSession, lockFounder, requirePlatformAdmin, type Principal } from "../identity";
import { claimOperation, findOperation, lockOperation, updateOperation } from "../operations";
import { registrationIngressProbes } from "@/shared/staging-telegram-registration";
import { evaluateTelegramDisabledState } from "@/shared/telegram-direct-preflight";
import { stagingManagedEnrollment } from "@/shared/staging-managed";
import { founderStageManagerPair, type ManagedBotPurpose } from "./managed-bot-config";
import { managerPurposes, stageManagers } from "./manager-identities";
import { founderManagerApi } from "./telegram-api";
import { isManagerReadbackStage,managerStage, operatorWindow, type ManagerOperation } from "./stage-manager-policy";

const P="stage.tg.manager.plan", A="stage.tg.manager.attempt", L="stage.tg.manager.latest";
const hash=(v:unknown)=>createHash("sha256").update(JSON.stringify(v)).digest("hex");
const conflict=():never=>{throw new AppError("conflict",409);};
const unavailable=():never=>{throw new AppError("channel_provider_config",503);};
const bad=():never=>{throw new AppError("invalid_input",400);};
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const planBoot=randomUUID(); // a plan never survives a configuration-only restart.
type Window=ReturnType<typeof operatorWindow>;
export type Input={action:"status"|"preflight"|"plan"|"apply"; mode:ManagerOperation; purpose:ManagedBotPurpose;
  nonce?:string; digest?:string; confirmation?:string};
export function parseManagerOperation(raw:Record<string,unknown>):Input {
  const {action,mode,purpose}=raw;
  if(action==="status") {
    if(Object.keys(raw).sort().join(",")!=="action,purpose" || (purpose!=="storefront" && purpose!=="merchant")) return bad();
    return {action,mode:"cleanup",purpose}; // no provider capability; mode unused on this branch
  }
  if((action!=="preflight"&&action!=="plan"&&action!=="apply") || (mode!=="register"&&mode!=="cleanup") ||
      (purpose!=="storefront"&&purpose!=="merchant")) return bad();
  const keys=Object.keys(raw).sort().join(",");
  if(action!=="apply") {
    if(keys!=="action,mode,purpose") return bad();
    return {action,mode,purpose};
  }
  if(keys!=="action,confirmation,digest,mode,nonce,purpose" || typeof raw.nonce!=="string" || !uuid.test(raw.nonce) ||
      typeof raw.digest!=="string" || !/^[a-f0-9]{64}$/.test(raw.digest) ||
      raw.confirmation!==mode.toUpperCase()+" @"+stageManagers[purpose].username) return bad();
  return {action,mode,purpose,nonce:raw.nonce,digest:raw.digest,confirmation:raw.confirmation};
}

type Observed={owned:boolean;pending:number};
type Port={
  health:(sha:string)=>Promise<void>;
  closed:(p:ManagedBotPurpose)=>Promise<void>;
  observe:(p:ManagedBotPurpose,m:ManagerOperation)=>Promise<Observed>;
  probe:(p:ManagedBotPurpose,m:ManagerOperation)=>Promise<void>;
  mutate:(p:ManagedBotPurpose,m:ManagerOperation)=>Promise<void>;
};
const live:Port={
  async health(sha) {
    const res=await fetch(managerStage.origin+"/api/healthz",{redirect:"error",cache:"no-store",signal:AbortSignal.timeout(8000)});
    if(res.status!==200 || !res.headers.get("cache-control")?.includes("no-store")) return unavailable();
    const x=await res.json(); if(x?.service!=="nokmel" || x.status!=="ok" || x.sha!==sha) return unavailable();
  },
  async closed(p) {
    for(const sample of [null,"i".repeat(43)]) {
      const res=await fetch(managerStage.origin+"/api/channels/managed/telegram/"+p+"/webhook",{method:"POST",redirect:"error",cache:"no-store",
        headers:{"content-type":"application/json",...(sample?{"x-telegram-bot-api-secret-token":sample}:{})},body:'{"update_id":0}',signal:AbortSignal.timeout(8000)});
      if(res.status!==404 && res.status!==503) return unavailable();
      const code=(await res.json())?.error?.code;
      if(!(res.status===404&&code==="staging_integration_disabled" || res.status===503&&code==="staging_access_unavailable")) return unavailable();
    }
  },
  observe:(p,m)=>founderManagerApi(p,m).observe(), mutate:(p,m)=>founderManagerApi(p,m).mutate(),
  async probe(p,m) {
    const manager=founderStageManagerPair(m)[p];
    const path="/api/channels/managed/telegram/"+p+"/webhook";
    const probes=m==="register" ? registrationIngressProbes(stagingManagedEnrollment(),{...manager,purpose:p})
      : [null,"x".repeat(43)===manager.secret?"y".repeat(43):"x".repeat(43),manager.secret]
          .map(secret=>({path,secret,expectStatus:404}));
    if(probes.length!==3) return unavailable();
    for(const probe of probes) {
      if(probe.path!==path || operatorWindow().mode!==m) return unavailable();
      const res=await fetch(managerStage.origin+path,{method:"POST",redirect:"error",cache:"no-store",
        headers:{"content-type":"application/json",...(probe.secret?{"x-telegram-bot-api-secret-token":probe.secret}:{})},
        body:'{"update_id":0}',signal:AbortSignal.timeout(8000)});
      try {
        if(m==="register" && res.status!==probe.expectStatus) return unavailable();
        if(m==="cleanup") {
          // A generic platform 404/503 is not proof of disabled application admission.
          if(res.status!==404 && res.status!==503) return unavailable();
          const code=(await res.json())?.error?.code;
          if(!(res.status===404&&code==="staging_integration_disabled" ||
               res.status===503&&code==="staging_access_unavailable")) return unavailable();
        }
      } finally { if(!res.bodyUsed) await res.body?.cancel(); }
    }
  },
};

function scope(storeId:string,actor:Principal,mode:ManagerOperation) {
  const w=operatorWindow();
  if(storeId!==managerStage.store || w.founder!==actor.userId || w.mode!==mode) throw new AppError("not_found",404);
  return w;
}
async function authorize(tx:Transaction,storeId:string,actor:Principal,mode:ManagerOperation) {
  const w=scope(storeId,actor,mode);
  await lockFounder(tx,actor.userId);
  const [store]=await tx.select({state:stores.status,intake:stores.orderIntakeEnabled}).from(stores)
    .where(eq(stores.id,storeId)).for("share").limit(1);
  if(!store || store.state!=="active" || store.intake!==false || !await hasLockedActiveOwner(tx,storeId,w.owner)) return conflict();
  const {now}=await lockAdminSession(tx,actor,true);
  if(+now<w.approved || +now>=w.end) return conflict();
  return {w,now:+now};
}
function summary(w:Window,p:ManagedBotPurpose) {
  return {mode:w.mode,purpose:p,botId:stageManagers[p].id,username:stageManagers[p].username,
    url:managerStage.origin+"/api/channels/managed/telegram/"+p+"/webhook",dropPendingUpdates:false,
    service:managerStage.service,store:managerStage.store,sha:w.sha,windowEnd:new Date(w.end).toISOString()};
}
const slot=(w:Window,p:ManagedBotPurpose)=>hash([w.sha,w.approved,w.end,w.mode,p,w.founder,w.owner,managerStage.store]);
function planDigest(w:Window,actor:Principal,p:ManagedBotPurpose,nonce:string,until:number) {
  return hash(["stage-manager-plan-v1",planBoot,slot(w,p),actor.sessionId,nonce,until,summary(w,p)]);
}
async function observeBoth(port:Port,m:ManagerOperation) {
  const a=await port.observe("storefront",m),b=await port.observe("merchant",m);
  return {storefront:a,merchant:b};
}
async function inspect(port:Port,p:ManagedBotPurpose,m:ManagerOperation) {
  // During closure a damaged sibling must not prevent removing the selected
  // manager from its own exact Stage URL with admission already closed.
  if(m==="cleanup") { const state=await port.observe(p,m);await port.probe(p,m);return state; }
  const both=await observeBoth(port,m);
  // Verify the admission boundary for BOTH managers before changing either.
  for(const purpose of managerPurposes) await port.probe(purpose,m);
  return both[p];
}
function eligible(observed:Observed,m:ManagerOperation) {
  if((m==="register" && observed.pending!==0) || observed.owned!==(m==="cleanup")) return conflict();
}


async function recordedStatus(db:Database,actor:Principal,storeId:string,p:ManagedBotPurpose,port:Port) {
  if(!isManagerReadbackStage(storeId)) throw new AppError("not_found",404);
  const last=await db.transaction(async tx=>{
    await lockFounder(tx,actor.userId);await lockAdminSession(tx,actor,true);
    const [store]=await tx.select({id:stores.id}).from(stores).where(eq(stores.id,storeId)).limit(1);
    if(!store) return conflict();
    const pointer=await findOperation(tx,actor.userId,L,p);
    if(!pointer) return null;
    if(typeof pointer.slot!=="string"||!/^[a-f0-9]{64}$/.test(pointer.slot)) return conflict();
    const row=await findOperation(tx,actor.userId,A,pointer.slot);
    if(!row||row.store!==storeId||row.purpose!==p||row.service!==managerStage.service||
        (row.status!=="verified"&&row.status!=="claimed_outcome_unknown")||
        (row.mode!=="register"&&row.mode!=="cleanup")||typeof row.sha!=="string"||!/^[a-f0-9]{40}$/.test(row.sha)||
        typeof row.at!=="string"||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(row.at)) return conflict();
    const count=(v:unknown)=>typeof v==="number" && Number.isSafeInteger(v) && v>=0?v:null;
    return {outcome:row.status,operation:row.mode,observedAt:row.at,release:row.sha,
      pendingAtClaim:count(row.pendingAtClaim),pendingBefore:count(row.pendingBefore),pendingAfter:count(row.pendingAfter)};
  });
  const sha=process.env.RENDER_GIT_COMMIT!;
  const disabled=evaluateTelegramDisabledState().ok &&
    process.env.NOKMEL_STAGING_CONTROLLED_COD_PERMIT_ID===undefined && process.env.NOKMEL_STAGING_TELEGRAM_INGRESS_MODE===undefined;
  const operatorDisarmed=!Object.keys(process.env).some(k=>k.startsWith("NOKMEL_STAGING_MANAGER_OPERATOR_"));
  let hosted:"denied"|"unverified"|"not_probed"="not_probed";
  if(disabled) {
    try {await port.health(sha);await port.closed(p);hosted="denied";} catch {hosted="unverified";}
  }
  return {status:"recorded" as const,username:stageManagers[p].username,botId:stageManagers[p].id,sha,
    disabled,operatorDisarmed,hosted,provider:"not_contacted" as const,last};
}

/** Provider I/O is limited to two hard-coded identities. Test injection is
 * internal to the server module; no port or target can arrive over HTTP. */
export async function runStageManagerOperation(db:Database,principal:Principal|null,storeId:string,input:Input,port:Port=live) {
  const actor=requirePlatformAdmin(principal),{purpose:p,mode:m}=input;
  if(input.action==="status") return recordedStatus(db,actor,storeId,p,port);
  const initial=await db.transaction(tx=>authorize(tx,storeId,actor,m));
  const w=initial.w,s=summary(w,p),key=slot(w,p);
  // Read-only phase performs full ownership checks + hosted probes; bad
  // provider/network payloads are never passed to clients or loggers.
  let state:Observed;
  try {await port.health(w.sha);state=await inspect(port,p,m);} catch {return unavailable();}
  if(input.action==="preflight") return {status:"observed",...s,webhook:state.owned?"expected":"unset",pending:state.pending};
  eligible(state,m);
  if(input.action==="plan") {
    const nonce=randomUUID(),nonceKey=hash(nonce);
    return db.transaction(async tx=>{
      const {now}=await authorize(tx,storeId,actor,m);
      if(await findOperation(tx,actor.userId,A,key)) return conflict();
      const until=Math.min(now+120_000,w.end),digest=planDigest(w,actor,p,nonce,until);
      if(!await claimOperation(tx,actor.userId,P,nonceKey,{slot:key,digest,until,pendingAtPlan:state.pending,status:"planned"})) return conflict();
      return {status:"planned",...s,nonce,digest,expiresAt:new Date(until).toISOString(),pending:state.pending,
        confirmation:m.toUpperCase()+" @"+stageManagers[p].username};
    });
  }
  if(input.action!=="apply" || !input.nonce || !input.digest ||
      input.confirmation!==m.toUpperCase()+" @"+stageManagers[p].username) return bad();
  const nonce=input.nonce,nonceKey=hash(nonce),approved=input.digest;
  // Commit the single-use claim BEFORE external I/O. A process crash, uncertain
  // commit/rollback or a second button click can never replay this slot.
  const until=await db.transaction(async tx=>{
    const {now}=await authorize(tx,storeId,actor,m);
    await lockOperation(tx,actor.userId,P,nonceKey);
    const plan=await findOperation(tx,actor.userId,P,nonceKey);
    if(!plan || plan.status!=="planned" || plan.slot!==key || plan.digest!==approved ||
        typeof plan.until!=="number" || now>=plan.until || approved!==planDigest(w,actor,p,nonce,plan.until)) return conflict();
    if(!await claimOperation(tx,actor.userId,A,key,{...s,status:"claimed_outcome_unknown",digest:approved,pendingAtClaim:state.pending,at:new Date(now).toISOString()}))
      return conflict();
    if(!await claimOperation(tx,actor.userId,L,p,{slot:key})) await updateOperation(tx,actor.userId,L,p,{slot:key});
    await updateOperation(tx,actor.userId,P,nonceKey,{status:"consumed",digest:approved});
    return plan.until;
  });
  try {
    // No database transaction retry around external I/O. Recheck the pair
    // and selected webhook (including zero pending updates) immediately before
    // the single call, with fresh locked Founder/session/store authorization.
    const pendingBefore=await db.transaction(async tx=>{
      await authorize(tx,storeId,actor,m);
      await port.health(w.sha);
      if(m==="register") await port.observe(p==="storefront"?"merchant":"storefront",m);
      const before=await port.observe(p,m);
      eligible(before,m);
      const check=await authorize(tx,storeId,actor,m);
      if(check.now>=until || slot(check.w,p)!==key) return conflict();
      await port.mutate(p,m);
      return before.pending;
    });
    const observed=await port.observe(p,m);
    await port.health(w.sha);
    if(observed.owned!==(m==="register")) return unavailable();
    await updateOperation(db,actor.userId,A,key,{...s,status:"verified",digest:approved,
      pendingBefore,pendingAfter:observed.pending,at:new Date().toISOString()});
    return {status:"verified",...s,webhook:observed.owned?"expected":"unset",pending:observed.pending,pendingBefore,pendingAfter:observed.pending};
  } catch {return unavailable();}
}
