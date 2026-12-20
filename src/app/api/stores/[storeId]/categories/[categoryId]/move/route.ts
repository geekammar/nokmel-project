import type { NextRequest } from "next/server";
import { apiError, apiJson } from "@/http/api-response";
import { merchantRequest } from "@/http/merchant-request";
import { readJsonObject } from "@/http/request";
import { moveCategory } from "@/modules/catalog";

export async function POST(request: NextRequest,
  context: RouteContext<"/api/stores/[storeId]/categories/[categoryId]/move">) {
  try {
    const { storeId, categoryId } = await context.params;
    const { db, principal } = await merchantRequest(request, storeId, "write");
    const body = await readJsonObject(request);
    return apiJson(await moveCategory(db, principal, {
      storeId, categoryId, direction: body.direction, neighborId: body.neighborId, operationKey: body.operationKey,
    }));
  } catch (error) {
    return apiError(error);
  }
}
