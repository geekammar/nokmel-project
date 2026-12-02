import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import type { Database } from "../../src/db/types";
import {
  inventory,
  inventoryReservations,
  manualPaymentEvents,
  manualPaymentEvidence,
  manualPaymentEvidenceBlobs,
  orders,
} from "../../src/db/schema";
import {
  authenticateSession,
  bootstrapFirstAdmin,
  type Principal,
} from "../../src/modules/identity";
import {
  createCategory,
  createProduct,
  publishProduct,
} from "../../src/modules/catalog";
import {
  acceptInvitation,
  createDraftStore,
  createShippingZone,
  issueInvitation,
  updateStoreSettings,
} from "../../src/modules/stores";
import {
  addProductToCart,
  confirmCheckout,
  prepareCheckoutQuote,
  setCartPaymentMethod,
  setCartZone,
  updateCartField,
  type BuyerActor,
} from "../../src/modules/checkout";
import {
  executeOrderCommand,
  getMerchantOrder,
  listOrdersNeedingAttention,
} from "../../src/modules/orders";
import {
  expireManualPayments,
  getManualWalletSettings,
  openManualPaymentAttemptTx,
  readPaymentEvidenceForMerchant,
  recordPaymentSenderPhone,
  reviewManualPayment,
  submitManualPaymentEvidence,
  updateManualWalletSettings,
} from "../../src/modules/payments";
import { readMediaForViewer } from "../../src/modules/media";
import {
  createDisposableDatabase,
  openDatabase,
  truncateIdentityTables,
  type DisposableDatabase,
} from "./support";

const PASSWORD = "correct horse battery staple";
const DETAILS = {
  customerName: "Wallet Buyer",
  customerPhone: "+201000000011",
  addressText: "18 Nile Street, Cairo",
};
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);

let disposable: DisposableDatabase;
let db: Database;
let close: () => Promise<void>;

