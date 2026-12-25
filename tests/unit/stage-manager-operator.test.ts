import { afterEach,expect,test,vi } from "vitest";
import { activeOperatorForPage, managerStage, operatorWindow } from "../../src/modules/channels/stage-manager-policy";
import { parseManagerOperation } from "../../src/modules/channels/stage-manager-operator";
import { founderManagerApi } from "../../src/modules/channels/telegram-api";
import { assertStagingTelegramTransport } from "../../src/modules/channels/staging-telegram-transport";
import { setManagerWindow, testFounder } from "../fixtures/stage-manager-operator";
afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals();});
test.each([["RENDER_SERVICE_ID","other"],["APP_ORIGIN","https://other.example"],["NOKMEL_DEPLOYMENT_ENV","production"],
  ["NOKMEL_STAGING_MANAGER_OPERATOR_SHA","b".repeat(40)],["NOKMEL_STAGING_BROWSER_ACCESS","basic"],
  ["NOKMEL_STAGING_MANAGER_OPERATOR_EXPIRES_AT","2020-01-01T00:00:00.000Z"],
  ["NOKMEL_STAGING_MANAGER_OPERATOR_APPROVED_AT","2099-01-01T00:00:00.000Z"],["CI","true"],
  ["NOKMEL_STAGING_MANAGER_OPERATOR_OWNER_ID",""],["TELEGRAM_MANAGED_BOTS_ENABLED","true"],
  ["NOKMEL_STAGING_CONTROLLED_COD_PERMIT_ID","stray"],["NOKMEL_STAGING_TELEGRAM_INGRESS_MODE","direct-test"]])(
 "cleanup denies bad scope %s",(k,v)=>{setManagerWindow("cleanup");vi.stubEnv(k,v);expect(()=>operatorWindow()).toThrow();});
test("store, founder and action/extra data never select a foreign credential or URL",()=>{
  setManagerWindow("register");expect(activeOperatorForPage(managerStage.store,testFounder)).toBe("register");
  expect(activeOperatorForPage(managerStage.store,"other")).toBeNull();expect(activeOperatorForPage("other",testFounder)).toBeNull();
  const body={action:"plan",mode:"register",purpose:"storefront"};
  expect(parseManagerOperation(body).purpose).toBe("storefront");
  for(const raw of [{...body,token:"fake"},{...body,url:"https://foreign.example"},{...body,action:"setWebhook"},
    {...body,purpose:"child"},{...body,action:"apply"},{...body,mode:"remove"}])expect(()=>parseManagerOperation(raw)).toThrow();
});
test("cleanup physical boundary: only the fixed pair, read or no-drop delete, only while disabled",async()=>{
  setManagerWindow("cleanup"); const t=process.env.NOKMEL_STAGING_STOREFRONT_MANAGER_TOKEN!;
  const check=(token:string,m:string,payload:Record<string,unknown>)=>assertStagingTelegramTransport(token,m,payload,"operator-cleanup");
  await expect(check(t,"deleteWebhook",{drop_pending_updates:false})).resolves.toBeUndefined();
  await expect(assertStagingTelegramTransport(t,"deleteWebhook",{drop_pending_updates:false},"manager")).rejects.toThrow();
  await expect(assertStagingTelegramTransport(t,"getMe",{},"child")).rejects.toThrow();
  for(const [method,payload] of [["deleteWebhook",{drop_pending_updates:true}],["deleteWebhook",{drop_pending_updates:false,extra:1}],
    ["setWebhook",{url:managerStage.origin}],["sendMessage",{}],["getUpdates",{}]] as const)
    await expect(check(t,method,payload)).rejects.toThrow();
  await expect(check("123456:foreign","deleteWebhook",{drop_pending_updates:false})).rejects.toThrow();
  setManagerWindow("register");await expect(check(t,"deleteWebhook",{drop_pending_updates:false})).rejects.toThrow();
});
test("physical observations fail closed for foreign route/id/capability/pending and use no redirects",async()=>{
  setManagerWindow("cleanup");const base={id:9140192605,username:"Nokmelxyz_bot",can_manage_bots:true,is_bot:true};
  const api=founderManagerApi("storefront","cleanup");
  for(const [me,hook] of [[{...base,id:9114498103},{url:"",pending_update_count:0}],
    [{...base,can_manage_bots:false},{url:"",pending_update_count:0}],
    [base,{url:managerStage.origin+"/api/channels/managed/telegram/merchant/webhook",pending_update_count:0}],
    [base,{url:"https://external.example/secret",pending_update_count:0}],[base,{url:"",pending_update_count:-1}]]){
    const f=vi.fn(async(u:string,init:RequestInit)=>{expect(init.redirect).toBe("error");
      return Response.json({ok:true,result:u.endsWith("/getMe")?me:hook});});
    vi.stubGlobal("fetch",f); await expect(api.observe()).rejects.toThrow();
    expect(f.mock.calls.every(([url])=>url.endsWith("/getMe")||url.endsWith("/getWebhookInfo"))).toBe(true);
  }
  const f=vi.fn(async(u:string,init:RequestInit)=>{expect(u.endsWith("/deleteWebhook")).toBe(true);
    expect(init.redirect).toBe("error");expect(JSON.parse(String(init.body))).toEqual({drop_pending_updates:false});
    return Response.json({ok:true,result:true});});
  vi.stubGlobal("fetch",f);await api.mutate();expect(f).toHaveBeenCalledTimes(1);
});

test("cleanup of a child requires its own closed window and two pinned source times",()=>{
  setManagerWindow("cleanup");
  vi.stubEnv("NOKMEL_STAGING_MANAGER_OPERATOR_MODE","child-cleanup");
  expect(()=>operatorWindow()).toThrow();
  vi.stubEnv("NOKMEL_STAGING_MANAGER_OPERATOR_SOURCE_APPROVED_AT",new Date(performance.timeOrigin-7200000).toISOString());
  vi.stubEnv("NOKMEL_STAGING_MANAGER_OPERATOR_SOURCE_EXPIRES_AT",new Date(performance.timeOrigin-3600000).toISOString());
  expect(operatorWindow().mode).toBe("child-cleanup");
  vi.stubEnv("NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_APPROVED","false");expect(()=>operatorWindow()).toThrow();
});
test("HTTP cannot supply a child selector or a manager confirmation for a child operation",()=>{
  const b={action:"plan",purpose:"storefront",mode:"child-cleanup"};
  expect(parseManagerOperation(b).mode).toBe("child-cleanup");
  for(const extra of [{botId:"123456"},{url:managerStage.origin},{token:"injected"},{generation:2}])
    expect(()=>parseManagerOperation({...b,...extra})).toThrow();
  expect(()=>parseManagerOperation({...b,action:"apply",nonce:"47ad00a5-ae92-4e90-84e2-c355f593ed95",
    digest:"a".repeat(64),confirmation:"CLEANUP @Nokmelxyz_bot"})).toThrow();
});
test("a caller-constructed child target is not transport authority, regardless of the token", async()=>{
  setManagerWindow("cleanup");
  const forged=Object.freeze({purpose:"storefront",botId:"123456"}) as unknown as import("../../src/modules/channels/stage-child-cleanup").ChildTarget;
  for(const method of ["getMe","getWebhookInfo","deleteWebhook","setWebhook"])
    await expect(assertStagingTelegramTransport("123456:"+"X".repeat(35),method,{},forged)).rejects.toThrow();
});
