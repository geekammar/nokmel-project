import {
  normalizeStorefrontLabelOverrides,
  StorefrontLabelValidationError,
  type StorefrontLabelOverridesByLocale,
} from "@/shared/storefront-labels";
import { AppError, assertBoundedText, assertUuid, type SupportedMerchantRole } from "../identity";

export const STORE_NAME_MAX_LENGTH = 80;
export const INVITATION_TTL_DEFAULT_HOURS = 48;
export const INVITATION_TTL_MAX_HOURS = 168;
export const PAGE_LIMIT_DEFAULT = 20;
export const PAGE_LIMIT_MAX = 50;

export type MemberRole = SupportedMerchantRole;
export type InvitableMerchantRole = "owner" | "member";

export function assertStoreName(value: unknown): string {
  return assertBoundedText(value, "name", 1, STORE_NAME_MAX_LENGTH);
}

export function assertMemberRole(value: unknown): InvitableMerchantRole {
  if (value !== "owner" && value !== "member") {
    throw new AppError("invalid_input", 400, { field: "role" });
  }
  return value;
}

export function assertInvitationTtlHours(value: unknown): number {
  if (value === undefined || value === null || value === "") return INVITATION_TTL_DEFAULT_HOURS;
  const hours = typeof value === "number" ? value : Number(value);
  if (!Number.isInteger(hours) || hours < 1 || hours > INVITATION_TTL_MAX_HOURS) {
    throw new AppError("invalid_input", 400, { field: "ttlHours" });
  }
  return hours;
}

export function assertOperationKey(value: unknown): string {
  return assertUuid(value, "operationKey");
}

export function parsePageLimit(value: unknown): number {
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isInteger(parsed) || parsed < 1) return PAGE_LIMIT_DEFAULT;
  return Math.min(parsed, PAGE_LIMIT_MAX);
}

export type StoreCursor = { createdAt: Date; id: string };

export function encodeStoreCursor(cursor: StoreCursor): string {
  return Buffer.from(JSON.stringify({ createdAt: cursor.createdAt.toISOString(), id: cursor.id }), "utf8").toString(
    "base64url",
  );
}

export function decodeStoreCursor(value: unknown): StoreCursor | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "string" || value.length > 256) {
    throw new AppError("invalid_input", 400, { field: "cursor" });
  }
  try {
    const parsed = JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as {
      createdAt?: unknown;
      id?: unknown;
    };
    if (typeof parsed.createdAt !== "string" || typeof parsed.id !== "string") {
      throw new Error("shape");
    }
    const createdAt = new Date(parsed.createdAt);
    if (Number.isNaN(createdAt.getTime())) throw new Error("date");
    const id = assertUuid(parsed.id, "cursor");
    return { createdAt, id };
  } catch {
    throw new AppError("invalid_input", 400, { field: "cursor" });
  }
}

export const STORE_GREETING_MAX_LENGTH = 280;
export const SHIPPING_ZONE_NAME_MAX_LENGTH = 80;
export const SHIPPING_FEE_MAX_MINOR = 1_000_000;

export type StoreLocaleValue = "ar" | "en";
export type StoreCurrencyValue = "EGP";

export function assertStorefrontName(value: unknown, field: "nameAr" | "nameEn"): string {
  return assertBoundedText(value, field, 1, STORE_NAME_MAX_LENGTH);
}

export function assertStoreGreeting(value: unknown, field: "greetingAr" | "greetingEn"): string {
  return assertBoundedText(value, field, 1, STORE_GREETING_MAX_LENGTH);
}

export function assertStorefrontLabelOverrides(value: unknown): StorefrontLabelOverridesByLocale {
  try {
    return normalizeStorefrontLabelOverrides(value);
  } catch (error) {
    if (error instanceof StorefrontLabelValidationError) {
      throw new AppError("invalid_input", 400, { field: error.field });
    }
    throw error;
  }
}

export function assertSupportPhone(value: unknown): string {
  const input = assertBoundedText(value, "supportPhone", 7, 20);
  if (!/^\+?[0-9][0-9 -]*$/.test(input)) {
    throw new AppError("invalid_input", 400, { field: "supportPhone" });
  }
  const digits = input.replaceAll(/[^0-9]/g, "");
  if (digits.length < 7 || digits.length > 15) {
    throw new AppError("invalid_input", 400, { field: "supportPhone" });
  }
  return input.startsWith("+") ? `+${digits}` : digits;
}

export function assertStoreLocale(value: unknown): StoreLocaleValue {
  if (value !== "ar" && value !== "en") {
    throw new AppError("invalid_input", 400, { field: "defaultLocale" });
  }
  return value;
}

export function assertStoreCurrency(value: unknown): StoreCurrencyValue {
  if (value !== "EGP") {
    throw new AppError("invalid_input", 400, { field: "currency" });
  }
  return value;
}

export function assertShippingZoneName(value: unknown, field: "nameAr" | "nameEn" | "destinations"): string {
  return assertBoundedText(value, field, 1, SHIPPING_ZONE_NAME_MAX_LENGTH);
}

export function assertShippingFeeMinor(value: unknown, field = "feeMinor"): number {
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > SHIPPING_FEE_MAX_MINOR) {
    throw new AppError("invalid_input", 400, { field });
  }
  return parsed;
}

export function assertRevision(value: unknown, field = "expectedRevision"): number {
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > 2_147_483_647) {
    throw new AppError("invalid_input", 400, { field });
  }
  return parsed;
}

export function assertOptionalBoolean(value: unknown, field: string, fallback: boolean): boolean {
  if (value === undefined) return fallback;
  if (typeof value !== "boolean") throw new AppError("invalid_input", 400, { field });
  return value;
}

/**
 * Shipping-related request fields removed from the legacy settings and
 * sales-process writers. An older open merchant page may still send them;
 * such a request must be rejected honestly instead of silently succeeding
 * without applying the intended shipping change.
 */
export const LEGACY_SETTINGS_SHIPPING_FIELDS = [
  "telegramDefaultZoneId",
  "telegramFlatFeeMinor",
] as const;

export const LEGACY_SALES_PROCESS_SHIPPING_FIELDS = [
  "fulfillmentMethod",
  "pickupInstructionsAr",
  "pickupInstructionsEn",
  "pickupCustomerNameRequirement",
  "pickupCustomerPhoneRequirement",
] as const;

export function assertNoLegacyShippingFields(
  body: Record<string, unknown>,
  fields: readonly string[],
): void {
  const stale = fields.find((field) => field in body);
  if (stale) {
    throw new AppError("stale_shipping_mutation", 409, { field: stale });
  }
}
