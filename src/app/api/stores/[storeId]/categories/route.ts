import type { NextRequest } from "next/server";
import { apiError, apiJson } from "@/http/api-response";
import { merchantRequest } from "@/http/merchant-request";
import { readJsonObject } from "@/http/request";
import { createCategory } from "@/modules/catalog";

export async function POST(
  request: NextRequest,
  context: RouteContext<"/api/stores/[storeId]/categories">,
) {
  try {
    const { storeId } = await context.params;
    const { db, principal } = await merchantRequest(request, storeId, "write");
    const body = await readJsonObject(request);
    const category = await createCategory(db, principal, {
      storeId,
      slug: body.slug,
      nameAr: body.nameAr,
      nameEn: body.nameEn,
      enabled: body.enabled,
      operationKey: body.operationKey,
    });
    return apiJson({ category }, category.replayed ? 200 : 201);
  } catch (error) {
    return apiError(error);
  }
}
