import Link from "next/link";
import { notFound } from "next/navigation";
import { database } from "@/db/client";
import { isLocale } from "@/i18n/locale";
import { ordersCopy, type OrdersCopy } from "@/i18n/orders";
import { paymentsCopy, type PaymentsCopy } from "@/i18n/payments";
import { AppError } from "@/modules/identity";
import {
  listMerchantOrders,
  listOrdersNeedingAttention,
  listOrdersNeedingTransferReview,
  type MerchantOrderList,
  type MerchantOrderListItem,
} from "@/modules/orders";
import { getStoreSettings } from "@/modules/stores";
import { formatMoneyMinor } from "@/ui/money";
import { requireUserPage } from "../../../../_lib/page-session";

export const dynamic = "force-dynamic";

export default async function MerchantOrdersPage({
  params,
  searchParams,
}: PageProps<"/[locale]/app/stores/[storeId]/orders">) {
  const { locale, storeId } = await params;
  if (!isLocale(locale)) notFound();
  const principal = await requireUserPage(
    locale,
    `/${locale}/app/stores/${storeId}/orders`,
  );
  const { orderCursor, view } = await searchParams;
  const viewParam = Array.isArray(view) ? view[0] : view;
  // Only the two known filtered views activate; anything else is the default.
  const activeView = viewParam === "attention" || viewParam === "transfers" ? viewParam : null;
  const db = database();

  let storeName: string;
  let storeStatus: "draft" | "active" | "suspended";
  let attention: MerchantOrderListItem[] = [];
  let orders: MerchantOrderList = { items: [], nextCursor: null };
  let transfers: MerchantOrderList = { items: [], nextCursor: null };
  try {
    const settings = await getStoreSettings(db, principal, storeId);
    storeName = locale === "ar" ? settings.settings.nameAr : settings.settings.nameEn;
    storeStatus = settings.access.storeStatus;
    if (activeView === null) {
      [attention, orders] = await Promise.all([
        listOrdersNeedingAttention(db, principal, storeId),
        listMerchantOrders(db, principal, storeId, { cursor: orderCursor }),
      ]);
    } else if (activeView === "attention") {
      orders = await listMerchantOrders(db, principal, storeId, {
        attentionOnly: true, cursor: orderCursor,
      });
    } else {
      transfers = await listOrdersNeedingTransferReview(db, principal, storeId, {
        cursor: orderCursor,
      });
    }
  } catch (error) {
    if (
      error instanceof AppError &&
      ["forbidden", "not_found", "invalid_input"].includes(error.code)
    ) {
      notFound();
    }
    throw error;
  }

  const copy = ordersCopy[locale];
  const payments = paymentsCopy[locale];
  const readOnly = storeStatus === "suspended";

  return (
    <div className="workspace-main">
      <div className="section-heading workspace-heading store-heading">
        <div>
          <h1>{copy.common.title}</h1>
          <p className="muted">
            {storeName} · {copy.common.description}
          </p>
        </div>
      </div>

      {readOnly ? <p className="form-notice">{copy.common.readOnly}</p> : null}

      {activeView === "attention" ? (
        <section className="panel" aria-labelledby="attention-view-title">
          <div className="section-heading-inline">
            <h2 id="attention-view-title">{copy.common.viewAttentionTitle}</h2>
            <Link
              className="text-link"
              href={`/${locale}/app/stores/${storeId}/orders`}
            >
              {copy.common.backToAllOrders}
            </Link>
          </div>
          {orders.items.length === 0 ? (
            <p className="muted">{copy.common.noNeedsAttention}</p>
          ) : (
            <ul className="order-list">
              {orders.items.map((order) => (
                <OrderCard
                  key={order.id}
                  locale={locale}
                  storeId={storeId}
                  order={order}
                  copy={copy}
                  payments={payments}
                />
              ))}
            </ul>
          )}
          {orders.nextCursor ? (
            <div className="pagination-row">
              <Link
                className="button button-small button-secondary"
                href={`/${locale}/app/stores/${storeId}/orders?view=attention&orderCursor=${encodeURIComponent(orders.nextCursor)}`}
              >
                {copy.common.next}
              </Link>
            </div>
          ) : null}
        </section>
      ) : null}

      {activeView === "transfers" ? (
        <section className="panel" aria-labelledby="transfers-view-title">
          <div className="section-heading-inline">
            <h2 id="transfers-view-title">{copy.common.viewTransfersTitle}</h2>
            <Link
              className="text-link"
              href={`/${locale}/app/stores/${storeId}/orders`}
            >
              {copy.common.backToAllOrders}
            </Link>
          </div>
          {transfers.items.length === 0 ? (
            <p className="muted">{copy.common.noTransfers}</p>
          ) : (
            <ul className="order-list">
              {transfers.items.map((order) => (
                <OrderCard
                  key={order.id}
                  locale={locale}
                  storeId={storeId}
                  order={order}
                  copy={copy}
                  payments={payments}
                />
              ))}
            </ul>
          )}
          {transfers.nextCursor ? (
            <div className="pagination-row">
              <Link
                className="button button-small button-secondary"
                href={`/${locale}/app/stores/${storeId}/orders?view=transfers&orderCursor=${encodeURIComponent(transfers.nextCursor)}`}
              >
                {copy.common.next}
              </Link>
            </div>
          ) : null}
        </section>
      ) : null}

      {activeView === null ? (
        <>
          <section className="panel" aria-labelledby="attention-title">
            <h2 id="attention-title">{copy.common.needsAttention}</h2>
            {attention.length === 0 ? (
              <p className="muted">{copy.common.noNeedsAttention}</p>
            ) : (
              <ul className="order-list">
                {attention.map((order) => (
                  <OrderCard
                    key={order.id}
                    locale={locale}
                    storeId={storeId}
                    order={order}
                    copy={copy}
                    payments={payments}
                  />
                ))}
              </ul>
            )}
          </section>

          <section className="panel" aria-labelledby="orders-title">
            <div className="section-heading-inline">
              <h2 id="orders-title">{copy.common.allOrders}</h2>
              {orders.nextCursor || orderCursor ? (
                <Link
                  className="text-link"
                  href={`/${locale}/app/stores/${storeId}/orders`}
                >
                  {copy.common.previous}
                </Link>
              ) : null}
            </div>
            {orders.items.length === 0 ? (
              <p className="muted">{copy.common.empty}</p>
            ) : (
              <ul className="order-list">
                {orders.items.map((order) => (
                  <OrderCard
                    key={order.id}
                    locale={locale}
                    storeId={storeId}
                    order={order}
                    copy={copy}
                    payments={payments}
                  />
                ))}
              </ul>
            )}
            {orders.nextCursor ? (
              <div className="pagination-row">
                <Link
                  className="button button-small button-secondary"
                  href={`/${locale}/app/stores/${storeId}/orders?orderCursor=${encodeURIComponent(orders.nextCursor)}`}
                >
                  {copy.common.next}
                </Link>
              </div>
            ) : null}
          </section>
        </>
      ) : null}
    </div>
  );
}

