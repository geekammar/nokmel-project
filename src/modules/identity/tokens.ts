import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { AppError } from "./errors";

export const OPAQUE_TOKEN_BYTES = 32;

export function generateOpaqueToken(): string {
  return randomBytes(OPAQUE_TOKEN_BYTES).toString("base64url");
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export function isOpaqueToken(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{43}$/.test(value);
}

export function assertOpaqueToken(value: unknown, field: string): string {
  if (!isOpaqueToken(value)) {
    throw new AppError("invalid_input", 400, { field });
  }
  return value;
}

export function equalToken(left: string, right: string): boolean {
  const a = Buffer.from(left, "utf8");
  const b = Buffer.from(right, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}
