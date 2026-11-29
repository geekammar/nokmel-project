import { AppError } from "../identity";

export const LINK_ATTEMPT_TTL_MS = 10 * 60 * 1_000;
export const BOT_TOKEN_MAX_LENGTH = 200;
export const SELLER_QUESTION_MAX_LENGTH = 500;
export const WEBHOOK_BODY_MAX_BYTES = 64 * 1_024;
export const CALLBACK_DATA_MAX_LENGTH = 64;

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

export type ChannelCallback =
  | { action: "home" | "browse" | "search" | "next" | "previous" | "back" | "ask_seller"; revision: number }
  | { action: "locale"; revision: number; locale: "ar" | "en" }
  | { action: "category" | "product"; revision: number; id: string };

const CALLBACK_ACTIONS = {
  h: "home",
  b: "browse",
  s: "search",
  n: "next",
  v: "previous",
  k: "back",
  a: "ask_seller",
} as const;

export function encodeChannelCallback(callback: ChannelCallback): string {
  if (callback.action === "locale") {
    return `l:${callback.revision}:${callback.locale}`;
  }
  if (callback.action === "category" || callback.action === "product") {
    const prefix = callback.action === "category" ? "c" : "p";
    return `${prefix}:${callback.revision}:${callback.id}`;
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
    !/^[a-z]+:[0-9]+(?::[A-Za-z0-9_-]+)?$/.test(value)
  ) {
    return null;
  }
  const [prefix, revisionValue, argument] = value.split(":");
  const revision = Number(revisionValue);
  if (!Number.isSafeInteger(revision) || revision < 0 || revision > 1_000_000_000) return null;
  if (prefix === "l" && (argument === "ar" || argument === "en")) {
    return { action: "locale", revision, locale: argument };
  }
  if ((prefix === "c" || prefix === "p") && isUuid(argument)) {
    return { action: prefix === "c" ? "category" : "product", revision, id: argument.toLowerCase() };
  }
  const action = CALLBACK_ACTIONS[prefix as keyof typeof CALLBACK_ACTIONS];
  if (!action || argument !== undefined) return null;
  return { action, revision };
}
