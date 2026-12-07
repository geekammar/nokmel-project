import type {
  NotificationEvent,
  NotificationIntent,
  NotificationTarget,
} from "@/db/schema";

export const NOTIFICATION_LEASE_MS = 60_000;
export const NOTIFICATION_MAX_ATTEMPTS = 8;
export const NOTIFICATION_BATCH_LIMIT = 20;
export const NOTIFICATION_SCHEDULER_LEASE_MS = 120_000;
export const NOTIFICATION_RETRY_BASE_MS = 30_000;
export const NOTIFICATION_RETRY_MAX_MS = 60 * 60_000;

export const merchantEventTypes = [
  "order.placed",
  "order.ready_for_pickup",
  "order.collected",
  "payment.transfer_review",
  "payment.verified",
] as const;

export type MerchantEventType = (typeof merchantEventTypes)[number];

export type NotificationDeliveryResult =
  | { outcome: "sent"; providerMessageId: number | null }
  | { outcome: "retry"; errorCode: string; retryAfterAt?: Date }
  | { outcome: "unknown"; errorCode: string }
  | { outcome: "terminal"; errorCode: string };

export type NotificationTransport = {
  deliverMerchant(input: {
    event: NotificationEvent;
    target: NotificationTarget;
  }): Promise<NotificationDeliveryResult>;
  deliverBuyer(input: {
    intent: NotificationIntent;
  }): Promise<NotificationDeliveryResult>;
};

export function nextRetryAt(input: {
  attempts: number;
  now: Date;
  retryAfterAt?: Date;
}): Date {
  if (input.retryAfterAt && input.retryAfterAt.getTime() > input.now.getTime()) {
    return input.retryAfterAt;
  }
  const exponent = Math.max(0, input.attempts - 1);
  const delay = Math.min(
    NOTIFICATION_RETRY_MAX_MS,
    NOTIFICATION_RETRY_BASE_MS * 2 ** exponent,
  );
  return new Date(input.now.getTime() + delay);
}

export function isRetryableEventStatus(status: string): boolean {
  return status === "pending" || status === "failed" || status === "processing";
}
