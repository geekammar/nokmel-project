import { AppError, assertBoundedText, assertUuid } from "../identity";

export const STORE_NAME_MAX_LENGTH = 80;
export const INVITATION_TTL_DEFAULT_HOURS = 72;
export const INVITATION_TTL_MAX_HOURS = 168;
export const PAGE_LIMIT_DEFAULT = 20;
export const PAGE_LIMIT_MAX = 50;

export type MemberRole = "owner" | "member";

export function assertStoreName(value: unknown): string {
  return assertBoundedText(value, "name", 1, STORE_NAME_MAX_LENGTH);
}

export function assertMemberRole(value: unknown): MemberRole {
  if (value !== "owner" && value !== "member") {
    throw new AppError("invalid_input", 400, { field: "role" });
  }
  return value;
}

export function assertInvitationTtlHours(value: unknown): number {
  if (value === undefined || value === null || value === "") return INVITATION_TTL_DEFAULT_HOURS;
  const hours = typeof value === "number" ? value : Number(value);
  if (!Number.isInteger(hours) || hours < 1 || hours > INVITATION_TTL_MAX_HOURS) {
    throw new AppError("invalid_input", 400, { field: "ttlHours" });
  }
  return hours;
}

export function assertOperationKey(value: unknown): string {
  return assertUuid(value, "operationKey");
}

export function parsePageLimit(value: unknown): number {
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isInteger(parsed) || parsed < 1) return PAGE_LIMIT_DEFAULT;
  return Math.min(parsed, PAGE_LIMIT_MAX);
}

export type StoreCursor = { createdAt: Date; id: string };

export function encodeStoreCursor(cursor: StoreCursor): string {
  return Buffer.from(JSON.stringify({ createdAt: cursor.createdAt.toISOString(), id: cursor.id }), "utf8").toString(
    "base64url",
  );
}

export function decodeStoreCursor(value: unknown): StoreCursor | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "string" || value.length > 256) {
    throw new AppError("invalid_input", 400, { field: "cursor" });
  }
  try {
    const parsed = JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as {
      createdAt?: unknown;
      id?: unknown;
    };
    if (typeof parsed.createdAt !== "string" || typeof parsed.id !== "string") {
      throw new Error("shape");
    }
    const createdAt = new Date(parsed.createdAt);
    if (Number.isNaN(createdAt.getTime())) throw new Error("date");
    const id = assertUuid(parsed.id, "cursor");
    return { createdAt, id };
  } catch {
    throw new AppError("invalid_input", 400, { field: "cursor" });
  }
}
