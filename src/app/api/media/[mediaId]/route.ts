import { NextResponse, type NextRequest } from "next/server";
import { database } from "@/db/client";
import { apiError } from "@/http/api-response";
import { authenticateSession } from "@/modules/identity";
import { readMediaForViewer } from "@/modules/media";
import { SESSION_COOKIE } from "@/shared/cookies";

export async function GET(
  request: NextRequest,
  context: RouteContext<"/api/media/[mediaId]">,
) {
  try {
    const db = database();
    const principal = await authenticateSession(db, request.cookies.get(SESSION_COOKIE)?.value);
    const { mediaId } = await context.params;
    const media = await readMediaForViewer(db, principal, mediaId);
    return new NextResponse(new Uint8Array(media.bytes), {
      headers: {
        "Content-Type": media.contentType,
        "Content-Length": String(media.byteSize),
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    return apiError(error);
  }
}
