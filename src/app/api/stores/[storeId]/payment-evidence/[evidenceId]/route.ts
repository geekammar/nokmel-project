import { NextResponse, type NextRequest } from "next/server";
import { database } from "@/db/client";
import { apiError } from "@/http/api-response";
import { authenticateSession } from "@/modules/identity";
import { readPaymentEvidenceForMerchant } from "@/modules/payments";
import { SESSION_COOKIE } from "@/shared/cookies";

export async function GET(
  request: NextRequest,
  context: RouteContext<"/api/stores/[storeId]/payment-evidence/[evidenceId]">,
) {
  try {
    const db = database();
    const principal = await authenticateSession(db, request.cookies.get(SESSION_COOKIE)?.value);
    const { storeId, evidenceId } = await context.params;
    const media = await readPaymentEvidenceForMerchant(db, principal, storeId, evidenceId);
    return new NextResponse(new Uint8Array(media.bytes), {
      headers: {
        "Content-Type": media.contentType,
        "Content-Length": String(media.byteSize),
        "Cache-Control": "private, no-store",
        "Content-Disposition": "inline",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    return apiError(error);
  }
}
