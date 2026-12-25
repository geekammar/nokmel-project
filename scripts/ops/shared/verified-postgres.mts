import { isIP } from "node:net";
import { checkServerIdentity, type PeerCertificate } from "node:tls";
import type postgres from "postgres";

// Types only: the protected workflow installs its pinned postgres@4.1.1 in the
// isolated 0042 prefix, not at repository root. Each caller supplies THAT driver.
export type Codecs = Pick<postgres.ParsedOptions, "parsers" | "serializers">;
export type TxMode = "isolation level repeatable read read only" | "isolation level read committed read write" |
  "isolation level serializable read only" | "isolation level serializable read write";
export type FailureStage = "RUNNER_SOURCE" | "TARGET" | "TRANSPORT_POLICY" | "TLS_PEER" |
  "CHANNEL_BINDING" | "AUTHENTICATION" | "CONNECTIVITY" | "TRANSPORT" | "TX_SETUP" |
  "DB_IDENTITY" | "PRIOR_ACL" | "LEDGER" | "CATALOG" | "TENANT" | "MIGRATION" |
  "GRANTS" | "PLAN_DIGEST" | "TRANSACTION_END" | "DATABASE" | "REQUEST" | "HEALTH" | "PERMIT" | "READBACK";
const stages = new Set<FailureStage>(["RUNNER_SOURCE","TARGET","TRANSPORT_POLICY","TLS_PEER",
  "CHANNEL_BINDING","AUTHENTICATION","CONNECTIVITY","TRANSPORT","TX_SETUP","DB_IDENTITY",
  "PRIOR_ACL","LEDGER","CATALOG","TENANT","MIGRATION","GRANTS","TRANSACTION_END",
  "DATABASE","REQUEST","HEALTH","PERMIT","PLAN_DIGEST","READBACK"]);
class OperatorFailure extends Error {
  readonly stage:FailureStage;
  constructor(stage:FailureStage) { super("Protected operator refused"); this.stage=stage; }
}
const failure=(stage:FailureStage)=>new OperatorFailure(stage);
export function safeFailure(error:unknown, fallback:FailureStage):FailureStage {
  return error instanceof OperatorFailure && stages.has(error.stage) ? error.stage :
    stages.has(fallback) ? fallback : "DATABASE";
}
export async function checkpoint<T>(stage:FailureStage|(()=>FailureStage), f:()=>Promise<T>):Promise<T> {
  try { return await f(); } catch (error) { throw failure(safeFailure(error,typeof stage==='function'?stage():stage)); }
}
type Cause = "NONE" | "OPERATOR" | "DENIED" | "CANCELLED" | "LOCK_BUSY" | "ABORTED" | "ADMIN_TERMINATED" | "IDLE_TRANSACTION_TIMEOUT" | "CONNECTION_LOST" | "OTHER";
function causeClass(error:unknown):Cause {
  // Only compare explicitly allowlisted own data values. Never read message,
  // nested cause, SQL, target, backend fields or properties implemented as getters.
  try {
    if(error instanceof OperatorFailure) return "OPERATOR";
    if(!error || typeof error!=="object") return "OTHER";
    switch(Object.getOwnPropertyDescriptor(error,"code")?.value) {
      case "42501": return "DENIED";
      case "57014": return "CANCELLED";
      case "55P03": return "LOCK_BUSY";
      case "25P02": return "ABORTED";
      case "57P01": return "ADMIN_TERMINATED";
      case "25P03": return "IDLE_TRANSACTION_TIMEOUT";
      case "08003": case "08006": case "57P02": case "57P03":
      case "ECONNRESET": case "EPIPE": case "CONNECTION_CLOSED": case "CONNECTION_DESTROYED":
        return "CONNECTION_LOST";
      default: return "OTHER";
    }
  } catch { return "OTHER"; }
}
type TrailReport=Readonly<{stage:FailureStage;query:number|"OTHER";lastDoneStage:FailureStage|"NONE";
  lastDoneQuery:number|"OTHER";worker:Cause;driver:Cause;exit:"AFTER_RETURN"|"WORKER_REJECTED"|"DRIVER_FIRST"}>;

