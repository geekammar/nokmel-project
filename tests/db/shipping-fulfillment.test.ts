import { randomUUID } from "node:crypto";
import { seedVerifiedFounder } from "../fixtures/founder-mfa";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import type { Database } from "../../src/db/types";
import { operationKeys, stores, storeShippingZones } from "../../src/db/schema";
import {
  authenticateSession,
  bootstrapFirstAdmin,
  type Principal,
} from "../../src/modules/identity";
import {
  acceptInvitation,
  createDraftStore,
  createShippingZone,
  getEditableSettingsRevision,
  getShippingFulfillmentSettings,
  getStoreSettings,
  issueInvitation,
  listEnabledShippingZones,
  listShippingZones,
  updateShippingFulfillmentSettings,
  updateStoreSettings,
} from "../../src/modules/stores";
import { updateManualWalletSettings } from "../../src/modules/payments";
import {
  createDisposableDatabase,
  openDatabase,
  truncateIdentityTables,
  type DisposableDatabase,
} from "./support";

const PASSWORD = "correct horse battery staple";

let disposable: DisposableDatabase;
let db: Database;
let close: () => Promise<void>;

beforeAll(async () => {
  disposable = await createDisposableDatabase("shipping_fulfillment");
  const connection = openDatabase(disposable.url);
  db = connection.db;
  close = connection.close;
});

afterAll(async () => {
  await close();
  await disposable.drop();
});

afterEach(() => vi.unstubAllEnvs());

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
    name: "Fulfillment Store",
    operationKey: randomUUID(),
  });
  const merchant = await merchantFor(
    admin,
    store.store.id,
    input.email ?? `fulfillment-${randomUUID()}@example.com`,
  );
  await updateStoreSettings(db, merchant, {
    storeId: store.store.id,
    nameAr: "متجر التنفيذ",
    nameEn: "Fulfillment Store",
    greetingAr: "مرحبًا",
    greetingEn: "Welcome",
    supportPhone: "+201000000001",
    defaultLocale: "en",
    currency: "EGP",
    expectedRevision: 0,
    operationKey: randomUUID(),
  });
  return { admin, merchant, storeId: store.store.id };
}

async function save(
  merchant: Principal,
  storeId: string,
  input: Partial<Parameters<typeof updateShippingFulfillmentSettings>[2]> = {},
) {
  const current = await getShippingFulfillmentSettings(db, merchant, storeId);
  return updateShippingFulfillmentSettings(db, merchant, {
    storeId,
    fulfillmentMethod: input.fulfillmentMethod ?? current.fulfillmentMethod,
    pickupInstructionsAr: input.pickupInstructionsAr ?? current.pickupInstructionsAr,
    pickupInstructionsEn: input.pickupInstructionsEn ?? current.pickupInstructionsEn,
    pickupCustomerNameRequirement:
      input.pickupCustomerNameRequirement ?? current.pickupCustomerNameRequirement,
    pickupCustomerPhoneRequirement:
      input.pickupCustomerPhoneRequirement ?? current.pickupCustomerPhoneRequirement,
    pricingMode: input.pricingMode ?? current.pricingMode,
    fixedFeeMinor: input.fixedFeeMinor,
    replaceDefaultGroup: input.replaceDefaultGroup,
    otherAreaPolicy: input.otherAreaPolicy,
    defaultGroupId: input.defaultGroupId,
    expectedRevision: input.expectedRevision ?? current.settingsRevision,
    operationKey: input.operationKey ?? randomUUID(),
  });
}

