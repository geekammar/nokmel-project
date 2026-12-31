import { quoteNameSnapshot } from "@/shared/product-name-snapshot";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { Database, Executor } from "@/db/types";
import {
  categories,
  checkoutCarts,
  checkoutQuotes,
  productSkus,
  products,
  storeShippingZones,
  type CheckoutQuoteLineSnapshot,
} from "@/db/schema";
import { AppError } from "../identity";
import {
  lockStockForSkus,
  reserveOrderStock,
  sumActiveReservations,
} from "../inventory";
import {
  createOrderReceiptIntent,
  createWalletInstructionsIntent,
} from "../notifications/delivery-intents";
import { enqueueOrderPlacedTx } from "../notifications/enqueue";
import {
  initialPaymentStatus,
} from "../payments";
import { isUniqueViolation } from "@/shared/postgres-errors";
import { assertBuyerActor } from "./actor";
import { loadCartItems } from "./cart";
import { assertControlledQuote, consumeControlledPermit, controlledCodRequested, denyControlledCod, isControlledOrder, isControlledQuote } from "../controlled-cod";
import { checkoutIntake } from "./controlled-cod";
import { loadCheckoutPolicy, pickupWalletMatchesQuote } from "./policy";
import {
  assertCheckoutCanConfirm,
  isDeliveryZoneAllowed,
  quantityLimitExceeded,
} from "./sales-policy";
import {
  insertOrderTx,
  loadOrderByCheckoutKey,
  nextOrderNumberTx,
  type BuyerOrderWithLines,
  type NewOrderLine,
} from "./orders";
import {
  CART_MAX_ITEMS,
  assertCheckoutKeyToken,
  assertQuoteVersion,
} from "./validation";

export type ConfirmedCheckout = {
  order: BuyerOrderWithLines;
  replayed: boolean;
};

async function lockProducts(
  tx: Executor,
  storeId: string,
  productIds: string[],
) {
  const rows = new Map<
    string,
    { id: string; categoryId: string; status: "draft" | "published" | "archived"; name: string | null; nameLocale: "ar" | "en" | null; nameAr: string | null; nameEn: string | null; saleEnabled: boolean }
  >();
  for (const productId of [...new Set(productIds)].sort()) {
    const [row] = await tx
      .select({
        id: products.id,
        categoryId: products.categoryId,
        status: products.status,
        saleEnabled: sql<boolean>`${products.saleEnabled} and not ${products.automaticDelivery}`,
        name: products.name, nameLocale: products.nameLocale, nameAr: products.nameAr, nameEn: products.nameEn,
      })
      .from(products)
      .where(and(eq(products.id, productId), eq(products.storeId, storeId)))
      .for("update")
      .limit(1);
    if (!row) throw new AppError("cart_unavailable", 409);
    rows.set(productId, row);
  }
  return rows;
}

async function lockSkus(tx: Executor, storeId: string, skuIds: string[]) {
  const rows = new Map<
    string,
    { id: string; productId: string; code: string; priceMinor: number }
  >();
  for (const skuId of [...new Set(skuIds)].sort()) {
    const [row] = await tx
      .select({
        id: productSkus.id,
        productId: productSkus.productId,
        code: productSkus.code,
        priceMinor: productSkus.priceMinor,
      })
      .from(productSkus)
      .where(and(eq(productSkus.id, skuId), eq(productSkus.storeId, storeId)))
      .for("update")
      .limit(1);
    if (!row) throw new AppError("cart_unavailable", 409);
    rows.set(skuId, row);
  }
  return rows;
}

export async function confirmCheckoutTx(
  tx: Executor,
  actorInput: unknown,
  input: { checkoutKey: unknown; expectedVersion: unknown; now?: Date },
): Promise<ConfirmedCheckout> {
  const actor = assertBuyerActor(actorInput);
  if (controlledCodRequested(actor.storeId)) {
    // Nested transaction/savepoint makes late permit/target failure roll back
    // ALL order effects before an outer route can translate it into a notice.
    return tx.transaction(async (sp) => confirm(sp, actorInput, input));
  }
  return confirm(tx, actorInput, input);
}

