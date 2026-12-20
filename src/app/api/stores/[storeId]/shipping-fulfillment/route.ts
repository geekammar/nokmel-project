import type { NextRequest } from "next/server";
import { apiError, apiJson } from "@/http/api-response";
import { merchantReadRequest, merchantRequest } from "@/http/merchant-request";
import { readJsonObject } from "@/http/request";
import { getEditableSettingsRevision, updateShippingFulfillmentSettings } from "@/modules/stores";

export async function GET(
  request: NextRequest,
  context: RouteContext<"/api/stores/[storeId]/shipping-fulfillment">,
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
  context: RouteContext<"/api/stores/[storeId]/shipping-fulfillment">,
) {
  try {
    const { storeId } = await context.params;
    const { db, principal, access } = await merchantRequest(request, storeId, "write");
    const body = await readJsonObject(request);
    const settings = await updateShippingFulfillmentSettings(db, principal, {
      storeId,
      fulfillmentMethod: body.fulfillmentMethod,
      pickupInstructionsAr: body.pickupInstructionsAr,
      pickupInstructionsEn: body.pickupInstructionsEn,
      pickupCustomerNameRequirement: body.pickupCustomerNameRequirement,
      pickupCustomerPhoneRequirement: body.pickupCustomerPhoneRequirement,
      pricingMode: body.pricingMode,
      fixedFeeMinor: body.fixedFeeMinor,
      replaceDefaultGroup: body.replaceDefaultGroup,
      otherAreaPolicy: body.otherAreaPolicy,
      defaultGroupId: body.defaultGroupId,
      expectedRevision: body.expectedRevision,
      operationKey: body.operationKey,
    });
    return apiJson({
      ...settings,
      settings: { ...settings.settings, id: access.storeId, storeId: access.storeId, revision: settings.settings.settingsRevision },
    });
  } catch (error) {
    return apiError(error);
  }
}
