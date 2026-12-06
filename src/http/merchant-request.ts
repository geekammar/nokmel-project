import type { NextRequest } from "next/server";
import { database } from "@/db/client";
import {
  AppError,
  assertUuid,
  authenticateSession,
  requireMerchantWorkspaceAccess,
  type MerchantAccess,
  type Principal,
} from "@/modules/identity";
import { SESSION_COOKIE } from "@/shared/cookies";
import { assertSameOrigin, assertSessionCsrf } from "./request";

export async function merchantRequest(
  request: NextRequest,
  storeIdValue: unknown,
  mode: "read" | "write",
): Promise<{
  db: ReturnType<typeof database>;
  principal: Principal;
  access: MerchantAccess;
  storeId: string;
}> {
  assertSameOrigin(request);
  const db = database();
  const principal = await authenticateSession(db, request.cookies.get(SESSION_COOKIE)?.value);
  if (!principal) throw new AppError("forbidden", 403);
  assertSessionCsrf(request, principal);
  const storeId = assertUuid(storeIdValue, "storeId");
  const access = await requireMerchantWorkspaceAccess(db, principal, storeId, mode);
  return { db, principal, access, storeId };
}

/**
 * Authenticated, store-scoped read for browser GET requests. GETs do not carry
 * an Origin/CSRF header in normal navigation or fetch calls; every mutation
 * still goes through merchantRequest with both checks above.
 */
export async function merchantReadRequest(
  request: NextRequest,
  storeIdValue: unknown,
): Promise<{
  db: ReturnType<typeof database>;
  principal: Principal;
  access: MerchantAccess;
  storeId: string;
}> {
  const db = database();
  const principal = await authenticateSession(db, request.cookies.get(SESSION_COOKIE)?.value);
  if (!principal) throw new AppError("forbidden", 403);
  const storeId = assertUuid(storeIdValue, "storeId");
  const access = await requireMerchantWorkspaceAccess(db, principal, storeId, "read");
  return { db, principal, access, storeId };
}
