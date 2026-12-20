import { createHash, randomUUID } from "node:crypto";
import { seedVerifiedFounder } from "../fixtures/founder-mfa";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import type { Database } from "../../src/db/types";
import { operationKeys, stores, storeShippingZones } from "../../src/db/schema";
import {
  authenticateSession,
  bootstrapFirstAdmin,
  type Principal,
} from "../../src/modules/identity";
import {
  acceptInvitation,
  auditShippingZoneConflicts,
  createDraftStore,
  createShippingZone,
  getShippingZoneCreateReceipt,
  getShippingZoneEditStatus,
  issueInvitation,
  listShippingZones,
  updateShippingZone,
  updateStoreSettings,
} from "../../src/modules/stores";
import {
  createDisposableDatabase,
  openDatabase,
  truncateIdentityTables,
  type DisposableDatabase,
} from "./support";
import { switchPricingMode } from "./shipping-settings";
import { canonicalShippingZoneCreateValues, type ShippingZoneCreateValues } from "../../src/shared/shipping-zone-create";

function commandDigest(values: ShippingZoneCreateValues) {
  return createHash("sha256").update(canonicalShippingZoneCreateValues(values)).digest("hex");
}

const PASSWORD = "correct horse battery staple";

let disposable: DisposableDatabase;
let db: Database;
let close: () => Promise<void>;

beforeAll(async () => {
  disposable = await createDisposableDatabase("shipping_zones");
  const connection = openDatabase(disposable.url);
  db = connection.db;
  close = connection.close;
});

afterAll(async () => {
  await close();
  await disposable.drop();
});

beforeEach(async () => {
  await truncateIdentityTables(db);
});

async function adminPrincipal(): Promise<Principal> {
  const user = await bootstrapFirstAdmin(db, { email: "admin@example.com", password: PASSWORD });
  return (await seedVerifiedFounder(db, user)).principal;
}

async function merchantFor(admin: Principal, storeId: string, email: string): Promise<Principal> {
  const invitation = await issueInvitation(db, admin, {
    storeId,
    email,
    role: "owner",
    ttlHours: 72,
    operationKey: randomUUID(),
  });
  if (!invitation.token) throw new Error("Expected a fresh invitation.");
  const accepted = await acceptInvitation(db, { ...invitation, password: PASSWORD });
  const principal = await authenticateSession(db, accepted.session.sessionToken);
  if (!principal) throw new Error("Expected an authenticated merchant.");
  return principal;
}

async function setupStore(input: { admin?: Principal; email?: string } = {}) {
  const admin = input.admin ?? await adminPrincipal();
  const store = await createDraftStore(db, admin, {
    name: "Zones Store",
    operationKey: randomUUID(),
  });
  const merchant = await merchantFor(
    admin,
    store.store.id,
    input.email ?? `zones-${randomUUID()}@example.com`,
  );
  await updateStoreSettings(db, merchant, {
    storeId: store.store.id,
    nameAr: "متجر النطاقات",
    nameEn: "Zones Store",
    greetingAr: "مرحبًا",
    greetingEn: "Welcome",
    supportPhone: "+201000000001",
    defaultLocale: "en",
    currency: "EGP",
    expectedRevision: 0,
    operationKey: randomUUID(),
  });
  await switchPricingMode(db, merchant, store.store.id, "area");
  return { admin, merchant, storeId: store.store.id };
}

test("M09/M12: creates a multi-destination group and rejects conflicting active destinations", async () => {
  const { merchant, storeId } = await setupStore();
  const cairo = await createShippingZone(db, merchant, {
    storeId,
    nameAr: "القاهرة الكبرى",
    nameEn: "Greater Cairo",
    feeMinor: 5_000,
    destinations: ["القاهرة", "الجيزة", "شبرا الخيمة"],
    enabled: true,
    operationKey: randomUUID(),
  });
  expect(cairo.destinations).toEqual(["القاهرة", "الجيزة", "شبرا الخيمة"]);

  const conflict = createShippingZone(db, merchant, {
    storeId,
    nameAr: "المركز",
    nameEn: "Downtown",
    feeMinor: 6_000,
    destinations: ["المنيل", "القاهره"],
    enabled: true,
    operationKey: randomUUID(),
  });
  await expect(conflict).rejects.toMatchObject({
    code: "shipping_destination_conflict",
    field: "destinations",
    details: expect.objectContaining({
      destination: "القاهره",
      zoneNameAr: "القاهرة الكبرى",
      zoneNameEn: "Greater Cairo",
    }),
  });
});

