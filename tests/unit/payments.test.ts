import { expect, test } from "vitest";
import {
  assertManualPaymentCanCancel,
  assertPaymentAllowsShipment,
  assertPaymentDecision,
  assertPaymentReference,
  assertPaymentSenderPhone,
  assertPaymentSubmissionKey,
  assertWalletEnabled,
  assertWalletExpiryHours,
  assertWalletInstructions,
  assertWalletRecipientName,
  assertWalletRecipientPhone,
  initialPaymentStatus,
  parsePaymentExpiryLimit,
} from "../../src/modules/payments";
import { paymentsCopy } from "../../src/i18n/payments";

function shape(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(shape);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, entry]) => [key, shape(entry)]),
    );
  }
  return typeof value;
}

test("validates manual wallet configuration and transfer proof input", () => {
  expect(assertWalletEnabled(true)).toBe(true);
  expect(() => assertWalletEnabled("yes")).toThrow();
  expect(assertWalletRecipientName("  Nokmel  Wallet ")).toBe("Nokmel Wallet");
  expect(() => assertWalletRecipientName("")).toThrow();
  expect(assertWalletRecipientPhone("+20 100 000 0000")).toBe("+201000000000");
  expect(() => assertWalletRecipientPhone("call me")).toThrow();
  expect(assertWalletInstructions(" Send proof ", "instructionsEn")).toBe("Send proof");
  expect(() => assertWalletInstructions("x".repeat(321), "instructionsEn")).toThrow();
  expect(assertWalletExpiryHours(24)).toBe(24);
  expect(() => assertWalletExpiryHours(0)).toThrow();
  expect(() => assertWalletExpiryHours(169)).toThrow();
  expect(assertPaymentSenderPhone("011 0000 0001")).toBe("01100000001");
  expect(() => assertPaymentSenderPhone("123")).toThrow();
  expect(assertPaymentReference(" VF- 9988 ")).toBe("VF- 9988");
  expect(() => assertPaymentReference("bad\u0000ref")).toThrow();
  expect(assertPaymentSubmissionKey("t:11111111-1111-4111-8111-111111111111:10")).toContain(":");
  expect(() => assertPaymentSubmissionKey("bad key")).toThrow();
  expect(assertPaymentDecision("verified")).toBe("verified");
  expect(() => assertPaymentDecision("paid")).toThrow();
  expect(parsePaymentExpiryLimit(0)).toBe(50);
  expect(parsePaymentExpiryLimit(5)).toBe(5);
  expect(parsePaymentExpiryLimit(500)).toBe(100);
});

test("manual payment state gates shipping, cancellation and new orders", () => {
  expect(initialPaymentStatus("cod")).toBe("cod_pending");
  expect(initialPaymentStatus("manual_wallet")).toBe("wallet_awaiting_proof");
  expect(() =>
    assertPaymentAllowsShipment({
      paymentMethod: "manual_wallet",
      paymentStatus: "wallet_under_review",
      fulfillmentStatus: "preparing",
    }),
  ).toThrow();
  expect(() =>
    assertPaymentAllowsShipment({
      paymentMethod: "manual_wallet",
      paymentStatus: "wallet_verified",
      fulfillmentStatus: "preparing",
    }),
  ).not.toThrow();
  expect(() =>
    assertPaymentAllowsShipment({
      paymentMethod: "cod",
      paymentStatus: "cod_pending",
      fulfillmentStatus: "preparing",
    }),
  ).not.toThrow();
  expect(() =>
    assertManualPaymentCanCancel({
      paymentMethod: "manual_wallet",
      paymentStatus: "wallet_verified",
      fulfillmentStatus: "preparing",
    }),
  ).toThrow();
  expect(() =>
    assertManualPaymentCanCancel({
      paymentMethod: "manual_wallet",
      paymentStatus: "wallet_under_review",
      fulfillmentStatus: "preparing",
    }),
  ).toThrow();
  expect(() =>
    assertManualPaymentCanCancel({
      paymentMethod: "manual_wallet",
      paymentStatus: "wallet_awaiting_proof",
      fulfillmentStatus: "preparing",
    }),
  ).not.toThrow();
});

test("Arabic and English manual payment copy stay structurally identical", () => {
  expect(shape(paymentsCopy.ar)).toEqual(shape(paymentsCopy.en));
});
