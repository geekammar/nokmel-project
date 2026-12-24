import { createHash } from "node:crypto";
import { readFileSync, lstatSync } from "node:fs";
import type { FailureStage } from "../shared/verified-postgres.mjs";
const transportPath = new URL("../shared/verified-postgres.mts", import.meta.url).href;
const { withVerifiedTransaction, safeFailure, checkpoint } = await import(transportPath) as typeof import("../shared/verified-postgres.mjs");
import postgres from "postgres";
import { stagingManagedEnrollment } from "@/shared/staging-managed";

export const pin = {
  role: "nokmel_stage_cod_operator", database: "nokmel_staging_clean",
  service: "srv-dcj6akuc6qcc73af6skg", origin: "https://nokmel-rnd02c-staging.onrender.com",
  store: "58b86706-ffac-446d-9d2f-c79896bf08df",
  // Same direct endpoint pin as the reviewed 0041 operator. These two names
  // identify the digest only; neither of those roles is ever accepted here.
  hostFingerprint: "ef49c48c60c81315fdb67a5e52c712db16c68727b4cbc31c30c75096c547abb4",
} as const;
const fail = (): never => { throw new Error("Stage COD operator denied"); };
const sha = /^[0-9a-f]{40}$/, digest = /^[0-9a-f]{64}$/;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const modes = ["plan-issue", "issue", "plan-revoke", "revoke"] as const;
type Mode = typeof modes[number];
type Manifest = Record<string, string | number>;
type Scope = ReturnType<typeof stagingManagedEnrollment>;
const common = ["id","store_id","service_id","release_sha","current_sha"];
const issue = ["owner_id","approved_by","sku_id","zone_id","unit_price_minor","shipping_fee_minor",
  "approved_at","expires_at","owner_telegram_id","buyer_telegram_id","enrollment_operation_id"];
const iso = (v: unknown): number => {
  if (typeof v !== "string") return NaN;
  const n = Date.parse(v);
  return Number.isFinite(n) && new Date(n).toISOString() === v ? n : NaN;
};

export function validateTransport(value: string) {
  const u = new URL(value), host = u.hostname, keys = [...u.searchParams.keys()];
  if (!/^ep-[a-z0-9-]+\.c-[0-9]+\.[a-z0-9-]+\.aws\.neon\.tech$/.test(host) ||
      host.split(".")[0].endsWith("-pooler") ||
      createHash("sha256").update(JSON.stringify([host,pin.database,"nokmel_migrator","nokmel_render_staging"]))
        .digest("hex") !== pin.hostFingerprint ||
      !["postgresql:","postgres:"].includes(u.protocol) || u.username !== pin.role || !u.password ||
      u.pathname !== "/" + pin.database || (u.port && u.port !== "5432") || u.hash ||
      keys.length !== 2 || new Set(keys).size !== 2 ||
      !["require","verify-full"].includes(u.searchParams.get("sslmode") ?? "") ||
      u.searchParams.get("channel_binding") !== "require") fail();
  return { url:value, host };
}

// No env fallback to a runtime, migrator, CI or Production database credential.
// Revocation deliberately does not depend on temporary flags/pins still being live.
export function validateRequest(mode: string, raw: unknown, explicitDigest: string | undefined,
  e: NodeJS.ProcessEnv, scoped: Scope, now = Date.now()) {
  if (!modes.includes(mode as Mode) || !raw || typeof raw !== "object" || Array.isArray(raw)) fail();
  const spec = raw as Manifest, needsIssue = mode.endsWith("issue"), planning = mode.startsWith("plan-");
  const fields = needsIssue ? [...common,...issue] : common;
  if (Object.keys(spec).length !== fields.length || fields.some(k => !Object.hasOwn(spec,k)) ||
      Object.values(spec).some(v => typeof v !== "string" && !Number.isSafeInteger(v)) ||
      !uuid.test(String(spec.id)) || spec.store_id !== pin.store || spec.service_id !== pin.service ||
      !sha.test(String(spec.release_sha)) || !sha.test(String(spec.current_sha)) ||
      e.NODE_ENV !== "production" || e.NOKMEL_DEPLOYMENT_ENV !== "staging" ||
      e.RENDER_SERVICE_ID !== pin.service || e.APP_ORIGIN !== pin.origin || e.RENDER_GIT_COMMIT !== spec.current_sha ||
      e.CI || e.GITHUB_ACTIONS || e.GITHUB_WORKFLOW || e.VERCEL ||
      e.NODE_TLS_REJECT_UNAUTHORIZED === "0" || e.NODE_OPTIONS || e.NODE_EXTRA_CA_CERTS || e.SSL_CERT_FILE || e.SSL_CERT_DIR ||
      Object.keys(e).some(k=>/^PG[A-Z_]/.test(k)) ||
      (planning ? explicitDigest !== undefined : !digest.test(explicitDigest ?? ""))) fail();
  if (needsIssue) {
    const start=iso(spec.approved_at), end=iso(spec.expires_at), outerStart=iso(e.NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_APPROVED_AT),
      outerEnd=iso(e.NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_EXPIRES_AT);
    if (!scoped || scoped.mode !== "direct-test" || scoped.origin !== pin.origin || scoped.storeId !== pin.store ||
        scoped.ownerId !== spec.owner_id || scoped.ownerTelegramId !== spec.owner_telegram_id ||
        scoped.buyerTelegramId !== spec.buyer_telegram_id || scoped.buyerTelegramId === scoped.ownerTelegramId ||
        e.TELEGRAM_MANAGED_BOTS_ENABLED !== "true" || e.NOKMEL_STAGING_CONTROLLED_COD_PERMIT_ID !== spec.id ||
        spec.release_sha !== spec.current_sha ||
        ![start,end,outerStart,outerEnd,now].every(Number.isFinite) || start < outerStart || end > outerEnd ||
        start > now || end <= now || end <= start || end-start > 14_400_000 ||
        ["owner_id","approved_by","sku_id","zone_id","enrollment_operation_id"].some(k=>!uuid.test(String(spec[k]))) ||
        !Number.isSafeInteger(spec.unit_price_minor) || !Number.isSafeInteger(spec.shipping_fee_minor) ||
        Number(spec.unit_price_minor)<=0 || Number(spec.shipping_fee_minor)<0 ||
        Number(spec.unit_price_minor)+Number(spec.shipping_fee_minor)>2147483647) fail();
  }
  return { mode:mode as Mode, spec, planning };
}

