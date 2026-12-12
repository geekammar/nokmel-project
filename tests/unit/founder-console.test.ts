import { expect, test } from "vitest";
import {
  founderAuditActions,
  founderAuditReasons,
  founderConsoleCopy,
} from "../../src/i18n/founder-console";
import { auditHref, normalizeAuditSearch } from "../../src/ui/founder-audit-query";
import {
  availableControlAction,
  effectiveAcceptance,
  isReady,
  missingReadiness,
  reconcileControlSnapshot,
  resolveControlIntent,
  type ReadinessFacts,
} from "../../src/ui/founder-console-view";

function shape(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(shape);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, entry]) => [key, shape(entry)]),
    );
  }
  return typeof value;
}

const ready: ReadinessFacts = {
  storefrontIdentityConfigured: true,
  hasPublishedCatalogItem: true,
  hasVerifiedBuyerLink: true,
};

test("Arabic and English Founder Console copy stay structurally identical", () => {
  expect(shape(founderConsoleCopy.ar)).toEqual(shape(founderConsoleCopy.en));
});

test("every allowlisted audit action and reason has bilingual labels", () => {
  for (const locale of ["ar", "en"] as const) {
    for (const action of founderAuditActions) expect(founderConsoleCopy[locale].audit.actions[action]).toBeTruthy();
    for (const reason of founderAuditReasons) expect(founderConsoleCopy[locale].audit.reasons[reason]).toBeTruthy();
  }
});

test("control actions follow lifecycle and never confuse pause with suspension", () => {
  expect(availableControlAction("draft", true)).toBe("activate");
  expect(availableControlAction("active", true)).toBe("pause");
  expect(availableControlAction("active", false)).toBe("resume");
  expect(availableControlAction("suspended", true)).toBeNull();

  expect(effectiveAcceptance("draft", true)).toBe("draft");
  expect(effectiveAcceptance("active", true)).toBe("accepting");
  expect(effectiveAcceptance("active", false)).toBe("paused");
  expect(effectiveAcceptance("suspended", true)).toBe("suspended");
});

test("activation readiness lists only missing requirements", () => {
  expect(missingReadiness(ready)).toEqual([]);
  expect(isReady(ready)).toBe(true);
  expect(missingReadiness({ ...ready, hasPublishedCatalogItem: false })).toEqual(["catalog"]);
  expect(missingReadiness({
    storefrontIdentityConfigured: false,
    hasPublishedCatalogItem: false,
    hasVerifiedBuyerLink: false,
  })).toEqual(["identity", "catalog", "buyerLink"]);
  expect(missingReadiness(null)).toBeNull();
  expect(isReady(null)).toBe(false);
});

test("operation keys survive retries for the same command and revision only", () => {
  const first = resolveControlIntent(null, "pause", 4, "key-a");
  expect(first).toEqual({ command: "pause", expectedRevision: 4, operationKey: "key-a" });
  expect(resolveControlIntent(first, "pause", 4, "key-b")).toBe(first);
  expect(resolveControlIntent(first, "resume", 4, "key-c")).toEqual({
    command: "resume", expectedRevision: 4, operationKey: "key-c",
  });
  expect(resolveControlIntent(first, "pause", 5, "key-d")).toEqual({
    command: "pause", expectedRevision: 5, operationKey: "key-d",
  });
});

