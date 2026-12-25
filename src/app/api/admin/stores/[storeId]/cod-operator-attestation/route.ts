import type { NextRequest } from "next/server";
import { database } from "@/db/client";
import { apiJson } from "@/http/api-response";
import { assertSameOrigin, assertSessionCsrf, readJsonObject } from "@/http/request";
import { allowedCodStageTarget } from "@/http/staging-cod-target";
import { AppError, authenticateSession, requirePlatformAdmin, requireFreshPlatformAdmin, lockFounder, lockAdminSession } from "@/modules/identity";
import { publicCodKey, signFounderCod } from "@/modules/staging-cod";
import { SESSION_COOKIE } from "@/shared/cookies";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
type Context = RouteContext<"/api/admin/stores/[storeId]/cod-operator-attestation">;
const deny = () => new AppError("not_found", 404);
const invalid = () => new AppError("invalid_input", 400);

function result(body: unknown, status = 200) {
  const response = apiJson(body, status);
  response.headers.set("Cache-Control", "private, no-store");
  response.headers.set("Referrer-Policy", "no-referrer");
  response.headers.set("X-Robots-Tag", "noindex, nofollow");
  return response;
}
function reject(error: unknown) {
  // Never serialize error messages, details, input, digests, cookies or secrets.
  return error instanceof AppError
    ? result({ error: { code: error.code } }, error.status)
    : result({ error: { code: "invalid_input" } }, 400);
}
function assertRoute(request: NextRequest, storeId: string, method: "GET" | "POST") {
  if (request.method !== method || !allowedCodStageTarget(storeId, request.headers)
    || request.nextUrl.pathname !== `/api/admin/stores/${storeId}/cod-operator-attestation`) throw deny();
}

// Public key discovery only. No session, private signature, manifests, or SQL.
export async function GET(request: NextRequest, { params }: Context) {
  try {
    const { storeId } = await params;
    assertRoute(request, storeId, "GET");
    const q = request.nextUrl.searchParams;
    if (q.size !== 2 || !q.has("challenge") || !q.has("mode") || request.body !== null) throw invalid();
    const challenge = q.get("challenge"), mode = q.get("mode");
    if (!challenge || !/^[a-f0-9]{64}$/.test(challenge) ||
        !["plan-issue", "issue", "plan-revoke", "revoke"].includes(mode ?? "")) throw invalid();
    const { v, key } = publicCodKey(mode, challenge);
    return result({ v, challenge, key });
  } catch (error) { return reject(error); }
}

// No operator credential/SQL here. The browser cannot choose the signer, origin,
// actor or database. Native session + fresh factor are checked again inside locks.
export async function POST(request: NextRequest, { params }: Context) {
  try {
    const { storeId } = await params;
    assertRoute(request, storeId, "POST");
    if (request.nextUrl.search || request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") throw invalid();
    assertSameOrigin(request);
    const db = database();
    const actor = requirePlatformAdmin(await authenticateSession(db, request.cookies.get(SESSION_COOKIE)?.value));
    assertSessionCsrf(request, actor);
    requireFreshPlatformAdmin(actor);
    const body = await readJsonObject(request, 6144);
    if (Object.keys(body).length !== 2 || !Object.hasOwn(body, "request") || !Object.hasOwn(body, "confirmation") ||
       typeof body.confirmation !== "string" || body.confirmation.length > 160) throw invalid();
    const typed = body.confirmation;
    const receipt = await db.transaction(async tx => {
      await lockFounder(tx, actor.userId);
      await lockAdminSession(tx, actor, true);
      // The signer recomputes canonical request + expected confirmation and validates
      // the live scope, challenge shape, manifest, actor and plan digest. Each executor
      // invocation owns its fresh nonce; receipt expiry and DB idempotence are independent.
      return signFounderCod(body.request, actor.userId, typed);
    });
    const { v, issuedAt, expiresAt, signature } = receipt;
    return result({ v, issuedAt, expiresAt, signature });
  } catch (error) { return reject(error); }
}
