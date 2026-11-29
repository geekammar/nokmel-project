import type { NextRequest } from "next/server";
import { apiError, apiJson } from "@/http/api-response";
import { merchantRequest } from "@/http/merchant-request";
import { readJsonObject } from "@/http/request";
import { publishProduct } from "@/modules/catalog";

export async function POST(
  request: NextRequest,
  context: RouteContext<"/api/stores/[storeId]/products/[productId]/publish">,
) {
  try {
    const { storeId, productId } = await context.params;
    const { db, principal } = await merchantRequest(request, storeId, "write");
    const body = await readJsonObject(request);
    const product = await publishProduct(db, principal, {
      storeId,
      productId,
      expectedRevision: body.expectedRevision,
      operationKey: body.operationKey,
    });
    return apiJson({ product });
  } catch (error) {
    return apiError(error);
  }
}