// Optional observation only. Create one per physical transaction, never reuse
// across retries/readbacks. The 0 marker denotes JS between queries; 1..16 are
// fixed query positions in the marked source stage, never row counts or DB data.
export class FailureTrail {
  #stage:FailureStage="TX_SETUP";
  #seq=0;
  #query:number|"OTHER"=0;
  #done:FailureStage|"NONE"="NONE";
  #doneQuery:number|"OTHER"=0;
  #worker:Cause="NONE";
  #report:TrailReport|null=null;
  mark(stage:FailureStage):void {
    if(this.#report || this.#worker!=="NONE") return;
    this.#stage=stages.has(stage)?stage:"DATABASE";
    this.#seq=0; this.#query=0;
  }
  async query<T>(f:()=>Promise<T>):Promise<T> {
    if(this.#report || this.#worker!=="NONE") return f();
    this.#seq=Math.min(this.#seq+1,17);
    const n=this.#seq>16?"OTHER":this.#seq, stage=this.#stage;
    this.#query=n;
    try {
      const value=await f();
      if(!this.#report && this.#worker==="NONE") {
        this.#done=stage; this.#doneQuery=n; this.#query=0;
      }
      return value;
    } catch(e) {
      if(!this.#report && this.#worker==="NONE") this.#worker=causeClass(e);
      throw e;
    }
  }
  async work<T>(f:()=>Promise<T>):Promise<T> {
    try { return await f(); }
    catch(e) { if(!this.#report && this.#worker==="NONE") this.#worker=causeClass(e); throw e; }
  }
  exit(error:unknown,returned:boolean):void {
    if(!this.#report) this.#report=Object.freeze({stage:this.#stage,query:this.#query,
      lastDoneStage:this.#done,lastDoneQuery:this.#doneQuery,worker:this.#worker,driver:causeClass(error),
      exit:returned?"AFTER_RETURN":this.#worker!=="NONE"?"WORKER_REJECTED":"DRIVER_FIRST"});
  }
  report():TrailReport|null { return this.#report; }
}

function transportFailure(e:unknown):OperatorFailure {
  const code=e && typeof e==="object" && "code" in e ? e.code : null;
  if (typeof code!=="string") return failure(safeFailure(e,"TRANSPORT"));
  if(code==="CHANNEL_BINDING_REQUIRED") return failure("CHANNEL_BINDING");
  if(code==="28P01"||code==="28000") return failure("AUTHENTICATION");
  if(["SELF_SIGNED_CERT_IN_CHAIN","DEPTH_ZERO_SELF_SIGNED_CERT","UNABLE_TO_GET_ISSUER_CERT_LOCALLY",
      "UNABLE_TO_VERIFY_LEAF_SIGNATURE","ERR_TLS_CERT_ALTNAME_INVALID","CERT_HAS_EXPIRED",
      "SSL_NOT_SUPPORTED","CERT_NOT_YET_VALID"].includes(code)) return failure("TLS_PEER");
  if(["ECONNREFUSED","ENOTFOUND","ETIMEDOUT","CONNECT_TIMEOUT","CONNECTION_CLOSED","CONNECTION_DESTROYED"]
    .includes(code)) return failure("CONNECTIVITY");
  return failure(safeFailure(e,"TRANSPORT"));
}

// One brand-new, private, one-connection pool per transaction, discarded even on
// failure. No session-resumption material, alternate transport or fallback mode.
// Authentication and BEGIN lease the connection; the witness and SQL callback
// below are checked on THAT lease, never a second probe/client or a global flag.
export async function withVerifiedTransaction<T>(
  driver:typeof postgres, url:string, pinnedHost:string, mode:TxMode,
  work:(tx:postgres.TransactionSql, codecs:Codecs)=>Promise<T>, trail?:FailureTrail,
):Promise<T> {
  let db:ReturnType<typeof postgres>|undefined;
  let verified=0, closed=false, entered=false, returned=false, failed=false;
  try {
    let u:URL;
    try { u=new URL(url); } catch { throw failure("TRANSPORT_POLICY"); }
    const keys=[...u.searchParams.keys()];
    if(!["postgres:","postgresql:"].includes(u.protocol)||u.hostname!==pinnedHost||
       !/^[a-z0-9.-]+$/.test(pinnedHost)||isIP(pinnedHost)||!u.password||!u.username||u.hash||
       !u.pathname.startsWith("/")||u.pathname.length<2||keys.length!==2||new Set(keys).size!==2||
       !["require","verify-full"].includes(u.searchParams.get("sslmode")??"")||
       u.searchParams.get("channel_binding")!=="require"||
       !["isolation level repeatable read read only","isolation level read committed read write",
         "isolation level serializable read only","isolation level serializable read write"].includes(mode))
      throw failure("TRANSPORT_POLICY");
    const verifyPeer=(actualHost:string,certificate:PeerCertificate):Error|undefined=>{
      // Node calls this after its CA/time checks. Compare against the pin, not
      // a server-supplied name, and never print a certificate or remote address.
      if(closed||verified!==0||actualHost!==pinnedHost||!certificate?.raw?.byteLength||
          checkServerIdentity(pinnedHost,certificate)) return failure("TLS_PEER");
      verified=1;
      return undefined;
    };
    const ssl=Object.freeze({servername:pinnedHost,minVersion:"TLSv1.2" as const,
      rejectUnauthorized:true, checkServerIdentity:verifyPeer});
    db=driver(url,{max:1,min:0,connect_timeout:8,prepare:false,debug:false,onnotice:()=>{},
      onclose:()=>{closed=true;},channel_binding:"require",ssl});
    const options=db.options;
    // In 4.1.1 explicit TLS options win over URL mode; the string 'require'
    // alone encrypts without checking certificates. Verify the parsed result.
    if(options.ssl!==ssl||options.channel_binding!=="require"||options.max!==1||
       options.host.length!==1||options.host[0]!==pinnedHost||options.port.length!==1||
       options.port[0]!==Number(u.port||5432)||options.path||options.sslnegotiation!==null||
       options.database!==decodeURIComponent(u.pathname.slice(1))||options.user!==decodeURIComponent(u.username))
      throw failure("TRANSPORT_POLICY");
    const result=await db.begin(mode,async tx=>{
      // postgres@4.1.1 can only complete authentication with channel_binding
      // required after SCRAM-PLUS binds to this TLS peer and verifies the server.
      if(verified!==1||closed) throw failure("TLS_PEER");
      const probe=await tx`select 1::int as ok`;
      if(probe.length!==1||probe[0].ok!==1||verified!==1||closed) throw failure("TRANSPORT");
      entered=true;
      const result=await work(tx,{parsers:{...options.parsers},serializers:{...options.serializers}});
      returned=true;
      return result;
    }) as T;
    return result;
  } catch(e) {
    failed=true;
    if(entered) trail?.exit(e,returned);
    throw entered ? failure(safeFailure(e,returned?"TRANSACTION_END":"DATABASE")) : transportFailure(e);
  } finally {
    if(db) try { await db.end({timeout:5}); } catch(e) {
      if(!failed) { if(entered) trail?.exit(e,returned); throw failure("TRANSACTION_END"); }
    }
  }
}
