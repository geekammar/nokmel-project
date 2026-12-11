import type { NextRequest } from "next/server";
import { database } from "@/db/client";
import { apiError, apiJson } from "@/http/api-response";
import { assertSameOrigin, assertSessionCsrf, readJsonObject } from "@/http/request";
import { authenticateSession, requirePlatformAdmin } from "@/modules/identity";
import { changeDiscoveryProfile, getDiscoveryProfile } from "@/modules/merchant-discovery";
import { SESSION_COOKIE } from "@/shared/cookies";

type Context = RouteContext<"/api/admin/merchants/[profileId]">;

export async function GET(request: NextRequest, { params }: Context) {
  try {
    const { profileId } = await params;
    return apiJson({ profile: await getDiscoveryProfile(database(), request.cookies.get(SESSION_COOKIE)?.value, profileId) });
  } catch (error) {
    return apiError(error);
  }
}

export async function POST(request: NextRequest, { params }: Context) {
  try {
    assertSameOrigin(request);
    const db = database();
    const admin = requirePlatformAdmin(await authenticateSession(db, request.cookies.get(SESSION_COOKIE)?.value));
    assertSessionCsrf(request, admin);
    const { profileId } = await params;
    return apiJson(await changeDiscoveryProfile(db, admin, profileId, await readJsonObject(request)));
  } catch (error) {
    return apiError(error);
  }
}
