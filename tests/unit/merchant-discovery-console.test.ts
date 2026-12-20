import { expect, test } from "vitest";
import { merchantDiscoveryCopy } from "../../src/i18n/merchant-discovery";
import {
  cairoToday, directoryQueryRecord, formatExactDecimal, formatMinorUnits, hasDirectoryFilters, instantFromUtcInput,
  isPastDate, minorUnitsFromAmount, minorUnitsToInput, parseBackQuery, parseDiscoveryTab, profileHref,
  readDirectoryFilters, summarizeJourneyMilestones, utcInputValue,
} from "../../src/ui/merchant-discovery-view";

function shape(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(shape);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, entry]) => [key, shape(entry)]));
  }
  return typeof value;
}

test("UTC wall-clock input keeps an unchanged timestamp exact and Cairo dates use the Cairo boundary", () => {
  const original = "2026-01-05T22:00:03.123456Z";
  const form = new FormData();
  form.set("observedAt", utcInputValue(original));
  expect(instantFromUtcInput(form, "observedAt", original)).toBe(original);
  form.set("observedAt", "2026-01-05T21:59");
  expect(instantFromUtcInput(form, "observedAt", original)).toBe("2026-01-05T21:59:00.000Z");
  form.set("observedAt", "2026-02-30T21:59");
  expect(instantFromUtcInput(form, "observedAt")).toBe("");
  expect(cairoToday(new Date(original))).toBe("2026-01-06");
  expect(cairoToday(new Date("2026-01-05T21:59:59.999Z"))).toBe("2026-01-05");
});

test("Arabic and English merchant discovery copy stay structurally identical", () => {
  expect(shape(merchantDiscoveryCopy.ar)).toEqual(shape(merchantDiscoveryCopy.en));
});

test("approved discovery, evidence and commercial enums have localized labels", () => {
  expect(Object.keys(merchantDiscoveryCopy.en.status.segment)).toEqual(["S1", "S2", "S3", "S4"]);
  expect(Object.keys(merchantDiscoveryCopy.en.status.channel)).toEqual([
    "telegram", "whatsapp", "instagram", "facebook", "marketplace", "web_store", "in_person", "other",
  ]);
  expect(Object.keys(merchantDiscoveryCopy.en.status.pilot)).toEqual([
    "proposed", "participating", "completed", "stopped",
  ]);
  expect(Object.keys(merchantDiscoveryCopy.en.status.metric)).toEqual([
    "order_entry_duration", "order_admin_duration", "lost_orders", "operational_errors",
    "tool_count", "manual_steps", "perceived_value",
  ]);
  expect(Object.keys(merchantDiscoveryCopy.en.status.response)).toEqual([
    "not_asked", "unknown", "interested", "accepted", "declined", "considering", "no_response",
  ]);
  expect(Object.keys(merchantDiscoveryCopy.en.status.recordType)).toEqual([
    "offer", "response", "payment", "renewal",
  ]);
  expect(Object.keys(merchantDiscoveryCopy.en.status.journeyKey)).toEqual([
    "first_real_order", "first_completed_real_sale", "independent_merchant_use",
  ]);
  expect(Object.keys(merchantDiscoveryCopy.en.status.attention)).toEqual([
    "follow_up_due", "review_due", "missing_baseline",
  ]);
  expect(Object.keys(merchantDiscoveryCopy.en.status.invitation)).toEqual([
    "pending", "used", "revoked", "expired", "none",
  ]);
  expect(Object.keys(merchantDiscoveryCopy.en.status.paymentMethod)).toEqual(["cod", "manual_wallet"]);
  expect(Object.keys(merchantDiscoveryCopy.en.status.pickupPaymentReason)).toEqual([
    "wallet_disabled", "wallet_incomplete",
  ]);
  expect(Object.keys(merchantDiscoveryCopy.en.status.fulfillmentMethod)).toEqual(["delivery", "pickup"]);
  expect(Object.keys(merchantDiscoveryCopy.en.status.deliveryMode)).toEqual(["shipping", "pickup"]);
  expect(Object.keys(merchantDiscoveryCopy.en.status.shippingZonesStatus)).toEqual([
    "ready", "missing", "not_applicable",
  ]);
  for (const locale of ["ar", "en"] as const) {
    const zones = merchantDiscoveryCopy[locale].status.zoneSelection;
    expect(Object.keys(zones)).toEqual([
      "store_default", "buyer_selection", "unavailable", "none",
    ]);
    expect(zones.unavailable).not.toBe(zones.none);
  }
});

