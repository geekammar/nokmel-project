import type { NextRequest } from "next/server";
import { apiError, apiJson } from "@/http/api-response";
import { merchantRequest } from "@/http/merchant-request";
import { readJsonObject } from "@/http/request";
import { conversationsEnabled, getConversation, setConversationStatus } from "@/modules/conversations";
import { AppError } from "@/modules/identity";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: RouteContext<"/api/stores/[storeId]/conversations/[conversationId]/status">,
) {
  try {
    const { storeId, conversationId } = await context.params;
    const { db, principal } = await merchantRequest(request, storeId, "write");
    if (!conversationsEnabled(storeId)) throw new AppError("not_found", 404);
    const body = await readJsonObject(request, 4_096);
    if (body.action !== "close" && body.action !== "reopen") {
      throw new AppError("invalid_input", 400, { field: "action" });
    }
    const actor = { kind: "dashboard" as const, principal };
    const result = await setConversationStatus(db, {
      storeId,
      actor,
      conversationId,
      action: body.action,
      expectedVersion: typeof body.expectedVersion === "number" ? body.expectedVersion : Number.NaN,
    });
    const conversation = await getConversation(db, { storeId, actor, conversationId });
    return apiJson({ status: result.status, version: result.version, conversation });
  } catch (error) {
    return apiError(error);
  }
}
