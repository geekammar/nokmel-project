import type { ConversationsCopy } from "@/i18n/conversations";
import type {
  ConversationStatus,
  DeliveryFailure,
  DeliveryStatus,
  SenderRole,
} from "./conversation-types";
import { ToneIcon } from "./order-status";

type Tone = "success" | "warning" | "error" | "info" | "neutral" | "progress";

const conversationTone: Record<ConversationStatus, Tone> = {
  waiting_for_merchant: "warning",
  waiting_for_buyer: "info",
  closed: "neutral",
};

const deliveryTone: Record<DeliveryStatus, Tone> = {
  pending: "progress",
  claimed: "progress",
  sent: "success",
  failed: "error",
  unknown: "warning",
};

export function ConversationStateBadge({
  status,
  copy,
}: {
  status: ConversationStatus;
  copy: ConversationsCopy;
}) {
  return (
    <span className={`badge badge-tone-${conversationTone[status]}`}>
      <ToneIcon tone={conversationTone[status]} />
      {copy.status[status]}
    </span>
  );
}

export function DeliveryBadge({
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
  const label = status === "failed"
    ? failure ? `${copy.delivery.failed}: ${copy.delivery.failure[failure]}` : copy.delivery.failed
    : status === "unknown"
      ? copy.delivery.unknown
      : status === "sent"
        ? copy.delivery.sent
        : copy.delivery.pending;
  const tone = deliveryTone[status];
  return (
    <span
      className={`badge badge-tone-${tone} delivery-badge delivery-${status}`}
      title={status === "sent" ? copy.delivery.sentHint : status === "unknown" ? copy.delivery.unknownHint : undefined}
    >
      <ToneIcon tone={tone} />
      <span>
        {recipientRole === "buyer" ? copy.delivery.toBuyer : copy.delivery.toMerchant}
        {" · "}
        {label}
      </span>
    </span>
  );
}