test("M01: a newly created delivery store defaults to explicit free shipping", async () => {
  const { merchant, storeId } = await setupStore();
  const view = await getShippingFulfillmentSettings(db, merchant, storeId);
  expect(view).toMatchObject({
    fulfillmentMethod: "delivery",
    pricingMode: "free",
    fixedFeeMinor: 0,
    otherAreaFeeMinor: 0,
    legacyDefaultZone: false,
  });
  const [store] = await db.select().from(stores).where(eq(stores.id, storeId));
  const [zone] = await db
    .select()
    .from(storeShippingZones)
    .where(eq(storeShippingZones.id, store!.telegramDefaultZoneId!));
  expect(zone).toMatchObject({ flatRate: true, feeMinor: 0, enabled: true });
  // The synthetic free-shipping zone is never a buyer-selectable group.
  const selectable = await listEnabledShippingZones(db, storeId);
  expect(selectable).toHaveLength(0);
  const merchantGroups = await listShippingZones(db, merchant, storeId);
  expect(merchantGroups).toHaveLength(0);
});

test("M03/M04/M05: free, fixed and area pricing save and round-trip", async () => {
  const { merchant, storeId } = await setupStore();

  const fixed = await save(merchant, storeId, { pricingMode: "fixed", fixedFeeMinor: 5_500 });
  expect(fixed.settings).toMatchObject({ pricingMode: "fixed", fixedFeeMinor: 5_500 });

  const free = await save(merchant, storeId, { pricingMode: "free" });
  expect(free.settings).toMatchObject({ pricingMode: "free", fixedFeeMinor: 0 });

  // New stores are created with an explicit zero Other-area fee, so entering
  // area pricing keeps the explicit free coverage without any NULL inference.
  const area = await save(merchant, storeId, { pricingMode: "area" });
  expect(area.settings).toMatchObject({ pricingMode: "area", otherAreaFeeMinor: 0 });
  const merchantGroups = await listShippingZones(db, merchant, storeId);
  expect(merchantGroups).toHaveLength(0);
  const [flatRate] = await db
    .select()
    .from(storeShippingZones)
    .where(eq(storeShippingZones.flatRate, true));
  expect(flatRate.enabled).toBe(false);

  // A fixed fee above zero is required for the fixed mode.
  await expect(save(merchant, storeId, { pricingMode: "fixed", fixedFeeMinor: 0 }))
    .rejects.toMatchObject({ code: "invalid_input", field: "fixedFeeMinor" });
  await expect(save(merchant, storeId, { pricingMode: "fixed", fixedFeeMinor: -5 }))
    .rejects.toMatchObject({ code: "invalid_input" });
});

test("M06/M07/M08: Other-area policies map to explicit free, fixed fee and inquiry", async () => {
  const { merchant, storeId } = await setupStore();
  await save(merchant, storeId, { pricingMode: "area" });

  const inquiry = await save(merchant, storeId, {
    pricingMode: "area",
    otherAreaPolicy: { kind: "inquiry" },
  });
  expect(inquiry.settings.otherAreaFeeMinor).toBeNull();

  const free = await save(merchant, storeId, {
    pricingMode: "area",
    otherAreaPolicy: { kind: "free" },
  });
  expect(free.settings.otherAreaFeeMinor).toBe(0);

  const fixed = await save(merchant, storeId, {
    pricingMode: "area",
    otherAreaPolicy: { kind: "fixed", feeMinor: 6_000 },
  });
  expect(fixed.settings.otherAreaFeeMinor).toBe(6_000);

  // The policy only applies to area pricing.
  await save(merchant, storeId, { pricingMode: "fixed", fixedFeeMinor: 3_000 });
  await expect(save(merchant, storeId, {
    pricingMode: "fixed",
    fixedFeeMinor: 3_000,
    otherAreaPolicy: { kind: "free" },
  })).rejects.toMatchObject({ code: "invalid_input", field: "otherAreaPolicy" });
  // The saved other-area fee survives the fixed mode unchanged.
  expect((await getShippingFulfillmentSettings(db, merchant, storeId)).otherAreaFeeMinor)
    .toBe(6_000);
});

