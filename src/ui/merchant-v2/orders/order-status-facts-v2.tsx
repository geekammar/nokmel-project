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
  compact = false,
}: {
  needsAttention: boolean;
  hasNextAction: boolean;
  fulfillmentStatus: OrderFulfillmentStatus;
  fulfillmentMethod?: "delivery" | "pickup";
  paymentStatus: OrderPaymentStatus;
  copy: OrdersCopy;
  testPrefix?: string;
  compact?: boolean;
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

  const dtClass = compact ? styles.srOnly : styles.statusFactLabel;
  return (
    <dl className={`status-facts ${compact ? styles.statusFactsCompact : styles.statusFacts}`}>
      <div className={compact ? styles.statusFactInline : styles.statusFact}>
        <dt className={dtClass}>{copy.labels.facts.order}</dt>
        <dd className={styles.statusFactValue}>
          <MerchantStatusBadge
            tone={orderState.tone}
            icon={orderState.icon}
            className={`badge badge-state-${orderState.key} ${styles.statusBadgeIsolate} ${compact ? styles.statusBadgeCompact : ""} ${styles[`statusTone_${orderState.tone}`]}`}
          >
            {orderState.label}
          </MerchantStatusBadge>
        </dd>
      </div>
      <div className={compact ? styles.statusFactInline : styles.statusFact}>
        <dt className={dtClass}>{copy.labels.facts.fulfillment}</dt>
        <dd className={styles.statusFactValue} data-merchant-v2={testPrefix ? `${testPrefix}-fulfillment-status` : undefined}>
          <MerchantStatusBadge
            tone={fMeta.tone}
            icon={fMeta.icon}
            className={`badge badge-order-${fulfillmentStatus} ${styles.statusBadgeIsolate} ${compact ? styles.statusBadgeCompact : ""} ${styles[`statusTone_${fMeta.tone}`]}`}
          >
            {fLabel}
          </MerchantStatusBadge>
        </dd>
      </div>
      <div className={compact ? styles.statusFactInline : styles.statusFact}>
        <dt className={dtClass}>{copy.labels.facts.payment}</dt>
        <dd className={styles.statusFactValue} data-merchant-v2={testPrefix ? `${testPrefix}-payment-status` : undefined}>
          <MerchantStatusBadge
            tone={pMeta.tone}
            icon={pMeta.icon}
            className={`badge badge-payment badge-payment-${paymentStatus} ${styles.statusBadgeIsolate} ${compact ? styles.statusBadgeCompact : ""} ${styles[`statusTone_${pMeta.tone}`]}`}
          >
            {copy.labels.payment[paymentStatus]}
          </MerchantStatusBadge>
        </dd>
      </div>
    </dl>
  );
}
