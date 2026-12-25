import { expect, it } from "vitest";
import { readFileSync } from "node:fs";
import postgres from "postgres";
import { retryReadOnly0042 } from "../../scripts/ops/staging-0042/run.mjs";
import { checkpoint, FailureTrail, safeFailure, withVerifiedTransaction } from "../../scripts/ops/shared/verified-postgres.mjs";

const url="postgresql://fixture:disposable@localhost:64321/postgres?sslmode=verify-full&channel_binding=require";
const mode="isolation level serializable read only";
const secret="do-not-log-diagnostic-test-value";
const error=(code:string)=>Object.assign(new Error(secret),{code,detail:secret,cause:Error(secret)});
type Edge="normal"|"rollback"|"race"|"commit"|"cleanup"|"unauthenticated";
function defer(){let resolve!:()=>void;const promise=new Promise<void>(r=>{resolve=r;});return {promise,resolve};}

// Model only the ordering of a driver/lease race; this is not TLS or live PG evidence.
// Use the locked driver's real option parser, no socket or server. The independent
// real-PG fixture covers TLS/authentication. This test specifically exercises the
// catch/finally boundary of the same helper actually used by the protected workflow.
function fixture(edge:Edge,d:FailureTrail,worker:()=>Promise<unknown>,ready=defer()) {
  let pending:Promise<unknown>|undefined;
  const driver=new Proxy(postgres,{apply(target,receiver,args){
    const parsed=Reflect.apply(target,receiver,args) as ReturnType<typeof postgres>;
    return {options:parsed.options,
      begin:async(_mode:unknown,fn:(tx:()=>Promise<unknown>)=>Promise<unknown>)=>{
        if(edge!=="unauthenticated") {
          const ssl=parsed.options.ssl as {checkServerIdentity:(h:string,c:unknown)=>unknown};
          expect(ssl.checkServerIdentity("localhost",{subjectaltname:"DNS:localhost",raw:Buffer.from([1])})).toBeUndefined();
        }
        pending=fn(async()=>[{ok:1}]);
        if(edge==="race"){void pending.catch(()=>{}); await ready.promise; throw error("CONNECTION_CLOSED");}
        try {const result=await pending;if(edge==="commit")throw error("08006");return result;}
        catch(e){if(edge==="rollback")throw error("ECONNRESET");throw e;}
      },
      end:async()=>{await parsed.end({timeout:1});if(edge==="cleanup")throw error("EPIPE");},
    };
  }});
  return {pending:()=>pending,run:()=>withVerifiedTransaction(driver,url,"localhost",mode,async()=>{
    d.mark("PRIOR_ACL");
    return checkpoint("PRIOR_ACL",()=>d.work(worker));
  },d)};
}