test("M14: switching modes preserves groups, their fees and the Other-area policy", async () => {
  const { merchant, storeId } = await setupStore();
  const group = await createShippingZone(db, merchant, {
    storeId,
    nameAr: "الإسكندرية",
    nameEn: "Alexandria",
    feeMinor: 7_000,
    destinations: ["الإسكندرية", "برج العرب"],
    enabled: true,
    operationKey: randomUUID(),
  });
  await save(merchant, storeId, {
    pricingMode: "area",
    otherAreaPolicy: { kind: "fixed", feeMinor: 9_000 },
  });

  await save(merchant, storeId, { pricingMode: "free" });
  await save(merchant, storeId, { pricingMode: "fixed", fixedFeeMinor: 4_000 });
  await save(merchant, storeId, { pricingMode: "area" });

  const groups = await listShippingZones(db, merchant, storeId);
  expect(groups).toHaveLength(1);
  expect(groups[0]).toMatchObject({ id: group.id, feeMinor: 7_000, enabled: true });
  expect((await getShippingFulfillmentSettings(db, merchant, storeId))).toMatchObject({
    pricingMode: "area",
    otherAreaFeeMinor: 9_000,
  });
});

test("M15: pickup saves instructions and requirements and keeps delivery pricing saved", async () => {
  const { merchant, storeId } = await setupStore();
  await updateManualWalletSettings(db, merchant, {
    storeId,
    enabled: true,
    recipientName: "Nokmel Wallet",
    recipientPhone: "01000000000",
    instructionsAr: "حوّل المبلغ ثم أرسل الإثبات هنا.",
    instructionsEn: "Send the amount, then submit proof here.",
    expiryHours: 24,
    expectedRevision: 0,
    operationKey: randomUUID(),
  });
  await save(merchant, storeId, { pricingMode: "fixed", fixedFeeMinor: 3_000 });

  const pickup = await save(merchant, storeId, {
    fulfillmentMethod: "pickup",
    pickupInstructionsAr: "الاستلام من الفرع.",
    pickupInstructionsEn: "Pick up from the branch.",
    pickupCustomerNameRequirement: "optional",
    pickupCustomerPhoneRequirement: "hidden",
  });
  expect(pickup.settings).toMatchObject({
    fulfillmentMethod: "pickup",
    pickupCustomerNameRequirement: "optional",
    pickupCustomerPhoneRequirement: "hidden",
  });

  // Delivery pricing is kept for later use.
  const delivery = await save(merchant, storeId, {
    fulfillmentMethod: "delivery",
    pricingMode: "fixed",
    fixedFeeMinor: 3_000,
  });
  expect(delivery.settings).toMatchObject({ pricingMode: "fixed", fixedFeeMinor: 3_000 });

  // Pickup still requires Arabic and English instructions and a ready wallet.
  await updateManualWalletSettings(db, merchant, {
    storeId,
    enabled: false,
    recipientName: "Nokmel Wallet",
    recipientPhone: "01000000000",
    instructionsAr: "حوّل المبلغ ثم أرسل الإثبات هنا.",
    instructionsEn: "Send the amount, then submit proof here.",
    expiryHours: 24,
    expectedRevision: 1,
    operationKey: randomUUID(),
  });
  await expect(save(merchant, storeId, { fulfillmentMethod: "pickup" }))
    .rejects.toMatchObject({ code: "pickup_payment_unavailable" });
  await expect(save(merchant, storeId, {
    fulfillmentMethod: "pickup",
    pickupInstructionsAr: "",
    pricingMode: "fixed",
    fixedFeeMinor: 3_000,
  })).rejects.toMatchObject({ code: "invalid_input", field: "pickupInstructionsAr" });
});

test("M13: mutations are store-scoped and permission-checked", async () => {
  const admin = await adminPrincipal();
  const first = await setupStore({ admin, email: "first-fulfillment@example.com" });
  const second = await setupStore({ admin, email: `second-${randomUUID()}@example.com` });
  await expect(save(second.merchant, first.storeId, { pricingMode: "fixed", fixedFeeMinor: 1_000 }))
    .rejects.toMatchObject({ code: "forbidden" });
});