test("cross-source reconciliation never regresses after newer server props and isolates store boundaries", () => {
  const snapshot = (storeId: string, rev: number, enabled = rev % 2 === 1) => ({
    storeId,
    lifecycleStatus: "active" as const,
    orderIntakeEnabled: enabled,
    orderIntakeRevision: rev,
    acceptingNewOrders: enabled,
  });

  // Exact R01 sequence: retained=17 -> props=19 -> get=18 -> props=18 -> stays 19.
  let retained = snapshot("store-1", 17);
  retained = reconcileControlSnapshot(retained, snapshot("store-1", 19), "props");
  expect(retained.orderIntakeRevision).toBe(19);
  retained = reconcileControlSnapshot(retained, snapshot("store-1", 18), "get");
  expect(retained.orderIntakeRevision).toBe(19);
  retained = reconcileControlSnapshot(retained, snapshot("store-1", 18), "props");
  expect(retained.orderIntakeRevision).toBe(19);

  // Newer GET still advances beyond 19, and older subsequent snapshots cannot regress it.
  retained = reconcileControlSnapshot(retained, snapshot("store-1", 20), "get");
  expect(retained.orderIntakeRevision).toBe(20);
  retained = reconcileControlSnapshot(retained, snapshot("store-1", 19), "props");
  expect(retained.orderIntakeRevision).toBe(20);

  // Store identity boundary: prop change to store-2 resets retained state; late store-1 GET is ignored.
  retained = reconcileControlSnapshot(retained, snapshot("store-2", 0, false), "props");
  expect(retained).toMatchObject({ storeId: "store-2", orderIntakeRevision: 0, orderIntakeEnabled: false });
  retained = reconcileControlSnapshot(retained, snapshot("store-1", 25), "get");
  expect(retained).toMatchObject({ storeId: "store-2", orderIntakeRevision: 0, orderIntakeEnabled: false });
  retained = reconcileControlSnapshot(retained, snapshot("store-2", 2, true), "props");
  expect(retained).toMatchObject({ storeId: "store-2", orderIntakeRevision: 2, orderIntakeEnabled: true });
  retained = reconcileControlSnapshot(retained, snapshot("store-2", 1, false), "get");
  expect(retained).toMatchObject({ storeId: "store-2", orderIntakeRevision: 2, orderIntakeEnabled: true });
});

test("audit search uses explicit scope and allowlisted filters", () => {
  const storeId = "00000000-0000-4000-8000-000000000001";
  const parsed = normalizeAuditSearch({
    scope: "store",
    storeId,
    action: "store.activate",
    reason: "operator_request",
    cursor: storeId,
  });
  expect(parsed).toEqual({
    scope: "store",
    storeId,
    action: "store.activate",
    reason: "operator_request",
    cursor: storeId,
    invalidFilters: false,
    invalidCursor: false,
  });

  expect(normalizeAuditSearch({})).toMatchObject({ scope: "platform", invalidFilters: false, invalidCursor: false });
  expect(normalizeAuditSearch({ scope: "platform", storeId })).toMatchObject({ scope: "platform" });
  const missingStore = normalizeAuditSearch({ scope: "store" });
  expect(missingStore).toMatchObject({ scope: "store", invalidFilters: true });
  expect(missingStore.storeId).toBeUndefined();
  expect(normalizeAuditSearch({ scope: "unbounded" })).toMatchObject({ scope: "platform", invalidFilters: true });
  expect(normalizeAuditSearch({ scope: "platform", action: "free.text", reason: "free text" })).toMatchObject({
    scope: "platform", invalidFilters: true,
  });
  const invalidCursor = normalizeAuditSearch({ scope: "platform", cursor: "not-a-uuid" });
  expect(invalidCursor).toMatchObject({ scope: "platform", invalidCursor: true });
  expect(invalidCursor.cursor).toBeUndefined();
});

test("pagination links preserve scope, store and allowlisted filters", () => {
  const storeId = "00000000-0000-4000-8000-000000000001";
  const cursor = "00000000-0000-4000-8000-000000000002";
  expect(auditHref("ar", { scope: "platform" })).toBe("/ar/admin/audit?scope=platform");
  const href = auditHref("en", {
    scope: "store",
    storeId,
    action: "store.orders.pause",
    reason: "operator_request",
    cursor,
  });
  const url = new URL(href, "https://nokmel.test");
  expect(url.pathname).toBe("/en/admin/audit");
  expect(Object.fromEntries(url.searchParams)).toEqual({
    scope: "store",
    storeId,
    action: "store.orders.pause",
    reason: "operator_request",
    cursor,
  });
  expect(href).not.toContain("actorUserId");
  expect(href).not.toContain("targetId");
});
