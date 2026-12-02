import type { Order } from "@/db/schema";
import { AppError } from "../identity";
import type { PaymentMethodValue } from "./validation";

export type PaymentStatus = Order["paymentStatus"];
export type PaymentMethod = Order["paymentMethod"];
export type FulfillmentStatus = Order["fulfillmentStatus"];

export const MANUAL_WALLET_METHOD: PaymentMethod = "manual_wallet";

export const manualPaymentUnpaidStatuses: readonly PaymentStatus[] = [
  "wallet_awaiting_proof",
  "wallet_under_review",
];

export const manualPaymentLateStatuses: readonly PaymentStatus[] = [
  "wallet_rejected",
  "wallet_expired",
  "wallet_cancelled",
];

export type ManualPaymentOrderState = Pick<
  Order,
  "paymentMethod" | "paymentStatus" | "fulfillmentStatus"
>;

export function isManualWalletPayment(
  value: Pick<Order, "paymentMethod">,
): boolean {
  return value.paymentMethod === MANUAL_WALLET_METHOD;
}

export function initialPaymentStatus(method: PaymentMethodValue): PaymentStatus {
  return method === "manual_wallet" ? "wallet_awaiting_proof" : "cod_pending";
}

export function assertPaymentAllowsShipment(order: ManualPaymentOrderState): void {
  if (!isManualWalletPayment(order)) return;
  if (order.paymentStatus !== "wallet_verified") {
    throw new AppError("payment_verification_required", 409);
  }
}

export function assertPaymentReviewable(
  order: ManualPaymentOrderState,
  late: boolean,
): void {
  if (late) {
    if (!manualPaymentLateStatuses.includes(order.paymentStatus)) {
      throw new AppError("payment_not_reviewable", 409);
    }
    return;
  }
  if (order.paymentStatus !== "wallet_under_review") {
    throw new AppError("payment_not_reviewable", 409);
  }
}

export function assertManualPaymentCanStart(
  order: ManualPaymentOrderState,
): "normal" | "late" {
  if (order.paymentMethod !== MANUAL_WALLET_METHOD) {
    throw new AppError("payment_method_unavailable", 409);
  }
  if (order.paymentStatus === "wallet_awaiting_proof") return "normal";
  if (manualPaymentLateStatuses.includes(order.paymentStatus)) return "late";
  if (order.paymentStatus === "wallet_under_review") {
    throw new AppError("payment_already_submitted", 409);
  }
  if (order.paymentStatus === "wallet_verified") {
    throw new AppError("payment_already_verified", 409);
  }
  throw new AppError("payment_not_allowed", 409);
}

export function assertManualPaymentCanCancel(order: ManualPaymentOrderState): void {
  if (order.paymentMethod !== MANUAL_WALLET_METHOD) return;
  if (order.paymentStatus === "wallet_under_review") {
    throw new AppError("payment_review_required", 409);
  }
  if (
    order.paymentStatus === "wallet_verified" ||
    order.paymentStatus === "wallet_refund_due"
  ) {
    throw new AppError("payment_verified_cancel_not_allowed", 409);
  }
}

