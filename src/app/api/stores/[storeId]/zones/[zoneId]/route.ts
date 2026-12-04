import type { NextRequest } from "next/server";
import { apiError, apiJson } from "@/http/api-response";
import { merchantRequest } from "@/http/merchant-request";
import { readJsonObject } from "@/http/request";
import { updateShippingZone } from "@/modules/stores";

export async function POST(
  request: NextRequest,
  context: RouteContext<"/api/stores/[storeId]/zones/[zoneId]">,
) {
  try {
    const { storeId, zoneId } = await context.params;
    const { db, principal } = await merchantRequest(request, storeId, "write");
    const body = await readJsonObject(request);
    const zone = await updateShippingZone(db, principal, {
      storeId,
      zoneId,
      nameAr: body.nameAr,
      nameEn: body.nameEn,
      feeMinor: body.feeMinor,
      destinations: body.destinations,
      enabled: body.enabled,
      expectedRevision: body.expectedRevision,
      operationKey: body.operationKey,
    });
    return apiJson({ zone });
  } catch (error) {
    return apiError(error);
  }
}
