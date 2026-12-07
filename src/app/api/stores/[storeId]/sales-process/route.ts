import type { NextRequest } from "next/server";
import { apiError, apiJson } from "@/http/api-response";
import { merchantRequest } from "@/http/merchant-request";
import { readJsonObject } from "@/http/request";
import { updateSalesProcessSettings } from "@/modules/stores";

export async function POST(
  request: NextRequest,
  context: RouteContext<"/api/stores/[storeId]/sales-process">,
) {
  try {
    const { storeId } = await context.params;
    const { db, principal } = await merchantRequest(request, storeId, "write");
    const body = await readJsonObject(request);
    const result = await updateSalesProcessSettings(db, principal, {
      storeId,
      fulfillmentMethod: body.fulfillmentMethod,
      pickupInstructionsAr: body.pickupInstructionsAr,
      pickupInstructionsEn: body.pickupInstructionsEn,
      pickupCustomerNameRequirement: body.pickupCustomerNameRequirement,
      pickupCustomerPhoneRequirement: body.pickupCustomerPhoneRequirement,
      deliveryCustomerNameRequirement: body.deliveryCustomerNameRequirement,
      quantitySelectionEnabled: body.quantitySelectionEnabled,
      inventoryTrackingEnabled: body.inventoryTrackingEnabled,
      inventoryReviewConfirmed: body.inventoryReviewConfirmed,
      expectedRevision: body.expectedRevision,
      operationKey: body.operationKey,
    });
    return apiJson(result);
  } catch (error) {
    return apiError(error);
  }
}
