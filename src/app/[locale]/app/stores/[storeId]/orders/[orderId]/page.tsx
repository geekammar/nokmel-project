import { notFound } from "next/navigation";
import { database } from "@/db/client";
import { identityCopy } from "@/i18n/identity";
import { isLocale } from "@/i18n/locale";
import { merchantV2OrdersCopy } from "@/i18n/merchant-v2-orders";
import { myStoreCopy } from "@/i18n/my-store";
import { orderDetailCopy } from "@/i18n/order-detail";
import { ordersCopy } from "@/i18n/orders";
import { paymentsCopy } from "@/i18n/payments";
import { getMerchantOrder } from "@/modules/orders";
import { OrderDetailView } from "@/ui/merchant-v2/orders";
import { pageCsrfToken, requireUserPage } from "../../../../../_lib/page-session";
import { isStoreRouteUnavailable } from "../../../../../_lib/store-route-unavailable";
import { orderListLocation, parseOrderView } from "../navigation";

export const dynamic = "force-dynamic";

export default async function MerchantOrderPage({
  params,
  searchParams,
}: PageProps<"/[locale]/app/stores/[storeId]/orders/[orderId]">) {
  const { locale, storeId, orderId } = await params;
  if (!isLocale(locale)) notFound();
  const { view, orderCursor } = await searchParams;
  const currentView = parseOrderView(view);
  const ordersPath = `/${locale}/app/stores/${storeId}/orders`;
  const backHref = orderListLocation(ordersPath, currentView, orderCursor);
  const principal = await requireUserPage(
    locale,
    orderListLocation(`${ordersPath}/${orderId}`, currentView, orderCursor),
  );
  const csrf = await pageCsrfToken(locale);

  let order;
  try {
    order = await getMerchantOrder(database(), principal, storeId, orderId);
  } catch (error) {
    if (isStoreRouteUnavailable(error)) {
      notFound();
    }
    throw error;
  }

  return (
    <OrderDetailView
      locale={locale}
      storeId={storeId}
      backHref={backHref}
      order={order}
      csrf={csrf}
      readStamp={crypto.randomUUID()}
      copy={ordersCopy[locale]}
      detail={orderDetailCopy[locale]}
      payments={paymentsCopy[locale]}
      v2Copy={merchantV2OrdersCopy[locale]}
      helpLabel={myStoreCopy[locale].help}
      errors={identityCopy[locale].errors}
    />
  );
}
