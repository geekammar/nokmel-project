import type { NextRequest } from "next/server";
import { apiError, apiJson } from "@/http/api-response";
import { merchantReadRequest, merchantRequest } from "@/http/merchant-request";
import { readJsonObject } from "@/http/request";
import { getShippingZoneEditStatus, updateShippingZone } from "@/modules/stores";

export async function GET(
  request: NextRequest,
  context: RouteContext<"/api/stores/[storeId]/zones/[zoneId]">,
) {
  try {
    const { storeId, zoneId } = await context.params;
    const { db, principal } = await merchantReadRequest(request, storeId);
    const zone = await getShippingZoneEditStatus(db, principal, storeId, zoneId);
    return apiJson({ zone });
  } catch (error) {
    return apiError(error);
  }
}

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
