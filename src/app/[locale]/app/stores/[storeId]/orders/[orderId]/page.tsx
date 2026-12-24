import { displaySnapshotName } from "@/shared/product-name-snapshot";
import Link from "next/link";
import { notFound } from "next/navigation";
import { database } from "@/db/client";
import { identityCopy } from "@/i18n/identity";
import { isLocale, type Locale } from "@/i18n/locale";
import { myStoreCopy } from "@/i18n/my-store";
import { orderDetailCopy } from "@/i18n/order-detail";
import { ordersCopy } from "@/i18n/orders";
import { paymentsCopy } from "@/i18n/payments";
import { isStoreRouteUnavailable } from "../../../../../_lib/store-route-unavailable";
import { getMerchantOrder } from "@/modules/orders";
import { formatMoneyMinor } from "@/ui/money";
import { OrderDecisionRecovery } from "@/ui/order-decision-recovery";
import { OrderActions } from "@/ui/order-actions";
import { OrderStatusFacts } from "@/ui/order-status";
import { PaymentReviewPanel } from "@/ui/payment-review-panel";
import { pageCsrfToken, requireUserPage } from "../../../../../_lib/page-session";
import { orderListLocation, parseOrderView } from "../navigation";
import styles from "./order-detail.module.css";

export const dynamic = "force-dynamic";

