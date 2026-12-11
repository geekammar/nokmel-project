import type { NextRequest } from "next/server";
import { apiError, apiJson } from "@/http/api-response";
import {
  correctCommercialEvidence, recordCommercialOffer, recordCommercialPayment, recordCommercialRenewal,
  recordCommercialResponse, retractCommercialEvidence,
} from "@/modules/merchant-discovery";
import { discoveryCommand } from "../../_lib/discovery-command";

type Context = RouteContext<"/api/admin/merchants/[profileId]/commercial">;

const commands = ["offer", "response", "payment", "renewal", "correct", "retract"] as const;

export async function POST(request: NextRequest, { params }: Context) {
  try {
    const { db, admin, command, payload } = await discoveryCommand(request, commands);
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
