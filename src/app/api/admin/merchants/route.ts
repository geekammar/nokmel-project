import type { NextRequest } from "next/server";
import { database } from "@/db/client";
import { apiError, apiJson } from "@/http/api-response";
import { assertSameOrigin, assertSessionCsrf, readJsonObject } from "@/http/request";
import { authenticateSession, requirePlatformAdmin } from "@/modules/identity";
import { createDiscoveryProfile, listDiscoveryProfiles } from "@/modules/merchant-discovery";
import { SESSION_COOKIE } from "@/shared/cookies";

export async function GET(request: NextRequest) {
  try {
    return apiJson(await listDiscoveryProfiles(database(), request.cookies.get(SESSION_COOKIE)?.value, request.nextUrl.searchParams));
  } catch (error) {
    return apiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    assertSameOrigin(request);
    const db = database();
    const admin = requirePlatformAdmin(await authenticateSession(db, request.cookies.get(SESSION_COOKIE)?.value));
    assertSessionCsrf(request, admin);
    const result = await createDiscoveryProfile(db, admin, await readJsonObject(request));
    return apiJson(result, result.replayed ? 200 : 201);
  } catch (error) {
    return apiError(error);
  }
}
