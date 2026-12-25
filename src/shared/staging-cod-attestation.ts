// Fixed Stage COD protocol. No credential, cookie, key source or network client in this module.
import { createHash, createPublicKey, verify } from "node:crypto";
import type { stagingManagedEnrollment } from "./staging-managed";
export const pin = {
  role: "nokmel_stage_cod_operator", database: "nokmel_staging_clean",
  service: "srv-dcj6akuc6qcc73af6skg", origin: "https://nokmel-rnd02c-staging.onrender.com",
  store: "58b86706-ffac-446d-9d2f-c79896bf08df",
  // Same direct endpoint pin as the reviewed 0041 operator. These two names
  // identify the digest only; neither of those roles is ever accepted here.
  hostFingerprint: "ef49c48c60c81315fdb67a5e52c712db16c68727b4cbc31c30c75096c547abb4",
} as const;
function fail():never { throw new Error("Stage COD operator denied"); }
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


export type Request = {v:1;mode:Mode;challenge:string;manifest:Manifest;planDigest:string|null};
export type Receipt = {v:1;issuedAt:number;expiresAt:number;signature:string};
export type KeyReply = {v:1;challenge:string;key:string};
const exact=(v:unknown,keys:string[]):v is Record<string,unknown>=>!!v && typeof v==="object" && !Array.isArray(v) &&
  Object.getPrototypeOf(v)===Object.prototype && Object.keys(v).length===keys.length && keys.every(k=>Object.hasOwn(v,k));
export function codRequest(raw:unknown):Request {
  if(!exact(raw,["v","mode","challenge","manifest","planDigest"])||raw.v!==1||
     !modes.includes(raw.mode as Mode)||typeof raw.challenge!=="string"||!digest.test(raw.challenge)) fail();
  const x=raw as Request, planning=x.mode.startsWith("plan-");
  if(planning ? x.planDigest!==null : typeof x.planDigest!=="string"||!digest.test(x.planDigest)) fail();
  const fields=x.mode.endsWith("issue")?[...common,...issue]:common;
  if(!exact(x.manifest,fields)||Object.values(x.manifest).some(v=>typeof v!=="string"&&!Number.isSafeInteger(v))||
     !uuid.test(String(x.manifest.id))||x.manifest.store_id!==pin.store||x.manifest.service_id!==pin.service||
     !sha.test(String(x.manifest.current_sha))||!sha.test(String(x.manifest.release_sha))) fail();
  // Construct a fresh primitive-only ordered copy. Never sign prototype keys, ad hoc
  // properties, arbitrary nested objects or the caller's JSON key insertion order.
  const manifest=Object.fromEntries(fields.map(k=>[k,x.manifest[k]])) as Manifest;
  if(x.mode.endsWith("issue") && (manifest.release_sha!==manifest.current_sha||
    ["owner_id","approved_by","sku_id","zone_id","enrollment_operation_id"].some(k=>!uuid.test(String(manifest[k])))||
    !/^[1-9][0-9]{0,15}$/.test(String(manifest.owner_telegram_id))||
    !/^[1-9][0-9]{0,15}$/.test(String(manifest.buyer_telegram_id))||
    manifest.owner_telegram_id===manifest.buyer_telegram_id||
    !Number.isSafeInteger(manifest.unit_price_minor)||!Number.isSafeInteger(manifest.shipping_fee_minor)||
    Number(manifest.unit_price_minor)<=0||Number(manifest.shipping_fee_minor)<0||
    Number(manifest.unit_price_minor)+Number(manifest.shipping_fee_minor)>2147483647||
    !Number.isFinite(iso(manifest.approved_at))||!Number.isFinite(iso(manifest.expires_at))||
    iso(manifest.expires_at)<=iso(manifest.approved_at)||iso(manifest.expires_at)-iso(manifest.approved_at)>14_400_000)) fail();
  return {v:1,mode:x.mode,challenge:x.challenge,manifest,planDigest:x.planDigest};
}
export function canonicalRequest(raw:unknown):string { return JSON.stringify(codRequest(raw)); }
export const hashText=(text:string)=>createHash("sha256").update(text,"utf8").digest("hex");
export function confirmationFor(raw:unknown):string {
  const r=codRequest(raw);
  return r.mode.toUpperCase()+" "+hashText(canonicalRequest(r))+" "+(r.planDigest??"PLAN");
}
export function signatureInput(raw:unknown,issuedAt:number,expiresAt:number):Buffer {
  return Buffer.from(JSON.stringify(["nokmel/stage/cod/founder/v1",pin.origin,pin.service,pin.store,
    hashText(canonicalRequest(raw)),issuedAt,expiresAt]),"utf8");
}
export function verifyCodReceipt(raw:unknown,receipt:unknown,pub:unknown,now=Date.now()):boolean {
  try {
    const r=codRequest(raw);
    if(!exact(receipt,["v","issuedAt","expiresAt","signature"])||!exact(pub,["v","challenge","key"])||
       receipt.v!==1||pub.v!==1||pub.challenge!==r.challenge||typeof pub.key!=="string"||
       !/^[A-Za-z0-9_-]{59}$/.test(pub.key)||typeof receipt.signature!=="string"||
       !/^[A-Za-z0-9_-]{86}$/.test(receipt.signature))return false;
    const {issuedAt,expiresAt}=receipt as Receipt;
    if(![issuedAt,expiresAt,now].every(Number.isSafeInteger)||issuedAt>now||expiresAt<=now||expiresAt<=issuedAt||
       expiresAt-issuedAt>60_000||(r.mode.endsWith("issue")&&
       (issuedAt<iso(r.manifest.approved_at)||expiresAt>iso(r.manifest.expires_at))))return false;
    const der=Buffer.from(pub.key,"base64url"), sig=Buffer.from(receipt.signature,"base64url");
    if(der.length!==44||der.toString("base64url")!==pub.key||sig.length!==64||sig.toString("base64url")!==receipt.signature)return false;
    const key=createPublicKey({key:der,format:"der",type:"spki"});
    return key.asymmetricKeyType==="ed25519" && verify(null,signatureInput(r,issuedAt,expiresAt),key,sig);
  } catch {return false;}
}
