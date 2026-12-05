import { createHash } from "node:crypto";
import { AppError, assertUuid } from "../identity";
import {
  CONVERSATION_EXCERPT_LIMIT,
  CONVERSATION_PAGE_LIMIT,
  CONVERSATION_TEXT_LIMIT,
  type ConversationActor,
  type ConversationContext,
  type ConversationSource,
} from "./contracts";

export function conversationText(value: unknown): string {
  if (typeof value !== "string" || value.length > CONVERSATION_TEXT_LIMIT || !value.isWellFormed()) {
    throw new AppError("invalid_input", 400, { field: "text" });
  }
  const trimmed = value.trim();
  if (!trimmed || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(trimmed)) {
    throw new AppError("invalid_input", 400, { field: "text" });
  }
  return trimmed;
}

export function conversationExcerpt(text: string) {
  return boundedDisplayText(text, CONVERSATION_EXCERPT_LIMIT) ?? "";
}

export function boundedDisplayText(text: string | null, max: number): string | null {
  if (!text) return null;
  const clean = text.replace(/[\u0000-\u001f\u007f]/gu, " ").trim();
  if (clean.length <= max) return clean || null;
  return clean.slice(0, max - 1).toWellFormed() + "…";
}

export function contextRef(context: ConversationContext): string {
  switch (context?.type) {
    case "store":
    case "cart":
      return "";
    case "order":
    case "product":
      return assertUuid(context.id, "contextId").toLowerCase();
    default:
      throw new AppError("invalid_input", 400, { field: "context" });
  }
}

export function digest(values: readonly unknown[]): string {
  return createHash("sha256").update(JSON.stringify(values)).digest("hex");
}

function sourceValue(value: unknown): string {
  if (typeof value !== "string" || !value.length || value.length > 250 || !value.isWellFormed()) {
    throw new AppError("invalid_input", 400, { field: "source" });
  }
  return value;
}

export function sourceKeys(actor: ConversationActor, source: ConversationSource) {
  if (source?.kind !== "workspace" && source?.kind !== "adapter") {
    throw new AppError("invalid_input", 400, { field: "source" });
  }
  if (source.kind === "workspace" && actor.role !== "merchant") throw new AppError("forbidden", 403);
  const namespace = source.kind === "workspace"
    ? digest(["workspace", actor.role === "merchant" ? actor.principal.userId.toLowerCase() : null])
    : digest(["adapter", sourceValue(source.namespace)]);
  const keys: { keyKind: "operation" | "message"; keyHash: string }[] = [
    { keyKind: "operation", keyHash: digest([sourceValue(source.operationKey)]) },
  ];
  if (source.kind === "adapter" && source.messageKey !== undefined) {
    keys.push({ keyKind: "message", keyHash: digest([sourceValue(source.messageKey)]) });
  }
  return { namespace, keys };
}

export function pageLimit(limit: number | undefined): number {
  if (limit === undefined) return CONVERSATION_PAGE_LIMIT;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > CONVERSATION_PAGE_LIMIT) {
    throw new AppError("invalid_input", 400, { field: "limit" });
  }
  return limit;
}
