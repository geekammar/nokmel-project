// Test-only launcher in the existing Foundation PG18 container fixture. Fixed loopback
// DNS/role/db, synthetic password, one exact read-only catalog statement from real source.
// No hosted URI/SQL/parameter/purpose is accepted from the caller; no role is issued here.
import postgres from "postgres";
import { withVerifiedTransaction } from "../../scripts/ops/shared/verified-postgres.mts";
import { operatorRoleCheckSQL } from "../../scripts/ops/staging-cod/role.mts";
const port=Number(process.argv[2]);
const ceiling=process.argv[3];
if(process.argv.length!==4 || !["revoke","issue","too-short"].includes(ceiling) || !Number.isSafeInteger(port)||port<1024||port>65535||
    process.env.NODE_ENV!=="test"||!process.env.NODE_EXTRA_CA_CERTS)throw Error("invalid CI fixture");
const url="postgresql://nokmel_stage_cod_operator:disposable-role-fixture@localhost:"+port+
  "/nokmel_staging_clean?sslmode=verify-full&channel_binding=require";
try {
  const ok=await withVerifiedTransaction(postgres,url,"localhost","isolation level serializable read only",async tx=>{
    const end=ceiling==="revoke"?null:new Date(Date.now()+(ceiling==="issue"?45:1)*60_000).toISOString();
    const rows=await tx.unsafe(operatorRoleCheckSQL,[end]);
    return rows.length===1 && rows[0].ok===true;
  });
  console.log(ok?"ROLE_ALLOWED":"ROLE_DENIED");
} catch { console.log("ROLE_PROBE_FAILED");process.exitCode=1; }
