import Link from "next/link";
import type { Locale } from "@/i18n/locale";
import type { MerchantV2OrdersCopy } from "@/i18n/merchant-v2-orders";
import type { OrderDetailCopy } from "@/i18n/order-detail";
import type { OrdersCopy } from "@/i18n/orders";
import type { PaymentsCopy } from "@/i18n/payments";
import { formatMoneyMinor } from "@/ui/money";
import {
  MerchantEmptyState,
  MerchantIcon,
  MerchantLinkButton,
  MerchantNotice,
  MerchantPageHeading,
  MerchantStatusBadge,
} from "../index";
import { OrderStatusFactsV2 } from "./order-status-facts-v2";
import type { MerchantOrderListItemView, MerchantOrderListView } from "./types";
import styles from "./orders.module.css";

type OrderView = "all" | "attention" | "transfers";
const orderViews: readonly OrderView[] = ["all", "attention", "transfers"];

function orderListLocation(path: string, view: OrderView, cursor?: string): string {
  const query = new URLSearchParams();
  if (view !== "all") query.set("view", view);
  if (typeof cursor === "string" && /^[A-Za-z0-9_-]{1,256}$/.test(cursor)) {
    query.set("orderCursor", cursor);
  }
  return query.size ? `${path}?${query}` : path;
}

export function OrdersListView({
  locale,
  basePath,
  storeStatus,
  orderIntakeEnabled,
  activeView,
  orderCursor,
  orders,
  copy,
  detailCopy,
  paymentsCopy,
  v2Copy,
}: {
  locale: Locale;
  basePath: string;
  storeStatus: "draft" | "active" | "suspended";
  orderIntakeEnabled?: boolean;
  activeView: OrderView;
  orderCursor?: string;
  orders: MerchantOrderListView;
  copy: OrdersCopy;
  detailCopy: OrderDetailCopy;
  paymentsCopy: PaymentsCopy;
  v2Copy: MerchantV2OrdersCopy;
}) {
  const ordersPath = `${basePath}/orders`;
  const viewHref = (target: OrderView, cursor?: string) => orderListLocation(ordersPath, target, cursor);
  const titles: Record<OrderView, string> = {
    all: copy.common.allOrders,
    attention: copy.common.viewAttentionTitle,
    transfers: copy.common.viewTransfersTitle,
  };
  const emptyTitles: Record<OrderView, string> = {
    all: v2Copy.emptyAllTitle,
    attention: v2Copy.emptyAttentionTitle,
    transfers: v2Copy.emptyTransfersTitle,
  };
  const emptyBodies: Record<OrderView, string> = {
    all: copy.common.emptyDetail,
    attention: copy.common.noNeedsAttention,
    transfers: copy.common.noTransfers,
  };

  const firstPageWithoutOrders = activeView === "all" && !orderCursor && orders.items.length === 0;
  const dateFormat = new Intl.DateTimeFormat(locale === "ar" ? "ar-EG" : "en-EG", {
    dateStyle: "medium",
    timeStyle: "short",
  });

  return (
    <div className={`workspace-main orders-workspace ${styles.workspace}`} data-merchant-v2="m27-orders-list">
      <MerchantPageHeading title={copy.common.title} />

      {storeStatus === "suspended" ? (
        <MerchantNotice tone="warning" icon="lock" data-merchant-v2="orders-suspended-notice">
          {copy.common.readOnly}
        </MerchantNotice>
      ) : storeStatus === "active" && orderIntakeEnabled === false ? (
        <MerchantNotice tone="info" icon="pauseCircle" data-merchant-v2="orders-paused-notice">
          {v2Copy.activePausedHint}
        </MerchantNotice>
      ) : null}

      <nav className={styles.filterBar} aria-label={copy.list.filters} data-merchant-v2="orders-filter-bar">
        {orderViews.map((target) => {
          const active = target === activeView;
          return (
            <Link
              key={target}
              href={viewHref(target)}
              aria-current={active ? "page" : undefined}
              className={`${styles.filterTab}${active ? ` ${styles.filterTabActive}` : ""}`}
              data-merchant-v2={`orders-filter-${target}`}
            >
              {copy.list.views[target]}
            </Link>
          );
        })}
      </nav>

      <section aria-labelledby="attention-title" className={styles.listSection}>
        <div className={styles.srOnly}>
          <h2 id="attention-title" className={styles.sectionTitle}>
            {firstPageWithoutOrders ? copy.common.empty : titles[activeView]}
          </h2>
        </div>

        {firstPageWithoutOrders ? (
          <div data-merchant-v2="orders-empty-all">
            <MerchantEmptyState
              icon="orders"
              title={v2Copy.emptyAllTitle}
              description={copy.common.emptyDetail}
              actions={
                <MerchantLinkButton href={`${basePath}/products`} variant="secondary">
                  {copy.common.emptyAction}
                </MerchantLinkButton>
              }
            />
          </div>
        ) : orders.items.length === 0 ? (
          <div data-merchant-v2="orders-empty-filtered">
            <MerchantEmptyState
              icon="inbox"
              title={orderCursor ? v2Copy.emptyPageTitle : emptyTitles[activeView]}
              description={orderCursor ? copy.list.emptyPage : emptyBodies[activeView]}
              actions={
                <MerchantLinkButton href={viewHref(orderCursor ? activeView : "all")} variant="secondary">
                  {orderCursor ? copy.list.firstPage : v2Copy.emptyClearFilter}
                </MerchantLinkButton>
              }
            />
          </div>
        ) : (
          <ul className={`order-list ${styles.orderList}`}>
            {orders.items.map((order) => (
              <OrderRowV2
                key={order.id}
                order={order}
                detailHref={orderListLocation(`${ordersPath}/${order.id}`, activeView, orderCursor)}
                transferQueue={activeView === "transfers"}
                copy={copy}
                detailCopy={detailCopy}
                paymentsCopy={paymentsCopy}
                locale={locale}
                placedAt={dateFormat.format(order.createdAt)}
              />
            ))}
          </ul>
        )}

        {activeView === "transfers" ? (
          <p className={styles.fieldHint}>{copy.list.transferReviewDetail}</p>
        ) : null}

        {orderCursor || orders.nextCursor ? (
          <div className={styles.pagination} data-merchant-v2="orders-pagination">
            {orderCursor ? (
              <MerchantLinkButton href={viewHref(activeView)} variant="secondary" compact>
                {copy.list.firstPage}
              </MerchantLinkButton>
            ) : <span />}
            {orders.nextCursor ? (
              <MerchantLinkButton href={viewHref(activeView, orders.nextCursor)} variant="secondary" compact>
                {copy.common.next}
              </MerchantLinkButton>
            ) : null}
          </div>
        ) : null}
      </section>
    </div>
  );
}

