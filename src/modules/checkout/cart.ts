import { snapshotProductName, type ProductNameSnapshot } from "@/shared/product-name-snapshot";
import { and, asc, eq, sql } from "drizzle-orm";
import type { Database, Executor } from "@/db/types";
import {
  categories,
  checkoutCartItems,
  checkoutCarts,
  inventory,
  productSkus,
  products,
  stores,
  storeShippingZones,
  type CheckoutCart,
} from "@/db/schema";
import { AppError, assertUuid } from "../identity";
import { sumActiveReservations } from "../inventory";
import { assertBuyerActor, type BuyerActor } from "./actor";
import {
  assertPaymentMethod,
  type PaymentMethodValue,
} from "../payments";
import {
  CART_MAX_ITEMS,
  CART_QUANTITY_MAX,
  assertAddressText,
  assertCartItemSku,
  assertCartQuantity,
  assertCustomerName,
  assertCustomerPhone,
  type CheckoutStepValue,
} from "./validation";
import {
  decideCheckout,
  isDeliveryZoneAllowed,
  isPaymentMethodAvailable,
  resolveSalesFlowPolicy,
  type SalesFlowPolicy,
} from "./sales-policy";
import { loadCheckoutPolicy } from "./policy";

export type CartItemView = {
  skuId: string;
  productId: string;
  productName: ProductNameSnapshot;
  skuCode: string;
  unitPriceMinor: number;
  addedUnitPriceMinor: number | null;
  quantity: number;
  lineTotalMinor: number;
  onHand: number;
  categoryEnabled: boolean;
  saleEnabled: boolean;
  productStatus: "draft" | "published" | "archived";
};

export type BuyerCart = {
  cart: CheckoutCart | null;
  items: CartItemView[];
  subtotalMinor: number;
  currency: "EGP";
};

async function lockCart(executor: Executor, actor: BuyerActor): Promise<CheckoutCart | null> {
  const [cart] = await executor
    .select()
    .from(checkoutCarts)
    .where(
      and(
        eq(checkoutCarts.storeId, actor.storeId),
        eq(checkoutCarts.buyerId, actor.buyerId),
        eq(checkoutCarts.status, "open"),
      ),
    )
    .for("update")
    .limit(1);
  return cart ?? null;
}

async function readOpenCart(executor: Executor, actor: BuyerActor): Promise<CheckoutCart | null> {
  const [cart] = await executor
    .select()
    .from(checkoutCarts)
    .where(
      and(
        eq(checkoutCarts.storeId, actor.storeId),
        eq(checkoutCarts.buyerId, actor.buyerId),
        eq(checkoutCarts.status, "open"),
      ),
    )
    .limit(1);
  return cart ?? null;
}