function OrderCard({
  locale,
  storeId,
  order,
  copy,
  payments,
}: {
  locale: "ar" | "en";
  storeId: string;
  order: MerchantOrderListItem;
  copy: OrdersCopy;
  payments: PaymentsCopy;
}) {
  const placedAt = new Intl.DateTimeFormat(locale === "ar" ? "ar-EG" : "en-EG", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(order.createdAt);
  return (
    <li className={`order-card${order.needsAttention ? " order-card-attention" : ""}`}>
      <div className="order-card-main">
        <div className="order-card-title">
          <Link
            className="entity-title"
            href={`/${locale}/app/stores/${storeId}/orders/${order.id}`}
          >
            <bdi dir="ltr">{order.orderNumber}</bdi>
          </Link>
          <span className={`badge badge-order-${order.fulfillmentStatus}`}>
            {copy.labels.fulfillment[order.fulfillmentStatus]}
          </span>
          <span className={`badge badge-payment badge-payment-${order.paymentStatus}`}>
            {payments.labels.status[order.paymentStatus]}
          </span>
          {order.paymentException ? (
            <span className="badge badge-readonly">{payments.review.exceptionOpen}</span>
          ) : null}
        </div>
        <p className="muted" dir="auto">
          {order.customerName} · {placedAt}
        </p>
        <p className="order-next">
          <strong>{copy.common.nextStep}:</strong>{" "}
          {order.nextAction.action
            ? copy.next.actions[order.nextAction.action]
            : copy.next.none}{" "}
          <span className="muted">{copy.next.reasons[order.nextAction.reason]}</span>
        </p>
      </div>
      <div className="order-card-side">
        <span className="order-total">{formatMoneyMinor(order.totalMinor, locale, "EGP")}</span>
        <Link
          className="button button-small button-secondary"
          href={`/${locale}/app/stores/${storeId}/orders/${order.id}`}
        >
          {copy.common.openOrder}
        </Link>
      </div>
    </li>
  );
}
