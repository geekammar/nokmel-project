import type { NextRequest } from "next/server";
import { apiError, apiJson } from "@/http/api-response";
import { merchantRequest } from "@/http/merchant-request";
import { readJsonObject } from "@/http/request";
import { AppError } from "@/modules/identity";
import { MEDIA_BASE64_MAX_LENGTH, mediaUploadsEnabled, uploadMedia, usesStagingMediaPolicy } from "@/modules/media";

export async function POST(
  request: NextRequest,
  context: RouteContext<"/api/stores/[storeId]/media">,
) {
  try {
    const { storeId } = await context.params;
    const { db, principal, storeId: authorizedStoreId } = await merchantRequest(request, storeId, "write");
    if ((usesStagingMediaPolicy() || process.env.NOKMEL_DEPLOYMENT_ENV === "production") && !mediaUploadsEnabled(authorizedStoreId)) {
      // Authenticate and enforce CSRF first; never parse a large upload for an out-of-scope store.
      throw new AppError("upload_disabled", 503);
    }
    const body = await readJsonObject(request, MEDIA_BASE64_MAX_LENGTH + 4_096);
    const media = await uploadMedia(db, principal, {
      storeId: authorizedStoreId,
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