async function confirm(tx: Executor, actorInput: unknown, input: {
  checkoutKey: unknown; expectedVersion: unknown; now?: Date;
}): Promise<ConfirmedCheckout> {
  const actor = assertBuyerActor(actorInput);
  const checkoutKey = assertCheckoutKeyToken(input.checkoutKey);
  const expectedVersion = assertQuoteVersion(input.expectedVersion);
  const now = input.now ?? new Date();

  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtext(${`checkout.confirm:${actor.storeId}:${actor.buyerId}:${checkoutKey}`}))`,
  );

  const existing = await loadOrderByCheckoutKey(tx, actor, checkoutKey);
  if (existing) {
    const marked = await isControlledOrder(tx, actor.storeId, existing.id);
    if (marked || controlledCodRequested(actor.storeId)) {
      if (!marked || !controlledCodRequested(actor.storeId) || existing.paymentMethod !== "cod" ||
          existing.fulfillmentStatus !== "pending" || existing.paymentStatus !== "cod_pending") denyControlledCod();
      const { store } = await loadCheckoutPolicy(tx, actor.storeId, { lock: true });
      const p = await checkoutIntake(tx, actorInput, actor, store, existing.id);
      if (!p || p.bound_quote_id !== existing.quoteId || existing.quoteVersion !== expectedVersion) denyControlledCod();
    }
    return { order: existing, replayed: true };
  }

  const { store, policy, wallet } = await loadCheckoutPolicy(tx, actor.storeId, { lock: true });
  const permit = await checkoutIntake(tx, actorInput, actor, store);

  const [head] = await tx
    .select({ id: checkoutQuotes.id, cartId: checkoutQuotes.cartId })
    .from(checkoutQuotes)
    .where(
      and(
        eq(checkoutQuotes.checkoutKey, checkoutKey),
        eq(checkoutQuotes.storeId, actor.storeId),
        eq(checkoutQuotes.buyerId, actor.buyerId),
      ),
    )
    .limit(1);
  if (!head) throw new AppError("not_found", 404);

  const [cart] = await tx
    .select()
    .from(checkoutCarts)
    .where(
      and(
        eq(checkoutCarts.id, head.cartId),
        eq(checkoutCarts.storeId, actor.storeId),
        eq(checkoutCarts.buyerId, actor.buyerId),
      ),
    )
    .for("update")
    .limit(1);
  if (!cart) throw new AppError("not_found", 404);
  if (cart.status !== "open") throw new AppError("checkout_stale", 409);
  if (permit && ((cart.paymentMethod !== null && cart.paymentMethod !== "cod") ||
      cart.otherAreaSelected || (cart.zoneId !== null && cart.zoneId !== permit.zone_id))) denyControlledCod();

  const [quote] = await tx
    .select()
    .from(checkoutQuotes)
    .where(
      and(
        eq(checkoutQuotes.id, head.id),
        eq(checkoutQuotes.storeId, actor.storeId),
        eq(checkoutQuotes.buyerId, actor.buyerId),
      ),
    )
    .for("update")
    .limit(1);
  if (!quote) throw new AppError("not_found", 404);
  if (quote.status !== "pending" || quote.version !== expectedVersion) {
    throw new AppError("checkout_stale", 409);
  }
  if (quote.checkoutKey !== checkoutKey || quote.cartRevision !== cart.revision ||
      quote.orderIntakeRevision !== store.orderIntakeRevision) {
    throw new AppError("checkout_stale", 409);
  }
  if (!permit && await isControlledQuote(tx, actor.storeId, quote.id)) denyControlledCod();
  if (permit) {
    if (permit.bound_quote_id !== quote.id) denyControlledCod();
    assertControlledQuote(permit, quote);
  }
  assertCheckoutCanConfirm({ cart, quote, policy });
  if (!pickupWalletMatchesQuote(quote, wallet)) throw new AppError("checkout_stale", 409);

  const items = await loadCartItems(tx, actor.storeId, cart.id);
  if (items.length === 0) throw new AppError("cart_empty", 409);
  if (items.length > CART_MAX_ITEMS) throw new AppError("cart_unavailable", 409);
  const excess = quantityLimitExceeded(items, policy);
  if (excess) {
    throw new AppError("quantity_limit_exceeded", 409, {
      field: "quantity",
    });
  }

  const productRows = await lockProducts(
    tx,
    actor.storeId,
    items.map((item) => item.productId),
  );
  const skuRows = await lockSkus(
    tx,
    actor.storeId,
    items.map((item) => item.skuId),
  );

  const categoryIds = [...new Set([...productRows.values()].map((row) => row.categoryId))];
  const categoryRows = await tx
    .select({ id: categories.id, enabled: categories.enabled })
    .from(categories)
    .where(
      and(
        eq(categories.storeId, actor.storeId),
        inArray(categories.id, categoryIds),
      ),
    )
    .orderBy(asc(categories.id))
    .for("share");
  const categoryEnabled = new Map(categoryRows.map((row) => [row.id, row.enabled]));

  const quotedLines: CheckoutQuoteLineSnapshot[] = Array.isArray(quote.lines) ? quote.lines : [];
  if (quotedLines.length !== items.length) throw new AppError("checkout_stale", 409);

  for (const item of items) {
    const product = productRows.get(item.productId);
    const sku = skuRows.get(item.skuId);
    const line = quotedLines.find((candidate) => candidate.skuId === item.skuId);
    if (!product || !sku || !line) throw new AppError("checkout_stale", 409);
    if (product.status !== "published" || !product.saleEnabled || !categoryEnabled.get(product.categoryId)) {
      throw new AppError("cart_unavailable", 409);
    }
    if (sku.productId !== product.id || line.productId !== product.id) {
      throw new AppError("checkout_stale", 409);
    }
    if (line.quantity !== item.quantity || line.unitPriceMinor !== sku.priceMinor) {
      throw new AppError("checkout_stale", 409);
    }
    if (line.lineTotalMinor !== sku.priceMinor * item.quantity) {
      throw new AppError("checkout_stale", 409);
    }
  }

  let zone: {
    id: string | null;
    nameAr: string | null;
    nameEn: string | null;
    feeMinor: number;
  } | null = null;
  if (policy.fulfillment.method === "pickup") {
    if (quote.zoneId !== null || quote.shippingFeeMinor !== 0) {
      throw new AppError("checkout_stale", 409);
    }
  } else if (quote.otherAreaSelected) {
    // The authoritative fee is re-read at confirmation: changed or removed
    // coverage invalidates the quote instead of repricing the order.
    if (policy.delivery.otherArea.feeMinor === null ||
        quote.zoneId !== null ||
        quote.shippingFeeMinor !== policy.delivery.otherArea.feeMinor) {
      throw new AppError("checkout_stale", 409);
    }
    zone = {
      id: null,
      nameAr: quote.zoneNameAr,
      nameEn: quote.zoneNameEn,
      feeMinor: policy.delivery.otherArea.feeMinor,
    };
  } else {
    const [selected] = await tx
      .select({
        id: storeShippingZones.id,
        nameAr: storeShippingZones.nameAr,
        nameEn: storeShippingZones.nameEn,
        feeMinor: storeShippingZones.feeMinor,
        enabled: storeShippingZones.enabled,
        flatRate: storeShippingZones.flatRate,
      })
      .from(storeShippingZones)
      .where(
        and(
          eq(storeShippingZones.id, quote.zoneId ?? ""),
          eq(storeShippingZones.storeId, actor.storeId),
        ),
      )
      .for("update")
      .limit(1);
    if (!selected) throw new AppError("zone_unavailable", 409);
    if (
      !isDeliveryZoneAllowed(policy, selected) ||
      selected.feeMinor !== quote.shippingFeeMinor
    ) {
      throw new AppError("checkout_stale", 409);
    }
    zone = selected;
  }

  if (quote.inventoryTracking) {
    const skuIds = items.map((item) => item.skuId);
    const stockRows = await lockStockForSkus(tx, actor.storeId, skuIds);
    const stockBySku = new Map(stockRows.map((row) => [row.skuId, row.onHand]));
    const reserved = await sumActiveReservations(tx, actor.storeId, skuIds);
    for (const item of items) {
      const onHand = stockBySku.get(item.skuId) ?? 0;
      const available = onHand - (reserved.get(item.skuId) ?? 0);
      if (available < item.quantity) throw new AppError("out_of_stock", 409);
    }
  }

  const subtotalMinor = items.reduce(
    (sum, item) => sum + (skuRows.get(item.skuId)?.priceMinor ?? 0) * item.quantity,
    0,
  );
  const shippingFeeMinor = zone?.feeMinor ?? 0;
  const totalMinor = subtotalMinor + shippingFeeMinor;
  if (!Number.isSafeInteger(totalMinor)) throw new AppError("cart_unavailable", 409);
  if (quote.subtotalMinor !== subtotalMinor || quote.totalMinor !== totalMinor) {
    throw new AppError("checkout_stale", 409);
  }

  const orderLines: NewOrderLine[] = items
    .slice()
    .sort((left, right) => left.skuId.localeCompare(right.skuId))
    .map((item) => {
      const product = productRows.get(item.productId);
      const sku = skuRows.get(item.skuId);
      const quoted = quotedLines.find((line) => line.skuId === item.skuId);
      if (!product || !sku || !quoted) throw new AppError("cart_unavailable", 409);
      const title = quoteNameSnapshot(quoted, product);
      if (!title) throw new AppError("checkout_stale", 409);
      return {
        skuId: item.skuId,
        productId: item.productId,
        skuCode: sku.code,
        // Snapshot the accepted quote label, not a rename between quote and confirm.
        ...title,
        unitPriceMinor: sku.priceMinor,
        quantity: item.quantity,
        lineTotalMinor: sku.priceMinor * item.quantity,
      };
    });

  let paymentRecipientName: string | null = null;
  let paymentRecipientPhone: string | null = null;
  let paymentInstructionsAr: string | null = null;
  let paymentInstructionsEn: string | null = null;
  let paymentExpiresAt: Date | null = null;
  if (quote.paymentMethod === "manual_wallet") {
    if (
      !quote.paymentRecipientName ||
      !quote.paymentRecipientPhone ||
      !quote.paymentExpiresAt
    ) {
      throw new AppError("payment_method_unavailable", 409);
    }
    if (quote.paymentExpiresAt.getTime() <= now.getTime()) {
      throw new AppError("checkout_stale", 409);
    }
    paymentRecipientName = quote.paymentRecipientName;
    paymentRecipientPhone = quote.paymentRecipientPhone;
    paymentInstructionsAr = quote.paymentInstructionsAr;
    paymentInstructionsEn = quote.paymentInstructionsEn;
    paymentExpiresAt = quote.paymentExpiresAt;
  }
  const paymentStatus = initialPaymentStatus(quote.paymentMethod);

  const orderNumber = await nextOrderNumberTx(tx, actor.storeId);
  const order = await insertOrderTx(tx, {
    storeId: actor.storeId,
    buyerId: actor.buyerId,
    orderNumber,
    fulfillmentMethod: quote.fulfillmentMethod,
    pickupInstructionsAr: quote.pickupInstructionsAr,
    pickupInstructionsEn: quote.pickupInstructionsEn,
    customerName: quote.customerName,
    customerPhone: quote.customerPhone,
    addressText: quote.addressText,
    zoneId: zone?.id ?? null,
    zoneNameAr: zone?.nameAr ?? null,
    zoneNameEn: zone?.nameEn ?? null,
    otherAreaSelected: quote.otherAreaSelected,
    paymentMethod: quote.paymentMethod,
    paymentStatus,
    paymentRecipientName,
    paymentRecipientPhone,
    paymentInstructionsAr,
    paymentInstructionsEn,
    paymentExpiresAt,
    shippingFeeMinor,
    subtotalMinor,
    totalMinor,
    quoteId: quote.id,
    quoteVersion: quote.version,
    checkoutKey,
    inventoryTracking: quote.inventoryTracking,
    lines: orderLines,
    now,
  });

  if (quote.inventoryTracking) {
    await reserveOrderStock(tx, {
      storeId: actor.storeId,
      orderId: order.id,
      items: orderLines.map((line) => ({ skuId: line.skuId, quantity: line.quantity })),
      now,
    });
  }

  const createBuyerIntent = order.paymentMethod === "manual_wallet"
    ? createWalletInstructionsIntent
    : createOrderReceiptIntent;
  await createBuyerIntent(tx, {
    storeId: actor.storeId,
    buyerId: actor.buyerId,
    orderId: order.id,
    orderNumber: order.orderNumber,
    totalMinor: order.totalMinor,
    currency: "EGP",
    paymentMethod: order.paymentMethod,
    paymentStatus: order.paymentStatus,
    now,
  });

  const placed = await enqueueOrderPlacedTx(tx, { order, now });
  if (permit && (!placed || placed.targetId !== permit.notification_target_id ||
      placed.targetGeneration !== permit.target_generation)) denyControlledCod();

  await tx
    .update(checkoutQuotes)
    .set({
      status: "confirmed",
      confirmedAt: now,
      orderId: order.id,
      updatedAt: now,
    })
    .where(
      and(
        eq(checkoutQuotes.id, quote.id),
        eq(checkoutQuotes.storeId, actor.storeId),
        eq(checkoutQuotes.buyerId, actor.buyerId),
        eq(checkoutQuotes.status, "pending"),
      ),
    );

  await tx
    .update(checkoutCarts)
    .set({
      status: "converted",
      convertedAt: now,
      updatedAt: now,
      revision: cart.revision + 1,
    })
    .where(
      and(eq(checkoutCarts.id, cart.id), eq(checkoutCarts.storeId, actor.storeId)),
    );

  if (permit) await consumeControlledPermit(tx, permit, quote.id, order.id);
  return { order, replayed: false };
}

export async function confirmCheckout(
  db: Database,
  actor: unknown,
  input: { checkoutKey: unknown; expectedVersion: unknown; now?: Date },
): Promise<ConfirmedCheckout> {
  try {
    return await db.transaction(async (tx) => confirmCheckoutTx(tx, actor, input));
  } catch (error) {
    if (isUniqueViolation(error)) {
      const key = typeof input.checkoutKey === "string" ? input.checkoutKey : "";
      const existing = await loadOrderByCheckoutKey(db, actor, key);
      if (existing && !controlledCodRequested(existing.storeId) && !await isControlledOrder(db, existing.storeId, existing.id)) return { order: existing, replayed: true };
    }
    throw error;
  }
}
