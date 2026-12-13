import { randomUUID } from "node:crypto";
import { expect, test } from "vitest";
import { assertEvidencePlainText } from "../../src/modules/merchant-discovery/evidence-support";
import {
  canonicalCommercialDigest,
  parseAmountMinor,
  parseCommercialCurrency,
  parseCorrectionEnvelope,
  parseCorrectionForType,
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

test("commercial parsers stay replay-compatible: legacy link text parses structurally and is normalized", () => {
  const opKey = randomUUID();
  const offerId = randomUUID();

  // Text accepted under the pre-Q3 parser (external links, contact addresses)
  // must still parse so a stored operation digest can be reproduced exactly.
  const legacyOffer = parseOfferPayload({
    operationKey: opKey,
    amountMinor: 15000,
    currency: "EGP",
    billingInterval: "monthly",
    offerTerms: "  Terms at https://example.com/file.pdf  ",
    notes: "Contact owner@example.com directly",
    source: "founder_observed",
    observedAt,
  });
  expect(legacyOffer.fields.offerTerms).toBe("Terms at https://example.com/file.pdf");
  expect(legacyOffer.fields.notes).toBe("Contact owner@example.com directly");

  const legacyEnvelope = parseCorrectionEnvelope({
    operationKey: opKey,
    supersedesId: offerId,
    source: "founder_observed",
    observedAt,
    offerTerms: "Amended at www.example.com/terms",
    notes: "Reach support@example.com",
  });
  expect(legacyEnvelope.input.offerTerms).toBe("Amended at www.example.com/terms");
  expect(legacyEnvelope.common.notes).toBe("Reach support@example.com");

  const legacyRetraction = parseRetractionPayload({
    operationKey: opKey,
    supersedesId: offerId,
    retractionReason: "  See https://example.com/audit for details  ",
  });
  expect(legacyRetraction.retractionReason).toBe("See https://example.com/audit for details");
});

test("assertEvidencePlainText rejects external links, opaque schemes and contact addresses in new-write text", () => {
  const disallowed = [
    "https://example.com/file.pdf",
    "http://example.com",
    "www.example.com",
    "ftp://files.example.com/a",
    "javascript:alert(1)",
    "data:text/plain;base64,YQ==",
    "mailto:owner@example.com",
    "tel:+201000000000",
    "Contact owner@example.com directly",
  ];
  for (const bad of disallowed) {
    expect(() => assertEvidencePlainText(bad, "notes")).toThrow();
    expect(() => assertEvidencePlainText(bad, "offerTerms")).toThrow();
    expect(() => assertEvidencePlainText(bad, "retractionReason")).toThrow();
  }

  // Valid Arabic and English free text keeps passing.
  expect(assertEvidencePlainText("خطة تجريبية شهرية — 150 ج.م (Store #42)", "offerTerms")).toBeUndefined();
  expect(assertEvidencePlainText("تمت مناقشة الشروط شفهياً في القاهرة", "notes")).toBeUndefined();
  expect(assertEvidencePlainText("Pilot terms agreed on site, 2% commission", "offerTerms")).toBeUndefined();
  expect(assertEvidencePlainText("Entered for the wrong merchant", "retractionReason")).toBeUndefined();
});

test("commercial parsers validate structure, normalize text and keep null notes optional", () => {
  const opKey = randomUUID();
  const offerId = randomUUID();

  const validOffer = parseOfferPayload({
    operationKey: opKey,
    amountMinor: 15000,
    currency: "EGP",
    billingInterval: "monthly",
    offerTerms: "خطة تجريبية شهرية — 150 ج.م (Store #42)",
    notes: "تمت مناقشة الشروط شفهياً في القاهرة",
    source: "founder_observed",
    observedAt,
  });
  expect(validOffer.fields.notes).toBe("تمت مناقشة الشروط شفهياً في القاهرة");

  const validNullNotes = parseOfferPayload({
    operationKey: opKey,
    amountMinor: 15000,
    currency: "EGP",
    billingInterval: "monthly",
    offerTerms: "Pilot terms",
    notes: null,
    source: "founder_observed",
    observedAt,
  });
  expect(validNullNotes.fields.notes).toBeNull();

  for (const bad of ["   ", "\u0000", "x".repeat(1001)]) {
    expect(() => parseOfferPayload({
      operationKey: opKey,
      amountMinor: 15000,
      currency: "EGP",
      billingInterval: "monthly",
      offerTerms: "Valid terms",
      notes: bad,
      source: "founder_observed",
      observedAt,
    })).toThrow();
  }

  const envelope = parseCorrectionEnvelope({
    operationKey: opKey,
    supersedesId: offerId,
    source: "founder_observed",
    observedAt,
    amountMinor: 20000,
    currency: "EGP",
    billingInterval: "monthly",
    offerTerms: "Corrected pilot terms — شروط محدثة",
    notes: "Correction note without links",
  });
  const corrected = parseCorrectionForType("offer", envelope.input, envelope.common);
  expect(corrected.recordType).toBe("offer");
  if (corrected.recordType === "offer") {
    expect(corrected.offerTerms).toBe("Corrected pilot terms — شروط محدثة");
    expect(corrected.notes).toBe("Correction note without links");
  }
});
