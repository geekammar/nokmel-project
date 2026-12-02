import type { NextRequest } from "next/server";
import { database } from "@/db/client";
import { apiError, apiJson } from "@/http/api-response";
import { authenticateSession } from "@/modules/identity";
import { getNotificationDeliveryOverview } from "@/modules/notifications";
import { SESSION_COOKIE } from "@/shared/cookies";

export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  context: RouteContext<"/api/stores/[storeId]/notifications">,
) {
  try {
    const db = database();
    const principal = await authenticateSession(db, request.cookies.get(SESSION_COOKIE)?.value);
    const { storeId } = await context.params;
    const overview = await getNotificationDeliveryOverview(db, principal, storeId);
    return apiJson({ overview });
  } catch (error) {
    return apiError(error);
  }
}
