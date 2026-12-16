import { expect, test } from "vitest";
import {
  auditShippingZoneConflicts,
  findShippingZoneConflict,
  normalizeZoneDestinations,
  type ShippingZone,
} from "../../src/modules/stores";
import { normalizeDestination } from "../../src/modules/stores/destination-normalize";

function zone(overrides: Partial<ShippingZone> = {}): ShippingZone {
  return {
    id: "zone-1",
    storeId: "store-1",
    nameAr: "المجموعة",
    nameEn: "Group",
    feeMinor: 1_000,
    destinations: [],
    enabled: true,
    revision: 0,
    ...overrides,
  };
}

test("normalizeDestination collapses Arabic variants, casing and whitespace", () => {
  expect(normalizeDestination("  القاهرة  ")).toBe("قاهره");
  expect(normalizeDestination("الإسكندرية")).toBe(normalizeDestination("الاسكندريه"));
  expect(normalizeDestination("أسيوط")).toBe(normalizeDestination("اسيوط"));
  expect(normalizeDestination("CAIRO")).toBe(normalizeDestination("cairo"));
  expect(normalizeDestination("شبرا الخيمة")).toBe(normalizeDestination("شبرا   الخيمة"));
  // Translations and aliases stay distinct: normalization is not geocoding.
  expect(normalizeDestination("Cairo")).not.toBe(normalizeDestination("القاهرة"));
  expect(normalizeDestination("مصر")).not.toBe(normalizeDestination("القاهرة"));
});

test("normalizeZoneDestinations deduplicates after normalization and keeps the first spelling", () => {
  expect(normalizeZoneDestinations(["طنطا", "طنطا", "طنطا ", "طنطا"])).toEqual(["طنطا"]);
  expect(normalizeZoneDestinations(["الإسكندرية", "الاسكندرية"])).toEqual(["الإسكندرية"]);
  expect(normalizeZoneDestinations(["القاهرة", "الجيزة"])).toEqual(["القاهرة", "الجيزة"]);
});

test("findShippingZoneConflict reports the first overlapping active group", () => {
  const others = [
    zone({ id: "a", nameAr: "أ", nameEn: "A", destinations: ["القاهرة"], enabled: true }),
    zone({ id: "b", nameAr: "ب", nameEn: "B", destinations: ["أسيوط"], enabled: true }),
  ];
  const conflict = findShippingZoneConflict(
    zone({ id: "c", nameAr: "ج", nameEn: "C", destinations: ["الفيوم", "أسيوط"] }),
    others,
  );
  expect(conflict).toMatchObject({
    zoneId: "c",
    zoneNameAr: "ج",
    destination: "أسيوط",
    otherZoneId: "b",
    otherZoneNameAr: "ب",
  });
  // Disabled groups never conflict, and a group never conflicts with itself.
  expect(findShippingZoneConflict(
    zone({ id: "c", destinations: ["القاهرة"] }),
    [zone({ id: "c", destinations: ["القاهرة"], enabled: true })],
  )).toBeNull();
  expect(findShippingZoneConflict(
    zone({ id: "c", destinations: ["القاهرة"] }),
    [zone({ id: "a", destinations: ["القاهرة"], enabled: false })],
  )).toBeNull();
});

test("auditShippingZoneConflicts lists each overlap once and skips disabled groups", () => {
  const zones = [
    zone({ id: "a", nameAr: "أ", destinations: ["سوهاج"], enabled: true }),
    zone({ id: "b", nameAr: "ب", destinations: ["سوهاج", "أسيوط"], enabled: true }),
    zone({ id: "c", nameAr: "ج", destinations: ["سوهاج"], enabled: false }),
  ];
  const conflicts = auditShippingZoneConflicts(zones);
  expect(conflicts).toHaveLength(1);
  expect(conflicts[0]).toMatchObject({
    zoneId: "a",
    zoneNameAr: "أ",
    destination: "سوهاج",
    otherZoneId: "b",
    otherZoneNameAr: "ب",
  });
});

test("auditShippingZoneConflicts reports every conflicting group pair", () => {
  const zones = [
    zone({ id: "a", nameAr: "أ", destinations: ["سوهاج"], enabled: true }),
    zone({ id: "b", nameAr: "ب", destinations: ["سوهاج"], enabled: true }),
    zone({ id: "c", nameAr: "ج", destinations: ["سوهاج"], enabled: true }),
  ];

  const conflicts = auditShippingZoneConflicts(zones);
  expect(conflicts).toHaveLength(3);
  expect(conflicts.map(({ zoneId, otherZoneId }) => `${zoneId}:${otherZoneId}`))
    .toEqual(["a:b", "a:c", "b:c"]);
});