it("preserves a failing SQL query even if the rollback masks it",async()=>{
  const trail=new FailureTrail(), entry=fixture("rollback",trail,async()=>{
    await trail.query(async()=>42);trail.mark("LEDGER");
    await trail.query(async()=>{throw error("42501");});
  });
  const failure=await entry.run().catch(e=>e);
  expect(safeFailure(failure,"DATABASE")).toBe("DATABASE"); // old public stage is unchanged
  expect(trail.report()).toEqual({stage:"LEDGER",query:1,lastDoneStage:"PRIOR_ACL",lastDoneQuery:1,
    worker:"DENIED",driver:"CONNECTION_LOST",exit:"WORKER_REJECTED"});
  expect(JSON.stringify(trail.report())+String(failure)).not.toContain(secret);
});
it("an earlier lease loss freezes the outstanding query; a later rejection cannot rewrite attribution",async()=>{
  const trail=new FailureTrail(), started=defer(), release=defer();
  const entry=fixture("race",trail,()=>trail.query(async()=>{started.resolve();await release.promise;throw error("57014");}),started);
  await expect(entry.run()).rejects.toThrow("Protected operator refused");
  const observed=trail.report();
  expect(observed).toEqual({stage:"PRIOR_ACL",query:1,lastDoneStage:"NONE",lastDoneQuery:0,
    worker:"NONE",driver:"CONNECTION_LOST",exit:"DRIVER_FIRST"});
  release.resolve();await entry.pending()?.catch(()=>{});
  expect(trail.report()).toBe(observed);
});
it.each(["commit","cleanup"] as const)("reports %s uncertainty after worker return, never a durable success",async(edge)=>{
  const trail=new FailureTrail();
  const failure=await fixture(edge,trail,()=>trail.query(async()=>1)).run().catch(e=>e);
  expect(safeFailure(failure,"DATABASE")).toBe("TRANSACTION_END");
  expect(trail.report()).toEqual({stage:"PRIOR_ACL",query:0,lastDoneStage:"PRIOR_ACL",lastDoneQuery:1,
    worker:"NONE",driver:"CONNECTION_LOST",exit:"AFTER_RETURN"});
});
it("a pre-entry failure must not emit a DB trace",async()=>{
  const trail=new FailureTrail();
  const failure=await fixture("unauthenticated",trail,async()=>{throw error("42501");}).run().catch(e=>e);
  expect(safeFailure(failure,"DATABASE")).toBe("TLS_PEER"); expect(trail.report()).toBeNull();
});

it("the protected 0042 path applies the source-only breadcrumbs inside the original checkpoint",()=>{
  const s=readFileSync(new URL("../../scripts/ops/staging-0042/run.mts",import.meta.url),"utf8");
  expect(s).toContain("checkpoint(()=>stage,()=>current.work(");
  expect(s).toContain("return trail?trail.query(run):run()");
  expect(s).toContain('console.error("NOKMEL_0042_FAILURE "+JSON.stringify(diagnostic))');
});

const codes=Object.freeze([
  ["42501","DENIED"],["57014","CANCELLED"],["55P03","LOCK_BUSY"],["25P02","ABORTED"],
  ["57P01","ADMIN_TERMINATED"],["25P03","IDLE_TRANSACTION_TIMEOUT"],
  ["ECONNRESET","CONNECTION_LOST"],["ZZ999","OTHER"],["42501 "+secret,"OTHER"],
] as const);
it.each(codes)("exposes only an exact allowlisted database class for %s",async(code,label)=>{
  const d=new FailureTrail();d.mark("PRIOR_ACL");const cause=error(code);
  await d.query(async()=>1);
  await expect(d.work(()=>d.query(async()=>{throw cause;}))).rejects.toBe(cause);
  expect(d.report()).toBeNull();d.exit(cause,false);
  const result=d.report();
  expect(result).toEqual({stage:"PRIOR_ACL",query:2,lastDoneStage:"PRIOR_ACL",lastDoneQuery:1,
    worker:label,driver:label,exit:"WORKER_REJECTED"});
  expect(Object.isFrozen(result)).toBe(true);
  expect(JSON.stringify(result)).not.toContain(secret);
});
it("never evaluates untrusted getters or nested error causes",async()=>{
  let invoked=false;
  const e=Object.defineProperty({message:secret,cause:{code:"42501"}},"code",{get(){invoked=true;throw Error(secret);}});
  const d=new FailureTrail();d.mark(secret as never);
  await expect(d.work(async()=>{throw e;})).rejects.toBe(e);d.exit(e,false);
  expect(d.report()).toEqual({stage:"DATABASE",query:0,lastDoneStage:"NONE",lastDoneQuery:0,
    worker:"OTHER",driver:"OTHER",exit:"WORKER_REJECTED"});
  expect(invoked).toBe(false);
});
it("preserves normal guarded rejection without replacing it with a transport class",async()=>{
  const d=new FailureTrail();const out=await fixture("normal",d,()=>d.query(async()=>{throw error("57014");})).run().catch(e=>e);
  expect(safeFailure(out,"DATABASE")).toBe("PRIOR_ACL");
  expect(d.report()?.worker).toBe("CANCELLED");expect(d.report()?.driver).toBe("OPERATOR");
});
it("successful output has no error witness and a subsequent transaction has its own bounded counter",async()=>{
  const a=new FailureTrail(),b=new FailureTrail();await fixture("normal",a,()=>a.query(async()=>true)).run();
  expect(a.report()).toBeNull();b.mark("CATALOG");
  for(let i=0;i<16;i++)await b.query(async()=>1);
  const e=error("08006");await expect(b.work(()=>b.query(async()=>{throw e;}))).rejects.toBe(e);b.exit(e,false);
  expect(b.report()?.query).toBe("OTHER");expect(b.report()?.lastDoneQuery).toBe(16);expect(a.report()).toBeNull();
});