// The native, independently verified operator (not a process in the web app)
// supplies a bounded nonsecret manifest by path and a dedicated credential only
// for this invocation. Never print SQL errors, connection strings or request data.
async function main() {
  let stage:FailureStage="REQUEST";
  try {
    const [mode, manifestPath, ...extra] = process.argv.slice(2);
    if (extra.length || !mode || !manifestPath) fail();
    const meta = lstatSync(manifestPath);
    if (!meta.isFile() || meta.size < 2 || meta.size > 4096 || (meta.mode & 0o022) !== 0) fail();
    const approval = process.env.NOKMEL_COD_APPROVED_DIGEST;
    const { spec, planning } = validateRequest(mode, JSON.parse(readFileSync(manifestPath,"utf8")), approval,
      process.env, mode.endsWith("issue") ? stagingManagedEnrollment() : null);
    stage="TARGET";
    const target = validateTransport(process.env.NOKMEL_COD_OPERATOR_URL ?? "");
    delete process.env.NOKMEL_COD_OPERATOR_URL;
    stage="HEALTH";
    const health = await fetch(pin.origin + "/api/healthz",
      { redirect:"error", cache:"no-store", signal:AbortSignal.timeout(8000) });
    const payload = await health.json();
    if (health.status!==200 || payload.status!=="ok" || payload.service!=="nokmel" ||
        payload.sha!==spec.current_sha) fail();
    const call = async (m:string, approved:string|null, readOnly:boolean) => {
      stage="TRANSPORT";
      return withVerifiedTransaction(postgres,target.url,target.host,
        readOnly ? "isolation level serializable read only" : "isolation level serializable read write",
        tx=>checkpoint(()=>stage,async()=>{
          stage="TX_SETUP";
          await tx.unsafe("SET LOCAL statement_timeout = '10000ms'");
          await tx.unsafe("SET LOCAL lock_timeout = '3000ms'");
          await tx.unsafe("SET LOCAL search_path TO pg_catalog, pg_temp");
          stage="DB_IDENTITY";
          const [ident]=await tx`select session_user as login, current_user as role, current_database() as db`;
          if (!ident || ident.login!==pin.role || ident.role!==pin.role || ident.db!==pin.database) fail();
          stage="PERMIT";
          const [row]=await tx`select nokmel_private.stage_cod_operator(${m}::text,
            ${tx.json(spec)}::jsonb,${approved}::text) as result`;
          const x=row.result as { state:string; digest:string };
          if (!x || !digest.test(x.digest) || !["issue","issued","already_issued","revoke","revoked","already_revoked"].includes(x.state)) fail();
          return x;
        }));
    };
    const out=await call(mode,approval ?? null,planning);
    if (!planning) {
      const readback=await call("plan-"+mode,null,true);
      stage="READBACK";
      if (readback.state!==(mode==="issue"?"already_issued":"already_revoked") || readback.digest!==out.digest) fail();
    }
    console.log(JSON.stringify({ state:out.state, digest:out.digest, readback:!planning }));
  } catch (error) {
    console.error("Stage COD operator stopped ["+safeFailure(error,stage)+"]. No private details printed. Re-plan and inspect before retry.");
    process.exitCode=1;
  }
}
if (import.meta.main) void main();
