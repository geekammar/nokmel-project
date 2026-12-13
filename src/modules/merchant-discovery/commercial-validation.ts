import "server-only";

import { createHash } from "node:crypto";
import {
  commercialCurrency,
  commercialEvidenceType,
  commercialInterval,
  commercialResponse,
  discoveryEvidenceSource,
} from "@/db/schema";
import { assertUuid } from "@/modules/identity";
import {
  allowFields,
  discoveryEnum,
  discoveryInstant,
  discoveryInt,
  discoveryObject,
  discoveryReference,
  discoveryText,
  invalid,
} from "./validation";

export type CommercialRecordType = (typeof commercialEvidenceType.enumValues)[number];
export type CommercialCurrency = (typeof commercialCurrency.enumValues)[number];
export type CommercialInterval = (typeof commercialInterval.enumValues)[number];
export type RenewalInterval = Exclude<CommercialInterval, "one_time">;
export type CommercialResponseState = (typeof commercialResponse.enumValues)[number];
export type CommercialEvidenceSource = (typeof discoveryEvidenceSource.enumValues)[number];

const renewalIntervals = ["monthly", "annual"] as const;
const MAX_AMOUNT_MINOR = 2_147_483_647;
const commonInputFields = ["operationKey", "expectedRevision"] as const;
const commonEvidenceFields = ["source", "observedAt", "reference", "notes"] as const;

export type ParsedCommonEvidence = {
  source: CommercialEvidenceSource;
  observedAt: string;
  reference: string | null;
  notes: string | null;
};

export type ParsedOfferInput = ParsedCommonEvidence & {
  recordType: "offer";
  amountMinor: number;
  currency: CommercialCurrency;
  billingInterval: CommercialInterval;
  offerTerms: string;
};

export type ParsedResponseInput = ParsedCommonEvidence & {
  recordType: "response";
  offerId: string;
  responseState: CommercialResponseState;
};

export type ParsedPaymentInput = ParsedCommonEvidence & {
  recordType: "payment";
  offerId: string;
  amountMinor: number;
  currency: CommercialCurrency;
};

export type ParsedRenewalInput = ParsedCommonEvidence & {
  recordType: "renewal";
  offerId: string;
  billingInterval: RenewalInterval;
  amountMinor: number | null;
  currency: CommercialCurrency | null;
};

export type ParsedCorrectionValues =
  | Omit<ParsedOfferInput, "recordType"> & { recordType: "offer" }
  | Omit<ParsedResponseInput, "recordType" | "offerId"> & { recordType: "response" }
  | Omit<ParsedPaymentInput, "recordType" | "offerId"> & { recordType: "payment" }
  | Omit<ParsedRenewalInput, "recordType" | "offerId"> & { recordType: "renewal" };

/**
 * These parsers are intentionally replay-compatible: they perform the same
 * structural validation and canonical normalization as the pre-Q3 parsers so
 * an identical historical request always produces the same operation digest.
 * The stricter plain-text content policy (no external links, opaque schemes
 * or contact addresses) is applied separately to new writes only, inside
 * executeCommercialWrite after the stored operation digest is verified.
 */

export function parseExpectedRevision(value: unknown): number | undefined {
  return value === undefined ? undefined : discoveryInt(value, "expectedRevision", 0, MAX_AMOUNT_MINOR);
}

export function parseAmountMinor(value: unknown): number {
  return discoveryInt(value, "amountMinor", 1, MAX_AMOUNT_MINOR);
}

export function parseCommercialCurrency(value: unknown): CommercialCurrency {
  return discoveryEnum(value, "currency", commercialCurrency.enumValues);
}

export function parseOptionalAmountPair(
  amountValue: unknown,
  currencyValue: unknown,
): { amountMinor: number | null; currency: CommercialCurrency | null } {
  const hasAmount = amountValue !== undefined && amountValue !== null;
  const hasCurrency = currencyValue !== undefined && currencyValue !== null;
  if (!hasAmount && !hasCurrency) {
    return { amountMinor: null, currency: null };
  }
  if (!hasAmount) invalid("amountMinor");
  if (!hasCurrency) invalid("currency");
  return {
    amountMinor: parseAmountMinor(amountValue),
    currency: parseCommercialCurrency(currencyValue),
  };
}

