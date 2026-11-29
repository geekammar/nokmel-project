import type { NextRequest } from "next/server";
import { apiError, apiJson } from "@/http/api-response";
import { merchantRequest } from "@/http/merchant-request";
import { readJsonObject } from "@/http/request";
import { executeOrderCommand } from "@/modules/orders";

export async function POST(
  request: NextRequest,
  context: RouteContext<"/api/stores/[storeId]/orders/[orderId]/commands">,
) {
  try {
    const { storeId, orderId } = await context.params;
    const { db, principal } = await merchantRequest(request, storeId, "write");
    const body = await readJsonObject(request);
    const result = await executeOrderCommand(db, principal, {
      storeId,
      orderId,
      source: "merchant_dashboard",
      operationKey: body.operationKey,
      expectedVersion: body.expectedVersion,
      command: body.command,
      carrier: body.carrier,
      trackingNumber: body.trackingNumber,
      reason: body.reason,
      note: body.note,
      addressText: body.addressText,
    });
    return apiJson({ order: result.order, replayed: result.replayed });
  } catch (error) {
    return apiError(error);
  }
}
