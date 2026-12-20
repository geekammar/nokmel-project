import type { NextRequest } from "next/server";
import { apiError, apiJson } from "@/http/api-response";
import { merchantReadRequest, merchantRequest } from "@/http/merchant-request";
import { readJsonObject } from "@/http/request";
import { createShippingZone, getShippingZoneCreateReceipt } from "@/modules/stores";
import { SHIPPING_ZONE_CREATE_DIGEST_HEADER, SHIPPING_ZONE_CREATE_KEY_HEADER } from "@/shared/shipping-zone-create";

export async function GET(
  request: NextRequest,
  context: RouteContext<"/api/stores/[storeId]/zones">,
) {
  try {
    const { storeId } = await context.params;
    const { db, principal } = await merchantReadRequest(request, storeId);
    // Existing UUID validation also bounds the header to exactly 36 ASCII bytes.
    const receipt = await getShippingZoneCreateReceipt(
      db, principal, storeId, request.headers.get(SHIPPING_ZONE_CREATE_KEY_HEADER),
      request.headers.get(SHIPPING_ZONE_CREATE_DIGEST_HEADER),
    );
    return apiJson({ receipt });
  } catch (error) {
    return apiError(error);
  }
}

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
