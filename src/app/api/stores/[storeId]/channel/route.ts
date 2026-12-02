import type { NextRequest } from "next/server";
import { database } from "@/db/client";
import { apiError, apiJson } from "@/http/api-response";
import { authenticateSession } from "@/modules/identity";
import { getTelegramChannelStatus } from "@/modules/channels";
import { SESSION_COOKIE } from "@/shared/cookies";

export async function GET(
  request: NextRequest,
  context: RouteContext<"/api/stores/[storeId]/channel">,
) {
  try {
    const db = database();
    const principal = await authenticateSession(db, request.cookies.get(SESSION_COOKIE)?.value);
    const { storeId } = await context.params;
    const status = await getTelegramChannelStatus(db, principal, storeId);
    return apiJson({ status });
  } catch (error) {
    return apiError(error);
  }
}
