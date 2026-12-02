import { AppError, assertUuid } from "../identity";

export const CART_MAX_ITEMS = 20;
export const CART_QUANTITY_MAX = 99;
export const CUSTOMER_NAME_MAX_LENGTH = 80;
export const CUSTOMER_PHONE_MAX_LENGTH = 20;
export const ADDRESS_MAX_LENGTH = 300;
export const ORDER_PAGE_LIMIT_DEFAULT = 5;
export const ORDER_PAGE_LIMIT_MAX = 20;
export const CHECKOUT_KEY_PATTERN = /^[A-Za-z0-9_-]{24}$/;

export type CheckoutStepValue = "name" | "phone" | "address" | "zone" | "payment" | "review";

export function assertCartQuantity(value: unknown): number {
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > CART_QUANTITY_MAX) {
    throw new AppError("invalid_input", 400, { field: "quantity" });
  }
  return parsed;
}

export function assertCustomerName(value: unknown): string {
  if (typeof value !== "string") {
    throw new AppError("invalid_input", 400, { field: "customerName" });
  }
  const name = value.trim().replace(/\s+/g, " ");
  if (
    name.length < 2 ||
    name.length > CUSTOMER_NAME_MAX_LENGTH ||
    !/\p{L}/u.test(name) ||
    /[\u0000-\u001f\u007f]/.test(name)
  ) {
    throw new AppError("invalid_input", 400, { field: "customerName" });
  }
  return name;
}

export function assertCustomerPhone(value: unknown): string {
  if (typeof value !== "string") {
    throw new AppError("invalid_input", 400, { field: "customerPhone" });
  }
  const phone = value.trim().replace(/[\s()-]/g, "");
  if (
    phone.length > CUSTOMER_PHONE_MAX_LENGTH ||
    !/^\+?[0-9]{8,15}$/.test(phone) ||
    (phone.startsWith("+") && phone.length > 16)
  ) {
    throw new AppError("invalid_input", 400, { field: "customerPhone" });
  }
  return phone;
}

export function assertAddressText(value: unknown): string {
  if (typeof value !== "string") {
    throw new AppError("invalid_input", 400, { field: "addressText" });
  }
  const address = value.replaceAll("\r\n", "\n").trim();
  if (
    address.length < 5 ||
    address.length > ADDRESS_MAX_LENGTH ||
    !/[\p{L}\p{N}]/u.test(address) ||
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(address)
  ) {
    throw new AppError("invalid_input", 400, { field: "addressText" });
  }
  return address;
}

export function assertCheckoutKeyToken(value: unknown): string {
  if (typeof value !== "string" || !CHECKOUT_KEY_PATTERN.test(value)) {
    throw new AppError("invalid_input", 400, { field: "checkoutKey" });
  }
  return value;
}

export function assertQuoteVersion(value: unknown): number {
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > 2_000_000_000) {
    throw new AppError("invalid_input", 400, { field: "quoteVersion" });
  }
  return parsed;
}

export function assertOrderId(value: unknown): string {
  return assertUuid(value, "orderId");
}

export function assertQuoteId(value: unknown): string {
  return assertUuid(value, "quoteId");
}

export function assertCartItemSku(value: unknown): string {
  return assertUuid(value, "skuId");
}

export function parseOrderLimit(value: unknown): number {
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isInteger(parsed) || parsed < 1) return ORDER_PAGE_LIMIT_DEFAULT;
  return Math.min(parsed, ORDER_PAGE_LIMIT_MAX);
}

export type OrderCursor = { createdAt: Date; id: string };

export function encodeOrderCursor(cursor: OrderCursor): string {
  return Buffer.from(
    JSON.stringify({ createdAt: cursor.createdAt.toISOString(), id: cursor.id }),
    "utf8",
  ).toString("base64url");
}

export function decodeOrderCursor(value: unknown): OrderCursor | undefined {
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
    return { createdAt, id: assertUuid(parsed.id, "cursor") };
  } catch {
    throw new AppError("invalid_input", 400, { field: "cursor" });
  }
}
