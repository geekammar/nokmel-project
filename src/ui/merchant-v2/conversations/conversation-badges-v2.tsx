import type { ConversationsCopy } from "@/i18n/conversations";
import type {
  ConversationStatus,
  DeliveryFailure,
  DeliveryStatus,
  EndpointStatus,
  SenderRole,
} from "@/ui/conversation-types";
import { MerchantStatusBadge, type MerchantIconName, type StatusTone } from "../index";
import styles from "./conversations.module.css";

const conversationMeta: Record<ConversationStatus, { tone: StatusTone; icon: MerchantIconName }> = {
  waiting_for_merchant: { tone: "warning", icon: "warning" },
  waiting_for_buyer: { tone: "info", icon: "clock" },
  closed: { tone: "neutral", icon: "lock" },
};

const deliveryMeta: Record<DeliveryStatus, { tone: StatusTone; icon: MerchantIconName }> = {
  pending: { tone: "info", icon: "clock" },
  claimed: { tone: "info", icon: "clock" },
  sent: { tone: "success", icon: "checkCircle" },
  failed: { tone: "error", icon: "error" },
  unknown: { tone: "warning", icon: "warning" },
};

const endpointMeta: Record<EndpointStatus, { tone: StatusTone; icon: MerchantIconName }> = {
  ready: { tone: "success", icon: "checkCircle" },
  disabled: { tone: "neutral", icon: "pauseCircle" },
  not_configured: { tone: "warning", icon: "warning" },
  inactive: { tone: "warning", icon: "warning" },
  revoked: { tone: "warning", icon: "lock" },
  stale: { tone: "warning", icon: "clock" },
  unpaired: { tone: "warning", icon: "unlink" },
  untested: { tone: "warning", icon: "info" },
  fallback_off: { tone: "warning", icon: "pauseCircle" },
  unavailable: { tone: "error", icon: "error" },
};

export function ConversationStateBadgeV2({
  status,
  copy,
}: {
  status: ConversationStatus;
  copy: ConversationsCopy;
}) {
  const meta = conversationMeta[status];
  return (
    <MerchantStatusBadge
      tone={meta.tone}
      icon={meta.icon}
      className={`badge ${styles.badgeIsolate} ${styles[`tone_${meta.tone}`]}`}
    >
      {copy.status[status]}
    </MerchantStatusBadge>
  );
}

export function DeliveryBadgeV2({
  status,
  failure,
  recipientRole,
  copy,
}: {
  status: DeliveryStatus;
  failure: DeliveryFailure | null;
  recipientRole: SenderRole;
  copy: ConversationsCopy;
}) {
  const label =
    status === "failed"
      ? failure
        ? `${copy.delivery.failed}: ${copy.delivery.failure[failure]}`
        : copy.delivery.failed
      : status === "unknown"
        ? copy.delivery.unknown
        : status === "sent"
          ? copy.delivery.sent
          : copy.delivery.pending;
  const meta = deliveryMeta[status];
  return (
    <span
      title={status === "sent" ? copy.delivery.sentHint : status === "unknown" ? copy.delivery.unknownHint : undefined}
      style={{ display: "inline-flex", maxInlineSize: "100%" }}
    >
      <MerchantStatusBadge
        tone={meta.tone}
        icon={meta.icon}
        className={`badge delivery-badge delivery-${status} ${styles.badgeIsolate} ${styles[`tone_${meta.tone}`]}`}
      >
        {recipientRole === "buyer" ? copy.delivery.toBuyer : copy.delivery.toMerchant}
        {" · "}
        {label}
      </MerchantStatusBadge>
    </span>
  );
}

export function EndpointBadgeV2({
  status,
  copy,
}: {
  status: EndpointStatus;
  copy: ConversationsCopy;
}) {
  const meta = endpointMeta[status];
  return (
    <MerchantStatusBadge
      tone={meta.tone}
      icon={meta.icon}
      className={`badge ${styles.badgeIsolate} ${styles[`tone_${meta.tone}`]}`}
    >
      {copy.readiness.status[status]}
    </MerchantStatusBadge>
  );
}