test("normalizes Arabic variants, casing and whitespace before comparing", async () => {
  const { merchant, storeId } = await setupStore();
  await createShippingZone(db, merchant, {
    storeId,
    nameAr: "الإسكندرية",
    nameEn: "Alexandria",
    feeMinor: 7_000,
    destinations: ["الاسكندرية", "  برج العرب  "],
    enabled: true,
    operationKey: randomUUID(),
  });
  // "الإسكندرية" (with hamza + article) conflicts with "الاسكندرية".
  await expect(createShippingZone(db, merchant, {
    storeId,
    nameAr: "الساحل",
    nameEn: "Coast",
    feeMinor: 8_000,
    destinations: ["الإسكندرية"],
    enabled: true,
    operationKey: randomUUID(),
  })).rejects.toMatchObject({ code: "shipping_destination_conflict" });
  // Duplicates within one group collapse to the first spelling.
  const group = await createShippingZone(db, merchant, {
    storeId,
    nameAr: "الدلتا",
    nameEn: "Delta",
    feeMinor: 6_000,
    destinations: ["طنطا", "طنطا", "طنطا "],
    enabled: true,
    operationKey: randomUUID(),
  });
  expect(group.destinations).toEqual(["طنطا"]);
});

test("disabled groups never conflict and reactivation re-checks", async () => {
  const { merchant, storeId } = await setupStore();
  const cairo = await createShippingZone(db, merchant, {
    storeId,
    nameAr: "القاهرة",
    nameEn: "Cairo",
    feeMinor: 5_000,
    destinations: ["القاهرة"],
    enabled: true,
    operationKey: randomUUID(),
  });
  const dormant = await createShippingZone(db, merchant, {
    storeId,
    nameAr: "القديمة",
    nameEn: "Old Cairo",
    feeMinor: 5_500,
    destinations: ["القاهرة القديمة"],
    enabled: false,
    operationKey: randomUUID(),
  });

  // Disabled groups can overlap freely.
  await updateShippingZone(db, merchant, {
    storeId,
    zoneId: dormant.id,
    nameAr: "القديمة",
    nameEn: "Old Cairo",
    feeMinor: 5_500,
    destinations: ["القاهرة"],
    enabled: false,
    expectedRevision: dormant.revision,
    operationKey: randomUUID(),
  });

  // Reactivating the overlap is rejected with the conflicting group named.
  await expect(updateShippingZone(db, merchant, {
    storeId,
    zoneId: dormant.id,
    nameAr: "القديمة",
    nameEn: "Old Cairo",
    feeMinor: 5_500,
    destinations: ["القاهرة"],
    enabled: true,
    expectedRevision: dormant.revision + 1,
    operationKey: randomUUID(),
  })).rejects.toMatchObject({
    code: "shipping_destination_conflict",
    details: expect.objectContaining({ zoneId: cairo.id }),
  });

  // Disabling the first group resolves the conflict; edits then work.
  await updateShippingZone(db, merchant, {
    storeId,
    zoneId: cairo.id,
    nameAr: "القاهرة",
    nameEn: "Cairo",
    feeMinor: 5_000,
    destinations: ["القاهرة"],
    enabled: false,
    expectedRevision: cairo.revision,
    operationKey: randomUUID(),
  });
  const reactivated = await updateShippingZone(db, merchant, {
    storeId,
    zoneId: dormant.id,
    nameAr: "القديمة",
    nameEn: "Old Cairo",
    feeMinor: 5_500,
    destinations: ["القاهرة"],
    enabled: true,
    expectedRevision: dormant.revision + 1,
    operationKey: randomUUID(),
  });
  expect(reactivated.enabled).toBe(true);
});

test("M18: competing concurrent creates cannot both keep the conflicting destination", async () => {
  const { merchant, storeId } = await setupStore();
  const create = (nameAr: string, destinations: string[]) =>
    createShippingZone(db, merchant, {
      storeId,
      nameAr,
      nameEn: nameAr,
      feeMinor: 4_000,
      destinations,
      enabled: true,
      operationKey: randomUUID(),
    });
  const results = await Promise.allSettled([
    create("المجموعة أ", ["المنصورة"]),
    create("المجموعة ب", ["المنصورة"]),
  ]);
  const fulfilled = results.filter((result) => result.status === "fulfilled");
  const rejected = results.filter((result) => result.status === "rejected");
  expect(fulfilled).toHaveLength(1);
  expect(rejected).toHaveLength(1);
  expect(rejected[0]).toMatchObject({ reason: { code: "shipping_destination_conflict" } });
  const zones = await listShippingZones(db, merchant, storeId);
  expect(zones.filter((zone) => zone.enabled)).toHaveLength(1);
});

