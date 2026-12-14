import type { NextRequest } from "next/server";
import { apiError, apiJson } from "@/http/api-response";
import { merchantRequest } from "@/http/merchant-request";
import { readJsonObject } from "@/http/request";
import { setOtherAreaShippingFee } from "@/modules/stores";

export async function POST(
  request: NextRequest,
  context: RouteContext<"/api/stores/[storeId]/shipping/other-area">,
) {
  try {
    const { storeId } = await context.params;
    const { db, principal } = await merchantRequest(request, storeId, "write");
    const body = await readJsonObject(request);
    const updated = await setOtherAreaShippingFee(db, principal, {
      storeId,
      feeMinor: body.feeMinor === undefined ? null : body.feeMinor,
      operationKey: body.operationKey,
    });
    return apiJson({ otherArea: updated }, updated.replayed ? 200 : 201);
  } catch (error) {
    return apiError(error);
  }
}
