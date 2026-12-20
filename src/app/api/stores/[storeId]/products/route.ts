import type { NextRequest } from "next/server";
import { apiError, apiJson } from "@/http/api-response";
import { merchantRequest } from "@/http/merchant-request";
import { readJsonObject } from "@/http/request";
import { createProduct } from "@/modules/catalog";

export async function POST(
  request: NextRequest,
  context: RouteContext<"/api/stores/[storeId]/products">,
) {
  try {
    const { storeId } = await context.params;
    const { db, principal } = await merchantRequest(request, storeId, "write");
    const body = await readJsonObject(request);
    const product = await createProduct(db, principal, {
      storeId,
      categoryId: body.categoryId,
      slug: body.slug,
      name: body.name,
      nameLocale: body.nameLocale,
      description: body.description,
      descriptionLocale: body.descriptionLocale,
      nameAr: body.nameAr,
      nameEn: body.nameEn,
      descriptionAr: body.descriptionAr,
      descriptionEn: body.descriptionEn,
      priceMinor: body.priceMinor,
      onHand: body.onHand,
      saleEnabled: body.saleEnabled,
      featuredOffer: body.featuredOffer,
      imageMediaId: body.imageMediaId,
      imageMediaIds: body.imageMediaIds,
      operationKey: body.operationKey,
    });
    return apiJson({ product }, product.replayed ? 200 : 201);
  } catch (error) {
    return apiError(error);
  }
}
