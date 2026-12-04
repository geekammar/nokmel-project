import type { NextRequest } from "next/server";
import { apiError, apiJson } from "@/http/api-response";
import { merchantRequest } from "@/http/merchant-request";
import { readJsonObject } from "@/http/request";
import { createShippingZone } from "@/modules/stores";

export async function POST(
  request: NextRequest,
  context: RouteContext<"/api/stores/[storeId]/zones">,
) {
  try {
    const { storeId } = await context.params;
    const { db, principal } = await merchantRequest(request, storeId, "write");
    const body = await readJsonObject(request);
    const zone = await createShippingZone(db, principal, {
      storeId,
      nameAr: body.nameAr,
      nameEn: body.nameEn,
      feeMinor: body.feeMinor,
      destinations: body.destinations,
      enabled: body.enabled,
      operationKey: body.operationKey,
    });
    return apiJson({ zone }, zone.replayed ? 200 : 201);
  } catch (error) {
    return apiError(error);
  }
}
