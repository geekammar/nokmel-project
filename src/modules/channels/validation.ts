import { AppError } from "../identity";

export const LINK_ATTEMPT_TTL_MS = 10 * 60 * 1_000;
export const BOT_TOKEN_MAX_LENGTH = 200;
export const SELLER_QUESTION_MAX_LENGTH = 500;
export const WEBHOOK_BODY_MAX_BYTES = 64 * 1_024;
export const CALLBACK_DATA_MAX_LENGTH = 64;
const CHECKOUT_KEY_PATTERN = /^[A-Za-z0-9_-]{24}$/;

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function assertBotToken(value: unknown): string {
  if (typeof value !== "string") throw new AppError("invalid_input", 400, { field: "botToken" });
  const token = value.trim();
  if (
    token.length === 0 ||
    token.length > BOT_TOKEN_MAX_LENGTH ||
    !/^\d{5,20}:[A-Za-z0-9_-]{20,128}$/.test(token)
  ) {
    throw new AppError("invalid_input", 400, { field: "botToken" });
  }
  return token;
}

export function assertTelegramProviderUserId(value: unknown, field: string): string {
  if (typeof value !== "string" || !/^[1-9]\d{0,19}$/.test(value)) {
    throw new AppError("invalid_input", 400, { field });
  }
  return value;
}

export function assertTelegramMessageId(value: unknown, field = "messageId"): number {
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > 2_147_483_647) {
    throw new AppError("invalid_input", 400, { field });
  }
  return parsed;
}

export function assertTelegramUpdateId(value: unknown): number {
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 0) {
    throw new AppError("webhook_invalid", 400, { field: "updateId" });
  }
  return parsed;
}

export function assertTelegramUsername(value: unknown): string | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string") throw new AppError("invalid_input", 400, { field: "username" });
  const username = value.trim().toLowerCase();
  if (!/^[a-z][a-z0-9_]{4,31}$/.test(username)) {
    throw new AppError("invalid_input", 400, { field: "username" });
  }
  return username;
}

export function assertTelegramDisplayName(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") throw new AppError("invalid_input", 400, { field: "displayName" });
  const name = value.trim().replace(/\s+/g, " ");
  if (name.length === 0) return null;
  if (name.length > 128 || /[\u0000-\u001f\u007f]/.test(name)) {
    throw new AppError("invalid_input", 400, { field: "displayName" });
  }
  return name;
}

export function assertWebhookSecretHeader(value: unknown): string {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{1,256}$/.test(value)) {
    throw new AppError("webhook_unauthorized", 401);
  }
  return value;
}

export function assertLinkToken(value: unknown): string {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(value)) {
    throw new AppError("invalid_input", 400, { field: "start" });
  }
  return value;
}

export function assertSellerQuestion(value: unknown): string {
  if (typeof value !== "string") {
    throw new AppError("invalid_input", 400, { field: "question" });
  }
  const question = value.replaceAll("\r\n", "\n").trim();
  if (
    question.length === 0 ||
    question.length > SELLER_QUESTION_MAX_LENGTH ||
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(question)
  ) {
    throw new AppError("invalid_input", 400, { field: "question" });
  }
  return question;
}

export function assertChannelLocale(value: unknown): "ar" | "en" {
  if (value !== "ar" && value !== "en") {
    throw new AppError("invalid_input", 400, { field: "locale" });
  }
  return value;
}

export function assertAppOrigin(value: unknown): string {
  if (typeof value !== "string" || value.length === 0 || value.length > 512) {
    throw new AppError("channel_provider_config", 503);
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new AppError("channel_provider_config", 503);
  }
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) {
    throw new AppError("channel_provider_config", 503);
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new AppError("channel_provider_config", 503);
  }
  return url.origin;
}

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_PATTERN.test(value);
}

export function assertUuidValue(value: unknown, field: string): string {
  if (!isUuid(value)) throw new AppError("invalid_input", 400, { field });
  return value.toLowerCase();
}

export type CheckoutEditField = "name" | "phone" | "address" | "zone" | "payment";

