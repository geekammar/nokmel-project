import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import type { Transaction } from "@/db/types";
import { AppError, assertUuid } from "@/modules/identity";
import type { ContextRef, RelayRoute } from "./contracts";

export const conversationLimits = {
  textUnits: 1500,
  messagesPerMinute: 10,
  historyPage: 25,
  channelHistoryPage: 10,
  inboxPage: 25,
  promptMinutes: 10,
  deliveryLifetimeSeconds: 60 * 60,
  deliveryLeaseSeconds: 60,
  maxDeliveryAttempts: 5,
} as const;

export function id(value: string): string {
  return assertUuid(value, "id");
}

export function boundedKey(value: string, field: string): string {
  if (typeof value !== "string" || !/^[!-~]{1,200}$/.test(value)) {
    throw new AppError("invalid_input", 400, { field });
  }
  return value;
}

export function messageText(value: string): string {
  if (typeof value !== "string" || value.length > conversationLimits.textUnits) {
    throw new AppError("invalid_input", 400, { field: "text" });
  }
  const text = value.replace(/\r\n?/g, "\n").trim();
  // Keep plain text. Reject NUL, unsupported control characters and lone UTF-16 surrogates.
  if (!text || !text.isWellFormed() || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/u.test(text)) {
    throw new AppError("invalid_input", 400, { field: "text" });
  }
  return text;
}

export function contextRef(value: ContextRef): ContextRef {
  switch (value?.kind) {
    case "cart":
    case "store":
    case "shipping":
      return { kind: value.kind };
    case "product":
    case "order":
      return { kind: value.kind, id: id(value.id) };
    default:
      throw new AppError("invalid_input", 400, { field: "context" });
  }
}

export function validateRoute(route: RelayRoute) {
  if (route?.kind !== "relay") throw new AppError("invalid_input", 400, { field: "route" });
  boundedKey(route.destination, "destination");
  boundedKey(route.stamp, "stamp");
}

export function digest(parts: unknown[]): string {
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}

export async function lockKey(tx: Transaction, namespace: string, ...parts: string[]) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${digest([namespace, ...parts])}, 0))`);
}

export async function databaseNow(tx: Transaction) {
  const [row] = await tx.execute<{ value: string }>(sql`select clock_timestamp()::text as value`);
  return new Date(row.value);
}

export function pageSize(value: number, maximum: number): number {
  if (!Number.isSafeInteger(value) || value < 1 || value > maximum) {
    throw new AppError("invalid_input", 400, { field: "limit" });
  }
  return value;
}
