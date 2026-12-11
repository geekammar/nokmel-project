import type { NextRequest } from "next/server";
import { database } from "@/db/client";
import { apiError, apiJson } from "@/http/api-response";
import { listUnlinkedDiscoveryStores } from "@/modules/merchant-discovery";
import { SESSION_COOKIE } from "@/shared/cookies";

export async function GET(request: NextRequest) {
  try {
    return apiJson(await listUnlinkedDiscoveryStores(database(), request.cookies.get(SESSION_COOKIE)?.value, request.nextUrl.searchParams));
  } catch (error) {
    return apiError(error);
  }
}
