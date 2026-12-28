import type { NextRequest } from "next/server";
import { database } from "@/db/client";
import { apiError, apiJson } from "@/http/api-response";
import { assertPreauthCsrf, assertSameOrigin, clientIpHash, readJsonObject } from "@/http/request";
import {
  AppError,
  INVITATION_THROTTLE,
  takeThrottleSlot,
  throttleKey,
} from "@/modules/identity";
import { inspectInvitation } from "@/modules/stores";

export async function POST(request: NextRequest) {
  try {
    assertSameOrigin(request);
    assertPreauthCsrf(request);
    const db = database();
    const slot = await takeThrottleSlot(
      db,
      throttleKey("invitation.public", clientIpHash(request)),
      INVITATION_THROTTLE,
    );
    if (!slot.allowed) {
      throw new AppError("rate_limited", 429, { retryAfterSeconds: slot.retryAfterSeconds });
    }

    const body = await readJsonObject(request);
    const invitation = await inspectInvitation(db, body.token);
    return apiJson({
      storeName: invitation.storeName,
      email: invitation.email,
      role: invitation.role,
      expiresAt: invitation.expiresAt.toISOString(),
      accountExists: invitation.accountExists,
      ...(invitation.selfSetup ? { selfSetup: true } : {}),
      ...(invitation.linkOnly ? { linkOnly: true } : {}),
    });
  } catch (error) {
    return apiError(error);
  }
}
