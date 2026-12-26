import { describe, expect, it } from "vitest";
import { setupDiscoveryManagers, type ManagerPurpose } from "../../src/ui/discovery-manager-setup";

function fixture(options: { verifiedStorefront?: boolean; unknown?: boolean; failApply?: boolean; wrongRelease?: boolean; foreign?: boolean } = {}) {
  const calls: string[] = [], verified: ManagerPurpose[] = [];
  const run = setupDiscoveryManagers(async ({action,purpose,nonce,digest,confirmation}) => {
    calls.push(action+":"+purpose);
    const sha="release";
    if(action==="status") return {status:"recorded",sha,last:options.unknown&&purpose==="merchant"?
      {operation:"register",outcome:"claimed_outcome_unknown",release:sha}:
      options.verifiedStorefront&&purpose==="storefront"?{operation:"register",outcome:"verified",release:sha}:null};
    if(action==="preflight") return {status:"observed",sha:options.wrongRelease&&purpose==="merchant"?"different":sha,
      purpose,mode:"register",webhook:options.foreign&&purpose==="merchant"?"foreign":options.verifiedStorefront&&purpose==="storefront"?"expected":"unset"};
    if(action==="plan") return {status:"planned",sha,purpose,mode:"register",nonce:"nonce-"+purpose,digest:"digest-"+purpose,confirmation:"confirm-"+purpose};
    expect([nonce,digest,confirmation]).toEqual(["nonce-"+purpose,"digest-"+purpose,"confirm-"+purpose]);
    if(options.failApply) throw new Error("uncertain");
    return {status:"verified",sha,purpose,mode:"register",webhook:"expected"};
  }, purpose=>verified.push(purpose));
  return {run,calls,verified};
}
describe("Discovery manager setup",()=>{
  it("checks both then plans and applies sequentially with server-returned approval",async()=>{
    const f=fixture();await f.run;
    expect(f.calls).toEqual(["status:storefront","preflight:storefront","status:merchant","preflight:merchant","plan:storefront","apply:storefront","plan:merchant","apply:merchant"]);
    expect(f.verified).toEqual(["storefront","merchant"]);
  });
  it("skips a verified manager only after provider readback",async()=>{
    const f=fixture({verifiedStorefront:true});await f.run;
    expect(f.calls).not.toContain("apply:storefront");expect(f.calls).toContain("apply:merchant");
    expect(f.verified).toEqual(["storefront","merchant"]);
  });
  it.each([{unknown:true},{wrongRelease:true},{foreign:true}])("stops before mutations on unsafe preflight %j",async options=>{
    const f=fixture(options);await expect(f.run).rejects.toThrow();
    expect(f.calls.some(c=>c.startsWith("apply:")||c.startsWith("plan:"))).toBe(false);
  });
  it("never replays a failed apply or continues to the sibling",async()=>{
    const f=fixture({failApply:true});await expect(f.run).rejects.toThrow("uncertain");
    expect(f.calls.filter(c=>c.startsWith("apply:"))).toEqual(["apply:storefront"]);
    expect(f.verified).toEqual([]);
  });
});
