import { AppError, assertUuid } from "../identity";

export const WALLET_RECIPIENT_NAME_MAX_LENGTH = 80;
export const WALLET_INSTRUCTIONS_MAX_LENGTH = 320;
export const WALLET_EXPIRY_HOURS_MIN = 1;
export const WALLET_EXPIRY_HOURS_MAX = 168;
export const PAYMENT_SENDER_PHONE_MAX_LENGTH = 20;
export const PAYMENT_REFERENCE_MIN_LENGTH = 3;
export const PAYMENT_REFERENCE_MAX_LENGTH = 80;
export const PAYMENT_REVIEW_REASON_MIN_LENGTH = 3;
export const PAYMENT_REVIEW_REASON_MAX_LENGTH = 300;
export const PAYMENT_SUBMISSION_KEY_MAX_LENGTH = 160;
export const PAYMENT_EXPIRY_LIMIT_DEFAULT = 50;
export const PAYMENT_EXPIRY_LIMIT_MAX = 100;
export const MANUAL_PAYMENT_EVIDENCE_MAX_BYTES = 3_000_000;

const SUBMISSION_KEY_PATTERN = /^[A-Za-z0-9:_-]{1,160}$/;
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/;

export type PaymentMethodValue = "cod" | "manual_wallet";
export type PaymentReviewSource = "merchant_dashboard" | "merchant_tool";
export type PaymentDecisionValue = "verified" | "rejected";

export function assertPaymentMethod(value: unknown): PaymentMethodValue {
  if (value !== "cod" && value !== "manual_wallet") {
    throw new AppError("invalid_input", 400, { field: "paymentMethod" });
  }
  return value;
}

export function assertWalletEnabled(value: unknown): boolean {
  if (typeof value !== "boolean") {
    throw new AppError("invalid_input", 400, { field: "enabled" });
  }
  return value;
}

export function assertWalletRecipientName(value: unknown): string {
  if (typeof value !== "string") {
    throw new AppError("invalid_input", 400, { field: "recipientName" });
  }
  const name = value.trim().replace(/\s+/g, " ");
  if (name.length < 2 || name.length > WALLET_RECIPIENT_NAME_MAX_LENGTH) {
    throw new AppError("invalid_input", 400, { field: "recipientName" });
  }
  if (CONTROL_CHARACTERS.test(name)) {
    throw new AppError("invalid_input", 400, { field: "recipientName" });
  }
  return name;
}

export function assertWalletRecipientPhone(value: unknown): string {
  if (typeof value !== "string") {
    throw new AppError("invalid_input", 400, { field: "recipientPhone" });
  }
  const input = value.trim().replace(/[\s()-]/g, "");
  if (
    input.length === 0 ||
    input.length > PAYMENT_SENDER_PHONE_MAX_LENGTH ||
    !/^\+?[0-9]{8,15}$/.test(input)
  ) {
    throw new AppError("invalid_input", 400, { field: "recipientPhone" });
  }
  const digits = input.replaceAll(/[^0-9]/g, "");
  if (digits.length < 8 || digits.length > 15) {
    throw new AppError("invalid_input", 400, { field: "recipientPhone" });
  }
  return input.startsWith("+") ? `+${digits}` : digits;
}

export function assertWalletInstructions(
  value: unknown,
  field: "instructionsAr" | "instructionsEn",
): string {
  if (typeof value !== "string") {
    throw new AppError("invalid_input", 400, { field });
  }
  const text = value.replaceAll("\r\n", "\n").trim();
  if (text.length > WALLET_INSTRUCTIONS_MAX_LENGTH) {
    throw new AppError("invalid_input", 400, { field });
  }
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text)) {
    throw new AppError("invalid_input", 400, { field });
  }
  return text;
}

export function assertWalletExpiryHours(value: unknown): number {
  const parsed = typeof value === "number" ? value : Number(value);
  if (
    !Number.isInteger(parsed) ||
    parsed < WALLET_EXPIRY_HOURS_MIN ||
    parsed > WALLET_EXPIRY_HOURS_MAX
  ) {
    throw new AppError("invalid_input", 400, { field: "expiryHours" });
  }
  return parsed;
}

export function assertPaymentSettingsRevision(value: unknown): number {
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > 2_147_483_647) {
    throw new AppError("invalid_input", 400, { field: "expectedRevision" });
  }
  return parsed;
}

export function assertPaymentOperationKey(value: unknown): string {
  return assertUuid(value, "operationKey");
}

export function assertPaymentReviewSource(value: unknown): PaymentReviewSource {
  if (value !== "merchant_dashboard" && value !== "merchant_tool") {
    throw new AppError("invalid_input", 400, { field: "source" });
  }
  return value;
}

export function assertPaymentDecision(value: unknown): PaymentDecisionValue {
  if (value !== "verified" && value !== "rejected") {
    throw new AppError("invalid_input", 400, { field: "decision" });
  }
  return value;
}

export function assertPaymentReviewReason(value: unknown): string {
  if (typeof value !== "string") {
    throw new AppError("invalid_input", 400, { field: "reason" });
  }
  const reason = value.trim().replace(/\s+/g, " ");
  if (
    reason.length < PAYMENT_REVIEW_REASON_MIN_LENGTH ||
    reason.length > PAYMENT_REVIEW_REASON_MAX_LENGTH ||
    CONTROL_CHARACTERS.test(reason)
  ) {
    throw new AppError("invalid_input", 400, { field: "reason" });
  }
  return reason;
}

export function assertPaymentSenderPhone(value: unknown): string {
  if (typeof value !== "string") {
    throw new AppError("invalid_input", 400, { field: "senderPhone" });
  }
  const input = value.trim().replace(/[\s()-]/g, "");
  if (
    input.length === 0 ||
    input.length > PAYMENT_SENDER_PHONE_MAX_LENGTH ||
    !/^\+?[0-9]{8,15}$/.test(input)
  ) {
    throw new AppError("invalid_input", 400, { field: "senderPhone" });
  }
  const digits = input.replaceAll(/[^0-9]/g, "");
  if (digits.length < 8 || digits.length > 15) {
    throw new AppError("invalid_input", 400, { field: "senderPhone" });
  }
  return input.startsWith("+") ? `+${digits}` : digits;
}

export function assertPaymentReference(value: unknown): string {
  if (typeof value !== "string") {
    throw new AppError("invalid_input", 400, { field: "reference" });
  }
  const reference = value.trim().replace(/\s+/g, " ");
  if (
    reference.length < PAYMENT_REFERENCE_MIN_LENGTH ||
    reference.length > PAYMENT_REFERENCE_MAX_LENGTH ||
    !/^[\p{L}\p{N} ._/-]+$/u.test(reference)
  ) {
    throw new AppError("invalid_input", 400, { field: "reference" });
  }
  return reference;
}

export function assertPaymentSubmissionKey(value: unknown): string {
  if (
    typeof value !== "string" ||
    value.length > PAYMENT_SUBMISSION_KEY_MAX_LENGTH ||
    !SUBMISSION_KEY_PATTERN.test(value)
  ) {
    throw new AppError("invalid_input", 400, { field: "submissionKey" });
  }
  return value;
}

export function assertPaymentEvidenceId(value: unknown): string {
  return assertUuid(value, "evidenceId");
}

export function assertPaymentOrderId(value: unknown): string {
  return assertUuid(value, "orderId");
}

export function parsePaymentExpiryLimit(value: unknown): number {
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isInteger(parsed) || parsed < 1) return PAYMENT_EXPIRY_LIMIT_DEFAULT;
  return Math.min(parsed, PAYMENT_EXPIRY_LIMIT_MAX);
}
