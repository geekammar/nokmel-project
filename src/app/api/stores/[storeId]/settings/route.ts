import type { NextRequest } from "next/server";
import { apiError, apiJson } from "@/http/api-response";
import { merchantReadRequest, merchantRequest } from "@/http/merchant-request";
import { readJsonObject } from "@/http/request";
import {
  assertNoLegacyShippingFields,
  getEditableSettingsRevision,
  LEGACY_SETTINGS_SHIPPING_FIELDS,
  updateStoreSettings,
} from "@/modules/stores";

export async function GET(
  request: NextRequest,
  context: RouteContext<"/api/stores/[storeId]/settings">,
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
  context: RouteContext<"/api/stores/[storeId]/settings">,
) {
  try {
    const { storeId } = await context.params;
    const { db, principal } = await merchantRequest(request, storeId, "write");
    const body = await readJsonObject(request);
    // Fail closed before any mutation: an older storefront page still sends
    // the removed shipping-pricing fields; applying the rest of the request
    // would falsely claim success for a shipping change that never happened.
    assertNoLegacyShippingFields(body, LEGACY_SETTINGS_SHIPPING_FIELDS);
    const settings = await updateStoreSettings(db, principal, {
      storeId,
      nameAr: body.nameAr,
      nameEn: body.nameEn,
      greetingAr: body.greetingAr,
      greetingEn: body.greetingEn,
      supportPhone: body.supportPhone,
      inquiryRecipient: body.inquiryRecipient,
      hiddenStorefrontEntries: body.hiddenStorefrontEntries,
      storefrontOrder: body.storefrontOrder,
      storefrontLabelOverrides: body.storefrontLabelOverrides,
      automaticDeliveryDefault: body.automaticDeliveryDefault,
      categoryLayout: body.categoryLayout,
      telegramStorefrontMode: body.telegramStorefrontMode,
      defaultLocale: body.defaultLocale,
      currency: body.currency,
      coverMediaId: body.coverMediaId,
      expectedRevision: body.expectedRevision,
      operationKey: body.operationKey,
    });
    return apiJson({ settings: { ...settings, storeId: settings.id, revision: settings.settingsRevision } });
  } catch (error) {
    return apiError(error);
  }
}
