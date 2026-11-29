import type { NextRequest } from "next/server";
import { apiError, apiJson } from "@/http/api-response";
import { merchantRequest } from "@/http/merchant-request";
import { readJsonObject } from "@/http/request";
import { MEDIA_BASE64_MAX_LENGTH, uploadMedia } from "@/modules/media";

export async function POST(
  request: NextRequest,
  context: RouteContext<"/api/stores/[storeId]/media">,
) {
  try {
    const { storeId } = await context.params;
    const { db, principal } = await merchantRequest(request, storeId, "write");
    const body = await readJsonObject(request, MEDIA_BASE64_MAX_LENGTH + 4_096);
    const media = await uploadMedia(db, principal, {
      storeId,
      kind: body.kind,
      contentType: body.contentType,
      filename: body.filename,
      dataBase64: body.dataBase64,
      operationKey: body.operationKey,
    });
    return apiJson({ media }, media.replayed ? 200 : 201);
  } catch (error) {
    return apiError(error);
  }
}
