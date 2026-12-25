// Test-only launcher in the existing Foundation PG18 container fixture. Fixed loopback
// DNS/role/db, synthetic password, reviewed role SQL and one fixed invalid manifest in a read-only transaction.
// No hosted URI/SQL/parameter/purpose is accepted from the caller; no role is issued here.
import postgres from "postgres";
import { withVerifiedTransaction } from "../../scripts/ops/shared/verified-postgres.mts";
import { operatorRoleCheckSQL,targetLOPostflightSQL } from "../../scripts/ops/staging-cod/role.mts";
const port=Number(process.argv[2]);
const ceiling=process.argv[3];
if(process.argv.length!==4 || !["revoke","issue","too-short","boundary","lo-post"].includes(ceiling) || !Number.isSafeInteger(port)||port<1024||port>65535||
    process.env.NODE_ENV!=="test"||!process.env.NODE_EXTRA_CA_CERTS)throw Error("invalid CI fixture");
const url="postgresql://nokmel_stage_cod_operator:disposable-role-fixture@localhost:"+port+
  "/nokmel_staging_clean?sslmode=verify-full&channel_binding=require";
try {
  const label=await withVerifiedTransaction(postgres,url,"localhost","isolation level serializable read only",async tx=>{
    if(ceiling==="lo-post") {const [row]=await tx.unsafe(targetLOPostflightSQL);return row.ok===true?"LO_ZERO":"LO_BLOCKED";}
    const end=ceiling==="revoke"?null:new Date(Date.now()+(ceiling==="too-short"?1:45)*60_000).toISOString();
    const rows=await tx.savepoint(sp=>sp.unsafe(operatorRoleCheckSQL,[end])).catch((e:unknown)=>{
      // A missing schema-USAGE grant may reject the regprocedure lookup itself,
      // before SQL can return ok=false. Require the precise privilege SQLSTATE.
      if(ceiling==="boundary"&&e&&typeof e==="object"&&Object.getOwnPropertyDescriptor(e,"code")?.value==="42501"){
        return [{ok:false,provider_proof_required:false}];
      }
      throw e;
    });
    if(rows.length!==1 || typeof rows[0].ok!=="boolean") throw Error("unexpected guard shape");
    if(ceiling!=="boundary")return rows[0].ok?"ROLE_ALLOWED":"ROLE_DENIED";
    const lane=rows[0].ok===false?"BLOCKED":
      rows[0].provider_proof_required===true?"NEON_PROOF_REQUIRED":
        rows[0].provider_proof_required===false?"STRICT":null;
    if(lane===null)throw Error("missing proof-mode result");
    // An intentionally incomplete spec can never issue or revoke. A passing role gets to
    // 22023 (manifest rejection); a rejected role must stop *earlier* with 42501.
    // Check the actual definer routine even when the supplementary guard rejects.
    let code:unknown;
    try {await tx.savepoint(sp=>sp.unsafe("select nokmel_private.stage_cod_operator('plan-issue','{}'::jsonb,null)"));}
    catch (e) {code=e&&typeof e==="object"?Object.getOwnPropertyDescriptor(e,"code")?.value:null;}
    if(code!=="22023"&&code!=="42501")throw Error("unexpected routine outcome");
    return lane+":"+code;
  });
  console.log(label);
} catch { console.log("ROLE_PROBE_FAILED");process.exitCode=1; }
