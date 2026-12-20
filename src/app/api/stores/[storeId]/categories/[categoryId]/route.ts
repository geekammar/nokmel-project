import type { NextRequest } from "next/server";
import { apiError, apiJson } from "@/http/api-response";
import { merchantReadRequest, merchantRequest } from "@/http/merchant-request";
import { readJsonObject } from "@/http/request";
import { getCategoryEditStatus, updateCategory } from "@/modules/catalog";

export async function GET(
  request: NextRequest,
  context: RouteContext<"/api/stores/[storeId]/categories/[categoryId]">,
) {
  try {
    const { storeId, categoryId } = await context.params;
    const { db, principal } = await merchantReadRequest(request, storeId);
    const category = await getCategoryEditStatus(db, principal, storeId, categoryId);
    return apiJson({ category });
  } catch (error) {
    return apiError(error);
  }
}

export async function POST(
  request: NextRequest,
  context: RouteContext<"/api/stores/[storeId]/categories/[categoryId]">,
) {
  try {
    const { storeId, categoryId } = await context.params;
    const { db, principal } = await merchantRequest(request, storeId, "write");
    const body = await readJsonObject(request);
    const category = await updateCategory(db, principal, {
      storeId,
      categoryId,
      slug: body.slug,
      nameAr: body.nameAr,
      nameEn: body.nameEn,
      enabled: body.enabled,
      expectedRevision: body.expectedRevision,
      operationKey: body.operationKey,
    });
    return apiJson({ category });
  } catch (error) {
    return apiError(error);
  }
}
