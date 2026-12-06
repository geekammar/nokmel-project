import type { NextRequest } from "next/server";
import { apiError, apiJson } from "@/http/api-response";
import { merchantRequest } from "@/http/merchant-request";
import { readJsonObject } from "@/http/request";
import { updateConversationPairing } from "@/modules/channels";

export async function POST(
  request: NextRequest,
  context: RouteContext<"/api/stores/[storeId]/conversations/telegram-pairing">,
) {
  try {
    const params = await context.params;
    const { db, principal, storeId } = await merchantRequest(request, params.storeId, "write");
    const body = await readJsonObject(request, 4096);
    return apiJson(await updateConversationPairing(db, { storeId, ownerUserId: principal.userId, body }));
  } catch (error) {
    return apiError(error);
  }
}
