import type { NextRequest } from "next/server";
import { apiError, apiJson } from "@/http/api-response";
import {
  correctValueObservation, createValueObservation, retractValueObservation,
} from "@/modules/merchant-discovery";
import { discoveryCommand } from "../../_lib/discovery-command";

type Context = RouteContext<"/api/admin/merchants/[profileId]/observations">;

export async function POST(request: NextRequest, { params }: Context) {
  try {
    const { db, admin, command, payload } = await discoveryCommand(request, ["create", "correct", "retract"]);
    const { profileId } = await params;
    const result = command === "create"
      ? await createValueObservation(db, admin, profileId, payload)
      : command === "correct"
        ? await correctValueObservation(db, admin, profileId, payload)
        : await retractValueObservation(db, admin, profileId, payload);
    return apiJson(result);
  } catch (error) {
    return apiError(error);
  }
}
