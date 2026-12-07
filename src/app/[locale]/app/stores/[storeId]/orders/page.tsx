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
import { OrderStatusFacts, ToneIcon } from "@/ui/order-status";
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
    storeName = (locale === "ar" ? settings.settings.nameAr : settings.settings.nameEn) ||
      settings.settings.name;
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

      {activeView === null && attention.length === 0 && orders.items.length === 0 && !orderCursor ? (
        <section className="panel orders-empty" aria-labelledby="orders-empty-title">
          <h2 id="orders-empty-title">{copy.common.empty}</h2>
          <p className="muted">{copy.common.emptyDetail}</p>
          <Link className="button button-secondary" href={`/${locale}/app/stores/${storeId}/products`}>
            {copy.common.emptyAction}
          </Link>
        </section>
      ) : null}

      {activeView === null && (attention.length > 0 || orders.items.length > 0 || orderCursor) ? (
        <>
          {attention.length > 0 ? (
            <section className="panel" aria-labelledby="attention-title">
              <h2 id="attention-title">{copy.common.needsAttention}</h2>
              {/* Compact rows: the full cards, badges included, appear once
                  under "All orders", which stays complete. */}
              <ul className="entity-list attention-rows">
                {attention.map((order) => (
                  <li key={order.id}>
                    <span className="attention-row-main">
                      <ToneIcon tone="warning" />
                      <bdi dir="ltr" className="entity-title">{order.orderNumber}</bdi>
                      <span>
                        {order.nextAction.action
                          ? copy.next.actions[order.nextAction.action]
                          : copy.next.none}
                      </span>
                    </span>
                    <Link
                      className="button button-small"
                      href={`/${locale}/app/stores/${storeId}/orders/${order.id}`}
                      aria-label={`${copy.common.openOrder} ${order.orderNumber}`}
                    >
                      {copy.common.openOrder}
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ) : (
            <p className="state-message state-message-success" role="status">
              <ToneIcon tone="success" />
              {copy.common.noNeedsAttention}
            </p>
          )}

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
          {order.paymentException ? (
            <span className="badge badge-readonly">{payments.review.exceptionOpen}</span>
          ) : null}
        </div>
        <OrderStatusFacts
          needsAttention={order.needsAttention}
          hasNextAction={order.nextAction.action !== null}
          fulfillmentStatus={order.fulfillmentStatus}
          fulfillmentMethod={order.fulfillmentMethod}
          paymentStatus={order.paymentStatus}
          copy={copy}
        />
        <p className="muted" dir="auto">
          {order.customerName ?? copy.common.notSet} · {placedAt}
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
