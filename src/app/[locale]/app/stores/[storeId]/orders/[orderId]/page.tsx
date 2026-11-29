import Link from "next/link";
import { notFound } from "next/navigation";
import { database } from "@/db/client";
import { identityCopy } from "@/i18n/identity";
import { isLocale } from "@/i18n/locale";
import { ordersCopy } from "@/i18n/orders";
import { AppError } from "@/modules/identity";
import { getMerchantOrder } from "@/modules/orders";
import { formatMoneyMinor } from "@/ui/money";
import { OrderActions } from "@/ui/order-actions";
import { PageHeader } from "@/ui/page-header";
import { pageCsrfToken, requireUserPage } from "../../../../../_lib/page-session";

export const dynamic = "force-dynamic";

export default async function MerchantOrderPage({
  params,
}: PageProps<"/[locale]/app/stores/[storeId]/orders/[orderId]">) {
  const { locale, storeId, orderId } = await params;
  if (!isLocale(locale)) notFound();
  const principal = await requireUserPage(locale);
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
  const placedAt = new Intl.DateTimeFormat(locale === "ar" ? "ar-EG" : "en-EG", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(order.createdAt);
  const readOnly = !order.canOperate;

  return (
    <div className="shell auth-shell">
      <PageHeader
        locale={locale}
        path={`/app/stores/${storeId}/orders/${orderId}`}
        copy={identity.common}
        errors={identity.errors}
        csrf={csrf}
        isAdmin={principal.isPlatformAdmin}
      />
      <main className="workspace-main order-detail-main">
        <div className="section-heading workspace-heading">
          <div>
            <Link className="text-link" href={`/${locale}/app/stores/${storeId}/orders`}>
              {copy.common.backToOrders}
            </Link>
            <h1>{order.orderNumber}</h1>
            <p className="muted" dir="auto">
              {order.customerName} · {placedAt}
            </p>
          </div>
          <div className="top-actions">
            <span className={`badge badge-order-${order.fulfillmentStatus}`}>
              {copy.labels.fulfillment[order.fulfillmentStatus]}
            </span>
            <span className="badge">{copy.labels.payment[order.paymentStatus]}</span>
          </div>
        </div>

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
              addressText={order.addressText}
              nextAction={order.nextAction}
              availableCommands={order.availableCommands}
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
                <dt>{copy.common.customer}</dt>
                <dd dir="auto">{order.customerName}</dd>
              </div>
              <div>
                <dt>{copy.common.phone}</dt>
                <dd dir="ltr">{order.customerPhone}</dd>
              </div>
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
              <div>
                <dt>{copy.common.shipping}</dt>
                <dd>{formatMoneyMinor(order.shippingFeeMinor, locale, "EGP")}</dd>
              </div>
              <div>
                <dt>{copy.common.total}</dt>
                <dd className="order-total">{formatMoneyMinor(order.totalMinor, locale, "EGP")}</dd>
              </div>
            </dl>
            <p className="form-note">{copy.notices.returnRequiresPhysicalStock}</p>
          </section>
        </div>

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
      </main>
    </div>
  );
}
