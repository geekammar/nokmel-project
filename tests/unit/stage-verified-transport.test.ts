import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import postgres from "postgres";
import { safeFailure, withVerifiedTransaction } from "../../scripts/ops/shared/verified-postgres.mjs";

// Architecture supplement, not a substitute for the real PG18 handshake fixture.
// Both protected entry points must actually delegate work to the tested transport;
// a bare client or a second server-side TLS gate would reintroduce the old bug.
for (const entry of ["staging-0042/run.mts","staging-cod/permit.mts"]) {
  it(entry+" uses the shared client-hop boundary and never the proxy's backend TLS field",()=>{
    const code=readFileSync(new URL("../../scripts/ops/"+entry,import.meta.url),"utf8")
      .replace(/\/\*[\s\S]*?\*\//g,"").split("\n").filter(line=>!line.trimStart().startsWith("//")).join("\n");
    expect(code).toContain("../shared/verified-postgres.mts");
    expect(code).toMatch(/\bwithVerifiedTransaction(?:<[^;()]*?>)?\s*\(/);
    expect(code).not.toMatch(/\bpostgres\s*\(/);
    expect(code).not.toMatch(/\bpg_stat_ssl\b/i);
  });
}


it("a parsed strict config and a begin callback are not an observed TLS handshake",async()=>{
  let probed=false, entered=false, closed=false;
  // Use the locked driver's actual option parser but never open a socket: the
  // synthetic lease does not call the peer verifier. It must not reach even SELECT 1.
  const driver=new Proxy(postgres,{apply(target,receiver,args){
    const parsed=Reflect.apply(target,receiver,args) as ReturnType<typeof postgres>;
    return {
      options:parsed.options,
      begin:async (_mode:unknown,fn:(tx:()=>never)=>Promise<unknown>)=>fn(()=>{
        probed=true; throw Error("unauthenticated fixture must not execute SQL");
      }),
      end:async()=>{closed=true; await parsed.end({timeout:1});},
    };
  }});
  let reason:unknown;
  try {
    await withVerifiedTransaction(driver,
      "postgresql://fixture:disposable@localhost:64321/postgres?sslmode=require&channel_binding=require",
      "localhost","isolation level serializable read only", async ()=>{entered=true;});
  } catch(e){reason=e;}
  expect(safeFailure(reason,"DATABASE")).toBe("TLS_PEER");
  expect([probed,entered,closed]).toEqual([false,false,true]);
});

it("a driver failure never exposes its text, raw code, cause or connection URI",async()=>{
  const probe="fictional-private-transport-error";
  const driver=new Proxy(postgres,{apply(){
    throw Object.assign(new Error(probe),{code:probe,cause:Error(probe)});
  }});
  let reason:unknown;
  try {
    await withVerifiedTransaction(driver,
      "postgresql://fixture:"+probe+"@localhost/postgres?sslmode=verify-full&channel_binding=require",
      "localhost","isolation level serializable read only", async ()=>{throw Error("unexpected work");});
  }catch(e){reason=e;}
  expect(safeFailure(reason,"DATABASE")).toBe("TRANSPORT");
  expect(String(reason)+JSON.stringify(reason)).not.toContain(probe);
  expect(reason).not.toHaveProperty("cause");
});