beforeAll(async () => {
  disposable = await createDisposableDatabase("payments");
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

function principalFor(user: { id: string; email: string; isPlatformAdmin: boolean }): Principal {
  return {
    userId: user.id,
    email: user.email,
    isPlatformAdmin: user.isPlatformAdmin,
    sessionId: randomUUID(),
    csrfTokenHash: "0".repeat(64),
    sessionExpiresAt: new Date(Date.now() + 60_000),
  };
}

async function adminPrincipal(): Promise<Principal> {
  const user = await bootstrapFirstAdmin(db, { email: "admin@example.com", password: PASSWORD });
  return principalFor({ ...user, isPlatformAdmin: true });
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
  const accepted = await acceptInvitation(db, { token: invitation.token, password: PASSWORD });
  const principal = await authenticateSession(db, accepted.session.sessionToken);
  if (!principal) throw new Error("Expected an authenticated merchant.");
  return principal;
}

async function enableWallet(merchant: Principal, storeId: string, expiryHours = 1) {
  return updateManualWalletSettings(db, merchant, {
    storeId,
    enabled: true,
    recipientName: "Nokmel Wallet",
    recipientPhone: "01000000000",
    instructionsAr: "حوّل المبلغ ثم أرسل الإثبات هنا.",
    instructionsEn: "Send the amount, then submit proof here.",
    expiryHours,
    expectedRevision: 0,
    operationKey: randomUUID(),
  });
}

async function createStoreSetup(admin: Principal, suffix: string, wallet = true) {
  const store = await createDraftStore(db, admin, {
    name: `Wallet Store ${suffix}`,
    operationKey: randomUUID(),
  });
  const merchant = await merchantFor(admin, store.store.id, `wallet-${suffix}@example.com`);
  await updateStoreSettings(db, merchant, {
    storeId: store.store.id,
    nameAr: `متجر المحفظة ${suffix}`,
    nameEn: `Wallet Store ${suffix}`,
    greetingAr: "مرحبًا",
    greetingEn: "Welcome",
    supportPhone: "+201000000001",
    defaultLocale: "en",
    currency: "EGP",
    expectedRevision: 0,
    operationKey: randomUUID(),
  });
  if (wallet) await enableWallet(merchant, store.store.id);
  const zone = await createShippingZone(db, merchant, {
    storeId: store.store.id,
    nameAr: "القاهرة",
    nameEn: "Cairo",
    feeMinor: 2_000,
    enabled: true,
    operationKey: randomUUID(),
  });
  const category = await createCategory(db, merchant, {
    storeId: store.store.id,
    slug: `wallet-tea-${suffix}`,
    nameAr: "شاي",
    nameEn: "Tea",
    enabled: true,
    operationKey: randomUUID(),
  });
  const created = await createProduct(db, merchant, {
    storeId: store.store.id,
    categoryId: category.id,
    slug: `wallet-product-${suffix}`,
    nameAr: "شاي المحفظة",
    nameEn: "Wallet tea",
    descriptionAr: "وصف",
    descriptionEn: "Description",
    priceMinor: 10_000,
    onHand: 5,
    operationKey: randomUUID(),
  });
  const product = await publishProduct(db, merchant, {
    storeId: store.store.id,
    productId: created.id,
    expectedRevision: created.revision,
    operationKey: randomUUID(),
  });
  await db.execute(sql`update stores set status = 'active' where id = ${store.store.id}`);
  return { admin, merchant, storeId: store.store.id, zone, category, product };
}

type StoreSetup = Awaited<ReturnType<typeof createStoreSetup>>;

async function placeWalletOrder(
  setup: StoreSetup,
  input: {
    paymentMethod?: "cod" | "manual_wallet";
    now?: Date;
    buyerId?: string;
  } = {},
) {
  const actor: BuyerActor = {
    buyerId: input.buyerId ?? randomUUID(),
    storeId: setup.storeId,
  };
  await addProductToCart(db, actor, { productId: setup.product.id, now: input.now });
  await updateCartField(db, actor, {
    field: "customerName",
    value: DETAILS.customerName,
    now: input.now,
  });
  await updateCartField(db, actor, {
    field: "customerPhone",
    value: DETAILS.customerPhone,
    now: input.now,
  });
  await updateCartField(db, actor, {
    field: "addressText",
    value: DETAILS.addressText,
    now: input.now,
  });
  await setCartZone(db, actor, { zoneId: setup.zone.id, now: input.now });
  const paymentMethod = input.paymentMethod ?? "manual_wallet";
  if (paymentMethod === "manual_wallet") {
    await setCartPaymentMethod(db, actor, { paymentMethod, now: input.now });
  }
  const quote = await prepareCheckoutQuote(db, actor, { now: input.now });
  const confirmed = await confirmCheckout(db, actor, {
    checkoutKey: quote.checkoutKey,
    expectedVersion: quote.version,
    now: input.now,
  });
  return { actor, quote, order: confirmed.order };
}

function command(
  setup: StoreSetup,
  orderId: string,
  expectedVersion: number,
  name: string,
  extra: Record<string, unknown> = {},
) {
  return executeOrderCommand(db, setup.merchant, {
    storeId: setup.storeId,
    orderId,
    source: "merchant_dashboard",
    operationKey: randomUUID(),
    expectedVersion,
    command: name,
    ...extra,
  });
}

async function stockOnHand(skuId: string): Promise<number> {
  const [row] = await db
    .select({ onHand: inventory.onHand })
    .from(inventory)
    .where(eq(inventory.skuId, skuId));
  return row.onHand;
}

async function reservationStatuses(orderId: string) {
  const rows = await db
    .select({ status: inventoryReservations.status })
    .from(inventoryReservations)
    .where(eq(inventoryReservations.orderId, orderId));
  return rows.map((row) => row.status);
}

async function submitReference(
  actor: BuyerActor,
  orderId: string,
  input: { senderPhone?: string; reference?: string; now?: Date; key?: string } = {},
) {
  await recordPaymentSenderPhone(db, actor, {
    orderId,
    senderPhone: input.senderPhone ?? "01100000002",
    now: input.now,
  });
  return submitManualPaymentEvidence(db, actor, {
    orderId,
    submissionKey: input.key ?? `ref:${randomUUID()}`,
    evidence: { kind: "reference", reference: input.reference ?? "VF-998877" },
    now: input.now,
  });
}

test("snapshots wallet instructions, blocks shipment and verifies a reference transfer", async () => {
  const admin = await adminPrincipal();
  const setup = await createStoreSetup(admin, "a");
  const placed = await placeWalletOrder(setup);
  const orderId = placed.order.id;

  expect(placed.quote.paymentMethod).toBe("manual_wallet");
  expect(placed.quote.paymentRecipientName).toBe("Nokmel Wallet");
  expect(placed.quote.paymentRecipientPhone).toBe("01000000000");
  expect(placed.quote.paymentExpiresAt).toBeInstanceOf(Date);
  expect(placed.order.paymentMethod).toBe("manual_wallet");
  expect(placed.order.paymentStatus).toBe("wallet_awaiting_proof");
  expect(placed.order.paymentRecipientPhone).toBe("01000000000");
  expect(placed.order.paymentExpiresAt).toBeInstanceOf(Date);

  await command(setup, orderId, 0, "accept");
  await command(setup, orderId, 1, "prepare");
  await expect(command(setup, orderId, 2, "ship")).rejects.toMatchObject({
    code: "payment_verification_required",
  });

  const submitted = await submitReference(placed.actor, orderId);
  expect(submitted.late).toBe(false);
  expect(submitted.order.paymentStatus).toBe("wallet_under_review");
  expect(submitted.order.revision).toBe(3);
  const detail = await getMerchantOrder(db, setup.merchant, setup.storeId, orderId);
  expect(detail.nextAction).toMatchObject({
    action: "review_transfer",
    reason: "transfer_under_review",
    needsAttention: true,
  });
  expect(detail.payment.evidence?.evidence.kind).toBe("reference");
  expect(detail.payment.evidence?.evidence.senderPhone).toBe("01100000002");
  expect(detail.payment.evidence?.review).toBeNull();
  expect(await listOrdersNeedingAttention(db, setup.merchant, setup.storeId)).toHaveLength(1);

  await expect(command(setup, orderId, 3, "ship")).rejects.toMatchObject({
    code: "payment_verification_required",
  });

  const reviewed = await reviewManualPayment(db, setup.merchant, {
    storeId: setup.storeId,
    orderId,
    evidenceId: detail.payment.evidence!.evidence.id,
    decision: "verified",
    reason: "Transfer received in the store wallet.",
    source: "merchant_dashboard",
    expectedVersion: 3,
    operationKey: randomUUID(),
  });
  expect(reviewed).toMatchObject({
    decision: "verified",
    late: false,
    orderRevision: 4,
    paymentStatus: "wallet_verified",
    replayed: false,
  });

  const verified = await getMerchantOrder(db, setup.merchant, setup.storeId, orderId);
  expect(verified.payment.status).toBe("wallet_verified");
  expect(verified.payment.evidence?.review).toMatchObject({
    decision: "verified",
    reason: "Transfer received in the store wallet.",
    reviewerEmail: "wallet-a@example.com",
  });
  expect(verified.payment.evidence?.review?.reviewedAt).toBeInstanceOf(Date);

  const shipped = await command(setup, orderId, 4, "ship", {
    carrier: "Aramex",
    trackingNumber: "WALLET-1",
  });
  expect(shipped.order.fulfillmentStatus).toBe("shipped");
  expect(await stockOnHand(setup.product.skuId)).toBe(4);
  expect(await reservationStatuses(orderId)).toEqual(["consumed"]);
  const [event] = await db
    .select()
    .from(manualPaymentEvents)
    .where(
      and(
        eq(manualPaymentEvents.orderId, orderId),
        eq(manualPaymentEvents.action, "verified"),
      ),
    );
  expect(event.reason).toBe("Transfer received in the store wallet.");
  expect(event.actorUserId).toBe(setup.merchant.userId);

  const delivered = await command(setup, orderId, 5, "deliver");
  expect(delivered.order.nextAction.reason).toBe("wallet_completed");
  expect(delivered.order.availableCommands).not.toContain("cod_follow_up");
  await expect(command(setup, orderId, 6, "cod_follow_up", { note: "Follow up" }))
    .rejects.toMatchObject({ code: "order_state_invalid" });
  const paymentEventsBefore = await db
    .select({ id: manualPaymentEvents.id })
    .from(manualPaymentEvents)
    .where(eq(manualPaymentEvents.orderId, orderId));
  const returned = await command(setup, orderId, 6, "return_stock");
  expect(returned.order).toMatchObject({
    fulfillmentStatus: "returned",
    paymentStatus: "wallet_refund_due",
  });
  expect(returned.order.events.find((e) => e.command === "return_stock")).toMatchObject({
    fromPaymentStatus: "wallet_verified",
    toPaymentStatus: "wallet_refund_due",
  });
  expect(returned.order.events.some((e) => e.toPaymentStatus === "cod_cancelled")).toBe(false);
  expect(
    await db
      .select({ id: manualPaymentEvents.id })
      .from(manualPaymentEvents)
      .where(eq(manualPaymentEvents.orderId, orderId)),
  ).toHaveLength(paymentEventsBefore.length);
  expect(await stockOnHand(setup.product.skuId)).toBe(5);
});

test("an unpaid wallet order in a returnable state cannot be returned into a refund due", async () => {
  const admin = await adminPrincipal();
  const setup = await createStoreSetup(admin, "a");
  const placed = await placeWalletOrder(setup);
  const orderId = placed.order.id;
  await command(setup, orderId, 0, "accept");
  await command(setup, orderId, 1, "prepare");
  // Simulate a legacy row: shipped without a verified transfer.
  await db
    .update(orders)
    .set({ fulfillmentStatus: "shipped", revision: 3 })
    .where(eq(orders.id, orderId));

  const detail = await getMerchantOrder(db, setup.merchant, setup.storeId, orderId);
  expect(detail.paymentStatus).toBe("wallet_awaiting_proof");
  expect(detail.availableCommands).not.toContain("return_stock");
  await expect(command(setup, orderId, 3, "return_stock")).rejects.toMatchObject({
    code: "order_return_not_allowed",
  });
  const after = await getMerchantOrder(db, setup.merchant, setup.storeId, orderId);
  expect(after).toMatchObject({
    fulfillmentStatus: "shipped",
    paymentStatus: "wallet_awaiting_proof",
    revision: 3,
    stockReturnedAt: null,
  });
  expect(after.events.some((e) => e.toPaymentStatus === "wallet_refund_due")).toBe(false);
  expect(await stockOnHand(setup.product.skuId)).toBe(5);
});

test("stores screenshot evidence privately, authorizes reads and cleans up a partial upload", async () => {
  const admin = await adminPrincipal();
  const setup = await createStoreSetup(admin, "a");
  const other = await createStoreSetup(admin, "b");
  const placed = await placeWalletOrder(setup);
  const orderId = placed.order.id;
  const actor = placed.actor;
  await recordPaymentSenderPhone(db, actor, {
    orderId,
    senderPhone: "01100000003",
  });

  await db.execute(sql`create table p06_fail_blob (id int primary key, remaining int not null)`);
  await db.execute(sql`insert into p06_fail_blob values (1, 1)`);
  await db.execute(sql`
    create function p06_fail_blob_insert() returns trigger language plpgsql as $$
    begin
      if (select remaining from p06_fail_blob where id = 1) > 0 then
        update p06_fail_blob set remaining = remaining - 1 where id = 1;
        raise exception 'forced p06 blob failure';
      end if;
      return new;
    end $$;
  `);
  await db.execute(sql`
    create trigger p06_fail_blob_insert before insert on manual_payment_evidence_blobs
    for each row execute function p06_fail_blob_insert();
  `);
  const submissionKey = `shot:${randomUUID()}`;
  try {
    await expect(
      submitManualPaymentEvidence(db, actor, {
        orderId,
        submissionKey,
        evidence: { kind: "screenshot", bytes: PNG, contentType: "image/png" },
      }),
    ).rejects.toBeTruthy();
  } finally {
    await db.execute(sql`drop trigger p06_fail_blob_insert on manual_payment_evidence_blobs`);
    await db.execute(sql`drop function p06_fail_blob_insert()`);
    await db.execute(sql`drop table p06_fail_blob`);
  }

  expect(
    await db
      .select()
      .from(manualPaymentEvidence)
      .where(eq(manualPaymentEvidence.orderId, orderId)),
  ).toHaveLength(0);
  const [orphanCount] = await db
    .select({ value: sql<number>`count(*)::int` })
    .from(manualPaymentEvidenceBlobs);
  expect(orphanCount.value).toBe(0);

  const submitted = await submitManualPaymentEvidence(db, actor, {
    orderId,
    submissionKey,
    evidence: { kind: "screenshot", bytes: PNG, contentType: "image/png" },
  });
  expect(submitted.late).toBe(false);
  expect(submitted.evidence.kind).toBe("screenshot");
  expect(submitted.evidence.byteSize).toBe(PNG.length);
  expect(submitted.order.paymentStatus).toBe("wallet_under_review");

  const read = await readPaymentEvidenceForMerchant(
    db,
    setup.merchant,
    setup.storeId,
    submitted.evidence.id,
  );
  expect(read.contentType).toBe("image/png");
  expect(read.bytes.equals(PNG)).toBe(true);

  await expect(
    readPaymentEvidenceForMerchant(db, other.merchant, other.storeId, submitted.evidence.id),
  ).rejects.toMatchObject({ code: "not_found" });
  await expect(
    readPaymentEvidenceForMerchant(db, setup.merchant, other.storeId, submitted.evidence.id),
  ).rejects.toMatchObject({ code: "forbidden" });
  await expect(
    readPaymentEvidenceForMerchant(db, null, setup.storeId, submitted.evidence.id),
  ).rejects.toMatchObject({ code: "forbidden" });
  await expect(readMediaForViewer(db, setup.merchant, submitted.evidence.id)).rejects.toMatchObject({
    code: "not_found",
  });
});

test("rejects wrong buyer, cross-store review, duplicate evidence and stale operations", async () => {
  const admin = await adminPrincipal();
  const setup = await createStoreSetup(admin, "a");
  const other = await createStoreSetup(admin, "b");
  const placed = await placeWalletOrder(setup);
  const orderId = placed.order.id;

  const outsider: BuyerActor = { buyerId: randomUUID(), storeId: setup.storeId };
  await expect(
    submitManualPaymentEvidence(db, outsider, {
      orderId,
      submissionKey: `ref:${randomUUID()}`,
      evidence: { kind: "reference", reference: "VF-000001" },
    }),
  ).rejects.toMatchObject({ code: "not_found" });

  await recordPaymentSenderPhone(db, placed.actor, {
    orderId,
    senderPhone: "01100000004",
  });
  const duplicateKey = `dup:${randomUUID()}`;
  const first = await submitManualPaymentEvidence(db, placed.actor, {
    orderId,
    submissionKey: duplicateKey,
    evidence: { kind: "reference", reference: "VF-000002" },
  });
  const replay = await submitManualPaymentEvidence(db, placed.actor, {
    orderId,
    submissionKey: duplicateKey,
    evidence: { kind: "reference", reference: "VF-000003" },
  });
  expect(replay.replayed).toBe(true);
  expect(replay.evidence.id).toBe(first.evidence.id);
  await expect(
    submitManualPaymentEvidence(db, placed.actor, {
      orderId,
      submissionKey: `dup:${randomUUID()}`,
      evidence: { kind: "reference", reference: "VF-000004" },
    }),
  ).rejects.toMatchObject({ code: "payment_already_submitted" });

  await expect(
    reviewManualPayment(db, other.merchant, {
      storeId: other.storeId,
      orderId,
      evidenceId: first.evidence.id,
      decision: "verified",
      reason: "Wrong store review attempt.",
      source: "merchant_dashboard",
      expectedVersion: first.order.revision,
      operationKey: randomUUID(),
    }),
  ).rejects.toMatchObject({ code: "not_found" });
  await expect(
    reviewManualPayment(db, setup.merchant, {
      storeId: setup.storeId,
      orderId,
      evidenceId: first.evidence.id,
      decision: "verified",
      reason: "Wrong revision review attempt.",
      source: "merchant_dashboard",
      expectedVersion: 0,
      operationKey: randomUUID(),
    }),
  ).rejects.toMatchObject({ code: "stale_revision" });

  const operationKey = randomUUID();
  const reviewed = await reviewManualPayment(db, setup.merchant, {
    storeId: setup.storeId,
    orderId,
    evidenceId: first.evidence.id,
    decision: "verified",
    reason: "Exact reviewed transfer.",
    source: "merchant_tool",
    expectedVersion: first.order.revision,
    operationKey,
  });
  const replayed = await reviewManualPayment(db, setup.merchant, {
    storeId: setup.storeId,
    orderId,
    evidenceId: first.evidence.id,
    decision: "verified",
    reason: "Exact reviewed transfer.",
    source: "merchant_tool",
    expectedVersion: first.order.revision,
    operationKey,
  });
  expect(replayed).toMatchObject({
    replayed: true,
    decision: "verified",
    orderRevision: reviewed.orderRevision,
  });
  await expect(
    reviewManualPayment(db, setup.merchant, {
      storeId: setup.storeId,
      orderId,
      evidenceId: first.evidence.id,
      decision: "rejected",
      reason: "A second contradictory review.",
      source: "merchant_dashboard",
      expectedVersion: reviewed.orderRevision,
      operationKey: randomUUID(),
    }),
  ).rejects.toMatchObject({ code: "payment_already_reviewed" });
});

test("rejection cancels before shipping and releases the reservation with a recorded reason", async () => {
  const admin = await adminPrincipal();
  const setup = await createStoreSetup(admin, "a");
  const placed = await placeWalletOrder(setup);
  const orderId = placed.order.id;
  await command(setup, orderId, 0, "accept");
  await command(setup, orderId, 1, "prepare");
  const submitted = await submitReference(placed.actor, orderId);

  const detail = await getMerchantOrder(db, setup.merchant, setup.storeId, orderId);
  const reviewed = await reviewManualPayment(db, setup.merchant, {
    storeId: setup.storeId,
    orderId,
    evidenceId: submitted.evidence.id,
    decision: "rejected",
    reason: "No matching transfer was received.",
    source: "merchant_dashboard",
    expectedVersion: submitted.order.revision,
    operationKey: randomUUID(),
  });
  expect(reviewed).toMatchObject({
    decision: "rejected",
    paymentStatus: "wallet_rejected",
    orderRevision: submitted.order.revision + 1,
  });
  const rejected = await getMerchantOrder(db, setup.merchant, setup.storeId, orderId);
  expect(rejected.fulfillmentStatus).toBe("cancelled");
  expect(rejected.paymentStatus).toBe("wallet_rejected");
  expect(rejected.cancellationReason).toContain("No matching transfer");
  expect(rejected.payment.evidence?.review?.reason).toBe("No matching transfer was received.");
  expect(detail.payment.status).toBe("wallet_under_review");
  expect(await stockOnHand(setup.product.skuId)).toBe(5);
  expect(await reservationStatuses(orderId)).toEqual(["released"]);
  await expect(command(setup, orderId, rejected.revision, "ship")).rejects.toMatchObject({
    code: "order_state_invalid",
  });
});

test("expiry cancels once, releases stock and a late proof stays a financial exception", async () => {
  const admin = await adminPrincipal();
  const setup = await createStoreSetup(admin, "a");
  const placed = await placeWalletOrder(setup);
  const orderId = placed.order.id;
  const afterExpiry = new Date(placed.order.paymentExpiresAt!.getTime() + 1_000);

  const first = await expireManualPayments(db, { now: afterExpiry, limit: 10 });
  expect(first).toEqual({ examined: 1, expired: 1 });
  const expired = await getMerchantOrder(db, setup.merchant, setup.storeId, orderId);
  expect(expired.paymentStatus).toBe("wallet_expired");
  expect(expired.fulfillmentStatus).toBe("cancelled");
  expect(expired.nextAction).toMatchObject({
    action: null,
    reason: "payment_expired",
  });
  expect(await stockOnHand(setup.product.skuId)).toBe(5);
  expect(await reservationStatuses(orderId)).toEqual(["released"]);

  const second = await expireManualPayments(db, { now: afterExpiry, limit: 10 });
  expect(second.expired).toBe(0);

  const late = await submitReference(placed.actor, orderId, {
    senderPhone: "01100000005",
    reference: "VF-LATE-01",
    now: new Date(afterExpiry.getTime() + 60_000),
  });
  expect(late.late).toBe(true);
  expect(late.order.paymentStatus).toBe("wallet_expired");
  expect(late.order.fulfillmentStatus).toBe("cancelled");
  expect(late.order.revision).toBe(expired.revision);
  expect(await reservationStatuses(orderId)).toEqual(["released"]);

  const detail = await getMerchantOrder(db, setup.merchant, setup.storeId, orderId);
  expect(detail.payment.lateEvidence?.evidence.late).toBe(true);
  expect(detail.payment.exceptionOpen).toBe(true);
  expect(detail.nextAction).toMatchObject({
    action: "review_transfer",
    reason: "late_transfer_exception",
    needsAttention: true,
  });
  expect(await listOrdersNeedingAttention(db, setup.merchant, setup.storeId)).toHaveLength(1);

  const reviewed = await reviewManualPayment(db, setup.merchant, {
    storeId: setup.storeId,
    orderId,
    evidenceId: late.evidence.id,
    decision: "verified",
    reason: "Late transfer matched, handle financially.",
    source: "merchant_dashboard",
    expectedVersion: detail.revision,
    operationKey: randomUUID(),
  });
  expect(reviewed).toMatchObject({
    late: true,
    paymentStatus: "wallet_expired",
    orderRevision: detail.revision,
  });
  const afterReview = await getMerchantOrder(db, setup.merchant, setup.storeId, orderId);
  expect(afterReview.paymentStatus).toBe("wallet_expired");
  expect(afterReview.fulfillmentStatus).toBe("cancelled");
  expect(afterReview.revision).toBe(detail.revision);
  expect(afterReview.payment.lateEvidence?.review?.decision).toBe("verified");
  expect(afterReview.payment.exceptionOpen).toBe(false);
});

test("classifies proof at the deadline as late even before the expiry job runs", async () => {
  const admin = await adminPrincipal();
  const setup = await createStoreSetup(admin, "a");
  const placed = await placeWalletOrder(setup);
  const submitted = await submitReference(placed.actor, placed.order.id, {
    senderPhone: "01100000005",
    reference: "VF-DEADLINE-01",
    now: placed.order.paymentExpiresAt!,
  });

  expect(submitted.late).toBe(true);
  expect(submitted.order.paymentStatus).toBe("wallet_expired");
  expect(submitted.order.fulfillmentStatus).toBe("cancelled");
  expect(await reservationStatuses(placed.order.id)).toEqual(["released"]);
  expect(await expireManualPayments(db, { now: placed.order.paymentExpiresAt! }))
    .toEqual({ examined: 0, expired: 0 });
});

test("review and expiry race has exactly one winner", async () => {
  const admin = await adminPrincipal();
  const setup = await createStoreSetup(admin, "a");
  const placed = await placeWalletOrder(setup);
  const orderId = placed.order.id;
  const submitted = await submitReference(placed.actor, orderId);
  const afterExpiry = new Date(placed.order.paymentExpiresAt!.getTime() + 1_000);

  const results = await Promise.allSettled([
    reviewManualPayment(db, setup.merchant, {
      storeId: setup.storeId,
      orderId,
      evidenceId: submitted.evidence.id,
      decision: "verified",
      reason: "Verification racing expiry.",
      source: "merchant_dashboard",
      expectedVersion: submitted.order.revision,
      operationKey: randomUUID(),
      now: afterExpiry,
    }),
    expireManualPayments(db, { now: afterExpiry, limit: 1 }),
  ]);
  expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
  expect(results.filter((result) => result.status === "rejected")).toHaveLength(1);
  const [stored] = await db.select().from(orders).where(eq(orders.id, orderId));
  if (stored.paymentStatus === "wallet_verified") {
    expect(stored.fulfillmentStatus).toBe("pending");
    expect(await reservationStatuses(orderId)).toEqual(["active"]);
  } else {
    expect(stored.paymentStatus).toBe("wallet_expired");
    expect(stored.fulfillmentStatus).toBe("cancelled");
    expect(await reservationStatuses(orderId)).toEqual(["released"]);
  }
});

test("review and cancel race requires the review decision and never cancels a paid order", async () => {
  const admin = await adminPrincipal();
  const setup = await createStoreSetup(admin, "a");
  const placed = await placeWalletOrder(setup);
  const orderId = placed.order.id;
  await command(setup, orderId, 0, "accept");
  const submitted = await submitReference(placed.actor, orderId);

  const results = await Promise.allSettled([
    reviewManualPayment(db, setup.merchant, {
      storeId: setup.storeId,
      orderId,
      evidenceId: submitted.evidence.id,
      decision: "verified",
      reason: "Verification racing cancellation.",
      source: "merchant_dashboard",
      expectedVersion: submitted.order.revision,
      operationKey: randomUUID(),
    }),
    command(setup, orderId, submitted.order.revision, "cancel", {
      reason: "Buyer asked to cancel during review.",
    }),
  ]);
  expect(results[0]?.status).toBe("fulfilled");
  expect(results[1]?.status).toBe("rejected");
  if (results[1]?.status === "rejected") {
    expect(["payment_review_required", "stale_revision"]).toContain(
      (results[1].reason as { code?: string }).code,
    );
  }
  const [stored] = await db.select().from(orders).where(eq(orders.id, orderId));
  expect(stored.paymentStatus).toBe("wallet_verified");
  expect(stored.fulfillmentStatus).not.toBe("cancelled");
  expect(await reservationStatuses(orderId)).toEqual(["active"]);
});

test("wallet settings are store-scoped, revision-checked and required before wallet checkout", async () => {
  const admin = await adminPrincipal();
  const setup = await createStoreSetup(admin, "a", false);
  const other = await createStoreSetup(admin, "b", false);

  const disabled = await getManualWalletSettings(db, setup.merchant, setup.storeId);
  expect(disabled.enabled).toBe(false);
  await expect(
    setCartPaymentMethod(db, { buyerId: randomUUID(), storeId: setup.storeId }, {
      paymentMethod: "manual_wallet",
    }),
  ).rejects.toMatchObject({ code: "payment_method_unavailable" });

  const saved = await enableWallet(setup.merchant, setup.storeId, 2);
  expect(saved).toMatchObject({ enabled: true, expiryHours: 2, revision: 1 });
  await expect(
    updateManualWalletSettings(db, setup.merchant, {
      storeId: setup.storeId,
      enabled: true,
      recipientName: "Stale Wallet",
      recipientPhone: "01000000001",
      instructionsAr: "",
      instructionsEn: "",
      expiryHours: 2,
      expectedRevision: 0,
      operationKey: randomUUID(),
    }),
  ).rejects.toMatchObject({ code: "stale_revision" });
  await expect(
    updateManualWalletSettings(db, other.merchant, {
      storeId: setup.storeId,
      enabled: true,
      recipientName: "Cross Store",
      recipientPhone: "01000000001",
      instructionsAr: "",
      instructionsEn: "",
      expiryHours: 2,
      expectedRevision: 1,
      operationKey: randomUUID(),
    }),
  ).rejects.toMatchObject({ code: "forbidden" });

  const otherSettings = await getManualWalletSettings(db, other.merchant, other.storeId);
  expect(otherSettings.enabled).toBe(false);
  const disabledBlank = await updateManualWalletSettings(db, other.merchant, {
    storeId: other.storeId,
    enabled: false,
    recipientName: "",
    recipientPhone: "",
    instructionsAr: "",
    instructionsEn: "",
    expiryHours: 24,
    expectedRevision: 0,
    operationKey: randomUUID(),
  });
  expect(disabledBlank).toMatchObject({
    enabled: false,
    recipientName: "",
    recipientPhone: "",
    revision: 1,
  });

  const actor: BuyerActor = { buyerId: randomUUID(), storeId: setup.storeId };
  await addProductToCart(db, actor, { productId: setup.product.id });
  await updateCartField(db, actor, { field: "customerName", value: DETAILS.customerName });
  await updateCartField(db, actor, { field: "customerPhone", value: DETAILS.customerPhone });
  await updateCartField(db, actor, { field: "addressText", value: DETAILS.addressText });
  await setCartZone(db, actor, { zoneId: setup.zone.id });
  await expect(prepareCheckoutQuote(db, actor)).rejects.toMatchObject({
    code: "checkout_incomplete",
    field: "paymentMethod",
  });
  await setCartPaymentMethod(db, actor, { paymentMethod: "cod" });
  const quote = await prepareCheckoutQuote(db, actor);
  expect(quote.paymentMethod).toBe("cod");
  const confirmed = await confirmCheckout(db, actor, {
    checkoutKey: quote.checkoutKey,
    expectedVersion: quote.version,
  });
  expect(confirmed.order.paymentStatus).toBe("cod_pending");
});

test("payment attempts resume with the exact order context after interruption", async () => {
  const admin = await adminPrincipal();
  const setup = await createStoreSetup(admin, "a");
  const placed = await placeWalletOrder(setup);
  const orderId = placed.order.id;

  await db.transaction(async (tx) => {
    const opened = await openManualPaymentAttemptTx(tx, placed.actor, { orderId });
    expect(opened.order.id).toBe(orderId);
    expect(opened.attempt.state).toBe("sender_phone");
  });
  const phone = await recordPaymentSenderPhone(db, placed.actor, {
    orderId,
    senderPhone: "01100000006",
  });
  expect(phone.attempt.state).toBe("proof");

  await db.transaction(async (tx) => {
    const resumed = await openManualPaymentAttemptTx(tx, placed.actor, { orderId });
    expect(resumed.order.id).toBe(orderId);
    expect(resumed.attempt.id).toBe(phone.attempt.id);
    expect(resumed.attempt.senderPhone).toBe("01100000006");
    expect(resumed.attempt.state).toBe("proof");
  });
  const submitted = await submitManualPaymentEvidence(db, placed.actor, {
    orderId,
    submissionKey: `resume:${randomUUID()}`,
    evidence: { kind: "reference", reference: "VF-RESUMED" },
  });
  expect(submitted.evidence.senderPhone).toBe("01100000006");
  expect(submitted.order.id).toBe(orderId);
});
