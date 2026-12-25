import { vi } from "vitest";
import { managerStage, type ManagerOperation } from "../../src/modules/channels/stage-manager-policy";
export const testOwner="158b6700-ffac-446d-9d2f-c79896bf08df",testFounder="258b6700-ffac-446d-9d2f-c79896bf08df";
export function setManagerWindow(mode:ManagerOperation, founder=testFounder,owner=testOwner) {
  const start=new Date(performance.timeOrigin-1500).toISOString(),end=new Date(Date.now()+600_000).toISOString();
  const v:Record<string,string|undefined>={
    CI:undefined,GITHUB_ACTIONS:undefined,VERCEL:undefined,NODE_ENV:"production",NOKMEL_DEPLOYMENT_ENV:"staging",
    RENDER:"true",RENDER_SERVICE_ID:managerStage.service,APP_ORIGIN:managerStage.origin,
    RENDER_GIT_COMMIT:"a".repeat(40),NOKMEL_STAGING_MANAGER_OPERATOR_SHA:"a".repeat(40),
    NOKMEL_STAGING_MANAGER_OPERATOR_MODE:mode,NOKMEL_STAGING_MANAGER_OPERATOR_APPROVED_AT:start,
    NOKMEL_STAGING_MANAGER_OPERATOR_EXPIRES_AT:end,NOKMEL_STAGING_MANAGER_OPERATOR_FOUNDER_ID:founder,
    NOKMEL_STAGING_MANAGER_OPERATOR_OWNER_ID:owner,NOKMEL_STAGING_ACCESS_ENABLED:"true",NOKMEL_STAGING_BROWSER_ACCESS:"app-auth",
    NOKMEL_STAGING_BROWSER_RENDER_SERVICE_ID:managerStage.service,NOKMEL_STAGING_MANAGED_BOTS_SERVICE_ID:managerStage.service,
    NOKMEL_STAGING_MANAGED_BOTS_WEBHOOK_ORIGIN:managerStage.origin,NOKMEL_STAGING_MANAGED_STORE_ID:managerStage.store,
    NOKMEL_STAGING_MANAGED_OWNER_ID:owner,NOKMEL_STAGING_MANAGED_OWNER_TELEGRAM_ID:"111",NOKMEL_STAGING_MANAGED_BUYER_TELEGRAM_ID:"222",
    TELEGRAM_MANAGED_BOTS_ENABLED:String(mode==="register"),NOKMEL_STAGING_MANAGED_BOTS_ENABLED:String(mode==="register"),
    NOKMEL_STAGING_TELEGRAM_INGRESS_MODE:mode==="register"?"direct-test":undefined,
    NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_APPROVED:mode==="register"?"true":undefined,
    NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_APPROVED_AT:mode==="register"?start:undefined,
    NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_EXPIRES_AT:mode==="register"?end:undefined,
    NOKMEL_STAGING_STOREFRONT_MANAGER_USERNAME:"nokmelxyz_bot",NOKMEL_STAGING_MERCHANT_MANAGER_USERNAME:"nokmelnotif_bot",
    NOKMEL_STAGING_STOREFRONT_MANAGER_TOKEN:"9140192605:"+"X".repeat(35),NOKMEL_STAGING_MERCHANT_MANAGER_TOKEN:"9114498103:"+"Y".repeat(35),
    NOKMEL_STAGING_STOREFRONT_MANAGER_WEBHOOK_SECRET:"s".repeat(43),NOKMEL_STAGING_MERCHANT_MANAGER_WEBHOOK_SECRET:"m".repeat(43),
    NOKMEL_STAGING_CONTROLLED_COD_PERMIT_ID:undefined,TELEGRAM_STOREFRONT_MANAGER_TOKEN:undefined,
    TELEGRAM_MERCHANT_MANAGER_TOKEN:undefined,NOKMEL_STAGING_SYNTHETIC_CONVERSATIONS:undefined,
    NOKMEL_STAGING_SYNTHETIC_CONVERSATION_STORE_ID:undefined,TELEGRAM_QUANTITY_WIDGET_ENABLED:undefined,
  };
  for(const [k,value] of Object.entries(v)) vi.stubEnv(k,value);
}
