import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll,afterEach,beforeAll,beforeEach,expect,test,vi } from "vitest";
import { memberships,operationKeys,sessions,stores,users } from "../../src/db/schema";
import { managerStage, type ManagerOperation } from "../../src/modules/channels/stage-manager-policy";
import { runStageManagerOperation,type Input } from "../../src/modules/channels/stage-manager-operator";
import type { ManagedBotPurpose } from "../../src/modules/channels/manager-identities";
import { seedVerifiedFounder } from "../fixtures/founder-mfa";
import { setManagerWindow } from "../fixtures/stage-manager-operator";
import { createDisposableDatabase,openDatabase,truncateIdentityTables } from "./support";

let d:Awaited<ReturnType<typeof createDisposableDatabase>>, c:ReturnType<typeof openDatabase>, f:Awaited<ReturnType<typeof seedVerifiedFounder>>,owner:string;
beforeAll(async()=>{d=await createDisposableDatabase("stage_manager_ops");c=openDatabase(d.url);});
beforeEach(async()=>{await truncateIdentityTables(c.db);
  const [admin,o]=await c.db.insert(users).values([{email:"admin@example.test",passwordHash:"fixture",isPlatformAdmin:true},{email:"owner@example.test",passwordHash:"fixture"}]).returning({id:users.id});
  owner=o.id; f=await seedVerifiedFounder(c.db,admin);
  await c.db.insert(stores).values({id:managerStage.store,name:"synthetic",status:"active",orderIntakeEnabled:false,createdBy:admin.id});
  await c.db.insert(memberships).values({storeId:managerStage.store,userId:owner,role:"owner"});
});
afterEach(()=>vi.unstubAllEnvs());
afterAll(async()=>{await c?.close();await d?.drop();});
function planned(r: Awaited<ReturnType<typeof runStageManagerOperation>>) {
  if (!("nonce" in r)) throw new Error("expected an explicit plan");
  return r;
}
function fixture(mode:ManagerOperation) {
  setManagerWindow(mode,f.principal.userId,owner);
  const hooks={storefront:mode==="cleanup",merchant:mode==="cleanup"};
  const port={health:vi.fn(async()=>{}),closed:vi.fn(async()=>{}),observe:vi.fn(async(p:ManagedBotPurpose)=>({owned:hooks[p],pending:0})),
    mutate:vi.fn(async(p:ManagedBotPurpose)=>{hooks[p]=mode==="register";}),probe:vi.fn(async()=>{})};
  const run=(input:Partial<Input>)=>runStageManagerOperation(c.db,f.principal,managerStage.store,{action:"plan",mode,purpose:"storefront",...input},port);
  return {port,run,hooks};
}
test.each(["register","cleanup"] as const)("one explicit %s approval, no double-click/replay or cross-purpose consent",async mode=>{
  const {port,run}=fixture(mode),plan=planned(await run({}));
  expect(plan.status).toBe("planned");expect(port.mutate).not.toHaveBeenCalled();
  const apply:Partial<Input>={action:"apply",nonce:plan.nonce,digest:plan.digest,confirmation:plan.confirmation};
  await expect(run({...apply,purpose:"merchant"})).rejects.toThrow();
  await expect(run({...apply,digest:"f".repeat(64)})).rejects.toThrow();
  const results=await Promise.allSettled([run(apply),run(apply)]);
  expect(results.filter(x=>x.status==="fulfilled")).toHaveLength(1);
  expect(port.mutate).toHaveBeenCalledTimes(1);expect(port.mutate).toHaveBeenCalledWith("storefront",mode);
  const audit=await c.db.select().from(operationKeys).where(eq(operationKeys.operation,"stage.tg.manager.attempt"));
  expect(audit).toHaveLength(1);expect(audit[0].result.status).toBe("verified");
  await expect(run(apply)).rejects.toThrow();expect(port.mutate).toHaveBeenCalledTimes(1);
});
test("uncertain provider result preserves durable claim and never retries",async()=>{
  const {run,port}=fixture("cleanup"),plan=planned(await run({}));port.mutate.mockRejectedValue(new Error("private provider detail"));
  const apply:Partial<Input>={action:"apply",nonce:plan.nonce,digest:plan.digest,confirmation:plan.confirmation};
  await expect(run(apply)).rejects.toMatchObject({code:"channel_provider_config"});
  await expect(run(apply)).rejects.toThrow();expect(port.mutate).toHaveBeenCalledTimes(1);
  const audit=await c.db.select().from(operationKeys).where(eq(operationKeys.operation,"stage.tg.manager.attempt"));
  expect(audit[0].result.status).toBe("claimed_outcome_unknown");expect(JSON.stringify(audit)).not.toContain("private provider detail");
});
test("no writes with wrong owner/store, unknown hook, failed probe, queued updates, changed target, missing fresh MFA",async()=>{
  const {run,port,hooks}=fixture("register");
  port.observe.mockRejectedValueOnce(new Error("unknown webhook"));await expect(run({})).rejects.toThrow();
  port.probe.mockRejectedValueOnce(new Error("denial probe failed"));await expect(run({})).rejects.toThrow();
  port.observe.mockResolvedValueOnce({owned:false,pending:1});await expect(run({})).rejects.toThrow();
  const plan=planned(await run({}));hooks.storefront=true;
  const apply:Partial<Input>={action:"apply",nonce:plan.nonce,digest:plan.digest,confirmation:plan.confirmation};
  await expect(run(apply)).rejects.toThrow();hooks.storefront=false;
  vi.stubEnv("NOKMEL_STAGING_MANAGER_OPERATOR_OWNER_ID",randomUUID());await expect(run(apply)).rejects.toThrow();
  setManagerWindow("register",f.principal.userId,owner);
  await c.db.update(sessions).set({mfaVerifiedAt:new Date(Date.now()-310000)}).where(eq(sessions.id,f.principal.sessionId));
  await expect(run(apply)).rejects.toThrow();expect(port.mutate).not.toHaveBeenCalled();
});

