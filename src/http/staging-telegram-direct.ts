import type { NextRequest } from "next/server";
import { AppError } from "@/modules/identity";
import { acceptsStagingTelegramDirectCandidate, requestsDirectStagingTelegram } from "@/shared/staging-managed";
import { productionEdgeAllowed, requiresProductionEdge } from "./production-edge";
import { evaluateRoutePolicy } from "./route-policy";
import { readBoundedBody } from "./request";

// Small process-local backpressure, not a distributed or IP-based limiter.
const MAX_IN_FLIGHT = 4;
let inFlight = 0;

/** Recheck admission at the route boundary and hold a slot until work ends. */
export function acquireDirectTelegramSlot(request: NextRequest): () => void {
  const production = requiresProductionEdge();
  if (!production && !requestsDirectStagingTelegram()) return () => {};
  if (production && !productionEdgeAllowed({ pathname: request.nextUrl.pathname, search: request.nextUrl.search, method: request.method, headers: request.headers })) throw new AppError("not_found", 404);
  if (!production && (!evaluateRoutePolicy({
    pathname: request.nextUrl.pathname,
    enforceCanonicalHost: true,
    hostHeader: request.headers.get("host"),
    forwardedHost: request.headers.get("x-forwarded-host"),
    forwardedProto: request.headers.get("x-forwarded-proto"),
  }).allowed || request.headers.get("x-forwarded-proto") !== "https" ||
    !acceptsStagingTelegramDirectCandidate(request.nextUrl.pathname, request.method, request.nextUrl.search,
      request.headers.get("x-telegram-bot-api-secret-token")))) throw new AppError("not_found", 404);
  if (inFlight >= MAX_IN_FLIGHT) throw new AppError("conflict", 503, { retryAfterSeconds: 2 });
  inFlight++;
  let released = false;
  return () => {
    if (!released) { released = true; inFlight--; }
  };
}

export async function readTelegramWebhookBody(request: NextRequest, maxBytes: number): Promise<Buffer> {
  if (!requiresProductionEdge() && !requestsDirectStagingTelegram()) return readBoundedBody(request, maxBytes);
  const length = request.headers.get("content-length");
  const encoding = request.headers.get("content-encoding");
  if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(request.headers.get("content-type") ?? "") ||
      (encoding !== null && encoding.toLowerCase() !== "identity") ||
      (length !== null && (!/^[0-9]+$/.test(length) || Number(length) > maxBytes))) {
    throw new AppError("webhook_invalid", 400);
  }
  const reader = request.body?.getReader();
  if (!reader) throw new AppError("webhook_invalid", 400);
  const chunks: Uint8Array[] = [];
  let size = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new AppError("webhook_invalid", 408)), 5000);
  });
  try {
    while (true) {
      const { done, value } = await Promise.race([reader.read(), deadline]);
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) throw new AppError("webhook_invalid", 400);
      chunks.push(value);
    }
    if (!size || (length !== null && Number(length) !== size)) throw new AppError("webhook_invalid", 400);
    return Buffer.concat(chunks, size);
  } finally {
    clearTimeout(timer);
    // Cancellation may itself stall. Never await it on the rejection path.
    void reader.cancel().catch(() => {});
  }
}
