import { currentCodStage } from "@/modules/staging-cod";

const pinnedHost = "nokmel-rnd02c-staging.onrender.com";
const pinnedStore = "58b86706-ffac-446d-9d2f-c79896bf08df";

// Fail closed independent of the general app-auth proxy. Never trust an arbitrary
// Host/forwarding header as authority to make a non-Stage process into a signer.
export function allowedCodStageTarget(storeId: string, headers: Pick<Headers, "get">): boolean {
  return currentCodStage() && storeId === pinnedStore && headers.get("host") === pinnedHost
    && [null, pinnedHost].includes(headers.get("x-forwarded-host"))
    && headers.get("x-forwarded-proto") === "https";
}