test("directory filter parsing ignores empty GET form defaults without dropping active filters", () => {
  const { params, invalid } = readDirectoryFilters({
    q: "   ",
    archive: "archived",
    pilotState: "",
    segment: "S1",
    primaryChannel: "",
    followUp: "",
    followUpFrom: "",
    followUpThrough: "",
  });
  expect(invalid).toBe(false);
  expect(params.toString()).toBe("archive=archived&segment=S1");

  const withQuery = readDirectoryFilters({ q: "  Pagination  ", pilotState: "" });
  expect(withQuery.invalid).toBe(false);
  expect(withQuery.params.toString()).toBe("q=Pagination");

  const overlongQuery = readDirectoryFilters({ q: ` ${"a".repeat(100)} ` });
  expect(overlongQuery.invalid).toBe(false);
  expect(overlongQuery.params.get("q")?.length).toBe(102);

  const duplicate = readDirectoryFilters({ q: ["a", "b"], segment: "S1" });
  expect(duplicate.invalid).toBe(true);
  expect(duplicate.params.toString()).toBe("segment=S1");

  const unknown = readDirectoryFilters({ bogus: "1", segment: "S2" });
  expect(unknown.invalid).toBe(true);
  expect(unknown.params.toString()).toBe("segment=S2");
});

test("only meaningful directory filters distinguish no records from no matches", () => {
  expect(hasDirectoryFilters(new URLSearchParams())).toBe(false);
  expect(hasDirectoryFilters(new URLSearchParams("archive=active"))).toBe(false);
  expect(hasDirectoryFilters(new URLSearchParams("limit=2&cursor=abc"))).toBe(false);
  expect(hasDirectoryFilters(new URLSearchParams("q=Pagination"))).toBe(true);
  expect(hasDirectoryFilters(new URLSearchParams("archive=archived"))).toBe(true);
  expect(hasDirectoryFilters(new URLSearchParams("followUp=due"))).toBe(true);
});

test("attention copy labels returned items without implementation jargon and preserves current-store baseline scope", () => {
  for (const copy of [merchantDiscoveryCopy.en, merchantDiscoveryCopy.ar]) {
    expect(copy.directory.attentionCount).toContain("{count}");
    expect(copy.directory.attentionDescription).not.toMatch(/projection|bounded|الإسقاط|محدود/i);
    expect(copy.directory.attentionCapped).not.toMatch(/total|إجمالي/i);
  }
  expect(merchantDiscoveryCopy.en.directory.attentionCapped).toContain("more may exist");
  expect(merchantDiscoveryCopy.ar.directory.attentionCapped).toContain("عناصر أخرى");
  expect(merchantDiscoveryCopy.en.status.attention.missing_baseline).toMatch(/current-store baseline/i);
  expect(merchantDiscoveryCopy.en.directory.attentionDescription).toMatch(/current-store baseline/i);
  expect(merchantDiscoveryCopy.ar.status.attention.missing_baseline).toContain("للمتجر الحالي");
  expect(merchantDiscoveryCopy.ar.directory.attentionDescription).toContain("للمتجر الحالي");
});

test("directory empty-state copy avoids false global claims and distinguishes exhausted cursor pages", () => {
  expect(merchantDiscoveryCopy.en.directory.emptyTitle).toMatch(/active/i);
  expect(merchantDiscoveryCopy.en.directory.emptyTitle).not.toMatch(/added yet/i);
  expect(merchantDiscoveryCopy.en.directory.emptyBody).toMatch(/Profile visibility|archived/i);
  expect(merchantDiscoveryCopy.ar.directory.emptyTitle).toContain("نشطة");
  expect(merchantDiscoveryCopy.ar.directory.emptyTitle).not.toContain("لم تُضف");
  expect(merchantDiscoveryCopy.ar.directory.emptyBody).toContain("المؤرشفة");
  expect(merchantDiscoveryCopy.en.directory.emptyCursorTitle).not.toBe(merchantDiscoveryCopy.en.directory.emptyTitle);
  expect(merchantDiscoveryCopy.en.directory.emptyCursorTitle).not.toBe(merchantDiscoveryCopy.en.directory.noResultsTitle);
  expect(merchantDiscoveryCopy.ar.directory.emptyCursorTitle).not.toBe(merchantDiscoveryCopy.ar.directory.emptyTitle);
  expect(merchantDiscoveryCopy.ar.directory.emptyCursorTitle).not.toBe(merchantDiscoveryCopy.ar.directory.noResultsTitle);
  expect(directoryQueryRecord(new URLSearchParams("q=Acme&archive=archived&limit=10"))).toMatchObject({
    q: "Acme", archive: "archived", limit: "10", cursor: undefined,
  });
});

test("minor-unit formatting stays exact beyond the safe integer range", () => {
  expect(formatMinorUnits("9223372036854775807")).toBe("92,233,720,368,547,758.07");
  expect(formatMinorUnits("1234")).toBe("12.34");
  expect(formatMinorUnits(0)).toBe("0.00");
  expect(formatMinorUnits(-5)).toBe("-0.05");
  expect(formatMinorUnits("not-a-number")).toBe("not-a-number");
});

test("major-unit input converts to exact minor units without float rounding", () => {
  expect(minorUnitsFromAmount("0.1")).toBe("10");
  expect(minorUnitsFromAmount("12.34")).toBe("1234");
  expect(minorUnitsFromAmount("00012.3")).toBe("1230");
  expect(minorUnitsFromAmount("21474836.47")).toBe("2147483647");
  expect(minorUnitsFromAmount("21474836.48")).toBeNull();
  expect(minorUnitsFromAmount("1,000")).toBeNull();
  expect(minorUnitsFromAmount("1.234")).toBeNull();
  expect(minorUnitsFromAmount("")).toBeNull();
  expect(minorUnitsToInput("1234")).toBe("12.34");
  expect(minorUnitsToInput("5")).toBe("0.05");
});

