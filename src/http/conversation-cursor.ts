import { AppError } from "@/modules/identity";
import type { HistoryCursor, InboxCursor } from "@/modules/conversations";

function encode(value: object): string {
  return Buffer.from(JSON.stringify(value), "utf8").toString("base64url");
}

function decode(value: string): unknown {
  if (!/^[A-Za-z0-9_-]{1,800}$/.test(value)) {
    throw new AppError("invalid_input", 400, { field: "cursor" });
  }
  try {
    return JSON.parse(Buffer.from(value, "base64url").toString("utf8"));
  } catch {
    throw new AppError("invalid_input", 400, { field: "cursor" });
  }
}

export function encodeInboxCursor(cursor: InboxCursor): string {
  return encode({ t: "i", ...cursor });
}

export function decodeInboxCursor(value: string | undefined | null): InboxCursor | undefined {
  if (!value) return undefined;
  const parsed = decode(value) as Partial<InboxCursor> & { t?: unknown };
  if (parsed?.t !== "i" || ![0, 1].includes(parsed.priority as number) ||
    typeof parsed.activityAt !== "string" || !Number.isFinite(new Date(parsed.activityAt).getTime()) ||
    typeof parsed.id !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(parsed.id)) {
    throw new AppError("invalid_input", 400, { field: "cursor" });
  }
  return { priority: parsed.priority as 0 | 1, activityAt: parsed.activityAt, id: parsed.id };
}

export function encodeHistoryCursor(cursor: HistoryCursor): string {
  return encode({ t: "h", ...cursor });
}

export function decodeHistoryCursor(
  value: string | undefined | null,
  conversationId: string,
): HistoryCursor | undefined {
  if (!value) return undefined;
  const parsed = decode(value) as Partial<HistoryCursor> & { t?: unknown };
  if (parsed?.t !== "h" || parsed.conversationId !== conversationId ||
    !Number.isSafeInteger(parsed.beforeSeq) || (parsed.beforeSeq ?? 0) < 1) {
    throw new AppError("invalid_input", 400, { field: "cursor" });
  }
  return { conversationId, beforeSeq: parsed.beforeSeq as number };
}