test("saves are idempotent per operation key and reject stale revisions", async () => {
  const { merchant, storeId } = await setupStore();
  const current = await getShippingFulfillmentSettings(db, merchant, storeId);
  const operationKey = randomUUID();
  const first = await save(merchant, storeId, {
    pricingMode: "fixed",
    fixedFeeMinor: 2_000,
    operationKey,
  });
  expect(first.replayed).toBe(false);
  const replay = await save(merchant, storeId, {
    pricingMode: "fixed",
    fixedFeeMinor: 2_000,
    expectedRevision: current.settingsRevision,
    operationKey,
  });
  expect(replay.replayed).toBe(true);
  expect(replay.settings.fixedFeeMinor).toBe(2_000);

  await expect(save(merchant, storeId, {
    pricingMode: "fixed",
    fixedFeeMinor: 9_000,
    expectedRevision: current.settingsRevision,
    operationKey,
  })).rejects.toMatchObject({ code: "conflict" });

  await expect(save(merchant, storeId, {
    pricingMode: "fixed",
    fixedFeeMinor: 2_000,
    expectedRevision: current.settingsRevision,
  })).rejects.toMatchObject({ code: "stale_revision" });
});

test("a lost shipping save cannot acknowledge a later settings revision", async () => {
  const { merchant, storeId } = await setupStore();
  const { settingsRevision } = await getShippingFulfillmentSettings(db, merchant, storeId);
  const first = { pricingMode: "fixed", fixedFeeMinor: 2500, operationKey: randomUUID(), expectedRevision: settingsRevision } as const;
  await expect(save(merchant, storeId, first)).resolves.toMatchObject({
    replayed: false, settings: { settingsRevision: settingsRevision + 1 },
  });
  await expect(getEditableSettingsRevision(db, merchant, storeId)).resolves.toEqual({
    id: storeId, storeId, revision: settingsRevision + 1,
  });
  await save(merchant, storeId, { ...first, fixedFeeMinor: 3000, operationKey: randomUUID(), expectedRevision: settingsRevision + 1 });
  await expect(save(merchant, storeId, first)).rejects.toMatchObject({ code: "conflict" });
  expect(await getShippingFulfillmentSettings(db, merchant, storeId)).toMatchObject({
    fixedFeeMinor: 3000, settingsRevision: settingsRevision + 2,
  });
});

test("storefront receipts bind normalized intent and never adopt a later saved version", async () => {
  const { merchant, storeId, admin } = await setupStore();
  const other = await setupStore({ admin });
  const { settings } = await getStoreSettings(db, merchant, storeId);
  const first = {
    storeId, nameAr: settings.nameAr, nameEn: "Changed in first tab", greetingAr: settings.greetingAr,
    greetingEn: settings.greetingEn, supportPhone: settings.supportPhone, defaultLocale: settings.defaultLocale,
    currency: settings.currency, expectedRevision: settings.settingsRevision, operationKey: randomUUID(),
  };
  await expect(updateStoreSettings(db, merchant, first)).resolves.toMatchObject({
    replayed: false, settingsRevision: first.expectedRevision + 1,
  });
  await expect(updateStoreSettings(db, merchant, { ...first, nameEn: "  Changed in first tab  " })).resolves.toMatchObject({
    replayed: true, settingsRevision: first.expectedRevision + 1,
  });
  await expect(updateStoreSettings(db, merchant, { ...first, nameEn: "Other intent" })).rejects.toMatchObject({ code: "conflict" });
  await expect(updateStoreSettings(db, merchant, { ...first, expectedRevision: first.expectedRevision + 1 }))
    .rejects.toMatchObject({ code: "conflict" });
  await expect(getEditableSettingsRevision(db, other.merchant, storeId)).rejects.toMatchObject({ code: "forbidden" });
  const legacyKey = randomUUID();
  await db.insert(operationKeys).values({
    actorUserId: merchant.userId, operation: `store.settings:${storeId}`, key: legacyKey, result: { storeId },
  });
  await expect(updateStoreSettings(db, merchant, { ...first, operationKey: legacyKey }))
    .rejects.toMatchObject({ code: "conflict" });
  await updateStoreSettings(db, merchant, {
    ...first, nameEn: "Changed in other tab", operationKey: randomUUID(), expectedRevision: first.expectedRevision + 1,
  });
  await expect(updateStoreSettings(db, merchant, first)).rejects.toMatchObject({ code: "conflict" });
  expect((await getStoreSettings(db, merchant, storeId)).settings).toMatchObject({
    nameEn: "Changed in other tab", settingsRevision: first.expectedRevision + 2,
  });
});

