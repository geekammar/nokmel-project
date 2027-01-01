import { AppError } from "../identity";
import { isConversationCard } from "./conversations/relay-copy";
import {
  assertTelegramDisplayName,
  assertTelegramMessageId,
  assertTelegramProviderUserId,
  assertTelegramUpdateId,
  assertTelegramUsername,
  WEBHOOK_BODY_MAX_BYTES,
} from "./validation";

export type TelegramChat = {
  id: string;
  type: "private" | "group" | "supergroup" | "channel";
};

export type TelegramSender = {
  id: string;
  isBot: boolean;
  username: string | null;
  displayName: string | null;
};

export type TelegramMessage = {
  sentAtSeconds?: number;
  messageId: number;
  chat: TelegramChat;
  from: TelegramSender;
  text: string | null;
  mediaKind: "photo" | "document" | "video" | "sticker" | "other" | null;
  fileId: string | null;
  replyToMessageId?: number;
  conversationReplyBotId?: string;
};

export type TelegramCallbackQuery = {
  id: string;
  from: TelegramSender;
  chat: TelegramChat;
  messageId: number;
  data: string | null;
};

export type TelegramUpdate = {
  updateId: number;
  message: TelegramMessage | null;
  callbackQuery: TelegramCallbackQuery | null;
  widgetQuery?: TelegramCallbackQuery;
};

function objectOf(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function chatOf(value: unknown): TelegramChat | null {
  const chat = objectOf(value);
  if (!chat) return null;
  const id = String(chat.id ?? "");
  if (!/^[1-9]\d{0,19}$/.test(id)) return null;
  const type = chat.type;
  if (type !== "private" && type !== "group" && type !== "supergroup" && type !== "channel") {
    return null;
  }
  return { id, type };
}

function senderOf(value: unknown): TelegramSender | null {
  const from = objectOf(value);
  if (!from) return null;
  try {
    return {
      id: assertTelegramProviderUserId(String(from.id ?? ""), "from"),
      isBot: from.is_bot === true,
      username: assertTelegramUsername(from.username),
      displayName: assertTelegramDisplayName(
        [from.first_name, from.last_name].filter((part) => typeof part === "string").join(" ") || null,
      ),
    };
  } catch {
    return null;
  }
}

function replyToMessageIdOf(message: Record<string, unknown>, chat: TelegramChat, sender: TelegramSender) {
  if (chat.type !== "private" || sender.isBot || sender.id !== chat.id) return undefined;
  const parent = objectOf(message.reply_to_message);
  const parentChat = parent && chatOf(parent.chat);
  const id = parent?.message_id;
  if (parentChat?.type !== "private" || parentChat.id !== chat.id) return undefined;
  return typeof id === "number" && Number.isSafeInteger(id) && id > 0 && id <= 2_147_483_647 ? id : undefined;
}

function textOf(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string" || value.length > 4_096) {
    throw new AppError("webhook_invalid", 400);
  }
  return value;
}

function mediaKindOf(message: Record<string, unknown>): TelegramMessage["mediaKind"] {
  if (Array.isArray(message.photo)) return "photo";
  if (message.document) return "document";
  if (message.video) return "video";
  if (message.sticker) return "sticker";
  if (message.animation || message.audio || message.voice || message.video_note) return "other";
  return null;
}

function photoFileIdOf(message: Record<string, unknown>): string | null {
  if (!Array.isArray(message.photo)) return null;
  for (let index = message.photo.length - 1; index >= 0; index -= 1) {
    const photo = objectOf(message.photo[index]);
    const fileId = photo?.file_id;
    if (typeof fileId === "string" && /^[A-Za-z0-9_-]{1,200}$/.test(fileId)) {
      return fileId;
    }
  }
  return null;
}

