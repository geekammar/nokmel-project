import { randomBytes } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import type { Database, Executor } from "@/db/types";
import {
  checkoutQuotes,
  storeShippingZones,
  type CheckoutQuote,
  type CheckoutQuoteLineSnapshot,
} from "@/db/schema";
import { AppError } from "../identity";
import { assertBuyerActor } from "./actor";
import { ensureOpenCartTx, getCartStockAvailability, loadCartItems } from "./cart";
import { assertControlledQuote, bindControlledQuote, controlledCodRequested, denyControlledCod } from "../controlled-cod";
import { checkoutIntake } from "./controlled-cod";
import { loadCheckoutPolicy } from "./policy";
import {
  assertCheckoutCanQuote,
  isDeliveryZoneAllowed,
  quantityLimitExceeded,
} from "./sales-policy";
import { assertCheckoutKeyToken, assertQuoteId } from "./validation";

export type PreparedQuote = CheckoutQuote & { replayed: boolean };

/**
 * Immutable snapshot labels for the "Other / my area is not listed" selection.
 * Stored on the quote and the placed order so history never depends on a zone row.
 */
export const OTHER_AREA_ZONE_NAME_AR = "أخرى — منطقتي غير مدرجة";
export const OTHER_AREA_ZONE_NAME_EN = "Other — my area is not listed";

function newCheckoutKey(): string {
  return randomBytes(18).toString("base64url");
}

export async function prepareCheckoutQuoteTx(
  tx: Executor,
  actorInput: unknown,
  input: { now?: Date } = {},
): Promise<CheckoutQuote> {
  // Route handlers may recover an AppError to show a notice. Keep authorization
  // failures after a quote write atomic even inside that outer webhook tx.
  const actor = assertBuyerActor(actorInput);
  if (controlledCodRequested(actor.storeId)) {
    return tx.transaction(async (sp) => prepareQuote(sp, actorInput, input));
  }
  return prepareQuote(tx, actorInput, input);
}

