import type { NextRequest } from "next/server";
import { apiError, apiJson } from "@/http/api-response";
import { merchantRequest } from "@/http/merchant-request";
import { readJsonObject } from "@/http/request";
import {
  assertNoLegacyShippingFields,
  LEGACY_SALES_PROCESS_SHIPPING_FIELDS,
  updateSalesProcessSettings,
} from "@/modules/stores";

export async function POST(
  request: NextRequest,
  context: RouteContext<"/api/stores/[storeId]/sales-process">,
) {
  try {
    const { storeId } = await context.params;
    const { db, principal } = await merchantRequest(request, storeId, "write");
    const body = await readJsonObject(request);
    // Fail closed before any mutation: an older sales-process page still
    // sends the removed fulfillment/pickup fields; applying the rest of the
    // request would falsely claim success for a fulfillment change that
    // never happened.
    assertNoLegacyShippingFields(body, LEGACY_SALES_PROCESS_SHIPPING_FIELDS);
    const result = await updateSalesProcessSettings(db, principal, {
      storeId,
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
