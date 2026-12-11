import type { NextRequest } from "next/server";
import { database } from "@/db/client";
import { apiError, apiJson } from "@/http/api-response";
import {
  correctValueObservation, createValueObservation, retractValueObservation, listValueObservations, getDiscoveryStoreLabels,
} from "@/modules/merchant-discovery";
import { SESSION_COOKIE } from "@/shared/cookies";
import { discoveryCommand } from "../../_lib/discovery-command";

type Context = RouteContext<"/api/admin/merchants/[profileId]/observations">;

export async function GET(request: NextRequest, { params }: Context) {
  try {
    const { profileId } = await params;
    const db = database();
    const token = request.cookies.get(SESSION_COOKIE)?.value;
    const page = await listValueObservations(db, token, profileId, {
      effectiveOnly: true, limit: 20, cursor: request.nextUrl.searchParams.get("cursor") ?? undefined,
    }, {});
    const ids = [...new Set(page.items.flatMap(({ storeId }) => storeId ? [storeId] : []))];
    const stores = ids.length ? await getDiscoveryStoreLabels(db, token, ids) : [];
    const labels = new Map(stores.map(({ id, name }) => [id, name]));
    const items = page.items.map(({ id, metric, unit, phase, numericValue, observedAt, storeId }) => ({
      id, metric, unit, phase, numericValue, observedAt, storeId, storeName: storeId ? labels.get(storeId) : null,
    }));
    return apiJson({ items, nextCursor: page.nextCursor });
  } catch (error) {
    return apiError(error);
  }
}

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
