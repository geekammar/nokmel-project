import { eq } from "drizzle-orm";
import { notFound, redirect } from "next/navigation";
import { database } from "@/db/client";
import { stores } from "@/db/schema";
import { isLocale } from "@/i18n/locale";
import { merchantV2OrdersCopy } from "@/i18n/merchant-v2-orders";
import { orderDetailCopy } from "@/i18n/order-detail";
import { ordersCopy } from "@/i18n/orders";
import { paymentsCopy } from "@/i18n/payments";
import { AppError } from "@/modules/identity";
import {
  listMerchantOrders,
  listOrdersNeedingTransferReview,
  type MerchantOrderList,
} from "@/modules/orders";
import { getStoreSettings } from "@/modules/stores";
import { OrdersListView } from "@/ui/merchant-v2/orders";
import { requireUserPage } from "../../../../_lib/page-session";
import { isStoreRouteUnavailable } from "../../../../_lib/store-route-unavailable";
import { orderListLocation, parseOrderView, type OrderView } from "./navigation";

export const dynamic = "force-dynamic";

export default async function MerchantOrdersPage({
  params,
  searchParams,
}: PageProps<"/[locale]/app/stores/[storeId]/orders">) {
  const { locale, storeId } = await params;
  if (!isLocale(locale)) notFound();
  const base = `/${locale}/app/stores/${storeId}`;
  const ordersPath = `${base}/orders`;
  const { orderCursor, view } = await searchParams;
  const activeView = parseOrderView(view);
  const viewHref = (target: OrderView, cursor?: string) => orderListLocation(ordersPath, target, cursor);
  const cursorValue = typeof orderCursor === "string" ? orderCursor : undefined;
  const returnTo = viewHref(activeView, cursorValue);
  const principal = await requireUserPage(locale, returnTo);
  const db = database();

  let storeStatus: "draft" | "active" | "suspended";
  let orderIntakeEnabled: boolean | undefined;
  let orders: MerchantOrderList;
  try {
    const { access } = await getStoreSettings(db, principal, storeId);
    storeStatus = access.storeStatus;
    const [storeState] = await db
      .select({ orderIntakeEnabled: stores.orderIntakeEnabled })
      .from(stores)
      .where(eq(stores.id, access.storeId))
      .limit(1);
    orderIntakeEnabled = storeState?.orderIntakeEnabled;
    orders = activeView === "transfers"
      ? await listOrdersNeedingTransferReview(db, principal, storeId, { cursor: orderCursor })
      : await listMerchantOrders(db, principal, storeId, {
          attentionOnly: activeView === "attention",
          cursor: orderCursor,
        });
  } catch (error) {
    if (orderCursor && error instanceof AppError && error.code === "invalid_input" && error.field === "cursor") {
      redirect(viewHref(activeView));
    }
    if (isStoreRouteUnavailable(error)) {
      notFound();
    }
    throw error;
  }

  return (
    <OrdersListView
      locale={locale}
      basePath={base}
      storeStatus={storeStatus}
      orderIntakeEnabled={orderIntakeEnabled}
      activeView={activeView}
      orderCursor={cursorValue}
      orders={orders}
      copy={ordersCopy[locale]}
      detailCopy={orderDetailCopy[locale]}
      paymentsCopy={paymentsCopy[locale]}
      v2Copy={merchantV2OrdersCopy[locale]}
    />
  );
}
