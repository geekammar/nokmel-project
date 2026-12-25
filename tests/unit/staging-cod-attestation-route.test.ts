import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { GET, POST } from "@/app/api/admin/stores/[storeId]/cod-operator-attestation/route";
import { AppError } from "@/modules/identity";
import { SESSION_COOKIE, CSRF_COOKIE } from "@/shared/cookies";

const stubs=vi.hoisted(()=>({
  auth:vi.fn(), lockFounder:vi.fn(),lockSession:vi.fn(),stage:vi.fn(),pub:vi.fn(),sign:vi.fn(),
  txn:vi.fn(async (f:(x:object)=>Promise<unknown>)=>await f({})),
}));
vi.mock("@/db/client",()=>({database:()=>({transaction:stubs.txn})}));
vi.mock("@/modules/staging-cod",()=>({currentCodStage:stubs.stage,publicCodKey:stubs.pub,signFounderCod:stubs.sign}));
vi.mock("@/modules/identity",async importOriginal=>({
  ...await importOriginal<typeof import("@/modules/identity")>(),
  authenticateSession:stubs.auth,lockFounder:stubs.lockFounder,lockAdminSession:stubs.lockSession,
}));

const store="58b86706-ffac-446d-9d2f-c79896bf08df",host="nokmel-rnd02c-staging.onrender.com",origin="https://"+host;
const path="/api/admin/stores/"+store+"/cod-operator-attestation";
const context={params:Promise.resolve({storeId:store})};
const challenge="a".repeat(64),csrf="c".repeat(64);
const sample={request:{v:1,mode:"plan-issue",challenge},confirmation:"typed"};
const cookie=SESSION_COOKIE+"=test; "+CSRF_COOKIE+"="+csrf;
const actor=()=>({userId:"synthetic-founder",isPlatformAdmin:true,mfaVerifiedAt:new Date(),csrfTokenHash:createHash("sha256").update(csrf).digest("hex")});
function request(method:"GET"|"POST",query="",extra:Record<string,string>={},body:unknown=sample) {
  return new NextRequest(origin+path+query,{
    method,headers:{host,"x-forwarded-proto":"https",origin,"sec-fetch-site":"same-origin","content-type":"application/json",
      cookie,"x-nokmel-csrf":csrf,...extra},...(method==="POST"?{body:JSON.stringify(body)}:{})
  });
}
beforeEach(()=>{
  vi.stubEnv("APP_ORIGIN",origin);vi.clearAllMocks(); stubs.stage.mockReturnValue(true);stubs.auth.mockResolvedValue(actor());
  stubs.lockSession.mockResolvedValue({now:new Date()});
  stubs.pub.mockReturnValue({v:1,key:"public-only",privateData:"never"});
  stubs.sign.mockReturnValue({v:1,issuedAt:1,expiresAt:2,signature:"synthetic",privateData:"never"});
});
afterEach(()=>vi.unstubAllEnvs());
describe("pinned Stage COD attestation route",()=>{
  it("publishes only challenge-bound verification material and does not sign or touch the DB",async()=>{
    const resp=await GET(request("GET",`?mode=plan-issue&challenge=${challenge}`),context);
    expect(resp.status).toBe(200);expect(await resp.json()).toEqual({v:1,key:"public-only",challenge});expect(resp.headers.get("cache-control")).toContain("no-store");
    expect(stubs.pub).toHaveBeenCalledWith("plan-issue",challenge);expect(stubs.auth).not.toHaveBeenCalled();expect(stubs.txn).not.toHaveBeenCalled();expect(stubs.sign).not.toHaveBeenCalled();
  });
  it.each(["?mode=issue&challenge=short","?mode=other&challenge="+challenge,"?mode=revoke&mode=issue&challenge="+challenge,
    "?mode=revoke&challenge="+challenge+"&actor=extra"])("rejects malformed/extra GET input",async q=>{
    expect((await GET(request("GET",q),context)).status).toBe(400);expect(stubs.pub).not.toHaveBeenCalled();
  });
  const alternateHeaders: Record<string,string>[] = [
    {host:"other.invalid"}, {"x-forwarded-host":"other.invalid"}, {"x-forwarded-proto":"http"},
  ];
  it.each(alternateHeaders)("rejects noncanonical transport",async hdr=>{
    expect((await POST(request("POST","",hdr),context)).status).toBe(404);expect(stubs.auth).not.toHaveBeenCalled();
  });
  it("rejects wrong store and non-Stage before looking up a session or key",async()=>{
    expect((await POST(request("POST"),{params:Promise.resolve({storeId:"different"})})).status).toBe(404);
    stubs.stage.mockReturnValue(false);
    expect((await GET(request("GET",`?mode=revoke&challenge=${challenge}`),context)).status).toBe(404);
    expect(stubs.auth).not.toHaveBeenCalled();expect(stubs.pub).not.toHaveBeenCalled();
  });
  it("requires authenticated Founder, fresh MFA, same origin and session-bound CSRF",async()=>{
    expect((await POST(request("POST","",{origin:"https://other.invalid"}),context)).status).toBe(403);
    expect((await POST(request("POST","",{"x-nokmel-csrf":"missing"}),context)).status).toBe(403);
    stubs.auth.mockResolvedValueOnce(null).mockResolvedValueOnce({...actor(),isPlatformAdmin:false})
      .mockResolvedValueOnce({...actor(),mfaVerifiedAt:new Date(0)});
    for(const code of ["forbidden","forbidden","mfa_step_up_required"]){
      const r=await POST(request("POST"),context);expect(r.status).toBe(403);expect((await r.json()).error.code).toBe(code);
    }
    expect(stubs.sign).not.toHaveBeenCalled();expect(stubs.txn).not.toHaveBeenCalled();
  });
  it("refuses extra body/query fields, missing confirmation or oversize input",async()=>{
    for(const body of [{...sample,actor:"claimed"}, {request:sample.request}, {...sample,confirmation:"x".repeat(6200)}])
      expect((await POST(request("POST","",{},body),context)).status).toBe(400);
    expect((await POST(request("POST","?challenge="+challenge),context)).status).toBe(400);expect(stubs.sign).not.toHaveBeenCalled();
  });
  it("rechecks locked current user/session/factor and never signs after revocation",async()=>{
    stubs.lockSession.mockRejectedValueOnce(new AppError("forbidden",403,{details:{sensitive:"never"}}));
    const r=await POST(request("POST"),context);expect(r.status).toBe(403);expect(await r.json()).toEqual({error:{code:"forbidden"}});
    expect(stubs.lockFounder).toHaveBeenCalledWith({},"synthetic-founder");expect(stubs.lockSession).toHaveBeenCalledWith({},expect.objectContaining({userId:"synthetic-founder"}),true);
    expect(stubs.sign).not.toHaveBeenCalled();
  });
  it("returns only the bounded receipt after commit; signer failures do not reflect raw data",async()=>{
    const r=await POST(request("POST"),context);expect(r.status).toBe(200);
    expect(await r.json()).toEqual({v:1,issuedAt:1,expiresAt:2,signature:"synthetic"});expect(r.headers.get("set-cookie")).toBeNull();
    expect(stubs.sign).toHaveBeenCalledWith(sample.request,"synthetic-founder",sample.confirmation);
    stubs.sign.mockImplementationOnce(()=>{throw new Error("never expose input");});
    const bad=await POST(request("POST"),context);expect(bad.status).toBe(400);expect(await bad.json()).toEqual({error:{code:"invalid_input"}});
  });
});