test("M19: legacy conflicting data is audited non-destructively and resolved by editing one group", async () => {
  const { merchant, storeId } = await setupStore();
  // Simulate legacy rows that share a destination.
  await db.insert(storeShippingZones).values([
    {
      storeId,
      nameAr: "أ",
      nameEn: "A",
      feeMinor: 1_000,
      destinations: ["سوهاج"],
      enabled: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    },
    {
      storeId,
      nameAr: "ب",
      nameEn: "B",
      feeMinor: 2_000,
      destinations: ["سوهاج", "أسيوط"],
      enabled: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    },
  ]);

  const zones = await listShippingZones(db, merchant, storeId);
  const conflicts = auditShippingZoneConflicts(zones);
  expect(conflicts).toHaveLength(1);
  expect(conflicts[0]).toMatchObject({
    destination: "سوهاج",
  });
  const names = [conflicts[0].zoneNameAr, conflicts[0].otherZoneNameAr].sort();
  expect(names).toEqual(["أ", "ب"]);

  // Nothing was silently deleted or reassigned.
  expect(zones).toHaveLength(2);
  const [legacy] = zones;

  // Edits that keep the overlap are rejected with the resolution path.
  await expect(updateShippingZone(db, merchant, {
    storeId,
    zoneId: legacy.id,
    nameAr: "أ",
    nameEn: "A",
    feeMinor: 1_500,
    destinations: ["سوهاج"],
    enabled: true,
    expectedRevision: legacy.revision,
    operationKey: randomUUID(),
  })).rejects.toMatchObject({ code: "shipping_destination_conflict" });

  // Disabling one legacy group resolves it without deleting any data.
  const resolved = await updateShippingZone(db, merchant, {
    storeId,
    zoneId: legacy.id,
    nameAr: "أ",
    nameEn: "A",
    feeMinor: 1_500,
    destinations: ["سوهاج"],
    enabled: false,
    expectedRevision: legacy.revision,
    operationKey: randomUUID(),
  });
  expect(resolved.enabled).toBe(false);
  expect(await listShippingZones(db, merchant, storeId)).toHaveLength(2);
});

test("tenant isolation: the same destination is fine across different stores", async () => {
  const admin = await adminPrincipal();
  const first = await setupStore({ admin, email: "first-zones@example.com" });
  const second = await setupStore({ admin, email: `second-${randomUUID()}@example.com` });
  await createShippingZone(db, first.merchant, {
    storeId: first.storeId,
    nameAr: "القاهرة",
    nameEn: "Cairo",
    feeMinor: 5_000,
    destinations: ["القاهرة"],
    enabled: true,
    operationKey: randomUUID(),
  });
  const other = await createShippingZone(db, second.merchant, {
    storeId: second.storeId,
    nameAr: "القاهرة",
    nameEn: "Cairo",
    feeMinor: 4_000,
    destinations: ["القاهرة"],
    enabled: true,
    operationKey: randomUUID(),
  });
  expect(other.storeId).toBe(second.storeId);

  // A merchant cannot create groups in another store's group set.
  await expect(createShippingZone(db, second.merchant, {
    storeId: first.storeId,
    nameAr: "أخرى",
    nameEn: "Other",
    feeMinor: 1_000,
    destinations: ["الفيوم"],
    enabled: true,
    operationKey: randomUUID(),
  })).rejects.toMatchObject({ code: "forbidden" });
});

