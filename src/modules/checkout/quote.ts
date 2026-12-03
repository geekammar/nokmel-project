import { randomBytes } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import type { Database, Executor } from "@/db/types";
import {
  checkoutQuotes,
  storeShippingZones,
  stores,
  type CheckoutQuote,
  type CheckoutQuoteLineSnapshot,
} from "@/db/schema";
import { AppError } from "../identity";
import {
  assertPaymentMethod,
  getManualWalletSettingsForCheckout,
} from "../payments";
import { assertBuyerActor } from "./actor";
import { ensureOpenCartTx, loadCartItems } from "./cart";
import { assertCheckoutKeyToken, assertQuoteId } from "./validation";

export type PreparedQuote = CheckoutQuote & { replayed: boolean };

function newCheckoutKey(): string {
  return randomBytes(18).toString("base64url");
}

export async function prepareCheckoutQuoteTx(
  tx: Executor,
  actorInput: unknown,
  input: { now?: Date } = {},
): Promise<CheckoutQuote> {
  const actor = assertBuyerActor(actorInput);
  const now = input.now ?? new Date();
  const [store] = await tx
    .select({ status: stores.status, telegramDefaultZoneId: stores.telegramDefaultZoneId })
    .from(stores)
    .where(eq(stores.id, actor.storeId))
    .limit(1);
  if (!store || store.status !== "active") throw new AppError("store_inactive", 409);
  const cart = await ensureOpenCartTx(tx, actor, now);
  const items = await loadCartItems(tx, actor.storeId, cart.id);
  if (items.length === 0) throw new AppError("cart_empty", 409);

  for (const item of items) {
    if (item.productStatus !== "published" || !item.categoryEnabled || !item.saleEnabled) {
      throw new AppError("cart_unavailable", 409);
    }
  }

  if (!cart.customerName) throw new AppError("checkout_incomplete", 409, { field: "customerName" });
  if (!cart.customerPhone) {
    throw new AppError("checkout_incomplete", 409, { field: "customerPhone" });
  }
  if (!cart.addressText) throw new AppError("checkout_incomplete", 409, { field: "addressText" });
  if (store.telegramDefaultZoneId && store.telegramDefaultZoneId !== cart.zoneId) throw new AppError("zone_unavailable", 409);
  if (!cart.zoneId) throw new AppError("checkout_incomplete", 409, { field: "zoneId" });

  const wallet = await getManualWalletSettingsForCheckout(tx, actor.storeId);
  let paymentMethod: "cod" | "manual_wallet";
  if (cart.paymentMethod) {
    paymentMethod = assertPaymentMethod(cart.paymentMethod);
    if (paymentMethod === "manual_wallet" && !wallet.enabled) {
      throw new AppError("payment_method_unavailable", 409);
    }
  } else if (wallet.enabled) {
    throw new AppError("checkout_incomplete", 409, { field: "paymentMethod" });
  } else {
    paymentMethod = "cod";
  }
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
    throw new AppError("payment_method_unavailable", 409);
  }

  const [zone] = await tx
    .select({
      id: storeShippingZones.id,
      nameAr: storeShippingZones.nameAr,
      nameEn: storeShippingZones.nameEn,
      feeMinor: storeShippingZones.feeMinor,
      enabled: storeShippingZones.enabled,
    })
    .from(storeShippingZones)
    .where(
      and(
        eq(storeShippingZones.id, cart.zoneId),
        eq(storeShippingZones.storeId, actor.storeId),
      ),
    )
    .limit(1);
  if (!zone || !zone.enabled) throw new AppError("zone_unavailable", 409);

  const lines: CheckoutQuoteLineSnapshot[] = items.map((item) => ({
    skuId: item.skuId,
    productId: item.productId,
    skuCode: item.skuCode,
    nameAr: item.productNameAr,
    nameEn: item.productNameEn,
    unitPriceMinor: item.unitPriceMinor,
    quantity: item.quantity,
    lineTotalMinor: item.lineTotalMinor,
  }));
  const subtotalMinor = lines.reduce((sum, line) => sum + line.lineTotalMinor, 0);
  const totalMinor = subtotalMinor + zone.feeMinor;
  if (!Number.isSafeInteger(totalMinor)) throw new AppError("cart_unavailable", 409);

  await tx
    .update(checkoutQuotes)
    .set({ status: "superseded", updatedAt: now })
    .where(and(eq(checkoutQuotes.cartId, cart.id), eq(checkoutQuotes.status, "pending")));

  const [versionRow] = await tx
    .select({ version: sql<number>`coalesce(max(${checkoutQuotes.version}), 0)::int` })
    .from(checkoutQuotes)
    .where(eq(checkoutQuotes.cartId, cart.id));
  const version = (versionRow?.version ?? 0) + 1;

  const [quote] = await tx
    .insert(checkoutQuotes)
    .values({
      storeId: actor.storeId,
      buyerId: actor.buyerId,
      cartId: cart.id,
      cartRevision: cart.revision,
      version,
      status: "pending",
      checkoutKey: newCheckoutKey(),
      customerName: cart.customerName,
      customerPhone: cart.customerPhone,
      addressText: cart.addressText,
      zoneId: zone.id,
      zoneNameAr: zone.nameAr,
      zoneNameEn: zone.nameEn,
      paymentMethod,
      paymentRecipientName,
      paymentRecipientPhone,
      paymentInstructionsAr,
      paymentInstructionsEn,
      paymentExpiresAt,
      shippingFeeMinor: zone.feeMinor,
      subtotalMinor,
      totalMinor,
      currency: "EGP",
      lines,
      createdAt: now,
      updatedAt: now,
    })
    .returning();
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