test("disabled cleanup is purpose-local, preserves backlog and reports independent counts",async()=>{
  const {run,port,hooks}=fixture("cleanup");
  port.observe.mockImplementation(async(p)=>{
    if(p!=="storefront") throw new Error("foreign or unreachable sibling");
    return {owned:hooks[p],pending:hooks[p]?8:9};
  });
  const plan=planned(await run({}));
  expect(plan.pending).toBe(8);
  const result=await run({action:"apply",nonce:plan.nonce,digest:plan.digest,confirmation:plan.confirmation});
  expect(result).toMatchObject({status:"verified",dropPendingUpdates:false,webhook:"unset",pendingBefore:8,pendingAfter:9});
  expect(port.mutate).toHaveBeenCalledTimes(1);expect(port.mutate).toHaveBeenCalledWith("storefront","cleanup");
  expect(port.probe).not.toHaveBeenCalledWith("merchant","cleanup");
  await expect(run({purpose:"merchant"})).rejects.toThrow();
  expect(port.mutate).toHaveBeenCalledTimes(1);
});

test("status reads the durable uncertain receipt and disabled evidence with opt-in removed; no Telegram read or write",async()=>{
  const {run,port}=fixture("cleanup"),plan=planned(await run({}));
  port.mutate.mockRejectedValueOnce(new Error("synthetic uncertainty"));
  await expect(run({action:"apply",nonce:plan.nonce,digest:plan.digest,confirmation:plan.confirmation})).rejects.toThrow();
  for(const k of Object.keys(process.env).filter(k=>k.startsWith("NOKMEL_STAGING_MANAGER_OPERATOR_"))) vi.stubEnv(k,undefined);
  port.observe.mockClear();port.probe.mockClear();port.mutate.mockClear();
  expect(await run({action:"status"})).toMatchObject({status:"recorded",disabled:true,operatorDisarmed:true,hosted:"denied",
    provider:"not_contacted",last:{outcome:"claimed_outcome_unknown",operation:"cleanup"}});
  expect(port.closed).toHaveBeenCalledWith("storefront");expect(port.observe).not.toHaveBeenCalled();expect(port.probe).not.toHaveBeenCalled();expect(port.mutate).not.toHaveBeenCalled();
  await expect(run({})).rejects.toThrow();
});
test("health SHA disagreement stops writes; a bad post-write health readback does not report verified",async()=>{
  const {run,port}=fixture("cleanup"),plan=planned(await run({}));
  const apply:Partial<Input>={action:"apply",nonce:plan.nonce,digest:plan.digest,confirmation:plan.confirmation};
  port.health.mockRejectedValueOnce(new Error("bad health"));
  await expect(run(apply)).rejects.toThrow();expect(port.mutate).not.toHaveBeenCalled();
  port.health.mockResolvedValueOnce(undefined).mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("changed release"));
  await expect(run(apply)).rejects.toThrow();expect(port.mutate).toHaveBeenCalledTimes(1);
  expect(await run({action:"status"})).toMatchObject({last:{outcome:"claimed_outcome_unknown"}});
});

test("discovery bootstrap can restore an exact owned manager without dropping updates; expiry only disarms setup",async()=>{
  const {run,port,hooks}=fixture("register");
  vi.stubEnv("NOKMEL_STAGING_TELEGRAM_INGRESS_MODE","discovery");
  for(const k of ["NOKMEL_STAGING_MANAGED_STORE_ID","NOKMEL_STAGING_MANAGED_OWNER_ID",
    "NOKMEL_STAGING_MANAGED_OWNER_TELEGRAM_ID","NOKMEL_STAGING_MANAGED_BUYER_TELEGRAM_ID",
    "NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_APPROVED","NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_APPROVED_AT",
    "NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_EXPIRES_AT"]) vi.stubEnv(k,undefined);
  hooks.storefront=true;
  port.observe.mockRejectedValueOnce(new Error("foreign webhook"));
  await expect(run({})).rejects.toThrow();
  port.observe.mockImplementation(async p=>({owned:hooks[p],pending:3}));
  const plan=planned(await run({}));
  expect(plan).toMatchObject({pending:3,dropPendingUpdates:false});
  expect(port.mutate).not.toHaveBeenCalled();
  const result=await run({action:"apply",nonce:plan.nonce,digest:plan.digest,confirmation:plan.confirmation});
  expect(result).toMatchObject({status:"verified",webhook:"expected",pendingBefore:3,pendingAfter:3});
  expect(port.mutate).toHaveBeenCalledTimes(1);
  vi.stubEnv("NOKMEL_STAGING_MANAGER_OPERATOR_EXPIRES_AT",new Date(Date.now()-1000).toISOString());
  await expect(run({purpose:"merchant"})).rejects.toThrow();
  const {stagingManagedEnrollment}=await import("../../src/shared/staging-managed");
  expect(stagingManagedEnrollment()?.mode).toBe("discovery");
});
