import { randomUUID } from "node:crypto";
import { expect, test } from "vitest";
import {
  canonicalCommercialDigest,
  parseAmountMinor,
  parseCommercialCurrency,
  parseOfferPayload,
  parseOptionalAmountPair,
  parsePaymentPayload,
  parseRenewalPayload,
  parseResponsePayload,
  parseRetractionPayload,
} from "../../src/modules/merchant-discovery/commercial-validation";

const observedAt = "2026-12-10T10:00:00Z";

test("amount minor units and currency reject floats, zero, negatives, overflow and unsupported currencies", () => {
  expect(parseAmountMinor(1)).toBe(1);
  expect(parseAmountMinor(2_147_483_647)).toBe(2_147_483_647);
  for (const bad of [0, -100, 12.34, 0.1 + 0.2, Number.NaN, Number.POSITIVE_INFINITY, 2_147_483_648, "100", null]) {
    expect(() => parseAmountMinor(bad)).toThrow();
  }

  expect(parseCommercialCurrency("EGP")).toBe("EGP");
  expect(parseCommercialCurrency("SAR")).toBe("SAR");
  for (const bad of ["USD", "EUR", "egp", "", null]) {
    expect(() => parseCommercialCurrency(bad)).toThrow();
  }

  expect(parseOptionalAmountPair(undefined, undefined)).toEqual({ amountMinor: null, currency: null });
  expect(parseOptionalAmountPair(null, null)).toEqual({ amountMinor: null, currency: null });
  expect(parseOptionalAmountPair(5000, "EGP")).toEqual({ amountMinor: 5000, currency: "EGP" });
  expect(() => parseOptionalAmountPair(5000, null)).toThrow();
  expect(() => parseOptionalAmountPair(null, "SAR")).toThrow();
});

test("offer, response, payment, renewal and retraction payloads validate strictly", () => {
  const opKey = randomUUID();
  const offerId = randomUUID();

  const offer = parseOfferPayload({
    operationKey: opKey,
    amountMinor: 25000,
    currency: "EGP",
    billingInterval: "monthly",
    offerTerms: "  Founder pilot pricing  ",
    source: "founder_observed",
    observedAt,
    reference: "quote-01",
  });
  expect(offer.fields.offerTerms).toBe("Founder pilot pricing");
  expect(() => parseOfferPayload({
    operationKey: opKey,
    amountMinor: 25000,
    currency: "EGP",
    billingInterval: "monthly",
    offerTerms: "   ",
    source: "founder_observed",
    observedAt,
  })).toThrow();

  for (const badState of ["unknown", "not_asked", "paid", null]) {
    expect(() => parseResponsePayload({
      operationKey: opKey,
      offerId,
      responseState: badState,
      source: "merchant_reported",
      observedAt,
    })).toThrow();
  }
  expect(parseResponsePayload({
    operationKey: opKey,
    offerId,
    responseState: "no_response",
    source: "founder_observed",
    observedAt,
  }).fields.responseState).toBe("no_response");

  expect(() => parsePaymentPayload({
    operationKey: opKey,
    offerId,
    amountMinor: 100.5,
    currency: "SAR",
    source: "manual_record",
    observedAt,
  })).toThrow();

  // Renewal forbids one_time and allows optional amount/currency pair.
  expect(() => parseRenewalPayload({
    operationKey: opKey,
    offerId,
    billingInterval: "one_time",
    source: "founder_observed",
    observedAt,
  })).toThrow();
  expect(parseRenewalPayload({
    operationKey: opKey,
    offerId,
    billingInterval: "annual",
    source: "founder_observed",
    observedAt,
  }).fields.amountMinor).toBeNull();

  // Retraction forbids replacement facts.
  expect(() => parseRetractionPayload({
    operationKey: opKey,
    supersedesId: offerId,
    retractionReason: "Entered in error",
    amountMinor: 100,
  })).toThrow();
  expect(() => parseRetractionPayload({
    operationKey: opKey,
    supersedesId: offerId,
    retractionReason: "   ",
  })).toThrow();
});

test("canonical commercial digest binds action, profile, revision and normalized body", () => {
  const profileId = randomUUID();
  const d1 = canonicalCommercialDigest("offer", profileId, 1, { b: 2, a: 1, c: undefined });
  const d2 = canonicalCommercialDigest("offer", profileId, 1, { a: 1, b: 2, c: null });
  const d3 = canonicalCommercialDigest("payment", profileId, 1, { a: 1, b: 2, c: null });
  const d4 = canonicalCommercialDigest("offer", profileId, 2, { a: 1, b: 2, c: null });
  expect(d1).toBe(d2);
  expect(d1).not.toBe(d3);
  expect(d1).not.toBe(d4);
});
