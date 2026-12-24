// Executed only in a fresh Node child so the ephemeral test CA is loaded at process start.
// No protected operator entry point imports this module. No URL, driver error or cert reaches stdout.
import postgres from "postgres";
import { safeFailure, withVerifiedTransaction } from "../../scripts/ops/shared/verified-postgres.mts";

const [scenario, rawPort, sslmode] = process.argv.slice(2);
const port = Number(rawPort);
if (!["success","plain","untrusted","wrong-name","no-binding"].includes(scenario) ||
    !Number.isInteger(port) || port < 1024 || port > 65535 ||
    !["require","verify-full"].includes(sslmode)) throw Error("invalid fixture");
const host = "localhost";
const user = scenario === "no-binding" ? "ci_no_binding" : "ci_transport";
const url = new URL("postgresql://localhost/postgres");
url.hostname=host; url.port=String(port); url.username=user;
url.password="disposable-transport-fixture";
url.searchParams.set("sslmode",sslmode); url.searchParams.set("channel_binding","require");
let entered=false;
try {
  const result=await withVerifiedTransaction(postgres, url.toString(), host, "isolation level serializable read only", async tx => {
    entered=true;
    // The backend-facing view is deliberately false: it models what a TLS-terminating service
    // reports, and is NOT evidence of the physical client hop. Only test code reads these views.
    const [r]=await tx`select session_user as who, current_setting('transaction_read_only') as ro,
      (select ssl from ci_telemetry.pg_stat_ssl where pid=pg_backend_pid()) as backend_report,
      (select ssl from pg_catalog.pg_stat_ssl where pid=pg_backend_pid()) as fixture_tls,
      (select ssl from pg_stat_ssl where pid=pg_backend_pid()) as default_report`;
    return !!r && r.who===user && r.ro==="on" && r.backend_report===false &&
      r.default_report===false && r.fixture_tls===true;
  });
  console.log(entered && result ? "WORK_OK" : "UNEXPECTED_WORK");
} catch (error) {
  const label=safeFailure(error,"DATABASE");
  console.log((entered ? "WORK_FAILED:" : "DENIED:")+label);
}
