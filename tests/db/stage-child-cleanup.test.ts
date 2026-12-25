import { createHash, randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { POST } from "@/app/api/admin/stores/[storeId]/telegram-operator/route";
import { channelConnections,channelLinkAttempts,managedBotAttempts,managedBotEnrollments,memberships,
  notificationBotAttempts,notificationBots,operationKeys,providerBotClaims,sessions,stores,users } from "@/db/schema";
import { encryptChannelSecret,hashChannelSecret } from "@/modules/channels/secret-box";
import { webhookConfigFingerprint } from "@/modules/channels/provider-bot-claim";
import { managerStage } from "@/modules/channels/stage-manager-policy";
import { stageManagers,type ManagedBotPurpose } from "@/modules/channels/manager-identities";
import { CSRF_COOKIE,SESSION_COOKIE } from "@/shared/cookies";
import { seedVerifiedFounder } from "../fixtures/founder-mfa";
import { setManagerWindow } from "../fixtures/stage-manager-operator";
import { createDisposableDatabase,openDatabase,truncateIdentityTables } from "./support";

vi.mock("@/db/client",()=>({database:()=>c.db}));
const {store:storeId,origin,service}=managerStage, sha="a".repeat(40);
const sourceStart=Math.floor(performance.timeOrigin)-900_000, sourceEnd=sourceStart+300_000;
const iso=(ms:number)=>new Date(ms).toISOString();
const loggedAt=new Date(sourceStart+10_000),at=new Date(sourceStart+30_000);
let d:Awaited<ReturnType<typeof createDisposableDatabase>>, c:ReturnType<typeof openDatabase>;
let founder:Awaited<ReturnType<typeof seedVerifiedFounder>>, owner:string;
beforeAll(async()=>{d=await createDisposableDatabase("child_hook");c=openDatabase(d.url);});
beforeEach(async()=>{
  await truncateIdentityTables(c.db);
  const [admin,o]=await c.db.insert(users).values([
    {email:"founder@example.test",passwordHash:"not-used",isPlatformAdmin:true},
    {email:"owner@example.test",passwordHash:"not-used"}]).returning({id:users.id});
  owner=o.id;founder=await seedVerifiedFounder(c.db,admin);
  await c.db.insert(stores).values({id:storeId,name:"child cleanup fixture",status:"active",orderIntakeEnabled:false,createdBy:admin.id});
  await c.db.insert(memberships).values({storeId,userId:owner,role:"owner"});
  await c.db.insert(managedBotEnrollments).values({storeId,ownerId:owner,telegramUserId:"111",approvedBy:admin.id,
    status:"active",approvedAt:loggedAt,reviewedAt:loggedAt});
  setManagerWindow("cleanup",admin.id,owner);
  vi.stubEnv("NOKMEL_STAGING_MANAGER_OPERATOR_MODE","child-cleanup");
  vi.stubEnv("NOKMEL_STAGING_MANAGER_OPERATOR_SOURCE_APPROVED_AT",iso(sourceStart));
  vi.stubEnv("NOKMEL_STAGING_MANAGER_OPERATOR_SOURCE_EXPIRES_AT",iso(sourceEnd));
  vi.stubEnv("CHANNEL_SECRET_KEY",Buffer.alloc(32,0x43).toString("base64url"));
});
afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();});
afterAll(async()=>{await c?.close();await d?.drop();});