test("R02: omitted destinations preserve the stored list and validate the effective result", async () => {
  const { merchant, storeId } = await setupStore();
  await createShippingZone(db, merchant, {
    storeId,
    nameAr: "سوهاج",
    nameEn: "Sohag",
    feeMinor: 5_000,
    destinations: ["سوهاج"],
    enabled: true,
    operationKey: randomUUID(),
  });
  const dormant = await createShippingZone(db, merchant, {
    storeId,
    nameAr: "الصعيد",
    nameEn: "Upper Egypt",
    feeMinor: 6_000,
    destinations: ["سوهاج"],
    enabled: false,
    operationKey: randomUUID(),
  });

  // Renaming a disabled group without destinations preserves its list.
  const renamed = await updateShippingZone(db, merchant, {
    storeId,
    zoneId: dormant.id,
    nameAr: "جنوب مصر",
    nameEn: "South Egypt",
    feeMinor: 6_000,
    enabled: false,
    expectedRevision: dormant.revision,
    operationKey: randomUUID(),
  });
  expect(renamed.destinations).toEqual(["سوهاج"]);

  // Reactivating without destinations must validate the STORED list: the
  // overlap with the active Sohag group is rejected, not silently allowed.
  await expect(updateShippingZone(db, merchant, {
    storeId,
    zoneId: dormant.id,
    nameAr: "جنوب مصر",
    nameEn: "South Egypt",
    feeMinor: 6_000,
    enabled: true,
    expectedRevision: renamed.revision,
    operationKey: randomUUID(),
  })).rejects.toMatchObject({
    code: "shipping_destination_conflict",
    details: expect.objectContaining({ destination: "سوهاج" }),
  });
  const zones = await listShippingZones(db, merchant, storeId);
  const stillDormant = zones.find((zone) => zone.id === dormant.id);
  expect(stillDormant).toMatchObject({ enabled: false, destinations: ["سوهاج"] });
});

test("R02: concurrent reactivations of overlapping groups have exactly one winner", async () => {
  const { merchant, storeId } = await setupStore();
  const first = await createShippingZone(db, merchant, {
    storeId,
    nameAr: "أ",
    nameEn: "A",
    feeMinor: 1_000,
    destinations: ["الفيوم"],
    enabled: false,
    operationKey: randomUUID(),
  });
  const second = await createShippingZone(db, merchant, {
    storeId,
    nameAr: "ب",
    nameEn: "B",
    feeMinor: 2_000,
    destinations: ["الفيوم"],
    enabled: false,
    operationKey: randomUUID(),
  });
  const results = await Promise.allSettled([
    updateShippingZone(db, merchant, {
      storeId,
      zoneId: first.id,
      nameAr: "أ",
      nameEn: "A",
      feeMinor: 1_000,
      enabled: true,
      expectedRevision: first.revision,
      operationKey: randomUUID(),
    }),
    updateShippingZone(db, merchant, {
      storeId,
      zoneId: second.id,
      nameAr: "ب",
      nameEn: "B",
      feeMinor: 2_000,
      enabled: true,
      expectedRevision: second.revision,
      operationKey: randomUUID(),
    }),
  ]);
  const fulfilled = results.filter((result) => result.status === "fulfilled");
  const rejected = results.filter((result) => result.status === "rejected");
  expect(fulfilled).toHaveLength(1);
  expect(rejected).toHaveLength(1);
  expect(rejected[0]).toMatchObject({ reason: { code: "shipping_destination_conflict" } });
  const zones = await listShippingZones(db, merchant, storeId);
  expect(zones.filter((zone) => zone.enabled)).toHaveLength(1);
});

test("R02: conflict detection covers groups beyond the first fifty rows", async () => {
  const { merchant, storeId } = await setupStore();
  // Fill beyond the old display limit so the conflicting group is row 51+.
  for (let index = 0; index < 52; index++) {
    await createShippingZone(db, merchant, {
      storeId,
      nameAr: `مجموعة ${index}`,
      nameEn: `Group ${index}`,
      feeMinor: 1_000,
      destinations: [`وجهة ${index}`],
      enabled: true,
      operationKey: randomUUID(),
    });
  }
  const fiftyFirst = await createShippingZone(db, merchant, {
    storeId,
    nameAr: "أسوان",
    nameEn: "Aswan",
    feeMinor: 3_000,
    destinations: ["أسوان"],
    enabled: true,
    operationKey: randomUUID(),
  });
  // The overlap sits on the 54th row — beyond any display-sized page.
  await expect(createShippingZone(db, merchant, {
    storeId,
    nameAr: "النوبة",
    nameEn: "Nubia",
    feeMinor: 4_000,
    destinations: ["أسوان"],
    enabled: true,
    operationKey: randomUUID(),
  })).rejects.toMatchObject({
    code: "shipping_destination_conflict",
    details: expect.objectContaining({ zoneId: fiftyFirst.id }),
  });
  // Every historical group stays visible (no artificial row limit).
  const zones = await listShippingZones(db, merchant, storeId);
  expect(zones.length).toBeGreaterThan(50);
  expect(zones.some((zone) => zone.id === fiftyFirst.id)).toBe(true);
});