export type ChannelCallback =
  | {
      action:
        | "home"
        | "browse"
        | "categories"
        | "languages"
        | "resume"
        | "quantity"
        | "quantity_back"
        | "product_details"
        | "product_compact"
        | "offers"
        | "search"
        | "next"
        | "previous"
        | "back"
        | "ask_seller"
        | "cart"
        | "cart_next"
        | "cart_previous"
        | "cart_edit"
        | "cart_edit_list"
        | "cart_done"
        | "checkout_start"
        | "orders"
        | "orders_next"
        | "orders_previous"
        | "receipt_home"
        | "receipt_orders";
      revision: number;
    }
  | { action: "locale"; revision: number; locale: "ar" | "en" }
  | { action: "category" | "product" | "add_to_cart" | "remove_item" | "cart_select" | "zone"; revision: number; id: string }
  | { action: "zone_other"; revision: number }
  | { action: "zone_other_unavailable"; revision: number }
  | { action: "gallery"; revision: number; index: number }
  | { action: "qty"; revision: number; id: string; quantity: number }
  | { action: "checkout_edit"; revision: number; field: CheckoutEditField }
  | { action: "checkout_skip"; revision: number; field: "name" | "phone" }
  | { action: "payment_method"; revision: number; method: "cod" | "manual_wallet" }
  | { action: "pay_start" | "order_detail" | "receipt_order"; revision: number; id: string }
  | { action: "confirm_cod"; revision: number; key: string; version: number };

const CALLBACK_ACTIONS = {
  h: "home",
  b: "browse",
  cs: "categories",
  ls: "languages",
  rs: "resume",
  qw: "quantity",
  qb: "quantity_back",
  pd: "product_details",
  pc: "product_compact",
  of: "offers",
  s: "search",
  n: "next",
  v: "previous",
  k: "back",
  a: "ask_seller",
  g: "cart",
  gn: "cart_next",
  gp: "cart_previous",
  ge: "cart_edit",
  gl: "cart_edit_list",
  gd: "cart_done",
  o: "checkout_start",
  m: "orders",
  w: "orders_next",
  y: "orders_previous",
  j: "receipt_home",
  u: "receipt_orders",
} as const;

const EDIT_FIELDS = {
  n: "name",
  p: "phone",
  a: "address",
  z: "zone",
  m: "payment",
} as const;

export function encodeChannelCallback(callback: ChannelCallback): string {
  if (callback.action === "locale") {
    return `l:${callback.revision}:${callback.locale}`;
  }
  if (callback.action === "category" || callback.action === "product") {
    const prefix = callback.action === "category" ? "c" : "p";
    return `${prefix}:${callback.revision}:${callback.id}`;
  }
  if (callback.action === "add_to_cart") {
    return `t:${callback.revision}:${callback.id}`;
  }
  if (callback.action === "cart_select") return `gs:${callback.revision}:${callback.id}`;
  if (callback.action === "remove_item") {
    return `r:${callback.revision}:${callback.id}`;
  }
  if (callback.action === "zone") {
    return `z:${callback.revision}:${callback.id}`;
  }
  if (callback.action === "zone_other") {
    return `zo:${callback.revision}`;
  }
  if (callback.action === "zone_other_unavailable") {
    return `zou:${callback.revision}`;
  }
  if (callback.action === "gallery") return `pg:${callback.revision}:${callback.index}`;
  if (callback.action === "qty") {
    return `q:${callback.revision}:${callback.id}:${callback.quantity}`;
  }
  if (callback.action === "checkout_edit") {
    const code = Object.entries(EDIT_FIELDS).find(([, field]) => field === callback.field)?.[0];
    if (!code) throw new AppError("invalid_input", 400, { field: "callback" });
    return `e:${callback.revision}:${code}`;
  }
  if (callback.action === "checkout_skip") {
    return `ks:${callback.revision}:${callback.field === "name" ? "n" : "p"}`;
  }
  if (callback.action === "payment_method") {
    return `d:${callback.revision}:${callback.method === "cod" ? "c" : "w"}`;
  }
  if (callback.action === "order_detail" || callback.action === "receipt_order") {
    return `${callback.action === "order_detail" ? "od" : "ro"}:${callback.revision}:${callback.id}`;
  }
  if (callback.action === "pay_start") {
    return `x:${callback.revision}:${callback.id}`;
  }
  if (callback.action === "confirm_cod") {
    return `f:${callback.revision}:${callback.key}:${callback.version}`;
  }
  const prefix = Object.entries(CALLBACK_ACTIONS).find(([, action]) => action === callback.action)?.[0];
  if (!prefix) throw new AppError("invalid_input", 400, { field: "callback" });
  return `${prefix}:${callback.revision}`;
}

