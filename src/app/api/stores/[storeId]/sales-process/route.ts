import type { NextRequest } from "next/server";
import { apiError, apiJson } from "@/http/api-response";
import { merchantReadRequest, merchantRequest } from "@/http/merchant-request";
import { readJsonObject } from "@/http/request";
import {
  assertNoLegacyShippingFields,
  getSalesProcessEditStatus,
  LEGACY_SALES_PROCESS_SHIPPING_FIELDS,
  updateSalesProcessSettings,
} from "@/modules/stores";

export async function GET(
  request: NextRequest,
  context: RouteContext<"/api/stores/[storeId]/sales-process">,
) {
  try {
    const { storeId: requestedStoreId } = await context.params;
    const { db, principal, storeId } = await merchantReadRequest(request, requestedStoreId);
    return apiJson({ settings: await getSalesProcessEditStatus(db, principal, storeId) });
  } catch (error) {
    return apiError(error);
  }
}

export async function POST(
  request: NextRequest,
  context: RouteContext<"/api/stores/[storeId]/sales-process">,
) {
  try {
    const { storeId: requestedStoreId } = await context.params;
    const { db, principal, storeId } = await merchantRequest(request, requestedStoreId, "write");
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
    return apiJson({ ...result, settings: {
      ...result.settings, id: storeId, storeId, revision: result.settings.settingsRevision,
    } });
  } catch (error) {
    return apiError(error);
  }
}