test("a zone edit receipt binds the exact normalized command and never overwrites a later edit", async () => {
  const { merchant, storeId } = await setupStore();
  const base = { storeId, nameAr: "القاهرة", nameEn: "Cairo", feeMinor: 3000, enabled: true };
  const zone = await createShippingZone(db, merchant, { ...base, operationKey: randomUUID() });
  const other = await createShippingZone(db, merchant, {
    ...base, nameAr: "القناة", nameEn: "Canal", operationKey: randomUUID(),
  });
  const command = {
    ...base, zoneId: zone.id, expectedRevision: 0, operationKey: randomUUID(),
    feeMinor: 3500, destinations: ["Cairo"],
  };
  expect(await updateShippingZone(db, merchant, command)).toMatchObject({ id: zone.id, revision: 1, replayed: false });
  expect(await updateShippingZone(db, merchant, { ...command, nameEn: " Cairo ", destinations: ["Cairo", "Cairo"] }))
    .toMatchObject({ id: zone.id, revision: 1, replayed: true });
  await expect(updateShippingZone(db, merchant, { ...command, zoneId: other.id }))
    .rejects.toMatchObject({ code: "conflict" });
  await expect(updateShippingZone(db, merchant, { ...command, feeMinor: 4500 }))
    .rejects.toMatchObject({ code: "conflict" });
  await expect(updateShippingZone(db, merchant, { ...command, destinations: [] }))
    .rejects.toMatchObject({ code: "conflict" });
  const legacyKey = randomUUID();
  await db.insert(operationKeys).values({
    actorUserId: merchant.userId, operation: "store.zone.update:" + storeId, key: legacyKey,
    result: { zoneId: zone.id, storeId, revision: 1 },
  });
  await expect(updateShippingZone(db, merchant, { ...command, operationKey: legacyKey }))
    .rejects.toMatchObject({ code: "conflict" });

  await updateShippingZone(db, merchant, { ...command, expectedRevision: 1, operationKey: randomUUID(), feeMinor: 3800 });
  expect(await updateShippingZone(db, merchant, command))
    .toMatchObject({ id: zone.id, revision: 2, feeMinor: 3800, replayed: true });
  expect(await listShippingZones(db, merchant, storeId)).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: zone.id, revision: 2, feeMinor: 3800 }),
    expect.objectContaining({ id: other.id, revision: 0, feeMinor: 3000 }),
  ]));
});

test("shipping zone edit status exposes only the revision of an editable same-store group", async () => {
  const { admin, merchant, storeId } = await setupStore();
  const foreign = await setupStore({ admin });
  const base = { nameAr: "القاهرة", nameEn: "Cairo", feeMinor: 3000, enabled: false };
  const zone = await createShippingZone(db, merchant, { ...base, storeId, operationKey: randomUUID() });
  const other = await createShippingZone(db, foreign.merchant, {
    ...base, storeId: foreign.storeId, operationKey: randomUUID(),
  });
  expect(await getShippingZoneEditStatus(db, merchant, storeId, zone.id))
    .toEqual({ id: zone.id, storeId, revision: 0 });
  await expect(getShippingZoneEditStatus(db, merchant, storeId, other.id)).rejects.toMatchObject({ code: "not_found" });
  await expect(getShippingZoneEditStatus(db, merchant, storeId, randomUUID())).rejects.toMatchObject({ code: "not_found" });
  await expect(getShippingZoneEditStatus(db, merchant, foreign.storeId, other.id)).rejects.toMatchObject({ code: "forbidden" });
  await db.update(stores).set({ status: "suspended" }).where(eq(stores.id, storeId));
  await expect(getShippingZoneEditStatus(db, merchant, storeId, zone.id)).rejects.toMatchObject({ code: "store_suspended" });
});

