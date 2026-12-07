import type { ChannelBuyerSession } from "@/db/schema";
import type { Executor } from "@/db/types";
import { getBuyerProduct } from "../catalog";
import { loadCheckoutPolicy, setCartItemQuantityTx } from "../checkout";
import { AppError } from "../identity";
import { lockStockForSkus, sumActiveReservations } from "../inventory";
import { decodeQuantityRequest } from "./quantity-widget";
import type { RouteResult } from "./route-browse";
import type { TelegramCallbackQuery } from "./telegram-update";

export async function routeQuantityRequest(
  tx: Executor,
  session: ChannelBuyerSession,
  query: TelegramCallbackQuery,
  now: Date,
  widgetEnabled: boolean,
): Promise<RouteResult> {
  const stale = { patch: {}, notice: "stale_menu" } as const;
  // The query belongs to the current widget, so the same update can safely
  // restore a fresh Native card instead of leaving the buyer on stale data.
  const refresh = {
    patch: { view: "product", navigationRevision: session.navigationRevision + 1 },
    notice: "quantity_stale",
  } as const;
  if (!widgetEnabled ||
      session.view !== "quantity" || !session.productId || session.activeMessageKind !== "widget" ||
      session.activeMessageId !== query.messageId) return stale;

  const request = decodeQuantityRequest(query.data ?? "");
  if (!request || request.revision !== session.navigationRevision) return refresh;
  const product = await getBuyerProduct(tx, session.storeId, {
    locale: session.locale,
    productId: session.productId,
  });
  if (!product?.inStock || product.priceMinor !== request.priceMinor) return refresh;
  const { policy } = await loadCheckoutPolicy(tx, session.storeId);
  // Match checkout's inventory availability policy. Adding to a cart creates no reservation.
  if (policy.inventory.trackingEnabled) {
    const [stock] = await lockStockForSkus(tx, session.storeId, [product.skuId]);
    const reserved = await sumActiveReservations(tx, session.storeId, [product.skuId]);
    if (!stock || stock.onHand - (reserved.get(product.skuId) ?? 0) < request.quantity) return refresh;
  }

  try {
    await setCartItemQuantityTx(tx, {
      storeId: session.storeId, buyerId: session.buyerId,
    }, { skuId: product.skuId, quantity: request.quantity, now });
  } catch (error) {
    if (
      error instanceof AppError &&
      (error.code === "cart_unavailable" || error.code === "quantity_limit_exceeded")
    ) {
      return refresh;
    }
    throw error;
  }
  return {
    patch: { view: "product", navigationRevision: session.navigationRevision + 1 },
    notice: "none",
  };
}
