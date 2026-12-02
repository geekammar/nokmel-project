import type { NextRequest } from "next/server";
import { apiError, apiJson } from "@/http/api-response";
import { merchantRequest } from "@/http/merchant-request";
import { readJsonObject } from "@/http/request";
import { updateManualWalletSettings } from "@/modules/payments";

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
    return apiJson({ settings });
  } catch (error) {
    return apiError(error);
  }
}
