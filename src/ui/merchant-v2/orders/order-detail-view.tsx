import Link from "next/link";
import type { ReactNode } from "react";
import type { Locale } from "@/i18n/locale";
import type { MerchantV2OrdersCopy } from "@/i18n/merchant-v2-orders";
import type { OrderDetailCopy } from "@/i18n/order-detail";
import type { OrdersCopy } from "@/i18n/orders";
import type { PaymentsCopy } from "@/i18n/payments";
import { displaySnapshotName } from "@/shared/product-name-snapshot";
import { formatMoneyMinor } from "@/ui/money";
import { MerchantIcon, MerchantLinkButton, MerchantNotice } from "../index";
import { OrderActionsV2 } from "./order-actions-v2";
import { OrderDecisionRecoveryV2 } from "./order-decision-recovery-v2";
import { OrderStatusFactsV2 } from "./order-status-facts-v2";
import { PaymentReviewPanelV2 } from "./payment-review-panel-v2";
import type { OrderDetailViewModel } from "./types";
import styles from "./orders.module.css";

type OrderDetail = OrderDetailViewModel;

/**
 * Shared Merchant V2 order detail template covering M28–M36:
 * - M28: New COD Order
 * - M29: Accepted Order
 * - M30: Preparing Order (Delivery vs Pickup separated)
 * - M31: Handed to Shipping (and corresponding Pickup Ready state)
 * - M32: Delivered COD Order (collection separate from delivery)
 * - M33: Vodafone Cash / Manual Transfer Review
 * - M34: Reject Transfer Confirmation Bottom Sheet (via PaymentReviewPanelV2)
 * - M35: Cancel Order Bottom Sheet (via OrderActionsV2)
 * - M36: Completed / Cancelled / Refund Due Order
 */
