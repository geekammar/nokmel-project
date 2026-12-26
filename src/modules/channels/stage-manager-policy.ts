import "server-only";
import { isProtectedRenderStaging, blocksTelegramDuringStagingSimulation } from "@/shared/staging-conversations";
import { stagingManagedEnrollment, requestsDirectStagingTelegram, strictDirectTimestamp } from "@/shared/staging-managed";
import { AppError } from "../identity";

export const managerStage = {
  store: "58b86706-ffac-446d-9d2f-c79896bf08df",
  service: "srv-dcj6akuc6qcc73af6skg",
  origin: "https://nokmel-rnd02c-staging.onrender.com",
} as const;
export type ManagerOperation = "register" | "cleanup";
export type StageOperation = ManagerOperation | "child-cleanup";
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const deny = ():never => { throw new AppError("not_found", 404); };

export function operatorWindow(now = Date.now()) {
  const e = process.env, mode = e.NOKMEL_STAGING_MANAGER_OPERATOR_MODE;
  const approved = strictDirectTimestamp(e.NOKMEL_STAGING_MANAGER_OPERATOR_APPROVED_AT);
  const end = strictDirectTimestamp(e.NOKMEL_STAGING_MANAGER_OPERATOR_EXPIRES_AT);
  const founder = e.NOKMEL_STAGING_MANAGER_OPERATOR_FOUNDER_ID;
  const owner = e.NOKMEL_STAGING_MANAGER_OPERATOR_OWNER_ID;
  const sha = e.RENDER_GIT_COMMIT;
  if ((mode !== "register" && mode !== "cleanup" && mode !== "child-cleanup") || e.NODE_ENV !== "production" ||
      !isProtectedRenderStaging() || e.RENDER !== "true" || e.CI || e.VERCEL || e.GITHUB_ACTIONS ||
      e.NOKMEL_STAGING_BROWSER_ACCESS !== "app-auth" || e.APP_ORIGIN !== managerStage.origin ||
      e.RENDER_SERVICE_ID !== managerStage.service || e.NOKMEL_STAGING_BROWSER_RENDER_SERVICE_ID !== managerStage.service ||
      e.NOKMEL_STAGING_MANAGED_BOTS_SERVICE_ID !== managerStage.service ||
      e.NOKMEL_STAGING_MANAGED_BOTS_WEBHOOK_ORIGIN !== managerStage.origin ||
      !sha || !/^[a-f0-9]{40}$/.test(sha) || e.NOKMEL_STAGING_MANAGER_OPERATOR_SHA !== sha ||
      !founder || !uuid.test(founder) || !owner || !uuid.test(owner) || founder === owner ||
      approved === null || end === null || approved > performance.timeOrigin || approved > now ||
      end <= now || end <= approved || end - approved > 14_400_000 || blocksTelegramDuringStagingSimulation() ||
      e.TELEGRAM_QUANTITY_WIDGET_ENABLED === "true") return deny();
  if (mode === "register") {
    const scope = stagingManagedEnrollment();
    if (!scope || e.TELEGRAM_MANAGED_BOTS_ENABLED !== "true" || scope.origin !== managerStage.origin) return deny();
    // Discovery has persistent ingress. This short Founder window authorizes
    // only initial manager setup, never individual merchant/buyer activity.
    if (scope.mode !== "discovery" && (scope.mode !== "direct-test" ||
        scope.storeId !== managerStage.store || scope.ownerId !== owner ||
        approved < Number(strictDirectTimestamp(e.NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_APPROVED_AT)) ||
        end > Number(strictDirectTimestamp(e.NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_EXPIRES_AT)))) return deny();
  } else if (requestsDirectStagingTelegram() || e.NOKMEL_STAGING_TELEGRAM_INGRESS_MODE !== undefined ||
      e.NOKMEL_STAGING_CONTROLLED_COD_PERMIT_ID !== undefined || e.NOKMEL_STAGING_MANAGED_BOTS_ENABLED !== "false" ||
      e.TELEGRAM_MANAGED_BOTS_ENABLED !== "false" || stagingManagedEnrollment()) return deny();
  let source: {approved:number;end:number} | null=null;
  if(mode==="child-cleanup") {
    const from=strictDirectTimestamp(e.NOKMEL_STAGING_MANAGER_OPERATOR_SOURCE_APPROVED_AT);
    const to=strictDirectTimestamp(e.NOKMEL_STAGING_MANAGER_OPERATOR_SOURCE_EXPIRES_AT);
    if(from===null || to===null || from>=approved || to<=from || to-from>14_400_000 ||
       e.NOKMEL_STAGING_MANAGED_STORE_ID!==managerStage.store || e.NOKMEL_STAGING_MANAGED_OWNER_ID!==owner ||
       !/^[1-9]\d{0,19}$/.test(e.NOKMEL_STAGING_MANAGED_OWNER_TELEGRAM_ID??"") ||
       !/^[1-9]\d{0,19}$/.test(e.NOKMEL_STAGING_MANAGED_BUYER_TELEGRAM_ID??"") ||
       e.NOKMEL_STAGING_MANAGED_OWNER_TELEGRAM_ID===e.NOKMEL_STAGING_MANAGED_BUYER_TELEGRAM_ID ||
       Object.keys(e).some(k=>k.startsWith("NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_"))) return deny();
    source={approved:from,end:to};
  }
  return { mode: mode as StageOperation, sha, approved, end, founder, owner,source };
}

export function activeOperatorForPage(storeId:string, founderId:string) {
  try { const w=operatorWindow(); return storeId===managerStage.store && founderId===w.founder ? w.mode : null; }
  catch { return null; }
}

/** Read-only local identity/last-attempt evidence; never accesses manager secrets. */
export function isManagerReadbackStage(storeId:string) {
  const e=process.env;
  return storeId===managerStage.store && e.NODE_ENV==="production" && e.RENDER==="true" &&
    isProtectedRenderStaging() && e.RENDER_SERVICE_ID===managerStage.service &&
    e.NOKMEL_STAGING_BROWSER_RENDER_SERVICE_ID===managerStage.service && e.NOKMEL_STAGING_BROWSER_ACCESS==="app-auth" &&
    e.APP_ORIGIN===managerStage.origin && /^[a-f0-9]{40}$/.test(e.RENDER_GIT_COMMIT??"") &&
    !e.CI && !e.VERCEL && !e.GITHUB_ACTIONS;
}
