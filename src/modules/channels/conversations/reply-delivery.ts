import { sendTelegramDelivery, type TelegramDeliveryResult, type TelegramProvider, type TelegramSendMarkup } from "../telegram-provider";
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
  message: { token: string; text: string } & TelegramSendMarkup,
  parent: { anchor: ReplyAnchor | null; excerpt: string } | null,
  // Worker reserves each attempt before network I/O and revalidates its active destination.
  beginAttempt: (phase: "initial" | "reply_anchor_missing") => Promise<boolean>,
): Promise<TelegramDeliveryResult | { status: "fenced" }> {
  if (!message.text.trim() || message.text.length > MAX_MESSAGE) {
    return { status: "permanent_failure", fallbackAllowed: false };
  }
  const chatId = destination.telegramChatId;
  const anchor = parent?.anchor;
  const excerpt = truncateText(parent?.excerpt.replace(/\s+/gu, " ").trim() ?? "", MAX_EXCERPT);
  const prefix = excerpt ? `«${excerpt}»\n\n` : "";
  const excerptText = prefix + message.text;
  if (!(await beginAttempt("initial"))) return { status: "fenced" };
  if (anchor && sameActivation(destination, anchor) && anchor.telegramChatId === chatId &&
    Number.isSafeInteger(anchor.messageId) && anchor.messageId > 0) {
    const result = await sendTelegramDelivery(provider, { ...message, chatId, replyToMessageId: anchor.messageId });
    if (result.status !== "reply_anchor_missing") return result;
    if (!(await beginAttempt("reply_anchor_missing"))) return { status: "fenced" };
  }
  return sendTelegramDelivery(provider, { ...message, chatId, text: excerptText });
}
