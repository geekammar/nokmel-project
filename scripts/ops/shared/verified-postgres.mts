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
  work:(tx:postgres.TransactionSql, codecs:Codecs)=>Promise<T>,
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
    throw entered ? failure(safeFailure(e,returned?"TRANSACTION_END":"DATABASE")) : transportFailure(e);
  } finally {
    if(db) try { await db.end({timeout:5}); } catch {
      if(!failed) throw failure("TRANSACTION_END");
    }
  }
}