test.each([0, 2_500])("keep a real default with fee %i on unrelated saves; only change its rate explicitly", async (fee) => {
  const { merchant, storeId } = await setupStore();
  const group = await createShippingZone(db, merchant, {
    storeId,
    nameAr: "القاهرة",
    nameEn: "Cairo",
    feeMinor: fee,
    enabled: true,
    operationKey: randomUUID(),
  });
  await db
    .update(stores)
    .set({ telegramDefaultZoneId: group.id, otherAreaShippingFeeMinor: null })
    .where(eq(stores.id, storeId));

  const view = await getShippingFulfillmentSettings(db, merchant, storeId);
  const pricingMode = fee === 0 ? "free" : "fixed";
  expect(view).toMatchObject({ pricingMode: "area", fixedFeeMinor: null, defaultGroupId: group.id, otherAreaFeeMinor: null });

  const savedStore = async () => (await db.select().from(stores).where(eq(stores.id, storeId)))[0];
  const savedGroup = async () => (await db.select().from(storeShippingZones)
    .where(eq(storeShippingZones.id, group.id)))[0];
  const beforeGroup = await savedGroup();
  // An existing full-form client may resend the same price with an unrelated edit.
  await save(merchant, storeId, {
    pricingMode, fixedFeeMinor: pricingMode === "fixed" ? fee : undefined,
    pickupInstructionsEn: "Collect at the shop",
  });
  expect(await savedStore()).toMatchObject({
    telegramDefaultZoneId: group.id, otherAreaShippingFeeMinor: null,
    pickupInstructionsEn: "Collect at the shop",
  });
  expect(await savedGroup()).toEqual(beforeGroup);

  // Current UI omits unchanged pricing: retain even a group rate independently
  // amended after the form was opened (zone revisions are not store revisions).
  await db.update(storeShippingZones).set({ feeMinor: fee + 100 }).where(eq(storeShippingZones.id, group.id));
  const live = await getShippingFulfillmentSettings(db, merchant, storeId);
  const kept = await updateShippingFulfillmentSettings(db, merchant, {
    storeId, fulfillmentMethod: live.fulfillmentMethod,
    pickupInstructionsAr: live.pickupInstructionsAr, pickupInstructionsEn: "Collect at door two",
    pickupCustomerNameRequirement: live.pickupCustomerNameRequirement,
    pickupCustomerPhoneRequirement: live.pickupCustomerPhoneRequirement,
    expectedRevision: live.settingsRevision, operationKey: randomUUID(),
  });
  expect(kept.settings).toMatchObject({ pricingMode: "area", fixedFeeMinor: null, defaultGroupId: group.id, otherAreaFeeMinor: null });
  expect(await savedStore()).toMatchObject({ telegramDefaultZoneId: group.id });

  const changed = await save(merchant, storeId, { pricingMode: "fixed", fixedFeeMinor: fee + 100, replaceDefaultGroup: true });
  expect(changed.settings).toMatchObject({ pricingMode: "fixed", defaultGroupId: null, fixedFeeMinor: fee + 100, otherAreaFeeMinor: null });
  const selected = (await savedStore())!.telegramDefaultZoneId!;
  expect(selected).not.toBe(group.id);
  const [flat] = await db.select().from(storeShippingZones).where(eq(storeShippingZones.id, selected));
  expect(flat).toMatchObject({ flatRate: true, enabled: true, feeMinor: fee + 100 });
  expect(await savedGroup()).toMatchObject({ id: group.id, nameEn: "Cairo", feeMinor: fee + 100 });
});