function parseCommonEvidence(input: Record<string, unknown>): ParsedCommonEvidence {
  const source = discoveryEnum(input.source, "source", discoveryEvidenceSource.enumValues);
  const observedAt = discoveryInstant(input.observedAt, "observedAt");
  const reference = input.reference === undefined || input.reference === null
    ? null
    : discoveryReference(input.reference, "reference");
  const notes = input.notes === undefined || input.notes === null
    ? null
    : discoveryText(input.notes, "notes", 1000);
  return { source, observedAt, reference, notes };
}

export function parseOfferPayload(payload: unknown) {
  const input = discoveryObject(payload);
  allowFields(input, [
    ...commonInputFields, ...commonEvidenceFields,
    "amountMinor", "currency", "billingInterval", "offerTerms",
  ]);
  const operationKey = assertUuid(input.operationKey, "operationKey");
  const expectedRevision = parseExpectedRevision(input.expectedRevision);
  const common = parseCommonEvidence(input);
  const amountMinor = parseAmountMinor(input.amountMinor);
  const currency = parseCommercialCurrency(input.currency);
  const billingInterval = discoveryEnum(input.billingInterval, "billingInterval", commercialInterval.enumValues);
  const offerTerms = discoveryText(input.offerTerms, "offerTerms", 1000);
  const fields: ParsedOfferInput = {
    recordType: "offer",
    amountMinor,
    currency,
    billingInterval,
    offerTerms,
    ...common,
  };
  return { operationKey, expectedRevision, fields };
}

export function parseResponsePayload(payload: unknown) {
  const input = discoveryObject(payload);
  allowFields(input, [...commonInputFields, ...commonEvidenceFields, "offerId", "responseState"]);
  const operationKey = assertUuid(input.operationKey, "operationKey");
  const expectedRevision = parseExpectedRevision(input.expectedRevision);
  const offerId = assertUuid(input.offerId, "offerId");
  const responseState = discoveryEnum(input.responseState, "responseState", commercialResponse.enumValues);
  const common = parseCommonEvidence(input);
  const fields: ParsedResponseInput = {
    recordType: "response",
    offerId,
    responseState,
    ...common,
  };
  return { operationKey, expectedRevision, fields };
}

export function parsePaymentPayload(payload: unknown) {
  const input = discoveryObject(payload);
  allowFields(input, [...commonInputFields, ...commonEvidenceFields, "offerId", "amountMinor", "currency"]);
  const operationKey = assertUuid(input.operationKey, "operationKey");
  const expectedRevision = parseExpectedRevision(input.expectedRevision);
  const offerId = assertUuid(input.offerId, "offerId");
  const amountMinor = parseAmountMinor(input.amountMinor);
  const currency = parseCommercialCurrency(input.currency);
  const common = parseCommonEvidence(input);
  const fields: ParsedPaymentInput = {
    recordType: "payment",
    offerId,
    amountMinor,
    currency,
    ...common,
  };
  return { operationKey, expectedRevision, fields };
}

export function parseRenewalPayload(payload: unknown) {
  const input = discoveryObject(payload);
  allowFields(input, [
    ...commonInputFields, ...commonEvidenceFields,
    "offerId", "billingInterval", "amountMinor", "currency",
  ]);
  const operationKey = assertUuid(input.operationKey, "operationKey");
  const expectedRevision = parseExpectedRevision(input.expectedRevision);
  const offerId = assertUuid(input.offerId, "offerId");
  const billingInterval = discoveryEnum(input.billingInterval, "billingInterval", renewalIntervals);
  const { amountMinor, currency } = parseOptionalAmountPair(input.amountMinor, input.currency);
  const common = parseCommonEvidence(input);
  const fields: ParsedRenewalInput = {
    recordType: "renewal",
    offerId,
    billingInterval,
    amountMinor,
    currency,
    ...common,
  };
  return { operationKey, expectedRevision, fields };
}

