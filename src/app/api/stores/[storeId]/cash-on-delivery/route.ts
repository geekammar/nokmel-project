import type { NextRequest } from "next/server";
import { apiError, apiJson } from "@/http/api-response";
import { merchantRequest } from "@/http/merchant-request";
import { readJsonObject } from "@/http/request";
import { updateCashOnDeliverySettings } from "@/modules/payments";

export async function POST(
  request: NextRequest,
  context: RouteContext<"/api/stores/[storeId]/cash-on-delivery">,
) {
  try {
    const { storeId } = await context.params;
    const { db, principal } = await merchantRequest(request, storeId, "write");
    const body = await readJsonObject(request);
    const settings = await updateCashOnDeliverySettings(db, principal, {
      storeId,
      enabled: body.enabled,
      expectedRevision: body.expectedRevision,
    });
    return apiJson({ settings });
  } catch (error) {
    return apiError(error);
  }
}
