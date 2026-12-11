import "server-only";

import type { NextRequest } from "next/server";
import { database } from "@/db/client";
import type { Database } from "@/db/types";
import { assertSameOrigin, assertSessionCsrf, readJsonObject } from "@/http/request";
import { AppError, authenticateSession, requirePlatformAdmin } from "@/modules/identity";
import { SESSION_COOKIE } from "@/shared/cookies";

/**
 * Shared boundary for the Founder discovery command adapters. The actor comes
 * from the request session; the command allowlist is fixed by each caller.
 */
export async function discoveryCommand(
  request: NextRequest,
  allowed: readonly string[],
): Promise<{ db: Database; admin: NonNullable<Awaited<ReturnType<typeof authenticateSession>>>; command: string; payload: Record<string, unknown> }> {
  assertSameOrigin(request);
  const db = database();
  const admin = requirePlatformAdmin(
    await authenticateSession(db, request.cookies.get(SESSION_COOKIE)?.value),
  );
  assertSessionCsrf(request, admin);
  const body = await readJsonObject(request);
  const command = body.command;
  if (typeof command !== "string" || !allowed.includes(command)) {
    throw new AppError("invalid_input", 400, { field: "command" });
  }
  const payload = { ...body };
  delete payload.command;
  if (command === "create" && !Object.hasOwn(payload, "expectedStoreId")) {
    throw new AppError("invalid_input", 400, { field: "expectedStoreId" });
  }
  return { db, admin, command, payload };
}