type OrderDetail = Awaited<ReturnType<typeof getMerchantOrder>>;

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
  const principal = await requireUserPage(locale, orderListLocation(`${ordersPath}/${orderId}`, currentView, orderCursor));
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

  const { common, labels, next, notices } = ordersCopy[locale];
  const detail = orderDetailCopy[locale];
  const payments = paymentsCopy[locale];
  const dateTime = new Intl.DateTimeFormat(locale === "ar" ? "ar-EG" : "en-EG", {
    dateStyle: "medium",
    timeStyle: "short",
  });
  const money = (minor: number) => formatMoneyMinor(minor, locale, order.currency);
  const pickup = order.fulfillmentMethod === "pickup";
  const wallet = order.payment.method === "manual_wallet";
  const { action, reason } = order.nextAction;
  const reviewNext = action === "review_transfer";
  const lateNext = reason === "late_transfer_exception";
  const normalPending = order.payment.status === "wallet_under_review";
  const deadlinePassed = normalPending && transferDeadlinePassed(order.payment.expiresAt);
  const earlyFulfillment = ["pending", "accepted", "preparing"].includes(order.fulfillmentStatus);
  const beforeHandover = earlyFulfillment || (pickup && order.fulfillmentStatus === "ready_for_pickup");
  const commands = order.availableCommands.filter((command) =>
    command !== "return_stock" || !order.stockReturnedAt,
  );
  const primaryCommand = action === "retry_delivery" ? "ship" : action;
  const blockers = [
    reason === "awaiting_transfer" && (pickup ? detail.awaitingPickupPayment : detail.awaitingDeliveryPayment),
    normalPending && !order.payment.evidence && detail.proofMissing,
    deadlinePassed && detail.deadlinePassed,
    reason === "refund_due" && detail.refundDue,
    order.canOperate && beforeHandover && normalPending && detail.cancelBlockedReview,
    order.canOperate && beforeHandover && order.payment.status === "wallet_verified" && detail.cancelBlockedVerified,
    primaryCommand && primaryCommand !== "review_transfer" && !commands.includes(primaryCommand) && detail.unavailable,
  ].filter((blocker): blocker is string => typeof blocker === "string");

  const actionLabel = order.controlledCod && order.fulfillmentStatus === "pending" ? detail.controlledCodNext : action === "collect"
    ? (pickup ? detail.pickupHandover : detail.codCollected)
    : lateNext ? payments.review.lateTitle
      : action ? next.actions[action] : next.none;
  const actionReason = order.controlledCod ? null : reason === "awaiting_transfer" || reason === "refund_due"
    ? null
    : pickup && (reason === "wallet_completed" || reason === "completed")
      ? detail.pickupComplete
      : next.reasons[reason];

  const renderEvidence = (view: OrderDetail["payment"]["evidence"]) => {
    if (!view) return null;
    const { evidence, review } = view;
    const canReview = order.canOperate && reviewNext && (evidence.late
      ? lateNext && order.payment.exceptionOpen
      : !lateNext && normalPending && !deadlinePassed);
    return (
      <PaymentReviewPanel
        key={evidence.id}
        storeId={storeId}
        orderId={order.id}
        expectedVersion={order.revision}
        evidence={{
          evidenceId: evidence.id,
          kind: evidence.kind,
          senderPhone: evidence.senderPhone,
          referenceText: evidence.referenceText,
          submittedAt: dateTime.format(evidence.submittedAt),
          late: evidence.late,
          review: review && { ...review, reviewedAt: dateTime.format(review.reviewedAt) },
        }}
        csrf={csrf}
        copy={payments.review}
        detail={detail}
        decisionLabels={payments.labels.decision}
        errors={identityCopy[locale].errors}
        canReview={canReview}
        canReject={evidence.late || earlyFulfillment}
        inventoryTracking={order.inventoryTracking}
      />
    );
  };

  const paymentSection = (
    <section id="order-payment" className={reviewNext ? styles.reviewPayment : "panel"} aria-labelledby="payment-title">
      <h2 id="payment-title">{wallet ? payments.review.title : detail.payment}</h2>
      <dl className={styles.facts}>
        <Fact label={payments.review.method}>{payments.labels.method[order.payment.method]}</Fact>
        <Fact label={payments.review.status}>{payments.labels.status[order.paymentStatus]}</Fact>
        <Fact label={detail.expectedAmount}>{money(order.totalMinor)}</Fact>
        {wallet ? (
          <>
            <Fact label={payments.review.recipient}>
              <bdi>{order.payment.recipientName || common.notSet}</bdi>
              {order.payment.recipientPhone ? <> · <bdi dir="ltr">{order.payment.recipientPhone}</bdi></> : null}
            </Fact>
            {order.payment.expiresAt ? (
              <Fact label={payments.wallet.deadline}>{dateTime.format(order.payment.expiresAt)}</Fact>
            ) : null}
          </>
        ) : null}
      </dl>
      {normalPending ? <p className="form-notice">{payments.review.pending}</p> : null}
      {order.paymentStatus === "wallet_awaiting_proof" ? <p className="muted">{payments.review.waitingForBuyer}</p> : null}
      {order.fulfillmentStatus === "delivered" && order.paymentStatus === "cod_pending" ? (
        <p className="form-notice">{detail.codDelivered}</p>
      ) : null}
      {lateNext ? renderEvidence(order.payment.lateEvidence) : null}
      {renderEvidence(order.payment.evidence)}
      {!lateNext ? renderEvidence(order.payment.lateEvidence) : null}
    </section>
  );

  return (
    <div className={`workspace-main order-detail-main ${styles.workspace}`}>
    <OrderDecisionRecovery
      key={order.id}
      decisionState={JSON.stringify([order.revision, order.canOperate, commands, reviewNext, lateNext, deadlinePassed])}
      readStamp={crypto.randomUUID()}
      copy={detail}
    >
      <header className="section-heading workspace-heading store-heading">
        <div>
          <Link className="text-link" href={backHref}>
            {common.backToOrders}
          </Link>
          <h1><bdi dir="ltr">{order.orderNumber}</bdi></h1>
          {order.controlledCod ? <p className="form-notice">{detail.controlledCod}</p> : null}
          <p className={styles.summaryTotal}>
            {common.total}: <strong><bdi>{money(order.totalMinor)}</bdi></strong>
          </p>
          <p className="muted">
            {common.placedAt}: <time dateTime={order.createdAt.toISOString()}>{dateTime.format(order.createdAt)}</time>
            {" · "}{pickup ? common.pickupMethod : common.deliveryMethod}
          </p>
        </div>
      </header>
      <OrderStatusFacts
        needsAttention={order.needsAttention}
        hasNextAction={action !== null}
        fulfillmentStatus={order.fulfillmentStatus}
        fulfillmentMethod={order.fulfillmentMethod}
        paymentStatus={order.paymentStatus}
        copy={ordersCopy[locale]}
      />

      <section className={`panel ${order.canOperate && action ? "order-next-panel" : ""}`} aria-labelledby="next-step-title">
        <h2 id="next-step-title">{common.nextStep}</h2>
        <p className="order-next">
          <strong>{actionLabel}</strong>
          {actionReason ? <span className="muted">{actionReason}</span> : null}
        </p>
        {!order.canOperate && order.access.role !== "viewer" ? <p className="form-notice">{notices.readOnly}</p> : null}
        {blockers.length > 0 ? (
          <ul className={`form-notice ${styles.blockers}`}>
            {blockers.map((blocker) => <li key={blocker}>{blocker}</li>)}
          </ul>
        ) : null}
        {reason === "refund_due" ? (
          <div className="top-actions">
            <Link className="button button-secondary" href={`/${locale}/app/stores/${storeId}/settings#section-help`}>
              {myStoreCopy[locale].help}
            </Link>
          </div>
        ) : null}
        {reviewNext ? paymentSection : null}
        {order.canOperate ? (
          <OrderActions
            storeId={storeId}
            orderId={order.id}
            revision={order.revision}
            addressText={order.addressText ?? ""}
            fulfillmentMethod={order.fulfillmentMethod}
            inventoryTracking={order.inventoryTracking}
            paymentMethod={order.payment.method}
            action={action}
            availableCommands={commands}
            csrf={csrf}
            copy={ordersCopy[locale]}
            detail={detail}
            errors={identityCopy[locale].errors}
          />
        ) : null}
      </section>

      <section className="panel" aria-labelledby="lines-title">
        <h2 id="lines-title">{common.items}</h2>
        {order.lines.length === 0 ? <p className="muted">{detail.emptyItems}</p> : (
          <ul className={`order-lines ${styles.lines}`}>
            {order.lines.map((line) => (
              <li key={line.id}>
                <div>
                  <strong className="entity-title" dir="auto">{displaySnapshotName(line, locale)}</strong>
                  <span className="muted">
                    <bdi dir="ltr">{line.skuCode}</bdi> · {common.quantity}: {line.quantity}
                    {" · "}{detail.unitPrice}: {money(line.unitPriceMinor)}
                  </span>
                </div>
                <bdi className="order-total">{money(line.lineTotalMinor)}</bdi>
              </li>
            ))}
          </ul>
        )}
        <dl className={styles.totals}>
          <Fact label={common.subtotal}>{money(order.subtotalMinor)}</Fact>
          {!pickup ? <Fact label={common.shipping}>{money(order.shippingFeeMinor)}</Fact> : null}
          <Fact label={common.total}><bdi className="order-total">{money(order.totalMinor)}</bdi></Fact>
        </dl>
      </section>

      <div className={styles.detailsGrid}>
        <section className="panel" aria-labelledby="customer-title">
          <h2 id="customer-title">{detail.customer}</h2>
          <dl className="detail-list">
            <Fact label={common.customer}><bdi>{order.customerName || common.notSet}</bdi></Fact>
            <Fact label={common.phone}>
              {order.customerPhone ? <bdi dir="ltr">{order.customerPhone}</bdi> : common.notSet}
            </Fact>
          </dl>
        </section>
        <section className="panel" aria-labelledby="fulfillment-title">
          <h2 id="fulfillment-title">{detail.fulfillment}</h2>
          <dl className={styles.facts}>
            <Fact label={common.fulfillmentMethod}>{pickup ? common.pickupMethod : common.deliveryMethod}</Fact>
            <Fact label={common.status}>{fulfillmentLabel(order.fulfillmentStatus, pickup, locale)}</Fact>
            {pickup ? (
              <Fact label={common.pickupInstructions}>
                <span className={styles.instructions} dir="auto">
                  {(locale === "ar" ? order.pickupInstructionsAr : order.pickupInstructionsEn) || common.notSet}
                </span>
              </Fact>
            ) : (
              <>
                <Fact label={common.address}><bdi>{order.addressText || common.notSet}</bdi></Fact>
                <Fact label={common.zone}><bdi>{(locale === "ar" ? order.zoneNameAr : order.zoneNameEn) || common.notSet}</bdi></Fact>
                <Fact label={common.carrier}><bdi>{order.carrier || common.notSet}</bdi></Fact>
                <Fact label={common.tracking}>
                  {order.trackingNumber ? <bdi dir="ltr">{order.trackingNumber}</bdi> : common.notSet}
                </Fact>
              </>
            )}
            {order.fulfillmentStatus === "cancelled" && order.cancellationReason ? (
              <Fact label={ordersCopy[locale].actions.reason}><bdi>{order.cancellationReason}</bdi></Fact>
            ) : null}
            {order.fulfillmentStatus === "delivery_failed" && order.deliveryFailureReason ? (
              <Fact label={ordersCopy[locale].actions.failDeliveryTitle}><bdi>{order.deliveryFailureReason}</bdi></Fact>
            ) : null}
            {order.codFollowUpNote ? (
              <Fact label={ordersCopy[locale].actions.codFollowUpTitle}><bdi>{order.codFollowUpNote}</bdi></Fact>
            ) : null}
            {order.stockReturnedAt ? (
              <Fact label={ordersCopy[locale].actions.returnStockTitle}>{common.returnedStockNotice}</Fact>
            ) : null}
          </dl>
        </section>
      </div>
      {!reviewNext ? paymentSection : null}

      <details className={`panel ${styles.history}`}>
        <summary>{detail.history}</summary>
        {order.events.length === 0 ? <p className="muted">{common.noEvents}</p> : (
          <ol className="order-audit">
            {order.events.map((event) => (
              <li key={event.id}>
                <div className="order-audit-head">
                  <strong>{pickup && event.command === "collect"
                    ? detail.pickupHandover
                    : pickup && event.command === "cancel" ? detail.cancelPickup : labels.command[event.command]}</strong>
                  <time className="muted" dateTime={event.createdAt.toISOString()}>{dateTime.format(event.createdAt)}</time>
                </div>
                <p className="muted">
                  {labels.facts.fulfillment}: {fulfillmentLabel(event.fromFulfillmentStatus, pickup, locale)}
                  {" → "}{fulfillmentLabel(event.toFulfillmentStatus, pickup, locale)}
                </p>
                <p className="muted">
                  {labels.facts.payment}: {labels.payment[event.toPaymentStatus]} · {common.revision}{" "}
                  <bdi dir="ltr">{event.orderRevision}</bdi>
                </p>
                <p className="muted">
                  {common.actor}: <bdi dir="ltr">{event.actorEmail}</bdi> · {common.source}: {labels.source[event.source]}
                </p>
                {event.note ? <p dir="auto">{event.note}</p> : null}
                {event.addressBefore !== null && event.addressAfter !== null ? (
                  <dl className="detail-list order-audit-address">
                    <Fact label={common.addressBefore}><bdi>{event.addressBefore}</bdi></Fact>
                    <Fact label={common.addressAfter}><bdi>{event.addressAfter}</bdi></Fact>
                  </dl>
                ) : null}
              </li>
            ))}
          </ol>
        )}
      </details>
    </OrderDecisionRecovery>
    </div>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return <div><dt>{label}</dt><dd>{children}</dd></div>;
}

function fulfillmentLabel(status: OrderDetail["fulfillmentStatus"], pickup: boolean, locale: Locale) {
  const copy = ordersCopy[locale];
  return pickup && status === "collected" ? copy.common.pickupCollected : copy.labels.fulfillment[status];
}

function transferDeadlinePassed(deadline: Date | null) {
  return deadline !== null && deadline.getTime() <= Date.now();
}
