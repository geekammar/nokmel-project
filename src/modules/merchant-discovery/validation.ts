import "server-only";

import {
  discoveryChannel, discoveryComplexity, discoveryDevice, discoveryPilotState,
  discoveryPilotType, discoveryResearchState, discoverySegment,
} from "@/db/schema";
import { AppError } from "@/modules/identity";

export function invalid(field?: string): never {
  throw new AppError("invalid_input", 400, { field });
}

export function discoveryObject(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)
    || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) invalid();
  return value as Record<string, unknown>;
}

export function allowFields(input: Record<string, unknown>, fields: readonly string[]) {
  if (Reflect.ownKeys(input).some((key) => typeof key !== "string" || !fields.includes(key))) invalid();
}

export function discoveryText(value: unknown, field: string, max: number): string {
  if (typeof value !== "string" || value.length > max
    || /[\p{Cc}\p{Cs}]/u.test(value.replace(/[\r\n\t]/g, ""))) invalid(field);
  const text = value.trim().replace(/\r\n?/g, "\n");
  if (!text) invalid(field);
  return text;
}

export function discoveryReference(value: unknown, field = "reference"): string {
  const text = discoveryText(value, field, 240);
  if (/[:@/\\\n\t]/.test(text)) invalid(field);
  return text;
}

export function discoveryEnum<T extends string>(value: unknown, field: string, choices: readonly T[]): T {
  const choice = choices.find((entry) => entry === value);
  if (choice === undefined) invalid(field);
  return choice;
}

export function discoveryInt(value: unknown, field: string, min = 0, max = 2_147_483_647): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) invalid(field);
  return value === 0 ? 0 : value;
}

export function discoveryDate(value: unknown, field: string): string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000")) invalid(field);
  const date = new Date(`${value}T00:00:00Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) invalid(field);
  return value;
}

export function discoveryInstant(value: unknown, field: string): string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,6})?Z$/.test(value)) {
    invalid(field);
  }
  discoveryDate(value.slice(0, 10), field);
  return value;
}

/** Keep decimal evidence exact from JSON through PostgreSQL. */
export function discoveryMeasurement(value: unknown, unit: "seconds" | "count"): string {
  const pattern = unit === "seconds" ? /^(?:0|[1-9]\d{0,8})(?:\.\d{1,3})?$/ : /^(?:0|[1-9]\d{0,8})$/;
  if (typeof value !== "string" || !pattern.test(value) || Number(value) > 999_999_999) invalid("numericValue");
  return value.includes(".") ? value.replace(/0+$/, "").replace(/\.$/, "") : value;
}

const optional = <T>(value: unknown, parse: (value: unknown) => T) =>
  value === undefined || value === null ? value : parse(value);

export function parseProfileFields(input: unknown) {
  const fields = discoveryObject(input);
  const text = (field: string, max: number) => optional(fields[field], (value) => discoveryText(value, field, max));
  const int = (field: string) => optional(fields[field], (value) => discoveryInt(value, field));
  const date = (field: string) => optional(fields[field], (value) => discoveryDate(value, field));
  const enumeration = <T extends string>(field: string, choices: readonly T[]) =>
    optional(fields[field], (value) => discoveryEnum(value, field, choices));
  const result = {
    displayName: fields.displayName === undefined ? undefined : discoveryText(fields.displayName, "displayName", 160),
    businessName: text("businessName", 160),
    market: text("market", 80),
    country: optional(fields.country, (value) => {
      if (typeof value !== "string" || !/^[a-z]{2}$/i.test(value)) invalid("country");
      return value.toUpperCase();
    }),
    category: text("category", 100),
    segment: enumeration("segment", discoverySegment.enumValues),
    primaryChannel: enumeration("primaryChannel", discoveryChannel.enumValues),
    otherChannels: optional(fields.otherChannels, (value) => {
      if (!Array.isArray(value) || value.length > 7) invalid("otherChannels");
      const channels = value.map((entry) => discoveryEnum(entry, "otherChannels", discoveryChannel.enumValues));
      if (new Set(channels).size !== channels.length) invalid("otherChannels");
      return channels.sort();
    }),
    weeklyOrdersMin: int("weeklyOrdersMin"),
    weeklyOrdersMax: int("weeklyOrdersMax"),
    catalogSizeMin: int("catalogSizeMin"),
    catalogSizeMax: int("catalogSizeMax"),
    variantComplexity: enumeration("variantComplexity", discoveryComplexity.enumValues),
    tools: text("tools", 500),
    teamSize: int("teamSize"),
    deviceContext: enumeration("deviceContext", discoveryDevice.enumValues),
    paymentWorkflow: text("paymentWorkflow", 500),
    shippingWorkflow: text("shippingWorkflow", 500),
    recruitmentSource: text("recruitmentSource", 160),
    primaryProblem: text("primaryProblem", 1000),
    reasonForInterest: text("reasonForInterest", 1000),
    evidenceContext: text("evidenceContext", 1000),
    researchState: fields.researchState === undefined ? undefined
      : discoveryEnum(fields.researchState, "researchState", discoveryResearchState.enumValues),
    interviewDate: date("interviewDate"),
    pilotState: enumeration("pilotState", discoveryPilotState.enumValues),
    pilotType: enumeration("pilotType", discoveryPilotType.enumValues),
    pilotStartDate: date("pilotStartDate"),
    pilotEndDate: date("pilotEndDate"),
    pilotReviewDate: date("pilotReviewDate"),
    followUpDate: date("followUpDate"),
    nextAction: text("nextAction", 500),
  };
  allowFields(fields, Object.keys(result));
  return result;
}
