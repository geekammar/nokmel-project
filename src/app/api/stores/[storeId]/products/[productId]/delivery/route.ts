import type { NextRequest } from "next/server";
import { apiError, apiJson } from "@/http/api-response";
import { merchantRequest } from "@/http/merchant-request";
import { readJsonObject } from "@/http/request";
import { saveProductDelivery } from "@/modules/catalog";
import { DELIVERY_FILE_MAX_BYTES } from "@/shared/product-delivery";

export async function POST(request: NextRequest, context: RouteContext<"/api/stores/[storeId]/products/[productId]/delivery">) {
  try {
    const { storeId, productId } = await context.params;
    const { db, principal } = await merchantRequest(request, storeId, "write");
    const body = await readJsonObject(request, Math.ceil(DELIVERY_FILE_MAX_BYTES / 3) * 4 + 16_384);
    return apiJson({ settings: await saveProductDelivery(db, principal, storeId, productId, body) });
  } catch (error) {
    return apiError(error);
  }
}
