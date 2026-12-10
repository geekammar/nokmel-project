import {
  founderAuditActions,
  founderAuditReasons,
  type FounderAuditAction,
  type FounderAuditReason,
} from "@/i18n/founder-console";
import type { Locale } from "@/i18n/locale";

export type AuditScope = "platform" | "store";

export type NormalizedAuditSearch = {
  scope: AuditScope;
  storeId?: string;
  action?: FounderAuditAction;
  reason?: FounderAuditReason;
  cursor?: string;
  invalidFilters: boolean;
  invalidCursor: boolean;
};

export type AuditHrefQuery = {
  scope: AuditScope;
  storeId?: string;
  action?: FounderAuditAction;
  reason?: FounderAuditReason;
  cursor?: string;
};

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function single(value: string | string[] | undefined): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function validUuid(value: string | undefined): string | undefined {
  return value && uuidPattern.test(value) ? value.toLowerCase() : undefined;
}

export function normalizeAuditSearch(
  input: Record<string, string | string[] | undefined>,
): NormalizedAuditSearch {
  let invalidFilters = false;
  let invalidCursor = false;

  const requestedScope = single(input.scope);
  if (requestedScope !== undefined && requestedScope !== "platform" && requestedScope !== "store") {
    invalidFilters = true;
  }
  const scope: AuditScope = requestedScope === "store" ? "store" : "platform";

  const storeId = scope === "store" ? validUuid(single(input.storeId)) : undefined;
  if (scope === "store" && !storeId) invalidFilters = true;

  const actionValue = single(input.action);
  const action = founderAuditActions.find((value) => value === actionValue);
  if (actionValue !== undefined && !action) invalidFilters = true;

  const reasonValue = single(input.reason);
  const reason = founderAuditReasons.find((value) => value === reasonValue);
  if (reasonValue !== undefined && !reason) invalidFilters = true;

  const cursorValue = single(input.cursor);
  const cursor = validUuid(cursorValue);
  if (cursorValue !== undefined && !cursor) invalidCursor = true;

  return {
    scope,
    ...(storeId ? { storeId } : {}),
    ...(action ? { action } : {}),
    ...(reason ? { reason } : {}),
    ...(cursor ? { cursor } : {}),
    invalidFilters,
    invalidCursor,
  };
}

export function auditHref(locale: Locale, query: AuditHrefQuery): string {
  const params = new URLSearchParams();
  params.set("scope", query.scope);
  if (query.scope === "store" && query.storeId) params.set("storeId", query.storeId);
  if (query.action) params.set("action", query.action);
  if (query.reason) params.set("reason", query.reason);
  if (query.cursor) params.set("cursor", query.cursor);
  return `/${locale}/admin/audit?${params.toString()}`;
}
