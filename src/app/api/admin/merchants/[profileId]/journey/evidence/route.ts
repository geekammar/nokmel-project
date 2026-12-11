import type { NextRequest } from "next/server";
import { apiError, apiJson } from "@/http/api-response";
import {
  correctManualJourneyEvidence, recordManualJourneyEvidence, retractManualJourneyEvidence,
} from "@/modules/merchant-discovery";
import { discoveryCommand } from "../../../_lib/discovery-command";

type Context = RouteContext<"/api/admin/merchants/[profileId]/journey/evidence">;

export async function POST(request: NextRequest, { params }: Context) {
  try {
    const { db, admin, command, payload } = await discoveryCommand(request, ["create", "correct", "retract"]);
    const { profileId } = await params;
    const result = command === "create"
      ? await recordManualJourneyEvidence(db, admin, profileId, payload)
      : command === "correct"
        ? await correctManualJourneyEvidence(db, admin, profileId, payload)
        : await retractManualJourneyEvidence(db, admin, profileId, payload);
    return apiJson(result);
  } catch (error) {
    return apiError(error);
  }
}
