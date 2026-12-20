import type { NextRequest } from "next/server";
import { apiError, apiJson } from "@/http/api-response";
import { merchantReadRequest, merchantRequest } from "@/http/merchant-request";
import { readJsonObject } from "@/http/request";
import { updateCashOnDeliverySettings } from "@/modules/payments";
import { getEditableSettingsRevision } from "@/modules/stores";

export async function GET(
  request: NextRequest,
  context: RouteContext<"/api/stores/[storeId]/cash-on-delivery">,
) {
  try {
    const { storeId } = await context.params;
    const { db, principal } = await merchantReadRequest(request, storeId);
    return apiJson({ settings: await getEditableSettingsRevision(db, principal, storeId) });
  } catch (error) {
    return apiError(error);
  }
}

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
      operationKey: body.operationKey,
    });
    return apiJson({ settings: { ...settings, id: storeId, storeId } });
  } catch (error) {
    return apiError(error);
  }
}