export function OrderDetailView({
  locale,
  storeId,
  backHref,
  order,
  csrf,
  readStamp,
  copy,
  detail,
  payments,
  v2Copy,
  helpLabel,
  errors,
}: {
  locale: Locale;
  storeId: string;
  backHref: string;
  order: OrderDetail;
  csrf: string;
  readStamp: string;
  copy: OrdersCopy;
  detail: OrderDetailCopy;
  payments: PaymentsCopy;
  v2Copy: MerchantV2OrdersCopy;
  helpLabel: string;
  errors: Record<string, string>;
}) {
  const { common, labels, next, notices } = copy;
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
  const commands = order.availableCommands.filter(
    (command) => command !== "return_stock" || !order.stockReturnedAt,
  );
  const primaryCommand = action === "retry_delivery" ? "ship" : action;

  const blockers = [
    reason === "awaiting_transfer" &&
      (pickup ? detail.awaitingPickupPayment : detail.awaitingDeliveryPayment),
    normalPending && !order.payment.evidence && detail.proofMissing,
    deadlinePassed && detail.deadlinePassed,
    reason === "refund_due" && detail.refundDue,
    order.canOperate && beforeHandover && normalPending && detail.cancelBlockedReview,
    order.canOperate && beforeHandover && order.payment.status === "wallet_verified" && detail.cancelBlockedVerified,
    primaryCommand && primaryCommand !== "review_transfer" && !commands.includes(primaryCommand) && detail.unavailable,
  ].filter((blocker): blocker is string => typeof blocker === "string");

  const actionLabel =
    order.controlledCod && order.fulfillmentStatus === "pending"
      ? detail.controlledCodNext
      : action === "collect"
        ? pickup
          ? detail.pickupHandover
          : detail.codCollected
        : lateNext
          ? payments.review.lateTitle
          : action
            ? next.actions[action]
            : next.none;

  const actionReason = order.controlledCod
    ? null
    : reason === "awaiting_transfer" || reason === "refund_due"
      ? null
      : pickup && (reason === "wallet_completed" || reason === "completed")
        ? detail.pickupComplete
        : next.reasons[reason];

  const renderEvidence = (evidenceView: OrderDetail["payment"]["evidence"]) => {
    if (!evidenceView) return null;
    const { evidence, review } = evidenceView;
    const canReview =
      order.canOperate &&
      reviewNext &&
      (evidence.late
        ? lateNext && order.payment.exceptionOpen
        : !lateNext && normalPending && !deadlinePassed);

    return (
      <PaymentReviewPanelV2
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
        v2Copy={v2Copy}
        decisionLabels={payments.labels.decision}
        errors={errors}
        canReview={canReview}
        canReject={evidence.late || earlyFulfillment}
        inventoryTracking={order.inventoryTracking}
      />
    );
  };

  const paymentSection = (
    <section
      id="order-payment"
      className={reviewNext ? styles.paymentEmbedded : styles.card}
      aria-labelledby="payment-title"
      data-merchant-v2="order-payment-section"
    >
      <div className={styles.paymentHeaderRow}>
        <h2 id="payment-title" className={reviewNext ? styles.srOnly : styles.sectionTitle}>
          {wallet ? payments.review.title : detail.payment}
        </h2>
        <dl className={styles.paymentAmountHero}>
          <div className={styles.paymentHeroFact}>
            <dt className={styles.factLabel}>{detail.expectedAmount}</dt>
            <dd className={styles.paymentHeroAmount}>
              <bdi>{money(order.totalMinor)}</bdi>
            </dd>
          </div>
          {!reviewNext ? (
            <div className={styles.factRow}>
              <dt className={styles.factLabel}>{payments.review.status}</dt>
              <dd className={styles.factValue}>{payments.labels.status[order.paymentStatus]}</dd>
            </div>
          ) : null}
        </dl>
      </div>

      {normalPending ? (
        <MerchantNotice tone="warning" icon="warning">
          {payments.review.pending}
        </MerchantNotice>
      ) : null}
      {order.paymentStatus === "wallet_awaiting_proof" ? (
        <p className={styles.fieldHint}>{payments.review.waitingForBuyer}</p>
      ) : null}
      {order.paymentStatus === "cod_pending" && order.fulfillmentStatus === "pending" ? (
        <p className={styles.fieldHint}>{v2Copy.codNotPrepaidHint}</p>
      ) : null}
      {order.fulfillmentStatus === "delivered" && order.paymentStatus === "cod_pending" ? (
        <MerchantNotice tone="warning" icon="wallet">
          {detail.codDelivered}
        </MerchantNotice>
      ) : null}
      {order.paymentStatus === "wallet_refund_due" ? (
        <MerchantNotice tone="error" icon="warning" title={v2Copy.refundDueBannerTitle} />
      ) : null}

      {/* Decision-first order: proof & review controls BEFORE supporting financial metadata */}
      {lateNext ? renderEvidence(order.payment.lateEvidence) : null}
      {renderEvidence(order.payment.evidence)}
      {!lateNext ? renderEvidence(order.payment.lateEvidence) : null}

      <dl className={styles.paymentMetaSupport}>
        <Fact label={payments.review.method}>{payments.labels.method[order.payment.method]}</Fact>
        {reviewNext ? (
          <Fact label={payments.review.status}>{payments.labels.status[order.paymentStatus]}</Fact>
        ) : null}
        {wallet ? (
          <>
            <Fact label={payments.review.recipient}>
              <bdi dir="auto">{order.payment.recipientName || common.notSet}</bdi>
              {order.payment.recipientPhone ? (
                <>
                  {" · "}
                  <bdi dir="ltr">{order.payment.recipientPhone}</bdi>
                </>
              ) : null}
            </Fact>
            {order.payment.expiresAt ? (
              <Fact label={payments.wallet.deadline}>{dateTime.format(order.payment.expiresAt)}</Fact>
            ) : null}
          </>
        ) : null}
      </dl>
    </section>
  );

  const stageMarker = orderStageMarker(order);

  return (
    <div
      className={`workspace-main order-detail-main ${styles.workspace}`}
      data-merchant-v2={`order-detail-${stageMarker}`}
    >
      <OrderDecisionRecoveryV2
        key={order.id}
        decisionState={JSON.stringify([
          order.revision,
          order.canOperate,
          commands,
          reviewNext,
          lateNext,
          deadlinePassed,
        ])}
        readStamp={readStamp}
        copy={detail}
      >
        <header className={styles.detailHeader}>
          <Link className={`text-link ${styles.backLink}`} href={backHref}>
            <MerchantIcon name={locale === "ar" ? "chevronEnd" : "chevronStart"} size={18} />
            <span>{common.backToOrders}</span>
          </Link>
          <div className={styles.orderHeadingRow}>
            <h1 className={styles.orderTitle}>
              <bdi dir="ltr">{order.orderNumber}</bdi>
            </h1>
            <p className={styles.summaryTotalLine}>
              {common.total}:{" "}
              <strong>
                <bdi>{money(order.totalMinor)}</bdi>
              </strong>
            </p>
          </div>
          {order.controlledCod ? (
            <MerchantNotice tone="info" icon="info">
              {detail.controlledCod}
            </MerchantNotice>
          ) : null}
          <p className={styles.orderMeta}>
            {common.placedAt}:{" "}
            <time dateTime={order.createdAt.toISOString()}>{dateTime.format(order.createdAt)}</time>
            {" · "}
            {pickup ? common.pickupMethod : common.deliveryMethod}
          </p>
        </header>

        <OrderStatusFactsV2
          needsAttention={order.needsAttention}
          hasNextAction={action !== null}
          fulfillmentStatus={order.fulfillmentStatus}
          fulfillmentMethod={order.fulfillmentMethod}
          paymentStatus={order.paymentStatus}
          copy={copy}
          testPrefix="order-detail"
        />

        <section
          className={`${styles.nextCard}${order.canOperate && action ? ` order-next-panel ${styles.nextCardActive}` : ""}`}
          aria-labelledby="next-step-title"
          data-merchant-v2="order-next-step"
        >
          <h2 id="next-step-title" className={styles.sectionTitle}>
            {common.nextStep}
          </h2>
          <p className={`order-next ${styles.nextCardHeading}`}>
            <strong>{actionLabel}</strong>
            {actionReason ? <span className={styles.nextCardSub}>{actionReason}</span> : null}
          </p>

          {order.fulfillmentStatus === "shipped" && !pickup ? (
            <p className={styles.fieldHint}>{v2Copy.shippedNotDeliveredHint}</p>
          ) : null}

          {!order.canOperate ? (
            <MerchantNotice tone={order.access.role === "viewer" ? "info" : "warning"} icon="lock">
              {order.access.role === "viewer" ? v2Copy.viewerReadOnlyNotice : notices.readOnly}
            </MerchantNotice>
          ) : null}

          {blockers.length > 0 ? (
            <MerchantNotice tone="warning" icon="warning">
              {blockers.length === 1 ? (
                <p style={{ margin: 0 }}>{blockers[0]}</p>
              ) : (
                <ul className={styles.blockersList}>
                  {blockers.map((blocker) => (
                    <li key={blocker}>{blocker}</li>
                  ))}
                </ul>
              )}
            </MerchantNotice>
          ) : null}

          {reason === "refund_due" ? (
            <MerchantLinkButton
              href={`/${locale}/app/stores/${storeId}/settings#section-help`}
              variant="secondary"
              compact
            >
              {helpLabel}
            </MerchantLinkButton>
          ) : null}

          {reviewNext ? paymentSection : null}

          {order.canOperate ? (
            <OrderActionsV2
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
              copy={copy}
              detail={detail}
              v2Copy={v2Copy}
              errors={errors}
            />
          ) : null}
        </section>

        <section className={styles.card} aria-labelledby="lines-title">
          <h2 id="lines-title" className={styles.sectionTitle}>
            {common.items}
          </h2>
          {order.lines.length === 0 ? (
            <p className={styles.fieldHint}>{detail.emptyItems}</p>
          ) : (
            <ul className={`order-lines ${styles.linesList}`}>
              {order.lines.map((line) => (
                <li key={line.id} className={styles.lineItem}>
                  <div className={styles.lineMain}>
                    <strong className={`entity-title ${styles.lineTitle}`} dir="auto">
                      {displaySnapshotName(line, locale)}
                    </strong>
                    <span className={styles.lineMeta}>
                      <bdi dir="ltr">{line.skuCode}</bdi>
                      {" · "}
                      {common.quantity}: {line.quantity}
                      {" · "}
                      {detail.unitPrice}: <bdi>{money(line.unitPriceMinor)}</bdi>
                    </span>
                  </div>
                  <bdi className={`order-total ${styles.orderTotalValue}`}>{money(line.lineTotalMinor)}</bdi>
                </li>
              ))}
            </ul>
          )}
          <dl className={styles.totalsList}>
            <div className={styles.totalRow}>
              <dt>{common.subtotal}</dt>
              <dd>
                <bdi>{money(order.subtotalMinor)}</bdi>
              </dd>
            </div>
            {!pickup ? (
              <div className={styles.totalRow}>
                <dt>{common.shipping}</dt>
                <dd>
                  <bdi>{money(order.shippingFeeMinor)}</bdi>
                </dd>
              </div>
            ) : null}
            <div className={`${styles.totalRow} ${styles.totalRowFinal}`}>
              <dt>{common.total}</dt>
              <dd>
                <bdi className="order-total">{money(order.totalMinor)}</bdi>
              </dd>
            </div>
          </dl>
        </section>

        <div className={styles.detailsGrid}>
          <section className={styles.card} aria-labelledby="customer-title">
            <h2 id="customer-title" className={styles.sectionTitle}>
              {detail.customer}
            </h2>
            <dl className={styles.factsList}>
              <Fact label={common.customer}>
                <bdi dir="auto">{order.customerName || common.notSet}</bdi>
              </Fact>
              <Fact label={common.phone}>
                {order.customerPhone ? <bdi dir="ltr">{order.customerPhone}</bdi> : common.notSet}
              </Fact>
            </dl>
          </section>

          <section className={styles.card} aria-labelledby="fulfillment-title">
            <h2 id="fulfillment-title" className={styles.sectionTitle}>
              {detail.fulfillment}
            </h2>
            <dl className={styles.factsList}>
              <Fact label={common.fulfillmentMethod}>
                {pickup ? common.pickupMethod : common.deliveryMethod}
              </Fact>
              <Fact label={common.status}>
                {fulfillmentLabel(order.fulfillmentStatus, pickup, copy)}
              </Fact>

              {pickup ? (
                <Fact label={common.pickupInstructions}>
                  <span className={styles.instructions} dir="auto">
                    {(locale === "ar" ? order.pickupInstructionsAr : order.pickupInstructionsEn) ||
                      common.notSet}
                  </span>
                </Fact>
              ) : (
                <>
                  <Fact label={common.address}>
                    <bdi dir="auto">{order.addressText || common.notSet}</bdi>
                  </Fact>
                  <Fact label={common.zone}>
                    <bdi dir="auto">
                      {(locale === "ar" ? order.zoneNameAr : order.zoneNameEn) || common.notSet}
                    </bdi>
                  </Fact>
                  <Fact label={common.carrier}>
                    <bdi dir="auto">{order.carrier || common.notSet}</bdi>
                  </Fact>
                  <Fact label={common.tracking}>
                    {order.trackingNumber ? <bdi dir="ltr">{order.trackingNumber}</bdi> : common.notSet}
                  </Fact>
                </>
              )}

              {order.fulfillmentStatus === "cancelled" && order.cancellationReason ? (
                <Fact label={copy.actions.reason}>
                  <bdi dir="auto">{order.cancellationReason}</bdi>
                </Fact>
              ) : null}
              {order.fulfillmentStatus === "delivery_failed" && order.deliveryFailureReason ? (
                <Fact label={copy.actions.failDeliveryTitle}>
                  <bdi dir="auto">{order.deliveryFailureReason}</bdi>
                </Fact>
              ) : null}
              {order.codFollowUpNote ? (
                <Fact label={copy.actions.codFollowUpTitle}>
                  <bdi dir="auto">{order.codFollowUpNote}</bdi>
                </Fact>
              ) : null}
              {order.stockReturnedAt ? (
                <Fact label={copy.actions.returnStockTitle}>{common.returnedStockNotice}</Fact>
              ) : null}
            </dl>
            {order.fulfillmentStatus === "shipped" && !pickup ? (
              <p className={styles.fieldHint}>{v2Copy.handoverNoCarrierHint}</p>
            ) : null}
          </section>
        </div>

        {!reviewNext ? paymentSection : null}

        <details className={styles.disclosure} data-merchant-v2="order-history">
          <summary className={styles.disclosureSummary}>
            <span>{detail.history}</span>
            <MerchantIcon name="chevronEnd" size={16} />
          </summary>
          <div className={styles.disclosureBody}>
            {order.events.length === 0 ? (
              <p className={styles.fieldHint}>{common.noEvents}</p>
            ) : (
              <ol className={`order-audit ${styles.auditList}`}>
                {order.events.map((event) => (
                  <li key={event.id} className={styles.auditItem}>
                    <div className={styles.auditHead}>
                      <strong className={styles.auditCommand}>
                        {pickup && event.command === "collect"
                          ? detail.pickupHandover
                          : pickup && event.command === "cancel"
                            ? detail.cancelPickup
                            : labels.command[event.command]}
                      </strong>
                      <time className={styles.lineMeta} dateTime={event.createdAt.toISOString()}>
                        {dateTime.format(event.createdAt)}
                      </time>
                    </div>
                    <p className={styles.auditMeta}>
                      {labels.facts.fulfillment}: {fulfillmentLabel(event.fromFulfillmentStatus, pickup, copy)}
                      {" → "}
                      {fulfillmentLabel(event.toFulfillmentStatus, pickup, copy)}
                    </p>
                    <p className={styles.auditMeta}>
                      {labels.facts.payment}: {labels.payment[event.toPaymentStatus]}
                      {" · "}
                      {common.revision} <bdi dir="ltr">{event.orderRevision}</bdi>
                    </p>
                    <p className={styles.auditMeta}>
                      {common.actor}: <bdi dir="ltr">{event.actorEmail}</bdi>
                      {" · "}
                      {common.source}: {labels.source[event.source]}
                    </p>
                    {event.note ? (
                      <p className={styles.auditNote} dir="auto">
                        {event.note}
                      </p>
                    ) : null}
                    {event.addressBefore !== null && event.addressAfter !== null ? (
                      <dl className={styles.auditAddressDiff}>
                        <Fact label={common.addressBefore}>
                          <bdi dir="auto">{event.addressBefore}</bdi>
                        </Fact>
                        <Fact label={common.addressAfter}>
                          <bdi dir="auto">{event.addressAfter}</bdi>
                        </Fact>
                      </dl>
                    ) : null}
                  </li>
                ))}
              </ol>
            )}
          </div>
        </details>
      </OrderDecisionRecoveryV2>
    </div>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className={styles.factRow}>
      <dt className={styles.factLabel}>{label}</dt>
      <dd className={`${styles.factValue} ${styles.bidiValue}`}>{children}</dd>
    </div>
  );
}

function fulfillmentLabel(status: OrderDetail["fulfillmentStatus"], pickup: boolean, copy: OrdersCopy) {
  return pickup && status === "collected" ? copy.common.pickupCollected : copy.labels.fulfillment[status];
}

function transferDeadlinePassed(deadline: Date | null) {
  return deadline !== null && deadline.getTime() <= Date.now();
}

function orderStageMarker(order: OrderDetail): string {
  if (order.paymentStatus === "wallet_under_review") return "m33";
  if (["collected", "cancelled", "returned"].includes(order.fulfillmentStatus)) return "m36";
  if (order.fulfillmentStatus === "delivered" && order.paymentStatus === "cod_pending") return "m32";
  if (order.fulfillmentStatus === "shipped" || order.fulfillmentStatus === "ready_for_pickup") return "m31";
  if (order.fulfillmentStatus === "preparing") return "m30";
  if (order.fulfillmentStatus === "accepted") return "m29";
  return "m28";
}
