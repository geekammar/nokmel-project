import type { Order } from "@/db/schema";
import { AppError } from "../identity";

export type OrderFulfillmentStatus = Order["fulfillmentStatus"];
export type OrderPaymentStatus = Order["paymentStatus"];
export type OrderFulfillmentMethod = Order["fulfillmentMethod"];
export type OrderCommandName =
  | "accept"
  | "prepare"
  | "ready_for_pickup"
  | "ship"
  | "deliver"
  | "collect"
  | "cancel"
  | "correct_address"
  | "fail_delivery"
  | "cod_follow_up"
  | "return_stock";

export type OrderNextActionKind =
  | "accept"
  | "prepare"
  | "ready_for_pickup"
  | "ship"
  | "retry_delivery"
  | "deliver"
  | "collect"
  | "review_transfer";

export type OrderNextActionReason =
  | "awaiting_acceptance"
  | "awaiting_preparation"
  | "awaiting_pickup_ready"
  | "pickup_ready"
  | "awaiting_shipment"
  | "delivery_in_progress"
  | "delivery_failed"
  | "cod_pending"
  | "awaiting_transfer"
  | "transfer_under_review"
  | "payment_rejected"
  | "payment_expired"
  | "refund_due"
  | "late_transfer_exception"
  | "completed"
  | "wallet_completed"
  | "cancelled"
  | "returned";

type PaymentContext = {
  paymentMethod: Order["paymentMethod"];
  paymentStatus: OrderPaymentStatus;
  paymentException?: boolean;
};

export type OrderNextAction = {
  action: OrderNextActionKind | null;
  reason: OrderNextActionReason;
  needsAttention: boolean;
};

type Transition = {
  from: readonly OrderFulfillmentStatus[];
  to: OrderFulfillmentStatus | null;
  paymentTo: OrderPaymentStatus | null;
};

export const orderCommandTransitions: Record<OrderCommandName, Transition> = {
  accept: { from: ["pending"], to: "accepted", paymentTo: null },
  prepare: { from: ["accepted"], to: "preparing", paymentTo: null },
  ready_for_pickup: { from: [], to: null, paymentTo: null },
  ship: { from: ["preparing", "delivery_failed"], to: "shipped", paymentTo: null },
  deliver: { from: ["shipped"], to: "delivered", paymentTo: null },
  collect: { from: ["delivered"], to: "collected", paymentTo: "cod_collected" },
  cancel: {
    from: ["pending", "accepted", "preparing"],
    to: "cancelled",
    paymentTo: "cod_cancelled",
  },
  correct_address: {
    from: ["pending", "accepted", "preparing"],
    to: null,
    paymentTo: null,
  },
  fail_delivery: { from: ["shipped"], to: "delivery_failed", paymentTo: null },
  cod_follow_up: {
    from: ["delivery_failed", "delivered"],
    to: null,
    paymentTo: null,
  },
  return_stock: {
    from: ["shipped", "delivery_failed", "delivered"],
    to: "returned",
    paymentTo: "cod_cancelled",
  },
};

const pickupOrderCommandTransitions: Record<OrderCommandName, Transition> = {
  accept: { from: ["pending"], to: "accepted", paymentTo: null },
  prepare: { from: ["accepted"], to: "preparing", paymentTo: null },
  ready_for_pickup: {
    from: ["preparing"],
    to: "ready_for_pickup",
    paymentTo: null,
  },
  ship: { from: [], to: null, paymentTo: null },
  deliver: { from: [], to: null, paymentTo: null },
  collect: { from: ["ready_for_pickup"], to: "collected", paymentTo: null },
  cancel: {
    from: ["pending", "accepted", "preparing", "ready_for_pickup"],
    to: "cancelled",
    paymentTo: null,
  },
  correct_address: { from: [], to: null, paymentTo: null },
  fail_delivery: { from: [], to: null, paymentTo: null },
  cod_follow_up: { from: [], to: null, paymentTo: null },
  return_stock: { from: [], to: null, paymentTo: null },
};

export function transitionsFor(method: OrderFulfillmentMethod): Record<OrderCommandName, Transition> {
  return method === "pickup" ? pickupOrderCommandTransitions : orderCommandTransitions;
}

