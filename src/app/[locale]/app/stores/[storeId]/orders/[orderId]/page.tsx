import Link from "next/link";
import { notFound } from "next/navigation";
import { database } from "@/db/client";
import { identityCopy } from "@/i18n/identity";
import { isLocale } from "@/i18n/locale";
import { ordersCopy } from "@/i18n/orders";
import { paymentsCopy } from "@/i18n/payments";
import { AppError } from "@/modules/identity";
import { getMerchantOrder } from "@/modules/orders";
import { OrderStatusFacts } from "@/ui/order-status";
import { formatMoneyMinor } from "@/ui/money";
import { OrderActions } from "@/ui/order-actions";
import { pageCsrfToken, requireUserPage } from "../../../../../_lib/page-session";
import {
  PaymentReviewPanel,
  type PaymentEvidencePanelView,
} from "@/ui/payment-review-panel";

export const dynamic = "force-dynamic";

export default async function MerchantOrderPage({
  params,
}: PageProps<"/[locale]/app/stores/[storeId]/orders/[orderId]">) {
  const { locale, storeId, orderId } = await params;
  if (!isLocale(locale)) notFound();
  const principal = await requireUserPage(
    locale,
    `/${locale}/app/stores/${storeId}/orders/${orderId}`,
  );
  const csrf = await pageCsrfToken(locale);
  const db = database();

  let order;
  try {
    order = await getMerchantOrder(db, principal, storeId, orderId);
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
  const identity = identityCopy[locale];
  const payments = paymentsCopy[locale];
  const dateTime = new Intl.DateTimeFormat(locale === "ar" ? "ar-EG" : "en-EG", {
    dateStyle: "medium",
    timeStyle: "short",
  });
  const placedAt = dateTime.format(order.createdAt);
  const readOnly = !order.canOperate;
  const normalEvidence = paymentEvidenceView(order.payment.evidence, dateTime);
  const lateEvidence = paymentEvidenceView(order.payment.lateEvidence, dateTime);

  return (
    <div className="workspace-main order-detail-main">
      <div className="section-heading workspace-heading store-heading">
          <div>
            <Link className="text-link" href={`/${locale}/app/stores/${storeId}/orders`}>
              {copy.common.backToOrders}
            </Link>
            <h1><bdi dir="ltr">{order.orderNumber}</bdi></h1>
            <p className="muted" dir="auto">
              {order.customerName ?? copy.common.notSet} · {placedAt}
            </p>
          </div>
        </div>
        <OrderStatusFacts
          needsAttention={order.needsAttention}
          hasNextAction={order.nextAction.action !== null}
          fulfillmentStatus={order.fulfillmentStatus}
          fulfillmentMethod={order.fulfillmentMethod}
          paymentStatus={order.paymentStatus}
          copy={copy}
        />

        <section className="panel order-next-panel" aria-labelledby="next-step-title">
          <h2 id="next-step-title">{copy.common.nextStep}</h2>
          <p className="order-next">
            <strong>
              {order.nextAction.action
                ? copy.next.actions[order.nextAction.action]
                : copy.next.none}
            </strong>
            <span className="muted"> {copy.next.reasons[order.nextAction.reason]}</span>
          </p>
          {readOnly ? (
            <p className="form-notice">{copy.notices.readOnly}</p>
          ) : (
            <OrderActions
              storeId={storeId}
              orderId={order.id}
              revision={order.revision}
              status={order.fulfillmentStatus}
              addressText={order.addressText ?? ""}
              fulfillmentMethod={order.fulfillmentMethod}
              nextAction={order.nextAction}
              availableCommands={order.availableCommands}
              inventoryTracking={order.inventoryTracking}
              csrf={csrf}
              copy={copy}
              errors={identity.errors}
            />
          )}
        </section>

        <div className="order-detail-grid">
          <section className="panel" aria-labelledby="summary-title">
            <h2 id="summary-title">{copy.common.viewDetails}</h2>
            <dl className="detail-list">
              <div>
                <dt>{copy.common.fulfillmentMethod}</dt>
                <dd>{order.fulfillmentMethod === "pickup" ? copy.common.pickupMethod : copy.common.deliveryMethod}</dd>
              </div>
              <div>
                <dt>{copy.common.customer}</dt>
                <dd dir="auto">{order.customerName ?? copy.common.notSet}</dd>
              </div>
              <div>
                <dt>{copy.common.phone}</dt>
                <dd dir="ltr">{order.customerPhone ?? copy.common.notSet}</dd>
              </div>
              {order.fulfillmentMethod === "delivery" ? (
                <>
                  <div>
                    <dt>{copy.common.address}</dt>
                    <dd dir="auto">{order.addressText}</dd>
                  </div>
                  <div>
                    <dt>{copy.common.zone}</dt>
                    <dd>{locale === "ar" ? order.zoneNameAr : order.zoneNameEn}</dd>
                  </div>
                  <div>
                    <dt>{copy.common.carrier}</dt>
                    <dd>{order.carrier ?? copy.common.notSet}</dd>
                  </div>
                  <div>
                    <dt>{copy.common.tracking}</dt>
                    <dd dir="ltr">{order.trackingNumber ?? copy.common.notSet}</dd>
                  </div>
                </>
              ) : (
                <div>
                  <dt>{copy.common.pickupInstructions}</dt>
                  <dd dir="auto">
                    {(locale === "ar"
                      ? order.pickupInstructionsAr
                      : order.pickupInstructionsEn) || copy.common.notSet}
                  </dd>
                </div>
              )}
              <div>
                <dt>{copy.common.revision}</dt>
                <dd dir="ltr">{order.revision}</dd>
              </div>
              <div>
                <dt>{copy.common.payment}</dt>
                <dd>{copy.labels.payment[order.paymentStatus]}</dd>
              </div>
              {order.fulfillmentStatus === "cancelled" && order.cancellationReason ? (
                <div>
                  <dt>{copy.actions.cancelTitle}</dt>
                  <dd dir="auto">{order.cancellationReason}</dd>
                </div>
              ) : null}
              {order.fulfillmentStatus === "delivery_failed" && order.deliveryFailureReason ? (
                <div>
                  <dt>{copy.actions.failDeliveryTitle}</dt>
                  <dd dir="auto">{order.deliveryFailureReason}</dd>
                </div>
              ) : null}
              {order.codFollowUpNote ? (
                <div>
                  <dt>{copy.actions.codFollowUpTitle}</dt>
                  <dd dir="auto">{order.codFollowUpNote}</dd>
                </div>
              ) : null}
              {order.stockReturnedAt ? (
                <div>
                  <dt>{copy.actions.returnStockTitle}</dt>
                  <dd>{copy.common.returnedStockNotice}</dd>
                </div>
              ) : null}
            </dl>
          </section>

          <section className="panel" aria-labelledby="totals-title">
            <h2 id="totals-title">{copy.common.total}</h2>
            <dl className="detail-list">
              <div>
                <dt>{copy.common.subtotal}</dt>
                <dd>{formatMoneyMinor(order.subtotalMinor, locale, "EGP")}</dd>
              </div>
              {order.fulfillmentMethod === "delivery" ? (
                <div>
                  <dt>{copy.common.shipping}</dt>
                  <dd>{formatMoneyMinor(order.shippingFeeMinor, locale, "EGP")}</dd>
                </div>
              ) : null}
              <div>
                <dt>{copy.common.total}</dt>
                <dd className="order-total">{formatMoneyMinor(order.totalMinor, locale, "EGP")}</dd>
              </div>
            </dl>
            {order.inventoryTracking ? (
              <p className="form-note">{copy.notices.returnRequiresPhysicalStock}</p>
            ) : null}
          </section>
        </div>

        {order.payment.method === "manual_wallet" || normalEvidence || lateEvidence ? (
        <section className="panel payment-section" aria-labelledby="payment-review-title">
          <h2 id="payment-review-title">{payments.review.title}</h2>
          <dl className="detail-list">
            <div>
              <dt>{payments.review.method}</dt>
              <dd>{payments.labels.method[order.payment.method]}</dd>
            </div>
            <div>
              <dt>{payments.review.status}</dt>
              <dd>{payments.labels.status[order.payment.status]}</dd>
            </div>
            {order.payment.method === "manual_wallet" ? (
              <>
                <div>
                  <dt>{payments.review.amount}</dt>
                  <dd>{formatMoneyMinor(order.totalMinor, locale, "EGP")}</dd>
                </div>
                <div>
                  <dt>{payments.review.recipient}</dt>
                  <dd dir="auto">
                    {order.payment.recipientName ?? copy.common.notSet}
                    {order.payment.recipientPhone ? ` · ${order.payment.recipientPhone}` : ""}
                  </dd>
                </div>
                {order.payment.expiresAt ? (
                  <div>
                    <dt>{payments.wallet.deadline}</dt>
                    <dd>{dateTime.format(order.payment.expiresAt)}</dd>
                  </div>
                ) : null}
              </>
            ) : null}
          </dl>
          {order.payment.method === "manual_wallet" &&
          order.payment.status === "wallet_under_review" ? (
            <p className="form-notice">{payments.review.actionRequired}</p>
          ) : null}
          {order.payment.method === "manual_wallet" &&
          order.payment.status === "wallet_awaiting_proof" ? (
            <p className="muted">{payments.review.waitingForBuyer}</p>
          ) : null}
          {normalEvidence ? (
            <PaymentReviewPanel
              storeId={storeId}
              orderId={order.id}
              expectedVersion={order.revision}
              evidence={normalEvidence}
              csrf={csrf}
              copy={payments.review}
              decisionLabels={payments.labels.decision}
              errors={identity.errors}
              disabled={readOnly}
              closed={order.payment.status !== "wallet_under_review"}
            />
          ) : null}
          {lateEvidence ? (
            <PaymentReviewPanel
              storeId={storeId}
              orderId={order.id}
              expectedVersion={order.revision}
              evidence={lateEvidence}
              csrf={csrf}
              copy={payments.review}
              decisionLabels={payments.labels.decision}
              errors={identity.errors}
              disabled={readOnly}
            />
          ) : null}
          {!normalEvidence && !lateEvidence && order.payment.method === "manual_wallet" ? (
            <p className="muted">{payments.review.noEvidence}</p>
          ) : null}
        </section>
        ) : null}

        <section className="panel" aria-labelledby="lines-title">
          <h2 id="lines-title">{copy.common.items}</h2>
          <ul className="order-lines">
            {order.lines.map((line) => (
              <li key={line.id}>
                <div>
                  <span className="entity-title">
                    {locale === "ar" ? line.nameAr : line.nameEn}
                  </span>
                  <span className="muted" dir="ltr">
                    {line.skuCode} · {copy.common.quantity}: {line.quantity} ·{" "}
                    {formatMoneyMinor(line.unitPriceMinor, locale, "EGP")}
                  </span>
                </div>
                <span>{formatMoneyMinor(line.lineTotalMinor, locale, "EGP")}</span>
              </li>
            ))}
          </ul>
        </section>

        <section className="panel" aria-labelledby="audit-title">
          <h2 id="audit-title">{copy.common.audit}</h2>
          {order.events.length === 0 ? (
            <p className="muted">{copy.common.noEvents}</p>
          ) : (
            <ol className="order-audit">
              {order.events.map((event) => (
                <li key={event.id}>
                  <div className="order-audit-head">
                    <strong>{copy.labels.command[event.command]}</strong>
                    <span className="muted">
                      {new Intl.DateTimeFormat(locale === "ar" ? "ar-EG" : "en-EG", {
                        dateStyle: "medium",
                        timeStyle: "short",
                      }).format(event.createdAt)}
                    </span>
                  </div>
                  <p className="muted">
                    {copy.labels.fulfillment[event.fromFulfillmentStatus]} →{" "}
                    {copy.labels.fulfillment[event.toFulfillmentStatus]} ·{" "}
                    {copy.labels.payment[event.toPaymentStatus]} · {copy.common.revision}{" "}
                    <span dir="ltr">{event.orderRevision}</span>
                  </p>
                  <p className="muted">
                    {copy.common.actor}: <span dir="ltr">{event.actorEmail}</span> ·{" "}
                    {copy.common.source}: {copy.labels.source[event.source]}
                  </p>
                  {event.note ? <p dir="auto">{event.note}</p> : null}
                  {event.addressBefore !== null && event.addressAfter !== null ? (
                    <dl className="detail-list order-audit-address">
                      <div>
                        <dt>{copy.common.addressBefore}</dt>
                        <dd dir="auto">{event.addressBefore}</dd>
                      </div>
                      <div>
                        <dt>{copy.common.addressAfter}</dt>
                        <dd dir="auto">{event.addressAfter}</dd>
                      </div>
                    </dl>
                  ) : null}
                </li>
              ))}
            </ol>
          )}
        </section>
    </div>
  );
}


function paymentEvidenceView(
  view: {
    evidence: {
      id: string;
      kind: "reference" | "screenshot";
      senderPhone: string;
      referenceText: string | null;
      submittedAt: Date;
      late: boolean;
    };
    review: {
      decision: "verified" | "rejected";
      reason: string;
      reviewerEmail: string;
      reviewedAt: Date;
    } | null;
  } | null,
  dateTime: Intl.DateTimeFormat,
): PaymentEvidencePanelView | null {
  if (!view) return null;
  return {
    evidenceId: view.evidence.id,
    kind: view.evidence.kind,
    senderPhone: view.evidence.senderPhone,
    referenceText: view.evidence.referenceText,
    submittedAt: dateTime.format(view.evidence.submittedAt),
    late: view.evidence.late,
    review: view.review
      ? {
          decision: view.review.decision,
          reason: view.review.reason,
          reviewerEmail: view.review.reviewerEmail,
          reviewedAt: dateTime.format(view.review.reviewedAt),
        }
      : null,
  };
}