test("shipping group create reads only the actor's bound receipt and cannot replay amended values", async () => {
  const { admin, merchant, storeId } = await setupStore();
  const colleague = await merchantFor(admin, storeId, `colleague-${randomUUID()}@example.com`);
  const foreign = await setupStore({ admin });
  const command = {
    storeId, nameAr: "القاهرة", nameEn: "Cairo", feeMinor: 2500, destinations: ["Cairo"],
    enabled: true, operationKey: randomUUID(),
  };
  const digest = commandDigest(command);
  expect(await getShippingZoneCreateReceipt(db, merchant, storeId, command.operationKey, digest)).toEqual({ status: "missing" });
  const zone = await createShippingZone(db, merchant, command);
  expect(await getShippingZoneCreateReceipt(db, merchant, storeId, command.operationKey, digest))
    .toEqual({ status: "saved", id: zone.id, feeMinor: 2500 });
  expect(await getShippingZoneCreateReceipt(db, merchant, storeId, command.operationKey, null))
    .toEqual({ status: "previously-saved", id: zone.id, feeMinor: 2500, commandDigest: digest });
  expect(await getShippingZoneCreateReceipt(db, merchant, storeId, command.operationKey,
    commandDigest({ ...command, destinations: ["Different destination"] }))).toEqual({ status: "review" });
  await expect(getShippingZoneCreateReceipt(db, merchant, storeId, command.operationKey, "a".repeat(65)))
    .rejects.toMatchObject({ code: "invalid_input", field: "commandDigest" });
  expect(await getShippingZoneCreateReceipt(db, colleague, storeId, command.operationKey, digest)).toEqual({ status: "missing" });
  await expect(getShippingZoneCreateReceipt(db, foreign.merchant, storeId, command.operationKey, digest))
    .rejects.toMatchObject({ code: "forbidden" });
  await expect(getShippingZoneCreateReceipt(db, merchant, storeId, "a".repeat(100), digest))
    .rejects.toMatchObject({ code: "invalid_input", field: "operationKey" });

  expect(await createShippingZone(db, merchant, { ...command, nameEn: " Cairo ", destinations: ["Cairo", "Cairo"] }))
    .toMatchObject({ id: zone.id, feeMinor: 2500, revision: 0, replayed: true });
  for (const amended of [{ feeMinor: 4000 }, { destinations: [] }, { nameEn: "Giza" }, { enabled: false }]) {
    await expect(createShippingZone(db, merchant, { ...command, ...amended })).rejects.toMatchObject({ code: "conflict" });
  }
  expect(await listShippingZones(db, merchant, storeId)).toEqual([
    expect.objectContaining({ id: zone.id, feeMinor: 2500, revision: 0 }),
  ]);

  await db.update(stores).set({ status: "suspended" }).where(eq(stores.id, storeId));
  await expect(getShippingZoneCreateReceipt(db, merchant, storeId, command.operationKey, digest))
    .rejects.toMatchObject({ code: "store_suspended" });
});

test("legacy receipts and newer groups require review rather than a false create acknowledgment", async () => {
  const { merchant, storeId } = await setupStore();
  const command = {
    storeId, nameAr: "القاهرة", nameEn: "Cairo", feeMinor: 2500, enabled: true, operationKey: randomUUID(),
  };
  const digest = commandDigest({ ...command, destinations: [] });
  const zone = await createShippingZone(db, merchant, command);
  // Omitted and empty destinations are the same persisted intent.
  expect(await createShippingZone(db, merchant, { ...command, destinations: [] }))
    .toMatchObject({ id: zone.id, feeMinor: 2500, revision: 0, replayed: true });

  const legacyKey = randomUUID();
  await db.insert(operationKeys).values({
    actorUserId: merchant.userId, operation: "store.zone.create:" + storeId, key: legacyKey,
    result: { zoneId: zone.id, storeId },
  });
  expect(await getShippingZoneCreateReceipt(db, merchant, storeId, legacyKey, digest)).toEqual({ status: "review" });
  await expect(createShippingZone(db, merchant, { ...command, operationKey: legacyKey }))
    .rejects.toMatchObject({ code: "conflict" });

  await updateShippingZone(db, merchant, {
    ...command, zoneId: zone.id, feeMinor: 4000, expectedRevision: 0, operationKey: randomUUID(),
  });
  expect(await getShippingZoneCreateReceipt(db, merchant, storeId, command.operationKey, digest)).toEqual({ status: "review" });
  await expect(createShippingZone(db, merchant, command)).rejects.toMatchObject({ code: "stale_revision" });
  expect(await listShippingZones(db, merchant, storeId)).toEqual([
    expect.objectContaining({ id: zone.id, feeMinor: 4000, revision: 1 }),
  ]);
});
