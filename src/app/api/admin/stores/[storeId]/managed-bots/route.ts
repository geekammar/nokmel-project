import type { NextRequest } from "next/server";
import { database } from "@/db/client";
import { apiError, apiJson } from "@/http/api-response";
import { assertSameOrigin, assertSessionCsrf, readJsonObject } from "@/http/request";
import { changeManagedBotEnrollment, getManagedBotEnrollment } from "@/modules/managed-bot-enrollment";
import { AppError, authenticateSession, requireFreshPlatformAdmin, requirePlatformAdmin } from "@/modules/identity";
import { SESSION_COOKIE } from "@/shared/cookies";

type Context = RouteContext<"/api/admin/stores/[storeId]/managed-bots">;

export async function GET(request: NextRequest, { params }: Context) {
  try {
    const { storeId } = await params;
    return apiJson({ enrollment: await getManagedBotEnrollment(database(), request.cookies.get(SESSION_COOKIE)?.value, storeId) });
  } catch (error) { return apiError(error); }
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
    if (Object.keys(body).some((key) => key !== "command" && key !== "operationKey")) throw new AppError("invalid_input", 400);
    return apiJson({ enrollment: await changeManagedBotEnrollment(db, principal, { storeId, command: body.command, operationKey: body.operationKey }) });
  } catch (error) { return apiError(error); }
}