test("R01: explicit inquiry (NULL) survives fixed -> reload -> area and free -> reload -> area", async () => {
  const { merchant, storeId } = await setupStore();
  // Set an explicit inquiry policy (NULL).
  await save(merchant, storeId, {
    pricingMode: "area",
    otherAreaPolicy: { kind: "inquiry" },
  });
  expect((await getShippingFulfillmentSettings(db, merchant, storeId)).otherAreaFeeMinor).toBeNull();

  // inquiry -> fixed -> area (policy omitted)
  await save(merchant, storeId, { pricingMode: "fixed", fixedFeeMinor: 3_000 });
  expect((await getShippingFulfillmentSettings(db, merchant, storeId)).otherAreaFeeMinor).toBeNull();
  const afterFixed = await save(merchant, storeId, { pricingMode: "area" });
  expect(afterFixed.settings.otherAreaFeeMinor).toBeNull();

  // inquiry -> free -> area (policy omitted)
  await save(merchant, storeId, { pricingMode: "free" });
  const afterFree = await save(merchant, storeId, { pricingMode: "area" });
  expect(afterFree.settings.otherAreaFeeMinor).toBeNull();
});

test("R01: explicit inquiry (NULL) survives pickup -> delivery and repeated policy-omitted area saves", async () => {
  const { merchant, storeId } = await setupStore();
  await save(merchant, storeId, {
    pricingMode: "area",
    otherAreaPolicy: { kind: "inquiry" },
  });

  await updateManualWalletSettings(db, merchant, {
    storeId,
    enabled: true,
    recipientName: "Nokmel Wallet",
    recipientPhone: "01000000000",
    instructionsAr: "حوّل المبلغ ثم أرسل الإثبات هنا.",
    instructionsEn: "Send the amount, then submit proof here.",
    expiryHours: 24,
    expectedRevision: 0,
    operationKey: randomUUID(),
  });
  await save(merchant, storeId, {
    fulfillmentMethod: "pickup",
    pickupInstructionsAr: "الاستلام من الفرع.",
    pickupInstructionsEn: "Pick up from the branch.",
  });
  const delivery = await save(merchant, storeId, {
    fulfillmentMethod: "delivery",
    pricingMode: "area",
  });
  expect(delivery.settings.otherAreaFeeMinor).toBeNull();

  // Repeated area saves without an explicit policy never infer free coverage.
  for (let index = 0; index < 3; index += 1) {
    const again = await save(merchant, storeId, { pricingMode: "area" });
    expect(again.settings.otherAreaFeeMinor).toBeNull();
  }
});

test("R01: a legacy NULL policy stays NULL and is never backfilled to zero", async () => {
  const { merchant, storeId } = await setupStore();
  // Simulate a pre-SHIP-V1 store row whose Other-area fee is NULL.
  await db
    .update(stores)
    .set({ otherAreaShippingFeeMinor: null })
    .where(eq(stores.id, storeId));
  expect((await getShippingFulfillmentSettings(db, merchant, storeId)).otherAreaFeeMinor).toBeNull();

  await save(merchant, storeId, { pricingMode: "fixed", fixedFeeMinor: 2_000 });
  await save(merchant, storeId, { pricingMode: "free" });
  const area = await save(merchant, storeId, { pricingMode: "area" });
  expect(area.settings.otherAreaFeeMinor).toBeNull();
  const [store] = await db.select().from(stores).where(eq(stores.id, storeId));
  expect(store!.otherAreaShippingFeeMinor).toBeNull();
});

