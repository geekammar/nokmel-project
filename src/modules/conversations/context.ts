import { and, eq, sql } from "drizzle-orm";
import { checkoutCartItems, checkoutCarts, orders, products, productSkus } from "@/db/schema";
import type { Transaction } from "@/db/types";
import { AppError } from "@/modules/identity";
import type { ContextRef, ContextSnapshot } from "./contracts";

export async function snapshot(
  tx: Transaction, storeId: string, buyerId: string, context: ContextRef,
): Promise<ContextSnapshot> {
  switch (context.kind) {
    case "store":
      return { kind: "store" };
    case "cart":
    case "shipping": {
      // A shipping inquiry is anchored to the preserved cart; it is never a
      // placed order and carries no payable fee.
      const [row] = await tx.select({ count: sql<number>`coalesce(sum(${checkoutCartItems.quantity}), 0)::int` })
        .from(checkoutCarts)
        .innerJoin(checkoutCartItems, and(
          eq(checkoutCarts.storeId, checkoutCartItems.storeId),
          eq(checkoutCarts.id, checkoutCartItems.cartId),
        ))
        .where(and(eq(checkoutCarts.storeId, storeId), eq(checkoutCarts.buyerId, buyerId),
          eq(checkoutCarts.status, "open")));
      return { kind: context.kind, itemCount: row.count };
    }
    case "product": {
      const [product] = await tx.select({
        nameAr: products.nameAr, nameEn: products.nameEn, priceMinor: productSkus.priceMinor,
      }).from(products).leftJoin(productSkus, and(
        eq(productSkus.storeId, products.storeId), eq(productSkus.productId, products.id), eq(productSkus.isDefault, true),
      )).where(and(eq(products.storeId, storeId), eq(products.id, context.id), eq(products.status, "published")));
      if (!product) throw new AppError("not_found", 404);
      return { kind: "product", nameAr: product.nameAr.slice(0, 160).toWellFormed(),
        nameEn: product.nameEn.slice(0, 160).toWellFormed(),
        ...(product.priceMinor === null ? {} : { priceMinor: product.priceMinor }) };
    }
    case "order": {
      const [order] = await tx.select({ number: orders.orderNumber }).from(orders)
        .where(and(eq(orders.storeId, storeId), eq(orders.buyerId, buyerId), eq(orders.id, context.id)));
      if (!order) throw new AppError("not_found", 404);
      return { kind: "order", number: order.number.slice(0, 40) };
    }
  }
}
