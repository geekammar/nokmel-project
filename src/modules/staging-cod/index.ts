import "server-only";
import { generateKeyPairSync, sign, type KeyObject } from "node:crypto";
import { codRequest, confirmationFor, hashText, pin, signatureInput, validateRequest } from "@/shared/staging-cod-attestation";
import type { KeyReply,Receipt } from "@/shared/staging-cod-attestation";
import { stagingManagedEnrollment } from "@/shared/staging-managed";
import { isProtectedRenderStaging, blocksTelegramDuringStagingSimulation } from "@/shared/staging-conversations";

const fail=():never=>{throw new Error("Stage COD attestation unavailable");};
const challengePattern=/^[a-f0-9]{64}$/, uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const operations=["plan-issue","issue","plan-revoke","revoke"] as const;
export function currentCodStage():boolean {
  const e=process.env;
  return isProtectedRenderStaging() && !blocksTelegramDuringStagingSimulation() && e.NODE_ENV==="production" &&
    e.RENDER==="true" && e.RENDER_SERVICE_ID===pin.service && e.RENDER_EXTERNAL_HOSTNAME===new URL(pin.origin).hostname &&
    e.APP_ORIGIN===pin.origin && e.NOKMEL_STAGING_BROWSER_ACCESS==="app-auth" &&
    e.NOKMEL_STAGING_BROWSER_RENDER_SERVICE_ID===pin.service && /^[a-f0-9]{40}$/.test(e.RENDER_GIT_COMMIT??"") &&
    !e.CI && !e.GITHUB_ACTIONS && !e.VERCEL && !Object.hasOwn(e,"NOKMEL_COD_OPERATOR_URL");
}
type Epoch={binding:string;privateKey:KeyObject;pub:string};
// Transient per-process, separately keyed for issuing and emergency revocation.
// Nothing persisted or shared; worker turnover or changing the current configuration
// invalidates outstanding receipts. Canonical pinned HTTPS authenticates the SPKI.
const registry=globalThis as typeof globalThis & {__nokmel_stage_cod_epoch_v1?:Partial<Record<"issue"|"revoke",Epoch>>};
function epoch(mode:unknown):Epoch {
  if(!operations.includes(mode as typeof operations[number])||!currentCodStage()) return fail();
  const issue=String(mode).endsWith("issue"), kind=issue?"issue":"revoke", e=process.env;
  const scope=issue?stagingManagedEnrollment():null;
  const store=registry.__nokmel_stage_cod_epoch_v1??(registry.__nokmel_stage_cod_epoch_v1={});
  if(issue && (scope?.mode!=="direct-test"||scope.storeId!==pin.store||!uuid.test(scope.ownerId??"")||
     scope.origin!==pin.origin||e.TELEGRAM_MANAGED_BOTS_ENABLED!=="true"||
     !uuid.test(e.NOKMEL_STAGING_CONTROLLED_COD_PERMIT_ID??""))) {delete store.issue;return fail();}
  const binding=hashText(JSON.stringify(["stage-cod-runtime/v1",kind,pin.origin,pin.store,pin.service,
    e.RENDER_GIT_COMMIT,e.RENDER_INSTANCE_ID??"",issue ? [scope?.ownerId,scope?.ownerTelegramId,scope?.buyerTelegramId,
    e.NOKMEL_STAGING_CONTROLLED_COD_PERMIT_ID,e.NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_APPROVED_AT,
    e.NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_EXPIRES_AT]:null]));
  const existing=store[kind];if(existing?.binding===binding)return existing;
  const pair=generateKeyPairSync("ed25519");
  return store[kind]={binding,privateKey:pair.privateKey,pub:pair.publicKey.export({format:"der",type:"spki"}).toString("base64url")};
}
export function publicCodKey(mode:unknown,challenge:unknown):KeyReply {
  if(typeof challenge!=="string"||!challengePattern.test(challenge))return fail();
  return {v:1,challenge,key:epoch(mode).pub};
}
// Call only from the exact Stage Founder action after session, sensitive MFA,
// expected Origin/Host, CSRF, and explicit typed confirmation of this request.
export function signFounderCod(raw:unknown,actorId:string,confirmed:string):Receipt {
  const r=codRequest(raw), now=Date.now();
  if(!currentCodStage()||!uuid.test(actorId)||typeof confirmed!=="string"||confirmed!==confirmationFor(r)||
     (r.mode.endsWith("issue")&&r.manifest.approved_by!==actorId))return fail();
  validateRequest(r.mode,r.manifest,r.planDigest??undefined,process.env,
    r.mode.endsWith("issue")?stagingManagedEnrollment():null,now);
  const key=epoch(r.mode);
  const expiresAt=Math.min(now+60_000,r.mode.endsWith("issue")?Date.parse(String(r.manifest.expires_at)):Infinity);
  if(!Number.isSafeInteger(expiresAt)||expiresAt<=now)return fail();
  return {v:1,issuedAt:now,expiresAt,signature:sign(null,signatureInput(r,now,expiresAt),key.privateKey).toString("base64url")};
}