async function prepareQuote(tx: Executor, actorInput: unknown, input: { now?: Date }): Promise<CheckoutQuote> {
  const actor = assertBuyerActor(actorInput);
  const now = input.now ?? new Date();
  const { store, wallet, policy } = await loadCheckoutPolicy(tx, actor.storeId, { lockStore: true });
  const permit = await checkoutIntake(tx, actorInput, actor, store);
  const cart = await ensureOpenCartTx(tx, actor, now);
  // Normal checkout can derive the only supported payment method. A pilot
  // must reject rather than silently replace a conflicting persisted choice.
  if (permit && ((cart.paymentMethod !== null && cart.paymentMethod !== "cod") ||
      cart.otherAreaSelected || (cart.zoneId !== null && cart.zoneId !== permit.zone_id))) denyControlledCod();
  const items = await loadCartItems(tx, actor.storeId, cart.id);
  if (items.length === 0) throw new AppError("cart_empty", 409);

  for (const item of items) {
    if (item.productStatus !== "published" || !item.categoryEnabled || !item.saleEnabled) {
      throw new AppError("cart_unavailable", 409);
    }
  }

  const excess = quantityLimitExceeded(items, policy);
  if (excess) {
    throw new AppError("quantity_limit_exceeded", 409, {
      field: "quantity",
    });
  }

  const { customerName, customerPhone, addressText, zoneId, paymentMethod } =
    assertCheckoutCanQuote(cart, policy);
  const pickup = policy.fulfillment.method === "pickup";
  const paymentRecipientName =
    paymentMethod === "manual_wallet" ? wallet.recipientName : null;
  const paymentRecipientPhone =
    paymentMethod === "manual_wallet" ? wallet.recipientPhone : null;
  const paymentInstructionsAr =
    paymentMethod === "manual_wallet" ? wallet.instructionsAr : null;
  const paymentInstructionsEn =
    paymentMethod === "manual_wallet" ? wallet.instructionsEn : null;
  const paymentExpiresAt =
    paymentMethod === "manual_wallet"
      ? new Date(now.getTime() + wallet.expiryHours * 60 * 60 * 1_000)
      : null;
  if (
    paymentMethod === "manual_wallet" &&
    (!paymentRecipientName || !paymentRecipientPhone)
  ) {
    throw policy.fulfillment.method === "pickup"
      ? new AppError("pickup_payment_unavailable", 409, { field: "paymentMethod" })
      : new AppError("payment_method_unavailable", 409);
  }

  let zone: {
    id: string | null;
    nameAr: string;
    nameEn: string;
    feeMinor: number;
  } | null = null;
  if (!pickup) {
    if (cart.otherAreaSelected) {
      // assertCheckoutCanQuote already required an authoritative configured fee.
      const feeMinor = policy.delivery.otherArea.feeMinor;
      if (feeMinor === null) throw new AppError("other_area_fee_missing", 409);
      zone = { id: null, nameAr: OTHER_AREA_ZONE_NAME_AR, nameEn: OTHER_AREA_ZONE_NAME_EN, feeMinor };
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
            eq(storeShippingZones.id, zoneId ?? ""),
            eq(storeShippingZones.storeId, actor.storeId),
          ),
        )
        .limit(1);
      if (!isDeliveryZoneAllowed(policy, selected ?? null)) {
        throw new AppError("zone_unavailable", 409);
      }
      zone = selected;
    }
  }

  const lines: CheckoutQuoteLineSnapshot[] = items.map((item) => ({
    skuId: item.skuId,
    productId: item.productId,
    skuCode: item.skuCode,
    ...item.productName,
    unitPriceMinor: item.unitPriceMinor,
    quantity: item.quantity,
    lineTotalMinor: item.lineTotalMinor,
  }));
  const subtotalMinor = lines.reduce((sum, line) => sum + line.lineTotalMinor, 0);
  const shippingFeeMinor = zone?.feeMinor ?? 0;
  const totalMinor = subtotalMinor + shippingFeeMinor;
  if (!Number.isSafeInteger(totalMinor)) throw new AppError("cart_unavailable", 409);

  if (permit) {
    assertControlledQuote(permit, { fulfillmentMethod: policy.fulfillment.method, paymentMethod,
      zoneId: zone?.id ?? null, otherAreaSelected: cart.otherAreaSelected, inventoryTracking: policy.inventory.trackingEnabled,
      subtotalMinor, shippingFeeMinor, totalMinor, lines });
    const available = await getCartStockAvailability(tx, actor.storeId, items, { trackingEnabled: true });
    if ((available.get(permit.sku_id) ?? 0) < 1) throw new AppError("out_of_stock", 409);
    if (permit.bound_quote_id) {
      const existing = await getQuoteForBuyer(tx, actor, permit.bound_quote_id);
      if (!existing || existing.status !== "pending" || existing.cartId !== cart.id ||
          existing.cartRevision !== cart.revision || existing.orderIntakeRevision !== store.orderIntakeRevision ||
          existing.customerName !== customerName || existing.customerPhone !== customerPhone || existing.addressText !== addressText) denyControlledCod();
      assertControlledQuote(permit, existing);
      return existing;
    }
  }

  await tx
    .update(checkoutQuotes)
    .set({ status: "superseded", updatedAt: now })
    .where(and(eq(checkoutQuotes.cartId, cart.id), eq(checkoutQuotes.status, "pending")));

  const [versionRow] = await tx
    .select({ version: sql<number>`coalesce(max(${checkoutQuotes.version}), 0)::int` })
    .from(checkoutQuotes)
    .where(eq(checkoutQuotes.cartId, cart.id));
  const version = (versionRow?.version ?? 0) + 1;

  const quoteValues: typeof checkoutQuotes.$inferInsert = {
    storeId: actor.storeId,
    buyerId: actor.buyerId,
    cartId: cart.id,
    cartRevision: cart.revision,
    orderIntakeRevision: store.orderIntakeRevision,
    version,
    status: "pending",
    checkoutKey: newCheckoutKey(),
    fulfillmentMethod: policy.fulfillment.method,
    pickupInstructionsAr: policy.fulfillment.pickupInstructionsAr,
    pickupInstructionsEn: policy.fulfillment.pickupInstructionsEn,
    customerName,
    customerPhone,
    customerNameRequirement: policy.customer.name,
    customerPhoneRequirement: policy.customer.phone,
    addressText,
    zoneId: zone?.id ?? null,
    zoneNameAr: zone?.nameAr ?? null,
    zoneNameEn: zone?.nameEn ?? null,
    otherAreaSelected: cart.otherAreaSelected,
    paymentMethod,
    paymentRecipientName,
    paymentRecipientPhone,
    paymentInstructionsAr,
    paymentInstructionsEn,
    paymentExpiresAt,
    shippingFeeMinor,
    subtotalMinor,
    totalMinor,
    quantityLimit: policy.quantity.maxPerSku,
    inventoryTracking: policy.inventory.trackingEnabled,
    currency: "EGP",
    lines,
    createdAt: now,
    updatedAt: now,
  };
  const [quote] = await tx
    .insert(checkoutQuotes)
    .values(quoteValues)
    .returning();
  if (permit) await bindControlledQuote(tx, permit, quote.id);
  return quote;
}

export async function prepareCheckoutQuote(
  db: Database,
  actor: unknown,
  input: { now?: Date } = {},
): Promise<CheckoutQuote> {
  return db.transaction(async (tx) => prepareCheckoutQuoteTx(tx, actor, input));
}

export async function getQuoteForBuyer(
  executor: Executor,
  actorInput: unknown,
  quoteIdValue: unknown,
): Promise<CheckoutQuote | null> {
  const actor = assertBuyerActor(actorInput);
  const quoteId = assertQuoteId(quoteIdValue);
  const [quote] = await executor
    .select()
    .from(checkoutQuotes)
    .where(
      and(
        eq(checkoutQuotes.id, quoteId),
        eq(checkoutQuotes.storeId, actor.storeId),
        eq(checkoutQuotes.buyerId, actor.buyerId),
      ),
    )
    .limit(1);
  return quote ?? null;
}

export async function getQuoteByCheckoutKey(
  executor: Executor,
  actorInput: unknown,
  checkoutKeyValue: unknown,
): Promise<CheckoutQuote | null> {
  const actor = assertBuyerActor(actorInput);
  const checkoutKey = assertCheckoutKeyToken(checkoutKeyValue);
  const [quote] = await executor
    .select()
    .from(checkoutQuotes)
    .where(
      and(
        eq(checkoutQuotes.checkoutKey, checkoutKey),
        eq(checkoutQuotes.storeId, actor.storeId),
        eq(checkoutQuotes.buyerId, actor.buyerId),
      ),
    )
    .limit(1);
  return quote ?? null;
}

export function quoteLines(quote: CheckoutQuote): CheckoutQuoteLineSnapshot[] {
  return Array.isArray(quote.lines) ? quote.lines : [];
}
