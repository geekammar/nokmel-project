import type { NextRequest } from "next/server";
import { database } from "@/db/client";
import { AppError, assertUuid, authenticateSession, requireMerchantWorkspaceAccess } from "@/modules/identity";
import { conversationsEnabled, getConversation } from "@/modules/conversations";
import { SESSION_COOKIE } from "@/shared/cookies";

export const dynamic = "force-dynamic";

/** A status-only, same-origin recheck. No private RSC, data payload or side effect. */
async function verifyMerchantAccess(request: NextRequest) {
  const headers = { "Cache-Control": "private, no-store, max-age=0", Vary: "Cookie" };
  try {
    const db = database();
    const principal = await authenticateSession(db, request.cookies.get(SESSION_COOKIE)?.value);
    if (!principal) return new Response(null, { status: 403, headers });
    const requestedStore = request.nextUrl.searchParams.get("storeId");
    if (requestedStore !== null) {
      const storeId = assertUuid(requestedStore, "storeId");
      await requireMerchantWorkspaceAccess(db, principal, storeId, "read");
      if (request.nextUrl.searchParams.get("scope") === "conversations") {
        if (!conversationsEnabled(storeId)) return new Response(null, { status: 403, headers });
        const threadId = request.nextUrl.searchParams.get("threadId");
        if (threadId !== null) {
          await getConversation(db, { storeId, actor: { kind: "dashboard", principal }, conversationId: assertUuid(threadId, "threadId") });
        }
      }
    }
    return new Response(null, { status: 204, headers });
  } catch (error) {
    return new Response(null, { status: error instanceof AppError ? (error.status === 404 ? 403 : error.status) : 500, headers });
  }
}

// GET and HEAD must have identical semantics: edge proxies can translate a
// HEAD to GET, and already-open merchant documents still use HEAD. Neither
// method is cacheable or returns an identity, store, or conversation payload.
export async function GET(request: NextRequest) {
  return verifyMerchantAccess(request);
}

export async function HEAD(request: NextRequest) {
  return verifyMerchantAccess(request);
}
