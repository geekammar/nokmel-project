import { sendTelegramDelivery, type TelegramDeliveryResult, type TelegramProvider, type TelegramSendMarkup, type TelegramTextEntity } from "../telegram-provider";
import { sameActivation, type BotActivation } from "./recipients";

type ReplyAnchor = BotActivation & { telegramChatId: string; messageId: number };

const MAX_MESSAGE = 1500;
const MAX_EXCERPT = 160;

function truncateText(text: string, limit: number): string {
  if (text.length <= limit) return text;
  const sliced = text.slice(0, limit - 1).replace(/[\uD800-\uDBFF]$/, "");
  return sliced + "…";
}

export async function sendConversationReply(
  provider: Pick<TelegramProvider, "sendMessage" | "sendClassifiedMessage">,
  destination: BotActivation & { telegramChatId: string },
  message: { text: string; header?: string; entities?: TelegramTextEntity[] } & TelegramSendMarkup,
  parent: { anchor: ReplyAnchor | null; excerpt: string } | null,
  // The worker fences before network I/O, rechecking the exact destination and
  // fetching its current credential. Null stops the attempt without a send.
  beginAttempt: (phase: "initial" | "reply_anchor_missing") => Promise<string | null>,
): Promise<TelegramDeliveryResult | { status: "fenced" }> {
  if (!message.text.trim() || message.text.length > MAX_MESSAGE) {
    return { status: "permanent_failure", fallbackAllowed: false };
  }
  const chatId = destination.telegramChatId;
  const anchor = parent?.anchor;
  const excerpt = truncateText(parent?.excerpt.replace(/\s+/gu, " ").trim() ?? "", MAX_EXCERPT);
  const prefix = excerpt ? `«${excerpt}»\n\n` : "";
  const { header, text, ...markup } = message;
  const body = header ? `${header}\n\n${text}` : text;
  const excerptText = header ? `${header}\n\n${prefix}${text}` : `${prefix}${text}`;
  let token = await beginAttempt("initial");
  if (!token) return { status: "fenced" };
  if (anchor && sameActivation(destination, anchor) && anchor.telegramChatId === chatId &&
    Number.isSafeInteger(anchor.messageId) && anchor.messageId > 0) {
    const result = await sendTelegramDelivery(provider, { ...markup, text: body, token, chatId, replyToMessageId: anchor.messageId });
    if (result.status !== "reply_anchor_missing") return result;
    token = await beginAttempt("reply_anchor_missing");
    // Telegram definitively rejected the anchored send. A later claim can retry safely.
    if (!token) return { status: "safe_retry", retryAfterSeconds: null };
  }
  return sendTelegramDelivery(provider, { ...markup, token, chatId, text: excerptText });
}