export function parseTelegramUpdate(rawBody: string | Buffer): TelegramUpdate {
  const text = typeof rawBody === "string" ? rawBody : rawBody.toString("utf8");
  if (Buffer.byteLength(text, "utf8") > WEBHOOK_BODY_MAX_BYTES) {
    throw new AppError("webhook_invalid", 400);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new AppError("webhook_invalid", 400);
  }
  const update = objectOf(parsed);
  if (!update) throw new AppError("webhook_invalid", 400);
  const updateId = assertTelegramUpdateId(update.update_id);

  const rawMessage = objectOf(update.message);
  const rawCallback = objectOf(update.callback_query);

  let message: TelegramMessage | null = null;
  if (rawMessage) {
    const chat = chatOf(rawMessage.chat);
    const from = senderOf(rawMessage.from);
    if (!chat || !from) throw new AppError("webhook_invalid", 400);
    const replyToMessageId = replyToMessageIdOf(rawMessage, chat, from);
    const reply = replyToMessageId && objectOf(rawMessage.reply_to_message);
    const replyFrom = reply && objectOf(reply.from);
    const replyFromId = replyFrom && String(replyFrom.id ?? "");
    message = {
      messageId: assertTelegramMessageId(rawMessage.message_id),
      ...(typeof rawMessage.date === "number" && Number.isSafeInteger(rawMessage.date) ? { sentAtSeconds: rawMessage.date } : {}),
      chat,
      from,
      text: textOf(rawMessage.text),
      mediaKind: mediaKindOf(rawMessage),
      fileId: photoFileIdOf(rawMessage),
      ...(replyToMessageId === undefined ? {} : { replyToMessageId }),
      ...(reply && replyFrom && replyFromId && replyFrom.is_bot === true && /^[1-9]\d{0,19}$/.test(replyFromId)
        && typeof reply.text === "string" && isConversationCard(reply.text)
        ? { conversationReplyBotId: replyFromId } : {}),
    };
  }

  let callbackQuery: TelegramCallbackQuery | null = null;
  if (rawCallback) {
    const from = senderOf(rawCallback.from);
    const callbackMessage = objectOf(rawCallback.message);
    const chat = callbackMessage ? chatOf(callbackMessage.chat) : null;
    if (!from || !callbackMessage || !chat) throw new AppError("webhook_invalid", 400);
    const data = rawCallback.data;
    if (
      data !== undefined &&
      data !== null &&
      (typeof data !== "string" || data.length > 64)
    ) {
      throw new AppError("webhook_invalid", 400);
    }
    callbackQuery = {
      id:
        typeof rawCallback.id === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(rawCallback.id)
          ? rawCallback.id
          : (() => {
              throw new AppError("webhook_invalid", 400);
            })(),
      from,
      chat,
      messageId: assertTelegramMessageId(callbackMessage.message_id),
      data: typeof data === "string" ? data : null,
    };
  }

  const widget = objectOf(update.widget_query);
  if (widget && !message && !callbackQuery) {
    const from = senderOf(widget.from);
    const chat = chatOf(widget.chat);
    if (!from || !chat || widget.widget_id || typeof widget.id !== "string" ||
        !/^[A-Za-z0-9_-]{1,128}$/.test(widget.id)) {
      return { updateId, message: null, callbackQuery: null };
    }
    return {
      updateId,
      message: null,
      callbackQuery: null,
      widgetQuery: {
        id: widget.id,
        from,
        chat,
        messageId: assertTelegramMessageId(widget.message_id),
        data: typeof widget.data === "string" && Buffer.byteLength(widget.data) <= 64 ? widget.data : null,
      },
    };
  }
  if (!message && !callbackQuery) {
    return { updateId, message: null, callbackQuery: null };
  }
  return { updateId, message, callbackQuery };
}

export type StartPayload = { token: string } | null;

export function parseStartCommand(text: string): StartPayload {
  const match = /^\/start(?:@[A-Za-z0-9_]+)?(?:\s+(\S+))?\s*$/.exec(text.trim());
  if (!match) return null;
  if (!match[1]) return { token: "" };
  if (!/^[A-Za-z0-9_-]{43}$/.test(match[1])) return { token: "" };
  return { token: match[1] };
}

export function parseLanguageCommand(text: string): "ar" | "en" | null {
  const match = /^\/lang(?:@[A-Za-z0-9_]+)?(?:\s+(ar|en))?\s*$/.exec(text.trim());
  if (!match) return null;
  return (match[1] as "ar" | "en" | undefined) ?? null;
}

export function isCommand(text: string): boolean {
  return text.trim().startsWith("/");
}