function OrderRowV2({
  locale,
  detailHref,
  transferQueue,
  order,
  copy,
  detailCopy,
  paymentsCopy,
  placedAt,
}: {
  locale: Locale;
  detailHref: string;
  transferQueue: boolean;
  order: MerchantOrderListItemView;
  copy: OrdersCopy;
  detailCopy: OrderDetailCopy;
  paymentsCopy: PaymentsCopy;
  placedAt: string;
}) {
  const reviewTransfer = order.nextAction.action === "review_transfer";
  const targetHref = transferQueue || reviewTransfer ? `${detailHref}#order-payment` : detailHref;
  const ctaLabel = transferQueue ? copy.list.openTransfer : reviewTransfer ? copy.next.actions.review_transfer : copy.common.openOrder;
  const hasImportantNextStep = !transferQueue && !reviewTransfer && (order.controlledCod || order.nextAction.action !== null);
  const nextLabel = order.controlledCod
    ? detailCopy.controlledCod
    : order.nextAction.action
      ? copy.next.actions[order.nextAction.action]
      : copy.next.none;

  return (
    <li
      className={`order-card ${styles.orderCard} ${styles.orderCardCompact}${order.needsAttention ? ` order-card-attention ${styles.orderCardAttention}` : ""}`}
      data-merchant-v2="order-card"
    >
      <div className={styles.orderCardHeader}>
        <div className={styles.orderCardTitleWrap}>
          <Link className={`entity-title ${styles.orderNumberLink}`} href={detailHref}>
            <bdi dir="ltr">{order.orderNumber}</bdi>
          </Link>
          {order.paymentException ? (
            <MerchantStatusBadge tone="error" icon="warning" className={styles.statusBadgeIsolate}>
              {paymentsCopy.review.exceptionOpen}
            </MerchantStatusBadge>
          ) : null}
        </div>
      </div>

      <div className={styles.orderCustomerRow}>
        <bdi className={styles.orderCustomer} dir="auto">{order.customerName ?? copy.common.notSet}</bdi>
        <bdi className={`order-total ${styles.orderTotalValue}`}>
          {formatMoneyMinor(order.totalMinor, locale, order.currency)}
        </bdi>
      </div>

      <p className={styles.orderMeta}>
        <time dateTime={order.createdAt.toISOString()}>{placedAt}</time>
        {" · "}
        {copy.list.fulfillmentMethod[order.fulfillmentMethod]}
      </p>

      {hasImportantNextStep ? (
        <p className={`order-next ${styles.nextStepCompact}`}>
          <strong>{copy.common.nextStep}:</strong> {nextLabel}
        </p>
      ) : null}

      <OrderStatusFactsV2
        needsAttention={order.needsAttention}
        hasNextAction={order.nextAction.action !== null}
        fulfillmentStatus={order.fulfillmentStatus}
        fulfillmentMethod={order.fulfillmentMethod}
        paymentStatus={order.paymentStatus}
        copy={copy}
        compact
      />

      <div className={styles.compactRowFooter}>
        <Link
          href={targetHref}
          className={styles.compactOpenLink}
          data-merchant-v2="order-open-cta"
        >
          <span>{ctaLabel}</span>
          <MerchantIcon name={locale === "ar" ? "chevronStart" : "chevronEnd"} size={15} />
        </Link>
        <details className={`${styles.disclosure} ${styles.disclosureCompact}`}>
          <summary className={styles.disclosureCompactSummary}>
            <span>{copy.list.whyStatus}</span>
          </summary>
          <div className={styles.disclosureCompactBody}>
            <p className={styles.fieldHint}>
              {order.controlledCod ? detailCopy.controlledCod : copy.next.reasons[order.nextAction.reason]}
            </p>
          </div>
        </details>
      </div>
    </li>
  );
}