const correctionAllowedFields = [
  ...commonInputFields,
  ...commonEvidenceFields,
  "supersedesId",
  "amountMinor",
  "currency",
  "billingInterval",
  "offerTerms",
  "responseState",
] as const;

export function parseCorrectionEnvelope(payload: unknown) {
  const request = discoveryObject(payload);
  allowFields(request, correctionAllowedFields);
  const input = { ...request };
  const operationKey = assertUuid(input.operationKey, "operationKey");
  const supersedesId = assertUuid(input.supersedesId, "supersedesId");
  const expectedRevision = parseExpectedRevision(input.expectedRevision);
  const common = parseCommonEvidence(input);
  if (Object.hasOwn(input, "offerTerms")) input.offerTerms = discoveryText(input.offerTerms, "offerTerms", 1000);
  return { operationKey, supersedesId, expectedRevision, input, common };
}

export function parseCorrectionForType(
  recordType: CommercialRecordType,
  input: Record<string, unknown>,
  common: ParsedCommonEvidence,
): ParsedCorrectionValues {
  const baseFields = ["operationKey", "expectedRevision", "supersedesId", ...commonEvidenceFields];
  switch (recordType) {
    case "offer": {
      allowFields(input, [...baseFields, "amountMinor", "currency", "billingInterval", "offerTerms"]);
      return {
        recordType: "offer",
        amountMinor: parseAmountMinor(input.amountMinor),
        currency: parseCommercialCurrency(input.currency),
        billingInterval: discoveryEnum(input.billingInterval, "billingInterval", commercialInterval.enumValues),
        offerTerms: discoveryText(input.offerTerms, "offerTerms", 1000),
        ...common,
      };
    }
    case "response": {
      allowFields(input, [...baseFields, "responseState"]);
      return {
        recordType: "response",
        responseState: discoveryEnum(input.responseState, "responseState", commercialResponse.enumValues),
        ...common,
      };
    }
    case "payment": {
      allowFields(input, [...baseFields, "amountMinor", "currency"]);
      return {
        recordType: "payment",
        amountMinor: parseAmountMinor(input.amountMinor),
        currency: parseCommercialCurrency(input.currency),
        ...common,
      };
    }
    case "renewal": {
      allowFields(input, [...baseFields, "billingInterval", "amountMinor", "currency"]);
      const billingInterval = discoveryEnum(input.billingInterval, "billingInterval", renewalIntervals);
      const { amountMinor, currency } = parseOptionalAmountPair(input.amountMinor, input.currency);
      return {
        recordType: "renewal",
        billingInterval,
        amountMinor,
        currency,
        ...common,
      };
    }
  }
}

export function parseRetractionPayload(payload: unknown) {
  const input = discoveryObject(payload);
  allowFields(input, [...commonInputFields, "supersedesId", "retractionReason"]);
  const operationKey = assertUuid(input.operationKey, "operationKey");
  const supersedesId = assertUuid(input.supersedesId, "supersedesId");
  const expectedRevision = parseExpectedRevision(input.expectedRevision);
  const retractionReason = discoveryText(input.retractionReason, "retractionReason", 500);
  return { operationKey, supersedesId, expectedRevision, retractionReason };
}

export function canonicalCommercialDigest(
  action: "offer" | "response" | "payment" | "renewal" | "correct" | "retract",
  profileId: string,
  expectedRevision: number | undefined,
  body: Record<string, unknown>,
): string {
  const sortedEntries = Object.keys(body)
    .sort()
    .map((key) => [key, body[key] === undefined ? null : body[key]]);
  const canonical = {
    action,
    profileId,
    expectedRevision: expectedRevision ?? null,
    body: Object.fromEntries(sortedEntries),
  };
  return createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
}
