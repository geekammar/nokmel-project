import { AppError, assertUuid } from "../identity";
import { assertAddressText } from "../checkout";

export const MERCHANT_ORDER_PAGE_LIMIT_DEFAULT = 20;
export const MERCHANT_ORDER_PAGE_LIMIT_MAX = 50;
export const NEEDS_ATTENTION_LIMIT_DEFAULT = 10;
export const NEEDS_ATTENTION_LIMIT_MAX = 20;
export const ORDER_EVENT_PAGE_LIMIT = 100;
export const CARRIER_MAX_LENGTH = 80;
export const TRACKING_MAX_LENGTH = 120;
export const ORDER_REASON_MIN_LENGTH = 3;
export const ORDER_REASON_MAX_LENGTH = 300;
export const ORDER_NOTE_MIN_LENGTH = 3;
export const ORDER_NOTE_MAX_LENGTH = 500;
export const ORDER_REVISION_MAX = 2_000_000_000;

export type OrderOperationSource = "merchant_dashboard" | "merchant_tool";

function hasControlCharacters(value: string): boolean {
  return /[\u0000-\u001f\u007f]/.test(value);
}

export function assertOrderId(value: unknown): string {
  return assertUuid(value, "orderId");
}

export function assertOrderRevision(value: unknown): number {
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 0 || parsed > ORDER_REVISION_MAX) {
    throw new AppError("invalid_input", 400, { field: "expectedVersion" });
  }
  return parsed;
}

export function assertOrderOperationKey(value: unknown): string {
  return assertUuid(value, "operationKey");
}

export function assertOperationSource(value: unknown): OrderOperationSource {
  if (value !== "merchant_dashboard" && value !== "merchant_tool") {
    throw new AppError("invalid_input", 400, { field: "source" });
  }
  return value;
}

export function assertCarrier(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") {
    throw new AppError("invalid_input", 400, { field: "carrier" });
  }
  const carrier = value.trim().replace(/\s+/g, " ");
  if (carrier.length === 0) return null;
  if (
    carrier.length > CARRIER_MAX_LENGTH ||
    hasControlCharacters(carrier)
  ) {
    throw new AppError("invalid_input", 400, { field: "carrier" });
  }
  return carrier;
}

export function assertTrackingNumber(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") {
    throw new AppError("invalid_input", 400, { field: "trackingNumber" });
  }
  const tracking = value.trim();
  if (tracking.length === 0) return null;
  if (
    tracking.length > TRACKING_MAX_LENGTH ||
    hasControlCharacters(tracking)
  ) {
    throw new AppError("invalid_input", 400, { field: "trackingNumber" });
  }
  return tracking;
}

export function assertOrderReason(value: unknown, field = "reason"): string {
  if (typeof value !== "string") {
    throw new AppError("invalid_input", 400, { field });
  }
  const reason = value.trim().replace(/\s+/g, " ");
  if (
    reason.length < ORDER_REASON_MIN_LENGTH ||
    reason.length > ORDER_REASON_MAX_LENGTH ||
    hasControlCharacters(reason)
  ) {
    throw new AppError("invalid_input", 400, { field });
  }
  return reason;
}

export function assertOrderNote(value: unknown, field = "note"): string | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string") {
    throw new AppError("invalid_input", 400, { field });
  }
  const note = value.replaceAll("\r\n", "\n").trim();
  if (
    note.length < ORDER_NOTE_MIN_LENGTH ||
    note.length > ORDER_NOTE_MAX_LENGTH ||
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(note)
  ) {
    throw new AppError("invalid_input", 400, { field });
  }
  return note;
}

export function assertOrderAddress(value: unknown): string {
  return assertAddressText(value);
}

export type MerchantOrderCursor = { createdAt: Date; id: string; preciseCreatedAt?: string };

export function encodeMerchantOrderCursor(cursor: MerchantOrderCursor): string {
  return Buffer.from(
    JSON.stringify({ createdAt: cursor.preciseCreatedAt ?? cursor.createdAt.toISOString(), id: cursor.id }),
    "utf8",
  ).toString("base64url");
}

export function decodeMerchantOrderCursor(value: unknown): MerchantOrderCursor | undefined {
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
    // JavaScript Date drops sub-millisecond digits. Retain the database value
    // for the pagination comparison and continue accepting existing cursors.
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/.test(parsed.createdAt)) {
      if (parsed.createdAt.slice(0, 23) !== createdAt.toISOString().slice(0, 23) ||
        parsed.createdAt.startsWith("0000-")) throw new Error("date");
      return { createdAt, id, preciseCreatedAt: parsed.createdAt };
    }
    return { createdAt, id };
  } catch {
    throw new AppError("invalid_input", 400, { field: "cursor" });
  }
}

export function parseMerchantOrderLimit(value: unknown): number {
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isInteger(parsed) || parsed < 1) return MERCHANT_ORDER_PAGE_LIMIT_DEFAULT;
  return Math.min(parsed, MERCHANT_ORDER_PAGE_LIMIT_MAX);
}

export function parseNeedsAttentionLimit(value: unknown): number {
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isInteger(parsed) || parsed < 1) return NEEDS_ATTENTION_LIMIT_DEFAULT;
  return Math.min(parsed, NEEDS_ATTENTION_LIMIT_MAX);
}
