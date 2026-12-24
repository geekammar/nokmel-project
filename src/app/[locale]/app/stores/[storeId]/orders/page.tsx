import { orderDetailCopy } from "@/i18n/order-detail";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { database } from "@/db/client";
import { isLocale } from "@/i18n/locale";
import { ordersCopy, type OrdersCopy } from "@/i18n/orders";
import { paymentsCopy } from "@/i18n/payments";
import { AppError } from "@/modules/identity";
import { isStoreRouteUnavailable } from "../../../../_lib/store-route-unavailable";
import {
  listMerchantOrders,
  listOrdersNeedingTransferReview,
  type MerchantOrderList,
  type MerchantOrderListItem,
} from "@/modules/orders";
import { getStoreSettings } from "@/modules/stores";
import { formatMoneyMinor } from "@/ui/money";
import { OrderStatusFacts } from "@/ui/order-status";
import { requireUserPage } from "../../../../_lib/page-session";

import { orderListLocation, orderViews, parseOrderView, type OrderView } from "./navigation";

import "./orders.css";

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
  const returnTo = viewHref(activeView, typeof orderCursor === "string" ? orderCursor : undefined);
  const principal = await requireUserPage(locale, returnTo);
  const db = database();

  let storeStatus: "draft" | "active" | "suspended";
  let orders: MerchantOrderList;
  try {
    const { access } = await getStoreSettings(db, principal, storeId);
    storeStatus = access.storeStatus;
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

  const copy = ordersCopy[locale];
  const titles = {
    all: copy.common.allOrders,
    attention: copy.common.viewAttentionTitle,
    transfers: copy.common.viewTransfersTitle,
  };
  const emptyMessages = {
    all: copy.common.empty,
    attention: copy.common.noNeedsAttention,
    transfers: copy.common.noTransfers,
  };
  const firstPageWithoutOrders = activeView === "all" && !orderCursor && orders.items.length === 0;
  const dateFormat = new Intl.DateTimeFormat(locale === "ar" ? "ar-EG" : "en-EG", {
    dateStyle: "medium",
    timeStyle: "short",
  });

  return (
    <div className="workspace-main orders-workspace">
      <div className="section-heading workspace-heading store-heading">
        <div>
          <h1>{copy.common.title}</h1>
        </div>
      </div>

      {storeStatus === "suspended" ? <p className="form-notice">{copy.common.readOnly}</p> : null}

      <nav className="top-actions" aria-label={copy.list.filters}>
        {orderViews.map((target) => (
          <Link
            key={target}
            className={`button button-small${target === activeView ? "" : " button-secondary"}`}
            href={viewHref(target)}
            aria-current={target === activeView ? "page" : undefined}
          >
            {copy.list.views[target]}
          </Link>
        ))}
      </nav>

      {/* Keep the existing attention anchor when rendering the unified list. */}
      <section className="panel" aria-labelledby="attention-title">
        <h2 id="attention-title">{firstPageWithoutOrders ? copy.common.empty : titles[activeView]}</h2>
        {firstPageWithoutOrders ? (
          <div className="orders-empty">
            <p className="muted">{copy.common.emptyDetail}</p>
            <Link className="button button-secondary" href={`${base}/products`}>
              {copy.common.emptyAction}
            </Link>
          </div>
        ) : orders.items.length === 0 ? (
          <p className="muted">{orderCursor ? copy.list.emptyPage : emptyMessages[activeView]}</p>
        ) : (
          <ul className="order-list">
            {orders.items.map((order) => (
              <OrderRow
                key={order.id}
                order={order}
                detailHref={orderListLocation(`${ordersPath}/${order.id}`, activeView, orderCursor)}
                transferQueue={activeView === "transfers"}
                copy={copy}
                locale={locale}
                placedAt={dateFormat.format(order.createdAt)}
              />
            ))}
          </ul>
        )}
        {activeView === "transfers" ? <p className="form-note">{copy.list.transferReviewDetail}</p> : null}
        {orderCursor || orders.nextCursor ? (
          <div className="top-actions pagination-row">
            {orderCursor ? (
              <Link className="button button-small button-secondary" href={viewHref(activeView)}>
                {copy.list.firstPage}
              </Link>
            ) : null}
            {orders.nextCursor ? (
              <Link className="button button-small button-secondary" href={viewHref(activeView, orders.nextCursor)}>
                {copy.common.next}
              </Link>
            ) : null}
          </div>
        ) : null}
      </section>
    </div>
  );
}

function OrderRow({
  locale,
  detailHref,
  transferQueue,
  order,
  copy,
  placedAt,
}: {
  locale: "ar" | "en";
  detailHref: string;
  transferQueue: boolean;
  order: MerchantOrderListItem;
  copy: OrdersCopy;
  placedAt: string;
}) {
  return (
    <li className={`order-card${order.needsAttention ? " order-card-attention" : ""}`}>
      <div className="order-card-main">
        <div className="order-card-title">
          <Link className="entity-title" href={detailHref}>
            <bdi dir="ltr">{order.orderNumber}</bdi>
          </Link>
          {order.paymentException ? (
            <span className="badge badge-readonly">{paymentsCopy[locale].review.exceptionOpen}</span>
          ) : null}
        </div>
        <p className="muted">
          <bdi>{order.customerName ?? copy.common.notSet}</bdi> ·{" "}
          <time dateTime={order.createdAt.toISOString()}>{placedAt}</time> ·{" "}
          {copy.list.fulfillmentMethod[order.fulfillmentMethod]}
        </p>
        {!transferQueue ? (
          <p className="order-next">
            <strong>{copy.common.nextStep}:</strong>{" "}
            {order.controlledCod ? orderDetailCopy[locale].controlledCod : order.nextAction.action ? copy.next.actions[order.nextAction.action] : copy.next.none}
          </p>
        ) : null}
      </div>
      <div className="order-card-side">
        <bdi className="order-total">{formatMoneyMinor(order.totalMinor, locale, order.currency)}</bdi>
        <Link className="button button-secondary" href={transferQueue ? `${detailHref}#order-payment` : detailHref}>
          {transferQueue ? copy.list.openTransfer : copy.common.openOrder}
        </Link>
      </div>
      <div className="order-card-facts">
        <OrderStatusFacts
          needsAttention={order.needsAttention}
          hasNextAction={order.nextAction.action !== null}
          fulfillmentStatus={order.fulfillmentStatus}
          fulfillmentMethod={order.fulfillmentMethod}
          paymentStatus={order.paymentStatus}
          copy={copy}
        />
        <details className="order-row-more">
          <summary>{copy.list.whyStatus}</summary>
          <p className="form-note">{order.controlledCod ? orderDetailCopy[locale].controlledCod : copy.next.reasons[order.nextAction.reason]}</p>
        </details>
      </div>
    </li>
  );
}
