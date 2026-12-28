import type { OrdersCopy } from "@/i18n/orders";
import { MerchantStatusBadge } from "../index";
import {
  fulfillmentMeta,
  paymentMeta,
  type OrderFulfillmentStatus,
  type OrderPaymentStatus,
} from "./order-status-meta";
import styles from "./orders.module.css";

/**
 * Independent Order State / Fulfillment Status / Payment Status facts.
 * Retains semantic marker classes (.badge-order-*, .badge-payment-*, .badge-state-*)
 * for behavioral parity while rendering Merchant V2 unified badges.
 */
export function OrderStatusFactsV2({
  needsAttention,
  hasNextAction,
  fulfillmentStatus,
  fulfillmentMethod = "delivery",
  paymentStatus,
  copy,
  testPrefix,
}: {
  needsAttention: boolean;
  hasNextAction: boolean;
  fulfillmentStatus: OrderFulfillmentStatus;
  fulfillmentMethod?: "delivery" | "pickup";
  paymentStatus: OrderPaymentStatus;
  copy: OrdersCopy;
  testPrefix?: string;
}) {
  const orderState = needsAttention
    ? { tone: "warning" as const, icon: "warning" as const, label: copy.labels.orderState.needsAction, key: "needs-action" }
    : hasNextAction
      ? { tone: "info" as const, icon: "clock" as const, label: copy.labels.orderState.inProgress, key: "in-progress" }
      : { tone: "success" as const, icon: "checkCircle" as const, label: copy.labels.orderState.noAction, key: "no-action" };
  const fMeta = fulfillmentMeta[fulfillmentStatus];
  const pMeta = paymentMeta[paymentStatus];
  const fLabel =
    fulfillmentStatus === "collected" && fulfillmentMethod === "pickup"
      ? copy.common.pickupCollected
      : copy.labels.fulfillment[fulfillmentStatus];

  return (
    <dl className={`status-facts ${styles.statusFacts}`}>
      <div className={styles.statusFact}>
        <dt className={styles.statusFactLabel}>{copy.labels.facts.order}</dt>
        <dd className={styles.statusFactValue}>
          <MerchantStatusBadge
            tone={orderState.tone}
            icon={orderState.icon}
            className={`badge badge-state-${orderState.key} ${styles.statusBadgeIsolate} ${styles[`statusTone_${orderState.tone}`]}`}
          >
            {orderState.label}
          </MerchantStatusBadge>
        </dd>
      </div>
      <div className={styles.statusFact}>
        <dt className={styles.statusFactLabel}>{copy.labels.facts.fulfillment}</dt>
        <dd className={styles.statusFactValue} data-merchant-v2={testPrefix ? `${testPrefix}-fulfillment-status` : undefined}>
          <MerchantStatusBadge
            tone={fMeta.tone}
            icon={fMeta.icon}
            className={`badge badge-order-${fulfillmentStatus} ${styles.statusBadgeIsolate} ${styles[`statusTone_${fMeta.tone}`]}`}
          >
            {fLabel}
          </MerchantStatusBadge>
        </dd>
      </div>
      <div className={styles.statusFact}>
        <dt className={styles.statusFactLabel}>{copy.labels.facts.payment}</dt>
        <dd className={styles.statusFactValue} data-merchant-v2={testPrefix ? `${testPrefix}-payment-status` : undefined}>
          <MerchantStatusBadge
            tone={pMeta.tone}
            icon={pMeta.icon}
            className={`badge badge-payment badge-payment-${paymentStatus} ${styles.statusBadgeIsolate} ${styles[`statusTone_${pMeta.tone}`]}`}
          >
            {copy.labels.payment[paymentStatus]}
          </MerchantStatusBadge>
        </dd>
      </div>
    </dl>
  );
}