async function seed(p:ManagedBotPurpose, partial=false){
  const admin=founder.principal.userId, manager=stageManagers[p];
  const slot=createHash("sha256").update(JSON.stringify([sha,sourceStart,sourceEnd,"register",p,admin,owner,storeId])).digest("hex");
  await c.db.insert(operationKeys).values([{actorUserId:admin,operation:"stage.tg.manager.attempt",key:slot,result:{
    status:"verified",digest:"1".repeat(64),mode:"register",purpose:p,botId:manager.id,username:manager.username,
    url:origin+"/api/channels/managed/telegram/"+p+"/webhook",dropPendingUpdates:false,service,store:storeId,sha,
    windowEnd:iso(sourceEnd),at:loggedAt.toISOString(),pendingBefore:0,pendingAfter:0}},
    {actorUserId:admin,operation:"stage.tg.manager.latest",key:p,result:{slot}}]);
  const id=randomUUID(),managed=randomUUID(),botId=p==="storefront"?"123450001":"123450002";
  const username=p==="storefront"?"nks_2026_store_bot":"nkm_2026_agent_bot",token=botId+":"+"z".repeat(35);
  const hook=origin+(p==="storefront"?"/api/channels/telegram/":"/api/channels/notification/telegram/")+id+"/webhook";
  const secret="S".repeat(43),secretHash=hashChannelSecret(secret),cipher=encryptChannelSecret(token);
  await c.db.insert(managedBotAttempts).values({id:managed,storeId,ownerId:owner,purpose:p,managerBotId:manager.id,
    suggestedUsername:username,challengeHash:hashChannelSecret(randomUUID()),telegramUserId:"111",childBotId:botId,
    createdAt:at,expiresAt:new Date(sourceEnd),managerStartUpdateId:"17",provisionedAt:partial?null:at});
  const target={id,storeId,providerBotId:botId,botUsername:partial?null:username,
    botTokenCiphertext:cipher,webhookSecretCiphertext:encryptChannelSecret(secret),webhookSecretHash:secretHash,webhookUrl:hook,
    linkedTelegramUserId:partial?null:"111",linkedTelegramChatId:partial?null:"111",
    providerVerifiedAt:partial?null:at,activatedAt:partial?null:at,createdAt:at,updatedAt:at};
  const link={storeId,managedProvisioningId:managed,expectedTelegramUserId:"111",secretHash:hashChannelSecret(randomUUID()),
    createdAt:at,updatedAt:at,expiresAt:new Date(sourceEnd),candidateTelegramUserId:partial?null:"111",
    confirmedByUserId:partial?null:owner,confirmedAt:partial?null:at};
  const status=partial?"linking" as const:"active" as const;
  const state=partial?"awaiting_telegram" as const:"confirmed" as const;
  if(p==="storefront"){
    await c.db.insert(channelConnections).values({...target,status,linkedByUserId:owner});
    await c.db.insert(channelLinkAttempts).values({...link,connectionId:id,state});
  }else{
    await c.db.insert(notificationBots).values({...target,status,createdByUserId:owner});
    await c.db.insert(notificationBotAttempts).values({...link,botId:id,state});
  }
  await c.db.insert(providerBotClaims).values({providerBotId:botId,storeId,role:p,targetRowId:id,claimNonce:randomUUID(),
    generation:1,webhookUrl:hook,webhookSecretHash:secretHash,allowWidgetQueries:false,configFingerprint:webhookConfigFingerprint({
      role:p,storeId,targetRowId:id,webhookUrl:hook,webhookSecretHash:secretHash,allowWidgetQueries:false}),
    phase:partial?"uncertain":"completed",unresolvedExternalEffect:partial,leaseUntil:at,createdAt:at,updatedAt:at});
  return {id,managed,botId,username,token,hook,cipher,slot};
}
type Fixture=Awaited<ReturnType<typeof seed>>;
function provider(x:Fixture){
  const state={url:x.hook,reportedId:x.botId,unknown:false,capable:false,deletes:0,reads:0,failAfterDelete:false};
  const fetchMock=vi.fn(async(input:string|URL|Request,init?:RequestInit)=>{
    const url=String(input);
    if(url===origin+"/api/healthz")return Response.json({service:"nokmel",status:"ok",sha},{headers:{"cache-control":"no-store"}});
    if(url.startsWith(origin+"/api/channels/") && url.endsWith("/webhook"))return Response.json(
      {error:{code:"staging_integration_disabled"}},{status:404,headers:{"cache-control":"no-store"}});
    const base="https://api.telegram.org/bot"+x.token+"/";
    if(!url.startsWith(base))throw new Error("unexpected test destination");
    const method=url.slice(base.length),reply=(result:unknown)=>Response.json({ok:true,result});
    if(method==="getMe"){state.reads++;return reply({is_bot:true,id:Number(state.reportedId),username:x.username,can_manage_bots:state.capable});}
    if(method==="getWebhookInfo"){state.reads++;return reply({url:state.url,pending_update_count:state.url?7:8});}
    if(method==="deleteWebhook"){
      state.deletes++;expect(JSON.parse(String(init?.body))).toEqual({drop_pending_updates:false});
      state.url="";if(state.unknown)throw new Error("private provider detail");
      if(state.failAfterDelete)state.url=x.hook;return reply(true);
    }
    throw new Error("unexpected synthetic operation");
  });
  vi.stubGlobal("fetch",fetchMock);
  return state;
}
function post(p:ManagedBotPurpose,action:string,details:Record<string,unknown>={},headers:Record<string,string>={}){
  const cookie=SESSION_COOKIE+"="+founder.sessionToken+"; "+CSRF_COOKIE+"="+founder.csrfToken;
  return POST(new NextRequest(origin+"/api/admin/stores/"+storeId+"/telegram-operator",{method:"POST",
    headers:{host:new URL(origin).host,"x-forwarded-proto":"https","sec-fetch-site":"same-origin",origin,
      "content-type":"application/json",cookie,"x-nokmel-csrf":founder.csrfToken,...headers},
    body:JSON.stringify({action,mode:"child-cleanup",purpose:p,...details})}),{params:Promise.resolve({storeId})});
}
async function plan(p:ManagedBotPurpose){
  const r=await post(p,"plan"),v=await r.json();
  expect({http:r.status,state:v.status,error:v.error}).toEqual({http:200,state:"planned",error:undefined});
  const {nonce,digest,confirmation}=v;
  return {nonce,digest,confirmation};
}
test.each(["storefront","merchant"] as const)("Founder removes only the proven %s callback, verifies unset, retains records and pending updates",async p=>{
  const x=await seed(p),s=provider(x),approval=await plan(p);
  expect(approval.confirmation).toBe("CLEANUP CHILD "+x.botId);expect(s.deletes).toBe(0);
  const r=await post(p,"apply",approval),result=await r.json();
  expect(r.status).toBe(200);expect(result).toMatchObject({status:"verified",webhook:"unset",dropPendingUpdates:false,pendingBefore:7,pendingAfter:8});
  expect(s.deletes).toBe(1);
  expect((await post(p,"apply",approval)).ok).toBe(false);expect(s.deletes).toBe(1);
  expect(JSON.stringify(result)).not.toContain(x.token);
  const [claim]=await c.db.select().from(providerBotClaims).where(eq(providerBotClaims.providerBotId,x.botId));
  expect(claim).toMatchObject({targetRowId:x.id,phase:"completed",generation:1});
  const t=p==="storefront"?channelConnections:notificationBots;
  const [row]=await c.db.select({cipher:t.botTokenCiphertext,status:t.status}).from(t).where(eq(t.id,x.id));
  expect(row).toEqual({cipher:x.cipher,status:"active"});
});
test("exact prior window, confirmed claim, fresh Founder and closed ingress are mandatory",async()=>{
  const p="storefront",x=await seed(p),s=provider(x);
  expect((await post(p,"plan",{},{"x-nokmel-csrf":"invalid"})).status).toBe(403);
  vi.stubEnv("NOKMEL_STAGING_MANAGER_OPERATOR_SOURCE_APPROVED_AT",iso(sourceStart-1));
  expect((await post(p,"plan")).ok).toBe(false);
  vi.stubEnv("NOKMEL_STAGING_MANAGER_OPERATOR_SOURCE_APPROVED_AT",iso(sourceStart));
  vi.stubEnv("TELEGRAM_MANAGED_BOTS_ENABLED","true");expect((await post(p,"plan")).ok).toBe(false);
  vi.stubEnv("TELEGRAM_MANAGED_BOTS_ENABLED","false");
  await c.db.update(managedBotAttempts).set({managerBotId:stageManagers.merchant.id}).where(eq(managedBotAttempts.id,x.managed));
  expect((await post(p,"plan")).ok).toBe(false);
  await c.db.update(managedBotAttempts).set({managerBotId:stageManagers.storefront.id}).where(eq(managedBotAttempts.id,x.managed));
  await c.db.update(providerBotClaims).set({storeId:randomUUID()}).where(eq(providerBotClaims.providerBotId,x.botId));
  expect((await post(p,"plan")).ok).toBe(false);
  await c.db.update(providerBotClaims).set({storeId}).where(eq(providerBotClaims.providerBotId,x.botId));
  expect((await post(p,"plan",{url:"https://unowned.invalid",childId:x.botId})).status).toBe(400);
  expect(s.reads).toBe(0);expect(s.deletes).toBe(0);
  const approval=await plan(p);
  await c.db.update(providerBotClaims).set({generation:2,claimNonce:randomUUID()}).where(eq(providerBotClaims.providerBotId,x.botId));
  expect((await post(p,"apply",approval)).ok).toBe(false);
  await c.db.update(sessions).set({mfaVerifiedAt:new Date(Date.now()-310000)}).where(eq(sessions.id,founder.principal.sessionId));
  expect((await post(p,"plan")).status).toBe(403);expect(s.deletes).toBe(0);
});
test("foreign callback, wrong provider identity or unset callback cannot trigger a deletion",async()=>{
  const p="merchant",x=await seed(p),s=provider(x);
  s.url="https://unowned.invalid/callback";expect((await post(p,"plan")).ok).toBe(false);
  s.url=x.hook;s.reportedId=stageManagers.merchant.id;expect((await post(p,"plan")).ok).toBe(false);
  s.reportedId=x.botId;s.capable=true;expect((await post(p,"plan")).ok).toBe(false);expect(s.deletes).toBe(0);
  s.capable=false;s.url="";
  const read=await post(p,"preflight");expect(read.status).toBe(200);expect(await read.json()).toMatchObject({webhook:"unset"});
  expect(s.deletes).toBe(0);
});
test("uncertain deletion is durable: no retry even if the provider still reports owned",async()=>{
  const p="storefront",x=await seed(p),s=provider(x),approval=await plan(p);
  s.unknown=true;const r=await post(p,"apply",approval);expect(r.ok).toBe(false);
  expect(await r.text()).not.toContain("private provider detail");expect(s.deletes).toBe(1);
  s.unknown=false;s.url=x.hook;
  expect((await post(p,"apply",approval)).ok).toBe(false);expect((await post(p,"plan")).ok).toBe(false);
  expect(s.deletes).toBe(1);
  const audit=await c.db.select({result:operationKeys.result}).from(operationKeys);
  expect(audit.some(v=>v.result.status==="claimed_outcome_unknown")).toBe(true);
});
test("an empty-URL readback is required after deletion; still-owned is not reported as verified",async()=>{
  const p="merchant",x=await seed(p),s=provider(x),approval=await plan(p);
  s.failAfterDelete=true;
  const r=await post(p,"apply",approval);expect(r.ok).toBe(false);expect(s.deletes).toBe(1);
  expect((await post(p,"apply",approval)).ok).toBe(false);expect(s.deletes).toBe(1);
});
test("an uncertain provisioning claim with its complete local witness can be cleaned with no relink",async()=>{
  const p="merchant",x=await seed(p,true),s=provider(x),approval=await plan(p);
  const r=await post(p,"apply",approval);expect(r.status).toBe(200);expect(s.deletes).toBe(1);
  const [target]=await c.db.select({status:notificationBots.status,verifiedAt:notificationBots.providerVerifiedAt,
    cipher:notificationBots.botTokenCiphertext}).from(notificationBots).where(eq(notificationBots.id,x.id));
  expect(target).toEqual({status:"linking",verifiedAt:null,cipher:x.cipher});
});
test.each(["uncertain","mutating"] as const)("an active %s provisioning lease stops BEFORE provider I/O",async phase=>{
  const p="merchant",x=await seed(p,true),s=provider(x);
  await c.db.update(providerBotClaims).set({phase,leaseUntil:new Date(Date.now()+60_000)})
    .where(eq(providerBotClaims.providerBotId,x.botId));
  expect((await post(p,"plan")).ok).toBe(false);
  expect(s.reads).toBe(0);expect(s.deletes).toBe(0);
});
test("partial provisioning without a matching durable link cannot be used for cleanup",async()=>{
  const p="merchant",x=await seed(p,true),s=provider(x);
  await c.db.delete(notificationBotAttempts).where(eq(notificationBotAttempts.botId,x.id));
  expect((await post(p,"plan")).ok).toBe(false);expect(s.reads).toBe(0);expect(s.deletes).toBe(0);
});
