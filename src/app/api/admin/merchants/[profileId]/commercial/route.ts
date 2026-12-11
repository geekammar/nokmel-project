import type { NextRequest } from "next/server";
import { database } from "@/db/client";
import { apiError, apiJson } from "@/http/api-response";
import {
  correctCommercialEvidence, recordCommercialOffer, recordCommercialPayment, recordCommercialRenewal,
  recordCommercialResponse, retractCommercialEvidence, listCommercialEvidence, getDiscoveryProfile,
} from "@/modules/merchant-discovery";
import { SESSION_COOKIE } from "@/shared/cookies";
import { AppError } from "@/modules/identity";
import { discoveryCommand } from "../../_lib/discovery-command";

type Context = RouteContext<"/api/admin/merchants/[profileId]/commercial">;

const commands = ["offer", "response", "payment", "renewal", "correct", "retract"] as const;

export async function GET(request: NextRequest, { params }: Context) {
  try {
    const { profileId } = await params;
    const db = database();
    const token = request.cookies.get(SESSION_COOKIE)?.value;
    const profile = await getDiscoveryProfile(db, token, profileId);
    const page = await listCommercialEvidence(db, token, profileId, {
      recordType: "offer", effectiveOnly: true, limit: 20,
      cursor: request.nextUrl.searchParams.get("cursor") ?? undefined,
    }, { storeId: profile.storeId });
    const items = page.items.map(({ id, amountMinor, currency, billingInterval, observedAt, offerTerms }) =>
      ({ id, amountMinor, currency, billingInterval, observedAt, offerTerms }));
    const { storeId, storeName, revision, archivedAt } = profile;
    return apiJson({ items, nextCursor: page.nextCursor, revision, scope: { storeId, storeName, revision, archivedAt } });
  } catch (error) {
    return apiError(error);
  }
}

export async function POST(request: NextRequest, { params }: Context) {
  try {
    const { db, admin, command, payload } = await discoveryCommand(request, commands);
    if (payload.expectedRevision === undefined) throw new AppError("invalid_input", 400, { field: "expectedRevision" });
    const { profileId } = await params;
    const result = command === "offer"
      ? await recordCommercialOffer(db, admin, profileId, payload)
      : command === "response"
        ? await recordCommercialResponse(db, admin, profileId, payload)
        : command === "payment"
          ? await recordCommercialPayment(db, admin, profileId, payload)
          : command === "renewal"
            ? await recordCommercialRenewal(db, admin, profileId, payload)
            : command === "correct"
              ? await correctCommercialEvidence(db, admin, profileId, payload)
              : await retractCommercialEvidence(db, admin, profileId, payload);
    return apiJson(result);
  } catch (error) {
    return apiError(error);
  }
}