test("R01: saved zero and positive Other-area fees remain unchanged across mode transitions", async () => {
  const { merchant, storeId } = await setupStore();
  await save(merchant, storeId, {
    pricingMode: "area",
    otherAreaPolicy: { kind: "fixed", feeMinor: 7_000 },
  });
  await save(merchant, storeId, { pricingMode: "fixed", fixedFeeMinor: 2_000 });
  expect((await getShippingFulfillmentSettings(db, merchant, storeId)).otherAreaFeeMinor).toBe(7_000);
  await save(merchant, storeId, { pricingMode: "area" });
  expect((await getShippingFulfillmentSettings(db, merchant, storeId)).otherAreaFeeMinor).toBe(7_000);

  await save(merchant, storeId, {
    pricingMode: "area",
    otherAreaPolicy: { kind: "free" },
  });
  await save(merchant, storeId, { pricingMode: "free" });
  await save(merchant, storeId, { pricingMode: "area" });
  expect((await getShippingFulfillmentSettings(db, merchant, storeId)).otherAreaFeeMinor).toBe(0);
});

test("R01: newly created stores carry the approved explicit free defaults", async () => {
  const { merchant, storeId } = await setupStore();
  const view = await getShippingFulfillmentSettings(db, merchant, storeId);
  expect(view).toMatchObject({
    fulfillmentMethod: "delivery",
    pricingMode: "free",
    fixedFeeMinor: 0,
    otherAreaFeeMinor: 0,
    legacyDefaultZone: false,
  });
  const [store] = await db.select().from(stores).where(eq(stores.id, storeId));
  expect(store!.otherAreaShippingFeeMinor).toBe(0);
  // Entering area pricing keeps the explicit zero (no inference involved).
  const area = await save(merchant, storeId, { pricingMode: "area" });
  expect(area.settings.otherAreaFeeMinor).toBe(0);
});

test("the flat-rate zone stays the store default while hidden from buyer groups", async () => {
  const { merchant, storeId } = await setupStore();
  await save(merchant, storeId, { pricingMode: "fixed", fixedFeeMinor: 3_000 });
  // includeFlatRate is the cart-summary projection; it never reaches the
  // buyer's group chooser (B22).
  const withDefault = await listEnabledShippingZones(db, storeId, { includeFlatRate: true });
  expect(withDefault).toHaveLength(1);
  expect(withDefault[0]).toMatchObject({ feeMinor: 3_000, enabled: true });
  const buyerGroups = await listEnabledShippingZones(db, storeId);
  expect(buyerGroups).toHaveLength(0);
  const merchantGroups = await listShippingZones(db, merchant, storeId);
  expect(merchantGroups).toHaveLength(0);
});

function enableOptionalDefaults() {
  vi.stubEnv("NOKMEL_DEPLOYMENT_ENV", "staging");
  vi.stubEnv("NOKMEL_STAGING_ACCESS_ENABLED", "true");
  vi.stubEnv("NOKMEL_STAGING_OPTIONAL_DELIVERY_AREA", "true");
}