export function decodeChannelCallback(value: unknown): ChannelCallback | null {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > CALLBACK_DATA_MAX_LENGTH ||
    !/^[a-z]+:[0-9]+(?::[A-Za-z0-9_-]+){0,2}$/.test(value)
  ) {
    return null;
  }
  const [prefix, revisionValue, argument, extra] = value.split(":");
  const revision = Number(revisionValue);
  if (!Number.isSafeInteger(revision) || revision < 0 || revision > 1_000_000_000) return null;
  if (prefix === "l" && (argument === "ar" || argument === "en") && extra === undefined) {
    return { action: "locale", revision, locale: argument };
  }
  if ((prefix === "c" || prefix === "p") && isUuid(argument) && extra === undefined) {
    return { action: prefix === "c" ? "category" : "product", revision, id: argument.toLowerCase() };
  }
  if (
    (prefix === "t" || prefix === "r" || prefix === "z") &&
    isUuid(argument) &&
    extra === undefined
  ) {
    const action = prefix === "t" ? "add_to_cart" : prefix === "r" ? "remove_item" : "zone";
    return { action, revision, id: argument.toLowerCase() };
  }
  if (prefix === "zo" && argument === undefined && extra === undefined) {
    return { action: "zone_other", revision };
  }
  if (prefix === "zou" && argument === undefined && extra === undefined) {
    return { action: "zone_other_unavailable", revision };
  }
  if (prefix === "gs" && isUuid(argument) && extra === undefined) {
    return { action: "cart_select", revision, id: argument.toLowerCase() };
  }
  if (prefix === "pg" && argument && /^[0-5]$/.test(argument) && extra === undefined) {
    return { action: "gallery", revision, index: Number(argument) };
  }
  if (prefix === "q" && isUuid(argument) && extra !== undefined) {
    const quantity = Number(extra);
    if (!Number.isSafeInteger(quantity) || quantity < 0 || quantity > 99) return null;
    return { action: "qty", revision, id: argument.toLowerCase(), quantity };
  }
  if (prefix === "e" && argument && extra === undefined) {
    const field = EDIT_FIELDS[argument as keyof typeof EDIT_FIELDS];
    if (!field) return null;
    return { action: "checkout_edit", revision, field };
  }
  if (prefix === "ks" && (argument === "n" || argument === "p") && extra === undefined) {
    return {
      action: "checkout_skip",
      revision,
      field: argument === "n" ? "name" : "phone",
    };
  }
  if (prefix === "d" && (argument === "c" || argument === "w") && extra === undefined) {
    return {
      action: "payment_method",
      revision,
      method: argument === "c" ? "cod" : "manual_wallet",
    };
  }
  if ((prefix === "od" || prefix === "ro") && isUuid(argument) && extra === undefined) {
    return { action: prefix === "od" ? "order_detail" : "receipt_order", revision, id: argument.toLowerCase() };
  }
  if (prefix === "x" && isUuid(argument) && extra === undefined) {
    return { action: "pay_start", revision, id: argument.toLowerCase() };
  }
  if (prefix === "f" && argument && extra !== undefined) {
    if (!CHECKOUT_KEY_PATTERN.test(argument)) return null;
    const version = Number(extra);
    if (!Number.isSafeInteger(version) || version < 1 || version > 2_000_000_000) return null;
    return { action: "confirm_cod", revision, key: argument, version };
  }
  const action = CALLBACK_ACTIONS[prefix as keyof typeof CALLBACK_ACTIONS];
  if (!action || argument !== undefined) return null;
  return { action, revision };
}
