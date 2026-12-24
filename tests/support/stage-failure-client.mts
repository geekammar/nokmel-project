// Test-only child of Foundation's local Docker PG18 fixture. Never accepts a remote URL,
// database, credentials, PID, timeouts or SQL. No driver message/SQL/host/certificate is printed.
import { tracingChannel } from "node:diagnostics_channel";
import postgres from "postgres";
import { checkpoint, FailureTrail, withVerifiedTransaction } from "../../scripts/ops/shared/verified-postgres.mts";

const [kind,rawPort]=process.argv.slice(2), port=Number(rawPort);
const known=["57P01","25P03","57014"] as const;
if (!known.some(x=>x===kind)||!Number.isInteger(port)||port<1024||port>65535||
    process.env.NODE_ENV!=="test"||!process.env.NODE_EXTRA_CA_CERTS) throw Error("invalid private PG fixture");
const host="localhost", url="postgresql://ci_transport:disposable-transport-fixture@localhost:"+port+
  "/postgres?sslmode=verify-full&channel_binding=require";
const ro="isolation level serializable read only" as const, t=new FailureTrail();
const observed=new Set<string>();
function observe(e:unknown) {
  const code=e && typeof e==="object" ? Object.getOwnPropertyDescriptor(e,"code")?.value : null;
  if (known.some(x=>x===code)) observed.add(code);
}
// Independent witness of the real driver's public rejected transaction. The checkpoint
// deliberately redacts statement errors, so observe the actual statement rejection below, too.
const ch=tracingChannel("postgres:transaction").error;
const onError=(ctx:unknown)=>{if(ctx && typeof ctx==="object") observe(Object.getOwnPropertyDescriptor(ctx,"error")?.value);};
ch.subscribe(onError);
let entered=false;
const ready=Promise.withResolvers<{pid:number;started:string}>();
const hold=Promise.withResolvers<void>();
const watchdog=setTimeout(()=>hold.resolve(),6500);
try {
  const completed=withVerifiedTransaction(postgres,url,host,ro,async tx=>{
    entered=true;
    return checkpoint("PRIOR_ACL",()=>t.work(async()=>{
      t.mark("PRIOR_ACL");
      const [r]=await t.query(async()=>tx`select pid, backend_start::text as started,
        current_database() as db, session_user as actor, current_setting('server_version_num')::int as v
        from pg_catalog.pg_stat_activity where pid=pg_backend_pid()`);
      if(!r || r.db!=="postgres" || r.actor!=="ci_transport" || r.v<180000 || r.v>=190000 ||
          !Number.isSafeInteger(r.pid) || r.pid<=0 || typeof r.started!=="string") throw Error("wrong local fixture");
      if(kind==="57P01") {
        // Wait between completed queries. Controller receives only this authenticated
        // victim session's PID + generation. No externally supplied target is accepted.
        ready.resolve({pid:r.pid,started:r.started});
        await hold.promise;
      } else if(kind==="25P03") {
        await t.query(async()=>tx`set local idle_in_transaction_session_timeout = '300ms'`);
        // JS wait rather than pg_sleep: the backend must genuinely be idle in transaction.
        await hold.promise;
      } else {
        await t.query(async()=>tx`set local statement_timeout = '250ms'`);
        await t.query(async()=>{
          try { await tx`select pg_sleep(3)`; }
          catch(e){observe(e);throw e;}
        });
      }
    }));
  },t).then(()=>"RESOLVED" as const,()=>"REJECTED" as const);
  if (kind==="57P01") {
    const victim=await Promise.race([ready.promise,completed.then(()=>null)]);
    if(!victim) throw Error("victim did not enter");
    // Same low-privilege disposable user, NOT ci_admin. Require the same role, DB,
    // start generation, idle-in-transaction client and distinct backend, all at once.
    await withVerifiedTransaction(postgres,url,host,ro,async tx=>{
      const rows=await tx`select pg_terminate_backend(pid,3000) as stopped from pg_catalog.pg_stat_activity
        where pid=${victim.pid} and backend_start=${victim.started}::timestamptz
        and pid<>pg_backend_pid() and datname=current_database() and usename=session_user
        and backend_type='client backend' and state='idle in transaction'`;
      if(rows.length!==1||rows[0].stopped!==true) throw Error("owned victim not stopped");
    });
  }
  const outcome=await completed;
  // Do not blindly stringify the diagnostic (or any driver context): if an implementation
  // regression supplies unexpected fields/values, publish only a fixed failure label.
  const r=t.report();
  const stages=["PRIOR_ACL"], reasons=["NONE","OPERATOR","OTHER","CONNECTION_LOST","CANCELLED","ABORTED",
    "ADMIN_TERMINATED","IDLE_TRANSACTION_TIMEOUT","LOCK_BUSY","DENIED"], exits=["DRIVER_FIRST","WORKER_REJECTED","AFTER_RETURN"];
  const ordinal=(n:unknown)=>Number.isInteger(n) && Number(n)>=0 && Number(n)<=16;
  const valid=r && Object.keys(r).sort().join(",")==="driver,exit,lastDoneQuery,lastDoneStage,query,stage,worker" &&
    stages.includes(r.stage)&&stages.includes(r.lastDoneStage)&&ordinal(r.query)&&ordinal(r.lastDoneQuery)&&
    reasons.includes(r.worker)&&reasons.includes(r.driver)&&exits.includes(r.exit);
  console.log(JSON.stringify({entered,outcome,observed:[...observed],report:valid?r:null}));
} catch {
  console.log("PRIVATE_FIXTURE_FAILED");
  process.exitCode=1;
} finally {
  clearTimeout(watchdog);hold.resolve();ch.unsubscribe(onError);
}
