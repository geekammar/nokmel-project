import type { NextRequest } from "next/server";
import { AppError, equalToken, hashToken, type Principal } from "@/modules/identity";
import {
  CSRF_COOKIE,
  CSRF_HEADER,
  PREAUTH_COOKIE,
} from "@/shared/cookies";

export function assertSameOrigin(request: NextRequest): void {
  const origin = request.headers.get("origin");
  const expected = process.env.APP_ORIGIN
    ? URL.parse(process.env.APP_ORIGIN)?.origin
    : new URL(request.url).origin;
  if (!origin || !expected || origin !== expected) {
    throw new AppError("origin_rejected", 403);
  }
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") {
    throw new AppError("origin_rejected", 403);
  }
}

export function assertPreauthCsrf(request: NextRequest): string {
  const cookie = request.cookies.get(PREAUTH_COOKIE)?.value;
  const header = request.headers.get(CSRF_HEADER);
  if (!cookie || !header || !equalToken(cookie, header)) {
    throw new AppError("csrf_rejected", 403);
  }
  return cookie;
}

export function assertSessionCsrf(request: NextRequest, principal: Principal): void {
  const cookie = request.cookies.get(CSRF_COOKIE)?.value;
  const header = request.headers.get(CSRF_HEADER);
  if (!cookie || !header || !equalToken(cookie, header)) {
    throw new AppError("csrf_rejected", 403);
  }
  if (!equalToken(hashToken(header), principal.csrfTokenHash)) {
    throw new AppError("csrf_rejected", 403);
  }
}

export function clientIpHash(request: NextRequest): string {
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const address = forwarded || request.headers.get("x-real-ip") || "unknown";
  return hashToken(`client-ip\u0000${address}`);
}

export async function readBoundedBody(
  request: NextRequest,
  maxBytes: number,
): Promise<Buffer> {
  const declaredLength = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    throw new AppError("invalid_input", 400);
  }
  const reader = request.body?.getReader();
  if (!reader) throw new AppError("invalid_input", 400);
  const chunks: Uint8Array[] = [];
  let received = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    received += value.byteLength;
    if (received > maxBytes) {
      await reader.cancel();
      throw new AppError("invalid_input", 400);
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks.map((chunk) => Buffer.from(chunk)));
}

export async function readJsonObject(
  request: NextRequest,
  maxBytes = 16_384,
): Promise<Record<string, unknown>> {
  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().startsWith("application/json")) {
    throw new AppError("invalid_input", 400);
  }
  const declaredLength = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    throw new AppError("invalid_input", 400);
  }
  const reader = request.body?.getReader();
  if (!reader) throw new AppError("invalid_input", 400);
  const chunks: Uint8Array[] = [];
  let received = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    received += value.byteLength;
    if (received > maxBytes) {
      await reader.cancel();
      throw new AppError("invalid_input", 400);
    }
    chunks.push(value);
  }
  const text = Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))).toString("utf8");
  try {
    const parsed: unknown = JSON.parse(text);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("shape");
    }
    return parsed as Record<string, unknown>;
  } catch {
    throw new AppError("invalid_input", 400);
  }
}
