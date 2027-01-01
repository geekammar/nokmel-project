import { AppError } from "../identity";
import { parseStartCommand } from "./telegram-update";
import { assertTelegramUsername, WEBHOOK_BODY_MAX_BYTES } from "./validation";

function objectOf(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function telegramId(value: unknown): string | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0
    ? String(value)
    : null;
}

function usernameOf(value: unknown) {
  try {
    return assertTelegramUsername(value);
  } catch {
    return null;
  }
}

export function parseManagedBotUpdate(body: Buffer) {
  if (body.byteLength > WEBHOOK_BODY_MAX_BYTES) throw new AppError("webhook_invalid", 400);
  let update;
  try {
    update = objectOf(JSON.parse(body.toString("utf8")));
  } catch {
    throw new AppError("webhook_invalid", 400);
  }
  const updateId = update?.update_id;
  if (!update || typeof updateId !== "number" || !Number.isSafeInteger(updateId) || updateId < 0) {
    throw new AppError("webhook_invalid", 400);
  }
  const managed = objectOf(update.managed_bot);
  if (managed) {
    const user = objectOf(managed.user);
    const bot = objectOf(managed.bot);
    const userId = telegramId(user?.id);
    const botId = telegramId(bot?.id);
    return userId && botId && user?.is_bot === false && bot?.is_bot === true
      ? { type: "updated" as const, userId, botId, username: usernameOf(bot?.username), updateId: String(updateId) }
      : null;
  }
  const message = objectOf(update.message);
  const chat = objectOf(message?.chat);
  const from = objectOf(message?.from);
  const userId = telegramId(from?.id);
  if (!message || !userId || from?.is_bot !== false || chat?.type !== "private" ||
      telegramId(chat.id) !== userId) return null;

  const bot = objectOf(objectOf(message.managed_bot_created)?.bot);
  if (bot) {
    const botId = telegramId(bot.id);
    const username = usernameOf(bot.username);
    return botId && bot.is_bot === true && username
      ? { type: "created" as const, userId, botId, username, updateId: String(updateId), createdAt: typeof message.date === "number" && Number.isSafeInteger(message.date) && message.date > 0 && message.date < 8_640_000_000_000 ? new Date(message.date * 1000) : null }
      : null;
  }
  if (typeof message.text !== "string") return null;
  // Explicit recovery is a fresh user action, never a reinterpretation of a rejected payload.
  const resume = message.text.trim() === "/resume";
  const start = resume ? { token: "" } : parseStartCommand(message.text);
  if (!start) return null;
  // A plain Start can be an Android/client retry. A malformed payload is
  // not a plain Start and must never fall back to a different attempt.
  const bare = resume || /^\/start(?:@[A-Za-z0-9_]+)?\s*$/.test(message.text.trim());
  const date = typeof message.date === "number" && Number.isSafeInteger(message.date) &&
    message.date > 0 && message.date < 8_640_000_000_000 ? new Date(message.date * 1000) : null;
  return { type: "start" as const, userId, challenge: start.token || null, bare, date,
    locale: typeof from.language_code === "string" && /^ar(?:-|$)/i.test(from.language_code) ? "ar" as const : "en" as const,
    username: usernameOf(from.username), updateId: String(updateId) };
}