const lostTenant=Object.freeze({
  stage:"TENANT",query:1,lastDoneStage:"CATALOG",lastDoneQuery:5,
  worker:"CONNECTION_LOST",driver:"CONNECTION_LOST",exit:"WORKER_REJECTED",
} as const);
type RetryReport=NonNullable<ReturnType<FailureTrail["report"]>>;

it.each(["inspect","plan"] as const)("restarts the entire %s only once after the observed read-only loss",async mode=>{
  const first=error("CONNECTION_CLOSED"), events:string[]=[];
  let attempt=0;
  const result=await retryReadOnly0042(mode,async()=>{
    events.push("attempt:"+ ++attempt);
    if(attempt===1) throw first;
    return "new complete witness";
  },()=>lostTenant,d=>{expect(d).toBe(lostTenant);events.push("reported");});
  expect(result).toBe("new complete witness");
  expect(events).toEqual(["attempt:1","reported","attempt:2"]);
});

it("never retries Apply including a read-only-looking denial",async()=>{
  const first=error("CONNECTION_CLOSED");let attempts=0;
  await expect(retryReadOnly0042("apply",async()=>{attempts++;throw first;},()=>lostTenant,
    ()=>{throw Error("unexpected retry");})).rejects.toBe(first);
  expect(attempts).toBe(1);
});

it.each([
  null,
  {...lostTenant,stage:"DB_IDENTITY"},
  {...lostTenant,query:2},
  {...lostTenant,driver:"OPERATOR",worker:"DENIED"},
  {...lostTenant,driver:"CANCELLED",worker:"CANCELLED"},
  {...lostTenant,driver:"ADMIN_TERMINATED",worker:"ADMIN_TERMINATED"},
  {...lostTenant,driver:"IDLE_TRANSACTION_TIMEOUT",worker:"IDLE_TRANSACTION_TIMEOUT"},
  {...lostTenant,exit:"AFTER_RETURN",worker:"NONE"},
  {...lostTenant,worker:"DENIED"},
] satisfies (RetryReport|null)[])("does not retry any unrelated or uncertain failure %#",async report=>{
  const first=error("CONNECTION_CLOSED");let attempts=0;
  await expect(retryReadOnly0042("inspect",async()=>{attempts++;throw first;},()=>report,
    ()=>{throw Error("unexpected retry");})).rejects.toBe(first);
  expect(attempts).toBe(1);
});

it("retries a driver-first TENANT connection loss, then stops on any second failure",async()=>{
  const first=error("CONNECTION_CLOSED"),second=error("42501");
  let attempts=0,reports=0;
  await expect(retryReadOnly0042("inspect",async()=>{if(++attempts===1)throw first;throw second;},
    ()=>({...lostTenant,worker:"NONE",exit:"DRIVER_FIRST"}),()=>{reports++;})).rejects.toBe(second);
  expect(attempts).toBe(2);expect(reports).toBe(1);
});

it("does not retry successful runs or publish an intermediate result",async()=>{
  let attempts=0;
  expect(await retryReadOnly0042("inspect",async()=>{attempts++;return "verified";},
    ()=>{throw Error("unexpected report");},()=>{throw Error("unexpected retry");})).toBe("verified");
  expect(attempts).toBe(1);
});
