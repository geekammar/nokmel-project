import { expect, test } from "vitest";
import {
  founderAuditActions,
  founderAuditReasons,
  founderConsoleCopy,
} from "../../src/i18n/founder-console";
import { auditHref, normalizeAuditSearch } from "../../src/ui/founder-audit-query";
import { buildFounderLocaleHref } from "../../src/ui/founder-locale-switch";
import { buildFounderPrimaryNavItems } from "../../src/ui/founder-nav";
import {
  availableControlAction,
  effectiveAcceptance,
  isPastCairoDate,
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

test("Founder navigation contract exposes Today, Merchants, and Stores with accurate nested active states", () => {
  const enItems = buildFounderPrimaryNavItems("en", {
    today: "Today",
    merchants: "Merchants",
    stores: "Stores",
  });
  expect(enItems.map(({ key, href, label }) => ({ key, href, label }))).toEqual([
    { key: "today", href: "/en/admin", label: "Today" },
    { key: "merchants", href: "/en/admin/merchants", label: "Merchants" },
    { key: "stores", href: "/en/admin/stores", label: "Stores" },
  ]);
  const [today, merchants, stores] = enItems;
  expect(today.isActive("/en/admin", "en")).toBe(true);
  expect(today.isActive("/en/admin/stores", "en")).toBe(false);
  expect(today.isActive("/en/admin/merchants", "en")).toBe(false);
  expect(stores.isActive("/en/admin", "en")).toBe(false);
  expect(stores.isActive("/en/admin/stores", "en")).toBe(true);
  expect(stores.isActive("/en/admin/stores/00000000-0000-4000-8000-000000000001", "en")).toBe(true);
  expect(stores.isActive("/en/admin/merchants", "en")).toBe(false);
  expect(merchants.isActive("/en/admin/merchants", "en")).toBe(true);
  expect(merchants.isActive("/en/admin/merchants/00000000-0000-4000-8000-000000000001", "en")).toBe(true);
  expect(merchants.isActive("/en/admin", "en")).toBe(false);
});

test("Cairo calendar helper flags overdue dates strictly before today", () => {
  expect(isPastCairoDate("2026-12-11", "2026-12-12")).toBe(true);
  expect(isPastCairoDate("2026-12-12", "2026-12-12")).toBe(false);
  expect(isPastCairoDate("2026-12-13", "2026-12-12")).toBe(false);
  expect(isPastCairoDate(null, "2026-12-12")).toBe(false);
});

test("Founder locale switcher preserves per-route allowlisted context and rejects unsafe queries", () => {
  const storeId = "00000000-0000-4000-8000-000000000001";
  const profileId = "00000000-0000-4000-8000-000000000002";
  const cursorUuid = "00000000-0000-4000-8000-000000000003";
  const discoveryCursor = `2026-12-10T12:00:00.000000Z.${profileId}`;
  const storeCursor = Buffer.from(JSON.stringify({
    createdAt: "2026-12-10T12:00:00.000Z",
    id: storeId,
  })).toString("base64url");

  expect(buildFounderLocaleHref("/en/admin", `cursor=${storeCursor}&extra=drop`, "ar"))
    .toBe(`/ar/admin?cursor=${storeCursor}`);
  expect(buildFounderLocaleHref("/en/admin/stores", `cursor=${storeCursor}&extra=drop`, "ar"))
    .toBe(`/ar/admin/stores?cursor=${storeCursor}`);
  expect(buildFounderLocaleHref("/en/admin/stores", "cursor=not-valid-base64", "ar"))
    .toBe("/ar/admin/stores");
  expect(buildFounderLocaleHref("/en/admin", "cursor=not-valid-base64", "ar"))
    .toBe("/ar/admin");

  expect(buildFounderLocaleHref(`/en/admin/stores/${storeId}`, "foo=bar#hash", "ar"))
    .toBe(`/ar/admin/stores/${storeId}`);

  const merchantsHref = buildFounderLocaleHref(
    "/en/admin/merchants",
    `q=Nokmel&segment=S1&archive=active&followUp=due&cursor=${encodeURIComponent(discoveryCursor)}&evil=1`,
    "ar",
  );
  const merchantsUrl = new URL(merchantsHref, "https://nokmel.test");
  expect(merchantsUrl.pathname).toBe("/ar/admin/merchants");
  expect(Object.fromEntries(merchantsUrl.searchParams)).toEqual({
    q: "Nokmel",
    segment: "S1",
    archive: "active",
    followUp: "due",
    cursor: discoveryCursor,
  });

  // Duplicate keys, invalid enums, and conflicting date ranges are dropped.
  expect(buildFounderLocaleHref("/en/admin/merchants", "q=one&q=two&segment=BOGUS&followUp=unset&followUpFrom=2026-12-01", "ar"))
    .toBe("/ar/admin/merchants?followUp=unset");

  const validBack = "q=Cairo&archive=archived";
  const profileHref = buildFounderLocaleHref(
    `/en/admin/merchants/${profileId}`,
    `tab=value&back=${encodeURIComponent(validBack)}&valueMetric=manual_steps&valueEffective=1&evil=drop`,
    "ar",
  );
  const profileUrl = new URL(profileHref, "https://nokmel.test");
  expect(profileUrl.pathname).toBe(`/ar/admin/merchants/${profileId}`);
  expect(Object.fromEntries(profileUrl.searchParams)).toEqual({
    tab: "value",
    back: validBack,
    valueMetric: "manual_steps",
    valueEffective: "1",
  });

  // Nested back, external back, query prefix, and unsafe fragments are rejected.
  for (const unsafeBack of [
    "https://evil.example/admin",
    "?q=Cairo",
    "q=Cairo&back=q=nested",
    "q=Cairo#frag",
    "segment=BOGUS",
  ]) {
    expect(buildFounderLocaleHref(
      `/en/admin/merchants/${profileId}`,
      `tab=notes&back=${encodeURIComponent(unsafeBack)}`,
      "ar",
    )).toBe(`/ar/admin/merchants/${profileId}?tab=notes`);
  }

  // Audit preserves explicit platform vs store scope and allowlisted filters only.
  expect(buildFounderLocaleHref("/ar/admin/audit", `scope=platform&storeId=${storeId}&action=store.create`, "en"))
    .toBe("/en/admin/audit?scope=platform&action=store.create");
  expect(buildFounderLocaleHref("/en/admin/audit", `scope=store&storeId=${storeId}&reason=security&cursor=${cursorUuid}&evil=1`, "ar"))
    .toBe(`/ar/admin/audit?scope=store&storeId=${storeId}&reason=security&cursor=${cursorUuid}`);
  expect(buildFounderLocaleHref("/en/admin/audit", "scope=platform&action=evil.action", "en"))
    .toBe("/en/admin/audit?scope=platform");

  // External paths, non-admin paths, malformed encoding, and fragments fail closed to default Founder route.
  expect(buildFounderLocaleHref("//evil.example/en/admin", "", "ar")).toBe("/ar/admin");
  expect(buildFounderLocaleHref("/en/app/stores", "", "ar")).toBe("/ar/admin");
  expect(buildFounderLocaleHref("/en/admin/merchants", "q=a#unsafe-fragment", "ar")).toBe("/ar/admin/merchants");
  expect(buildFounderLocaleHref("/en/admin/merchants", "q=%E0%A4%A", "ar")).toBe("/ar/admin/merchants");
});

test("Founder locale switch rejects dates outside the directory domain and malformed search text", () => {
  const route = "/en/admin/merchants";
  for (const query of [
    "followUpFrom=0000-01-01",
    "q=%C2%85",
    new URLSearchParams({ q: "\uFFFD" }),
    new URLSearchParams({ q: " ".repeat(101) + "a" }),
  ]) {
    expect(buildFounderLocaleHref(route, query, "ar")).toBe("/ar/admin/merchants");
  }
});

test("Founder language switch preserves encoded hash and long nested search as data", () => {
  const q = "ع".repeat(99) + "#";
  const search = new URLSearchParams({ q, archive: "all" });
  expect(buildFounderLocaleHref("/en/admin/merchants", search, "ar")).toBe("/ar/admin/merchants?" + search);
  const id = "7a0bc9d0-2c6e-4d5a-8f2b-111111111111";
  const profileQuery = new URLSearchParams({ tab: "overview", back: search.toString(), storeQ: q });
  expect(buildFounderLocaleHref("/en/admin/merchants/" + id, profileQuery, "ar")).toBe("/ar/admin/merchants/" + id + "?" + profileQuery);
  expect(buildFounderLocaleHref("/en/admin/merchants", "q=hello#fragment", "ar")).toBe("/ar/admin/merchants");
});