function fulfillmentNextAction(
  fulfillmentStatus: OrderFulfillmentStatus,
  method: OrderFulfillmentMethod,
): OrderNextAction {
  if (method === "pickup") {
    switch (fulfillmentStatus) {
      case "pending":
        return { action: "accept", reason: "awaiting_acceptance", needsAttention: true };
      case "accepted":
        return { action: "prepare", reason: "awaiting_preparation", needsAttention: false };
      case "preparing":
        return { action: "ready_for_pickup", reason: "awaiting_pickup_ready", needsAttention: false };
      case "ready_for_pickup":
        return { action: "collect", reason: "pickup_ready", needsAttention: true };
      case "collected":
        return { action: null, reason: "completed", needsAttention: false };
      case "cancelled":
        return { action: null, reason: "cancelled", needsAttention: false };
      case "returned":
        return { action: null, reason: "returned", needsAttention: false };
      case "shipped":
      case "delivered":
      case "delivery_failed":
        return { action: null, reason: "completed", needsAttention: false };
    }
  }
  switch (fulfillmentStatus) {
    case "pending":
      return { action: "accept", reason: "awaiting_acceptance", needsAttention: true };
    case "accepted":
      return { action: "prepare", reason: "awaiting_preparation", needsAttention: false };
    case "preparing":
      return { action: "ship", reason: "awaiting_shipment", needsAttention: false };
    case "shipped":
      return { action: "deliver", reason: "delivery_in_progress", needsAttention: false };
    case "delivery_failed":
      return { action: "retry_delivery", reason: "delivery_failed", needsAttention: true };
    case "delivered":
      return { action: "collect", reason: "cod_pending", needsAttention: true };
    case "collected":
      return { action: null, reason: "completed", needsAttention: false };
    case "cancelled":
      return { action: null, reason: "cancelled", needsAttention: false };
    case "returned":
      return { action: null, reason: "returned", needsAttention: false };
    case "ready_for_pickup":
      return { action: null, reason: "completed", needsAttention: false };
  }
}

export function nextOrderAction(
  fulfillmentStatus: OrderFulfillmentStatus,
  payment?: PaymentContext,
  method: OrderFulfillmentMethod = "delivery",
): OrderNextAction {
  if (payment?.paymentException) {
    return {
      action: "review_transfer",
      reason: "late_transfer_exception",
      needsAttention: true,
    };
  }
  if (payment?.paymentMethod === "manual_wallet") {
    if (payment.paymentStatus === "wallet_under_review") {
      return {
        action: "review_transfer",
        reason: "transfer_under_review",
        needsAttention: true,
      };
    }
    if (payment.paymentStatus === "wallet_rejected") {
      return { action: null, reason: "payment_rejected", needsAttention: false };
    }
    if (payment.paymentStatus === "wallet_expired") {
      return { action: null, reason: "payment_expired", needsAttention: false };
    }
    if (payment.paymentStatus === "wallet_cancelled") {
      return { action: null, reason: "cancelled", needsAttention: false };
    }
    if (payment.paymentStatus === "wallet_refund_due") {
      return { action: null, reason: "refund_due", needsAttention: true };
    }
    if (payment.paymentStatus === "wallet_awaiting_proof") {
      if (fulfillmentStatus === "preparing" || fulfillmentStatus === "ready_for_pickup") {
        return { action: null, reason: "awaiting_transfer", needsAttention: false };
      }
      if (
        fulfillmentStatus === "shipped" ||
        fulfillmentStatus === "delivered" ||
        fulfillmentStatus === "collected"
      ) {
        return { action: null, reason: "awaiting_transfer", needsAttention: true };
      }
    }
    if (payment.paymentStatus === "wallet_verified") {
      if (
        fulfillmentStatus === "delivered" ||
        fulfillmentStatus === "collected"
      ) {
        return { action: null, reason: "wallet_completed", needsAttention: false };
      }
    }
  }
  return fulfillmentNextAction(fulfillmentStatus, method);
}

export function availableOrderCommands(
  fulfillmentStatus: OrderFulfillmentStatus,
  payment?: Pick<Order, "paymentMethod" | "paymentStatus">,
  method: OrderFulfillmentMethod = "delivery",
): OrderCommandName[] {
  const transitions = transitionsFor(method);
  return (Object.keys(transitions) as OrderCommandName[]).filter((command) => {
    if (!transitions[command].from.includes(fulfillmentStatus)) return false;
    if (
      payment?.paymentMethod === "manual_wallet" &&
      payment.paymentStatus !== "wallet_verified" &&
      (command === "ship" || command === "ready_for_pickup")
    ) {
      return false;
    }
    if (
      payment?.paymentMethod === "manual_wallet" &&
      (payment.paymentStatus === "wallet_under_review" ||
        payment.paymentStatus === "wallet_verified" ||
        payment.paymentStatus === "wallet_refund_due") &&
      command === "cancel"
    ) {
      return false;
    }
    if (payment && command === "collect") {
      if (method === "pickup") {
        if (payment.paymentMethod !== "manual_wallet" ||
            payment.paymentStatus !== "wallet_verified") {
          return false;
        }
      } else if (payment.paymentMethod !== "cod" ||
                 payment.paymentStatus !== "cod_pending") {
        return false;
      }
    }
    if (payment && command === "cod_follow_up" &&
        (payment.paymentMethod !== "cod" || payment.paymentStatus !== "cod_pending")) {
      return false;
    }
    if (payment?.paymentMethod === "manual_wallet" && command === "return_stock" &&
        payment.paymentStatus !== "wallet_verified") {
      return false;
    }
    return true;
  });
}

export function assertOrderTransition(
  command: OrderCommandName,
  current: OrderFulfillmentStatus,
  method: OrderFulfillmentMethod = "delivery",
): Transition {
  const transition = transitionsFor(method)[command];
  if (!transition.from.includes(current)) {
    throw new AppError("order_state_invalid", 409);
  }
  return transition;
}
