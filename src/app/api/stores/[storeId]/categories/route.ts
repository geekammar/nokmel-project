import type { NextRequest } from "next/server";
import { apiError, apiJson } from "@/http/api-response";
import { merchantReadRequest, merchantRequest } from "@/http/merchant-request";
import { readJsonObject } from "@/http/request";
import { createCategory, getCategoryCreationReceipt } from "@/modules/catalog";
import { CATEGORY_CREATE_EXPECTED_HEADER, CATEGORY_CREATE_RECEIPT_HEADER } from "@/shared/category-create-recovery";

export async function GET(
  request: NextRequest,
  context: RouteContext<"/api/stores/[storeId]/categories">,
) {
  try {
    const { storeId } = await context.params;
    const { db, principal } = await merchantReadRequest(request, storeId);
    const category = await getCategoryCreationReceipt(
      db, principal, storeId, request.headers.get(CATEGORY_CREATE_RECEIPT_HEADER),
      request.headers.get(CATEGORY_CREATE_EXPECTED_HEADER) ?? undefined,
    );
    return apiJson({ category });
  } catch (error) {
    return apiError(error);
  }
}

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
