import type { NextRequest } from "next/server";
import { database } from "@/db/client";
import { apiError, apiJson } from "@/http/api-response";
import { assertSameOrigin, assertSessionCsrf, readJsonObject } from "@/http/request";
import { changeStoreControl, getStoreControl } from "@/modules/founder-store-control";
import { AppError, authenticateSession, requireFreshPlatformAdmin, requirePlatformAdmin } from "@/modules/identity";
import { SESSION_COOKIE } from "@/shared/cookies";

type Context = RouteContext<"/api/admin/stores/[storeId]/control">;

export async function GET(request: NextRequest, { params }: Context) {
  try {
    const { storeId } = await params;
    return apiJson({ store: await getStoreControl(database(), request.cookies.get(SESSION_COOKIE)?.value, storeId) });
  } catch (error) {
    return apiError(error);
  }
}

export async function POST(request: NextRequest, { params }: Context) {
  try {
    assertSameOrigin(request);
    const db = database();
    const principal = requirePlatformAdmin(await authenticateSession(db, request.cookies.get(SESSION_COOKIE)?.value));
    assertSessionCsrf(request, principal);
    requireFreshPlatformAdmin(principal);

    const { storeId } = await params;
    const body = await readJsonObject(request, 1024);
    if (Object.keys(body).some((key) => key !== "command" && key !== "expectedRevision" && key !== "operationKey")) {
      throw new AppError("invalid_input", 400);
    }
    return apiJson(await changeStoreControl(db, principal, {
      storeId, command: body.command, expectedRevision: body.expectedRevision, operationKey: body.operationKey,
    }));
  } catch (error) {
    return apiError(error);
  }
}