test("observation values keep their exact decimal text", () => {
  expect(formatExactDecimal("120.000")).toBe("120");
  expect(formatExactDecimal("0.500")).toBe("0.5");
  expect(formatExactDecimal("0")).toBe("0");
  expect(formatExactDecimal("0.000")).toBe("0");
  expect(formatExactDecimal("-30")).toBe("-30");
});

test("return context accepts only the bounded directory query", () => {
  expect(parseBackQuery("q=acme&archive=archived&cursor=abc")).toBe("q=acme&archive=archived&cursor=abc");
  expect(parseBackQuery("?tab=value")).toBeNull();
  expect(parseBackQuery("q=acme&q=other")).toBeNull();
  expect(parseBackQuery("q=https%3A%2F%2Fevil.example")).toBe("q=https%3A%2F%2Fevil.example");
  expect(parseBackQuery("q=acme&unknown=1")).toBeNull();
  expect(parseBackQuery("x".repeat(1_001))).toBeNull();
  expect(parseBackQuery(undefined)).toBeNull();
  expect(parseDiscoveryTab("notes")).toBe("notes");
  expect(parseDiscoveryTab("commercial")).toBe("overview");
  expect(profileHref("en", "id", { tab: "journey", back: "q=acme&cursor=abc" })).toBe(
    "/en/admin/merchants/id?tab=journey&back=q%3Dacme%26cursor%3Dabc",
  );
});

test("follow-up presentation uses the Cairo calendar without inventing dates", () => {
  expect(cairoToday(new Date("2026-12-11T22:30:00Z"))).toBe("2026-12-12");
  expect(isPastDate("2026-12-10", "2026-12-11")).toBe(true);
  expect(isPastDate("2026-12-11", "2026-12-11")).toBe(false);
  expect(isPastDate(null, "2026-12-11")).toBe(false);
});

test("progressive directory filter copy distinguishes states and reset affordances", () => {
  for (const copy of [merchantDiscoveryCopy.en, merchantDiscoveryCopy.ar]) {
    expect(copy.directory.removeFilter).toContain("{label}");
    expect(copy.directory.showAllAttention).toContain("{count}");
    expect(copy.directory.archivedEmptyTitle).not.toBe(copy.directory.emptyTitle);
    expect(copy.directory.archivedEmptyTitle).not.toBe(copy.directory.noResultsTitle);
    expect(copy.directory.archivedEmptyTitle).not.toBe(copy.directory.emptyCursorTitle);
    expect(copy.directory.quickDue).toMatch(/due|مستحقة/i);
    expect(copy.directory.quickPilot).toMatch(/pilot|تجار/i);
    expect(copy.directory.quickArchived).toMatch(/archiv|مؤرشفة/i);
    expect(copy.directory.quickAll).toMatch(/active|نشط/i);
    expect(copy.directory.resetAll).toMatch(/reset|تعيين/i);
  }
});

test("journey and profile snapshot copy keep disclosures bounded and read-only", () => {
  for (const copy of [merchantDiscoveryCopy.en, merchantDiscoveryCopy.ar]) {
    expect(copy.journey.showAllMilestones).toContain("{count}");
    expect(copy.profile.snapshotTitle).not.toBe(copy.profile.editTitle);
    expect(copy.profile.editDisclosure).toMatch(/edit|تعديل/i);
    expect(copy.profile.recordSection).toMatch(/record|تسجيل/i);
  }
});

test("summarizeJourneyMilestones never suggests unknown milestones as actionable next steps", () => {
  const unknownOnly = summarizeJourneyMilestones([
    { key: "prospect_created", state: "observed" },
    { key: "first_real_order", state: "unknown" },
    { key: "pilot_participating", state: "not_applicable" },
  ]);
  expect(unknownOnly).toEqual({
    observedCount: 1,
    notYetCount: 0,
    unknownCount: 1,
    notApplicableCount: 1,
    nextMilestone: null,
  });

  const withNotYet = summarizeJourneyMilestones([
    { key: "prospect_created", state: "observed" },
    { key: "store_activated", state: "unknown" },
    { key: "store_ready", state: "not_yet" },
  ]);
  expect(withNotYet.nextMilestone).toEqual({ key: "store_ready", state: "not_yet" });
});

test("directory back context retains a maximum-length encoded non-Latin search with filters", () => {
  const query = new URLSearchParams({ q: "漢".repeat(100), archive: "all", primaryChannel: "telegram", pilotState: "participating", followUp: "due", followUpFrom: "2026-12-01", followUpThrough: "2026-12-31" }).toString();
  expect(query.length).toBeGreaterThan(1000);
  expect(parseBackQuery(query)).toBe(query);
  expect(parseBackQuery("q=" + "a".repeat(1536))).toBeNull();
});
