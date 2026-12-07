import type { OrdersCopy } from "@/i18n/orders";

type FulfillmentStatus = keyof OrdersCopy["labels"]["fulfillment"];
type PaymentStatus = keyof OrdersCopy["labels"]["payment"];
type Tone = "success" | "warning" | "error" | "info" | "neutral" | "progress";

const fulfillmentTone: Record<FulfillmentStatus, Tone> = {
  pending: "info",
  accepted: "progress",
  preparing: "progress",
  ready_for_pickup: "warning",
  shipped: "info",
  delivered: "success",
  collected: "success",
  delivery_failed: "error",
  cancelled: "neutral",
  returned: "neutral",
};

const paymentTone: Record<PaymentStatus, Tone> = {
  cod_pending: "info",
  cod_collected: "success",
  cod_cancelled: "neutral",
  wallet_awaiting_proof: "info",
  wallet_under_review: "warning",
  wallet_verified: "success",
  wallet_rejected: "error",
  wallet_expired: "neutral",
  wallet_cancelled: "neutral",
  wallet_refund_due: "error",
};

export function ToneIcon({ tone }: { tone: Tone }) {
  const common = {
    viewBox: "0 0 24 24",
    width: 14,
    height: 14,
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 2.2,
    strokeLinecap: "round",
    strokeLinejoin: "round",
    "aria-hidden": true,
  } as const;
  switch (tone) {
    case "success":
      return <svg {...common}><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>;
    case "warning":
      return <svg {...common}><path d="M12 4 3.5 19h17z" /><path d="M12 10v3.5" /><path d="M12 16.8v.2" /></svg>;
    case "error":
      return <svg {...common}><circle cx="12" cy="12" r="8.5" /><path d="m9 9 6 6M15 9l-6 6" /></svg>;
    case "info":
      return <svg {...common}><circle cx="12" cy="12" r="8.5" /><path d="M12 11v5" /><path d="M12 8v.2" /></svg>;
    case "progress":
      return <svg {...common}><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></svg>;
    case "neutral":
      return <svg {...common}><path d="M7 12h10" /></svg>;
  }
}

/**
 * Order, fulfillment and payment shown as three labelled facts. Each badge
 * carries text and an icon; the tone color only reinforces the label.
 */
export function OrderStatusFacts({
  needsAttention,
  hasNextAction,
  fulfillmentStatus,
  fulfillmentMethod = "delivery",
  paymentStatus,
  copy,
}: {
  needsAttention: boolean;
  hasNextAction: boolean;
  fulfillmentStatus: FulfillmentStatus;
  fulfillmentMethod?: "delivery" | "pickup";
  paymentStatus: PaymentStatus;
  copy: OrdersCopy;
}) {
  const orderState = needsAttention
    ? { tone: "warning" as const, label: copy.labels.orderState.needsAction, key: "needs-action" }
    : hasNextAction
      ? { tone: "progress" as const, label: copy.labels.orderState.inProgress, key: "in-progress" }
      : { tone: "success" as const, label: copy.labels.orderState.noAction, key: "no-action" };
  const fTone = fulfillmentTone[fulfillmentStatus];
  const pTone = paymentTone[paymentStatus];
  return (
    <dl className="status-facts">
      <div className="status-fact">
        <dt>{copy.labels.facts.order}</dt>
        <dd>
          <span className={`badge badge-tone-${orderState.tone} badge-state-${orderState.key}`}>
            <ToneIcon tone={orderState.tone} />
            {orderState.label}
          </span>
        </dd>
      </div>
      <div className="status-fact">
        <dt>{copy.labels.facts.fulfillment}</dt>
        <dd>
          <span className={`badge badge-tone-${fTone} badge-order-${fulfillmentStatus}`}>
            <ToneIcon tone={fTone} />
            {fulfillmentStatus === "collected" && fulfillmentMethod === "pickup"
              ? copy.common.pickupCollected
              : copy.labels.fulfillment[fulfillmentStatus]}
          </span>
        </dd>
      </div>
      <div className="status-fact">
        <dt>{copy.labels.facts.payment}</dt>
        <dd>
          <span className={`badge badge-payment badge-tone-${pTone} badge-payment-${paymentStatus}`}>
            <ToneIcon tone={pTone} />
            {copy.labels.payment[paymentStatus]}
          </span>
        </dd>
      </div>
    </dl>
  );
}