export async function ensureOpenCartTx(
  tx: Executor,
  actorInput: unknown,
  now: Date,
): Promise<CheckoutCart> {
  const actor = assertBuyerActor(actorInput);
  // A caller can edit and quote in one transaction. Acquire the store lock
  // before the cart lock on either path, without restricting cart edits.
  await tx.select({ id: stores.id }).from(stores)
    .where(eq(stores.id, actor.storeId)).for("share");
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtext(${`checkout.cart:${actor.storeId}:${actor.buyerId}`}))`,
  );
  const existing = await lockCart(tx, actor);
  if (existing) return existing;
  const [created] = await tx
    .insert(checkoutCarts)
    .values({
      storeId: actor.storeId,
      buyerId: actor.buyerId,
      status: "open",
      revision: 0,
      createdAt: now,
      updatedAt: now,
    })
    .returning();
  return created;
}

export async function loadCartItems(
  executor: Executor,
  storeIdValue: unknown,
  cartIdValue: unknown,
): Promise<CartItemView[]> {
  const storeId = assertUuid(storeIdValue, "storeId");
  const cartId = assertUuid(cartIdValue, "cartId");
  const rows = await executor
    .select({
      skuId: checkoutCartItems.skuId,
      name: products.name,
      nameLocale: products.nameLocale,
      nameAr: products.nameAr,
      nameEn: products.nameEn,
      skuCode: productSkus.code,
      unitPriceMinor: productSkus.priceMinor,
      quantity: checkoutCartItems.quantity,
      addedUnitPriceMinor: checkoutCartItems.addedUnitPriceMinor,
      onHand: inventory.onHand,
      categoryEnabled: categories.enabled,
      productStatus: products.status,
      saleEnabled: sql<boolean>`${products.saleEnabled} and not ${products.automaticDelivery}`,
      actualProductId: products.id,
    })
    .from(checkoutCartItems)
    .innerJoin(
      productSkus,
      and(
        eq(productSkus.id, checkoutCartItems.skuId),
        eq(productSkus.storeId, checkoutCartItems.storeId),
      ),
    )
    .innerJoin(
      products,
      and(eq(products.id, productSkus.productId), eq(products.storeId, productSkus.storeId)),
    )
    .innerJoin(
      categories,
      and(eq(categories.id, products.categoryId), eq(categories.storeId, products.storeId)),
    )
    .innerJoin(
      inventory,
      and(eq(inventory.skuId, productSkus.id), eq(inventory.storeId, productSkus.storeId)),
    )
    .where(and(eq(checkoutCartItems.cartId, cartId), eq(checkoutCartItems.storeId, storeId)))
    .orderBy(asc(checkoutCartItems.createdAt), asc(checkoutCartItems.skuId))
    .limit(100);
  return rows.map((row) => ({
    skuId: row.skuId,
    productId: row.actualProductId,
    productName: snapshotProductName(row),
    skuCode: row.skuCode,
    unitPriceMinor: row.unitPriceMinor,
    addedUnitPriceMinor: row.addedUnitPriceMinor,
    quantity: row.quantity,
    lineTotalMinor: row.unitPriceMinor * row.quantity,
    onHand: row.onHand,
    categoryEnabled: row.categoryEnabled,
    productStatus: row.productStatus,
    saleEnabled: row.saleEnabled,
  }));
}

export async function getCartStockAvailability(
  executor: Executor,
  storeId: string,
  items: CartItemView[],
  options: { trackingEnabled?: boolean } = {},
): Promise<Map<string, number>> {
  if (options.trackingEnabled === false) {
    return new Map(items.map(({ skuId }) => [skuId, CART_QUANTITY_MAX]));
  }
  const reserved = await sumActiveReservations(executor, storeId, items.map(({ skuId }) => skuId));
  return new Map(items.map(({ skuId, onHand }) => [skuId, Math.max(0, onHand - (reserved.get(skuId) ?? 0))]));
}

export async function getCartStockShortages(
  executor: Executor,
  storeId: string,
  items: CartItemView[],
  options: { trackingEnabled?: boolean } = {},
): Promise<Map<string, number>> {
  const availability = await getCartStockAvailability(executor, storeId, items, options);
  const shortages = new Map<string, number>();
  for (const item of items) {
    const available = availability.get(item.skuId) ?? 0;
    if (item.quantity > available) shortages.set(item.skuId, available);
  }
  return shortages;
}

export async function getBuyerCart(
  executor: Executor,
  actorInput: unknown,
): Promise<BuyerCart> {
  const actor = assertBuyerActor(actorInput);
  const cart = await readOpenCart(executor, actor);
  if (!cart) return { cart: null, items: [], subtotalMinor: 0, currency: "EGP" };
  const items = await loadCartItems(executor, actor.storeId, cart.id);
  return {
    cart,
    items,
    subtotalMinor: items.reduce((sum, item) => sum + item.lineTotalMinor, 0),
    currency: "EGP",
  };
}

export async function getCartItemQuantity(
  executor: Executor,
  actorInput: unknown,
  skuIdValue: unknown,
): Promise<number> {
  const actor = assertBuyerActor(actorInput);
  const skuId = assertCartItemSku(skuIdValue);
  const cart = await readOpenCart(executor, actor);
  if (!cart) return 0;
  const [row] = await executor
    .select({ quantity: checkoutCartItems.quantity })
    .from(checkoutCartItems)
    .where(
      and(
        eq(checkoutCartItems.cartId, cart.id),
        eq(checkoutCartItems.storeId, actor.storeId),
        eq(checkoutCartItems.skuId, skuId),
      ),
    )
    .limit(1);
  return row?.quantity ?? 0;
}

async function assertSellableSku(tx: Executor, storeId: string, skuId: string): Promise<number> {
  const [row] = await tx
    .select({
      productStatus: products.status,
      saleEnabled: sql<boolean>`${products.saleEnabled} and not ${products.automaticDelivery}`,
      categoryEnabled: categories.enabled,
      priceMinor: productSkus.priceMinor,
    })
    .from(productSkus)
    .innerJoin(
      products,
      and(eq(products.id, productSkus.productId), eq(products.storeId, productSkus.storeId)),
    )
    .innerJoin(
      categories,
      and(eq(categories.id, products.categoryId), eq(categories.storeId, products.storeId)),
    )
    .where(and(eq(productSkus.storeId, storeId), eq(productSkus.id, skuId)))
    .limit(1);
  if (!row || row.productStatus !== "published" || !row.categoryEnabled || !row.saleEnabled) {
    throw new AppError("cart_unavailable", 409);
  }
  return row.priceMinor;
}

async function checkQuantityLimit(tx: Executor, actor: BuyerActor, quantity: number) {
  const { policy } = await loadCheckoutPolicy(tx, actor.storeId);
  if (quantity > policy.quantity.maxPerSku) {
    throw new AppError("quantity_limit_exceeded", 409, {
      field: "quantity",
    });
  }
}

async function readLockedCartItem(tx: Executor, cart: CheckoutCart, skuId: string) {
  const [existing] = await tx
    .select({ quantity: checkoutCartItems.quantity })
    .from(checkoutCartItems)
    .where(
      and(
        eq(checkoutCartItems.cartId, cart.id),
        eq(checkoutCartItems.storeId, cart.storeId),
        eq(checkoutCartItems.skuId, skuId),
      ),
    )
    .limit(1);
  return existing;
}

export async function setCartItemQuantityTx(
  tx: Executor,
  actorInput: unknown,
  input: { skuId: unknown; quantity: unknown; now?: Date },
): Promise<void> {
  const actor = assertBuyerActor(actorInput);
  const skuId = assertCartItemSku(input.skuId);
  const quantity = assertCartQuantity(input.quantity);
  const now = input.now ?? new Date();
  await checkQuantityLimit(tx, actor, quantity);
  const cart = await ensureOpenCartTx(tx, actor, now);
  const existing = await readLockedCartItem(tx, cart, skuId);
  await writeLockedCartItem(tx, cart, skuId, quantity, existing, now);
}

// Both callers hold the buyer and cart locks for the rest of this transaction.
async function writeLockedCartItem(
  tx: Executor,
  cart: CheckoutCart,
  skuId: string,
  quantity: number,
  existing: { quantity: number } | undefined,
  now: Date,
): Promise<void> {
  const currentPrice = quantity > 0 ? await assertSellableSku(tx, cart.storeId, skuId) : null;

  if (quantity === 0) {
    if (!existing) return;
    await tx
      .delete(checkoutCartItems)
      .where(
        and(
          eq(checkoutCartItems.cartId, cart.id),
          eq(checkoutCartItems.storeId, cart.storeId),
          eq(checkoutCartItems.skuId, skuId),
        ),
      );
  } else if (!existing) {
    const count = await tx
      .select({ value: sql<number>`count(*)::int` })
      .from(checkoutCartItems)
      .where(eq(checkoutCartItems.cartId, cart.id));
    if ((count[0]?.value ?? 0) >= CART_MAX_ITEMS) {
      throw new AppError("cart_unavailable", 409);
    }
    await tx.insert(checkoutCartItems).values({
      cartId: cart.id,
      storeId: cart.storeId,
      skuId,
      quantity,
      addedUnitPriceMinor: currentPrice,
      createdAt: now,
      updatedAt: now,
    });
  } else if (existing.quantity !== quantity) {
    await tx
      .update(checkoutCartItems)
      .set({ quantity, updatedAt: now })
      .where(
        and(
          eq(checkoutCartItems.cartId, cart.id),
          eq(checkoutCartItems.storeId, cart.storeId),
          eq(checkoutCartItems.skuId, skuId),
        ),
      );
  } else {
    return;
  }

  await tx
    .update(checkoutCarts)
    .set({ revision: cart.revision + 1, updatedAt: now })
    .where(and(eq(checkoutCarts.id, cart.id), eq(checkoutCarts.storeId, cart.storeId)));
}

export async function setCartItemQuantity(
  db: Database,
  actor: unknown,
  input: { skuId: unknown; quantity: unknown; now?: Date },
): Promise<void> {
  await db.transaction(async (tx) => setCartItemQuantityTx(tx, actor, input));
}

export async function addProductToCartTx(
  tx: Executor,
  actorInput: unknown,
  input: { productId: unknown; now?: Date },
): Promise<void> {
  const actor = assertBuyerActor(actorInput);
  const productId = assertUuid(input.productId, "productId");
  const now = input.now ?? new Date();
  const [sku] = await tx
    .select({ id: productSkus.id })
    .from(productSkus)
    .where(
      and(
        eq(productSkus.storeId, actor.storeId),
        eq(productSkus.productId, productId),
        eq(productSkus.isDefault, true),
      ),
    )
    .limit(1);
  if (!sku) throw new AppError("cart_unavailable", 409);
  const cart = await ensureOpenCartTx(tx, actor, now);
  const existing = await readLockedCartItem(tx, cart, sku.id);
  if (existing && existing.quantity > 0) return;
  await checkQuantityLimit(tx, actor, 1);
  await writeLockedCartItem(tx, cart, sku.id, 1, existing, now);
}

export async function addProductToCart(
  db: Database,
  actor: unknown,
  input: { productId: unknown; now?: Date },
): Promise<void> {
  await db.transaction(async (tx) => addProductToCartTx(tx, actor, input));
}

export type CartTextField = "customerName" | "customerPhone" | "addressText";

export async function updateCartFieldTx(
  tx: Executor,
  actorInput: unknown,
  input: { field: CartTextField; value: unknown; now?: Date },
): Promise<void> {
  const actor = assertBuyerActor(actorInput);
  const now = input.now ?? new Date();
  const { policy } = await loadCheckoutPolicy(tx, actor.storeId);
  if (
    (input.field === "customerName" && policy.customer.name === "hidden") ||
    (input.field === "customerPhone" && policy.customer.phone === "hidden") ||
    (input.field === "addressText" && policy.delivery.address === "hidden")
  ) {
    throw new AppError("checkout_field_unavailable", 409, { field: input.field });
  }
  const value =
    input.field === "customerName"
      ? assertCustomerName(input.value)
      : input.field === "customerPhone"
        ? assertCustomerPhone(input.value)
        : assertAddressText(input.value);
  const cart = await ensureOpenCartTx(tx, actor, now);
  if (cart[input.field] === value) return;
  await tx
    .update(checkoutCarts)
    .set({
      [input.field]: value,
      ...(input.field === "customerName" ? { customerNameSkipped: false } : {}),
      ...(input.field === "customerPhone" ? { customerPhoneSkipped: false } : {}),
      revision: cart.revision + 1,
      updatedAt: now,
    })
    .where(and(eq(checkoutCarts.id, cart.id), eq(checkoutCarts.storeId, actor.storeId)));
}

export async function updateCartField(
  db: Database,
  actor: unknown,
  input: { field: CartTextField; value: unknown; now?: Date },
): Promise<void> {
  await db.transaction(async (tx) => updateCartFieldTx(tx, actor, input));
}

export async function skipCartFieldTx(
  tx: Executor,
  actorInput: unknown,
  input: { field: "customerName" | "customerPhone"; now?: Date },
): Promise<void> {
  const actor = assertBuyerActor(actorInput);
  const now = input.now ?? new Date();
  const { policy } = await loadCheckoutPolicy(tx, actor.storeId);
  const requirement =
    input.field === "customerName" ? policy.customer.name : policy.customer.phone;
  if (requirement !== "optional") {
    throw new AppError("checkout_field_unavailable", 409, { field: input.field });
  }
  const cart = await ensureOpenCartTx(tx, actor, now);
  await tx
    .update(checkoutCarts)
    .set({
      [input.field]: null,
      ...(input.field === "customerName"
        ? { customerNameSkipped: true }
        : { customerPhoneSkipped: true }),
      revision: cart.revision + 1,
      updatedAt: now,
    })
    .where(and(eq(checkoutCarts.id, cart.id), eq(checkoutCarts.storeId, actor.storeId)));
}

export async function skipCartField(
  db: Database,
  actor: unknown,
  input: { field: "customerName" | "customerPhone"; now?: Date },
): Promise<void> {
  await db.transaction(async (tx) => skipCartFieldTx(tx, actor, input));
}

export async function setCartZoneTx(
  tx: Executor,
  actorInput: unknown,
  input: { zoneId: unknown; now?: Date; clearAddress?: boolean },
): Promise<void> {
  const actor = assertBuyerActor(actorInput);
  const zoneId = assertUuid(input.zoneId, "zoneId");
  const now = input.now ?? new Date();
  const { policy } = await loadCheckoutPolicy(tx, actor.storeId);
  if (policy.delivery.mode !== "shipping") {
    throw new AppError("checkout_field_unavailable", 409, { field: "zoneId" });
  }
  const [zone] = await tx
    .select({ id: storeShippingZones.id, enabled: storeShippingZones.enabled, flatRate: storeShippingZones.flatRate })
    .from(storeShippingZones)
    .where(
      and(
        eq(storeShippingZones.id, zoneId),
        eq(storeShippingZones.storeId, actor.storeId),
      ),
    )
    .limit(1);
  if (!zone?.enabled || (policy.delivery.stagingAreaRules && !isDeliveryZoneAllowed(policy, zone))) {
    throw new AppError("zone_unavailable", 409);
  }
  const cart = await ensureOpenCartTx(tx, actor, now);
  if (cart.zoneId === zoneId) return;
  await tx
    .update(checkoutCarts)
    .set({
      zoneId,
      otherAreaSelected: false,
      addressText: input.clearAddress ? null : undefined,
      revision: cart.revision + 1,
      updatedAt: now,
    })
    .where(and(eq(checkoutCarts.id, cart.id), eq(checkoutCarts.storeId, actor.storeId)));
}

export async function setCartZone(
  db: Database,
  actor: unknown,
  input: { zoneId: unknown; now?: Date },
): Promise<void> {
  await db.transaction(async (tx) => setCartZoneTx(tx, actor, input));
}

/**
 * Selects "Other / my area is not listed" for delivery. Only an authoritative
 * configured fee can reach a payable quote; the caller must route unknown-fee
 * selections to the shipping inquiry instead.
 */
export async function setCartOtherAreaTx(
  tx: Executor,
  actorInput: unknown,
  input: { now?: Date; clearAddress?: boolean },
): Promise<void> {
  const actor = assertBuyerActor(actorInput);
  const now = input.now ?? new Date();
  const { policy } = await loadCheckoutPolicy(tx, actor.storeId);
  if (policy.delivery.mode !== "shipping") {
    throw new AppError("checkout_field_unavailable", 409, { field: "zoneId" });
  }
  if (policy.delivery.stagingAreaRules && policy.delivery.zoneSelection !== "buyer_selection") {
    throw new AppError("checkout_field_unavailable", 409, { field: "zoneId" });
  }
  if (policy.delivery.otherArea.feeMinor === null) {
    throw new AppError("other_area_fee_missing", 409);
  }
  const cart = await ensureOpenCartTx(tx, actor, now);
  if (cart.otherAreaSelected) return;
  await tx
    .update(checkoutCarts)
    .set({
      otherAreaSelected: true,
      zoneId: null,
      addressText: input.clearAddress ? null : undefined,
      revision: cart.revision + 1,
      updatedAt: now,
    })
    .where(and(eq(checkoutCarts.id, cart.id), eq(checkoutCarts.storeId, actor.storeId)));
}

export async function setCartOtherArea(
  db: Database,
  actor: unknown,
  input: { now?: Date; clearAddress?: boolean },
): Promise<void> {
  await db.transaction(async (tx) => setCartOtherAreaTx(tx, actor, input));
}

/**
 * R01 recovery: normalizes an Other-area selection that is no longer payable
 * (removed coverage, pickup switch or store-default pricing). Cart items and
 * the customer's still-valid details are preserved; only the obsolete flag
 * is cleared, with a revision bump so pending quotes cannot be confirmed.
 */
export async function clearCartOtherAreaTx(
  tx: Executor,
  actorInput: unknown,
  input: { now?: Date },
): Promise<void> {
  const actor = assertBuyerActor(actorInput);
  const now = input.now ?? new Date();
  const cart = await ensureOpenCartTx(tx, actor, now);
  if (!cart.otherAreaSelected) return;
  await tx
    .update(checkoutCarts)
    .set({ otherAreaSelected: false, revision: cart.revision + 1, updatedAt: now })
    .where(and(eq(checkoutCarts.id, cart.id), eq(checkoutCarts.storeId, actor.storeId)));
}

export async function setCartPaymentMethodTx(
  tx: Executor,
  actorInput: unknown,
  input: { paymentMethod: unknown; now?: Date },
): Promise<void> {
  const actor = assertBuyerActor(actorInput);
  const paymentMethod = assertPaymentMethod(input.paymentMethod);
  const now = input.now ?? new Date();
  const { policy } = await loadCheckoutPolicy(tx, actor.storeId);
  if (!isPaymentMethodAvailable(policy, paymentMethod)) {
    throw policy.fulfillment.method === "pickup"
      ? new AppError("pickup_payment_unavailable", 409, { field: "paymentMethod" })
      : new AppError("payment_method_unavailable", 409);
  }
  const cart = await ensureOpenCartTx(tx, actor, now);
  if (cart.paymentMethod === paymentMethod) return;
  await tx
    .update(checkoutCarts)
    .set({ paymentMethod, revision: cart.revision + 1, updatedAt: now })
    .where(and(eq(checkoutCarts.id, cart.id), eq(checkoutCarts.storeId, actor.storeId)));
}

export async function setCartPaymentMethod(
  db: Database,
  actor: unknown,
  input: { paymentMethod: unknown; now?: Date },
): Promise<void> {
  await db.transaction(async (tx) => setCartPaymentMethodTx(tx, actor, input));
}

export function nextCheckoutStep(
  cart: CheckoutCart,
  policy: SalesFlowPolicy,
  options?: { shippingZoneFirst?: boolean },
): CheckoutStepValue;
export function nextCheckoutStep(
  cart: CheckoutCart,
  options: {
    paymentMethods: readonly PaymentMethodValue[];
    shippingZoneFirst?: boolean;
  },
): CheckoutStepValue;
export function nextCheckoutStep(
  cart: CheckoutCart,
  policyOrOptions:
    | SalesFlowPolicy
    | {
        paymentMethods: readonly PaymentMethodValue[];
        shippingZoneFirst?: boolean;
      },
  options: { shippingZoneFirst?: boolean } = {},
): CheckoutStepValue {
  if ("version" in policyOrOptions) {
    return decideCheckout(cart, policyOrOptions, { ...options, promptOptional: true }).step;
  }
  const policy = resolveSalesFlowPolicy({
    defaultZoneId: null,
    paymentMethods: policyOrOptions.paymentMethods,
  });
  return decideCheckout(cart, policy, {
    shippingZoneFirst: policyOrOptions.shippingZoneFirst,
    promptOptional: true,
  }).step;
}
