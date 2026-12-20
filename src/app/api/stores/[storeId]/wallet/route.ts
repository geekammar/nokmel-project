import type { NextRequest } from "next/server";
import { apiError, apiJson } from "@/http/api-response";
import { merchantReadRequest, merchantRequest } from "@/http/merchant-request";
import { readJsonObject } from "@/http/request";
import { getEditableWalletRevision, updateManualWalletSettings } from "@/modules/payments";

export async function GET(
  request: NextRequest,
  context: RouteContext<"/api/stores/[storeId]/wallet">,
) {
  try {
    const { storeId } = await context.params;
    const { db, principal } = await merchantReadRequest(request, storeId);
    return apiJson({ settings: await getEditableWalletRevision(db, principal, storeId) });
  } catch (error) {
    return apiError(error);
  }
}

export async function POST(
  request: NextRequest,
  context: RouteContext<"/api/stores/[storeId]/wallet">,
) {
  try {
    const { storeId } = await context.params;
    const { db, principal } = await merchantRequest(request, storeId, "write");
    const body = await readJsonObject(request);
    const settings = await updateManualWalletSettings(db, principal, {
      storeId,
      enabled: body.enabled,
      recipientName: body.recipientName,
      recipientPhone: body.recipientPhone,
      instructionsAr: body.instructionsAr,
      instructionsEn: body.instructionsEn,
      expiryHours: body.expiryHours,
      expectedRevision: body.expectedRevision,
      operationKey: body.operationKey,
    });
    return apiJson({ settings: { ...settings, id: storeId, storeId } });
  } catch (error) {
    return apiError(error);
  }
}