test("optional area settings preserve, replace and clear the regular default without changing fees or groups", async () => {
  enableOptionalDefaults();
  const { merchant, storeId } = await setupStore();
  const cairo = await createShippingZone(db, merchant, {
    storeId, nameAr: "القاهرة", nameEn: "Cairo", feeMinor: 0, enabled: true, operationKey: randomUUID(),
  });
  const giza = await createShippingZone(db, merchant, {
    storeId, nameAr: "الجيزة", nameEn: "Giza", feeMinor: 1200, enabled: true, operationKey: randomUUID(),
  });
  await db.update(stores).set({ telegramDefaultZoneId: cairo.id, otherAreaShippingFeeMinor: null }).where(eq(stores.id, storeId));
  const preserved = await save(merchant, storeId, { pricingMode: "area" });
  expect(preserved.settings).toMatchObject({ pricingMode: "area", fixedFeeMinor: null, defaultGroupId: cairo.id, otherAreaFeeMinor: null });
  const operationKey = randomUUID();
  const replaced = await save(merchant, storeId, {
    pricingMode: "area", defaultGroupId: giza.id, otherAreaPolicy: { kind: "fixed", feeMinor: 750 }, operationKey,
  });
  expect(replaced).toMatchObject({ replayed: false, settings: { defaultGroupId: giza.id, otherAreaFeeMinor: 750 } });
  const replay = await save(merchant, storeId, {
    pricingMode: "area", defaultGroupId: giza.id, otherAreaPolicy: { kind: "fixed", feeMinor: 750 },
    operationKey, expectedRevision: preserved.settings.settingsRevision,
  });
  expect(replay).toMatchObject({ replayed: true, settings: { defaultGroupId: giza.id, otherAreaFeeMinor: 750 } });
  for (const defaultGroupId of [undefined, null]) {
    await expect(save(merchant, storeId, {
      pricingMode: "area", defaultGroupId, otherAreaPolicy: { kind: "fixed", feeMinor: 750 },
      operationKey, expectedRevision: preserved.settings.settingsRevision,
    })).rejects.toMatchObject({ code: "conflict" });
  }
  await expect(save(merchant, storeId, {
    pricingMode: "area", defaultGroupId: null, expectedRevision: preserved.settings.settingsRevision,
  })).rejects.toMatchObject({ code: "stale_revision" });
  const cleared = await save(merchant, storeId, { pricingMode: "area", defaultGroupId: null });
  expect(cleared.settings).toMatchObject({ pricingMode: "area", defaultGroupId: null, otherAreaFeeMinor: 750 });
  const groups = await listShippingZones(db, merchant, storeId);
  expect(groups).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: cairo.id, enabled: true, feeMinor: 0 }),
    expect.objectContaining({ id: giza.id, enabled: true, feeMinor: 1200 }),
  ]));

  // Intentionally selecting genuine flat pricing must not preserve a regular
  // pointer on a same-fee save in the staged behavior.
  await save(merchant, storeId, { pricingMode: "area", defaultGroupId: cairo.id });
  const flat = await save(merchant, storeId, { pricingMode: "free" });
  expect(flat.settings).toMatchObject({ pricingMode: "free", defaultGroupId: null, fixedFeeMinor: 0, otherAreaFeeMinor: 750 });
  const back = await save(merchant, storeId, { pricingMode: "area" });
  expect(back.settings).toMatchObject({ pricingMode: "area", defaultGroupId: null, otherAreaFeeMinor: 750 });
});

test("optional area settings reject synthetic, disabled, foreign and non-staging choices without altering settings", async () => {
  enableOptionalDefaults();
  const { admin, merchant, storeId } = await setupStore();
  const foreignStore = await setupStore({ admin });
  const disabled = await createShippingZone(db, merchant, {
    storeId, nameAr: "أخرى", nameEn: "Elsewhere", feeMinor: 100, enabled: false, operationKey: randomUUID(),
  });
  const foreign = await createShippingZone(db, foreignStore.merchant, {
    storeId: foreignStore.storeId, nameAr: "القاهرة", nameEn: "Cairo", feeMinor: 100, enabled: true, operationKey: randomUUID(),
  });
  const [before] = await db.select().from(stores).where(eq(stores.id, storeId));
  for (const groupId of [before!.telegramDefaultZoneId, disabled.id, foreign.id, randomUUID(), "not-a-uuid"]) {
    await expect(save(merchant, storeId, { pricingMode: "area", defaultGroupId: groupId }))
      .rejects.toMatchObject({ code: "invalid_input", field: "defaultGroupId" });
  }
  await expect(save(merchant, storeId, { pricingMode: "free", defaultGroupId: null }))
    .rejects.toMatchObject({ code: "invalid_input", field: "defaultGroupId" });
  vi.stubEnv("NOKMEL_DEPLOYMENT_ENV", "production");
  await expect(save(merchant, storeId, { pricingMode: "area", defaultGroupId: null }))
    .rejects.toMatchObject({ code: "invalid_input", field: "defaultGroupId" });
  const [after] = await db.select().from(stores).where(eq(stores.id, storeId));
  expect(after).toEqual(before);
});
