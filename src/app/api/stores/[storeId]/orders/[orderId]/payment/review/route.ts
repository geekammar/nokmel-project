import type { NextRequest } from "next/server";
import { apiError, apiJson } from "@/http/api-response";
import { merchantRequest } from "@/http/merchant-request";
import { readJsonObject } from "@/http/request";
import { reviewManualPayment } from "@/modules/payments";

export async function POST(
  request: NextRequest,
  context: RouteContext<"/api/stores/[storeId]/orders/[orderId]/payment/review">,
) {
  try {
    const { storeId, orderId } = await context.params;
    const { db, principal } = await merchantRequest(request, storeId, "write");
    const body = await readJsonObject(request);
    const review = await reviewManualPayment(db, principal, {
      storeId,
      orderId,
      evidenceId: body.evidenceId,
      decision: body.decision,
      reason: body.reason,
      source: "merchant_dashboard",
      expectedVersion: body.expectedVersion,
      operationKey: body.operationKey,
    });
    return apiJson({ review });
  } catch (error) {
    return apiError(error);
  }
}
